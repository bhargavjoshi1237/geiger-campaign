// Email threading for the inbox (isomorphic, pure). Every reply carries a Message-ID we choose plus a thread
// marker in References. Mail apps copy References into the answer, so the customer's reply finds its
// conversation even when the mail service replaces our Message-ID.

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const OURS = new RegExp(`^<(?:thread\\.|reply\\.${UUID}\\.)(${UUID})@`, "i");
const MESSAGE_ID = /<[^<>\s]+@[^<>\s]+>/g;
// Geiger Dash drops a header longer than 2,000 characters.
const MAX_REFERENCES = 1900;

export const replyMessageId = (messageId, conversationId, host) => `<reply.${messageId}.${conversationId}@${host}>`;
export const threadMarker = (conversationId, host) => `<thread.${conversationId}@${host}>`;

// "abc@mail.com" or "<abc@mail.com>" -> "<abc@mail.com>"; "" when it isn't a message id.
export function normalizeMessageId(value) {
  const text = String(value || "").trim();
  const [found] = text.match(MESSAGE_ID) || [];
  if (found) return found;
  return /^[^<>\s]+@[^<>\s]+$/.test(text) ? `<${text}>` : "";
}

// Every message id in the given header values, in order, without repeats.
export function parseMessageIds(...values) {
  const ids = [];
  for (const value of values.flat()) {
    const found = String(value || "").match(MESSAGE_ID) || [normalizeMessageId(value)].filter(Boolean);
    for (const id of found) if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

// Conversation ids named by our own Message-IDs and thread markers.
export const conversationIdsIn = (ids) => [...new Set((ids || []).map((id) => OURS.exec(id)?.[1]?.toLowerCase()).filter(Boolean))];

// Headers for a reply. `parents` are the thread's earlier message ids, oldest first.
export function replyHeaders({ messageId, conversationId, parents = [], host }) {
  const marker = threadMarker(conversationId, host);
  const known = parseMessageIds(parents).filter((id) => id !== marker);
  const last = known[known.length - 1] || null;
  const references = [];
  let length = marker.length;
  for (const id of [...known].reverse()) {
    if (length + id.length + 1 > MAX_REFERENCES) break;
    references.unshift(id);
    length += id.length + 1;
  }
  return {
    "Message-ID": replyMessageId(messageId, conversationId, host),
    ...(last ? { "In-Reply-To": last } : {}),
    References: [marker, ...references].join(" "),
  };
}
