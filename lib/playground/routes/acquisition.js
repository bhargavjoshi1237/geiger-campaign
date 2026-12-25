// Stand-ins for the acquisition routes. Links are examples on example.com: the demo has no public pages of its own.

import { find, invalid, listOf, missing, off, PROJECT } from "./demo.js";

const HOST = "https://campaign.example.com";
const NOT_SAVED = "Answers aren't collected in the demo.";

const status = () => ({ publicBaseUrl: HOST, publicUrlConfigured: true, ingestConfigured: true, signingConfigured: true, emailConfigured: true });

function bioSlug({ params, query }) {
  const slug = String(query.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 60);
  if (slug.length < 2) return invalid("The page address needs at least 2 letters or numbers.");
  return { slug, available: !listOf("bio_pages", params.projectId).some((p) => p.slug === slug && p.id !== query.exceptId) };
}

function pagePreview({ params }) {
  const page = find("landing_pages", params.projectId, params.pageId);
  return page ? { url: `${HOST}/p/${page.slug}?preview=demo`, days: 7 } : missing("This page doesn't exist any more.");
}

function contactLink({ params, body }) {
  const email = String(body?.email || "").trim().toLowerCase();
  if (!email) return invalid("Enter the contact's email address.");
  const survey = find("surveys", params.projectId, params.surveyId);
  if (!survey) return missing("This survey doesn't exist any more.");
  const contact = listOf("contacts", params.projectId).find((c) => c.email?.toLowerCase() === email);
  if (!contact) return missing("No contact here has that email address. Add them in Audience first.");
  return { url: `${HOST}/s/${survey.id}?c=demo-${contact.id.slice(-4)}`, name: [contact.first_name, contact.last_name].filter(Boolean).join(" ") || contact.email };
}

export const acquisitionRoutes = [
  ["GET", `${PROJECT}/acquisition/status`, status],
  ["GET", `${PROJECT}/acquisition/bio-slug`, bioSlug],
  ["POST", `${PROJECT}/acquisition/pages/:pageId/preview`, pagePreview],
  ["POST", `${PROJECT}/acquisition/surveys/:surveyId/contact-link`, contactLink],
  // Announcing a contact typed in by hand: there is nobody to tell here.
  ["POST", `${PROJECT}/audience/contacts/:contactId/created`, () => ({ ok: true, queued: 0 })],
  // Forms and surveys shown as a preview.
  ["POST", "/api/public/forms/:formId/view", () => undefined],
  ["POST", "/api/public/forms/:formId/submit", off(NOT_SAVED)],
  ["POST", "/api/public/surveys/:surveyId/respond", off(NOT_SAVED)],
  ["POST", "/api/public/track", () => undefined],
];
