import { ApiError, badRequest, handle, readJson } from "@/lib/server/http";
import { assertUuid, requirePermission } from "@/lib/server/auth";
import { recomputeLinkRollups } from "@/lib/creators/attribution";
import { WRITE_KEY } from "@/lib/creators/server";

// POST { linkIds } -> { links }: adds up conversions, sales and commission again for these links.
export const runtime = "nodejs";

const MAX_LINKS = 100;
const COLUMNS = "id, clicks, conversions, revenue, commission_earned, last_click_at, totals:metadata->totals";

export async function POST(request, { params }) {
  const { projectId } = await params;
  return handle("creators.links.recompute", async () => {
    const { db } = await requirePermission(projectId, WRITE_KEY);
    const body = await readJson(request);
    const ids = [...new Set(Array.isArray(body?.linkIds) ? body.linkIds : [])];
    if (!ids.length || ids.length > MAX_LINKS) throw badRequest(`Send between 1 and ${MAX_LINKS} links.`);
    ids.forEach((id) => assertUuid(id, "link id"));

    const owned = () => db.from("affiliate_links").select(COLUMNS).eq("project_id", projectId).in("id", ids).is("deleted_at", null);
    const { data: before, error } = await owned();
    if (error) throw new ApiError(500, "Couldn't load these links.");
    const ok = before.length ? await recomputeLinkRollups(db, before.map((l) => l.id)) : true;
    if (!ok) throw new ApiError(500, "Couldn't update the totals.");
    const { data: after, error: readError } = await owned();
    if (readError) throw new ApiError(500, "Couldn't load the new totals.");
    return Response.json({ links: after });
  });
}
