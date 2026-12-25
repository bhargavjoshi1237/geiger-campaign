// Developer API paging and repeated items. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/integrations/__tests__/api_v1.test.mjs
import assert from "node:assert/strict";
import { register } from "node:module";
import { test } from "node:test";

// Plain Node can't find next/server without its extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(s === "next/server" ? "next/server.js" : s, c);')}`);
const { listContactsV1, upsertCatalogItemsV1, upsertObjectRecordsV1 } = await import("@/lib/integrations/api_v1");

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AT = "2026-12-23T16:08:39.543123+00:00";

// Just enough of the client for one ordered, limited read; the filter is the one the cursor builds.
function contactsDb(rows) {
  return {
    from() {
      let after = null;
      let max = 0;
      const query = {
        select: () => query,
        eq: () => query,
        is: () => query,
        order: () => query,
        limit: (n) => ((max = n), query),
        or: (filter) => ((after = /created_at\.lt\."([^"]+)",and\(created_at\.eq\."\1",id\.lt\.([0-9a-f-]+)\)/.exec(filter)), query),
        then: (resolve) => {
          const sorted = [...rows].sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1));
          const from = after ? sorted.filter((r) => r.created_at < after[1] || (r.created_at === after[1] && r.id < after[2])) : sorted;
          return resolve({ data: from.slice(0, max), error: null });
        },
      };
      return query;
    },
  };
}

test("contacts that share one created_at are all listed once", async () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({ id: uuid(i), email: `p${i}@example.com`, created_at: AT }));
  const seen = [];
  let cursor = null;
  do {
    const url = new URL(`https://campaign.test/api/v1/contacts?limit=10${cursor ? `&cursor=${cursor}` : ""}`);
    const page = await listContactsV1(contactsDb(rows), uuid(99), url);
    seen.push(...page.data.map((c) => c.id));
    cursor = page.next_cursor;
  } while (cursor);
  assert.equal(seen.length, 25);
  assert.equal(new Set(seen).size, 25);
});

test("a cursor that wasn't handed out is refused", async () => {
  for (const cursor of ["nonsense", Buffer.from(`${AT}|1),or(id.neq.0`).toString("base64url")]) {
    await assert.rejects(listContactsV1(contactsDb([]), uuid(99), new URL(`https://campaign.test/api/v1/contacts?cursor=${cursor}`)), /cursor must be/);
  }
});

test("the same item twice in one request is stored once, the last one winning", async () => {
  let stored = null;
  const catalog = { id: uuid(1), key: "shelf", fields: [{ key: "title", label: "Title", type: "text" }] };
  const query = {
    select: () => query,
    eq: () => query,
    is: () => query,
    maybeSingle: async () => ({ data: catalog }),
    upsert: async (rows) => ((stored = rows), { error: null }),
    update: () => query,
  };
  const items = [{ external_id: "a", title: "One" }, { external_id: "a", title: "One again" }];
  const result = await upsertCatalogItemsV1({ from: () => query }, uuid(99), "shelf", { items });
  assert.equal(result.upserted, 1);
  assert.deepEqual(stored.map((r) => r.data.title), ["One again"]);
});

// Contacts are looked up by email or id; a list over `max` values fails like an address that is too long.
function recordsDb({ max }) {
  const stored = [];
  const from = (table) => {
    let values = [];
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      in: (_column, list) => ((values = list), query),
      maybeSingle: async () => ({ data: { id: uuid(1), key: "bookings", fields: [] } }),
      upsert: async (rows) => (stored.push(...rows), { error: null }),
      then: (resolve) => resolve(table === "contacts" && values.length > max ? { data: null, error: { message: "URI too long" } } : { data: values.map((v) => ({ id: v.includes("@") ? `id-${v}` : v, email: v })), error: null }),
    };
    return query;
  };
  return { db: { from }, stored };
}

test("500 records are linked to their contacts, and a failed lookup isn't reported as unknown contacts", async () => {
  const records = Array.from({ length: 500 }, (_, i) => ({ external_id: `r${i}`, ...(i % 2 ? { email: `p${i}@example.com` } : { contact_id: uuid(i) }) }));
  const ok = recordsDb({ max: 100 });
  const result = await upsertObjectRecordsV1(ok.db, uuid(99), "bookings", { records });
  assert.deepEqual([result.upserted, result.errors.length], [500, 0]);
  assert.deepEqual([ok.stored[0].contact_id, ok.stored[1].contact_id], [uuid(0), "id-p1@example.com"]);
  const broken = recordsDb({ max: 0 });
  await assert.rejects(upsertObjectRecordsV1(broken.db, uuid(99), "bookings", { records }), /URI too long/);
  assert.equal(broken.stored.length, 0);
});
