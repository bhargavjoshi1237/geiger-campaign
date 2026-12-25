import { handle, json, readJson } from "@/lib/server/http";
import { assertInAppEnabled, resolveSdkContact, resolveSdkProject } from "@/lib/channels/sdk";
import { limitByIp } from "@/lib/channels/limits";
import { requireAdminDb } from "@/lib/channels/route_context";

export const runtime = "nodejs";

// In-app SDK: the signed-in user's live messages (unread + read, not expired).
//   POST { key, user: <email|contact id>, hash: <HMAC-SHA256 hex> } keeps the user out of URLs and logs; the embed script uses it.
//   GET ?key=gcp_…&user=…&hash=… returns the same.
export async function GET(request) {
  const query = new URL(request.url).searchParams;
  return listMessages(request, async () => ({ key: query.get("key"), user: query.get("user"), hash: query.get("hash") }));
}

export async function POST(request) {
  return listMessages(request, () => readJson(request));
}

function listMessages(request, readInput) {
  return handle("public.in_app.list", async () => {
    limitByIp(request, "in_app_list", { limit: 120 });
    const db = requireAdminDb();
    const input = await readInput();
    const { projectId } = await resolveSdkProject(db, request, input);
    await assertInAppEnabled(db, projectId);
    const { contact } = await resolveSdkContact(db, projectId, { user: input.user, hash: input.hash });

    const now = new Date().toISOString();
    const { data } = await db
      .from("in_app_messages")
      .select("id, format, title, body, cta, status, created_at, expires_at, clicked_at")
      .eq("project_id", projectId)
      .eq("contact_id", contact.id)
      .is("deleted_at", null)
      .in("status", ["unread", "read"])
      .or(`expires_at.is.null,expires_at.gt.${now}`)
      .order("created_at", { ascending: false })
      .limit(50);
    const messages = (data || []).map((m) => ({
      id: m.id,
      format: m.format,
      title: m.title,
      body: m.body,
      cta: m.cta && m.cta.url ? m.cta : null,
      read: m.status === "read",
      clicked: Boolean(m.clicked_at),
      createdAt: m.created_at,
      expiresAt: m.expires_at,
    }));
    return json({ messages, unread: messages.filter((m) => !m.read).length }, 200, { "Cache-Control": "no-store" });
  });
}
