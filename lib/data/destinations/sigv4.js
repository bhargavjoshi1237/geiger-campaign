import { createHash, createHmac } from "node:crypto";

// AWS Signature Version 4 for S3 (server-only, pure). S3 encodes the path once and never normalises it.

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const hmac = (key, value) => createHmac("sha256", key).update(value).digest();

// RFC 3986, as AWS asks for: everything but letters, digits and -._~ is escaped.
export const awsEncode = (value) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
export const awsPath = (key) => `/${String(key).split("/").map(awsEncode).join("/")}`;

// The headers to send, with Authorization added. `headers` are signed too; `path` is already encoded.
export function signS3Request({ method, host, path, query = "", headers = {}, body = "", region, accessKeyId, secretAccessKey, now = new Date() }) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const day = stamp.slice(0, 8);
  const payloadHash = sha256(body);
  const all = { ...headers, host, "x-amz-content-sha256": payloadHash, "x-amz-date": stamp };
  const names = Object.keys(all).map((k) => k.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, " ")]));

  const canonical = [method, path, query, ...names.map((n) => `${n}:${lower[n]}`), "", names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n");
  const key = ["s3", "aws4_request"].reduce((k, step) => hmac(k, step), hmac(hmac(`AWS4${secretAccessKey}`, day), region));
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return { ...all, Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}
