import { isSigningConfigured, signToken, verifyToken } from "@/lib/server/tokens";
import { publicUrl } from "@/lib/server/urls";

// Signed links to a landing page that isn't published yet (server-only). Whoever holds one can see the page
// for a week; it carries only the page's id.

const TOKEN_KIND = "lp_preview";
export const PREVIEW_DAYS = 7;

export function pagePreviewLink(pageId) {
  return publicUrl(`/p/preview/${signToken({ k: TOKEN_KIND, g: pageId }, { ttlDays: PREVIEW_DAYS })}`);
}

export function previewPageId(token) {
  return (isSigningConfigured() && verifyToken(token, TOKEN_KIND)?.g) || null;
}
