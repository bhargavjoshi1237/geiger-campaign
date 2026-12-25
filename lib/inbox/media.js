import { randomUUID } from "node:crypto";
import { loadConnection } from "@/lib/messaging/connections";
import { getMedia } from "@/lib/channels/whatsapp_cloud";
import { telegramRequest } from "@/lib/social/telegram";
import { ApiError, notFound } from "@/lib/server/http";
import { isInlineType, normalizeAttachment } from "./attachments";

// Files people send us (server-only, service-role db). WhatsApp, Telegram and Twilio keep them behind the
// connection's credentials and email carries them in the message, so agents open every one through
// GET /api/projects/:id/inbox/messages/:id/attachments/:index, which fetches the file for a project member.

const BUCKET = "products";
const MAX_FILES = 10;
const MAX_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

const folder = (projectId) => `campaign/${projectId}/inbox/received`;
const failed = (message) => new ApiError(502, message, "file_unavailable");

// Saves emailed files ({ filename, contentType, size, content: base64 }); one that can't be stored keeps its name and size.
export async function storeInboundFiles(db, projectId, files = []) {
  const saved = [];
  for (const file of files.slice(0, MAX_FILES)) {
    const entry = { name: String(file.filename || "attachment").slice(0, 200), type: String(file.contentType || "application/octet-stream").split(";")[0].slice(0, 120), size: Number(file.size) || 0 };
    const bytes = file.content ? Buffer.from(String(file.content), "base64") : null;
    if (bytes?.length && bytes.length <= MAX_BYTES) {
      const path = `${folder(projectId)}/${randomUUID()}`;
      // Stored as plain bytes: the real type is only ever sent by our own route.
      const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "application/octet-stream", upsert: false });
      if (error) console.error("[inbox.media.store]", error.message);
      else Object.assign(entry, { path, size: bytes.length });
    }
    saved.push(entry);
  }
  return saved;
}

// Where each channel keeps its files; for WhatsApp, Meta's own domains.
const MEDIA_HOSTS = {
  whatsapp: /^([\w-]+\.)*(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/,
  telegram: /^api\.telegram\.org$/,
  sms: /^api\.twilio\.com$/,
};

// The address to fetch with the connection's credentials, or null when it isn't the channel's own file store. A message
// row can hold any address, so for Twilio only a message file of the connected account counts.
export function mediaAddress(channel, value, { accountSid = null } = {}) {
  const url = URL.canParse(String(value || "")) ? new URL(value) : null;
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password || !MEDIA_HOSTS[channel]?.test(url.hostname)) return null;
  if (channel !== "sms") return url.href;
  const [, account] = url.pathname.match(/^\/2010-04-01\/Accounts\/(\w+)\/Messages\/\w+\/Media\/\w+$/) || [];
  return accountSid && account === accountSid ? url.origin + url.pathname : null;
}

async function download(url, headers = {}) {
  if (!url) throw notFound("This file can't be opened here.");
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    console.error("[inbox.media.download]", error?.name);
    throw failed("Couldn't download the file. Try again.");
  }
  if (!res.ok || !res.body) throw failed(res.status === 404 ? "The file is no longer available from the provider." : "The provider didn't return the file.");
  return { body: res.body, type: res.headers.get("content-type"), size: res.headers.get("content-length") };
}

async function fromConnection(db, projectId, conversation, attachment) {
  const { connection, secrets } = await loadConnection(db, projectId, conversation.channel, conversation.connection_id);
  if (!connection) throw new ApiError(409, "Reconnect the channel to open files sent through it.", "not_connected");

  if (conversation.channel === "whatsapp" && attachment.mediaId) {
    const media = await getMedia(secrets?.accessToken, attachment.mediaId);
    if (!media.ok || !media.data?.url) throw failed("WhatsApp no longer has this file. It keeps files for 30 days.");
    return { ...(await download(mediaAddress("whatsapp", media.data.url), { Authorization: `Bearer ${secrets.accessToken}` })), type: media.data.mime_type };
  }
  if (conversation.channel === "telegram" && attachment.fileId) {
    const file = await telegramRequest(secrets?.botToken, "getFile", { file_id: attachment.fileId });
    if (!file.ok || !file.data?.file_path) throw failed("Telegram didn't return the file. Files over 20 MB can't be opened here.");
    return download(mediaAddress("telegram", `https://api.telegram.org/file/bot${secrets.botToken}/${file.data.file_path}`));
  }
  if (conversation.channel === "sms" && attachment.url) {
    // Twilio redirects to a storage link; fetch drops the credentials when the host changes.
    const auth = Buffer.from(`${secrets?.accountSid}:${secrets?.authToken}`).toString("base64");
    return download(mediaAddress("sms", attachment.url, secrets), { Authorization: `Basic ${auth}` });
  }
  throw notFound("This file can't be opened here.");
}

async function fromStorage(db, projectId, path) {
  if (!path.startsWith(`${folder(projectId)}/`) || path.includes("..")) throw notFound("This file can't be opened here.");
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) throw failed("The stored file couldn't be read.");
  return { body: data.stream(), type: null, size: data.size };
}

// The file as a response a browser can't run: safe types show in place, everything else downloads.
export async function openAttachment(db, { projectId, conversation, attachment }) {
  const file = normalizeAttachment(attachment);
  if (!file.private) throw notFound("This file can't be opened here.");
  const { body, type, size } = attachment.path ? await fromStorage(db, projectId, String(attachment.path)) : await fromConnection(db, projectId, conversation, attachment);
  const mime = [type, file.type].find((t) => /^[\w.+-]+\/[\w.+-]+/.test(t || "") && !/octet-stream/.test(t)) || "application/octet-stream";
  const inline = isInlineType(mime);
  const name = String(file.name).replace(/[\r\n"\\/]+/g, " ").trim() || "attachment";
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": inline ? mime : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      ...(size ? { "Content-Length": String(size) } : {}),
      "Cache-Control": "private, max-age=300",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
