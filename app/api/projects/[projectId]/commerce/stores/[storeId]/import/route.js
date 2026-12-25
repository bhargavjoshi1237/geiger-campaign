import { ApiError, badRequest, handle, notFound, readJson } from "@/lib/server/http";
import { assertUuid, requireMember, requirePermission } from "@/lib/server/auth";
import { requireAdminDb } from "@/lib/integrations/admin_db";
import { cancelImport, importView, latestImport, runImportSlice, startImport } from "@/lib/commerce/import_server";
import { normalizeImport } from "@/lib/commerce/import_plan";
import { PlatformError } from "@/lib/commerce/platform_error";

// GET: the latest import. POST { action: "start" | "step" }: start (or carry on), or work on it for a few
// seconds; the screen keeps asking for steps while it's open. DELETE: stop it. What's imported stays.
export const runtime = "nodejs";
export const maxDuration = 120;

const SLICE_MS = 20_000;

async function loadStore(db, projectId, storeId) {
  const { data } = await db.from("stores").select("*").eq("project_id", projectId).eq("id", assertUuid(storeId, "store id")).is("deleted_at", null).maybeSingle();
  if (!data) throw notFound("Store not found.");
  return data;
}

export async function GET(_request, { params }) {
  const { projectId, storeId } = await params;
  return handle("commerce.import.get", async () => {
    const { db } = await requireMember(projectId);
    const store = await loadStore(db, projectId, storeId);
    return { import: normalizeImport(await latestImport(db, store.id)) };
  });
}

export async function POST(request, { params }) {
  const { projectId, storeId } = await params;
  return handle("commerce.import.run", async () => {
    const { db, user } = await requirePermission(projectId, "campaign.commerce.edit");
    const store = await loadStore(db, projectId, storeId);
    const body = await readJson(request);
    const admin = requireAdminDb();
    if (body?.action === "start") {
      try {
        return importView({ record: await startImport(admin, store, { userId: user.id }) });
      } catch (error) {
        if (error instanceof PlatformError) throw new ApiError(400, error.message, error.code);
        throw error;
      }
    }
    if (body?.action !== "step") throw badRequest("Unknown action.");
    const current = await latestImport(admin, store.id);
    if (!current) throw notFound("There's no import to carry on.");
    if (current.status !== "running") return importView({ record: current });
    return importView(await runImportSlice(admin, current.id, { deadline: Date.now() + SLICE_MS }));
  });
}

export async function DELETE(_request, { params }) {
  const { projectId, storeId } = await params;
  return handle("commerce.import.cancel", async () => {
    const { db } = await requirePermission(projectId, "campaign.commerce.edit");
    const store = await loadStore(db, projectId, storeId);
    return { import: normalizeImport(await cancelImport(requireAdminDb(), store.id)) };
  });
}
