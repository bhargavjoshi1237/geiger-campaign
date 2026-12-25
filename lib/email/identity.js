import { loadBrandKit } from "@/lib/content/brand_server";
import { getWorkspaceSettings } from "@/lib/settings/server";
import { loadDefaultSender } from "./sender";

// Everything a marketing email shows about its sender (server-only): workspace settings, the brand kit with
// the postal address for the footer, and the default sender name and reply-to address.

export function emailBrand(settings = {}, kit = null) {
  const branding = settings.branding || {};
  const filled = Object.fromEntries(Object.entries(kit || {}).filter(([, value]) => value !== "" && value != null));
  return {
    ...branding,
    ...filled,
    address: String(kit?.companyAddress || branding.address || "").trim(),
    companyName: branding.companyName || settings.general?.name || kit?.displayName || "",
  };
}

// -> { settings, brand, sender: { connectionId, fromName, replyTo } }
export async function loadEmailIdentity(db, projectId) {
  const [settings, kit, sender] = await Promise.all([getWorkspaceSettings(db, projectId), loadBrandKit(db, projectId), loadDefaultSender(db, projectId)]);
  return { settings, brand: emailBrand(settings, kit), sender };
}
