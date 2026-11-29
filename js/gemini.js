/* Gemini Nano chat — Chrome's built-in Prompt API (the `LanguageModel` global).
   https://developer.chrome.com/docs/ai/prompt-api
   Runs entirely on-device: streaming replies, download progress, image input when the model supports it,
   personas, a context meter and a diagnostics panel that explains exactly why it can't run when it can't. */
(function () {
  "use strict";
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var TXT = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
  var IMG = { expectedInputs: [{ type: "text", languages: ["en"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

  var PERSONAS = [
    { id: "assistant", name: "Assistant", icon: "stars", system: "You are a concise, friendly assistant running on-device in the user's browser. Answer clearly and directly. Use Markdown, and fenced code blocks for code.",
      ideas: ["Explain how DNS works like I'm new to it", "Give me 5 names for a photography studio", "Summarize the pros and cons of SQLite vs Postgres"] },
    { id: "code", name: "Code helper", icon: "terminal", system: "You are a senior software engineer who specialises in Laravel, PHP, TypeScript, AWS and DevOps. Give correct, minimal, well-explained answers. Always put code in fenced blocks with a language tag, and mention trade-offs briefly.",
      ideas: ["Write a Laravel middleware that rate-limits by API key", "What is a zero-downtime MySQL migration strategy?", "Explain this regex: ^(?=.*\\d)(?=.*[a-z]).{8,}$"] },
    { id: "photo", name: "Photo coach", icon: "camera", system: "You are an encouraging photography coach. Give practical advice on composition, light, exposure, lenses, posing and editing. When the user attaches a photo, critique it specifically: what works, what to improve, and one concrete edit to try.",
      ideas: ["How do I shoot a sport bike at golden hour?", "Best settings for portraits in harsh midday sun?", "Explain the exposure triangle with an example"] },
    { id: "qa", name: "QA analyst", icon: "bug", system: "You are a meticulous mobile QA analyst. Turn feature descriptions into clear test cases (preconditions, steps, expected result) and turn vague bug reports into precise ones. Use tables or numbered lists. Call out edge cases.",
      ideas: ["Write test cases for a login screen with biometric fallback", "Turn this into a bug report: app crashes sometimes when I rotate", "List edge cases for an image upload flow on mobile"] }
  ];

  var S = { session: null, persona: PERSONAS[0], imgOK: false, busy: false, ctl: null, atts: [], avail: "unknown", started: false };
  var log = $("#g-log"), gateEl = $("#g-gate"), form = $("#g-form"), input = $("#g-input"), sendBtn = $("#g-send"), attBox = $("#g-atts"),
      attachBtn = $("#g-attach"), fileInput = $("#g-file"), badge = $("#g-badge"), toastEl = $("#g-toast");
  if (!log) return;

  /* ---------- helpers ---------- */
  function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  var toastT; function toast(msg) { toastEl.textContent = msg; toastEl.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { toastEl.classList.remove("show"); }, 3200); }
  function copy(text, done) { try { navigator.clipboard.writeText(text).then(done, function () {}); } catch (e) {} }
  function atBottom() { return log.scrollHeight - log.scrollTop - log.clientHeight < 80; }
  function toBottom() { log.scrollTop = log.scrollHeight; }

  /* ---------- tiny, safe Markdown ---------- */
  function inline(s) {
    s = esc(s).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*\n]*)\*/g, "$1<em>$2</em>");
    return s;
  }
  function block(text) {
    var out = [], para = [], list = null;
    function fp() { if (para.length) { out.push("<p>" + inline(para.join("\n")).replace(/\n/g, "<br>") + "</p>"); para = []; } }
    function fl() { if (list) { out.push("<" + list.t + ">" + list.items.join("") + "</" + list.t + ">"); list = null; } }
    text.split("\n").forEach(function (line) {
      var h = /^(#{1,4})\s+(.*)/.exec(line), ul = /^\s*[-*•]\s+(.*)/.exec(line), ol = /^\s*\d+[.)]\s+(.*)/.exec(line);
      if (h) { fp(); fl(); out.push('<h4 class="g-h' + h[1].length + '">' + inline(h[2]) + "</h4>"); }
      else if (ul || ol) { fp(); var t = ul ? "ul" : "ol"; if (list && list.t !== t) fl(); list = list || { t: t, items: [] }; list.items.push("<li>" + inline((ul || ol)[1]) + "</li>"); }
      else if (!line.trim()) { fp(); fl(); }
      else { fl(); para.push(line); }
    });
    fp(); fl(); return out.join("");
  }
  function code(lang, body) {
    return '<div class="g-code"><div class="g-code-h"><span>' + esc(lang || "text") + '</span><button type="button" class="g-copy">copy</button></div><pre><code>' + esc(body.replace(/\n$/, "")) + "</code></pre></div>";
  }
  function md(src) {
    var out = "", last = 0, re = /```([\w+#.-]*)[ \t]*\n?([\s\S]*?)(```|$)/g, m;
    while ((m = re.exec(src))) { out += block(src.slice(last, m.index)) + code(m[1], m[2]); last = re.lastIndex; }
    return out + block(src.slice(last));
  }

  /* ---------- diagnostics ---------- */
  var diagEl = $("#g-diag"), diagRows = {};
  function diag(key, label, value, state) {
    var row = diagRows[key];
    if (!row) { row = diagRows[key] = el("li"); diagEl.appendChild(row); }
    row.className = state || ""; row.innerHTML = '<i class="bi bi-' + (state === "ok" ? "check-circle-fill" : state === "bad" ? "x-circle-fill" : state === "warn" ? "exclamation-circle-fill" : "circle") + '"></i><span>' + esc(label) + "</span><b>" + esc(value) + "</b>";
  }
  function chromeVersion() {
    try { var b = (navigator.userAgentData && navigator.userAgentData.brands || []).filter(function (x) { return /Google Chrome|Chromium/.test(x.brand) && x.brand !== "Not A;Brand"; }); if (b.length) return { name: b[0].brand, v: +b[0].version }; } catch (e) {}
    var m = /Chrome\/(\d+)/.exec(navigator.userAgent); return m ? { name: "Chrome", v: +m[1] } : null;
  }
  function setBadge(text, state) { badge.className = "tag " + (state === "ok" ? "live" : ""); badge.innerHTML = '<i class="dot ' + (state === "ok" ? "on" : state === "bad" ? "off" : "") + '"></i> ' + esc(text); }

  /* ---------- gate (everything that is not the chat) ---------- */
  function gate(html) { gateEl.innerHTML = html; gateEl.hidden = false; log.hidden = true; form.hidden = true; }
  function chat() { gateEl.hidden = true; log.hidden = false; form.hidden = false; }
  function reqList() {
    return '<ul class="g-req"><li><b>Desktop Chrome</b> — listed for version 148 on the web. Windows 10/11, macOS 13+, Linux, or ChromeOS on a Chromebook Plus. Not Android or iOS.</li>' +
      "<li><b>Disk</b> — at least 22 GB free on the Chrome profile volume.</li><li><b>Hardware</b> — a GPU with more than 4 GB of VRAM, or 16 GB RAM and 4+ CPU cores.</li>" +
      "<li><b>Network</b> — an unmetered connection for the one-time model download.</li></ul>";
  }
  function helpBlock() {
    return '<p class="muted">Already on Chrome? Paste these into the address bar:</p><div class="g-cmds">' +
      '<button type="button" class="btn btn-sm" data-copy="chrome://on-device-internals"><i class="bi bi-clipboard"></i> chrome://on-device-internals</button>' +
      '<button type="button" class="btn btn-sm" data-copy="chrome://flags/#prompt-api-for-gemini-nano"><i class="bi bi-clipboard"></i> chrome://flags/#prompt-api-for-gemini-nano</button>' +
      '<button type="button" class="btn btn-sm" data-copy="chrome://flags/#optimization-guide-on-device-model"><i class="bi bi-clipboard"></i> …#optimization-guide-on-device-model</button></div>' +
      '<p class="muted" style="margin-top:10px">The first shows the model status and size; flag names change between versions, so only touch them if the model never shows up. <a href="https://developer.chrome.com/docs/ai/prompt-api" target="_blank" rel="noopener">Read the Prompt API docs ↗</a></p>';
  }

  /* ---------- session ---------- */
  function progress(loaded) {
    var p = Math.max(0, Math.min(1, loaded > 1 ? loaded / 100 : loaded)), bar = $("#g-dl-bar"), txt = $("#g-dl-txt");
    if (bar) bar.style.width = (p * 100).toFixed(1) + "%"; if (txt) txt.textContent = (p * 100).toFixed(0) + "%";
  }
  function meter() {
    var s = S.session; if (!s) return;
    var u = s.contextUsage != null ? s.contextUsage : s.inputUsage, w = s.contextWindow != null ? s.contextWindow : s.inputQuota;
    if (u == null || !w) { $("#g-meter-txt").textContent = "—"; return; }
    var p = Math.min(100, (u / w) * 100); $("#g-meter-bar").style.width = p + "%"; $("#g-meter-bar").parentNode.classList.toggle("hot", p > 80);
    $("#g-meter-txt").textContent = u.toLocaleString() + " / " + w.toLocaleString() + " tokens";
  }
  async function newSession() {
    if (S.session) { try { S.session.destroy(); } catch (e) {} S.session = null; }
    var o = Object.assign({}, S.imgOK ? IMG : TXT, {
      initialPrompts: [{ role: "system", content: S.persona.system }],
      monitor: function (m) { m.addEventListener("downloadprogress", function (e) { progress(e.loaded); }); }
    });
    S.session = await LanguageModel.create(o);
    S.session.addEventListener("contextoverflow", function () { toast("Context is full — the oldest messages were dropped."); });
    meter();
  }
  function emptyState() {
    log.innerHTML = "";
    var e = el("div", "g-empty", '<div class="g-orb"></div><h2>Gemini Nano <span class="acc">· ' + esc(S.persona.name.toLowerCase()) + '</span></h2><p class="muted">Runs on your device. Nothing you type leaves this tab.' + (S.imgOK ? " Attach a photo to ask about it." : "") + '</p><div class="g-ideas"></div>');
    S.persona.ideas.forEach(function (t) { var b = el("button", "g-idea", esc(t)); b.type = "button"; b.addEventListener("click", function () { send(t); }); $(".g-ideas", e).appendChild(b); });
    log.appendChild(e);
  }
  async function start() {
    try {
      gate('<div class="g-state"><div class="g-spin"></div><h2>Loading the model…</h2><p class="muted" id="g-dl-line">Starting a session.</p><div class="g-dl"><i id="g-dl-bar"></i></div><div class="mono muted" id="g-dl-txt"></div></div>');
      await newSession(); S.started = true; chat(); emptyState(); setBadge("model ready · on-device", "ok"); diag("model", "Model", "ready", "ok"); input.focus();
    } catch (e) { fail(e); }
  }
  function fail(e) {
    var msg = (e && e.message) || String(e);
    setBadge("error", "bad"); diag("model", "Model", (e && e.name) || "error", "bad");
    gate('<div class="g-state"><i class="bi bi-exclamation-triangle g-ico"></i><h2>Couldn’t start the model</h2><p class="muted">' + esc(msg) + '</p><div class="g-cmds"><button class="btn btn-p" type="button" id="g-retry">try again</button></div></div>');
    var r = $("#g-retry"); if (r) r.addEventListener("click", start);
  }

  /* ---------- sending ---------- */
  function setBusy(b) { S.busy = b; sendBtn.innerHTML = b ? '<i class="bi bi-stop-fill"></i>' : '<i class="bi bi-arrow-up"></i>'; sendBtn.setAttribute("aria-label", b ? "Stop" : "Send"); log.setAttribute("aria-busy", b); }
  function addMsg(role) {
    var d = el("div", "g-msg " + role, '<div class="g-av">' + (role === "user" ? "you" : "nano") + '</div><div class="g-body"></div>'); log.appendChild(d); return $(".g-body", d);
  }
  function addAtt(files) {
    [].slice.call(files).filter(function (f) { return /^image\//.test(f.type); }).slice(0, 4 - S.atts.length).forEach(function (f) { S.atts.push({ blob: f, url: URL.createObjectURL(f) }); });
    drawAtts();
  }
  function drawAtts() {
    attBox.innerHTML = ""; attBox.hidden = !S.atts.length;
    S.atts.forEach(function (a, i) {
      var c = el("div", "g-att", '<img alt="Attached image" src="' + a.url + '"><button type="button" aria-label="Remove image"><i class="bi bi-x"></i></button>');
      $("button", c).addEventListener("click", function () { URL.revokeObjectURL(a.url); S.atts.splice(i, 1); drawAtts(); }); attBox.appendChild(c);
    });
  }
  async function send(text) {
    if (S.busy) return;
    text = (text == null ? input.value : text).trim(); var atts = S.atts.slice();
    if ((!text && !atts.length) || !S.session) return;
    if (!text) text = "Describe this image.";
    var empty = $(".g-empty", log); if (empty) empty.remove();

    var ub = addMsg("user"); ub.innerHTML = atts.map(function (a) { return '<img class="g-pic" alt="Attached image" src="' + a.url + '">'; }).join("") + "<p>" + esc(text).replace(/\n/g, "<br>") + "</p>";
    var ab = addMsg("ai"); ab.innerHTML = '<span class="g-typing"><i></i><i></i><i></i></span>'; toBottom();
    input.value = ""; input.style.height = ""; S.atts = []; attBox.hidden = true; attBox.innerHTML = "";

    S.ctl = new AbortController(); setBusy(true);
    var acc = "", mode = null, prev = null, raf = 0, stopped = false, failed = false;
    function paint() { raf = 0; var stick = atBottom(); ab.innerHTML = md(acc) + '<span class="g-caret"></span>'; if (stick) toBottom(); }
    try {
      var payload = atts.length ? [{ role: "user", content: [{ type: "text", value: text }].concat(atts.map(function (a) { return { type: "image", value: a.blob }; })) }] : text;
      var stream = S.session.promptStreaming(payload, { signal: S.ctl.signal });
      for await (var chunk of stream) {
        // Streams have been specified both as deltas and as the full text so far: detect which, once.
        if (mode === null && prev !== null) mode = chunk.length > prev.length && chunk.indexOf(prev) === 0 ? "full" : "delta";
        if (mode === "full") acc = chunk; else if (mode === "delta") acc += chunk; else acc = chunk;
        if (prev === null) prev = chunk; else if (mode === "full") prev = chunk;
        if (!raf) raf = requestAnimationFrame(paint);
      }
    } catch (e) {
      if (e && e.name === "AbortError") stopped = true;
      else { failed = true; acc += (acc ? "\n\n" : "") + "⚠️ " + (e && e.name === "QuotaExceededError" ? "That message is too large for the model's context window. Try a shorter one, or start a new chat." : (e && e.message) || "Something went wrong."); }
    }
    if (raf) cancelAnimationFrame(raf);
    ab.innerHTML = md(acc || (stopped ? "_(stopped)_" : "")) + (stopped && acc ? '<p class="muted mono">— stopped</p>' : "");
    if (acc && !failed) { var tools = el("div", "g-tools", '<button type="button" class="g-copy-msg"><i class="bi bi-clipboard"></i> copy</button>'); $("button", tools).addEventListener("click", function (ev) { copy(acc, function () { ev.currentTarget.innerHTML = '<i class="bi bi-check2"></i> copied'; }); }); ab.appendChild(tools); }
    S.ctl = null; setBusy(false); meter(); input.focus(); toBottom();
  }

  /* ---------- wiring ---------- */
  form.addEventListener("submit", function (e) { e.preventDefault(); if (S.busy && S.ctl) S.ctl.abort(); else send(); });
  input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!S.busy) send(); } });
  input.addEventListener("input", function () { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 180) + "px"; });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && S.busy && S.ctl) S.ctl.abort(); });
  attachBtn.addEventListener("click", function () { fileInput.click(); });
  fileInput.addEventListener("change", function () { addAtt(fileInput.files); fileInput.value = ""; });
  input.addEventListener("paste", function (e) { var f = [].slice.call(e.clipboardData.files || []); if (f.length && S.imgOK) { e.preventDefault(); addAtt(f); } });
  ["dragover", "drop"].forEach(function (t) { $(".g-main").addEventListener(t, function (e) { if (!S.imgOK || !e.dataTransfer) return; e.preventDefault(); if (t === "drop") addAtt(e.dataTransfer.files); }); });
  log.addEventListener("click", function (e) {
    var b = e.target.closest(".g-copy"); if (!b) return;
    copy($("code", b.closest(".g-code")).textContent, function () { b.textContent = "copied"; setTimeout(function () { b.textContent = "copy"; }, 1500); });
  });
  document.addEventListener("click", function (e) {
    var c = e.target.closest("[data-copy]"); if (!c) return;
    copy(c.dataset.copy, function () { toast("Copied — paste it into a new tab."); });
  });
  $("#g-new").addEventListener("click", async function () {
    if (S.busy && S.ctl) S.ctl.abort(); if (!S.started) return;
    try { await newSession(); emptyState(); toast("New chat."); } catch (e) { fail(e); }
  });

  var pbox = $("#g-personas");
  PERSONAS.forEach(function (p) {
    var b = el("button", "g-persona" + (p === S.persona ? " on" : ""), '<i class="bi bi-' + p.icon + '"></i>' + esc(p.name)); b.type = "button"; b.setAttribute("role", "radio"); b.setAttribute("aria-checked", p === S.persona);
    b.addEventListener("click", async function () {
      if (p === S.persona) return; if (S.busy && S.ctl) S.ctl.abort();
      S.persona = p; [].forEach.call(pbox.children, function (c, i) { var on = PERSONAS[i] === p; c.classList.toggle("on", on); c.setAttribute("aria-checked", on); });
      if (S.started) { try { await newSession(); emptyState(); } catch (e) { fail(e); } }
    }); pbox.appendChild(b);
  });

  /* ---------- boot ---------- */
  async function init() {
    var cv = chromeVersion();
    diag("browser", "Browser", cv ? cv.name.replace("Google ", "") + " " + cv.v : "not Chrome", cv && cv.v >= 148 ? "ok" : cv ? "warn" : "bad");
    diag("secure", "Secure context", window.isSecureContext ? "https" : "no", window.isSecureContext ? "ok" : "bad");
    if (!("LanguageModel" in self)) {
      diag("api", "Prompt API", "missing", "bad"); setBadge("not supported in this browser", "bad");
      gate('<div class="g-state"><i class="bi bi-cpu g-ico"></i><h2>This browser can’t run Gemini Nano yet</h2><p class="muted">The page uses Chrome’s built-in <code>LanguageModel</code> API, which isn’t available here. What it needs:</p>' + reqList() + helpBlock() + "</div>");
      return;
    }
    diag("api", "Prompt API", "present", "ok");
    try { S.avail = await LanguageModel.availability(TXT); } catch (e) { S.avail = "unavailable"; }
    try { S.imgOK = (await LanguageModel.availability(IMG)) !== "unavailable"; } catch (e) { S.imgOK = false; }
    diag("avail", "Text model", S.avail, S.avail === "available" ? "ok" : S.avail === "unavailable" ? "bad" : "warn");
    diag("img", "Image input", S.imgOK ? "supported" : "no", S.imgOK ? "ok" : "warn");
    attachBtn.hidden = !S.imgOK;

    if (S.avail === "available") { setBadge("model installed", "ok"); start(); }
    else if (S.avail === "downloadable" || S.avail === "downloading") {
      setBadge(S.avail === "downloading" ? "downloading model…" : "model not downloaded", "warn");
      gate('<div class="g-state"><i class="bi bi-cloud-arrow-down g-ico"></i><h2>Download Gemini Nano</h2><p class="muted">Chrome keeps one copy of the model on your device and shares it between sites. It’s a one-time download (several GB) and then works offline. Use an unmetered connection.</p><div class="g-dl"><i id="g-dl-bar"></i></div><div class="mono muted" id="g-dl-txt"></div><div class="g-cmds"><button class="btn btn-p" type="button" id="g-dl"><i class="bi bi-download"></i> ' + (S.avail === "downloading" ? "resume download" : "download &amp; start") + "</button></div></div>");
      $("#g-dl").addEventListener("click", function () { start(); });
    } else {
      setBadge("unavailable on this device", "bad");
      gate('<div class="g-state"><i class="bi bi-cpu g-ico"></i><h2>Chrome says this device can’t run it</h2><p class="muted">The API is present, but <code>LanguageModel.availability()</code> returned <code>unavailable</code>. That usually means the hardware or disk requirements aren’t met, or the model component hasn’t been enabled:</p>' + reqList() + helpBlock() + "</div>");
    }
  }
  init();
})();
