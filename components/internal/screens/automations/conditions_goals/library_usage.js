// Which automations use each saved condition and goal, read from their steps (pure).

import { isConditionComplete } from "@/lib/audience/segment_rules";
import { PROPERTY_OPERATORS, VALUELESS_PROPERTY_OPERATORS } from "@/lib/automations/triggers";

const savedRef = (node) => {
  const config = node?.data?.config || {};
  if (config.source !== "saved") return null;
  if (node.type === "condition") return config.conditionSetId || null;
  if (node.type === "goal") return config.goalId || null;
  return null;
};

// Map of saved condition or goal id -> the automations with a step on it, active ones first.
export function libraryUsage(automations) {
  const usage = new Map();
  for (const automation of automations || []) {
    const ids = new Set((automation.graph?.nodes || []).map(savedRef).filter(Boolean));
    for (const id of ids) {
      if (!usage.has(id)) usage.set(id, []);
      usage.get(id).push(automation);
    }
  }
  for (const list of usage.values()) list.sort((a, b) => (b.status === "active") - (a.status === "active") || a.name.localeCompare(b.name));
  return usage;
}

// Why a condition can't be saved yet. An empty rule set would match every contact, so it is refused.
export function conditionProblem({ name, conditions }) {
  if (!String(name || "").trim()) return "Give the condition a name.";
  if (!conditions?.length) return "Add at least one rule. Without one, every contact would match.";
  if (!conditions.every(isConditionComplete)) return "Fill in every rule.";
  return null;
}

export function goalProblem({ name, event, filters, windowDays }) {
  if (!String(name || "").trim()) return "Give the goal a name.";
  if (!String(event || "").trim()) return "Choose the event that counts as reaching the goal.";
  if ((filters || []).some((f) => !f.property || (!VALUELESS_PROPERTY_OPERATORS.has(f.operator) && String(f.value ?? "").trim() === ""))) return "Fill in every property filter.";
  if (windowDays !== null && windowDays !== "" && windowDays !== undefined && !(Number.isInteger(Number(windowDays)) && Number(windowDays) >= 1)) return "The time limit must be 1 day or more.";
  return null;
}

export function goalText({ event, filters, windowDays }) {
  const parts = (filters || []).map((f) => `${f.property} ${PROPERTY_OPERATORS.find((o) => o.key === f.operator)?.label || "is"} ${VALUELESS_PROPERTY_OPERATORS.has(f.operator) ? "" : f.value}`.trim());
  const where = parts.length ? ` where ${parts.join(" and ")}` : "";
  return `${event || "No event"}${where}${windowDays ? `, within ${windowDays} ${Number(windowDays) === 1 ? "day" : "days"}` : ""}`;
}
