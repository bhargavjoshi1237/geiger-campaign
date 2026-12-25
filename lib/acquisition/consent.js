// What a form submission does to a contact's status, list memberships and consent (isomorphic, pure).
// Someone who leaves the form's own email box unticked is saved, but never subscribed.

const SUPPRESSED = new Set(["bounced", "complained"]);

export const DEFAULT_CONSENT_TEXT = "By submitting this form you agree to get marketing emails from us. You can unsubscribe at any time.";

export const CONFIRM_MESSAGE = "Almost done. Check your inbox and click the link to confirm your subscription.";
export const UNCONFIRMED_MESSAGE = "We saved your details, but the confirmation email couldn't be sent, so you aren't subscribed yet. Please try again later.";

// Why a form post without JavaScript was refused. The address only carries the key, so a link can't put words on the page.
const FORM_ERRORS = {
  fields: "Some answers are missing or aren't filled in correctly. Check them and send the form again.",
  contact: "An email address or phone number is required.",
  busy: "Too many submissions from your network. Try again in a few minutes.",
};
export const formErrorText = (reason) => (Object.hasOwn(FORM_ERRORS, reason ?? "") ? FORM_ERRORS[reason] : "Something went wrong. Try again.");

// { consent, declined }: channels agreed to on this submission. A form's checkbox beats its statement.
export function submissionConsent(settings = {}, explicit = {}) {
  const consent = {};
  if (String(settings.consentText || "").trim()) for (const channel of settings.consentChannels || []) consent[channel] = true;
  Object.assign(consent, explicit);
  return { consent, declined: "email" in explicit && !explicit.email };
}

// The contact's status afterwards; `current` is null for someone new.
export function statusAfterSubmit(current, { doubleOptIn = false, emailConsent = false, declined = false, hasEmail = true } = {}) {
  if (current === "subscribed" || SUPPRESSED.has(current)) return current;
  if (declined) return current || "pending";
  if (doubleOptIn && hasEmail) return "pending";
  if (current === "unsubscribed") return emailConsent ? "subscribed" : current;
  return "subscribed";
}

// { memberships: [{ listId, status }], pendingListIds, needsConfirmation } for the lists a form adds to.
// `lists` are { id, double_opt_in }; `current` maps list id -> the membership status today.
export function planMemberships({ lists = [], current = new Map(), contactStatus, declined = false, hasEmail = true }) {
  if (declined) return { memberships: [], pendingListIds: [], needsConfirmation: false };
  const memberships = lists.map((list) => ({
    listId: list.id,
    status: current.get(list.id) === "subscribed" ? "subscribed" : list.double_opt_in || contactStatus === "pending" ? "pending" : "subscribed",
  }));
  const pendingListIds = memberships.filter((m) => m.status === "pending").map((m) => m.listId);
  const reachable = hasEmail && (contactStatus === "pending" || contactStatus === "subscribed");
  return { memberships, pendingListIds, needsConfirmation: reachable && (contactStatus === "pending" || pendingListIds.length > 0) };
}
