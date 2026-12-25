// Inbox placement maps and conversions shared by the list and the editor (pure).

import { parseEmail, splitEmails } from "@/lib/deliverability/email_check";
import { MAX_SEEDS, mailboxProvider, placementSummary } from "@/lib/deliverability/preflight";

export const TEST_STATUS_MAP = {
  draft: { label: "Not sent", variant: "neutral" },
  sending: { label: "Sending", variant: "info" },
  awaiting_results: { label: "Needs your results", variant: "warning" },
  completed: { label: "Done", variant: "success" },
  failed: { label: "Couldn't send", variant: "danger" },
};

export const isEditable = (test) => ["draft", "failed"].includes(test.status);
export const wasSent = (result) => ["sent", "delivered", "queued"].includes(result.deliveryStatus);

// Rates only count mailboxes the test really went to.
export const summaryOf = (test) => placementSummary(test.results.filter(wasSent));

// Pasted text -> { seeds, problem }.
export function parseSeeds(text) {
  const emails = splitEmails(text);
  if (!emails.length) return { seeds: [], problem: "Add at least one mailbox you can sign in to." };
  const bad = emails.find((e) => !parseEmail(e).ok);
  if (bad) return { seeds: [], problem: `${bad} isn't a valid address.` };
  if (emails.length > MAX_SEEDS) return { seeds: [], problem: `Use up to ${MAX_SEEDS} mailboxes.` };
  return { seeds: emails.map((email) => ({ email, provider: mailboxProvider(email) })), problem: null };
}

export const seedsText = (seeds) => seeds.map((s) => s.email).join("\n");

const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// A typed message becomes simple paragraphs; blank lines separate them.
export function textToHtml(text) {
  const body = String(text || "")
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p style="margin:0 0 16px">${escape(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
  return body ? `<!doctype html><html><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">${body}</body></html>` : "";
}

export function htmlToMessage(html) {
  return String(html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

// Records where one copy landed; the test is done once every copy that went out has an answer.
export function recordPlacement(test, email, placement, now = new Date()) {
  const at = now.toISOString();
  const results = test.results.map((r) => (r.email === email ? { ...r, placement, recordedAt: placement === "pending" ? null : at } : r));
  const done = results.filter(wasSent).every((r) => r.placement !== "pending");
  return { results, status: done ? "completed" : "awaiting_results", completedAt: done ? at : null };
}

export function testProblem({ name, contentSource, campaignId, subject, message, seedText }) {
  if (!name.trim()) return "Give the test a name.";
  if (contentSource === "campaign" && !campaignId) return "Pick the campaign to test.";
  if (contentSource === "custom" && !subject.trim()) return "Add a subject.";
  if (contentSource === "custom" && !message.trim()) return "Write a message.";
  return parseSeeds(seedText).problem;
}
