import { randomUUID } from "node:crypto";
import { compactRow, SOURCE_TABLES } from "../source_tables";
import { DestinationError, readPrivateKey, required, signJwt, text, wait } from "./shared";

// Google BigQuery (server-only), signed in as a service account. Every batch is appended to <table>_changes by a
// load job, which costs nothing to run; the view <table> shows each row's latest version without deleted ones.

const API = "https://bigquery.googleapis.com/bigquery/v2";
const UPLOAD = "https://bigquery.googleapis.com/upload/bigquery/v2";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/bigquery";
const TYPES = { text: "STRING", int: "INTEGER", number: "NUMERIC", time: "TIMESTAMP", json: "JSON", list: "STRING" };

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,199}$/;
const PROJECT = /^[a-z0-9.:-]{4,63}$/;

export const bigqueryFields = (source) =>
  Object.entries(SOURCE_TABLES[source].columns).map(([name, kind]) => ({ name, type: TYPES[kind], mode: kind === "list" ? "REPEATED" : name === "id" ? "REQUIRED" : "NULLABLE" }));

// Service accounts trade a short signed statement for an access token.
export function tokenRequest({ clientEmail, privateKey }, now = Date.now()) {
  const iat = Math.floor(now / 1000) - 5;
  const assertion = signJwt({ iss: clientEmail, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }, readPrivateKey(privateKey).key);
  return new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString();
}

export function loadBody(job, lines, boundary) {
  return [`--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(job), `--${boundary}`, "Content-Type: application/octet-stream", "", lines, `--${boundary}--`, ""].join("\r\n");
}

export const bigquery = {
  batchRows: 5000,
  config(input, source) {
    const projectId = required(input?.projectId, "Enter the Google Cloud project ID.", 63);
    const dataset = required(input?.dataset, "Enter the dataset name.", 200);
    const table = text(input?.table, 190) || `campaign_${source}`;
    if (!PROJECT.test(projectId)) throw new DestinationError("That isn't a valid project ID.");
    if (!NAME.test(dataset)) throw new DestinationError("A dataset name has only letters, digits and underscores.");
    if (!NAME.test(table)) throw new DestinationError("A table name has only letters, digits and underscores.");
    const location = text(input?.location, 40);
    return { projectId, dataset, table, ...(/^[A-Za-z0-9-]+$/.test(location) ? { location } : {}) };
  },
  credentials(input) {
    let file;
    try {
      file = JSON.parse(String(input?.serviceAccount || ""));
    } catch {
      throw new DestinationError("Paste the whole JSON key file of the service account.");
    }
    const clientEmail = text(file?.client_email, 320);
    if (file?.type !== "service_account" || !clientEmail) throw new DestinationError("That isn't a service account key file.");
    const { pem } = readPrivateKey(file.private_key);
    // Only these two are kept: the file's own addresses are never called.
    return { value: { clientEmail, privateKey: pem }, hint: clientEmail };
  },
  target: (config) => [config.projectId, config.dataset, config.table].join("."),
  open({ config, credentials, source, request, now = Date.now }) {
    const base = `/projects/${encodeURIComponent(config.projectId)}`;
    let token = null;

    const authorize = async () => {
      if (token && token.until > now()) return token.value;
      const res = await request(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: tokenRequest(credentials, now()), timeoutMs: 15_000 });
      const data = res.json();
      if (!res.ok || !data?.access_token) throw new DestinationError(`Google didn't accept the service account key${data?.error_description ? `: ${data.error_description}` : "."}`);
      token = { value: data.access_token, until: now() + Math.max(60, Number(data.expires_in || 3600) - 120) * 1000 };
      return token.value;
    };

    const call = async (method, url, { body = null, headers = {}, timeoutMs = 20_000 } = {}) => {
      const access = await authorize();
      return request(url, {
        method,
        headers: { Authorization: `Bearer ${access}`, ...(body && !headers["Content-Type"] ? { "Content-Type": "application/json" } : {}), ...headers },
        body: body && typeof body !== "string" ? JSON.stringify(body) : body,
        timeoutMs,
      });
    };
    const reason = (res) => res.json()?.error?.message || `BigQuery answered ${res.status}.`;
    // Google also answers 403 when a quota is used up, billing is off or the API isn't switched on.
    const denied = (res) => res.status === 403 && (res.json()?.error?.errors?.[0]?.reason ?? "accessDenied") === "accessDenied";
    const changes = `${config.table}_changes`;

    const create = async (tableId, body) => {
      const res = await call("POST", `${API}${base}/datasets/${config.dataset}/tables`, { body: { tableReference: { projectId: config.projectId, datasetId: config.dataset, tableId }, ...body } });
      if (res.ok || res.status === 409) return;
      throw new DestinationError(denied(res) ? "The service account may not create tables here. Give it the BigQuery Data Editor role on the dataset." : reason(res));
    };

    return {
      async prepare() {
        const dataset = await call("GET", `${API}${base}/datasets/${config.dataset}`);
        if (dataset.status === 404) throw new DestinationError("There's no dataset with that name in this project.");
        if (denied(dataset)) throw new DestinationError("The service account can't open this dataset. Give it the BigQuery Data Editor role on the dataset.");
        if (!dataset.ok) throw new DestinationError(reason(dataset));
        const location = dataset.json()?.location;
        await create(changes, { schema: { fields: bigqueryFields(source) }, description: "Every version of every row Geiger Campaign sent." });
        const query = `SELECT * EXCEPT(row_rank) FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY id ORDER BY updated_at DESC) AS row_rank FROM \`${config.projectId}.${config.dataset}.${changes}\`) WHERE row_rank = 1 AND deleted_at IS NULL`;
        await create(config.table, { view: { query, useLegacySql: false }, description: "The latest version of every row." });
        const dry = await call("POST", `${API}${base}/queries`, { body: { query: "SELECT 1", useLegacySql: false, dryRun: true, ...(location ? { location } : {}) } });
        if (!dry.ok) throw new DestinationError(denied(dry) ? "The service account may not start jobs. Give it the BigQuery Job User role on the project." : reason(dry));
        return { ...config, ...(location ? { location } : {}) };
      },
      async send({ rows, runId, batch, timeoutMs }) {
        const giveUpAt = now() + timeoutMs;
        const jobId = `geiger_${runId.replace(/-/g, "")}_${batch}`;
        const job = {
          jobReference: { projectId: config.projectId, jobId, ...(config.location ? { location: config.location } : {}) },
          configuration: {
            load: {
              sourceFormat: "NEWLINE_DELIMITED_JSON",
              destinationTable: { projectId: config.projectId, datasetId: config.dataset, tableId: changes },
              schema: { fields: bigqueryFields(source) },
              writeDisposition: "WRITE_APPEND",
              createDisposition: "CREATE_IF_NEEDED",
              schemaUpdateOptions: ["ALLOW_FIELD_ADDITION"],
            },
          },
        };
        const boundary = `geiger-${randomUUID()}`;
        const lines = rows.map((row) => JSON.stringify(compactRow(source, row))).join("\n");
        let res = await call("POST", `${UPLOAD}${base}/jobs?uploadType=multipart`, { body: loadBody(job, lines, boundary), headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, timeoutMs });
        for (let pause = 700; ; pause = Math.min(3_000, pause * 1.5)) {
          if (!res.ok) throw new DestinationError(reason(res));
          const status = res.json()?.status;
          if (status?.errorResult) throw new DestinationError(status.errors?.[0]?.message || status.errorResult.message || "BigQuery couldn't load the rows.");
          if (status?.state === "DONE") return;
          if (now() + pause > giveUpAt) throw new DestinationError("BigQuery took too long to load the rows. The next run sends them again.");
          await wait(pause);
          res = await call("GET", `${API}${base}/jobs/${jobId}${config.location ? `?location=${encodeURIComponent(config.location)}` : ""}`);
        }
      },
    };
  },
};
