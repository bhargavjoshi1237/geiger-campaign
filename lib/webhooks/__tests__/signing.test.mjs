// The sample code on the Signing Secret section must accept what we send. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/webhooks/__tests__/signing.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { signatureHeader, verifySignature } from "../signing.js";

const docs = readFileSync(new URL("../../../components/internal/screens/integrations/shared/signature_docs.jsx", import.meta.url), "utf8");
const sample = docs.match(/const NODE = `([\s\S]*?)`;\r?\n/)[1].replace(/\\([`$])/g, "$1");
const { verifyGeigerSignature } = await import(`data:text/javascript,${encodeURIComponent(sample)}`);

const body = JSON.stringify({ type: "contact.created", data: { name: "Zoë" } });
const accepts = (header, secret, text = body) => {
  assert.equal(verifyGeigerSignature(text, header, secret), verifySignature(header, text, secret));
  return verifyGeigerSignature(text, header, secret);
};

test("the sample code accepts our signature and refuses a changed body or another secret", () => {
  const header = signatureHeader("whsec_new", body);
  assert.ok(accepts(header, "whsec_new"));
  assert.ok(!accepts(header, "whsec_other"));
  assert.ok(!accepts(header, "whsec_new", `${body} `));
});

test("while a secret is being replaced, both the old and the new one are accepted", () => {
  const header = signatureHeader(["whsec_new", "whsec_old"], body);
  assert.ok(accepts(header, "whsec_new"));
  assert.ok(accepts(header, "whsec_old"));
});

test("an old request is refused", () => {
  assert.ok(!accepts(signatureHeader("whsec_new", body, Math.floor(Date.now() / 1000) - 600), "whsec_new"));
});
