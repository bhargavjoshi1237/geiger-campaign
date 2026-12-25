import { after } from "next/server";
import { AFTER_RESPONSE_MS } from "@/lib/campaigns/route_context";
import { handle, readJson } from "@/lib/server/http";
import { enrollManually } from "@/lib/automations/server";

// POST /api/projects/:projectId/automations/:automationId/enroll { contactIds } — adds contacts to a live
// automation by hand and starts their first steps after the response (campaign.automation.edit).
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request, { params }) {
  return handle("automations.enroll", async () => {
    const { projectId, automationId } = await params;
    const { response, run } = await enrollManually(projectId, automationId, await readJson(request));
    if (run) after(() => run(Date.now() + AFTER_RESPONSE_MS).catch((error) => console.error("[automations.enroll.run]", error)));
    return response;
  });
}
