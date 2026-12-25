// Inbox seed: open, waiting, snoozed and finished conversations over email, text, WhatsApp and the website
// chat, with saved replies, assignment rules, response targets and the two chat widgets.

import { person, personId } from "./people.js";
import { daysAgo, daysFromNow, hoursAgo, minutesAgo, record, seedIds } from "./helpers.js";
import { CONNECTIONS } from "./channels.js";

const aid = seedIds({ saved_reply: 605, assignment_rule: 606, sla_policy: 607, chat_widget: 608 });

const MINUTE = 60_000;
const HOUR = 60;
const DAY = 24 * HOUR;
const KIND = { email: "email", sms: "sms", whatsapp: "dm", chat: "chat" };

const WEEK = (start, end) =>
  Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, { open: day !== "sat" && day !== "sun", start, end }]));
const OFFICE = { enabled: true, timezone: "Europe/Lisbon", days: WEEK("09:00", "18:00") };

const chat = (widget, page, visitor) => ({
  widgetId: aid("chat_widget", widget),
  widgetPublicId: WIDGET_KEYS[widget],
  visitor: { name: null, email: null, referrer: null, locale: "en-GB", timezone: "Europe/London", visitorId: null, location: null, browser: "Chrome", os: "macOS", device: "Desktop", page: `https://${page}`, ...visitor },
});
const WIDGET_KEYS = { 1: "cw_demo_halcyon", 2: "cw_demo_kestrel" };

// who: contact n or null. log: [who wrote it, minutes ago, text, extras]; "them", a person n, "note:n" or "system".
const THREADS = [
  {
    channel: "email", who: 14, title: "Re: Kestrel Aero pre-orders are open", status: "open", priority: "high", assignee: 1, unread: 1, tags: ["kestrel-aero"],
    log: [
      ["them", 52, "Olá,\n\nDo you ship the Aero to Brazil? I'm happy to pay the duties myself. I'd like the 56 in Tide.\n\nRafael"],
      ["system", 51, "Assigned to Alex by the rule Kestrel questions"],
    ],
  },
  {
    channel: "email", who: 8, title: "Annual report: two small changes", status: "open", priority: "normal", assignee: 2, unread: 0, tags: ["client"],
    log: [
      ["them", 26 * HOUR, "Hi both,\n\nTwo changes from legal: the footnote on page 14 and the photo credit on the cover. Everything else is approved.\n\nDaniel"],
      [2, 25 * HOUR, "Thanks Daniel. Both are in, and the new PDF is in your folder. Shall we book the printer for Thursday?"],
      ["them", 5 * HOUR, "Thursday works. Please copy Ana in on the delivery address."],
      ["note:2", 4 * HOUR, "Waiting on the printer to confirm the slot before I answer."],
    ],
  },
  {
    channel: "email", who: 35, title: "Photos from the Aero launch", status: "pending", priority: "normal", assignee: 11, unread: 0, tags: ["press"],
    log: [
      ["them", 4 * DAY, "Hello,\n\nWe're running a short piece on the Aero launch. Could we have three landscape photos and a line about the frame?\n\nMegan"],
      [11, 4 * DAY - 90, "Hi Megan,\n\nHere are five to choose from. The line: \"Drawn in one weekend, tested for a year.\"\n\nWhen does it run?"],
    ],
  },
  {
    channel: "email", who: 28, title: "Invoice address", status: "resolved", priority: "low", assignee: 2, unread: 0, tags: [],
    log: [
      ["them", 6 * DAY, "Could you change the invoice address to the Amsterdam office?"],
      [2, 6 * DAY - 35, "Done. The next invoice uses it, and I've sent the November one again."],
      ["them", 6 * DAY - 60, "Perfect, thank you."],
      ["system", 6 * DAY - 64, "Marked as resolved", { event: "resolved" }],
    ],
  },
  {
    channel: "email", who: 24, title: "Question about the brand sprint", status: "snoozed", priority: "normal", assignee: 10, unread: 0, tags: ["prospect"], snoozed: 2,
    log: [
      ["them", 2 * DAY, "Our board meets on Friday. Can I come back to you after that with a yes or a no?"],
      [10, 2 * DAY - 20, "Of course. The price holds until the end of the month."],
    ],
  },
  {
    channel: "sms", who: 18, title: "", status: "open", priority: "normal", assignee: 5, unread: 2, tags: ["kestrel-aero"],
    log: [
      [5, 3 * HOUR, "Hi Mateo, your Aero is built. Do you want it delivered or will you pick it up?"],
      ["them", 95, "Pick up please"],
      ["them", 94, "Is Saturday ok?"],
    ],
  },
  {
    channel: "sms", who: 38, title: "", status: "pending", priority: "normal", assignee: 5, unread: 0, tags: ["kestrel-aero"],
    log: [
      ["them", 1 * DAY, "Can I change my test ride to the afternoon?"],
      [5, 1 * DAY - 12, "Sure. 15:00 or 16:30?"],
    ],
  },
  {
    channel: "sms", who: 45, title: "", status: "open", priority: "normal", assignee: null, unread: 1, tags: [],
    log: [["them", 18, "AERO"], ["system", 18, "Added to Kestrel Aero waitlist"]],
  },
  {
    channel: "sms", who: 27, title: "", status: "resolved", priority: "low", assignee: null, unread: 0, tags: [],
    log: [["them", 12 * DAY, "STOP"], ["bot", 12 * DAY, "You're unsubscribed and won't get more messages from us. Reply START to resubscribe."]],
  },
  {
    channel: "whatsapp", who: 5, title: "Lucía Ferrer", status: "open", priority: "urgent", assignee: 6, unread: 1, tags: ["client", "vip"],
    log: [
      ["them", 5 * HOUR, "Hola! The winter photos look great. Can we lose the one with the red towels?"],
      [6, 5 * HOUR - 6, "Of course. I'll swap it for the terrace one and send the set again today."],
      ["them", 34, "Also, the rate on slide 4 is last year's. It should be 189."],
    ],
  },
  {
    channel: "whatsapp", who: 47, title: "Mia Schulz", status: "open", priority: "normal", assignee: null, unread: 1, tags: [],
    log: [["them", 12, "Hi, is the Aero in the Berlin shop yet? I'd like to sit on one before I order."]],
  },
  {
    channel: "whatsapp", who: 43, title: "Beatriz Santos", status: "pending", priority: "normal", assignee: 11, unread: 0, tags: ["summit"],
    log: [
      ["them", 9 * HOUR, "Boa tarde! We have space for 40 more in the side room if you need it."],
      [11, 8 * HOUR, "That helps a lot, Beatriz. I'll know the numbers tomorrow at noon."],
    ],
  },
  {
    channel: "whatsapp", who: 30, title: "Tomás Ribeiro", status: "resolved", priority: "normal", assignee: 5, unread: 0, tags: ["kestrel-aero"],
    log: [
      ["them", 3 * DAY, "The courier says he can't find the street."],
      [5, 3 * DAY - 9, "Sorry about that. I've called him with your number, he's five minutes away."],
      ["them", 3 * DAY - 31, "He's here. Thank you!!"],
      ["system", 3 * DAY - 35, "Marked as resolved", { event: "resolved" }],
    ],
  },
  {
    channel: "chat", who: null, title: "Website visitor", status: "open", priority: "normal", assignee: null, unread: 1, tags: [],
    meta: () => chat(1, "halcyon.example.com/work/atlas-rebrand", { visitorId: "anon_chat_1", location: "Porto, Portugal", timezone: "Europe/Lisbon", locale: "pt-PT" }),
    log: [["them", 6, "Hello! Do you also design menus, or only packaging?"]],
  },
  {
    channel: "chat", who: 23, title: "Rui Fonseca", status: "open", priority: "normal", assignee: 3, unread: 0, tags: ["prospect"],
    meta: () => chat(1, "halcyon.example.com/contact", { name: "Rui Fonseca", email: "rui@harborvine.example.com", location: "Porto, Portugal", timezone: "Europe/Lisbon" }),
    log: [
      ["them", 74, "Hi, I'm looking at the menu and identity quote. Does the price include the signs outside?"],
      [3, 70, "Hi Rui! It covers the design of the signs. Making them is separate, usually around 900 euros."],
      ["them", 66, "Good. Could you add that to the quote so I see it in one place?"],
      [3, 61, "Doing it now. You'll have it by five."],
    ],
  },
  {
    channel: "chat", who: 32, title: "Lukas Meyer", status: "resolved", priority: "normal", assignee: 5, unread: 0, tags: ["kestrel-aero"],
    meta: () => chat(2, "kestrelbikes.example.com/aero/specs", { name: "Lukas Meyer", email: "lukas.meyer@velotech.example.com", location: "Berlin, Germany", timezone: "Europe/Berlin", locale: "de-DE" }),
    log: [
      ["them", 5 * DAY, "What's the widest tyre that fits?"],
      [5, 5 * DAY - 2, "34 mm at the back, 35 at the front. With mudguards, 30."],
      ["them", 5 * DAY - 4, "That's all I needed. Thanks!"],
      ["system", 5 * DAY - 9, "Marked as resolved", { event: "resolved" }],
    ],
  },
  {
    channel: "chat", who: 31, title: "Aisha Rahman", status: "resolved", priority: "normal", assignee: 10, unread: 0, tags: [],
    meta: () => chat(1, "halcyon.example.com/services/campaigns", { name: "Aisha Rahman", email: "aisha.rahman@hollis-care.example.com", location: "New York, United States", timezone: "America/New_York", locale: "en-US" }),
    log: [
      ["them", 9 * DAY, "Do you take on healthcare clients?"],
      [10, 9 * DAY - 7, "We do. Lumen Health is the one to look at. Shall I send you the case study?"],
      ["them", 9 * DAY - 11, "Yes please"],
      ["system", 9 * DAY - 15, "Marked as resolved", { event: "resolved" }],
    ],
  },
];

const POLICY = { email: 1, sms: 2, whatsapp: 2, chat: 3 };
const FIRST_RESPONSE = { 1: 240, 2: 60, 3: 15 };

function threadRows(contacts) {
  const conversations = [];
  const messages = [];
  const byId = new Map(contacts.map((c) => [c.id, c]));

  THREADS.forEach((t, i) => {
    const id = aid("conversation", i + 1);
    const contactId = t.who ? aid("contact", t.who) : null;
    const contact = byId.get(contactId);
    const at = (minutes) => minutesAgo(minutes);
    const talk = t.log.filter(([who]) => who !== "system" && !String(who).startsWith("note:"));
    const inbound = talk.filter(([who]) => who === "them");
    const answered = talk.find(([who]) => who !== "them");
    const resolved = t.status === "resolved" ? t.log[t.log.length - 1][1] : null;
    const started = t.log[0][1];
    const lastInbound = inbound[inbound.length - 1]?.[1];
    const policy = POLICY[t.channel];

    t.log.forEach(([who, minutes, body, extra]) => {
      const note = String(who).startsWith("note:");
      const agent = typeof who === "number" ? who : note ? Number(who.slice(5)) : null;
      const outbound = typeof who === "number" || who === "bot";
      messages.push(
        record(aid("conversation_message", messages.length + 1), at(minutes), {
          conversation_id: id,
          direction: note || who === "system" ? "note" : outbound ? "outbound" : "inbound",
          sender_type: who === "them" ? "contact" : who === "bot" ? "bot" : who === "system" ? "system" : "agent",
          sender_id: agent ? personId(agent) : null,
          body,
          attachments: [],
          external_id: null,
          status: who === "them" ? "received" : note || who === "system" ? "sent" : t.channel === "whatsapp" ? "read" : "delivered",
          delivery_id: null,
          error: null,
          sent_at: at(minutes),
          metadata: { ...(agent && !note ? { senderName: person(agent).name } : {}), ...extra },
        }),
      );
    });

    conversations.push(
      record(id, at(started), {
        channel: t.channel,
        connection_id: CONNECTIONS[t.channel] || null,
        contact_id: contactId,
        kind: KIND[t.channel],
        external_thread_id: t.channel === "sms" || t.channel === "whatsapp" ? contact?.phone || null : null,
        title: t.title,
        status: t.status,
        priority: t.priority,
        assignee_id: t.assignee ? personId(t.assignee) : null,
        handled_by: "human",
        unread_count: t.unread,
        tags: t.tags,
        last_message_at: at(talk[talk.length - 1][1]),
        last_inbound_at: lastInbound == null ? null : at(lastInbound),
        window_expires_at: t.channel === "whatsapp" ? new Date(Date.now() - lastInbound * MINUTE + DAY * MINUTE).toISOString() : null,
        sla_due_at: !answered && t.status === "open" ? new Date(Date.now() + (FIRST_RESPONSE[policy] - started) * MINUTE).toISOString() : null,
        snoozed_until: t.snoozed ? daysFromNow(t.snoozed) : null,
        first_response_at: answered ? at(answered[1]) : null,
        resolved_at: resolved == null ? null : at(resolved),
        resolution_due_at: null,
        sla_policy_id: aid("sla_policy", policy),
        updated_at: at(t.log[t.log.length - 1][1]),
        metadata: t.meta ? t.meta() : {},
      }),
    );
  });
  return { conversations, messages };
}

const REPLIES = [
  ["Thanks, looking into it", "Hi {{first_name|there}}, thanks for writing. I'm looking into this and will answer before the end of the day.", [], "looking", "General", 34, 1],
  ["Shipping times", "Orders leave the workshop within two working days. Inside Europe they arrive two to four days after that.", ["email", "chat", "whatsapp"], "shipping", "Orders", 21, 1],
  ["Aero sizing", "The Aero comes in 52, 54, 56 and 58. Between two sizes? Take the smaller one, the reach is generous.", ["chat", "whatsapp", "sms"], "sizing", "Kestrel", 17, 2],
  ["Summit tickets", "Tickets include both days and lunch. Your pass arrives by email a few minutes after you order.", [], "summit", "Events", 12, 3],
  ["Refund started", "I've started the refund. It shows up on your card within five working days.", ["email", "chat"], "refund", "Orders", 6, 8],
];

const RULES = [
  ["Kestrel questions", "round_robin", [1, 5], ["email", "sms", "whatsapp"], { match: "any", conditions: [{ id: "r1", field: "message", operator: "contains", value: "aero" }, { id: "r2", field: "tag", operator: "has", value: "kestrel-aero" }] }, 8, 31],
  ["VIP clients", "manual", [6], [], { match: "all", conditions: [{ id: "r3", field: "tag", operator: "has", value: "vip" }] }, null, 9],
  ["Everything else", "least_busy", [2, 3, 10, 11], [], { match: "all", conditions: [] }, 12, 58],
];

export function inboxSeed({ contacts = [] } = {}) {
  const { conversations, messages } = threadRows(contacts);
  return {
    conversations,
    conversation_messages: messages,
    saved_replies: REPLIES.map(([title, body, channels, shortcut, category, used, last], i) =>
      record(aid("saved_reply", i + 1), daysAgo(60 - i * 6), { title, body, channels, shortcut, category, usage_count: used, last_used_at: daysAgo(last), created_by: personId(2 + i), updated_at: daysAgo(last) }),
    ),
    assignment_rules: RULES.map(([name, strategy, members, channels, conditions, cap, count], i) =>
      record(aid("assignment_rule", i + 1), daysAgo(55), {
        name,
        strategy,
        members: members.map(personId),
        channels,
        conditions,
        position: i,
        active: true,
        max_open_per_member: cap,
        next_index: 0,
        assigned_count: count,
        last_assigned_at: hoursAgo(1 + i * 5),
        created_by: personId(2),
        updated_at: daysAgo(12),
      }),
    ),
    sla_policies: [
      ["Email", FIRST_RESPONSE[1], 2880, ["email"]],
      ["Text and WhatsApp", FIRST_RESPONSE[2], 1440, ["sms", "whatsapp"]],
      ["Website chat", FIRST_RESPONSE[3], null, ["chat"]],
    ].map(([name, first, resolution, channels], i) =>
      record(aid("sla_policy", i + 1), daysAgo(55), {
        name,
        first_response_minutes: first,
        resolution_minutes: resolution,
        business_hours: OFFICE,
        channels,
        priorities: [],
        position: i,
        active: true,
        created_by: personId(2),
        updated_at: daysAgo(20),
      }),
    ),
    chat_widgets: [
      record(aid("chat_widget", 1), daysAgo(62), {
        public_id: WIDGET_KEYS[1],
        name: "Halcyon website",
        status: "active",
        appearance: { position: "bottom-right", color: "#E8613C", title: "Talk to the studio", launcherLabel: "Chat" },
        greeting: "Hi! Ask us anything about the work.",
        require_email: false,
        offline: { mode: "email_capture", message: "We're out until nine. Leave your email and we'll write back." },
        business_hours: OFFICE,
        allowed_domains: ["halcyon.example.com"],
        assignment_rule_id: aid("assignment_rule", 3),
        created_by: personId(5),
        updated_at: daysAgo(15),
      }),
      record(aid("chat_widget", 2), daysAgo(38), {
        public_id: WIDGET_KEYS[2],
        name: "Kestrel shop",
        status: "active",
        appearance: { position: "bottom-right", color: "#1F6F5C", title: "Questions about the Aero?", launcherLabel: "Ask" },
        greeting: "Sizing, colours, test rides. Go ahead.",
        require_email: true,
        offline: { mode: "message", message: "The shop is closed. We answer from nine in the morning." },
        business_hours: OFFICE,
        allowed_domains: ["kestrelbikes.example.com", "shop.kestrelbikes.example.com"],
        assignment_rule_id: aid("assignment_rule", 1),
        created_by: personId(5),
        updated_at: daysAgo(9),
      }),
    ],
  };
}
