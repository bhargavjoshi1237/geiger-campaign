import assert from "node:assert/strict";
import test from "node:test";
import { cleanHtml } from "../clean_html.js";

const ATTACKS = [
  "<img src=x onerror=alert(1)>",
  '<img src="x"onerror=alert(1)>',
  "<img/onerror=alert(1)/src=x>",
  "<img src='x'\nONERROR = 'alert(1)'>",
  "<svg/onload=alert(1)>",
  "<svg><style><img src=x onerror=alert(1)></style></svg>",
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
  "<scr<script>ipt>alert(1)</script>",
  "<script>alert(1)",
  "<script src=//evil.example></script >",
  "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\">",
  "<textarea><img title=\"</textarea><img src=x onerror=alert(1)>\"></textarea>",
  "<style><img title=\"</style><img src=x onerror=alert(1)>\"></style>",
  "<!--><img src=x onerror=alert(1)>-->",
  "<!--[if mso]> --!><img src=x onerror=alert(1)>-->",
  '<a href="jav&#97;script:alert(1)">x</a>',
  '<a href="jav&Tab;ascript&colon;alert(1)">x</a>',
  '<a href=" \u0001javascript:alert(1)">x</a>',
  "<a href=javascript:alert(1)>x</a>",
  '<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>',
  "<iframe srcdoc='<script>alert(1)</script>'></iframe>",
  "<form action=javascript:alert(1)><button formaction=javascript:alert(1)>x</button></form>",
  "<base href=//evil.example><meta http-equiv=refresh content='0;url=javascript:alert(1)'>",
  "<details open ontoggle=alert(1)>",
  '<div style="background:url(javascript:alert(1))">x</div>',
  "<img src=x onerror=alert(1)",
  "<x/onclick=alert(1)>hi</x>",
];

// Tags the way a browser would read the cleaned text, so harmless leftovers in plain text don't count.
const tagsIn = (html) => [...html.matchAll(/<[a-z](?:"[^"]*"|[^>"])*>/gi)].map((m) => m[0]);

test("attack strings lose their code", () => {
  for (const attack of ATTACKS) {
    const clean = cleanHtml(attack);
    for (const tag of tagsIn(clean.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ""))) {
      assert.doesNotMatch(tag, /[\s"'/]on\w+\s*=|javascript|srcdoc|formaction|data:text/i, `${attack} -> ${clean}`);
      assert.doesNotMatch(tag, /^<(script|iframe|svg|math|form|base|meta|object|embed|noscript|textarea)/i, `${attack} -> ${clean}`);
    }
    assert.equal(cleanHtml(clean), clean, `cleaning twice changes ${attack}`);
  }
});

test("normal email markup stays", () => {
  const keep = [
    '<table role="presentation" width="100%" cellpadding="0"><tr><td align="center" bgcolor="#ffffff" style="padding:8px;color:#111">Hi &amp; bye</td></tr></table>',
    '<a href="https://example.com/a?b=1&amp;c=2" target="_blank">Shop</a>',
    '<a href="mailto:hi@example.com">Mail</a><a href="tel:+351210000000">Call</a><a href="#top">Top</a>',
    '<a href="{{unsubscribe_url}}">Unsubscribe</a><a href="{{custom.url|https://example.com}}">Go</a>',
    '<img src="https://example.com/a.png" alt="A" width="200"><img src="data:image/png;base64,AAAA">',
    "<style>@media (max-width:600px){.a>td{width:100%!important}}</style>",
    "<!--[if mso]><table><tr><td><![endif]--><p>Hi</p><!--[if mso]></td></tr></table><![endif]-->",
    "<h2>Sale</h2><ul><li>One</li></ul><br><hr>",
  ];
  for (const html of keep) assert.equal(cleanHtml(html), html);
  assert.equal(cleanHtml("I <3 you & 5 < 6"), "I &lt;3 you & 5 &lt; 6");
  assert.equal(cleanHtml("<html><body><custom>Text</custom></body></html>"), "Text");
  assert.equal(cleanHtml("<style>p{color:red}</style><p>Hi</p>", { styles: false }), "<p>Hi</p>");
  assert.equal(cleanHtml(null), "");
});

test("long unclosed input stays fast", () => {
  const start = Date.now();
  for (const piece of ["<a ", "<!--", "<svg>", "<style>", "<p x=", "<"]) cleanHtml(piece.repeat(20000));
  assert.ok(Date.now() - start < 4000, `took ${Date.now() - start} ms`);
});
