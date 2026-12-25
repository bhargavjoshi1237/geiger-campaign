import { randomUUID } from "node:crypto";
import { recordEvent } from "@/lib/events/record";
import { pagedSelect } from "@/lib/crm/paging";
import { applyRefund, basisOf, changeUnpaid, findConversions, isSameOrder, keyInStore, orderNames, propsOf } from "./conversions";
import { conversionAmounts, moneyTotals, round2 } from "./ledger";

// Affiliate attribution (server-only, service-role db). /a/<code> counts the click, records an
// `affiliate_click` event, sets a first-party cookie and redirects with UTM, gc_ref and the click's id. The
// worker sweep then turns `order_completed` events that carry the code (landing page, property, cookie, UTM
// or discount code), or follow a recent click by the same visitor, into affiliate_conversions. One order is one
// conversion however many copies of it arrive: the store's copy wins over the site's server, and that over the
// site's script. A match that rests on something a browser said waits for a person.

export const ATTRIBUTION_COOKIE = "gc_aff";
const DAY = 86_400_000;
const ORDER_EVENTS = ["order_completed", "order_placed"];
const REFUND_EVENTS = ["order_refunded", "order_cancelled"];
const CURSOR_JOB = "affiliate_attribution";
// Orders whose clicks are looked up at once, which keeps the request short.
const CLICK_CHUNK = 50;
const BOT_UA = /bot|crawler|spider|preview|facebookexternalhit|slackbot|whatsapp|telegram|discord|linkedinbot|embedly|curl|wget/i;

const pick = (obj, keys) => {
  for (const key of keys) {
    const value = obj?.[key];
    if (value != null && value !== "") return Array.isArray(value) ? value[0] : value;
  }
  return null;
};

const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export function isLikelyBot(userAgent) {
  return !userAgent || BOT_UA.test(userAgent);
}

export async function findLinkByCode(db, code) {
  const clean = String(code || "").trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(clean)) return null;
  const { data, error } = await db
    .from("affiliate_links")
    .select("*")
    .ilike("code", clean.replace(/[%_\\]/g, (c) => "\\" + c))
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[creators.attribution.findLink]", error.message);
    return null;
  }
  return data;
}

// The destination with campaign UTM (kept when the URL already has its own), the gc_ref code, and the click with the
// days it counts, which the site script keeps.
export function affiliateDestination(link, clickId) {
  let url;
  try {
    url = new URL(link.destination_url);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const utm = {
    utm_source: link.metadata?.utmSource || "creator",
    utm_medium: "affiliate",
    utm_campaign: slug(link.name) || link.code.toLowerCase(),
    utm_content: link.code,
  };
  for (const [key, value] of Object.entries(utm)) if (!url.searchParams.has(key)) url.searchParams.set(key, value);
  url.searchParams.set("gc_ref", link.code);
  url.searchParams.set("gc_click", clickId);
  url.searchParams.set("gc_days", String(link.attribution_window_days || 30));
  return url.toString();
}

export const newClickId = () => randomUUID();

// Counts a human click and records it under the id the cookie and the destination carry.
export async function recordAffiliateClick(db, { link, request, destination, clickId }) {
  const userAgent = request.headers.get("user-agent") || "";
  if (isLikelyBot(userAgent)) return { counted: false };
  const incoming = new URL(request.url).searchParams;
  const utm = Object.fromEntries(
    ["source", "medium", "campaign", "content", "term"].map((k) => [k, incoming.get(`utm_${k}`)]).filter(([, v]) => v),
  );
  const [{ error }] = await Promise.all([
    db.rpc("affiliate_link_click", { p_link: link.id }),
    recordEvent(db, {
      projectId: link.project_id,
      anonymousId: clickId,
      name: "affiliate_click",
      source: "web",
      properties: { code: link.code, linkId: link.id, creatorId: link.creator_id, destination, clickId },
      url: request.url,
      referrer: request.headers.get("referer") || null,
      utm,
    }),
  ]);
  if (error) console.error("[creators.attribution.click]", error.message);
  return { counted: true };
}

// --- Attribution sweep ---------------------------------------------------------------------------

// What an order says about the creator behind it, the most direct first.
function signalsOf(event) {
  const p = propsOf(event);
  const signals = [];
  const direct = pick(p, ["affiliate_code", "affiliateCode", "gc_ref", "ref", "referral_code", "referralCode"]);
  if (direct) signals.push({ code: String(direct), via: "code", click: p.gc_click, landedAt: p.gc_landed_at });
  const cookie = pick(p, [ATTRIBUTION_COOKIE, "affiliate_cookie", "attribution_cookie"]);
  if (cookie) {
    const [code, click] = String(cookie).split(".");
    signals.push({ code, via: "cookie", click });
  }
  const utm = event.utm && typeof event.utm === "object" ? event.utm : {};
  const tagged = (utm.medium || utm.utm_medium) === "affiliate" ? utm.content || utm.utm_content : null;
  if (tagged) signals.push({ code: String(tagged), via: "utm" });
  const discounts = ["coupon_code", "couponCode", "discount_code", "discountCode", "coupon", "coupon_codes", "discount_codes"].flatMap((key) => p[key] ?? []);
  for (const discount of new Set(discounts.map((d) => String(d).trim().toUpperCase()).filter(Boolean))) signals.push({ discount, via: "discount_code" });
  return signals;
}

const clickIdsOf = (event) => signalsOf(event).map((s) => s.click).filter(Boolean);

const revenueOf = (event) => {
  if (event.revenue != null) return Number(event.revenue) || 0;
  return Number(pick(propsOf(event), ["total", "revenue", "value", "amount", "subtotal"])) || 0;
};

async function loadCursor(db, now) {
  const { data } = await db.from("creator_worker_cursors").select("*").eq("job", CURSOR_JOB).maybeSingle();
  return data || { job: CURSOR_JOB, cursor_at: new Date(now.getTime() - 30 * DAY).toISOString(), cursor_id: null };
}

async function saveCursor(db, cursor) {
  const { error } = await db
    .from("creator_worker_cursors")
    .upsert({ job: CURSOR_JOB, cursor_at: cursor.cursor_at, cursor_id: cursor.cursor_id, updated_at: new Date().toISOString() }, { onConflict: "job" });
  if (error) console.error("[creators.attribution.cursor]", error.message);
}

const quoted = (value) => `"${String(value).replace(/["\\]/g, (c) => `\\${c}`)}"`;

// Clicks the orders name, or by the visitors (anonymous id) or contacts behind them, newest first. Throws when they can't be
// read: without them an order would be passed over and its creator never paid.
async function loadClicks(db, events) {
  const clicks = new Map();
  const since = new Date(Date.now() - 365 * DAY).toISOString();
  for (let i = 0; i < events.length; i += CLICK_CHUNK) {
    const chunk = events.slice(i, i + CLICK_CHUNK);
    const projects = [...new Set(chunk.map((e) => e.project_id))];
    for (const column of ["contact_id", "anonymous_id"]) {
      const ids = [...new Set(chunk.flatMap((e) => [e[column], ...(column === "anonymous_id" ? clickIdsOf(e) : [])]).filter((id) => id && String(id).length <= 200))];
      if (!ids.length) continue;
      const { data, error } = await pagedSelect(
        () =>
          db
            .from("tracked_events")
            .select("id, contact_id, anonymous_id, properties, occurred_at, project_id")
            .eq("name", "affiliate_click")
            .in("project_id", projects)
            .filter(column, "in", `(${ids.map(quoted).join(",")})`)
            .gte("occurred_at", since)
            .order("occurred_at", { ascending: false })
            .order("id"),
        20_000,
      );
      if (error) throw new Error(error.message);
      for (const click of data) clicks.set(click.id, click);
    }
  }
  return [...clicks.values()].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
}

// The link an order belongs to -> { link, via, trusted } or null. `trusted` is false when only a browser says so: every
// event sent with the public key, and every click tied to a visitor, which is done with that key too.
export function matchConversion(event, { byCode, byDiscount, linksById, clicks }) {
  const at = Date.parse(event.occurred_at);
  const inWindow = (link, since) => Number.isNaN(since) || at - since <= (link.attribution_window_days || 30) * DAY;
  for (const signal of signalsOf(event)) {
    const link = signal.code ? byCode.get(signal.code.toLowerCase()) : byDiscount.get(`${event.project_id}|${signal.discount}`);
    if (!link || link.project_id !== event.project_id) continue;
    const click = signal.click && clicks.find((c) => c.anonymous_id === signal.click && c.project_id === event.project_id);
    if (!inWindow(link, Date.parse(click?.occurred_at || signal.landedAt || ""))) continue;
    return { link, via: signal.via, trusted: !fromBrowser(event) };
  }
  for (const click of clicks) {
    if (click.project_id !== event.project_id) continue;
    const sameVisitor =
      (event.contact_id && click.contact_id === event.contact_id) || (event.anonymous_id && click.anonymous_id === event.anonymous_id);
    if (!sameVisitor) continue;
    const link = linksById.get(click.properties?.linkId);
    const clickedAt = Date.parse(click.occurred_at);
    if (link && clickedAt <= at && inWindow(link, clickedAt)) return { link, via: "click", trusted: false };
  }
  return null;
}

// Recomputes conversions / revenue / commission on the given links from their conversion rows.
export async function recomputeLinkRollups(db, linkIds) {
  const all = [...new Set(linkIds)].filter(Boolean);
  let ok = true;
  for (let i = 0; i < all.length; i += 100) {
    const ids = all.slice(i, i + 100);
    const { data: links, error: linksError } = await db.from("affiliate_links").select("id, currency, metadata").in("id", ids);
    const { data, error: rowsError } = await pagedSelect(
      () =>
        db
          .from("affiliate_conversions")
          .select("affiliate_link_id, revenue, commission, currency, status, orderCurrency:metadata->>orderCurrency")
          .in("affiliate_link_id", ids)
          .is("deleted_at", null)
          .neq("status", "rejected")
          .order("id", { ascending: true }),
      200_000,
    );
    const error = linksError || rowsError;
    // Without every row the totals would be wrong, so keep the old ones.
    if (error) {
      console.error("[creators.attribution.rollups]", error.message);
      ok = false;
      continue;
    }
    const totals = linkTotals(links, data);
    const saved = await Promise.all(
      links.map((link) => {
        const { totals: perCurrency, ...columns } = totals.get(link.id);
        return db.from("affiliate_links").update({ ...columns, metadata: { ...(link.metadata || {}), totals: perCurrency } }).eq("id", link.id);
      }),
    );
    if (saved.some((r) => r.error)) ok = false;
  }
  return ok;
}

// Map(link id -> { conversions, revenue, commission_earned, totals }) from conversion rows. The two amounts are in the
// link's own currency; `totals` has every currency. Pure.
export function linkTotals(links, rows) {
  const own = new Map(links.map((l) => [l.id, []]));
  for (const row of rows || []) if (row.status !== "rejected") own.get(row.affiliate_link_id)?.push(row);
  return new Map(
    links.map((l) => {
      const currency = l.currency || "USD";
      const totals = moneyTotals(own.get(l.id), currency);
      const main = totals.find((t) => t.currency === currency);
      return [l.id, { conversions: own.get(l.id).length, revenue: main?.revenue || 0, commission_earned: main?.commission || 0, totals }];
    }),
  );
}

// Anyone can send events with the public key on a customer's site, so an order from there is only a claim:
// it waits for a person to approve it, gives way to the store's own record, and can't refund anything.
const fromBrowser = (event) => event.source === "web";

export const waitsForPerson = (row) => Boolean(row.metadata?.browser || row.metadata?.browserMatch) || row.attributed_via === "click";

const RANK = { web: 0, api: 1, commerce: 2 };
const rankOf = (row) => RANK[row.metadata?.source ?? (row.metadata?.browser ? "web" : "commerce")] ?? 1;

const ORDER_COLUMNS = "id, project_id, store_id, contact_id, external_id, number, total, refunded_amount, currency, status, placed_at";

// The stored order behind each event -> Map(event id -> order). A site's script or server knows an order by the
// store's id or by its number.
async function loadOrders(db, events) {
  const read = async (column, values, projectId = null) => {
    const rows = [];
    const list = [...new Set(values)].filter((v) => /^[\w#.:/-]{1,80}$/.test(v));
    for (let i = 0; i < list.length; i += 100) {
      let query = db.from("orders").select(ORDER_COLUMNS).in(column, list.slice(i, i + 100)).is("deleted_at", null);
      if (projectId) query = query.eq("project_id", projectId);
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      rows.push(...(data || []));
    }
    return rows;
  };
  const found = new Map();
  const own = events.filter((e) => e.source === "commerce" && /^[0-9a-f-]{36}$/i.test(String(propsOf(e).order_id)));
  const byId = new Map((await read("id", own.map((e) => String(propsOf(e).order_id)))).map((o) => [o.id, o]));
  for (const e of own) if (byId.has(propsOf(e).order_id)) found.set(e.id, byId.get(propsOf(e).order_id));

  const others = events.filter((e) => e.source !== "commerce");
  for (const projectId of new Set(others.map((e) => e.project_id))) {
    const mine = others.filter((e) => e.project_id === projectId).map((e) => ({ e, said: [...orderNames(e).numbers] }));
    const said = mine.flatMap((m) => m.said);
    const byExternalId = await read("external_id", said, projectId);
    const byNumber = await read("number", said.flatMap((n) => [n, `#${n}`]), projectId);
    for (const { e, said: names } of mine) {
      const near = (a, b) => Math.abs(Date.parse(a.placed_at) - Date.parse(e.occurred_at)) - Math.abs(Date.parse(b.placed_at) - Date.parse(e.occurred_at));
      const order = byExternalId.filter((o) => names.includes(o.external_id)).sort(near)[0] || byNumber.filter((o) => names.includes(String(o.number).replace(/^#/, ""))).sort(near)[0];
      if (order) found.set(e.id, order);
    }
  }
  return found;
}

// The conversion an order event stands for. The stored order's values count over what the event says.
function conversionRow(event, { order, names, link, via, trusted, refundedTotal = 0, now }) {
  const flat = link.commission?.kind === "flat";
  const terms = { kind: flat ? "flat" : "percent", value: Number(link.commission?.value) || 0 };
  const orderTotal = round2(order ? order.total : revenueOf(event));
  const orderCurrency = String(order?.currency || event.currency || propsOf(event).currency || link.currency || "USD").toUpperCase();
  const currency = flat ? link.currency || "USD" : orderCurrency;
  const refunded = order ? Number(order.refunded_amount) || 0 : refundedTotal;
  const amounts = conversionAmounts({ terms, orderTotal, refundedTotal: refunded });
  const lost = order?.status === "cancelled" ? "order_cancelled" : amounts.full || order?.status === "refunded" ? "order_refunded" : null;
  const confirmed = Boolean(order) || !fromBrowser(event);
  return {
    project_id: event.project_id,
    affiliate_link_id: link.id,
    creator_id: link.creator_id,
    tracked_event_id: event.id,
    contact_id: event.contact_id || order?.contact_id || null,
    order_external_id: names.externalId,
    revenue: amounts.revenue,
    commission: amounts.commission,
    currency,
    attributed_via: via,
    status: lost ? "rejected" : "pending",
    occurred_at: event.occurred_at,
    metadata: {
      code: link.code,
      source: order ? "commerce" : event.source || "api",
      terms,
      orderTotal,
      refundedTotal: refunded,
      ...(orderCurrency !== currency ? { orderCurrency } : {}),
      ...(names.storeId ? { storeId: names.storeId } : {}),
      ...(names.number ? { orderNumber: String(names.number) } : {}),
      ...(confirmed ? {} : { browser: true }),
      ...(confirmed && !trusted ? { browserMatch: true } : {}),
      ...(lost ? { rejectedReason: lost, rejectedAt: now.toISOString() } : {}),
    },
  };
}

// A better copy of an order that already has a conversion: its values replace the old ones. The creator changes only
// when this copy names one itself, and not once it's on a payout -> the links whose totals changed.
async function improveConversion(db, existing, { event, order, names, match, linksById, now }) {
  const before = existing.affiliate_link_id;
  const make = (current) => {
    const { browser, browserMatch, orderCurrency, rejectedReason, rejectedAt, ...meta } = current.metadata || {};
    const takeOver = match?.trusted && !current.payout_id && (current.status === "pending" || waitsForPerson(current));
    const moved = takeOver && match.link.id !== current.affiliate_link_id;
    const own = linksById.get(current.affiliate_link_id);
    const kept = {
      id: current.affiliate_link_id,
      creator_id: current.creator_id,
      code: meta.code,
      commission: meta.terms || own?.commission || basisOf(current).terms,
      currency: own?.currency || current.currency,
    };
    const row = conversionRow(event, {
      order,
      names,
      link: moved ? match.link : kept,
      via: takeOver ? match.via : current.attributed_via,
      trusted: takeOver || !waitsForPerson(current),
      refundedTotal: meta.refundedTotal,
      now,
    });
    // A person's decision stands, unless the order turns out to be another creator's.
    const status = moved || row.status === "rejected" ? row.status : current.status;
    const why = status === "rejected" && row.status !== "rejected" ? { rejectedReason, rejectedAt } : {};
    return { ...row, status, metadata: { ...meta, ...why, ...row.metadata } };
  };
  const saved = await changeUnpaid(db, existing.id, make, "order_value");
  if (!saved) return [];
  Object.assign(existing, saved);
  return [before, saved.affiliate_link_id];
}

// Refunds and cancellations the sweep won't see, because the store import records them as old.
export async function applyRefunds(db, events) {
  const links = [];
  for (const event of events) links.push(...(await applyRefund(db, event)));
  if (links.length) await recomputeLinkRollups(db, links);
}

// A value the database refuses is refused every time; anything else (a lost connection, say) may pass on the next run.
const isRefused = (error) => /^2[23]/.test(String(error?.code || ""));

export async function sweepAffiliateAttribution(db, { now = new Date(), deadline = Infinity, limit = 500 } = {}) {
  const { data: links, error } = await pagedSelect(() => db.from("affiliate_links").select("*").is("deleted_at", null).order("id", { ascending: true }), 20_000);
  if (error) {
    console.error("[creators.attribution.links]", error.message);
    return { error: "load_failed" };
  }
  const cursor = await loadCursor(db, now);
  if (!links?.length) {
    await saveCursor(db, { cursor_at: now.toISOString(), cursor_id: null });
    return { scanned: 0, attributed: 0 };
  }

  const active = links.filter((l) => l.status === "active");
  const byCode = new Map(active.map((l) => [l.code.toLowerCase(), l]));
  const byDiscount = new Map(active.filter((l) => l.discount_code).map((l) => [`${l.project_id}|${l.discount_code.toUpperCase()}`, l]));
  const linksById = new Map(active.map((l) => [l.id, l]));
  const allLinks = new Map(links.map((l) => [l.id, l]));
  const projectIds = [...new Set(links.map((l) => l.project_id))];

  const { data: batch, error: eventsError } = await db
    .from("tracked_events")
    .select("id, project_id, contact_id, anonymous_id, name, source, properties, revenue, currency, utm, occurred_at, created_at")
    .in("project_id", projectIds)
    .in("name", [...ORDER_EVENTS, ...REFUND_EVENTS])
    .gte("created_at", cursor.cursor_at)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(limit);
  if (eventsError) {
    console.error("[creators.attribution.events]", eventsError.message);
    return { error: "events_failed" };
  }
  const events = (batch || []).filter((e) => !(e.created_at === cursor.cursor_at && cursor.cursor_id && e.id <= cursor.cursor_id));

  const sales = events.filter((e) => ORDER_EVENTS.includes(e.name));
  let clicks;
  let orders;
  const known = [];
  try {
    clicks = await loadClicks(db, sales);
    orders = await loadOrders(db, events.filter((e) => sales.includes(e) || !fromBrowser(e)));
    for (const projectId of new Set(sales.map((e) => e.project_id))) {
      known.push(...(await findConversions(db, projectId, sales.filter((e) => e.project_id === projectId).map((e) => orderNames(e, orders.get(e.id))))));
    }
  } catch (e) {
    console.error("[creators.attribution.load]", e.message);
    return { error: "load_failed" };
  }
  const touched = [];
  const summary = { scanned: 0, attributed: 0, refunded: 0 };
  // The cursor only moves past events that were handled, so running out of time loses none.
  let last = events.length ? null : batch?.[batch.length - 1] || null;

  for (const event of events) {
    if (Date.now() > deadline) break;
    const before = last;
    last = event;
    summary.scanned += 1;
    if (REFUND_EVENTS.includes(event.name)) {
      if (fromBrowser(event)) continue;
      try {
        const changed = await applyRefund(db, event, { order: orders.get(event.id), now });
        summary.refunded += changed.length;
        touched.push(...changed);
      } catch (e) {
        console.error("[creators.attribution.refund]", e.message);
        if (isRefused(e)) continue;
        last = before;
        break;
      }
      continue;
    }
    const match = matchConversion(event, { byCode, byDiscount, linksById, clicks });
    const order = orders.get(event.id) || null;
    const names = orderNames(event, order);
    const existing = known.filter((row) => row.project_id === event.project_id && isSameOrder(row, names)).sort((a, b) => rankOf(b) - rankOf(a))[0];
    if (existing) {
      const rank = order ? RANK.commerce : (RANK[event.source] ?? 1);
      const better = rank > rankOf(existing) || (rank === rankOf(existing) && match?.trusted && waitsForPerson(existing));
      if (!better) continue;
      try {
        touched.push(...(await improveConversion(db, existing, { event, order, names, match, linksById: allLinks, now })));
      } catch (e) {
        console.error("[creators.attribution.improve]", e.message);
        if (isRefused(e)) continue;
        last = before;
        break;
      }
      continue;
    }
    if (!match) continue;
    const row = conversionRow(event, { order, names, ...match, now });
    const taken = known.some((r) => r.project_id === event.project_id && r.order_external_id === row.order_external_id);
    if (taken && names.storeId) row.order_external_id = keyInStore(row.order_external_id, names.storeId);
    const { data: inserted, error: insertError } = await db.from("affiliate_conversions").insert(row).select("*").single();
    if (insertError && insertError.code !== "23505") {
      console.error("[creators.attribution.insert]", insertError.message);
      if (!isRefused(insertError)) {
        last = before;
        break;
      }
    }
    if (!insertError) {
      known.push(inserted);
      summary.attributed += 1;
      touched.push(match.link.id);
    }
  }

  await recomputeLinkRollups(db, touched);
  if (last) await saveCursor(db, { cursor_at: last.created_at, cursor_id: last.id });
  summary.approved = await autoApproveConversions(db, { now, links: linksById });
  return summary;
}

// Pending conversions past their link's hold period (commission.holdDays > 0) are approved, except those that rest on a browser's word.
export async function autoApproveConversions(db, { now = new Date(), links }) {
  const holding = [...links.values()].filter((l) => Number(l.commission?.holdDays) > 0);
  if (!holding.length) return 0;
  // Oldest first, so conversions with a long hold can't keep others from being looked at.
  const { data: pending, error: listError } = await pagedSelect(
    () =>
      db
        .from("affiliate_conversions")
        .select("id, affiliate_link_id, attributed_via, occurred_at, metadata")
        .in("affiliate_link_id", holding.map((l) => l.id))
        .eq("status", "pending")
        .is("payout_id", null)
        .is("deleted_at", null)
        .order("occurred_at")
        .order("id"),
    20_000,
  );
  if (listError) console.error("[creators.attribution.pending]", listError.message);
  const due = (pending || []).filter((c) => {
    const link = links.get(c.affiliate_link_id);
    return link && !waitsForPerson(c) && Date.parse(c.occurred_at) <= now.getTime() - Number(link.commission.holdDays) * DAY;
  });
  let approved = 0;
  for (let i = 0; i < due.length; i += 100) {
    const batch = due.slice(i, i + 100).map((c) => c.id);
    const { error } = await db.from("affiliate_conversions").update({ status: "approved", approved_at: now.toISOString() }).in("id", batch).eq("status", "pending");
    if (error) {
      console.error("[creators.attribution.approve]", error.message);
      break;
    }
    approved += batch.length;
  }
  return approved;
}
