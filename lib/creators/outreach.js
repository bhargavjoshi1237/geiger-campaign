import { dispatch } from "@/lib/messaging/dispatch";
import { isEmailConfigured } from "@/lib/email/client";
import { publicUrl } from "@/lib/server/urls";
import { isSigningConfigured, signToken, verifyToken } from "@/lib/server/tokens";
import { ApiError, badRequest, notConfigured, notFound } from "@/lib/server/http";
import { pagedSelect } from "@/lib/crm/paging";
import { retryDecision } from "@/lib/messaging/retry";
import { senderFields, sendOnRequest } from "@/lib/acquisition/server/sender";
import { linkCreatorContacts } from "./contacts";
import { TRY_AGAIN } from "./labels";
import { buildCreatorEmail, creatorEmailContext, creatorMergeData } from "./email";

// Creator outreach sequences (server-only, service-role or user db): start enrols the sequence's
// creators and sends what's due, the worker sends later steps as their waits elapse, and every send
// first checks for a reply (an inbound Inbox message from the creator's contact) or an opt-out.

const DAY = 86_400_000;
const CHUNK = 100;
const CREATOR_COLUMNS = "id, name, email, handles, status, contact_id, metadata";
const SENT_STATUSES = new Set(["queued", "sent", "delivered", "opened", "clicked", "read", "replied"]);
const OPTED_OUT_CONTACT = new Set(["unsubscribed", "complained"]);

const stepsOf = (seq) => (Array.isArray(seq?.steps) ? seq.steps : []);
const delayMs = (step) => Math.max(0, Number(step?.delayDays) || 0) * DAY;

async function log(db, seq, recipient, entry) {
  const { error } = await db.from("creator_outreach_steps_log").insert({
    project_id: seq.project_id,
    outreach_id: seq.id,
    recipient_id: recipient?.id ?? null,
    creator_id: recipient?.creator_id ?? null,
    step_index: recipient?.next_step ?? 0,
    occurred_at: new Date().toISOString(),
    ...entry,
  });
  if (error) console.error("[creators.outreach.log]", error.message);
}

// Creators by id in one project, each tied to the contact with the same email.
async function loadCreators(db, projectId, ids) {
  const unique = [...new Set(ids)].filter(Boolean);
  const rows = [];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const { data, error } = await db
      .from("creators")
      .select(CREATOR_COLUMNS)
      .eq("project_id", projectId)
      .in("id", unique.slice(i, i + CHUNK))
      .is("deleted_at", null);
    if (error) throw new ApiError(500, "Couldn't load the creators.");
    rows.push(...(data || []));
  }
  await linkCreatorContacts(db, projectId, rows);
  return new Map(rows.map((c) => [c.id, c]));
}

export async function startOutreach(db, { projectId, outreachId, now = new Date() }) {
  const { data: seq, error } = await db
    .from("creator_outreach")
    .select("*")
    .eq("project_id", projectId)
    .eq("id", outreachId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new ApiError(500, "Couldn't load the sequence.");
  if (!seq) throw notFound("Sequence not found.");

  const steps = stepsOf(seq);
  if (!steps.length) throw badRequest("Add at least one step before starting.");
  const incomplete = steps.findIndex((s) => !String(s?.subject || "").trim() || !String(s?.body || "").trim());
  if (incomplete !== -1) throw badRequest(`Step ${incomplete + 1} needs a subject and a message.`);
  const creatorIds = Array.isArray(seq.creator_ids) ? seq.creator_ids : [];
  if (!creatorIds.length) throw badRequest("Add creators to the sequence before starting.");
  if (!isEmailConfigured()) {
    throw notConfigured("Email delivery isn't configured (GEIGER_EMAIL_API_KEY), so outreach can't send yet.");
  }
  const { settings } = await creatorEmailContext(db, projectId);
  if (!senderFields(settings, { sender: seq.sender || {} }).replyTo) {
    throw badRequest("Add a Reply-to address first, here or in Channels, Email, so creators' answers reach you.");
  }

  const [creators, { data: existing, error: existingError }] = await Promise.all([
    loadCreators(db, projectId, creatorIds),
    pagedSelect(() => db.from("creator_outreach_recipients").select("creator_id").eq("outreach_id", outreachId).order("id", { ascending: true }), 20_000),
  ]);
  if (existingError) throw new ApiError(500, "Couldn't load who is already in this sequence.");
  const enrolled = new Set((existing || []).map((r) => r.creator_id));
  const firstDue = new Date(now.getTime() + delayMs(steps[0])).toISOString();
  const skipped = { noEmail: 0, optedOut: 0, declined: 0 };
  const fresh = [];
  for (const c of creators.values()) {
    if (enrolled.has(c.id)) continue;
    if (!c.email) skipped.noEmail += 1;
    else if (c.metadata?.outreachOptOut) skipped.optedOut += 1;
    else if (c.status === "declined") skipped.declined += 1;
    else fresh.push({ project_id: projectId, outreach_id: outreachId, creator_id: c.id, status: "active", next_step: 0, next_due_at: firstDue });
  }
  if (fresh.length) {
    const { error: insertError } = await db.from("creator_outreach_recipients").insert(fresh);
    if (insertError) throw new ApiError(500, "Couldn't enrol the creators.");
  }
  if (!enrolled.size && !fresh.length) throw badRequest("None of these creators can be emailed (missing email, opted out or declined).");

  const { error: updateError } = await db
    .from("creator_outreach")
    .update({ status: "active", started_at: seq.started_at || now.toISOString(), completed_at: null, metadata: { ...(seq.metadata || {}), pausedReason: null } })
    .eq("id", outreachId);
  if (updateError) throw new ApiError(500, "Couldn't start the sequence.");

  const processed = await processOutreach(db, { now, outreachIds: [outreachId], deadline: Date.now() + 20_000, limit: 25 });
  const { data: fresher } = await db.from("creator_outreach").select("*").eq("id", outreachId).maybeSingle();
  return { outreach: fresher, enrolled: fresh.length, skipped, processed };
}

export async function stopOutreach(db, { projectId, outreachId }) {
  const { data, error } = await db
    .from("creator_outreach")
    .update({ status: "paused" })
    .eq("project_id", projectId)
    .eq("id", outreachId)
    .is("deleted_at", null)
    .select("*")
    .maybeSingle();
  if (error) throw new ApiError(500, "Couldn't pause the sequence.");
  if (!data) throw notFound("Sequence not found.");
  return { outreach: data };
}

// Replies, opt-outs and bounces that end a recipient's sequence before the next send.
async function detectStops(db, seq, due, creators, { replies = seq.stop_on_reply !== false } = {}) {
  const stops = new Map();
  const contactIds = [...new Set(due.map((r) => creators.get(r.creator_id)?.contact_id).filter(Boolean))];

  const [contactsRes, conversationsRes] = await Promise.all([
    contactIds.length ? db.from("contacts").select("id, status").in("id", contactIds) : { data: [] },
    contactIds.length && replies
      ? db.from("conversations").select("id, contact_id").eq("project_id", seq.project_id).in("contact_id", contactIds).is("deleted_at", null)
      : { data: [] },
  ]);
  // Never send on a failed check: this creator may have replied or unsubscribed.
  if (contactsRes.error || conversationsRes.error) throw new ApiError(500, "Couldn't check for replies.");
  const contactStatus = new Map((contactsRes.data || []).map((c) => [c.id, c.status]));

  const lastInbound = new Map();
  const conversations = conversationsRes.data || [];
  if (conversations.length) {
    const since = new Date(Math.min(...due.map((r) => Date.parse(r.created_at) || Date.now()))).toISOString();
    const contactOf = new Map(conversations.map((c) => [c.id, c.contact_id]));
    const { data: messages, error: messagesError } = await db
      .from("conversation_messages")
      .select("conversation_id, sent_at")
      .in("conversation_id", [...contactOf.keys()])
      .eq("direction", "inbound")
      .gte("sent_at", since)
      .order("sent_at", { ascending: false })
      .limit(1000);
    if (messagesError) throw new ApiError(500, "Couldn't check for replies.");
    for (const m of messages || []) {
      const contactId = contactOf.get(m.conversation_id);
      if (contactId && !lastInbound.has(contactId)) lastInbound.set(contactId, m.sent_at);
    }
  }

  for (const r of due) {
    const creator = creators.get(r.creator_id);
    if (!creator) {
      stops.set(r.id, { status: "stopped", reason: "creator_removed" });
      continue;
    }
    if (creator.metadata?.outreachOptOut) {
      stops.set(r.id, { status: "opted_out", reason: "opt_out_link" });
      continue;
    }
    if (creator.status === "declined") {
      stops.set(r.id, { status: "stopped", reason: "declined" });
      continue;
    }
    const status = contactStatus.get(creator.contact_id);
    if (OPTED_OUT_CONTACT.has(status)) {
      stops.set(r.id, { status: "opted_out", reason: `contact_${status}` });
      continue;
    }
    if (status === "bounced") {
      stops.set(r.id, { status: "failed", reason: "bounced" });
      continue;
    }
    const inboundAt = lastInbound.get(creator.contact_id);
    if (inboundAt && r.last_sent_at && Date.parse(inboundAt) >= Date.parse(r.last_sent_at)) {
      stops.set(r.id, { status: "replied", reason: "reply", at: inboundAt });
    }
  }
  return stops;
}

async function endRecipient(db, seq, r, { status, reason, at }) {
  const patch = { status, stopped_reason: reason, next_due_at: null };
  if (status === "replied") patch.replied_at = at || new Date().toISOString();
  await db.from("creator_outreach_recipients").update(patch).eq("id", r.id);
  const event = status === "replied" ? "replied" : status === "opted_out" ? "opted_out" : status === "completed" ? "completed" : "stopped";
  await log(db, seq, r, { event, error: status === "failed" ? reason : null });
}

async function sendStep(db, { seq, recipient, creator, step, ctx }) {
  const mergeData = creatorMergeData(creator, {
    brand_name: ctx.brandName,
    sender_name: seq.sender?.fromName || ctx.settings?.sending?.fromName || ctx.brandName,
  });
  const optOutUrl = isSigningConfigured()
    ? publicUrl(`/api/projects/${seq.project_id}/creators/outreach/opt-out`, {
        t: signToken({ k: "creator_optout", r: recipient.id }, { ttlDays: 365 }),
      })
    : "";
  const footer = optOutUrl ? "" : "Not interested? Reply and let us know. We won't follow up.";
  const email = buildCreatorEmail({ subject: step.subject, body: step.body, mergeData, brand: ctx.settings?.branding || {}, footer, unsubscribeUrl: optOutUrl });

  // "Try again" on the screen marks the recipient, so this one send may repeat a failed attempt.
  const send = recipient.stopped_reason === TRY_AGAIN ? sendOnRequest : dispatch;
  return send({
    db,
    projectId: seq.project_id,
    channel: "email",
    to: creator.email,
    contactId: creator.contact_id || null,
    source: { type: "creator_outreach", id: seq.id },
    idempotencyKey: `creator-outreach:${recipient.id}:${recipient.next_step}`,
    retry: "auto",
    message: { ...email, ...senderFields(ctx.settings, { sender: seq.sender || {}, fallbackName: ctx.brandName }), label: "campaign.creator_outreach" },
    metadata: { creatorId: creator.id, outreachId: seq.id, step: recipient.next_step },
  });
}

// Emails the given recipients of one sequence, oldest due first.
async function processSequence(db, seq, ids, { now, deadline, contexts }) {
  const out = { sent: 0, failed: 0, replied: 0, optedOut: 0, completed: 0 };
  const steps = stepsOf(seq);
  // Read again: someone may have replied, opted out or been emailed since the list of due steps was made.
  const { data: due, error } = await db
    .from("creator_outreach_recipients")
    .select("*")
    .in("id", ids)
    .eq("status", "active")
    .is("deleted_at", null)
    .lte("next_due_at", now.toISOString())
    .order("next_due_at", { ascending: true });
  if (error) throw new ApiError(500, "Couldn't load the creators.");

  if (due?.length) {
    const creators = await loadCreators(db, seq.project_id, due.map((r) => r.creator_id));
    const stops = await detectStops(db, seq, due, creators);
    if (!contexts.has(seq.project_id)) contexts.set(seq.project_id, await creatorEmailContext(db, seq.project_id));
    const ctx = contexts.get(seq.project_id);

    for (const r of due) {
      if (Date.now() > deadline) break;
      const stop = stops.get(r.id);
      if (stop) {
        await endRecipient(db, seq, r, stop);
        if (stop.status === "replied") out.replied += 1;
        else if (stop.status === "opted_out") out.optedOut += 1;
        else if (stop.status === "failed") out.failed += 1;
        continue;
      }
      const creator = creators.get(r.creator_id);
      const step = steps[r.next_step];
      if (!step) {
        await endRecipient(db, seq, r, { status: "completed", reason: null });
        out.completed += 1;
        continue;
      }
      if (!creator.email) {
        await endRecipient(db, seq, r, { status: "failed", reason: "no_email" });
        out.failed += 1;
        continue;
      }

      const result = await sendStep(db, { seq, recipient: r, creator, step, ctx });
      if (result.status === "not_sent") {
        // Delivery isn't configured: pause rather than burn through every recipient.
        await log(db, seq, r, { event: "not_sent", delivery_id: result.deliveryId || null, subject: step.subject, error: result.error });
        await db
          .from("creator_outreach")
          .update({ status: "paused", metadata: { ...(seq.metadata || {}), pausedReason: result.error || "Email couldn't be sent." } })
          .eq("id", seq.id);
        out.failed += 1;
        break;
      }
      const again = result.status === "failed" ? retryDecision({ channel: "email", ...result }) : { retry: false };
      if (again.retry) {
        // A temporary problem: leave the creator in the sequence and try on a later run.
        await db.from("creator_outreach_recipients").update({ next_due_at: new Date(Date.now() + again.delayMs).toISOString(), stopped_reason: null }).eq("id", r.id);
        continue;
      }
      if (!SENT_STATUSES.has(result.status)) {
        await log(db, seq, r, { event: "failed", delivery_id: result.deliveryId || null, subject: step.subject, error: result.error });
        await db.from("creator_outreach_recipients").update({ status: "failed", stopped_reason: String(result.error || "send_failed").slice(0, 200), next_due_at: null }).eq("id", r.id);
        out.failed += 1;
        continue;
      }

      const sentAt = new Date();
      const next = steps[r.next_step + 1];
      await log(db, seq, r, { event: "sent", delivery_id: result.deliveryId || null, subject: step.subject });
      await db
        .from("creator_outreach_recipients")
        .update({
          next_step: r.next_step + 1,
          last_sent_at: sentAt.toISOString(),
          next_due_at: next ? new Date(sentAt.getTime() + delayMs(next)).toISOString() : null,
          status: next ? "active" : "completed",
          stopped_reason: null,
        })
        .eq("id", r.id);
      if (creator.status === "prospect") {
        await db.from("creators").update({ status: "contacted" }).eq("id", creator.id).eq("status", "prospect");
        creator.status = "contacted";
      }
      out.sent += 1;
      if (!next) out.completed += 1;
    }
  }

  if (due.length) await refreshOutreachStats(db, seq, { now });
  return out;
}

const activeSequence = (db, id) => db.from("creator_outreach").select("*").eq("id", id).eq("status", "active").is("deleted_at", null).maybeSingle();

// Every step that is due in these sequences, the longest waiting first -> [{ id, outreach_id, next_due_at }].
async function loadDue(db, sequenceIds, now) {
  const due = [];
  for (let i = 0; i < sequenceIds.length; i += CHUNK) {
    const { data, error } = await pagedSelect(
      () =>
        db
          .from("creator_outreach_recipients")
          .select("id, outreach_id, next_due_at")
          .in("outreach_id", sequenceIds.slice(i, i + CHUNK))
          .eq("status", "active")
          .is("deleted_at", null)
          .lte("next_due_at", now.toISOString())
          .order("next_due_at", { ascending: true })
          .order("id", { ascending: true }),
      20_000,
    );
    if (error) throw new Error(error.message);
    due.push(...data);
  }
  return due.sort((a, b) => Date.parse(a.next_due_at) - Date.parse(b.next_due_at));
}

// Sends what is due across all active sequences until the time or `limit` is up; used by the worker and by start.
export async function processOutreach(db, { now = new Date(), deadline = Infinity, outreachIds = null, limit = Infinity } = {}) {
  // Active sequences simply wait until email is configured; sending now would burn each step's key.
  if (!isEmailConfigured()) return { skipped: "email_not_configured" };
  const { data: active, error } = await pagedSelect(() => {
    const query = db.from("creator_outreach").select("id").eq("status", "active").is("deleted_at", null).order("id", { ascending: true });
    return outreachIds ? query.in("id", outreachIds) : query;
  }, 20_000);
  let due;
  try {
    if (error) throw new Error(error.message);
    due = (await loadDue(db, active.map((s) => s.id), now)).slice(0, limit);
  } catch (e) {
    console.error("[creators.outreach.process]", e.message);
    return { error: "load_failed" };
  }
  const summary = { sequences: 0, sent: 0, failed: 0, replied: 0, optedOut: 0, completed: 0 };
  const contexts = new Map();
  const worked = new Set();
  for (let i = 0; i < due.length && Date.now() <= deadline; i += CHUNK) {
    const bySequence = new Map();
    for (const r of due.slice(i, i + CHUNK)) bySequence.set(r.outreach_id, [...(bySequence.get(r.outreach_id) || []), r.id]);
    for (const [id, ids] of bySequence) {
      if (Date.now() > deadline) break;
      worked.add(id);
      try {
        const { data: seq } = await activeSequence(db, id);
        if (!seq) continue;
        const out = await processSequence(db, seq, ids, { now, deadline, contexts });
        for (const key of Object.keys(out)) summary[key] += out[key];
      } catch (e) {
        console.error("[creators.outreach.sequence]", id, e);
      }
    }
  }
  summary.sequences = worked.size;

  // A sequence with nobody left to email is finished.
  for (const { id } of active) {
    if (Date.now() > deadline) break;
    if (worked.has(id)) continue;
    const { count, error: countError } = await db
      .from("creator_outreach_recipients")
      .select("id", { count: "exact", head: true })
      .eq("outreach_id", id)
      .eq("status", "active")
      .is("deleted_at", null);
    const { data: seq } = count || countError ? {} : await activeSequence(db, id);
    if (seq) await refreshOutreachStats(db, seq, { now });
  }
  return summary;
}

// Marks creators who replied in the last 30 days, including after their last step (worker, every tick).
export async function sweepOutreachReplies(db, { now = new Date(), deadline = Infinity } = {}) {
  const since = new Date(now.getTime() - 30 * DAY).toISOString();
  const { data: rows, error } = await pagedSelect(
    () =>
      db
        .from("creator_outreach_recipients")
        .select("*")
        .in("status", ["active", "completed"])
        .is("deleted_at", null)
        .gte("last_sent_at", since)
        .order("last_sent_at", { ascending: false })
        .order("id", { ascending: true }),
    5000,
  );
  if (error) {
    console.error("[creators.outreach.replies]", error.message);
    return { error: "load_failed" };
  }
  const bySequence = new Map();
  for (const r of rows || []) bySequence.set(r.outreach_id, [...(bySequence.get(r.outreach_id) || []), r]);
  let replied = 0;
  for (const [outreachId, recipients] of bySequence) {
    if (Date.now() > deadline) break;
    const { data: seq } = await db.from("creator_outreach").select("*").eq("id", outreachId).is("deleted_at", null).maybeSingle();
    if (!seq) continue;
    // With "stop on reply" off, a creator still in the sequence keeps getting its emails.
    const open = recipients.filter((r) => r.status === "completed" || seq.stop_on_reply !== false);
    let changed = 0;
    for (let i = 0; i < open.length; i += CHUNK) {
      const chunk = open.slice(i, i + CHUNK);
      const creators = await loadCreators(db, seq.project_id, chunk.map((r) => r.creator_id));
      const stops = await detectStops(db, seq, chunk, creators, { replies: true });
      for (const r of chunk) {
        const stop = stops.get(r.id);
        if (stop?.status !== "replied") continue;
        await endRecipient(db, seq, r, stop);
        changed += 1;
      }
    }
    if (changed) await refreshOutreachStats(db, seq, { now });
    replied += changed;
  }
  return { replied };
}

// Recomputes a sequence's rollups; an active sequence with nobody left to email is completed.
export async function refreshOutreachStats(db, seq, { now = new Date() } = {}) {
  const [{ data: recipients }, { count: sent }] = await Promise.all([
    pagedSelect(() => db.from("creator_outreach_recipients").select("status").eq("outreach_id", seq.id).is("deleted_at", null).order("id", { ascending: true }), 20_000),
    db.from("creator_outreach_steps_log").select("id", { count: "exact", head: true }).eq("outreach_id", seq.id).eq("event", "sent"),
  ]);
  if (!recipients) return null;
  const rows = recipients || [];
  const countOf = (status) => rows.filter((r) => r.status === status).length;
  const stats = {
    enrolled: rows.length,
    active: countOf("active"),
    sent: sent || 0,
    failed: countOf("failed"),
    replied: countOf("replied"),
    optedOut: countOf("opted_out"),
    completed: countOf("completed"),
  };
  const patch = { stats };
  if (seq.status === "active" && rows.length && !stats.active) {
    patch.status = "completed";
    patch.completed_at = now.toISOString();
  }
  await db.from("creator_outreach").update(patch).eq("id", seq.id);
  return stats;
}

// --- Opt-out link (public, signed token) ---------------------------------------------------------

export async function loadOptOut(db, projectId, token) {
  const payload = verifyToken(token, "creator_optout");
  if (!payload?.r) return null;
  const { data: recipient } = await db
    .from("creator_outreach_recipients")
    .select("id, project_id, outreach_id, creator_id, status, next_step")
    .eq("id", payload.r)
    .eq("project_id", projectId)
    .maybeSingle();
  if (!recipient) return null;
  const { data: creator } = await db.from("creators").select("id, name, email, contact_id, metadata").eq("project_id", projectId).eq("id", recipient.creator_id).maybeSingle();
  const { brandName } = await creatorEmailContext(db, projectId);
  return { recipient, creator, brandName, already: Boolean(creator?.metadata?.outreachOptOut) };
}

// Stops every outreach to this creator in the project and records the email opt-out on their contact.
export async function applyOptOut(db, projectId, token, { now = new Date(), ip = null, userAgent = null } = {}) {
  const found = await loadOptOut(db, projectId, token);
  if (!found) return null;
  const { recipient, creator } = found;
  const at = now.toISOString();
  if (creator) await linkCreatorContacts(db, projectId, [creator]);
  if (creator && !found.already) {
    await db.from("creators").update({ metadata: { ...(creator.metadata || {}), outreachOptOut: true, outreachOptOutAt: at } }).eq("id", creator.id);
  }
  const { data: active } = await db
    .from("creator_outreach_recipients")
    .update({ status: "opted_out", stopped_reason: "opt_out_link", next_due_at: null })
    .eq("project_id", projectId)
    .eq("creator_id", recipient.creator_id)
    .eq("status", "active")
    .select("id, outreach_id, creator_id, next_step");
  const seqIds = new Set([recipient.outreach_id, ...(active || []).map((r) => r.outreach_id)]);
  if (!found.already) {
    await log(db, { id: recipient.outreach_id, project_id: projectId }, recipient, { event: "opted_out", metadata: { via: "link" } });
  }
  if (creator?.contact_id && !found.already) {
    const { error } = await db.from("contact_consents").insert({
      project_id: projectId,
      contact_id: creator.contact_id,
      channel: "email",
      status: "opted_out",
      source: "creator_outreach",
      proof: { recipientId: recipient.id, at },
      ip,
      user_agent: userAgent,
      captured_at: at,
    });
    if (error) console.error("[creators.outreach.optOut.consent]", error.message);
  }
  const { data: sequences } = await db.from("creator_outreach").select("*").in("id", [...seqIds]);
  for (const seq of sequences || []) await refreshOutreachStats(db, seq, { now });
  return { ...found, already: found.already };
}
