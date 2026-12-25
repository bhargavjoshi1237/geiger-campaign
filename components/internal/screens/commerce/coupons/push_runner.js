"use client";

import { useCallback, useSyncExternalStore } from "react";
import { apiPost } from "@/lib/api/client";

// Keeps a coupon in step with its store, whichever tab is showing. Single-use codes go over in several calls,
// so this repeats the call until the server says nothing is left.

const states = new Map();
const listeners = new Set();
const IDLE = { working: false, total: 0, pushed: 0 };

const read = (couponId) => states.get(couponId) || IDLE;

function publish(couponId, patch) {
  states.set(couponId, { ...read(couponId), ...patch });
  for (const listener of listeners) listener();
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// -> { ok, storeSync, total, pushed } or { ok: false, error }. A second call while one runs is folded into it.
export async function pushCouponToStore(projectId, couponId, { storeId = null } = {}) {
  if (read(couponId).working) {
    publish(couponId, { again: true });
    return { ok: true, folded: true };
  }
  publish(couponId, { working: true, again: false });
  try {
    let busy = 0;
    let idle = 0;
    for (;;) {
      const res = await apiPost(`/api/projects/${projectId}/commerce/coupons/${couponId}/store`, storeId ? { storeId } : {});
      if (!res.ok) {
        busy += 1;
        // 0 is a dropped connection, 503 a busy store: both are worth a few more tries.
        if (![0, 503].includes(res.status) || busy > 3) return { ok: false, error: res.error };
        await new Promise((resolve) => setTimeout(resolve, 5_000 * busy));
        continue;
      }
      busy = 0;
      idle = res.data.pushed > read(couponId).pushed ? 0 : idle + 1;
      publish(couponId, { total: res.data.total, pushed: res.data.pushed });
      if (res.data.more && idle >= 10) return { ok: false, error: "The store is taking long to add the codes. Try again later." };
      if (res.data.more) continue;
      if (!read(couponId).again) return { ok: true, ...res.data };
      publish(couponId, { again: false });
    }
  } finally {
    publish(couponId, { working: false, again: false });
  }
}

export function useCouponPush(couponId) {
  return useSyncExternalStore(subscribe, useCallback(() => read(couponId), [couponId]), () => IDLE);
}
