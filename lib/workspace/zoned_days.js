// Days and form values in a chosen time zone (pure). A day is "YYYY-MM-DD"; a form value is "YYYY-MM-DDTHH:MM".
import { localDate, shiftDate, zonedParts, zonedTimeToUtc } from "../automations/schedule.js";

export { localDate, shiftDate };

const pad = (n) => String(n).padStart(2, "0");

// <input type="datetime-local"> <-> ISO.
export function toLocalInput(iso, timeZone) {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return "";
  const p = zonedParts(iso, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export function fromLocalInput(value, timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value || "");
  if (!m) return null;
  const [year, month, day, hour, minute] = m.slice(1).map(Number);
  return zonedTimeToUtc({ year, month, day, hour, minute }, timeZone).toISOString();
}

export const localTime = (iso, timeZone) => toLocalInput(iso, timeZone).slice(11);

// Weeks of a month (0 = January) as days, padded with null: [[null, "2026-12-01", …], …], Sunday first.
export function monthWeeks(year, month) {
  const cells = Array.from({ length: new Date(Date.UTC(year, month, 1)).getUTCDay() }, () => null);
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  for (let day = 1; day <= days; day += 1) cells.push(`${year}-${pad(month + 1)}-${pad(day)}`);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

// The month a day belongs to, `delta` months away: { year, index } with 0 = January.
export function monthOf(day, delta = 0) {
  const [year, month] = String(day).split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: d.getUTCFullYear(), index: d.getUTCMonth() };
}
