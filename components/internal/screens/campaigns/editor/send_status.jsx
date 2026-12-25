"use client";

import React from "react";
import { Ban, CircleAlert, CircleCheck, Clock, Hourglass, Loader2, Pause, Play, RotateCcw } from "lucide-react";
import { Button, Progress, SectionCard } from "@geiger/ui";
import { OUTLINE_BUTTON, formatDateTime, formatNumber } from "../constants";

const LIVE = new Set(["preparing", "sending", "waiting"]);
const REASON_LABEL = { failed: "Failed", uncertain: "Unknown", skipped: "Skipped" };
// The server groups the reasons of the latest thousand messages.
const REASON_SAMPLE = 1000;

export const isLiveSend = (send) => LIVE.has(send?.status);

const people = (n) => `${formatNumber(n)} ${n === 1 ? "person" : "people"}`;
const later = (iso, now) => Boolean(iso) && Date.parse(iso) > now;

// Where a send stands, in words: { icon, spin, title, detail, canContinue }.
export function sendState(send, { canSend = true, now = Date.now() } = {}) {
  const p = send.progress;
  const left = p?.open ?? send.pending;
  if (send.status === "paused") return { icon: Pause, title: "Paused", detail: send.error || `${people(left)} still to go. Resume to send to them.` };
  if (send.status === "cancelled") return { icon: Ban, title: "Cancelled", detail: `${people(send.sent)} got it before it was stopped.` };
  if (send.status === "failed") return { icon: CircleAlert, title: "This campaign didn't go out", detail: send.error || "Nobody received it." };
  if (!LIVE.has(send.status)) {
    const missed = send.failed + send.uncertain;
    return missed
      ? { icon: CircleAlert, title: `Sent, but ${people(missed)} didn't get it`, detail: send.failed ? "Retry sends only to the people whose message failed." : "It isn't clear whether these messages arrived, so they aren't sent again." }
      : { icon: CircleCheck, title: `Sent to ${people(send.sent)}`, detail: null };
  }
  // Without progress details (the playground) there is nothing more to say than that it is under way.
  if (!p || p.working) return { icon: Loader2, spin: true, title: "Sending now", detail: send.total ? `${formatNumber(send.total - left)} of ${formatNumber(send.total)} done.` : "Working out who gets it." };
  if (later(send.throttledUntil, now)) return { icon: Hourglass, title: "Today's warm-up limit is reached", detail: `${left === 1 ? "The last person gets" : `The other ${people(left)} get`} it from ${formatDateTime(send.throttledUntil)}.` };
  const resumesAlone = "It carries on by itself within two hours.";
  if (send.status === "preparing" || p.due > 0) {
    return {
      icon: Clock,
      title: p.due ? `${people(p.due)} still waiting` : "Waiting to start",
      detail: canSend ? `${resumesAlone} You can also continue right now.` : resumesAlone,
      canContinue: canSend,
    };
  }
  if (p.nextDueAt) return { icon: Clock, title: `${people(left)} ${left === 1 ? "gets" : "get"} it later`, detail: `The next message goes out after ${formatDateTime(p.nextDueAt)}.` };
  return { icon: Hourglass, title: "Waiting for the A/B test", detail: `${left === 1 ? "The last person gets" : `The other ${people(left)} get`} the winning version${send.ab?.decideAt ? ` after ${formatDateTime(send.ab.decideAt)}` : ""}.` };
}

// The state of the latest send with its next step, and why some messages didn't arrive.
export function SendStatus({ send, canSend, busy, onContinue, onRetry }) {
  const state = sendState(send, { canSend });
  const Icon = state.icon;
  const reasons = send.progress?.reasons || [];
  const done = send.total - (send.progress?.open ?? send.pending);
  const showProgress = send.total > 0 && (LIVE.has(send.status) || send.status === "paused");
  const canRetry = canSend && send.failed > 0 && !LIVE.has(send.status) && send.status !== "paused" && Boolean(send.progress);
  const sampled = send.failed + send.uncertain + send.skipped > REASON_SAMPLE;

  return (
    <SectionCard bodyPadding={false}>
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Icon className={`mt-0.5 h-4 w-4 shrink-0 text-text-secondary ${state.spin ? "animate-spin" : ""}`} />
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{state.title}</p>
            {state.detail ? <p className="mt-0.5 break-words text-sm text-text-secondary">{state.detail}</p> : null}
          </div>
        </div>
        {state.canContinue ? (
          <Button className="shrink-0 self-start" disabled={!!busy} onClick={onContinue}>
            {busy === "continue" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Continue sending
          </Button>
        ) : null}
        {canRetry ? (
          <Button variant="outline" className={`shrink-0 self-start ${OUTLINE_BUTTON}`} disabled={!!busy} onClick={onRetry}>
            {busy === "retry" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Retry failed
          </Button>
        ) : null}
      </div>
      {showProgress ? (
        <div className="px-5 pb-5">
          <Progress value={Math.round((done / send.total) * 100)} className="h-1.5" aria-label="Messages handled" />
        </div>
      ) : null}
      {reasons.length ? (
        <div className="border-t border-border px-5 py-3">
          <p className="text-xs font-medium text-text-secondary">{sampled ? `Why people didn't get it (latest ${formatNumber(REASON_SAMPLE)})` : "Why people didn't get it"}</p>
          <ul className="mt-2 space-y-1.5">
            {reasons.map((r) => (
              <li key={`${r.status}:${r.reason}`} className="flex items-start justify-between gap-4 text-sm">
                <span className="min-w-0 break-words text-foreground">
                  <span className="text-text-secondary">{REASON_LABEL[r.status] || r.status}: </span>
                  {r.reason}
                </span>
                <span className="shrink-0 tabular-nums text-text-secondary">{formatNumber(r.count)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </SectionCard>
  );
}

export default SendStatus;
