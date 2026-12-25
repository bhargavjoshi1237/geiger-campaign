import { after } from "next/server";
import { AFTER_RESPONSE_MS, campaignRoute } from "@/lib/campaigns/route_context";
import { retryCampaignSend } from "@/lib/campaigns/sender";
import { handle } from "@/lib/server/http";

// Sends again to the recipients whose message failed.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(_request, { params }) {
  return handle("campaigns.retry", async () => {
    const { admin, projectId, campaignId } = await campaignRoute(params, "campaign.campaign.send");
    const { response, run } = await retryCampaignSend(admin, projectId, campaignId);
    after(() => run(Date.now() + AFTER_RESPONSE_MS).catch((error) => console.error("[api.campaigns.retry.after]", error)));
    return response;
  });
}
