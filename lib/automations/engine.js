// The automation engine (isomorphic, deps-injected): enrolls contacts, walks each enrollment through its
// graph step by step, and runs the scheduler tick (event triggers from tracked_events, date/inactivity scans,
// due enrollments, stats). Works on supabase-js and the playground memory client; idempotent by design —
// trigger_key + the running-enrollment unique index + dispatch idempotency keys.

import { getNode, graphNodes, nextNodeId, triggerFromGraph, triggerNodeOf } from "./graph.js";
import { normalizeSettings } from "./model.js";
import { isScheduledTrigger, matchesEventTrigger } from "./triggers.js";
import { computeAutomationStats, statsColumn } from "./stats.js";
import { localDate, localMinutes, parseTime, safeTimeZone, shiftDate, zonedTimeToUtc } from "./schedule.js";
import { createCache, executeNode, goalConversion, goalDefinition, goalMet, retryStep, settingsFor } from "./executors.js";
import { pagedSelect } from "@/lib/crm/paging";
import { MAX_DAYS, boundedNumber } from "@/lib/workspace/bounded_number";

export { createCache };

const RUNNING = ["active", "waiting"];
const EVENT_BATCH = 500;
const DUE_BATCH = 200;
const SCAN_BATCH = 450;
const ID_CHUNK = 150;
// Contacts advanced at the same time; one contact's own runs always go one after the other.
const CONCURRENCY = 5;
const SCAN_EVERY_MS = 55 * 60_000;
const EVENT_SETTLE_MS = 2_000;
export const CLAIM_MS = 10 * 60_000;
// After this long without the scheduler, an event no longer starts a run and an overdue message isn't sent.
const LATE_MS = 24 * 3_600_000;
// How long after midnight a date automation set for late last evening still starts.
const CATCH_UP_MS = 3 * 3_600_000;
// A run that takes this many steps without waiting is probably going in circles, so it takes a break.
const LOOP_BREAK_MS = 5 * 60_000;

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const iso = (d) => new Date(d).toISOString();
const past = (deadline) => Boolean(deadline) && Date.now() > deadline;
// The database won't ever accept this data; any other error may pass, so the work is kept for a later turn.
const refused = (error) => /^(22|23|42)/.test(error?.code || "");

// Engine view of an automation from a raw row or a normalized model.
export function asEngineAutomation(a) {
  if (!a) return null;
  const graph = a.graph && Array.isArray(a.graph.nodes) ? a.graph : { nodes: [], edges: [] };
  return {
    id: a.id,
    projectId: a.project_id ?? a.projectId,
    kind: a.kind || "workflow",
    name: a.name || "Untitled automation",
    status: a.status || "draft",
    graph,
    trigger: triggerFromGraph(graph) || obj(a.trigger),
    settings: normalizeSettings(a.settings),
    publishedAt: a.published_at ?? a.publishedAt ?? null,
    deletedAt: a.deleted_at ?? a.deletedAt ?? null,
  };
}

// Engine views of stored rows; one that can't be read is logged and left out, so it can't stop the others.
function readAutomations(rows) {
  return (rows || []).flatMap((row) => {
    try {
      return [asEngineAutomation(row)];
    } catch (error) {
      console.error("[automations.read]", row?.id, error);
      return [];
    }
  });
}

const AUTOMATION_COLUMNS = "id, project_id, kind, name, status, trigger, graph, settings, published_at, deleted_at";

export async function insertStepLog(db, { automation, enrollment, node, action, status = "ok", detail = {}, now = new Date() }) {
  const row = {
    project_id: automation.projectId,
    automation_id: automation.id,
    enrollment_id: enrollment.id,
    contact_id: enrollment.contact_id,
    node_id: node?.id || enrollment.current_node_id || "unknown",
    node_type: node?.type || "",
    action: String(action || "").slice(0, 80),
    status,
    detail: obj(detail),
    created_at: iso(now),
  };
  const { error } = await db.from("automation_step_logs").insert(row);
  if (error) console.error("[automations.log]", error.message);
  return { nodeId: row.node_id, nodeType: row.node_type, action: row.action, status, detail: row.detail, createdAt: row.created_at };
}

const isUniqueViolation = (error) => error?.code === "23505" || /duplicate key|unique/i.test(error?.message || "");

// Starts one contact's run. -> { enrollment, duplicate?, reason?, retry? (the database didn't answer), logs }
export async function enrollContact(db, { automation, contactId, triggerKey = null, context = {}, now = new Date(), ignoreReentry = false }) {
  const a = asEngineAutomation(automation);
  const trigger = triggerNodeOf(a?.graph);
  if (!a || !trigger) return { enrollment: null, reason: "no_trigger", logs: [] };
  if (!contactId) return { enrollment: null, reason: "no_contact", logs: [] };

  const { data: contact, error: contactError } = await db.from("contacts").select("id, deleted_at").eq("id", contactId).eq("project_id", a.projectId).maybeSingle();
  if (contactError) {
    console.error("[automations.enroll]", contactError.message);
    return { enrollment: null, reason: "lookup_failed", retry: !refused(contactError), logs: [] };
  }
  if (!contact || contact.deleted_at) return { enrollment: null, reason: "contact_missing", logs: [] };

  const { data: prior, error: priorError } = await db
    .from("automation_enrollments")
    .select("id, status, trigger_key, context")
    .eq("automation_id", a.id)
    .eq("contact_id", contactId)
    .is("deleted_at", null)
    .order("entered_at", { ascending: false })
    .limit(50);
  if (priorError) {
    console.error("[automations.enroll]", priorError.message);
    return { enrollment: null, reason: "lookup_failed", retry: !refused(priorError), logs: [] };
  }
  const rows = prior || [];
  if (rows.some((r) => RUNNING.includes(r.status))) return { enrollment: null, duplicate: true, reason: "running", logs: [] };
  if (triggerKey && rows.some((r) => r.trigger_key === triggerKey)) return { enrollment: null, duplicate: true, reason: "trigger_seen", logs: [] };
  if (!ignoreReentry && !a.settings.reentry && rows.some((r) => !obj(r.context).test)) return { enrollment: null, reason: "no_reentry", logs: [] };

  const payload = {
    project_id: a.projectId,
    automation_id: a.id,
    contact_id: contactId,
    status: "active",
    current_node_id: trigger.id,
    next_run_at: iso(now),
    trigger_key: triggerKey,
    context: obj(context),
    entered_at: iso(now),
  };
  const { data: enrollment, error } = await db.from("automation_enrollments").insert(payload).select("*").single();
  if (error || !enrollment) {
    if (isUniqueViolation(error)) return { enrollment: null, duplicate: true, reason: "running", logs: [] };
    console.error("[automations.enroll]", error?.message);
    return { enrollment: null, reason: "insert_failed", retry: !refused(error), logs: [] };
  }
  const log = await insertStepLog(db, {
    automation: a,
    enrollment,
    node: trigger,
    action: obj(context).test ? "enrolled.test" : "enrolled",
    detail: { triggerKey, event: obj(context.trigger).event || undefined },
    now,
  });
  return { enrollment, logs: [log] };
}

// Ends a run (completed / exited / failed) without running further steps.
export async function stopEnrollment(db, enrollment, { automation, status = "exited", reason = "removed", now = new Date(), log = true, logAction = "exit" } = {}) {
  const { data, error } = await db
    .from("automation_enrollments")
    .update({ status, exit_reason: reason, completed_at: iso(now), next_run_at: null })
    .eq("id", enrollment.id)
    .in("status", RUNNING)
    .select("id, status")
    .maybeSingle();
  if (error) {
    console.error("[automations.stop]", error.message);
    return null;
  }
  if (data && log && automation) {
    const a = asEngineAutomation(automation);
    await insertStepLog(db, { automation: a, enrollment, node: getNode(a.graph, enrollment.current_node_id), action: logAction, detail: { reason }, now });
  }
  return data;
}

// Before a step: a met goal either finishes the run (exitOnGoal) or jumps the contact to that goal node.
async function checkGoals(ctx, state) {
  const context = state.context;
  if (context.convertedAt) return null;
  const visited = new Set(context.visited || []);
  const goals = graphNodes(ctx.automation.graph).filter((n) => n.type === "goal" && n.id !== state.current_node_id && !visited.has(n.id));
  for (const node of goals) {
    const def = await goalDefinition(ctx, node);
    const event = def ? await goalMet(ctx, def) : null;
    if (event) return { node, def, event };
  }
  return null;
}

async function loadContactRow(db, projectId, contactId) {
  const { data, error } = await db.from("contacts").select("*").eq("id", contactId).eq("project_id", projectId).maybeSingle();
  return { contact: data && !data.deleted_at ? data : null, error };
}

// Walks one enrollment until it waits, ends, hits maxSteps or the deadline.
// -> { status, currentNodeId, nextRunAt, logs }
export async function advanceEnrollment(db, enrollmentRow, { automation, now = new Date(), deadline = null, deps = {}, maxSteps = 30, skipWaits, late = false, cache = createCache() } = {}) {
  const a = asEngineAutomation(automation);
  const logs = [];
  const state = {
    status: enrollmentRow.status,
    current_node_id: enrollmentRow.current_node_id,
    next_run_at: enrollmentRow.next_run_at,
    context: { ...obj(enrollmentRow.context) },
    completed_at: enrollmentRow.completed_at ?? null,
    exit_reason: enrollmentRow.exit_reason ?? null,
  };
  const enrollment = { ...enrollmentRow };
  const test = Boolean(state.context.test);
  const skip = skipWaits ?? Boolean(state.context.skipWaits);

  // -> false when someone ended the run in the meantime: that stands, and nothing more happens to it.
  const persist = async () => {
    const { data, error } = await db
      .from("automation_enrollments")
      .update({
        status: state.status,
        current_node_id: state.current_node_id,
        next_run_at: state.next_run_at,
        context: state.context,
        completed_at: state.completed_at,
        exit_reason: state.exit_reason,
      })
      .eq("id", enrollment.id)
      .in("status", RUNNING)
      .select("id");
    if (error) console.error("[automations.persist]", error.message);
    if (error || data?.length) return true;
    state.status = "exited";
    state.next_run_at = null;
    return false;
  };
  const log = async (node, action, status, detail) => logs.push(await insertStepLog(db, { automation: a, enrollment, node, action, status, detail, now }));
  const finish = async (status, reason) => {
    state.status = status;
    state.exit_reason = reason;
    state.completed_at = iso(now);
    state.next_run_at = null;
    delete state.context.waiting;
    delete state.context.deferred;
    await persist();
  };
  const result = () => ({ status: state.status, currentNodeId: state.current_node_id, nextRunAt: state.next_run_at, logs });

  if (!RUNNING.includes(state.status)) return result();
  const loaded = await loadContactRow(db, a.projectId, enrollment.contact_id);
  if (loaded.error) {
    // The run stays where it is and gets another turn when its claim runs out.
    console.error("[automations.contact]", loaded.error.message);
    return result();
  }
  let contact = loaded.contact;
  if (!contact) {
    await finish("exited", "contact_deleted");
    await log(getNode(a.graph, state.current_node_id), "exit", "ok", { reason: "contact_deleted" });
    return result();
  }

  for (let steps = 0; steps < maxSteps; steps += 1) {
    if (past(deadline)) {
      state.next_run_at = iso(now);
      await persist();
      return result();
    }
    let node = getNode(a.graph, state.current_node_id);
    if (!node) {
      await finish("completed", "completed");
      return result();
    }
    const ctx = { db, deps, automation: a, enrollment: { ...enrollment, context: state.context }, contact, node, now, skipWaits: skip, test, late, cache };

    let outcome;
    try {
      const hit = node.type === "trigger" ? null : await checkGoals(ctx, state);
      if (hit) {
        Object.assign(state.context, goalConversion(ctx, hit.node, hit.def, hit.event));
        if (a.settings.exitOnGoal) {
          await log(hit.node, "goal.reached", "ok", { event: hit.def.event, eventId: hit.event.id, exited: true });
          await finish("completed", "goal_reached");
          return result();
        }
        await log(hit.node, "goal.jumped", "ok", { from: node.id, event: hit.def.event, eventId: hit.event.id });
        state.current_node_id = hit.node.id;
        node = hit.node;
        ctx.node = node;
        ctx.enrollment = { ...enrollment, context: state.context };
      }
      outcome = await executeNode(ctx);
    } catch (error) {
      console.error(`[automations.step.${node.type}]`, error);
      const detail = { error: error?.message || "The step failed." };
      const again = retryStep(ctx, `${node.type}.error`, detail);
      outcome = again.type === "defer" ? again : { type: "fail", action: `${node.type}.error`, status: "failed", detail };
    }
    if (outcome.context) Object.assign(state.context, outcome.context);
    if (outcome.contact) contact = outcome.contact;
    if (!outcome.silent) await log(node, outcome.action, outcome.status, outcome.detail);

    if (outcome.type === "next") {
      delete state.context.waiting;
      delete state.context.deferred;
      delete state.context.retry;
      state.context.visited = [...new Set([...(state.context.visited || []), node.id])].slice(-200);
      const target = nextNodeId(a.graph, node.id, outcome.handle);
      if (!target) {
        await finish("completed", "completed");
        return result();
      }
      state.current_node_id = target;
      state.status = "active";
      state.next_run_at = iso(now);
      if (!(await persist())) return result();
      continue;
    }
    if (outcome.type === "wait") {
      state.status = "waiting";
      state.context.waiting = outcome.waiting;
      state.next_run_at = iso(outcome.until);
      await persist();
      return result();
    }
    if (outcome.type === "defer") {
      state.status = "waiting";
      state.context.deferred = { nodeId: node.id, until: iso(outcome.until), reason: outcome.action };
      state.next_run_at = iso(outcome.until);
      await persist();
      return result();
    }
    if (outcome.type === "end") {
      await finish(outcome.enrollmentStatus || "completed", outcome.reason || "completed");
      return result();
    }
    state.context.lastError = outcome.detail?.error || "The step failed.";
    await finish("failed", "error");
    return result();
  }
  state.next_run_at = iso(now.getTime() + LOOP_BREAK_MS);
  await persist();
  return result();
}

// Live rollup for one automation, cached on automations.stats. Falls back to row math without the SQL function.
export async function refreshAutomationStats(db, automationId, now = new Date()) {
  let rollup = null;
  try {
    const { data, error } = await db.rpc("automation_stats", { p_automation: automationId });
    if (!error && data && data.totals) rollup = data;
  } catch {
    rollup = null;
  }
  if (!rollup) rollup = await computeStatsFromRows(db, automationId);
  const { error } = await db.from("automations").update({ stats: statsColumn(rollup, now) }).eq("id", automationId);
  if (error) console.error("[automations.stats]", error.message);
  return rollup;
}

export async function computeStatsFromRows(db, automationId) {
  const [{ data: enrollments }, { data: logs }] = await Promise.all([
    pagedSelect(() => db.from("automation_enrollments").select("status, current_node_id, context, deleted_at").eq("automation_id", automationId).order("id"), 20_000),
    pagedSelect(() => db.from("automation_step_logs").select("node_id, status, enrollment_id, deleted_at").eq("automation_id", automationId).order("id"), 50_000),
  ]);
  return computeAutomationStats(enrollments || [], logs || []);
}

async function loadCursor(db, projectId, automations, now) {
  const { data, error: readError } = await db.from("automation_cursors").select("*").eq("project_id", projectId).maybeSingle();
  if (readError) throw new Error(readError.message);
  if (data) return data;
  const published = automations.map((a) => Date.parse(a.publishedAt || "")).filter(Number.isFinite);
  const start = published.length ? new Date(Math.min(...published)) : now;
  const row = { project_id: projectId, last_event_at: iso(start), last_event_ids: [], last_scan_at: null };
  const { data: created, error } = await db.from("automation_cursors").upsert(row, { onConflict: "project_id" }).select("*").maybeSingle();
  if (error) console.error("[automations.cursor]", error.message);
  return created || row;
}

async function saveCursor(db, projectId, patch) {
  const { error } = await db.from("automation_cursors").update(patch).eq("project_id", projectId);
  if (error) console.error("[automations.cursor.save]", error.message);
}

// automation id -> Set of event names its goal nodes watch (inline goals and saved ones).
async function goalEventsByAutomation(db, projectId, automations) {
  const out = new Map();
  const savedIds = new Set();
  for (const a of automations) {
    for (const n of graphNodes(a.graph)) {
      if (n.type !== "goal") continue;
      const c = obj(n.data?.config);
      if (c.source === "saved" && c.goalId) savedIds.add(c.goalId);
    }
  }
  const saved = new Map();
  if (savedIds.size) {
    const { data } = await db.from("automation_goals").select("id, event_name").eq("project_id", projectId).is("deleted_at", null).in("id", [...savedIds]);
    for (const g of data || []) saved.set(g.id, g.event_name);
  }
  for (const a of automations) {
    const names = new Set();
    for (const n of graphNodes(a.graph)) {
      if (n.type !== "goal") continue;
      const c = obj(n.data?.config);
      const name = c.source === "saved" ? saved.get(c.goalId) : c.event;
      if (name) names.add(name);
    }
    if (names.size) out.set(a.id, names);
  }
  return out;
}

// One batch of new tracked events -> enrollments in matching event-triggered automations, and wake-ups for
// event waits. Moves the cursor on; -> true when another batch is waiting.
async function matchEvents(db, projectId, automations, goalEvents, cursor, run) {
  const { now, deadline, summary, touched } = run;
  const ids = Array.isArray(cursor.last_event_ids) ? cursor.last_event_ids : [];
  const lastSeenId = ids[ids.length - 1] || null;
  const since = cursor.last_event_at || iso(now);
  const columns = "id, project_id, contact_id, name, properties, source, url, campaign_id, revenue, occurred_at, created_at";
  const base = () => db.from("tracked_events").select(columns).eq("project_id", projectId).is("deleted_at", null);
  const events = [];
  // Keyset paging on (created_at, id): first the rest of the cursor's instant, then everything after it.
  if (lastSeenId) {
    const { data, error } = await base().eq("created_at", since).gt("id", lastSeenId).order("id", { ascending: true }).limit(EVENT_BATCH);
    if (error) {
      console.error("[automations.events]", error.message);
      return false;
    }
    events.push(...(data || []));
  }
  if (events.length < EVENT_BATCH) {
    const { data, error } = await (lastSeenId ? base().gt("created_at", since) : base().gte("created_at", since))
      .lte("created_at", iso(now.getTime() - EVENT_SETTLE_MS))
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(EVENT_BATCH - events.length);
    if (error) {
      console.error("[automations.events]", error.message);
      return false;
    }
    events.push(...(data || []));
  }
  const triggers = automations.filter((a) => a.trigger?.type === "event" && a.trigger.event);
  let lastAt = cursor.last_event_at;
  let lastId = lastSeenId;
  let processed = 0;
  // Whether this event starts this automation, and does so. -> true when it has to be tried again later.
  const enter = async (a, event) => {
    if (a.publishedAt && Date.parse(event.created_at) < Date.parse(a.publishedAt)) return false;
    if (!matchesEventTrigger(a.trigger, event)) return false;
    if (now.getTime() - Date.parse(event.created_at) > LATE_MS) {
      summary.late += 1;
      return false;
    }
    const res = await enrollContact(db, {
      automation: a,
      contactId: event.contact_id,
      triggerKey: `event:${event.id}`,
      context: { trigger: { event: event.name, eventId: event.id, properties: obj(event.properties) } },
      now,
    });
    if (res.enrollment) {
      summary.enrolled += 1;
      touched.add(a.id);
    }
    return Boolean(res.retry);
  };
  let held = false;
  for (const event of events) {
    if (past(deadline)) break;
    if (event.contact_id) {
      for (const a of triggers) {
        try {
          if (await enter(a, event)) held = true;
        } catch (error) {
          console.error("[automations.match]", a.id, event.id, error);
        }
      }
      // The cursor stays before this event, so the next turn starts here again; after LATE_MS it is let go.
      if (held) break;
      const { error: wakeError } = await db
        .from("automation_enrollments")
        .update({ next_run_at: iso(now) })
        .eq("project_id", projectId)
        .eq("contact_id", event.contact_id)
        .eq("status", "waiting")
        .eq("context->waiting->>event", event.name);
      if (wakeError) console.error("[automations.wake]", wakeError.message);
      // A goal event re-checks the contact's runs right away instead of when their current wait ends.
      const goalHits = automations.filter((a) => goalEvents.get(a.id)?.has(event.name)).map((a) => a.id);
      if (goalHits.length) {
        const { error: goalError } = await db
          .from("automation_enrollments")
          .update({ next_run_at: iso(now) })
          .in("automation_id", goalHits)
          .eq("contact_id", event.contact_id)
          .in("status", RUNNING);
        if (goalError) console.error("[automations.wakeGoal]", goalError.message);
      }
    }
    processed += 1;
    lastAt = event.created_at;
    lastId = event.id;
  }
  summary.events += processed;
  if (processed) {
    Object.assign(cursor, { last_event_at: lastAt, last_event_ids: [lastId] });
    await saveCursor(db, projectId, { last_event_at: lastAt, last_event_ids: [lastId] });
  }
  return !held && (events.length >= EVENT_BATCH || processed < events.length);
}

// Which of these contacts already entered with a key starting with `prefix`: Set of "contact|key", or null when it can't be read.
async function existingTriggerKeys(db, automationId, contactIds, prefix) {
  const known = new Set();
  for (let i = 0; i < contactIds.length; i += ID_CHUNK) {
    const { data, error } = await pagedSelect(
      () =>
        db
          .from("automation_enrollments")
          .select("id, contact_id, trigger_key")
          .eq("automation_id", automationId)
          .in("contact_id", contactIds.slice(i, i + ID_CHUNK))
          .like("trigger_key", `${prefix}%`)
          .order("id"),
      20_000,
    );
    if (error) {
      console.error("[automations.scan.known]", error.message);
      return null;
    }
    for (const r of data) known.add(`${r.contact_id}|${r.trigger_key}`);
  }
  return known;
}

// The contacts a date or inactivity trigger looks at: [{ build() -> query, keyFor(contact) }], empty when it isn't time yet.
function scheduledCandidates(db, projectId, { trigger: t, publishedAt }, now, tz) {
  const contacts = () => db.from("contacts").select("id, last_activity_at, created_at").eq("project_id", projectId).is("deleted_at", null);
  if (t.type === "date") {
    const field = String(t.field || "").trim();
    if (!/^[\w.-]+$/.test(field)) return [];
    const at = parseTime(t.time) || { hour: 0, minute: 0 };
    const today = localDate(now, tz);
    const yesterday = shiftDate(today, -1);
    const days = localMinutes(now, tz) >= at.hour * 60 + at.minute ? [today] : [];
    // An evening time can fall between two hourly scans. The key holds the date, so nobody enters twice for it.
    const [year, month, day] = yesterday.split("-").map(Number);
    const lastEvening = zonedTimeToUtc({ year, month, day, ...at }, tz).getTime();
    if (now.getTime() - lastEvening <= CATCH_UP_MS && lastEvening >= Date.parse(publishedAt || "")) days.push(yesterday);
    const recurring = t.recurring !== false;
    return days.map((date) => {
      const target = shiftDate(date, -boundedNumber(t.offsetDays, -MAX_DAYS, MAX_DAYS, 0));
      const key = recurring ? `date:${field}:${target.slice(0, 4)}` : `date:${field}:${target}`;
      return { build: () => contacts().like(`attributes->>${field}`, recurring ? `%-${target.slice(5)}%` : `${target}%`), keyFor: () => key };
    });
  }
  const quietDays = boundedNumber(t.days, 1, MAX_DAYS, 0);
  if (!quietDays) return [];
  const cutoff = iso(now.getTime() - quietDays * 86_400_000);
  const keyFor = (c) => `inactive:${c.last_activity_at || c.created_at}`;
  return [
    { build: () => contacts().eq("status", "subscribed").lt("last_activity_at", cutoff), keyFor },
    { build: () => contacts().eq("status", "subscribed").is("last_activity_at", null).lt("created_at", cutoff), keyFor },
  ];
}

// Hourly scan for date-attribute anniversaries and inactivity. -> false when it ran out of time.
async function scanScheduled(db, projectId, automations, cursor, run) {
  const { now, deadline, summary, touched, deps, cache } = run;
  const scheduled = automations.filter((a) => isScheduledTrigger(a.trigger));
  if (!scheduled.length) return true;
  if (cursor.last_scan_at && now.getTime() - Date.parse(cursor.last_scan_at) < SCAN_EVERY_MS) return true;
  const settings = await settingsFor({ db, deps, cache, automation: { projectId } });
  const tz = safeTimeZone(settings.general?.timezone);

  // -> "done", "again" (the database didn't answer, so it isn't counted as scanned) or "late" (out of time).
  const scan = async (a) => {
    const t = a.trigger;
    let outcome = "done";
    for (const { build, keyFor } of scheduledCandidates(db, projectId, a, now, tz)) {
      let after = null;
      for (;;) {
        if (past(deadline)) return "late";
        const page = build().order("id").limit(SCAN_BATCH);
        const { data, error } = await (after ? page.gt("id", after) : page);
        if (error) {
          console.error(`[automations.scan.${t.type}]`, error.message);
          if (!refused(error)) outcome = "again";
          break;
        }
        const candidates = data || [];
        const known = await existingTriggerKeys(db, a.id, candidates.map((c) => c.id), t.type === "date" ? "date:" : "inactive:");
        if (!known) {
          outcome = "again";
          break;
        }
        for (const c of candidates) {
          if (past(deadline)) return "late";
          summary.scanned += 1;
          const triggerKey = keyFor(c);
          if (known.has(`${c.id}|${triggerKey}`)) continue;
          const res = await enrollContact(db, { automation: a, contactId: c.id, triggerKey, context: { trigger: { type: t.type, key: triggerKey } }, now });
          if (res.enrollment) {
            summary.enrolled += 1;
            touched.add(a.id);
          }
          if (res.retry) outcome = "again";
        }
        if (candidates.length < SCAN_BATCH) break;
        after = candidates[candidates.length - 1].id;
      }
    }
    return outcome;
  };

  let complete = true;
  for (const a of scheduled) {
    try {
      const outcome = await scan(a);
      if (outcome === "late") return false;
      if (outcome === "again") complete = false;
    } catch (error) {
      console.error("[automations.scan]", a.id, error);
    }
  }
  if (complete) await saveCursor(db, projectId, { last_scan_at: iso(now) });
  return true;
}

// Enrollments of archived or deleted automations end with "automation_stopped".
async function stopOrphans(db, run) {
  const [{ data: archived }, { data: deleted }] = await Promise.all([
    db.from("automations").select("id").eq("status", "archived").order("updated_at", { ascending: false }).limit(200),
    db.from("automations").select("id").not("deleted_at", "is", null).order("updated_at", { ascending: false }).limit(200),
  ]);
  const ids = [...new Set([...(archived || []), ...(deleted || [])].map((r) => r.id))];
  if (!ids.length) return;
  const { data, error } = await db
    .from("automation_enrollments")
    .update({ status: "exited", exit_reason: "automation_stopped", completed_at: iso(run.now), next_run_at: null })
    .in("automation_id", ids)
    .in("status", RUNNING)
    .select("id");
  if (error) console.error("[automations.stopOrphans]", error.message);
  run.summary.stopped += (data || []).length;
}

// Whether a run's step is so overdue that its messages would come as a surprise. Resuming an automation counts
// as asking for them, and a test run always sends.
function isLate(enrollment, automation, now) {
  if (obj(enrollment.context).test) return false;
  const since = Math.max(Date.parse(enrollment.next_run_at || "") || 0, Date.parse(automation.publishedAt || "") || 0);
  return now.getTime() - since > LATE_MS;
}

// Claims and advances one batch of due enrollments of live automations (plus test runs on any status).
// -> how many it advanced; 0 when nothing is left to do.
async function processDue(db, activeById, run) {
  const { now, deadline, deps, summary, touched, cache } = run;
  const due = [];
  const activeIds = [...activeById.keys()];
  for (let i = 0; i < activeIds.length && due.length < DUE_BATCH; i += 100) {
    const { data, error } = await db
      .from("automation_enrollments")
      .select("*")
      .in("automation_id", activeIds.slice(i, i + 100))
      .in("status", RUNNING)
      .is("deleted_at", null)
      .lte("next_run_at", iso(now))
      .order("next_run_at", { ascending: true })
      .limit(DUE_BATCH - due.length);
    if (error) console.error("[automations.due]", error.message);
    due.push(...(data || []));
  }
  const { data: tests } = await db
    .from("automation_enrollments")
    .select("*")
    .eq("context->>test", "true")
    .in("status", RUNNING)
    .is("deleted_at", null)
    .lte("next_run_at", iso(now))
    .order("next_run_at", { ascending: true })
    .limit(50);
  const byId = new Map(due.map((e) => [e.id, e]));
  for (const e of tests || []) if (!byId.has(e.id)) byId.set(e.id, e);

  const missing = [...new Set([...byId.values()].map((e) => e.automation_id).filter((id) => !activeById.has(id)))];
  const automations = new Map(activeById);
  if (missing.length) {
    const { data } = await db.from("automations").select(AUTOMATION_COLUMNS).in("id", missing);
    for (const a of readAutomations(data)) automations.set(a.id, a);
  }

  let handled = 0;
  const advance = async (e) => {
    if (past(deadline)) return;
    const a = automations.get(e.automation_id);
    if (!a || a.deletedAt || a.status === "archived") return;
    if (a.status !== "active" && !obj(e.context).test) return;
    const claimUntil = iso(now.getTime() + CLAIM_MS);
    const { data: claimed } = await db
      .from("automation_enrollments")
      .update({ next_run_at: claimUntil })
      .eq("id", e.id)
      .eq("next_run_at", e.next_run_at)
      .in("status", RUNNING)
      .select("id");
    if (!claimed?.length) return;
    handled += 1;
    const res = await advanceEnrollment(db, { ...e, next_run_at: claimUntil }, { automation: a, now, deadline, deps, cache, late: isLate(e, a, now) });
    summary.advanced += 1;
    if (res.status === "completed") summary.completed += 1;
    if (res.status === "failed") summary.failed += 1;
    touched.add(a.id);
  };

  const byContact = new Map();
  for (const e of byId.values()) byContact.set(e.contact_id, [...(byContact.get(e.contact_id) || []), e]);
  const queue = [...byContact.values()];
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      while (queue.length) {
        for (const e of queue.shift()) {
          try {
            await advance(e);
          } catch (error) {
            console.error("[automations.advance]", e.id, error);
          }
        }
      }
    }),
  );
  return handled;
}

// Lets in everyone whose trigger already happened in one project. Pausing calls this first: the worker comes by once an
// hour, and an automation that was paused or published again no longer sees what happened before.
export async function catchUpEvents(db, projectId, { now = new Date(), deadline = null } = {}) {
  const { data, error } = await db.from("automations").select(AUTOMATION_COLUMNS).eq("project_id", projectId).eq("status", "active").is("deleted_at", null).order("id");
  if (error) {
    console.error("[automations.catchUp]", error.message);
    return;
  }
  const automations = readAutomations(data);
  if (!automations.length) return;
  const run = { now, deadline, summary: { events: 0, enrolled: 0, late: 0 }, touched: new Set() };
  try {
    const cursor = await loadCursor(db, projectId, automations, now);
    const goalEvents = await goalEventsByAutomation(db, projectId, automations);
    while (!past(deadline) && (await matchEvents(db, projectId, automations, goalEvents, cursor, run)));
    for (const id of run.touched) await refreshAutomationStats(db, id, now);
  } catch (caught) {
    // Pausing goes on regardless.
    console.error("[automations.catchUp]", projectId, caught);
  }
}

// One scheduler turn over every project: events, scans, then due runs until nothing is due or time is up.
// -> { projects, events, late, enrolled, advanced, completed, failed, scanned, stopped, more }
export async function runTick(db, { now = new Date(), deadline = null, deps = {} } = {}) {
  const summary = { projects: 0, events: 0, late: 0, enrolled: 0, advanced: 0, completed: 0, failed: 0, scanned: 0, stopped: 0, more: false };
  const touched = new Set();
  const cache = createCache();
  const run = { now, deadline, deps, summary, touched, cache };

  const { data: rows, error } = await pagedSelect(() => db.from("automations").select(AUTOMATION_COLUMNS).eq("status", "active").is("deleted_at", null).order("id"), 20_000);
  if (error) {
    console.error("[automations.tick]", error.message);
    return { ...summary, error: "load_failed" };
  }
  const active = readAutomations(rows);
  const activeById = new Map(active.map((a) => [a.id, a]));
  const byProject = new Map();
  for (const a of active) {
    if (!byProject.has(a.projectId)) byProject.set(a.projectId, []);
    byProject.get(a.projectId).push(a);
  }

  // Runs already on their way come first, so a flood of new events can't hold them up.
  const drain = async () => {
    while (!past(deadline)) if (!(await processDue(db, activeById, run))) return;
  };
  await drain();
  for (const [projectId, list] of byProject) {
    if (past(deadline)) break;
    summary.projects += 1;
    try {
      const cursor = await loadCursor(db, projectId, list, now);
      const goalEvents = await goalEventsByAutomation(db, projectId, list);
      while (!past(deadline) && (await matchEvents(db, projectId, list, goalEvents, cursor, run)));
      if (!past(deadline)) await scanScheduled(db, projectId, list, cursor, run);
    } catch (error) {
      console.error("[automations.project]", projectId, error);
    }
  }
  await drain();
  // Out of time means something may still be due; the caller can give this another turn.
  summary.more = past(deadline);
  if (!summary.more) await stopOrphans(db, run);
  for (const id of touched) {
    // A little past the deadline is fine; the rest is refreshed when it is next touched or opened.
    if (deadline && Date.now() > deadline + 10_000) break;
    try {
      await refreshAutomationStats(db, id, now);
    } catch (error) {
      console.error("[automations.stats]", id, error);
    }
  }
  return summary;
}
