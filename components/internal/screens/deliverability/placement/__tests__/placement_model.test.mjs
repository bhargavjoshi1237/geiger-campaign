import test from "node:test";
import assert from "node:assert/strict";

import { htmlToMessage, parseSeeds, recordPlacement, summaryOf, testProblem, textToHtml } from "../placement_model.js";

test("mailboxes are read from pasted text", () => {
  assert.deepEqual(parseSeeds("a@gmail.com, b@outlook.com\na@gmail.com").seeds, [
    { email: "a@gmail.com", provider: "Gmail" },
    { email: "b@outlook.com", provider: "Outlook" },
  ]);
  assert.match(parseSeeds("a@gmail.com nope").problem, /nope/);
  assert.match(parseSeeds("").problem, /at least one/);
  assert.match(parseSeeds(Array.from({ length: 26 }, (_, i) => `a${i}@gmail.com`).join(" ")).problem, /25/);
});

test("a typed message survives the trip to HTML and back", () => {
  const text = "Hi <there> & all,\nline two\n\nBye";
  assert.equal(htmlToMessage(textToHtml(text)), text);
  assert.ok(!textToHtml("<script>x</script>").includes("<script>"));
  assert.equal(textToHtml("  "), "");
});

test("a test is done once every copy that went out is recorded", () => {
  const results = [
    { email: "a@gmail.com", placement: "pending", deliveryStatus: "sent" },
    { email: "b@outlook.com", placement: "pending", deliveryStatus: "sent" },
    { email: "c@x.com", placement: "pending", deliveryStatus: "failed" },
  ];
  const first = recordPlacement({ results }, "a@gmail.com", "inbox");
  assert.equal(first.status, "awaiting_results");
  assert.equal(first.completedAt, null);
  const second = recordPlacement({ results: first.results }, "b@outlook.com", "spam");
  assert.equal(second.status, "completed");
  assert.ok(second.completedAt);
  const summary = summaryOf(second);
  assert.equal(summary.total, 2);
  assert.equal(summary.inboxRate, 50);
  assert.equal(recordPlacement({ results: second.results }, "b@outlook.com", "pending").status, "awaiting_results");
});

test("a test needs content and mailboxes", () => {
  const base = { name: "x", contentSource: "custom", campaignId: null, subject: "Hi", message: "Hello", seedText: "a@gmail.com" };
  assert.equal(testProblem(base), null);
  assert.match(testProblem({ ...base, message: "" }), /message/);
  assert.match(testProblem({ ...base, contentSource: "campaign" }), /campaign/);
});
