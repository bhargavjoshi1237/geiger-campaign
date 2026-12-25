import { loadDefaultSender, pickReplyTo, sharedFrom } from "@/lib/email/sender";
import { dispatch } from "@/lib/messaging/dispatch";
import { KEY_MEMORY_MS } from "@/lib/messaging/retry";
import { getWorkspaceSettings } from "@/lib/settings/server";

// Who one-off emails are from, and how a failed one is sent again (server-only).

// Workspace settings with the Email channel's default sender on top, the way campaigns pick theirs.
export async function sendingSettings(db, projectId) {
  const [settings, sender] = await Promise.all([getWorkspaceSettings(db, projectId), loadDefaultSender(db, projectId)]);
  const sending = settings.sending || {};
  return { ...settings, sending: { ...sending, fromName: sender.fromName || sending.fromName, replyTo: sender.replyTo || sending.replyTo } };
}

// The shared Geiger address with the brand's name on it, and the brand's own address as Reply-To.
// `sender` holds per-sequence overrides.
export function senderFields(settings, { sender = {}, fallbackName = "" } = {}) {
  const sending = settings?.sending || {};
  const name = [sender.fromName, sending.fromName, fallbackName, settings?.general?.name].map((v) => String(v || "").trim()).find(Boolean) || "";
  const replyTo = pickReplyTo(sender.replyTo, sender.fromEmail, sending.replyTo, sending.fromEmail);
  return { from: sharedFrom(name), ...(replyTo ? { replyTo } : {}) };
}

// A send somebody asked for by pressing a button. A failed one is tried again; when nobody can tell whether
// an attempt arrived, it starts over a day later, once the provider can't match the two any more.
export async function sendOnRequest(args) {
  const result = await dispatch({ ...args, retry: "manual" });
  const stuck = result.duplicate && result.status === "failed" && Date.now() - Date.parse(result.firstAttemptAt || "") > KEY_MEMORY_MS;
  if (!stuck) return result;
  return dispatch({ ...args, idempotencyKey: `${args.idempotencyKey}:${new Date().toISOString().slice(0, 10)}`, retry: "manual" });
}
