// Where a campaign sits on the calendar and how moving it changes its schedule (pure). Days and times are in `zone`.
import { fromLocalInput, localDate, localTime, monthWeeks, toLocalInput } from "../../../../../lib/workspace/zoned_days.js";

export { monthWeeks };

// The day and the time chosen are the only things that can change on these; "scheduled" ones also move the real send.
export const MOVABLE_STATUSES = new Set(["draft", "in_review", "approved", "scheduled", "failed", "cancelled"]);

export const dayKey = (date, zone) => localDate(date, zone);
export const timeOf = (date, zone) => localTime(date, zone);
export const toInput = (date, zone) => toLocalInput(date, zone);

const valid = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

// The campaign's place on the calendar, or null when it has no date. Time-zone sends sit on the date people get them.
export function campaignSlot(campaign, zone) {
  const strategy = campaign.sendStrategy || {};
  if (campaign.sentAt) return valid(campaign.sentAt);
  if (strategy.mode === "timezone" && strategy.date) return valid(fromLocalInput(`${strategy.date}T${strategy.localTime || "09:00"}`, zone));
  if (strategy.mode === "optimized" && strategy.windowStart) return valid(strategy.windowStart);
  return valid(campaign.scheduledAt);
}

// campaigns -> Map(day key -> [{ campaign, date }]), earliest first.
export function campaignsByDay(campaigns, zone) {
  const map = new Map();
  for (const campaign of campaigns) {
    const date = campaignSlot(campaign, zone);
    if (!date) continue;
    const key = dayKey(date, zone);
    map.set(key, [...(map.get(key) || []), { campaign, date }]);
  }
  for (const list of map.values()) list.sort((a, b) => a.date - b.date);
  return map;
}

// The schedule fields for a campaign moved to `value` ("YYYY-MM-DDTHH:MM"), keeping its way of sending.
export function movedSchedule(campaign, value, zone) {
  const strategy = campaign.sendStrategy || {};
  const [date, time] = String(value).split("T");
  if (strategy.mode === "timezone") return { sendStrategy: { ...strategy, date, localTime: time }, scheduledAt: null };
  const at = fromLocalInput(value, zone);
  if (strategy.mode === "optimized") return { sendStrategy: { ...strategy, windowStart: at }, scheduledAt: null };
  return { sendStrategy: { ...strategy, mode: "scheduled" }, scheduledAt: at };
}

// The value a dialog starts with: the campaign's own date, or `day` at its time (09:00 when it has none).
export function startValue(campaign, day, zone) {
  const slot = campaign ? campaignSlot(campaign, zone) : null;
  if (!day) return slot ? toInput(slot, zone) : "";
  return `${day}T${slot ? timeOf(slot, zone) : "09:00"}`;
}
