import { badRequest, handle, readJson } from "@/lib/server/http";
import { assertUuid, requireMember, requirePermission } from "@/lib/server/auth";
import { connectStore, disconnectStore, getStoreConnection, refreshWebhooks, setStoreSecret } from "@/lib/commerce/connection";

// GET: ingest URL, secret status and API connection. POST: generate / rotate the signing secret (Shopify: save
// the pasted one). PUT { action: "connect", ...keys } or { action: "webhooks" }. DELETE: forget the API keys.
export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(_request, { params }) {
  const { projectId, storeId } = await params;
  return handle("commerce.connection.get", async () => {
    const { db } = await requireMember(projectId);
    return getStoreConnection(db, projectId, assertUuid(storeId, "store id"));
  });
}

export async function POST(request, { params }) {
  const { projectId, storeId } = await params;
  return handle("commerce.connection.rotate", async () => {
    const { db } = await requirePermission(projectId, "campaign.commerce.edit");
    const body = request.headers.get("content-type")?.includes("json") ? await readJson(request) : {};
    return setStoreSecret(db, projectId, assertUuid(storeId, "store id"), { secret: body?.secret });
  });
}

export async function PUT(request, { params }) {
  const { projectId, storeId } = await params;
  return handle("commerce.connection.connect", async () => {
    const { db } = await requirePermission(projectId, "campaign.commerce.edit");
    const id = assertUuid(storeId, "store id");
    const body = await readJson(request);
    if (body?.action === "connect") return connectStore(db, projectId, id, body);
    if (body?.action === "webhooks") return refreshWebhooks(db, projectId, id);
    throw badRequest("Unknown action.");
  });
}

export async function DELETE(_request, { params }) {
  const { projectId, storeId } = await params;
  return handle("commerce.connection.disconnect", async () => {
    const { db } = await requirePermission(projectId, "campaign.commerce.edit");
    return disconnectStore(db, projectId, assertUuid(storeId, "store id"));
  });
}
