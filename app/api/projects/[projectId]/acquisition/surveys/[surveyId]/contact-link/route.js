import { ApiError, badRequest, handle, notConfigured, notFound, readJson } from "@/lib/server/http";
import { assertUuid, requirePermission } from "@/lib/server/auth";
import { isSigningConfigured } from "@/lib/server/tokens";
import { surveyLink } from "@/lib/acquisition/server/contact_token";
import { findContact } from "@/lib/acquisition/server/find_contact";

// POST { email } -> { url, name }: one contact's own link to this survey, so their answers carry their name.
export const runtime = "nodejs";

export async function POST(request, { params }) {
  const { projectId, surveyId } = await params;
  return handle("acquisition.surveyContactLink", async () => {
    const { db } = await requirePermission(projectId, "campaign.acquisition.edit");
    if (!isSigningConfigured()) throw notConfigured("Personal links aren't set up on this deployment (CAMPAIGN_SIGNING_SECRET).");
    const body = await readJson(request);
    const email = String(body?.email || "").trim().toLowerCase();
    if (!email) throw badRequest("Enter the contact's email address.");
    const { data: survey, error } = await db
      .from("surveys")
      .select("id")
      .eq("id", assertUuid(surveyId, "survey id"))
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) throw new ApiError(500, "Couldn't create the link.");
    if (!survey) throw notFound("This survey doesn't exist any more.");
    const contact = await findContact(db, projectId, { email });
    if (!contact) throw notFound("No contact here has that email address. Add them in Audience first.");
    return { url: surveyLink(survey.id, contact.id), name: [contact.first_name, contact.last_name].filter(Boolean).join(" ") || contact.email };
  });
}
