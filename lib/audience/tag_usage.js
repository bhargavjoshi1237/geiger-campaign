// Finds a tag name inside saved rules: conditions on Tags, "tag added" style filters and "update contact" steps (pure).

const key = (value) => String(value ?? "").trim().toLowerCase();
const holds = (value, name) => (Array.isArray(value) ? value : [value]).some((v) => key(v) === name);

export function mentionsTag(saved, tag) {
  const name = key(tag);
  const walk = (node) => {
    if (!node || typeof node !== "object") return false;
    if (Array.isArray(node)) return node.some(walk);
    if ((node.field === "tags" || node.property === "tag") && holds(node.value, name)) return true;
    if (holds(node.addTags, name) || holds(node.removeTags, name)) return true;
    return Object.values(node).some(walk);
  };
  return Boolean(name) && walk(saved);
}
