/* Tech-stack map for southshore.photo. One data set, rendered into every <div data-stack="southshore">.
   Facts come from the photography-app repo (composer.json, package.json, rust/, README).
   The whole system is shown at once; selecting (or hovering) a part lights up what it connects to. */
(function () {
  var SOUTH_ROWS = [
    { id: "ui", label: "Interface", sub: "browser", icon: "window-stack" },
    { id: "app", label: "Application", sub: "laravel monolith", icon: "hdd-stack" },
    { id: "int", label: "Integrations", sub: "delegated services", icon: "plug" },
    { id: "data", label: "Data", sub: "persistence", icon: "database" },
    { id: "host", label: "Hosting & edge", sub: "where it runs", icon: "cloud-check" },
    { id: "qa", label: "Quality", sub: "tests and tooling", icon: "shield-check" }
  ];

  /* id, row, name, version, description, links to other ids (edges are made symmetric below) */
  var SOUTH_N = [
    ["livewire", "ui", "Livewire", "4", "Reactive components rendered on the server. Booking, galleries, chat, and the whole admin area are Livewire, so there is no hand-rolled SPA to maintain.", ["flux", "laravel", "driver"]],
    ["flux", "ui", "Flux Pro", "2.20", "The component library every screen is composed from, so the product shares one design language end to end.", ["tailwind"]],
    ["tailwind", "ui", "Tailwind CSS", "4", "Utility styling, wired in through the Vite plugin.", ["vite"]],
    ["vite", "ui", "Vite", "8", "Asset bundling and hot reload.", []],
    ["wasm", "ui", "Rust → WebAssembly", "photo editor", "The photo editor's engine. A pure Rust crate with no browser APIs (so the same code is tested natively) is compiled to WebAssembly by a thin cdylib crate. The browser runs it for both the live preview and the final render. Built with LTO, opt-level 3, panic=abort and stripped.", ["livewire", "s3"]],
    ["pwa", "ui", "PWA + Web Push", "", "Installable app shell with Web Push notifications.", ["laravel"]],
    ["driver", "ui", "driver.js", "1.9", "Guided product tours.", []],

    ["php", "app", "PHP", "8.4", "Typed, modern PHP (8.3+ required).", ["laravel"]],
    ["laravel", "app", "Laravel", "13", "Routing, queues, scheduler, policies, notifications and mail. One monolith with a clear service layer.", ["api", "queues", "dompdf"]],
    ["api", "app", "REST API", "/api/v1", "A token-authenticated JSON API serving the native apps, documented with Scramble (OpenAPI).", ["clerk"]],
    ["queues", "app", "Queues & jobs", "", "Uploads, photo analysis, video copies and gallery ZIP builds all run off the request path.", ["intervention", "zipstream"]],
    ["intervention", "app", "Intervention Image", "4", "Server-side image processing for uploaded photos.", ["s3"]],
    ["zipstream", "app", "ZipStream", "3", "Builds gallery ZIP downloads as a stream.", ["s3"]],
    ["dompdf", "app", "DomPDF", "3", "Contracts, quotes and invoices rendered as PDFs.", []],

    ["clerk", "int", "Clerk", "", "Sign-in and identity. JWTs are verified server-side, and user changes arrive as Svix-signed webhooks.", ["laravel"]],
    ["stripe", "int", "Stripe", "Cashier 16", "Deposits, installments, autopay, card-on-file and refunds, settled by webhooks.", ["laravel"]],
    ["s3", "int", "S3-compatible storage", "Flysystem", "Photos and videos live in an object-storage bucket.", ["laravel"]],
    ["posthog", "int", "PostHog", "", "Product analytics and session replay.", ["laravel"]],
    ["mail", "int", "Transactional mail", "SMTP", "Client email: quotes, reminders and receipts.", ["laravel"]],

    ["postgres", "data", "Postgres", "Neon", "The production database, hosted on Neon.", ["laravel", "sqlite"]],
    ["sqlite", "data", "SQLite", "", "Local development and the in-memory test suite, so the whole suite runs fast. A script re-runs it against a throwaway Postgres before every deploy so SQLite-only assumptions never ship.", ["pest"]],

    ["cloud", "host", "Laravel Cloud", "", "Managed hosting where the Laravel app runs in production.", ["laravel", "postgres", "cfdns"]],
    ["cfdns", "host", "Cloudflare DNS", "", "Authoritative DNS for southshore.photo.", ["cfddos"]],
    ["cfddos", "host", "DDoS protection", "Cloudflare", "Cloudflare sits in front of the site and absorbs hostile traffic before it reaches the app.", []],

    ["pest", "qa", "Pest", "4", "Feature, unit and browser suites.", ["browser"]],
    ["browser", "qa", "Browser tests", "Playwright", "End-to-end flows in a real browser through Pest's browser plugin.", ["axe"]],
    ["axe", "qa", "axe-core", "4.14", "Automated accessibility audits.", []],
    ["pint", "qa", "Pint", "", "Enforced code style.", ["laravel"]],
    ["pail", "qa", "Pail & Boost", "", "Live log tailing and AI-assisted development tooling.", ["laravel"]]
  ];


  var NANO_ROWS = [
    { id: "model", label: "On-device AI", sub: "chrome", icon: "stars" },
    { id: "open", label: "Open models", sub: "fallback engine", icon: "cpu" },
    { id: "ui", label: "Interface", sub: "browser", icon: "window-stack" },
    { id: "store", label: "Storage", sub: "stays on the device", icon: "device-hdd" },
    { id: "host", label: "Hosting & edge", sub: "where it runs", icon: "cloud-check" }
  ];
  var NANO_N = [
    ["nano", "model", "Gemini Nano", "built into Chrome", "Google's small language model, shipped inside desktop Chrome. Prompts never leave the machine, so there is no server, no API key and no per-token cost.", ["prompt", "tf"]],
    ["prompt", "model", "Prompt API", "LanguageModel", "Chrome's built-in session API. The workbench exposes the parts that matter: session.clone() branching, structured output, prefill, sampling controls, and image and audio input.", ["compact", "stream", "idb", "audio"]],
    ["compact", "model", "Context budgeting", "", "Each chat tracks its own context budget and auto-compacts older turns before the window fills.", ["ls"]],
    ["stream", "model", "Streaming", "AbortController", "Replies stream token by token and can be cancelled mid-generation.", ["md"]],
    ["tf", "open", "Transformers.js", "4.3.2", "Runs open models in the page when Gemini Nano isn't available. Pinned to an exact version and loaded from a CDN.", ["onnx", "worker", "webgpu"]],
    ["onnx", "open", "ONNX weights", "Hugging Face", "Quantized model files fetched from the Hugging Face Hub once.", ["cache"]],
    ["webgpu", "open", "WebGPU / WASM", "", "WebGPU where the device supports it, with an 8-bit CPU build via WebAssembly as the fallback.", []],
    ["worker", "open", "Web Worker", "", "Inference runs off the main thread so the page stays responsive.", []],
    ["cache", "open", "Cache API", "", "Weights are saved in the browser cache so each model downloads once and then works offline.", ["sw"]],
    ["js", "ui", "Vanilla JavaScript", "", "No framework and no build step: plain modules, served as written.", ["md", "audio"]],
    ["md", "ui", "Markdown renderer", "custom", "A small renderer for headings, lists, tables and code. It escapes HTML first, so model output can't inject markup, and it copes with half-streamed code fences.", []],
    ["audio", "ui", "Web Audio", "", "Decodes recorded or uploaded audio for the model's audio input.", []],
    ["sw", "ui", "Service worker + PWA", "", "Installable, and the whole workbench runs offline once the model is on the device.", []],
    ["ls", "store", "localStorage", "", "One record per chat plus a small index for the sidebar, so a long chat never slows the list.", []],
    ["idb", "store", "IndexedDB", "", "Attached images and audio, keyed by chat and media id, stored as they were added.", []],
    ["gh", "host", "GitHub Pages", "", "Static hosting. The page is just files; the intelligence runs in the visitor's browser.", ["cf"]],
    ["cf", "host", "Cloudflare", "DNS + DDoS", "DNS and DDoS protection in front of the site.", []]
  ];

  var SITE_ROWS = [
    { id: "ui", label: "Frontend", sub: "hand-written", icon: "window-stack" },
    { id: "feat", label: "Features", sub: "client-side", icon: "lightning-charge" },
    { id: "host", label: "Hosting & edge", sub: "where it runs", icon: "cloud-check" }
  ];
  var SITE_N = [
    ["html", "ui", "HTML & CSS", "", "Hand-written static pages with no framework and no build step. CSS custom properties drive the light and dark themes, and the cross-page view transitions are pure CSS.", ["css", "js"]],
    ["css", "ui", "Design tokens", "", "The darkroom-terminal look is one small set of variables, so the theme switch is a single attribute.", []],
    ["js", "ui", "Vanilla JavaScript", "", "The ⌘K command palette, theme switch, lightbox and scroll reveals. No dependencies.", ["pal", "gallery"]],
    ["icons", "ui", "Bootstrap Icons", "1.11.3", "The icon font.", []],
    ["fonts", "ui", "Inter + Geist Mono", "", "Text in Inter, code and chrome in Geist Mono, from Google Fonts.", []],
    ["pal", "feat", "Command palette", "⌘K", "Keyboard-first navigation across pages, links and actions.", []],
    ["gallery", "feat", "Live photo gallery", "", "Pulls the portfolio from the southshore.photo JSON API and renders it as a contact sheet with a lightbox.", ["ai"]],
    ["ai", "feat", "On-device AI", "Gemini Nano", "A chat that answers questions about me, running entirely in the visitor's browser.", ["pwa"]],
    ["pwa", "feat", "Service worker + PWA", "", "Installable, with offline support for the AI workbench.", []],
    ["analytics", "feat", "Analytics", "", "PostHog and Google Analytics.", []],
    ["gh", "host", "GitHub Pages", "", "The site is served straight from a GitHub repository, so publishing is a push and there is no server to run.", ["cf"]],
    ["cf", "host", "Cloudflare DNS", "", "DNS for wdmvii.com.", ["ddos"]],
    ["ddos", "host", "DDoS protection", "Cloudflare", "Cloudflare sits in front of the site and absorbs hostile traffic.", []]
  ];

  var DATA = {
    southshore: { rows: SOUTH_ROWS, nodes: SOUTH_N, start: "laravel", pills: ["Laravel 13", "Livewire 4", "Rust → WASM", "Stripe", "Postgres", "Laravel Cloud", "Cloudflare"] },
    nano: { rows: NANO_ROWS, nodes: NANO_N, start: "nano", pills: ["Gemini Nano", "Prompt API", "Transformers.js", "WebGPU", "IndexedDB", "Service worker"] },
    site: { rows: SITE_ROWS, nodes: SITE_N, start: "html", pills: ["HTML + CSS", "Vanilla JS", "GitHub Pages", "Cloudflare"] }
  };

  var uid = 0;
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  function mount(host) {
    var data = DATA[host.getAttribute("data-stack")]; if (!data) return;
    var ROWS = data.rows, N = data.nodes, byId = {};
    N.forEach(function (n) { byId[n[0]] = { id: n[0], row: n[1], name: n[2], ver: n[3], desc: n[4], rel: {} }; });
    N.forEach(function (n) { n[5].forEach(function (o) { if (!byId[o]) throw new Error("stack: unknown id " + o); byId[n[0]].rel[o] = 1; byId[o].rel[n[0]] = 1; }); });
    var id = "stk" + ++uid, sel = data.start, hover = null;
    var d = el("details", "stk"); d.open = host.hasAttribute("data-open");
    var pills = data.pills.map(function (t) { return "<span>" + esc(t) + "</span>"; }).join("");
    d.appendChild(el("summary", "stk-sum",
      '<span class="stk-title"><i class="bi bi-diagram-3"></i> tech stack<small>' + N.length + ' parts</small></span>' +
      '<span class="stk-pills" aria-hidden="true">' + pills + '</span><i class="bi bi-chevron-down stk-chev" aria-hidden="true"></i>'));

    var body = el("div", "stk-body"), map = el("div", "stk-map"), side = el("aside", "stk-side");
    side.setAttribute("aria-live", "polite"); side.id = id + "-d";
    var btns = {};
    ROWS.forEach(function (r) {
      var row = el("div", "stk-row"); row.dataset.row = r.id;
      row.appendChild(el("div", "stk-rl", '<i class="bi bi-' + r.icon + '"></i><b>' + esc(r.label) + '</b><small>' + esc(r.sub) + '</small>'));
      var nodes = el("div", "stk-nodes");
      N.filter(function (n) { return n[1] === r.id; }).forEach(function (n, j) {
        var o = byId[n[0]], b = el("button", "stk-node", '<b>' + esc(o.name) + '</b>' + (o.ver ? '<small>' + esc(o.ver) + '</small>' : ""));
        b.type = "button"; b.style.setProperty("--i", j); b.setAttribute("aria-describedby", side.id);
        b.addEventListener("click", function () { sel = o.id; paint(); });
        b.addEventListener("mouseenter", function () { hover = o.id; paint(true); });
        b.addEventListener("mouseleave", function () { hover = null; paint(true); });
        btns[o.id] = b; nodes.appendChild(b);
      });
      row.appendChild(nodes); map.appendChild(row);
    });
    var hint = el("p", "stk-hint", '<i class="bi bi-cursor"></i> Select any part to see what it connects to.');
    body.appendChild(map); body.appendChild(side); d.appendChild(body); d.appendChild(hint); host.appendChild(d);

    function paint(onlyHighlight) {
      var cur = byId[hover || sel];
      Object.keys(btns).forEach(function (k) {
        var b = btns[k], on = k === cur.id, rel = !!cur.rel[k];
        b.classList.toggle("is-rel", rel); b.classList.toggle("is-dim", !on && !rel); b.classList.toggle("is-cur", on);
        b.setAttribute("aria-pressed", k === sel);
      });
      if (onlyHighlight) return;
      var shown = byId[sel];
      var row = ROWS.filter(function (r) { return r.id === shown.row; })[0];
      var rel = Object.keys(shown.rel).map(function (k) { return byId[k]; });
      side.innerHTML = '<span class="stk-eyebrow"><i class="bi bi-' + row.icon + '"></i> ' + esc(row.label) + '</span>' +
        '<h4>' + esc(shown.name) + (shown.ver ? '<em>' + esc(shown.ver) + '</em>' : "") + '</h4><p>' + esc(shown.desc) + '</p>' +
        (rel.length ? '<div class="stk-conn"><span>connects to</span><div></div></div>' : "");
      var box = side.querySelector(".stk-conn div");
      if (box) rel.forEach(function (o) {
        var c = el("button", "stk-chip", esc(o.name)); c.type = "button";
        c.addEventListener("click", function () { sel = o.id; hover = null; paint(); btns[o.id].focus({ preventScroll: true }); });
        box.appendChild(c);
      });
    }
    paint();
  }

  function init() { [].forEach.call(document.querySelectorAll("[data-stack]"), function (h) { try { mount(h); } catch (e) { if (window.console) console.error(e); } }); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
