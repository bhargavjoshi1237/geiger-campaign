import { Camera, Mail, MessageCircle, MessageSquare, MessageSquareText, MessagesSquare, Music2, Send, Smartphone } from "lucide-react";
import { shown } from "@/lib/settings/current_locale";
import { getTab } from "@/lib/workspace/tabs";
import { fromLocalInput, shiftDate } from "@/lib/workspace/zoned_days";

// Inbox lookups (config, not data): channel labels/icons, status and priority maps, filter options and
// snooze presets. Rows always come from lib/supabase/conversations.js.

export const CHANNELS = {
  email: { label: "Email", icon: Mail },
  sms: { label: "SMS", icon: Smartphone },
  whatsapp: { label: "WhatsApp", icon: MessageCircle },
  instagram: { label: "Instagram", icon: Camera },
  messenger: { label: "Messenger", icon: MessageSquare },
  chat: { label: "Live chat", icon: MessagesSquare },
  telegram: { label: "Telegram", icon: Send },
  tiktok: { label: "TikTok", icon: Music2 },
  rcs: { label: "RCS", icon: MessageSquareText },
};

const live = (title) => getTab(title)?.later === false;

// Offered only once the screens that set up routing rules and bots have left the Later group.
export const HAS_ROUTING_RULES = live("Assignments");
export const HAS_BOTS = ["DM Flows", "AI Agent", "Keyword Triggers"].some(live);

export const channelMeta = (channel) => CHANNELS[channel] || { label: channel || "Message", icon: MessageSquare };

export const CHANNEL_OPTIONS = Object.entries(CHANNELS).map(([value, { label }]) => ({ value, label }));

export const KIND_LABEL = { dm: "Direct message", comment: "Comment", sms: "Text message", chat: "Live chat", email: "Email" };

export const CONVERSATION_STATUS_MAP = {
  open: { label: "Open", variant: "info" },
  pending: { label: "Pending", variant: "warning" },
  snoozed: { label: "Snoozed", variant: "purple" },
  resolved: { label: "Resolved", variant: "neutral" },
};

export const PRIORITY_MAP = {
  low: { label: "Low", variant: "neutral" },
  normal: { label: "Normal", variant: "neutral" },
  high: { label: "High", variant: "warning" },
  urgent: { label: "Urgent", variant: "danger" },
};

export const PRIORITY_OPTIONS = Object.entries(PRIORITY_MAP).map(([value, { label }]) => ({ value, label }));

export const STATUS_TABS = [
  { value: "open", label: "Open" },
  { value: "pending", label: "Pending" },
  { value: "snoozed", label: "Snoozed" },
  { value: "resolved", label: "Resolved" },
  { value: "all", label: "All" },
];

export const CONSENT_MAP = {
  opted_in: { label: "Opted in", variant: "success" },
  opted_out: { label: "Opted out", variant: "danger" },
  pending: { label: "Pending", variant: "warning" },
};

export const DEAL_STATUS_MAP = {
  open: { label: "Open", variant: "info" },
  won: { label: "Won", variant: "success" },
  lost: { label: "Lost", variant: "neutral" },
};

// Channels whose consent ledger matters for replies and the side panel.
export const CONSENT_CHANNELS = ["email", "sms", "whatsapp", "instagram", "messenger"];

// Snooze presets resolved against `now` when the menu opens; mornings are in the workspace's time zone.
export function snoozeOptions(now) {
  const { dayKey, timezone } = shown();
  const today = dayKey(now);
  const inHours = (hours) => new Date(new Date(now).getTime() + hours * 3_600_000).toISOString();
  const morning = (days) => fromLocalInput(`${shiftDate(today, days)}T09:00`, timezone);
  const toMonday = (8 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7 || 7;
  return [
    { key: "1h", label: "1 hour", until: inHours(1) },
    { key: "3h", label: "3 hours", until: inHours(3) },
    { key: "tomorrow", label: "Tomorrow, 9:00", until: morning(1) },
    { key: "monday", label: "Next Monday, 9:00", until: morning(toMonday) },
  ];
}

export const initials = (name) =>
  String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "?";

// Display name for a thread: linked contact, then the social sender / chat visitor, then the title.
export function conversationName(conversation, contact) {
  if (contact?.name && contact.name !== "Unnamed contact") return contact.name;
  return (
    conversation?.sender?.name ||
    (conversation?.sender?.handle ? `@${conversation.sender.handle}` : "") ||
    conversation?.visitor?.name ||
    conversation?.visitor?.email ||
    conversation?.title ||
    contact?.email ||
    contact?.phone ||
    `${channelMeta(conversation?.channel).label} conversation`
  );
}

export const currency = (value, code) => shown().money(value, { currency: code, cents: false });
