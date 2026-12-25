import { EDITABLE_STATUSES } from "../constants";

// What saving the editor writes to the campaign. One that is scheduled or going out only takes a new name: writing the
// rest along would clear the date of a scheduled time-zone or best-time send.
export function saveFields({ saved, draft, baseline }) {
  const name = draft.name.trim() || "Untitled campaign";
  if (!EDITABLE_STATUSES.has(saved.status)) return { name };
  return {
    name,
    subject: draft.subject,
    preheader: draft.preheader,
    fromName: draft.fromName,
    ...(draft.replyTo !== baseline.replyTo ? { replyTo: draft.replyTo, fromEmail: "" } : {}),
    content: draft.content,
    templateId: draft.templateId,
    audience: draft.audience,
    sendStrategy: draft.sendStrategy,
    scheduledAt: draft.sendStrategy.mode === "scheduled" ? draft.scheduledAt : null,
    ab: draft.ab,
    ...(saved.type !== "automated" ? { type: draft.ab.enabled ? "ab_test" : "regular" } : {}),
  };
}
