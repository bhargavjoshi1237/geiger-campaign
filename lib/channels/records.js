import { PHONE_CHANNELS, phoneKey } from "@/lib/audience/contact_model";

// Server-side record helpers shared by the channel webhooks and providers (service-role db): find or
// create a contact by phone/email, read and append channel consent, and log keyword auto-replies on a
// thread. Inbound messages go through lib/inbox/ingest.js. Never throw; failures are logged and return null.

export const CONSENT_UNKNOWN = "Couldn't check whether the recipient opted out. Try again.";

// An address for ilike(): stored mixed case still matches, while "_" and "%" only match themselves.
export const escapeLike = (value) => String(value).replace(/[\\%_]/g, "\\$&");

// The ways one number is normally stored; imports keep "15550102000" the way the file had it.
const phoneForms = (digits) => [`+${digits}`, digits, `00${digits}`];

// Contacts of the project with this number however it was typed ("+1 (555) 010-2000" too), oldest first.
async function contactsWithPhone(db, projectId, phone, { includeDeleted = false } = {}) {
  const digits = phoneKey(phone);
  // Wide on purpose (any character between two digits), then compared digit by digit below.
  let query = db.from("contacts").select("*").eq("project_id", projectId).like("phone", `%${digits.split("").join("%")}%`);
  if (!includeDeleted) query = query.is("deleted_at", null);
  const { data, error } = await query.order("created_at").limit(100);
  if (error) console.error("[channels.records.phone]", error.message);
  return (data || []).filter((c) => phoneKey(c.phone) === digits);
}

export async function findContactByPhone(db, projectId, phone) {
  if (!phoneKey(phone)) return null;
  // Quick look first: the usual ways are indexed.
  const { data } = await db.from("contacts").select("*").eq("project_id", projectId).is("deleted_at", null).in("phone", [String(phone), ...phoneForms(phoneKey(phone))]).order("created_at").limit(1);
  return data?.[0] || (await contactsWithPhone(db, projectId, phone))[0] || null;
}

export async function findContact(db, projectId, { email, phone }) {
  if (!email) return findContactByPhone(db, projectId, phone);
  const { data } = await db.from("contacts").select("*").eq("project_id", projectId).is("deleted_at", null).ilike("email", escapeLike(String(email).trim())).limit(1).maybeSingle();
  return data || null;
}

// Existing contact by address, or a new one tagged with where it came from.
export async function findOrCreateContact(db, projectId, { email, phone, firstName = "", lastName = "", source, status = "subscribed" }) {
  const existing = await findContact(db, projectId, { email, phone });
  if (existing) return { contact: existing, created: false };
  const { data, error } = await db
    .from("contacts")
    .insert({
      project_id: projectId,
      email: email ? String(email).trim().toLowerCase() : null,
      phone: phone || null,
      first_name: firstName,
      last_name: lastName,
      source,
      status,
    })
    .select("*")
    .single();
  if (error) {
    // A concurrent webhook may have created it first (unique email index).
    const again = await findContact(db, projectId, { email, phone });
    if (again) return { contact: again, created: false };
    console.error("[channels.records.contact]", error.message);
    return { contact: null, created: false };
  }
  return { contact: data, created: true };
}

// Latest consent row for (contact, channel) — the ledger is append-only and the newest row wins. When it can't be read
// the status is "unknown", so a caller about to send waits instead.
export async function latestConsent(db, projectId, contactId, channel) {
  if (!contactId) return null;
  const { data, error } = await db
    .from("contact_consents")
    .select("status, source, captured_at")
    .eq("project_id", projectId)
    .eq("contact_id", contactId)
    .eq("channel", channel)
    .is("deleted_at", null)
    .order("captured_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[channels.records.latestConsent]", error.message);
    return { status: "unknown" };
  }
  return data || null;
}

// Whether someone with this number said STOP on this channel; null when it can't be read. A number is checked rather than
// a contact because the same person can be added again later (an import, a form), and that one has no STOP of its own.
export async function numberOptedOut(db, projectId, channel, phone) {
  const digits = phoneKey(phone);
  if (!digits) return false;
  const { data: contacts, error } = await db.from("contacts").select("id").eq("project_id", projectId).in("phone", phoneForms(digits)).limit(100);
  if (error) {
    console.error("[channels.records.optedOut]", error.message);
    return null;
  }
  if (!contacts?.length) return false;
  const { data: consents, error: consentError } = await db
    .from("contact_consents")
    .select("contact_id, status, captured_at")
    .eq("project_id", projectId)
    .eq("channel", channel)
    .is("deleted_at", null)
    .in("contact_id", contacts.map((c) => c.id))
    .order("captured_at", { ascending: false })
    .limit(1000);
  if (consentError) {
    console.error("[channels.records.optedOut]", consentError.message);
    return null;
  }
  const newest = new Map();
  for (const row of consents || []) if (!newest.has(row.contact_id)) newest.set(row.contact_id, row.status);
  return [...newest.values()].includes("opted_out");
}

// Appends to the consent ledger. With `phone`, on SMS, WhatsApp and RCS, the answer counts for the number: every contact
// that has it gets the row, deleted ones included, so adding someone again doesn't undo their STOP.
export async function recordConsent(db, { projectId, contactId, channel, status, source, proof = {}, phone = null }) {
  const digits = PHONE_CHANNELS.includes(channel) ? phoneKey(phone) : "";
  const rows = digits ? await contactsWithPhone(db, projectId, phone, { includeDeleted: true }) : [];
  const ids = [...new Set([contactId, ...rows.map((c) => c.id)].filter(Boolean))];
  if (!ids.length) return false;
  // Stored the usual way from here on, so the check before a send finds them.
  const odd = rows.filter((c) => !phoneForms(digits).includes(c.phone)).map((c) => c.id);
  if (odd.length) {
    const { error: phoneError } = await db.from("contacts").update({ phone: `+${digits}` }).in("id", odd);
    if (phoneError) console.error("[channels.records.phone]", phoneError.message);
  }
  const capturedAt = new Date().toISOString();
  const { error } = await db.from("contact_consents").insert(ids.map((id) => ({ project_id: projectId, contact_id: id, channel, status, source, proof, captured_at: capturedAt })));
  if (error) {
    console.error("[channels.records.consent]", error.message);
    return false;
  }
  return true;
}

// The delivery row a provider is sending for (contact, campaign, source).
export async function deliveryContext(db, deliveryId) {
  if (!deliveryId) return null;
  const { data } = await db
    .from("deliveries")
    .select("id, contact_id, campaign_id, source_type, source_id, metadata")
    .eq("id", deliveryId)
    .maybeSingle();
  return data || null;
}

// Records an outbound auto-reply on the thread (not a delivery: it went back as the webhook response).
export async function threadAutoReply(db, { projectId, conversationId, body }) {
  if (!conversationId || !body) return;
  const now = new Date().toISOString();
  await db.from("conversation_messages").insert({
    project_id: projectId,
    conversation_id: conversationId,
    direction: "outbound",
    sender_type: "system",
    body,
    status: "sent",
    sent_at: now,
    metadata: { autoReply: true },
  });
  await db.from("conversations").update({ last_message_at: now }).eq("id", conversationId);
}
