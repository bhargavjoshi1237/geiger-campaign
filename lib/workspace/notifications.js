"use client";

import { isSupabaseConfigured, publicClient } from "@/supabase/components/campaign-client";
import { getUser } from "@/lib/supabase/user";

// The suite bell: public.flow_notifications rows addressed to the signed-in user, written by every Geiger app.
// Pure: console.error on failure and return null / false.

const TABLE = "flow_notifications";
const LIMIT = 100;

function parseExtra(extra) {
  if (typeof extra !== "string") return extra && typeof extra === "object" ? extra : {};
  try {
    return JSON.parse(extra) || {};
  } catch {
    return {};
  }
}

function normalizeNotification(row) {
  const extra = parseExtra(row.extra);
  return {
    id: row.id,
    title: row.title || "Notification",
    description: row.description || "",
    type: row.type || "",
    icon: row.icon || "",
    time: row.time || row.created_at || null,
    read: Boolean(row.read),
    quote: extra.type === "comment" ? extra.text || "" : "",
    // Set when the row points at a conversation in this app.
    conversationId: extra.conversationId || null,
    projectId: extra.projectId || null,
  };
}

// The newest notifications, or null when they couldn't be read.
export async function listNotifications() {
  if (!isSupabaseConfigured()) return [];
  try {
    const user = await getUser();
    if (!user) return [];
    const { data, error } = await publicClient()
      .from(TABLE)
      .select("*")
      .eq("user_id", user.id)
      .order("time", { ascending: false })
      .limit(LIMIT);
    if (error) {
      console.error("[notifications.list]", error.message);
      return null;
    }
    // Flow archives rows by setting deleted_at.
    return (data || []).filter((row) => !row.deleted_at).map(normalizeNotification);
  } catch (e) {
    console.error("[notifications.list]", e);
    return null;
  }
}

export async function markNotificationsRead(ids) {
  if (!ids?.length || !isSupabaseConfigured()) return false;
  try {
    const user = await getUser();
    if (!user) return false;
    const { data, error } = await publicClient()
      .from(TABLE)
      .update({ read: true })
      .eq("user_id", user.id)
      .in("id", ids)
      .select("id");
    if (error) {
      console.error("[notifications.read]", error.message);
      return false;
    }
    return (data || []).length === ids.length;
  } catch (e) {
    console.error("[notifications.read]", e);
    return false;
  }
}
