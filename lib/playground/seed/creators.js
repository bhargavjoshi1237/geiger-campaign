// Creators seed: eight invented creators, two outreach sequences, their collaborations, the library of
// content they made, affiliate links with the orders those brought in, and three months of payouts.
// Deliveries n=15000..15999, tracked_events n=7500..7999. Totals are added up from the rows, never typed in.

import { PLAYGROUND_PERSON, personId } from "./people.js";
import { between, dateOnly, daysAgo, daysFromNow, deliveryRow, eventRow, noise, record, seedIds } from "./helpers.js";
import { demoImage } from "./images.js";
import { assetId } from "./content.js";
import { conversionAmounts, payoutTotals } from "../../creators/ledger.js";
import { summarizeMedia } from "../../creators/metrics.js";

const aid = seedIds({
  creator: 650,
  outreach: 651,
  outreach_recipient: 652,
  outreach_log: 653,
  collaboration: 654,
  ugc_item: 655,
  affiliate_link: 656,
  affiliate_conversion: 657,
  payout: 658,
  coupon: 1004,
});

const DAY = 86_400_000;
const HOUR = 3_600_000;
const round2 = (n) => Math.round(n * 100) / 100;
const iso = (ms) => new Date(Math.min(ms, Date.now() - 5 * 60_000)).toISOString();

// n, name, handle, network, followers, average likes, niches, city, status, contact n, rates, note
const CREATORS = [
  [1, "Rita Valente", "rita.rides.demo", "instagram", 48_200, 2150, ["cycling", "travel"], "Lisbon, Portugal", "active", null, [["instagram_reel", 650], ["instagram_story", 180]], "Rode the Aero prototype in September."],
  [2, "Joel Lindgren", "joel.uphill.demo", "youtube", 91_500, 3900, ["cycling", "gear"], "Gothenburg, Sweden", "active", null, [["youtube_video", 1800], ["youtube_short", 400]], "Wants the bike for at least two weeks before he films."],
  [3, "Marta Lopes", "marta.draws.demo", "instagram", 12_400, 890, ["design", "lisbon"], "Lisbon, Portugal", "active", 9, [["instagram_post", 220]], "Also a summit guest."],
  [4, "Nadia Farouk", "nadia.brews.demo", "tiktok", 156_000, 11_800, ["coffee", "food"], "Manchester, United Kingdom", "active", null, [["tiktok_video", 900]], ""],
  [5, "Ollie Grant", "ollie.offgrid.demo", "youtube", 64_300, 2400, ["outdoor", "hiking"], "Inverness, United Kingdom", "contacted", null, [["youtube_video", 1200]], "Asked for the full gear list."],
  [6, "Camille Roy", "camille.stays.demo", "instagram", 33_900, 1480, ["travel", "hotels"], "Lyon, France", "contacted", null, [["instagram_reel", 520], ["instagram_post", 300]], ""],
  [7, "Dario Conti", "dario.hifi.demo", "youtube", 27_800, 1120, ["audio", "music"], "Turin, Italy", "prospect", null, [], "Priya found him through the Orbit forum."],
  [8, "Selma Aydin", "selma.trails.demo", "instagram", 8_900, 610, ["hiking", "outdoor"], "Berlin, Germany", "paused", null, [["instagram_post", 150]], "Back from leave in spring."],
];

const mail = (name) => `${name.split(" ")[0].toLowerCase()}@creators.example.com`;

function creatorRows() {
  return CREATORS.map(([n, name, handle, network, followers, likes, niches, location, status, contact, rates, notes]) => {
    const media = Array.from({ length: 8 }, (_, i) => ({
      permalink: `https://social.example.com/${handle}/${100 + i}`,
      media_type: network === "instagram" ? (i % 3 ? "IMAGE" : "REELS") : "VIDEO",
      like_count: Math.round(likes * (0.7 + noise(n * 31 + i) * 0.6)),
      comments_count: Math.round(likes * (0.02 + noise(n * 37 + i) * 0.03)),
      timestamp: daysAgo(2 + i * 4),
    }));
    return record(aid("creator", n), daysAgo(74 - n * 5), {
      name,
      email: mail(name),
      handles: { [network]: handle },
      niches,
      location,
      avatar_url: "",
      audience: { network, followers, ...summarizeMedia(media, followers), source: network === "instagram" ? "instagram" : "manual", refreshedAt: daysAgo(3) },
      status,
      rate_card: { currency: "USD", items: rates.map(([deliverable, price], i) => ({ id: `rate_${n}_${i}`, deliverable, price })) },
      contact_id: contact ? aid("contact", contact) : null,
      notes,
      created_by: personId(10),
      updated_at: daysAgo(3),
    });
  });
}

const STEPS = {
  1: [
    { id: "s1", delayDays: 0, subject: "A bike for you to ride, {{first_name|there}}", body: "Hi {{first_name|there}},\n\nI'm Priya from Halcyon. We look after Kestrel Bikes, and I think you'd enjoy the new Aero.\n\nWould you like one for two weeks? No script, just an honest ride.\n\nPriya" },
    { id: "s2", delayDays: 4, subject: "Still have a bike with your name on it", body: "Hi {{first_name|there}},\n\nA short nudge in case this got buried. The offer stands until the end of the month.\n\nPriya" },
    { id: "s3", delayDays: 6, subject: "Last one from me", body: "Hi {{first_name|there}},\n\nI'll leave it here. If you ever want to try the Aero, this address works.\n\nPriya" },
  ],
  2: [
    { id: "s1", delayDays: 0, subject: "Two nights at Solace this winter", body: "Hi {{first_name|there}},\n\nSolace Hotels has room for three guests with a camera in January. Interested?\n\nPriya" },
    { id: "s2", delayDays: 5, subject: "The January dates", body: "Hi {{first_name|there}},\n\nThe free weekends are the second and the last one of January.\n\nPriya" },
  ],
};

// [creator n, state, what happened as [step, event, days ago]]
const ENROLLED = [
  [1, "replied", [[0, "sent", 40], [0, "replied", 39]]],
  [2, "replied", [[0, "sent", 40], [1, "sent", 36], [1, "replied", 35]]],
  [5, "active", [[0, "sent", 6], [1, "sent", 2]]],
  [8, "completed", [[0, "sent", 40], [1, "sent", 36], [2, "sent", 30], [2, "completed", 30]]],
  [7, "opted_out", [[0, "sent", 40], [0, "opted_out", 38]]],
];

function outreachRows(creators) {
  const recipients = [];
  const logs = [];
  const deliveries = [];
  for (const [i, [c, status, history]] of ENROLLED.entries()) {
    const creator = creators[c - 1];
    const recipientId = aid("outreach_recipient", i + 1);
    const sends = history.filter(([, event]) => event === "sent");
    const last = sends[sends.length - 1];
    for (const [step, event, days] of history) {
      const at = daysAgo(days, 2);
      let delivery = null;
      if (event === "sent") {
        delivery = deliveryRow(15001 + deliveries.length, at, {
          status: noise(c * 13 + step) < 0.7 ? "opened" : "delivered",
          to_address: creator.email,
          contact_id: creator.contact_id,
          source_type: "creator_outreach",
          source_id: aid("outreach", 1),
          subject: STEPS[1][step].subject.replace("{{first_name|there}}", creator.name.split(" ")[0]),
          provider_id: `re_demo_outreach_${deliveries.length + 1}`,
          delivered_at: at,
          metadata: { creatorId: creator.id, step },
        });
        deliveries.push(delivery);
      }
      logs.push(
        record(aid("outreach_log", logs.length + 1), at, {
          outreach_id: aid("outreach", 1),
          recipient_id: recipientId,
          creator_id: creator.id,
          step_index: step,
          event,
          delivery_id: delivery?.id ?? null,
          subject: STEPS[1][step].subject,
          error: null,
          occurred_at: at,
        }),
      );
    }
    recipients.push(
      record(recipientId, daysAgo(history[0][2], 3), {
        outreach_id: aid("outreach", 1),
        creator_id: creator.id,
        status,
        next_step: sends.length,
        next_due_at: status === "active" ? daysFromNow(4) : null,
        last_sent_at: daysAgo(last[2], 2),
        replied_at: status === "replied" ? daysAgo(history[history.length - 1][2], 2) : null,
        stopped_reason: null,
        updated_at: daysAgo(history[history.length - 1][2]),
      }),
    );
  }
  const count = (status) => recipients.filter((r) => r.status === status).length;
  const sequence = (n, created, fields) =>
    record(aid("outreach", n), daysAgo(created), { sender: { fromName: "Priya at Halcyon", fromEmail: "", replyTo: "priya@halcyon.example.com" }, stop_on_reply: true, steps: STEPS[n], completed_at: null, created_by: personId(10), ...fields });
  return {
    creator_outreach: [
      sequence(1, 41, {
        name: "Aero test rides",
        status: "active",
        creator_ids: recipients.map((r) => r.creator_id),
        started_at: daysAgo(40, 3),
        stats: { enrolled: recipients.length, active: count("active"), sent: deliveries.length, failed: 0, replied: count("replied"), optedOut: count("opted_out"), completed: count("completed") },
        updated_at: daysAgo(2),
      }),
      sequence(2, 3, { name: "Solace winter stays", status: "draft", creator_ids: [aid("creator", 6), aid("creator", 3)], started_at: null, stats: {}, updated_at: daysAgo(1) }),
    ],
    creator_outreach_recipients: recipients,
    creator_outreach_steps_log: logs,
    deliveries,
  };
}

const deliverable = (id, kind, due, status, url = "", notes = "") => ({ id, kind, due_at: dateOnly(due), status, url, notes });

// The last whole day of a month `back` months ago, and that month as "2026-11".
function monthEnd(back) {
  const now = new Date();
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back + 1, 0, 12));
  return { iso: end.toISOString(), period: end.toISOString().slice(0, 7) };
}

// A finished job is dated inside last month, so its fee lands on last month's payout.
const beforeEnd = (days) => new Date(Date.parse(monthEnd(1).iso) - days * DAY).toISOString();

function collaborationRows() {
  const contract = (status, days, signer = "") => ({
    terms: "One round of edits. Halcyon may share the work on its own channels for twelve months.",
    status,
    sent_at: days == null ? null : daysAgo(days),
    signed_at: status === "signed" ? daysAgo(days - 2) : null,
    signed_by: status === "signed" ? signer : "",
  });
  const collaboration = (n, creator, created, fields) =>
    record(aid("collaboration", n), daysAgo(created), {
      creator_id: aid("creator", creator),
      brief: {},
      currency: "USD",
      affiliate_link_id: null,
      send_reminders: true,
      completed_at: null,
      payout_id: null,
      created_by: personId(10),
      updated_at: daysAgo(Math.max(1, Math.round(created / 4))),
      ...fields,
    });
  const aero = { objective: "Show what the Aero feels like on an ordinary road.", keyMessages: "Light, quiet, comfortable for a full day.", dos: "Film in your own style.", donts: "No comparisons with other bikes.", hashtags: "#aeroday", mentions: "@kestrelbikes.demo", linkUrl: "https://kestrelbikes.example.com/aero", discountCode: "WELCOME10", usageRights: "Organic and email, twelve months." };
  return [
    collaboration(1, 1, 38, {
      campaign_name: "Aero coast ride",
      status: "completed",
      brief: aero,
      deliverables: [deliverable("d1", "instagram_reel", beforeEnd(5), "live", "https://social.example.com/rita.rides.demo/reel-1"), deliverable("d2", "instagram_story", beforeEnd(4), "live", "https://social.example.com/rita.rides.demo/story-1")],
      contract: { ...contract("signed", 0, "Rita Valente"), sent_at: beforeEnd(24), signed_at: beforeEnd(22) },
      fee: 830,
      starts_on: dateOnly(beforeEnd(20)),
      ends_on: dateOnly(beforeEnd(2)),
      affiliate_link_id: aid("affiliate_link", 1),
      completed_at: beforeEnd(0),
      created_at: beforeEnd(26),
      updated_at: beforeEnd(0),
    }),
    collaboration(2, 2, 30, {
      campaign_name: "Aero long-term review",
      status: "active",
      brief: aero,
      deliverables: [deliverable("d1", "youtube_video", daysFromNow(6), "pending", "", "Ten minutes or so."), deliverable("d2", "youtube_short", daysFromNow(9), "pending")],
      contract: contract("signed", 27, "Joel Lindgren"),
      fee: 2200,
      starts_on: dateOnly(daysAgo(20)),
      ends_on: dateOnly(daysFromNow(12)),
      affiliate_link_id: aid("affiliate_link", 2),
    }),
    collaboration(3, 4, 16, {
      campaign_name: "Atlas morning routine",
      status: "in_review",
      brief: { objective: "One cup, start to finish, before nine.", hashtags: "#atlasmorning", linkUrl: "https://atlascoffee.example.com/shop", discountCode: "FREESHIP" },
      deliverables: [deliverable("d1", "tiktok_video", daysAgo(1), "submitted", "https://social.example.com/nadia.brews.demo/video-7", "First cut is in. The bag is upside down at 0:14.")],
      contract: contract("signed", 13, "Nadia Farouk"),
      fee: 900,
      starts_on: dateOnly(daysAgo(12)),
      ends_on: dateOnly(daysFromNow(3)),
      affiliate_link_id: aid("affiliate_link", 3),
    }),
    collaboration(4, 3, 7, {
      campaign_name: "Summit sketchbook",
      status: "planned",
      brief: { objective: "Draw the two days as they happen.", hashtags: "#creativesummit" },
      deliverables: [deliverable("d1", "instagram_post", daysFromNow(24), "pending"), deliverable("d2", "ugc_asset", daysFromNow(30), "pending", "", "Scans of the pages for the recap.")],
      contract: contract("sent", 3),
      fee: 440,
      starts_on: dateOnly(daysFromNow(18)),
      ends_on: dateOnly(daysFromNow(32)),
    }),
  ];
}

// title, creator n, collaboration n, network, kind, palette, picture n, caption, rights, channels, days ago, library asset n
const UGC = [
  ["Coast road at six", 1, 1, "instagram", "reel", "kestrel", 21, "Nobody else was up. That's the review.", "granted", ["organic", "email", "website"], 22, null],
  ["Packing the Aero for the train", 1, 1, "instagram", "story", "kestrel", 22, "Yes, it fits.", "granted", ["organic"], 21, null],
  ["First cup of the week", 4, 3, "tiktok", "video", "atlas", 23, "Monday can wait until the kettle's done.", "requested", [], 5, null],
  ["Frames in the workshop", 2, 2, "youtube", "image", "kestrel", 9, "A visit before the ride.", "granted", ["organic", "paid", "email"], 13, 2],
  ["Summit notes, page one", 3, null, "instagram", "post", "summit", 24, "Drew all the way through the keynote.", "requested", [], 9, null],
  ["Fog on the ridge", 8, null, "instagram", "post", "northwind", 25, "Couldn't see the view. Could hear it.", "not_requested", [], 15, null],
  ["A quiet room", 6, null, "instagram", "post", "solace", 26, "Slept nine hours. Unheard of.", "denied", [], 26, null],
  ["Sunday listening", 7, null, "youtube", "image", "orbit", 27, "Side B first.", "expired", ["organic"], 58, null],
];

function ugcRows() {
  return UGC.map(([title, creator, collab, network, kind, palette, seed, caption, rights, channels, days, asset], i) => {
    const handle = CREATORS[creator - 1][2];
    const image = demoImage(palette, seed, 900, 900);
    const asked = rights !== "not_requested";
    return record(aid("ugc_item", i + 1), daysAgo(days), {
      creator_id: aid("creator", creator),
      collaboration_id: collab ? aid("collaboration", collab) : null,
      title,
      source_url: `https://social.example.com/${handle}/ugc-${i + 1}`,
      network,
      author_handle: handle,
      kind,
      asset_id: asset ? assetId(asset) : null,
      asset_url: image,
      thumbnail_url: image,
      caption,
      rights_status: rights,
      rights_requested_at: asked ? daysAgo(Math.max(0, days - 1)) : null,
      rights_granted_at: rights === "granted" || rights === "expired" ? daysAgo(Math.max(0, days - 2)) : null,
      rights_expires_at: rights === "granted" ? daysFromNow(365 - days) : rights === "expired" ? daysAgo(4) : null,
      usage_channels: channels,
      whitelisting: channels.includes("paid"),
      usage_notes: "",
      metadata: asked ? { rightsRequest: { termDays: 365, channels, whitelisting: channels.includes("paid"), count: 1, sentAt: daysAgo(Math.max(0, days - 1)) } } : {},
      created_by: personId(10),
    });
  });
}

// n, creator n, code, name, destination, discount code, coupon n, percent, clicks, store page
const LINKS = [
  [1, 1, "RITA", "Rita's Aero link", "https://kestrelbikes.example.com/aero", "WELCOME10", 1, 8, 46],
  [2, 2, "JOEL", "Joel's gear page", "https://kestrelbikes.example.com/shop", "", null, 6, 31],
  [3, 4, "NADIA", "Nadia's coffee pick", "https://atlascoffee.example.com/shop", "FREESHIP", 2, 12, 58],
  [4, 3, "MARTA", "Marta's summit link", "https://halcyon.example.com/summit/register", "", null, 10, 12],
];

export function creatorsSeed({ orders = [] } = {}) {
  const creators = creatorRows();
  const collaborations = collaborationRows();
  const outreach = outreachRows(creators);
  const events = [];
  const conversions = [];

  // Clicks on the affiliate links, the newest first.
  const clicks = new Map();
  for (const [n, creator, code, , destination, , , , count] of LINKS) {
    for (let k = 0; k < count; k += 1) {
      const at = iso(Date.now() - noise(n * 211 + k) * 45 * DAY - HOUR);
      if (!clicks.has(n) || clicks.get(n) < at) clicks.set(n, at);
      events.push(eventRow(7501 + events.length, at, { name: "affiliate_click", anonymous_id: `anon_aff_${n}_${k}`, url: destination, properties: { code, linkId: aid("affiliate_link", n), creatorId: aid("creator", creator), destination }, utm: { source: "affiliate", medium: "affiliate", campaign: code.toLowerCase() } }));
    }
  }

  // Orders that used a creator's discount code belong to that creator's link.
  const byCode = new Map(LINKS.filter((l) => l[5]).map((l) => [l[5], l]));
  const sales = orders.filter((o) => byCode.has(o.coupon_code) && !["cancelled", "refunded", "pending"].includes(o.status)).sort((a, b) => a.placed_at.localeCompare(b.placed_at));
  const payoutMonths = new Set([monthEnd(1).period, monthEnd(2).period]);
  for (const order of sales) {
    const link = byCode.get(order.coupon_code);
    const month = order.placed_at.slice(0, 7);
    const terms = { kind: "percent", value: link[7] };
    const worth = conversionAmounts({ terms, orderTotal: order.total, refundedTotal: order.refunded_amount });
    const status = payoutMonths.has(month) ? (month === monthEnd(2).period ? "paid" : "approved") : "pending";
    conversions.push(
      record(aid("affiliate_conversion", conversions.length + 1), order.placed_at, {
        affiliate_link_id: aid("affiliate_link", link[0]),
        creator_id: aid("creator", link[1]),
        tracked_event_id: null,
        contact_id: order.contact_id,
        order_external_id: order.external_id,
        revenue: worth.revenue,
        commission: worth.commission,
        currency: order.currency,
        attributed_via: "discount_code",
        status,
        payout_id: null,
        occurred_at: order.placed_at,
        metadata: { code: link[2], source: "commerce", terms, orderNumber: order.number, orderTotal: order.total, refundedTotal: order.refunded_amount },
        approved_at: status === "pending" ? null : iso(Date.parse(order.placed_at) + 14 * DAY),
      }),
    );
  }

  // One payout per creator and finished month: two months ago is paid, last month waits for approval.
  const payouts = [];
  for (const back of [2, 1]) {
    const { iso: end, period } = monthEnd(back);
    for (const [creator] of CREATORS) {
      const creatorId = aid("creator", creator);
      const own = conversions.filter((c) => c.creator_id === creatorId && c.occurred_at.slice(0, 7) === period);
      const fees = back === 1 ? collaborations.filter((c) => c.creator_id === creatorId && c.status === "completed") : [];
      if (!own.length && !fees.length) continue;
      const id = aid("payout", payouts.length + 1);
      const paid = back === 2;
      const created = iso(Date.parse(end) + 1 * DAY);
      payouts.push(
        record(id, created, {
          creator_id: creatorId,
          period,
          currency: "USD",
          ...payoutTotals({ conversions: own, collaborations: fees }),
          status: paid ? "paid" : creator === 1 ? "approved" : "pending",
          method: paid ? "bank_transfer" : "",
          reference: paid ? `HAL-${period}-${creator}` : "",
          notes: "",
          approved_at: paid ? iso(Date.parse(end) + 3 * DAY) : creator === 1 ? iso(Date.parse(end) + 2 * DAY) : null,
          paid_at: paid ? iso(Date.parse(end) + 5 * DAY) : null,
          created_by: PLAYGROUND_PERSON.id,
        }),
      );
      own.forEach((c) => Object.assign(c, { payout_id: id }));
      fees.forEach((c) => Object.assign(c, { payout_id: id }));
    }
  }

  const links = LINKS.map(([n, creator, code, name, destination, discount, coupon, percent, count]) => {
    const own = conversions.filter((c) => c.affiliate_link_id === aid("affiliate_link", n) && c.status !== "rejected");
    const sum = (key) => round2(own.reduce((s, c) => s + c[key], 0));
    return record(aid("affiliate_link", n), daysAgo(48 - n * 4), {
      creator_id: aid("creator", creator),
      code,
      name,
      destination_url: destination,
      discount_code: discount || null,
      coupon_id: coupon ? aid("coupon", coupon) : null,
      commission: { kind: "percent", value: percent, holdDays: 14 },
      currency: "USD",
      attribution_window_days: 30,
      status: n === 4 ? "paused" : "active",
      clicks: count,
      conversions: own.length,
      revenue: sum("revenue"),
      commission_earned: sum("commission"),
      last_click_at: clicks.get(n) || null,
      created_by: personId(10),
      updated_at: daysAgo(between(n, 1, 5)),
    });
  });

  const { deliveries, ...sequences } = outreach;
  return {
    creators,
    ...sequences,
    collaborations,
    ugc_items: ugcRows(),
    affiliate_links: links,
    affiliate_conversions: conversions,
    payouts,
    deliveries,
    tracked_events: events,
  };
}
