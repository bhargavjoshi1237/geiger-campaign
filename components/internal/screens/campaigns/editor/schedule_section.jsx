"use client";

import React from "react";
import { Field, Input, SectionCard, SegmentedTabs, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@geiger/ui";
import { timezoneSpan } from "@/lib/campaigns/schedule_rules";
import { shownZone } from "@/lib/settings/current_locale";
import { SCHEDULE_MODES, formatDateTime, fromLocalInput, toLocalInput } from "../constants";

const WINDOWS = [6, 12, 24, 48];

const validZone = (tz) => {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

const LOCAL_TIME = "09:00";
const HOURLY = "Scheduled sends start once an hour, so it can go out up to two hours later.";

// The schedule a send would use: { mode, scheduledAt (ISO, the earliest delivery), strategy }. Per-contact timing
// without a date starts when the campaign is sent.
export function resolveSchedule(strategy = {}, scheduledAt) {
  const mode = strategy.mode || "now";
  if (mode === "scheduled") return { mode: "schedule", scheduledAt, strategy: { mode: "scheduled" } };
  if (mode === "timezone") {
    const plan = { mode: "timezone", date: strategy.date || null, localTime: strategy.localTime || LOCAL_TIME, fallbackTimezone: strategy.fallbackTimezone || null };
    const span = timezoneSpan(plan);
    return { mode: span ? "schedule" : "now", scheduledAt: span ? new Date(span.first).toISOString() : null, strategy: plan };
  }
  if (mode === "optimized") {
    const windowStart = strategy.windowStart || scheduledAt || null;
    return { mode: windowStart ? "schedule" : "now", scheduledAt: windowStart, strategy: { mode: "optimized", windowStart, windowHours: Number(strategy.windowHours) || 24 } };
  }
  return { mode: "now", scheduledAt: null, strategy: { mode: "now" } };
}

export function scheduleSummary(strategy = {}, scheduledAt) {
  const mode = strategy.mode || "now";
  if (mode === "now") return "Sends as soon as you confirm.";
  if (mode === "scheduled") return scheduledAt ? `Sends ${formatDateTime(scheduledAt)} (${shownZone()}).` : "Pick a date and time.";
  if (mode === "timezone") {
    const time = strategy.localTime || LOCAL_TIME;
    const fallback = `Contacts without a time zone use ${strategy.fallbackTimezone || "your workspace time zone"}.`;
    return strategy.date ? `Each contact gets it on ${strategy.date} at ${time} in their own time zone. ${fallback}` : `Each contact gets it the next time it's ${time} where they are. ${fallback}`;
  }
  const hours = strategy.windowHours || 24;
  return strategy.windowStart
    ? `Each contact gets it within ${hours} hours of ${formatDateTime(strategy.windowStart)}, at the hour they usually open messages.`
    : `Each contact gets it within ${hours} hours of sending, at the hour they usually open messages.`;
}

// Problems that block sending with this schedule (empty = fine).
export function scheduleProblems(strategy = {}, scheduledAt, now = Date.now()) {
  const mode = strategy.mode || "now";
  if (mode === "scheduled") {
    if (!scheduledAt) return ["Pick a send date and time."];
    if (new Date(scheduledAt).getTime() < now) return ["The send time is in the past."];
  }
  if (mode === "timezone") {
    if (strategy.fallbackTimezone && !validZone(strategy.fallbackTimezone)) return ["The fallback time zone isn't recognised."];
    const span = timezoneSpan({ mode, date: strategy.date, localTime: strategy.localTime || LOCAL_TIME });
    if (span && span.last < now) return ["That date has already passed everywhere. Pick a later one."];
  }
  return [];
}

// `fromDefault`: the timing comes from the workspace's send-time defaults, not from this campaign.
export function ScheduleSection({ strategy, scheduledAt, setStrategy, setScheduledAt, readOnly, fromDefault = false }) {
  const s = strategy || {};
  const mode = s.mode || "now";
  const set = (patch) => setStrategy({ ...s, ...patch });
  const problems = scheduleProblems(s, scheduledAt);
  return (
    <SectionCard bare title="Send timing" description={fromDefault ? "This campaign follows your send-time defaults. Choose something else to change it here only." : "Choose when it goes out."}>
      <div className="grid grid-cols-1 gap-5">
        <Field label="Timing">
          <SegmentedTabs tabs={SCHEDULE_MODES} value={mode} onChange={(v) => !readOnly && set({ mode: v })} />
        </Field>

        {mode === "scheduled" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Send at" htmlFor="cmp-send-at" hint={`Workspace time zone: ${shownZone()}. ${HOURLY}`}>
              <Input id="cmp-send-at" type="datetime-local" value={toLocalInput(scheduledAt)} onChange={(e) => setScheduledAt(fromLocalInput(e.target.value))} disabled={readOnly} />
            </Field>
          </div>
        ) : null}

        {mode === "timezone" ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Date" htmlFor="cmp-tz-date" hint="Leave empty to start when you send it.">
              <Input id="cmp-tz-date" type="date" value={s.date || ""} onChange={(e) => set({ date: e.target.value })} disabled={readOnly} />
            </Field>
            <Field label="Local time" htmlFor="cmp-tz-time">
              <Input id="cmp-tz-time" type="time" value={s.localTime || LOCAL_TIME} onChange={(e) => set({ localTime: e.target.value })} disabled={readOnly} />
            </Field>
            <Field label="Fallback time zone" htmlFor="cmp-tz-fallback" hint="For contacts without one. Empty means your workspace time zone.">
              <Input id="cmp-tz-fallback" value={s.fallbackTimezone || ""} onChange={(e) => set({ fallbackTimezone: e.target.value.trim() })} placeholder="e.g. Europe/London" disabled={readOnly} />
            </Field>
          </div>
        ) : null}

        {mode === "optimized" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Window opens" htmlFor="cmp-opt-start" hint={`Workspace time zone: ${shownZone()}. Leave empty to start when you send it.`}>
              <Input id="cmp-opt-start" type="datetime-local" value={toLocalInput(s.windowStart)} onChange={(e) => set({ windowStart: fromLocalInput(e.target.value) })} disabled={readOnly} />
            </Field>
            <Field label="Window length" hint="Contacts who haven't opened enough messages yet get it at the usual hour from Send Time Optimization.">
              <Select value={String(s.windowHours || 24)} onValueChange={(v) => set({ windowHours: Number(v) })} disabled={readOnly}>
                <SelectTrigger className="w-full bg-surface-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WINDOWS.map((h) => (
                    <SelectItem key={h} value={String(h)}>
                      {h} hours
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        ) : null}

        <div className="rounded-lg border border-border bg-surface-card px-4 py-3 text-sm">
          <p className="text-foreground">{scheduleSummary(s, scheduledAt)}</p>
          {problems.length ? <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{problems[0]}</p> : null}
          <p className="mt-1 text-xs text-text-secondary">Nothing is sent until you confirm on Review and send.</p>
        </div>
      </div>
    </SectionCard>
  );
}

export default ScheduleSection;
