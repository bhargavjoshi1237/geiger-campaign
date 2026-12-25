// Contact import consent and CSV exports. Run from the app root:
//   node --import ./lib/playground/__tests__/register.mjs --test lib/audience/__tests__/import_export.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseCsv, toCsv } from "@/lib/audience/csv";
import { importContacts } from "@/lib/audience/import";
import { createMemoryClient, createMemoryDb } from "@/lib/playground/memory_client";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const at = (day) => `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`;
const contact = (id, status = "subscribed") => ({ id, project_id: PROJECT, email: `${id}@example.com`, phone: null, status, tags: [], attributes: {}, metadata: {}, deleted_at: null });
const consent = (contactId, channel, status, day) => ({ id: `${contactId}-${channel}-${day}`, project_id: PROJECT, contact_id: contactId, channel, status, captured_at: at(day), deleted_at: null });

test("an import doesn't opt anyone back in who opted out", async () => {
  const tables = {
    contacts: [contact("left"), contact("returned"), contact("known"), contact("gone", "unsubscribed")],
    contact_consents: [
      consent("left", "sms", "opted_in", 1),
      consent("left", "sms", "opted_out", 2),
      consent("returned", "sms", "opted_out", 1),
      consent("returned", "sms", "opted_in", 2),
    ],
    tags: [],
  };
  const getDb = createMemoryDb(() => tables);
  const db = createMemoryClient({ getDb, user: { id: "u1" }, defaults: (_table, row) => ({ metadata: {}, deleted_at: null, ...row }) });
  const rows = ["left", "returned", "known", "gone", "new"].map((n) => ({ email: `${n}@example.com` }));
  const result = await importContacts(db, PROJECT, rows, { updateExisting: true, consent: { channels: ["sms", "whatsapp"] } });

  const written = getDb().table("contact_consents").filter((c) => c.proof?.method === "import");
  const who = (channel) => written.filter((c) => c.channel === channel).map((c) => getDb().table("contacts").find((p) => p.id === c.contact_id).email.split("@")[0]).sort();
  assert.deepEqual(who("sms"), ["known", "new", "returned"]);
  assert.deepEqual(who("whatsapp"), ["known", "left", "new", "returned"]);
  assert.deepEqual([result.created, result.updated, result.consents, result.optedOut], [1, 4, 7, 1]);
});

test("exports can't carry a formula, and come back unchanged when imported", () => {
  const row = ['=HYPERLINK("https://evil.example","Prize")', "+1 (415) 555-0100", "-Bob", "@example.com", "plain", -5];
  const text = toCsv([["a", "b", "c", "d", "e", "f"], row]);
  assert.equal(text.split("\r\n")[1], "\"'=HYPERLINK(\"\"https://evil.example\"\",\"\"Prize\"\")\",+1 (415) 555-0100,'-Bob,'@example.com,plain,-5");
  assert.deepEqual(parseCsv(text).rows[0], row.map(String));
});
