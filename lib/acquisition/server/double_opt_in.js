import { dispatch } from "@/lib/messaging/dispatch";
import { recordEvent } from "@/lib/events/record";
import { isSigningConfigured, signToken, verifyToken } from "@/lib/server/tokens";
import { publicUrl } from "@/lib/server/urls";
import { confirmationEmail } from "./email_templates";
import { isUuid } from "./request";
import { senderFields, sendingSettings } from "./sender";

// Double opt-in: a signed confirm link (7 days) emailed through dispatch, and the confirmation that flips
// the contact, its pending list memberships and its email consent to subscribed. Server-only.

const TOKEN_KIND = "doi";

export function confirmLink(formId, token) {
  return publicUrl(`/f/${formId}/confirm`, { token });
}

export async function sendDoubleOptIn(db, { form, contact, submissionId, brand }) {
  if (!contact?.email) return { status: "not_sent", error: "The contact has no email address." };
  if (!isSigningConfigured()) {
    console.error("[acquisition.doi] CAMPAIGN_SIGNING_SECRET is not set; confirmation email not sent");
    return { status: "not_sent", error: "Confirmation links aren't switched on for this workspace yet." };
  }
  const token = signToken({ k: TOKEN_KIND, s: submissionId, c: contact.id, f: form.id }, { ttlDays: 7 });
  const { subject, html } = confirmationEmail({ brand, formName: form.name, confirmUrl: confirmLink(form.id, token) });
  const settings = await sendingSettings(db, form.projectId);
  return dispatch({
    db,
    projectId: form.projectId,
    channel: "email",
    to: contact.email,
    contactId: contact.id,
    source: { type: "transactional", id: form.id },
    idempotencyKey: `doi:${submissionId}`,
    message: { subject, html, ...senderFields(settings, { fallbackName: brand?.displayName }), label: "campaign.double_opt_in" },
    metadata: { kind: "double_opt_in", formId: form.id, submissionId },
  });
}

async function saved(query) {
  const { data, error } = await query;
  if (error) throw new Error(`The confirmation wasn't saved: ${error.message}`);
  return data;
}

// { status: "confirmed" | "already" | "invalid", formId?, contactId? } — safe to call twice, throws when it couldn't be saved.
export async function confirmDoubleOptIn(db, token, { ip = null, userAgent = null } = {}) {
  const payload = isSigningConfigured() ? verifyToken(token, TOKEN_KIND) : null;
  if (!payload?.s || !payload?.c) return { status: "invalid" };

  const submission = await saved(db.from("form_submissions").select("*").eq("id", payload.s).maybeSingle());
  if (!submission || submission.contact_id !== payload.c) return { status: "invalid" };
  if (submission.status === "confirmed") return { status: "already", formId: submission.form_id, contactId: submission.contact_id };

  const now = new Date().toISOString();
  const projectId = submission.project_id;
  const { data: form } = await db.from("forms").select("id, name, settings").eq("id", submission.form_id).maybeSingle();
  const contact = await saved(db.from("contacts").select("id, status").eq("id", payload.c).maybeSingle());
  if (!contact) return { status: "invalid" };

  // Bounced/complained addresses stay suppressed; anyone else who confirms is subscribed.
  if (!["bounced", "complained"].includes(contact.status)) {
    await saved(db.from("contacts").update({ status: "subscribed", unsubscribed_at: null }).eq("id", contact.id));
  }
  // The lists they were joining when they submitted; older submissions fall back to the form's lists.
  const meta = submission.metadata || {};
  const listIds = (Array.isArray(meta.pendingListIds) ? meta.pendingListIds : form?.settings?.listIds || []).filter(isUuid);
  if (listIds.length) {
    await saved(db.from("list_members").update({ status: "subscribed" }).eq("contact_id", contact.id).eq("status", "pending").in("list_id", listIds));
  }
  const consent = {
    project_id: projectId,
    contact_id: contact.id,
    channel: "email",
    status: "opted_in",
    source: "double_opt_in",
    proof: {
      method: "double_opt_in",
      formId: submission.form_id,
      formName: form?.name || "",
      consentText: meta.consentText || form?.settings?.consentText || "",
      sourceUrl: submission.source_url || "",
      submissionId: submission.id,
      submittedAt: submission.created_at || null,
      confirmedAt: now,
    },
    ip,
    user_agent: userAgent,
    captured_at: now,
  };
  await saved(db.from("contact_consents").insert(consent));

  // Last, so a confirmation that wasn't fully saved can be tried again with the same link.
  await saved(db.from("form_submissions").update({ status: "confirmed", confirmed_at: now }).eq("id", submission.id));
  await recordEvent(db, {
    projectId,
    contactId: contact.id,
    name: "subscription_confirmed",
    properties: { formId: submission.form_id, submissionId: submission.id },
    source: "form",
    utm: submission.utm || {},
  });
  return { status: "confirmed", formId: submission.form_id, contactId: contact.id };
}
