// Lets tests run the real send code against the in-memory database, with the suite email API replaced by a
// stand-in that records what it was asked to send. Nothing leaves the machine. Import it before the engine.
import assert from "node:assert/strict";
import { register } from "node:module";

import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

// Plain Node can't find next/server without its extension.
register(`data:text/javascript,${encodeURIComponent('export const resolve = (s, c, next) => next(s === "next/server" ? "next/server.js" : s, c);')}`);
Object.assign(process.env, { GEIGER_EMAIL_API_KEY: "test-key", GEIGER_EMAIL_API_URL: "http://email.test", CAMPAIGN_SIGNING_SECRET: "test-secret", CAMPAIGN_PUBLIC_URL: "http://campaign.test" });
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.CAMPAIGN_EMAIL_FROM;

export const PROJECT = "11111111-1111-4111-8111-111111111111";
export const LIST = "22222222-2222-4222-8222-222222222222";
export const HOUR = 3_600_000;
export const iso = (ms) => new Date(ms).toISOString();

export const accept = async () => ({ status: 200, body: { id: crypto.randomUUID(), providerId: crypto.randomUUID() } });
export const slowly = (ms) => async () => {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return accept();
};
export const refuse = (status, error) => async () => ({ status, body: { error } });

export const mail = { sent: [], respond: accept };
export function resetMail() {
  mail.sent = [];
  mail.respond = accept;
}

globalThis.fetch = async (url, options) => {
  assert.equal(String(url), "http://email.test/api/email/send");
  const body = JSON.parse(options.body);
  const answer = await mail.respond(body);
  if (answer.status === 200) mail.sent.push({ ...body, to: [body.to].flat()[0], key: options.headers["Idempotency-Key"] });
  return new Response(JSON.stringify(answer.body), { status: answer.status });
};

export function stamp(extra = {}) {
  const at = iso(Date.now() - HOUR);
  return { project_id: PROJECT, metadata: {}, deleted_at: null, created_at: at, updated_at: at, ...extra };
}

export const people = (count) =>
  Array.from({ length: count }, (_, i) =>
    stamp({ id: `c${i}`, email: `person${i}@example.com`, first_name: `P${i}`, last_name: "", status: "subscribed", tags: [], attributes: {}, timezone: null, lead_score: 0 }),
  );

export const brandKit = () => stamp({ id: "bk", company_address: "1 Main St, London" });

// -> { db, table(name) }
export function memoryDb(tables) {
  const getDb = createMemoryDb(() => tables);
  const db = createMemoryClient({ getDb, user: { id: "u1" }, defaults: (_table, row) => ({ metadata: {}, deleted_at: null, ...row }) });
  return { db, table: (name) => getDb().table(name) };
}
