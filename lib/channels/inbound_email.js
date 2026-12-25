import { createHmac } from "node:crypto";
import { describeNetworkError, safeRequest } from "@/lib/data/net";
import { recordEvent } from "@/lib/events/record";
import { ingestInboundMessage } from "@/lib/inbox/ingest";
import { conversationIdsIn, normalizeMessageId, parseMessageIds } from "@/lib/inbox/email_thread";
import { storeInboundFiles } from "@/lib/inbox/media";
import { toContactModel } from "@/lib/audience/contact_model";
import { emitWebhook } from "@/lib/webhooks/emit";
import { findOrCreateContact } from "./records";

// Inbound email routing (server-only, service-role db). Each route has its own webhook URL keyed by its
// secret; inbound providers (Postmark, SendGrid Inbound Parse, Mailgun routes or any JSON forwarder)
// POST the parsed email there. Mail matching the route's recipient/subject patterns runs its action:
// create_conversation (inbox thread), forward_webhook (signed POST to your app) or tag_contact.

const ADDRESS = /([^<>\s,;"]+@[^<>\s,;"]+)/;

export function parseAddress(value) {
  if (!value) return null;
  if (typeof value === "object") {
    const email = value.Email || value.email || value.address;
    return email ? { email: String(email).toLowerCase(), name: value.Name || value.name || "" } : null;
  }
  const text = String(value);
  const match = text.match(ADDRESS);
  if (!match) return null;
  const name = text.replace(match[0], "").replace(/[<>"]/g, "").trim();
  return { email: match[1].toLowerCase(), name };
}

export function parseAddressList(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map(parseAddress).filter(Boolean);
  return String(value)
    .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
    .map(parseAddress)
    .filter(Boolean);
}

const first = (...values) => values.find((v) => v !== undefined && v !== null && v !== "");

const lowerKeys = (pairs) => Object.fromEntries(pairs.filter(([name]) => name).map(([name, value]) => [String(name).toLowerCase(), String(value ?? "").trim()]));

// Mail headers by lower-case name: Postmark sends [{ Name, Value }], Mailgun a JSON list of pairs, SendGrid raw text.
export function parseHeaders(src) {
  if (Array.isArray(src.Headers)) return lowerKeys(src.Headers.map((h) => [h?.Name, h?.Value]));
  if (src["message-headers"]) {
    try {
      const pairs = JSON.parse(src["message-headers"]);
      if (Array.isArray(pairs)) return lowerKeys(pairs.filter(Array.isArray));
    } catch {
      return {};
    }
  }
  if (typeof src.headers === "string") {
    const lines = src.headers.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/);
    return lowerKeys(lines.map((line) => line.match(/^([^:\s]+):\s*(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]));
  }
  return src.headers && typeof src.headers === "object" && !Array.isArray(src.headers) ? lowerKeys(Object.entries(src.headers)) : {};
}

const MAX_FORM_FILES = 20;

// Normalises Postmark / SendGrid / Mailgun / generic JSON into one shape.
export async function readInboundEmail(request) {
  const type = request.headers.get("content-type") || "";
  let src = {};
  const uploads = [];
  if (type.includes("application/json")) {
    src = (await request.json().catch(() => ({}))) || {};
    if (src.data && typeof src.data === "object" && !src.From && !src.from) src = src.data;
  } else if (type.includes("form")) {
    const form = await request.formData().catch(() => null);
    for (const [key, value] of form?.entries() || []) {
      if (typeof value === "string") src[key] = value;
      else if (uploads.length < MAX_FORM_FILES) {
        const content = Buffer.from(await value.arrayBuffer()).toString("base64");
        uploads.push({ filename: value.name || "attachment", contentType: value.type || "", size: value.size, content });
      }
    }
  }

  const from = parseAddress(first(src.FromFull, src.from, src.From, src.sender));
  const to = parseAddressList(first(src.ToFull, src.to, src.To, src.recipient));
  const cc = parseAddressList(first(src.CcFull, src.cc, src.Cc));
  const headers = parseHeaders(src);
  const providerId = String(first(src["Message-Id"], src.messageId, src.message_id, src.MessageID) || "");

  const listed = (Array.isArray(src.Attachments) ? src.Attachments : Array.isArray(src.attachments) ? src.attachments : []).map((a) => ({
    filename: a.Name || a.filename || a.name || "attachment",
    contentType: a.ContentType || a.contentType || a.content_type || "",
    size: Number(a.ContentLength || a.size || 0),
    content: a.Content || a.content || null,
  }));
  const attachments = [...listed, ...uploads];

  return {
    from,
    to,
    cc,
    subject: String(first(src.Subject, src.subject) || ""),
    text: String(first(src.TextBody, src.text, src["body-plain"], src["stripped-text"]) || ""),
    html: String(first(src.HtmlBody, src.html, src["body-html"]) || ""),
    // What the person typed, without the quoted thread, when the provider separates it.
    replyText: String(first(src.StrippedTextReply, src["stripped-text"]) || ""),
    // The mail header first: Postmark's MessageID field is its own id, not the one mail apps answer to.
    messageId: normalizeMessageId(headers["message-id"]) || normalizeMessageId(providerId) || providerId,
    inReplyTo: String(first(headers["in-reply-to"], src["In-Reply-To"], src.InReplyTo, src.inReplyTo, src.in_reply_to) || ""),
    references: String(first(headers.references, src.References, src.references) || ""),
    attachments,
  };
}

// "support@*.halcyon.studio" -> case-insensitive anchored RegExp; empty pattern matches everything.
export function wildcardMatch(pattern, value) {
  const p = String(pattern || "").trim();
  if (!p) return true;
  const source = p
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`, "i").test(String(value || ""));
}

export function routeMatches(route, email) {
  const recipients = [...email.to, ...email.cc].map((a) => a.email);
  const recipientOk = !route.match_recipient || recipients.some((r) => wildcardMatch(route.match_recipient, r));
  const subjectOk = !route.match_subject || wildcardMatch(route.match_subject, email.subject);
  return recipientOk && subjectOk;
}

const stripHtml = (html) => String(html || "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const threadSubject = (subject) => String(subject || "").replace(/^\s*((re|fwd?|aw|sv)\s*:\s*)+/i, "").trim();

async function forward(route, email, { test }) {
  const url = String(route.config?.webhookUrl || "");
  if (!/^https:\/\//i.test(url)) return { ok: false, error: "The route has no https:// webhook URL." };
  const includeAttachments = route.config?.includeAttachments !== false;
  const payload = JSON.stringify({
    event: "email.received",
    test: Boolean(test),
    route: { id: route.id, name: route.name },
    receivedAt: new Date().toISOString(),
    email: {
      ...email,
      attachments: email.attachments.map((a) => (includeAttachments ? a : { ...a, content: null })),
    },
  });
  const signature = createHmac("sha256", route.secret_key).update(payload).digest("hex");
  try {
    const res = await safeRequest(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Geiger-Signature": `sha256=${signature}`, "X-Geiger-Route": route.id },
      body: payload,
      timeoutMs: 10_000,
      maxBytes: 1_000_000,
    });
    return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: `Your endpoint returned HTTP ${res.status}.` };
  } catch (error) {
    return { ok: false, error: error?.code === "TIMEOUT" ? "Your endpoint didn't answer within 10 seconds." : describeNetworkError(error) };
  }
}

// The conversation this email answers: named by our own ids in References, or holding one of the quoted messages.
async function repliedConversation(db, projectId, email) {
  const ids = parseMessageIds(email.inReplyTo, email.references).slice(-20);
  if (!ids.length) return null;
  const ours = conversationIdsIn(ids);
  if (ours.length) {
    // "chat" too: an offline chat message is answered by email, and the visitor can answer that.
    const { data } = await db.from("conversations").select("id").eq("project_id", projectId).in("channel", ["email", "chat"]).in("id", ours).is("deleted_at", null).limit(1).maybeSingle();
    if (data) return data.id;
  }
  const { data } = await db
    .from("conversation_messages")
    .select("conversation_id, conversations!inner(channel, deleted_at)")
    .eq("project_id", projectId)
    .in("external_id", ids)
    .eq("conversations.channel", "email")
    .is("conversations.deleted_at", null)
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.conversation_id || null;
}

async function emailToConversation(db, route, email) {
  const projectId = route.project_id;
  const { data: connection } = await db.from("channel_connections").select("*").eq("project_id", projectId).eq("channel", "email").is("deleted_at", null).order("created_at").limit(1).maybeSingle();
  const conversationId = await repliedConversation(db, projectId, email);
  const recipients = [...email.to, ...email.cc].map((a) => a.email);
  // Replies ask to be answered at this address, so the next answer comes back through the same route.
  const routeAddress = recipients.find((r) => route.match_recipient && wildcardMatch(route.match_recipient, r)) || recipients[0] || null;
  return ingestInboundMessage(db, {
    projectId,
    connection,
    channel: "email",
    kind: "email",
    conversationId,
    externalThreadId: email.messageId || email.from.email,
    externalMessageId: email.messageId || null,
    sender: { externalId: email.from.email, email: email.from.email, name: email.from.name },
    title: threadSubject(email.subject) || email.from.email,
    body: (conversationId && email.replyText) || email.text || stripHtml(email.html),
    attachments: await storeInboundFiles(db, projectId, email.attachments),
    // Writing in isn't consent to marketing email.
    contactStatus: "pending",
    metadata: { subject: email.subject, to: email.to.map((a) => a.email), routeId: route.id, routeAddress },
    webhook: { from: email.from.email, subject: email.subject },
  });
}

async function tagSender(db, route, email) {
  const [firstName = "", ...rest] = email.from.name.split(" ");
  const { contact, created } = await findOrCreateContact(db, route.project_id, { email: email.from.email, firstName, lastName: rest.join(" "), source: "inbound_email", status: "pending" });
  if (!contact) return { contactId: null, tags: [] };
  const tags = Array.from(new Set([...(contact.tags || []), ...(route.config?.tags || [])]));
  await db.from("contacts").update({ tags }).eq("id", contact.id);
  if (created) await emitWebhook(db, route.project_id, "contact.created", { contact: toContactModel({ ...contact, tags }), source: "inbound_email" });
  return { contactId: contact.id, tags };
}

// Runs one route's action for one parsed email and records the outcome on the route.
export async function runInboundRoute(db, route, email, { test = false } = {}) {
  const projectId = route.project_id;
  if (!email.from?.email) return { matched: false, ok: false, error: "The email has no sender address." };
  if (!test && route.status !== "active") return { matched: false, ok: true, skipped: "paused" };
  if (!routeMatches(route, email)) return { matched: false, ok: true };

  let outcome = { matched: true, ok: true, action: route.action };
  let contactId = null;

  if (route.action === "forward_webhook") {
    outcome = { ...outcome, ...(await forward(route, email, { test })) };
  } else if (!test) {
    if (route.action === "tag_contact") {
      const tagged = await tagSender(db, route, email);
      contactId = tagged.contactId;
      outcome.tags = tagged.tags;
    }

    if (route.action === "create_conversation") {
      const thread = await emailToConversation(db, route, email);
      if (thread.duplicate) return { ...outcome, conversationId: thread.conversationId, duplicate: true };
      contactId = thread.contactId;
      outcome.conversationId = thread.conversationId;
      if (!thread.messageId) outcome = { ...outcome, ok: false, error: "The email couldn't be saved to the inbox." };
    }

    await recordEvent(db, {
      projectId,
      contactId,
      name: "email.received",
      properties: { routeId: route.id, subject: email.subject, to: email.to.map((a) => a.email) },
      source: "email",
    });
  }

  await db
    .from("inbound_routes")
    .update({
      ...(test ? {} : { received_count: Number(route.received_count || 0) + 1, last_received_at: new Date().toISOString() }),
      metadata: {
        ...(route.metadata || {}),
        lastResult: { at: new Date().toISOString(), test, ok: outcome.ok, error: outcome.error || null, from: email.from.email, subject: email.subject },
      },
    })
    .eq("id", route.id);
  return outcome;
}

// A realistic sample for "Send test": addressed so it matches the route's recipient pattern.
export function sampleInboundEmail(route) {
  const recipient = String(route.match_recipient || "inbound@example.com").replace(/\*/g, "test");
  const subject = String(route.match_subject || "Test message from Geiger").replace(/\*/g, "test");
  return {
    from: { email: "sender@example.com", name: "Test Sender" },
    to: [{ email: recipient, name: "" }],
    cc: [],
    subject,
    text: "This is a test email sent from the Inbound Routing screen.",
    html: "<p>This is a test email sent from the Inbound Routing screen.</p>",
    messageId: `<test-${Date.now()}@geiger.studio>`,
    inReplyTo: "",
    attachments: [],
  };
}
