import { createHash, createPublicKey, randomUUID } from "node:crypto";
import { compactRow, SOURCE_TABLES } from "../source_tables";
import { DestinationError, readPrivateKey, required, signJwt, text, wait } from "./shared";

// Snowflake through its SQL API (server-only), signed in with a user's key pair. A batch is one MERGE on id, so
// the table always holds each row once, with its latest values; removed rows keep a DELETED_AT.

const NAME = /^[A-Z_][A-Z0-9_$]{0,250}$/;
const SQL_TYPES = { text: "STRING", int: "NUMBER(38,0)", number: "NUMBER(38,5)", time: "TIMESTAMP_TZ", json: "VARIANT", list: "VARIANT" };
const READ = {
  text: (path) => `${path}::STRING`,
  int: (path) => `TRY_TO_NUMBER(${path}::STRING, 38, 0)`,
  number: (path) => `TRY_TO_NUMBER(${path}::STRING, 38, 5)`,
  time: (path) => `TRY_TO_TIMESTAMP_TZ(${path}::STRING)`,
  json: (path) => path,
  list: (path) => path,
};

// "MYORG-ACCOUNT_1" -> itself; "xy12345.eu-central-1.aws" -> "XY12345": the token names the account without its region.
export function jwtAccount(account) {
  const upper = String(account).toUpperCase();
  if (upper.includes(".GLOBAL")) return upper.split("-")[0];
  return upper.split(".")[0];
}

export const snowflakeHost = (account) => `${String(account).toLowerCase().replace(/_/g, "-")}.snowflakecomputing.com`;

export function snowflakeJwt({ account, user, privateKey }, now = Date.now()) {
  const { key } = readPrivateKey(privateKey);
  const fingerprint = createHash("sha256").update(createPublicKey(key).export({ type: "spki", format: "der" })).digest("base64");
  const subject = `${jwtAccount(account)}.${String(user).toUpperCase()}`;
  const iat = Math.floor(now / 1000) - 5;
  return signJwt({ iss: `${subject}.SHA256:${fingerprint}`, sub: subject, iat, exp: iat + 3300 }, key);
}

const quoted = (name) => `"${name.toUpperCase()}"`;
const tableOf = (config) => [config.database, config.schema, config.table].map((n) => `"${n}"`).join(".");

export function createTableSql(config, source) {
  const columns = Object.entries(SOURCE_TABLES[source].columns).map(([name, kind]) => `${quoted(name)} ${SQL_TYPES[kind]}`);
  return `CREATE TABLE IF NOT EXISTS ${tableOf(config)} (${columns.join(", ")})`;
}

export function mergeSql(config, source) {
  const columns = Object.entries(SOURCE_TABLES[source].columns);
  const read = columns.map(([name, kind]) => `${READ[kind](`f.value:"${name}"`)} AS ${quoted(name)}`).join(", ");
  const names = columns.map(([name]) => quoted(name));
  const update = names.filter((n) => n !== '"ID"').map((n) => `t.${n} = s.${n}`).join(", ");
  return [
    `MERGE INTO ${tableOf(config)} t`,
    `USING (SELECT ${read} FROM (SELECT PARSE_JSON(?) AS doc) d, LATERAL FLATTEN(INPUT => d.doc) f) s`,
    'ON t."ID" = s."ID"',
    `WHEN MATCHED THEN UPDATE SET ${update}`,
    `WHEN NOT MATCHED THEN INSERT (${names.join(", ")}) VALUES (${names.map((n) => `s.${n}`).join(", ")})`,
  ].join(" ");
}

export const snowflake = {
  batchRows: 500,
  config(input, source) {
    const account = required(input?.account, "Enter the account identifier.", 200)
      .replace(/^https?:\/\//i, "")
      .replace(/\.snowflakecomputing\.com.*$/i, "");
    if (!/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,3}$/.test(account)) throw new DestinationError("That isn't an account identifier. It looks like myorg-account123.");
    const user = required(input?.user, "Enter the Snowflake user name.", 250);
    if (/["\s]/.test(user)) throw new DestinationError("That isn't a valid user name.");
    const name = (value, message) => {
      const out = required(value, message, 251).toUpperCase();
      if (!NAME.test(out)) throw new DestinationError(`${out} isn't a valid name. Use letters, digits and underscores.`);
      return out;
    };
    const role = text(input?.role, 251);
    return {
      account,
      user,
      warehouse: name(input?.warehouse, "Enter the warehouse that runs the loads."),
      database: name(input?.database, "Enter the database name."),
      schema: name(text(input?.schema) || "PUBLIC", "Enter the schema name."),
      table: name(text(input?.table) || `CAMPAIGN_${source}`, "Enter the table name."),
      ...(role ? { role: name(role, "") } : {}),
    };
  },
  credentials(input) {
    const { key, pem } = readPrivateKey(input?.privateKey);
    const hint = createHash("sha256").update(createPublicKey(key).export({ type: "spki", format: "der" })).digest("base64");
    return { value: { privateKey: pem }, hint: hint.slice(0, 8) };
  },
  target: (config) => [config.account, config.database, config.schema, config.table].join(".").toUpperCase(),
  open({ config, credentials, source, request, now = Date.now }) {
    const origin = `https://${snowflakeHost(config.account)}`;
    const headers = () => ({
      Authorization: `Bearer ${snowflakeJwt({ ...config, ...credentials }, now())}`,
      "X-Snowflake-Authorization-Token-Type": "KEYPAIR_JWT",
      "Content-Type": "application/json",
      Accept: "application/json",
    });

    const problem = (res) => {
      const message = res.json()?.message || "";
      if (res.status === 401 || /JWT/i.test(message)) return "Snowflake refused the key. Check the account, the user name, and that the public key is set on that user.";
      if (res.status === 404) return "Snowflake doesn't know that account.";
      if (res.status === 408) return "Snowflake stopped the load because it took over a minute. A larger warehouse may help.";
      if (res.status === 429 || res.status >= 500) return "Snowflake is busy. The next run sends these rows again.";
      return message || `Snowflake answered ${res.status}.`;
    };

    const run = async (statement, { bindings, timeoutMs = 30_000 } = {}) => {
      const giveUpAt = now() + timeoutMs;
      const body = {
        statement,
        timeout: 60,
        database: config.database,
        schema: config.schema,
        warehouse: config.warehouse,
        ...(config.role ? { role: config.role } : {}),
        ...(bindings ? { bindings } : {}),
      };
      let res = await request(`${origin}/api/v2/statements?requestId=${randomUUID()}`, { method: "POST", headers: headers(), body: JSON.stringify(body), timeoutMs });
      // 202: still running. It can be asked about by its handle.
      for (let pause = 700; res.status === 202; pause = Math.min(3_000, pause * 1.5)) {
        const handle = res.json()?.statementHandle;
        if (!/^[\w-]+$/.test(handle || "") || now() + pause > giveUpAt) throw new DestinationError("Snowflake took too long to answer. The next run sends these rows again.");
        await wait(pause);
        res = await request(`${origin}/api/v2/statements/${handle}`, { headers: headers(), timeoutMs: 20_000 });
      }
      if (!res.ok) throw new DestinationError(problem(res));
    };

    const merge = (rows, timeoutMs) => run(mergeSql(config, source), { bindings: { 1: { type: "TEXT", value: JSON.stringify(rows.map((row) => compactRow(source, row))) } }, timeoutMs });

    return {
      async prepare() {
        await run(createTableSql(config, source));
        // Merging nothing proves the user may write and the warehouse runs.
        await merge([], 45_000);
        return config;
      },
      send: ({ rows, timeoutMs }) => merge(rows, timeoutMs),
    };
  },
};
