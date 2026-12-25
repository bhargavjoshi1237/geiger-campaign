import https from "node:https";
import dns from "node:dns";
import { BlockList, isIP } from "node:net";

// Outgoing HTTPS for hosts a customer types in (server-only). The address is checked at connect time, inside
// the socket's own DNS lookup, so a name that resolves to an internal address is refused and can't be swapped
// for one after the check. Redirects are never followed.

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = 20_000_000;

const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) {
  BLOCKED.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23], ["2001:db8::", 32],
  ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
]) {
  BLOCKED.addSubnet(net, prefix, "ipv6");
}

export class HostError extends Error {
  constructor(message) {
    super(message);
    this.name = "HostError";
    this.code = "HOST_NOT_ALLOWED";
  }
}

export function isPrivateAddress(address) {
  const ip = String(address || "").replace(/^\[|\]$/g, "").split("%")[0];
  const family = isIP(ip);
  if (family === 0) return true;
  return BLOCKED.check(ip, family === 6 ? "ipv6" : "ipv4");
}

const INTERNAL_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home", ".corp", ".home.arpa"];

// A message when the host name itself can't be allowed, or null. Resolved addresses are checked on connect.
export function hostError(hostname) {
  const h = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return "Enter a host name.";
  if (isIP(h)) return isPrivateAddress(h) ? "Private and internal addresses can't be used here." : null;
  if (h === "localhost" || INTERNAL_SUFFIXES.some((s) => h.endsWith(s))) return "Private and internal addresses can't be used here.";
  if (!/^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}$/.test(h)) return "That doesn't look like a public host name.";
  // "0x7f.1" or "2130706433" style names are read as addresses by some resolvers.
  if (/^[0-9.]+$/.test(h) || /(^|\.)0x[0-9a-f]+$/.test(h)) return "That doesn't look like a public host name.";
  return null;
}

// A message when the URL may not be called, or null.
export function requestUrlError(value) {
  let url;
  try {
    url = value instanceof URL ? value : new URL(String(value || "").trim());
  } catch {
    return "Enter a full address, like https://example.com.";
  }
  if (url.protocol !== "https:") return "The address must start with https://.";
  if (url.username || url.password) return "Don't put a user name or password in the address.";
  return hostError(url.hostname);
}

// dns.lookup replacement for https.request: every resolved address must be public.
export function guardedLookup(hostname, options, callback, resolve = dns.lookup) {
  const opts = typeof options === "object" && options ? options : { family: options };
  resolve(hostname, { ...opts, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const list = Array.isArray(addresses) ? addresses : [];
    if (!list.length) return callback(new HostError("That host name has no address."));
    if (list.some((a) => isPrivateAddress(a.address))) return callback(new HostError("That host points at a private or internal address."));
    if (opts.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

// { status, headers, text, json } for any HTTP answer; throws HostError, or an Error with a plain message.
// An answer over maxBytes is an error, or with cut: true is read up to there.
export function safeRequest(target, { method = "GET", headers = {}, body = null, timeoutMs = DEFAULT_TIMEOUT_MS, maxBytes = DEFAULT_MAX_BYTES, cut = false } = {}) {
  const url = target instanceof URL ? target : new URL(String(target));
  const problem = requestUrlError(url);
  if (problem) return Promise.reject(new HostError(problem));

  const payload = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const req = https.request(
      url,
      {
        method,
        agent: false,
        lookup: guardedLookup,
        headers: { "User-Agent": "GeigerCampaign/1.0", Accept: "application/json", ...headers, ...(payload ? { "Content-Length": payload.length } : {}) },
      },
      (res) => {
        const chunks = [];
        let size = 0;
        const answer = () => {
          const text = Buffer.concat(chunks).toString("utf8");
          finish(resolve, {
            status: res.statusCode,
            ok: res.statusCode >= 200 && res.statusCode < 300,
            headers: res.headers,
            text,
            json() {
              try {
                return JSON.parse(text);
              } catch {
                return null;
              }
            },
          });
        };
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > maxBytes) {
            if (cut) answer();
            else finish(reject, new Error("The answer was too large."));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", answer);
        res.on("error", (error) => finish(reject, error));
      },
    );
    const timer = setTimeout(() => {
      const error = new Error(`No answer within ${Math.round(timeoutMs / 1000)} seconds.`);
      error.code = "TIMEOUT";
      finish(reject, error);
      req.destroy();
    }, Math.max(1_000, timeoutMs));
    req.on("error", (error) => finish(reject, error));
    if (payload) req.write(payload);
    req.end();
  });
}

// A failed request in words a customer can act on.
export function describeNetworkError(error) {
  if (error instanceof HostError || error?.code === "HOST_NOT_ALLOWED") return error.message;
  const code = error?.code || "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "That host name couldn't be found.";
  if (code === "ECONNREFUSED") return "The server refused the connection.";
  if (code === "ECONNRESET" || code === "EPIPE") return "The connection was dropped.";
  if (code === "TIMEOUT" || code === "ETIMEDOUT") return error.message || "The server took too long to answer.";
  if (/CERT|SSL|TLS|SELF_SIGNED/i.test(code)) return "The server's security certificate isn't valid.";
  return error?.message || "The request failed.";
}
