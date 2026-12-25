// Automations end to end on the in-memory database: triggers, message steps, retries and late runs.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { HOUR, PROJECT, accept, brandKit, iso, mail, memoryDb, people, refuse, resetMail, stamp } from "../../campaigns/__tests__/harness.mjs";

const { catchUpEvents, runTick } = await import("@/lib/automations/engine");
const { serverDeps } = await import("@/lib/automations/server_deps");

beforeEach(resetMail);

const EMAIL = { subject: "Thanks {{first_name}}", body: "Hello there", fromName: "", replyTo: "team@halcyon.example" };
const form = (formId, ago = HOUR / 2) => stamp({ id: `e-${formId}-${ago}`, contact_id: "c0", name: "form_submitted", source: "form", properties: { formId }, occurred_at: iso(Date.now() - ago), created_at: iso(Date.now() - ago) });

function setup({ events = [form("f1")], filters = [{ property: "form_id", operator: "eq", value: "f1" }], tables = {} } = {}) {
  const trigger = { key: "form_submitted", type: "event", event: "form_submitted", filters };
  const graph = {
    nodes: [
      { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: { config: trigger } },
      { id: "mail", type: "send_email", position: { x: 0, y: 0 }, data: { config: EMAIL } },
    ],
    edges: [{ id: "e1", source: "trigger", sourceHandle: "out", target: "mail" }],
  };
  const automation = stamp({ id: "a1", kind: "workflow", name: "Welcome", status: "active", trigger, graph, settings: {}, stats: {}, published_at: iso(Date.now() - 72 * HOUR) });
  const memory = memoryDb({ automations: [automation], contacts: people(2), tracked_events: events, brand_kits: [brandKit()], ...tables });
  return { ...memory, tick: (now = new Date()) => runTick(memory.db, { now, deadline: Date.now() + 30_000, deps: serverDeps() }), run: () => memory.table("automation_enrollments")[0] };
}

test("submitting the chosen form starts the automation and sends its email once", async () => {
  const s = setup({ events: [form("f1"), form("f2")] });
  const summary = await s.tick();
  assert.equal(summary.enrolled, 1);
  assert.deepEqual(mail.sent.map((m) => [m.to, m.subject, m.replyTo]), [["person0@example.com", "Thanks P0", "team@halcyon.example"]]);
  assert.equal(mail.sent[0].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal(s.run().status, "completed");
  await s.tick();
  assert.equal(mail.sent.length, 1);
});

test("another form doesn't start it", async () => {
  const s = setup({ events: [form("f2")] });
  assert.equal((await s.tick()).enrolled, 0);
  assert.equal(mail.sent.length, 0);
});

test("a temporary failure is tried again instead of dropped", async () => {
  const s = setup();
  mail.respond = refuse(429, "Too many requests");
  await s.tick();
  assert.equal(s.run().status, "waiting");
  assert.equal(s.run().current_node_id, "mail");
  mail.respond = accept;
  await s.tick(new Date(Date.parse(s.run().next_run_at) + 1000));
  assert.equal(mail.sent.length, 1);
  assert.equal(s.run().status, "completed");
  assert.equal(s.table("deliveries").length, 1);
});

test("a temporary failure isn't tried forever", async () => {
  const s = setup();
  mail.respond = refuse(429, "Too many requests");
  let ticks = 0;
  for (; ticks < 10 && s.run()?.status !== "completed"; ticks += 1) await s.tick(ticks ? new Date(Date.parse(s.run().next_run_at) + 1000) : new Date());
  assert.ok(ticks > 1 && ticks < 6, `${ticks} ticks`);
  assert.equal(mail.sent.length, 0);
  assert.equal(s.table("deliveries")[0].status, "failed");
});

test("an event from more than a day ago starts nothing", async () => {
  const s = setup({ events: [form("f1", 26 * HOUR)] });
  const summary = await s.tick();
  assert.deepEqual([summary.enrolled, summary.late], [0, 1]);
});

test("someone who triggered it just before a pause still gets the email after it resumes", async () => {
  const s = setup();
  const [automation] = s.table("automations");
  await catchUpEvents(s.db, PROJECT, { deadline: Date.now() + 30_000 });
  automation.status = "paused";
  await s.tick();
  assert.deepEqual([s.run()?.status, mail.sent.length], ["active", 0]);
  Object.assign(automation, { status: "active", published_at: iso(Date.now()) });
  await s.tick();
  assert.deepEqual([s.table("automation_enrollments").length, mail.sent.length], [1, 1]);
});

test("without a postal address the email isn't sent", async () => {
  const s = setup({ tables: { brand_kits: [] } });
  await s.tick();
  assert.equal(mail.sent.length, 0);
  assert.match(JSON.stringify(s.table("automation_step_logs")), /postal address/);
  assert.equal(s.table("deliveries").length, 0);
  assert.equal(PROJECT, s.run().project_id);
});
