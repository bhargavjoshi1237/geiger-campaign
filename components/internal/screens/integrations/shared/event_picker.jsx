"use client";

import React from "react";
import { Checkbox, Label, cn } from "@geiger/ui";
import { ALL_EVENTS, WEBHOOK_EVENT_GROUPS, WEBHOOK_EVENT_KEYS } from "@/lib/webhooks/catalog";

// Checkbox list of the events the product emits. `allowAll` adds "Every event" (stored as "*").
export function EventPicker({ value, onChange, disabled, allowAll = false, idPrefix = "event", className }) {
  const all = allowAll && value.includes(ALL_EVENTS);
  const toggle = (key, on) => onChange(WEBHOOK_EVENT_KEYS.filter((k) => (k === key ? on : value.includes(k))));

  return (
    <div className={cn("space-y-4 rounded-lg border border-border bg-surface-card p-3", className)}>
      {allowAll ? (
        <Label htmlFor={`${idPrefix}-all`} className="flex cursor-pointer items-start gap-2.5 font-normal">
          <Checkbox id={`${idPrefix}-all`} checked={all} disabled={disabled} onCheckedChange={(c) => onChange(c === true ? [ALL_EVENTS] : [])} className="mt-0.5" />
          <span>
            <span className="block text-sm text-foreground">Every event</span>
            <span className="block text-xs text-text-secondary">Includes events added later.</span>
          </span>
        </Label>
      ) : null}
      {all
        ? null
        : WEBHOOK_EVENT_GROUPS.map(({ group, events }) => (
            <div key={group} className="space-y-2">
              <p className="text-xs font-medium text-text-tertiary">{group}</p>
              {events.map((event) => (
                <Label key={event.key} htmlFor={`${idPrefix}-${event.key}`} className="flex cursor-pointer items-start gap-2.5 font-normal">
                  <Checkbox
                    id={`${idPrefix}-${event.key}`}
                    checked={value.includes(event.key)}
                    disabled={disabled}
                    onCheckedChange={(c) => toggle(event.key, c === true)}
                    className="mt-0.5"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm text-foreground">
                      {event.label} <span className="font-mono text-xs text-text-tertiary">{event.key}</span>
                    </span>
                    <span className="block text-xs text-text-secondary">{event.description}</span>
                  </span>
                </Label>
              ))}
            </div>
          ))}
    </div>
  );
}

export default EventPicker;
