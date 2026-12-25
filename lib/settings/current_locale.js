import { readGeneral, soleGeneral } from "./general_store";
import { workspaceFormatters } from "./locale";

// Formatters for plain helper functions, which can't use a hook. They follow the open project's time zone, number format and
// currency. Screens wait for the settings and render again when they change, because ScreenArea reads useWorkspaceLocale().

const PROJECT_IN_PATH = /\/project\/([0-9a-f-]{36})/i;

// The browser's own time zone, used until the workspace has saved one.
export function viewerZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

let made = { general: undefined, formatters: null };

export function shown() {
  const id = typeof window === "undefined" ? null : PROJECT_IN_PATH.exec(window.location.pathname)?.[1];
  // The public demo has one project and no id in its address.
  const general = (id ? readGeneral(id) : soleGeneral()) || null;
  if (made.formatters && made.general === general) return made.formatters;
  made = { general, formatters: workspaceFormatters(general || { timezone: viewerZone() }) };
  return made.formatters;
}

// A day without a time ("2026-12-24"), which is the same day in every time zone.
export const shownDay = (day, options = { day: "numeric", month: "short", year: "numeric" }) => shown().date(`${day}T00:00:00Z`, { ...options, timeZone: "UTC" });

// "Europe/Lisbon", for the line under a field that asks for a time.
export const shownZone = () => shown().timezone.replace(/_/g, " ");
