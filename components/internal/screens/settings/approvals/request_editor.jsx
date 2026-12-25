"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, CircleAlert, ClipboardCheck, Eye, FileText, Loader2, MessageSquareWarning, Undo2, X } from "lucide-react";
import { EditorShell } from "@/components/internal/shared/editor_shell";
import { EmailPreviewFrame } from "@/components/internal/screens/campaigns/builder/email_preview";
import { scheduleSummary } from "@/components/internal/screens/campaigns/editor/schedule_section";
import { APPROVAL_STATUS_MAP, CHANNEL_MAP, OUTLINE_BUTTON, formatDateTime, formatNumber } from "@/components/internal/screens/campaigns/constants";
import { approvalCount, canDecide, matchesReview } from "@/lib/campaigns/approval_rules";
import { renderEmailDocument } from "@/lib/email/blocks";
import { getBrandKit } from "@/lib/supabase/brand_kits";
import { getCampaign } from "@/lib/supabase/campaigns";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { Badge, Button, Field, LoadingArea, SectionCard, SettingRow, SettingsList, StatusPill, Textarea, cn } from "@geiger/ui";

const HISTORY_MAP = { submitted: { label: "Submitted", variant: "neutral" }, ...APPROVAL_STATUS_MAP };

const REQUEST_NAV = [
  { key: "request", label: "Request", icon: FileText, desc: "What is being sent, to how many people, and when." },
  { key: "review", label: "Decision", icon: ClipboardCheck, desc: "Approve it or say what needs to change." },
];

const EDITED_STATUSES = new Set(["draft", "in_review", "approved", "paused", "cancelled", "failed"]);

const ReadOut = ({ children, className }) => <span className={cn("text-sm text-foreground", className)}>{children}</span>;

const Notice = ({ children }) => (
  <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-foreground">
    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" /> <span>{children}</span>
  </p>
);

// Submission, every decision and a withdrawal, newest first.
function historyOf(request) {
  const steps = [{ action: "submitted", userId: request.requestedBy, at: request.createdAt, note: request.note }];
  for (const d of request.decisions) steps.push({ action: d.decision, userId: d.userId, at: d.at, note: d.note });
  if (request.status === "withdrawn") steps.push({ action: "withdrawn", userId: request.decidedBy || request.requestedBy, at: request.decidedAt || request.updatedAt });
  return steps.reverse();
}

function MessagePreview({ campaign, brand }) {
  const html = useMemo(
    () => (campaign.channel === "email" ? renderEmailDocument(campaign.content, { brand: brand || {}, subject: campaign.subject, preheader: campaign.preheader, placeholders: true, showAllBlocks: true }).html : null),
    [campaign, brand],
  );
  if (html) return <EmailPreviewFrame html={html} title={`Preview of ${campaign.name}`} />;
  const body = String(campaign.content?.body || "").trim();
  return <p className="whitespace-pre-wrap rounded-lg border border-border bg-surface-card px-4 py-3 text-sm text-foreground">{body || "No message yet."}</p>;
}

export function RequestEditor({ request, policy, projectId, userId, roleKeys, canDecideKey, busy, nameOf, onBack, onDecide, onWithdraw, onOpenCampaign }) {
  const { setSection } = useWorkspaceUrl();
  const [note, setNote] = useState("");
  const [state, setState] = useState({ loadedFor: null, campaign: null, brand: null });

  useEffect(() => {
    let alive = true;
    Promise.all([getCampaign(projectId, request.campaignId), getBrandKit(projectId)]).then(([campaign, brand]) => {
      if (alive) setState({ loadedFor: request.campaignId, campaign, brand });
    });
    return () => {
      alive = false;
    };
  }, [projectId, request.campaignId]);

  const loading = state.loadedFor !== request.campaignId;
  const { campaign, brand } = state;
  const pending = request.status === "pending";
  const changed = Boolean(campaign && (pending || EDITED_STATUSES.has(campaign.status)) && !matchesReview(request, campaign));
  const allowed = canDecideKey ? canDecide({ policy, request, userId, roleKeys }) : { allowed: false, reason: "Your role can't approve campaigns." };
  const mine = request.requestedBy === userId;
  const name = campaign?.name || request.campaignName || "Untitled campaign";
  const channel = CHANNEL_MAP[campaign?.channel || request.channel];
  const recipients = request.recipients == null ? null : Number(request.recipients);
  const approvals = approvalCount(request);

  const decide = (decision) => {
    if (decision !== "approved" && !note.trim()) {
      // The note is written on the Decision section, so open it.
      setSection("review");
      toast.error("Add a note so they know what to change.");
      return;
    }
    onDecide(request, decision, note.trim(), campaign);
  };

  const actions = pending ? (
    <>
      {mine ? (
        <Button variant="outline" className={OUTLINE_BUTTON} disabled={busy} onClick={() => onWithdraw(request, campaign)}>
          <Undo2 className="h-4 w-4" /> Withdraw
        </Button>
      ) : null}
      {allowed.allowed ? (
        <>
          <Button variant="outline" className={OUTLINE_BUTTON} disabled={busy} onClick={() => decide("rejected")}>
            <X className="h-4 w-4" /> Reject
          </Button>
          <Button variant="outline" className={OUTLINE_BUTTON} disabled={busy} onClick={() => decide("changes_requested")}>
            <MessageSquareWarning className="h-4 w-4" /> Ask for changes
          </Button>
          <Button disabled={busy || loading || !campaign || changed} onClick={() => decide("approved")}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Approve
          </Button>
        </>
      ) : null}
    </>
  ) : null;

  const warning = loading
    ? null
    : !campaign
      ? "This campaign couldn't be opened. It may have been deleted."
      : changed
        ? pending
          ? "The campaign was edited after it was submitted, so it can't be approved. It has to be submitted again."
          : request.status === "approved"
            ? "The campaign was edited after it was approved, so it needs a new approval before it can be sent."
            : null
        : null;

  return (
    <EditorShell
      back={{ label: "Back", onClick: onBack }}
      title={name}
      status={request.status}
      statusMap={APPROVAL_STATUS_MAP}
      badges={
        <>
          {channel ? <Badge variant={channel.variant}>{channel.label}</Badge> : null}
          {pending && policy.minApprovals > 1 ? <span className="text-xs text-text-tertiary">{approvals} of {policy.minApprovals} approvals</span> : null}
        </>
      }
      meta={`Submitted by ${nameOf(request.requestedBy)} · ${formatDateTime(request.createdAt)}`}
      actions={actions}
      nav={REQUEST_NAV}
      defaultSection="request"
    >
      {({ active }) => (
        <>
          {active === "request" ? (
            <div className="space-y-6">
              {warning ? <Notice>{warning}</Notice> : null}
              <SectionCard bare title="Send details" description="Recipients are counted when the campaign is submitted.">
                <SettingsList>
                  <SettingRow
                    title="Campaign"
                    description="Opens in the campaign editor."
                    control={
                      <Button variant="outline" size="sm" className={OUTLINE_BUTTON} disabled={!campaign} onClick={() => onOpenCampaign(request.campaignId)}>
                        <Eye className="h-3.5 w-3.5" /> Open campaign
                      </Button>
                    }
                  />
                  <SettingRow title="Recipients" description="People it would reach." control={<ReadOut className="tabular-nums">{recipients == null ? "Not counted" : formatNumber(recipients)}</ReadOut>} />
                  <SettingRow
                    title="Send time"
                    description={campaign ? scheduleSummary(campaign.sendStrategy, campaign.scheduledAt) : "When it goes out."}
                    control={request.scheduledAt ? <ReadOut>{formatDateTime(request.scheduledAt)}</ReadOut> : <ReadOut>When launched</ReadOut>}
                  />
                </SettingsList>
              </SectionCard>
              {request.note ? (
                <SectionCard bare title="Note" description={`From ${nameOf(request.requestedBy)}.`}>
                  <p className="whitespace-pre-wrap text-sm text-text-secondary">{request.note}</p>
                </SectionCard>
              ) : null}
              <SectionCard bare title="Message" description={campaign?.channel === "email" ? campaign.subject || "No subject yet" : "What people receive."}>
                {loading ? <LoadingArea size={40} panel label="Loading the campaign" /> : campaign ? <MessagePreview campaign={campaign} brand={brand} /> : <p className="text-sm text-text-secondary">Nothing to show.</p>}
              </SectionCard>
            </div>
          ) : null}

          {active === "review" ? (
            <div className="space-y-6">
              {warning ? <Notice>{warning}</Notice> : null}
              {pending ? (
                <SectionCard bare title="Your decision" description={allowed.allowed ? "The note is shown to the person who submitted it." : allowed.reason}>
                  {allowed.allowed ? (
                    <Field label="Note" htmlFor="ap-note" hint="Needed when you reject it or ask for changes.">
                      <Textarea id="ap-note" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Check the link in the footer first." className="min-h-24" />
                    </Field>
                  ) : null}
                </SectionCard>
              ) : null}
              <SectionCard title="History" description="Everything that happened to this request.">
                <ol className="space-y-3">
                  {historyOf(request).map((h, i) => (
                    <li key={`${h.action}-${h.at}-${i}`} className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-card px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <StatusPill status={h.action} map={HISTORY_MAP} />
                        <span className="font-medium text-foreground">{nameOf(h.userId)}</span>
                        <span className="text-xs text-text-tertiary">{formatDateTime(h.at)}</span>
                      </div>
                      {h.note ? <p className="whitespace-pre-wrap text-sm text-text-secondary">{h.note}</p> : null}
                    </li>
                  ))}
                </ol>
              </SectionCard>
            </div>
          ) : null}
        </>
      )}
    </EditorShell>
  );
}

export default RequestEditor;
