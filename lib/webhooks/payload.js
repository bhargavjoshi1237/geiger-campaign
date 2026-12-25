// The `data` object of every outgoing webhook (pure). Each area emits what it has at hand; this turns all of it into the
// one documented snake_case shape per event that lib/webhooks/catalog.js shows as the sample. Every documented field is
// always present, null when unknown. Add a field here and to the sample together (lib/webhooks/__tests__ checks it).

const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const arr = (v) => (Array.isArray(v) ? v : []);

// First non-empty value among the spellings an emitter may use.
function pick(source, ...keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return null;
}

const number = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));

export function eventContactId(data) {
  return pick(obj(data?.contact), "id") ?? pick(data, "contact_id", "contactId");
}

// { id, email, phone, first_name, last_name, status }, or null when the event has no contact (an anonymous visitor).
function contactView(data, record) {
  const given = obj(data.contact);
  const known = obj(record);
  const view = {
    id: eventContactId(data) ?? pick(known, "id"),
    email: pick(given, "email") ?? pick(data, "email") ?? pick(known, "email"),
    phone: pick(given, "phone") ?? pick(data, "phone") ?? pick(known, "phone"),
    first_name: pick(given, "first_name", "firstName") ?? pick(known, "first_name"),
    last_name: pick(given, "last_name", "lastName") ?? pick(known, "last_name"),
    status: pick(given, "status") ?? pick(known, "status"),
  };
  return view.id || view.email || view.phone ? view : null;
}

function lineItem(item) {
  return { product_id: pick(item, "product_id"), title: pick(item, "title"), quantity: number(pick(item, "quantity")), price: number(pick(item, "price")) };
}

const SHAPES = {
  "contact.created": (d, contact, record) => ({
    contact,
    source: pick(d, "source") ?? pick(obj(d.contact), "source") ?? pick(obj(record), "source"),
  }),
  // The contact's status is about email: leaving one list or another channel doesn't change it.
  "contact.unsubscribed": (d, contact) => ({
    contact: contact && { ...contact, status: pick(d, "scope") === "lists" || (pick(d, "channel") ?? "email") !== "email" ? contact.status : "unsubscribed" },
    channel: pick(d, "channel") ?? "email",
    scope: pick(d, "scope") ?? "all",
    list_ids: arr(d.list_ids ?? d.listIds),
    campaign_id: pick(d, "campaign_id", "campaignId"),
  }),
  "form.submitted": (d, contact) => ({
    form: { id: pick(d, "form_id", "formId"), name: pick(d, "form_name", "formName") },
    submission_id: pick(d, "submission_id", "submissionId", "leadgenId"),
    fields: obj(d.data ?? d.answers ?? d.fields),
    contact,
    source: pick(d, "source") ?? (pick(d, "popup_id", "popupId") ? "popup" : pick(d, "landing_page_id", "landingPageId") ? "landing_page" : "form"),
    page_url: pick(d, "source_url", "sourceUrl"),
  }),
  "campaign.sent": (d) => ({
    campaign: { id: pick(d, "campaign_id", "campaignId"), name: pick(d, "name"), channel: pick(d, "channel") },
    recipients: number(d.recipients) ?? 0,
    sent: number(d.sent) ?? 0,
    failed: number(d.failed) ?? 0,
    sent_at: pick(d, "sent_at", "sentAt"),
  }),
  "email.opened": (d, contact) => ({
    delivery_id: pick(d, "delivery_id", "deliveryId"),
    campaign_id: pick(d, "campaign_id", "campaignId"),
    contact,
    opened_at: pick(d, "opened_at", "openedAt"),
  }),
  "email.clicked": (d, contact) => ({
    delivery_id: pick(d, "delivery_id", "deliveryId"),
    campaign_id: pick(d, "campaign_id", "campaignId"),
    url: pick(d, "url"),
    contact,
    clicked_at: pick(d, "clicked_at", "clickedAt"),
  }),
  "email.delivered": (d, contact) => ({
    delivery_id: pick(d, "delivery_id", "deliveryId"),
    campaign_id: pick(d, "campaign_id", "campaignId"),
    contact,
    delivered_at: pick(d, "at"),
  }),
  "email.bounced": (d, contact) => ({
    delivery_id: pick(d, "delivery_id", "deliveryId"),
    campaign_id: pick(d, "campaign_id", "campaignId"),
    bounce_type: pick(d, "bounce_type", "bounceType"),
    reason: pick(d, "reason"),
    contact,
    bounced_at: pick(d, "at"),
  }),
  "email.complained": (d, contact) => ({
    delivery_id: pick(d, "delivery_id", "deliveryId"),
    campaign_id: pick(d, "campaign_id", "campaignId"),
    reason: pick(d, "reason"),
    contact,
    complained_at: pick(d, "at"),
  }),
  "order.placed": (d, contact) => ({
    order: {
      id: pick(d, "order_id", "orderId"),
      number: pick(d, "number"),
      status: pick(d, "status"),
      total: number(d.total),
      currency: pick(d, "currency"),
      items: arr(d.items).map(lineItem),
      coupon_codes: arr(d.coupon_codes),
      placed_at: pick(d, "placed_at", "placedAt"),
    },
    store_id: pick(d, "store_id", "storeId"),
    campaign_id: pick(d, "campaign_id", "campaignId"),
    contact,
  }),
  "cart.abandoned": (d, contact) => ({
    cart: {
      id: pick(d, "cart_id", "cartId"),
      total: number(d.value ?? d.total),
      currency: pick(d, "currency"),
      items: arr(d.items).map(lineItem),
      checkout_url: pick(d, "checkout_url", "checkoutUrl"),
      abandoned_at: pick(d, "abandoned_at", "abandonedAt"),
    },
    store_id: pick(d, "store_id", "storeId"),
    contact,
  }),
  "deal.won": (d, contact) => {
    const deal = obj(d.deal);
    return {
      deal: {
        id: pick(deal, "id"),
        name: pick(deal, "name"),
        value: number(deal.value),
        currency: pick(deal, "currency"),
        won_at: pick(deal, "won_at", "wonAt"),
      },
      contact,
    };
  },
  "conversation.created": (d, contact) => ({
    conversation: { id: pick(d, "conversation_id", "conversationId"), channel: pick(d, "channel") },
    contact,
  }),
  "message.received": (d, contact) => ({
    conversation_id: pick(d, "conversation_id", "conversationId"),
    message_id: pick(d, "message_id", "messageId"),
    channel: pick(d, "channel"),
    subject: pick(d, "subject"),
    body: pick(d, "body"),
    contact,
  }),
};

// An automation's webhook step, under its own event name or a custom one.
function automationShape(d, contact) {
  const automation = obj(d.automation);
  const step = obj(d.step);
  const enrollment = obj(d.enrollment);
  return {
    automation: { id: pick(automation, "id"), name: pick(automation, "name") },
    step: { id: pick(step, "id"), type: pick(step, "type") },
    contact: contact && { ...contact, tags: arr(d.contact?.tags), attributes: obj(d.contact?.attributes) },
    entered_at: pick(enrollment, "entered_at", "enteredAt"),
    occurred_at: pick(d, "occurred_at", "occurredAt"),
  };
}

// Whether the emitter passed only part of the contact (often just its id), so the rest has to be looked up.
export function needsContactRecord(data) {
  const given = obj(data?.contact);
  return Boolean(eventContactId(data)) && !(("first_name" in given || "firstName" in given) && given.status);
}

// `contact` is the campaign.contacts row when it was looked up. Unknown events pass through unchanged.
export function shapeEventData(event, data, { contact = null } = {}) {
  const d = obj(data);
  const view = contactView(d, contact);
  if (SHAPES[event]) return SHAPES[event](d, view, contact);
  if (d.automation) return automationShape(d, view);
  return d;
}
