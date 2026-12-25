// Per-node step executors for the automation engine (isomorphic, deps-injected). Each takes the step
// context and returns an outcome the engine applies and logs:
//   { type: "next", handle } | { type: "wait", until, waiting } | { type: "defer", until } | { type: "end", enrollmentStatus, reason }
// plus { action, status, detail, context?, silent? }. Server-only work (sending, webhooks, settings) goes through ctx.deps.

import { renderEmailDocument } from "@/lib/email/blocks";
import { applyMergeTags, contactMergeData } from "@/lib/email/merge_tags";
import { conditionNeeds, matchesConditions } from "@/lib/audience/segment_rules";
import { buildContextIndex } from "@/lib/audience/evaluate";
import { addressFor, emailDomain, phoneKey, toContactModel } from "@/lib/audience/contact_model";
import { ADDRESS_REQUIRED, inheritedSender, pickReplyTo, pickSenderName, sharedFrom, unsubscribeHeaders } from "@/lib/email/sender";
import { loadMarketingRules, marketingDecision, recentMarketingCounts } from "@/lib/messaging/marketing_policy";
import { MAX_ATTEMPTS, STALE_QUEUED_MS, retryDecision } from "@/lib/messaging/retry";
import { whatsappTemplate } from "@/lib/messaging/whatsapp_message";
import { MAX_DAYS, boundedNumber } from "@/lib/workspace/bounded_number";
import { MESSAGE_CHANNELS } from "./steps.js";
import { eventSubject, matchesPropertyFilters } from "./triggers.js";
import { isValidWebhookUrl } from "./validation.js";
import { composeEmailDocument } from "./email_doc.js";
import { addDays, addDuration, nextWeekdayTime, quietHoursEnd, safeTimeZone } from "./schedule.js";

const DAY = 86_400_000;
const CHANNEL_LABEL = { email: "Email", sms: "SMS", whatsapp: "WhatsApp", push: "Push" };
const SENT = new Set(["sent", "delivered", "opened", "clicked", "read", "replied"]);

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const iso = (d) => new Date(d).toISOString();

export const next = (handle, action, detail = {}, extra = {}) => ({ type: "next", handle: handle || "out", action, status: "ok", detail, ...extra });
const waitFor = (until, waiting, action, detail = {}, extra = {}) => ({ type: "wait", until, waiting, action, status: "waiting", detail, ...extra });
const defer = (until, action, detail = {}) => ({ type: "defer", until, action, status: "deferred", detail });
const end = (enrollmentStatus, reason, action, detail = {}, extra = {}) => ({ type: "end", enrollmentStatus, reason, action, status: "ok", detail, ...extra });
const skipped = (action, detail) => next("out", action, detail, { status: "skipped" });
const failed = (action, detail) => next("out", action, detail, { status: "failed" });

const RETRY_DELAYS_MS = [60_000, 10 * 60_000];

// A step that failed for a reason that may pass is tried again, MAX_ATTEMPTS times in all, before the contact moves on.
export function retryStep(ctx, action, detail, { now = ctx.now } = {}) {
  const earlier = obj(ctx.enrollment.context?.retry);
  const attempt = (earlier.nodeId === ctx.node.id ? Number(earlier.attempt) || 1 : 1) + 1;
  if (attempt > MAX_ATTEMPTS) return failed(action, detail);
  const until = new Date(new Date(now).getTime() + RETRY_DELAYS_MS[Math.min(attempt - 2, RETRY_DELAYS_MS.length - 1)]);
  return { ...defer(until, action, { ...detail, attempt, until: iso(until) }), context: { retry: { nodeId: ctx.node.id, attempt } } };
}

export const stepIdempotencyKey = (enrollmentId, nodeId) => `automation:${enrollmentId}:${nodeId}`;

// Per-tick memo so a batch loads settings, saved conditions and goals once.
export function createCache() {
  return { settings: new Map(), identities: new Map(), rules: new Map(), conditionSets: new Map(), goals: new Map(), campaigns: new Map(), features: new Map() };
}

// Throws when a lookup failed: the engine then tries the step again, instead of reading "no answer" as "nothing there".
function rowsOf({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

async function memo(map, key, load) {
  if (map.has(key)) return map.get(key);
  const value = await load();
  map.set(key, value);
  return value;
}

export async function settingsFor(ctx) {
  return memo(ctx.cache.settings, ctx.automation.projectId, async () => {
    try {
      return (await ctx.deps.getSettings?.(ctx.db, ctx.automation.projectId)) || {};
    } catch (e) {
      console.error("[automations.settings]", e);
      return {};
    }
  });
}

// Who email is from: { settings, brand, sender }. Throws when it can't be read, so the step is tried again.
async function identityFor(ctx) {
  return memo(ctx.cache.identities, ctx.automation.projectId, async () => {
    if (ctx.deps.getIdentity) return ctx.deps.getIdentity(ctx.db, ctx.automation.projectId);
    const settings = await settingsFor(ctx);
    return { settings, brand: { ...(settings.branding || {}), companyName: settings.branding?.companyName || settings.general?.name || "" }, sender: {} };
  });
}

async function marketingRules(ctx, channel, connectionId) {
  return memo(ctx.cache.rules, `${ctx.automation.projectId}:${channel}:${connectionId || ""}`, async () =>
    loadMarketingRules(ctx.db, { projectId: ctx.automation.projectId, channel, connectionId, settings: await settingsFor(ctx) }),
  );
}

async function contactTimeZone(ctx, mode = "contact") {
  const settings = await settingsFor(ctx);
  const workspace = safeTimeZone(settings.general?.timezone);
  return mode === "workspace" ? workspace : safeTimeZone(ctx.contact?.timezone || workspace);
}

// `sources` are the texts being filled: the coupon, product, object and catalog tags they use are looked up.
async function mergeDataFor(ctx, extra = {}, sources = [], mode = "send") {
  const settings = ctx.deps.featureValues ? await settingsFor(ctx) : {};
  const features = await ctx.deps.featureValues?.({
    db: ctx.db,
    projectId: ctx.automation.projectId,
    contact: ctx.contact,
    sources,
    mode: ctx.test ? "test" : mode,
    cache: ctx.cache.features,
    general: settings.general,
    accent: settings.branding?.primaryColor,
  });
  return {
    ...contactMergeData(ctx.contact || {}),
    ...(features || {}),
    automation_name: ctx.automation.name || "",
    survey_token: (!ctx.test && ctx.deps.surveyToken?.(ctx.contact?.id)) || "",
    ...extra,
  };
}

// A value a step can't do without (no coupon codes left): trouble on our side is tried again, the rest fails in words.
function valueProblem(ctx, action, error) {
  if (error?.name !== "MessageValueError") throw error;
  const detail = { error: error.reason };
  return error.temporary ? retryStep(ctx, action, detail) : failed(action, detail);
}

// Tracked events for this contact named `name` since `since` (optionally until), matching property filters.
export async function findContactEvent(ctx, { name, filters = [], since, until = null }) {
  if (!name) return null;
  let query = ctx.db
    .from("tracked_events")
    .select("id, name, properties, source, url, campaign_id, revenue, occurred_at")
    .eq("project_id", ctx.automation.projectId)
    .eq("contact_id", ctx.contact.id)
    .eq("name", name)
    .is("deleted_at", null)
    .gte("occurred_at", iso(since))
    .order("occurred_at", { ascending: true })
    .limit(100);
  if (until) query = query.lte("occurred_at", iso(until));
  return (rowsOf(await query) || []).find((e) => matchesPropertyFilters(eventSubject(e), filters)) || null;
}

// Goal definition for a goal node: inline config or the saved automation_goals row.
export async function goalDefinition(ctx, node) {
  const c = obj(node?.data?.config);
  if (c.source === "saved" && c.goalId) {
    const row = await memo(ctx.cache.goals, c.goalId, async () => {
      const goal = await ctx.db
        .from("automation_goals")
        .select("id, event_name, filters, window_days")
        .eq("id", c.goalId)
        .eq("project_id", ctx.automation.projectId)
        .is("deleted_at", null)
        .maybeSingle();
      return rowsOf(goal) || null;
    });
    if (!row) return null;
    return { goalId: row.id, event: row.event_name, filters: row.filters || [], windowDays: row.window_days };
  }
  if (!c.event) return null;
  return { goalId: null, event: c.event, filters: c.filters || [], windowDays: c.windowDays ?? null };
}

// The goal event the contact performed since entering (inside the window), or null.
export async function goalMet(ctx, def) {
  if (!def?.event) return null;
  const entered = new Date(ctx.enrollment.entered_at || ctx.now);
  const windowDays = boundedNumber(def.windowDays, 0, MAX_DAYS);
  const until = windowDays ? new Date(entered.getTime() + windowDays * DAY) : null;
  return findContactEvent(ctx, { name: def.event, filters: def.filters, since: entered, until });
}

const conversion = (ctx, node, def, event) => ({
  convertedAt: iso(ctx.now),
  goalNodeId: node.id,
  goalId: def?.goalId || null,
  goalEventId: event?.id || null,
});

// Quiet hours, frequency caps and warm-up limits for message steps; returns an outcome to short-circuit, or null to send.
async function messageGuard(ctx, channel, connectionId = null) {
  const key = stepIdempotencyKey(ctx.enrollment.id, ctx.node.id);
  const { data: existing } = await ctx.db.from("deliveries").select("id, status").eq("idempotency_key", key).maybeSingle();
  if (existing && SENT.has(existing.status)) return next("out", `${channel}.sent`, { deliveryId: existing.id, duplicate: true });
  if (ctx.late) return skipped(`${channel}.skipped`, { reason: "This step was due more than a day ago, so nothing was sent." });

  const { quietHours, frequencyCap: cap } = ctx.automation.settings;
  if (quietHours?.enabled && !ctx.skipWaits) {
    const until = quietHoursEnd(ctx.now, quietHours, await contactTimeZone(ctx, quietHours.timezone));
    if (until) return defer(until, "deferred.quiet_hours", { until: iso(until), start: quietHours.start, end: quietHours.end });
  }
  if (cap?.enabled && Number(cap.max) >= 1) {
    const days = boundedNumber(cap.periodDays, 1, MAX_DAYS, 7);
    const { count, error } = await ctx.db
      .from("deliveries")
      .select("id", { count: "exact", head: true })
      .eq("project_id", ctx.automation.projectId)
      .eq("contact_id", ctx.contact.id)
      .eq("source_type", "automation")
      .eq("source_id", ctx.automation.id)
      .gte("created_at", iso(addDays(ctx.now, -days)))
      .not("status", "in", "(failed,not_sent)");
    if (error) console.error("[automations.frequencyCap]", error.message);
    if (Number(count) >= Number(cap.max)) return skipped("skipped.frequency_cap", { reason: `Already sent ${count} from this automation in ${days} days.`, cap: cap.max });
  }

  // The workspace's and the channel's own rules. A test that skips waits also skips quiet hours.
  const saved = await marketingRules(ctx, channel, connectionId);
  const rules = ctx.skipWaits ? { ...saved, quietHours: null, channel: saved.channel ? { ...saved.channel, quietHours: { enabled: false } } : null } : saved;
  const weekly = rules.weeklyCap ? await recentMarketingCounts(ctx.db, ctx.automation.projectId, [ctx.contact.id], { now: ctx.now }) : new Map();
  const decision = await marketingDecision(ctx.db, {
    rules,
    projectId: ctx.automation.projectId,
    channel,
    contact: ctx.contact,
    weeklyCount: weekly.get(ctx.contact.id) || 0,
    at: ctx.now,
    connectionId,
    source: "automation",
  });
  if (decision.action === "later") return defer(new Date(decision.at), "deferred.quiet_hours", { until: decision.at, reason: decision.reason });
  if (decision.action === "skip") return skipped("skipped.frequency_cap", { reason: decision.reason });

  const left = ctx.deps.dailyCap ? await ctx.deps.dailyCap(ctx.db, ctx.automation.projectId, { channel }) : null;
  if (left === 0) {
    const until = new Date(ctx.now);
    until.setUTCHours(24, 0, 0, 0);
    return defer(until, "deferred.warmup_limit", { until: iso(until), reason: "Today's warm-up limit is reached." });
  }
  return null;
}

// What a message step does with dispatch()'s answer: sent, tried again later, or failed.
function messageOutcome(ctx, channel, res, detail) {
  if (SENT.has(res?.status)) return next("out", `${channel}.sent`, detail);
  if (res?.optedOut) return skipped(`${channel}.skipped`, { reason: res.error });
  const now = Date.now();
  // Another run handed this one over moments ago; look again once its outcome is settled.
  if (res?.status === "queued" && !res.error) return defer(new Date(now + STALE_QUEUED_MS + 60_000), `${channel}.waiting`, detail);
  const decision = retryDecision({
    channel,
    uncertain: Boolean(res?.uncertain),
    temporary: Boolean(res?.temporary),
    error: res?.error,
    attempts: Number(res?.attempts) || 1,
    firstAttemptAt: res?.firstAttemptAt,
    now,
  });
  if (decision.retry && res?.status !== "not_sent") {
    const until = new Date(now + decision.delayMs);
    return defer(until, `${channel}.retry`, { ...detail, attempt: (Number(res?.attempts) || 1) + 1, until: iso(until) });
  }
  return failed(`${channel}.${res?.status || "failed"}`, detail);
}

// -> true / false, or null when it can't be read.
async function isSuppressedAddress(ctx, channel, address) {
  const values = channel === "email" ? [address, emailDomain(address), `@${emailDomain(address)}`] : [address, phoneKey(address), `+${phoneKey(address)}`];
  const { data, error } = await ctx.db
    .from("suppressions")
    .select("kind, value, expires_at")
    .eq("project_id", ctx.automation.projectId)
    .is("deleted_at", null)
    .in("value", values.filter(Boolean))
    .limit(20);
  if (error) return null;
  return (data || []).some((s) => !s.expires_at || Date.parse(s.expires_at) > ctx.now.getTime());
}

// Latest consent status on a channel for this contact: "opted_in" | "opted_out" | "pending" | null.
async function latestConsent(ctx, channel) {
  const { data, error } = await ctx.db
    .from("contact_consents")
    .select("status, captured_at")
    .eq("project_id", ctx.automation.projectId)
    .eq("contact_id", ctx.contact.id)
    .eq("channel", channel)
    .is("deleted_at", null)
    .order("captured_at", { ascending: false })
    .limit(1);
  if (error) return { status: null, error: error.message };
  return { status: data?.[0]?.status ?? null };
}

// Without an answer about opt-outs nothing is sent; the step is tried again.
const unchecked = (ctx, channel) => retryStep(ctx, `${channel}.failed`, { error: "Couldn't check whether the contact opted out." });

async function loadCampaign(ctx, id) {
  return memo(ctx.cache.campaigns, id, async () => {
    const campaign = await ctx.db
      .from("campaigns")
      .select("id, name, subject, preheader, content, html, from_name, from_email, reply_to")
      .eq("id", id)
      .eq("project_id", ctx.automation.projectId)
      .is("deleted_at", null)
      .maybeSingle();
    return rowsOf(campaign) || null;
  });
}

async function sendEmail(ctx) {
  const c = obj(ctx.node.data?.config);
  const contact = ctx.contact;
  const to = addressFor(contact, "email");
  if (!to) return skipped("email.skipped", { reason: "The contact has no valid email address." });
  if (contact.status !== "subscribed") return skipped("email.skipped", { reason: `The contact is ${contact.status}.` });
  const consent = await latestConsent(ctx, "email");
  if (consent.error) return unchecked(ctx, "email");
  if (consent.status === "opted_out") return skipped("email.skipped", { reason: "The contact opted out of email." });
  const suppressed = await isSuppressedAddress(ctx, "email", to);
  if (suppressed === null) return unchecked(ctx, "email");
  if (suppressed) return skipped("email.skipped", { reason: "The address is suppressed." });
  const identity = await identityFor(ctx);
  const guard = await messageGuard(ctx, "email", identity.sender?.connectionId || null);
  if (guard) return guard;
  const { settings, brand } = identity;
  if (ctx.deps.getIdentity && !brand.address) return failed("email.failed", { error: ADDRESS_REQUIRED });

  const campaign = c.source === "campaign" && c.campaignId ? await loadCampaign(ctx, c.campaignId) : null;
  if (c.source === "campaign" && !campaign) return failed("email.failed", { error: "The campaign this email reuses no longer exists." });
  const doc = campaign ? obj(campaign.content) : composeEmailDocument(c);
  const subjectTpl = String(c.subject || "").trim() || campaign?.subject || "";
  const preheaderTpl = String(c.preheader || "").trim() || campaign?.preheader || "";
  if (!subjectTpl) return failed("email.failed", { error: "The email has no subject line." });

  const companyName = brand.companyName || "";
  const inherited = inheritedSender(identity);
  const from = sharedFrom(pickSenderName(c.fromName, campaign?.from_name, inherited.name));
  // Steps saved before the shared sender kept the customer's own address in fromEmail; replies still belong there.
  const replyTo = pickReplyTo(c.replyTo, c.fromEmail, campaign?.reply_to, campaign?.from_email, inherited.replyTo);
  const projectId = ctx.automation.projectId;
  let renderError = null;

  const message = async ({ deliveryId }) => {
    const links = ctx.deps.emailLinks ? ctx.deps.emailLinks({ deliveryId, contactId: contact.id, projectId }) : {};
    if (links?.error) {
      renderError = links.error;
      return {};
    }
    const hasBlocks = Array.isArray(doc.blocks) && doc.blocks.length;
    const mergeData = await mergeDataFor(
      ctx,
      {
        unsubscribe_url: links?.unsubscribe || "",
        preferences_url: links?.preferences || "",
        ...(links?.webView ? { view_in_browser_url: links.webView } : {}),
        company_name: companyName,
        company_address: brand.address || "",
      },
      [subjectTpl, preheaderTpl, hasBlocks ? doc : campaign?.html],
    );
    const subject = applyMergeTags(subjectTpl, mergeData).trim();
    const preheader = applyMergeTags(preheaderTpl, mergeData);
    let html = !hasBlocks && campaign?.html ? applyMergeTags(campaign.html, mergeData, { html: true }) : renderEmailDocument(doc, { mergeData, brand, preheader, subject }).html;
    if (ctx.deps.trackEmail) {
      html = ctx.deps.trackEmail(html, {
        deliveryId,
        links,
        tracking: settings.tracking,
        campaignName: ctx.automation.name,
        footer: { companyName, address: brand.address || "", footerText: brand.footerText || "" },
      });
    }
    return { subject, html, from, replyTo, headers: unsubscribeHeaders(links?.oneClick), label: "campaign.automation" };
  };

  const res = await ctx.deps.dispatch({
    db: ctx.db,
    projectId,
    channel: "email",
    to,
    contactId: contact.id,
    source: { type: "automation", id: ctx.automation.id },
    idempotencyKey: stepIdempotencyKey(ctx.enrollment.id, ctx.node.id),
    message,
    metadata: { automationId: ctx.automation.id, enrollmentId: ctx.enrollment.id, nodeId: ctx.node.id, test: ctx.test || undefined },
    retry: "auto",
  });
  const detail = { deliveryId: res?.deliveryId || null, to, ...(res?.error || renderError ? { error: renderError || res.error } : {}) };
  return messageOutcome(ctx, "email", renderError ? { ...res, error: renderError, uncertain: false, temporary: false } : res, detail);
}

async function sendText(ctx, channel) {
  const c = obj(ctx.node.data?.config);
  const contact = ctx.contact;
  const label = CHANNEL_LABEL[channel];
  const model = toContactModel(contact);
  const to = channel === "push" ? addressFor(model, "push") || String(contact.id) : addressFor(model, channel);
  if (!to) return skipped(`${channel}.skipped`, { reason: `The contact has no ${channel === "push" ? "push subscription" : "phone number"}.` });
  if (contact.status !== "subscribed") return skipped(`${channel}.skipped`, { reason: `The contact is ${contact.status}.` });
  const consent = await latestConsent(ctx, channel);
  if (consent.error) return unchecked(ctx, channel);
  if (consent.status !== "opted_in") return skipped(`${channel}.skipped`, { reason: `No ${label} opt-in on file.` });
  const suppressed = channel === "push" ? false : await isSuppressedAddress(ctx, channel, to);
  if (suppressed === null) return unchecked(ctx, channel);
  if (suppressed) return skipped(`${channel}.skipped`, { reason: "The number is suppressed." });
  const guard = await messageGuard(ctx, channel, c.connectionId || null);
  if (guard) return guard;

  let data;
  try {
    data = await mergeDataFor(ctx, {}, [c.body, c.title, c.template]);
  } catch (error) {
    return valueProblem(ctx, `${channel}.failed`, error);
  }
  let body = applyMergeTags(c.body || "", data).trim();
  if (channel === "sms" && body && !/\bstop\b/i.test(body)) body = `${body}\n\nReply STOP to opt out.`;
  const message =
    channel === "push"
      ? { title: applyMergeTags(c.title || "", data), body, text: body, url: c.url || null, label: "campaign.automation" }
      : channel === "whatsapp"
        ? { body, text: body, template: whatsappTemplate(c.template || c.templateName, data, { language: c.language }), label: "campaign.automation" }
        : { body, text: body, label: "campaign.automation" };

  const res = await ctx.deps.dispatch({
    db: ctx.db,
    projectId: ctx.automation.projectId,
    channel,
    to,
    contactId: contact.id,
    connectionId: c.connectionId || null,
    source: { type: "automation", id: ctx.automation.id },
    idempotencyKey: stepIdempotencyKey(ctx.enrollment.id, ctx.node.id),
    message,
    metadata: { automationId: ctx.automation.id, enrollmentId: ctx.enrollment.id, nodeId: ctx.node.id, test: ctx.test || undefined },
    retry: "auto",
  });
  return messageOutcome(ctx, channel, res, { deliveryId: res?.deliveryId || null, to, ...(res?.error ? { error: res.error } : {}) });
}

async function runWait(ctx) {
  const c = obj(ctx.node.data?.config);
  const waiting = obj(ctx.enrollment.context?.waiting);
  const resuming = waiting.nodeId === ctx.node.id;
  const nowIso = iso(ctx.now);

  if (c.mode === "event") {
    if (resuming || ctx.skipWaits) {
      const since = resuming ? waiting.since : ctx.enrollment.entered_at || nowIso;
      const found = await findContactEvent(ctx, { name: c.event, filters: c.filters, since });
      if (found) return next("event", "wait.event", { eventId: found.id, event: c.event });
      if (ctx.skipWaits || !resuming || ctx.now.getTime() >= Date.parse(waiting.until)) return next("timeout", "wait.timeout", { event: c.event });
      return waitFor(new Date(waiting.until), waiting, "wait.pending", {}, { silent: true });
    }
    const until = addDuration(ctx.now, c.timeoutAmount, c.timeoutUnit);
    return waitFor(until, { nodeId: ctx.node.id, kind: "event", since: nowIso, until: iso(until), event: c.event, filters: c.filters || [] }, "wait.started", {
      until: iso(until),
      event: c.event,
    });
  }

  if (resuming) {
    if (ctx.now.getTime() < Date.parse(waiting.until)) return waitFor(new Date(waiting.until), waiting, "wait.pending", {}, { silent: true });
    return next("out", "wait.done");
  }
  if (ctx.skipWaits) return next("out", "wait.skipped", { reason: "Test run skips waits." });
  const until = c.mode === "until" ? nextWeekdayTime(ctx.now, { weekdays: c.weekdays, time: c.time }, await contactTimeZone(ctx, c.timezone)) : addDuration(ctx.now, c.amount, c.unit);
  if (until.getTime() <= ctx.now.getTime()) return next("out", "wait.done");
  return waitFor(until, { nodeId: ctx.node.id, kind: c.mode === "until" ? "until" : "duration", since: nowIso, until: iso(until) }, "wait.started", { until: iso(until) });
}

// List memberships / events / deliveries a rule set needs, loaded for this one contact.
async function ruleContext(ctx, conditions) {
  const needs = conditionNeeds(conditions);
  const since = needs.allTime || !needs.sinceDays ? null : iso(ctx.now.getTime() - Math.min(needs.sinceDays, MAX_DAYS) * DAY);
  const projectId = ctx.automation.projectId;
  const contactId = ctx.contact.id;
  const load = async (enabled, build) => (enabled ? rowsOf(await build()) || [] : []);
  const names = [...needs.eventNames].filter(Boolean);
  const [listMembers, events, deliveries] = await Promise.all([
    load(needs.lists, () => ctx.db.from("list_members").select("list_id, contact_id, status, deleted_at").eq("project_id", projectId).eq("contact_id", contactId).is("deleted_at", null)),
    load(names.length, () => {
      let q = ctx.db.from("tracked_events").select("id, contact_id, name, occurred_at, properties").eq("project_id", projectId).eq("contact_id", contactId).in("name", names).is("deleted_at", null).limit(2000);
      if (since) q = q.gte("occurred_at", since);
      return q;
    }),
    load(needs.deliveries, () => {
      let q = ctx.db.from("deliveries").select("id, contact_id, channel, status, sent_at, opened_at, clicked_at, created_at").eq("project_id", projectId).eq("contact_id", contactId).is("deleted_at", null).limit(2000);
      if (since) q = q.gte("created_at", since);
      return q;
    }),
  ]);
  return buildContextIndex({ listMembers, events, deliveries, now: ctx.now.getTime() })(contactId);
}

async function runCondition(ctx) {
  const c = obj(ctx.node.data?.config);
  if (c.mode === "event") {
    const since = ctx.now.getTime() - boundedNumber(c.withinDays, 0, MAX_DAYS) * DAY;
    const found = await findContactEvent(ctx, { name: c.event, filters: c.filters, since });
    const yes = c.performed === false ? !found : Boolean(found);
    return next(yes ? "yes" : "no", `condition.${yes ? "yes" : "no"}`, { event: c.event, matchedEventId: found?.id || null });
  }
  if (c.mode === "message") {
    const found = await ctx.db
      .from("deliveries")
      .select("id, status, opened_at, clicked_at, open_count, click_count")
      .eq("idempotency_key", stepIdempotencyKey(ctx.enrollment.id, c.messageNodeId))
      .maybeSingle();
    const delivery = rowsOf(found);
    const clicked = Boolean(delivery && (delivery.clicked_at || Number(delivery.click_count) > 0 || delivery.status === "clicked"));
    const opened = Boolean(delivery && (clicked || delivery.opened_at || Number(delivery.open_count) > 0 || delivery.status === "opened" || delivery.status === "read"));
    const yes = c.engagement === "clicked" ? clicked : opened;
    return next(yes ? "yes" : "no", `condition.${yes ? "yes" : "no"}`, { messageNodeId: c.messageNodeId, deliveryId: delivery?.id || null, engagement: c.engagement || "opened" });
  }

  let rule = { match: c.match === "any" ? "any" : "all", conditions: Array.isArray(c.conditions) ? c.conditions : [] };
  if (c.source === "saved") {
    const saved = await memo(ctx.cache.conditionSets, c.conditionSetId, async () => {
      const set = await ctx.db
        .from("automation_conditions")
        .select("id, match, conditions")
        .eq("id", c.conditionSetId)
        .eq("project_id", ctx.automation.projectId)
        .is("deleted_at", null)
        .maybeSingle();
      return rowsOf(set) || null;
    });
    if (!saved) return next("no", "condition.no", { error: "The saved condition no longer exists." }, { status: "failed" });
    rule = { match: saved.match === "any" ? "any" : "all", conditions: Array.isArray(saved.conditions) ? saved.conditions : [] };
  }
  const yes = matchesConditions(toContactModel(ctx.contact), rule, await ruleContext(ctx, rule.conditions));
  return next(yes ? "yes" : "no", `condition.${yes ? "yes" : "no"}`, { rules: rule.conditions.length, match: rule.match });
}

// FNV-1a: a stable 0..99 bucket per enrollment and node, so a re-run takes the same path.
export function splitBucket(seed) {
  let h = 0x811c9dc5;
  for (const ch of String(seed)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 100;
}

function runSplit(ctx) {
  const branches = (obj(ctx.node.data?.config).branches || []).filter((b) => b?.key);
  if (!branches.length) return next("out", "split.none");
  const bucket = splitBucket(`${ctx.enrollment.id}:${ctx.node.id}`);
  let edge = 0;
  for (const b of branches) {
    edge += Number(b.percent) || 0;
    if (bucket < edge) return next(b.key, `split.${b.key}`, { bucket, label: b.label || b.key });
  }
  const last = branches[branches.length - 1];
  return next(last.key, `split.${last.key}`, { bucket, label: last.label || last.key });
}

async function runUpdateContact(ctx) {
  const c = obj(ctx.node.data?.config);
  const contact = ctx.contact;
  let data;
  try {
    data = await mergeDataFor(ctx, {}, [c.fields]);
  } catch (error) {
    return valueProblem(ctx, "contact.failed", error);
  }
  const patch = {};
  const tags = new Set(Array.isArray(contact.tags) ? contact.tags : []);
  const added = (c.addTags || []).map((t) => String(t).trim()).filter((t) => t && !tags.has(t));
  for (const t of added) tags.add(t);
  const removed = (c.removeTags || []).map((t) => String(t).trim()).filter((t) => t && tags.has(t));
  for (const t of removed) tags.delete(t);
  if (added.length || removed.length) patch.tags = [...tags];
  const fields = (c.fields || []).filter((f) => String(f?.key || "").trim());
  if (fields.length) {
    const attributes = { ...obj(contact.attributes) };
    for (const f of fields) attributes[String(f.key).trim()] = typeof f.value === "string" ? applyMergeTags(f.value, data) : f.value ?? null;
    patch.attributes = attributes;
  }
  const delta = Math.round(Number(c.leadScoreDelta) || 0);
  if (delta) patch.lead_score = Math.max(0, Math.min(100, (Number(contact.lead_score) || 0) + delta));
  if (!Object.keys(patch).length) return skipped("contact.unchanged", { reason: "Nothing to change." });

  const { data: updated, error } = await ctx.db.from("contacts").update(patch).eq("id", contact.id).eq("project_id", ctx.automation.projectId).select("*").maybeSingle();
  if (error) return failed("contact.failed", { error: error.message });
  return next("out", "contact.updated", { addedTags: added, removedTags: removed, fields: fields.map((f) => f.key), leadScoreDelta: delta || undefined }, { contact: updated || { ...contact, ...patch } });
}

async function runList(ctx) {
  const c = obj(ctx.node.data?.config);
  const projectId = ctx.automation.projectId;
  const list = rowsOf(await ctx.db.from("lists").select("id, name").eq("id", c.listId).eq("project_id", projectId).is("deleted_at", null).maybeSingle());
  if (!list) return failed("list.failed", { error: "That list no longer exists." });
  if (c.action === "remove") {
    const { error } = await ctx.db
      .from("list_members")
      .update({ status: "removed", deleted_at: iso(ctx.now) })
      .eq("list_id", list.id)
      .eq("contact_id", ctx.contact.id)
      // Someone who left keeps that record, or a later "add to list" would sign them up again.
      .neq("status", "unsubscribed")
      .is("deleted_at", null);
    if (error) return failed("list.failed", { error: error.message });
    return next("out", "list.removed", { listId: list.id, list: list.name });
  }
  const member = rowsOf(await ctx.db.from("list_members").select("id, status").eq("list_id", list.id).eq("contact_id", ctx.contact.id).maybeSingle());
  if (member?.status === "unsubscribed") return skipped("list.skipped", { list: list.name, reason: "The contact unsubscribed from this list, so they weren't added again." });
  const { error } = await ctx.db
    .from("list_members")
    .upsert({ project_id: projectId, list_id: list.id, contact_id: ctx.contact.id, status: "subscribed", source: "automation", deleted_at: null }, { onConflict: "list_id,contact_id" });
  if (error) return failed("list.failed", { error: error.message });
  return next("out", "list.added", { listId: list.id, list: list.name });
}

function webhookPayload(ctx) {
  const contact = ctx.contact;
  return {
    automation: { id: ctx.automation.id, name: ctx.automation.name, kind: ctx.automation.kind },
    step: { id: ctx.node.id, type: ctx.node.type },
    enrollment: { id: ctx.enrollment.id, enteredAt: ctx.enrollment.entered_at, test: Boolean(ctx.test) },
    contact: {
      id: contact.id,
      email: contact.email || null,
      phone: contact.phone || null,
      first_name: contact.first_name || "",
      last_name: contact.last_name || "",
      status: contact.status,
      tags: contact.tags || [],
      attributes: obj(contact.attributes),
    },
    occurredAt: iso(ctx.now),
  };
}

async function runWebhook(ctx) {
  const c = obj(ctx.node.data?.config);
  const payload = webhookPayload(ctx);
  if (c.target === "endpoints") {
    const event = String(c.event || "automation.step").trim();
    const queued = await ctx.deps.emitWebhook(ctx.db, ctx.automation.projectId, event, payload);
    return queued > 0 ? next("out", "webhook.queued", { event, queued }) : skipped("webhook.skipped", { event, reason: "No active endpoint is subscribed to this event." });
  }
  if (!isValidWebhookUrl(c.url)) return failed("webhook.failed", { error: "The webhook URL isn't a public https address." });
  const res = await ctx.deps.postWebhook({ url: c.url, secret: c.secret || "", event: c.event || "automation.step", payload });
  if (res?.ok) return next("out", "webhook.sent", { url: c.url, status: res.status });
  const detail = { url: c.url, status: res?.status ?? null, error: res?.error || "The endpoint didn't accept the request." };
  // No answer, a rate limit or a server error may pass; any other refusal won't.
  const mayPass = !res?.status || res.status === 429 || res.status >= 500;
  return mayPass ? retryStep(ctx, "webhook.failed", detail) : failed("webhook.failed", detail);
}

const escapeHtml = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function runNotify(ctx) {
  const c = obj(ctx.node.data?.config);
  const to = String(c.email || "").trim();
  if (!to) return failed("notify.failed", { error: "No teammate is selected." });
  // A teammate only sees a code the contact already has; the note never uses one up.
  let data;
  try {
    data = await mergeDataFor(ctx, {}, [c.subject, c.message], "view");
  } catch (error) {
    return valueProblem(ctx, "notify.failed", error);
  }
  const subject = applyMergeTags(c.subject || `${ctx.automation.name}: a contact reached a step`, data).trim();
  const message = applyMergeTags(c.message || "", data).trim();
  const contact = ctx.contact;
  const who = [[contact.first_name, contact.last_name].filter(Boolean).join(" "), contact.email || contact.phone].filter(Boolean).join(" · ");
  const lines = [message, `Contact: ${who || contact.id}`, `Automation: ${ctx.automation.name}`].filter(Boolean);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#18181b">${lines.map((l) => `<p style="margin:0 0 12px">${escapeHtml(l).replace(/\n/g, "<br>")}</p>`).join("")}</div>`;
  const res = await ctx.deps.sendSystemEmail({ to, subject, html, text: lines.join("\n\n"), label: "campaign.automation.notify" });
  if (res?.ok) return next("out", "notify.sent", { to });
  const detail = { to, error: res?.error || "The notification couldn't be sent." };
  return res?.temporary ? retryStep(ctx, "notify.failed", detail) : failed("notify.failed", detail);
}

async function runGoal(ctx) {
  const c = obj(ctx.node.data?.config);
  const context = obj(ctx.enrollment.context);
  if (context.convertedAt && context.goalNodeId === ctx.node.id) return next("out", "goal.reached", { already: true });
  const def = await goalDefinition(ctx, ctx.node);
  if (!def) return failed("goal.failed", { error: "The goal is missing its event." });
  const event = await goalMet(ctx, def);
  if (event) return next("out", "goal.reached", { event: def.event, eventId: event.id }, { context: conversion(ctx, ctx.node, def, event) });

  const waiting = obj(context.waiting);
  if (waiting.nodeId === ctx.node.id) {
    if (ctx.now.getTime() >= Date.parse(waiting.until)) return end("exited", "goal_not_met", "goal.not_met", { event: def.event });
    return waitFor(new Date(waiting.until), waiting, "goal.pending", {}, { silent: true });
  }
  if (c.ifNotMet === "exit") return end("exited", "goal_not_met", "goal.not_met", { event: def.event });
  if (c.ifNotMet === "wait" && !ctx.skipWaits) {
    const until = addDays(ctx.now, boundedNumber(c.waitDays, 1, MAX_DAYS, 7));
    return waitFor(until, { nodeId: ctx.node.id, kind: "goal", since: ctx.enrollment.entered_at || iso(ctx.now), until: iso(until), event: def.event, filters: def.filters }, "goal.waiting", {
      event: def.event,
      until: iso(until),
    });
  }
  return next("out", "goal.not_met", { event: def.event }, { status: "skipped" });
}

// ctx: { db, deps, automation (engine view), enrollment (row), contact (row), node, now (Date), skipWaits, test, late, cache }.
export async function executeNode(ctx) {
  const type = ctx.node?.type;
  if (type in MESSAGE_CHANNELS) {
    const channel = MESSAGE_CHANNELS[type];
    return channel === "email" ? sendEmail(ctx) : sendText(ctx, channel);
  }
  switch (type) {
    case "trigger":
      return next("out", "trigger", {}, { silent: true });
    case "wait":
      return runWait(ctx);
    case "condition":
      return runCondition(ctx);
    case "split":
      return runSplit(ctx);
    case "goal":
      return runGoal(ctx);
    case "exit":
      return end("completed", String(obj(ctx.node.data?.config).reason || "").trim() || "exit_step", "exit");
    case "update_contact":
      return runUpdateContact(ctx);
    case "list":
      return runList(ctx);
    case "webhook":
      return runWebhook(ctx);
    case "notify":
      return runNotify(ctx);
    default:
      return failed("unknown_step", { error: `Unknown step type "${type}".` });
  }
}

export { conversion as goalConversion };
