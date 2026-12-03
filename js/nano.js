/* Nano — the site-wide client for Chrome's built-in model (Prompt API), and the AI pieces built on it.

   Loaded on every page. It does three things:
   1. Tracks visits locally (count, per-page views, favourite page) and mirrors them to PostHog as properties.
   2. Exposes `window.Nano` — status(), create(), stream(), describeImage() — for any page that wants on-device AI.
   3. Hydrates components from plain attributes, so adding AI to a page is one attribute, not a script:
        <div data-nano-greeting>…the normal bio…</div>        personalised welcome + chat about Will, bio is the fallback
        <div class="sheet" data-nano-gallery>…</div>           "summarize this gallery" for a photo grid
        document 'wdm:lightbox' event                           "describe with AI" in the photo lightbox
   Everything degrades silently: no Prompt API, no model, or a refused download — the page is exactly as it was.
   The model is only downloaded when the visitor clicks an explicit "enable" button. */
(function () {
  "use strict";
  var TXT = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
  var IMG = { expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: TXT.expectedOutputs };
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var esc = function (s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); };
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function store(area, k, v) { try { if (v === undefined) { var r = window[area].getItem(k); return r ? JSON.parse(r) : null; } window[area].setItem(k, JSON.stringify(v)); } catch (e) {} return null; }

  var Nano = window.Nano = {};

  /* ---------- what the assistant knows about Will (only these facts are ever used) ---------- */
  Nano.profile = {
    name: "Will Mercer (Will Mercer VII, online as VII)", location: "Hammond, Louisiana",
    now: [
      { what: "Founding Backend Engineer at QualGent.ai", since: "July 2025", about: "building the backend of QualGent's AI-driven mobile QA platform" },
      { what: "Founder of southshore.photo", since: "October 2026", about: "a photography business on the South Shore of New Orleans (portraits, cars and sport bikes)" }
    ],
    before: { what: "Lead Programmer and DevOps Manager at Hire Dragons (Austin, TX)", from: "June 2019", to: "July 2025", highlights: ["grew from junior to senior developer", "improved application performance by 200-600%", "led internal tools and cross-team integration", "mentored juniors and ran code reviews", "ran a zero-downtime migration of 100,000 MySQL records"] },
    skills: ["Laravel and PHP", "TypeScript and JavaScript", "AWS (EC2, S3, RDS, Lambda, SQS, CloudWatch)", "Docker and CI/CD", "MySQL", "DevOps and security", "code review and mentoring"],
    education: "Hammond High Magnet School (IB World School), diploma, 2013-2017",
    awards: ["Louisiana DECA 1st place (2017)", "customer service certification (2016)", "MS Office Specialist (2013)"],
    projects: ["southshore.photo", "this portfolio (wdmvii.com), with an on-device AI workbench (VII) at /ai", "MBG, a map background generator (map.wdmvii.com)", "a PHP wrapper for the Ramp.com API", "status.wdmvii.com", "a personal blog (blog.wdmvii.com)", "open-source work: Laravel 11 upgrades for laravel-chunk-upload and date-range search in mail-tracker"],
    personal: "Has two cats, Sage and Luna, and a dog, Kush, who appear on the team page as the Chief JOY Officer, Chief Fur-nancial Officer and Chief Information Security Officer. Favourite quote: 'Have fun. Do great work. Always be learning.' (John Romero)",
    contact: "Schedule a call at /contact. Resume at /resume, projects at /projects, photography at /photography."
  };
  Nano.profileSystem = function () {
    return "You are the on-device assistant on Will Mercer's portfolio website. Speak about Will in the third person, warmly and concisely. " +
      "Use ONLY the facts below. If something isn't covered, say you don't know and point to /contact or /resume. Never invent employers, dates, numbers, opinions or private details. " +
      "Keep answers under 90 words unless the visitor asks for detail. Plain text with short paragraphs; no headings.\n\nFACTS:\n" + JSON.stringify(Nano.profile);
  };

  /* ---------- visits: local tally, mirrored to PostHog as properties ---------- */
  var LABELS = { "/": "Home", "/resume": "Resume", "/projects": "Projects", "/photography": "Photography", "/ai": "AI workbench", "/team": "Team", "/contact": "Contact" };
  function pageKey() { var p = location.pathname.replace(/\.html$/, "").replace(/\/index$/, "").replace(/\/$/, ""); return p || "/"; }
  Nano.visitor = (function () {
    var KEY = "wdm:visitor:v1", prev = null, cur = null;
    function track() {
      var d = store("localStorage", KEY) || { first: Date.now(), last: 0, visits: 0, views: 0, pages: {} }, now = Date.now(), p = pageKey();
      prev = { last: d.last, visits: d.visits }; if (p === "/404") { cur = d; return; }
      if (!d.last || now - d.last > 30 * 60 * 1000) d.visits += 1;      // a new visit after 30 quiet minutes
      d.pages[p] = (d.pages[p] || 0) + 1; d.views += 1; d.last = now; cur = d; store("localStorage", KEY, d);
      try { var fav = favorite(d); if (window.posthog && posthog.register) posthog.register({ wdm_visit_count: d.visits, wdm_page_views: d.views, wdm_favorite_page: fav ? fav.path : null, wdm_first_seen: new Date(d.first).toISOString() }); } catch (e) {}
    }
    function favorite(d) {
      var best = null; Object.keys(d.pages).forEach(function (k) { if (k !== "/" && d.pages[k] >= (d.visits > 1 ? 2 : 3) && (!best || d.pages[k] > best.count)) best = { path: k, label: LABELS[k] || k, count: d.pages[k] }; }); return best;
    }
    function summary() {
      var d = cur || store("localStorage", KEY); if (!d) return { visits: 1, returning: false };
      var h = new Date().getHours();
      return { visits: d.visits, returning: d.visits > 1, pageViews: d.views, firstVisit: new Date(d.first).toDateString(), lastVisitDaysAgo: prev && prev.last ? Math.floor((Date.now() - prev.last) / 864e5) : null,
        favoritePage: favorite(d), triedAiWorkbench: !!d.pages["/ai"], looksAtPhotography: !!d.pages["/photography"], localTimeOfDay: h < 5 ? "late night" : h < 12 ? "morning" : h < 18 ? "afternoon" : "evening" };
    }
    return { track: track, summary: summary, favorite: function () { return favorite(cur || store("localStorage", KEY) || { pages: {} }); } };
  })();

  /* ---------- the model ---------- */
  Nano.supported = function () { return window.NanoEngine ? NanoEngine.supported() : "LanguageModel" in self; };
  var statusCache = {};
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  /** Where the model stands: available | downloadable | downloading | unavailable | unsupported.
      Right after a reload Chrome can answer "unavailable" for a moment while its model component wakes up, so an
      "unavailable" text answer is asked again a few times before it is believed (and never cached while it is doubtful). */
  Nano.status = function (kind) {
    kind = kind === "image" ? "image" : "text";
    if (!Nano.supported()) return Promise.resolve("unsupported");
    if (statusCache[kind]) return statusCache[kind];
    var p = (async function () {
      var waits = kind === "text" ? [0, 500, 1400, 3000] : [0], s = "unavailable";
      for (var i = 0; i < waits.length; i++) {
        if (waits[i]) await sleep(waits[i]);
        try { s = await NanoLM.availability(kind === "image" ? IMG : TXT); } catch (e) { s = "unavailable"; }
        if (s !== "unavailable") break;
      }
      if (s === "unavailable") delete statusCache[kind];       // don't remember a doubtful "no"
      return s;
    })();
    return (statusCache[kind] = p);
  };
  /** LanguageModel.create with a couple of retries for the transient failures Chrome gives while it is still starting. */
  Nano.createRaw = async function (opts) {
    for (var i = 0; ; i++) {
      try { return await NanoLM.create(opts); }
      catch (e) {
        var n = e && e.name;
        if (i >= 2 || n === "AbortError" || n === "NotAllowedError" || n === "QuotaExceededError" || n === "NotSupportedError" || n === "SecurityError") throw e;
        await sleep(450 * (i + 1) * (i + 1));
      }
    }
  };
  Nano.create = function (o) {
    o = o || {}; var opts = Object.assign({}, o.image ? IMG : TXT);
    if (o.system) opts.initialPrompts = [{ role: "system", content: o.system }];
    if (o.signal) opts.signal = o.signal;
    if (o.image) opts.lazyLLM = true;   // describing a picture needs only the vision model on the in-browser engine
    if (o.onProgress) opts.monitor = function (m) { m.addEventListener("downloadprogress", function (e) { o.onProgress(e.loaded > 1 ? e.loaded / 100 : e.loaded); }); };
    statusCache = {};
    return Nano.createRaw(opts).then(function (s) { live.push(s); return s; });
  };
  // Release every session when the page goes away, so a hard refresh never starts while the old page still holds the model.
  var live = [];
  addEventListener("pagehide", function () { live.forEach(function (s) { try { s.destroy(); } catch (e) {} }); live = []; });
  /** Streams a reply, working whether the browser sends deltas or the full text so far. Resolves with the final text. */
  /** Reads a ReadableStream chunk by chunk. Safari has no async iterator on streams, so `for await` throws there. */
  async function eachChunk(stream, fn) {
    if (stream && stream[Symbol.asyncIterator]) { for await (var c of stream) fn(c); return; }
    var r = stream.getReader();
    try { for (;;) { var x = await r.read(); if (x.done) break; fn(x.value); } } finally { try { r.releaseLock(); } catch (e) {} }
  }
  Nano.stream = async function (session, input, o) {
    o = o || {}; var acc = "", mode = null, prev = null, po = { signal: o.signal };
    if (o.constraint) po.responseConstraint = o.constraint;
    var stream = session.promptStreaming(input, po);
    await eachChunk(stream, function (chunk) {
      if (mode === null && prev !== null) mode = chunk.length > prev.length && chunk.indexOf(prev) === 0 ? "full" : "delta";
      acc = mode === "delta" ? acc + chunk : chunk; if (prev === null || mode === "full") prev = chunk;
      if (o.onText) o.onText(acc);
    });
    return acc;
  };
  Nano.render = function (text) { return window.GMd ? window.GMd.render(text) : "<p>" + esc(text).replace(/\n\n+/g, "</p><p>").replace(/\n/g, "<br>") + "</p>"; };
  /** Fetches a photo as a Blob (needs the photo host to allow this site — see AllowPublicOrigins). Resolves null if it can't. */
  Nano.imageBlob = function (url) {
    return fetch(url, { mode: "cors" }).then(function (r) { if (!r.ok) throw 0; return r.blob(); }).catch(function () { return null; });
  };

  /* ---------- a tiny "enable on-device AI" opt-in (first use downloads the model, so it needs a click) ---------- */
  function optIn(host, label, done) {
    var b = document.createElement("button"); b.type = "button"; b.className = "nano-optin"; b.innerHTML = '<i class="bi bi-stars"></i> ' + esc(label); host.appendChild(b);
    if (window.NanoEngine && window.HFModels) NanoEngine.info().then(function (i) { if (i && (i.engine === "hf" || i.engine === "webllm") && i.size && !b.disabled) b.innerHTML += ' <small class="nano-size">· ' + HFModels.fmtBytes(i.size) + " one-time, from " + esc(i.source) + "</small>"; }).catch(function () {});
    b.addEventListener("click", async function () {
      b.disabled = true; b.innerHTML = '<span class="nano-spin"></span> Preparing the model…';
      try { var s = await Nano.create({ onProgress: function (p) { b.innerHTML = '<span class="nano-spin"></span> Downloading the model… ' + Math.round(p * 100) + "%"; } }); b.remove(); done(s); }
      catch (e) { b.disabled = false; b.innerHTML = '<i class="bi bi-exclamation-circle"></i> Couldn’t start — try again'; }
    });
  }

  /* ---------- component: personalised greeting + chat about Will ---------- */
  var ASK = ["What does Will do at QualGent?", "Tell me about southshore.photo", "What’s his tech stack?", "How can I work with Will?"];
  function ordinal(n) { var s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  async function mountGreeting(root) {
    var st = await Nano.status(), staticBio = $(".nano-static", root);
    if (st === "unsupported" || st === "unavailable") return;                       // keep the normal bio
    if (st === "downloadable" || st === "downloading") { optIn(root, "Enable the on-device AI intro", function (s) { live(root, s); }); return; }
    if (st === "available") live(root, null);

    async function live(root, existing) {
      var ui = document.createElement("div"); ui.className = "nano-live";
      var vs = Nano.visitor.summary(), fav = vs.favoritePage;
      var chips = [vs.returning ? "visit #" + vs.visits : "first visit"]; if (fav) chips.push("favourite: " + fav.label.toLowerCase());
      ui.innerHTML = '<div class="nano-head"><span class="nano-badge"><i class="bi bi-stars"></i> on-device · VII</span><span class="nano-facts">' + chips.map(function (c) { return "<span>" + esc(c) + "</span>"; }).join("") + "</span></div>" +
        '<div class="nano-text" aria-live="polite"><span class="nano-skel"></span><span class="nano-skel s"></span></div><div class="nano-thread"></div>' +
        '<div class="nano-suggest">' + ASK.map(function (q) { return '<button type="button">' + esc(q) + "</button>"; }).join("") + "</div>" +
        '<form class="nano-ask"><input type="text" placeholder="Ask about Will…" aria-label="Ask about Will" autocomplete="off"><button type="submit" aria-label="Ask"><i class="bi bi-arrow-up"></i></button></form>' +
        '<div class="nano-foot"><button type="button" class="nano-link" data-plain>show the standard bio</button><span>·</span><a class="nano-link" href="/ai?persona=will">open in the workbench</a><span>·</span><span>runs on your device</span></div>';
      root.appendChild(ui); root.classList.add("is-live"); if (staticBio) staticBio.hidden = true;
      $("[data-plain]", ui).addEventListener("click", function () { var on = staticBio.hidden; staticBio.hidden = !on; this.textContent = on ? "hide the standard bio" : "show the standard bio"; });

      var session = existing, busy = false, ctl = null, text = $(".nano-text", ui), thread = $(".nano-thread", ui), input = $("input", ui);
      try { session = session || await Nano.create({ system: Nano.profileSystem() }); } catch (e) { ui.remove(); root.classList.remove("is-live"); if (staticBio) staticBio.hidden = false; return; }
      if (existing) { /* a session made by the opt-in has no system prompt: start one that does */ try { existing.destroy(); } catch (e) {} session = await Nano.create({ system: Nano.profileSystem() }); }

      var cacheKey = "wdm:greet:" + vs.visits + ":" + pageKey() + ":" + (fav ? fav.path : ""), cached = store("sessionStorage", cacheKey);
      if (cached) text.innerHTML = Nano.render(cached);
      else {
        try {
          var prompt = "Write a short welcome (at most 70 words) for this visitor, as the site's assistant.\nVISITOR FACTS: " + JSON.stringify(vs) + "\n" +
            "Rules: If visits is more than 1, say it's their " + ordinal(vs.visits) + " visit, naturally. If favoritePage exists, mention they seem to enjoy the " + (fav ? fav.label : "") + " page. If it's a first visit, just welcome them. " +
            "Then, in two sentences, introduce Will using the FACTS. No lists, no headings, no emoji.";
          var out = await Nano.stream(session, prompt, { onText: function (t) { text.innerHTML = Nano.render(t); } });
          store("sessionStorage", cacheKey, out);
        } catch (e) { ui.remove(); root.classList.remove("is-live"); if (staticBio) staticBio.hidden = false; return; }
      }
      try { if (window.posthog && posthog.capture) posthog.capture("nano_greeting_shown", { visits: vs.visits, favorite: fav && fav.path }); } catch (e) {}

      async function ask(q) {
        q = (q || "").trim(); if (!q || busy) return; busy = true; ctl = new AbortController(); input.value = ""; $(".nano-suggest", ui).hidden = true;
        var u = document.createElement("div"); u.className = "nano-q"; u.textContent = q; thread.appendChild(u);
        var a = document.createElement("div"); a.className = "nano-a"; a.innerHTML = '<span class="nano-skel"></span>'; thread.appendChild(a);
        try { await Nano.stream(session, q, { signal: ctl.signal, onText: function (t) { a.innerHTML = Nano.render(t) + '<span class="nano-caret"></span>'; } }); a.querySelector(".nano-caret") && a.querySelector(".nano-caret").remove(); }
        catch (e) { a.innerHTML = e && e.name === "AbortError" ? a.innerHTML : "<p class=\"muted\">I couldn’t answer that — try the <a href=\"/contact\" target=\"_blank\" rel=\"noopener\">contact page</a>.</p>"; }
        try { if (window.posthog && posthog.capture) posthog.capture("nano_ask", { chars: q.length }); } catch (e) {}
        busy = false; ctl = null; u.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
      }
      $("form", ui).addEventListener("submit", function (e) { e.preventDefault(); ask(input.value); });
      ui.querySelectorAll(".nano-suggest button").forEach(function (b) { b.addEventListener("click", function () { ask(b.textContent); }); });
    }
  }

  /* ---------- component: describe a photo in the lightbox ---------- */
  var PHOTO_SCHEMA = { type: "object", properties: { summary: { type: "string" }, subject: { type: "string" }, light: { type: "string" }, mood: { type: "string" }, composition: { type: "string" }, tags: { type: "array", items: { type: "string" }, maxItems: 6 }, alt_text: { type: "string" }, edit_idea: { type: "string" } }, required: ["summary", "subject", "light", "mood", "composition", "tags", "alt_text", "edit_idea"], additionalProperties: false };
  var describeCtl = null, stepTimer = 0;
  var STEPS = ["Looking at the photo…", "Reading the light and colour…", "Thinking about mood and composition…", "Writing it up…"];
  function words(text) { return text.split(/\s+/).filter(Boolean).map(function (w, i) { return '<span style="--w:' + i + '">' + esc(w) + "</span>"; }).join(" "); }
  function describeCard(r, mode) {
    var tiles = [["bi-bullseye", "Subject", r.subject], ["bi-brightness-high", "Light", r.light], ["bi-emoji-smile", "Mood", r.mood], ["bi-grid-3x3", "Composition", r.composition]].filter(function (x) { return x[2]; });
    return '<div class="nano-res">' +
      '<blockquote class="nano-sum" style="--i:0">' + words(r.summary) + "</blockquote>" +
      '<div class="nano-tiles" style="--i:1">' + tiles.map(function (x) { return '<div class="nano-tile"><i class="bi ' + x[0] + '"></i><small>' + x[1] + "</small><span>" + esc(x[2]) + "</span></div>"; }).join("") + "</div>" +
      ((r.tags || []).length ? '<div class="nano-tags" style="--i:2">' + r.tags.map(function (t) { return "<span>#" + esc(String(t).replace(/^#/, "")) + "</span>"; }).join("") + "</div>" : "") +
      '<div class="nano-alt" style="--i:3"><div><small>Alt text</small><p>' + esc(r.alt_text) + '</p></div><button type="button" class="nano-copy" data-text="' + esc(r.alt_text) + '" aria-label="Copy alt text"><i class="bi bi-clipboard"></i></button></div>' +
      (r.edit_idea ? '<div class="nano-edit" style="--i:4"><i class="bi bi-sliders"></i><div><small>Edit idea</small><p>' + esc(r.edit_idea) + "</p></div></div>" : "") +
      '<div class="nano-foot2" style="--i:5"><span>' + (mode === "meta" ? "Described from the title and tags — the photo itself couldn’t be read here." : "Generated on your device. Nothing was uploaded.") + '</span><button type="button" class="nano-again"><i class="bi bi-arrow-repeat"></i> Again</button></div></div>';
  }
  async function mountDescribe(d) {
    var st = await Nano.status(); if (st === "unsupported" || st === "unavailable") return;
    var lb = d.meta.closest(".lb"); if (lb) lb.classList.remove("nano-busy"); clearInterval(stepTimer);
    if (describeCtl) describeCtl.abort(); describeCtl = null;
    var key = "wdm:describe:" + d.btn.dataset.src, cached = store("sessionStorage", key);
    var box = document.createElement("section"); box.className = "nano-desc"; box.setAttribute("aria-label", "AI description");
    box.innerHTML = '<div class="nano-dh"><span class="nano-spark"><i class="bi bi-stars"></i></span><div><b>AI description</b><small>on-device · VII</small></div></div><button type="button" class="nano-go"><span><i class="bi bi-stars"></i> Describe this photo</span></button><div class="nano-out" aria-live="polite"></div>';
    d.meta.appendChild(box); var go = $(".nano-go", box), out = $(".nano-out", box);
    box.addEventListener("click", function (e) {
      var c = e.target.closest(".nano-copy"); if (c) { try { navigator.clipboard.writeText(c.dataset.text); c.classList.add("ok"); c.innerHTML = '<i class="bi bi-check2"></i>'; setTimeout(function () { c.classList.remove("ok"); c.innerHTML = '<i class="bi bi-clipboard"></i>'; }, 1600); } catch (x) {} return; }
      if (e.target.closest(".nano-again")) { try { sessionStorage.removeItem(key); } catch (x) {} run(); }
    });
    function working(label) {
      var i = 0; out.innerHTML = '<div class="nano-working"><span class="nano-orb"></span><span class="nano-step" id="nano-step">' + esc(label || STEPS[0]) + '</span></div><div class="nano-sk"><span class="nano-skel"></span><span class="nano-skel s"></span><span class="nano-skel m"></span></div>';
      if (label) return; stepTimer = setInterval(function () { var s = $("#nano-step", out); if (!s) return clearInterval(stepTimer); s.classList.add("out"); setTimeout(function () { i = (i + 1) % STEPS.length; s.textContent = STEPS[i]; s.classList.remove("out"); }, 220); }, 2100);
    }
    function done() { clearInterval(stepTimer); if (lb) lb.classList.remove("nano-busy"); }
    async function run() {
      if (describeCtl) describeCtl.abort(); clearInterval(stepTimer); var ctl = describeCtl = new AbortController(), title = d.btn.dataset.title || "", alt = d.btn.dataset.alt || "";
      go.hidden = true; box.classList.add("is-busy"); if (lb) lb.classList.add("nano-busy"); working(st === "available" ? null : "Preparing the model…");
      try {
        var session, mode = "image", blob = null, ist = await Nano.status("image");
        if (ist === "available" || ist === "downloadable") blob = await Nano.imageBlob(d.btn.dataset.src);
        if (blob && ist === "available") session = await Nano.create({ image: true, signal: ctl.signal, system: "You are a thoughtful photography assistant. Describe photographs accurately and specifically; never invent facts that can't be seen." });
        else { mode = "meta"; session = await Nano.create({ signal: ctl.signal, onProgress: function (p) { var s = $("#nano-step", out); if (s) s.textContent = "Downloading the model… " + Math.round(p * 100) + "%"; }, system: "You write careful photo descriptions from the information given. Never invent details beyond it." }); }
        var input = mode === "image" ? [{ role: "user", content: [{ type: "text", value: "Analyse this photograph. Title: " + (title || "untitled") + (alt ? ". Existing alt text: " + alt : "") + ". Keep every field short and concrete." }, { type: "image", value: blob }] }]
          : "Describe a photo from this information. Title: " + (title || "untitled") + ". Alt text: " + (alt || "none") + ". Category: " + (d.btn.dataset.note || "n/a") + ". Keep every field short.";
        var r = JSON.parse(await session.prompt(input, { signal: ctl.signal, responseConstraint: PHOTO_SCHEMA })); session.destroy();
        if (ctl.signal.aborted) return; done(); box.classList.remove("is-busy"); out.innerHTML = describeCard(r, mode); store("sessionStorage", key, { r: r, mode: mode });
        try { if (window.posthog && posthog.capture) posthog.capture("nano_describe_photo", { mode: mode }); } catch (e) {}
      } catch (e) {
        if (e && e.name === "AbortError") return; done(); box.classList.remove("is-busy");
        out.innerHTML = '<div class="nano-fail"><i class="bi bi-exclamation-circle"></i><span>Couldn’t describe this one on your device.</span></div>'; go.hidden = false; go.innerHTML = '<span><i class="bi bi-arrow-repeat"></i> Try again</span>';
      }
    }
    go.addEventListener("click", run);
    if (cached) { go.hidden = true; out.innerHTML = describeCard(cached.r, cached.mode); }
  }

  /* ---------- component: summarize a gallery ---------- */
  async function mountGallery(sheet) {
    var st = await Nano.status(); if (st === "unsupported" || st === "unavailable") return;
    var bar = document.createElement("div"); bar.className = "nano-gal"; bar.innerHTML = '<button type="button" class="nano-go"><i class="bi bi-stars"></i> summarize this gallery</button><span class="nano-hint">on-device · nothing is uploaded</span><div class="nano-out" hidden></div>';
    sheet.parentNode.insertBefore(bar, sheet); var go = $("button", bar), out = $(".nano-out", bar), ctl = null;
    go.addEventListener("click", async function () {
      var frames = [].slice.call(sheet.querySelectorAll(".fr[data-src]")); if (!frames.length) return;
      if (ctl) ctl.abort(); ctl = new AbortController(); out.hidden = false; go.disabled = true; out.innerHTML = '<div class="nano-working"><span class="nano-spin"></span><span id="nano-gstep">Reading ' + frames.length + " photos…</span></div>";
      var list = frames.map(function (f, i) { return (i + 1) + ". " + (f.dataset.title || "untitled") + (f.dataset.alt ? " — " + f.dataset.alt : "") + (f.dataset.note ? " [" + f.dataset.note + "]" : ""); }).join("\n");
      try {
        var s = await Nano.create({ signal: ctl.signal, onProgress: function (p) { var t = $("#nano-gstep", out); if (t) t.textContent = "Downloading the model… " + Math.round(p * 100) + "%"; }, system: "You are a photography curator writing about a portfolio. Use only the photo list you are given; do not invent places, people or camera details." });
        var body = document.createElement("div"); body.className = "nano-prose"; out.innerHTML = ""; out.appendChild(body);
        var txt = await Nano.stream(s, "Here are " + frames.length + " photos from a portfolio:\n" + list + "\n\nIn two short paragraphs, summarize the themes, style and mood of this gallery. Then give three one-line shot-list ideas that would complement it, as a bulleted list.", { signal: ctl.signal, onText: function (t) { body.innerHTML = Nano.render(t); } });
        s.destroy(); try { if (window.posthog && posthog.capture) posthog.capture("nano_gallery_summary", { photos: frames.length }); } catch (e) {}
      } catch (e) { if (!(e && e.name === "AbortError")) out.innerHTML = '<div class="nano-note">Couldn’t summarize the gallery on your device.</div>'; }
      go.disabled = false; go.innerHTML = '<i class="bi bi-arrow-repeat"></i> summarize again';
    });
  }

  /* ---------- boot ---------- */
  Nano.visitor.track();
  document.addEventListener("wdm:lightbox", function (e) { mountDescribe(e.detail); });
  document.addEventListener("DOMContentLoaded", function () {
    var g = $("[data-nano-greeting]"); if (g) mountGreeting(g);
    var s = $("[data-nano-gallery]"); if (s) mountGallery(s);
  });
})();
