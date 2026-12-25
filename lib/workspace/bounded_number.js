// A number from stored settings, kept between `min` and `max`; anything that isn't a plain number gives `fallback`.
export function boundedNumber(value, min, max, fallback = min) {
  const number = typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
  return Number.isNaN(number) ? fallback : Math.min(max, Math.max(min, number));
}

// Ten years: longer than any wait or look-back makes sense, and short enough for every date calculation.
export const MAX_DAYS = 3650;
