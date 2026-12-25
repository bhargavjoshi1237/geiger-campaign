import { DEFAULT_SEND_TIME } from "./send_time";

// The workspace send-time defaults for server code (any campaign-schema db), with defaults filled in.
export async function loadSendTimeSettings(db, projectId) {
  const { data } = await db.from("send_time_settings").select("*").eq("project_id", projectId).is("deleted_at", null).maybeSingle();
  if (!data) return { ...DEFAULT_SEND_TIME };
  return {
    enabled: !!data.enabled,
    strategy: data.strategy === "timezone" ? "timezone" : "optimized",
    fallbackHour: Number(data.fallback_hour ?? DEFAULT_SEND_TIME.fallbackHour),
    windowHours: Number(data.window_hours ?? DEFAULT_SEND_TIME.windowHours),
    minOpens: Number(data.min_opens ?? DEFAULT_SEND_TIME.minOpens),
    localTime: data.local_time || DEFAULT_SEND_TIME.localTime,
  };
}
