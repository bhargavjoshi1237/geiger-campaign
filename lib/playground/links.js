// Which links the demo opens. Sample sites and pages made in the demo don't exist anywhere, so their links stay put.

// Public routes of this app: links, bio pages, forms, joins, short links, landing pages, surveys and unsubscribe pages.
const PUBLIC_PAGES = new Set(["a", "api", "bio", "f", "j", "l", "p", "s", "u"]);

export const SAMPLE_LINK = "This is a sample link, so there's no page to open.";
export const NOT_PUBLISHED = "Pages in the demo aren't published, so there's nothing to open.";
export const STAY_IN_DEMO = "This link leaves the workspace, so it's switched off in the demo.";

const isSample = (host) => host === "example.com" || host.endsWith(".example.com");

/** Why a clicked link shouldn't open, or null when it may. `location` is the page's own address. */
export function blockedLink({ href, target = "", location, basePath = "", embedded = false }) {
  if (!href || href.startsWith("#")) return null;
  let url;
  try {
    url = new URL(href, location);
  } catch {
    return SAMPLE_LINK;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (isSample(url.hostname)) return SAMPLE_LINK;

  const sameSite = url.origin === new URL(location).origin;
  if (sameSite) {
    const path = basePath && url.pathname.startsWith(`${basePath}/`) ? url.pathname.slice(basePath.length) : url.pathname;
    if (PUBLIC_PAGES.has(path.split("/")[1])) return NOT_PUBLISHED;
  }
  // Without a new tab the link would replace the demo inside the page that frames it.
  return embedded && target !== "_blank" ? STAY_IN_DEMO : null;
}
