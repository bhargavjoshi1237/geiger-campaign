import { handle, json, notFound } from "@/lib/server/http";
import { readInboundEmail, runInboundRoute } from "@/lib/channels/inbound_email";
import { limitByIp, limitByKey } from "@/lib/channels/limits";
import { requireAdminDb } from "@/lib/channels/route_context";

export const runtime = "nodejs";

// Inbound email webhook, one URL per route (the secret is the route's address). Accepts Postmark,
// SendGrid Inbound Parse, Mailgun and plain JSON payloads. A failed forward answers 502 so the inbound
// provider retries.
export async function POST(request, { params }) {
  return handle("public.inbound.email", async () => {
    const { secret } = await params;
    const unknown = () => {
      limitByIp(request, "inbound_email_unknown", { limit: 30 });
      return notFound("Unknown inbound route.");
    };
    if (!/^[a-f0-9]{24,64}$/i.test(secret || "")) throw unknown();
    const db = requireAdminDb();
    const { data: route } = await db.from("inbound_routes").select("*").eq("secret_key", secret).is("deleted_at", null).maybeSingle();
    if (!route) throw unknown();
    // Per route, not per IP: one mail provider sends for everyone. Providers retry a 429.
    limitByKey("inbound_email", route.id, { limit: 300 });

    const email = await readInboundEmail(request);
    const result = await runInboundRoute(db, route, email);
    return json({ ok: result.ok, matched: result.matched, ...(result.error ? { error: result.error } : {}) }, result.ok ? 200 : 502);
  });
}
