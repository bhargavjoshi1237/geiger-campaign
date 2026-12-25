"use client";

import { useMemo } from "react";
import { statValue } from "@/components/internal/shared/stat_value";
import { useWorkspaceLocale } from "@/lib/settings/use_workspace_locale";

// Numbers and dates for the Channels and Transactional screens, following Settings -> General.
export function useChannelFormat() {
  const workspace = useWorkspaceLocale();

  return useMemo(() => {
    const { money, number, percent, date, dateTime, timezone } = workspace;
    const num = (value) => number(value);
    const rate = (part, whole) => (whole ? percent((part / whole) * 100, 0) : "—");

    // "5 min ago", for a table cell; `now` comes from useNow() so render stays pure.
    const formatRelative = (iso, now) => {
      if (!iso) return "Never";
      const diff = Math.max(0, (now - new Date(iso).getTime()) / 1000);
      if (diff < 60) return "Just now";
      if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
      if (diff < 86_400) return `${Math.floor(diff / 3600)} h ago`;
      if (diff < 86_400 * 30) return `${Math.floor(diff / 86_400)} d ago`;
      return date(iso);
    };

    return {
      timezone,
      money: (value, currency) => money(value, { currency }),
      num,
      stat: (value) => statValue(number(value)),
      rate,
      formatDate: (iso) => date(iso),
      formatDateTime: (iso) => dateTime(iso),
      formatRelative,
      // The same inside a sentence: "Checked just now."
      relativeInText: (iso, now) => formatRelative(iso, now).replace(/^(Never|Just now)$/, (word) => word.toLowerCase()),
      // KPI strip over loadDeliveryCounts(); dashes until the counts are in.
      deliveryStats: (counts, { label = "Sent" } = {}) => {
        const { delivered = 0, accepted = 0, failed = 0, blocked = 0 } = counts || {};
        const reached = delivered + accepted;
        const show = (value) => (counts ? statValue(number(value)) : "—");
        return [
          { label, value: show(reached), footer: "last 30 days" },
          { label: "Delivered", value: show(delivered), footer: `${rate(delivered, reached)} of sent` },
          { label: "Failed", value: show(failed), footer: `${rate(failed, reached + failed)} failure rate` },
          { label: "Not sent", value: show(blocked), footer: "blocked before the provider" },
        ];
      },
    };
  }, [workspace]);
}
