import { isValidEmail } from "@/lib/audience/contact_model";
import { NETWORKS } from "./labels";
import { normalizeHandle } from "./metrics";

// What stops a creator's profile from being saved as typed, or null (isomorphic, pure).
export function profileIssue({ email, handles = {} }) {
  if (String(email || "").trim() && !isValidEmail(email)) return "Enter a valid email address, or leave it empty.";
  const bad = NETWORKS.find((n) => String(handles[n.value] || "").trim() && !normalizeHandle(handles[n.value]));
  return bad ? `The ${bad.label} username can't be read. Type it like @username, or paste the profile link.` : null;
}
