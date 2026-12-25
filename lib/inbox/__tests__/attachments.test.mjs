import assert from "node:assert/strict";
import { test } from "node:test";

import { attachmentKind, canAttach, isInlineType, lineTakesMedia, normalizeAttachment, smsLine } from "@/lib/inbox/attachments";
import { mediaKind } from "@/lib/channels/whatsapp_cloud";
import { websiteHost } from "@/lib/supabase/chat_widgets";

test("each channel's stored file becomes one shape", () => {
  const whatsapp = normalizeAttachment({ type: "image", mimeType: "image/jpeg", mediaId: "123" });
  assert.deepEqual([whatsapp.kind, whatsapp.name, whatsapp.private, whatsapp.openable], ["image", "Photo", true, true]);
  const email = normalizeAttachment({ name: "invoice.pdf", type: "application/pdf", size: 10, path: "campaign/p/inbox/received/x" });
  assert.deepEqual([email.kind, email.name, email.size, email.private], ["file", "invoice.pdf", 10, true]);
  const twilio = normalizeAttachment({ type: "image/png", url: "https://api.twilio.com/2010-04-01/Media/ME1" });
  assert.equal(twilio.private, true);
  const lost = normalizeAttachment({ filename: "old.pdf", contentType: "application/pdf" });
  assert.equal(lost.openable, false);
  assert.equal(normalizeAttachment({ url: "javascript:alert(1)" }).openable, false);
});

test("files that could run in the browser are never shown in place", () => {
  assert.equal(isInlineType("image/png"), true);
  assert.equal(isInlineType("application/pdf; name=x"), true);
  for (const type of ["text/html", "image/svg+xml", "application/xhtml+xml", ""]) assert.equal(isInlineType(type), false);
});

test("the attach button follows what the channel can carry", () => {
  assert.equal(canAttach("whatsapp"), true);
  assert.equal(canAttach("tiktok"), false);
  const numbers = [{ number: "+1", capabilities: ["sms"] }, { number: "+2", capabilities: ["sms", "mms"] }];
  const connection = { config: { numbers }, settings: { defaultSender: "+1" } };
  assert.equal(lineTakesMedia(smsLine(connection, "+2")), true);
  assert.equal(lineTakesMedia(smsLine(connection, "+9")), false);
  assert.equal(smsLine({ config: {} }, "+1"), null);
});

test("an uploaded file is sent as the kind the platform expects", () => {
  assert.equal(attachmentKind("image/png"), "image");
  assert.equal(attachmentKind("voice"), "audio");
  assert.equal(attachmentKind("application/zip"), "file");
  assert.equal(mediaKind("application/pdf"), "document");
});

test("an allowed website is stored as its host name, and a typo is kept so the form can point at it", () => {
  assert.equal(websiteHost("https://www.Example.com:8080/shop?x=1"), "www.example.com");
  assert.equal(websiteHost("shop.example.com"), "shop.example.com");
  assert.equal(websiteHost(" "), "");
  assert.equal(websiteHost("not a site"), "not a site");
});
