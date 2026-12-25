// The open project's general settings (time zone, locale, currency), shared by every screen that formats money
// or dates. The data layer publishes here on each read and save, so a change in Settings shows everywhere at once.

const byProject = new Map();
const listeners = new Set();

export function publishGeneral(projectId, general) {
  if (!projectId || !general) return;
  if (JSON.stringify(byProject.get(projectId)) === JSON.stringify(general)) return;
  byProject.set(projectId, general);
  for (const listener of listeners) listener();
}

// Projects whose settings were asked for and came back, even with an error, so no screen waits for ever.
const settled = new Set();

export function markSettled(projectId) {
  if (!projectId || settled.has(projectId)) return;
  settled.add(projectId);
  for (const listener of listeners) listener();
}

export const isSettled = (projectId) => byProject.has(projectId) || settled.has(projectId);

export const readGeneral = (projectId) => byProject.get(projectId) || null;

// The settings when only one project was ever opened (the public demo).
export const soleGeneral = () => (byProject.size === 1 ? byProject.values().next().value : null);

export function subscribeGeneral(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
