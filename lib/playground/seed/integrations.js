// Integrations seed: API keys, two webhook endpoints with a log made from the seeded activity (payloads built
// by the app's own webhook code) and a connected Slack channel. No key or secret here is real.

import { personId } from "./people.js";
import { daysAgo, hoursAgo, minutesAgo, noise, record, seedIds } from "./helpers.js";
import { shapeEventData } from "../../webhooks/payload.js";
import { webhookEnvelope } from "../../webhooks/catalog.js";

const aid = seedIds({ api_key: 690, webhook_endpoint: 691, webhook_delivery: 692, webhook_event: 693, integration: 694 });

const ENDPOINTS = {
  1: { url: "https://ops.halcyon.example.com/hooks/campaign", events: ["contact.created", "contact.unsubscribed", "form.submitted", "order.placed", "campaign.sent", "conversation.created"] },
  2: { url: "https://warehouse.halcyon.example.com/hooks/email", events: ["email.delivered", "email.opened", "email.clicked", "email.bounced", "email.complained"] },
};

// The newest few rows of each kind, as [event, happened at, data, contact id].
function happenings({ contacts, history, orders, forms, submissions, campaigns, conversations }) {
  const newest = (rows, key, count) => rows.filter((r) => r[key]).sort((a, b) => (a[key] < b[key] ? 1 : -1)).slice(0, count);
  const mail = (history.deliveries || []).filter((d) => d.channel === "email" && d.source_type === "campaign");
  const base = (d) => ({ delivery_id: d.id, campaign_id: d.campaign_id, contact_id: d.contact_id });
  const complaint = mail.filter((d) => d.status === "complained");
  const formNames = new Map(forms.map((f) => [f.id, f.name]));
  const mailOf = (campaign) => mail.filter((d) => d.campaign_id === campaign.id);
  const unsent = (campaign) => mailOf(campaign).filter((d) => ["failed", "not_sent"].includes(d.status)).length;
  return [
    ...newest(mail, "opened_at", 5).map((d) => ["email.opened", d.opened_at, { ...base(d), opened_at: d.opened_at }, d.contact_id]),
    ...newest(mail, "clicked_at", 3).map((d) => ["email.clicked", d.clicked_at, { ...base(d), url: "https://halcyon.example.com/work/kestrel-aero", clicked_at: d.clicked_at }, d.contact_id]),
    ...newest(mail, "delivered_at", 4).map((d) => ["email.delivered", d.delivered_at, { ...base(d), at: d.delivered_at }, d.contact_id]),
    ...newest(mail, "bounced_at", 1).map((d) => ["email.bounced", d.bounced_at, { ...base(d), bounce_type: "hard", reason: d.error || "The mailbox doesn't exist.", at: d.bounced_at }, d.contact_id]),
    ...complaint.slice(0, 1).map((d) => ["email.complained", d.updated_at, { ...base(d), reason: "The contact marked it as spam.", at: d.updated_at }, d.contact_id]),
    ...newest(contacts, "unsubscribed_at", 1).map((c) => ["contact.unsubscribed", c.unsubscribed_at, { contact_id: c.id, channel: "email", scope: "all" }, c.id]),
    ...newest(contacts, "created_at", 3).map((c) => ["contact.created", c.created_at, { contact_id: c.id, source: c.source }, c.id]),
    ...newest(submissions, "created_at", 3).map((s) => ["form.submitted", s.created_at, { form_id: s.form_id, form_name: formNames.get(s.form_id), submission_id: s.id, data: s.data, source_url: s.source_url, contact_id: s.contact_id }, s.contact_id]),
    ...newest(orders, "placed_at", 4).map((o) => ["order.placed", o.placed_at, { ...o, order_id: o.id }, o.contact_id]),
    ...newest(campaigns.filter((c) => c.channel === "email"), "sent_at", 1).map((c) => ["campaign.sent", c.sent_at, { campaign_id: c.id, name: c.name, channel: c.channel, recipients: mailOf(c).length, sent: mailOf(c).length - unsent(c), failed: unsent(c), sent_at: c.sent_at }, null]),
    ...newest(conversations, "created_at", 2).map((c) => ["conversation.created", c.created_at, { conversation_id: c.id, channel: c.channel, contact_id: c.contact_id }, c.contact_id]),
  ].sort((a, b) => (a[1] < b[1] ? 1 : -1));
}

export function integrationsSeed({ contacts = [], history = {}, orders = [], forms = [], submissions = [], campaigns = [], conversations = [] } = {}) {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const project = contacts[0]?.project_id;
  const deliveries = happenings({ contacts, history, orders, forms, submissions, campaigns, conversations }).map(([event, at, data, contactId], i) => {
    const n = i + 1;
    const endpoint = ENDPOINTS[2].events.includes(event) ? 2 : 1;
    const eventId = aid("webhook_event", n);
    const id = aid("webhook_delivery", n);
    // Two answers went wrong: one after every try, one is waiting for its next.
    const outcome = n === 9 ? "failed" : n === 2 ? "queued" : "delivered";
    const ms = 80 + Math.round(noise(n * 17) * 340);
    return record(id, at, {
      endpoint_id: aid("webhook_endpoint", endpoint),
      integration_id: null,
      event,
      event_id: eventId,
      payload: webhookEnvelope({ id: eventId, event, projectId: project, data: shapeEventData(event, data, { contact: byId.get(contactId) || null }), createdAt: at }),
      status: outcome,
      attempts: outcome === "failed" ? 10 : 1,
      next_attempt_at: outcome === "queued" ? new Date(Date.now() + 9 * 60_000).toISOString() : null,
      request_url: ENDPOINTS[endpoint].url,
      request_headers: { "Content-Type": "application/json", "X-Geiger-Event": event, "X-Geiger-Event-Id": eventId, "X-Geiger-Delivery": id },
      response_status: outcome === "delivered" ? 200 : 503,
      response_body: outcome === "delivered" ? '{"ok":true}' : "Service Unavailable",
      response_ms: ms,
      last_error: outcome === "delivered" ? null : "The endpoint answered 503.",
      is_test: false,
      replay_of: null,
      delivered_at: outcome === "delivered" ? new Date(Date.parse(at) + ms).toISOString() : null,
    });
  });

  const lastFor = (n) => deliveries.find((d) => d.endpoint_id === aid("webhook_endpoint", n) && d.status === "delivered")?.delivered_at || null;
  const trouble = (n) => deliveries.find((d) => d.endpoint_id === aid("webhook_endpoint", n) && d.status !== "delivered");
  const endpoint = (n, created, fields) => {
    const failing = trouble(n);
    return record(aid("webhook_endpoint", n), daysAgo(created), {
      url: ENDPOINTS[n].url,
      events: ENDPOINTS[n].events,
      status: "active",
      disabled_reason: null,
      failure_count: failing?.status === "queued" ? 1 : 0,
      secret_hint: `demo${n}`,
      last_success_at: lastFor(n),
      last_failure_at: failing?.created_at || null,
      last_error: failing?.status === "queued" ? failing.last_error : null,
      created_by: personId(9),
      ...fields,
    });
  };

  const key = (n, created, fields) => record(aid("api_key", n), daysAgo(created), { kind: "secret", display_key: null, expires_at: null, last_used_at: null, revoked_at: null, created_by: personId(9), ...fields });
  return {
    api_keys: [
      key(1, 82, { name: "Shop backend", prefix: "gck_live_dem", scopes: ["messages:send", "contacts:write"], last_used_at: minutesAgo(38) }),
      key(2, 54, { name: "Website snippet", kind: "public", prefix: "gcp_demoplay", display_key: "gcp_demoplaygrounddemoplaygrounddemo", scopes: ["events:write"], last_used_at: minutesAgo(4) }),
      key(3, 26, { name: "Warehouse loader", prefix: "gck_live_whs", scopes: ["contacts:read", "campaigns:read", "data:write"], expires_at: daysAgo(-64), last_used_at: hoursAgo(6) }),
      key(4, 120, { name: "Old booking page", prefix: "gck_live_old", scopes: ["contacts:write"], last_used_at: daysAgo(71), revoked_at: daysAgo(70) }),
    ],
    webhook_endpoints: [endpoint(1, 58, { description: "New contacts, forms and orders" }), endpoint(2, 31, { description: "Every email event, for the weekly report" })],
    webhook_deliveries: deliveries,
    integrations: [
      record(aid("integration", 1), daysAgo(49), {
        provider: "slack",
        name: "Slack",
        status: "connected",
        config: { channel: "#campaigns", events: ["campaign.sent", "form.submitted", "deal.won"] },
        failure_count: 0,
        last_success_at: hoursAgo(20),
        last_error: null,
        connected_at: daysAgo(49),
        created_by: personId(10),
        updated_at: hoursAgo(20),
      }),
    ],
  };
}
