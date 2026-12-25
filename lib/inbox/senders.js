// Who wrote in a thread, and where an email answer goes (isomorphic, pure: the reply box and the reply route share it).
// Takes database rows (keys in `metadata`) and the workspace's messages and conversations (the same keys at the top level).

const bag = (v) => (v && typeof v === "object" ? v : {});
const lower = (v) => String(v || "").trim().toLowerCase();
const details = (record) => ({ ...bag(record), ...bag(record?.metadata) });
const sentAt = (m) => new Date(m.sent_at ?? m.sentAt ?? 0).getTime() || 0;

// "" when it isn't one plain email address.
export function plainAddress(value) {
  const text = lower(value);
  return /^[^\s@<>"',;]+@[^\s@<>"',;]+$/.test(text) ? text : "";
}

// Addresses an answer may go to: whoever wrote last first, then earlier senders, then the contact's own address.
// -> [{ address, name, main }], `main` being the conversation's contact.
export function replyRecipients({ messages, conversation, contact }) {
  const first = bag(details(conversation).sender);
  const own = plainAddress(contact?.email) || plainAddress(first.externalId);
  const found = new Map();
  const add = (address, name) => {
    if (!address) return;
    if (!found.has(address)) found.set(address, { address, name: "", main: address === own });
    found.get(address).name ||= String(name || "").trim();
  };
  const inbound = (messages || []).filter((m) => m.direction === "inbound").sort((a, b) => sentAt(b) - sentAt(a));
  for (const m of inbound) {
    const { senderExternalId, senderName } = details(m);
    const address = plainAddress(senderExternalId);
    // Older messages don't name their sender; they came from the contact.
    if (address) add(address, senderName);
    else add(own, "");
  }
  add(own, "");
  add(plainAddress(first.externalId), first.name);
  return [...found.values()];
}

// The author of an inbound email or comment when it isn't the conversation's contact, else null.
export function otherAuthor(message, { conversation, contact }) {
  const email = conversation?.channel === "email";
  if (message?.direction !== "inbound" || !(email || conversation?.kind === "comment")) return null;
  const { senderExternalId, senderName, senderHandle } = details(message);
  const id = lower(senderExternalId);
  if (!id || id === lower(bag(details(conversation).sender).externalId) || id === lower(contact?.email)) return null;
  return { name: String(senderName || senderHandle || "").trim(), address: email ? id : "" };
}
