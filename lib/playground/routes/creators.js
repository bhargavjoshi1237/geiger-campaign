// Stand-ins for the creators routes. Payouts and link totals are added up in memory with the app's own ledger;
// looking up profiles and emailing creators is switched off.

import { PLAYGROUND_USER } from "../db.js";
import { change, find, invalid, listOf, missing, now, off, PROJECT, SENDING_OFF, table, uuid } from "./demo.js";
import { buildPayoutDrafts, isPeriod, moneyTotals, payoutsCsv, payoutTotals, round2 } from "../../creators/ledger.js";

const NO_LOOKUP = "The demo doesn't look up real profiles.";

function codeAvailable({ params, query }) {
  const code = String(query.code || "").trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(code)) return invalid("Codes are 2–40 letters, numbers, dashes or underscores.");
  const taken = listOf("affiliate_links", params.projectId).some((l) => l.code.toLowerCase() === code.toLowerCase() && l.id !== query.exceptId);
  return { code, available: !taken };
}

function recomputeLinks({ params, body }) {
  const links = (body?.linkIds || []).map((id) => find("affiliate_links", params.projectId, id)).filter(Boolean);
  if (!links.length) return invalid("Send at least one link.");
  const conversions = listOf("affiliate_conversions", params.projectId).filter((c) => c.status !== "rejected");
  for (const link of links) {
    const mine = conversions.filter((c) => c.affiliate_link_id === link.id);
    const totals = moneyTotals(mine, link.currency);
    const main = totals.find((t) => t.currency === link.currency);
    change(link, { conversions: mine.length, revenue: main?.revenue || 0, commission_earned: main?.commission || 0, metadata: { ...link.metadata, totals } });
  }
  return { links: links.map(({ id, clicks, conversions: count, revenue, commission_earned, last_click_at, metadata }) => ({ id, clicks, conversions: count, revenue, commission_earned, last_click_at, totals: metadata.totals })) };
}

function stopOutreach({ params }) {
  const row = find("creator_outreach", params.projectId, params.outreachId);
  return row ? { outreach: change(row, { status: "paused" }) } : missing("Sequence not found.");
}

function generatePayouts({ params, body }) {
  const { projectId } = params;
  const period = String(body?.period || "");
  if (!isPeriod(period)) return invalid("Choose a month to pay out (YYYY-MM).");
  const conversions = listOf("affiliate_conversions", projectId);
  const collaborations = listOf("collaborations", projectId);
  const pending = listOf("payouts", projectId).filter((p) => p.period === period && p.status === "pending");
  const result = { period, created: 0, updated: 0, total: 0, payouts: [] };
  for (const draft of buildPayoutDrafts({ conversions, collaborations, period })) {
    let payout = pending.find((p) => p.creator_id === draft.creatorId && p.currency === draft.currency);
    const before = Number(payout?.amount || 0);
    if (payout) result.updated += 1;
    else {
      const at = now();
      payout = { id: uuid(), project_id: projectId, creator_id: draft.creatorId, period, currency: draft.currency, status: "pending", method: "", reference: "", notes: "", approved_at: null, paid_at: null, metadata: {}, created_by: PLAYGROUND_USER.id, created_at: at, updated_at: at, deleted_at: null };
      table("payouts").unshift(payout);
      result.created += 1;
    }
    const lines = new Set([...draft.conversionIds, ...draft.collaborationIds]);
    for (const row of [...conversions, ...collaborations]) if (lines.has(row.id)) row.payout_id = payout.id;
    const onIt = (row) => row.payout_id === payout.id;
    change(payout, payoutTotals({ conversions: conversions.filter(onIt), collaborations: collaborations.filter(onIt) }));
    result.total = round2(result.total + payout.amount - before);
    result.payouts.push(payout);
  }
  return result;
}

function exportPayouts({ params, query }) {
  const rows = listOf("payouts", params.projectId)
    .filter((p) => (!query.period || p.period === query.period) && (!query.status || p.status === query.status))
    .sort((a, b) => b.period.localeCompare(a.period));
  const csv = payoutsCsv(rows, new Map(table("creators").map((c) => [c.id, c])));
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8" } });
}

const BASE = `${PROJECT}/creators`;

export const creatorsRoutes = [
  ["POST", `${BASE}/lookup`, off(NO_LOOKUP)],
  ["GET", `${BASE}/links/code-available`, codeAvailable],
  ["POST", `${BASE}/links/recompute`, recomputeLinks],
  ["POST", `${BASE}/outreach/:outreachId/start`, off(`${SENDING_OFF} The sequence stays as it is.`)],
  ["POST", `${BASE}/outreach/:outreachId/stop`, stopOutreach],
  ["POST", `${BASE}/payouts/generate`, generatePayouts],
  ["GET", `${BASE}/payouts/export`, exportPayouts],
  ["POST", `${BASE}/ugc/:ugcId/request-rights`, off()],
  ["POST", `${BASE}/:creatorId/refresh`, off(NO_LOOKUP)],
];
