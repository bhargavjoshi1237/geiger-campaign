// Data seed: two custom objects, two catalogs, the event names seen so far (counted from every seeded event,
// the way the database trigger does it) and the scheduled syncs to Halcyon's own warehouse.

import { personId } from "./people.js";
import { daysAgo, hoursAgo, record, seedIds } from "./helpers.js";

const aid = seedIds({
  custom_object_type: 680,
  custom_object_record: 681,
  catalog: 682,
  catalog_item: 683,
  event_definition: 684,
  tracking_identity: 685,
  warehouse_sync: 686,
  warehouse_sync_run: 687,
});

const field = (key, label, type = "text", extra = {}) => ({ key, label, type, required: false, ...extra });

const OBJECTS = [
  {
    n: 1, key: "project", name: "Project", plural: "Projects", description: "Work Halcyon has done or is doing for a client.", primary: "title", relationship: "many", created: 90,
    fields: [field("title", "Title", "text", { required: true }), field("stage", "Stage", "select", { options: ["Brief", "In progress", "Delivered"] }), field("budget", "Budget", "number"), field("due", "Due", "date")],
    // external id, contact n, data
    records: [
      ["PRJ-201", 4, { title: "Kestrel Aero launch", stage: "In progress", budget: 86000 }],
      ["PRJ-198", 2, { title: "Atlas packaging system", stage: "Delivered", budget: 38000 }],
      ["PRJ-195", 5, { title: "Solace Summer '26", stage: "Delivered", budget: 92000 }],
      ["PRJ-207", 3, { title: "Lumen patient app film", stage: "Brief", budget: 58000 }],
      ["PRJ-203", 1, { title: "Northwind trail series", stage: "Delivered", budget: 54000 }],
      ["PRJ-209", 8, { title: "Meridian annual report", stage: "In progress", budget: 36000 }],
    ],
  },
  {
    n: 2, key: "bike", name: "Bike", plural: "Bikes", description: "The Aero somebody ordered: size, colour and frame number.", primary: "frame_number", relationship: "one", created: 34,
    fields: [field("frame_number", "Frame number", "text", { required: true }), field("size", "Size", "select", { options: ["52", "54", "56", "58"] }), field("colour", "Colour", "select", { options: ["Tide", "Chalk", "Fern"] }), field("built", "Built", "boolean")],
    records: [
      ["KA-0112", 18, { frame_number: "KA-0112", size: "56", colour: "Tide", built: true }],
      ["KA-0118", 32, { frame_number: "KA-0118", size: "54", colour: "Fern", built: true }],
      ["KA-0121", 38, { frame_number: "KA-0121", size: "58", colour: "Chalk", built: false }],
      ["KA-0124", 30, { frame_number: "KA-0124", size: "54", colour: "Tide", built: false }],
    ],
  },
];

const CATALOGS = [
  {
    n: 1, key: "cafes", name: "Atlas cafés", kind: "locations", description: "Used to put the nearest café in an email.", source: "csv", created: 44, imported: 12,
    fields: [field("name", "Name", "text", { required: true }), field("city", "City"), field("address", "Address"), field("opens", "Opens"), field("link", "Link", "url")],
    items: [
      ["alfama", { name: "Atlas Alfama", city: "Lisbon", address: "Beco do Exemplo 4", opens: "08:00", link: "https://atlascoffee.example.com/cafes/alfama" }],
      ["graca", { name: "Atlas Graça", city: "Lisbon", address: "Largo do Exemplo 11", opens: "08:30", link: "https://atlascoffee.example.com/cafes/graca" }],
      ["bonfim", { name: "Atlas Bonfim", city: "Porto", address: "Rua do Exemplo 27", opens: "08:00", link: "https://atlascoffee.example.com/cafes/bonfim" }],
      ["roastery", { name: "The roastery", city: "Lisbon", address: "Armazém 3, Marvila", opens: "10:00", link: "https://atlascoffee.example.com/cafes/roastery" }],
    ],
  },
  {
    n: 2, key: "case_studies", name: "Case studies", kind: "content", description: "One of these goes at the end of every newsletter.", source: "manual", created: 61, imported: null,
    fields: [field("title", "Title", "text", { required: true }), field("client", "Client"), field("link", "Link", "url"), field("published", "Published", "date")],
    items: [
      ["atlas-rebrand", { title: "Fourteen bags, one grid", client: "Atlas Coffee Roasters", link: "https://halcyon.example.com/work/atlas-rebrand" }],
      ["kestrel-aero", { title: "Three mornings in the fog", client: "Kestrel Bikes", link: "https://halcyon.example.com/work/kestrel-aero" }],
      ["solace-summer", { title: "A summer without a pool shot", client: "Solace Hotels", link: "https://halcyon.example.com/work/solace-summer" }],
      ["lumen-app", { title: "Explaining a scan in ten words", client: "Lumen Health", link: "https://halcyon.example.com/work/lumen-app" }],
    ],
  },
];

// What each event name means, for the ones somebody wrote down.
const MEANING = {
  page_viewed: "A page was opened.",
  form_submitted: "Somebody sent a form.",
  order_completed: "A store order was paid.",
  cart_abandoned: "A cart was left without an order.",
  email_opened: "An email was opened.",
  email_clicked: "A link in an email was clicked.",
  survey_completed: "A survey was answered.",
  link_clicked: "A tagged link was followed.",
  deal_won: "A deal was marked as won.",
};

const kindOf = (value) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);

function definitionRows(events) {
  const byName = new Map();
  for (const e of events) {
    const seen = byName.get(e.name) || { count: 0, first: e.occurred_at, last: e.occurred_at, sources: new Set(), properties: {} };
    seen.count += 1;
    if (e.occurred_at < seen.first) seen.first = e.occurred_at;
    if (e.occurred_at > seen.last) seen.last = e.occurred_at;
    seen.sources.add(e.source);
    for (const [key, value] of Object.entries(e.properties || {})) if (!seen.properties[key] || seen.properties[key] === "null") seen.properties[key] = kindOf(value);
    byName.set(e.name, seen);
  }
  return [...byName.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([name, seen], i) =>
      record(aid("event_definition", i + 1), seen.first, {
        name,
        description: MEANING[name] || "",
        status: "active",
        properties: seen.properties,
        sources: [...seen.sources],
        total_count: seen.count,
        first_seen_at: seen.first,
        last_seen_at: seen.last,
        updated_at: seen.last,
      }),
    );
}

function syncRows(contactCount, orderCount) {
  const sync = (n, created, fields) => record(aid("warehouse_sync", n), daysAgo(created), { config: {}, status: "active", sync_cursor: null, rows_synced: 0, secret_hint: "", last_error: null, next_run_at: null, created_by: personId(9), ...fields });
  const runs = [];
  const run = (n, hours, status, rows, error = null, trigger = "schedule") => {
    const started = hoursAgo(hours);
    runs.push(
      record(aid("warehouse_sync_run", runs.length + 1), started, {
        sync_id: aid("warehouse_sync", n), trigger, status, row_count: rows, batch_count: rows ? 1 : 0, cursor_from: hoursAgo(hours + 24), cursor_to: status === "succeeded" ? started : null, error,
        started_at: started, finished_at: new Date(Date.parse(started) + 2100).toISOString(),
      }),
    );
  };
  run(1, 6, "succeeded", 9);
  run(1, 30, "succeeded", 14);
  run(1, 54, "succeeded", 11);
  run(1, 78, "succeeded", contactCount, null, "manual");
  run(2, 9, "failed", 0, "The endpoint answered 503.");
  run(2, 33, "succeeded", 4);
  run(2, 57, "succeeded", orderCount, null, "manual");
  run(3, 100, "succeeded", contactCount, null, "manual");
  const rowsOf = (n) => runs.filter((r) => r.sync_id === aid("warehouse_sync", n)).reduce((sum, r) => sum + r.row_count, 0);
  const soon = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
  return {
    syncs: [
      sync(1, 26, { name: "Contacts to the warehouse", destination: "webhook", source: "contacts", config: { url: "https://warehouse.halcyon.example.com/ingest/contacts", batchSize: 500 }, schedule: "daily", sync_cursor: hoursAgo(6), secret_hint: "9f3c", last_run_at: hoursAgo(6), last_status: "succeeded", next_run_at: soon(18), rows_synced: rowsOf(1) }),
      sync(2, 19, { name: "Orders to finance", destination: "webhook", source: "orders", config: { url: "https://finance.halcyon.example.com/hooks/orders", batchSize: 200 }, schedule: "daily", sync_cursor: hoursAgo(33), secret_hint: "41be", last_run_at: hoursAgo(9), last_status: "failed", last_error: "The endpoint answered 503.", next_run_at: soon(15), rows_synced: rowsOf(2) }),
      sync(3, 12, { name: "Contact list for the printer", destination: "download", source: "contacts", config: { format: "csv" }, schedule: "manual", last_run_at: hoursAgo(100), last_status: "succeeded", rows_synced: rowsOf(3) }),
    ],
    runs,
  };
}

export function dataSeed({ contacts = [], events = [], orders = [] } = {}) {
  let r = 0;
  const records = OBJECTS.flatMap((o) =>
    o.records.map(([externalId, contact, data]) => {
      r += 1;
      const due = o.key === "project" ? { due: daysAgo(data.stage === "Delivered" ? 20 + r * 4 : -14 - r * 3).slice(0, 10) } : {};
      return record(aid("custom_object_record", r), daysAgo(30 - r), { type_id: aid("custom_object_type", o.n), contact_id: aid("contact", contact), external_id: externalId, data: { ...data, ...due } });
    }),
  );
  let k = 0;
  const items = CATALOGS.flatMap((c) =>
    c.items.map(([externalId, data]) => {
      k += 1;
      return record(aid("catalog_item", k), daysAgo(c.imported ?? 40 - k), { catalog_id: aid("catalog", c.n), external_id: externalId, data: c.key === "case_studies" ? { ...data, published: daysAgo(20 + k * 9).slice(0, 10) } : data });
    }),
  );

  // Browsers the snippet has tied to a contact.
  const known = [...new Set(events.filter((e) => e.name === "page_viewed" && e.contact_id).map((e) => e.contact_id))].slice(0, 24);
  const { syncs, runs } = syncRows(contacts.length, orders.length);
  return {
    custom_object_types: OBJECTS.map((o) =>
      record(aid("custom_object_type", o.n), daysAgo(o.created), { key: o.key, name: o.name, plural_name: o.plural, description: o.description, primary_field: o.primary, fields: o.fields, relationship: o.relationship, record_count: o.records.length, created_by: personId(9), updated_at: daysAgo(8) }),
    ),
    custom_object_records: records,
    catalogs: CATALOGS.map((c) =>
      record(aid("catalog", c.n), daysAgo(c.created), { key: c.key, name: c.name, description: c.description, kind: c.kind, fields: c.fields, source: c.source, item_count: c.items.length, last_imported_at: c.imported == null ? null : daysAgo(c.imported), created_by: personId(9), updated_at: daysAgo(c.imported ?? 10) }),
    ),
    catalog_items: items,
    event_definitions: definitionRows(events),
    tracking_identities: known.map((contactId, i) => record(aid("tracking_identity", i + 1), daysAgo(30 - i), { anonymous_id: `anon_visitor_${i + 1}`, contact_id: contactId, first_seen_at: daysAgo(30 - i), last_seen_at: hoursAgo(5 + i * 7) })),
    warehouse_syncs: syncs,
    warehouse_sync_runs: runs,
  };
}
