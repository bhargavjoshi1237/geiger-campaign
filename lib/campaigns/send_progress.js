// Progress of one send job, read from its recipient rows (isomorphic), so counters stay right after a
// pause, a retry or two workers finishing at once.

const DONE = ["sent", "failed", "skipped", "uncertain"];
const OPEN = ["pending", "held", "sending"];

async function countRows(db, sendId, statuses, refine = (q) => q) {
  const { count, error } = await refine(
    db.from("campaign_send_recipients").select("id", { count: "exact", head: true }).eq("send_id", sendId).in("status", statuses),
  );
  if (error) throw new Error(error.message);
  return count || 0;
}

export const countOpen = (db, sendId) => countRows(db, sendId, OPEN);
export const countDue = (db, sendId, now = Date.now()) => countRows(db, sendId, ["pending"], (q) => q.lte("due_at", new Date(now).toISOString()));

// { sent, failed, skipped, uncertain }
export async function recountJob(db, sendId) {
  const counts = await Promise.all(DONE.map((status) => countRows(db, sendId, [status])));
  return Object.fromEntries(DONE.map((status, i) => [status, counts[i]]));
}

// When the next waiting recipient is due (ISO), or null.
export async function nextDueAt(db, sendId) {
  const { data } = await db
    .from("campaign_send_recipients")
    .select("due_at")
    .eq("send_id", sendId)
    .eq("status", "pending")
    .order("due_at")
    .limit(1)
    .maybeSingle();
  return data?.due_at || null;
}

// The most common reasons recipients didn't get it: [{ status, reason, count }], from up to 1,000 rows.
export async function failureReasons(db, sendId, { limit = 5 } = {}) {
  const { data, error } = await db
    .from("campaign_send_recipients")
    .select("status, error")
    .eq("send_id", sendId)
    .in("status", ["failed", "uncertain", "skipped"])
    .order("processed_at", { ascending: false })
    .limit(1000);
  if (error) return [];
  const groups = new Map();
  for (const row of data || []) {
    const reason = row.error || "No reason was recorded.";
    const key = `${row.status}|${reason}`;
    groups.set(key, { status: row.status, reason, count: (groups.get(key)?.count || 0) + 1 });
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

// What the results screen needs to offer Continue, Retry or a wait message.
export async function sendProgress(db, send, now = Date.now()) {
  if (!send) return null;
  const live = ["preparing", "sending", "waiting", "paused"].includes(send.status);
  const [open, due, next, reasons] = await Promise.all([
    live ? countOpen(db, send.id) : 0,
    live ? countDue(db, send.id, now) : 0,
    live ? nextDueAt(db, send.id) : null,
    failureReasons(db, send.id),
  ]);
  return {
    open,
    due,
    nextDueAt: next,
    working: Boolean(send.lease_until && Date.parse(send.lease_until) > now),
    reasons,
  };
}
