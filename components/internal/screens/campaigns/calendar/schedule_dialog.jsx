"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { CalendarClock, CalendarX2, CircleAlert, ExternalLink, Loader2 } from "lucide-react";
import { reviewChecklist } from "../editor/review_section";
import { resolveSchedule, scheduleProblems } from "../editor/schedule_section";
import { useCampaignApproval, useRecipientEstimate } from "../editor/use_campaign_support";
import { APPROVAL_STATE_LABEL, CAMPAIGN_STATUS_MAP, CHANNEL_MAP, OUTLINE_BUTTON, formatDateTime, formatNumber } from "../constants";
import { cancelCampaign, sendCampaign } from "@/lib/campaigns/api";
import { getCampaign, updateCampaign } from "@/lib/supabase/campaigns";
import { shown, shownZone } from "@/lib/settings/current_locale";
import { movedSchedule, startValue } from "./calendar_dates";
import { Badge, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, Input, StatusPill } from "@geiger/ui";

const HINTS = {
  timezone: "In each contact's own time zone.",
  optimized: "The start of the window. Each contact gets it at their best hour after that.",
};

// Move or schedule one campaign. Planning a date on a draft only saves it; scheduling runs the editor's own checks and
// the same send route, so nothing goes out that the editor would have stopped.
export function ScheduleDialog({ campaign, projectId, initialValue, canEdit, canSend, onClose, onSaved, onOpenEditor }) {
  const [value, setValue] = useState(initialValue);
  const [busy, setBusy] = useState(null);
  const estimate = useRecipientEstimate(projectId, campaign.id, campaign.updatedAt);
  const approval = useCampaignApproval(projectId, campaign);

  const scheduled = campaign.status === "scheduled";
  const mode = campaign.sendStrategy?.mode;
  const moved = movedSchedule(campaign, value, shown().timezone);
  const proposed = { ...campaign, ...moved };
  const dateProblem = value ? scheduleProblems(moved.sendStrategy, moved.scheduledAt)[0] : "Pick a date and time.";
  const checking = estimate.loading || approval.loading;
  const blockers = checking ? [] : reviewChecklist({ campaign: proposed, dirty: false, estimate }).filter((i) => i.level === "block" && i.key !== "schedule");
  const needsApproval = !checking && approval.state.required && !approval.state.approved;
  const ready = !dateProblem && !checking && !blockers.length && !needsApproval;
  const channel = CHANNEL_MAP[campaign.channel] || CHANNEL_MAP.email;

  const finish = async (message) => {
    const fresh = await getCampaign(projectId, campaign.id);
    if (fresh) onSaved(fresh);
    toast.success(message);
    onClose();
  };

  const saveDate = async () => {
    setBusy("date");
    const updated = await updateCampaign(campaign.id, moved);
    setBusy(null);
    if (!updated) {
      toast.error("Couldn't save the date.");
      return;
    }
    onSaved(updated);
    toast.success("Date saved. The campaign isn't scheduled yet.");
    onClose();
  };

  const schedule = async () => {
    setBusy("send");
    const res = await sendCampaign(projectId, campaign.id, resolveSchedule(moved.sendStrategy, moved.scheduledAt));
    if (!res.ok) {
      setBusy(null);
      toast.error(res.error || "Couldn't schedule the campaign.");
      return;
    }
    await finish(res.data?.status === "sending" ? "The campaign is sending now." : `Scheduled for ${formatDateTime(res.data?.scheduledAt)}.`);
    setBusy(null);
  };

  const unschedule = async () => {
    setBusy("cancel");
    const res = await cancelCampaign(projectId, campaign.id);
    if (!res.ok) {
      setBusy(null);
      toast.error(res.error || "Couldn't take it off the schedule.");
      return;
    }
    await finish("Taken off the schedule. It's a draft again.");
    setBusy(null);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{campaign.name}</DialogTitle>
          <DialogDescription>{scheduled ? "Pick a new time, or take it off the schedule." : "Plan a date, or schedule it to go out."}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={campaign.status} map={CAMPAIGN_STATUS_MAP} />
            <Badge variant={channel.variant}>{channel.label}</Badge>
            {!estimate.loading && estimate.data ? <span className="text-xs text-text-secondary">{formatNumber(estimate.data.recipients)} recipients</span> : null}
          </div>

          <Field label={mode === "optimized" ? "Send window starts" : "Send at"} htmlFor="cal-when" hint={HINTS[mode] || `Workspace time zone: ${shownZone()}. Scheduled sends start once an hour, so it can go out up to two hours later.`}>
            <Input id="cal-when" type="datetime-local" value={value} disabled={!canEdit && !canSend} onChange={(e) => setValue(e.target.value)} />
          </Field>

          {dateProblem ? (
            <p className="text-sm text-text-secondary">{dateProblem}</p>
          ) : checking ? (
            <p className="flex items-center gap-2 text-sm text-text-secondary"><Loader2 className="h-4 w-4 animate-spin" /> Checking if it&apos;s ready to send…</p>
          ) : blockers.length || needsApproval ? (
            <div className="rounded-lg border border-border bg-surface-card px-3 py-2.5 text-sm">
              <p className="flex items-center gap-2 font-medium text-foreground"><CircleAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" /> Not ready to schedule</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-6 text-text-secondary">
                {blockers.map((i) => <li key={i.key}>{i.label}: {i.detail || i.fix}</li>)}
                {needsApproval ? <li>Approval: {APPROVAL_STATE_LABEL[approval.state.state] || "needed"}. Submit it for review in the editor.</li> : null}
              </ul>
            </div>
          ) : null}
        </div>

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <Button variant="ghost" className="text-muted-foreground" onClick={() => onOpenEditor(campaign)}>
            <ExternalLink className="h-4 w-4" /> Open campaign
          </Button>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {scheduled && canSend ? (
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={!!busy} onClick={unschedule}>
                {busy === "cancel" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarX2 className="h-4 w-4" />} Unschedule
              </Button>
            ) : null}
            {!scheduled && canEdit ? (
              <Button variant="outline" className={OUTLINE_BUTTON} disabled={!!busy || !!dateProblem} onClick={saveDate}>
                {busy === "date" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save date only
              </Button>
            ) : null}
            {canSend ? (
              <Button disabled={!!busy || !ready || (scheduled && value === startValue(campaign, null, shown().timezone))} onClick={schedule}>
                {busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />} {scheduled ? "Move" : "Schedule"}
              </Button>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ScheduleDialog;
