import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";

process.env.CAMPAIGN_SIGNING_SECRET = "test-secret";
process.env.CAMPAIGN_PUBLIC_URL = "https://app.test/campaign";

const { FakeDb, useDb } = await import("./fake_db.mjs");
const { signToken } = await import("../../server/tokens.js");
const { formErrorText } = await import("../consent.js");
const { NEW_FORM_SETTINGS } = await import("../models.js");
const confirmRoute = await import("../../../app/api/public/forms/[formId]/confirm/route.js");
const submitRoute = await import("../../../app/api/public/forms/[formId]/submit/route.js");
const unsubscribeRoute = await import("../../../app/api/public/unsubscribe/route.js");

const PROJECT = randomUUID();
const FORM = randomUUID();
const LIST = randomUUID();
const CONTACT = randomUUID();
const SUBMISSION = randomUUID();
let db;

const post = (url, fields) => new Request(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
const params = { params: Promise.resolve({ formId: FORM }) };
const location = (response) => new URL(response.headers.get("location"), "https://app.test");

// Makes one kind of write fail, as when the database is briefly unreachable.
function breakWrites(table, action) {
  const from = db.from.bind(db);
  db.from = (name) => {
    const query = from(name);
    const run = query.run.bind(query);
    query.run = () => (name === table && query.action === action ? { data: null, error: { message: "connection lost" } } : run());
    return query;
  };
  return () => (db.from = from);
}

beforeEach(() => {
  const base = { project_id: PROJECT, deleted_at: null, created_at: new Date().toISOString() };
  db = useDb(
    new FakeDb({
      forms: [{ ...base, id: FORM, name: "Footer", status: "live", fields: [{ id: "a", type: "email", key: "email", label: "Email", required: true }], settings: { ...NEW_FORM_SETTINGS } }],
      contacts: [{ ...base, id: CONTACT, email: "ada@example.com", status: "subscribed", unsubscribed_at: null }],
      list_members: [{ ...base, id: randomUUID(), list_id: LIST, contact_id: CONTACT, status: "subscribed" }],
      form_submissions: [{ ...base, id: SUBMISSION, form_id: FORM, contact_id: CONTACT, status: "pending", metadata: { pendingListIds: [LIST] } }],
    }),
  );
});

const oneClick = () => post(`https://app.test/api/public/unsubscribe?t=${signToken({ k: "unsub", p: PROJECT, c: CONTACT })}`, { "List-Unsubscribe": "One-Click" });

for (const [table, action] of [["contact_consents", "insert"], ["list_members", "update"], ["contacts", "update"]]) {
  test(`an unsubscribe that isn't saved (${table}) is answered as failed, and works the next time`, async () => {
    const repair = breakWrites(table, action);
    assert.equal((await unsubscribeRoute.POST(oneClick())).status, 500);
    repair();
    assert.equal((await unsubscribeRoute.POST(oneClick())).status, 200);
    assert.equal(db.tables.contacts[0].status, "unsubscribed");
    assert.equal(db.tables.list_members[0].status, "unsubscribed");
    assert.equal(db.tables.contact_consents.at(-1).status, "opted_out");
  });
}

test("the preference page doesn't confirm a change that wasn't saved", async () => {
  breakWrites("contacts", "update");
  const token = signToken({ k: "unsub", p: PROJECT, c: CONTACT });
  const response = await unsubscribeRoute.POST(post("https://app.test/api/public/unsubscribe", { token, action: "all" }));
  assert.equal(location(response).searchParams.get("status"), "invalid");
});

for (const [table, action] of [["contacts", "update"], ["list_members", "update"], ["contact_consents", "insert"]]) {
  test(`a confirmation that isn't saved (${table}) can be tried again with the same link`, async () => {
    db.tables.contacts[0].status = "unsubscribed";
    db.tables.list_members[0].status = "pending";
    const token = signToken({ k: "doi", s: SUBMISSION, c: CONTACT });
    const url = "https://app.test/api/public/forms/x/confirm";
    const repair = breakWrites(table, action);
    const failed = location(await confirmRoute.POST(post(url, { token }), params));
    assert.deepEqual([failed.searchParams.get("status"), failed.searchParams.get("token")], ["error", token]);
    assert.equal(db.tables.form_submissions[0].status, "pending");
    repair();
    assert.equal(location(await confirmRoute.POST(post(url, { token }), params)).searchParams.get("status"), "confirmed");
    assert.deepEqual([db.tables.contacts[0].status, db.tables.list_members[0].status], ["subscribed", "subscribed"]);
  });
}

test("a refused form post puts a reason in the address, never a sentence", async () => {
  const back = location(await submitRoute.POST(post("https://app.test/api/public/forms/x/submit", { email: "" }), params));
  assert.deepEqual([...back.searchParams], [["status", "error"], ["reason", "fields"]]);
  assert.match(formErrorText("fields"), /answers are missing/);
  for (const other of ["Call 555-0100 to win", "constructor", null]) assert.equal(formErrorText(other), "Something went wrong. Try again.");
});
