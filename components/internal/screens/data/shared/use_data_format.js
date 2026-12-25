"use client";

import { useMemo } from "react";
import { useCommerceFormat } from "@/components/internal/screens/commerce/use_commerce_format";
import { formatValue } from "@/lib/data/fields";

// Numbers and dates for the data screens, following Settings -> General, plus one stored field's value.
export function useDataFormat() {
  const format = useCommerceFormat();
  return useMemo(
    () => ({
      ...format,
      relativeTime: (value, { empty = "Never" } = {}) => (value ? format.relativeTime(value) : empty),
      fieldValue: (field, value) => formatValue(field, value, format.locale),
    }),
    [format],
  );
}
