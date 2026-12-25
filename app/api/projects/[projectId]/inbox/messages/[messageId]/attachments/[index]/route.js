import { loadConversation } from "@/lib/inbox/server";
import { openAttachment } from "@/lib/inbox/media";
import { requireAdminDb } from "@/lib/channels/route_context";
import { assertUuid, requireMember } from "@/lib/server/auth";
import { handle, notFound } from "@/lib/server/http";

// Opens one file a person sent us. The message is read under the caller's own access; only the download uses the
// channel's stored credentials, which never reach the browser.
export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(_request, { params }) {
  return handle("inbox.attachment", async () => {
    const { projectId, messageId, index } = await params;
    assertUuid(messageId, "message id");
    const { db } = await requireMember(projectId);
    const { data: message } = await db.from("conversation_messages").select("conversation_id, attachments").eq("project_id", projectId).eq("id", messageId).is("deleted_at", null).maybeSingle();
    const attachment = Array.isArray(message?.attachments) && /^\d{1,2}$/.test(index) ? message.attachments[Number(index)] : null;
    if (!attachment) throw notFound("That file doesn't exist.");
    const conversation = await loadConversation(db, projectId, message.conversation_id);
    return openAttachment(requireAdminDb(), { projectId, conversation, attachment });
  });
}
