import { applyMergeTags } from "@/lib/email/merge_tags";

// WhatsApp template references as campaigns and automations store them (isomorphic):
//   { id, name, language, variables: { header: [..], body: [..], buttons: { [index]: value } } }
// Variable values may hold merge tags, filled in per contact before the provider sees them.

const bag = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
export const DEFAULT_LANGUAGE = "en_US";

function mergeValues(value, data) {
  if (Array.isArray(value)) return value.map((v) => mergeValues(v, data));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mergeValues(v, data)]));
  return applyMergeTags(String(value ?? ""), data).trim();
}

// The provider's `template` for one contact, or null when none is chosen. Names were once saved as plain text.
export function whatsappTemplate(ref, data = {}, { language = "" } = {}) {
  const template = typeof ref === "string" ? { name: ref.trim() } : bag(ref);
  if (!template.id && !template.name) return null;
  return {
    id: template.id || null,
    name: template.name || null,
    language: template.language || (language && language !== "en" ? language : DEFAULT_LANGUAGE),
    variables: mergeValues(bag(template.variables), data),
  };
}
