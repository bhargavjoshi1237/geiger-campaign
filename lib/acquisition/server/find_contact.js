// The project's contact with this email, or with this phone number when there's no email (server-only).

const escapeLike = (v) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function findContact(db, projectId, { email, phone } = {}) {
  if (!email && !phone) return null;
  const query = db.from("contacts").select("*").eq("project_id", projectId);
  const { data, error } = await (email ? query.ilike("email", escapeLike(email)) : query.eq("phone", phone)).is("deleted_at", null).limit(1).maybeSingle();
  if (error) console.error("[acquisition.findContact]", error.message);
  return data || null;
}
