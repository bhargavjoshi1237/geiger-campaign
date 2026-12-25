import { ApiError, badRequest, handle, notConfigured } from "@/lib/server/http";
import { requirePermission } from "@/lib/server/auth";
import { adminClient } from "@/lib/supabase/admin";
import { cleanSlug } from "@/lib/social/bio_server";

// GET ?slug=my-shop&exceptId=<page id> -> { available } across every project (/bio/<slug> names no project).
export const runtime = "nodejs";

export async function GET(request, { params }) {
  const { projectId } = await params;
  return handle("acquisition.bioSlug", async () => {
    await requirePermission(projectId, "campaign.social.edit");
    const db = adminClient();
    if (!db) throw notConfigured("Page addresses can't be checked right now.");
    const search = new URL(request.url).searchParams;
    const slug = cleanSlug(search.get("slug"));
    if (slug.length < 2) throw badRequest("The page address needs at least 2 letters or numbers.");
    const { data, error } = await db.from("bio_pages").select("id").eq("slug", slug).is("deleted_at", null).limit(2);
    if (error) throw new ApiError(500, "Couldn't check the address.");
    const exceptId = search.get("exceptId");
    return { slug, available: !(data || []).some((row) => row.id !== exceptId) };
  });
}
