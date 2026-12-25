import assert from "node:assert/strict";
import test from "node:test";
import { parseCsv } from "../csv.js";
import { coerceValue, formatValue } from "../fields.js";
import { dedupeRows, mergeData, runImport } from "../record_import.js";

const rows = (n, from = 0) => Array.from({ length: n }, (_, i) => ({ externalId: `SKU-${from + i}`, data: { price: i } }));

test("a file with the same id twice keeps the last row", () => {
  const out = dedupeRows([{ externalId: "a", data: { n: 1 } }, { externalId: " a ", data: { n: 2 } }, { externalId: "", data: {} }, { externalId: "", data: {} }]);
  assert.equal(out.duplicates, 1);
  assert.deepEqual(out.rows.map((r) => [r.externalId, r.data.n]), [["a", 2], ["", undefined], ["", undefined]]);
});

test("fields without a column in the file are kept, empty cells are cleared", () => {
  assert.deepEqual(mergeData({ title: "Tea", price: 4, note: "x" }, { price: 5 }, ["price", "note"]), { title: "Tea", price: 5 });
  assert.deepEqual(mergeData(undefined, { price: 5 }, ["price"]), { price: 5 });
});

test("2,600 rows go out in chunks, each id once, and a repeat import changes nothing", async () => {
  const stored = new Map();
  const seen = [];
  const run = () =>
    runImport({
      rows: [...rows(2600), ...rows(100)],
      columns: ["price"],
      readExisting: async (ids) => {
        assert.ok(ids.length <= 100);
        return ids.filter((id) => stored.has(id)).map((id) => stored.get(id));
      },
      write: async (chunk) => {
        assert.ok(chunk.length <= 500);
        assert.equal(new Set(chunk.map((r) => r.externalId)).size, chunk.length);
        for (const r of chunk) stored.set(r.externalId, { external_id: r.externalId, data: r.data, contact_id: r.contactId, deleted_at: null });
        return chunk.length;
      },
      onProgress: (done, total) => seen.push([done, total]),
    });
  assert.deepEqual(await run(), { imported: 2600, failed: 0, duplicates: 100 });
  assert.equal(stored.size, 2600);
  assert.deepEqual(seen.at(-1), [2600, 2600]);
  await run();
  assert.equal(stored.size, 2600);
});

test("a contact link survives a file without an email column, and a failed read writes nothing", async () => {
  const written = [];
  const base = { rows: [{ externalId: "a", data: {} }], columns: [], write: async (chunk) => (written.push(...chunk), chunk.length) };
  await runImport({ ...base, readExisting: async () => [{ external_id: "a", data: { plan: "pro" }, contact_id: "c1", deleted_at: null }] });
  assert.deepEqual([written[0].contactId, written[0].data], ["c1", { plan: "pro" }]);
  assert.deepEqual(await runImport({ ...base, readExisting: async () => null }), { imported: 0, failed: 1, duplicates: 0 });
  assert.equal(written.length, 1);
});

test("a deleted item comes back without its old values", async () => {
  let saved;
  await runImport({
    rows: [{ externalId: "a", data: { price: 1 } }],
    columns: ["price"],
    readExisting: async () => [{ external_id: "a", data: { title: "Old" }, deleted_at: "2026-01-01" }],
    write: async (chunk) => ((saved = chunk[0].data), 1),
  });
  assert.deepEqual(saved, { price: 1 });
});

test("a long file says it was cut short, and repeated headers stay apart", () => {
  const long = `id\n${Array.from({ length: 12 }, (_, i) => i).join("\n")}`;
  assert.deepEqual([parseCsv(long, { maxRows: 10 }).rows.length, parseCsv(long, { maxRows: 10 }).truncated], [10, true]);
  assert.equal(parseCsv(long, { maxRows: 12 }).truncated, false);
  assert.deepEqual(parseCsv("a,a\n1,2").rows, [{ a: "1", "a (2)": "2" }]);
});

test("a date keeps its day in every time zone", () => {
  const field = { key: "d", label: "Day", type: "date" };
  assert.equal(coerceValue(field, "2026-12-25").value, "2026-12-25");
  assert.equal(coerceValue(field, "12/25/2026").value, "2026-12-25");
  assert.equal(coerceValue(field, "2026-02-31").value, null);
  assert.equal(formatValue(field, "2026-12-25", "en-GB"), "25 Dec 2026");
  assert.equal(formatValue({ type: "number" }, 1234.5, "de-DE"), "1.234,5");
});
