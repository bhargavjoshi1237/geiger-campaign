import { POLICY_SOURCES, loadChannelSettings, quietEndsAt, sendDecision } from "@/lib/channels/policy";
import { applyQuietHours, safeTimeZone } from "@/lib/campaigns/send_time";

// Quiet hours and frequency caps for marketing messages (isomorphic): the workspace rules (Settings) and the
// channel's own rules (its Channels screen) both apply, for every channel, to campaigns and automations.

const DAY_MS = 86_400_000;
const PAGE = 1000;

// -> { channel (that channel's settings, null when unreadable), quietHours, weeklyCap, zone }
export async function loadMarketingRules(db, { projectId, channel, connectionId = null, settings = {} }) {
  return {
    channel: await loadChannelSettings(db, { projectId, channel, connectionId }),
    quietHours: settings.sending?.quietHours || null,
    weeklyCap: Number(settings.sending?.weeklyFrequencyCap) || 0,
    zone: safeTimeZone(settings.general?.timezone),
  };
}

// The first moment at or after `at` outside both quiet windows, in the contact's zone or else the workspace's.
export function nextAllowedTime(at, rules, timeZone = null) {
  const zone = safeTimeZone(timeZone, rules?.zone || "UTC");
  let current = new Date(at);
  for (let i = 0; i < 4; i += 1) {
    const workspace = applyQuietHours(current, rules?.quietHours, zone);
    const moved = quietEndsAt(rules?.channel, workspace, zone) || workspace;
    if (moved.getTime() <= current.getTime()) return current;
    current = moved;
  }
  return current;
}

export const hasQuietHours = (rules) => Boolean(rules?.quietHours || rules?.channel?.quietHours?.enabled);

// Marketing messages each contact got on any channel in the last `days` days.
export async function recentMarketingCounts(db, projectId, contactIds, { days = 7, now = Date.now() } = {}) {
  const counts = new Map();
  if (!contactIds.length) return counts;
  const since = new Date(new Date(now).getTime() - days * DAY_MS).toISOString();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("deliveries")
      .select("id, contact_id")
      .eq("project_id", projectId)
      .in("contact_id", contactIds)
      .in("source_type", POLICY_SOURCES)
      .not("status", "in", "(failed,not_sent)")
      .is("deleted_at", null)
      .gte("created_at", since)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const row of data || []) counts.set(row.contact_id, (counts.get(row.contact_id) || 0) + 1);
    if (!data || data.length < PAGE) return counts;
  }
}

// May one marketing message go to this contact now? -> { action: "send" } | { action: "later", at, reason } | { action: "skip", reason }
export async function marketingDecision(db, { rules, projectId, channel, contact, weeklyCount = 0, at = new Date(), connectionId = null, source = "campaign" }) {
  const now = new Date(at);
  const allowed = nextAllowedTime(now, rules, contact?.timezone || null);
  if (allowed > now) return { action: "later", at: allowed.toISOString(), reason: "Waiting for quiet hours to end." };
  if (rules.weeklyCap && weeklyCount >= rules.weeklyCap) {
    return { action: "skip", reason: `Weekly cap reached: ${rules.weeklyCap} ${rules.weeklyCap === 1 ? "message" : "messages"} in 7 days.` };
  }
  if (rules.channel && !rules.channel.frequencyCap?.enabled) return { action: "send" };
  return sendDecision(db, { projectId, channel, contactId: contact?.id, at: now, connectionId, source, timeZone: safeTimeZone(contact?.timezone, rules.zone || "UTC"), settings: rules.channel || undefined });
}
