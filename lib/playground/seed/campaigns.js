// Campaigns: the eight newsletters already sent (n=1..8, matching seed/deliveries.js), four text and push
// sends (n=14..17, matching seed/channels.js), one paused send and the drafts, reviews and schedules around
// them, plus saved templates, reusable blocks and the approval policy with its history.
// Metrics are filled in by ../db.js from the seeded deliveries and events.

import { DEFAULT_SETTINGS } from "../../email/blocks.js";
import { campaignFingerprint } from "../../campaigns/fingerprint.js";
import { PROJECT_ID, dateOnly, daysAgo, daysFromNow, hoursAgo, minutesAgo, seedIds } from "./helpers.js";
import { demoImage } from "./images.js";
import { personId } from "./people.js";

// Campaign content code block 600-699 (campaign itself is a core kind).
const aid = seedIds({ email_template: 600, content_block: 601, approval_policy: 602, approval_request: 603, message_template: 611 });

const SITE = "https://halcyon.example.com";
const NEWSLETTER = { listIds: [aid("list", 1), aid("list", 2)], segmentIds: [], excludeListIds: [], excludeSegmentIds: [] };
const audience = (patch) => ({ listIds: [], segmentIds: [], excludeListIds: [], excludeSegmentIds: [], ...patch });

// Block shorthands; ids only need to be unique inside one document.
const h = (text, level = 1, extra = {}) => ["heading", { text, level, align: "left", color: "", padding: 12, ...extra }];
const p = (text, extra = {}) => ["text", { text, align: "left", fontSize: 16, color: "", padding: 8, ...extra }];
const img = (palette, seed, alt, extra = {}) => ["image", { src: demoImage(palette, seed, 1120, 560), darkSrc: "", alt, href: "", width: 0, align: "center", radius: 8, padding: 12, ...extra }];
const btn = (label, href, extra = {}) => ["button", { label, href, align: "left", color: "", textColor: "", radius: 6, fullWidth: false, padding: 12, ...extra }];
const rule = () => ["divider", { color: "", thickness: 1, padding: 16 }];
const social = () => ["social", { align: "center", useBrand: true, links: [], padding: 16 }];
const cols = (...columns) => ["columns", { count: columns.length, gap: 16, padding: 12, columns }];
const product = (name, description, price, href, palette, seed) => [
  "product",
  { imageUrl: demoImage(palette, seed, 640, 480), name, description, price, compareAtPrice: "", currency: "USD", href, buttonLabel: "See it", layout: "side", padding: 12 },
];
// Shows a block only to the people the rule matches.
const only = (block, visibleIf) => [block[0], block[1], visibleIf];

export { btn, h, p, rule };

export function doc(prefix, blocks, settings = {}) {
  let n = 0;
  const make = ([type, props, visibleIf]) => {
    n += 1;
    const block = { id: `${prefix}_${n}`, type, props: { ...props } };
    if (type === "columns") block.props.columns = props.columns.map((column) => ({ blocks: column.map(make) }));
    if (visibleIf) block.visibleIf = visibleIf;
    return block;
  };
  return { version: 1, blocks: blocks.map(make), settings: { ...DEFAULT_SETTINGS, ...settings } };
}

const CONTENT = {
  1: () => [
    h("What we learned shipping Atlas"),
    p("Hi {{first_name|there}},\n\nAtlas Coffee Roasters went live with its new identity last week. Fourteen bags, three grinders and one very patient print shop later, here is what we would do again."),
    img("atlas", 1, "Atlas Coffee packaging on a shelf"),
    h("The packaging system", 2),
    p("One grid, six origins, no exceptions. The barista can tell a Huila from a Yirgacheffe at arm's length."),
    btn("Read the case study", `${SITE}/work/atlas-rebrand`),
    rule(),
    cols([h("From the journal", 3), p(`How we test packaging before print. [Read it](${SITE}/journal/packaging-systems)`, { fontSize: 15 })], [h("Work with us", 3), p(`Two project slots are open for spring. [Say hello](${SITE}/contact)`, { fontSize: 15 })]),
    social(),
  ],
  2: () => [
    img("kestrel", 2, "The Kestrel Aero on a coast road at dawn"),
    h("The Kestrel Aero film is live"),
    p("Three mornings, one bike and more fog than we planned for. The film is ninety seconds long and there isn't a voice-over in it."),
    btn("Watch the film", `${SITE}/work/kestrel-aero`),
    rule(),
    p(`Curious how we lit a moving bike without a road closure? [Behind the film](${SITE}/journal/behind-the-film)`),
    social(),
  ],
  3: () => [
    img("summit", 3, "Evening light over the summit venue"),
    h("Your seat at the Creative Summit"),
    p("**Two days in Lisbon** with twelve speakers, six workshops and one long lunch.\n\nEarly-bird tickets are open to newsletter readers first."),
    btn("Save your seat", `${SITE}/summit/register`),
    cols([h("Speakers", 3), p(`[See who's talking](${SITE}/summit/speakers)`, { fontSize: 15 })], [h("The venue", 3), p(`[How to get there](${SITE}/summit/venue)`, { fontSize: 15 })]),
    only(p("As a client you have a reserved seat. Reply to this email and we'll confirm it."), { field: "tags", operator: "has_tag", value: "client" }),
  ],
  4: () => [
    img("solace", 4, "A quiet pool at a Solace hotel"),
    h("Solace Summer, page by page"),
    p("Twelve hotels, one season, a single colour story. The lookbook is the piece we are proudest of this year."),
    btn("Open the lookbook", "https://solacehotels.example.com/summer"),
    p(`Prefer the process? [Here is how it came together](${SITE}/work/solace-summer).`),
  ],
  5: () => [
    h("Five campaign ideas for the quarter ahead"),
    p("Hi {{first_name|there}},\n\nEvery one of these fits a team of two and a small budget."),
    p("**1.** The answer to your most asked question\n**2.** A thank-you with no offer in it\n**3.** Behind the scenes of one decision\n**4.** A customer's words, unedited\n**5.** What you decided not to build"),
    btn("Read all five", `${SITE}/journal/q4-campaign-ideas`),
    only(p("You lead a team, so there is a printable planner in there as well."), { field: "attributes.seniority", operator: "in", value: "Director, VP, C-level" }),
    social(),
  ],
  6: () => [
    img("atlas", 6, "Morning at the new Atlas café"),
    h("The new Atlas café experience"),
    p("Warm light, one long bar and a menu you can read from the door. The first café opened on a rainy Tuesday and filled up by nine."),
    btn("Find a café", "https://atlascoffee.example.com/cafes"),
    rule(),
    p(`We wrote up the whole project. [See the work](${SITE}/work/atlas-cafes)`),
  ],
  7: () => [
    img("kestrel", 7, "Kestrel Aero, side view"),
    h("Kestrel Aero pre-orders are open"),
    p("Hi {{first_name|there}},\n\nThe first five hundred frames are numbered. Your deposit is refundable until the bike ships."),
    btn("Pre-order the Aero", "https://kestrelbikes.example.com/aero/preorder"),
    product("Kestrel Aero", "21 kg, 120 km range, belt drive.", "3,290", "https://kestrelbikes.example.com/aero/specs", "kestrel", 8),
    only(p("You're on the waitlist, so your order opens a day before everyone else's."), { field: "tags", operator: "has_tag", value: "kestrel-aero" }),
  ],
  8: () => [
    h("Early-bird pricing ends Friday"),
    p("Hi {{first_name|there}},\n\nAfter Friday the two-day pass goes to its full price. The agenda is final, so you can see what you'd be coming for."),
    btn("Get the early-bird price", `${SITE}/summit/register`),
    p(`[Read the agenda](${SITE}/summit/agenda) · [Questions people ask](${SITE}/summit/faq)`, { fontSize: 15 }),
  ],
  9: () => [
    img("atlas", 9, "The Alfama café the evening before opening"),
    h("Come to the Alfama opening"),
    p("**When:** Saturday, 10:00\n**Where:** Atlas Coffee, Alfama\n\nThe first hundred coffees are on us, and the roastery team will be behind the bar."),
    btn("Save my place", "https://atlascoffee.example.com/cafes"),
  ],
  10: () => [
    img("kestrel", 10, "Three riders on the test route"),
    h("The first test-ride weekend"),
    p("Hi {{first_name|there}},\n\nSixty slots in Amsterdam, forty minutes each. Bring a helmet if you have one; we have spares."),
    btn("Book a test ride", "https://kestrelbikes.example.com/aero/test-ride"),
  ],
  11: () => [h("Atlas has a new look"), p("Same beans, new bags. Here is what changes on the shelf and what stays the same."), btn("See the new range", "https://atlascoffee.example.com/shop")],
  12: () => [
    img("northwind", 12, "A ridge above the tree line"),
    h("Trail notes: gear for wet weather"),
    p("What the Northwind team wore on four rainy days in the hills, and what they left in the car."),
    btn("Read the trail notes", "https://northwind-outdoor.example.com/trail-notes"),
  ],
  13: () => [
    img("solace", 13, "Winter light in a Solace lobby"),
    h("Winter weekends at Solace"),
    p("Two nights, breakfast and a late check-out, at five of the quieter hotels."),
    btn("See the weekends", "https://solacehotels.example.com/winter"),
  ],
  19: () => [img("orbit", 19, "Orbit headphones on a dark desk"), h("A listening guide for long evenings"), p("Six records the Orbit team tests every pair with, and what to listen for in each."), btn("Open the guide", "https://orbitaudio.example.com/listening-guide")],
};

// Rows -------------------------------------------------------------------------------------------------

const row = (kind, n, created, fields) => ({
  id: aid(kind, n),
  project_id: PROJECT_ID,
  metadata: {},
  created_by: personId(1),
  created_at: daysAgo(created),
  updated_at: daysAgo(Math.max(0, created - 1)),
  deleted_at: null,
  ...fields,
});

const sentAgo = (n) => 4 + (8 - n) * 6;
const SENT_HOUR = [10, 9, 14, 11, 10, 15, 9, 12];

// n, name, subject, preheader, created by, template n, tags, extra columns.
const SENT = [
  [1, "Halcyon notes: Atlas case study", "Halcyon notes: what we learned shipping Atlas", "One grid, six origins, no exceptions.", 10, 1, ["newsletter", "atlas"]],
  [2, "Kestrel Aero brand film", "The Kestrel Aero brand film is live", "Ninety seconds, three mornings, a lot of fog.", 10, 2, ["kestrel-aero"]],
  [3, "Summit invitation", "Your seat at the Halcyon Creative Summit", "Early-bird tickets for newsletter readers.", 6, 3, ["summit"]],
  [4, "Solace Summer lookbook", "Solace Summer '26 lookbook", "Twelve hotels, one colour story.", 6, 2, ["solace"]],
  [5, "Halcyon notes: five campaign ideas", "Five campaign ideas for Q4", "Each one fits a team of two.", 10, 1, ["newsletter"]],
  [6, "Atlas café experience", "Atlas Coffee: the new café experience", "Warm light, one long bar.", 4, 2, ["atlas"]],
  [7, "Kestrel Aero pre-orders", "Kestrel Aero pre-orders are open", "Five hundred numbered frames.", 10, 5, ["kestrel-aero", "launch"]],
  [8, "Summit early-bird reminder", "Last call: Summit early-bird pricing", "The price goes up on Friday.", 6, null, ["summit"]],
];

const STRATEGY = { 3: { mode: "timezone", localTime: "09:00", fallbackTimezone: null }, 5: { mode: "optimized", windowHours: 24 } };

function campaignRow(n, created, fields) {
  return row("campaign", n, created, {
    name: "",
    channel: "email",
    type: "regular",
    status: "draft",
    subject: "",
    preheader: "",
    from_name: "",
    from_email: "",
    reply_to: "",
    content: CONTENT[n] ? doc(`c${n}`, CONTENT[n]()) : {},
    html: "",
    template_id: null,
    audience: {},
    send_strategy: {},
    ab: {},
    metrics: {},
    tags: [],
    scheduled_at: null,
    sent_at: null,
    ...fields,
  });
}

const abTest = (subject, preheader, patch = {}) => ({
  enabled: true,
  testOn: "subject",
  variants: [{ key: "A" }, { key: "B", subject, preheader, content: null }],
  testPercent: 20,
  winnerMetric: "opens",
  durationHours: 4,
  winner: null,
  decidedAt: null,
  ...patch,
});

function campaignRows() {
  const sent = SENT.map(([n, name, subject, preheader, author, template, tags]) => {
    const sentAt = at(-sentAgo(n), SENT_HOUR[n - 1]);
    return campaignRow(n, sentAgo(n) + 5, {
      name,
      subject,
      preheader,
      status: "sent",
      tags,
      created_by: personId(author),
      template_id: template ? aid("email_template", template) : null,
      audience: NEWSLETTER,
      send_strategy: STRATEGY[n] || { mode: "now" },
      sent_at: sentAt,
      updated_at: sentAt,
      ...(n === 8
        ? { type: "ab_test", ab: abTest("Two days left at the early-bird price", "After Friday it's the full price.", { testPercent: 100, winner: "B", decidedAt: at(-sentAgo(n), SENT_HOUR[n - 1] + 4) }) }
        : {}),
    });
  });

  const text = [
    campaignRow(14, 12, { name: "Aero test-ride drop", channel: "push", status: "sent", subject: "Test rides just opened", content: { title: "Test rides just opened", body: "Sixty slots in Amsterdam this month. First come, first served.", url: "https://kestrelbikes.example.com/aero/test-ride" }, audience: { ...audience({}), all: true }, send_strategy: { mode: "now" }, tags: ["kestrel-aero"], sent_at: at(-9, 11), updated_at: at(-9, 11), created_by: personId(10) }),
    campaignRow(15, 18, { name: "Aero pre-order text", channel: "sms", status: "sent", content: { text: "Hi {{first_name|there}}, Kestrel Aero pre-orders open tomorrow at 9. Yours is held until noon: kestrelbikes.example.com/aero" }, audience: { ...audience({}), all: true }, send_strategy: { mode: "now" }, tags: ["kestrel-aero"], sent_at: at(-11, 16), updated_at: at(-11, 16), created_by: personId(10) }),
    campaignRow(16, 24, { name: "Summit welcome on WhatsApp", channel: "whatsapp", status: "sent", content: { text: "Hi {{first_name|there}}, your summit pass is confirmed. Doors open at 9:00 at the LX hall.", template: { id: aid("message_template", 1), name: "summit_pass_confirmed", language: "en_US", variables: { header: [], body: ["{{first_name|there}}", "9:00"], buttons: [] } } }, audience: { ...audience({}), all: true }, send_strategy: { mode: "now" }, tags: ["summit"], sent_at: at(-21, 13), updated_at: at(-21, 13), created_by: personId(11) }),
  ];

  const plans = [
    campaignRow(9, 3, { name: "Atlas Coffee: café opening invite", subject: "You're invited: Atlas opens in Alfama", preheader: "The first hundred coffees are on us.", status: "in_review", template_id: aid("email_template", 3), audience: audience({ listIds: [aid("list", 1)], segmentIds: [aid("segment", 3)] }), send_strategy: { mode: "scheduled" }, scheduled_at: at(5, 9), tags: ["atlas"], created_by: personId(4), updated_at: minutesAgo(48) }),
    campaignRow(10, 6, { name: "Kestrel test-ride weekend", subject: "Your Kestrel test ride", preheader: "Sixty slots, forty minutes each.", status: "scheduled", template_id: aid("email_template", 2), audience: audience({ listIds: [aid("list", 1), aid("list", 4)] }), send_strategy: { mode: "scheduled" }, scheduled_at: at(3, 9), tags: ["kestrel-aero"], created_by: personId(10), updated_at: daysAgo(1) }),
    campaignRow(11, 9, { name: "Atlas rebrand announcement", subject: "Atlas has a new look", preheader: "Same beans, new bags.", audience: NEWSLETTER, tags: ["atlas"], created_by: personId(2), updated_at: hoursAgo(20), metadata: { description: "Hold until the shelf photos are signed off." } }),
    campaignRow(12, 4, { name: "Northwind trail notes", subject: "Trail notes: gear for wet weather", preheader: "What they wore, and what stayed in the car.", status: "paused", template_id: aid("email_template", 1), audience: NEWSLETTER, send_strategy: { mode: "now" }, tags: ["northwind"], created_by: personId(6), updated_at: hoursAgo(26) }),
    campaignRow(13, 2, { name: "Solace winter weekends", type: "ab_test", subject: "Winter weekends at Solace", preheader: "Two nights and a late check-out.", audience: audience({ listIds: [aid("list", 1)], excludeSegmentIds: [aid("segment", 5)] }), ab: abTest("Somewhere quiet, two nights", "Five hotels, breakfast included."), send_strategy: { mode: "scheduled" }, scheduled_at: at(9, 10), tags: ["solace"], created_by: personId(1), updated_at: hoursAgo(5) }),
    campaignRow(17, 1, { name: "Summit workshops text", channel: "sms", content: { text: "Workshop sign-up for the Creative Summit opens Monday at 9. Pick yours: halcyon.example.com/summit/workshops" }, audience: audience({ listIds: [aid("list", 3)] }), tags: ["summit"], created_by: personId(11), updated_at: hoursAgo(8) }),
    campaignRow(18, 34, { name: "Fernway recipe digest", subject: "Four recipes for one squash", preheader: "", status: "cancelled", content: doc("c18", [h("Four recipes for one squash"), p("The client moved this to January, so it never went out.")]), audience: NEWSLETTER, tags: ["fernway"], created_by: personId(6), updated_at: daysAgo(28) }),
    campaignRow(19, 5, { name: "Orbit listening guide", type: "ab_test", subject: "A listening guide for long evenings", preheader: "Six records and what to listen for.", status: "scheduled", audience: audience({ segmentIds: [aid("segment", 1)] }), ab: abTest("Six records we test every pair with", "What to listen for in each one.", { testPercent: 40, winnerMetric: "clicks", durationHours: 24 }), send_strategy: { mode: "timezone", date: dateOnly(daysFromNow(6)), localTime: "18:00", fallbackTimezone: null }, tags: ["orbit"], created_by: personId(8), updated_at: daysAgo(2) }),
  ];
  return [...sent, ...text, ...plans];
}

// `days` from now at a whole hour, visitor's clock.
function at(days, hour) {
  const date = new Date(Date.now() + days * 86_400_000);
  date.setHours(hour, 0, 0, 0);
  return date.toISOString();
}

// Templates -----------------------------------------------------------------------------------------------

function templateRows(campaigns) {
  const specs = [
    [1, "Halcyon notes", "newsletter", "Halcyon notes: ", "One story, two quick reads.", 300, [h("The story in one line"), p("Hi {{first_name|there}},\n\nOpen with why this issue is worth two minutes."), img("studio", 21, "Lead story picture"), btn("Read the story", SITE), rule(), cols([h("Second story", 3), p("A short summary.", { fontSize: 15 })], [h("Third story", 3), p("A short summary.", { fontSize: 15 })]), social()]],
    [2, "Launch announcement", "announcement", "It's here", "What it is and where to find it.", 240, [img("kestrel", 22, "Product picture"), h("The thing, named plainly"), p("One sentence on what it is and who it's for."), btn("See it", SITE)]],
    [3, "Event invitation", "event", "You're invited", "Date, place and how to save your seat.", 210, [img("summit", 23, "Venue picture"), h("You're invited"), p("**When:** Day, date, time\n**Where:** Venue, city"), btn("Save my seat", `${SITE}/summit/register`)]],
    [4, "Welcome to the list", "welcome", "Welcome, {{first_name|friend}}", "What you'll get, and how often.", 190, [h("Welcome, {{first_name|there}}"), p("One email a month: new work, one long read and the odd invitation."), btn("Start with this one", `${SITE}/journal`)]],
    [5, "Client shop drop", "ecommerce", "New in the shop", "", 120, [h("New in the shop"), product("Product name", "One line on why it's worth it.", "42", SITE, "atlas", 24), product("Second product", "One line on why it's worth it.", "18", SITE, "northwind", 25), p("Prices include tax. Shipping is free above 75.", { fontSize: 13 })]],
    [6, "Plain letter", "newsletter", "A quick note", "", 60, [p("Hi {{first_name|there}},\n\nWrite the way you'd write to one person.\n\nThanks,\nAlex")]],
  ];
  return specs.map(([n, name, category, subject, preheader, created, blocks]) => {
    const used = campaigns.filter((c) => c.template_id === aid("email_template", n)).map((c) => c.created_at).sort();
    return row("email_template", n, created, {
      name,
      category,
      subject,
      preheader,
      content: doc(`t${n}`, blocks),
      preview_html: "",
      thumbnail_url: "",
      is_starter: false,
      starter_key: null,
      usage_count: used.length,
      last_used_at: used.at(-1) || null,
      created_by: personId(n % 2 ? 10 : 5),
    });
  });
}

// Reusable blocks --------------------------------------------------------------------------------------------

function blockRows() {
  const specs = [
    ["Studio sign-off", "Goes at the end of every studio note.", p("Until next month,\nThe Halcyon team"), 7, 3],
    ["Book a call", "The one button we use for new business.", btn("Book a call", `${SITE}/contact`), 5, 10],
    ["Client-only note", "Shown to contacts tagged client.", only(p("As a client you can reply to this email and it reaches your account lead."), { field: "tags", operator: "has_tag", value: "client" }), 2, 22],
    ["Kestrel Aero card", "Product card with the current price.", product("Kestrel Aero", "21 kg, 120 km range, belt drive.", "3,290", "https://kestrelbikes.example.com/aero", "kestrel", 26), 3, 9],
    ["Summit at a glance", "Date, place and price in three columns.", cols([h("When", 3), p("Two days in spring", { fontSize: 14 })], [h("Where", 3), p("Lisbon", { fontSize: 14 })], [h("Price", 3), p("Early bird until Friday", { fontSize: 14 })]), 4, 4],
    ["Social row", "Links from the brand kit.", social(), 6, 4],
  ];
  return specs.map(([name, description, block, usage, lastUsed], i) => {
    const [only1] = doc(`b${i + 1}`, [block]).blocks;
    return row("content_block", i + 1, 200 - i * 24, { name, description, block_type: only1.type, block: only1, usage_count: usage, last_used_at: daysAgo(lastUsed), created_by: personId(i % 2 ? 10 : 5) });
  });
}

// Approvals ---------------------------------------------------------------------------------------------------

function approvalRows(campaigns) {
  const byN = (n) => campaigns.find((c) => c.id === aid("campaign", n));
  const decided = (person, decision, note, when) => ({ userId: personId(person), decision, note, at: when });
  const specs = [
    { n: 9, by: 4, status: "pending", note: "Atlas would like this out by Thursday so people can plan their Saturday.", created: minutesAgo(48), decisions: [] },
    { n: 10, by: 10, status: "approved", note: "Dates are confirmed with Pieter.", created: daysAgo(2), decisions: [decided(1, "approved", "Good to go.", daysAgo(1, 4))] },
    { n: 19, by: 8, status: "approved", note: "", created: daysAgo(3), decisions: [decided(2, "approved", "", daysAgo(2, 6))] },
    { n: 12, by: 6, status: "approved", note: "Northwind signed off the pictures.", created: daysAgo(3), decisions: [decided(2, "approved", "Nice one.", daysAgo(2, 2))] },
    { n: 7, by: 10, status: "approved", note: "Final prices are in.", created: daysAgo(sentAgo(7) + 2), decisions: [decided(1, "approved", "Checked the deposit wording with Kestrel.", daysAgo(sentAgo(7) + 1))] },
    { n: 6, by: 4, status: "changes_requested", note: "", created: daysAgo(sentAgo(6) + 4), decisions: [decided(1, "changes_requested", "The second photo still shows the old cups.", daysAgo(sentAgo(6) + 3))], fingerprint: "a11ce0de" },
    { n: 6, by: 4, status: "approved", note: "New photo is in.", created: daysAgo(sentAgo(6) + 2), decisions: [decided(1, "approved", "", daysAgo(sentAgo(6) + 1))] },
    { n: 18, by: 6, status: "rejected", note: "", created: daysAgo(30), decisions: [decided(2, "rejected", "Fernway moved this to January. Let's start again then.", daysAgo(29))] },
  ];
  const recipients = { 9: 34, 10: 34, 19: 34, 12: 37, 7: 36, 6: 36, 18: 37 };
  return specs.map((s, i) => {
    const last = s.decisions.at(-1);
    const campaign = byN(s.n);
    return row("approval_request", i + 1, 0, {
      // The editor stores what was asked for along with the request.
      metadata: { campaignName: campaign.name, channel: campaign.channel, subject: campaign.subject, recipients: recipients[s.n], scheduledAt: campaign.scheduled_at },
      campaign_id: aid("campaign", s.n),
      status: s.status,
      requested_by: personId(s.by),
      decided_by: last?.userId ?? null,
      decided_at: last?.at ?? null,
      note: s.note,
      decision_note: last?.note ?? "",
      decisions: s.decisions,
      fingerprint: s.fingerprint || campaignFingerprint(campaign),
      created_by: personId(s.by),
      created_at: s.created,
      updated_at: last?.at ?? s.created,
    });
  });
}

export function campaignsSeed() {
  const campaigns = campaignRows();
  return {
    campaigns,
    email_templates: templateRows(campaigns),
    content_blocks: blockRows(),
    approval_policies: [
      row("approval_policy", 1, 150, { required: true, approver_roles: ["owner", "admin"], approver_ids: [], min_approvals: 1, channels: ["email"], allow_self_approval: true }),
    ],
    approval_requests: approvalRows(campaigns),
  };
}
