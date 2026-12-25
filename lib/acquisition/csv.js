// CSV of what visitors typed (pure).
export { toCsv as visitorCsv } from "@/lib/audience/csv";

export const csvFileName = (name, suffix) =>
  `${
    String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "export"
  }-${suffix}.csv`;
