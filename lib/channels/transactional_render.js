import { isFeatureKey } from "@/lib/data/merge_fields";
import { blockRule, renderEmailDocument, walkBlocks } from "@/lib/email/blocks";
import { applyMergeTags, extractMergeTags, isMarkup, systemMergeData } from "@/lib/email/merge_tags";

// Transactional template rendering (isomorphic, pure) — the same code renders the screen preview and the
// API send. Block documents go through the Email Builder renderer; HTML templates get merge tags with
// HTML-escaped values. `template` is the camelCase view model from lib/supabase/transactional_templates.

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const escapeDeep = (value) => {
  if (typeof value === "string") return escapeHtml(value);
  if (isMarkup(value)) return value;
  if (Array.isArray(value)) return value.map(escapeDeep);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, escapeDeep(v)]));
  return value;
};

export function htmlToText(html) {
  return String(html || "")
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Merge-tag keys the caller has to send ({{order_id}}, {{customer.name|there}}); dates, coupons, product blocks,
// custom objects and catalog items are filled in here.
export function detectVariables(...texts) {
  const automatic = systemMergeData();
  return [...new Set(texts.flatMap(extractMergeTags))].filter((key) => !(key in automatic) && !isFeatureKey(key));
}

const read = (data, key) => key.split(".").reduce((acc, part) => (acc == null ? acc : acc[part]), data);

export function missingVariables(template, data = {}) {
  return (template.variables || [])
    .filter((v) => v.required)
    .map((v) => v.key)
    .filter((key) => {
      const value = read(data, key);
      return value == null || value === "";
    });
}

// { key: sample } from the template's variable schema (preview + test sends).
export function sampleData(template) {
  const data = {};
  for (const v of template.variables || []) {
    if (!v.key) continue;
    const parts = v.key.split(".");
    let node = data;
    parts.slice(0, -1).forEach((p) => {
      node[p] = node[p] && typeof node[p] === "object" ? node[p] : {};
      node = node[p];
    });
    node[parts[parts.length - 1]] = v.sample ?? "";
  }
  return data;
}

function withPreheader(html, preheader) {
  if (!preheader) return html;
  const hidden = `<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>`;
  return /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (m) => `${m}${hidden}`) : `${hidden}${html}`;
}

// System email has no unsubscribe link, so the footer's empty one is taken out.
export const withoutDeadUnsubscribe = ({ html, text }) => ({
  html: html.replace(/(?:<br>)?<a href="#"[^>]*>Unsubscribe<\/a>/g, ""),
  text: text.replace(/\n*(?:--\n)?Unsubscribe: \(link added at send\)/, ""),
});

// A tag that starts a value or a markdown link stands in for a whole address, so it needs one the renderer accepts.
const TAG = /\{\{[^{}]*\}\}/g;
const STARTS_ADDRESS = /(^|\]\()\s*$/;

// Block design -> HTML with every merge tag still in it. `conditional` counts blocks whose display rule is lost.
export function blocksToHtml(content, { brand = {} } = {}) {
  const tags = [];
  const protect = (value) => {
    if (typeof value === "string") {
      return value.replace(TAG, (tag, offset) => `${STARTS_ADDRESS.test(value.slice(0, offset)) ? "https://gxurl" : "gxtag"}${tags.push(tag) - 1}x`);
    }
    if (Array.isArray(value)) return value.map(protect);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, protect(v)]));
    return value;
  };
  let conditional = 0;
  walkBlocks(content, (block) => {
    if (blockRule(block)) conditional += 1;
  });
  const rendered = withoutDeadUnsubscribe(renderEmailDocument(protect(content || {}), { brand: protect(brand || {}), showAllBlocks: true }));
  return { html: rendered.html.replace(/(?:https:\/\/gxurl|gxtag)(\d+)x/g, (_, i) => escapeHtml(tags[i])), conditional };
}

export function renderTransactional(template, values = {}, { brand = {} } = {}) {
  const data = { ...systemMergeData(), ...values };
  const subject = applyMergeTags(template.subject || "", data);
  const preheader = applyMergeTags(template.preheader || "", data);
  if (template.format === "blocks") {
    const rendered = renderEmailDocument(template.content || {}, { mergeData: data, brand, preheader });
    return { subject, ...(data.unsubscribe_url ? { html: rendered.html, text: rendered.text } : withoutDeadUnsubscribe(rendered)) };
  }
  const html = withPreheader(applyMergeTags(template.html || "", escapeDeep(data), { html: true }), preheader);
  return { subject, html, text: htmlToText(html) };
}
