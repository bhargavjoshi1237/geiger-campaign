import { assertUuid, requirePermission } from "@/lib/server/auth";
import { handle, notFound } from "@/lib/server/http";
import { adminClient } from "@/lib/supabase/admin";
import { toContactModel } from "@/lib/audience/contact_model";
import { emitWebhook } from "@/lib/webhooks/emit";

// Tells webhooks and Slack about a contact the caller just typed in; the browser writes the row itself, so this
// only accepts the caller's own contact from the last few minutes, and announces it once.
export const runtime = "nodejs";

const FRESH_MS = 10 * 60_000;

export async function POST(_request, { params }) {
  const { projectId, contactId } = await params;
  return handle("audience.contactCreated", async () => {
    const { db, user } = await requirePermission(projectId, "campaign.contact.edit");
    assertUuid(contactId, "contact id");
    const { data: contact } = await db
      .from("contacts")
      .select("*")
      .eq("project_id", projectId)
      .eq("id", contactId)
      .eq("created_by", user.id)
      .eq("source", "manual")
      .gte("created_at", new Date(Date.now() - FRESH_MS).toISOString())
      .is("deleted_at", null)
      .maybeSingle();
    if (!contact) throw notFound("That contact doesn't exist.");
    const admin = adminClient();
    if (!admin) return { ok: true, queued: 0 };
    const { data: earlier } = await admin
      .from("webhook_deliveries")
      .select("id")
      .eq("project_id", projectId)
      .eq("event", "contact.created")
      .eq("payload->data->contact->>id", contactId)
      .limit(1);
    if (earlier?.length) return { ok: true, queued: 0 };
    return { ok: true, queued: await emitWebhook(admin, projectId, "contact.created", { contact: toContactModel(contact), source: "manual" }) };
  });
}
