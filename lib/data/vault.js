import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

// Encrypts credentials customers type in (store API keys, warehouse keys) before they are stored
// (server-only). AES-256-GCM with a key derived from CAMPAIGN_SIGNING_SECRET. `context` names the row the
// value belongs to and is authenticated, so a sealed value copied to another row can't be opened there.
// Changing CAMPAIGN_SIGNING_SECRET makes stored credentials unreadable: customers enter them again.

const PREFIX = "gcv1";

function key(secret = process.env.CAMPAIGN_SIGNING_SECRET) {
  if (!secret) throw new Error("CAMPAIGN_SIGNING_SECRET is not configured.");
  return Buffer.from(hkdfSync("sha256", secret, "geiger-campaign", "stored-credentials-v1", 32));
}

export const canSeal = () => Boolean(process.env.CAMPAIGN_SIGNING_SECRET);

export function seal(value, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(String(context)));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return [PREFIX, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

// The sealed value, or null when it is missing, was changed, belongs elsewhere or the key has changed.
export function unseal(text, context) {
  const [prefix, iv, tag, body] = String(text || "").split(".");
  if (prefix !== PREFIX || !iv || !tag || !body) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(String(context)));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8"));
  } catch {
    return null;
  }
}
