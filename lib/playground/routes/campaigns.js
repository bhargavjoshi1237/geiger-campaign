// Stand-ins for the campaign routes. Audience, estimate, report and send-time figures come from the app's own code
// over the in-memory tables. Scheduling, pausing and cancelling work; nothing here ever sends.

import { campaignDb } from "../client.js";
import { change, find, invalid, listOf, missing, now, off, PROJECT, refuse, SENDING_OFF, table } from "./demo.js";
import { resolveAudienceDetailed } from "../../audience/resolve.js";
import { isCampaignApproved } from "../../campaigns/approvals.js";
import { netOfRefunds, rollupCampaignMetrics } from "../../campaigns/metrics.js";
import { loadCampaignReport } from "../../campaigns/report.js";
import { analyzeSendTimes, safeTimeZone } from "../../campaigns/send_time.js";
import { loadSendTimeSettings } from "../../campaigns/send_time_settings.js";
import { getDailySendCap } from "../../deliverability/warmup.js";
import { loadEmailIdentity } from "../../email/identity.js";
import { ADDRESS_REQUIRED, inheritedSender, pickReplyTo, pickSenderName } from "../../email/sender.js";

const DAY = 86_400_000;
const STARTABLE = new Set(["draft", "approved", "in_review", "scheduled", "cancelled", "failed"]);
const LIVE_JOB = ["preparing", "sending", "waiting", "paused"];
const MAX_TEST_ADDRESSES = 5;
const NOT_FOUND = "Campaign not found.";

const campaignOf = (params) => find("campaigns", params.projectId, params.campaignId);
const liveJob = (campaign) => listOf("campaign_sends", campaign.project_id).find((j) => j.campaign_id === campaign.id && LIVE_JOB.includes(j.status));

function hasAudience({ audience: a }) {
  return a?.all === true || a?.listIds?.length > 0 || a?.segmentIds?.length > 0;
}

function sendWarnings(settings, { recipients, cap }) {
  const warnings = [];
  if (settings.sending?.quietHours) warnings.push("Quiet hours are on. Contacts inside them get this when quiet hours end.");
  if (cap != null && recipients > cap) warnings.push(`Your warm-up plan allows ${cap.toLocaleString("en-US")} more sends today, so the rest goes out over the next days.`);
  return warnings;
}

async function send({ params, body }) {
  const campaign = campaignOf(params);
  if (!campaign) return missing(NOT_FOUND);
  if (campaign.status === "sent") return refuse("This campaign has already been sent.");
  if (!STARTABLE.has(campaign.status)) return refuse(`A ${campaign.status} campaign can't be sent.`);
  if (body?.mode !== "schedule") return refuse(`${SENDING_OFF} You can still schedule the campaign.`);

  if (!hasAudience(campaign)) return invalid("Choose at least one list or segment to send to.");
  const db = campaignDb();
  const approval = await isCampaignApproved(db, params.projectId, campaign.id);
  if (approval?.required && !approval.approved) return refuse(approval.reason || "This campaign needs approval before it can be sent or scheduled.", 409, "approval_required");
  const channel = campaign.channel || "email";
  const { settings, brand } = await loadEmailIdentity(db, params.projectId);
  if (channel === "email" && !String(campaign.subject || "").trim()) return invalid("Add a subject line before sending.");
  if (channel === "email" && !campaign.html && !campaign.content?.blocks?.length) return invalid("Add content before sending.");
  if (channel === "email" && !brand.address) return refuse(ADDRESS_REQUIRED, 400, "address_required");
  const at = Date.parse(body.scheduledAt || "");
  if (Number.isNaN(at)) return invalid("Pick a date and time.");
  if (at < Date.now() + 60_000) return invalid("Pick a time at least a minute from now.");
  const { recipients } = await resolveAudienceDetailed(db, params.projectId, campaign.audience, { channel });
  if (!recipients.length) return refuse("No one in this audience can receive this campaign.", 409, "empty_audience");
  const cap = await getDailySendCap(db, params.projectId, { channel });
  change(campaign, { status: "scheduled", scheduled_at: new Date(at).toISOString(), send_strategy: { ...campaign.send_strategy, ...body.strategy } });
  return {
    status: "scheduled",
    scheduledAt: campaign.scheduled_at,
    recipients: recipients.length,
    warnings: ["This is a demo, so it won't go out.", ...sendWarnings(settings, { recipients: recipients.length, cap })],
  };
}

function test({ params, body }) {
  if (!campaignOf(params)) return missing(NOT_FOUND);
  const list = [body?.to].flat().map((a) => String(a || "").trim()).filter(Boolean);
  if (!list.length) return invalid("Add at least one address to send the test to.");
  if (list.length > MAX_TEST_ADDRESSES) return invalid(`Send a test to at most ${MAX_TEST_ADDRESSES} addresses at a time.`);
  return refuse(SENDING_OFF);
}

function cancel({ params }) {
  const campaign = campaignOf(params);
  if (!campaign) return missing(NOT_FOUND);
  if (campaign.status === "scheduled") {
    change(campaign, { status: "draft", scheduled_at: null });
    return { status: "draft" };
  }
  const job = liveJob(campaign);
  if (!job && !["sending", "paused"].includes(campaign.status)) return refuse("Only scheduled or sending campaigns can be cancelled.");
  if (job) {
    change(job, { status: "cancelled", completed_at: now() });
    for (const r of table("campaign_send_recipients")) if (r.send_id === job.id && ["pending", "held"].includes(r.status)) change(r, { status: "cancelled", processed_at: now() });
  }
  const mine = (row) => row.campaign_id === campaign.id;
  const metrics = { ...rollupCampaignMetrics(table("deliveries").filter(mine), netOfRefunds(table("tracked_events").filter(mine), table("orders"))), updatedAt: now() };
  change(campaign, { status: "cancelled", sent_at: campaign.sent_at || job?.started_at || null, metrics });
  return { status: "cancelled" };
}

function pause({ params }) {
  const campaign = campaignOf(params);
  if (!campaign) return missing(NOT_FOUND);
  const job = liveJob(campaign);
  if (!job || campaign.status !== "sending") return refuse("Only a sending campaign can be paused.");
  change(job, { status: "paused" });
  change(campaign, { status: "paused" });
  return { status: "paused" };
}

async function estimate({ params }) {
  const campaign = campaignOf(params);
  if (!campaign) return missing(NOT_FOUND);
  const db = campaignDb();
  const channel = campaign.channel || "email";
  const [identity, { recipients, excluded, candidates }, cap] = await Promise.all([
    loadEmailIdentity(db, params.projectId),
    resolveAudienceDetailed(db, params.projectId, campaign.audience || {}, { channel }),
    getDailySendCap(db, params.projectId, { channel }),
  ]);
  const inherited = inheritedSender(identity);
  return {
    recipients: recipients.length,
    candidates,
    excluded,
    dailyCap: cap ?? null,
    missingAddress: channel === "email" && !identity.brand.address,
    sender: channel === "email" ? { name: pickSenderName(campaign.from_name, inherited.name), replyTo: pickReplyTo(campaign.reply_to, campaign.from_email, inherited.replyTo) || "", inherited } : null,
    templateProblem: null,
    warnings: sendWarnings(identity.settings, { recipients: recipients.length, cap }),
  };
}

async function report({ params }) {
  return (await loadCampaignReport(campaignDb(), params.projectId, params.campaignId)) || missing(NOT_FOUND);
}

async function sendTime({ params, query }) {
  const days = [30, 90, 180].includes(Number(query?.days)) ? Number(query.days) : 90;
  const db = campaignDb();
  const [{ settings }, defaults] = await Promise.all([loadEmailIdentity(db, params.projectId), loadSendTimeSettings(db, params.projectId)]);
  const minOpens = Math.min(20, Math.max(1, Number(query?.minOpens) || defaults.minOpens));
  const timeZone = safeTimeZone(settings.general?.timezone);
  const rows = listOf("deliveries", params.projectId).filter((d) => d.channel === "email" && Date.parse(d.created_at) >= Date.now() - days * DAY);
  return { days, minOpens, timeZone, truncated: false, analysis: analyzeSendTimes(rows, { timeZone, minOpens }) };
}

const CAMPAIGN = `${PROJECT}/campaigns/:campaignId`;

export const campaignsRoutes = [
  ["GET", `${PROJECT}/campaigns/send-time`, sendTime],
  ["POST", `${CAMPAIGN}/send`, send],
  ["POST", `${CAMPAIGN}/test`, test],
  ["POST", `${CAMPAIGN}/cancel`, cancel],
  ["POST", `${CAMPAIGN}/pause`, pause],
  ["POST", `${CAMPAIGN}/resume`, off(`${SENDING_OFF} This campaign stays paused.`)],
  ["POST", `${CAMPAIGN}/continue`, off()],
  ["POST", `${CAMPAIGN}/retry`, off()],
  ["GET", `${CAMPAIGN}/estimate`, estimate],
  ["GET", `${CAMPAIGN}/report`, report],
];
