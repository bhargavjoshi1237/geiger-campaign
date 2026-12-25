import { compactRow } from "../source_tables";
import { requestUrlError } from "../net";
import { DestinationError, required, text } from "./shared";
import { awsPath, signS3Request } from "./sigv4";

// Amazon S3, or any storage with the same API (server-only). Each batch becomes one JSON Lines file:
//   <folder>/<source>/date=2026-12-23/<run>-0001.jsonl

const BUCKET = /^(?!\d+\.\d+\.\d+\.\d+$)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

function address(config, key) {
  if (config.endpoint) {
    const base = new URL(config.endpoint);
    return { host: base.host, path: awsPath(`${config.bucket}/${key}`) };
  }
  // A bucket name with dots breaks the certificate of the bucket's own host name.
  return config.bucket.includes(".")
    ? { host: `s3.${config.region}.amazonaws.com`, path: awsPath(`${config.bucket}/${key}`) }
    : { host: `${config.bucket}.s3.${config.region}.amazonaws.com`, path: awsPath(key) };
}

function problem(res) {
  const code = /<Code>([^<]+)<\/Code>/.exec(res.text)?.[1] || "";
  const message = /<Message>([^<]+)<\/Message>/.exec(res.text)?.[1] || "";
  if (code === "NoSuchBucket") return "There's no bucket with that name.";
  if (code === "InvalidAccessKeyId") return "The storage service doesn't know that access key ID.";
  if (code === "SignatureDoesNotMatch") return "The secret access key doesn't belong to that access key ID.";
  if (code === "AccessDenied") return "These keys may not write to the bucket. They need s3:PutObject on it.";
  if (res.status === 301 || code === "PermanentRedirect" || code === "AuthorizationHeaderMalformed") return "The bucket is in another region. Check the region.";
  return `The storage service answered ${res.status}${message ? `: ${message}` : "."}`;
}

export const s3 = {
  batchRows: 5000,
  config(input) {
    const bucket = required(input?.bucket, "Enter the bucket name.", 63).toLowerCase();
    if (!BUCKET.test(bucket)) throw new DestinationError("That isn't a valid bucket name.");
    const endpoint = text(input?.endpoint, 300).replace(/\/+$/, "");
    if (endpoint) {
      const error = requestUrlError(endpoint);
      if (error) throw new DestinationError(error);
      if (new URL(endpoint).pathname !== "/") throw new DestinationError("Enter the service address without a path, like https://storage.example.com.");
    }
    const region = (text(input?.region, 40) || (endpoint ? "auto" : "")).toLowerCase();
    if (!/^[a-z0-9-]{2,40}$/.test(region)) throw new DestinationError("Enter the bucket's region, like eu-west-1.");
    const prefix = text(input?.prefix, 200).replace(/^\/+|\/+$/g, "");
    if (prefix.split("/").some((p) => p === "." || p === "..")) throw new DestinationError("The folder can't contain . or .. parts.");
    return { bucket, region, prefix, ...(endpoint ? { endpoint } : {}) };
  },
  credentials(input) {
    const accessKeyId = required(input?.accessKeyId, "Enter the access key ID.", 200);
    const secretAccessKey = required(input?.secretAccessKey, "Enter the secret access key.", 400);
    return { value: { accessKeyId, secretAccessKey }, hint: accessKeyId.slice(-4) };
  },
  target: (config) => [config.endpoint || "aws", config.bucket, config.prefix].join("|"),
  open({ config, credentials, source, request, now = () => new Date() }) {
    const put = async (key, body, contentType, timeoutMs) => {
      const { host, path } = address(config, key);
      const headers = signS3Request({ method: "PUT", host, path, headers: { "content-type": contentType }, body, region: config.region, ...credentials, now: now() });
      const res = await request(`https://${host}${path}`, { method: "PUT", headers, body, timeoutMs });
      if (!res.ok) throw new DestinationError(problem(res));
    };
    const folder = config.prefix ? `${config.prefix}/` : "";
    return {
      async prepare() {
        await put(`${folder}geiger-connection-check.json`, JSON.stringify({ checked_at: now().toISOString() }), "application/json", 15_000);
        return config;
      },
      async send({ rows, runId, batch, startedAt, timeoutMs }) {
        const day = new Date(startedAt).toISOString().slice(0, 10);
        const body = rows.map((row) => `${JSON.stringify(compactRow(source, row))}\n`).join("");
        await put(`${folder}${source}/date=${day}/${runId}-${String(batch).padStart(4, "0")}.jsonl`, body, "application/x-ndjson", timeoutMs);
      },
    };
  },
};
