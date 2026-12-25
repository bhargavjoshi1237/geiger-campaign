"use client";

import { useMemo } from "react";
import { statValue } from "@/components/internal/shared/stat_value";
import { useWorkspaceLocale } from "@/lib/settings/use_workspace_locale";
import { zonedTimeToUtc } from "@/lib/automations/schedule";
import { formatCouponValue } from "@/lib/commerce/coupons";

// Money, numbers and dates for the commerce screens, following Settings -> General. An amount recorded in
// another currency keeps its own code and is never converted or added to the rest.
export function useCommerceFormat() {
  const locale = useWorkspaceLocale();

  return useMemo(() => {
    const { money, number, percent, date, dateTime, dayKey, timezone, currency } = locale;
    const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "short" });

    const relativeTime = (value, now = Date.now()) => {
      const t = value ? new Date(value).getTime() : NaN;
      if (Number.isNaN(t)) return "—";
      const minutes = Math.round((t - now) / 60_000);
      const size = Math.abs(minutes);
      if (size < 1) return ago.format(0, "second");
      if (size < 60) return ago.format(minutes, "minute");
      if (size < 60 * 24) return ago.format(Math.round(minutes / 60), "hour");
      if (size < 60 * 24 * 30) return ago.format(Math.round(minutes / 1440), "day");
      return date(value);
    };

    // <input type="date"> value <-> ISO timestamp: the day starts and ends in the workspace's time zone.
    const dateInputToIso = (value, endOfDay = false) => {
      const [year, month, day] = String(value || "").split("-").map(Number);
      if (!year || !month || !day) return null;
      return zonedTimeToUtc({ year, month, day, ...(endOfDay ? { hour: 23, minute: 59, second: 59 } : {}) }, timezone).toISOString();
    };

    return {
      timezone,
      currency,
      locale: locale.locale,
      money: (value, code) => money(value, { currency: code }),
      count: (value) => number(value),
      formatDate: (value) => date(value),
      formatDateTime: (value) => dateTime(value),
      relativeTime,
      isoToDateInput: (value) => dayKey(value),
      dateInputToIso,
      couponValue: (coupon, code) => formatCouponValue(coupon, code || currency, locale),
      // What the headline total leaves out: "Plus €120.00 and £40.00 in other currencies", or "".
      otherTotals: (total) => {
        const rest = total.others.map((o) => money(o.total, { currency: o.currency, cents: "auto" }));
        return rest.length ? `Plus ${new Intl.ListFormat("en", { type: "conjunction" }).format(rest)} in other currencies` : "";
      },
      // For StatsBar tiles.
      moneyStat: (value, code) => statValue(money(value, { currency: code, cents: "auto" })),
      countStat: (value) => statValue(number(value)),
      percentStat: (value) => statValue(percent(value, 1)),
    };
  }, [locale]);
}
