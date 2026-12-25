import assert from "node:assert/strict";
import { createHash, createPublicKey, createVerify, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { memoryDb, PROJECT } from "../../commerce/__tests__/harness.mjs";

const { signS3Request } = await import("../destinations/sigv4.js");
const { bigquery, bigqueryFields, loadBody, tokenRequest } = await import("../destinations/bigquery.js");
const { createTableSql, jwtAccount, mergeSql, snowflake, snowflakeHost, snowflakeJwt } = await import("../destinations/snowflake.js");
const { s3 } = await import("../destinations/s3.js");
const { webhook } = await import("../destinations/webhook.js");
const { createSync, updateSyncConnection } = await import("../syncs.js");
const { exportStream, fetchBatch, runDueSyncs, runSync } = await import("../warehouse.js");
const { guardedLookup, isPrivateAddress, requestUrlError, safeRequest } = await import("../net.js");
const { seal, unseal } = await import("../vault.js");

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs8", format: "pem" });
const decode = (jwt) => jwt.split(".").slice(0, 2).map((p) => JSON.parse(Buffer.from(p, "base64url").toString()));
const verified = (jwt) => {
  const [head, body, signature] = jwt.split(".");
  return createVerify("RSA-SHA256").update(`${head}.${body}`).verify(createPublicKey(privateKey), signature, "base64url");
};
const answer = (status, body = {}) => ({ status, ok: status >= 200 && status < 300, headers: {}, text: typeof body === "string" ? body : JSON.stringify(body), json: () => (typeof body === "string" ? null : body) });

const contact = (i, at, extra = {}) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, project_id: PROJECT, email: `c${i}@example.com`, first_name: "C", last_name: String(i),
  tags: ["vip"], attributes: { plan: "pro" }, lead_score: i, created_at: at, updated_at: at, deleted_at: null, ...extra,
});
const minute = (n) => new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString();
const contacts = (n) => Array.from({ length: n }, (_, i) => contact(i, minute(i)));

test("S3 signatures match the examples in the AWS documentation", () => {
  const keys = { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", now: new Date("2013-05-24T00:00:00Z"), host: "examplebucket.s3.amazonaws.com" };
  const get = signS3Request({ ...keys, method: "GET", path: "/test.txt", headers: { range: "bytes=0-9" } });
  assert.match(get.Authorization, /Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  const put = signS3Request({ ...keys, method: "PUT", path: "/test%24file.text", headers: { date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" }, body: "Welcome to Amazon S3." });
  assert.match(put.Authorization, /Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd$/);
});

test("Google and Snowflake get tokens that verify against the public key", () => {
  const form = new URLSearchParams(tokenRequest({ clientEmail: "sync@p.iam.gserviceaccount.com", privateKey: PEM }, 1_800_000_000_000));
  assert.equal(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
  const google = form.get("assertion");
  assert.ok(verified(google));
  const [, claims] = decode(google);
  assert.equal(claims.aud, "https://oauth2.googleapis.com/token");
  assert.ok(claims.exp - claims.iat <= 3600);

  const jwt = snowflakeJwt({ account: "xy12345.eu-central-1.aws", user: "geiger", privateKey: PEM }, 1_800_000_000_000);
  assert.ok(verified(jwt));
  const fingerprint = createHash("sha256").update(createPublicKey(privateKey).export({ type: "spki", format: "der" })).digest("base64");
  assert.equal(decode(jwt)[1].iss, `XY12345.GEIGER.SHA256:${fingerprint}`);
  assert.equal(jwtAccount("myorg-acct_1"), "MYORG-ACCT_1");
  assert.equal(snowflakeHost("myorg-acct_1"), "myorg-acct-1.snowflakecomputing.com");
});

test("names a customer types can't add SQL, and hosts stay public", () => {
  const good = { account: "https://myorg-acct.snowflakecomputing.com/", user: "GEIGER", warehouse: "wh", database: "db" };
  assert.deepEqual(snowflake.config(good, "contacts"), { account: "myorg-acct", user: "GEIGER", warehouse: "WH", database: "DB", schema: "PUBLIC", table: "CAMPAIGN_CONTACTS" });
  for (const bad of [{ table: 'x" (id) --' }, { database: "a.b" }, { account: "evil.example.com/x" }, { account: "a@b" }]) assert.throws(() => snowflake.config({ ...good, ...bad }, "contacts"));
  assert.throws(() => bigquery.config({ projectId: "p`x", dataset: "d" }, "events"));
  assert.throws(() => bigquery.config({ projectId: "proj-1", dataset: "d`; drop" }, "events"));
  assert.throws(() => s3.config({ bucket: "b-ucket", region: "eu-west-1", endpoint: "https://169.254.169.254" }));
  assert.throws(() => s3.config({ bucket: "b-ucket", region: "eu-west-1/../x" }));
  assert.throws(() => webhook.config({ url: "https://10.0.0.8/hook" }));
  assert.match(createTableSql(snowflake.config(good, "contacts"), "contacts"), /^CREATE TABLE IF NOT EXISTS "DB"\."PUBLIC"\."CAMPAIGN_CONTACTS" \("ID" STRING/);
  assert.match(mergeSql(snowflake.config(good, "orders"), "orders"), /ON t\."ID" = s\."ID" WHEN MATCHED THEN UPDATE SET t\."STORE_ID"/);
});

test("a host is refused when its name or its address is internal", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1", "not-an-ip"]) assert.equal(isPrivateAddress(ip), true, ip);
  assert.equal(isPrivateAddress("93.184.216.34"), false);
  assert.ok(requestUrlError("http://example.com"));
  assert.ok(requestUrlError("https://localhost/x"));
  assert.ok(requestUrlError("https://2130706433/"));
  assert.equal(requestUrlError("https://example.com/x"), null);
  const lookup = (addresses) => new Promise((resolve) => guardedLookup("rebind.example.com", { all: true }, (error, list) => resolve(error ? error.message : list), (_h, _o, cb) => cb(null, addresses)));
  assert.match(await lookup([{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }]), /private/);
  assert.equal((await lookup([{ address: "93.184.216.34", family: 4 }])).length, 1);
  await assert.rejects(safeRequest("https://127.0.0.1/"), /Private/);
});

test("stored keys open only for the row they belong to", () => {
  const sealed = seal({ secretAccessKey: "s3cr3t" }, "warehouse_sync:a");
  assert.ok(!sealed.includes("s3cr3t"));
  assert.deepEqual(unseal(sealed, "warehouse_sync:a"), { secretAccessKey: "s3cr3t" });
  assert.equal(unseal(sealed, "warehouse_sync:b"), null);
});

test("creating an S3 sync tries the keys, stores them sealed and never returns them", async () => {
  const { db, table } = memoryDb({ warehouse_syncs: [], warehouse_sync_secrets: [], warehouse_sync_runs: [], contacts: contacts(3) });
  const calls = [];
  const input = { name: "Lake", source: "contacts", destination: "s3", schedule: "daily", config: { bucket: "my-bucket", region: "eu-west-1", prefix: "/geiger/" }, credentials: { accessKeyId: "AKIAEXAMPLE1234", secretAccessKey: "very-secret" } };
  const refused = createSync(db, PROJECT, input, "u1", { request: async () => answer(403, "<Error><Code>AccessDenied</Code></Error>") });
  await assert.rejects(refused, /s3:PutObject/);
  assert.equal(table("warehouse_syncs").length, 0);

  const out = await createSync(db, PROJECT, input, "u1", { request: async (url, options) => (calls.push([options.method, url]), answer(200, "")) });
  assert.deepEqual(calls, [["PUT", "https://my-bucket.s3.eu-west-1.amazonaws.com/geiger/geiger-connection-check.json"]]);
  assert.ok(!JSON.stringify(out).includes("very-secret"));
  assert.equal(out.secret, null);
  assert.equal(out.sync.secret_hint, "1234");
  assert.ok(!table("warehouse_sync_secrets")[0].secret.includes("very-secret"));

  // Another folder starts over there; the saved key is used again.
  table("warehouse_syncs")[0].sync_cursor = "x|y";
  const moved = await updateSyncConnection(db, PROJECT, out.sync.id, { config: { ...input.config, prefix: "other" } }, { request: async () => answer(200, "") });
  assert.equal(moved.restarted, true);
  assert.equal(moved.sync.sync_cursor, null);
});

const syncRow = (extra = {}) => ({ id: "55555555-5555-4555-8555-555555555555", project_id: PROJECT, name: "S", source: "contacts", destination: "webhook", config: { url: "https://loader.example.com/in", batchSize: 500 }, schedule: "hourly", status: "active", sync_cursor: null, rows_synced: 0, next_run_at: null, deleted_at: null, ...extra });
const withSync = (extra, rows) => {
  const out = memoryDb({ warehouse_syncs: [syncRow(extra)], warehouse_sync_secrets: [{ id: "s", project_id: PROJECT, sync_id: syncRow().id, secret: "whsec_test" }], warehouse_sync_runs: [], contacts: rows });
  // PostgREST reads the quotes around a value as quotes; the in-memory client takes them literally.
  const from = out.db.from.bind(out.db);
  out.db.from = (name) => {
    const query = from(name);
    const or = query.or.bind(query);
    query.or = (expression) => or(expression.replace(/"/g, ""));
    return query;
  };
  return out;
};

test("2,500 rows arrive once each, and a failed batch is sent again from where it stopped", async () => {
  const { db, table } = withSync({}, contacts(2500));
  const got = [];
  let broken = 3;
  const request = async (_url, options) => {
    broken -= 1;
    if (broken === 0) return answer(500, "down");
    got.push(...JSON.parse(options.body).rows.map((r) => r.id));
    return answer(200);
  };
  const first = await runSync(db, table("warehouse_syncs")[0], { request });
  assert.equal(first.run.status, "failed");
  assert.match(first.run.error, /^Batch 3: HTTP 500/);
  assert.equal(got.length, 1000);
  const second = await runSync(db, table("warehouse_syncs")[0], { request });
  assert.equal(second.run.status, "succeeded");
  assert.equal(second.more, false);
  assert.equal(got.length, 2500);
  assert.equal(new Set(got).size, 2500);
  assert.equal(table("warehouse_syncs")[0].rows_synced, 2500);
  assert.equal((await runSync(db, table("warehouse_syncs")[0], { request })).run.row_count, 0);
});

test("a short worker turn still sends, and stays due while rows are waiting", async () => {
  const { db, table } = withSync({}, contacts(12_000));
  let sent = 0;
  const request = async (_url, options) => ((sent += JSON.parse(options.body).rows.length), answer(200));
  // The webhooks job gets 20 seconds; the old check needed 30 and never ran anything.
  const out = await runDueSyncs(db, { deadline: Date.now() + 20_000, request });
  assert.deepEqual([out.ran, out.succeeded, out.more], [1, 1, true]);
  assert.equal(sent, 10_000);
  assert.ok(Date.parse(table("warehouse_syncs")[0].next_run_at) <= Date.now());
  const next = await runDueSyncs(db, { deadline: Date.now() + 20_000, request });
  assert.deepEqual([sent, next.more], [12_000, false]);
  assert.ok(Date.parse(table("warehouse_syncs")[0].next_run_at) > Date.now() + 3_000_000);
});

test("a row changed between two pages is sent once, in its newest version", async () => {
  const rows = contacts(1500);
  const { db, table } = withSync({}, rows);
  let reads = 0;
  const from = db.from.bind(db);
  db.from = (name) => {
    if (name === "contacts" && (reads += 1) === 2) Object.assign(table("contacts")[5], { first_name: "Changed", updated_at: minute(5000) });
    return from(name);
  };
  const batch = await fetchBatch(db, PROJECT, "contacts", { cursor: null, size: 5000, until: new Date().toISOString() });
  assert.equal(batch.rows.length, 1500);
  assert.equal(batch.rows.at(-1).first_name, "Changed");
});

test("a download says when it was cut off, and can't run as a spreadsheet formula", async () => {
  const rows = contacts(2_001);
  rows[0].first_name = '=HYPERLINK("https://evil.example","x")';
  rows[1].phone = "+1 555 0100";
  const { db } = withSync({}, rows);
  const read = async (maxRows, format = "csv") => {
    let run;
    const text = await new Response(exportStream(db, PROJECT, "contacts", format, { maxRows, onDone: (r) => (run = r) })).text();
    return { run, text, lines: text.trim().split("\n").length };
  };
  const all = await read(3_000);
  assert.deepEqual([all.run, all.lines], [{ rows: 2_001, error: null, cutOff: false }, 2_002]);
  assert.match(all.text, /'=HYPERLINK/);
  assert.match(all.text, /,\+1 555 0100,/);
  assert.deepEqual((await read(2_001)).run, { rows: 2_001, error: null, cutOff: false });
  assert.deepEqual((await read(1_500, "jsonl")).run, { rows: 1_500, error: null, cutOff: true });
  assert.deepEqual((await read(2_000)).run, { rows: 2_000, error: null, cutOff: true });
});

test("BigQuery loads through a job and waits for it; a rejected load is a failed run", async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push(url.replace(/\?.*/, ""));
    if (url.startsWith("https://oauth2.googleapis.com")) return answer(200, { access_token: "t", expires_in: 3600 });
    if (options.method === "POST") return answer(200, { status: { state: "RUNNING" } });
    return answer(200, { status: { state: "DONE", ...(url.includes("_2") ? { errorResult: { message: "bad" }, errors: [{ message: "No such field" }] } : {}) } });
  };
  const open = bigquery.open({ config: { projectId: "proj-1", dataset: "d", table: "campaign_contacts", location: "EU" }, credentials: { clientEmail: "a@b", privateKey: PEM }, source: "contacts", request });
  await open.send({ rows: contacts(2), runId: "aa-bb", batch: 1, timeoutMs: 20_000 });
  assert.deepEqual(calls, ["https://oauth2.googleapis.com/token", "https://bigquery.googleapis.com/upload/bigquery/v2/projects/proj-1/jobs", "https://bigquery.googleapis.com/bigquery/v2/projects/proj-1/jobs/geiger_aabb_1"]);
  await assert.rejects(open.send({ rows: contacts(1), runId: "aa-bb", batch: 2, timeoutMs: 20_000 }), /No such field/);
  assert.deepEqual(bigqueryFields("contacts").find((f) => f.name === "tags"), { name: "tags", type: "STRING", mode: "REPEATED" });
  assert.ok(loadBody({ a: 1 }, "{}", "B").startsWith('--B\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"a":1}\r\n--B\r\n'));
});

test("Snowflake waits for a slow statement and explains a refused key", async () => {
  const seen = [];
  const config = snowflake.config({ account: "myorg-acct", user: "g", warehouse: "wh", database: "db" }, "contacts");
  const slow = async (url, options) => {
    seen.push(options.method || "GET");
    if (options.method === "POST") {
      const body = JSON.parse(options.body);
      if (body.bindings) assert.equal(JSON.parse(body.bindings["1"].value)[0].email, "c0@example.com");
      return answer(202, { statementHandle: "01b-22" });
    }
    assert.match(url, /\/api\/v2\/statements\/01b-22$/);
    return answer(200, {});
  };
  await snowflake.open({ config, credentials: { privateKey: PEM }, source: "contacts", request: slow }).send({ rows: contacts(1), timeoutMs: 20_000 });
  assert.deepEqual(seen, ["POST", "GET"]);
  await assert.rejects(snowflake.open({ config, credentials: { privateKey: PEM }, source: "contacts", request: async () => answer(401, { message: "JWT token is invalid." }) }).prepare(), /public key is set/);
});
