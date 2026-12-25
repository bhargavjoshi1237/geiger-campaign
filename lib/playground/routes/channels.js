// Stand-ins for the channel routes. The demo has no provider behind it: disconnecting works in memory, and anything that
// would reach a provider says so.

import { change, find, missing, now, off, PROJECT } from "./demo.js";

const HOST = "https://campaign.example.com";
const NO_PROVIDER = "The demo isn't connected to a real provider, so there's nothing to check.";
const NO_SETUP = "Channel setup is switched off in the demo.";
const NO_WHATSAPP = "The demo isn't connected to WhatsApp, so templates stay as they are.";

const status = () => ({
  email: { configured: true, apiHost: "geiger.studio" },
  server: { admin: true, signing: true },
  publicBaseUrl: HOST,
  urls: {
    messagesApi: `${HOST}/api/v1/messages`,
    twilioInbound: `${HOST}/api/webhooks/twilio/inbound`,
    twilioStatus: `${HOST}/api/webhooks/twilio/status`,
    whatsappWebhook: `${HOST}/api/webhooks/meta`,
    embedScript: `${HOST}/embed/v1.js`,
    inboundEmail: `${HOST}/api/public/inbound/email`,
    inAppMessages: `${HOST}/api/public/in-app/messages`,
    pushConfig: `${HOST}/api/public/push/config`,
    pushSubscribe: `${HOST}/api/public/push/subscribe`,
  },
});

function disconnect({ params }) {
  const row = find("channel_connections", params.projectId, params.connectionId);
  if (!row) return missing("That connection doesn't exist.");
  change(row, { status: "disconnected", deleted_at: now() });
  return { ok: true };
}

function deleteTemplate({ params }) {
  const row = find("message_templates", params.projectId, params.templateId);
  if (!row) return missing("That template doesn't exist.");
  change(row, { deleted_at: now() });
  return { ok: true };
}

const BASE = `${PROJECT}/channels`;

export const channelsRoutes = [
  ["GET", `${BASE}/status`, status],
  ["POST", `${BASE}/connect`, off(NO_SETUP)],
  ["POST", `${BASE}/in-app/messages`, off()],
  ["POST", `${BASE}/whatsapp/templates/sync`, off(NO_WHATSAPP)],
  ["POST", `${BASE}/whatsapp/templates/:templateId/submit`, off(NO_WHATSAPP)],
  ["DELETE", `${BASE}/whatsapp/templates/:templateId`, deleteTemplate],
  ["DELETE", `${BASE}/:connectionId`, disconnect],
  ["POST", `${BASE}/:connectionId/verify`, off(NO_PROVIDER)],
  ["POST", `${BASE}/:connectionId/test`, off()],
  ["POST", `${BASE}/:connectionId/numbers/:numberSid/inbound`, off(NO_SETUP)],
];
