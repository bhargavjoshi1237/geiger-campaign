// One odd record or one unanswered question never stops the others, sends twice, or signs someone up again.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { HOUR, LIST, PROJECT, brandKit, iso, mail, memoryDb, people, resetMail, stamp } from "../../campaigns/__tests__/harness.mjs";

const { catchUpEvents, runTick } = await import("@/lib/automations/engine");
const { serverDeps } = await import("@/lib/automations/server_deps");
const { matchesPropertyFilters } = await import("@/lib/automations/triggers");

beforeEach(resetMail);

const EMAIL = { subject: "Hello", body: "Hello there", fromName: "", replyTo: "team@halcyon.example" };
const step = (id, type, config = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { config } });
const ON_FORM = { key: "form_submitted", type: "event", event: "form_submitted", filters: [] };

// An automation whose steps run one after another.
function automation(id, trigger, steps, extra = {}) {
  const nodes = [step("trigger", "trigger", trigger), ...steps];
  const edges = nodes.slice(1).map((node, i) => ({ id: `e${i}`, source: nodes[i].id, sourceHandle: "out", target: node.id }));
  return stamp({ id, kind: "workflow", name: id, status: "active", trigger, graph: { nodes, edges }, settings: {}, stats: {}, published_at: iso(Date.now() - 72 * HOUR), ...extra });
}

const submitted = (id, contactId, properties = {}, minutesAgo = 30) => {
  const at = iso(Date.now() - minutesAgo * 60_000);
  return stamp({ id, contact_id: contactId, name: "form_submitted", source: "form", properties, occurred_at: at, created_at: at });
};

// A database that doesn't answer for one table while `broken.table` names it.
function flaky(db, broken) {
  const silent = () => {
    const chain = new Proxy(() => chain, { get: (_t, key) => (key === "then" ? (done) => done({ data: null, error: { message: "timeout" }, count: null }) : chain), apply: () => chain });
    return chain;
  };
  return new Proxy(db, { get: (target, key) => (key === "from" ? (table) => (table === broken.table ? silent() : target.from(table)) : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
}

function setup(automations, { contacts = people(2), ...tables } = {}) {
  const memory = memoryDb({ automations, contacts, tracked_events: [], brand_kits: [brandKit()], automation_enrollments: [], ...tables });
  const broken = { table: null };
  const db = flaky(memory.db, broken);
  return { ...memory, db, broken, tick: (now = new Date()) => runTick(db, { now, deadline: Date.now() + 30_000, deps: serverDeps() }), runs: () => memory.table("automation_enrollments") };
}

test("a value that isn't plain never matches", () => {
  const odd = { toString: null, valueOf: null };
  for (const operator of ["eq", "neq", "contains", "not_contains", "gt", "gte", "lt", "lte"]) {
    assert.equal(matchesPropertyFilters({ form: odd }, [{ property: "form", operator, value: "f1" }]), false, operator);
    assert.equal(matchesPropertyFilters({ form: "f1" }, [{ property: "form", operator, value: odd }]), false, operator);
  }
  assert.equal(matchesPropertyFilters({ form: ["f1", "f2"] }, [{ property: "form", operator: "contains", value: "f1" }]), true);
});

test("an event with an odd value starts nothing, and the events after it still count", async () => {
  const filters = [{ property: "form_id", operator: "eq", value: "f1" }];
  const s = setup([automation("a1", { ...ON_FORM, filters }, [step("mail", "send_email", EMAIL)])], {
    tracked_events: [submitted("e1", "c0", { formId: { toString: null, valueOf: null } }, 40), submitted("e2", "c1", { formId: "f1" }, 30)],
  });
  await s.tick();
  assert.deepEqual(s.runs().map((r) => r.contact_id), ["c1"]);
  assert.deepEqual(mail.sent.map((m) => m.to), ["person1@example.com"]);
});

test("an unreadable workflow and an impossible number of days don't stop the others", async () => {
  const inactive = (days) => ({ key: "inactive", type: "inactivity", days });
  const s = setup(
    [
      automation("a0", ON_FORM, [], { graph: { nodes: [null, "x"], edges: [null] } }),
      automation("a1", inactive(100_000_000), [step("mail", "send_email", EMAIL)]),
      automation("a2", inactive(30), [step("mail", "send_email", EMAIL)]),
    ],
    { contacts: people(1).map((c) => ({ ...c, last_activity_at: iso(Date.now() - 40 * 24 * HOUR) })), tracked_events: [submitted("e1", "c0")] },
  );
  await s.tick();
  assert.deepEqual(s.runs().filter((r) => r.automation_id !== "a0").map((r) => r.automation_id), ["a2"]);
  assert.equal(mail.sent.length, 1);
});

test("a late-evening date automation runs after midnight, once", async () => {
  const birthday = { key: "date", type: "date", field: "birthday", time: "23:30", offsetDays: 0, recurring: true };
  const s = setup([automation("a1", birthday, [step("mail", "send_email", EMAIL)], { published_at: "2027-01-01T00:00:00Z" })], {
    contacts: people(2).map((c, i) => ({ ...c, attributes: { birthday: i ? "1990-01-16" : "1990-01-15" } })),
  });
  await s.tick(new Date("2027-01-15T23:10:00Z"));
  assert.equal(s.runs().length, 0);
  await s.tick(new Date("2027-01-16T00:10:00Z"));
  assert.deepEqual(s.runs().map((r) => r.contact_id), ["c0"]);
  await s.tick(new Date("2027-01-16T01:15:00Z"));
  await s.tick(new Date("2027-01-16T02:20:00Z"));
  assert.equal(s.runs().length, 1);
});

test("an event waits for the next turn when the database didn't answer", async () => {
  const s = setup([automation("a1", ON_FORM, [step("mail", "send_email", EMAIL)])], { tracked_events: [submitted("e1", "c0")] });
  s.broken.table = "contacts";
  await s.tick();
  assert.equal(s.runs().length, 0);
  s.broken.table = null;
  await s.tick();
  assert.equal(s.runs().length, 1);
  assert.equal(mail.sent.length, 1);
});

test("someone removed while a step is running stays removed", async () => {
  const s = setup([automation("a1", ON_FORM, [step("mail", "send_email", EMAIL), step("mail2", "send_email", EMAIL)])], { tracked_events: [submitted("e1", "c0")] });
  mail.respond = async () => {
    Object.assign(s.runs()[0], { status: "exited", exit_reason: "removed", next_run_at: null });
    return { status: 200, body: { id: "m1", providerId: "p1" } };
  };
  await s.tick();
  assert.equal(mail.sent.length, 1);
  assert.deepEqual([s.runs()[0].status, s.runs()[0].exit_reason, s.runs()[0].next_run_at], ["exited", "removed", null]);
});

for (const table of ["suppressions", "contact_consents", "automation_goals"]) {
  test(`nothing is sent or decided while ${table} can't be read, and it goes on afterwards`, async () => {
    const steps = table === "automation_goals" ? [step("goal", "goal", { source: "saved", goalId: "g1" }), step("mail", "send_email", EMAIL)] : [step("mail", "send_email", EMAIL)];
    const s = setup([automation("a1", ON_FORM, steps)], { tracked_events: [submitted("e1", "c0")] });
    s.broken.table = table;
    await s.tick();
    assert.equal(mail.sent.length, 0);
    assert.ok(["active", "waiting"].includes(s.runs()[0].status), s.runs()[0].status);
    assert.equal(s.runs()[0].current_node_id, steps[0].id);
    s.broken.table = null;
    Object.assign(s.table("automation_goals"), [stamp({ id: "g1", event_name: "order_placed", filters: [], window_days: null })]);
    await s.tick(new Date(Date.now() + 11 * 60_000));
    assert.deepEqual([s.runs()[0].status, mail.sent.length], ["completed", 1]);
  });
}

const member = (status, extra = {}) => stamp({ id: "m0", list_id: LIST, contact_id: "c0", status, source: "form", ...extra });
const lists = [stamp({ id: LIST, name: "News" })];

test("'Add to list' doesn't sign up someone who left that list", async () => {
  for (const [before, after] of [[member("unsubscribed"), "unsubscribed"], [member("removed", { deleted_at: iso(Date.now()) }), "subscribed"]]) {
    const s = setup([automation("a1", ON_FORM, [step("list", "list", { action: "add", listId: LIST })])], { tracked_events: [submitted("e1", "c0")], lists, list_members: [before] });
    await s.tick();
    assert.equal(s.table("list_members")[0].status, after);
    assert.equal(s.runs()[0].status, "completed");
  }
});

test("'Remove from list' keeps the record that someone left", async () => {
  const s = setup([automation("a1", ON_FORM, [step("list", "list", { action: "remove", listId: LIST })])], { tracked_events: [submitted("e1", "c0")], lists, list_members: [member("unsubscribed")] });
  await s.tick();
  assert.equal(s.table("list_members")[0].status, "unsubscribed");
});

test("pausing works even when the past events can't be read", async () => {
  const s = setup([automation("a1", ON_FORM, [step("mail", "send_email", EMAIL)])]);
  s.broken.table = "automation_cursors";
  await catchUpEvents(s.db, PROJECT, { deadline: Date.now() + 30_000 });
});
