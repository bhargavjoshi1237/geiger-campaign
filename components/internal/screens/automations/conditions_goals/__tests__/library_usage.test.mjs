import test from "node:test";
import assert from "node:assert/strict";

import { conditionProblem, goalProblem, goalText, libraryUsage } from "../library_usage.js";

const node = (type, config) => ({ id: "n", type, data: { config } });

test("usage counts an automation once and puts active ones first", () => {
  const usage = libraryUsage([
    { id: "a", name: "Alpha", status: "draft", graph: { nodes: [node("condition", { source: "saved", conditionSetId: "c1" }), node("condition", { source: "saved", conditionSetId: "c1" })] } },
    { id: "b", name: "Beta", status: "active", graph: { nodes: [node("condition", { source: "saved", conditionSetId: "c1" }), node("goal", { source: "saved", goalId: "g1" })] } },
    { id: "c", name: "Gamma", status: "active", graph: { nodes: [node("condition", { source: "inline", conditionSetId: "c1" })] } },
  ]);
  assert.deepEqual(usage.get("c1").map((a) => a.id), ["b", "a"]);
  assert.deepEqual(usage.get("g1").map((a) => a.id), ["b"]);
  assert.equal(usage.size, 2);
});

test("a condition needs a name and complete rules", () => {
  const rule = { field: "leadScore", operator: "is_set", value: null };
  assert.match(conditionProblem({ name: "", conditions: [rule] }), /name/);
  assert.match(conditionProblem({ name: "x", conditions: [] }), /at least one rule/);
  assert.match(conditionProblem({ name: "x", conditions: [{ field: "email", operator: "" }] }), /every rule/);
});

test("a goal needs an event, finished filters and a sane time limit", () => {
  assert.match(goalProblem({ name: "x", event: "" }), /event/);
  assert.match(goalProblem({ name: "x", event: "order_completed", filters: [{ property: "total", operator: "gt", value: "" }] }), /filter/);
  assert.match(goalProblem({ name: "x", event: "order_completed", filters: [], windowDays: "0" }), /1 day/);
  assert.equal(goalProblem({ name: "x", event: "order_completed", filters: [{ property: "coupon", operator: "exists" }], windowDays: null }), null);
});

test("a goal reads as one line", () => {
  assert.equal(goalText({ event: "order_completed", filters: [{ property: "total", operator: "gt", value: "50" }], windowDays: 7 }), "order_completed where total is greater than 50, within 7 days");
});
