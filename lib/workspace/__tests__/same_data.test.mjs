import test from "node:test";
import assert from "node:assert/strict";
import { sameData } from "@/lib/workspace/same_data";

test("key order and undefined keys don't count as a change", () => {
  assert.ok(sameData({ name: "A", rule: { field: "tags", op: "is" } }, { rule: { op: "is", field: "tags" }, name: "A", note: undefined }));
  assert.ok(sameData([{ a: 1, b: null }], [{ b: null, a: 1 }]));
});

test("values, list order and missing entries do", () => {
  assert.ok(!sameData({ a: 1 }, { a: "1" }));
  assert.ok(!sameData([1, 2], [2, 1]));
  assert.ok(!sameData({ a: "" }, { a: null }));
  assert.ok(!sameData({ a: 1, b: 2 }, { a: 1 }));
});
