"use client";

import { useCallback, useContext } from "react";
import { useRouter } from "next/navigation";
import { WorkspaceUrlContext, useWorkspaceUrl } from "@/lib/hooks/use-workspace-url";
import { tabToSlug } from "@/lib/workspace/tabs";

// Opens a campaign in All Campaigns on a given editor section. The landing demo has no URL, so it opens the first section.
export function useOpenCampaign() {
  const demo = useContext(WorkspaceUrlContext);
  const router = useRouter();
  const { projectId, openRecordInTab } = useWorkspaceUrl();
  return useCallback(
    (id, section) => {
      if (demo || !projectId || !section) openRecordInTab(id, "All Campaigns");
      else router.push(`/project/${projectId}/${tabToSlug("All Campaigns")}?${new URLSearchParams({ record: id, section })}`, { scroll: false });
    },
    [demo, router, projectId, openRecordInTab],
  );
}

export default useOpenCampaign;
