// Where an A/B test stands, read from the campaign it belongs to (pure).

import { normalizeAb } from "@/lib/campaigns/ab";

export const TEST_STATUS_MAP = {
  setup: { label: "Setting up", variant: "neutral" },
  scheduled: { label: "Scheduled", variant: "info" },
  running: { label: "Running", variant: "warning" },
  paused: { label: "Paused", variant: "outline" },
  finished: { label: "Finished", variant: "success" },
  stopped: { label: "Stopped", variant: "outline" },
  failed: { label: "Failed", variant: "danger" },
};

const BY_CAMPAIGN = { scheduled: "scheduled", sending: "running", paused: "paused", sent: "finished", cancelled: "stopped", failed: "failed" };

export const isAbTest = (campaign) => normalizeAb(campaign?.ab).enabled;

export function testStatus(campaign) {
  return BY_CAMPAIGN[campaign.status] || "setup";
}

// Whether anything went out that a report can show.
export function hasResults(campaign) {
  return ["sending", "sent", "paused"].includes(campaign.status) || (["cancelled", "failed"].includes(campaign.status) && Number(campaign.metrics?.sent) > 0);
}
