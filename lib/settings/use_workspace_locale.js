"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useProject } from "@/context/project-context";
import { getWorkspaceSettings } from "@/lib/supabase/workspace_settings";
import { isSettled, markSettled, readGeneral, subscribeGeneral } from "./general_store";
import { workspaceFormatters } from "./locale";

const requested = new Set();

// Formatters for the open project: const { money, number, date } = useWorkspaceLocale().
// Defaults (UTC, en-US, USD) until the settings arrive, then again whenever General is saved.
export function useWorkspaceLocale() {
  const { projectId } = useProject();
  const read = useCallback(() => readGeneral(projectId), [projectId]);
  const general = useSyncExternalStore(subscribeGeneral, read, () => null);

  // One read per project however many screens ask; getWorkspaceSettings publishes the answer to the store.
  useEffect(() => {
    if (!projectId || readGeneral(projectId) || requested.has(projectId)) return;
    requested.add(projectId);
    getWorkspaceSettings(projectId).finally(() => {
      requested.delete(projectId);
      markSettled(projectId);
    });
  }, [projectId]);

  return useMemo(() => workspaceFormatters(general), [general]);
}

// Whether the open project's settings have been read. Forms fill in dates once, so screens wait for this.
export function useWorkspaceLocaleReady() {
  const { projectId } = useProject();
  const read = useCallback(() => isSettled(projectId), [projectId]);
  return useSyncExternalStore(subscribeGeneral, read, () => false);
}
