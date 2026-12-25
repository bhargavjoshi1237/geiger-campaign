import { handle, readJson } from "@/lib/server/http";
import { assertUuid, requirePermission } from "@/lib/server/auth";
import { pushCoupon, unpushCoupon } from "@/lib/commerce/coupon_push";

// POST { storeId? } -> { storeSync, total, pushed, more }: creates or updates the coupon in its store and sends
// codes for up to 20 seconds; call again while `more` is true. DELETE takes it out of the store.
export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request, { params }) {
  const { projectId, couponId } = await params;
  return handle("commerce.coupon_store.push", async () => {
    const { db } = await requirePermission(projectId, "campaign.commerce.edit");
    const body = request.headers.get("content-type")?.includes("json") ? await readJson(request) : {};
    return pushCoupon(db, projectId, assertUuid(couponId, "coupon id"), { storeId: body?.storeId ? assertUuid(body.storeId, "store id") : null });
  });
}

export async function DELETE(_request, { params }) {
  const { projectId, couponId } = await params;
  return handle("commerce.coupon_store.remove", async () => {
    const { db } = await requirePermission(projectId, "campaign.commerce.edit");
    return unpushCoupon(db, projectId, assertUuid(couponId, "coupon id"));
  });
}
