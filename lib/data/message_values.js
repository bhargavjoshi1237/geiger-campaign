import { commerceMessageValues } from "@/lib/commerce/message_values";
import { pagedSelect } from "@/lib/crm/paging";
import { COMMERCE_ROOTS, DATA_ROOTS, featureTags, isFeatureKey, parseCatalogKey, setPath } from "./merge_fields";
import { MessageValueError } from "./message_error";
import { remember } from "./remember";

// Contract 8, data side (server-only): custom object and catalog values for one recipient.
//   dataMessageValues({ db, projectId, contact, tags, cache }) -> { objects, catalogs }
//   featureMergeData({ db, projectId, contact, sources, ... }) -> those plus coupons and product blocks
// `db` may be user-scoped or the service role; every query is limited to the project.

// More related records than this can't be reached by a tag ({{objects.booking.49.seat}}).
const RECORDS_PER_CONTACT = 50;
const rootOf = (key) => key.split(".")[0];

async function read(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
}

const loadTypes = (db, projectId, cache) =>
  remember(cache, `object_types:${projectId}`, async () => {
    const { data, error } = await pagedSelect(() => db.from("custom_object_types").select("id, key, relationship").eq("project_id", projectId).is("deleted_at", null).order("id"), 20_000);
    if (error) throw new Error(error.message);
    return data;
  });

async function objectValues({ db, projectId, contact, keys, cache }) {
  if (!contact?.id) return {};
  const wanted = new Set(keys.map((key) => key.split(".")[1]));
  const types = (await loadTypes(db, projectId, cache)).filter((t) => wanted.has(t.key));
  const lists = await Promise.all(
    types.map((type) =>
      read(
        db
          .from("custom_object_records")
          .select("id, external_id, data, created_at")
          .eq("project_id", projectId)
          .eq("type_id", type.id)
          .eq("contact_id", contact.id)
          .is("deleted_at", null)
          .order("created_at", { ascending: false })
          .order("id")
          .limit(type.relationship === "one" ? 1 : RECORDS_PER_CONTACT),
      ),
    ),
  );
  return Object.fromEntries(types.map((type, i) => [type.key, type.relationship === "one" ? lists[i][0]?.data || null : lists[i].map((r) => r.data || {})]));
}

const loadItem = (db, projectId, catalogKey, itemId, cache) =>
  remember(cache, `catalog_item:${projectId}:${catalogKey}:${itemId}`, async () => {
    const [catalog] = await remember(cache, `catalog:${projectId}:${catalogKey}`, () => read(db.from("catalogs").select("id").eq("project_id", projectId).eq("key", catalogKey).is("deleted_at", null).limit(1)));
    if (!catalog) return null;
    const [item] = await read(db.from("catalog_items").select("data").eq("project_id", projectId).eq("catalog_id", catalog.id).eq("external_id", itemId).is("deleted_at", null).limit(1));
    return item?.data || null;
  });

export async function dataMessageValues({ db, projectId, contact, tags = [], cache = null }) {
  const keys = tags.map((t) => t.key).filter((key) => DATA_ROOTS.includes(rootOf(key)));
  const values = {};
  const objectKeys = keys.filter((key) => rootOf(key) === "objects");
  if (objectKeys.length) values.objects = await objectValues({ db, projectId, contact, keys: objectKeys, cache });
  for (const key of keys.filter((k) => rootOf(k) === "catalogs")) {
    const ref = parseCatalogKey(key);
    const data = ref && (await loadItem(db, projectId, ref.catalogKey, ref.itemId, cache));
    if (data?.[ref.field] != null) setPath(values, key, data[ref.field]);
  }
  return values;
}

// Everything store and data features add to one recipient's merge data; {} at no cost when a message uses none.
// sources: the message parts (document, subject, text…). A coupon that can't be given throws MessageValueError.
// given: values the caller sends along, whose names win over ours (transactional email).
export async function featureMergeData({ db, projectId, contact = null, sources = [], mode = "send", cache = null, general = null, accent = "", given = null }) {
  const tags = featureTags(...sources).filter((t) => !given || (isFeatureKey(t.key) && given[rootOf(t.key)] === undefined));
  if (!tags.length) return {};
  try {
    if (!db || !projectId) throw new Error("No database client.");
    const [data, commerce] = await Promise.all([
      dataMessageValues({ db, projectId, contact, tags, cache }),
      commerceMessageValues({ db, projectId, contact, tags: tags.filter((t) => COMMERCE_ROOTS.includes(rootOf(t.key))), mode, cache, general, accent }),
    ]);
    return { ...data, ...commerce };
  } catch (error) {
    if (error instanceof MessageValueError) throw error;
    console.error("[data.message_values]", error);
    throw new MessageValueError("The coupon, product or catalog details couldn't be loaded.", { temporary: true });
  }
}
