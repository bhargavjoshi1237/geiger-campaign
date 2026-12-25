// Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/crm/__tests__/paging.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

const { pagedSelect } = await import("@/lib/crm/paging");

function source(size, { failAt = -1 } = {}) {
  const asked = [];
  const build = () => ({
    range: async (from, to) => {
      asked.push([from, to]);
      if (failAt >= from && failAt <= to) return { data: null, error: { message: "down" } };
      return { data: Array.from({ length: Math.max(0, Math.min(size, to + 1) - from) }, (_, i) => from + i), error: null };
    },
  });
  return { build, asked };
}

test("every row arrives once and in order, whatever the size", async () => {
  for (const size of [0, 1, 999, 1000, 1001, 4999, 5000, 5001, 12_345]) {
    const { data, error } = await pagedSelect(source(size).build, 50_000);
    assert.equal(error, null);
    assert.equal(data.length, size);
    assert.ok(data.every((v, i) => v === i));
  }
});

test("a short first page costs one request and the limit is never passed", async () => {
  const small = source(300);
  await pagedSelect(small.build, 50_000);
  assert.deepEqual(small.asked, [[0, 999]]);
  const capped = source(9_000);
  assert.equal((await pagedSelect(capped.build, 2_500)).data.length, 2_500);
  assert.deepEqual(capped.asked, [[0, 999], [1000, 1999], [2000, 2499]]);
});

test("one failed page fails the whole read", async () => {
  const { data, error } = await pagedSelect(source(9_000, { failAt: 3_500 }).build, 50_000);
  assert.equal(data, null);
  assert.equal(error.message, "down");
});
