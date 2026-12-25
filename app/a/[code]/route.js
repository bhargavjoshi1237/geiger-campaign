import { NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { ATTRIBUTION_COOKIE, affiliateDestination, findLinkByCode, newClickId, recordAffiliateClick } from "@/lib/creators/attribution";
import { notFoundPage } from "@/lib/creators/public_page";

// Affiliate redirect: /a/<code> counts the click, records an `affiliate_click` event, sets the
// first-party attribution cookie (last click wins, for the link's window) and sends the visitor to the
// destination with UTM, gc_ref and the click's id, which the store and the site script carry onto the order.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  const { code } = await params;
  const db = adminClient();
  if (!db) return notFoundPage("This link isn't available right now.");

  const link = await findLinkByCode(db, code);
  if (!link || link.status !== "active") return notFoundPage("This link is no longer active.");
  const clickId = newClickId();
  const destination = affiliateDestination(link, clickId);
  if (!destination) return notFoundPage("This link doesn't have a valid destination.");

  await recordAffiliateClick(db, { link, request, destination, clickId });
  const response = NextResponse.redirect(destination, 302);
  response.cookies.set(ATTRIBUTION_COOKIE, `${link.code}.${clickId}`, {
    path: "/",
    maxAge: Math.max(1, Number(link.attribution_window_days) || 30) * 86_400,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    httpOnly: false,
  });
  response.headers.set("cache-control", "no-store");
  response.headers.set("referrer-policy", "no-referrer-when-downgrade");
  return response;
}
