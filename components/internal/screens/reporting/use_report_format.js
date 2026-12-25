"use client";

import { useMemo } from "react";
import { reportFormatters } from "@/lib/reporting/format";
import { useWorkspaceLocale } from "@/lib/settings/use_workspace_locale";

// Numbers, money, dates and the time zone for the reporting screens, following Settings -> General.
export function useReportFormat() {
  const { timezone, locale, currency } = useWorkspaceLocale();
  return useMemo(() => reportFormatters({ timezone, locale, currency }), [timezone, locale, currency]);
}
