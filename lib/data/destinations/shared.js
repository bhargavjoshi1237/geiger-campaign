import { createPrivateKey, createSign } from "node:crypto";

// Pieces every warehouse destination uses (server-only). A DestinationError's message is shown to the customer.
export class DestinationError extends Error {
  constructor(message) {
    super(message);
    this.name = "DestinationError";
  }
}

export const text = (value, max = 255) => String(value ?? "").trim().slice(0, max);

export function required(value, message, max) {
  const out = text(value, max);
  if (!out) throw new DestinationError(message);
  return out;
}

// A private key from what the customer pasted: PEM text, also with its line breaks written as "\n".
export function readPrivateKey(value) {
  const pem = String(value || "").trim().replace(/\\n/g, "\n");
  if (/ENCRYPTED/.test(pem)) throw new DestinationError("That private key has a passphrase. Use a key without one.");
  try {
    const key = createPrivateKey(pem);
    if (key.asymmetricKeyType !== "rsa") throw new Error("not rsa");
    return { key, pem };
  } catch {
    throw new DestinationError("That isn't a usable private key. Paste the whole text, including the BEGIN and END lines.");
  }
}

const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

export function signJwt(claims, privateKey, header = {}) {
  const body = `${part({ alg: "RS256", typ: "JWT", ...header })}.${part(claims)}`;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(privateKey, "base64url")}`;
}

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
