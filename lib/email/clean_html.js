// Allowlist cleaner for HTML people paste into emails: reads tags the way a browser does and rebuilds only the safe ones.
// Runs on the server and in the builder, so it uses no DOM.

const TAGS = new Set(
  ("a abbr address area article aside b bdi bdo big blockquote br caption center cite code col colgroup dd del details dfn dir div dl dt em figcaption figure font footer " +
    "h1 h2 h3 h4 h5 h6 header hr i img ins kbd li main map mark menu nav ol p picture pre q s samp section small source span strike strong style sub summary sup " +
    "table tbody td tfoot th thead time tr tt u ul var wbr").split(" "),
);
// Dropped together with everything inside them; the first group holds raw text, where tags don't count.
const DROP_WITH_CONTENT = new Set("script iframe noembed noframes noscript xmp plaintext textarea title object applet svg math template select audio video canvas".split(" "));
const URL_ATTRS = new Set(["href", "src", "background", "cite", "longdesc", "usemap", "poster", "data", "lowsrc", "dynsrc"]);
const DROP_ATTRS = new Set(["srcdoc", "action", "formaction", "ping", "manifest", "is", "slot"]);
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":", tab: "\t", newline: "\n", sol: "/", bsol: "\\", nbsp: " ", lpar: "(", rpar: ")" };

const codePoint = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");
const decode = (value) =>
  value
    .replace(/&#x([0-9a-f]+);?/gi, (_, n) => codePoint(parseInt(n, 16)))
    .replace(/&#(\d+);?/g, (_, n) => codePoint(parseInt(n, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m);

// Browsers ignore control characters and spaces inside a scheme, so they go before the check.
function safeAddress(value, attr) {
  const url = decode(value).replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\u2028\u2029\ufeff]/g, "");
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(url)) return attr !== "href";
  const scheme = /^([^/?#{]*?):/.exec(url);
  return !scheme || /^(https?|mailto|tel|sms|cid)$/i.test(scheme[1]);
}

function safeAttribute(name, value) {
  if (!/^[a-z][\w:.-]*$/.test(name) || name.startsWith("on") || DROP_ATTRS.has(name)) return false;
  if (value === null) return true;
  if (URL_ATTRS.has(name) || name.endsWith(":href")) return safeAddress(value, name);
  if (name === "srcset") return decode(value).split(",").every((part) => /^\s*(https?:\/\/|\d)/i.test(part));
  if (name === "style") return !/expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding/i.test(decode(value).replace(/\\|\/\*[\s\S]*?\*\//g, ""));
  return true;
}

// Reads one tag's attributes from `at`; `end` is the index after ">", or -1 when the tag never closes.
function readAttributes(html, at) {
  const attrs = [];
  const seen = new Set();
  let i = at;
  while (i < html.length) {
    if (/[\s/]/.test(html[i])) i += 1;
    else if (html[i] === ">") return { attrs, end: i + 1 };
    else {
      const name = /^=?[^\s/>=]*/.exec(html.slice(i, i + 200))[0] || html[i];
      i += name.length;
      const equals = /^\s*=\s*/.exec(html.slice(i, i + 200));
      let value = null;
      if (equals) {
        i += equals[0].length;
        const quote = html[i] === '"' || html[i] === "'" ? html[i] : null;
        if (quote) {
          const close = html.indexOf(quote, i + 1);
          if (close < 0) return { attrs, end: -1 };
          value = html.slice(i + 1, close);
          i = close + 1;
        } else {
          const start = i;
          while (i < html.length && !/[\s>]/.test(html[i])) i += 1;
          value = html.slice(start, i);
        }
      }
      const key = name.toLowerCase();
      if (!seen.has(key)) attrs.push([key, value]);
      seen.add(key);
    }
  }
  return { attrs, end: -1 };
}

// Where the content of a dropped element ends: after its closing tag, or the end of the text.
function skipElement(html, name, from) {
  if (name === "plaintext") return html.length;
  const nested = new RegExp(`<(/?)${name}(?=[\\s/>])[^>]*>?`, "gi");
  nested.lastIndex = from;
  for (let depth = 1, m = nested.exec(html); m; m = nested.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return nested.lastIndex;
  }
  return html.length;
}

// `styles: false` also drops <style>, for places where the result shares a page with the app.
export function cleanHtml(input, { styles = true } = {}) {
  const html = String(input ?? "").replace(/\u0000/g, "");
  let out = "";
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) return out + html.slice(i);
    out += html.slice(i, lt);
    const rest = html.slice(lt, lt + 80);
    if (rest.startsWith("<!--")) {
      const close = /^<!--(?:-?>)/.test(rest) ? null : /--!?>/g;
      if (close) close.lastIndex = lt + 4;
      const m = close?.exec(html);
      const comment = m ? html.slice(lt, m.index + m[0].length) : "";
      // Outlook's conditional comments carry layout; every other comment goes.
      if (/^<!--(\[if [^\]<>]*\]>|<!\[endif\])/i.test(comment) && comment.endsWith("-->")) out += comment;
      i = m ? lt + comment.length : close ? html.length : html.indexOf(">", lt) + 1;
      continue;
    }
    const tag = /^<(\/?)([a-z][^\s/>]*)/i.exec(html.slice(lt, lt + 200));
    if (!tag) {
      // "<3" is text; "<!…>", "<?…>" and "</…>" are declarations browsers skip.
      const bogus = /^<[!?/]/.test(rest);
      const end = bogus ? html.indexOf(">", lt) : lt;
      if (!bogus) out += "&lt;";
      i = end < 0 ? html.length : end + 1;
      continue;
    }
    const name = tag[2].toLowerCase();
    const { attrs, end } = readAttributes(html, lt + tag[0].length);
    if (end < 0) return out;
    i = end;
    const closing = Boolean(tag[1]);
    if (DROP_WITH_CONTENT.has(name) || (name === "style" && !styles)) {
      if (!closing) i = skipElement(html, name, end);
      continue;
    }
    if (!TAGS.has(name)) continue;
    if (closing) {
      out += `</${name}>`;
      continue;
    }
    const kept = attrs.filter(([key, value]) => safeAttribute(key, value));
    out += `<${name}${kept.map(([key, value]) => (value === null ? ` ${key}` : ` ${key}="${value.replace(/"/g, "&quot;")}"`)).join("")}>`;
    if (name === "style") {
      const close = /<\/style[\s/>]/gi;
      close.lastIndex = end;
      const m = close.exec(html);
      if (!m) return `${out}</style>`;
      out += html.slice(end, m.index);
      i = m.index;
    }
  }
  return out;
}
