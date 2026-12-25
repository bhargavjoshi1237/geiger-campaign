// Ties a creator to the project contact with the same email address (server-only), so an Inbox reply, an
// unsubscribe or a bounce on that contact also counts for the creator.

const lower = (v) => String(v || "").trim().toLowerCase();
const CHUNK = 40;

// Map(lowercased email -> contact id) for one project.
export async function contactIdsByEmail(db, projectId, emails) {
  const wanted = [...new Set((emails || []).map(lower))].filter((e) => e.includes("@") && !/["\\(),\s]/.test(e));
  const found = new Map();
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const chunk = wanted.slice(i, i + CHUNK);
    const { data, error } = await db
      .from("contacts")
      .select("id, email")
      .eq("project_id", projectId)
      .is("deleted_at", null)
      .or(chunk.map((e) => `email.ilike."${e}"`).join(","));
    if (error) {
      console.error("[creators.contacts.find]", error.message);
      continue;
    }
    // ilike treats "_" as a wildcard, so keep exact matches only.
    for (const row of data || []) if (chunk.includes(lower(row.email))) found.set(lower(row.email), row.id);
  }
  return found;
}

// Creators whose link is missing -> [{ creator, contactId }]. Pure.
export function missingLinks(creators, byEmail) {
  return (creators || [])
    .filter((c) => c && !c.contact_id && c.email && byEmail.has(lower(c.email)))
    .map((creator) => ({ creator, contactId: byEmail.get(lower(creator.email)) }));
}

// Fills contact_id on the given creator rows (in place) and saves it.
export async function linkCreatorContacts(db, projectId, creators) {
  const unlinked = (creators || []).filter((c) => c && !c.contact_id && c.email);
  if (!unlinked.length) return 0;
  const links = missingLinks(unlinked, await contactIdsByEmail(db, projectId, unlinked.map((c) => c.email)));
  for (const { creator, contactId } of links) {
    creator.contact_id = contactId;
    const { error } = await db.from("creators").update({ contact_id: contactId }).eq("id", creator.id).is("contact_id", null);
    if (error) console.error("[creators.contacts.link]", error.message);
  }
  return links.length;
}
