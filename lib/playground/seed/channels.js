// Channels seed: the connected email, SMS, WhatsApp, push and in-app channels, WhatsApp templates, browsers
// that accepted push, in-app messages, and the text, push and WhatsApp campaigns' send history.
// Every account id, key and number here is made up. Deliveries n=10000..11999, tracked_events n=6000..6999.

import { PLAYGROUND_PERSON, personId, studioMail } from "./people.js";
import { between, daysAgo, daysFromNow, deliveryRow, eventRow, hoursAgo, noise, record, seedIds } from "./helpers.js";

const aid = seedIds({ message_template: 611, push_subscription: 612, in_app_message: 613 });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LATEST = Date.now() - 5 * MINUTE;
const iso = (ms) => new Date(Math.min(ms, LATEST)).toISOString();

export const CONNECTIONS = { email: aid("connection", 1), sms: aid("connection", 2), whatsapp: aid("connection", 3), push: aid("connection", 4), in_app: aid("connection", 5) };

const SENDERS = [
  { id: "snd_studio", fromName: "Halcyon Studio", email: studioMail("hello"), isDefault: true },
  { id: "snd_priya", fromName: "Priya at Halcyon", email: studioMail("priya"), isDefault: false },
  { id: "snd_events", fromName: "Creative Summit", email: studioMail("events"), isDefault: false },
];

const NUMBERS = [
  { sid: "PNdemo0001", number: "+15005550101", friendlyName: "Halcyon US", type: "long_code", capabilities: ["sms", "mms", "voice"], inbound: true },
  { sid: "PNdemo0002", number: "+15005550102", friendlyName: "Summit line", type: "long_code", capabilities: ["sms", "voice"], inbound: true },
  { sid: "PNdemo0003", number: "+18005550103", friendlyName: "Order updates", type: "toll_free", capabilities: ["sms"], inbound: false },
];

function connectionRows() {
  const connection = (channel, created, fields) =>
    record(CONNECTIONS[channel], daysAgo(created), {
      channel,
      external_id: null,
      status: "connected",
      config: {},
      connected_at: daysAgo(created),
      last_checked_at: hoursAgo(5),
      created_by: personId(5),
      updated_at: hoursAgo(5),
      ...fields,
    });
  const quiet = { enabled: true, start: "21:00", end: "08:00", timezone: "Europe/Lisbon" };
  return [
    connection("email", 120, {
      provider: "geiger_email",
      name: "Geiger Dash",
      display_handle: "geiger.studio",
      config: { apiHost: "geiger.studio" },
      health: { configured: true, lastError: null, checkedAt: hoursAgo(5) },
      metadata: { senders: SENDERS, settings: { defaultSender: "snd_studio", quietHours: { ...quiet, enabled: false }, frequencyCap: { enabled: true, max: 3, days: 7 } } },
    }),
    connection("sms", 96, {
      provider: "twilio",
      name: "Halcyon Studio",
      external_id: "ACdemo0000000000000000000000000000",
      display_handle: "Halcyon Studio",
      config: { accountType: "Full", numbers: NUMBERS },
      health: { accountStatus: "active", accountType: "Full", numbers: NUMBERS.length, lastError: null, checkedAt: hoursAgo(5) },
      metadata: { settings: { defaultSender: NUMBERS[0].number, quietHours: quiet, frequencyCap: { enabled: true, max: 2, days: 7 } } },
    }),
    connection("whatsapp", 88, {
      provider: "meta_cloud",
      name: "Halcyon Studio",
      external_id: "100000000000001",
      display_handle: "+1 500-555-0110",
      config: {
        wabaId: "100000000000002",
        wabaName: "Halcyon Studio",
        verifiedName: "Halcyon Studio",
        displayPhoneNumber: "+1 500-555-0110",
        hasAppSecret: true,
        webhookVerifyToken: "demo-verify-token",
      },
      health: { qualityRating: "GREEN", messagingLimitTier: "TIER_1K", webhook: { subscribed: true, subscribeError: null, verifiedAt: daysAgo(88), lastEventAt: hoursAgo(2) }, lastError: null, checkedAt: hoursAgo(5) },
      metadata: { settings: { quietHours: quiet, frequencyCap: { enabled: true, max: 2, days: 7 } } },
    }),
    connection("push", 74, {
      provider: "web_push",
      name: "Web push",
      display_handle: `mailto:${studioMail("hello")}`,
      config: { vapidPublicKey: "BDemoPublicKeyForThePlaygroundOnly", subject: `mailto:${studioMail("hello")}` },
      health: { lastError: null, checkedAt: hoursAgo(5) },
      metadata: { settings: { ttlSeconds: 86_400, urgency: "normal" } },
    }),
    connection("in_app", 60, {
      provider: "geiger_sdk",
      name: "In-app messages",
      display_handle: "",
      config: { requireIdentity: true },
      health: { lastError: null, checkedAt: hoursAgo(5) },
      metadata: { settings: { defaultExpiryDays: 30 } },
    }),
  ];
}

// The Telegram bot the community channels post through.
const telegramRow = () =>
  record(aid("connection", 8), daysAgo(70), {
    channel: "telegram",
    provider: "telegram_bot",
    name: "Halcyon bot",
    external_id: "7000000001",
    display_handle: "@halcyon_demo_bot",
    status: "connected",
    config: {},
    health: { lastError: null, checkedAt: hoursAgo(5) },
    connected_at: daysAgo(70),
    last_checked_at: hoursAgo(5),
    created_by: personId(5),
    updated_at: hoursAgo(5),
  });

const body = (text, samples = []) => ({ type: "BODY", text, ...(samples.length ? { example: { body_text: [samples] } } : {}) });

function templateRows() {
  const template = (n, created, fields) =>
    record(aid("message_template", n), daysAgo(created), {
      connection_id: CONNECTIONS.whatsapp,
      channel: "whatsapp",
      language: "en_US",
      status: "approved",
      rejection_reason: null,
      external_id: `demo_template_${n}`,
      quality_score: "GREEN",
      submitted_at: daysAgo(created),
      last_synced_at: hoursAgo(6),
      created_by: personId(11),
      updated_at: daysAgo(Math.max(0, created - 1)),
      ...fields,
    });
  return [
    template(1, 32, {
      name: "summit_pass_confirmed",
      category: "utility",
      components: [
        body("Hi {{1}}, your summit pass is confirmed. Doors open at {{2}} at the LX hall.", ["Marta", "9:00"]),
        { type: "FOOTER", text: "Halcyon Creative Summit" },
        { type: "BUTTONS", buttons: [{ type: "URL", text: "See the programme", url: "https://halcyon.example.com/summit/agenda" }] },
      ],
    }),
    template(2, 26, {
      name: "aero_order_shipped",
      category: "utility",
      components: [
        { type: "HEADER", format: "TEXT", text: "Your Aero is on its way" },
        body("Hi {{1}}, order {{2}} left the workshop today. It should reach you by {{3}}.", ["Hugo", "#1042", "Friday"]),
      ],
    }),
    template(3, 19, {
      name: "workshop_seats_open",
      category: "marketing",
      quality_score: "YELLOW",
      components: [
        body("Hi {{1}}, workshop sign-up opens on Monday at 9:00. Seats are small on purpose: twelve per room.", ["Carlos"]),
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Remind me" }, { type: "QUICK_REPLY", text: "No thanks" }] },
      ],
    }),
    template(4, 2, {
      name: "test_ride_reminder",
      category: "utility",
      status: "pending",
      quality_score: null,
      components: [body("Hi {{1}}, your test ride is tomorrow at {{2}}. Reply here if you need to move it.", ["Lukas", "11:30"])],
    }),
    template(5, 14, {
      name: "winter_weekend_offer",
      category: "marketing",
      status: "rejected",
      rejection_reason: "TAG_CONTENT_MISMATCH",
      quality_score: null,
      components: [body("Winter weekends at Solace start at two nights. Your booking code is {{1}}.", ["SOLACE10"])],
    }),
    template(6, 1, {
      name: "invoice_ready",
      category: "utility",
      status: "draft",
      external_id: null,
      quality_score: null,
      submitted_at: null,
      last_synced_at: null,
      components: [body("Hi {{1}}, the invoice for {{2}} is ready. Reply here with any question.", ["Lucía", "November"])],
    }),
  ];
}

const AGENTS = [
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0",
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36",
];

const PUSH_CONTACTS = [9, 12, 15, 17, 25, 26, 30, 31, 32, 39, 42];

function pushRows() {
  const rows = PUSH_CONTACTS.map((c, i) => {
    const created = 60 - i * 4;
    const status = c === 25 ? "unsubscribed" : c === 39 ? "expired" : "active";
    return record(aid("push_subscription", i + 1), daysAgo(created), {
      connection_id: CONNECTIONS.push,
      contact_id: aid("contact", c),
      anonymous_id: null,
      platform: "web",
      endpoint: `https://push.example.com/send/demo-${i + 1}`,
      keys: {},
      user_agent: AGENTS[i % AGENTS.length],
      status,
      last_seen_at: hoursAgo(between(c * 19, 4, 200)),
      last_sent_at: created > 9 && status !== "unsubscribed" ? daysAgo(9) : null,
      updated_at: daysAgo(Math.min(created, 9)),
    });
  });
  // Visitors who said yes before leaving a name.
  for (let i = 0; i < 5; i += 1) {
    rows.push(
      record(aid("push_subscription", 12 + i), daysAgo(3 + i * 5), {
        connection_id: CONNECTIONS.push,
        contact_id: null,
        anonymous_id: `anon_push_${i + 1}`,
        platform: "web",
        endpoint: `https://push.example.com/send/demo-${12 + i}`,
        keys: {},
        user_agent: AGENTS[(i + 1) % AGENTS.length],
        status: "active",
        last_seen_at: hoursAgo(6 + i * 11),
        last_sent_at: null,
      }),
    );
  }
  return rows;
}

// [contact n, days ago, format, title, body, button, outcome]
const IN_APP = [
  [4, 1, "banner", "Your Aero proofs are ready", "Three options for the head badge. Pick one by Thursday.", ["See the proofs", "https://halcyon.example.com/work/kestrel-aero"], "clicked"],
  [2, 2, "inbox", "Café signage: round two", "We moved the opening hours up and made them bigger.", ["Open the file", "https://halcyon.example.com/work/atlas-cafes"], "read"],
  [5, 3, "inbox", "Winter shoot dates", "The crew is free on the 12th or the 19th.", null, "read"],
  [9, 5, "modal", "Your summit seat is saved", "Bring this message or your name. Either works.", ["See the programme", "https://halcyon.example.com/summit/agenda"], "clicked"],
  [10, 5, "modal", "Speaker pack", "Slides are due a week before. The room is 16:9.", ["Get the pack", "https://halcyon.example.com/summit/speakers"], "unread"],
  [30, 6, "banner", "Test rides just opened", "Sixty slots this month.", ["Pick a slot", "https://kestrelbikes.example.com/aero/test-ride"], "dismissed"],
  [32, 6, "banner", "Test rides just opened", "Sixty slots this month.", ["Pick a slot", "https://kestrelbikes.example.com/aero/test-ride"], "clicked"],
  [38, 6, "banner", "Test rides just opened", "Sixty slots this month.", ["Pick a slot", "https://kestrelbikes.example.com/aero/test-ride"], "unread"],
  [26, 12, "inbox", "Workshop sign-up opens Monday", "Twelve people per room. Yours is held until noon.", null, "read"],
  [34, 40, "inbox", "Autumn rates for partners", "Two nights, late check-out.", null, "expired"],
];

export function channelsSeed({ contacts = [], campaigns = [] } = {}) {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const who = (n) => byId.get(aid("contact", n)) || { id: aid("contact", n), email: null, phone: null };
  const sentAt = (n, days) => Date.parse(campaigns.find((c) => c.id === aid("campaign", n))?.sent_at || daysAgo(days));

  const deliveries = [];
  const events = [];
  const deliver = (n, at, fields) => deliveries.push(deliveryRow(n, iso(at), { created_by: PLAYGROUND_PERSON.id, ...fields })) && deliveries[deliveries.length - 1];
  const event = (at, fields) => events.push(eventRow(6001 + events.length, iso(at), fields));

  // Push campaign (14): one line per subscribed contact.
  const pushStart = sentAt(14, 9);
  PUSH_CONTACTS.filter((c) => c !== 25).forEach((c, i) => {
    const at = pushStart + i * 1500;
    const expired = c === 39;
    const clicked = !expired && noise(c * 71) < 0.45;
    const clickedAt = at + between(c * 73, 2, 240) * MINUTE;
    const row = deliver(10001 + i, at, {
      channel: "push",
      status: expired ? "failed" : clicked ? "clicked" : "delivered",
      contact_id: who(c).id,
      to_address: who(c).id,
      source_id: aid("campaign", 14),
      campaign_id: aid("campaign", 14),
      subject: "Test rides just opened",
      provider: "web_push",
      connection_id: CONNECTIONS.push,
      error: expired ? "This browser no longer accepts notifications." : null,
      sent_at: expired ? null : iso(at),
      delivered_at: expired ? null : iso(at + 9000),
      clicked_at: clicked ? iso(clickedAt) : null,
      click_count: clicked ? 1 : 0,
      idempotency_key: `campaign:${aid("campaign", 14)}:${who(c).id}`,
    });
    if (clicked) event(clickedAt, { name: "push.clicked", contact_id: who(c).id, delivery_id: row.id, campaign_id: row.campaign_id });
  });

  // Text campaign (15): opted-in numbers, two replies and one number that no longer exists.
  const smsStart = sentAt(15, 15);
  [11, 16, 18, 30, 32, 34, 38, 40, 43].forEach((c, i) => {
    const at = smsStart + i * 1200;
    const failed = c === 40;
    const replied = c === 18 || c === 38;
    const clicked = !failed && noise(c * 77) < 0.5;
    const row = deliver(10101 + i, at, {
      channel: "sms",
      status: failed ? "failed" : replied ? "replied" : clicked ? "clicked" : "delivered",
      contact_id: who(c).id,
      to_address: who(c).phone,
      source_id: aid("campaign", 15),
      campaign_id: aid("campaign", 15),
      provider: "twilio",
      provider_id: `SMdemo${10101 + i}`,
      connection_id: CONNECTIONS.sms,
      error: failed ? "This number can't receive text messages." : null,
      cost: failed ? 0 : 0.0079,
      sent_at: failed ? null : iso(at),
      delivered_at: failed ? null : iso(at + 5000),
      clicked_at: clicked ? iso(at + between(c * 79, 3, 300) * MINUTE) : null,
      click_count: clicked ? 1 : 0,
      idempotency_key: `campaign:${aid("campaign", 15)}:${who(c).id}`,
    });
    event(at + 5000, { name: failed ? "sms.failed" : "sms.delivered", source: "system", contact_id: who(c).id, delivery_id: row.id, campaign_id: row.campaign_id });
    if (replied) event(at + 4 * HOUR, { name: "sms.received", source: "system", contact_id: who(c).id, properties: { from: who(c).phone, to: NUMBERS[0].number } });
  });

  // WhatsApp campaign (16): the approved summit template.
  const waStart = sentAt(16, 21);
  [2, 5, 11, 18, 23, 30, 34, 43].forEach((c, i) => {
    const at = waStart + i * 1300;
    const read = noise(c * 83) < 0.8;
    deliver(10201 + i, at, {
      channel: "whatsapp",
      status: read ? "read" : "delivered",
      contact_id: who(c).id,
      to_address: who(c).phone,
      source_id: aid("campaign", 16),
      campaign_id: aid("campaign", 16),
      provider: "meta_cloud",
      provider_id: `wamid.demo${10201 + i}`,
      connection_id: CONNECTIONS.whatsapp,
      delivered_at: iso(at + 4000),
      opened_at: read ? iso(at + between(c * 89, 4, 500) * MINUTE) : null,
      open_count: read ? 1 : 0,
      idempotency_key: `campaign:${aid("campaign", 16)}:${who(c).id}`,
    });
  });

  // Tests somebody on the team sent while setting the senders and numbers up.
  const test = (n, hours, fields) => deliver(n, LATEST - hours * HOUR, { source_type: "test", ...fields });
  test(11901, 30, { to_address: PLAYGROUND_PERSON.email, subject: "Test from Halcyon Studio", metadata: { senderId: "snd_studio" }, provider_id: "re_demo_11901" });
  test(11902, 54, { to_address: studioMail("priya"), subject: "Test from Priya at Halcyon", metadata: { senderId: "snd_priya" }, provider_id: "re_demo_11902" });
  test(11903, 80, { channel: "sms", status: "delivered", to_address: "+17185550110", provider: "twilio", provider_id: "SMdemo11903", connection_id: CONNECTIONS.sms, cost: 0.0079 });

  // In-app messages, each with its own line in the log.
  const inApp = IN_APP.map(([c, days, format, title, text, button, outcome], i) => {
    const at = Date.parse(daysAgo(days));
    const seen = outcome === "read" || outcome === "clicked" || outcome === "dismissed";
    const seenAt = iso(at + between(c * 97, 8, 300) * MINUTE);
    const row = deliver(11001 + i, at, {
      channel: "in_app",
      status: outcome === "clicked" ? "clicked" : seen ? "read" : "sent",
      contact_id: who(c).id,
      to_address: who(c).id,
      source_type: "manual",
      subject: title,
      provider: "geiger_sdk",
      connection_id: CONNECTIONS.in_app,
      opened_at: seen ? seenAt : null,
      clicked_at: outcome === "clicked" ? seenAt : null,
      click_count: outcome === "clicked" ? 1 : 0,
    });
    return record(aid("in_app_message", i + 1), iso(at), {
      contact_id: who(c).id,
      delivery_id: row.id,
      campaign_id: null,
      source_type: "manual",
      source_id: null,
      format,
      title,
      body: text,
      cta: button ? { label: button[0], url: button[1] } : {},
      status: outcome === "clicked" ? "read" : outcome,
      expires_at: outcome === "expired" ? daysAgo(10) : daysFromNow(30 - days),
      read_at: outcome === "read" || outcome === "clicked" ? seenAt : null,
      clicked_at: outcome === "clicked" ? seenAt : null,
      dismissed_at: outcome === "dismissed" ? seenAt : null,
      created_by: PLAYGROUND_PERSON.id,
      updated_at: seen ? seenAt : iso(at),
    });
  });

  return {
    channel_connections: [...connectionRows(), telegramRow()],
    message_templates: templateRows(),
    push_subscriptions: pushRows(),
    in_app_messages: inApp,
    deliveries,
    tracked_events: events,
  };
}
