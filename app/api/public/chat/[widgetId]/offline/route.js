import { adminClient } from "@/lib/supabase/admin";
import { limitByIp } from "@/lib/channels/limits";
import { assertOriginAllowed, captureOfflineMessage, loadWidget } from "@/lib/inbox/live_chat";
import { handle, notConfigured, readJson } from "@/lib/server/http";

// Outside business hours the widget collects an email + message; it lands in the inbox as an open chat.
export const runtime = "nodejs";

export async function POST(request, { params }) {
  return handle("chat.offline", async () => {
    limitByIp(request, "chat_offline", { limit: 10 });
    const { widgetId } = await params;
    const admin = adminClient();
    if (!admin) throw notConfigured("Live chat isn't configured on this server.");
    const widget = await loadWidget(admin, widgetId);
    assertOriginAllowed(widget, request);
    return captureOfflineMessage(admin, widget, request, await readJson(request));
  });
}
