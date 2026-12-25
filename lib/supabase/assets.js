"use client";

import { isSupabaseConfigured, schemaClient } from "@/supabase/components/campaign-client";
import { assetKindFromMime, assetToRow, normalizeAsset, withExtension } from "@/lib/content/files";
import { pagedSelect } from "@/lib/crm/paging";
import { removeCampaignFile, uploadCampaignFile } from "./storage";

// Data layer for campaign.assets — every uploaded file (images, video, documents) with its public Storage
// URL. The only place that talks to the table. Pure: console.error + null / false / [] on failure.

const TABLE = "assets";

export { normalizeAsset, assetToRow };

// Filters: { kind, kinds, folder, limit }. Reads page by page, since one request returns at most 1000 rows.
export async function listAssets(projectId, { kind, kinds, folder, limit = 10_000 } = {}) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const build = () => {
      let query = schemaClient()
        .from(TABLE)
        .select("*")
        .eq("project_id", projectId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true });
      if (kind) query = query.eq("kind", kind);
      if (Array.isArray(kinds) && kinds.length) query = query.in("kind", kinds);
      if (folder) query = query.eq("folder", folder);
      return query;
    };
    const { data, error } = await pagedSelect(build, limit);
    if (error) {
      console.error("[assets.list]", error.message);
      return null;
    }
    return (data || []).map(normalizeAsset);
  } catch (e) {
    console.error("[assets.list]", e);
    return null;
  }
}

export async function getAsset(projectId, id) {
  if (!projectId || !id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient()
      .from(TABLE)
      .select("*")
      .eq("project_id", projectId)
      .eq("id", id)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) {
      console.error("[assets.get]", error.message);
      return null;
    }
    return normalizeAsset(data);
  } catch (e) {
    console.error("[assets.get]", e);
    return null;
  }
}

export async function createAsset(projectId, input) {
  if (!projectId || !isSupabaseConfigured()) return null;
  try {
    const payload = { ...assetToRow(input), project_id: projectId };
    if (input.id) payload.id = input.id;
    const { data, error } = await schemaClient().from(TABLE).insert(payload).select("*").single();
    if (error) {
      console.error("[assets.create]", error.message);
      return null;
    }
    return normalizeAsset(data);
  } catch (e) {
    console.error("[assets.create]", e);
    return null;
  }
}

export async function updateAsset(id, patch) {
  if (!id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient()
      .from(TABLE)
      .update(assetToRow(patch))
      .eq("id", id)
      .is("deleted_at", null)
      .select("*")
      .single();
    if (error) {
      console.error("[assets.update]", error.message);
      return null;
    }
    return normalizeAsset(data);
  } catch (e) {
    console.error("[assets.update]", e);
    return null;
  }
}

// Removes an asset from the library, then its stored files (this one and any it replaced).
// -> null when the row couldn't be deleted, else { fileRemoved }: only the person who uploaded a file may remove it.
export async function deleteAsset(asset) {
  if (!asset?.id || !isSupabaseConfigured()) return null;
  try {
    const { data, error } = await schemaClient()
      .from(TABLE)
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", asset.id)
      .is("deleted_at", null)
      .select("id");
    if (error || !data?.length) {
      console.error("[assets.delete]", error?.message || "no row was changed");
      return null;
    }
    const paths = [asset.storagePath, ...(asset.previousPaths || [])].filter(Boolean);
    const removed = await Promise.all(paths.map(removeCampaignFile));
    return { fileRemoved: removed.every(Boolean) };
  } catch (e) {
    console.error("[assets.delete]", e);
    return null;
  }
}

// Puts a new file behind an asset. It gets its own address and the old file stays, so emails already sent and pages
// already published keep the picture they were made with. Returns the updated asset or null.
export async function replaceAssetFile(projectId, asset, file, { area = "assets" } = {}) {
  if (!projectId || !asset?.id || !file || !isSupabaseConfigured()) return null;
  const stored = await uploadCampaignFile(projectId, file, { area });
  if (!stored) return null;
  const updated = await updateAsset(asset.id, {
    name: withExtension(asset.name, stored.path),
    kind: assetKindFromMime(stored.mime, stored.name),
    url: stored.url || "",
    storagePath: stored.path,
    size: stored.size,
    width: stored.width,
    height: stored.height,
    mime: stored.mime,
  });
  if (!updated) {
    await removeCampaignFile(stored.path);
    return null;
  }
  if (!asset.storagePath) return updated;
  // Remembered so deleting the asset can clean up the older files too.
  const previousPaths = [...(asset.previousPaths || []), asset.storagePath];
  const { error } = await schemaClient().rpc("merge_meta", { p_table: TABLE, p_id: asset.id, p_patch: { previousPaths } });
  if (error) console.error("[assets.replace]", error.message);
  return { ...updated, previousPaths };
}

// Moves every asset in one folder to another name ("" takes them out of folders).
export async function renameAssetFolder(projectId, from, to) {
  if (!projectId || !from || !isSupabaseConfigured()) return false;
  try {
    const { count, error } = await schemaClient()
      .from(TABLE)
      .update({ folder: String(to || "").trim() }, { count: "exact" })
      .eq("project_id", projectId)
      .eq("folder", from)
      .is("deleted_at", null);
    if (error || count === 0) {
      console.error("[assets.renameFolder]", error?.message || "no row was changed");
      return false;
    }
    return true;
  } catch (e) {
    console.error("[assets.renameFolder]", e);
    return false;
  }
}

// Upload a file to Storage and record it as an asset in one call. Returns the asset or null.
export async function uploadAsset(projectId, file, { id, name, folder = "", tags = [], altText = "", area = "assets", compress = true, createdBy = null, metadata } = {}) {
  if (!projectId || !file) return null;
  const stored = await uploadCampaignFile(projectId, file, { area, compress });
  if (!stored) return null;
  const asset = await createAsset(projectId, {
    id,
    name: name || withExtension(stored.name, stored.path),
    kind: assetKindFromMime(stored.mime, stored.name),
    url: stored.url || "",
    storagePath: stored.path,
    size: stored.size,
    width: stored.width,
    height: stored.height,
    mime: stored.mime,
    folder,
    tags,
    altText,
    createdBy,
    ...(metadata ? { metadata } : {}),
  });
  if (!asset) await removeCampaignFile(stored.path);
  return asset;
}
