import { ApiError, badRequest } from "@/lib/server/http";
import { pagedSelect } from "@/lib/crm/paging";
import { buildPayoutDrafts, isPeriod, payoutTotals, payoutsCsv, periodEnd, round2 } from "./ledger";

// Payout ledger generation and export (server-only, user-scoped db so RLS applies). Generation collects
// approved conversions and completed collaboration fees up to the end of the period that aren't on a
// payout yet, and puts them on the creator's pending payout for that period (or opens one). A payout's
// amount is always added up from the lines that really are on it, so two runs can't pay a line twice.

const MAX_LINES = 50_000;
const CHUNK = 100;
const CONVERSION_COLUMNS = "id, creator_id, status, payout_id, revenue, commission, currency, occurred_at, metadata";
const COLLAB_COLUMNS = "id, creator_id, status, payout_id, fee, currency, campaign_name, completed_at, updated_at";

async function loadOwed(db, projectId, period) {
  const [conversions, collaborations] = await Promise.all([
    pagedSelect(
      () =>
        db
          .from("affiliate_conversions")
          .select(CONVERSION_COLUMNS)
          .eq("project_id", projectId)
          .eq("status", "approved")
          .is("payout_id", null)
          .is("deleted_at", null)
          .lt("occurred_at", periodEnd(period))
          .order("id", { ascending: true }),
      MAX_LINES,
    ),
    pagedSelect(
      () =>
        db
          .from("collaborations")
          .select(COLLAB_COLUMNS)
          .eq("project_id", projectId)
          .eq("status", "completed")
          .is("payout_id", null)
          .is("deleted_at", null)
          .gt("fee", 0)
          .order("id", { ascending: true }),
      MAX_LINES,
    ),
  ]);
  if (conversions.error || collaborations.error) throw new ApiError(500, "Couldn't load what's owed.");
  return { conversions: conversions.data, collaborations: collaborations.data };
}

// Puts lines on a payout, only while they're still owed and on none: a refund may reject one in the meantime.
async function claimLines(db, table, ids, payoutId, status) {
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { error } = await db.from(table).update({ payout_id: payoutId }).in("id", ids.slice(i, i + CHUNK)).eq("status", status).is("payout_id", null).is("deleted_at", null);
    if (error) {
      console.error(`[creators.payouts.claim.${table}]`, error.message);
      return false;
    }
  }
  return true;
}

async function releaseLines(db, table, ids, payoutId) {
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { error } = await db.from(table).update({ payout_id: null }).in("id", ids.slice(i, i + CHUNK)).eq("payout_id", payoutId);
    if (error) console.error(`[creators.payouts.release.${table}]`, error.message);
  }
}

// Sets an unpaid payout's amount and summary from its lines -> the payout, or null when it's no longer in one of
// `statuses`. One that ended up empty is removed, unless `change` says why it did.
async function settlePayout(db, payout, { statuses = ["pending"], change = null } = {}) {
  const [conversions, collaborations] = await Promise.all([
    pagedSelect(() => db.from("affiliate_conversions").select(CONVERSION_COLUMNS).eq("payout_id", payout.id).is("deleted_at", null).order("id", { ascending: true }), MAX_LINES),
    pagedSelect(() => db.from("collaborations").select(COLLAB_COLUMNS).eq("payout_id", payout.id).is("deleted_at", null).order("id", { ascending: true }), MAX_LINES),
  ]);
  if (conversions.error || collaborations.error) throw new ApiError(500, "Couldn't add up a payout. Generate again to fix its total.");
  const totals = payoutTotals({ conversions: conversions.data, collaborations: collaborations.data });
  const empty = !change && !conversions.data.length && !collaborations.data.length;
  const noted = change ? { metadata: { ...(payout.metadata || {}), changes: [...(payout.metadata?.changes || []), change] } } : {};
  const { data, error } = await db
    .from("payouts")
    .update(empty ? { deleted_at: new Date().toISOString() } : { ...totals, ...noted })
    .eq("id", payout.id)
    .in("status", statuses)
    .select("*")
    .maybeSingle();
  if (error) throw new ApiError(500, "Couldn't add up a payout. Generate again to fix its total.");
  return empty ? null : data;
}

export async function payoutStatus(db, id) {
  const { data, error } = await db.from("payouts").select("status").eq("id", id).maybeSingle();
  if (error) throw new ApiError(500, "Couldn't load a payout.");
  return data?.status || null;
}

// Adds an unpaid payout up again after one of its orders changed, and keeps why on it. -> false once it's paid.
export async function recalculatePayout(db, id, change) {
  const { data: payout, error } = await db.from("payouts").select("*").eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) throw new ApiError(500, "Couldn't load a payout.");
  if (!payout) return true;
  const settled = await settlePayout(db, payout, { statuses: ["pending", "approved"], change: { at: new Date().toISOString(), ...change } });
  return Boolean(settled) || (await payoutStatus(db, id)) !== "paid";
}

export async function generatePayouts(db, { projectId, period, userId = null }) {
  if (!isPeriod(period)) throw badRequest("Choose a month to pay out (YYYY-MM).");
  const [owed, pending] = await Promise.all([
    loadOwed(db, projectId, period),
    pagedSelect(() => db.from("payouts").select("*").eq("project_id", projectId).eq("period", period).eq("status", "pending").is("deleted_at", null).order("id", { ascending: true }), MAX_LINES),
  ]);
  if (pending.error) throw new ApiError(500, "Couldn't load this month's payouts.");

  const drafts = buildPayoutDrafts({ ...owed, period });
  const existing = new Map(pending.data.map((p) => [`${p.creator_id}|${p.currency}`, p]));
  const results = [];
  let created = 0;
  let updated = 0;
  let added = 0;

  for (const draft of drafts) {
    const prior = existing.get(`${draft.creatorId}|${draft.currency}`);
    let payout = prior;
    if (!payout) {
      const { data, error } = await db
        .from("payouts")
        .insert({ project_id: projectId, creator_id: draft.creatorId, period, amount: 0, currency: draft.currency, status: "pending", lines: {}, created_by: userId })
        .select("*")
        .single();
      if (error) throw new ApiError(500, "Couldn't create a payout.");
      payout = data;
    }
    const claimed = [
      await claimLines(db, "affiliate_conversions", draft.conversionIds, payout.id, "approved"),
      await claimLines(db, "collaborations", draft.collaborationIds, payout.id, "completed"),
    ];
    const settled = await settlePayout(db, payout);
    // Approved or cancelled by someone else meanwhile: put these lines back for the next run.
    if (!settled) {
      await releaseLines(db, "affiliate_conversions", draft.conversionIds, payout.id);
      await releaseLines(db, "collaborations", draft.collaborationIds, payout.id);
    } else {
      added = round2(added + Number(settled.amount) - Number(prior?.amount || 0));
      results.push(settled);
      if (prior) updated += 1;
      else created += 1;
    }
    if (claimed.includes(false)) throw new ApiError(500, "Some lines couldn't be added. Generate again to pick them up.");
  }

  return { period, created, updated, total: added, payouts: results };
}

export async function exportPayoutsCsv(db, { projectId, period = null, status = null }) {
  const { data: payouts, error } = await pagedSelect(() => {
    let query = db.from("payouts").select("*").eq("project_id", projectId).is("deleted_at", null);
    if (period && isPeriod(period)) query = query.eq("period", period);
    if (status && ["pending", "approved", "paid"].includes(status)) query = query.eq("status", status);
    return query.order("period", { ascending: false }).order("id", { ascending: true });
  }, MAX_LINES);
  if (error) throw new ApiError(500, "Couldn't load payouts.");
  const creatorIds = [...new Set(payouts.map((p) => p.creator_id))];
  const creators = new Map();
  for (let i = 0; i < creatorIds.length; i += CHUNK) {
    const { data } = await db.from("creators").select("id, name, email").eq("project_id", projectId).in("id", creatorIds.slice(i, i + CHUNK));
    for (const c of data || []) creators.set(c.id, c);
  }
  return payoutsCsv(payouts, creators);
}
