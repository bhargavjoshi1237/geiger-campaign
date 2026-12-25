// Workspace data export (server-only): every project-owned table the caller can read under RLS, as one JSON
// document with a manifest of row counts. Deleted and retired rows are left out, and so are provider secrets
// (channel_secrets has no client policy and isn't listed). A table that can't be read is named in the manifest.

const PAGE = 1000;
const MAX_ROWS = 50_000;

// [table, order column]
const TABLES = [
  ["workspace_settings", "created_at"],
  ["contacts", "created_at"],
  ["lists", "created_at"],
  ["list_members", "created_at"],
  ["segments", "created_at"],
  ["campaigns", "created_at"],
  ["deliveries", "created_at"],
  ["tracked_events", "occurred_at"],
  ["channel_connections", "created_at"],
  ["conversations", "created_at"],
  ["conversation_messages", "created_at"],
  ["ai_generations", "created_at"],
  ["brand_kits", "created_at"],
  ["custom_fields", "created_at"],
  ["contact_consents", "created_at"],
  ["message_templates", "created_at"],
  ["assets", "created_at"],
];

async function readTable(db, projectId, table, orderBy) {
  const rows = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await db
      .from(table)
      .select("*")
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .order(orderBy, { ascending: true })
      // Rows saved in the same instant keep one order, so no page repeats or skips any.
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return { rows, error: error.message };
    rows.push(...(data || []));
    if (!data || data.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export async function exportWorkspace(db, projectId, { now = new Date() } = {}) {
  const tables = {};
  const manifest = [];
  for (const [table, orderBy] of TABLES) {
    const { rows, truncated, error } = await readTable(db, projectId, table, orderBy);
    if (error) {
      console.error(`[settings.export.${table}]`, error);
      manifest.push({ table, rows: 0, error });
      continue;
    }
    tables[table] = rows;
    manifest.push({ table, rows: rows.length, truncated: Boolean(truncated) });
  }
  return {
    format: "geiger-campaign-export",
    version: 1,
    projectId,
    exportedAt: now.toISOString(),
    rowLimitPerTable: MAX_ROWS,
    manifest,
    tables,
  };
}
