import { loadEmailIdentity } from "@/lib/email/identity";
import { recordEvent } from "@/lib/events/record";
import { verifyToken } from "@/lib/server/tokens";
import { emitWebhook } from "@/lib/webhooks/emit";

// Unsubscribe & preference centre (server-only, service-role db) behind the signed /u/<token> link
// every campaign email carries. GET renders state only; changes happen on POST (form or RFC 8058
// one-click), so link scanners can't unsubscribe anyone. Consent changes append contact_consents rows.

const BLOCKED = new Set(["bounced", "complained"]);

function readToken(token) {
  try {
    return verifyToken(token, "unsub");
  } catch {
    return null;
  }
}

async function workspaceInfo(db, projectId) {
  const { brand } = await loadEmailIdentity(db, projectId).catch(() => ({ brand: {} }));
  return { name: brand.companyName || "", logoUrl: brand.logoUrl || "", address: brand.address || "" };
}

async function contactLists(db, projectId, contactId, targetedIds) {
  const { data: memberships } = await db
    .from("list_members")
    .select("list_id, status")
    .eq("project_id", projectId)
    .eq("contact_id", contactId)
    .is("deleted_at", null)
    .neq("status", "removed");
  const ids = [...new Set((memberships || []).map((m) => m.list_id))];
  if (!ids.length) return [];
  const { data: lists } = await db.from("lists").select("id, name, description").eq("project_id", projectId).in("id", ids).is("deleted_at", null);
  const status = new Map((memberships || []).map((m) => [m.list_id, m.status]));
  return (lists || [])
    .map((l) => ({
      id: l.id,
      name: l.name || "Untitled list",
      description: l.description || "",
      subscribed: status.get(l.id) === "subscribed",
      targeted: targetedIds.includes(l.id),
    }))
    .sort((a, b) => Number(b.targeted) - Number(a.targeted) || a.name.localeCompare(b.name));
}

// What the preference page renders: { state: invalid | test | ok, contact, lists, workspace, campaignName }.
export async function loadPreferenceContext(db, token) {
  const payload = readToken(token);
  if (!payload?.p) return { state: "invalid" };
  const workspace = await workspaceInfo(db, payload.p);
  const { data: campaign } = payload.m
    ? await db.from("campaigns").select("id, name, audience").eq("id", payload.m).eq("project_id", payload.p).maybeSingle()
    : { data: null };
  if (payload.t) return { state: "test", workspace, campaignName: campaign?.name || "" };
  if (!payload.c) return { state: "invalid" };
  const { data: contact } = await db
    .from("contacts")
    .select("id, email, first_name, status, unsubscribed_at")
    .eq("id", payload.c)
    .eq("project_id", payload.p)
    .is("deleted_at", null)
    .maybeSingle();
  if (!contact) return { state: "invalid" };
  const lists = await contactLists(db, payload.p, contact.id, campaign?.audience?.listIds || []);
  return {
    state: "ok",
    workspace,
    campaignName: campaign?.name || "",
    contact: { id: contact.id, email: contact.email || "", firstName: contact.first_name || "", status: contact.status },
    lists,
  };
}

// A change that wasn't saved must not be confirmed to the person who asked for it.
async function saved(query) {
  const { data, error } = await query;
  if (error) throw new Error(`The preference change wasn't saved: ${error.message}`);
  return data;
}

async function appendConsent(db, { projectId, contactId, status, source, proof, ip, userAgent }) {
  const row = {
    project_id: projectId,
    contact_id: contactId,
    channel: "email",
    status,
    source,
    proof,
    ip: ip || null,
    user_agent: userAgent ? String(userAgent).slice(0, 500) : null,
    captured_at: new Date().toISOString(),
  };
  await saved(db.from("contact_consents").insert(row));
}

// Unsubscribing a contact makes the database record a bare "unsubscribed" event. This adds what we know to that
// one instead of recording a second, which would count the unsubscribe twice.
async function recordUnsubscribe(db, event, { changedAt }) {
  if (changedAt) {
    const { data } = await db
      .from("tracked_events")
      .select("id, properties")
      .eq("project_id", event.projectId)
      .eq("contact_id", event.contactId)
      .eq("name", "unsubscribed")
      .is("delivery_id", null)
      .gte("created_at", new Date(changedAt - 60_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      const { error } = await db
        .from("tracked_events")
        .update({ source: event.source, delivery_id: event.deliveryId, campaign_id: event.campaignId, properties: { ...(data.properties || {}), ...event.properties } })
        .eq("id", data.id);
      if (!error) return;
    }
  }
  await recordEvent(db, event);
}

// action: "all" | "lists" (keepListIds stay subscribed) | "resubscribe". method: one_click | preference_centre.
// Returns { status: unsubscribed | updated | resubscribed | blocked | invalid | test }; throws when it couldn't be saved.
export async function applyPreferenceChange(db, token, { action = "all", keepListIds = [], method = "preference_centre", ip = null, userAgent = null } = {}) {
  const payload = readToken(token);
  if (!payload?.p) return { status: "invalid" };
  if (payload.t) return { status: "test" };
  if (!payload.c) return { status: "invalid" };
  const projectId = payload.p;
  const contact = await saved(db.from("contacts").select("id, email, status").eq("id", payload.c).eq("project_id", projectId).is("deleted_at", null).maybeSingle());
  if (!contact) return { status: "invalid" };
  const now = new Date().toISOString();
  const proof = { deliveryId: payload.d || null, campaignId: payload.m || null, method };
  const eventBase = { projectId, contactId: contact.id, source: "email", deliveryId: payload.d || null, campaignId: payload.m || null };

  const memberships = await saved(
    db.from("list_members").select("id, list_id, status").eq("contact_id", contact.id).eq("project_id", projectId).is("deleted_at", null).neq("status", "removed"),
  );
  const subscribedLists = (memberships || []).filter((m) => m.status === "subscribed");

  if (action === "resubscribe") {
    if (BLOCKED.has(contact.status)) return { status: "blocked" };
    await saved(db.from("contacts").update({ status: "subscribed", unsubscribed_at: null }).eq("id", contact.id));
    const { data: campaign } = payload.m ? await db.from("campaigns").select("audience").eq("id", payload.m).maybeSingle() : { data: null };
    const restore = (memberships || []).filter((m) => m.status === "unsubscribed" && (campaign?.audience?.listIds || []).includes(m.list_id));
    if (restore.length) await saved(db.from("list_members").update({ status: "subscribed" }).in("id", restore.map((m) => m.id)));
    await appendConsent(db, { projectId, contactId: contact.id, status: "opted_in", source: "preference_centre", proof: { ...proof, scope: "resubscribe" }, ip, userAgent });
    await recordEvent(db, { ...eventBase, name: "resubscribed", properties: { method, campaign_id: payload.m || null } });
    return { status: "resubscribed" };
  }

  const keep = new Set((Array.isArray(keepListIds) ? keepListIds : [keepListIds]).filter(Boolean));
  const listOnly = action === "lists" && keep.size > 0;
  const dropped = listOnly ? subscribedLists.filter((m) => !keep.has(m.list_id)) : subscribedLists;
  const rejoined = listOnly ? (memberships || []).filter((m) => m.status === "unsubscribed" && keep.has(m.list_id)) : [];

  if (dropped.length) await saved(db.from("list_members").update({ status: "unsubscribed" }).in("id", dropped.map((m) => m.id)));
  if (rejoined.length && !BLOCKED.has(contact.status)) await saved(db.from("list_members").update({ status: "subscribed" }).in("id", rejoined.map((m) => m.id)));
  if (listOnly && !dropped.length) return { status: "updated" };
  // Mail apps may send the same one-click request more than once.
  if (!listOnly && contact.status === "unsubscribed" && !dropped.length) return { status: "unsubscribed" };

  if (!listOnly) {
    // Before the status, so a second try after a failure still adds it.
    await appendConsent(db, {
      projectId,
      contactId: contact.id,
      status: "opted_out",
      source: method === "one_click" ? "one_click_unsubscribe" : "unsubscribe_link",
      proof: { ...proof, scope: "all" },
      ip,
      userAgent,
    });
    await saved(db.from("contacts").update({ ...(BLOCKED.has(contact.status) ? {} : { status: "unsubscribed" }), unsubscribed_at: now }).eq("id", contact.id));
  }
  if (payload.d) {
    await db.from("deliveries").update({ unsubscribed_at: now, status: "unsubscribed" }).eq("id", payload.d).is("unsubscribed_at", null);
  }
  const listIds = dropped.map((m) => m.list_id);
  await recordUnsubscribe(
    db,
    {
      ...eventBase,
      name: "unsubscribed",
      properties: { scope: listOnly ? "lists" : "all", list_ids: listIds, method, campaign_id: payload.m || null, delivery_id: payload.d || null },
    },
    { changedAt: !listOnly && contact.status !== "unsubscribed" && !BLOCKED.has(contact.status) ? Date.parse(now) : null },
  );
  await emitWebhook(db, projectId, "contact.unsubscribed", {
    contactId: contact.id,
    email: contact.email,
    scope: listOnly ? "lists" : "all",
    listIds,
    campaignId: payload.m || null,
    deliveryId: payload.d || null,
    method,
    unsubscribedAt: now,
  });
  return { status: listOnly ? "updated" : "unsubscribed" };
}
