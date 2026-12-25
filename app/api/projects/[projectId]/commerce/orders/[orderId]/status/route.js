import { handle, notConfigured, readJson } from "@/lib/server/http";
import { assertUuid, requirePermission } from "@/lib/server/auth";
import { adminClient } from "@/lib/supabase/admin";
import { correctOrderStatus } from "@/lib/commerce/order_events";

// POST { status } -> { order }: corrects an order's status in Geiger. A refund or cancellation is recorded like one
// from the store, so campaign revenue and creators' commission follow.
export const runtime = "nodejs";

export async function POST(request, { params }) {
  const { projectId, orderId } = await params;
  return handle("commerce.order_status", async () => {
    const { db } = await requirePermission(projectId, "campaign.commerce.edit");
    const admin = adminClient();
    if (!admin) throw notConfigured("Orders can't be changed on this deployment yet.");
    const body = await readJson(request);
    return { order: await correctOrderStatus(db, admin, { projectId, orderId: assertUuid(orderId, "order id"), status: body?.status }) };
  });
}
