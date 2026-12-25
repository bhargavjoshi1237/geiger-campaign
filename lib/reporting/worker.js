// reports worker job, run by app/api/internal/worker on every scheduler tick (server-only): delivers each
// scheduled custom report once per period to its recipients through the suite email API (geiger-dash),
// computed with the same engine the screen uses. A report is claimed before it is sent, and who already got
// this period's copy is remembered, so overlapping ticks and retries never send anyone two.

import { pagedSelect } from "@/lib/crm/paging";
import { isEmailConfigured, sendSuiteEmail } from "@/lib/email/client";
import { publicUrl } from "@/lib/server/urls";
import { reportFormatters } from "./format";
import { normalizeDefinition, prepareSources, resultTable, runQuery } from "./query";
import { loadSince } from "./ranges";
import { describeSchedule, duePeriodKey, isDue, normalizeSchedule, zonedParts } from "./schedule";
import { MAX_ROWS, loadServerSources } from "./server_sources";

export const name = "reports";

const MAX_REPORTS = 20_000;
const MAX_RUNS = 10;
const MAX_ATTEMPTS = 3;
const CLAIM_MS = 10 * 60_000;

const bag = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

const LATE_HOURS = 24;
const CATCH_UP_HOURS = 3;

// Hours since this period's send time. A report more than a day late waits for its next period: nobody expects
// Monday's report on Thursday, whether the scheduler was down or the schedule was only just saved.
export function hoursLate(schedule, now) {
  const p = zonedParts(now, schedule.timezone);
  const days = schedule.frequency === "weekly" ? p.weekday - schedule.weekday : schedule.frequency === "monthly" ? p.day - schedule.day : 0;
  return days * 24 + p.hour - schedule.hour;
}

// The period to send now, or null. A late-evening report can fall between two hourly ticks and only be noticed
// after midnight, so a schedule that has run before also looks a few hours back.
export function dueKey(schedule, lastKey, now) {
  if (duePeriodKey(schedule, now)) return hoursLate(schedule, now) <= LATE_HOURS ? isDue(schedule, lastKey, now) : null;
  if (!lastKey) return null;
  for (let hours = 1; hours <= CATCH_UP_HOURS; hours += 1) {
    const key = isDue(schedule, lastKey, new Date(new Date(now).getTime() - hours * 3_600_000));
    if (key) return key;
  }
  return null;
}

// This period's progress for a report: { key, to: [addresses already served], attempts }.
export function periodProgress(metadata, key) {
  const saved = bag(bag(metadata).delivery);
  return saved.key === key ? { key, to: Array.isArray(saved.to) ? saved.to : [], attempts: Number(saved.attempts) || 0 } : { key, to: [], attempts: 0 };
}

// The report's metadata after one attempt. The period is finished when everyone was served, when what's left
// can't work, or after the last attempt.
export function afterAttempt(metadata, { key, sentTo, failures, run }) {
  const meta = bag(metadata);
  const progress = periodProgress(meta, key);
  const attempts = progress.attempts + 1;
  const done = !failures.some((f) => f.again) || attempts >= MAX_ATTEMPTS;
  return {
    ...meta,
    runs: [run, ...(Array.isArray(meta.runs) ? meta.runs : [])].slice(0, MAX_RUNS),
    scheduledKey: done ? key : meta.scheduledKey ?? null,
    delivery: { key, to: [...new Set([...progress.to, ...sentTo])], attempts },
    claimedUntil: null,
  };
}

const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function renderEmail(report, result, link, { truncated = false } = {}) {
  const { columns, rows } = resultTable(result);
  const { metric, pts, change: share, otherCurrencies } = reportFormatters(result.general);
  const { format, rate } = result.metric;
  const fmt = (col, value) => (col.key === "value" ? metric(value, format, result.currency) : col.key === "label" ? value : metric(value, "number"));
  // Percentages move by points; an amount per recipient moves by a share of itself.
  const change = rate && format !== "currency" ? pts(result.value != null && result.previous != null ? result.value - result.previous : null) : share(result.value, result.previous);
  const others = otherCurrencies(result.others);
  const head = columns.map((c) => `<th align="${c.key === "label" ? "left" : "right"}" style="padding:8px 12px;border-bottom:1px solid #e4e4e7;font-size:12px;color:#71717a;font-weight:600">${escapeHtml(c.header)}</th>`).join("");
  // The headline already says what other currencies add, so the table leaves that row out.
  const body = rows
    .filter((r) => r.key !== "__others")
    .slice(0, 50)
    .map(
      (r) =>
        `<tr>${columns
          .map((c) => `<td align="${c.key === "label" ? "left" : "right"}" style="padding:8px 12px;border-bottom:1px solid #f4f4f5;font-size:13px;color:#18181b">${escapeHtml(fmt(c, r[c.key]))}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#fafafa;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px">
<tr><td style="padding:24px 24px 8px">
<p style="margin:0;font-size:12px;color:#71717a">${escapeHtml(result.range.label)} · ${escapeHtml(describeSchedule(report.schedule))}</p>
<h1 style="margin:4px 0 0;font-size:20px;color:#18181b">${escapeHtml(report.name)}</h1>
${report.description ? `<p style="margin:6px 0 0;font-size:14px;color:#52525b">${escapeHtml(report.description)}</p>` : ""}
<p style="margin:16px 0 0;font-size:13px;color:#52525b">${escapeHtml(result.metric.label)}: <strong style="color:#18181b">${escapeHtml(metric(result.value, format, result.currency))}</strong>${change ? ` (${escapeHtml(change)} vs previous period)` : ""}</p>
${others ? `<p style="margin:6px 0 0;font-size:12px;color:#71717a">${escapeHtml(others)}</p>` : ""}
${truncated ? `<p style="margin:6px 0 0;font-size:12px;color:#71717a">These figures aren't complete. This period has more activity than a report can load, so they only cover the most recent ${escapeHtml(metric(MAX_ROWS, "number"))} records of each kind.</p>` : ""}
</td></tr>
<tr><td style="padding:16px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></td></tr>
<tr><td style="padding:8px 24px 24px"><a href="${escapeHtml(link)}" style="font-size:13px;color:#18181b">Open the report in Geiger Campaign</a></td></tr>
</table></body></html>`;
}

async function claim(db, row, now) {
  const meta = bag(row.metadata);
  if (Date.parse(meta.claimedUntil || "") > now.getTime()) return null;
  const { data, error } = await db
    .from("reports")
    .update({ metadata: { ...meta, claimedUntil: new Date(now.getTime() + CLAIM_MS).toISOString() } })
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .select("*")
    .maybeSingle();
  if (error) console.error("[worker.reports] claim", error.message);
  return data || null;
}

async function deliver(db, row, { schedule, key, now, sources }) {
  const definition = normalizeDefinition(row.definition || {});
  const { prepared, truncated } = await sources(row.project_id, definition);
  const result = runQuery(definition, prepared, { now });
  const link = publicUrl(`/project/${row.project_id}/customreports`, { record: row.id });
  const html = renderEmail({ name: row.name, description: row.description, schedule }, result, link, { truncated });

  const sentTo = [];
  const failures = [];
  const served = new Set(periodProgress(row.metadata, key).to);
  for (const to of schedule.recipients.filter((address) => !served.has(address))) {
    const res = await sendSuiteEmail({
      to,
      subject: `${row.name}: ${result.range.label}`,
      html,
      template: "campaign.report",
      idempotencyKey: `report:${row.id}:${key}:${to}`,
    });
    if (res.ok) sentTo.push(to);
    // The key stops a second copy, so an unknown outcome is safe to try again.
    else failures.push({ to, error: res.error, again: Boolean(res.temporary || res.uncertain) });
  }

  const run = { at: now.toISOString(), trigger: "schedule", rows: result.rows.length, value: result.value, sentTo, ...(failures.length ? { failed: failures.map(({ to, error }) => ({ to, error })) } : {}) };
  const { error } = await db
    .from("reports")
    .update({ last_run_at: run.at, metadata: afterAttempt(row.metadata, { key, sentTo, failures, run }) })
    .eq("id", row.id);
  if (error) console.error("[worker.reports] update", error.message);
  return { delivered: sentTo.length, failed: failures.length };
}

export async function run({ db, now = new Date(), deadline = Date.now() + 60_000 }) {
  if (!isEmailConfigured()) return { processed: 0, skipped: "GEIGER_EMAIL_API_KEY isn't configured" };
  const { data, error } = await pagedSelect(() => db.from("reports").select("*").is("deleted_at", null).neq("schedule->>frequency", "manual").order("id"), MAX_REPORTS);
  if (error) throw new Error(error.message);

  const due = data
    .flatMap((row) => {
      try {
        const schedule = normalizeSchedule(row.schedule || {});
        return [{ row, schedule, key: dueKey(schedule, row.metadata?.scheduledKey, now) }];
      } catch (e) {
        // One unreadable schedule must not keep everyone else's reports.
        console.error("[worker.reports] schedule", row.id, e);
        return [];
      }
    })
    .filter((r) => r.key && r.schedule.recipients.length)
    .sort((a, b) => String(a.row.last_run_at || "").localeCompare(String(b.row.last_run_at || "")));

  const cache = new Map();
  const sources = async (projectId, definition) => {
    const needsSegments = definition.dimension === "segment";
    const cacheKey = `${projectId}:${definition.range}:${needsSegments}`;
    if (!cache.has(cacheKey)) {
      const loaded = await loadServerSources(db, projectId, { since: loadSince(definition.range, { lookbackDays: 30, now }), needsSegments });
      cache.set(cacheKey, { prepared: prepareSources(loaded), truncated: loaded.truncated });
    }
    return cache.get(cacheKey);
  };

  const summary = { due: due.length, processed: 0, delivered: 0, failed: 0, errors: 0 };
  for (const { row, schedule, key } of due) {
    if (Date.now() > deadline) break;
    const claimed = await claim(db, row, now);
    if (!claimed) continue;
    try {
      const { delivered, failed } = await deliver(db, claimed, { schedule, key, now, sources });
      summary.processed += 1;
      summary.delivered += delivered;
      summary.failed += failed;
    } catch (e) {
      // The claim runs out by itself, so the next tick tries this report again.
      console.error("[worker.reports]", e);
      summary.errors += 1;
    }
  }
  return summary;
}
