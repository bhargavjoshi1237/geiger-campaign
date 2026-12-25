/*! Geiger Campaign embed v1 — forms, popups, surveys, live chat and in-app messages for any website. No dependencies.
 *
 *   Inline form:  <div data-geiger-form="FORM_ID"></div>
 *                 <script src="https://YOUR-DEPLOYMENT/embed/v1.js" async></script>
 *   Popup:        <script src="https://YOUR-DEPLOYMENT/embed/v1.js" data-geiger-popup="POPUP_ID" async></script>
 *   Survey:       <div data-geiger-survey="SURVEY_ID"></div> and the script above
 *                 Add data-geiger-contact="CONTACT_TOKEN" to save the answers under that contact.
 *   Live chat:    <script src="https://YOUR-DEPLOYMENT/embed/v1.js" data-geiger-chat="WIDGET_ID" async></script>
 *   In-app:       <script src="https://YOUR-DEPLOYMENT/embed/v1.js" data-geiger-key="PUBLIC_KEY"
 *                         data-geiger-user="USER_EMAIL" data-geiger-hash="USER_HASH" async></script>
 *                 Optional bell with the user's messages: <div data-geiger-inbox></div>
 *   Manual:       GeigerCampaign.renderForm(element, "FORM_ID"); GeigerCampaign.showPopup("POPUP_ID");
 *                 GeigerCampaign.renderSurvey(element, "SURVEY_ID"); GeigerCampaign.openChat(); GeigerCampaign.closeChat();
 *                 GeigerCampaign.identify({ user: "USER_EMAIL", hash: "USER_HASH" }); GeigerCampaign.logout();
 *   The window gets a "geiger:ready" event once these functions exist.
 */
(function () {
  "use strict";

  var script = document.currentScript;
  if (!script) {
    var found = document.querySelectorAll('script[src*="/embed/v1.js"]');
    script = found[found.length - 1];
  }
  if (!script) return;
  var BASE = script.src.replace(/\/embed\/v1\.js(\?.*)?$/, "");

  if (window.GeigerCampaign && window.GeigerCampaign.__v1) {
    window.GeigerCampaign.__boot(script);
    return;
  }

  var CSS =
    ".gcw{font:inherit;color:inherit;box-sizing:border-box;line-height:1.5}" +
    ".gcw *,.gcw *::before,.gcw *::after{box-sizing:border-box}" +
    ".gcw-form{display:flex;flex-direction:column;gap:14px;position:relative}" +
    ".gcw-field{display:flex;flex-direction:column;gap:6px}" +
    ".gcw-label{font-size:14px;font-weight:500}" +
    ".gcw-opt{font-weight:400;opacity:.6}" +
    ".gcw-input{font:inherit;font-size:15px;width:100%;padding:9px 12px;border:1px solid rgba(127,127,127,.35);border-radius:6px;background:transparent;color:inherit}" +
    ".gcw-input:focus{outline:2px solid var(--gcw-primary);outline-offset:1px}" +
    ".gcw-check{display:flex;gap:10px;align-items:flex-start;font-size:14px}" +
    ".gcw-check input{margin-top:3px;width:16px;height:16px;accent-color:var(--gcw-primary)}" +
    ".gcw-help{font-size:12px;opacity:.7}" +
    ".gcw-err{font-size:12px;color:#c62828}" +
    ".gcw-note{font-size:12px;opacity:.7}" +
    ".gcw-btn{font:inherit;font-size:15px;font-weight:600;padding:10px 18px;border:0;border-radius:6px;cursor:pointer;background:var(--gcw-primary);color:var(--gcw-on-primary);align-self:flex-start}" +
    ".gcw-btn[disabled]{opacity:.6;cursor:default}" +
    ".gcw-ok{padding:14px 16px;border:1px solid rgba(127,127,127,.3);border-radius:8px;font-size:14px}" +
    ".gcw-hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}" +
    ".gcw-overlay{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:16px}" +
    ".gcw-card{position:relative;background:var(--gcw-bg);color:var(--gcw-text);border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.25);width:100%;max-width:440px;max-height:calc(100vh - 32px);overflow:auto;padding:24px}" +
    ".gcw-slide{position:fixed;bottom:16px;z-index:2147483646;width:calc(100% - 32px);max-width:380px}" +
    ".gcw-slide.gcw-right{right:16px}.gcw-slide.gcw-left{left:16px}" +
    ".gcw-banner{position:fixed;left:0;right:0;z-index:2147483646;background:var(--gcw-bg);color:var(--gcw-text);box-shadow:0 4px 24px rgba(0,0,0,.18);padding:16px}" +
    ".gcw-banner.gcw-top{top:0}.gcw-banner.gcw-bottom{bottom:0}" +
    ".gcw-banner-inner{max-width:960px;margin:0 auto;display:flex;flex-wrap:wrap;gap:12px 24px;align-items:center}" +
    ".gcw-banner .gcw-copy{flex:1 1 260px}.gcw-banner .gcw-form{flex:1 1 320px}" +
    ".gcw-title{font-size:20px;font-weight:600;margin:0 0 6px}" +
    ".gcw-body{font-size:14px;opacity:.8;margin:0 0 16px}" +
    ".gcw-banner .gcw-title{font-size:16px;margin:0 0 2px}.gcw-banner .gcw-body{margin:0}" +
    ".gcw-img{display:block;width:100%;border-radius:8px;margin:0 0 16px}" +
    ".gcw-x{position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;border-radius:6px;background:transparent;color:inherit;font-size:20px;line-height:1;cursor:pointer;opacity:.7}" +
    ".gcw-x:hover{opacity:1}.gcw-banner .gcw-x{top:50%;transform:translateY(-50%)}" +
    "@media (max-width:767px){.gcw-banner{max-height:100%;overflow:auto}.gcw-banner .gcw-x{top:8px;transform:none}}";

  function injectStyles() {
    if (document.getElementById("gcw-styles")) return;
    var style = document.createElement("style");
    style.id = "gcw-styles";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var key in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, key) || attrs[key] == null) continue;
        if (key === "text") node.textContent = attrs[key];
        else if (key === "className") node.className = attrs[key];
        else node.setAttribute(key, attrs[key]);
      }
    }
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function request(path, options) {
    return fetch(BASE + path, options).then(function (res) {
      if (res.status === 204) return { ok: res.ok, status: res.status, body: {} };
      return res
        .json()
        .catch(function () {
          return {};
        })
        .then(function (body) {
          return { ok: res.ok, status: res.status, body: body };
        });
    });
  }

  function post(path, body) {
    return request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), keepalive: true });
  }

  function pageUtm() {
    var params = new URLSearchParams(window.location.search);
    var out = {};
    ["source", "medium", "campaign", "term", "content"].forEach(function (key) {
      var v = params.get("utm_" + key);
      if (v) out[key] = v;
    });
    return out;
  }

  function hiddenValue(field) {
    if (field.param === "static") return field.defaultValue || "";
    if (field.param === "referrer") return document.referrer || "";
    if (field.param === "page_url") return window.location.href;
    if (field.param && field.param.indexOf("utm_") === 0) return new URLSearchParams(window.location.search).get(field.param) || "";
    return "";
  }

  function readable(hex) {
    var v = String(hex || "").replace("#", "");
    if (v.length === 3) v = v[0] + v[0] + v[1] + v[1] + v[2] + v[2];
    if (!/^[0-9a-f]{6}$/i.test(v)) return "#fff";
    var n = parseInt(v, 16);
    var lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
    return lum > 0.6 ? "#000" : "#fff";
  }

  function themeVars(node, brand) {
    var primary = (brand && brand.primaryColor) || "#111827";
    node.style.setProperty("--gcw-primary", primary);
    node.style.setProperty("--gcw-on-primary", readable(primary));
    node.style.setProperty("--gcw-bg", (brand && brand.backgroundColor) || "#ffffff");
    node.style.setProperty("--gcw-text", (brand && brand.textColor) || readable((brand && brand.backgroundColor) || "#ffffff"));
  }

  var counter = 0;

  function buildForm(form, options) {
    options = options || {};
    var uid = "gcw" + ++counter;
    var startedAt = Date.now();
    var errors = {};
    var node = el("form", { className: "gcw-form", novalidate: "novalidate", "aria-label": form.name });

    form.fields.forEach(function (field) {
      if (field.type === "hidden") return;
      var id = uid + "-" + field.id;
      var input;
      var wrap;
      var err = el("p", { className: "gcw-err", id: id + "-err", role: "alert" });
      err.hidden = true;
      if (field.type === "checkbox" || field.type === "consent") {
        input = el("input", { type: "checkbox", id: id, name: field.key });
        if (field.required) input.required = true;
        wrap = el("div", { className: "gcw-field" }, [
          el("label", { className: "gcw-check", for: id }, [input, el("span", { text: field.label + (field.required ? " (required)" : "") })]),
          field.helpText ? el("p", { className: "gcw-help", text: field.helpText }) : null,
          err,
        ]);
      } else {
        if (field.type === "textarea") input = el("textarea", { id: id, name: field.key, rows: "4", className: "gcw-input" });
        else if (field.type === "select") {
          input = el("select", { id: id, name: field.key, className: "gcw-input" }, [el("option", { value: "", text: field.placeholder || "Choose…" })]);
          field.options.forEach(function (o) {
            input.appendChild(el("option", { value: o, text: o }));
          });
        } else {
          input = el("input", {
            id: id,
            name: field.key,
            className: "gcw-input",
            type: field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text",
            autocomplete: field.type === "email" ? "email" : field.type === "phone" ? "tel" : field.key === "first_name" ? "given-name" : field.key === "last_name" ? "family-name" : null,
            placeholder: field.placeholder || null,
          });
        }
        if (field.required) input.required = true;
        var label = el("label", { className: "gcw-label", for: id, text: field.label });
        if (!field.required) label.appendChild(el("span", { className: "gcw-opt", text: " (optional)" }));
        wrap = el("div", { className: "gcw-field" }, [label, input, field.helpText ? el("p", { className: "gcw-help", text: field.helpText }) : null, err]);
      }
      input.setAttribute("aria-describedby", id + "-err");
      errors[field.key] = { node: err, input: input };
      node.appendChild(wrap);
    });

    var honeypot = el("input", { type: "text", name: "_gc_hp", tabindex: "-1", autocomplete: "off" });
    node.appendChild(el("div", { className: "gcw-hp", "aria-hidden": "true" }, [el("label", { text: "Leave this field empty" }, [honeypot])]));
    if (form.consentText) node.appendChild(el("p", { className: "gcw-note", text: form.consentText }));
    var general = el("p", { className: "gcw-err", role: "alert" });
    general.hidden = true;
    node.appendChild(general);
    var button = el("button", { type: "submit", className: "gcw-btn", text: form.submitLabel || "Subscribe" });
    node.appendChild(button);

    function showErrors(map) {
      Object.keys(errors).forEach(function (key) {
        var entry = errors[key];
        var message = map && map[key];
        entry.node.textContent = message || "";
        entry.node.hidden = !message;
        if (message) entry.input.setAttribute("aria-invalid", "true");
        else entry.input.removeAttribute("aria-invalid");
      });
    }

    node.addEventListener("submit", function (event) {
      event.preventDefault();
      if (button.disabled) return;
      var values = {};
      form.fields.forEach(function (field) {
        if (field.type === "hidden") values[field.key] = hiddenValue(field);
        else {
          var input = node.elements.namedItem(field.key);
          if (!input) return;
          values[field.key] = field.type === "checkbox" || field.type === "consent" ? input.checked : input.value;
        }
      });
      button.disabled = true;
      general.hidden = true;
      showErrors({});
      post("/api/public/forms/" + encodeURIComponent(form.id) + "/submit", {
        fields: values,
        utm: pageUtm(),
        _gc_url: window.location.href,
        _gc_ref: document.referrer || "",
        _gc_hp: honeypot.value,
        _gc_ms: Date.now() - startedAt,
        popupId: options.popupId || null,
      })
        .then(function (res) {
          button.disabled = false;
          if (!res.ok) {
            showErrors(res.body.fieldErrors || {});
            general.textContent = res.body.error || "Something went wrong. Try again.";
            general.hidden = false;
            return;
          }
          // The confirmation email couldn't be sent: say so, and don't count this visitor as signed up.
          var unconfirmed = Boolean(res.body.confirmationFailed);
          if (options.onSuccess && !unconfirmed) options.onSuccess(res.body);
          if (res.body.redirectUrl && !res.body.confirmationRequired && !unconfirmed) {
            window.location.assign(res.body.redirectUrl);
            return;
          }
          var ok = el("div", { className: "gcw-ok", role: "status", text: res.body.message || (unconfirmed ? "We couldn't send your confirmation email. Try again later." : form.successMessage) });
          node.parentNode && node.parentNode.replaceChild(ok, node);
        })
        .catch(function () {
          button.disabled = false;
          general.textContent = "Network error — check your connection and try again.";
          general.hidden = false;
        });
    });
    return node;
  }

  function renderForm(container, formId) {
    if (!container || !formId || container.getAttribute("data-gc-mounted")) return;
    container.setAttribute("data-gc-mounted", "1");
    injectStyles();
    request("/api/public/forms/" + encodeURIComponent(formId)).then(function (res) {
      if (!res.ok || !res.body.form) {
        if (window.console) console.warn("[GeigerCampaign] form " + formId + ": " + ((res.body && res.body.error) || res.status));
        return;
      }
      var root = el("div", { className: "gcw" });
      themeVars(root, res.body.brand);
      root.appendChild(buildForm(res.body.form));
      container.appendChild(root);
      post("/api/public/forms/" + encodeURIComponent(formId) + "/view");
    });
  }

  function storage(kind) {
    try {
      var s = kind === "session" ? window.sessionStorage : window.localStorage;
      var probe = "__gcw";
      s.setItem(probe, "1");
      s.removeItem(probe);
      return s;
    } catch (e) {
      return null;
    }
  }

  function readState(id) {
    var s = storage("local");
    try {
      return (s && JSON.parse(s.getItem("gc_popup_" + id) || "{}")) || {};
    } catch (e) {
      return {};
    }
  }

  function writeState(id, patch) {
    var s = storage("local");
    if (!s) return;
    var next = readState(id);
    for (var k in patch) next[k] = patch[k];
    s.setItem("gc_popup_" + id, JSON.stringify(next));
  }

  function urlMatches(pattern, href) {
    var p = String(pattern || "").trim();
    if (!p) return false;
    var target = /^https?:/i.test(p) ? href : window.location.pathname + window.location.search;
    var source = p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp("^" + source + "$", "i").test(target);
  }

  function isMobile() {
    return window.matchMedia ? window.matchMedia("(max-width: 767px), (pointer: coarse)").matches : false;
  }

  function allowed(popup) {
    var t = popup.targeting || {};
    var urls = t.urls || {};
    var patterns = urls.patterns || [];
    if (urls.mode && urls.mode !== "all" && patterns.length) {
      var hit = patterns.some(function (p) {
        return urlMatches(p, window.location.href);
      });
      if ((urls.mode === "include" && !hit) || (urls.mode === "exclude" && hit)) return false;
    }
    var devices = t.devices && t.devices.length ? t.devices : ["desktop", "mobile"];
    if (devices.indexOf(isMobile() ? "mobile" : "desktop") === -1) return false;
    var state = readState(popup.id);
    if (state.converted) return false;
    var f = t.frequency || { type: "days", days: 7 };
    if (f.type === "once" && state.lastShown) return false;
    if (f.type === "session") {
      var ss = storage("session");
      if (ss && ss.getItem("gc_popup_s_" + popup.id)) return false;
    }
    if (f.type === "days" && state.lastShown && Date.now() - state.lastShown < (Number(f.days) || 7) * 86400000) return false;
    return true;
  }

  function armTrigger(trigger, fire) {
    var done = false;
    function once() {
      if (done) return;
      done = true;
      fire();
    }
    var type = (trigger && trigger.type) || "exit_intent";
    if (type === "delay") {
      setTimeout(once, Math.max(0, Number(trigger.value) || 0) * 1000);
    } else if (type === "scroll") {
      var target = Math.min(100, Math.max(1, Number(trigger.value) || 50));
      var onScroll = function () {
        var max = document.documentElement.scrollHeight - window.innerHeight;
        if (max <= 0 || (window.scrollY / max) * 100 >= target) {
          window.removeEventListener("scroll", onScroll);
          once();
        }
      };
      window.addEventListener("scroll", onScroll, { passive: true });
      onScroll();
    } else if (type === "click") {
      document.addEventListener(
        "click",
        function (event) {
          var selector = trigger.value || "[data-geiger-open]";
          var hit = null;
          try {
            hit = event.target && event.target.closest ? event.target.closest(selector) : null;
          } catch (e) {
            hit = null;
          }
          if (!hit) return;
          event.preventDefault();
          done = false;
          once();
        },
        true,
      );
    } else if (isMobile()) {
      setTimeout(once, 30000);
    } else {
      document.addEventListener("mouseout", function onOut(event) {
        if (event.relatedTarget || event.clientY > 0) return;
        document.removeEventListener("mouseout", onOut);
        once();
      });
    }
  }

  function openPopup(bundle) {
    var popup = bundle.popup;
    var design = popup.design || {};
    var layout = design.layout || "modal";
    injectStyles();
    var titleId = "gcw-title-" + popup.id;
    var root = el("div", { className: "gcw", id: "gcw-popup-" + popup.id });
    themeVars(root, bundle.brand);

    var close = function () {
      if (root.parentNode) root.parentNode.removeChild(root);
      document.removeEventListener("keydown", onKey);
    };
    var onKey = function (event) {
      if (event.key === "Escape") close();
    };

    var copy = el("div", { className: "gcw-copy" }, [
      design.imageUrl && layout !== "banner" ? el("img", { className: "gcw-img", src: design.imageUrl, alt: "" }) : null,
      design.headline ? el("h2", { className: "gcw-title", id: titleId, text: design.headline }) : null,
      design.body ? el("p", { className: "gcw-body", text: design.body }) : null,
    ]);
    var formNode = buildForm(bundle.form, {
      popupId: popup.id,
      onSuccess: function () {
        writeState(popup.id, { converted: Date.now() });
      },
    });
    var closeBtn = design.showClose === false ? null : el("button", { type: "button", className: "gcw-x", "aria-label": "Close", text: "×" });
    if (closeBtn) closeBtn.addEventListener("click", close);

    if (layout === "banner") {
      var banner = el("div", { className: "gcw-banner " + (design.position === "bottom" ? "gcw-bottom" : "gcw-top"), role: "region", "aria-labelledby": design.headline ? titleId : null }, [
        el("div", { className: "gcw-banner-inner" }, [copy, formNode]),
        closeBtn,
      ]);
      root.appendChild(banner);
    } else if (layout === "slide_in") {
      var card = el("div", { className: "gcw-card", role: "dialog", "aria-labelledby": design.headline ? titleId : null }, [closeBtn, copy, formNode]);
      root.appendChild(el("div", { className: "gcw-slide " + (design.position === "bottom_left" ? "gcw-left" : "gcw-right") }, [card]));
    } else {
      var dialog = el("div", { className: "gcw-card", role: "dialog", "aria-modal": "true", "aria-labelledby": design.headline ? titleId : null }, [closeBtn, copy, formNode]);
      var overlay = el("div", { className: "gcw-overlay" }, [dialog]);
      overlay.addEventListener("click", function (event) {
        if (event.target === overlay && design.showClose !== false) close();
      });
      root.appendChild(overlay);
    }
    document.body.appendChild(root);
    document.addEventListener("keydown", onKey);
    var first = root.querySelector("input:not([type=hidden]):not([tabindex='-1']),select,textarea");
    if (first && layout === "modal") first.focus();

    writeState(popup.id, { lastShown: Date.now(), count: (readState(popup.id).count || 0) + 1 });
    var ss = storage("session");
    if (ss) ss.setItem("gc_popup_s_" + popup.id, "1");
    post("/api/public/popups/" + encodeURIComponent(popup.id) + "/event", { type: "impression" });
  }

  function loadPopup(popupId, force) {
    if (!popupId) return;
    request("/api/public/popups/" + encodeURIComponent(popupId)).then(function (res) {
      if (!res.ok || !res.body.popup) {
        if (window.console) console.warn("[GeigerCampaign] popup " + popupId + ": " + ((res.body && res.body.error) || res.status));
        return;
      }
      var bundle = res.body;
      if (force) return openPopup(bundle);
      // A click trigger is the visitor asking for it, so frequency caps don't apply to it.
      var explicit = bundle.popup.trigger && bundle.popup.trigger.type === "click";
      if (!explicit && !allowed(bundle.popup)) return;
      armTrigger(bundle.popup.trigger, function () {
        if (document.getElementById("gcw-popup-" + bundle.popup.id)) return;
        if (explicit || allowed(bundle.popup)) openPopup(bundle);
      });
    });
  }

  // Shared by chat and in-app messages: both live in a shadow root, so the site's CSS can't reach them.

  var PANEL_CSS =
    ":host{all:initial}*,*::before,*::after{box-sizing:border-box}[hidden]{display:none!important}" +
    ".g{font:400 14px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1a1a1a;-webkit-text-size-adjust:100%}" +
    "button,input,textarea{font:inherit;color:inherit;margin:0}button{cursor:pointer}a{color:inherit;text-underline-offset:2px}" +
    ":focus-visible{outline:2px solid #1a73e8;outline-offset:2px}p,h2{margin:0}" +
    ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}" +
    ".launch{position:fixed;bottom:max(20px,env(safe-area-inset-bottom));z-index:2147483645;display:flex;align-items:center;gap:8px;height:52px;padding:0 20px 0 16px;border:0;border-radius:26px;background:var(--c);color:var(--on);font-weight:600;box-shadow:0 6px 24px rgba(0,0,0,.22)}" +
    ".right{right:20px}.left{left:20px}.launch svg{width:22px;height:22px}" +
    ".badge{min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:#c62828;color:#fff;font-size:12px;line-height:20px;text-align:center}" +
    ".launch .badge{position:absolute;top:-6px;right:-4px}" +
    ".panel{position:fixed;bottom:84px;z-index:2147483645;display:flex;flex-direction:column;width:380px;max-width:calc(100vw - 40px);height:min(600px,calc(100vh - 110px));background:#fff;border:1px solid #e2e2e2;border-radius:16px;overflow:hidden;box-shadow:0 16px 48px rgba(0,0,0,.24)}" +
    ".head{display:flex;align-items:center;gap:12px;padding:14px 12px 14px 18px;background:var(--c);color:var(--on)}.head>div{flex:1;min-width:0}" +
    ".head h2{font-size:16px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.head p{font-size:12px}" +
    ".icon{display:flex;flex:none;align-items:center;justify-content:center;width:36px;height:36px;padding:0;border:0;border-radius:8px;background:transparent}.icon:hover{background:rgba(127,127,127,.18)}.icon svg{width:20px;height:20px}.head :focus-visible{outline-color:currentColor}" +
    ".log{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:16px;display:flex;flex-direction:column;gap:12px}" +
    ".msg{display:flex;flex-direction:column;align-items:flex-start;max-width:84%}.msg.me{align-self:flex-end;align-items:flex-end}" +
    ".bubble{padding:9px 13px;border-radius:16px 16px 16px 6px;background:#f1f1f1;white-space:pre-wrap;overflow-wrap:anywhere}.me .bubble{border-radius:16px 16px 6px 16px;background:var(--c);color:var(--on)}" +
    ".bubble img{display:block;max-width:100%;max-height:220px;margin-top:6px;border-radius:8px}.bubble .file{display:block;margin-top:4px}" +
    ".meta{padding:3px 4px 0;font-size:11px;color:#666}.meta.bad{color:#b3261e}.link{padding:0;border:0;background:none;color:inherit;text-decoration:underline}" +
    ".note{padding:10px 14px;border-radius:10px;background:#f6f6f6;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}" +
    ".foot,.fields{display:flex;flex-direction:column;gap:10px}.foot{padding:12px;border-top:1px solid #ececec}" +
    ".box{display:flex;align-items:flex-end;gap:6px;padding:4px 4px 4px 14px;border:1px solid #cfcfcf;border-radius:16px}.box:focus-within{border-color:#767676}" +
    ".box textarea{flex:1;min-width:0;max-height:120px;padding:8px 0;border:0;background:transparent;resize:none;outline:0}" +
    ".send{color:#1a1a1a}.send[disabled]{opacity:.35;cursor:default}" +
    ".lab{display:flex;flex-direction:column;gap:4px;font-size:13px;font-weight:500}.in{width:100%;padding:9px 12px;border:1px solid #cfcfcf;border-radius:8px;background:#fff;font-weight:400}" +
    ".go{align-self:flex-start;padding:10px 18px;border:0;border-radius:8px;background:var(--c);color:var(--on);font-weight:600}.go[disabled]{opacity:.6;cursor:default}" +
    ".err{font-size:12px;color:#b3261e}" +
    ".veil{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.45)}" +
    ".card{position:relative;width:100%;background:#fff;border:1px solid #e2e2e2;border-radius:12px;padding:20px;box-shadow:0 12px 40px rgba(0,0,0,.22)}" +
    ".veil .card{max-width:440px;max-height:calc(100vh - 32px);overflow:auto;padding:28px}.corner{position:fixed;top:16px;right:16px;z-index:2147483646;width:360px;max-width:calc(100vw - 32px)}" +
    ".bar{position:fixed;top:0;left:0;right:0;z-index:2147483646;display:flex;flex-wrap:wrap;align-items:center;gap:8px 20px;padding:12px 60px 12px 20px;background:#fff;border-bottom:1px solid #e2e2e2;box-shadow:0 4px 20px rgba(0,0,0,.12)}.bar .text{flex:1 1 260px}.bar .go{align-self:auto}" +
    ".card .icon{position:absolute;top:8px;right:8px}.bar .icon{position:absolute;top:8px;right:12px}" +
    ".text h2{padding-right:32px;font-size:16px;font-weight:600}.text p{margin-top:4px;color:#4a4a4a;white-space:pre-wrap;overflow-wrap:anywhere}.card .go{display:inline-block;margin-top:16px}a.go{text-decoration:none}" +
    ".bell{position:relative;display:inline-block}.bell .badge{position:absolute;top:-4px;right:-6px;pointer-events:none}.bell>.icon{color:inherit}" +
    ".list{position:absolute;top:44px;right:0;z-index:2147483645;width:340px;max-width:calc(100vw - 32px);max-height:420px;overflow:auto;background:#fff;border:1px solid #e2e2e2;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.2)}" +
    ".item{position:relative;padding:14px 16px;border-bottom:1px solid #ececec}.item:last-child{border-bottom:0}.item .icon{position:absolute;top:8px;right:8px}.item .go{display:inline-block;margin-top:10px;padding:7px 14px;font-size:13px}.item .text h2{font-size:14px}.empty{padding:28px 16px;text-align:center;color:#666}" +
    "@media (max-width:480px){.panel{inset:0;width:100%;max-width:none;height:100vh;height:100dvh;border:0;border-radius:0}.panel.open~.launch{display:none}.foot{padding-bottom:max(12px,env(safe-area-inset-bottom))}.g input,.g textarea{font-size:16px}}";

  var ICONS = {
    chat: "M7.9 20A9 9 0 1 0 4 16.1L2 22Z",
    close: "M18 6 6 18M6 6l12 12",
    send: "m5 12 7-7 7 7M12 19V5",
    bell: "M10.3 21a2 2 0 0 0 3.4 0M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3",
  };

  function icon(name) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    var path = document.createElementNS(ns, "path");
    var attrs = { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" };
    for (var key in attrs) svg.setAttribute(key, attrs[key]);
    path.setAttribute("d", ICONS[name]);
    svg.appendChild(path);
    return svg;
  }

  function iconButton(name, label, onClick) {
    var button = el("button", { type: "button", className: "icon", "aria-label": label }, [icon(name)]);
    button.addEventListener("click", onClick);
    return button;
  }

  // The wrapper element inside a new shadow root on `host`.
  function shadowRoot(host, color) {
    var root = host.attachShadow({ mode: "open" });
    // Never drawn (nothing slots it), but the host stops matching rules like `div:empty { display: none }`.
    host.appendChild(document.createElement("span"));
    try {
      // Constructed sheets also work on sites whose security policy blocks inline <style>.
      var sheet = new CSSStyleSheet();
      sheet.replaceSync(PANEL_CSS);
      root.adoptedStyleSheets = [sheet];
    } catch (e) {
      root.appendChild(el("style", { text: PANEL_CSS }));
    }
    var wrap = el("div", { className: "g" });
    wrap.style.setProperty("--c", color);
    wrap.style.setProperty("--on", textOn(color));
    root.appendChild(wrap);
    return wrap;
  }

  function floatingRoot(id, color) {
    var host = el("div", { id: id });
    host.style.setProperty("all", "initial", "important");
    host.style.setProperty("display", "block", "important");
    var wrap = shadowRoot(host, color);
    document.body.appendChild(host);
    return wrap;
  }

  function luminance(hex) {
    return [1, 3, 5].reduce(function (sum, at, i) {
      var v = parseInt(hex.slice(at, at + 2), 16) / 255;
      return sum + (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)) * [0.2126, 0.7152, 0.0722][i];
    }, 0);
  }

  // White where it is readable (4.5:1), else near-black.
  function textOn(hex) {
    return 1.05 / (luminance(hex) + 0.05) >= 4.5 ? "#ffffff" : "#111111";
  }

  function warn(message) {
    if (window.console) console.warn("[GeigerCampaign] " + message);
  }

  function webUrl(value) {
    try {
      var url = new URL(String(value || ""), window.location.href);
      return value && /^https?:$/.test(url.protocol) ? url.href : null;
    } catch (e) {
      return null;
    }
  }

  // Text only: links become real anchors, nothing is ever parsed as HTML.
  function appendText(node, text) {
    String(text || "")
      .split(/(https?:\/\/[^\s<>"']+)/)
      .forEach(function (part, i) {
        if (!part) return;
        var tail = i % 2 ? (/[.,!?;:)\]]+$/.exec(part) || [""])[0] : part;
        if (i % 2) {
          var url = part.slice(0, part.length - tail.length);
          node.appendChild(el("a", { href: url, target: "_blank", rel: "noopener noreferrer nofollow", text: url }));
        }
        if (tail) node.appendChild(document.createTextNode(tail));
      });
    return node;
  }

  function clock(iso) {
    return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function badgeText(count) {
    return count > 99 ? "99+" : String(count);
  }

  // Live chat.

  var chats = {};

  // Where a visitor's chat is remembered between pages: { token, email, seen, at }.
  function chatStore(id) {
    var key = "gc_chat_" + id;
    var local = storage("local");
    var memory = {};
    return {
      key: key,
      read: function () {
        try {
          return (local ? JSON.parse(local.getItem(key) || "{}") : memory) || {};
        } catch (e) {
          return {};
        }
      },
      write: function (patch) {
        var next = this.read();
        for (var k in patch) next[k] = patch[k];
        memory = next;
        try {
          if (local) local.setItem(key, JSON.stringify(next));
        } catch (e) {
          local = null;
        }
      },
    };
  }

  // Milliseconds until the next check for new messages: quick while talking, slow when idle, closed, hidden or failing.
  function pollDelay(state) {
    var idle = Date.now() - state.activeAt;
    var wait = state.open ? (idle < 120000 ? 3000 : idle < 600000 ? 10000 : 30000) : idle < 600000 ? 20000 : 300000;
    if (document.hidden) wait = Math.max(wait, 60000);
    return Math.min(300000, wait * Math.pow(2, Math.min(state.failures, 6)));
  }

  function mountChat(id) {
    if (!id || chats[id]) return;
    if (!Element.prototype.attachShadow) return warn("chat needs a newer browser.");
    chats[id] = { pending: true };
    loadChatConfig(id)
      .then(function (config) {
        var store = chatStore(id);
        var away = !config.online && config.offline.mode === "hide" && !store.read().token;
        if (config.status !== "active" || away) return;
        var wanted = chats[id].wanted;
        chats[id] = buildChat(id, config, store);
        if (wanted) chats[id].open();
      })
      .catch(function (error) {
        delete chats[id];
        warn("chat " + id + ": " + error.message);
      });
  }

  function loadChatConfig(id) {
    return request("/api/public/chat/" + encodeURIComponent(id)).then(function (res) {
      if (!res.ok || !res.body.widget) throw new Error(res.body.error || "couldn't load (" + res.status + ")");
      return res.body.widget;
    });
  }

  function buildChat(id, config, store) {
    var path = "/api/public/chat/" + encodeURIComponent(id);
    var saved = store.read();
    var state = { open: false, token: saved.token || null, seen: saved.seen || "", activeAt: saved.at || 0, cursor: null, failures: 0, timer: null, polling: false, checkedAt: Date.now(), view: null, notice: "" };
    var entries = [];

    var wrap = floatingRoot("geiger-chat-" + id, config.color || "#111827");
    var side = config.position === "bottom-left" ? "left" : "right";
    var badge = el("span", { className: "badge", "aria-hidden": "true" });
    var launcher = el("button", { type: "button", className: "launch " + side, "aria-expanded": "false", "aria-controls": "panel" }, [icon("chat"), el("span", { text: config.launcherLabel }), badge]);
    var announce = el("p", { className: "sr", role: "status" });
    var status = el("p");
    var log = el("div", { className: "log", role: "log", "aria-label": "Messages", tabindex: "0" });
    var foot = el("div", { className: "foot" });
    var panel = el("div", { className: "panel " + side, id: "panel", role: "dialog", "aria-label": config.title, tabindex: "-1" }, [
      el("div", { className: "head" }, [el("div", null, [el("h2", { text: config.title }), status]), iconButton("close", "Close chat", close)]),
      log,
      foot,
    ]);
    panel.hidden = true;
    wrap.appendChild(panel);
    wrap.appendChild(launcher);
    wrap.appendChild(announce);
    if (config.greeting) log.appendChild(el("div", { className: "msg" }, [appendText(el("div", { className: "bubble" }), config.greeting)]));

    function unread() {
      return entries.filter(function (entry) {
        return entry.from !== "visitor" && entry.sentAt > state.seen;
      }).length;
    }

    function showUnread() {
      var count = state.open ? 0 : unread();
      badge.hidden = !count;
      badge.textContent = badgeText(count);
      launcher.setAttribute("aria-label", (state.open ? "Close chat" : config.launcherLabel) + (count ? ", " + count + " new message" + (count === 1 ? "" : "s") : ""));
    }

    function markSeen() {
      entries.forEach(function (entry) {
        if (entry.from !== "visitor" && entry.sentAt > state.seen) state.seen = entry.sentAt;
      });
      store.write({ seen: state.seen });
    }

    function setMeta(entry, text, onRetry) {
      entry.meta.textContent = text;
      entry.meta.className = onRetry ? "meta bad" : "meta";
      if (!onRetry) return;
      var retry = el("button", { type: "button", className: "link", text: "Try again" });
      retry.addEventListener("click", onRetry);
      entry.meta.appendChild(document.createTextNode(" "));
      entry.meta.appendChild(retry);
    }

    function addEntry(message) {
      var bubble = appendText(el("div", { className: "bubble" }), message.body);
      (message.attachments || []).forEach(function (file) {
        var url = webUrl(file.url);
        if (!url) return;
        var picture = /^image\//.test(file.type || "") ? el("img", { src: url, alt: file.name || "Picture", loading: "lazy" }) : null;
        bubble.appendChild(el("a", { className: "file", href: url, target: "_blank", rel: "noopener noreferrer", text: picture ? null : file.name || "Attachment" }, [picture]));
      });
      var meta = el("p", { className: "meta" });
      var entry = { id: message.id, from: message.from, body: message.body, sentAt: message.sentAt, meta: meta, node: el("div", { className: "msg" + (message.from === "visitor" ? " me" : "") }, [bubble, meta]) };
      setMeta(entry, (message.author ? message.author + " · " : "") + clock(message.sentAt));
      var atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
      var after = entries.filter(function (other) {
        return other.sentAt > entry.sentAt;
      })[0];
      if (after) {
        entries.splice(entries.indexOf(after), 0, entry);
        log.insertBefore(entry.node, after.node);
      } else {
        entries.push(entry);
        log.appendChild(entry.node);
      }
      if (atEnd || message.from === "visitor") log.scrollTop = log.scrollHeight;
      return entry;
    }

    function find(messageId) {
      return entries.filter(function (entry) {
        return entry.id === messageId;
      })[0];
    }

    function saveToken(token) {
      state.token = token;
      store.write({ token: token });
    }

    function dropSession() {
      state.token = null;
      state.cursor = null;
      store.write({ token: null });
    }

    function receive(body) {
      var fresh = 0;
      (body.messages || []).forEach(function (message) {
        if (!state.cursor || message.sentAt > state.cursor) state.cursor = message.sentAt;
        if (find(message.id)) return;
        addEntry(message);
        if (message.from !== "visitor" && message.sentAt > state.seen) fresh += 1;
      });
      if (fresh) {
        state.activeAt = Date.now();
        store.write({ at: state.activeAt });
        if (!state.open) announce.textContent = fresh + " new chat message" + (fresh === 1 ? "" : "s");
      }
      if (state.open && !document.hidden) markSeen();
      if (typeof body.online === "boolean" && body.online !== config.online) {
        config.online = body.online;
        renderFoot();
      }
      showUnread();
    }

    function schedule(delay) {
      clearTimeout(state.timer);
      if (state.token) state.timer = setTimeout(poll, delay == null ? pollDelay(state) : delay);
    }

    function poll() {
      if (!state.token || state.polling) return;
      state.polling = true;
      var token = state.token;
      var query = "?sessionToken=" + encodeURIComponent(token);
      // A few seconds of overlap: two messages saved at once can arrive out of order.
      if (state.cursor) query += "&after=" + encodeURIComponent(new Date(new Date(state.cursor).getTime() - 5000).toISOString());
      if (state.open && !document.hidden) query += "&visible=1";
      request(path + "/messages" + query)
        .then(function (res) {
          if (token !== state.token) return;
          if (res.status === 401) {
            dropSession();
            renderFoot();
          } else if (!res.ok) state.failures += 1;
          else {
            state.failures = 0;
            receive(res.body);
          }
        })
        .catch(function () {
          state.failures += 1;
        })
        .then(function () {
          state.polling = false;
          schedule();
        });
    }

    function startSession() {
      if (state.token) return Promise.resolve();
      return post(path + "/session", {
        email: store.read().email || "",
        page: window.location.href,
        referrer: document.referrer || "",
        locale: navigator.language || "",
        timezone: timeZone(),
      }).then(function (res) {
        if (!res.ok) throw new Error(res.body.error || "Couldn't start the chat.");
        saveToken(res.body.sessionToken);
      });
    }

    function deliver(entry, again) {
      setMeta(entry, "Sending…");
      return startSession()
        .then(function () {
          return post(path + "/messages", { sessionToken: state.token, body: entry.body });
        })
        .then(function (res) {
          if (res.status === 401 && !again) {
            dropSession();
            return deliver(entry, true);
          }
          if (!res.ok) throw new Error(res.body.error || "Your message wasn't sent.");
          var message = res.body.message;
          var known = find(message.id);
          if (known && known !== entry) {
            entries.splice(entries.indexOf(entry), 1);
            log.removeChild(entry.node);
          } else {
            entry.id = message.id;
            entry.sentAt = message.sentAt;
            setMeta(entry, clock(message.sentAt));
          }
          state.activeAt = Date.now();
          store.write({ at: state.activeAt });
          renderFoot();
          schedule(1500);
        })
        .catch(function (error) {
          var text = error instanceof TypeError ? "Not sent. Check your connection." : error.message;
          setMeta(entry, text, function () {
            deliver(entry);
          });
        });
    }

    // One at a time, so quick messages keep their order and only one chat is started.
    var queue = Promise.resolve();
    function sendMessage(body) {
      state.notice = "";
      var entry = addEntry({ id: "local-" + Date.now() + Math.random(), from: "visitor", body: body, sentAt: new Date().toISOString() });
      setMeta(entry, "Sending…");
      queue = queue.then(function () {
        return deliver(entry);
      });
    }

    function composer(needsEmail) {
      var email = needsEmail ? el("input", { type: "email", className: "in", autocomplete: "email", required: "required", maxlength: "200" }) : null;
      var error = el("p", { className: "err", role: "alert" });
      error.hidden = true;
      var input = el("textarea", { rows: "1", maxlength: "2000", placeholder: "Write a message…", "aria-label": "Message" });
      var send = el("button", { type: "submit", className: "icon send", "aria-label": "Send message" }, [icon("send")]);
      send.disabled = true;
      var form = el("form", { className: "fields", novalidate: "novalidate" }, [
        needsEmail ? el("label", { className: "lab", text: "Your email" }, [email]) : null,
        error,
        el("div", { className: "box" }, [input, send]),
      ]);
      input.addEventListener("input", function () {
        send.disabled = !input.value.trim();
        input.style.height = "auto";
        input.style.height = input.scrollHeight + "px";
      });
      input.addEventListener("keydown", function (event) {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        submit();
      });
      function submit() {
        var body = input.value.trim();
        if (!body) return;
        var bad = email && !validEmail(email.value);
        error.hidden = !bad;
        error.textContent = bad ? "Enter a valid email to start the chat." : "";
        if (bad) return email.focus();
        input.value = "";
        input.style.height = "auto";
        send.disabled = true;
        if (email) store.write({ email: email.value.trim() });
        sendMessage(body);
        input.focus();
      }
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        submit();
      });
      return form;
    }

    function offlineForm() {
      var name = el("input", { type: "text", className: "in", autocomplete: "name", maxlength: "120" });
      var email = el("input", { type: "email", className: "in", autocomplete: "email", required: "required", maxlength: "200" });
      var message = el("textarea", { className: "in", rows: "3", maxlength: "2000", required: "required" });
      var error = el("p", { className: "err", role: "alert" });
      error.hidden = true;
      var button = el("button", { type: "submit", className: "go", text: "Send message" });
      var form = el("form", { className: "fields", novalidate: "novalidate" }, [
        el("label", { className: "lab", text: "Name (optional)" }, [name]),
        el("label", { className: "lab", text: "Email" }, [email]),
        el("label", { className: "lab", text: "Message" }, [message]),
        error,
        button,
      ]);
      function fail(text, input) {
        error.textContent = text;
        error.hidden = false;
        if (input) input.focus();
      }
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        if (button.disabled) return;
        if (!validEmail(email.value)) return fail("Enter a valid email so we can reply.", email);
        if (!message.value.trim()) return fail("Write a message first.", message);
        error.hidden = true;
        button.disabled = true;
        post(path + "/offline", { name: name.value.trim(), email: email.value.trim(), message: message.value.trim(), page: window.location.href, referrer: document.referrer || "", locale: navigator.language || "", timezone: timeZone() })
          .then(function (res) {
            if (!res.ok) throw new Error(res.body.error || "Your message wasn't sent.");
            state.notice = "Thanks, we got your message. We'll reply to " + email.value.trim() + ".";
            state.activeAt = Date.now();
            saveToken(res.body.sessionToken);
            store.write({ at: state.activeAt, email: email.value.trim() });
            message.value = "";
            renderFoot();
            schedule(0);
            panel.focus();
          })
          .catch(function (err) {
            button.disabled = false;
            fail(err instanceof TypeError ? "Not sent. Check your connection and try again." : err.message);
          });
      });
      return form;
    }

    // The bottom of the panel: composer, offline form or offline note. Rebuilt only when that changes, keeping what was typed.
    function renderFoot() {
      status.textContent = config.online ? "" : "We're away right now";
      status.hidden = config.online;
      var kind = state.token || config.online ? "chat" : config.offline.mode === "email_capture" ? "form" : "message";
      var view = [kind, kind === "chat" && !state.token && config.requireEmail, config.online, state.notice].join("|");
      if (view === state.view) return;
      state.view = view;
      var old = foot.querySelector("textarea");
      var typed = old ? old.value : "";
      var typing = old && foot.getRootNode().activeElement === old;
      foot.textContent = "";
      var away = config.offline.message || (kind === "form" ? "Leave a message and we'll reply by email." : "We'll see your message when we're back.");
      if (state.notice) foot.appendChild(el("p", { className: "note", role: "status", text: state.notice }));
      else if (!config.online) foot.appendChild(appendText(el("p", { className: "note" }), kind === "message" ? config.offline.message || "We're not available right now. Please try again later." : away));
      if (kind === "chat") foot.appendChild(composer(!state.token && config.requireEmail));
      else if (kind === "form") foot.appendChild(offlineForm());
      var field = foot.querySelector("textarea");
      if (field && typed) {
        field.value = typed;
        field.dispatchEvent(new Event("input"));
      }
      if (field && typing) field.focus();
    }

    function open() {
      if (state.open) return;
      state.open = true;
      state.activeAt = Date.now();
      panel.hidden = false;
      panel.classList.add("open");
      launcher.setAttribute("aria-expanded", "true");
      var small = window.matchMedia && window.matchMedia("(max-width: 480px)").matches;
      if (small) panel.setAttribute("aria-modal", "true");
      else panel.removeAttribute("aria-modal");
      log.scrollTop = log.scrollHeight;
      announce.textContent = "";
      markSeen();
      showUnread();
      var field = foot.querySelector("input,textarea");
      // Focusing a field on a phone opens the keyboard over the conversation.
      (isMobile() || !field ? panel : field).focus();
      schedule(0);
      if (Date.now() - state.checkedAt > 60000) {
        state.checkedAt = Date.now();
        loadChatConfig(id)
          .then(function (next) {
            config.online = next.online;
            config.offline = next.offline;
            renderFoot();
          })
          .catch(function () {});
      }
    }

    function close() {
      if (!state.open) return;
      state.open = false;
      panel.hidden = true;
      panel.classList.remove("open");
      launcher.setAttribute("aria-expanded", "false");
      showUnread();
      launcher.focus();
      schedule();
    }

    launcher.addEventListener("click", function () {
      if (state.open) close();
      else open();
    });
    panel.addEventListener("keydown", function (event) {
      if (event.key === "Escape") close();
      else if (panel.getAttribute("aria-modal")) keepFocus(panel, event);
      // Page shortcuts must not fire while someone types.
      event.stopPropagation();
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) schedule(0);
    });
    // Another tab started, continued or ended the same chat.
    window.addEventListener("storage", function (event) {
      if (event.key !== store.key) return;
      var next = store.read();
      if (next.seen > state.seen) state.seen = next.seen;
      if ((next.token || null) !== state.token) {
        state.token = next.token || null;
        state.cursor = null;
        renderFoot();
        schedule(0);
      }
      showUnread();
    });

    renderFoot();
    showUnread();
    schedule(0);
    return { open: open, close: close, side: side };
  }

  function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value || "").trim());
  }

  function timeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch (e) {
      return "";
    }
  }

  // Keeps Tab inside a modal.
  function keepFocus(box, event) {
    if (event.key !== "Tab") return;
    var items = Array.prototype.filter.call(box.querySelectorAll("a[href],button:not([disabled]),input,textarea,[tabindex='0']"), function (node) {
      return node.offsetParent !== null || node.getClientRects().length;
    });
    if (!items.length) return event.preventDefault();
    var active = box.getRootNode().activeElement;
    var edge = event.shiftKey ? items[0] : items[items.length - 1];
    if (active !== edge && active !== box) return;
    event.preventDefault();
    (event.shiftKey ? items[items.length - 1] : items[0]).focus();
  }

  // In-app messages for a signed-in user, proven by a hash from the site's own server.

  var app = { key: null, user: null, hash: null, messages: [], timer: null, wrap: null, current: null, closeCurrent: null, checkedAt: 0, failures: 0, run: 0 };
  var inboxes = [];

  function stopInApp() {
    clearTimeout(app.timer);
    app.run += 1;
    app.messages = [];
    if (app.closeCurrent) app.closeCurrent();
    renderInboxes();
  }

  function identify(options) {
    options = options || {};
    var next = { key: options.key || app.key, user: options.user == null ? "" : String(options.user), hash: String(options.hash || "") };
    if (next.key === app.key && next.user === app.user && next.hash === app.hash) return;
    stopInApp();
    app.key = next.key;
    app.user = next.user;
    app.hash = next.hash;
    app.failures = 0;
    if (!app.key || !app.user || !app.hash) return warn("in-app messages need a public key, a user and that user's hash.");
    if (!Element.prototype.attachShadow) return warn("in-app messages need a newer browser.");
    checkInApp();
  }

  function logout() {
    stopInApp();
    app.user = null;
    app.hash = null;
  }

  function checkInApp() {
    clearTimeout(app.timer);
    if (!app.user) return;
    var run = app.run;
    app.checkedAt = Date.now();
    post("/api/public/in-app/messages", { key: app.key, user: app.user, hash: app.hash })
      .then(function (res) {
        if (run !== app.run) return;
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          app.user = null;
          return warn("in-app messages: " + (res.body.error || res.status));
        }
        if (!res.ok) throw new Error("unavailable");
        app.failures = 0;
        // Keep the objects this page already has: an answer can cross a click or a close on the way.
        var known = {};
        app.messages.forEach(function (message) {
          known[message.id] = message;
        });
        app.messages = (res.body.messages || []).map(function (message) {
          var old = known[message.id];
          if (old) old.read = old.read || message.read;
          return old || message;
        });
        renderInboxes();
        showNext();
      })
      .catch(function () {
        app.failures += 1;
      })
      .then(function () {
        if (run === app.run && app.user) app.timer = setTimeout(tickInApp, Math.min(900000, 60000 * Math.pow(2, app.failures)));
      });
  }

  function tickInApp() {
    // A hidden tab waits; visibilitychange picks it up again.
    if (!document.hidden) checkInApp();
  }

  // Tells the server once per action; it also ignores repeats.
  function report(message, action) {
    var flag = { read: "read", click: "clicked", dismiss: "gone" }[action];
    if (message[flag]) return;
    message[flag] = true;
    if (action !== "read") message.read = true;
    post("/api/public/in-app/messages/" + encodeURIComponent(message.id), { key: app.key, user: app.user, hash: app.hash, action: action }).catch(function () {});
    renderInboxes();
  }

  function messageText(message, titleId) {
    return el("div", { className: "text" }, [el("h2", { id: titleId || null, text: message.title }), message.body ? appendText(el("p"), message.body) : null]);
  }

  function messageAction(message, done) {
    var url = message.cta && webUrl(message.cta.url);
    if (!url) return null;
    var link = el("a", { className: "go", href: url, text: message.cta.label || "Open" });
    link.addEventListener("click", function () {
      report(message, "click");
      if (done) done();
    });
    return link;
  }

  // Shows the oldest message nobody has closed or clicked, one at a time.
  function showNext() {
    if (app.current || document.hidden) return;
    var waiting = app.messages.filter(function (message) {
      return !message.gone && !message.clicked && (message.format !== "inbox" || !inboxes.length);
    });
    var message = waiting[waiting.length - 1];
    if (!message) return;
    if (!app.wrap) app.wrap = floatingRoot("geiger-in-app", "#111827");
    var modal = message.format === "modal";
    var before = document.activeElement;
    var content = [messageText(message, "title"), messageAction(message, remove), iconButton("close", "Close message", dismiss)];
    var card = el("div", { className: message.format === "banner" ? "bar" : "card", role: modal ? "dialog" : "region", "aria-modal": modal ? "true" : null, "aria-labelledby": "title", tabindex: "-1" }, content);
    var node = message.format === "banner" ? card : el("div", { className: modal ? "veil" : "corner" }, [card]);

    function remove() {
      if (node.parentNode) node.parentNode.removeChild(node);
      app.current = null;
      app.closeCurrent = null;
      if (modal && before && before.focus) before.focus();
    }
    function dismiss() {
      report(message, "dismiss");
      remove();
      showNext();
    }
    node.addEventListener("keydown", function (event) {
      if (event.key === "Escape") dismiss();
      else if (modal) keepFocus(card, event);
    });
    if (modal)
      node.addEventListener("click", function (event) {
        if (event.target === node) dismiss();
      });
    app.current = message;
    app.closeCurrent = remove;
    app.wrap.appendChild(node);
    if (modal) card.focus();
    report(message, "read");
  }

  // <div data-geiger-inbox></div>: a bell with an unread count that opens the user's messages.
  function mountInbox(node) {
    if (node.getAttribute("data-gc-mounted") || !node.attachShadow) return;
    node.setAttribute("data-gc-mounted", "1");
    var wrap = shadowRoot(node, "#111827");
    var list = el("div", { className: "list", id: "list", role: "region", "aria-label": "Messages" });
    list.hidden = true;
    var badge = el("span", { className: "badge", "aria-hidden": "true" });
    var button = iconButton("bell", "Messages", function () {
      toggle(list.hidden);
    });
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", "list");
    var bell = el("div", { className: "bell" }, [button, badge, list]);
    wrap.appendChild(bell);

    function toggle(show) {
      list.hidden = !show;
      button.setAttribute("aria-expanded", String(show));
      if (show) live().forEach(function (message) {
        report(message, "read");
      });
    }
    function live() {
      return app.messages.filter(function (message) {
        return !message.gone;
      });
    }
    function render() {
      var messages = live();
      var count = messages.filter(function (message) {
        return !message.read;
      }).length;
      badge.hidden = !count;
      badge.textContent = badgeText(count);
      button.setAttribute("aria-label", count ? "Messages, " + count + " unread" : "Messages");
      list.textContent = "";
      if (!messages.length) list.appendChild(el("p", { className: "empty", text: "No messages." }));
      messages.forEach(function (message) {
        list.appendChild(
          el("div", { className: "item" }, [
            messageText(message),
            messageAction(message),
            iconButton("close", "Remove message: " + message.title, function () {
              report(message, "dismiss");
              button.focus();
            }),
          ]),
        );
      });
    }
    bell.addEventListener("keydown", function (event) {
      if (event.key !== "Escape" || list.hidden) return;
      toggle(false);
      button.focus();
    });
    document.addEventListener("click", function (event) {
      if (!list.hidden && event.composedPath().indexOf(bell) === -1) toggle(false);
    });
    inboxes.push(render);
    render();
  }

  function renderInboxes() {
    inboxes.forEach(function (render) {
      render();
    });
  }

  document.addEventListener("visibilitychange", function () {
    if (document.hidden || !app.user) return;
    showNext();
    if (Date.now() - app.checkedAt > 30000) checkInApp();
  });

  // Surveys: our own page in a frame that reports its height.

  var surveys = [];

  function renderSurvey(container, surveyId) {
    if (!container || !surveyId || container.getAttribute("data-gc-mounted")) return;
    container.setAttribute("data-gc-mounted", "1");
    // Ties the answers to a contact: a token on the element, or the ?gc= a Geiger link added to this page.
    var contact = container.getAttribute("data-geiger-contact") || new URLSearchParams(window.location.search).get("gc");
    var frame = el("iframe", { src: BASE + "/s/" + encodeURIComponent(surveyId) + "?embed=1&page=" + encodeURIComponent(window.location.href.slice(0, 1500)) + (contact ? "&gc=" + encodeURIComponent(contact) : ""), title: container.getAttribute("data-title") || "Survey", loading: "lazy" });
    frame.style.cssText = "display:block;width:100%;height:480px;border:0;background:transparent";
    surveys.push({ id: surveyId, frame: frame });
    container.appendChild(frame);
  }

  window.addEventListener("message", function (event) {
    var data = event.data;
    if (!data || data.type !== "geiger:height" || event.origin !== new URL(BASE).origin) return;
    var height = Math.round(Number(data.height));
    if (!(height > 0)) return;
    surveys.forEach(function (survey) {
      if (survey.id === data.id && survey.frame.contentWindow === event.source) survey.frame.style.height = Math.min(10000, Math.max(80, height)) + "px";
    });
  });

  // Mounts `render` right after a script tag that names a record itself.
  function mountAfter(tag, attribute, render) {
    var id = tag && tag.getAttribute(attribute);
    if (!id) return;
    var holder = el("div");
    tag.parentNode.insertBefore(holder, tag.nextSibling);
    render(holder, id);
  }

  function mountAll(attribute, render) {
    var nodes = document.querySelectorAll("[" + attribute + "]:not(script)");
    for (var i = 0; i < nodes.length; i += 1) render(nodes[i], nodes[i].getAttribute(attribute));
  }

  function boot(tag) {
    mountAfter(tag, "data-geiger-form", renderForm);
    var popupId = tag && tag.getAttribute("data-geiger-popup");
    if (popupId) loadPopup(popupId, false);
    mountAll("data-geiger-form", renderForm);
    mountAfter(tag, "data-geiger-survey", renderSurvey);
    mountAll("data-geiger-survey", renderSurvey);
    mountAll("data-geiger-inbox", mountInbox);
    if (!tag) return;
    mountChat(tag.getAttribute("data-geiger-chat"));
    if (tag.getAttribute("data-geiger-key")) app.key = tag.getAttribute("data-geiger-key");
    if (tag.getAttribute("data-geiger-user")) identify({ user: tag.getAttribute("data-geiger-user"), hash: tag.getAttribute("data-geiger-hash") });
  }

  function chatFor(id) {
    return chats[id || Object.keys(chats)[0]];
  }

  // Known before "geiger:ready" fires, so a page can call identify({ user, hash }) straight away.
  app.key = script.getAttribute("data-geiger-key") || app.key;

  window.GeigerCampaign = {
    __v1: true,
    __boot: boot,
    renderForm: renderForm,
    showPopup: function (popupId) {
      loadPopup(popupId, true);
    },
    renderSurvey: renderSurvey,
    identify: identify,
    logout: logout,
    openChat: function (id) {
      var chat = chatFor(id);
      if (chat && chat.open) chat.open();
      else if (chat) chat.wanted = true;
    },
    closeChat: function (id) {
      var chat = chatFor(id);
      if (chat && chat.close) chat.close();
    },
  };
  // For pages whose own code runs before this script has loaded.
  try {
    window.dispatchEvent(new CustomEvent("geiger:ready"));
  } catch (e) {
    /* very old browsers: call the functions after the page has loaded */
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      boot(script);
    });
  } else boot(script);
})();
