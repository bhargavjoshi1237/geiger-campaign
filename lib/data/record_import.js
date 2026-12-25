// Rules shared by the custom object and catalog CSV imports (pure).
// A row is { externalId, contactId?, data }; `columns` names the fields the file has a column for.

export const IMPORT_CHUNK = 500;
// Ids go into the request address, so they're asked for in smaller groups than the rows are written in.
export const LOOKUP_CHUNK = 100;

// One row per external id, last one wins: Postgres refuses to upsert the same key twice in one statement.
export function dedupeRows(rows) {
  const byId = new Map();
  const out = [];
  let duplicates = 0;
  for (const row of rows) {
    const id = String(row.externalId ?? "").trim();
    const next = { ...row, externalId: id };
    if (!id) out.push(next);
    else if (byId.has(id)) {
      out[byId.get(id)] = next;
      duplicates += 1;
    } else {
      byId.set(id, out.length);
      out.push(next);
    }
  }
  return { rows: out, duplicates };
}

// Fields the file has no column for keep the value they already have; an empty cell clears its field.
export function mergeData(existing, data, columns) {
  if (!existing || !columns) return data || {};
  const inFile = new Set(columns);
  const kept = Object.fromEntries(Object.entries(existing).filter(([key]) => !inFile.has(key)));
  return { ...kept, ...data };
}

export function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Runs one import: dedupe, read the rows already stored, merge, write in chunks.
//   readExisting(ids) -> [{ external_id, data, contact_id?, deleted_at }]
//   write(rows)       -> how many were saved
// Resolves { imported, failed, duplicates }.
export async function runImport({ rows, columns = null, readExisting, write, onProgress }) {
  const { rows: unique, duplicates } = dedupeRows(rows);
  let imported = 0;
  let failed = 0;
  for (const chunk of chunks(unique, IMPORT_CHUNK)) {
    const ids = chunk.map((r) => r.externalId).filter(Boolean);
    const found = await Promise.all(chunks(ids, LOOKUP_CHUNK).map(readExisting));
    // Unknown what's stored: writing now could wipe fields, so these rows count as failed.
    const saved = found.every(Boolean) ? await write(mergeChunk(chunk, found.flat(), columns)) : 0;
    imported += saved;
    failed += chunk.length - saved;
    onProgress?.(imported + failed, unique.length);
  }
  return { imported, failed, duplicates };
}

function mergeChunk(chunk, stored, columns) {
  const live = new Map(stored.filter((r) => !r.deleted_at).map((r) => [r.external_id, r]));
  return chunk.map((row) => {
    const existing = live.get(row.externalId);
    return { ...row, contactId: row.contactId === undefined ? (existing?.contact_id ?? null) : row.contactId, data: mergeData(existing?.data, row.data, columns) };
  });
}
