// Warehouse sync options (pure, client-safe). A destination with `fields` is a warehouse: its settings and keys
// are asked for on screen, checked by lib/data/destinations and stored on the server.

export const SYNC_SOURCES = [
  { value: "contacts", label: "Contacts", description: "Every contact field, tags and custom attributes." },
  { value: "events", label: "Tracked events", description: "Behaviour from the snippet, API, forms, email and commerce." },
  { value: "deliveries", label: "Deliveries", description: "One row per message sent on any channel, with engagement." },
  { value: "orders", label: "Orders", description: "Orders from connected stores (Commerce)." },
];

export const SYNC_DESTINATIONS = [
  { value: "webhook", label: "Webhook", supported: true, description: "Sends new and changed rows to your own address as signed JSON." },
  { value: "download", label: "File download", supported: true, description: "The full table as a CSV or JSON Lines file, whenever you want it." },
  {
    value: "bigquery",
    label: "BigQuery",
    supported: true,
    description: "Loads new and changed rows into a dataset of yours.",
    steps: [
      "Make a dataset in BigQuery, or pick one you have.",
      "Make a service account in Google Cloud. Give it BigQuery Data Editor on that dataset and BigQuery Job User on the project.",
      "Create a JSON key for the service account and paste the file here.",
    ],
    result: "Geiger makes a view with the latest version of every row, and a table with _changes behind its name that keeps every version.",
    fields: [
      { key: "projectId", label: "Project ID", placeholder: "my-project-123" },
      { key: "dataset", label: "Dataset", placeholder: "marketing" },
      { key: "table", label: "Table name", optional: true, placeholderFor: (source) => `campaign_${source}` },
    ],
    secrets: [{ key: "serviceAccount", label: "Service account key", multiline: true, placeholder: '{ "type": "service_account", … }', hint: "The whole JSON file." }],
    describe: (config) => [config.projectId, config.dataset, config.table].filter(Boolean).join("."),
    keyLabel: (hint) => `Signed in as ${hint}`,
  },
  {
    value: "snowflake",
    label: "Snowflake",
    supported: true,
    description: "Merges new and changed rows into a table of yours.",
    steps: [
      "Make a user for Geiger, with a role that may use the warehouse, the database and the schema, and may create tables in that schema.",
      "Make a key pair without a passphrase and set the public key on that user (ALTER USER … SET RSA_PUBLIC_KEY).",
      "Paste the private key here.",
    ],
    result: "Geiger makes the table and keeps one row per id, with its latest values. Rows removed here get a DELETED_AT there.",
    fields: [
      { key: "account", label: "Account identifier", placeholder: "myorg-account123" },
      { key: "user", label: "User name", placeholder: "GEIGER_SYNC" },
      { key: "warehouse", label: "Warehouse", placeholder: "COMPUTE_WH" },
      { key: "database", label: "Database", placeholder: "ANALYTICS" },
      { key: "schema", label: "Schema", placeholder: "PUBLIC", optional: true },
      { key: "table", label: "Table name", optional: true, placeholderFor: (source) => `CAMPAIGN_${source.toUpperCase()}` },
      { key: "role", label: "Role", optional: true, placeholder: "The user's default role" },
    ],
    secrets: [{ key: "privateKey", label: "Private key", multiline: true, placeholder: "-----BEGIN PRIVATE KEY-----", hint: "The whole text, including the BEGIN and END lines." }],
    describe: (config) => [config.account, config.database, config.schema, config.table].filter(Boolean).join(" · "),
    keyLabel: (hint) => `Public key fingerprint starts with ${hint}`,
  },
  {
    value: "s3",
    label: "Amazon S3",
    supported: true,
    description: "Writes new and changed rows as JSON Lines files in your bucket.",
    steps: [
      "Make a bucket, or pick one you have.",
      "Make an access key for a user that may only write there (s3:PutObject on the bucket).",
      "Enter the key here. Storage with the same API, such as Cloudflare R2, works with its own service address.",
    ],
    result: "Every run adds files under a folder per table and day. A changed row shows up again in a later file; keep the one with the newest updated_at.",
    fields: [
      { key: "bucket", label: "Bucket", placeholder: "my-company-data" },
      { key: "region", label: "Region", placeholder: "eu-west-1" },
      { key: "prefix", label: "Folder", placeholder: "geiger", optional: true },
      { key: "endpoint", label: "Service address", placeholder: "Leave empty for Amazon", optional: true },
    ],
    secrets: [
      { key: "accessKeyId", label: "Access key ID", placeholder: "AKIA…" },
      { key: "secretAccessKey", label: "Secret access key", password: true },
    ],
    describe: (config) => [config.bucket, config.prefix].filter(Boolean).join("/"),
    keyLabel: (hint) => `Access key ID ends in ${hint}`,
  },
];

export const SYNC_SCHEDULES = [
  { value: "manual", label: "Manual", ms: null },
  { value: "hourly", label: "Hourly", ms: 3_600_000 },
  { value: "daily", label: "Daily", ms: 86_400_000 },
  { value: "weekly", label: "Weekly", ms: 604_800_000 },
];

export const EXPORT_FORMATS = [
  { value: "csv", label: "CSV" },
  { value: "jsonl", label: "JSON Lines" },
];

export const DEFAULT_BATCH_SIZE = 500;
export const MAX_BATCH_SIZE = 1000;

export function syncSource(value) {
  return SYNC_SOURCES.find((s) => s.value === value) || SYNC_SOURCES[0];
}

export function syncDestination(value) {
  return SYNC_DESTINATIONS.find((d) => d.value === value) || SYNC_DESTINATIONS[0];
}

export function scheduleMs(value) {
  return SYNC_SCHEDULES.find((s) => s.value === value)?.ms ?? null;
}
