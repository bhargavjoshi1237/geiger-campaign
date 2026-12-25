import { loadDefaultSender, pickReplyTo, sharedFrom } from "@/lib/email/sender";
import { getWorkspaceSettings } from "@/lib/settings/server";

// Who a transactional, test or inbox email is from (server-only): mail always leaves from the shared Geiger
// address with the brand's name on it, and the brand's own address goes in Reply-To. Order: what the caller or
// template asks for, the Email channel's default sender, then the workspace sending defaults.

// "Halcyon Studio <hi@halcyon.studio>" -> { fromName, fromEmail }
export function parseSender(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(.*?)<([^<>]+)>$/);
  if (match) return { fromName: match[1].replace(/"/g, "").trim(), fromEmail: match[2].trim() };
  return text.includes("@") ? { fromName: "", fromEmail: text } : { fromName: text, fromEmail: "" };
}

export async function emailSender(db, projectId, { fromName, fromEmail, replyTo } = {}) {
  const [settings, sender] = await Promise.all([getWorkspaceSettings(db, projectId), loadDefaultSender(db, projectId)]);
  const sending = settings.sending || {};
  const reply = pickReplyTo(replyTo, fromEmail, sender.replyTo, sending.replyTo, sending.fromEmail);
  return {
    from: sharedFrom(fromName || sender.fromName || sending.fromName || settings.general?.name),
    ...(reply ? { replyTo: reply } : {}),
  };
}
