import { after } from "next/server";
import { clientIp } from "@/lib/acquisition/server/request";
import { overLimit } from "@/lib/acquisition/server/throttle";
import { acceptVerifyToken, processOwnAppWebhook, signedConnections } from "@/lib/social/accounts/inbound/own_app";
import { adminClient } from "@/lib/supabase/admin";

// WhatsApp webhook for a customer's own Meta app: the callback address shown on the WhatsApp screen. GET answers
// Meta's check with the verify token shown beside it; POST must be signed with that app's secret.
export const runtime = "nodejs";
export const maxDuration = 60;

const text = (body, status = 200) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
const rejected = (request) => overLimit(`meta_webhook:${clientIp(request) || "unknown"}`, { limit: 60, windowMs: 60_000 });

export async function GET(request, { params }) {
  const { connectionId } = await params;
  const query = new URL(request.url).searchParams;
  const db = adminClient();
  if (!db) return text("Not configured", 503);
  const ok = query.get("hub.mode") === "subscribe" && (await acceptVerifyToken(db, connectionId, query.get("hub.verify_token")));
  if (ok) return text(query.get("hub.challenge") || "");
  return rejected(request) ? text("Too many requests", 429) : text("Forbidden", 403);
}

export async function POST(request, { params }) {
  const { connectionId } = await params;
  const signature = request.headers.get("x-hub-signature-256");
  if (!signature) return text("Missing signature", 401);
  const db = adminClient();
  if (!db) return text("Not configured", 503);
  const raw = await request.text();
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return text("Invalid JSON", 400);
  }
  const connections = await signedConnections(db, { raw, signature, payload, connectionId });
  if (!connections.length) return rejected(request) ? text("Too many requests", 429) : text("Invalid signature", 401);
  after(() => processOwnAppWebhook(db, connections, payload));
  return text("OK");
}
