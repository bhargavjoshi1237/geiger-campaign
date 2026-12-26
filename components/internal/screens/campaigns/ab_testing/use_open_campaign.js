"use client";

import { useCallback } from "react";
import { useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";

// Opens a campaign in All Campaigns on a given editor section. The landing demo has no URL, so it opens the first section.
export function useOpenCampaign() {
  const { openRecordInTab } = useWorkspaceUrl();
  return useCallback((id, section) => openRecordInTab(id, "All Campaigns", section), [openRecordInTab]);
}

export default useOpenCampaign;
