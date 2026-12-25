"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";
import { apiGet } from "@/lib/api/client";
import { normalizeBioTheme, normalizeBioUrl } from "@/lib/social/bio_model";

// Data layer for campaign.bio_pages + campaign.bio_links — link-in-bio pages served publicly at /bio/<slug>,
// with click counts written by the public redirect. Pure: console.error on failure and return null / false / [].

const PAGES = "bio_pages";
const LINKS = "bio_links";
const bag = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

export function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function normalizeBioPage(row) {
  if (!row) return null;
  return {
    ...bag(row.metadata),
    id: row.id,
    projectId: row.project_id ?? null,
    slug: row.slug ?? "",
    title: row.title ?? "",
    bio: row.bio ?? "",
    avatarUrl: row.avatar_url ?? "",
    theme: normalizeBioTheme(row.theme),
    status: row.status ?? "draft",
    createdBy: row.created_by ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function bioPageToRow(input) {
  const row = {};
  if ("slug" in input) row.slug = slugify(input.slug);
  if ("title" in input) row.title = String(input.title || "");
  if ("bio" in input) row.bio = String(input.bio || "");
  if ("avatarUrl" in input) row.avatar_url = String(input.avatarUrl || "");
  if ("theme" in input) row.theme = normalizeBioTheme(input.theme);
  if ("status" in input) row.status = input.status === "published" ? "published" : "draft";
  if ("createdBy" in input) row.created_by = input.createdBy ?? null;
  if ("metadata" in input) row.metadata = bag(input.metadata);
  return row;
}

export function normalizeBioLink(row) {
  if (!row) return null;
  return {
    ...bag(row.metadata),
    id: row.id,
    pageId: row.page_id,
    label: row.label ?? "",
    url: row.url ?? "",
    position: Number(row.position ?? 0),
    active: row.active !== false,
    clicks: Number(row.clicks ?? 0),
    createdAt: row.created_at ?? null,
  };
}

export function bioLinkToRow(input) {
  const row = {};
  if ("label" in input) row.label = String(input.label || "");
  if ("url" in input) row.url = normalizeBioUrl(input.url);
  if ("position" in input) row.position = Number(input.position) || 0;
  if ("active" in input) row.active = Boolean(input.active);
  if ("metadata" in input) row.metadata = bag(input.metadata);
  return row;
}

export async function listBioPages(projectId) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient()
      .from(PAGES)
      .select("*")
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[bio_pages.list]", error.message);
      return null;
    }
    return (data || []).map(normalizeBioPage);
  } catch (e) {
    console.error("[bio_pages.list]", e);
    return null;
  }
}

export async function createBioPage(projectId, input) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const payload = { ...bioPageToRow(input), project_id: projectId };
    if (input.id) payload.id = input.id;
    const { data, error } = await schemaClient().from(PAGES).insert(payload).select("*").single();
    if (error) {
      console.error("[bio_pages.create]", error.message);
      return null;
    }
    return normalizeBioPage(data);
  } catch (e) {
    console.error("[bio_pages.create]", e);
    return null;
  }
}

export async function updateBioPage(id, patch) {
  if (!id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient()
      .from(PAGES)
      .update(bioPageToRow(patch))
      .eq("id", id)
      .is("deleted_at", null)
      .select("*")
      .single();
    if (error) {
      console.error("[bio_pages.update]", error.message);
      return null;
    }
    return normalizeBioPage(data);
  } catch (e) {
    console.error("[bio_pages.update]", e);
    return null;
  }
}

export async function softDeleteBioPage(id) {
  if (!id || !isSupabaseConfigured()) return false;
  try {
    const now = new Date().toISOString();
    const { error } = await schemaClient().from(PAGES).update({ deleted_at: now }).eq("id", id);
    if (error) {
      console.error("[bio_pages.delete]", error.message);
      return false;
    }
    await schemaClient().from(LINKS).update({ deleted_at: now }).eq("page_id", id).is("deleted_at", null);
    return true;
  } catch (e) {
    console.error("[bio_pages.delete]", e);
    return false;
  }
}

// True when no page anywhere uses the address (they're shared by every project), false when one does, null
// when it couldn't be checked. The unique index is the final word.
export async function isSlugAvailable(projectId, slug, exceptId = null) {
  const params = new URLSearchParams({ slug: slugify(slug) });
  if (exceptId) params.set("exceptId", exceptId);
  const { ok, data } = await apiGet(`/api/projects/${projectId}/acquisition/bio-slug?${params}`);
  return ok ? Boolean(data?.available) : null;
}

export async function listBioLinks(projectId, { pageId } = {}) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    let query = schemaClient()
      .from(LINKS)
      .select("*")
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .order("position", { ascending: true });
    if (pageId) query = query.eq("page_id", pageId);
    const { data, error } = await query;
    if (error) {
      console.error("[bio_pages.links]", error.message);
      return null;
    }
    return (data || []).map(normalizeBioLink);
  } catch (e) {
    console.error("[bio_pages.links]", e);
    return null;
  }
}

// Saves a page's links in the order given and removes the ones taken out -> the saved links, or null.
export async function saveBioLinks(projectId, pageId, links, removedIds = []) {
  if (!projectId || !pageId || !isSupabaseConfigured()) return null;
  try {
    const db = schemaClient();
    let saved = [];
    if (links.length) {
      const rows = links.map(({ id, label, url, active }, position) => ({
        id,
        project_id: projectId,
        page_id: pageId,
        ...bioLinkToRow({ label: String(label || "").trim(), url, active: active !== false, position }),
      }));
      const { data, error } = await db.from(LINKS).upsert(rows, { onConflict: "id" }).select("*");
      if (error) {
        console.error("[bio_pages.saveLinks]", error.message);
        return null;
      }
      saved = data || [];
    }
    if (removedIds.length) {
      const { error } = await db.from(LINKS).update({ deleted_at: new Date().toISOString() }).eq("page_id", pageId).in("id", removedIds);
      if (error) {
        console.error("[bio_pages.removeLinks]", error.message);
        return null;
      }
    }
    return saved.map(normalizeBioLink).sort((a, b) => a.position - b.position);
  } catch (e) {
    console.error("[bio_pages.saveLinks]", e);
    return null;
  }
}
