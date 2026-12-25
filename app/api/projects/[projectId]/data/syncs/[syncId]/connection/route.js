import { forbidden, handle, readJson } from "@/lib/server/http";
import { assertUuid, requirePermission } from "@/lib/server/auth";
import { hasPermission, requireAdminDb } from "@/lib/integrations/admin_db";
import { loadSync, updateSyncConnection } from "@/lib/data/syncs";

// PUT { config, credentials? }: change where a warehouse sync writes, or its keys. Tried out first; the keys
// are stored encrypted and never returned.
export const runtime = "nodejs";
export const maxDuration = 120;

export async function PUT(request, { params }) {
  return handle("data.syncs.connection", async () => {
    const { projectId, syncId } = await params;
    const ctx = await requirePermission(projectId, "campaign.data.manage");
    const db = requireAdminDb();
    const id = assertUuid(syncId, "sync id");
    const sync = await loadSync(db, projectId, id);
    if (sync.source === "contacts" && !(await hasPermission(ctx, projectId, "campaign.contact.export"))) {
      throw forbidden("Sending contacts to another system needs the contact export permission.");
    }
    return updateSyncConnection(db, projectId, id, await readJson(request));
  });
}
