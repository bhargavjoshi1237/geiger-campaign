// Deliverability seed: warm-up of the WhatsApp and text numbers, inbox placement tests sent to the studio's own
// mailboxes, blocklist checks of its website and results of checking addresses. All email leaves from Geiger's
// shared address, so there are no sending domains or dedicated IPs of its own. Id codes 700-799.

import { PLAYGROUND_PERSON, studioMail } from "./people.js";
import { dateOnly, daysAgo, hoursAgo, record, seedIds } from "./helpers.js";
import { DOMAIN_BLOCKLISTS, IP_BLOCKLISTS } from "../../deliverability/blocklists.js";
import { runPreflight } from "../../deliverability/preflight.js";
import { buildWarmupSchedule } from "../../deliverability/warmup_curves.js";

const aid = seedIds({ warmup_plan: 702, placement_test: 703, blocklist_check: 704, email_validation: 705, blocklist_run: 706 });
const OWNER = PLAYGROUND_PERSON.id;

function warmupPlans() {
  const plan = (n, created, startedDaysAgo, fields) =>
    record(aid("warmup_plan", n), daysAgo(created), {
      ip: null,
      paused_at: null,
      completed_at: null,
      schedule: buildWarmupSchedule({ channel: fields.channel, curve: fields.curve, targetVolume: fields.target_volume }),
      start_date: dateOnly(daysAgo(startedDaysAgo)),
      created_by: OWNER,
      ...fields,
    });
  return [
    plan(1, 15, 14, { name: "Text number, second round", channel: "sms", connection_id: aid("connection", 2), curve: "conservative", target_volume: 5000, status: "active" }),
    plan(2, 6, 5, { name: "WhatsApp number", channel: "whatsapp", connection_id: aid("connection", 3), curve: "meta_tiers", target_volume: 10000, status: "paused", paused_at: daysAgo(1) }),
    plan(3, 62, 61, { name: "Text number, first round", channel: "sms", connection_id: aid("connection", 2), curve: "standard", target_volume: 1000, status: "completed", completed_at: daysAgo(39) }),
  ];
}

// The studio's own mailboxes, one per kind of host.
const MAILBOXES = [
  { email: studioMail("inbox.one"), provider: "Google Workspace" },
  { email: studioMail("inbox.two"), provider: "Microsoft 365" },
  { email: studioMail("inbox.three"), provider: "Zoho" },
  { email: "studio.tests@example.com", provider: "Other" },
];

function placementTests(campaigns) {
  const test = (n, created, campaignN, fields) => {
    const campaign = campaigns.find((c) => c.id === aid("campaign", campaignN));
    const subject = campaign?.subject || "";
    return record(aid("placement_test", n), daysAgo(created), {
      subject,
      from_email: "",
      content_source: "campaign",
      campaign_id: aid("campaign", campaignN),
      html: "",
      seed_addresses: MAILBOXES,
      results: [],
      preflight: fields.status === "draft" ? {} : runPreflight({ subject, html: campaign?.html || "" }),
      sent_at: null,
      completed_at: null,
      created_by: OWNER,
      ...fields,
    });
  };
  const landed = (placements, at) => MAILBOXES.map((m, i) => ({ ...m, placement: placements[i], deliveryId: null, deliveryStatus: "sent", error: null, recordedAt: placements[i] === "pending" ? null : at }));
  return [
    test(1, 1, 9, { name: "Café opening invite", results: landed(["inbox", "promotions", "pending", "pending"], hoursAgo(20)), status: "awaiting_results", sent_at: hoursAgo(22) }),
    test(2, 11, 7, { name: "Pre-orders, the day before", results: landed(["inbox", "inbox", "inbox", "spam"], daysAgo(11)), status: "completed", sent_at: daysAgo(11, 2), completed_at: daysAgo(11) }),
    test(3, 0, 11, { name: "Atlas rebrand, first draft", status: "draft" }),
  ];
}

// The studio's website and a client's, plus one address in a documentation range that is listed.
const TARGETS = [
  { target: "halcyon.example.com", type: "domain", days: [0, 7, 14] },
  { target: "atlascoffee.example.com", type: "domain", days: [2] },
  { target: "203.0.113.88", type: "ip", days: [1, 8], listedOn: "bl.spamcop.net" },
];

function blocklistChecks() {
  const rows = [];
  let run = 0;
  for (const [i, t] of TARGETS.entries()) {
    for (const [k, day] of t.days.entries()) {
      run += 1;
      const at = hoursAgo(day * 24 + 3 + i);
      for (const list of t.type === "ip" ? IP_BLOCKLISTS : DOMAIN_BLOCKLISTS) {
        const listed = k === 0 && list.zone === t.listedOn;
        rows.push(
          record(aid("blocklist_check", rows.length + 1), at, {
            target: t.target,
            target_type: t.type,
            checked_value: t.target,
            list: list.zone,
            list_name: list.name,
            status: listed ? "listed" : "clear",
            listed,
            detail: listed ? "Listed (127.0.0.2)." : "Not listed.",
            codes: listed ? ["127.0.0.2"] : [],
            run_id: aid("blocklist_run", run),
            sending_domain_id: null,
            dedicated_ip_id: null,
            checked_at: at,
          }),
        );
      }
    }
  }
  return rows;
}

// Addresses from an old spreadsheet: [email, result, reasons, suggestion]
const FROM_A_SHEET = [
  ["joao..freitas@example.com", "invalid", ["syntax"], null],
  ["felix.brandt@example.con", "invalid", ["domain_not_found", "typo"], "felix.brandt@example.com"],
  ["bookings@solacehotels.example.com", "risky", ["role_account"], null],
  ["guest-4417@throwaway.example.com", "risky", ["disposable"], null],
  ["marta@closed-shop.example.com", "invalid", ["null_mx"], null],
  ["info@tidewater.example.com", "risky", ["role_account"], null],
  ["owen@slow-dns.example.com", "unknown", ["dns_error"], null],
];

function emailValidations(contacts) {
  const known = contacts
    .filter((c) => c.email)
    .slice(0, 26)
    .map((c) => [c.email, c.status === "bounced" ? "invalid" : "valid", c.status === "bounced" ? ["no_mx"] : [], null, c.id]);
  return [...FROM_A_SHEET, ...known].map(([email, result, reasons, suggestion, contactId], i) => {
    const domain = email.split("@")[1];
    const checked = contactId ? daysAgo(9, 1) : hoursAgo(5);
    return record(aid("email_validation", i + 1), checked, {
      email,
      domain,
      result,
      reasons,
      suggestion,
      mx: result === "valid" || reasons.includes("role_account") ? [{ exchange: `mx.${domain}`, priority: 10 }] : [],
      checked_at: checked,
      contact_id: contactId || null,
      source: contactId ? "contacts" : "manual",
      metadata: reasons.includes("syntax") ? { problem: "The part before the @ has two dots in a row." } : {},
      created_by: OWNER,
    });
  });
}

export function deliverabilitySeed({ contacts = [], campaigns = [] } = {}) {
  return {
    sending_domains: [],
    dedicated_ips: [],
    warmup_plans: warmupPlans(),
    placement_tests: placementTests(campaigns),
    blocklist_checks: blocklistChecks(),
    email_validations: emailValidations(contacts),
  };
}
