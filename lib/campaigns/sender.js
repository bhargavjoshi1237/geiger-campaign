import { resolveAudience, resolveAudienceDetailed } from "@/lib/audience/resolve";
import { missingTemplateVariables } from "@/lib/channels/whatsapp_templates";
import { couponWarnings } from "@/lib/commerce/message_values";
import { featureTags } from "@/lib/data/merge_fields";
import { getDailySendCap } from "@/lib/deliverability/warmup";
import { isEmailConfigured } from "@/lib/email/client";
import { loadEmailIdentity } from "@/lib/email/identity";
import { ADDRESS_REQUIRED, inheritedSender, pickReplyTo, pickSenderName } from "@/lib/email/sender";
import { loadConnection } from "@/lib/messaging/connections";
import { dispatch } from "@/lib/messaging/dispatch";
import { hasQuietHours } from "@/lib/messaging/marketing_policy";
import { whatsappTemplate } from "@/lib/messaging/whatsapp_message";
import { ApiError, badRequest, notConfigured, notFound } from "@/lib/server/http";
import { isSigningConfigured } from "@/lib/server/tokens";
import { abPlan } from "./ab_send";
import { isCampaignApproved } from "./approvals";
import { campaignText, messageContext, snapshotHtml, testMessage } from "./messages";
import { refreshCampaignMetrics } from "./metrics";
import { isMissed, missedReason, preparesAt, resolveStrategy, timezoneSpan } from "./schedule_rules";
import { ACTIVE_JOB, CONCURRENCY, LIVE_JOB, SENT_STATUSES, decideWinner, iso, mapPool, processSendJob, rulesFor, savedTiming, withSendError } from "./send_job";
import { countDue, countOpen, nextDueAt } from "./send_progress";
import { safeTimeZone } from "./send_time";
import { loadSendTimeSettings } from "./send_time_settings";

// Starting, scheduling, pausing, resuming, retrying and testing campaign sends (server-only, service-role
// db). The sending itself is in ./send_job.js; everything here only decides whether and when it runs.

const HOUR_MS = 3_600_000;
const STARTABLE = new Set(["draft", "approved", "in_review", "scheduled", "cancelled", "failed"]);
const TESTABLE_CHANNELS = new Set(["email", "sms", "whatsapp"]);
export const MAX_TEST_ADDRESSES = 5;
const CHANNEL_LABEL = { email: "Email", sms: "SMS", whatsapp: "WhatsApp", push: "Push", in_app: "In-app messaging", rcs: "RCS" };
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9\s().-]{7,20}$/;

const conflict = (message, code = "conflict") => new ApiError(409, message, code);

// --- Loading -------------------------------------------------------------------------

export async function loadCampaign(db, projectId, campaignId) {
  const { data, error } = await db
    .from("campaigns")
    .select("*")
    .eq("project_id", projectId)
    .eq("id", campaignId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw new ApiError(500, "Couldn't load the campaign.", "load_failed");
  if (!data) throw notFound("Campaign not found.");
  return data;
}

async function liveJob(db, campaignId) {
  const { data } = await db
    .from("campaign_sends")
    .select("*")
    .eq("campaign_id", campaignId)
    .in("status", LIVE_JOB)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data || null;
}

// --- Preflight ---------------------------------------------------------------------------

function sendWarnings(channel, rules, { recipients = 0, cap = null } = {}) {
  const warnings = [];
  if (hasQuietHours(rules)) warnings.push("Quiet hours are on. Contacts inside them get this when quiet hours end.");
  if (cap != null && recipients > cap) {
    warnings.push(`Your warm-up plan allows ${cap.toLocaleString("en-US")} more ${CHANNEL_LABEL[channel] || channel} sends today, so the rest goes out over the next days.`);
  }
  return warnings;
}

async function assertWhatsappTemplate(db, projectId, ref) {
  const wanted = whatsappTemplate(ref);
  let query = db.from("message_templates").select("id, name, status, category, components").eq("project_id", projectId).eq("channel", "whatsapp").is("deleted_at", null);
  query = wanted.id ? query.eq("id", wanted.id) : query.eq("name", wanted.name).eq("language", wanted.language);
  const { data: template } = await query.limit(1).maybeSingle();
  if (!template) throw badRequest("The WhatsApp template this campaign uses no longer exists. Choose another one.");
  if (template.status !== "approved") throw badRequest(`WhatsApp hasn't approved the template "${template.name}" yet.`);
  if (missingTemplateVariables(template, ref.variables || {}).length) throw badRequest("Fill in every variable of the WhatsApp template.");
}

// Throws the one thing that would make every send fail, before anything is queued.
async function preflight(db, projectId, campaign, { brand = null, test = false } = {}) {
  const channel = campaign.channel || "email";
  if (channel === "email") {
    if (!isEmailConfigured()) throw notConfigured("Email delivery isn't configured. Set GEIGER_EMAIL_API_KEY to a geiger-dash email API key.");
    if (!isSigningConfigured()) throw notConfigured("Set CAMPAIGN_SIGNING_SECRET so tracking and unsubscribe links can be signed.");
    if (process.env.NODE_ENV === "production" && !process.env.CAMPAIGN_PUBLIC_URL && !process.env.NEXT_PUBLIC_APP_URL) {
      throw notConfigured("Set CAMPAIGN_PUBLIC_URL so tracking and unsubscribe links point at this app.");
    }
    if (!String(campaign.subject || "").trim()) throw badRequest("Add a subject line before sending.");
    const blocks = campaign.content?.blocks;
    if (!(Array.isArray(blocks) && blocks.length) && !campaign.html) throw badRequest("Add content before sending.");
    if (!test && !brand?.address) throw new ApiError(400, ADDRESS_REQUIRED, "address_required");
    return { connectionId: null };
  }
  const { connection } = await loadConnection(db, projectId, channel);
  if (!connection) throw conflict(`${CHANNEL_LABEL[channel] || channel} isn't connected. Connect it in Settings → Connections first.`, "not_connected");
  const template = channel === "whatsapp" ? whatsappTemplate(campaign.content?.template) : null;
  if (template) await assertWhatsappTemplate(db, projectId, campaign.content.template);
  else if (!campaignText(campaign).trim()) throw badRequest("Add a message before sending.");
  if (channel === "push" && !String(campaign.content?.title || campaign.subject || "").trim()) throw badRequest("Add a title before sending.");
  return { connectionId: connection.id };
}

function assertAudience(campaign) {
  const a = campaign.audience || {};
  if (!(a.all === true || a.listIds?.length || a.segmentIds?.length)) throw badRequest("Choose at least one list or segment to send to.");
}

async function assertApproved(db, projectId, campaignId) {
  const approval = await isCampaignApproved(db, projectId, campaignId);
  if (approval?.required && !approval?.approved) {
    throw conflict(approval.reason || "This campaign needs approval before it can be sent or scheduled.", "approval_required");
  }
}

// --- Estimate ------------------------------------------------------------------------------

// The WhatsApp template's problem in words, or null. Trouble on our side doesn't block the review.
async function templateProblem(db, projectId, campaign) {
  if (campaign.channel !== "whatsapp" || !whatsappTemplate(campaign.content?.template)) return null;
  try {
    await assertWhatsappTemplate(db, projectId, campaign.content.template);
    return null;
  } catch (error) {
    return error instanceof ApiError && error.status < 500 ? error.message : null;
  }
}

export async function estimateCampaign(db, projectId, campaignId) {
  const campaign = await loadCampaign(db, projectId, campaignId);
  const channel = campaign.channel || "email";
  const identity = await loadEmailIdentity(db, projectId);
  const [rules, estimate, cap, template] = await Promise.all([
    rulesFor(db, campaign, identity),
    resolveAudienceDetailed(db, projectId, campaign.audience || {}, { channel }),
    getDailySendCap(db, projectId, { channel }),
    templateProblem(db, projectId, campaign),
  ]);
  const inherited = inheritedSender(identity);
  const recipients = estimate.recipients?.length || 0;
  const tags = featureTags(campaign.subject, campaign.preheader, campaign.content, campaign.html, campaign.ab);
  // A failed look at the coupons never blocks the review.
  const coupons = await couponWarnings({ db, projectId, tags, recipients }).catch(() => []);
  return {
    recipients,
    candidates: estimate.candidates || 0,
    excluded: estimate.excluded,
    dailyCap: cap ?? null,
    missingAddress: channel === "email" && !identity.brand.address,
    // Who it will be from, and what an empty sender name or reply-to falls back to.
    sender: channel === "email" ? { name: pickSenderName(campaign.from_name, inherited.name), replyTo: pickReplyTo(campaign.reply_to, campaign.from_email, inherited.replyTo) || "", inherited } : null,
    templateProblem: template,
    warnings: [...sendWarnings(channel, rules, { recipients, cap }), ...coupons],
  };
}

// --- Launch ----------------------------------------------------------------------------------

async function createJob(db, { campaign, plan, total, scheduledFor = null, userId = null, status = "preparing", error = null }) {
  const ab = abPlan(campaign);
  const { data, error: insertError } = await db
    .from("campaign_sends")
    .insert({
      project_id: campaign.project_id,
      campaign_id: campaign.id,
      channel: campaign.channel || "email",
      status,
      strategy: plan,
      ab: ab
        ? { enabled: true, phase: "testing", testPercent: ab.testPercent, metric: ab.winnerMetric, durationHours: ab.durationHours, variants: ab.keys }
        : {},
      total,
      scheduled_for: scheduledFor,
      error,
      created_by: userId,
      ...(status === "failed" ? { completed_at: iso() } : {}),
    })
    .select("*")
    .single();
  if (insertError) {
    if (insertError.code === "23505") throw conflict("This campaign already has a send in progress.", "already_sending");
    console.error("[campaigns.sender.createJob]", insertError.message);
    throw new ApiError(500, "Couldn't start the send.", "start_failed");
  }
  return data;
}

// POST …/send. Returns { response, run } — run() continues the send after the response (route's after()).
export async function startCampaignSend(db, { projectId, campaignId, mode = "now", scheduledAt = null, strategy = null, userId = null }) {
  const campaign = await loadCampaign(db, projectId, campaignId);
  if (campaign.status === "sending") throw conflict("This campaign is already sending.", "already_sending");
  if (campaign.status === "sent") throw conflict("This campaign has already been sent.", "already_sent");
  if (campaign.status === "paused") throw conflict("This campaign is paused. Resume it instead.", "paused");
  if (!STARTABLE.has(campaign.status)) throw conflict(`A ${campaign.status} campaign can't be sent.`);
  if (mode !== "now" && mode !== "schedule") throw badRequest('mode must be "now" or "schedule".');

  assertAudience(campaign);
  await assertApproved(db, projectId, campaignId);
  const channel = campaign.channel || "email";
  const identity = await loadEmailIdentity(db, projectId);
  const { connectionId } = await preflight(db, projectId, campaign, { brand: identity.brand });
  const timing = savedTiming({ send_strategy: { ...(campaign.send_strategy || {}), ...(strategy || {}) } });
  const plan = resolveStrategy(timing, null, await loadSendTimeSettings(db, projectId));
  const savedStrategy = { ...timing, mode: plan.mode };

  const span = timezoneSpan(plan);
  if (span && span.last < Date.now()) throw badRequest("That delivery date has already passed in every time zone. Pick a later one.");
  let startAt = null;
  if (mode === "schedule") {
    startAt = span ? span.first : Date.parse(scheduledAt || "");
    if (Number.isNaN(startAt)) throw badRequest("scheduledAt must be a valid date.");
    if (startAt < Date.now() + 60_000) {
      // Per-contact timing can start right away; a plain send time in the past is a mistake.
      if (plan.mode !== "timezone" && plan.mode !== "optimized") throw badRequest("Pick a time at least a minute from now.");
      startAt = null;
    }
  }

  const audience = await resolveAudience(db, projectId, campaign.audience || {}, { channel });
  if (!audience?.length) throw conflict("No one in this audience can receive this campaign.", "empty_audience");
  const [rules, cap] = await Promise.all([rulesFor(db, campaign, identity, connectionId), getDailySendCap(db, projectId, { channel })]);
  const warnings = sendWarnings(channel, rules, { recipients: audience.length, cap });
  const changed = () => conflict("This campaign changed while you were sending it. Reload and try again.", "changed");
  // Only from the status we checked, so a double click or another tab can't start it twice.
  const advance = (patch) => db.from("campaigns").update({ ...patch, ...withSendError(campaign, null) }).eq("id", campaign.id).eq("status", campaign.status).select("id").maybeSingle();

  if (startAt) {
    const { data, error } = await advance({ status: "scheduled", scheduled_at: iso(startAt), send_strategy: savedStrategy });
    if (error) throw new ApiError(500, "Couldn't schedule the campaign.", "schedule_failed");
    if (!data) throw changed();
    return { response: { status: "scheduled", scheduledAt: iso(startAt), recipients: audience.length, warnings }, run: null };
  }

  const job = await createJob(db, { campaign, plan, total: audience.length, userId });
  const snapshot = snapshotHtml(campaign, identity.brand);
  const { data: started, error } = await advance({ status: "sending", scheduled_at: null, send_strategy: savedStrategy, ...(snapshot ? { html: snapshot } : {}) });
  if (error || !started) {
    await db.from("campaign_sends").update({ status: "failed", error: "Couldn't mark the campaign as sending.", completed_at: iso() }).eq("id", job.id);
    throw error ? new ApiError(500, "Couldn't start the send.", "start_failed") : changed();
  }
  return {
    response: { status: "sending", scheduledAt: null, recipients: audience.length, sendId: job.id, warnings },
    run: (deadline) => processSendJob(db, job.id, { deadline, audience }),
  };
}

// A scheduled campaign that can't go out: a failed job for the report, and the reason on the campaign.
async function failScheduled(db, campaign, plan, message) {
  const { data } = await db
    .from("campaigns")
    .update({ status: "failed", ...withSendError(campaign, message) })
    .eq("id", campaign.id)
    .eq("status", "scheduled")
    .select("id")
    .maybeSingle();
  if (data) await createJob(db, { campaign, plan, total: 0, scheduledFor: campaign.scheduled_at, status: "failed", error: message }).catch(() => null);
  return null;
}

// A scheduled campaign whose time has come (worker). -> the send job, or null when it couldn't start.
async function launchScheduled(db, campaign, plan) {
  let identity;
  try {
    assertAudience(campaign);
    await assertApproved(db, campaign.project_id, campaign.id);
    identity = await loadEmailIdentity(db, campaign.project_id);
    await preflight(db, campaign.project_id, campaign, { brand: identity.brand });
  } catch (error) {
    // A problem on our side is tried again on the next tick; a problem with the campaign needs its owner.
    if (!(error instanceof ApiError) || error.status >= 500) {
      console.error("[campaigns.sender.launch]", error);
      return null;
    }
    return failScheduled(db, campaign, plan, error.message);
  }
  let job;
  try {
    job = await createJob(db, { campaign, plan, total: 0, scheduledFor: campaign.scheduled_at });
  } catch {
    return null;
  }
  const snapshot = snapshotHtml(campaign, identity.brand);
  const { data } = await db
    .from("campaigns")
    .update({ status: "sending", ...withSendError(campaign, null), ...(snapshot ? { html: snapshot } : {}) })
    .eq("id", campaign.id)
    .eq("status", "scheduled")
    .select("id")
    .maybeSingle();
  if (data) return job;
  // Someone unscheduled it in the meantime.
  await db.from("campaign_sends").update({ status: "cancelled", completed_at: iso() }).eq("id", job.id);
  return null;
}

// --- Worker entry points --------------------------------------------------------------------

// Scheduled campaigns that are due -> send jobs. One more than a day late is marked as missed, never sent. A campaign
// that breaks is logged and left for the next turn; the others go on.
// -> { launched, missed }
export async function launchDueCampaigns(db, { limit = 100 } = {}) {
  // Time-zone sends start up to 26 hours before the time in the workspace zone.
  const { data: due, error } = await db
    .from("campaigns")
    .select("*")
    .eq("status", "scheduled")
    .lte("scheduled_at", iso(Date.now() + 27 * HOUR_MS))
    .is("deleted_at", null)
    .order("scheduled_at")
    .limit(limit);
  if (error) throw new Error(error.message);
  const summary = { launched: 0, missed: 0 };
  const projects = new Map();
  const launch = async (campaign) => {
    if (!projects.has(campaign.project_id)) {
      const [{ settings }, sto] = await Promise.all([loadEmailIdentity(db, campaign.project_id), loadSendTimeSettings(db, campaign.project_id)]);
      projects.set(campaign.project_id, { zone: safeTimeZone(settings.general?.timezone), sto });
    }
    const { zone, sto } = projects.get(campaign.project_id);
    const plan = resolveStrategy(savedTiming(campaign), null, sto);
    const dueMs = preparesAt(plan, campaign.scheduled_at, zone);
    if (dueMs > Date.now()) return;
    const existing = await liveJob(db, campaign.id);
    if (existing) {
      // A launch that stopped halfway: its job exists, so only the campaign needs to catch up.
      if (ACTIVE_JOB.includes(existing.status)) await db.from("campaigns").update({ status: "sending" }).eq("id", campaign.id).eq("status", "scheduled");
      return;
    }
    if (isMissed(dueMs)) {
      await failScheduled(db, campaign, plan, missedReason(dueMs, zone));
      summary.missed += 1;
    } else if (await launchScheduled(db, campaign, plan)) {
      summary.launched += 1;
    }
  };
  for (const campaign of due || []) {
    try {
      await launch(campaign);
    } catch (error) {
      console.error("[campaigns.sender.launch]", campaign.id, error);
    }
  }
  return summary;
}

// Straight-split A/B tests (no held remainder) finish before their window ends; decide them afterwards.
export async function decideFinishedTests(db, { limit = 10 } = {}) {
  const { data: jobs } = await db
    .from("campaign_sends")
    .select("*")
    .eq("status", "completed")
    .eq("ab->>phase", "testing")
    .lte("ab->>decideAt", iso())
    .is("deleted_at", null)
    .limit(limit);
  let decided = 0;
  for (const job of jobs || []) {
    try {
      const { data: campaign } = await db.from("campaigns").select("*").eq("id", job.campaign_id).maybeSingle();
      if (!campaign) continue;
      const next = await decideWinner(db, job, campaign);
      if (next.ab?.phase === "decided") decided += 1;
    } catch (error) {
      console.error("[campaigns.sender.decide]", job.id, error);
    }
  }
  return decided;
}

// Live jobs nobody is working on, least recently worked first.
export async function listRunnableJobs(db, { limit = 200 } = {}) {
  const { data, error } = await db
    .from("campaign_sends")
    .select("id")
    .in("status", ACTIVE_JOB)
    .is("deleted_at", null)
    .or(`lease_until.is.null,lease_until.lt."${iso()}"`)
    .order("last_tick_at", { ascending: true, nullsFirst: true })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data || []).map((r) => r.id);
}

// --- Cancel / pause / resume / continue / retry ------------------------------------------------------

export async function cancelCampaignSend(db, projectId, campaignId) {
  const campaign = await loadCampaign(db, projectId, campaignId);
  if (campaign.status === "scheduled") {
    const { data, error } = await db.from("campaigns").update({ status: "draft", scheduled_at: null }).eq("id", campaign.id).eq("status", "scheduled").select("id").maybeSingle();
    if (error) throw new ApiError(500, "Couldn't unschedule the campaign.", "cancel_failed");
    if (!data) throw conflict("This campaign just started sending. Pause or cancel the send instead.", "changed");
    return { status: "draft" };
  }
  const job = await liveJob(db, campaign.id);
  if (!job && !["sending", "paused"].includes(campaign.status)) {
    throw conflict("Only scheduled or sending campaigns can be cancelled.");
  }
  await db.from("campaigns").update({ status: "cancelled", sent_at: campaign.sent_at || job?.started_at || null }).eq("id", campaign.id);
  if (job) {
    await db.from("campaign_sends").update({ status: "cancelled", completed_at: iso() }).eq("id", job.id);
    await db.from("campaign_send_recipients").update({ status: "cancelled", processed_at: iso() }).eq("send_id", job.id).in("status", ["pending", "held"]);
  }
  await refreshCampaignMetrics(db, projectId, campaign.id);
  return { status: "cancelled" };
}

export async function pauseCampaignSend(db, projectId, campaignId) {
  const campaign = await loadCampaign(db, projectId, campaignId);
  const job = await liveJob(db, campaign.id);
  if (!job || campaign.status !== "sending") throw conflict("Only a sending campaign can be paused.");
  const { data: paused } = await db.from("campaign_sends").update({ status: "paused" }).eq("id", job.id).in("status", ACTIVE_JOB).select("id").maybeSingle();
  if (!paused) throw conflict("This campaign just finished sending.", "changed");
  await db.from("campaigns").update({ status: "paused" }).eq("id", campaign.id).eq("status", "sending");
  return { status: "paused" };
}

// A run that was just paused may still hold the lease for a few seconds, so the next one waits for it.
const runJob = (db, jobId) => (deadline) => processSendJob(db, jobId, { deadline, waitForLeaseMs: 90_000 });

export async function resumeCampaignSend(db, projectId, campaignId) {
  const campaign = await loadCampaign(db, projectId, campaignId);
  const job = await liveJob(db, campaign.id);
  if (!job || campaign.status !== "paused") throw conflict("Only a paused campaign can be resumed.");
  await assertApproved(db, projectId, campaignId);
  const { brand } = await loadEmailIdentity(db, projectId);
  await preflight(db, projectId, campaign, { brand });
  await db.from("campaigns").update({ status: "sending", ...withSendError(campaign, null) }).eq("id", campaign.id).eq("status", "paused");
  await db
    .from("campaign_sends")
    .update({ status: job.started_at ? "sending" : "preparing", error: null, last_tick_at: iso() })
    .eq("id", job.id)
    .in("status", LIVE_JOB);
  return { response: { status: "sending" }, run: runJob(db, job.id) };
}

// POST …/continue: picks a send that ran out of time back up now instead of at the next scheduler run.
export async function continueCampaignSend(db, projectId, campaignId) {
  const campaign = await loadCampaign(db, projectId, campaignId);
  const job = await liveJob(db, campaign.id);
  if (!job || campaign.status !== "sending") throw conflict("This campaign isn't sending.");
  if (job.lease_until && Date.parse(job.lease_until) > Date.now()) throw conflict("This campaign is sending right now.", "already_sending");
  if (job.throttled_until && Date.parse(job.throttled_until) > Date.now()) {
    throw conflict("Today's warm-up limit is reached. Sending continues after midnight UTC.", "throttled");
  }
  const remaining = job.started_at ? await countOpen(db, job.id) : Number(job.total) || 0;
  if (job.started_at && remaining && !(await countDue(db, job.id))) {
    const next = await nextDueAt(db, job.id);
    throw conflict(next ? "Nobody is due yet. The rest goes out at each contact's send time." : "The rest waits for the A/B test to finish.", "nothing_due");
  }
  return { response: { status: "sending", remaining }, run: runJob(db, job.id) };
}

// POST …/retry: puts the recipients whose message failed back in line on the same send.
export async function retryCampaignSend(db, projectId, campaignId) {
  const campaign = await loadCampaign(db, projectId, campaignId);
  if (!["sent", "failed", "cancelled"].includes(campaign.status)) throw conflict("Wait until this campaign has finished sending.");
  const { data: job } = await db
    .from("campaign_sends")
    .select("*")
    .eq("campaign_id", campaign.id)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!job || LIVE_JOB.includes(job.status)) throw conflict("There is nothing to retry.");
  const { count } = await db.from("campaign_send_recipients").select("id", { count: "exact", head: true }).eq("send_id", job.id).eq("status", "failed");
  if (!count) throw conflict("No failed messages to retry.", "nothing_failed");
  await assertApproved(db, projectId, campaignId);
  const { brand } = await loadEmailIdentity(db, projectId);
  await preflight(db, projectId, campaign, { brand });

  const { data: started } = await db
    .from("campaigns")
    .update({ status: "sending", ...withSendError(campaign, null) })
    .eq("id", campaign.id)
    .eq("status", campaign.status)
    .select("id")
    .maybeSingle();
  if (!started) throw conflict("This campaign changed. Reload and try again.", "changed");
  const back = async (message) => {
    await db.from("campaign_send_recipients").update({ status: "failed", error: "The retry couldn't start." }).eq("send_id", job.id).eq("status", "pending");
    await db.from("campaigns").update({ status: campaign.status, metadata: campaign.metadata || {} }).eq("id", campaign.id).eq("status", "sending");
    throw new ApiError(500, message, "retry_failed");
  };
  const { error } = await db
    .from("campaign_send_recipients")
    .update({ status: "pending", due_at: iso(), claimed_at: null, processed_at: null, error: null, metadata: { retry: "manual" } })
    .eq("send_id", job.id)
    .eq("status", "failed");
  if (error) return back("Couldn't put the failed messages back in line.");
  const { error: reopenError } = await db
    .from("campaign_sends")
    .update({ status: "sending", completed_at: null, throttled_until: null, lease_until: null, error: null, failed: 0, last_tick_at: iso() })
    .eq("id", job.id);
  if (reopenError) return back("Couldn't restart the send.");
  return { response: { status: "sending", retrying: count }, run: runJob(db, job.id) };
}

// --- Test sends -----------------------------------------------------------------------------------

async function sampleContact(db, projectId, campaign, contactId) {
  if (contactId) {
    const { data } = await db.from("contacts").select("*").eq("project_id", projectId).eq("id", contactId).is("deleted_at", null).maybeSingle();
    if (data) return data;
  }
  const listIds = campaign.audience?.listIds || [];
  if (listIds.length) {
    const { data: member } = await db
      .from("list_members")
      .select("contact_id")
      .eq("project_id", projectId)
      .in("list_id", listIds)
      .eq("status", "subscribed")
      .is("deleted_at", null)
      .limit(1)
      .maybeSingle();
    if (member) {
      const { data } = await db.from("contacts").select("*").eq("project_id", projectId).eq("id", member.contact_id).maybeSingle();
      if (data) return data;
    }
  }
  const { data } = await db
    .from("contacts")
    .select("*")
    .eq("project_id", projectId)
    .eq("status", "subscribed")
    .is("deleted_at", null)
    .order("last_activity_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  return data || { id: null, first_name: "", last_name: "", email: "", attributes: {} };
}

// POST …/test: a few addresses, [Test] subject, one sample contact's merge data, logged as source "test".
export async function sendCampaignTest(db, { projectId, campaignId, to, contactId = null, variant = null }) {
  const campaign = await loadCampaign(db, projectId, campaignId);
  const channel = campaign.channel || "email";
  if (!TESTABLE_CHANNELS.has(channel)) throw badRequest("Test sends are available for email, SMS and WhatsApp campaigns.");
  const list = [...new Set((Array.isArray(to) ? to : [to]).map((a) => String(a || "").trim().toLowerCase()).filter(Boolean))];
  if (!list.length) throw badRequest("Add at least one address to send the test to.");
  if (list.length > MAX_TEST_ADDRESSES) throw badRequest(`Send a test to at most ${MAX_TEST_ADDRESSES} addresses at a time.`);
  const pattern = channel === "email" ? EMAIL_PATTERN : PHONE_PATTERN;
  const invalid = list.filter((a) => !pattern.test(a));
  if (invalid.length) throw badRequest(`Not a valid ${channel === "email" ? "email address" : "phone number"}: ${invalid.join(", ")}`);

  const { connectionId } = await preflight(db, projectId, campaign, { test: true });
  const [identity, sample] = await Promise.all([loadEmailIdentity(db, projectId), sampleContact(db, projectId, campaign, contactId)]);
  const ctx = messageContext(campaign, identity, { connectionId, db });
  const variantKey = variant && ctx.ab?.keys.includes(variant) ? variant : null;

  const results = await mapPool(list, CONCURRENCY, (address) =>
    dispatch({
      db,
      projectId,
      channel,
      to: address,
      connectionId,
      source: { type: "test", id: campaign.id },
      message: testMessage(ctx, sample, variantKey),
      metadata: { test: true, campaignId: campaign.id, variant: variantKey },
    }),
  );
  const sent = results.filter((r) => SENT_STATUSES.has(r?.status)).length;
  const errors = results.map((r, i) => (SENT_STATUSES.has(r?.status) ? null : { to: list[i], error: r?.error || "Send failed." })).filter(Boolean);
  return { sent, failed: list.length - sent, errors };
}
