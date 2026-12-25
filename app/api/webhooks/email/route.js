import { timingSafeEqual } from "node:crypto";
import { applyEmailEvent, parseEmailEvent } from "@/lib/email/events";
import { badRequest, handle, notConfigured, readJson, unauthorized } from "@/lib/server/http";
import { adminClient } from "@/lib/supabase/admin";

// Delivery events for email Dash sent on our behalf: { type: delivered | bounced | complained | delayed,
// providerId, messageId, to, at, bounceType: hard | soft | null, reason }. Authorized by a shared secret.
// Unknown ids answer 200, because Dash also sends mail that isn't logged here.
export const runtime = "nodejs";

function authorize(request) {
  const secret = process.env.CAMPAIGN_EMAIL_EVENTS_SECRET;
  if (!secret) throw notConfigured("CAMPAIGN_EMAIL_EVENTS_SECRET isn't configured.");
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(request.headers.get("authorization") || "");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw unauthorized("Not authorized.");
}

export async function POST(request) {
  return handle("webhooks.email", async () => {
    authorize(request);
    const event = parseEmailEvent(await readJson(request));
    if (!event) throw badRequest("Not an email event.");
    const db = adminClient();
    if (!db) throw notConfigured("SUPABASE_SERVICE_ROLE_KEY isn't configured.");
    return { ok: true, matched: await applyEmailEvent(db, event) };
  });
}
