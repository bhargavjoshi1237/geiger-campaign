import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, test } from "node:test";

process.env.CAMPAIGN_SIGNING_SECRET = "test-secret";
process.env.CAMPAIGN_PUBLIC_URL = "https://app.test/campaign";
process.env.GEIGER_EMAIL_API_KEY = "test-key";

const { FakeDb, useDb } = await import("./fake_db.mjs");
const { submitForm } = await import("../server/submit.js");
const { confirmDoubleOptIn } = await import("../server/double_opt_in.js");
const { submitSurveyResponse } = await import("../server/surveys.js");
const { contactFromToken, surveyLink } = await import("../server/contact_token.js");
const { pagePreviewLink, previewPageId } = await import("../server/page_preview.js");
const { NEW_FORM_SETTINGS } = await import("../models.js");
const { validateAnswers } = await import("../surveys.js");
const { visitorCsv } = await import("../csv.js");
const { sendCartReminder } = await import("../../commerce/cart_reminder.js");
const { loadPreferenceContext } = await import("../../campaigns/unsubscribe.js");

const PROJECT = randomUUID();
let db;
let sent;
let answer;

// Nothing leaves the machine: every request the email client makes lands here.
globalThis.fetch = async (url, init) => {
  sent.push({ url: String(url), key: init.headers["Idempotency-Key"], body: JSON.parse(init.body) });
  const { status = 200, body = { id: "log", providerId: "re_1" } } = answer();
  return { ok: status < 400, status, json: async () => body };
};

const list = (patch = {}) => ({ id: randomUUID(), project_id: PROJECT, name: "News", double_opt_in: false, deleted_at: null, ...patch });
const form = (settings = {}, fields = [{ id: "a", type: "email", key: "email", label: "Email", required: true }]) => ({
  id: randomUUID(),
  project_id: PROJECT,
  name: "Footer",
  status: "live",
  fields,
  settings: { ...NEW_FORM_SETTINGS, ...settings },
  deleted_at: null,
});
const submit = (f, fields, extra = {}) =>
  submitForm(db, { formId: f.id, body: { fields, _gc_url: "https://shop.test/page?gc=secret&utm_source=ig", ...extra }, ip: null, userAgent: "test" });
const confirmToken = () => new URL(sent.at(-1).body.html.match(/https:\/\/app\.test[^"]*confirm[^"]*/)[0].replace(/&amp;/g, "&")).searchParams.get("token");

beforeEach(() => {
  db = useDb(new FakeDb({ workspace_settings: [{ project_id: PROJECT, general: { name: "Shop" }, sending: { fromEmail: "hi@shop.test" } }] }));
  sent = [];
  answer = () => ({});
});

test("a new form records consent with method, text, time and source", async () => {
  const news = list();
  const f = form({ listIds: [news.id] });
  db.tables.lists = [news];
  db.tables.forms = [f];
  const result = await submit(f, { email: "Ada@Example.com" });
  assert.equal(result.ok, true);
  assert.equal(db.tables.contacts[0].status, "subscribed");
  assert.equal(db.tables.list_members[0].status, "subscribed");
  const [consent] = db.tables.contact_consents;
  assert.equal(consent.channel, "email");
  assert.equal(consent.status, "opted_in");
  assert.equal(consent.proof.method, "form_submit");
  assert.equal(consent.proof.consentText, NEW_FORM_SETTINGS.consentText);
  assert.ok(consent.captured_at);
  assert.equal(consent.proof.sourceUrl, "https://shop.test/page?utm_source=ig");
  assert.equal(sent.length, 0);
});

test("a list that requires double opt-in waits for the confirmation", async () => {
  const news = list({ double_opt_in: true });
  const f = form({ listIds: [news.id] });
  db.tables.lists = [news];
  db.tables.forms = [f];
  const result = await submit(f, { email: "ada@example.com" });
  assert.equal(result.confirmationRequired, true);
  assert.equal(result.confirmationFailed, false);
  assert.equal(db.tables.contacts[0].status, "pending");
  assert.equal(db.tables.list_members[0].status, "pending");
  assert.equal(db.tables.contact_consents[0].status, "pending");
  assert.match(sent[0].body.from, /^"?Shop"? </);
  assert.equal(sent[0].body.replyTo, "hi@shop.test");

  const token = confirmToken();
  assert.equal((await confirmDoubleOptIn(db, token)).status, "confirmed");
  assert.equal(db.tables.contacts[0].status, "subscribed");
  assert.equal(db.tables.list_members[0].status, "subscribed");
  const proof = db.tables.contact_consents.at(-1);
  assert.equal(proof.source, "double_opt_in");
  assert.equal(proof.proof.consentText, NEW_FORM_SETTINGS.consentText);
  assert.equal((await confirmDoubleOptIn(db, token)).status, "already");
});

test("a subscriber joining a double opt-in list keeps their subscription and confirms only that list", async () => {
  const [open, strict] = [list({ name: "Open" }), list({ name: "Strict", double_opt_in: true })];
  const f = form({ listIds: [open.id, strict.id] });
  Object.assign(db.tables, { lists: [open, strict], forms: [f], contacts: [{ id: randomUUID(), project_id: PROJECT, email: "ada@example.com", status: "subscribed", tags: [], deleted_at: null }] });
  const result = await submit(f, { email: "ada@example.com" });
  assert.equal(result.confirmationRequired, true);
  assert.equal(db.tables.contacts[0].status, "subscribed");
  assert.deepEqual(Object.fromEntries(db.tables.list_members.map((m) => [m.list_id, m.status])), { [open.id]: "subscribed", [strict.id]: "pending" });
  await confirmDoubleOptIn(db, confirmToken());
  assert.ok(db.tables.list_members.every((m) => m.status === "subscribed"));
});

test("when the confirmation email can't leave, the visitor is told", async () => {
  const f = form({ doubleOptIn: true });
  db.tables.forms = [f];
  answer = () => ({ status: 403, body: { error: "The domain is not verified." } });
  const result = await submit(f, { email: "ada@example.com" });
  assert.equal(result.confirmationFailed, true);
  assert.match(result.message, /couldn't be sent/);
});

test("leaving the email box unticked never subscribes anyone", async () => {
  const news = list();
  const f = form({ listIds: [news.id] }, [
    { id: "a", type: "email", key: "email", label: "Email", required: true },
    { id: "b", type: "consent", key: "ok", label: "Email me offers", channel: "email", required: false },
  ]);
  db.tables.lists = [news];
  db.tables.forms = [f];
  await submit(f, { email: "ada@example.com", ok: false });
  assert.equal(db.tables.contacts[0].status, "pending");
  assert.equal((db.tables.list_members || []).length, 0);
  assert.equal((db.tables.contact_consents || []).length, 0);
  assert.equal(sent.length, 0);
});

test("survey answers belong to the contact the link was made for, or whose address was typed", async () => {
  const ada = { id: randomUUID(), project_id: PROJECT, email: "Ada@Example.com", deleted_at: null };
  const other = { id: randomUUID(), project_id: randomUUID(), email: "eve@example.com", deleted_at: null };
  const survey = {
    id: randomUUID(),
    project_id: PROJECT,
    name: "NPS",
    status: "live",
    questions: [
      { id: "n", type: "nps", label: "?", required: true },
      { id: "e", type: "email", label: "Email" },
    ],
    settings: {},
    deleted_at: null,
  };
  Object.assign(db.tables, { contacts: [ada, other], surveys: [survey] });
  const respond = (answers, contactId) => submitSurveyResponse(db, { surveyId: survey.id, body: { answers }, ip: null, contactId });

  const token = new URL(surveyLink(survey.id, ada.id)).searchParams.get("gc");
  assert.equal(contactFromToken(token), ada.id);
  await respond({ n: 9 }, contactFromToken(token));
  await respond({ n: 8, e: " ADA@example.com " });
  await respond({ n: 7, e: "eve@example.com" });
  await respond({ n: 6 }, other.id);
  const rows = db.tables.survey_responses;
  assert.deepEqual(rows.map((r) => r.contact_id), [ada.id, ada.id, null, null]);
  assert.deepEqual(rows.map((r) => r.metadata.matchedBy ?? null), ["link", "email", null, null]);
  assert.equal(contactFromToken(`${token}x`), null);
});

test("an email question only accepts an email address", () => {
  const questions = [{ id: "e", type: "email", required: false }];
  assert.deepEqual(validateAnswers(questions, { e: "nope" }).answers, {});
  assert.ok(validateAnswers(questions, { e: "nope" }).errors.e);
  assert.deepEqual(validateAnswers(questions, { e: "" }), { answers: {}, errors: {} });
});

test("a preview link opens only the page it was made for", () => {
  const id = randomUUID();
  const token = pagePreviewLink(id).split("/p/preview/")[1];
  assert.equal(previewPageId(token), id);
  assert.equal(previewPageId(`a${token}`), null);
  assert.equal(previewPageId(new URL(surveyLink(id, id)).searchParams.get("gc")), null);
});

test("exported answers can't run as spreadsheet formulas", () => {
  assert.equal(visitorCsv([["=1+1", "+44 20 7946", "@x", -5, "-3"]]), "'=1+1,+44 20 7946,'@x,-5,-3");
});

test("a cart reminder carries a working unsubscribe link, and a failed one can be sent again", async () => {
  const contact = { id: randomUUID(), project_id: PROJECT, email: "ada@example.com", first_name: "Ada", status: "subscribed", deleted_at: null };
  const store = { id: randomUUID(), project_id: PROJECT, name: "Ada's shop", deleted_at: null };
  const cart = { id: randomUUID(), project_id: PROJECT, store_id: store.id, contact_id: contact.id, status: "abandoned", reminders_sent: 0, items: [], currency: "USD", total: 10, deleted_at: null };
  Object.assign(db.tables, { contacts: [contact], stores: [store], carts: [cart] });

  answer = () => ({ status: 403, body: { error: "The domain is not verified." } });
  await assert.rejects(sendCartReminder(db, PROJECT, cart.id), /not verified/);
  assert.equal(db.tables.carts[0].reminders_sent, 0);

  answer = () => ({});
  const result = await sendCartReminder(db, PROJECT, cart.id);
  assert.equal(result.remindersSent, 1);
  assert.equal(db.tables.carts[0].reminders_sent, 1);
  assert.equal(db.tables.deliveries.length, 1);
  assert.notEqual(sent[0].key, sent[1].key);

  const { headers, html } = sent[1].body;
  const link = html.match(/https:\/\/app\.test\/campaign\/u\/([^"?]+)/);
  assert.ok(link, "the email has an unsubscribe link");
  const page = await loadPreferenceContext(db, decodeURIComponent(link[1]));
  assert.equal(page.state, "ok");
  assert.equal(page.contact.id, contact.id);
  assert.match(headers["List-Unsubscribe"], /api\/public\/unsubscribe\?t=/);
  assert.ok(headers["List-Unsubscribe-Post"]);
});
