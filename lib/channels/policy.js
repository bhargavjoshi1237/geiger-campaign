// sendDecision(db, { projectId, channel, contactId, at?, connectionId?, source?, timeZone?, settings? }) -> Promise<{ action: "send" } | { action: "later", at: ISO string, reason } | { action: "skip", reason }>
// Per-channel sending settings (isomorphic): defaults, quiet hours, frequency caps and SMS keywords, stored in the connection's metadata.settings.

const SMS_DEFAULTS = {
  optOutKeywords: ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"],
  optInKeywords: ["START", "YES", "UNSTOP"],
  helpKeywords: ["HELP", "INFO"],
  autoReply: true,
  optOutReply: "You're unsubscribed and won't get more messages from us. Reply START to resubscribe.",
  optInReply: "You're resubscribed. Reply STOP to unsubscribe.",
  helpReply: "Reply STOP to unsubscribe or START to resubscribe.",
  appendOptOutNotice: true,
  optOutNotice: "Reply STOP to opt out.",
};

const BASE_DEFAULTS = {
  defaultSender: "",
  replyTo: "",
  quietHours: { enabled: false, start: "21:00", end: "08:00", timezone: "UTC" },
  frequencyCap: { enabled: false, max: 3, days: 7 },
};

const CHANNEL_DEFAULTS = {
  email: {},
  sms: SMS_DEFAULTS,
  whatsapp: {},
  push: { ttlSeconds: 86_400, urgency: "normal" },
  in_app: { defaultExpiryDays: 30 },
};

const bag = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

// Settings for a connection (raw row or normalized view model), defaults filled in.
export function channelSettings(connection, channel = connection?.channel) {
  const stored = bag(connection?.settings ?? bag(connection?.metadata).settings);
  const defaults = { ...BASE_DEFAULTS, ...(CHANNEL_DEFAULTS[channel] || {}) };
  return {
    ...defaults,
    ...stored,
    quietHours: { ...BASE_DEFAULTS.quietHours, ...bag(stored.quietHours) },
    frequencyCap: { ...BASE_DEFAULTS.frequencyCap, ...bag(stored.frequencyCap) },
  };
}

export function defaultChannelSettings(channel) {
  return channelSettings(null, channel);
}

const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

// The local "HH:MM" clock for `at` in `timeZone` (falls back to UTC on an unknown zone).
export function localClock(at = new Date(), timeZone = "UTC") {
  try {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(at);
  } catch {
    return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(at);
  }
}

// True when `at` falls inside the quiet window (windows may wrap midnight, e.g. 21:00–08:00).
export function isQuietTime(settings, at = new Date(), timeZone) {
  const quiet = settings?.quietHours;
  if (!quiet?.enabled) return false;
  const start = toMinutes(quiet.start);
  const end = toMinutes(quiet.end);
  if (start == null || end == null || start === end) return false;
  const now = toMinutes(localClock(at, timeZone || quiet.timezone || "UTC"));
  return start < end ? now >= start && now < end : now >= start || now < end;
}

const DAY_MS = 86_400_000;
const SETTINGS_RETRY_MS = 15 * 60_000;

// Sources the rules apply to; replies, tests and transactional messages always go out.
export const POLICY_SOURCES = ["campaign", "automation", "broadcast"];

const isZone = (zone) => {
  try {
    return Boolean(zone) && Boolean(new Intl.DateTimeFormat("en-US", { timeZone: zone }));
  } catch {
    return false;
  }
};

// The moment the current quiet window ends, or null when `at` is outside it.
export function quietEndsAt(settings, at = new Date(), timeZone) {
  const zone = isZone(timeZone) ? timeZone : settings?.quietHours?.timezone || "UTC";
  if (!isQuietTime(settings, at, zone)) return null;
  const wait = (toMinutes(settings.quietHours.end) - toMinutes(localClock(at, zone)) + 1440) % 1440 || 1440;
  const minute = Math.floor(new Date(at).getTime() / 60_000);
  return new Date((minute + wait) * 60_000);
}

// Quiet hours first (the cap is counted again when the held message is due), then the cap.
export function decideSend({ settings, timeZone, sentCount = 0, at = new Date() }) {
  const until = quietEndsAt(settings, at, timeZone);
  if (until) return { action: "later", at: until.toISOString(), reason: "Quiet hours for this channel." };
  const cap = settings?.frequencyCap;
  const max = Number(cap?.max) || 0;
  if (cap?.enabled && max > 0 && sentCount >= max) {
    return { action: "skip", reason: `Channel cap reached: ${max} message${max === 1 ? "" : "s"} in ${Number(cap.days) || 7} days.` };
  }
  return { action: "send" };
}

// The channel's saved rules for a project (defaults when it isn't connected); null when they can't be read.
export async function loadChannelSettings(db, { projectId, channel, connectionId = null }) {
  let query = db.from("channel_connections").select("id, channel, metadata").eq("project_id", projectId).eq("channel", channel).is("deleted_at", null);
  query = connectionId ? query.eq("id", connectionId) : query.eq("status", "connected").order("created_at");
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) {
    console.error("[channels.policy.settings]", error.message);
    return null;
  }
  return channelSettings(data, channel);
}

// Whether one marketing message may go to a contact now; pass `settings` and `timeZone` to skip their lookups in a loop.
export async function sendDecision(db, { projectId, channel, contactId, at = new Date(), connectionId = null, source = "campaign", timeZone, settings }) {
  if (!POLICY_SOURCES.includes(source)) return { action: "send" };
  const now = new Date(at);
  const retry = { action: "later", at: new Date(now.getTime() + SETTINGS_RETRY_MS).toISOString(), reason: "Couldn't check the channel's sending rules." };
  const rules = settings || (await loadChannelSettings(db, { projectId, channel, connectionId }));
  if (!rules) return retry;
  const { quietHours, frequencyCap } = rules;
  if (!quietHours?.enabled && !frequencyCap?.enabled) return { action: "send" };

  let zone = timeZone;
  if (quietHours?.enabled && zone === undefined && contactId) {
    const { data } = await db.from("contacts").select("timezone").eq("project_id", projectId).eq("id", contactId).maybeSingle();
    zone = data?.timezone || null;
  }

  let sentCount = 0;
  if (frequencyCap?.enabled && contactId) {
    const since = new Date(now.getTime() - (Number(frequencyCap.days) || 7) * DAY_MS).toISOString();
    const { count, error } = await db
      .from("deliveries")
      .select("id", { count: "exact", head: true })
      .eq("project_id", projectId)
      .eq("channel", channel)
      .eq("contact_id", contactId)
      .in("source_type", POLICY_SOURCES)
      .not("status", "in", "(failed,not_sent)")
      .is("deleted_at", null)
      .gte("created_at", since);
    if (error) {
      console.error("[channels.policy.cap]", error.message);
      return retry;
    }
    sentCount = count || 0;
  }
  return decideSend({ settings: rules, timeZone: zone, sentCount, at: now });
}

const normalizeKeyword = (text) => String(text || "").trim().toUpperCase().replace(/[^\p{L}\p{N}\s]/gu, "").trim();

// "opt_out" | "opt_in" | "help" | null — carriers treat a message that is exactly the keyword as the command.
export function matchSmsKeyword(body, settings = SMS_DEFAULTS) {
  const word = normalizeKeyword(body);
  if (!word) return null;
  const has = (list) => (list || []).some((k) => normalizeKeyword(k) === word);
  if (has(settings.optOutKeywords)) return "opt_out";
  if (has(settings.optInKeywords)) return "opt_in";
  if (has(settings.helpKeywords)) return "help";
  return null;
}

// "STOP, unsubscribe" -> ["STOP", "UNSUBSCRIBE"]
export function parseKeywordList(text) {
  return Array.from(new Set(String(text || "").split(/[,\s]+/).map(normalizeKeyword).filter(Boolean)));
}
