"use client";

import { useMemo } from "react";
import { statValue } from "@/components/internal/shared/stat_value";
import { useCommerceFormat } from "@/components/internal/screens/commerce/use_commerce_format";
import { useWorkspaceLocale } from "@/lib/settings/use_workspace_locale";
import { shiftDate } from "@/lib/automations/schedule";
import { dueState, fromLocalInput, toLocalInput, totalsByCurrency } from "@/lib/crm/format";

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// Money, numbers and dates for the CRM screens, following Settings -> General. Values in different
// currencies are listed side by side, never added.
export function useCrmFormat() {
  const format = useCommerceFormat();
  const { money, dayKey } = useWorkspaceLocale();

  return useMemo(() => {
    const { timezone, currency: home, locale } = format;
    const formatMoney = (value, currency) => money(value, { currency, cents: "auto" });
    // A stored calendar day ("2026-10-27") is the same day everywhere.
    const day = (value, options) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(new Date(`${value}T00:00:00Z`));

    return {
      ...format,
      formatMoney,
      dayKey,
      formatDate: (value) => (DAY_ONLY.test(value || "") ? day(value, { day: "numeric", month: "short", year: "numeric" }) : format.formatDate(value)),
      dayLabel: (key, now) => {
        const today = dayKey(now);
        if (key === today) return "Today";
        if (key === shiftDate(today, -1)) return "Yesterday";
        return day(key, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
      },
      dueState: (value, now) => dueState(value, now, timezone),
      toLocalInput: (value) => toLocalInput(value, timezone),
      fromLocalInput: (value) => fromLocalInput(value, timezone),
      // Headline currency plus the others: { value, footer } for a tile, `text` for one line.
      moneySummary: (items, valueOf) => {
        const [first, ...rest] = totalsByCurrency(items, valueOf, home);
        const value = formatMoney(first?.total ?? 0, first?.currency ?? home);
        const others = rest.map((t) => formatMoney(t.total, t.currency));
        return { value: statValue(value), footer: others.length ? `Plus ${others.join(" · ")}` : "", text: [value, ...others].join(" · ") };
      },
    };
  }, [format, money, dayKey]);
}
