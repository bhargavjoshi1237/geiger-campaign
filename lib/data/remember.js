// Runs `load` once per key for a few minutes. `cache` is a Map its owner keeps for one piece of work (a send, an
// automation tick); without one nothing is kept. A failed load is forgotten, so the next caller tries again.

const KEEP_MS = 5 * 60_000;

export function remember(cache, key, load, { now = Date.now(), keepMs = KEEP_MS } = {}) {
  if (!cache) return load();
  const hit = cache.get(key);
  if (hit && now - hit.at < keepMs) return hit.value;
  const value = Promise.resolve().then(load);
  cache.set(key, { at: now, value });
  value.catch(() => {
    if (cache.get(key)?.value === value) cache.delete(key);
  });
  return value;
}
