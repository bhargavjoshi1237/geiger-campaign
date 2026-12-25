import { channelSettings } from "@/lib/channels/policy";

// Who marketing email is from (isomorphic; the address comes from server env). Every campaign leaves from one
// shared Geiger address with the customer's name on it, and replies go to the customer's own address.
// CAMPAIGN_EMAIL_FROM changes the shared address; it must stay on a domain Geiger has verified.

// What people see when marketing email can't go out for lack of a postal address.
export const ADDRESS_REQUIRED = "Add your postal address in Settings → Branding before sending. The law requires it in every marketing email.";

const DEFAULT_FROM = "campaigns@geiger.studio";
const FALLBACK_NAME = "Geiger Campaign";
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

export function sharedAddress() {
  const configured = String(process.env.CAMPAIGN_EMAIL_FROM || "").trim();
  const address = (/<([^<>]+)>\s*$/.exec(configured)?.[1] || configured).trim();
  return EMAIL.test(address) ? address : DEFAULT_FROM;
}

// A display name safe in a From header: no line breaks, quotes, brackets or address punctuation.
export function cleanDisplayName(name) {
  return String(name ?? "")
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/["<>()[\]\\,;:@]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64)
    .trim();
}

// 'Name <address>'
export const sharedFrom = (displayName) => `${cleanDisplayName(displayName) || FALLBACK_NAME} <${sharedAddress()}>`;

// The first usable address, or undefined.
export function pickReplyTo(...candidates) {
  for (const value of candidates) {
    const address = String(value ?? "").trim();
    if (EMAIL.test(address)) return address;
  }
  return undefined;
}

// The first name with something left after cleaning, or "".
export function pickSenderName(...candidates) {
  for (const value of candidates) {
    const name = cleanDisplayName(value);
    if (name) return name;
  }
  return "";
}

// Who email is from when a campaign or step doesn't say: the Email channel's default sender if it has a name,
// then the sender name in Branding, then the workspace or project name. Takes loadEmailIdentity()'s result.
export function inheritedSender({ settings = {}, sender = {}, brand = {} } = {}) {
  const sending = settings.sending || {};
  return {
    name: pickSenderName(sender.fromName, sending.fromName, brand.companyName),
    replyTo: pickReplyTo(sender.replyTo, sending.replyTo, sending.fromEmail) || "",
  };
}

// One-click unsubscribe (RFC 8058) for a signed URL that accepts a POST without a session.
export function unsubscribeHeaders(url) {
  return url ? { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {};
}

// The project's default sender from the Email channel screen: { connectionId, fromName, replyTo }.
export async function loadDefaultSender(db, projectId) {
  const { data, error } = await db
    .from("channel_connections")
    .select("id, metadata")
    .eq("project_id", projectId)
    .eq("channel", "email")
    .is("deleted_at", null)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (error) console.error("[email.sender]", error.message);
  const senders = Array.isArray(data?.metadata?.senders) ? data.metadata.senders : [];
  const settings = channelSettings({ metadata: data?.metadata }, "email");
  const sender = senders.find((s) => s.id === settings.defaultSender) || senders.find((s) => s.isDefault) || null;
  return { connectionId: data?.id || null, fromName: sender?.fromName || "", replyTo: sender?.email || settings.replyTo || "" };
}
