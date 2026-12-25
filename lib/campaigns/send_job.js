import { isSuppressed, loadSuppressionIndex, matchSegments, resolveAudience } from "@/lib/audience/resolve";
import { loadSegments } from "@/lib/audience/server_data";
import { getDailySendCap } from "@/lib/deliverability/warmup";
import { loadEmailIdentity } from "@/lib/email/identity";
import { loadConnection } from "@/lib/messaging/connections";
import { dispatch } from "@/lib/messaging/dispatch";
import { loadMarketingRules, marketingDecision, nextAllowedTime, recentMarketingCounts } from "@/lib/messaging/marketing_policy";
import { STALE_QUEUED_MS, retryDecision } from "@/lib/messaging/retry";
import { emitWebhook } from "@/lib/webhooks/emit";
import { boundedNumber } from "@/lib/workspace/bounded_number";
import { abPlan, assignVariant, chooseWinner } from "./ab_send";
import { messageContext, recipientMessage } from "./messages";
import { CONVERSION_EVENTS, refreshCampaignMetrics, selectAll } from "./metrics";
import { buildCampaignReport } from "./report";
import { isStalled, recipientDueAt, resolveStrategy } from "./schedule_rules";
import { countDue, countOpen, failureReasons, recountJob } from "./send_progress";
import { buildOpenProfiles, safeTimeZone } from "./send_time";
import { loadSendTimeSettings } from "./send_time_settings";

// Works one send job (server-only, service-role db): snapshots the audience into campaign_send_recipients
// with a due time each, then claims due recipients in bounded batches and hands each to dispatch(), whose
// key campaign:<id>:<contact> guarantees a contact never gets the same campaign twice. One worker holds
// the job's lease at a time, and it looks again every few seconds whether someone paused or cancelled.

export const LIVE_JOB = ["preparing", "sending", "waiting", "paused"];
export const ACTIVE_JOB = ["preparing", "sending", "waiting"];
export const SENT_STATUSES = new Set(["sent", "delivered", "opened", "clicked", "read", "replied", "bounced", "complained", "unsubscribed"]);
const BATCH = 50;
export const CONCURRENCY = 5;
const CHUNK = 500;
// .in() filters travel in the URL; keep id lists short.
const IN_CHUNK = 150;
// Only the lease holder claims recipients, so an older claim belongs to a run that died.
const STALE_CLAIM_MS = 60_000;
const STOP_CHECK_MS = 3_000;
const HOUR_MS = 3_600_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALLED = "Sending stopped for more than a day, so it was paused. Resume to send to the remaining recipients.";

export const iso = (value = Date.now()) => new Date(value).toISOString();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const chunks = (items, size = CHUNK) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

// Campaign metadata with the last launch problem set or cleared; the list and editor show it.
export const withSendError = (campaign, message) => ({ metadata: { ...(campaign.metadata || {}), sendError: message ? String(message).slice(0, 500) : null } });

const TIMING_LIMITS = [["windowHours", 1, 72], ["fallbackHour", 0, 23], ["minOpens", 1, 100]];

// The timing saved on a campaign. The browser writes it, so only plain values count and numbers stay in range: one odd
// campaign must not stop or stall the sends of all the others.
export function savedTiming(campaign) {
  const saved = campaign.send_strategy && typeof campaign.send_strategy === "object" ? campaign.send_strategy : {};
  const timing = Object.fromEntries(Object.entries(saved).filter(([, value]) => ["string", "number", "boolean"].includes(typeof value)));
  for (const [key, min, max] of TIMING_LIMITS) if (key in timing) timing[key] = boundedNumber(timing[key], min, max, null);
  return timing;
}

export async function mapPool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

// The marketing rules a campaign's channel sends under.
export function rulesFor(db, campaign, identity, connectionId = null) {
  const channel = campaign.channel || "email";
  return loadMarketingRules(db, {
    projectId: campaign.project_id,
    channel,
    connectionId: channel === "email" ? identity.sender.connectionId : connectionId,
    settings: identity.settings,
  });
}

// --- Preparation (audience snapshot) ------------------------------------------------------

async function openProfiles(db, projectId, channel) {
  const since = iso(Date.now() - 180 * 86_400_000);
  const rows = await selectAll(
    () =>
      db
        .from("deliveries")
        .select("contact_id, opened_at")
        .eq("project_id", projectId)
        .eq("channel", channel)
        .not("opened_at", "is", null)
        .gte("created_at", since)
        .order("created_at", { ascending: false }),
    { max: 50_000 },
  );
  return buildOpenProfiles(rows);
}

async function failJob(db, job, campaign, message) {
  await db.from("campaign_sends").update({ status: "failed", error: message, completed_at: iso() }).eq("id", job.id);
  await db.from("campaigns").update({ status: "failed", ...withSendError(campaign, message) }).eq("id", campaign.id).in("status", ["sending", "paused"]);
  return null;
}

// Returns the prepared job, or null when there is nothing to send or it was paused or cancelled meanwhile.
async function prepareJob(db, job, campaign, { identity, rules, audience = null }) {
  const projectId = campaign.project_id;
  const channel = campaign.channel || "email";
  const rows = audience || (await resolveAudience(db, projectId, campaign.audience || {}, { channel }));
  if (!rows?.length) return failJob(db, job, campaign, "No one in this audience can receive this campaign.");

  const plan = job.strategy?.mode ? job.strategy : resolveStrategy(savedTiming(campaign), null, await loadSendTimeSettings(db, projectId));
  const workspaceZone = safeTimeZone(identity.settings.general?.timezone);
  const scheduledFor = job.scheduled_for ? new Date(job.scheduled_for) : null;
  const start = new Date(Math.max(Date.now(), scheduledFor?.getTime() || 0));
  const profiles = plan.mode === "optimized" ? await openProfiles(db, projectId, channel) : null;
  const ab = abPlan(campaign);

  // Sending a campaign again is a person asking for another try, so messages that failed before go out again too.
  const { count: earlier } = await db.from("campaign_sends").select("id", { count: "exact", head: true }).eq("campaign_id", campaign.id).neq("id", job.id);
  const metadata = earlier ? { retry: "manual" } : {};

  let lastTestDue = start.getTime();
  const records = rows.map((contact) => {
    const base = { project_id: projectId, send_id: job.id, campaign_id: campaign.id, contact_id: contact.id, address: String(contact.address), metadata };
    const { variant, held } = assignVariant(ab, contact.id, campaign.id);
    if (held) return { ...base, variant: null, status: "held", due_at: null };
    const due = nextAllowedTime(recipientDueAt(contact, { plan, start, profiles, workspaceZone, scheduledFor }), rules, contact.timezone);
    lastTestDue = Math.max(lastTestDue, due.getTime());
    return { ...base, variant, status: "pending", due_at: iso(due) };
  });

  for (const batch of chunks(records)) {
    const { error } = await db.from("campaign_send_recipients").upsert(batch, { onConflict: "send_id,contact_id", ignoreDuplicates: true });
    if (error) {
      console.error("[campaigns.send.prepare]", error.message);
      return null;
    }
  }

  const patch = { total: rows.length, started_at: job.started_at || iso(), strategy: plan };
  if (ab) patch.ab = { ...(job.ab || {}), decideAt: iso(lastTestDue + boundedNumber(ab.durationHours, 1, 168, 4) * HOUR_MS) };
  await db.from("campaign_sends").update(patch).eq("id", job.id);
  const { data } = await db.from("campaign_sends").update({ status: "sending" }).eq("id", job.id).in("status", ACTIVE_JOB).select("*").maybeSingle();
  return data || null;
}

// --- Lease and stop checks ------------------------------------------------------------------

async function claimLease(db, jobId, lease, waitMs = 0) {
  const giveUpAt = Date.now() + waitMs;
  for (;;) {
    const { data } = await db
      .from("campaign_sends")
      .update({ lease_until: lease })
      .eq("id", jobId)
      .in("status", ACTIVE_JOB)
      .or(`lease_until.is.null,lease_until.lt."${iso()}"`)
      .select("*")
      .maybeSingle();
    if (data) return data;
    if (Date.now() >= giveUpAt) return null;
    await sleep(2_000);
  }
}

// Whether this run should stop handing out messages: out of time, paused or cancelled.
function stopChecker(db, job, deadline) {
  let stopped = false;
  let checkedAt = 0;
  let checking = null;
  const look = async () => {
    const [{ data: row }, { data: campaign }] = await Promise.all([
      db.from("campaign_sends").select("status").eq("id", job.id).maybeSingle(),
      db.from("campaigns").select("status, deleted_at").eq("id", job.campaign_id).maybeSingle(),
    ]);
    if ((row && !ACTIVE_JOB.includes(row.status)) || (campaign && (campaign.deleted_at || ["paused", "cancelled"].includes(campaign.status)))) stopped = true;
    checkedAt = Date.now();
    return stopped;
  };
  return async () => {
    if (stopped || Date.now() > deadline) return true;
    if (Date.now() - checkedAt < STOP_CHECK_MS) return false;
    checking ??= look().finally(() => {
      checking = null;
    });
    return checking;
  };
}

// --- Sending ------------------------------------------------------------------------------

async function loadContacts(db, ids) {
  const map = new Map();
  for (const batch of chunks([...new Set(ids)], IN_CHUNK)) {
    const { data, error } = await db.from("contacts").select("*").in("id", batch);
    if (error) throw new Error(error.message);
    for (const row of data || []) map.set(row.id, row);
  }
  return map;
}

// Who of these people left the campaign's lists since the send was prepared: they were in one, and are in none now.
// Someone who also matches one of its segments still gets it.
async function leftLists(db, campaign, contacts) {
  const { all, segmentIds } = campaign.audience || {};
  const listIds = (Array.isArray(campaign.audience?.listIds) ? campaign.audience.listIds : []).filter((id) => UUID.test(id));
  const left = new Set();
  if (all === true || !listIds.length || !contacts.size) return left;
  const stays = new Set();
  const rows = await selectAll(() => db.from("list_members").select("id, contact_id, status, deleted_at").in("list_id", listIds).in("contact_id", [...contacts.keys()]).order("id"));
  for (const row of rows) (row.status === "subscribed" && !row.deleted_at ? stays : left).add(row.contact_id);
  for (const id of stays) left.delete(id);
  if (left.size && Array.isArray(segmentIds) && segmentIds.length) {
    const segments = await loadSegments(db, campaign.project_id, segmentIds.filter((id) => UUID.test(id)));
    for (const id of await matchSegments(db, campaign.project_id, [...left].map((contactId) => contacts.get(contactId)), segments)) left.delete(id);
  }
  return left;
}

// Sends to one claimed recipient. -> sent | failed | uncertain | skipped | later
async function sendOne(db, recipient, contact, ctx) {
  const { campaign } = ctx;
  const channel = campaign.channel || "email";
  const save = async (patch) => {
    const { error } = await db.from("campaign_send_recipients").update(patch).eq("id", recipient.id).eq("status", "sending");
    if (error) console.error("[campaigns.send.recipient]", error.message);
  };
  const finish = async (status, error = null, extra = {}) => {
    await save({ status, error: error ? String(error).slice(0, 500) : null, processed_at: iso(), ...extra });
    return status;
  };
  const later = async (dueAt, reason = null, extra = {}) => {
    await save({ status: "pending", due_at: iso(dueAt), claimed_at: null, error: reason ? String(reason).slice(0, 500) : null, ...extra });
    return "later";
  };

  if (await ctx.stopped()) return later(recipient.due_at || Date.now(), recipient.error);
  if (!contact || contact.deleted_at) return finish("skipped", "The contact was deleted.");
  if (contact.status !== "subscribed") return finish("skipped", `The contact is ${contact.status}.`);
  if (isSuppressed(ctx.suppressions, channel, recipient.address)) return finish("skipped", "The address is on the suppression list.");
  if (ctx.left.has(contact.id)) return finish("skipped", "The contact left the list before their message went out.");

  const decision = await marketingDecision(db, {
    rules: ctx.rules,
    projectId: campaign.project_id,
    channel,
    contact,
    weeklyCount: ctx.weekly.get(contact.id) || 0,
    connectionId: ctx.rulesConnectionId,
  });
  if (decision.action === "later") return later(decision.at, decision.reason);
  if (decision.action === "skip") return finish("skipped", decision.reason);

  const manual = recipient.metadata?.retry === "manual";
  const result = await dispatch({
    db,
    projectId: campaign.project_id,
    channel,
    to: recipient.address,
    contactId: contact.id,
    connectionId: ctx.connectionId,
    source: { type: "campaign", id: campaign.id },
    campaignId: campaign.id,
    variant: recipient.variant,
    idempotencyKey: `campaign:${campaign.id}:${contact.id}`,
    message: recipientMessage(ctx, contact, recipient.variant),
    metadata: { sendId: recipient.send_id },
    retry: manual ? "manual" : "auto",
  });
  const extra = {
    delivery_id: result?.deliveryId || null,
    metadata: { ...(recipient.metadata || {}), retry: null, attempts: Number(result?.attempts) || 1 },
  };
  if (SENT_STATUSES.has(result?.status)) return finish("sent", null, extra);
  if (result?.optedOut) return finish("skipped", result.error, extra);
  // Another run handed this one over moments ago; look at its outcome once that is settled.
  if (result?.status === "queued" && !result.error) return later(Date.now() + STALE_QUEUED_MS + 60_000, "Waiting for the provider's answer.", extra);

  const retry = retryDecision({
    channel,
    uncertain: Boolean(result?.uncertain),
    temporary: Boolean(result?.temporary),
    error: result?.error,
    attempts: Number(result?.attempts) || 1,
    firstAttemptAt: result?.firstAttemptAt,
  });
  // not_sent is a refusal (no connection, opted out), so waiting wouldn't change it.
  if (retry.retry && result?.status !== "not_sent") return later(Date.now() + retry.delayMs, result?.error, extra);
  return finish(result?.uncertain ? "uncertain" : "failed", result?.error || "The message couldn't be sent.", extra);
}

async function releaseClaims(db, jobId, refine = (q) => q) {
  await refine(db.from("campaign_send_recipients").update({ status: "pending", claimed_at: null, due_at: iso() }).eq("send_id", jobId).eq("status", "sending"));
}

async function claimBatch(db, jobId, size) {
  const now = iso();
  const { data: due, error } = await db
    .from("campaign_send_recipients")
    .select("id")
    .eq("send_id", jobId)
    .eq("status", "pending")
    .lte("due_at", now)
    .order("due_at")
    .limit(size);
  if (error) throw new Error(error.message);
  if (!due?.length) return [];
  const { data: claimed } = await db
    .from("campaign_send_recipients")
    .update({ status: "sending", claimed_at: now })
    .in("id", due.map((r) => r.id))
    .eq("status", "pending")
    .select("*");
  return claimed || [];
}

// The winner on the deliveries so far, or null while test messages are still going out.
async function pickWinner(db, job, campaign, plan) {
  const { count: unsent, error } = await db
    .from("campaign_send_recipients")
    .select("id", { count: "exact", head: true })
    .eq("send_id", job.id)
    .in("status", ["pending", "sending"])
    .not("variant", "is", null);
  if (error) throw new Error(error.message);
  if (unsent) return null;

  const [deliveries, events] = await Promise.all([
    selectAll(() =>
      db
        .from("deliveries")
        .select("id, contact_id, status, source_type, variant, opened_at, clicked_at, bounced_at")
        .eq("campaign_id", campaign.id)
        .not("variant", "is", null)
        .order("id"),
    ),
    selectAll(() =>
      db
        .from("tracked_events")
        .select("id, name, contact_id, delivery_id, revenue, properties")
        .eq("campaign_id", campaign.id)
        .in("name", CONVERSION_EVENTS)
        .order("id"),
    ),
  ]);
  const { variants } = buildCampaignReport({ deliveries, events });
  const winner = chooseWinner(plan, variants);
  return { winner: winner.key, uplift: winner.uplift, tied: winner.tied, decidedAt: iso(), results: variants };
}

// Puts everyone who waited for the winner in line for it, a page at a time. -> true once nobody is waiting any more.
async function releaseHeld(db, job, campaign, winner, deadline) {
  // The chosen date has passed by now, so the rest follows the same local time or best hour from here on.
  const strategy = { ...(job.strategy || { mode: "now" }), date: null };
  const perContact = strategy.mode === "optimized" || strategy.mode === "timezone";
  const start = new Date();
  let timing = null;
  let last = null;
  for (;;) {
    const { data: held, error } = await db.from("campaign_send_recipients").select("*").eq("send_id", job.id).eq("status", "held").order("id").limit(CHUNK);
    if (error) throw new Error(error.message);
    if (!held?.length) return true;
    // Out of time, or the same page came back: the next run goes on from here.
    if (Date.now() > deadline || held[0].id === last) return false;
    last = held[0].id;
    timing ??= {
      profiles: strategy.mode === "optimized" ? await openProfiles(db, campaign.project_id, campaign.channel || "email") : null,
      workspaceZone: safeTimeZone((await loadEmailIdentity(db, campaign.project_id)).settings.general?.timezone),
    };
    const contacts = perContact ? await loadContacts(db, held.map((r) => r.contact_id)) : new Map();
    const released = held.map((r) => {
      const due = recipientDueAt(contacts.get(r.contact_id) || { id: r.contact_id }, { plan: strategy, start, ...timing });
      return { ...r, status: "pending", variant: winner, due_at: iso(due) };
    });
    const { error: releaseError } = await db.from("campaign_send_recipients").upsert(released, { onConflict: "id" });
    if (releaseError) throw new Error(releaseError.message);
  }
}

// After the test window: picks the winner and releases the remainder. The test only counts as decided once everyone who
// was waiting is released, so a run that breaks off is finished by the next one, for the same winner.
export async function decideWinner(db, job, campaign, { deadline = Infinity } = {}) {
  const plan = abPlan(campaign);
  const state = job.ab || {};
  if (!plan || !state.enabled || state.phase !== "testing" || !state.decideAt || Date.now() < Date.parse(state.decideAt)) return job;
  let current = job;
  const saveAb = async (ab) => {
    const { error } = await db.from("campaign_sends").update({ ab }).eq("id", job.id);
    if (error) throw new Error(error.message);
    current = { ...job, ab };
  };
  try {
    if (!state.chosen) {
      const chosen = await pickWinner(db, job, campaign, plan);
      if (!chosen) return job;
      await saveAb({ ...state, chosen });
    }
    const { chosen } = current.ab;
    if (!(await releaseHeld(db, job, campaign, chosen.winner, deadline))) return current;
    const { error } = await db
      .from("campaigns")
      .update({ ab: { ...(campaign.ab || {}), winner: chosen.winner, decidedAt: chosen.decidedAt } })
      .eq("id", campaign.id);
    if (error) throw new Error(error.message);
    await saveAb({ ...state, ...chosen, chosen: null, phase: "decided" });
  } catch (error) {
    console.error("[campaigns.send.decide]", job.id, error);
  }
  return current;
}

async function finishJob(db, job, campaign) {
  const metrics = await refreshCampaignMetrics(db, campaign.project_id, campaign.id);
  const nobody = !job.sent && !job.uncertain;
  const [top] = nobody ? await failureReasons(db, job.id, { limit: 1 }) : [];
  const reason = nobody ? `Nobody received this campaign. ${top?.reason || "Every message was refused."}` : null;
  const completedAt = iso();
  await db.from("campaign_sends").update({ status: nobody ? "failed" : "completed", completed_at: completedAt, throttled_until: null, error: reason }).eq("id", job.id);
  const sentAt = campaign.sent_at || job.started_at || completedAt;
  const { data } = await db
    .from("campaigns")
    .update({ status: nobody ? "failed" : "sent", ...withSendError(campaign, reason), ...(nobody ? {} : { sent_at: sentAt }) })
    .eq("id", campaign.id)
    .in("status", ["sending", "paused"])
    .select("id")
    .maybeSingle();
  // A retry of failed recipients finishes the same campaign, which was already announced.
  if (nobody || !data || campaign.sent_at) return;
  await emitWebhook(db, campaign.project_id, "campaign.sent", {
    campaignId: campaign.id,
    name: campaign.name,
    channel: campaign.channel,
    sentAt,
    recipients: Number(job.total) || 0,
    sent: job.sent,
    failed: job.failed,
    metrics,
  });
}

// Ends the run with fresh counters and the job's next state.
async function settleJob(db, job, campaign, { throttledUntil }) {
  const { data: current } = await db.from("campaign_sends").select("status").eq("id", job.id).maybeSingle();
  if (current?.status === "cancelled") {
    await db.from("campaign_send_recipients").update({ status: "cancelled", processed_at: iso() }).eq("send_id", job.id).in("status", ["pending", "held"]);
  }
  const counters = await recountJob(db, job.id);
  await db.from("campaign_sends").update(counters).eq("id", job.id);
  if (current?.status === "cancelled") {
    await refreshCampaignMetrics(db, campaign.project_id, campaign.id);
    return { completed: false, remaining: 0 };
  }
  const open = await countOpen(db, job.id);
  if (!open) {
    await finishJob(db, { ...job, ...counters }, campaign);
    return { completed: true, remaining: 0 };
  }
  const due = await countDue(db, job.id);
  await db
    .from("campaign_sends")
    .update({ status: due && !throttledUntil ? "sending" : "waiting", throttled_until: throttledUntil })
    .eq("id", job.id)
    .in("status", ACTIVE_JOB);
  return { completed: false, remaining: open, due: throttledUntil ? 0 : due };
}

const tomorrowUtc = () => {
  const at = new Date();
  at.setUTCHours(24, 0, 0, 0);
  return at.toISOString();
};

// Works one job until it is done, throttled, waiting, paused, or the deadline (ms) is near.
// -> { sent, failed, skipped, uncertain, later, completed, remaining, due, leased? }
export async function processSendJob(db, jobId, { deadline = Date.now() + 60_000, audience = null, waitForLeaseMs = 0 } = {}) {
  const summary = { sent: 0, failed: 0, skipped: 0, uncertain: 0, later: 0, completed: false, remaining: 0, due: 0 };
  const lease = iso(deadline + 60_000);
  let job = await claimLease(db, jobId, lease, waitForLeaseMs);
  if (!job) return { ...summary, leased: true };
  try {
    const { data: campaign, error } = await db.from("campaigns").select("*").eq("id", job.campaign_id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!campaign || campaign.deleted_at || campaign.status === "cancelled") {
      await db.from("campaign_sends").update({ status: "cancelled", completed_at: iso() }).eq("id", job.id);
      await db.from("campaign_send_recipients").update({ status: "cancelled", processed_at: iso() }).eq("send_id", job.id).in("status", ["pending", "held", "sending"]);
      return summary;
    }
    if (campaign.status === "paused") {
      await db.from("campaign_sends").update({ status: "paused" }).eq("id", job.id).in("status", ACTIVE_JOB);
      return summary;
    }
    if (isStalled({ lastWorkedAt: job.last_tick_at || job.started_at || job.created_at, throttledUntil: job.throttled_until })) {
      await db.from("campaign_sends").update({ status: "paused", error: STALLED }).eq("id", job.id).in("status", ACTIVE_JOB);
      await db.from("campaigns").update({ status: "paused", ...withSendError(campaign, STALLED) }).eq("id", campaign.id).eq("status", "sending");
      return summary;
    }

    const channel = campaign.channel || "email";
    const identity = await loadEmailIdentity(db, campaign.project_id);
    const { connection } = channel === "email" ? { connection: null } : await loadConnection(db, campaign.project_id, channel);
    const rules = await rulesFor(db, campaign, identity, connection?.id || null);
    if (job.status === "preparing" && !job.started_at) {
      job = await prepareJob(db, job, campaign, { identity, rules, audience });
      if (!job) return summary;
    }

    await releaseClaims(db, job.id, (q) => q.lt("claimed_at", iso(Date.now() - STALE_CLAIM_MS)));
    job = await decideWinner(db, job, campaign, { deadline });

    const stopped = stopChecker(db, job, deadline);
    const base = {
      ...messageContext(campaign, identity, { connectionId: connection?.id || null, db }),
      rules,
      rulesConnectionId: channel === "email" ? identity.sender.connectionId : connection?.id || null,
      suppressions: await loadSuppressionIndex(db, campaign.project_id),
      stopped,
    };
    let throttledUntil = job.throttled_until && Date.parse(job.throttled_until) > Date.now() ? job.throttled_until : null;

    while (!throttledUntil && !(await stopped())) {
      // Read again for every batch, so two campaigns sending at once share one daily limit.
      const cap = await getDailySendCap(db, campaign.project_id, { channel });
      if (cap === 0) {
        throttledUntil = tomorrowUtc();
        break;
      }
      const claimed = await claimBatch(db, job.id, cap == null ? BATCH : Math.min(BATCH, cap));
      if (!claimed.length) break;
      try {
        const ids = claimed.map((r) => r.contact_id);
        const contacts = await loadContacts(db, ids);
        const weekly = rules.weeklyCap ? await recentMarketingCounts(db, campaign.project_id, [...new Set(ids)]) : new Map();
        const left = await leftLists(db, campaign, contacts);
        const outcomes = await mapPool(claimed, CONCURRENCY, (r) => sendOne(db, r, contacts.get(r.contact_id), { ...base, weekly, left }));
        for (const outcome of outcomes) summary[outcome] += 1;
      } catch (e) {
        await releaseClaims(db, job.id, (q) => q.in("id", claimed.map((r) => r.id)));
        throw e;
      }
      await db.from("campaign_sends").update(await recountJob(db, job.id)).eq("id", job.id);
    }

    return { ...summary, ...(await settleJob(db, job, campaign, { throttledUntil })) };
  } finally {
    // Only our own lease: a resumed send may already belong to another run.
    await db.from("campaign_sends").update({ lease_until: null, last_tick_at: iso() }).eq("id", jobId).eq("lease_until", lease);
  }
}
