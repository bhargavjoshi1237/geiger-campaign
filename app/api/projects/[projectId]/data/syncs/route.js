import { forbidden, handle, json, readJson } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/auth";
import { hasPermission, requireAdminDb } from "@/lib/integrations/admin_db";
import { createSync } from "@/lib/data/syncs";

// Create a warehouse sync. Webhook syncs return their signing `secret` in this response only; warehouse keys are
// tried out, stored encrypted and never returned. Sending contacts elsewhere also needs contact.export.
export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request, { params }) {
  return handle("data.syncs.create", async () => {
    const { projectId } = await params;
    const ctx = await requirePermission(projectId, "campaign.data.manage");
    const body = await readJson(request);
    if (body?.source === "contacts" && !(await hasPermission(ctx, projectId, "campaign.contact.export"))) {
      throw forbidden("Sending contacts to another system needs the contact export permission.");
    }
    return json(await createSync(requireAdminDb(), projectId, body, ctx.user.id), 201);
  });
}
