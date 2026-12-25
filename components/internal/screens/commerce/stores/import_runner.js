"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { apiDelete, apiGet, apiPost } from "@/lib/api/client";

// Keeps a store import going while the workspace is open, whichever tab is showing. The server does the work in
// short steps; closing the page leaves the rest to the hourly job.

const states = new Map();
const loops = new Set();
const listeners = new Set();
const EMPTY = { loaded: false, import: null, working: false, error: "" };

const read = (storeId) => states.get(storeId) || EMPTY;
const pathFor = (projectId, storeId) => `/api/projects/${projectId}/commerce/stores/${storeId}/import`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function publish(storeId, patch) {
  states.set(storeId, { ...read(storeId), ...patch });
  for (const listener of listeners) listener();
}

async function loop(projectId, storeId) {
  if (loops.has(storeId)) return;
  loops.add(storeId);
  let failures = 0;
  publish(storeId, { working: true, error: "" });
  try {
    while (read(storeId).import?.status === "running") {
      const res = await apiPost(pathFor(projectId, storeId), { action: "step" });
      if (!res.ok) {
        failures += 1;
        if (failures >= 4 || (res.status >= 400 && res.status < 500)) {
          publish(storeId, { error: res.error });
          return;
        }
        await sleep(3_000 * failures);
        continue;
      }
      failures = 0;
      publish(storeId, { import: res.data.import, error: "" });
      if (res.data.import?.status === "running") await sleep(Math.min(60_000, Math.max(250, res.data.waitMs || 0)));
    }
  } finally {
    loops.delete(storeId);
    publish(storeId, { working: false });
  }
}

async function load(projectId, storeId, carryOn) {
  const res = await apiGet(pathFor(projectId, storeId));
  if (!res.ok) return publish(storeId, { loaded: true, error: res.error });
  publish(storeId, { loaded: true, import: res.data.import, error: "" });
  if (carryOn && res.data.import?.status === "running") loop(projectId, storeId);
  return undefined;
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// { loaded, import, working, error, start, stop } for one store. `canRun` lets this browser do the steps.
export function useStoreImport(projectId, storeId, { canRun = false } = {}) {
  const state = useSyncExternalStore(subscribe, () => read(storeId), () => EMPTY);

  useEffect(() => {
    if (projectId && storeId && !loops.has(storeId)) load(projectId, storeId, canRun);
  }, [projectId, storeId, canRun]);

  const start = useCallback(async () => {
    const res = await apiPost(pathFor(projectId, storeId), { action: "start" });
    if (!res.ok) return res;
    publish(storeId, { loaded: true, import: res.data.import, error: "" });
    loop(projectId, storeId);
    return res;
  }, [projectId, storeId]);

  const stop = useCallback(async () => {
    const res = await apiDelete(pathFor(projectId, storeId));
    if (res.ok) publish(storeId, { import: res.data.import });
    return res;
  }, [projectId, storeId]);

  return { ...state, start, stop };
}
