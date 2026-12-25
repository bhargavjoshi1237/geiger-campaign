import { cache } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { PublicMessage } from "@/lib/acquisition/ui/public_shell";
import { loadPublishedBioPage } from "@/lib/social/bio_server";
import { BioView } from "@/lib/social/ui/bio_view";

// /bio/:slug — a published link-in-bio page. Every link goes through /bio/:slug/go/:linkId so clicks are
// counted and recorded as link_clicked.

const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || "";

const load = cache(async (slug) => {
  const db = adminClient();
  return db ? loadPublishedBioPage(db, slug) : null;
});

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const result = await load(slug);
  if (!result) return { title: "Page not found" };
  const title = result.page.title || result.brand?.displayName || "Links";
  const description = result.page.bio || undefined;
  const images = result.page.avatar_url ? [result.page.avatar_url] : undefined;
  return { title, description, openGraph: { title, description, images } };
}

export default async function BioPage({ params }) {
  await connection();
  const { slug } = await params;
  if (!adminClient()) return <PublicMessage title="This page is unavailable">Please try again later.</PublicMessage>;
  const result = await load(slug);
  if (!result) notFound();
  const { page, links, brand } = result;
  return (
    <BioView
      page={{ title: page.title, bio: page.bio, avatarUrl: page.avatar_url, theme: page.theme }}
      links={links}
      brand={brand}
      hrefFor={(link) => `${BASE_PATH}/bio/${page.slug}/go/${link.id}`}
    />
  );
}
