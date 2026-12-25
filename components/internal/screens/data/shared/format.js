// Button styles, the app's own address and copying, shared by the Data and Integrations screens (pure).
// Numbers and dates come from useDataFormat(), which follows Settings -> General.

export const OUTLINE_BUTTON = "border-border bg-transparent text-muted-foreground hover:bg-surface-active hover:text-foreground";

export const DANGER_ICON_BUTTON = "text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400";

export const DANGER_BUTTON = "bg-red-500/90 text-white hover:bg-red-500";

// The browser origin + base path, for snippets that point back at this deployment.
export function appBaseUrl() {
  if (typeof window === "undefined") return "";
  return `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH || ""}`;
}

export function copyText(text, toast, label = "Copied to clipboard.") {
  if (typeof navigator === "undefined" || !navigator.clipboard) {
    toast.error("Clipboard isn't available in this browser.");
    return;
  }
  navigator.clipboard.writeText(text).then(
    () => toast.success(label),
    () => toast.error("Couldn't copy to the clipboard."),
  );
}
