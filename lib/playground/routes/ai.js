// Stand-ins for the AI routes. No model is called: the words are sample text put together from the visitor's own input,
// while the audience, timing and health figures around them are worked out from the demo's data by the app's own code.
// The screens label it as sample output.

import { campaignDb } from "../client.js";
import { PLAYGROUND_USER } from "../db.js";
import { invalid, listOf, missing, PROJECT } from "./demo.js";
import { SAMPLE_MODEL } from "../seed/settings.js";
import { loadAudience, loadCampaigns, loadDeliveries, loadEvents } from "../../ai/context.js";
import { recordGeneration } from "../../ai/generations.js";
import { computeHealth, summarizeHealth } from "../../ai/health.js";
import { nextSlotAt, sendTimeStats } from "../../ai/send_time.js";
import { getWorkspaceSettings } from "../../settings/server.js";

const BASELINE_DAYS = 90;
const HELLO = "Hi {{first_name|there}},";

const typed = (value, max) => String(value || "").trim().slice(0, max);
// The visitor's own words as a sentence, and short enough for a subject line.
const sentence = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1).replace(/[.\s]+$/, "")}.`;
const short = (words, max = 48) => (words.length <= max ? words : `${words.slice(0, max).replace(/\s+\S*$/, "")}…`).replace(/[.\s]+$/, "");

async function answer(projectId, tool, title, input, output) {
  const generation = await recordGeneration(campaignDb(), { projectId, tool, title, input, output, model: SAMPLE_MODEL, userId: PLAYGROUND_USER.id });
  return { generation, ...output };
}

async function history(projectId, sinceDays) {
  const db = campaignDb();
  const [settings, deliveries, events, campaigns] = await Promise.all([
    getWorkspaceSettings(db, projectId),
    loadDeliveries(db, projectId, { sinceDays }),
    loadEvents(db, projectId, { sinceDays }),
    loadCampaigns(db, projectId),
  ]);
  return { settings, deliveries, events, campaigns };
}

async function brief({ params, body }) {
  const goal = typed(body?.goal, 300);
  if (!goal) return invalid("Add the goal first.");
  const kind = body.audience?.kind || "all";
  if (kind !== "all" && !body.audience?.id) return invalid("Pick the list or segment to target.");
  const audience = await loadAudience(campaignDb(), params.projectId, body.audience || { kind: "all" });
  if (kind !== "all" && !audience) return missing("That list or segment no longer exists.");
  const { settings, deliveries, events, campaigns } = await history(params.projectId, BASELINE_DAYS);
  const channel = body.channel || "email";
  const timingChannel = channel === "multi" ? "email" : channel;
  const sendTime = sendTimeStats(deliveries.filter((d) => d.channel === timingChannel), { timeZone: settings.general.timezone });
  const { totals } = computeHealth({ deliveries, events, campaigns, windowDays: BASELINE_DAYS, frequencyCap: settings.sending.weeklyFrequencyCap }).workspace;
  const offer = typed(body.offer, 300);
  const who = audience?.name || "Everyone subscribed";
  const what = short(goal, 60);
  const planned = {
    title: what,
    objective: sentence(goal),
    audienceRationale: `${who} already hears from you, so start there and widen it later if it works.`,
    keyMessage: offer ? sentence(offer) : `One message, one thing to do: ${what}.`,
    offerFraming: offer ? `Say it in the first line: ${offer}.` : "There is no offer here, so lead with why it matters now.",
    channelPlan: [
      { channel: timingChannel, step: "The announcement", timing: "Day 1", purpose: "Say what it is and give one clear button." },
      { channel: "email", step: "Reminder to people who didn't open", timing: "Day 4", purpose: "Same message, a different subject line." },
      { channel: "email", step: "Last call", timing: "Day 9", purpose: "Only to people who clicked and didn't finish." },
    ],
    variants: [
      { label: "A", angle: "Straight to the point", subject: what, preheader: offer || "Here is what's new.", headline: what, body: `${HELLO}\n\n${sentence(goal)}${offer ? ` ${sentence(offer)}` : ""}\n\nIt takes a minute to take part.`, cta: "See how" },
      { label: "B", angle: "A question", subject: "Got a minute this week?", preheader: what, headline: "Would you like to be part of it?", body: `${HELLO}\n\nWe're working on something you may like. ${sentence(goal)}\n\nReply to this email if you have questions.`, cta: "Tell me more" },
    ],
    subjectLines: [what, `{{first_name|You}}, this is for you`, "Before everyone else hears"],
    schedule: { recommendation: "Send on a weekday morning and leave four days before the reminder.", rationale: "People need a little time, and the reminder shouldn't feel like a second newsletter." },
    kpis: [
      { metric: "Open rate", target: "Above your 90-day average", rationale: "Shows the subject line did its job." },
      { metric: "Click rate", target: "Above your 90-day average", rationale: "Shows the message was clear." },
    ],
  };
  const input = { goal, goalType: body.goalType || "", audience: { kind, id: body.audience?.id || null }, offer, channel, tone: body.tone || "Friendly", constraints: typed(body.constraints, 600) };
  return answer(params.projectId, "brief", planned.title, input, {
    brief: planned,
    sendTime,
    suggestedSendAt: sendTime.enough && sendTime.peakOpen ? nextSlotAt(sendTime.peakOpen.weekday, sendTime.peakOpen.hour, settings.general.timezone) : null,
    baseline: { days: BASELINE_DAYS, sent: totals.sent, openRate: totals.openRate, clickRate: totals.clickRate, unsubscribeRate: totals.unsubscribeRate, conversionRate: totals.conversionRate },
    audience: audience ? { kind: audience.kind, id: audience.id, name: audience.name, size: audience.size } : null,
  });
}

const COPY = {
  email: (what) => [`${HELLO}\n\n${what}\n\nHave a look when you have a minute, and reply if anything is unclear.`, `${HELLO}\n\nA short note, because this one is worth your time.\n\n${what}\n\nThat's all. The button below takes you there.`, `${HELLO}\n\nYou asked us to tell you when something changes. It just did.\n\n${what}`],
  sms: (what) => [`${what} Reply STOP to opt out`, `Hi {{first_name|there}}, ${what} Reply STOP to opt out`, `Quick one: ${what} Reply STOP to opt out`],
  short: (what) => [what, `Hi {{first_name|there}}! ${what}`, `New: ${what}`],
};

async function copy({ params, body }) {
  const prompt = typed(body?.prompt, 1500);
  if (!prompt) return invalid("Add the description of what you're promoting first.");
  const { branding } = await getWorkspaceSettings(campaignDb(), params.projectId);
  const contentType = body.contentType || "email";
  const useBrandVoice = body.useBrandVoice !== false;
  const texts = (COPY[contentType] || COPY.short)(sentence(prompt));
  const variants = texts.map((text, i) => ({ label: `Variant ${"ABC"[i]}`, angle: ["Direct", "Personal", "News"][i], text }));
  const input = { prompt, contentType, tone: body.tone || "Friendly", length: body.length || "Medium", useBrandVoice };
  return answer(params.projectId, "copy", prompt, input, { variants, contentType, voiceUsed: Boolean(useBrandVoice && branding?.voice) });
}

function subjectLines({ params, body }) {
  const description = typed(body?.description, 600);
  if (!description) return invalid("Add the description of the email first.");
  const what = short(description);
  const count = Math.min(8, Math.max(3, Number(body.count) || 6));
  const lines = [
    { subject: what, preheader: "Here is what's new.", angle: "news" },
    { subject: body.personalize ? "{{first_name|You}}, have you seen this?" : "Have you seen this?", preheader: what, angle: "question" },
    { subject: `New: ${short(description, 40)}`, preheader: "A two-minute read.", angle: "short" },
    { subject: "We've been working on this", preheader: what, angle: "curiosity" },
    { subject: "Worth a look this week", preheader: what, angle: "benefit" },
    { subject: "Before you make plans", preheader: what, angle: "timing" },
    { subject: "Three things to know", preheader: what, angle: "list" },
    { subject: "A quick note from us", preheader: what, angle: "personal" },
  ].slice(0, count);
  return answer(params.projectId, "subject_lines", description, { description, tone: body.tone || "Friendly", count, personalize: body.personalize === true }, { lines });
}

function segment({ params, body }) {
  const goal = typed(body?.goal, 600);
  if (!goal) return invalid("Add the goal first.");
  const subscribed = { id: "c1", field: "status", operator: "eq", value: "subscribed" };
  // A tag named in the goal, or the one most people have.
  const uses = new Map();
  for (const c of listOf("contacts", params.projectId)) for (const t of c.tags || []) uses.set(t, (uses.get(t) || 0) + 1);
  const tags = [...uses].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  const tag = tags.find((t) => goal.toLowerCase().includes(t.toLowerCase())) || tags[0];
  const suggestions = [
    { name: `Subscribed and tagged ${tag}`, description: `Everyone subscribed with the tag “${tag}”.`, rationale: "A tag you already use is the quickest way to a relevant group.", conditions: [subscribed, { id: "c2", field: "tags", operator: "has", value: tag }] },
    { name: "Everyone subscribed", description: "Everyone you may email.", rationale: "A wide group to compare the narrower one with.", conditions: [subscribed] },
  ];
  return answer(params.projectId, "segment", goal, { goal }, { suggestions: suggestions.map((s) => ({ ...s, match: "all", dropped: [] })) });
}

async function explainHealth({ params, body }) {
  const windowDays = Number(body?.windowDays) === 90 ? 90 : 30;
  const { settings, deliveries, events, campaigns } = await history(params.projectId, windowDays + 7);
  const health = computeHealth({ deliveries, events, campaigns, windowDays, frequencyCap: settings.sending.weeklyFrequencyCap });
  const summary = summarizeHealth(health, body?.campaignId || null);
  if (!summary?.sends) return missing("There are no sends in this window to explain.");
  const { score, label, scope, sends, fixes } = summary;
  const explanation = {
    summary: `The score is ${score} (${label.toLowerCase()}), from ${sends.toLocaleString("en-US")} sends in the last ${windowDays} days. ${fixes.length ? `Start with this: ${fixes[0].title.toLowerCase()}.` : "Nothing stands out as a problem."}`,
    priorities: fixes.slice(0, 3).map((f) => ({ title: f.title, why: f.detail, action: "Open the figures on this page to see which campaigns pull it down." })),
  };
  return answer(params.projectId, "health_explain", `Health — ${scope}`, { campaignId: body?.campaignId || null, windowDays }, { explanation, score, label, scope });
}

export const aiRoutes = [
  ["GET", `${PROJECT}/ai`, () => ({ configured: false, sample: true, model: null })],
  ["POST", `${PROJECT}/ai/brief`, brief],
  ["POST", `${PROJECT}/ai/copy`, copy],
  ["POST", `${PROJECT}/ai/subject-lines`, subjectLines],
  ["POST", `${PROJECT}/ai/segment`, segment],
  ["POST", `${PROJECT}/ai/health-explain`, explainHealth],
];
