// Transactional seed: the templates Halcyon's own apps send through the API, a month of those sends (receipts
// follow the seeded orders) and the inbound routes that turn incoming email into conversations.
// Deliveries n=12000..12999, tracked_events n=7000..7499.

import { PLAYGROUND_PERSON, personId, studioMail } from "./people.js";
import { between, daysAgo, deliveryRow, eventRow, hoursAgo, minutesAgo, noise, record, seedIds } from "./helpers.js";
import { btn, doc, h, p, rule } from "./campaigns.js";

const aid = seedIds({ transactional_template: 620, inbound_route: 621 });

const MINUTE = 60_000;
const LATEST = Date.now() - 5 * MINUTE;
const iso = (ms) => new Date(Math.min(ms, LATEST)).toISOString();

const variable = (key, label, sample, required = true) => ({ key, label, required, sample });

const page = (title, lines) =>
  `<!doctype html>\n<html>\n  <body style="font-family:Arial,sans-serif;color:#1c1c1c;line-height:1.5">\n    <h1 style="font-size:22px">${title}</h1>\n${lines.map((l) => `    <p>${l}</p>`).join("\n")}\n  </body>\n</html>`;

const TEMPLATES = [
  {
    n: 1,
    key: "order_receipt",
    name: "Order receipt",
    category: "receipt",
    subject: "Your order {{order.number}} is in",
    preheader: "Keep this for your records.",
    html: page("Thanks, {{customer.name|there}}", ["We have your order <strong>{{order.number}}</strong>.", "Total: {{order.total}}", "We'll write again when it ships."]),
    variables: [variable("customer.name", "Customer name", "Hugo", false), variable("order.number", "Order number", "#1042"), variable("order.total", "Order total", "$96.00")],
    version: 4,
    status: "active",
    created: 82,
  },
  {
    n: 2,
    key: "order_shipped",
    name: "Order shipped",
    category: "shipping",
    subject: "{{order.number}} is on its way",
    preheader: "It left this morning.",
    html: page("On its way", ["Order {{order.number}} left the workshop today.", 'Track it here: <a href="{{tracking_url}}">{{tracking_url}}</a>', "It should arrive by {{arrives_on}}."]),
    variables: [variable("order.number", "Order number", "#1042"), variable("tracking_url", "Tracking link", "https://halcyon.example.com/track/1042"), variable("arrives_on", "Arrives on", "Friday", false)],
    version: 2,
    status: "active",
    created: 80,
  },
  {
    n: 3,
    key: "password_reset",
    name: "Client portal password reset",
    category: "password_reset",
    subject: "Reset your client portal password",
    preheader: "The link works for one hour.",
    html: page("Reset your password", ['Choose a new one here: <a href="{{reset_url}}">Reset my password</a>', "The link works for one hour. If you didn't ask for it, leave it."]),
    variables: [variable("reset_url", "Reset link", "https://halcyon.example.com/portal/reset?token=sample")],
    version: 1,
    status: "active",
    created: 78,
  },
  {
    n: 4,
    key: "summit_pass",
    name: "Summit pass",
    category: "notification",
    subject: "Your Creative Summit pass, {{first_name|there}}",
    preheader: "Doors open at nine.",
    format: "blocks",
    content: () =>
      doc("tx4", [
        h("Your pass is ready"),
        p("Hi {{first_name|there}},\n\nYou're on the list for the Halcyon Creative Summit. Your pass type is **{{pass_type}}**."),
        btn("Open my pass", "{{pass_url}}"),
        rule(),
        p("Doors open at nine. The LX hall is a ten minute walk from the river.", { fontSize: 14 }),
      ]),
    variables: [variable("first_name", "First name", "Marta", false), variable("pass_type", "Pass type", "Early bird"), variable("pass_url", "Pass link", "https://halcyon.example.com/summit/pass/sample")],
    version: 3,
    status: "active",
    created: 46,
  },
  {
    n: 5,
    key: "proof_ready",
    name: "Proof ready for review",
    category: "notification",
    subject: "New proof: {{project}}",
    preheader: "Two minutes is enough.",
    html: page("A new proof is up", ["{{project}} has a new version from {{author}}.", '<a href="{{proof_url}}">Open the proof</a>']),
    variables: [variable("project", "Project", "Kestrel Aero head badge"), variable("author", "Author", "Marcus"), variable("proof_url", "Proof link", "https://halcyon.example.com/proofs/214")],
    version: 1,
    status: "draft",
    created: 5,
  },
];

const templateRows = () =>
  TEMPLATES.map((t) =>
    record(aid("transactional_template", t.n), daysAgo(t.created), {
      key: t.key,
      name: t.name,
      category: t.category,
      subject: t.subject,
      preheader: t.preheader,
      format: t.format || "html",
      content: t.content ? t.content() : {},
      html: t.html || "",
      from_name: "",
      from_email: "",
      reply_to: "",
      variables: t.variables,
      version: t.version,
      status: t.status,
      created_by: personId(5),
      updated_at: daysAgo(Math.round(t.created / 3)),
    }),
  );

function routeRows() {
  const route = (n, created, fields) =>
    record(aid("inbound_route", n), daysAgo(created), {
      match_subject: "",
      config: { webhookUrl: "", tags: [], includeAttachments: true },
      secret_key: `demo${String(n).padStart(4, "0")}`.repeat(6),
      status: "active",
      position: n - 1,
      created_by: PLAYGROUND_PERSON.id,
      ...fields,
    });
  const result = (at, from, subject, error = null) => ({ lastResult: { at, test: false, ok: !error, error, from, subject } });
  return [
    route(1, 64, {
      name: "Answers to campaigns",
      match_recipient: studioMail("hello"),
      action: "create_conversation",
      received_count: 23,
      last_received_at: minutesAgo(52),
      metadata: result(minutesAgo(52), "rafael@mendes-arq.example.com", "Re: Kestrel Aero pre-orders are open"),
    }),
    route(2, 41, {
      name: "Press questions",
      match_recipient: studioMail("press"),
      action: "tag_contact",
      config: { webhookUrl: "", tags: ["press"], includeAttachments: false },
      received_count: 6,
      last_received_at: daysAgo(4),
      metadata: result(daysAgo(4), "megan.oneill@greenhouse-pr.example.com", "Photos from the Aero launch"),
    }),
    route(3, 30, {
      name: "Invoices to the finance app",
      match_recipient: studioMail("invoices"),
      match_subject: "invoice",
      action: "forward_webhook",
      config: { webhookUrl: "https://finance.halcyon.example.com/hooks/invoices", tags: [], includeAttachments: true },
      status: "paused",
      received_count: 11,
      last_received_at: daysAgo(9),
      metadata: result(daysAgo(9), "billing@print-house.example.com", "Invoice 2231", "The endpoint answered 500."),
    }),
  ];
}

export function transactionalSeed({ contacts = [], orders = [] } = {}) {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const template = Object.fromEntries(TEMPLATES.map((t) => [t.key, t]));
  const deliveries = [];
  const events = [];
  const MONTH = Date.now() - 30 * 86_400_000;

  const send = (key, contact, at, subject, state = "delivered") => {
    if (!contact?.email || at > LATEST) return;
    const t = template[key];
    const n = 12001 + deliveries.length;
    const openedAt = at + between(n * 7, 2, 300) * MINUTE;
    const opened = state === "delivered" && noise(n * 11) < 0.66 && openedAt < LATEST;
    const row = deliveryRow(n, iso(at), {
      status: state === "delivered" ? (opened ? "opened" : "delivered") : state,
      contact_id: contact.id,
      to_address: contact.email,
      source_type: "transactional",
      source_id: aid("transactional_template", t.n),
      subject,
      provider_id: state === "failed" ? null : `re_demo_${n}`,
      sent_at: state === "failed" ? null : iso(at),
      delivered_at: state === "delivered" ? iso(at + 3000) : null,
      bounced_at: state === "bounced" ? iso(at + 6000) : null,
      opened_at: opened ? iso(openedAt) : null,
      open_count: opened ? 1 : 0,
      error: state === "bounced" ? "The mailbox doesn't exist." : state === "failed" ? "The mail service didn't answer in time." : null,
      metadata: { templateKey: key, templateVersion: t.version, apiKeyId: null },
    });
    deliveries.push(row);
    if (opened) {
      events.push(eventRow(7000 + events.length + 1, iso(openedAt), { name: "email_opened", source: "email", contact_id: contact.id, delivery_id: row.id, properties: { source_type: "transactional", source_id: row.source_id, delivery_id: row.id, first: true } }));
    }
  };

  // A receipt for each order of the last month, and a shipping note for the fulfilled ones.
  for (const o of orders) {
    const at = Date.parse(o.placed_at);
    if (at < MONTH || o.status === "cancelled") continue;
    const buyer = byId.get(o.contact_id);
    send("order_receipt", buyer, at + 20_000, `Your order ${o.number} is in`);
    if (o.status === "fulfilled") send("order_shipped", buyer, at + 26 * 60 * MINUTE, `${o.number} is on its way`);
  }
  // Summit passes, a few password resets, one bounce and one failure.
  contacts
    .filter((c) => (c.tags || []).includes("summit-2026"))
    .forEach((c, i) => send("summit_pass", c, Date.parse(daysAgo(20 - i)), `Your Creative Summit pass, ${c.first_name || "there"}`));
  [2, 4, 5, 8].forEach((n, i) => send("password_reset", byId.get(aid("contact", n)), Date.parse(hoursAgo(9 + i * 60)), "Reset your client portal password"));
  send("password_reset", byId.get(aid("contact", 22)), Date.parse(daysAgo(6)), "Reset your client portal password", "bounced");
  send("order_receipt", byId.get(aid("contact", 24)), Date.parse(daysAgo(3)), "Your order #1077 is in", "failed");

  return { transactional_templates: templateRows(), inbound_routes: routeRows(), deliveries, tracked_events: events };
}
