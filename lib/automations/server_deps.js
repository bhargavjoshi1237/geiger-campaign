import { contactLinkToken } from "@/lib/acquisition/server/contact_token";
import { featureMergeData } from "@/lib/data/message_values";
import { describeNetworkError, safeRequest } from "@/lib/data/net";
import { dispatch } from "@/lib/messaging/dispatch";
import { sendSuiteEmail } from "@/lib/email/client";
import { emitWebhook } from "@/lib/webhooks/emit";
import { signatureHeader } from "@/lib/webhooks/signing";
import { getDailySendCap } from "@/lib/deliverability/warmup";
import { getWorkspaceSettings } from "@/lib/settings/server";
import { loadEmailIdentity } from "@/lib/email/identity";
import { oneClickUrl, prepareTrackedEmail, preferencesUrl, resolveUtm, unsubscribeUrl } from "@/lib/email/tracking";
import { isSigningConfigured } from "@/lib/server/tokens";

// The engine's real side-effect dependencies (server-only): sends through dispatch, system mail through
// geiger-dash, outgoing webhooks, signed recipient links + tracking. The pure engine receives these
// injected, so the playground can run the same engine with sandbox stand-ins.

// Signed unsubscribe and preferences links for one delivery; refuses without a signing secret. There is no
// view-in-browser link: that page renders campaigns only.
function emailLinks({ deliveryId, contactId, projectId }) {
  if (!isSigningConfigured()) {
    console.error("[automations.email] CAMPAIGN_SIGNING_SECRET is not set; unsubscribe links can't be signed");
    return { error: "Unsubscribe links aren't switched on for this workspace yet, so email can't be sent." };
  }
  const ids = { deliveryId, contactId, projectId, campaignId: null };
  return { unsubscribe: unsubscribeUrl(ids), oneClick: oneClickUrl(ids), preferences: preferencesUrl(ids), webView: null };
}

function trackEmail(html, { deliveryId, links, tracking, campaignName, footer }) {
  return prepareTrackedEmail(html, {
    deliveryId,
    unsubscribe: links?.unsubscribe || null,
    skip: [links?.preferences, links?.webView].filter(Boolean),
    tracking: tracking || { opens: true, clicks: true },
    utm: resolveUtm(tracking?.utm, { campaignName, channel: "email" }),
    footer,
  });
}

async function sendSystemEmail({ to, subject, html, label }) {
  const res = await sendSuiteEmail({ to, subject, html, template: label || "campaign.automation.notify" });
  if (res.ok) return { ok: true, id: res.id || null };
  return { ok: false, temporary: Boolean(res.temporary), error: res.error === "not_configured" ? "Email isn't switched on for this workspace yet." : res.error };
}

// JSON POST to a user's URL, signed like the suite's webhooks when a secret is set. No redirects followed.
async function postWebhook({ url, secret, event, payload }) {
  const body = JSON.stringify({ event, data: payload });
  const headers = { "Content-Type": "application/json", "User-Agent": "GeigerCampaign-Automations/1", "X-Geiger-Event": event };
  if (secret) headers["X-Geiger-Signature"] = signatureHeader(secret, body);
  try {
    const res = await safeRequest(url, { method: "POST", headers, body, timeoutMs: 10_000, maxBytes: 1_000_000 });
    return res.ok ? { ok: true, status: res.status } : { ok: false, status: res.status, error: `The endpoint answered ${res.status}.` };
  } catch (error) {
    return { ok: false, status: null, error: error?.code === "TIMEOUT" ? "The endpoint didn't answer within 10 seconds." : describeNetworkError(error) };
  }
}

export function serverDeps() {
  return {
    dispatch,
    sendSystemEmail,
    emitWebhook,
    postWebhook,
    getSettings: getWorkspaceSettings,
    getIdentity: loadEmailIdentity,
    dailyCap: getDailySendCap,
    emailLinks,
    surveyToken: contactLinkToken,
    featureValues: featureMergeData,
    trackEmail,
  };
}
