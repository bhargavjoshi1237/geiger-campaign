import { after } from "next/server";
import { AFTER_RESPONSE_MS, campaignRoute } from "@/lib/campaigns/route_context";
import { continueCampaignSend } from "@/lib/campaigns/sender";
import { handle } from "@/lib/server/http";

// Picks a campaign that ran out of sending time back up now, instead of at the next scheduler run.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(_request, { params }) {
  return handle("campaigns.continue", async () => {
    const { admin, projectId, campaignId } = await campaignRoute(params, "campaign.campaign.send");
    const { response, run } = await continueCampaignSend(admin, projectId, campaignId);
    after(() => run(Date.now() + AFTER_RESPONSE_MS).catch((error) => console.error("[api.campaigns.continue.after]", error)));
    return response;
  });
}
