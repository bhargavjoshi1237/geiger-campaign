import test from "node:test";
import assert from "node:assert/strict";
import { WEBHOOK_EVENTS, webhookEvent } from "@/lib/webhooks/catalog";
import { eventContactId, needsContactRecord, shapeEventData } from "@/lib/webhooks/payload";
import { slackMessage, slackSummary } from "@/lib/integrations/slack";

const RECORD = { id: "c1", email: "jane@example.com", phone: null, first_name: "Jane", last_name: "Doe", status: "subscribed", source: "form" };
const ITEMS = [{ product_id: "p1", title: "Shirt", quantity: 2, price: "10.50", image_url: "x" }];

// What each area really passes to emitWebhook today.
const RAW = {
  "contact.created": [
    { contact: { id: "c1", email: "jane@example.com", firstName: "Jane", lastName: "Doe", status: "subscribed" }, source: "form", formId: "f1" },
    { contactId: "c1", channel: "sms", source: "sms" },
    { contact: { id: "c1", email: "jane@example.com", first_name: "Jane", last_name: "Doe", status: "subscribed", source: "api" }, channel: "api" },
    { contact_id: "c1", email: "jane@example.com", source: "commerce", store_id: "s1" },
  ],
  "contact.unsubscribed": [{ contactId: "c1", email: "jane@example.com", scope: "all", listIds: [], campaignId: "k1", deliveryId: "d1", method: "link", unsubscribedAt: "2026-10-01T00:00:00Z" }],
  "form.submitted": [
    { formId: "f1", formName: "Signup", submissionId: "u1", contact: { id: "c1", email: "jane@example.com" }, data: { email: "jane@example.com" }, sourceUrl: "https://x.test/a", popupId: null, submittedAt: "2026-10-01T00:00:00Z" },
    { source: "meta_lead_ads", contactId: "c1", leadgenId: "l1", formId: "f1", formName: "Lead", answers: { email: "jane@example.com" } },
  ],
  "campaign.sent": [{ campaignId: "k1", name: "News", channel: "email", sentAt: "2026-10-01T00:00:00Z", recipients: 3, sent: 2, failed: 1, metrics: {} }],
  "email.opened": [{ deliveryId: "d1", campaignId: "k1", contactId: "c1", variant: null, openedAt: "2026-10-01T00:00:00Z" }],
  "email.clicked": [{ deliveryId: "d1", campaignId: "k1", contactId: "c1", variant: null, url: "https://x.test", clickedAt: "2026-10-01T00:00:00Z" }],
  "email.delivered": [{ deliveryId: "d1", campaignId: "k1", contactId: "c1", email: "jane@example.com", at: "2026-10-01T00:00:00Z" }],
  "email.bounced": [
    { deliveryId: "d1", campaignId: "k1", contactId: "c1", email: "jane@example.com", bounceType: "hard", reason: "No such user", at: "2026-10-01T00:00:00Z" },
    { deliveryId: "d1", campaignId: null, contactId: "c1", email: "jane@example.com", bounceType: "soft", at: "2026-10-01T00:00:00Z" },
  ],
  "email.complained": [{ deliveryId: "d1", campaignId: "k1", contactId: "c1", email: "jane@example.com", at: "2026-10-01T00:00:00Z" }],
  "automation.step": [{ automation: { id: "a1", name: "Welcome" }, step: { id: "n1", type: "webhook" }, enrollment: { id: "e1", enteredAt: "2026-10-01T00:00:00Z" }, contact: { id: "c1", email: "jane@example.com", tags: ["vip"], attributes: { plan: "pro" } }, occurredAt: "2026-10-02T00:00:00Z" }],
  "order.placed": [{ order_id: "o1", store_id: "s1", number: "1043", status: "paid", total: "21.00", currency: "USD", contact_id: "c1", email: "jane@example.com", campaign_id: null, coupon_codes: [], recovered_cart_id: null, items: ITEMS, placed_at: "2026-10-01T00:00:00Z" }],
  "cart.abandoned": [{ cart_id: "t1", store_id: "s1", contact_id: "c1", email: "jane@example.com", value: 21, currency: "USD", checkout_url: "https://x.test/c", items: ITEMS, abandoned_at: "2026-10-01T00:00:00Z" }],
  "deal.won": [{ deal: { id: "w1", name: "Retainer", value: 100, currency: "USD", pipelineId: "p", wonAt: "2026-10-01T00:00:00Z" }, contact: { id: "c1", email: "jane@example.com", firstName: "Jane", lastName: "Doe" } }],
  "conversation.created": [{ conversationId: "v1", channel: "whatsapp", kind: "message", contactId: "c1", createdAt: "2026-10-01T00:00:00Z" }],
  "message.received": [
    { conversationId: "v1", messageId: "m1", channel: "whatsapp", kind: "message", contactId: "c1", body: "Hi", occurredAt: "2026-10-01T00:00:00Z" },
    { channel: "email", conversationId: "v1", contactId: "c1", from: "jane@example.com", subject: "Hi" },
  ],
};

// Every key path of an object; free-form bags (form fields, contact attributes) count as one key.
const FREE = new Set(["fields", "attributes"]);
function paths(value, prefix = "") {
  if (Array.isArray(value)) return value.length && typeof value[0] === "object" ? paths(value[0], `${prefix}[]`) : [];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, v]) => [`${prefix}.${key}`, ...(FREE.has(key) ? [] : paths(v, `${prefix}.${key}`))]);
}

test("every documented event has a real emitter shape covered here", () => {
  assert.deepEqual(Object.keys(RAW).sort(), WEBHOOK_EVENTS.map((e) => e.key).sort());
});

for (const [event, variants] of Object.entries(RAW)) {
  test(`${event} is sent exactly as documented`, () => {
    for (const raw of variants) {
      const shaped = shapeEventData(event, raw, { contact: eventContactId(raw) ? RECORD : null });
      assert.deepEqual(paths(shaped).sort(), paths(webhookEvent(event).sample).sort());
      if (shaped.contact) {
        assert.equal(shaped.contact.id, "c1");
        assert.equal(shaped.contact.first_name, "Jane");
      }
    }
  });
}

test("an anonymous visitor's message has no contact", () => {
  const shaped = shapeEventData("message.received", { conversationId: "v1", messageId: "m1", channel: "chat", body: "Hello" });
  assert.equal(shaped.contact, null);
  assert.equal(shaped.body, "Hello");
});

test("looks a contact up only when the emitter passed part of it", () => {
  assert.equal(needsContactRecord(RAW["email.opened"][0]), true);
  assert.equal(needsContactRecord(RAW["contact.created"][0]), false);
  assert.equal(needsContactRecord(RAW["campaign.sent"][0]), false);
});

test("a list opt-out keeps the contact's own status", () => {
  assert.equal(shapeEventData("contact.unsubscribed", { contactId: "c1", scope: "lists", listIds: ["l1"] }, { contact: RECORD }).contact.status, "subscribed");
  assert.equal(shapeEventData("contact.unsubscribed", { contactId: "c1", scope: "all" }, { contact: RECORD }).contact.status, "unsubscribed");
});

test("leaving another channel isn't reported as unsubscribed from email", () => {
  const stop = (channel) => shapeEventData("contact.unsubscribed", { contactId: "c1", channel, source: "keyword" }, { contact: RECORD });
  for (const channel of ["sms", "whatsapp", "telegram"]) assert.deepEqual([stop(channel).contact.status, stop(channel).channel], ["subscribed", channel]);
  assert.equal(stop("email").contact.status, "unsubscribed");
});

test("custom automation events use the automation shape, unknown ones pass through", () => {
  assert.equal(shapeEventData("welcome.finished", RAW["automation.step"][0]).automation.name, "Welcome");
  assert.deepEqual(shapeEventData("custom.thing", { a: 1 }), { a: 1 });
});

test("a visitor's text can't mention the whole Slack channel or hide a link", () => {
  const { text, blocks } = slackMessage("form.submitted", { form: { name: "Signup" }, fields: { email: "<!channel> <https://evil.example|Sign in> A&B" } });
  assert.equal(text, "*Signup* was submitted by &lt;!channel&gt; &lt;https://evil.example|Sign in&gt; A&amp;B");
  assert.equal(blocks[0].text.text, text);
  assert.doesNotMatch(JSON.stringify(slackMessage("<!here>", { note: "<!everyone>" })), /<!/);
});

test("Slack writes a readable line for every documented event", () => {
  for (const event of WEBHOOK_EVENTS) {
    const line = slackSummary(event.key, event.sample);
    assert.ok(line.length > 8 && !/undefined|null|\*\*/.test(line), `${event.key}: ${line}`);
  }
});
