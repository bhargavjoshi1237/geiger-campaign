import { ApiError, handle, notConfigured, notFound } from "@/lib/server/http";
import { assertUuid, requirePermission } from "@/lib/server/auth";
import { isSigningConfigured } from "@/lib/server/tokens";
import { PREVIEW_DAYS, pagePreviewLink } from "@/lib/acquisition/server/page_preview";

// POST -> { url, days }: a signed link that shows this landing page's saved version before it's published.
export const runtime = "nodejs";

export async function POST(_request, { params }) {
  const { projectId, pageId } = await params;
  return handle("acquisition.pagePreview", async () => {
    const { db } = await requirePermission(projectId, "campaign.acquisition.edit");
    if (!isSigningConfigured()) throw notConfigured("Preview links aren't set up on this deployment (CAMPAIGN_SIGNING_SECRET).");
    const { data, error } = await db
      .from("landing_pages")
      .select("id")
      .eq("id", assertUuid(pageId, "page id"))
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new ApiError(500, "Couldn't create the preview link.");
    if (!data) throw notFound("This page doesn't exist any more.");
    return { url: pagePreviewLink(data.id), days: PREVIEW_DAYS };
  });
}
