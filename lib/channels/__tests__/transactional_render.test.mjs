import assert from "node:assert/strict";
import { test } from "node:test";

import { blocksToHtml, detectVariables, renderTransactional } from "@/lib/channels/transactional_render";
import { markupValue } from "@/lib/email/merge_tags";

const block = (type, props, extra = {}) => ({ id: `${type}-${Math.random()}`, type, props, ...extra });
const DESIGN = {
  blocks: [
    block("heading", { text: "{{first_name|there}}, your order" }),
    block("text", { text: 'Hi {{ first_name | "friend" }}, open [your order]({{order.url}}) or [track it](https://track.example.com/{{order_id}}).\n\n© {{current_year}}' }),
    block("button", { label: "View order {{order_id}}", href: "{{order.url}}" }),
    block("html", { html: '<a href="{{order.url}}">Plain link</a>' }),
  ],
  settings: {},
};
const DATA = { first_name: "Ava & Co", order_id: "48213", order: { url: "https://shop.example.com/o/48213?a=1&b=2" } };

test("a design converted to HTML keeps every merge tag", () => {
  const { html, conditional } = blocksToHtml(DESIGN);
  assert.deepEqual(detectVariables(html).sort(), ["first_name", "order.url", "order_id"]);
  assert.match(html, /\{\{first_name\|there\}\}, your order/);
  assert.match(html, /href="\{\{order\.url\}\}"/);
  assert.match(html, /https:\/\/track\.example\.com\/\{\{order_id\}\}/);
  assert.match(html, /\{\{current_year\}\}/);
  assert.doesNotMatch(html, /gxtag|gxurl/);
  assert.equal(conditional, 0);
});

test("the converted template sends what the design sent", () => {
  const { html } = blocksToHtml(DESIGN);
  const before = renderTransactional({ format: "blocks", content: DESIGN, subject: "Order {{order_id}}" }, DATA);
  const after = renderTransactional({ format: "html", html, subject: "Order {{order_id}}" }, DATA);
  assert.equal(after.html, before.html);
  assert.equal(after.subject, "Order 48213");
});

test("fallbacks still work after converting", () => {
  const { html } = blocksToHtml(DESIGN);
  const sent = renderTransactional({ format: "html", html }, { order: {} }).html;
  assert.match(sent, /there, your order/);
  assert.match(sent, /Hi friend,/);
});

test("the preheader isn't baked in, so it shows once", () => {
  const { html } = blocksToHtml(DESIGN);
  const sent = renderTransactional({ format: "html", html, preheader: "Order {{order_id}} is on its way" }, DATA).html;
  assert.equal(sent.split("Order 48213 is on its way").length, 2);
});

test("blocks with a display rule are kept and counted", () => {
  const rule = { field: "country", operator: "equals", value: "FR" };
  const { html, conditional } = blocksToHtml({ blocks: [block("text", { text: "Only for France" }, { visibleIf: rule })] });
  assert.match(html, /Only for France/);
  assert.equal(conditional, 1);
});

test("system email shows no unsubscribe link that goes nowhere", () => {
  const plain = renderTransactional({ format: "blocks", content: DESIGN }, DATA);
  assert.doesNotMatch(plain.html, /Unsubscribe/);
  assert.doesNotMatch(plain.text, /Unsubscribe/);
  const linked = renderTransactional({ format: "blocks", content: DESIGN }, { ...DATA, unsubscribe_url: "https://example.com/u" });
  assert.match(linked.html, /href="https:\/\/example\.com\/u"[^>]*>Unsubscribe/);
});

test("coupons, product blocks, objects and catalog items aren't asked of the caller", () => {
  const text = "{{coupon.SPRING-20}} {{products.best_sellers_1a2b3c4d}} {{objects.booking.0.seat}} {{catalogs.menu.SKU-12.price}} {{coupon.code}} {{products.0.name}} {{order_id}}";
  assert.deepEqual(detectVariables(text), ["coupon.code", "products.0.name", "order_id"]);
});

test("a product block keeps its markup in an HTML template, its text in the subject, and values stay escaped", () => {
  const products = { best_1a2b3c4d: markupValue('<table class="grid"></table>', "Mug, €12") };
  const sent = renderTransactional({ format: "html", subject: "{{products.best_1a2b3c4d}}", html: "<p>{{name}}</p>{{products.best_1a2b3c4d}}" }, { name: "<i>", products });
  assert.equal(sent.html, '<p>&lt;i&gt;</p><table class="grid"></table>');
  assert.equal(sent.subject, "Mug, €12");
});

test("values are escaped in an HTML template, and dates are filled in", () => {
  const { html } = renderTransactional({ format: "html", html: "<p>{{name}} {{current_year}}</p>" }, { name: "<b>x</b>" });
  assert.equal(html, `<p>&lt;b&gt;x&lt;/b&gt; ${new Date().getUTCFullYear()}</p>`);
});
