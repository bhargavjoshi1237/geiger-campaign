import assert from "node:assert/strict";
import { test } from "node:test";

import { audienceSeries, deliverySeries, hourWeekdayMatrix } from "@/lib/reporting/aggregate";
import { attributionTotals, otherRevenue } from "@/lib/reporting/attribution";
import { reportFormatters } from "@/lib/reporting/format";
import { explainCampaign } from "@/lib/reporting/insights";
import { creditsByCampaign, prepareSources, resultTable, runQuery } from "@/lib/reporting/query";
import { bucketKey, buildBuckets, hourOfDay, loadSince, resolveRange, weekdayIndex } from "@/lib/reporting/ranges";
import { loadServerSources } from "@/lib/reporting/server_sources";
import { PROJECT, memoryDb, stamp } from "../../campaigns/__tests__/harness.mjs";

const at = (value) => new Date(value);

test("a period starts and ends on the workspace's days, not the reader's", () => {
  // 20:00 UTC on the 14th is already the 15th in Kolkata and still the 14th in Los Angeles.
  const now = at("2027-01-14T20:00:00Z");
  const kolkata = resolveRange("7d", now, { timezone: "Asia/Kolkata" });
  assert.equal(kolkata.start.toISOString(), "2027-01-08T18:30:00.000Z");
  assert.equal(kolkata.prevStart.toISOString(), "2027-01-01T18:30:00.000Z");
  assert.equal(kolkata.prevEnd.getTime(), kolkata.start.getTime() - 1);
  assert.deepEqual(buildBuckets(kolkata).map((b) => b.key), ["2027-01-09", "2027-01-10", "2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"]);

  const la = resolveRange("7d", now, { timezone: "America/Los_Angeles" });
  assert.equal(la.start.toISOString(), "2027-01-08T08:00:00.000Z");
  assert.equal(buildBuckets(la).at(-1).key, "2027-01-14");
  assert.equal(bucketKey("2027-01-15T07:30:00Z", "day", "America/Los_Angeles"), "2027-01-14");
  assert.equal(bucketKey("2027-01-31T19:00:00Z", "month", "Asia/Kolkata"), "2027-02");
  assert.equal(weekdayIndex("2027-01-15T07:30:00Z", "America/Los_Angeles"), 3);
  assert.equal(hourOfDay("2027-01-15T07:30:00Z", "Asia/Kolkata"), 13);
});

test("days stay whole when the clocks change", () => {
  // New York moves from UTC-5 to UTC-4 on 14 March 2027, a 23-hour day.
  const range = resolveRange("7d", at("2027-03-17T16:00:00Z"), { timezone: "America/New_York" });
  const buckets = buildBuckets(range);
  assert.equal(buckets.length, 7);
  const spring = buckets.find((b) => b.key === "2027-03-14");
  assert.equal(spring.start.toISOString(), "2027-03-14T05:00:00.000Z");
  assert.equal(spring.end.toISOString(), "2027-03-15T03:59:59.999Z");
  assert.equal(hourOfDay("2027-03-14T06:59:00Z", "America/New_York"), 1);
  assert.equal(hourOfDay("2027-03-14T07:00:00Z", "America/New_York"), 3);
  for (const b of buckets) for (const edge of [b.start, b.end]) assert.equal(bucketKey(edge, "day", "America/New_York"), b.key);
  // A clock change at midnight itself (Beirut) still gives that day one bucket.
  const beirut = buildBuckets(resolveRange("7d", at("2027-03-30T12:00:00Z"), { timezone: "Asia/Beirut" })).map((b) => b.key);
  assert.equal(new Set(beirut).size, 7);
});

test("weeks begin on Monday and cover the whole period without gaps", () => {
  for (const timezone of ["UTC", "Pacific/Auckland", "America/Sao_Paulo", "Asia/Kolkata"]) {
    for (const key of ["7d", "90d", "365d"]) {
      const range = resolveRange(key, at("2027-04-07T11:15:00Z"), { timezone });
      for (const bucket of ["day", "week", "month"]) {
        const buckets = buildBuckets(range, bucket);
        const keys = new Set(buckets.map((b) => b.key));
        assert.equal(keys.size, buckets.length);
        assert.equal(buckets[0].start.getTime(), range.start.getTime());
        assert.equal(buckets.at(-1).end.getTime(), range.end.getTime());
        for (let i = 1; i < buckets.length; i += 1) assert.equal(buckets[i].start.getTime(), buckets[i - 1].end.getTime() + 1);
        for (let t = range.start.getTime(); t <= range.end.getTime(); t += 5 * 3_600_000) assert.ok(keys.has(bucketKey(new Date(t), bucket, timezone)));
      }
    }
  }
  assert.equal(bucketKey("2027-04-04T12:00:00Z", "week", "UTC"), "2027-03-29");
});

test("rows are loaded from early enough for any time zone", () => {
  const now = at("2027-01-14T20:00:00Z");
  const since = Date.parse(loadSince("30d", { now }));
  for (const timezone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) assert.ok(since <= resolveRange("30d", now, { timezone }).prevStart.getTime());
});

test("charts and the hour grid use the workspace's clock", () => {
  const range = resolveRange("7d", at("2027-01-15T12:00:00Z"), { timezone: "Asia/Kolkata", locale: "de-DE" });
  const deliveries = [{ id: "d1", channel: "email", status: "opened", sentAt: "2027-01-13T19:00:00Z", openedAt: "2027-01-13T19:10:00Z", openCount: 1 }];
  const series = deliverySeries(deliveries, range);
  assert.deepEqual(series.filter((r) => r.opens).map((r) => r.key), ["2027-01-14"]);
  assert.match(series[0].label, /9\. Jan/);
  const { matrix } = hourWeekdayMatrix(deliveries, "opens", range);
  assert.equal(matrix[3][0], 1);
  assert.equal(audienceSeries([{ createdAt: "2027-01-13T19:00:00Z" }], range).find((r) => r.added).key, "2027-01-14");
});

const sale = (id, contactId, revenue, currency, occurredAt = "2027-01-14T12:00:00Z") => ({ id, contactId, name: "order_completed", revenue, currency, occurredAt, source: "shopify" });
const click = (id, contactId, campaignId) => ({ id, contactId, campaignId, channel: "email", status: "clicked", to: `${contactId}@example.com`, sentAt: "2027-01-13T09:00:00Z", clickedAt: "2027-01-13T10:00:00Z", clickCount: 1 });

function sources(events, general = { timezone: "UTC", locale: "en-US", currency: "EUR" }) {
  return {
    general,
    campaigns: [{ id: "k1", name: "Winter", channel: "email", status: "sent", metrics: {} }],
    deliveries: [click("d1", "c1", "k1"), click("d2", "c2", "k1"), click("d3", "c3", "k1")],
    events,
    contacts: [],
    lists: [],
    listMembers: [],
  };
}

test("amounts in different currencies are never added together", () => {
  const events = [sale("e1", "c1", 100, "EUR"), sale("e2", "c2", 40, "USD"), sale("e3", "c3", 60, "USD"), sale("e4", null, 7, "GBP")];
  const now = at("2027-01-15T12:00:00Z");

  const p = prepareSources(sources(events));
  assert.equal(p.currency.currency, "EUR", "the workspace's currency wins over the most used one");
  assert.deepEqual(p.currency.currencies, ["EUR", "USD", "GBP"]);

  const revenue = runQuery({ metric: "revenue", dimension: "campaign", range: "7d" }, p, { now });
  assert.equal(revenue.value, 100);
  assert.equal(revenue.currency, "EUR");
  assert.deepEqual(revenue.others, [{ currency: "USD", total: 100 }]);
  assert.equal(runQuery({ metric: "conversions", dimension: "none", range: "7d" }, p, { now }).value, 3, "a sale in another currency still counts as one");

  const everything = runQuery({ metric: "total_revenue", dimension: "none", range: "7d" }, p, { now });
  assert.equal(everything.value, 100);
  assert.deepEqual(everything.others, [{ currency: "USD", total: 100 }, { currency: "GBP", total: 7 }]);

  assert.equal(attributionTotals(p.attributedRows).revenue, 100);
  assert.deepEqual(otherRevenue(p.attributedRows).map((o) => [o.currency, o.total]), [["USD", 100], ["GBP", 7]]);
  assert.deepEqual(creditsByCampaign(p).get("k1"), { key: "k1", conversions: 3, revenue: 100, others: { USD: 100 } });

  const { rows } = resultTable(revenue);
  assert.match(rows.at(-1).label, /^Not included: \$100 recorded in other currencies\.$/);
  assert.equal(rows.at(-1).value, null);
});

test("another currency can be asked for, and an unused one is ignored", () => {
  const events = [sale("e1", "c1", 100, "EUR"), sale("e2", "c2", 40, "usd"), sale("e3", "c3", 5, null)];
  const usd = prepareSources(sources(events), { currency: "USD" });
  assert.equal(usd.currency.currency, "USD");
  assert.equal(attributionTotals(usd.attributedRows).revenue, 40);
  // A sale without a currency belongs to the workspace's own.
  assert.deepEqual(otherRevenue(usd.attributedRows).map((o) => [o.currency, o.total]), [["EUR", 105]]);
  assert.equal(prepareSources(sources(events), { currency: "JPY" }).currency.currency, "EUR");
  // Nothing in the workspace's currency: the most used one, still alone.
  const dollars = prepareSources(sources([sale("e1", "c1", 9, "USD"), sale("e2", "c2", 1, "USD"), sale("e3", "c3", 3, "GBP")]));
  assert.equal(dollars.currency.currency, "USD");
  assert.equal(attributionTotals(dollars.attributedRows).revenue, 10);
  assert.equal(prepareSources(sources([])).currency.currency, "EUR");
});

test("numbers, money and dates follow the workspace", () => {
  const de = reportFormatters({ timezone: "Asia/Tokyo", locale: "de-DE", currency: "EUR" });
  assert.equal(de.number(12345.6), "12.346");
  assert.equal(de.percent(0.4123).replace(/\s/g, " "), "41,2 %");
  assert.equal(de.money(1234.5).replace(/\s/g, " "), "1.235 €");
  assert.equal(de.money(12.5, "USD").replace(/\s/g, " "), "12,50 $");
  assert.match(de.date("2027-01-14T20:00:00Z"), /15/);

  const us = reportFormatters();
  assert.equal(us.pts(0.014), "+1.4 pts");
  assert.equal(us.pts(-0.0004), "-0.04 pts");
  assert.equal(us.change(9, 8), "+13%");
  assert.equal(us.change(5, 0), null);
  assert.equal(us.percent(null), "—");
  assert.equal(us.percent(0.0042), "0.42%");
  assert.equal(us.metric(3, "number"), "3");
  assert.equal(us.relative("2027-01-14T18:00:00Z", Date.parse("2027-01-14T20:00:00Z")), "2 hours ago");
  assert.equal(us.relative(null), "—");
  assert.equal(us.otherCurrencies([{ currency: "EUR", total: 120 }, { currency: "GBP", total: 0 }]), "Not included: €120 recorded in other currencies.");
  assert.equal(us.otherCurrencies([]), "");
});

test("the send-time finding names the workspace's hour and weekday", () => {
  const campaigns = [];
  const deliveries = [];
  // 22:00 UTC on a Sunday is Monday 07:00 in Tokyo; the others went out at 05:00 UTC, 14:00 in Tokyo.
  for (let i = 0; i < 8; i += 1) {
    const sentAt = i < 4 ? `2027-01-${String(3 + i * 7).padStart(2, "0")}T22:00:00Z` : `2027-01-${String(5 + i).padStart(2, "0")}T05:00:00Z`;
    campaigns.push({ id: `k${i}`, name: `K${i}`, channel: "email", status: "sent", subject: "Hello", metrics: {}, sentAt });
    for (let j = 0; j < 30; j += 1) deliveries.push({ id: `${i}-${j}`, campaignId: `k${i}`, contactId: `c${j}`, channel: "email", status: "delivered", sentAt, openedAt: j < (i < 4 ? 20 : 8) ? sentAt : null });
  }
  const analysis = explainCampaign("k0", { campaigns, deliveries, format: reportFormatters({ timezone: "Asia/Tokyo", locale: "de-DE", currency: "EUR" }) });
  const finding = analysis.findings.find((f) => f.id === "send_time");
  assert.equal(finding.title, "Sent in the early morning (Mon 07:00)");
  assert.match(finding.detail, /66,7\s%/);
});

test("an emailed report reads the workspace's settings", async () => {
  const { db } = memoryDb({
    workspace_settings: [{ project_id: PROJECT, general: { timezone: "Asia/Kolkata", locale: "xx-not-a-locale-", currency: "INR" } }],
    contacts: [stamp({ id: "c1", email: "a@example.com", created_at: "2027-01-13T19:00:00Z" })],
  });
  const loaded = await loadServerSources(db, PROJECT, { since: "2027-01-01T00:00:00Z" });
  assert.deepEqual(loaded.general, { timezone: "Asia/Kolkata", locale: "en-US", currency: "INR" });
  const result = runQuery({ metric: "new_contacts", dimension: "day", range: "7d" }, prepareSources(loaded), { now: at("2027-01-15T12:00:00Z") });
  assert.deepEqual(result.rows.filter((r) => r.value).map((r) => r.key), ["2027-01-14"]);
  assert.equal(result.currency, "INR");
});

test("thirty thousand rows are placed quickly", () => {
  const range = resolveRange("365d", at("2027-01-15T12:00:00Z"), { timezone: "America/New_York" });
  const span = range.end.getTime() - range.start.getTime();
  const started = performance.now();
  for (let i = 0; i < 300_000; i += 1) bucketKey(new Date(range.start.getTime() + (span * i) / 300_000), "day", "America/New_York");
  assert.ok(performance.now() - started < 3000);
});
