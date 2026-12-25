// Outgoing webhook event catalog (pure, client-safe). Names are the fixed cross-area contract emitted through
// lib/webhooks/emit.js; `sample` is the `data` object of a delivery, field for field what lib/webhooks/payload.js sends.
// List an event only when something in the product really emits it.

const CONTACT = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "jane@example.com",
  phone: null,
  first_name: "Jane",
  last_name: "Doe",
  status: "subscribed",
};
const CAMPAIGN_ID = "00000000-0000-4000-8000-000000000003";
const DELIVERY_ID = "00000000-0000-4000-8000-000000000004";
const CONVERSATION_ID = "00000000-0000-4000-8000-000000000006";
const STORE_ID = "00000000-0000-4000-8000-000000000007";
const ITEMS = [{ product_id: "00000000-0000-4000-8000-000000000008", title: "Linen shirt", quantity: 1, price: 129 }];

export const WEBHOOK_EVENTS = [
  {
    key: "contact.created",
    label: "Contact created",
    group: "Contacts",
    description: "A new contact was added: by hand, or through a form, a chat, a lead ad, an import, a store or the API.",
    sample: { contact: CONTACT, source: "form" },
  },
  {
    key: "contact.unsubscribed",
    label: "Contact unsubscribed",
    group: "Contacts",
    description: "Someone opted out, from everything or from single lists.",
    sample: { contact: { ...CONTACT, status: "unsubscribed" }, channel: "email", scope: "all", list_ids: [], campaign_id: CAMPAIGN_ID },
  },
  {
    key: "form.submitted",
    label: "Form submitted",
    group: "Contacts",
    description: "Someone submitted a form, popup, landing page or lead ad.",
    sample: {
      form: { id: "00000000-0000-4000-8000-000000000002", name: "Newsletter signup" },
      submission_id: "00000000-0000-4000-8000-000000000009",
      fields: { email: "jane@example.com", first_name: "Jane" },
      contact: CONTACT,
      source: "form",
      page_url: "https://example.com/newsletter",
    },
  },
  {
    key: "campaign.sent",
    label: "Campaign sent",
    group: "Campaigns",
    description: "A campaign finished sending.",
    sample: { campaign: { id: CAMPAIGN_ID, name: "October newsletter", channel: "email" }, recipients: 1204, sent: 1198, failed: 6, sent_at: "2026-10-01T09:00:00.000Z" },
  },
  {
    key: "email.opened",
    label: "Email opened",
    group: "Campaigns",
    description: "A recipient opened a tracked email for the first time.",
    sample: { delivery_id: DELIVERY_ID, campaign_id: CAMPAIGN_ID, contact: CONTACT, opened_at: "2026-10-01T09:14:00.000Z" },
  },
  {
    key: "email.clicked",
    label: "Email clicked",
    group: "Campaigns",
    description: "A recipient clicked a tracked link.",
    sample: { delivery_id: DELIVERY_ID, campaign_id: CAMPAIGN_ID, url: "https://example.com/launch", contact: CONTACT, clicked_at: "2026-10-01T09:15:00.000Z" },
  },
  {
    key: "email.delivered",
    label: "Email delivered",
    group: "Campaigns",
    description: "The recipient's mail server accepted an email. It can still land in spam.",
    sample: { delivery_id: DELIVERY_ID, campaign_id: CAMPAIGN_ID, contact: CONTACT, delivered_at: "2026-10-01T09:00:04.000Z" },
  },
  {
    key: "email.bounced",
    label: "Email bounced",
    group: "Campaigns",
    description: "An email came back. After a hard bounce the address goes on the suppression list.",
    sample: {
      delivery_id: DELIVERY_ID,
      campaign_id: CAMPAIGN_ID,
      bounce_type: "hard",
      reason: "The mailbox doesn't exist.",
      contact: { ...CONTACT, status: "bounced" },
      bounced_at: "2026-10-01T09:00:06.000Z",
    },
  },
  {
    key: "email.complained",
    label: "Email marked as spam",
    group: "Campaigns",
    description: "A recipient marked an email as spam. Their address goes on the suppression list.",
    sample: { delivery_id: DELIVERY_ID, campaign_id: CAMPAIGN_ID, reason: null, contact: { ...CONTACT, status: "complained" }, complained_at: "2026-10-01T10:20:00.000Z" },
  },
  {
    key: "automation.step",
    label: "Automation step reached",
    group: "Campaigns",
    description: "A contact reached a webhook step that is set to “Webhook endpoints”.",
    sample: {
      automation: { id: "00000000-0000-4000-8000-000000000010", name: "Welcome series" },
      step: { id: "n_webhook", type: "webhook" },
      contact: { ...CONTACT, tags: ["beta"], attributes: { plan: "pro" } },
      entered_at: "2026-10-01T09:00:00.000Z",
      occurred_at: "2026-10-02T09:00:00.000Z",
    },
  },
  {
    key: "order.placed",
    label: "Order placed",
    group: "Sales",
    description: "A connected store recorded a new order.",
    sample: {
      order: { id: "00000000-0000-4000-8000-000000000011", number: "1043", status: "paid", total: 129, currency: "USD", items: ITEMS, coupon_codes: [], placed_at: "2026-10-01T10:00:00.000Z" },
      store_id: STORE_ID,
      campaign_id: CAMPAIGN_ID,
      contact: CONTACT,
    },
  },
  {
    key: "cart.abandoned",
    label: "Cart abandoned",
    group: "Sales",
    description: "A shopper left items in their cart.",
    sample: {
      cart: {
        id: "00000000-0000-4000-8000-000000000012",
        total: 129,
        currency: "USD",
        items: ITEMS,
        checkout_url: "https://shop.example.com/checkout/c_88",
        abandoned_at: "2026-10-01T11:00:00.000Z",
      },
      store_id: STORE_ID,
      contact: CONTACT,
    },
  },
  {
    key: "deal.won",
    label: "Deal won",
    group: "Sales",
    description: "A deal moved to won.",
    sample: { deal: { id: "00000000-0000-4000-8000-000000000005", name: "Kestrel retainer", value: 24000, currency: "USD", won_at: "2026-10-01T12:00:00.000Z" }, contact: CONTACT },
  },
  {
    key: "conversation.created",
    label: "Conversation created",
    group: "Inbox",
    description: "A new conversation started in the inbox. The contact is empty for an unknown visitor.",
    sample: { conversation: { id: CONVERSATION_ID, channel: "whatsapp" }, contact: CONTACT },
  },
  {
    key: "message.received",
    label: "Message received",
    group: "Inbox",
    description: "A message arrived in the inbox. Emails carry a subject and may leave the body empty.",
    sample: { conversation_id: CONVERSATION_ID, message_id: "00000000-0000-4000-8000-000000000013", channel: "whatsapp", subject: null, body: "Is the launch event still on?", contact: CONTACT },
  },
];

export const WEBHOOK_EVENT_KEYS = WEBHOOK_EVENTS.map((e) => e.key);

// [{ group, events }] in catalog order, for pickers.
export const WEBHOOK_EVENT_GROUPS = [...new Set(WEBHOOK_EVENTS.map((e) => e.group))].map((group) => ({
  group,
  events: WEBHOOK_EVENTS.filter((e) => e.group === group),
}));

// "*" subscribes an endpoint to every event, including ones added later.
export const ALL_EVENTS = "*";

export function webhookEvent(key) {
  return WEBHOOK_EVENTS.find((e) => e.key === key) || null;
}

export function isSubscribed(events, event) {
  return Array.isArray(events) && (events.includes(ALL_EVENTS) || events.includes(event));
}

// The JSON envelope every delivery POSTs.
export function webhookEnvelope({ id, event, projectId, data, createdAt = new Date().toISOString() }) {
  return { id, type: event, created_at: createdAt, project_id: projectId, data: data ?? {} };
}
