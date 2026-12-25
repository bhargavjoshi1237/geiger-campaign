import assert from "node:assert/strict";
import { test } from "node:test";

import { mentionsTag } from "../tag_usage.js";

test("a tag is found in segments, triggers and steps, whatever its case", () => {
  assert.ok(mentionsTag([{ field: "tags", operator: "not_has", value: "VIP" }], "vip"));
  assert.ok(mentionsTag([{ field: "tags", operator: "has_any", value: ["new", "vip"] }], "vip"));
  assert.ok(mentionsTag({ key: "tag_added", filters: [{ property: "tag", operator: "eq", value: "vip" }] }, "vip"));
  assert.ok(mentionsTag({ nodes: [{ type: "update_contact", data: { config: { addTags: ["vip"], removeTags: [] } } }] }, "vip"));
});

test("the same word elsewhere, and an empty name, don't count", () => {
  assert.ok(!mentionsTag([{ field: "first_name", operator: "eq", value: "vip" }], "vip"));
  assert.ok(!mentionsTag({ nodes: [{ data: { config: { subject: "vip", addTags: ["vip-2"] } } }] }, "vip"));
  assert.ok(!mentionsTag([{ field: "tags", operator: "has", value: "" }], ""));
});
