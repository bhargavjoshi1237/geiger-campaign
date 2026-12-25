import { connection } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { loadPreviewPage } from "@/lib/acquisition/server/loaders";
import { previewPageId } from "@/lib/acquisition/server/page_preview";
import { PublicMessage, PublicShell } from "@/lib/acquisition/ui/public_shell";
import { LandingPageView } from "@/lib/acquisition/ui/landing_view";

// /p/preview/:token — a landing page's saved version behind a signed link, before it's published.
// Never counted as a visit, never indexed, and its forms don't submit.

export const metadata = { title: "Page preview", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function LandingPagePreview({ params }) {
  await connection();
  const { token } = await params;
  const db = adminClient();
  if (!db) return <PublicMessage title="This preview is unavailable">Please try again later.</PublicMessage>;
  const pageId = previewPageId(token);
  const result = pageId ? await loadPreviewPage(db, pageId) : null;
  if (!result) {
    return <PublicMessage title="This preview link doesn't work any more">It has expired, or the page was deleted. Ask whoever sent it for a new one.</PublicMessage>;
  }
  const { page, forms, brand } = result;
  return (
    <>
      <p role="note" className="border-b border-border bg-surface-card px-4 py-2 text-center text-xs text-text-secondary">
        {page.status === "published" ? "Preview. This page is already published." : "Preview. This page isn't published yet."} Forms don&apos;t submit here.
      </p>
      <PublicShell brand={brand} width="wide">
        <LandingPageView page={page} forms={forms} preview />
      </PublicShell>
    </>
  );
}
