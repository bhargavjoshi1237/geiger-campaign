// Message attachments (isomorphic, pure). Each channel's webhook stores a different shape; this turns any of
// them into { url, name, type, size, private } — private files open through our route, never by their own link.

// Channels whose reply can carry files; the attach button is hidden everywhere else.
export const ATTACHMENT_CHANNELS = ["email", "whatsapp", "messenger", "instagram", "sms", "chat", "telegram"];
export const canAttach = (channel) => ATTACHMENT_CHANNELS.includes(channel);

// The number an SMS reply leaves from: the one the customer texted while it's still on the account, else the default.
export function smsLine(connection, textedNumber) {
  const numbers = Array.isArray(connection?.config?.numbers) ? connection.config.numbers : [];
  const usable = numbers.filter((n) => n.capabilities?.includes("sms"));
  const settings = connection?.settings || connection?.metadata?.settings || {};
  return usable.find((n) => n.number === textedNumber) || usable.find((n) => n.number === settings.defaultSender) || usable[0] || null;
}
export const lineTakesMedia = (line) => Boolean(line?.capabilities?.includes("mms"));

const KIND_NAME = { image: "Photo", video: "Video", audio: "Audio", document: "Document", file: "File", sticker: "Sticker", voice: "Voice message", photo: "Photo" };
const TWILIO = /^https:\/\/api\.twilio\.com\//i;

// "image/png" -> "image"; platform kinds ("photo", "sticker", "voice") -> the closest one.
export function attachmentKind(type) {
  const value = String(type || "").toLowerCase();
  if (value.startsWith("image/") || ["image", "photo", "sticker"].includes(value)) return "image";
  if (value.startsWith("video/") || value === "video") return "video";
  if (value.startsWith("audio/") || ["audio", "voice"].includes(value)) return "audio";
  return "file";
}

// True when the file sits behind the provider's or our own credentials.
export const needsProxy = (a) => Boolean(a?.mediaId || a?.fileId || a?.path || TWILIO.test(a?.url || ""));

export function normalizeAttachment(a) {
  const type = a?.mimeType || a?.contentType || a?.type || "";
  const kind = attachmentKind(type);
  return {
    url: a?.url || "",
    name: a?.name || a?.filename || a?.title || KIND_NAME[String(a?.type || "").toLowerCase()] || KIND_NAME[kind],
    type,
    kind,
    size: Number(a?.size) || 0,
    private: needsProxy(a),
    openable: needsProxy(a) || /^https:\/\//i.test(a?.url || ""),
  };
}

// Types a browser may show in place; everything else downloads, so an uploaded page can never run here.
const INLINE = /^(image\/(png|jpe?g|gif|webp)|video\/(mp4|webm|3gpp|quicktime)|audio\/[\w.+-]+|application\/pdf)$/i;
export const isInlineType = (type) => INLINE.test(String(type || "").split(";")[0].trim());
