import { normalizeBrandKit, resolveBrand } from "./brand";

// Server-side brand kit read (service-role or user-scoped campaign db) for hosted pages, system email and
// any renderer that needs the project's logo, colours and footer. Always returns a complete brand view.

export async function loadBrandKit(db, projectId) {
  if (!db || !projectId) return resolveBrand(null);
  const [{ data: kit, error }, name] = await Promise.all([
    db.from("brand_kits").select("*").eq("project_id", projectId).is("deleted_at", null).maybeSingle(),
    brandName(db, projectId),
  ]);
  if (error) console.error("[content.loadBrandKit]", error.message);
  return resolveBrand(normalizeBrandKit(kit), { fallbackName: name });
}

// The brand's name is the workspace name from Settings; the project's own name stands in until one is set.
async function brandName(db, projectId) {
  try {
    const { data: settings } = await db.from("workspace_settings").select("general").eq("project_id", projectId).maybeSingle();
    const name = String(settings?.general?.name || "").trim();
    if (name) return name;
    const { data: project } = await db.schema("public").from("projects").select("name").eq("id", projectId).maybeSingle();
    return project?.name || "";
  } catch {
    return "";
  }
}
