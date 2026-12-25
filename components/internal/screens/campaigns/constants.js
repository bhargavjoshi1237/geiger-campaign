import { Bell, Mail, MessageCircle, Smartphone } from "lucide-react";
import { shown } from "@/lib/settings/current_locale";
import * as zoned from "@/lib/workspace/zoned_days";

// Lookups shared by the Campaigns screens (config only — rows come from lib/supabase/*).

// Keyed by campaigns.status (core_platform migration).
export const CAMPAIGN_STATUS_MAP = {
  draft: { label: "Draft", variant: "neutral", dotClass: "bg-zinc-400" },
  in_review: { label: "In review", variant: "warning", dotClass: "bg-amber-400" },
  approved: { label: "Approved", variant: "success", dotClass: "bg-emerald-400" },
  scheduled: { label: "Scheduled", variant: "info", dotClass: "bg-sky-400" },
  sending: { label: "Sending", variant: "warning", dotClass: "bg-amber-400" },
  sent: { label: "Sent", variant: "success", dotClass: "bg-emerald-400" },
  paused: { label: "Paused", variant: "outline", dotClass: "bg-zinc-500" },
  cancelled: { label: "Cancelled", variant: "outline", dotClass: "bg-zinc-500" },
  failed: { label: "Failed", variant: "danger", dotClass: "bg-red-400" },
};

// Statuses whose content and audience can still change. A paused send isn't one: the rest would get another message.
export const EDITABLE_STATUSES = new Set(["draft", "in_review", "approved", "cancelled", "failed"]);
// Statuses that have produced (or are producing) a report. A failed or cancelled send shows why and what went out.
export const REPORTABLE_STATUSES = new Set(["sending", "sent", "paused", "failed", "cancelled"]);

export const CHANNEL_MAP = {
  email: { label: "Email", icon: Mail, variant: "info" },
  sms: { label: "SMS", icon: Smartphone, variant: "success" },
  whatsapp: { label: "WhatsApp", icon: MessageCircle, variant: "success" },
  push: { label: "Push", icon: Bell, variant: "purple" },
};
export const CAMPAIGN_CHANNELS = Object.keys(CHANNEL_MAP);

export const TYPE_MAP = {
  regular: { label: "Regular", variant: "neutral" },
  ab_test: { label: "A/B test", variant: "warning" },
  automated: { label: "Automated", variant: "purple" },
};
// Types a person can create here; automated campaigns come from Automations.
export const CREATABLE_TYPES = ["regular", "ab_test"];

export const STATUS_FILTER_OPTIONS = [
  { value: "all", label: "All statuses" },
  ...Object.entries(CAMPAIGN_STATUS_MAP).map(([value, m]) => ({ value, label: m.label })),
];

export const TYPE_FILTER_OPTIONS = [
  { value: "all", label: "All types" },
  ...Object.entries(TYPE_MAP).map(([value, m]) => ({ value, label: m.label })),
];

export const CHANNEL_FILTER_OPTIONS = [
  { value: "all", label: "All channels" },
  ...Object.entries(CHANNEL_MAP).map(([value, m]) => ({ value, label: m.label })),
];

export const SCHEDULE_MODES = [
  { value: "now", label: "Send now" },
  { value: "scheduled", label: "Date and time" },
  { value: "timezone", label: "Recipient time zone" },
  { value: "optimized", label: "Optimized send time" },
];

export const APPROVAL_STATUS_MAP = {
  pending: { label: "Pending", variant: "warning", dotClass: "bg-amber-400" },
  approved: { label: "Approved", variant: "success", dotClass: "bg-emerald-400" },
  rejected: { label: "Rejected", variant: "danger", dotClass: "bg-red-400" },
  changes_requested: { label: "Changes requested", variant: "info", dotClass: "bg-sky-400" },
  withdrawn: { label: "Withdrawn", variant: "outline", dotClass: "bg-zinc-500" },
};

// The editor's approval state chip (lib/campaigns/approval_rules.js evaluateApproval().state).
export const APPROVAL_STATE_LABEL = {
  not_required: "No approval needed",
  not_submitted: "Not submitted",
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  changes_requested: "Changes requested",
  stale: "Edited since approval",
  unknown: "Unknown",
};

export const SUBJECT_LIMIT = 60;
export const PREHEADER_LIMIT = 100;
export const SMS_SEGMENT = 160;

export const OUTLINE_BUTTON =
  "border-border bg-transparent text-muted-foreground hover:bg-surface-active hover:text-foreground";
export const DESTRUCTIVE_BUTTON = "bg-red-500/90 text-white hover:bg-red-500";

export const formatNumber = (n) => shown().number(n);

// 0.4213 -> "42.1%"; null/undefined -> "—".
export const formatRate = (r) => (r == null || Number.isNaN(r) ? "—" : shown().percent(r * 100));

export const rate = (n, d) => (Number(d) > 0 ? (Number(n) || 0) / Number(d) : null);

// "2026-06-09T12:00:00Z" -> "Jun 9, 2026"
export const formatDate = (value) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return shown().date(d);
};

export const formatDateTime = (value) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return shown().dateTime(d);
};

// ISO <-> the value of a date and time field, in the workspace's time zone.
export const toLocalInput = (iso) => zoned.toLocalInput(iso, shown().timezone);
export const fromLocalInput = (value) => zoned.fromLocalInput(value, shown().timezone);

// The date a campaign sits on in lists and the calendar.
export const campaignDate = (c) => c?.sentAt || c?.scheduledAt || null;

// Open/click rates from the cached metrics rollup, counting each person once so a rate never passes 100%.
export function campaignRates(metrics) {
  const m = metrics || {};
  const base = Number(m.delivered) || Number(m.recipients) || 0;
  const opened = Number(m.uniqueOpens ?? m.opens) || 0;
  const clicked = Number(m.uniqueClicks ?? m.clicks) || 0;
  return {
    base,
    opened,
    clicked,
    recipients: Number(m.recipients) || 0,
    openRate: rate(opened, base),
    clickRate: rate(clicked, base),
  };
}
