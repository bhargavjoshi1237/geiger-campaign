import { contactLinkToken } from "@/lib/acquisition/server/contact_token";
import { featureMergeData } from "@/lib/data/message_values";
import { renderEmailDocument } from "@/lib/email/blocks";
import { applyMergeTags, contactMergeData } from "@/lib/email/merge_tags";
import { emailBrand } from "@/lib/email/identity";
import { inheritedSender, pickReplyTo, pickSenderName, sharedFrom, unsubscribeHeaders } from "@/lib/email/sender";
import { oneClickUrl, prepareTrackedEmail, preferencesUrl, resolveUtm, unsubscribeUrl, webViewUrl } from "@/lib/email/tracking";
import { whatsappTemplate } from "@/lib/messaging/whatsapp_message";
import { adminClient } from "@/lib/supabase/admin";
import { resolveVariant } from "./ab";
import { abPlan } from "./ab_send";

// Per-recipient message builders for the sender (server-only). Each returns the `message` callback
// dispatch() calls with the new delivery id, so tracking pixels, signed links and the unsubscribe
// footer can embed it. Email goes out pre-rendered through geiger-dash; other channels get text.

const slug = (value) =>
  String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48) || "email";

// Everything the builders need that doesn't vary per recipient. `identity` is loadEmailIdentity()'s result.
export function messageContext(campaign, identity = {}, { connectionId = null, db = adminClient() } = {}) {
  const settings = identity.settings || {};
  const brand = identity.brand || emailBrand(settings);
  const inherited = inheritedSender({ settings, sender: identity.sender, brand });
  return {
    campaign,
    settings,
    ab: abPlan(campaign),
    brand,
    tracking: settings.tracking || {},
    utmConfig: campaign.metadata?.utm ?? settings.tracking?.utm ?? null,
    connectionId,
    companyName: brand.companyName || "",
    from: sharedFrom(pickSenderName(campaign.from_name, inherited.name)),
    // from_email is where older campaigns kept the customer's own address; replies still belong there.
    replyTo: pickReplyTo(campaign.reply_to, campaign.from_email, inherited.replyTo),
    label: `campaign.${slug(campaign.name)}`,
    db,
    // Store and catalog data read once for the whole send.
    features: new Map(),
  };
}

// The raw variant row (for text-channel bodies the shared resolver doesn't carry).
function rawVariant(campaign, key) {
  if (!key || key === "A") return {};
  return (campaign.ab?.variants || []).find((v) => v?.key === key) || {};
}

export function campaignText(campaign, variantKey = null) {
  const content = campaign?.content || {};
  const raw = rawVariant(campaign, variantKey);
  return raw.body || raw.text || content.text || content.body || content.message || "";
}

// Renders the variant's email document (or a campaign's imported HTML) with merge data and branding.
export function renderCampaignHtml(campaign, variantKey, { mergeData = {}, brand = {}, preheader = "", subject = "" } = {}) {
  const variant = resolveVariant(campaign, variantKey);
  const doc = variant.content || {};
  if (!(Array.isArray(doc.blocks) && doc.blocks.length) && campaign.html) return applyMergeTags(campaign.html, mergeData, { html: true });
  return renderEmailDocument(doc, { mergeData, brand, preheader, subject }).html;
}

// Text channels opt out by keyword (STOP), so they carry no signed links.
const NO_LINKS = { unsubscribe: "", preferences: "", webView: null };

// Coupon codes, product blocks, custom objects and catalog items the message names. mode "send" gives out
// single-use codes, "test" shows a sample, "view" only shows what the contact already has.
function featuresFor(ctx, contact, variantKey, mode) {
  const { campaign } = ctx;
  const variant = resolveVariant(campaign, variantKey);
  const sources =
    campaign.channel === "email"
      ? [variant.subject, variant.preheader, variant.content?.blocks?.length ? variant.content : campaign.html]
      : [campaignText(campaign, variantKey), campaign.content?.title, variant.subject, campaign.content?.template];
  return featureMergeData({ db: ctx.db, projectId: campaign.project_id, contact, sources, mode, cache: ctx.features, general: ctx.settings.general, accent: ctx.brand.primaryColor });
}

// A test borrows a real contact's details, so it carries no token that would answer a survey in their name.
async function mergeDataFor(ctx, contact, links, { variantKey = null, test = false, mode = test ? "test" : "send" } = {}) {
  return {
    ...contactMergeData(contact || {}),
    ...(await featuresFor(ctx, contact, variantKey, mode)),
    unsubscribe_url: links.unsubscribe,
    preferences_url: links.preferences,
    ...(links.webView ? { view_in_browser_url: links.webView } : {}),
    survey_token: (!test && contactLinkToken(contact?.id)) || "",
    campaign_name: ctx.campaign.name || "",
    company_name: ctx.companyName,
    company_address: ctx.brand.address || "",
  };
}

// One recipient's email: merge tags, render, then tracking + compliance (none for tests).
export function buildEmail(ctx, variantKey, mergeData, { deliveryId = null, links, test = false }) {
  const { campaign } = ctx;
  const variant = resolveVariant(campaign, variantKey);
  const subject = applyMergeTags(variant.subject, mergeData).trim();
  const preheader = applyMergeTags(variant.preheader || "", mergeData);
  let html;
  try {
    html = renderCampaignHtml(campaign, variantKey, { mergeData, brand: ctx.brand, preheader, subject });
  } catch (error) {
    console.error("[campaigns.messages.render]", error);
    return { subject, html: "", label: ctx.label };
  }
  const tracked = prepareTrackedEmail(html, {
    deliveryId: test ? null : deliveryId,
    unsubscribe: links.unsubscribe,
    skip: [links.preferences, links.webView],
    tracking: test ? { opens: false, clicks: false } : ctx.tracking,
    utm: resolveUtm(ctx.utmConfig, { campaignName: campaign.name, channel: "email", variant: ctx.ab ? variant.key : null }),
    footer: { companyName: ctx.companyName, address: ctx.brand.address || "", footerText: ctx.brand.footerText || "" },
  });
  return {
    subject: test ? `[Test] ${subject}` : subject,
    html: tracked,
    from: ctx.from,
    replyTo: ctx.replyTo,
    headers: unsubscribeHeaders(links.oneClick),
    label: test ? `${ctx.label}.test` : ctx.label,
  };
}

function buildText(ctx, variantKey, mergeData) {
  const { campaign } = ctx;
  const content = campaign.content || {};
  let text = applyMergeTags(campaignText(campaign, variantKey), mergeData).trim();
  if (campaign.channel === "sms" && text && !/\bstop\b/i.test(text)) text = `${text}\n\nReply STOP to opt out.`;
  return {
    text,
    body: text,
    title: applyMergeTags(content.title || resolveVariant(campaign, variantKey).subject || "", mergeData).trim(),
    url: content.url || content.link || null,
    imageUrl: content.imageUrl || content.mediaUrl || null,
    template: campaign.channel === "whatsapp" ? whatsappTemplate(content.template, mergeData) : null,
    label: ctx.label,
  };
}

export function recipientLinks({ deliveryId, contactId, projectId, campaignId }) {
  const ids = { deliveryId, contactId, projectId, campaignId };
  return { unsubscribe: unsubscribeUrl(ids), oneClick: oneClickUrl(ids), preferences: preferencesUrl(ids), webView: deliveryId ? webViewUrl(deliveryId) : null };
}

// The dispatch() message callback for one campaign recipient.
export function recipientMessage(ctx, contact, variantKey = null) {
  const { campaign } = ctx;
  return async ({ deliveryId }) => {
    if (campaign.channel !== "email") return buildText(ctx, variantKey, await mergeDataFor(ctx, contact, NO_LINKS, { variantKey }));
    const links = recipientLinks({ deliveryId, contactId: contact.id, projectId: campaign.project_id, campaignId: campaign.id });
    return buildEmail(ctx, variantKey, await mergeDataFor(ctx, contact, links, { variantKey }), { deliveryId, links });
  };
}

// The same email a delivery received, for the "view in browser" page (no pixel, links still tracked).
export async function webViewHtml(ctx, contact, { deliveryId, variantKey = null }) {
  const { campaign } = ctx;
  const links = recipientLinks({ deliveryId, contactId: contact?.id || null, projectId: campaign.project_id, campaignId: campaign.id });
  const mergeData = await mergeDataFor(ctx, contact, { ...links, webView: null }, { variantKey, mode: "view" });
  const message = buildEmail({ ...ctx, tracking: { ...ctx.tracking, opens: false } }, variantKey, mergeData, { deliveryId, links });
  return message.html;
}

// A test send: [Test] subject, sample-contact merge data, an inert unsubscribe link, no tracking.
export function testMessage(ctx, sampleContact, variantKey = null) {
  const { campaign } = ctx;
  return async () => {
    if (campaign.channel !== "email") {
      const message = buildText(ctx, variantKey, await mergeDataFor(ctx, sampleContact, NO_LINKS, { variantKey, test: true }));
      return { ...message, text: `[Test] ${message.text}`, body: `[Test] ${message.body}`, title: message.title ? `[Test] ${message.title}` : "" };
    }
    const ids = { projectId: campaign.project_id, campaignId: campaign.id, test: true };
    const inert = unsubscribeUrl(ids);
    const links = { unsubscribe: inert, oneClick: oneClickUrl(ids), preferences: inert, webView: null };
    return buildEmail(ctx, variantKey, await mergeDataFor(ctx, sampleContact, links, { variantKey, test: true }), { links, test: true });
  };
}

// The archived HTML snapshot stored on the campaign when sending starts (no recipient data).
export function snapshotHtml(campaign, brand = {}) {
  const doc = campaign.content || {};
  if (!(Array.isArray(doc.blocks) && doc.blocks.length)) return null;
  try {
    return renderEmailDocument(doc, {
      mergeData: {},
      brand,
      preheader: campaign.preheader || "",
      subject: campaign.subject || "",
    }).html;
  } catch {
    return null;
  }
}
