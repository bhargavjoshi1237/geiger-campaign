// Stand-ins for the automation routes. The app's own validator and engine run over the in-memory tables, so paths,
// waits, tags and lists work; every step that would send or call out is logged as skipped.

import { campaignDb } from "../client.js";
import { json } from "../intercept_fetch.js";
import { change, find, invalid, listOf, missing, now, PROJECT, refuse, SENDING_OFF, table, uuid } from "./demo.js";
import { advanceEnrollment, enrollContact, refreshAutomationStats, stopEnrollment } from "../../automations/engine.js";
import { triggerFromGraph } from "../../automations/graph.js";
import { normalizeAutomation } from "../../automations/model.js";
import { validateAutomation } from "../../automations/validation.js";
import { loadEmailIdentity } from "../../email/identity.js";
import { getWorkspaceSettings } from "../../settings/server.js";

const NOT_FOUND = "Automation not found.";
const RUNNING = ["active", "waiting"];
const MAX_MANUAL = 100;
const SKIPPED = {
  no_reentry: "They were in this automation before, and re-entry is off.",
  running: "They are already in this automation.",
  contact_missing: "That contact doesn't exist in this project.",
};

const automationOf = (params) => find("automations", params.projectId, params.automationId);

// The engine carries on past these; skipSends() then corrects what the log says about them.
const NO_SENDS = {
  dispatch: async () => ({ status: "sent", deliveryId: null }),
  sendSystemEmail: async () => ({ ok: true }),
  emitWebhook: async () => 1,
  postWebhook: async () => ({ ok: true }),
  getSettings: getWorkspaceSettings,
  getIdentity: loadEmailIdentity,
  emailLinks: () => ({ unsubscribe: "#unsubscribe", preferences: "#preferences" }),
};

function skipSends(enrollmentId, logs) {
  const correct = (log) => {
    const step = /^(\w+)\.(sent|queued)$/.exec(log.action)?.[1];
    return step ? Object.assign(log, { action: `${step}.skipped`, status: "skipped", detail: { reason: SENDING_OFF } }) : log;
  };
  for (const row of table("automation_step_logs")) if (row.enrollment_id === enrollmentId) correct(row);
  return logs.map(correct);
}

async function run(db, automation, enrollment, options = {}) {
  const out = await advanceEnrollment(db, enrollment, { automation, deadline: Date.now() + 20_000, deps: NO_SENDS, maxSteps: 50, ...options });
  return { ...out, logs: skipSends(enrollment.id, out.logs) };
}

function publish({ params }) {
  const row = automationOf(params);
  if (!row) return missing(NOT_FOUND);
  if (row.status === "archived") return refuse("Restore this automation before publishing it.");
  const automation = normalizeAutomation(row);
  const ids = (name) => new Set(listOf(name, params.projectId).map((r) => r.id));
  const result = validateAutomation(automation, {
    campaignIds: ids("campaigns"),
    listIds: ids("lists"),
    conditionSetIds: ids("automation_conditions"),
    goalIds: ids("automation_goals"),
    templates: new Map(listOf("message_templates", params.projectId).map((t) => [t.id, t])),
  });
  if (result.errors) {
    const errors = result.issues.filter((i) => i.severity === "error");
    return json({ error: `Fix ${errors.length} ${errors.length === 1 ? "issue" : "issues"} before publishing.`, code: "invalid_automation", errors }, 422);
  }
  change(row, { status: "active", published_at: now(), trigger: triggerFromGraph(automation.graph) || {} });
  return { id: row.id, status: row.status, publishedAt: row.published_at };
}

function pause({ params }) {
  const row = automationOf(params);
  if (!row) return missing(NOT_FOUND);
  if (row.status !== "active") return refuse("Only a live automation can be paused.");
  change(row, { status: "paused" });
  return { id: row.id, status: row.status };
}

async function testEnroll({ params, body }) {
  const row = automationOf(params);
  if (!row) return missing(NOT_FOUND);
  if (!find("contacts", params.projectId, body?.contactId)) return missing(SKIPPED.contact_missing);
  const skipWaits = body.skipWaits !== false;
  const db = campaignDb();
  const res = await enrollContact(db, { automation: row, contactId: body.contactId, triggerKey: `test:${uuid()}`, context: { test: true, skipWaits }, ignoreReentry: true });
  if (res.duplicate) return refuse("This contact is already running through this automation.");
  if (!res.enrollment) return invalid("Couldn't enroll the contact.");
  const out = await run(db, row, res.enrollment, { skipWaits });
  await refreshAutomationStats(db, row.id);
  return { enrollmentId: res.enrollment.id, status: out.status, currentNodeId: out.currentNodeId, nextRunAt: out.nextRunAt, steps: [...res.logs, ...out.logs] };
}

async function enroll({ params, body }) {
  const row = automationOf(params);
  if (!row) return missing(NOT_FOUND);
  if (row.status !== "active") return refuse("Publish this automation before adding contacts.");
  const ids = [...new Set(Array.isArray(body?.contactIds) ? body.contactIds : [])];
  if (!ids.length) return invalid("Pick at least one contact.");
  if (ids.length > MAX_MANUAL) return invalid(`Add at most ${MAX_MANUAL} contacts at a time.`);
  const db = campaignDb();
  const skipped = [];
  let added = 0;
  for (const contactId of ids) {
    const res = await enrollContact(db, { automation: row, contactId, triggerKey: `manual:${uuid()}`, context: { trigger: { type: "manual" } } });
    if (res.enrollment) {
      added += 1;
      await run(db, row, res.enrollment);
    } else skipped.push({ contactId, reason: SKIPPED[res.reason] || "Couldn't add this contact." });
  }
  await refreshAutomationStats(db, row.id);
  return { added, skipped };
}

async function stats({ params }) {
  if (!automationOf(params)) return missing(NOT_FOUND);
  return (await campaignDb().rpc("automation_stats", { p_automation: params.automationId })).data;
}

async function exit({ params }) {
  const row = automationOf(params);
  if (!row) return missing(NOT_FOUND);
  const enrollment = find("automation_enrollments", params.projectId, params.enrollmentId);
  if (enrollment?.automation_id !== row.id) return missing("Enrollment not found.");
  if (!RUNNING.includes(enrollment.status)) return refuse("This contact has already left the automation.");
  const db = campaignDb();
  await stopEnrollment(db, enrollment, { automation: row, status: "exited", reason: "removed" });
  await refreshAutomationStats(db, row.id);
  return { id: enrollment.id, status: enrollment.status };
}

const AUTOMATION = `${PROJECT}/automations/:automationId`;

export const automationsRoutes = [
  ["POST", `${AUTOMATION}/publish`, publish],
  ["POST", `${AUTOMATION}/pause`, pause],
  ["POST", `${AUTOMATION}/test-enroll`, testEnroll],
  ["POST", `${AUTOMATION}/enroll`, enroll],
  ["GET", `${AUTOMATION}/stats`, stats],
  ["POST", `${AUTOMATION}/enrollments/:enrollmentId/exit`, exit],
];
