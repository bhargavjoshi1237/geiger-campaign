import { assertUuid } from "@/lib/server/auth";
import { badRequest, handle, notFound, readJson } from "@/lib/server/http";
import { recordEvent } from "@/lib/events/record";
import { assertInAppEnabled, resolveSdkContact, resolveSdkProject } from "@/lib/channels/sdk";
import { limitByIp } from "@/lib/channels/limits";
import { requireAdminDb } from "@/lib/channels/route_context";

export const runtime = "nodejs";

const RANK = { queued: 0, sent: 1, delivered: 2, read: 3, opened: 3, clicked: 4 };
const EVENT = { read: "read", click: "clicked", dismiss: "dismissed" };
const STAMP = { read: "read_at", click: "clicked_at", dismiss: "dismissed_at" };

// Stamps the action once: only the first request to set the column gets the row back, so repeats aren't counted.
async function stampOnce(db, message, action, now) {
  const patch = {
    [STAMP[action]]: now,
    ...(action === "read" || message.read_at ? {} : { read_at: now }),
    ...(action === "dismiss" ? { status: "dismissed" } : message.status === "unread" ? { status: "read" } : {}),
  };
  const { data, error } = await db.from("in_app_messages").update(patch).eq("id", message.id).is(STAMP[action], null).select("id");
  if (error) console.error("[public.in_app.update]", error.message);
  return Boolean(data?.length);
}

async function countOnDelivery(db, deliveryId, { opened, clicked, now }) {
  const { data: delivery } = await db.from("deliveries").select("status, opened_at, open_count, click_count").eq("id", deliveryId).maybeSingle();
  if (!delivery) return;
  const next = clicked ? "clicked" : "read";
  const { error } = await db
    .from("deliveries")
    .update({
      ...((RANK[next] ?? 0) > (RANK[delivery.status] ?? 0) ? { status: next } : {}),
      ...(opened ? { opened_at: delivery.opened_at || now, open_count: Number(delivery.open_count || 0) + 1 } : {}),
      ...(clicked ? { clicked_at: now, click_count: Number(delivery.click_count || 0) + 1 } : {}),
    })
    .eq("id", deliveryId);
  if (error) console.error("[public.in_app.delivery]", error.message);
}

// In-app SDK: { key, user, hash, action: "read" | "click" | "dismiss" } for one message. Each counts once.
export async function POST(request, { params }) {
  return handle("public.in_app.update", async () => {
    limitByIp(request, "in_app_update", { limit: 120 });
    const { messageId } = await params;
    assertUuid(messageId, "message id");
    const db = requireAdminDb();
    const body = await readJson(request);
    const action = String(body.action || "");
    if (!Object.hasOwn(EVENT, action)) throw badRequest("action must be read, click or dismiss.");

    const { projectId } = await resolveSdkProject(db, request, body);
    await assertInAppEnabled(db, projectId);
    const { contact } = await resolveSdkContact(db, projectId, { user: body.user, hash: body.hash });
    const { data: message } = await db
      .from("in_app_messages")
      .select("*")
      .eq("project_id", projectId)
      .eq("contact_id", contact.id)
      .eq("id", messageId)
      .is("deleted_at", null)
      .maybeSingle();
    if (!message) throw notFound("No such message.");

    const now = new Date().toISOString();
    if (!(await stampOnce(db, message, action, now))) return { ok: true, counted: false };

    // A message that was clicked or closed was seen too.
    const opened = !message.read_at;
    if (message.delivery_id && (opened || action === "click")) {
      await countOnDelivery(db, message.delivery_id, { opened, clicked: action === "click", now });
    }
    await recordEvent(db, {
      projectId,
      contactId: contact.id,
      name: `in_app.${EVENT[action]}`,
      properties: { messageId: message.id, ...(action === "click" && message.cta?.url ? { url: message.cta.url } : {}) },
      source: "web",
      deliveryId: message.delivery_id,
      campaignId: message.campaign_id,
    });
    return { ok: true, counted: true };
  });
}
