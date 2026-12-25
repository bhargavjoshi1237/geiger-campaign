// Moderation only touches comments: other ids the account's token could change never reach an API path.
import assert from "node:assert/strict";
import { test } from "node:test";

import { isCommentId, performCommentAction } from "@/lib/social/comment_actions";

const PAGE = { channel: "messenger", external_id: "900", config: { pageId: "900" } };

test("comment ids are told apart from posts, pages and paths", () => {
  assert.ok(isCommentId("facebook", "555_777", PAGE));
  for (const id of ["900_555", "900", "555", "me/feed", "555_777/likes", "555_777?x=1", "../555_777", "", null]) assert.equal(isCommentId("facebook", id, PAGE), false, String(id));
  assert.ok(isCommentId("instagram", "17900000000000000", {}));
  for (const id of ["1790/replies", "me", "1_2"]) assert.equal(isCommentId("instagram", id, {}), false, id);
  assert.ok(isCommentId("telegram", "-100200:15", {}));
  assert.ok(isCommentId("telegram", "15", {}));
  assert.equal(isCommentId("telegram", "@channel:15", {}), false);
});

test("deleting a page post through a comment is refused before any request", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return Response.json({ success: true });
  };
  const remove = (commentId) => performCommentAction({ connection: PAGE, secrets: { pageAccessToken: "t" }, action: "delete", commentId });
  assert.equal((await remove("900_555")).ok, false);
  assert.equal(calls, 0);
  assert.equal((await remove("555_777")).ok, true);
  assert.equal(calls, 1);
});
