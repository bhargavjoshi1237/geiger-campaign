// Stand-ins for the deliverability routes. The browser has no DNS, so blocklist checks and address checks repeat the
// recorded result; warm-up and health figures come from the app's own code over the in-memory tables.

import { campaignDb } from "../client.js";
import { find, invalid, listOf, missing, now, PROJECT, refuse, SENDING_OFF, table, uuid } from "./demo.js";
import { resolveAudience } from "../../audience/resolve.js";
import { combineResult, precheckEmail, splitEmails } from "../../deliverability/email_check.js";
import { getDeliverabilityHealth } from "../../deliverability/health.js";
import { normalizeDomainName } from "../../deliverability/records.js";
import { getDailySendCap, planUsageToday } from "../../deliverability/warmup.js";
import { addDaysIso, warmupDay } from "../../deliverability/warmup_curves.js";

const DAY = 86_400_000;
const MAX_BATCH = 200;
const CONTACT_BATCH = 100;
const FRESH_DAYS = 30;
const NO_LOOKUP = "The demo doesn't look up real domains.";
const isDemoDomain = (domain) => /(^|\.)example\.com$/.test(domain || "");

function checkBlocklists({ params, body }) {
  const raw = String(body?.target || "").trim().toLowerCase();
  const target = /^\d{1,3}(\.\d{1,3}){3}$/.test(raw) ? raw : normalizeDomainName(raw);
  if (!target) return invalid("Enter an IPv4 address or a domain name.");
  const history = listOf("blocklist_checks", params.projectId)
    .filter((r) => r.target === target)
    .sort((a, b) => b.checked_at.localeCompare(a.checked_at));
  if (!history.length) return refuse("New blocklist checks are switched off in the demo. Try one of the targets already listed.");
  const at = now();
  const run = uuid();
  const rows = history
    .filter((r) => r.run_id === history[0].run_id)
    .map((r) => ({ ...structuredClone(r), id: uuid(), run_id: run, checked_at: at, created_at: at, updated_at: at }));
  table("blocklist_checks").unshift(...rows);
  return { target, targetType: rows[0].target_type, rows, note: "The demo repeats the last result.", resolvedIps: [] };
}

function checkAddress(projectId, email) {
  const known = table("email_validations").find((r) => r.project_id === projectId && r.email === email);
  if (known) return { email, domain: known.domain, result: known.result, reasons: known.reasons, suggestion: known.suggestion, problem: known.metadata?.problem || null };
  const pre = precheckEmail(email);
  const looked = !pre.syntaxOk || isDemoDomain(pre.domain);
  const reasons = looked ? pre.reasons : ["dns_error", ...pre.reasons];
  return { email: pre.email, domain: pre.domain, result: combineResult(reasons), reasons, suggestion: pre.suggestion, problem: pre.problem || (looked ? null : NO_LOOKUP) };
}

function saveChecks(projectId, emails, contacts, source) {
  const byEmail = new Map(contacts.filter((c) => c.email).map((c) => [c.email.toLowerCase(), c]));
  const counts = { valid: 0, risky: 0, invalid: 0, unknown: 0 };
  let stamped = 0;
  const rows = emails.map((email) => {
    const { problem, ...result } = checkAddress(projectId, email);
    const at = now();
    const contact = byEmail.get(result.email);
    counts[result.result] += 1;
    if (contact) {
      const { reasons, suggestion } = result;
      contact.metadata = { ...contact.metadata, emailValidation: { result: result.result, reasons, suggestion, checkedAt: at } };
      stamped += 1;
    }
    const fields = { ...result, checked_at: at, source, metadata: problem ? { problem } : {}, updated_at: at, deleted_at: null };
    const known = table("email_validations").find((r) => r.project_id === projectId && r.email === result.email);
    if (known) return Object.assign(known, fields, { contact_id: contact?.id || known.contact_id });
    const row = { id: uuid(), project_id: projectId, mx: [], contact_id: contact?.id || null, created_by: null, created_at: at, ...fields };
    table("email_validations").unshift(row);
    return row;
  });
  return { rows, counts, stamped };
}

function validate({ params, body }) {
  const emails = splitEmails([body?.emails].flat().join("\n"));
  if (!emails.length) return invalid("Add at least one address.");
  if (emails.length > MAX_BATCH) return invalid(`Validate up to ${MAX_BATCH} addresses per request.`);
  return saveChecks(params.projectId, emails, listOf("contacts", params.projectId), "manual");
}

const isFresh = (contact) => Date.now() - Date.parse(contact.metadata?.emailValidation?.checkedAt || 0) < FRESH_DAYS * DAY;

async function contactsIn(projectId, scope) {
  const contacts = listOf("contacts", projectId).filter((c) => c.email);
  if (scope?.type === "segment") {
    const ids = new Set((await resolveAudience(campaignDb(), projectId, { segmentIds: [scope.id] }, { channel: "email" })).map((c) => c.id));
    return contacts.filter((c) => ids.has(c.id));
  }
  if (scope?.type !== "list") return contacts;
  const ids = new Set(listOf("list_members", projectId).filter((m) => m.list_id === scope.id && m.status !== "removed").map((m) => m.contact_id));
  return contacts.filter((c) => ids.has(c.id));
}

async function validateContacts({ params, body }) {
  const start = Math.max(0, Number(body?.cursor) || 0);
  const size = Math.min(CONTACT_BATCH, Math.max(1, Number(body?.batchSize) || CONTACT_BATCH));
  const all = await contactsIn(params.projectId, body?.scope);
  const batch = all.slice(start, start + size);
  const due = body?.skipFresh ? batch.filter((c) => !isFresh(c)) : batch;
  const saved = saveChecks(params.projectId, due.map((c) => c.email.toLowerCase()), due, "contacts");
  return { ...saved, validated: due.length, skipped: batch.length - due.length, total: all.length, nextCursor: start + batch.length, done: batch.length < size };
}

function sendsByDay(plan) {
  const counts = new Map();
  for (const d of listOf("deliveries", plan.project_id)) {
    if (d.channel !== plan.channel || ["failed", "not_sent"].includes(d.status)) continue;
    if (plan.connection_id && d.connection_id !== plan.connection_id) continue;
    const day = d.created_at.slice(0, 10);
    counts.set(day, (counts.get(day) || 0) + 1);
  }
  return counts;
}

async function warmupProgress({ params }) {
  const plan = find("warmup_plans", params.projectId, params.planId);
  if (!plan) return missing("Warm-up plan not found.");
  const sent = sendsByDay(plan);
  const days = plan.schedule.slice(0, Math.max(0, warmupDay(plan))).map(({ day, cap }) => {
    const date = addDaysIso(plan.start_date, day - 1);
    return { day, date, cap, sent: sent.get(date) || 0 };
  });
  return { days, today: await planUsageToday(campaignDb(), plan) };
}

async function warmupUsage({ params }) {
  const db = campaignDb();
  const plans = listOf("warmup_plans", params.projectId).filter((p) => p.status !== "completed");
  const usage = await Promise.all(plans.map((p) => planUsageToday(db, p)));
  const channels = [...new Set(plans.map((p) => p.channel))];
  const remaining = await Promise.all(channels.map(async (channel) => [channel, await getDailySendCap(db, params.projectId, { channel })]));
  return { plans: Object.fromEntries(usage.map((u) => [u.planId, u])), remaining: Object.fromEntries(remaining) };
}

function sendPlacementTest({ params }) {
  return find("placement_tests", params.projectId, params.testId) ? refuse(SENDING_OFF) : missing("Placement test not found.");
}

const BASE = `${PROJECT}/deliverability`;

export const deliverabilityRoutes = [
  ["POST", `${BASE}/blocklists/check`, checkBlocklists],
  ["POST", `${BASE}/validations`, validate],
  ["POST", `${BASE}/validations/contacts`, validateContacts],
  ["POST", `${BASE}/placement/:testId/send`, sendPlacementTest],
  ["GET", `${BASE}/warmup/usage`, warmupUsage],
  ["GET", `${BASE}/warmup/:planId/progress`, warmupProgress],
  ["GET", `${BASE}/health`, async ({ params }) => (await getDeliverabilityHealth(campaignDb(), params.projectId)) || { score: null, reasons: [] }],
];
