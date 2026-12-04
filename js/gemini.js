/* Gemini Nano workbench — everything Chrome's built-in Prompt API (`LanguageModel`) offers, on-device.
   https://developer.chrome.com/docs/ai/prompt-api

   - availability() / create() with download progress and abort
   - initialPrompts (system prompt + replayed history), expectedInputs/Outputs (languages, image, audio)
   - prompt() and promptStreaming(), append(), measureContextUsage(), contextUsage / contextWindow, contextoverflow
   - clone() (branch a chat), destroy(), AbortSignal everywhere
   - responseConstraint (JSON Schema or RegExp) + omitResponseConstraintInput, assistant prefill (prefix: true)
   - samplingMode (web) and topK / temperature via params() (extensions), shown when the browser supports them
   - multimodal input: images and audio (file or microphone)
   On top: localStorage chat history with a separate context budget per chat, and auto/manual compaction. */
(function () {
  "use strict";
  var Store = window.GStore, Md = window.GMd;
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return [].slice.call((c || document).querySelectorAll(s)); };
  var esc = Md.esc;
  if (!$("#g-log")) return;

  var LANGS = [["en", "English"], ["ja", "日本語"], ["es", "Español"], ["de", "Deutsch"], ["fr", "Français"]];
  var SAMPLING = ["most-predictable", "predictable", "slightly-predictable", "balanced", "slightly-creative", "creative", "most-creative"];
  var PERSONAS = [
    { id: "will", name: "About Will", icon: "person-badge", system: window.Nano ? Nano.profileSystem() : "You are an assistant that answers questions about Will Mercer, a software engineer and photographer.",
      ideas: ["Give me the 30-second version of Will", "What did Will do at Hire Dragons?", "What kind of photography does he shoot?"] },
    { id: "assistant", name: "Assistant", icon: "stars", system: "You are a concise, friendly assistant running on-device in the user's browser. Answer clearly and directly. Use Markdown, and fenced code blocks for code.",
      ideas: ["Explain how DNS works like I'm new to it", "Give me 5 names for a photography studio", "Summarize the pros and cons of SQLite vs Postgres"] },
    { id: "code", name: "Code helper", icon: "terminal", system: "You are a senior software engineer who specialises in Laravel, PHP, TypeScript, AWS and DevOps. Give correct, minimal, well-explained answers. Always put code in fenced blocks with a language tag, and mention trade-offs briefly.",
      ideas: ["Write a Laravel middleware that rate-limits by API key", "What is a zero-downtime MySQL migration strategy?", "Explain this regex: ^(?=.*\\d)(?=.*[a-z]).{8,}$"] },
    { id: "photo", name: "Photo coach", icon: "camera", system: "You are an encouraging photography coach. Give practical advice on composition, light, exposure, lenses, posing and editing. When the user attaches a photo, critique it specifically: what works, what to improve, and one concrete edit to try.",
      ideas: ["How do I shoot a sport bike at golden hour?", "Best settings for portraits in harsh midday sun?", "Explain the exposure triangle with an example"] },
    { id: "qa", name: "QA analyst", icon: "bug", system: "You are a meticulous mobile QA analyst. Turn feature descriptions into clear test cases (preconditions, steps, expected result) and turn vague bug reports into precise ones. Use tables or numbered lists. Call out edge cases.",
      ideas: ["Write test cases for a login screen with biometric fallback", "Turn this into a bug report: app crashes sometimes when I rotate", "List edge cases for an image upload flow on mobile"] }
  ];
  PERSONAS.push(PERSONAS.shift());   // "About Will" last, so Assistant stays the default
  var PRESETS = {
    schema: [
      ["Yes / no", { type: "boolean" }],
      ["Sentiment", { type: "object", properties: { sentiment: { enum: ["positive", "neutral", "negative"] }, confidence: { type: "number" }, reason: { type: "string" } }, required: ["sentiment", "confidence", "reason"], additionalProperties: false }],
      ["Tags", { type: "object", properties: { tags: { type: "array", items: { type: "string" }, maxItems: 5 } }, required: ["tags"], additionalProperties: false }],
      ["Test case", { type: "object", properties: { title: { type: "string" }, preconditions: { type: "array", items: { type: "string" } }, steps: { type: "array", items: { type: "string" } }, expected: { type: "string" } }, required: ["title", "steps", "expected"], additionalProperties: false }]
    ],
    regex: [["Email", "[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}"], ["ISO date", "\\d{4}-\\d{2}-\\d{2}"], ["Hex colour", "#[0-9a-fA-F]{6}"]]
  };

  /* ---------- state ---------- */
  var caps = { api: false, avail: "unknown", img: false, audio: false, params: null, sampling: null, win: 0, measure: false };
  var S = { chat: null, live: new Map(), busy: false, ctl: null, atts: [], ready: false, rec: null, createCtl: null, panelTab: null };
  var ui = {};
  ["log", "form", "input", "send", "atts", "attach", "mic", "file", "banner", "title", "chips", "hint", "list", "search", "toast", "panel", "hist"].forEach(function (k) { ui[k] = $("#g-" + k); });

  /* ---------- helpers ---------- */
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  /** LanguageModel.create, retried a couple of times: right after a (hard) reload Chrome can fail transiently while it is still starting. */
  async function createRetry(o) {
    for (var i = 0; ; i++) {
      try { return await NanoLM.create(o); }
      catch (e) {
        var n = e && e.name;
        if (i >= 2 || n === "AbortError" || n === "NotAllowedError" || n === "QuotaExceededError" || n === "NotSupportedError" || n === "SecurityError") throw e;
        await sleep(450 * (i + 1) * (i + 1));
      }
    }
  }
  /** Chrome may answer "unavailable" for a moment after a reload while its model component wakes up: ask again before believing it. */
  async function availabilityRetry(opts, waits) {
    var s = "unavailable";
    waits = waits || [0, 500, 1400, 3000]; for (var i = 0; i < waits.length; i++) {
      if (waits[i]) await sleep(waits[i]);
      try { s = await NanoLM.availability(opts); } catch (e) { s = "unavailable"; }
      if (s !== "unavailable") break;
    }
    return s;
  }
  // Let go of every session when the page goes away, so a hard refresh never starts while the old page still holds the model.
  addEventListener("pagehide", function () { S.live.forEach(function (l) { try { l.session.destroy(); } catch (e) {} }); S.live.clear(); });
  var toastT;
  function toast(msg, action) {
    ui.toast.innerHTML = esc(msg) + (action ? ' <button type="button">' + esc(action.label) + "</button>" : "");
    if (action) $("button", ui.toast).addEventListener("click", function () { ui.toast.classList.remove("show"); action.run(); });
    ui.toast.classList.add("show"); clearTimeout(toastT); toastT = setTimeout(function () { ui.toast.classList.remove("show"); }, action ? 7000 : 3200);
  }
  function copy(text, done) { try { navigator.clipboard.writeText(text).then(done, function () {}); } catch (e) {} }
  function fmt(n) { return Math.round(n).toLocaleString(); }
  function ago(t) {
    var s = (Date.now() - t) / 1000; if (s < 60) return "now"; if (s < 3600) return Math.floor(s / 60) + "m"; if (s < 86400) return Math.floor(s / 3600) + "h"; return Math.floor(s / 86400) + "d";
  }
  /* Follow the newest text only while the reader is at the bottom: scroll up and it lets go (a "latest" button appears),
     scroll back down or press the button and it follows again. The log never animates its scroll, so manual scrolling
     is never fought by an animation while text streams in. */
  function gap() { return ui.log.scrollHeight - ui.log.scrollTop - ui.log.clientHeight; }
  function atBottom() { return S.stick !== false; }
  function toBottom(force) { if (force) S.stick = true; if (S.stick !== false || force) { ui.log.scrollTop = ui.log.scrollHeight; jumpBtn(); } }
  function jumpBtn() { var j = $("#g-jump"); if (j) j.hidden = gap() < 160 || !S.busy; }
  function snapScroll(body) { return $$("pre", body).map(function (p) { return p.scrollLeft; }); }
  function applyScroll(body, s) { $$("pre", body).forEach(function (p, i) { if (s[i]) p.scrollLeft = s[i]; }); }
  function pref(k, d) { var v = Store.prefs()[k]; return v === undefined ? d : v; }
  function persona(id) { return PERSONAS.filter(function (p) { return p.id === id; })[0] || null; }
  function dl(name, text, type) { var a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type: type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  function save(chat) { if (!Store.save(chat || S.chat)) storageWarn(); renderList(); storageInfo(); }
  var warned = false;
  function storageWarn() { if (!warned) { warned = true; toast("Browser storage is full or blocked — this chat is kept in memory only. Export it to keep it."); } }

  /* ---------- diagnostics ---------- */
  var diagEl = $("#g-diag"), diagRows = {};
  function diag(key, label, value, state) {
    var row = diagRows[key] || (diagRows[key] = diagEl.appendChild(el("li")));
    row.className = state || "";
    row.innerHTML = '<i class="bi bi-' + (state === "ok" ? "check-circle-fill" : state === "bad" ? "x-circle-fill" : state === "warn" ? "exclamation-circle-fill" : "circle") + '"></i><span>' + esc(label) + "</span><b>" + esc(value) + "</b>";
  }
  function chromeVersion() {
    try { var b = (navigator.userAgentData && navigator.userAgentData.brands || []).filter(function (x) { return /Google Chrome|Chromium/.test(x.brand) && x.brand !== "Not A;Brand"; }); if (b.length) return { name: b[0].brand.replace("Google ", ""), v: +b[0].version }; } catch (e) {}
    var m = /Chrome\/(\d+)/.exec(navigator.userAgent); return m ? { name: "Chrome", v: +m[1] } : null;
  }
  function setBadge(text, state) { var b = $("#g-badge"); if (!b) return; b.className = "tag " + (state === "ok" ? "live" : ""); b.innerHTML = '<i class="dot ' + (state === "ok" ? "on" : state === "bad" ? "off" : "") + '"></i> ' + esc(text); }

  /* ---------- model options ---------- */
  function inputTypes(chat, withMedia) {
    var langs = ["en"]; if (chat.langIn && chat.langIn !== "en") langs.push(chat.langIn);
    var t = [{ type: "text", languages: langs }];
    if (withMedia !== false) { if (caps.img) t.push({ type: "image" }); if (caps.audio) t.push({ type: "audio" }); }
    return t;
  }
  function baseOpts(chat) {
    var st = chat.settings, o = { expectedInputs: inputTypes(chat), expectedOutputs: [{ type: "text", languages: [chat.langOut || "en"] }] };
    if (st.samplingMode) o.samplingMode = st.samplingMode;
    if (caps.params && st.topK != null && st.temperature != null) { o.topK = st.topK; o.temperature = st.temperature; }
    return o;
  }
  function systemText(chat) {
    var p = persona(chat.persona), base = chat.system || (p ? p.system : persona("assistant").system);
    return chat.summary ? base + "\n\nSummary of the earlier part of this conversation (it already happened; treat it as memory):\n" + chat.summary : base;
  }
  /** The conversation as prompts for a fresh session. Attached images and audio are read back from the media store at
      full quality (nothing was ever resized), so a reopened chat still lets the model see and hear what you attached. */
  async function historyParts(chat) {
    var out = [];
    for (var i = 0; i < chat.messages.length; i++) {
      var m = chat.messages[i]; if (m.compacted || m.error || !m.text) continue; if (!out.length && m.role !== "user") continue;
      var extra = (m.files || []).map(function (f) { return "\n\n--- Attached file: " + f.name + (f.truncated ? " (truncated)" : "") + " ---\n" + f.text; }).join("") + (m.tools && m.tools.length && window.NanoTools ? NanoTools.note(m.tools) : ""), parts = [], lost = 0, kinds = m.media || [];
      for (var k = 0; k < kinds.length; k++) {
        var md = kinds[k], usable = (md.kind === "image" && caps.img) || (md.kind === "audio" && caps.audio), blob = usable ? await Store.media.get(chat.id, md.id) : null;
        if (blob) parts.push({ type: md.kind, value: blob }); else lost++;
      }
      lost += (m.images ? m.images.length : 0) + (m.audio && !kinds.some(function (x) { return x.kind === "audio"; }) ? 1 : 0);   // saved by an older version: only a thumbnail was kept
      var txt = m.text + extra + (lost ? "\n[" + lost + " attachment(s) were here and are no longer available]" : "");
      out.push({ role: m.role, content: parts.length ? [{ type: "text", value: txt }].concat(parts) : txt });
    }
    return out;
  }
  function sigOf(chat) { var st = chat.settings; return JSON.stringify([systemText(chat), chat.langIn, chat.langOut, st.samplingMode, st.topK, st.temperature, caps.img, caps.audio, S.engine ? S.engine.engine + ":" + (S.engine.id || "") : ""]); }
  function effWin(chat, win) { var b = chat.settings.budget; return win ? (b ? Math.min(b, win) : win) : 0; }

  function liveOf(chat) { var l = S.live.get(chat.id); return l && l.session; }
  function drop(id) { var l = S.live.get(id); if (l) { try { l.session.destroy(); } catch (e) {} S.live.delete(id); } }
  function evict(keepId) {
    while (S.live.size >= 3) { var k = null; S.live.forEach(function (v, id) { if (k === null && id !== keepId) k = id; }); if (k === null) break; drop(k); }
  }
  /** One session per chat, built once even if two things ask at the same moment (a send and a background rebuild). */
  function ensureSession(chat, monitor) {
    var l = S.live.get(chat.id); if (l && l.sig === sigOf(chat)) return Promise.resolve(l.session);
    S.building = S.building || {}; if (S.building[chat.id]) return S.building[chat.id];
    var p = buildSession(chat, monitor); S.building[chat.id] = p;
    var done = function () { delete S.building[chat.id]; }; p.then(done, done); return p;
  }
  async function buildSession(chat, monitor) {
    var sig = sigOf(chat), l = S.live.get(chat.id);
    if (l && l.sig === sig) return l.session;
    drop(chat.id); evict(chat.id);
    var o = baseOpts(chat); o.initialPrompts = [{ role: "system", content: systemText(chat) }].concat(await historyParts(chat));
    if (monitor) o.monitor = function (m) { m.addEventListener("downloadprogress", function (e) { monitor(e.loaded); }); };
    if (S.createCtl) o.signal = S.createCtl.signal;
    var session = await createRetry(o);
    session.addEventListener("contextoverflow", function () {
      chat.overflowed = true; toast("Context overflowed — Chrome dropped the oldest messages.", { label: "compact", run: function () { compact(chat); } });
    });
    S.live.set(chat.id, { session: session, sig: sig });
    caps.win = session.contextWindow || caps.win; caps.measure = typeof session.measureContextUsage === "function" || typeof session.measureInputUsage === "function";
    caps.sampling = "samplingMode" in session ? true : (caps.sampling === null ? false : caps.sampling);
    syncUsage(chat, session); if (chat === S.chat) { drawMeters(); syncPanel(); }
    return session;
  }
  function usageOf(s) { return s.contextUsage != null ? s.contextUsage : (s.inputUsage || 0); }
  function windowOf(s) { return s.contextWindow != null ? s.contextWindow : (s.inputQuota || 0); }
  function syncUsage(chat, s) { chat.usage = { used: usageOf(s), win: windowOf(s), eff: effWin(chat, windowOf(s)) }; }
  async function measure(s, input, opts) {
    try { var f = s.measureContextUsage || s.measureInputUsage; return f ? await f.call(s, input, opts) : null; } catch (e) { return null; }
  }

  /* ---------- sidebar ---------- */
  function renderList() {
    var q = (ui.search.value || "").toLowerCase(), items = Store.list().filter(function (c) { return !q || c.title.toLowerCase().indexOf(q) > -1; });
    ui.list.innerHTML = "";
    if (!items.length) ui.list.innerHTML = '<div class="g-none muted">' + (q ? "No chats match." : "No chats yet.") + "</div>";
    items.forEach(function (c) {
      var p = persona(c.persona), pct = c.eff ? Math.min(100, (c.used / c.eff) * 100) : 0;
      var row = el("div", "g-chat" + (S.chat && c.id === S.chat.id ? " on" : ""),
        '<button type="button" class="g-chat-main"><i class="bi bi-' + (p ? p.icon : "chat") + '"></i><span class="g-chat-t">' + esc(c.title) + '</span><small>' + ago(c.updated) + '</small></button>' +
        '<div class="g-chat-meter' + (pct > 80 ? " hot" : "") + '" title="' + fmt(c.used || 0) + " / " + fmt(c.eff || 0) + ' tokens"><i style="width:' + pct + '%"></i></div>' +
        '<div class="g-chat-act"><button type="button" data-a="pin" aria-label="Pin" title="Pin"><i class="bi bi-pin' + (c.pinned ? "-fill" : "") + '"></i></button><button type="button" data-a="del" aria-label="Delete" title="Delete"><i class="bi bi-trash"></i></button></div>');
      $(".g-chat-main", row).addEventListener("click", function () { openChat(c.id); closePanels(); });
      $("[data-a=pin]", row).addEventListener("click", function () { var ch = Store.get(c.id); if (ch) { ch.pinned = !ch.pinned; Store.save(ch); if (S.chat && S.chat.id === ch.id) S.chat.pinned = ch.pinned; renderList(); } });
      var del = $("[data-a=del]", row), armed = 0;
      del.addEventListener("click", function () {
        if (!armed) { armed = 1; del.innerHTML = '<i class="bi bi-trash-fill"></i> sure?'; del.classList.add("arm"); setTimeout(function () { armed = 0; del.classList.remove("arm"); del.innerHTML = '<i class="bi bi-trash"></i>'; }, 2500); return; }
        removeChat(c.id);
      });
      ui.list.appendChild(row);
    });
  }
  function storageInfo() {
    var kb = Store.bytes() / 1024; $("#g-store").textContent = (kb < 1024 ? kb.toFixed(0) + " KB" : (kb / 1024).toFixed(1) + " MB") + " · " + Store.index().length + " chats" + (Store.persistent ? "" : " · memory only");
    Store.media.bytes().then(function (n) { if (n > 0) $("#g-store").textContent += " · " + (n < 1048576 ? (n / 1024).toFixed(0) + " KB" : (n / 1048576).toFixed(1) + " MB") + " media"; });
  }
  function removeChat(id) {
    if (S.busy && S.chat.id === id && S.ctl) S.ctl.abort(); drop(id); Store.remove(id); Store.media.delChat(id);
    if (S.chat && S.chat.id === id) { var next = Store.list()[0]; next ? openChat(next.id) : newChat(); } else renderList();
    storageInfo();
  }

  /* ---------- chats ---------- */
  function newChat(over) {
    var chat = Store.blank(over || {}); var pr = persona(chat.persona); if (pr && !chat.system) chat.system = "";
    S.chat = chat; Store.save(chat); Store.setPref("last", chat.id); afterOpen(); return chat;
  }
  async function openChat(id) {
    if (S.busy && S.ctl) S.ctl.abort();
    var chat = Store.get(id); if (!chat) return newChat();
    chat.settings = Object.assign(Store.blank().settings, chat.settings || {}); if (window.NanoTools) NanoTools.migrate(chat.settings.tools); chat.usage = chat.usage || { used: 0, win: 0, eff: 0 };
    S.chat = chat; Store.setPref("last", id); afterOpen();
  }
  async function afterOpen() {
    S.atts = []; drawAtts(); renderChat(); syncPanel(); drawMeters(); renderList(); ui.title.value = S.chat.title;
    if (S.ready) { try { await ensureSession(S.chat); drawMeters(); renderList(); } catch (e) { sessionError(e); } }
    drawHint();
  }
  function setTitle(t, auto) { S.chat.title = (t || "New chat").slice(0, 60); S.chat.titleAuto = !!auto; ui.title.value = S.chat.title; save(); }

  /* ---------- rendering ---------- */
  var TOOL_IDEAS = { calculator: "What is 18% of 2,340?", datetime: "What time is it in Tokyo right now?", convert_units: "How many miles is 10 km?", wikipedia: "Tell me about the Library of Alexandria", weather: "Weather and golden hour in Hammond, Louisiana", about_will: "What has Will built with Laravel?", search_chats: "Which of my chats mention budgets?", chat_stats: "How full is this chat’s context?", portfolio_photos: "What are Will’s latest photos like?", visitor_info: "How many times have I visited this site?",
    timer: "Set a 12 minute timer for pasta", random: "Roll 2d6, then flip a coin", color: "What’s #ff6b35 in RGB, and does white text work on it?", text_stats: "Word count: “the quick brown fox jumps over the lazy dog”", date_math: "How many days until Mardi Gras?", golden_hour: "When is golden hour in New Orleans on Saturday?", sun_moon: "What’s the moon phase on Christmas?", air_quality: "What’s the air quality in Baton Rouge?",
    site_search: "Search this site for Laravel", resume_query: "Where did Will work in 2022?", open_page: "Take me to the photography page", theme: "Switch to light mode", github: "What has Will pushed to GitHub lately?", currency: "How much is 250 USD in euros?", define: "Define serendipity" };
  function toolIdeas(chat) { if (!toolsOn(chat)) return []; var l = NanoTools.available(chat.settings.tools.enabled).filter(function (t) { return TOOL_IDEAS[t.name]; }), out = []; while (l.length && out.length < 3) out.push(TOOL_IDEAS[l.splice(Math.floor(Math.random() * l.length), 1)[0].name]); return out; }
  function emptyState() {
    var p = persona(S.chat.persona) || PERSONAS[0];
    var e = el("div", "g-empty", '<div class="g-orb"></div><h2>VII <span class="acc">· ' + esc(p.name.toLowerCase()) + '</span></h2><p class="muted">Runs on your device. Chats are saved in this browser only.' + (caps.img ? " Attach photos" : "") + (caps.audio ? (caps.img ? " or record audio" : " Record audio") : "") + (caps.img || caps.audio ? " to ask about them." : "") + '</p><div class="g-ideas"></div>');
    p.ideas.slice(0, toolsOn(S.chat) ? 1 : 3).concat(toolIdeas(S.chat)).forEach(function (t) { var b = el("button", "g-idea", esc(t)); b.type = "button"; b.addEventListener("click", function () { send(t); }); $(".g-ideas", e).appendChild(b); });
    ui.log.appendChild(e);
  }
  function msgNode(m, idx) {
    var d = el("div", "g-msg " + (m.role === "user" ? "user" : "ai") + (m.kind === "context" ? " ctx" : "") + (m.error ? " err" : "") + (m.game ? " game" : ""));
    d.innerHTML = '<div class="g-av">' + (m.kind === "context" ? "ctx" : m.role === "user" ? "you" : m.game ? "game" : "vii") + '</div><div class="g-body"></div>'; d.dataset.i = idx;
    fillBody($(".g-body", d), m, true); return d;
  }
  /* ---------- tool calls: the cards shown above an answer ---------- */
  function briefOf(c) {
    if (c.brief) return c.brief;
    if (c.result && typeof c.result === "object" && c.result.result !== undefined) return String(c.result.result);
    var t = c.text || ""; try { var j = JSON.parse(t); if (j && j.result !== undefined) return String(j.result); } catch (e) {}
    return t.replace(/[{}"\[\]]/g, "").slice(0, 44);
  }
  function prettyResult(c) { var t = c.result !== undefined ? c.result : c.text; if (typeof t === "string") { try { return JSON.stringify(JSON.parse(t), null, 2); } catch (e) { return t; } } return JSON.stringify(t, null, 2); }
  function sigOfCalls(calls) { return (calls || []).map(function (c) { return c.name + ":" + c.st; }).join(","); }
  /** The cards above an answer: a header line, the tool's own widget (js/nano-tool-ui.js), and the raw data one click away.
      `live` is true only while a call is happening: it is what lets the widgets animate in. */
  function callsHtml(calls, live) {
    return '<div class="g-calls' + (live ? "" : " still") + '" data-sig="' + esc(sigOfCalls(calls)) + '">' + calls.map(function (c) {
      var line = Object.keys(c.args || {}).map(function (k) { return k + ": " + c.args[k]; }).join(", ");
      var status = c.st === "run" ? '<span class="g-call-st run"><i class="g-mini-spin"></i> running</span>' : c.st === "ask" ? '<span class="g-call-st ask"><i class="bi bi-geo-alt"></i> needs a place</span>' : c.st === "ok" ? '<span class="g-call-st ok"><i class="bi bi-check2"></i> ' + esc(briefOf(c)) + "</span>" : '<span class="g-call-st err"><i class="bi bi-x"></i> failed</span>';
      var net = c.host ? '<span class="g-call-net" title="This tool sent a request to ' + esc(c.host) + '"><i class="bi bi-globe2"></i> ' + esc(c.host) + "</span>" : "";
      var widget = window.NanoToolUI ? NanoToolUI.widget(c) : "";
      // A game is not a tool result to inspect: it is the thing itself, drawn bare (no header, no raw data) and updated in place.
      if (c.name === "dungeon" && c.st === "ok" && widget) return '<div class="g-call g-game" data-st="ok" data-tool="dungeon"><div class="g-widget">' + widget + "</div></div>";
      return '<div class="g-call" data-st="' + c.st + '" data-tool="' + esc(c.name) + '"><div class="g-call-h"><i class="bi bi-' + esc(c.icon || "tools") + '"></i><b>' + esc(c.name) + "</b><code>" + esc(line) + "</code>" + net + status + "</div>" +
        (widget ? '<div class="g-widget">' + widget + "</div>" : "") +
        (c.st === "run" ? "" : '<details class="g-raw"><summary>raw data</summary><div class="g-call-body"><div><small>arguments</small><pre>' + esc(JSON.stringify(c.args || {}, null, 2)) + "</pre></div><div><small>" + (c.st === "err" ? "error" : "result") + "</small><pre>" + esc(c.st === "err" ? (c.error || "") : prettyResult(c)) + "</pre></div></div></details>") + "</div>";
    }).join("") + "</div>";
  }
  /** What is saved with a message: enough to show the card and to replay the result, not the whole payload. */
  function persistCalls(calls) { return (calls || []).filter(function (c) { return c.st !== "run"; }).map(function (c) { return { name: c.name, group: c.group, icon: c.icon, host: c.host, args: c.args, st: c.st, text: c.text, brief: c.brief, view: c.view && JSON.stringify(c.view).length < 6000 ? c.view : null, ask: c.ask, answered: c.answered, error: c.error, ms: c.ms }; }); }
  function toolsOn(chat) { var t = chat.settings.tools; return !!(window.NanoTools && t && t.on && NanoTools.available(t.enabled).length); }
  function recentContext(chat) {
    return chat.messages.filter(function (m) { return !m.compacted && !m.error && m.text && m.kind !== "context"; }).slice(-4).map(function (m) { return (m.role === "user" ? "User: " : "Assistant: ") + m.text.slice(0, 400); }).join("\n");
  }
  var urls = {};
  function mediaUrl(chatId, id) {
    var k = chatId + "/" + id; if (urls[k]) return Promise.resolve(urls[k]);
    return Store.media.get(chatId, id).then(function (b) { return b ? (urls[k] = URL.createObjectURL(b)) : null; });
  }
  /** Fills in the pictures and audio of a message from the media store: the original files, shown at full quality. */
  function hydrate(body) {
    var chatId = S.chat.id;
    $$("[data-mid]", body).forEach(function (n) {
      mediaUrl(chatId, n.dataset.mid).then(function (u) {
        if (!u) { n.outerHTML = '<span class="g-chip"><i class="bi bi-image"></i> attachment<small>not available</small></span>'; return; }
        if (n.tagName === "AUDIO") n.src = u; else $("img", n).src = u;
      });
    });
  }
  function fillBody(body, m, final) {
    if (m.role === "user") {
      var tip = function (md) { return (md.w ? md.w + "×" + md.h + " · " : "") + (window.NanoMedia ? NanoMedia.bytes(md.size || 0) : ""); };
      var media = (m.images || []).map(function (u) { return '<button type="button" class="g-pic" data-zoom="' + u + '" aria-label="View attached image"><img alt="Attached image" src="' + u + '"></button>'; }).join("") +
        (m.media || []).map(function (md) { return md.kind === "image" ? '<button type="button" class="g-pic" data-mid="' + md.id + '" title="' + tip(md) + '" aria-label="View attached image"><img alt="Attached image"></button>' : '<audio class="g-aud" controls data-mid="' + md.id + '"></audio>'; }).join("") +
        (m.audio && !(m.media || []).length ? '<span class="g-chip"><i class="bi bi-soundwave"></i> audio clip<small>not restored</small></span>' : "") +
        (m.files || []).map(function (f) { return '<span class="g-chip"><i class="bi bi-file-earmark-text"></i> ' + esc(f.name) + "<small>" + (window.NanoMedia ? NanoMedia.bytes(f.size) : "") + "</small></span>"; }).join("");
      body.innerHTML = (media ? '<div class="g-media">' + media + "</div>" : "") + "<p>" + (m.kind === "context" ? '<span class="g-ctx-tag">added to context</span> ' : "") + esc(m.text).replace(/\n/g, "<br>") + "</p>";
      hydrate(body); return;
    }
    if (m.game && m.tools && m.tools.length) {   // a game turn has no model answer and no footer; the card that already exists is kept as it is
      var gx = $(".g-calls", body);
      if (gx && gx.dataset.sig === sigOfCalls(m.tools)) { $$(":scope > :not(.g-calls)", body).forEach(function (n) { n.remove(); }); return; }
      body.innerHTML = callsHtml(m.tools, !final); return;
    }
    var calls = m.tools && m.tools.length ? callsHtml(m.tools, !final) : "", ans = m.json ? Md.code("json", m.json) : Md.render(m.text || ""), html = calls + ans;
    if (!final) {
      // While text streams in, only the answer is rewritten. The tool cards stay as they are (rebuilding them every few
      // milliseconds made them flash and lose their open/closed state) and are replaced only when a call changes.
      var ex = $(".g-calls", body), a = $(".g-ans", body);
      if (a && ((!calls && !ex) || (ex && ex.dataset.sig === sigOfCalls(m.tools)))) { a.innerHTML = ans + '<span class="g-caret"></span>'; return; }
      if (ex && !a && ex.dataset.sig === sigOfCalls(m.tools)) {   // first text after the tools: keep the cards exactly as they are, replace only what follows them
        while (ex.nextSibling) ex.nextSibling.remove(); ex.insertAdjacentHTML("afterend", '<div class="g-ans">' + ans + '<span class="g-caret"></span></div>'); return;
      }
      body.innerHTML = calls + '<div class="g-ans">' + ans + '<span class="g-caret"></span></div>'; if (calls && window.NanoToolUI) NanoToolUI.animate(body); return;
    }
    if (final) {
      // The tool cards were already drawn (and animated) while the call ran. When they have not changed, keep those very nodes:
      // rebuilding them here would restart every animation and flash the cards the moment the answer finishes.
      var keep = calls && $(".g-calls", body); if (keep && keep.dataset.sig !== sigOfCalls(m.tools)) keep = null;
      var meta = [];
      if (m.tokens) meta.push("+" + fmt(m.tokens) + " tok"); if (m.stopped) meta.push("stopped"); if (m.constraint) meta.push(m.constraint);
      var tail = ans + '<div class="g-tools"><button type="button" class="g-copy-msg"><i class="bi bi-clipboard"></i> copy</button>' + '<button type="button" class="g-regen"><i class="bi bi-arrow-repeat"></i> retry</button>' + (meta.length ? '<span class="g-meta">' + esc(meta.join(" · ")) + "</span>" : "") + "</div>";
      if (keep) { body.querySelectorAll(":scope > :not(.g-calls)").forEach(function (n) { n.remove(); }); keep.insertAdjacentHTML("afterend", tail); setTimeout(function () { keep.classList.add("still"); }, 3000); /* once the entrance has played, settle it like a saved chat */ }
      else body.innerHTML = calls + tail;
    } else body.innerHTML = html + '<span class="g-caret"></span>';
  }
  function renderChat() {
    var chat = S.chat; ui.log.innerHTML = "";
    if (!chat.messages.length) { emptyState(); return; }
    var folded = chat.messages.filter(function (m) { return m.compacted; });
    if (folded.length) {
      var box = el("details", "g-compacted", "<summary><i class=\"bi bi-archive\"></i> " + folded.length + " earlier messages compacted" + (chat.compactions > 1 ? " · " + chat.compactions + " rounds" : "") + "</summary>" +
        '<div class="g-sum"><h5>Summary kept in context</h5><p>' + esc(chat.summary || "").replace(/\n/g, "<br>") + "</p></div>");
      ui.log.appendChild(box);
    }
    chat.messages.forEach(function (m, i) { if (!m.compacted) ui.log.appendChild(msgNode(m, i)); });
    toBottom();
  }

  /* ---------- meters ---------- */
  function drawMeters() {
    var chat = S.chat, u = chat.usage || { used: 0, win: 0, eff: 0 }, eff = u.eff || effWin(chat, u.win), pct = eff ? Math.min(100, (u.used / eff) * 100) : 0;
    var hot = pct >= chat.settings.compactAt, sumTok = chat.summary ? Math.min(u.used, Math.round(chat.summary.length / 4)) : 0;
    $("#g-seg-sum").style.width = eff ? Math.min(100, sumTok / eff * 100) + "%" : "0"; $("#g-seg-chat").style.width = eff ? Math.max(0, Math.min(100, (u.used - sumTok) / eff * 100)) + "%" : "0";
    $("#g-stack").style.setProperty("--mark", chat.settings.compactAt + "%"); $("#g-stack").classList.toggle("hot", hot);
    var ring = $("#g-ring-arc"); ring.style.strokeDasharray = (pct * 1.634).toFixed(1) + " 163.4"; ring.classList.toggle("hot", hot); $("#g-ring-pct").textContent = eff ? pct.toFixed(0) + "%" : "—";
    $("#g-meter-txt").innerHTML = eff ? "<b>" + fmt(u.used) + "</b> / " + fmt(eff) + (u.win && eff < u.win ? "<em> · budget of " + fmt(u.win) + "</em>" : "") : "—";
    var chips = [];
    if (S.engine && S.engine.engine) chips.push('<span class="tag" title="' + esc(S.engine.label) + '"><i class="bi bi-cpu"></i> ' + esc(S.engine.engine === "chrome" ? "Gemini Nano" : S.engine.model) + "</span>");
    var p = persona(chat.persona); chips.push('<span class="tag"><i class="bi bi-' + (p ? p.icon : "pencil") + '"></i> ' + esc(chat.system && !p ? "custom" : (p ? p.name : "custom")) + "</span>");
    if (chat.langOut !== "en" || chat.langIn !== "en") chips.push('<span class="tag">' + esc(chat.langIn) + " → " + esc(chat.langOut) + "</span>");
    chips.push('<span class="tag' + (pct >= chat.settings.compactAt ? " hot" : "") + '"><i class="bi bi-speedometer2"></i> ' + (eff ? fmt(u.used) + "/" + fmt(eff) : "—") + "</span>");
    if (chat.compactions) chips.push('<span class="tag"><i class="bi bi-archive"></i> ' + chat.compactions + "×</span>");
    if (toolsOn(chat)) { var av = NanoTools.available(chat.settings.tools.enabled); chips.push('<span class="tag"><i class="bi bi-tools"></i> ' + av.length + " tool" + (av.length === 1 ? "" : "s") + "</span>"); if (av.some(function (t) { return t.group === "web"; })) chips.push(HFM && HFM.isOffline() ? '<span class="tag" title="No connection: internet tools are paused, everything else still works"><i class="bi bi-wifi-off"></i> offline</span>' : '<span class="tag hot" title="Internet tools are on: only a tool\'s own query leaves this device"><i class="bi bi-globe2"></i> internet</span>'); }
    if (chat.settings.constraint.mode !== "none") chips.push('<span class="tag"><i class="bi bi-braces"></i> ' + chat.settings.constraint.mode + "</span>");
    ui.chips.innerHTML = chips.join(""); drawModelBtn();
  }
  var hintT;
  function drawHint() {
    clearTimeout(hintT);
    hintT = setTimeout(async function () {
      var s = S.chat && liveOf(S.chat), txt = ui.input.value.trim();
      if (!s || !txt || !caps.measure) { ui.hint.textContent = "↵ send · shift+↵ newline · esc stop · runs locally"; return; }
      var n = await measure(s, txt); if (n == null) return;
      var u = usageOf(s), eff = effWin(S.chat, windowOf(s));
      ui.hint.innerHTML = "this message ≈ <b>" + fmt(n) + "</b> tokens · context after ≈ <b>" + fmt(u + n) + " / " + fmt(eff) + "</b>";
    }, 250);
  }

  /* ---------- sending ---------- */
  function setBusy(b) { S.busy = b; ui.send.innerHTML = b ? '<i class="bi bi-stop-fill"></i>' : '<i class="bi bi-arrow-up"></i>'; ui.send.setAttribute("aria-label", b ? "Stop" : "Send"); ui.log.setAttribute("aria-busy", b); }
  function thumb(blob) {
    return new Promise(function (res) {
      var img = new Image(), u = URL.createObjectURL(blob);
      img.onload = function () { var s = 360 / Math.max(img.width, img.height, 360), c = el("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL("image/jpeg", 0.7)); };
      img.onerror = function () { URL.revokeObjectURL(u); res(null); }; img.src = u;
    });
  }
  function constraintOptions(chat) {
    var c = chat.settings.constraint; if (c.mode === "none" || !c.text.trim()) return null;
    try {
      var o = { responseConstraint: c.mode === "regex" ? new RegExp(c.text) : JSON.parse(c.text) };
      if (c.omit) o.omitResponseConstraintInput = true; return o;
    } catch (e) { toast("Structured output is off: " + e.message); return null; }
  }
  /* ---------- one queued message: type while a reply is running and it goes out right after ---------- */
  function drawQueue() {
    var q = $("#g-queue"); if (!q) return; if (!S.queued) { q.hidden = true; q.innerHTML = ""; return; }
    var t = S.queued.text || (S.queued.atts.length + " attachment" + (S.queued.atts.length === 1 ? "" : "s"));
    q.hidden = false; q.innerHTML = '<i class="bi bi-hourglass-split"></i><span><b>Next</b> ' + esc(t.length > 70 ? t.slice(0, 70) + "…" : t) + '</span><button type="button" class="g-link" id="g-q-x">remove</button>';
    $("#g-q-x").addEventListener("click", function () { S.queued = null; drawQueue(); ui.input.focus(); });
  }
  function queueMsg() {
    var text = ui.input.value.trim(), atts = S.atts.slice(); if (!text && !atts.length || !S.chat) return;
    if (S.queued) { toast("One message is already waiting. It sends when this reply ends — remove it to change it."); return; }
    S.queued = { text: text, atts: atts, chat: S.chat.id }; ui.input.value = ""; ui.input.style.height = ""; S.atts = []; drawAtts(); drawQueue(); drawHint();
  }
  function flushQueue() {
    var q = S.queued; if (!q || S.busy || !S.ready) return; S.queued = null; drawQueue();
    if (S.chat && S.chat.id === q.chat) setTimeout(function () { send(q.text, { atts: q.atts }); }, 0);
  }
  async function send(text, opts) {
    opts = opts || {};
    if (S.busy || !S.ready || !S.chat) return;
    var chat = S.chat; text = (text == null ? ui.input.value : text).trim(); var atts = opts.atts || S.atts.slice();
    if (!text && !atts.length) return;
    if (!text) text = atts.some(function (a) { return a.kind === "audio"; }) ? "Transcribe and respond to this audio." : atts.some(function (a) { return a.kind === "image"; }) ? "Describe this image." : "Summarize the attached file.";
    var fileAtts = atts.filter(function (a) { return a.kind === "file"; }), mediaAtts = atts.filter(function (a) { return a.kind !== "file"; });
    var full = text + fileAtts.map(function (f) { return "\n\n--- Attached file: " + f.name + (f.truncated ? " (truncated)" : "") + " ---\n" + f.text; }).join("");
    S.ctl = new AbortController(); setBusy(true);
    var session, cons = constraintOptions(chat), prefill = (chat.settings.prefill || "").trim(), st = chat.settings;
    try {
      if (S.compactP) { setBadge("compacting…", "warn"); await S.compactP.catch(function () {}); }   // never send into a session that compaction is rebuilding
      session = await ensureSession(chat);

      // Compact first if this message would push the chat past its threshold.
      var eff = effWin(chat, windowOf(session)), pre = await measure(session, full, cons || undefined);
      if (st.autoCompact && !chat.futile && eff && pre != null && (usageOf(session) + pre) / eff * 100 >= st.compactAt && chat.messages.some(function (m) { return !m.compacted; })) {
        toast("Compacting the chat before sending…"); if (await compact(chat, true)) session = await ensureSession(chat);
      }

      var empty = $(".g-empty", ui.log); if (empty) empty.remove();
      // Keep the originals exactly as attached (or as cropped / trimmed): no thumbnails, no re-encoding, so they can be
      // shown at full quality and re-sent to the model whenever the chat is reopened.
      var media = [];
      for (var ai = 0; ai < atts.length; ai++) {
        var at = atts[ai]; if (at.kind === "file") continue;
        var mid = Store.uid(); await Store.media.put(chat.id, mid, at.blob);
        media.push({ id: mid, kind: at.kind, name: at.name, w: at.w, h: at.h, size: at.blob.size, type: at.blob.type });
      }
      var um = { id: Store.uid(), role: "user", text: text, t: Date.now(), kind: "chat", media: media, files: fileAtts.map(function (f) { return { name: f.name, size: f.size, text: f.text, truncated: f.truncated }; }) };
      if (!opts.retry) { chat.messages.push(um); } else um = opts.retry;
      ui.log.appendChild(msgNode(um, chat.messages.indexOf(um)));
      var abody = $(".g-body", ui.log.appendChild(el("div", "g-msg ai", '<div class="g-av">vii</div><div class="g-body"><span class="g-typing"><i></i><i></i><i></i></span></div>')));
      toBottom(true); ui.input.value = ""; ui.input.style.height = ""; S.atts = []; drawAtts();
      if (chat.titleAuto && chat.messages.length === 1) setTitle(text.replace(/\s+/g, " ").slice(0, 42), true);
      save(chat);

      // Tools: a short router session decides whether any tool would help, we run them here, and the chat session
      // (below) then answers with the results in front of it. See js/nano-tools.js.
      var calls = [], skipModel = false, toolNote = "", directText = "", gameOnly = false;
      if (toolsOn(chat) || (window.NanoTools && chat.settings.tools && chat.settings.tools.on && NanoTools.isMeta(text))) {
        abody.innerHTML = '<span class="g-typing"><i></i><i></i><i></i></span><span class="g-status">Checking whether a tool would help…</span>';
        var routed = await NanoTools.route({
          text: text, recent: recentContext(chat), chat: chat, enabled: chat.settings.tools.enabled, steps: chat.settings.tools.steps, signal: S.ctl.signal, images: mediaAtts.filter(function (a) { return a.kind === "image"; }).map(function (a) { return { name: a.name, blob: a.blob }; }), files: fileAtts.map(function (f) { return { name: f.name, text: f.text }; }), noLLM: !(S.engine && S.engine.engine === "chrome"), direct: !(S.engine && S.engine.engine === "chrome"),
          create: function (system) { return createRetry(Object.assign(baseOpts(chat), { expectedInputs: inputTypes(chat, false), initialPrompts: [{ role: "system", content: system }], signal: S.ctl.signal })); },
          onUpdate: function (cs) { calls = cs; fillBody(abody, { role: "assistant", text: "", tools: cs }, false); toBottom(); }   // cards add height: keep following them (unless the reader scrolled away)
        });
        calls = routed.calls; skipModel = routed.aborted; directText = routed.direct || ""; gameOnly = !!routed.silent; if (routed.failed) toast("Tools were skipped: " + routed.failed);
        toolNote = NanoTools.format(calls); um.tools = persistCalls(calls);
        if (!calls.length) abody.innerHTML = '<span class="g-typing"><i></i><i></i><i></i></span>'; else abody.insertAdjacentHTML("beforeend", '<span class="g-typing"><i></i><i></i><i></i></span>');   // the answer is still on its way
        toBottom();
      }
      var parts = [{ type: "text", value: full + toolNote }].concat(mediaAtts.map(function (a) { return { type: a.kind, value: a.blob }; }));
      var payload = (mediaAtts.length || prefill) ? [{ role: "user", content: parts }].concat(prefill ? [{ role: "assistant", content: prefill, prefix: true }] : []) : full + toolNote;
      var po = Object.assign({ signal: S.ctl.signal }, cons || {}), before = usageOf(session), acc = "", mode = null, prev = null, raf = 0, stopped = false, errMsg = null;
      var lastPaint = 0;
      // A small model sometimes starts repeating the tool block it was handed; whatever follows that point is dropped.
      function clean(t) { return calls.length && window.NanoTools ? NanoTools.stripEcho(t) : t; }
      function paint() {
        raf = 0; var now = performance.now(); if (now - lastPaint < (HFModels.device.mobile ? 140 : 60)) { raf = requestAnimationFrame(paint); return; }   // ~16 repaints a second is plenty, and keeps selection and scrolling calm
        lastPaint = now; var sc = snapScroll(abody), op = $$("details.g-raw", abody).map(function (d) { return d.open; });   // re-rendering rebuilds code blocks and tool cards: keep their scroll and open state
        fillBody(abody, { role: "assistant", text: (prefill || "") + clean(acc), tools: calls }, false); applyScroll(abody, sc); $$("details.g-raw", abody).forEach(function (d, i) { if (op[i] !== undefined) d.open = op[i]; });
        if (pref("autoscroll", true)) toBottom(); else jumpBtn();
      }
      try {
        if (skipModel) stopped = true;
        else if (gameOnly) acc = "";   // a game turn is the card itself: no model reply, no commentary
        else if (directText) acc = directText;
        else if (st.stream) {
          var stream = session.promptStreaming(payload, po);
          await eachChunk(stream, function (chunk) {
            if (mode === null && prev !== null) mode = chunk.length > prev.length && chunk.indexOf(prev) === 0 ? "full" : "delta";
            if (mode === "full") acc = chunk; else if (mode === "delta") acc += chunk; else acc = chunk;
            if (prev === null) prev = chunk; else if (mode === "full") prev = chunk;
            if (!raf) raf = requestAnimationFrame(paint);
          });
        } else acc = await session.prompt(payload, po);
      } catch (e) {
        if (e && e.name === "AbortError") stopped = true;
        else if (e && e.name === "QuotaExceededError" && !opts.again) {
          errMsg = null; if (raf) cancelAnimationFrame(raf);
          toast("That doesn’t fit — compacting and retrying…");
          if (await compact(chat, true, true)) { abody.parentNode.remove(); chat.messages = chat.messages.filter(function (m) { return m !== um; }); S.ctl = null; setBusy(false); return send(text, { atts: atts, again: true }); }
          errMsg = "That message is too large for this chat’s context. Shorten it or start a new chat.";
        } else if (e && !opts.rebuilt && (/destroyed/i.test(e.message || "") || e.name === "InvalidStateError")) {
          // The session was torn down underneath us (compaction, eviction, Chrome reclaiming it): rebuild it from the saved chat and send again.
          if (raf) cancelAnimationFrame(raf); drop(chat.id); abody.parentNode.remove(); chat.messages = chat.messages.filter(function (m) { return m !== um; });
          S.ctl = null; setBusy(false); return send(text, { atts: atts, rebuilt: true });
        } else errMsg = e && e.name === "NotSupportedError" ? "This model doesn’t support that input or language: " + (e.message || "") : (e && e.message) || "Something went wrong.";
      }
      if (raf) cancelAnimationFrame(raf);
      var full = (prefill || "") + clean(acc), am = { id: Store.uid(), role: "assistant", text: full, t: Date.now(), stopped: stopped, tokens: Math.max(0, usageOf(session) - before), error: !!errMsg };
      if (errMsg) am.text = "⚠️ " + errMsg;
      if (cons && !errMsg) { am.constraint = cons.responseConstraint instanceof RegExp ? "regex" : "schema"; try { am.json = JSON.stringify(JSON.parse(acc), null, 2); } catch (e) {} }
      if (stopped && !full) am.text = "";
      if (calls.length) am.tools = persistCalls(calls);
      if (gameOnly && !errMsg && !stopped && am.tools && am.tools.length) am.game = true;
      if (am.text || errMsg || am.game) chat.messages.push(am);
      if (!am.game) abody.innerHTML = ""; if (am.text || am.game) { fillBody(abody, am, true); if (am.game) abody.parentNode.classList.add("game", "ai"); $(".g-av", abody.parentNode).textContent = am.game ? "game" : $(".g-av", abody.parentNode).textContent; abody.parentNode.dataset.i = chat.messages.indexOf(am); if (errMsg) abody.parentNode.classList.add("err"); } else abody.parentNode.remove();
      syncUsage(chat, session); save(chat); drawMeters(); toBottom();
      if (calls.length) {
        // This session still holds the full tool-results block in the turn it just answered, and a small model imitates what it
        // has seen. Let go of it and warm a fresh one: replayed from the saved chat, the turn is only a one-line note.
        drop(chat.id); ensureSession(chat).then(function () { if (S.chat && S.chat.id === chat.id) { drawMeters(); renderList(); } }, function () {});
      }
      if (!errMsg && !stopped) { afterReply(chat, session); }
    } catch (e) { sessionError(e); }
    S.ctl = null; setBusy(false); ui.input.focus(); drawHint(); flushQueue();
  }
  async function afterReply(chat, session) {
    var pct = chat.usage.eff ? chat.usage.used / chat.usage.eff * 100 : 0;
    if (chat.settings.autoCompact && !chat.futile && pct >= chat.settings.compactAt) { toast("Context is " + pct.toFixed(0) + "% full — compacting…"); await compact(chat, true); }
    if (chat.titleAuto && chat.messages.length === 2 && !chat.aiTitled) autoTitle(chat);
  }
  async function autoTitle(chat) {
    chat.aiTitled = true;
    try {
      var t = await createRetry(Object.assign(baseOpts(chat), { expectedInputs: inputTypes(chat, false), initialPrompts: [{ role: "system", content: "Reply with a 2 to 5 word title for the chat. No quotes, no punctuation, no preamble." }] }));
      var first = chat.messages[0].text.slice(0, 300), title = (await t.prompt("Title for a chat that starts: " + first)).replace(/["\n.]/g, "").trim(); t.destroy();
      if (title && title.length < 60 && chat.titleAuto) { chat.title = title; if (S.chat && S.chat.id === chat.id) ui.title.value = title; save(chat); }
    } catch (e) {}
  }
  function sessionError(e) {
    var msg = (e && e.message) || String(e); setBusy(false);
    if (e && e.name === "QuotaExceededError" && S.chat) { toast("This chat no longer fits in the model’s context.", { label: "compact", run: function () { compact(S.chat, false, true); } }); return; }
    ui.banner.hidden = false; ui.banner.className = "g-banner bad"; ui.banner.innerHTML = '<i class="bi bi-exclamation-triangle"></i><div><b>Something went wrong</b><br>' + esc(msg) + '</div><button class="btn btn-sm" type="button" id="g-retry">retry</button>';
    var r = $("#g-retry"); if (r) r.addEventListener("click", function () { ui.banner.hidden = true; if (S.chat) ensureSession(S.chat).then(function () { drawMeters(); }, sessionError); });
  }

  /* ---------- compaction ---------- */
  function transcript(msgs) { return msgs.map(function (m) { return (m.role === "user" ? "User: " : "Assistant: ") + m.text.slice(0, 2000); }); }
  function chunks(lines, win) {
    var max = Math.max(2000, (win || 4096) * 2), out = [], cur = [], n = 0;
    lines.forEach(function (l) { if (n + l.length > max && cur.length) { out.push(cur.join("\n\n")); cur = []; n = 0; } cur.push(l); n += l.length; });
    if (cur.length) out.push(cur.join("\n\n")); return out;
  }
  /** Folds older messages into a running summary (kept in the system prompt) and keeps the last few exchanges word-for-word. */
  function compact(chat, auto, force) {
    // One compaction at a time, and never while a reply is streaming. Everything that sends waits on S.compactP, so a
    // message can't be sent into a session that compaction is about to destroy and rebuild.
    if (S.compactP) return S.compactP;
    if (S.busy && !auto) { toast("Wait for the reply to finish, then compact."); return Promise.resolve(false); }
    if (!auto) chat.futile = false;
    S.compactP = compactRun(chat, auto, force).finally(function () { S.compactP = null; });
    return S.compactP;
  }
  async function compactRun(chat, auto, force) {
    var st = chat.settings, active = chat.messages.filter(function (m) { return !m.compacted && !m.error && m.text; });
    var keep = force ? Math.min(st.keep, 1) * 2 : st.keep * 2, fold = active.slice(0, Math.max(0, active.length - keep));
    if (fold.length < 2) { if (!auto) toast("Nothing to compact yet — keep chatting first."); return false; }
    S.compacting = true; var before = chat.usage.used; $("#g-compact-now").disabled = true; setBadge("compacting…", "warn");
    try {
      // The summary lives inside the chat's budget, so it may take at most ~15% of it (and never more than 250 words).
      var capWords = Math.max(40, Math.min(250, Math.floor((chat.usage.eff || effWin(chat, caps.win) || 4096) * 0.15)));
      var summary = chat.summary || "", parts = chunks(transcript(fold), caps.win);
      for (var i = 0; i < parts.length; i++) {
        var t = await createRetry(Object.assign(baseOpts(chat), { expectedInputs: inputTypes(chat, false), initialPrompts: [{ role: "system", content: "You write compact, factual summaries of conversations so the conversation can continue with far less context. Keep names, numbers, decisions, preferences, open questions and any code or commands that still matter. Plain text, no preamble." }] }));
        try { summary = (await t.prompt("Existing summary (may be empty):\n" + (summary || "(none)") + "\n\nNew messages to merge in:\n" + parts[i] + "\n\nWrite the updated summary in at most " + capWords + " words.")).trim(); } finally { t.destroy(); }
      }
      fold.forEach(function (m) { m.compacted = true; }); chat.summary = summary; chat.compactions = (chat.compactions || 0) + 1; chat.overflowed = false;
      drop(chat.id); var s = await ensureSession(chat); syncUsage(chat, s); save(chat);
      if (S.chat && S.chat.id === chat.id) { renderChat(); drawMeters(); syncPanel(); }
      var pct = chat.usage.eff ? chat.usage.used / chat.usage.eff * 100 : 0;
      if (pct >= st.compactAt) {
        // Compacting can't get under the threshold (the budget is too small for the system prompt, summary and the kept
        // exchanges): stop doing it automatically, instead of destroying and rebuilding the session after every message.
        chat.futile = true; save(chat);
        toast("Compacted, but this chat is still at " + pct.toFixed(0) + "% of its budget. Raise the budget or lower “Keep verbatim”. Auto-compaction is paused.");
      } else { chat.futile = false; toast("Compacted " + fold.length + " messages: " + fmt(before) + " → " + fmt(chat.usage.used) + " tokens."); }
      return true;
    } catch (e) { toast("Couldn’t compact: " + ((e && e.message) || e)); return false; }
    finally { S.compacting = false; $("#g-compact-now").disabled = false; if (S.ready) setBadge("model ready · on-device", "ok"); }
  }

  /* ---------- branch / append / export ---------- */
  async function branch() {
    var chat = S.chat; if (!chat.messages.length) { toast("Nothing to branch yet."); return; }
    save(chat); var copy_ = JSON.parse(JSON.stringify(chat)); copy_.id = Store.uid(); copy_.title = "Branch of " + chat.title; copy_.titleAuto = false; copy_.created = Date.now(); copy_.pinned = false;
    var s = liveOf(chat); Store.save(copy_); await Store.media.copy(chat.id, copy_.id, chat.messages.reduce(function (a, m) { return a.concat((m.media || []).map(function (x) { return x.id; })); }, []));
    if (s && typeof s.clone === "function") { try { var c = await s.clone(); S.live.set(copy_.id, { session: c, sig: sigOf(copy_) }); } catch (e) {} }
    toast(s && typeof s.clone === "function" ? "Branched with session.clone()." : "Branched."); openChat(copy_.id);
  }
  async function appendContext() {
    var ta = $("#s-append"), text = ta.value.trim(); if (!text || !S.ready) return;
    try {
      var s = await ensureSession(S.chat); await s.append([{ role: "user", content: text }]);
      S.chat.messages.push({ id: Store.uid(), role: "user", kind: "context", text: text, t: Date.now() }); ta.value = "";
      syncUsage(S.chat, s); save(); renderChat(); drawMeters(); toast("Added to the model’s context with session.append().");
    } catch (e) { toast(e && e.name === "QuotaExceededError" ? "That doesn’t fit in the context." : "Couldn’t append: " + ((e && e.message) || e)); }
  }
  function toMarkdown(chat) {
    var out = ["# " + chat.title, "", "_VII · " + new Date(chat.updated).toLocaleString() + "_", ""];
    if (chat.summary) out.push("> **Summary of compacted messages:** " + chat.summary.replace(/\n/g, " "), "");
    chat.messages.forEach(function (m) { if (m.compacted) return; out.push("**" + (m.kind === "context" ? "Context" : m.role === "user" ? "You" : "VII") + ":**", "", m.json ? "```json\n" + m.json + "\n```" : m.text, ""); });
    return out.join("\n");
  }

  /* ---------- attachments: images (crop), audio (trim, record), text files ---------- */
  var MAX_ATT = 6, NM = window.NanoMedia;
  function revoke(a) { try { URL.revokeObjectURL(a.url); } catch (e) {} }
  async function imgInfo(a) { try { var b = await createImageBitmap(a.blob); a.w = b.width; a.h = b.height; b.close(); } catch (e) {} }
  function addAtt(files) {
    [].slice.call(files).forEach(async function (f) {
      if (S.atts.length >= MAX_ATT) { toast("You can attach up to " + MAX_ATT + " items per message."); return; }
      var isImg = /^image\//.test(f.type), isAud = /^audio\//.test(f.type);
      if (isImg) {
        if (!caps.img) { toast("This model can’t read images on your device."); return; }
        var a = { kind: "image", blob: f, orig: f, url: URL.createObjectURL(f), name: f.name || "image", size: f.size }; S.atts.push(a); await imgInfo(a); drawAtts();
      } else if (isAud) {
        if (!caps.audio) { toast("This model can’t listen to audio on your device."); return; }
        var b = { kind: "audio", blob: f, orig: f, url: URL.createObjectURL(f), name: f.name || "audio", size: f.size }; S.atts.push(b); drawAtts(); loadPeaks(b);
      } else if (NM && NM.isTextFile(f)) {
        try { var t = await NM.readText(f); S.atts.push({ kind: "file", name: t.name, size: t.size, text: t.text, truncated: t.truncated, chars: t.chars }); drawAtts(); if (t.truncated) toast(f.name + " is long — the first " + fmt(t.chars) + " characters will be sent."); }
        catch (e) { toast("Couldn’t read " + f.name + "."); }
      } else toast("Can’t attach " + (f.name || "that") + " — images, audio and text files are supported.");
    }); drawAtts();
  }
  async function loadPeaks(a) { if (!NM) return; var r = await NM.audioPeaks(a.blob, 56); if (r) { a.peaks = r.peaks; a.duration = r.duration; drawAtts(); } }
  function waveSvg(peaks) {
    if (!peaks) return '<div class="g-wave-ph"></div>'; var w = peaks.length * 3, bars = ""; var mx = 0.001; for (var i = 0; i < peaks.length; i++) if (peaks[i] > mx) mx = peaks[i];
    for (var j = 0; j < peaks.length; j++) { var h = Math.max(2, (peaks[j] / mx) * 26); bars += '<rect x="' + j * 3 + '" y="' + (14 - h / 2) + '" width="2" height="' + h + '" rx="1"/>'; }
    return '<svg viewBox="0 0 ' + w + ' 28" preserveAspectRatio="none" aria-hidden="true">' + bars + "</svg>";
  }
  function attCard(a, i) {
    var c = el("div", "g-att " + a.kind), rm = '<button type="button" class="g-att-x" data-a="rm" aria-label="Remove ' + esc(a.name || "attachment") + '"><i class="bi bi-x"></i></button>';
    if (a.kind === "image") {
      c.innerHTML = '<button type="button" class="g-att-img" data-a="crop" aria-label="Crop image"><img alt="" src="' + a.url + '"><span class="g-att-over"><i class="bi bi-crop"></i> crop</span></button>' + rm +
        '<div class="g-att-meta"><b>' + (a.edited ? "cropped" : "original") + "</b><span>" + (a.w ? a.w + "×" + a.h + " · " : "") + (NM ? NM.bytes(a.blob.size) : "") + "</span></div>" + (a.edited ? '<button type="button" class="g-att-undo" data-a="undo" title="Restore the original">undo</button>' : "");
    } else if (a.kind === "audio") {
      c.innerHTML = '<button type="button" class="g-att-play" data-a="play" aria-label="Play"><i class="bi bi-play-fill"></i></button><div class="g-att-wave">' + waveSvg(a.peaks) + '<audio src="' + a.url + '" preload="metadata"></audio></div>' + rm +
        '<div class="g-att-meta"><b>' + (a.edited ? "trimmed clip" : "audio") + "</b><span>" + (a.duration ? NM.time(a.duration) + " · " : "") + (NM ? NM.bytes(a.blob.size) : "") + '</span></div><button type="button" class="g-att-trim" data-a="trim"><i class="bi bi-scissors"></i> trim</button>' + (a.edited ? '<button type="button" class="g-att-undo" data-a="undo" title="Restore the original">undo</button>' : "");
    } else {
      c.innerHTML = '<i class="bi bi-file-earmark-text g-att-ico"></i><div class="g-att-meta f"><b title="' + esc(a.name) + '">' + esc(a.name) + "</b><span>" + (NM ? NM.bytes(a.size) : "") + " · ≈" + fmt((a.chars || a.text.length) / 4) + " tokens" + (a.truncated ? " · truncated" : "") + "</span></div>" + rm;
    }
    c.addEventListener("click", async function (e) {
      var act = e.target.closest("[data-a]"); if (!act) return; var k = act.dataset.a;
      if (k === "rm") { revoke(a); S.atts.splice(S.atts.indexOf(a), 1); drawAtts(); }
      else if (k === "crop" && NM) { var r = await NM.cropImage(a.blob); if (r) { revoke(a); a.blob = r; a.url = URL.createObjectURL(r); a.edited = true; await imgInfo(a); drawAtts(); } }
      else if (k === "trim" && NM) { var t = await NM.clipAudio(a.blob); if (t) { revoke(a); a.blob = t; a.url = URL.createObjectURL(t); a.edited = true; a.peaks = null; drawAtts(); loadPeaks(a); } }
      else if (k === "undo") { revoke(a); a.blob = a.orig; a.url = URL.createObjectURL(a.orig); a.edited = false; if (a.kind === "image") await imgInfo(a); else { a.peaks = null; loadPeaks(a); } drawAtts(); }
      else if (k === "play") { var au = $("audio", c); if (au.paused) { $$(".g-att audio").forEach(function (x) { x.pause(); }); au.play(); } else au.pause(); }
    });
    var au = $("audio", c); if (au) { var pb = $(".g-att-play", c); au.addEventListener("play", function () { pb.innerHTML = '<i class="bi bi-pause-fill"></i>'; }); au.addEventListener("pause", function () { pb.innerHTML = '<i class="bi bi-play-fill"></i>'; }); au.addEventListener("ended", function () { pb.innerHTML = '<i class="bi bi-play-fill"></i>'; }); }
    return c;
  }
  function drawAtts() {
    ui.atts.innerHTML = ""; ui.atts.hidden = !S.atts.length && !S.rec;
    S.atts.forEach(function (a, i) { ui.atts.appendChild(attCard(a, i)); });
    if (S.rec && S.recCard) ui.atts.appendChild(S.recCard);
    ui.attach.classList.toggle("has", S.atts.length > 0);
  }
  /** Records from the microphone, with a live level meter and timer. */
  async function toggleRec() {
    if (S.rec) { S.rec.stop(); return; }
    try {
      var stream = await navigator.mediaDevices.getUserMedia({ audio: true }), mr = new MediaRecorder(stream), chunks_ = [], t0 = Date.now(), ac = null, an = null, raf = 0;
      var card = el("div", "g-att rec", '<span class="g-rec-dot"></span><div class="g-rec-lv"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><b class="g-rec-t">0:00</b><button type="button" class="g-att-trim" data-a="stop"><i class="bi bi-stop-fill"></i> stop</button>');
      card.addEventListener("click", function (e) { if (e.target.closest("[data-a=stop]") && S.rec) S.rec.stop(); }); S.recCard = card;
      try { ac = new (window.AudioContext || window.webkitAudioContext)(); an = ac.createAnalyser(); an.fftSize = 64; ac.createMediaStreamSource(stream).connect(an); } catch (e) {}
      var bars = [].slice.call(card.querySelectorAll(".g-rec-lv i")), data = an ? new Uint8Array(an.frequencyBinCount) : null, tt = $(".g-rec-t", card);
      (function tick() { var s = (Date.now() - t0) / 1000; tt.textContent = Math.floor(s / 60) + ":" + (Math.floor(s % 60) < 10 ? "0" : "") + Math.floor(s % 60); if (an) { an.getByteFrequencyData(data); bars.forEach(function (b, i) { b.style.height = Math.max(4, (data[i + 1] / 255) * 26) + "px"; }); } raf = requestAnimationFrame(tick); })();
      mr.ondataavailable = function (e) { chunks_.push(e.data); };
      mr.onstop = function () {
        cancelAnimationFrame(raf); stream.getTracks().forEach(function (t) { t.stop(); }); try { ac && ac.close(); } catch (e) {} clearTimeout(S.recT); S.rec = null; S.recCard = null; ui.mic.classList.remove("rec");
        var b = new Blob(chunks_, { type: mr.mimeType || "audio/webm" }), a = { kind: "audio", blob: b, orig: b, url: URL.createObjectURL(b), name: "recording", size: b.size }; S.atts.push(a); drawAtts(); loadPeaks(a);
      };
      mr.start(); S.rec = mr; ui.mic.classList.add("rec"); S.recT = setTimeout(function () { if (S.rec) S.rec.stop(); }, 60000); drawAtts();
    } catch (e) { toast("Microphone unavailable: " + ((e && e.message) || e)); }
  }
  /** Click a thumbnail in the conversation to look at it full size. */
  function zoom(src) {
    var o = el("div", "g-zoom", '<img alt="Attached image" src="' + src + '"><button class="ibtn" type="button" aria-label="Close"><i class="bi bi-x-lg"></i></button>'); document.body.appendChild(o);
    function close() { o.remove(); document.removeEventListener("keydown", k, true); } function k(e) { if (e.key === "Escape") { e.stopPropagation(); close(); } }
    o.addEventListener("click", close); document.addEventListener("keydown", k, true);
  }

  /* ---------- settings panel ---------- */
  function bindRange(id, valId, get, set, show) {
    var r = $(id), v = $(valId); r.addEventListener("input", function () { v.textContent = show(+r.value); }); r.addEventListener("change", function () { set(+r.value); });
    return function () { r.value = get(); v.textContent = show(+r.value); };
  }
  var syncers = [];
  function setSet(fn) { fn(S.chat.settings); S.chat.futile = false; save(); drawMeters(); }   // a changed setting deserves another try at auto-compaction
  function syncPanel() {
    var chat = S.chat; if (!chat) return;
    syncers.forEach(function (f) { f(); });
    $("#s-system").value = chat.system || (persona(chat.persona) || { system: "" }).system;
    $$("#s-personas .g-persona").forEach(function (b) { b.classList.toggle("on", b.dataset.id === chat.persona); });
    $("#s-lang-in").value = chat.langIn; $("#s-lang-out").value = chat.langOut;
    var st = chat.settings, c = st.constraint;
    $("#s-auto").checked = st.autoCompact; $("#s-stream").checked = st.stream; $("#s-c-omit").checked = !!c.omit; $("#s-c-mode").value = c.mode; $("#s-c-text").value = c.text; $("#s-prefill").value = st.prefill || "";
    $("#s-sampling").value = st.samplingMode || "";
    $("#s-sampling-note").textContent = caps.sampling === false ? "This browser didn’t expose samplingMode on the session (Origin Trial / newer Chrome)." : caps.sampling ? "samplingMode is supported here." : "Applies when the session is created.";
    var pbox = $("#s-params"); pbox.hidden = !caps.params; if (caps.params) { var tk = $("#s-topk"), tp = $("#s-temp"); tk.max = caps.params.maxTopK; tp.max = caps.params.maxTemperature; tk.value = st.topK != null ? st.topK : caps.params.defaultTopK; tp.value = st.temperature != null ? st.temperature : caps.params.defaultTemperature; $("#s-topk-v").textContent = tk.value; $("#s-temp-v").textContent = (+tp.value).toFixed(2); }
    cStatus(); $("#s-c-preset-box").hidden = c.mode === "none"; $("#s-c-text").hidden = c.mode === "none"; $("#s-c-omit-box").hidden = c.mode !== "schema";
    fillPresets(); drawMeters();
    $("#s-share").textContent = '<iframe src="https://wdmvii.com/ai?embed=1&persona=' + chat.persona + '" allow="language-model" width="100%" height="640" style="border:1px solid #333;border-radius:12px"></iframe>';
  }
  function cStatus() {
    var c = S.chat.settings.constraint, s = $("#s-c-status"); if (c.mode === "none") { s.textContent = ""; return; }
    try { c.mode === "regex" ? new RegExp(c.text) : JSON.parse(c.text); s.textContent = "✓ valid " + (c.mode === "regex" ? "RegExp" : "JSON Schema"); s.className = "ok"; } catch (e) { s.textContent = "✗ " + e.message; s.className = "bad"; }
  }
  function fillPresets() {
    var mode = S.chat.settings.constraint.mode, sel = $("#s-c-preset"); sel.innerHTML = '<option value="">presets…</option>';
    (PRESETS[mode] || []).forEach(function (p, i) { sel.appendChild(new Option(p[0], i)); });
  }
  /** Reads a ReadableStream chunk by chunk. Safari has no async iterator on streams, so `for await` throws there. */
  async function eachChunk(stream, fn) {
    if (stream && stream[Symbol.asyncIterator]) { for await (var c of stream) fn(c); return; }
    var r = stream.getReader();
    try { for (;;) { var x = await r.read(); if (x.done) break; fn(x.value); } } finally { try { r.releaseLock(); } catch (e) {} }
  }
  function setTab(t) {
    var tabs = $$(".g-tabs button"); if (!tabs.some(function (b) { return b.dataset.tab === t; })) t = "context";
    tabs.forEach(function (b) { var on = b.dataset.tab === t; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); b.tabIndex = on ? 0 : -1; });
    $$(".g-pane").forEach(function (p) { p.hidden = p.dataset.pane !== t; }); Store.setPref("tab", t);
  }
  /* ---------- Model tab: which engine, which model, downloads and storage ---------- */
  var HFM = window.HFModels, eng = window.NanoEngine, rowProg = {};
  /** Models that live in this tab and are downloaded (Transformers.js or WebLLM), as opposed to Chrome's own. */
  function ownModel(i) { return !!i && (i.engine === "hf" || i.engine === "webllm"); }
  async function switchEngine() {
    eng.refresh(); S.live.forEach(function (v, id) { drop(id); }); S.ready = false; booted2 = false; lock(true); await init(true); renderChat();
  }
  /* ---------- the model switcher: one sheet for engine, models, downloads and storage ---------- */
  var sheet = { open: false, dl: null };   // dl: { id, kind, pct, bytes, total } while a download runs
  function fitOf(m, conf) { var plan = HFM.plan(m, conf.device); return { plan: plan, fit: HFM.fit(m, plan) }; }
  function rowHtml(m, conf, cached, d) {
    var x = fitOf(m, conf), plan = x.plan, fit = x.fit, sel = conf[m.kind] === m.id, have = (cached[m.id] || 0) > 1e6, busy = sheet.dl && sheet.dl.id === m.id, block = fit.level === "block";
    var rec = m.recommendMobile && d.mobile || m.recommendDesktop && !d.mobile;
    var act = busy ? '<button type="button" class="g-pill-btn" data-act="cancel">Cancel</button>'
      : block ? '<span class="g-pill-btn dis">Too large</span>'
      : have ? (sel ? '<span class="g-pill-btn on"><i class="bi bi-check2"></i> In use</span>' : '<button type="button" class="g-pill-btn" data-act="use">Use</button>')
      : '<button type="button" class="g-pill-btn pri" data-act="get"' + (HFM.isOffline() ? ' disabled title="Needs a connection"' : "") + '><i class="bi bi-download"></i> ' + (plan.bytes ? HFM.fmtBytes(plan.bytes) : "Get") + "</button>";
    return '<div class="g-r' + (sel ? " on" : "") + (block ? " block" : "") + '" data-id="' + esc(m.id) + '" data-kind="' + m.kind + '"><div class="g-r-main"><div class="g-r-t"><b>' + esc(m.name) + "</b>" + (rec ? '<u class="pick">recommended</u>' : "") + (have ? '<u class="ok">saved</u>' : "") + "</div><small>" + esc(block || fit.level === "warn" ? fit.why : m.blurb) + '</small><div class="g-r-meta"><span>' + (plan.bytes ? HFM.fmtBytes(plan.bytes) : "size unknown") + "</span><span>" + (plan.device === "webgpu" ? "GPU" : "CPU") + "</span>" + (have && !sel && !busy ? '<button type="button" class="g-link" data-act="del">remove</button>' : "") + "</div>" +
      '<div class="g-r-prog"' + (busy ? "" : " hidden") + '><i style="width:' + (busy ? Math.round(sheet.dl.pct * 100) : 0) + '%"></i></div>' + (busy ? '<div class="g-r-pt">' + dlText() + "</div>" : "") + '</div><div class="g-r-act">' + act + "</div></div>";
  }
  function dlText() {
    var p = sheet.dl; if (!p) return ""; var pct = Math.round((p.pct || 0) * 100) + "%";
    if (p.note) return p.note + " · " + pct;
    if (p.phase === "load") return "Loading into graphics memory… " + pct;
    return p.total ? pct + " · " + HFM.fmtBytes(p.bytes || 0) + " of " + HFM.fmtBytes(p.total) : "Starting…";
  }
  /** What it takes to start with no connection, as a checklist: the app, the model and its runtime, and the browser's promise to keep them.
      It redraws itself in place (see drawOffline) so saving never re-renders the whole sheet under the reader's finger. */
  /** The offline checklist: [label, ready?, what to do] for each thing a start with no connection needs. */
  function offlineRows(o, info, conf) {
    var wlE = info.engine === "webllm", hf = ownModel(info), mid = hf && conf.llm;
    return [
      ["App, icons and fonts", o.app && o.fonts, o.sw ? "not saved yet" : "reload once so it can be saved"],
      hf ? ["Model files", wlE ? !!o.wlModels[eng.wlConf().model] : !!o.models[mid], "download a model first"] : ["Model", true, "built into Chrome"],
      hf ? ["Model runtime", wlE ? o.wlEngine : o.engine, o.sw ? "reload once while online" : "reload once, then start the model online"] : null,
      ["Kept by the browser", o.persisted, "it may clear things when space is low"]
    ].filter(Boolean);
  }
  function offlineCard(o, info, conf) {
    var busy = !!(S.off && S.off.busy), cold = HFM.isOffline(), rows = offlineRows(o, info, conf), ready = rows.every(function (r) { return r[1]; });
    var icon = busy ? '<span class="g-mini-spin"></span>' : '<i class="bi bi-' + (cold ? "wifi-off" : ready ? "check2-circle" : "cloud-arrow-down") + '"></i>';
    var sub = busy ? esc(S.off.step || "Saving…") : cold ? (ready ? "Works offline — and you’re offline right now" : "You’re offline — connect to save things for offline use") : ready ? "Everything is saved on this device" : "Save everything once, then no connection is needed";
    var btn = ready ? "" : '<button type="button" class="btn btn-sm" id="s-off"' + (cold || busy ? " disabled" : "") + ' title="' + (cold ? "Needs a connection" : "") + '"><i class="bi bi-download"></i> ' + (busy ? "Saving…" : "Make available offline") + "</button>";
    return '<div class="g-off ' + (busy ? "busy " : "") + (ready ? "ok" : "warn") + '" id="g-off"><div class="g-off-h">' + icon + "<div><b>" + (ready ? "Works offline" : "Not ready for offline yet") + "</b><small>" + sub + "</small></div>" + btn + "</div>" + (busy ? '<div class="g-off-bar"><i></i></div>' : "") +
      '<ul class="g-off-l">' + rows.map(function (r) { return '<li class="' + (r[1] ? "y" : "n") + '"><i class="bi bi-' + (r[1] ? "check-lg" : "dash-lg") + '"></i><span>' + r[0] + "</span><em>" + (r[1] ? "ready" : r[2]) + "</em></li>"; }).join("") + "</ul></div>";
  }
  async function drawOffline() {
    var el = $("#g-off"); if (!el || !HFM || !eng) return; var o = await HFM.offline(), t = document.createElement("div"); el = $("#g-off"); if (!el) return;
    t.innerHTML = offlineCard(o, S.engine || {}, eng.hfConf()); el.replaceWith(t.firstChild); wireOffline();
  }
  function wireOffline() { var b = $("#s-off"); if (b) b.addEventListener("click", makeOffline); }
  /** Saves the app, fonts and the model runtime for offline use, one visible step at a time, only when there is really a connection. */
  async function makeOffline() {
    if (S.off && S.off.busy) return;
    if (!(await HFM.probe(true))) { toast("You’re offline — connect to the internet first."); drawOffline(); return; }
    S.off = { busy: true, step: "Asking the browser to keep your data…" }; drawOffline();
    var kept = await HFM.persist(); S.off.step = "Saving the app, fonts and icons…"; drawOffline();
    var wlE = S.engine && S.engine.engine === "webllm", hf = ownModel(S.engine), r = await Promise.race([HFM.precache(hf && !wlE, wlE), new Promise(function (res) { setTimeout(function () { res(null); }, 60000); })]);
    S.off = { busy: false }; var o = await HFM.offline(); await drawOffline();
    toast(!r ? "Couldn’t reach the offline copy — reload this page once and try again." : o.app && (!hf || (wlE ? o.wlEngine : o.engine)) && kept ? "Saved. This now works with no connection." : o.app && hf && !(wlE ? o.wlEngine : o.engine) ? "App saved. Reload this page once while online to finish the model runtime." : kept ? "Saved for offline use." : "Saved, but the browser hasn’t promised to keep it.");
  }
  /* ---------- the model picker ----------
     A modal with three sections: Models (pick one), Find more (Hugging Face), Storage (what's saved, offline use, delete). On a phone it is a full-screen
     sheet with the sections as bottom tabs. Models are grouped by who makes them; each can run on more than one runtime (WebLLM, Transformers.js) and the
     app picks the best one for this device — the runtime is only a detail you can open. */
  var pick = { tab: "models", q: "", f: "all", open: {}, rt: {}, confirm: null, hub: null, hubq: "", ctx: null, items: {}, wipe: false };
  var FILTERS = [["all", "All"], ["saved", "Saved"], ["fit", "Fits this device"], ["code", "Code"], ["reasoning", "Reasoning"], ["multilingual", "Multilingual"]];
  var TAGNAME = { code: "Code", reasoning: "Reasoning", multilingual: "Multilingual", math: "Maths" };
  var RTNAME = { webllm: "WebLLM", hf: "Transformers.js", chrome: "Chrome" };
  var TABS = [["models", "grid", "Models", "Choose what runs your chats"], ["find", "search", "Find more", "Search Hugging Face for other models"], ["storage", "hdd", "Storage", "What’s saved on this device"]];
  /** A model that isn't here yet needs room for what's left of it (plus working space). */
  function roomFit(f, bytes, part, c, have) {
    if (have || f.level === "block" || !isFinite(c.free) || !bytes) return f; var need = bytes * (1 - (part || 0)) * 1.08 + 250e6;
    return c.free < need ? { level: "block", why: "Needs about " + HFM.fmtBytes(need) + " of free space; this browser has " + HFM.fmtBytes(Math.max(0, c.free)) + " left." } : f;
  }
  /** The ways this model can run here, each with its size, fit, and whether it is already on the device. */
  function rtOpts(e, c) {
    var o = [], w, h, p, f, hh, wh;
    if (e.wl) { w = e.wl; p = HFM.wlPlan(w); f = HFM.wlFit(w, p); wh = (c.wlCached[w.id] || 0) > 1e6; f = roomFit(f, w.bytes, c.part[w.id], c, wh); o.push({ rt: "webllm", id: w.id, fit: f, bytes: w.bytes, part: c.part[w.id] || 0, where: "GPU", vram: p.vram, have: wh, run: !!p.modelId && c.info.engine === "webllm" && c.info.id === p.modelId }); }
    if (e.hf) { h = e.hf; p = HFM.plan(h, c.conf.device); f = HFM.fit(h, p); hh = (c.cached[h.id] || 0) > 1e6; f = roomFit(f, p.bytes, 0, c, hh); o.push({ rt: "hf", id: h.id, fit: f, bytes: p.bytes, where: p.device === "webgpu" ? "GPU" : "CPU", have: hh, run: c.info.engine === "hf" && c.info.id === h.id }); }
    return o;
  }
  /** Which runtime a tap on "Use" or "Get" means: your choice, else what's running, else what's saved, else the one that fits best (WebLLM first, since it is faster on a GPU). */
  function bestRt(opts, chosen) {
    var x = chosen && opts.filter(function (o) { return o.rt === chosen; })[0]; if (x) return x;
    var ok = opts.filter(function (o) { return o.fit.level !== "block"; }), r = ok.filter(function (o) { return o.run; })[0] || ok.filter(function (o) { return o.have; })[0]; if (r) return r;
    ok.sort(function (a, b) { return (a.fit.level === "warn") - (b.fit.level === "warn") || (b.rt === "webllm") - (a.rt === "webllm"); });
    return ok[0] || opts[0];
  }
  function itemOf(e, c) {
    var opts = rtOpts(e, c), b = bestRt(opts, pick.rt[e.key]), run = opts.some(function (o) { return o.run && o.have; });   // selected but not downloaded yet isn't "in use"
    return { e: e, opts: opts, b: b, run: run, have: opts.some(function (o) { return o.have; }), blocked: b.fit.level === "block" && !run, size: b.bytes || 0 };
  }
  function chromeItem(c) {
    var ok = typeof window.LanguageModel !== "undefined";
    return { chrome: true, e: { key: "chrome", name: "Gemini Nano", family: "Gemini", maker: "Google", blurb: "Built into Chrome. Nothing to download here — Chrome manages it, and it works offline.", tags: [] }, opts: [], b: { rt: "chrome", fit: { level: ok ? "ok" : "block", why: "Needs desktop Chrome with the Prompt API turned on." } }, run: c.info.engine === "chrome", have: ok, blocked: !ok, size: 0 };
  }
  function matches(it, q, f) {
    var e = it.e;
    if (q) { var hay = (e.name + " " + e.family + " " + e.maker + " " + e.key + " " + e.tags.join(" ") + " " + (e.blurb || "")).toLowerCase(); if (!q.toLowerCase().split(/\s+/).every(function (t) { return hay.indexOf(t) > -1; })) return false; }
    if (f === "saved") return it.have || it.run; if (f === "fit") return !it.blocked;
    return f === "all" || e.tags.indexOf(f) > -1;
  }
  function hue(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function avatar(name) { return '<span class="mm-av" style="--h:' + hue(name) + '" aria-hidden="true">' + esc(name.charAt(0)) + "</span>"; }
  function itemHtml(it, c) {
    var e = it.e, b = it.b, d = c.d, key = esc(e.key), opts = it.opts, open = !!pick.open[e.key], ids = opts.map(function (o) { return o.id; }).join(" ");
    var busy = !!(sheet.dl && opts.some(function (o) { return o.id === sheet.dl.id; })), rec = !it.blocked && (e.recM && d.mobile || e.recD && !d.mobile);
    var act = busy ? '<button type="button" class="g-pill-btn" data-act="cancel">Cancel</button>'
      : it.run ? '<span class="g-pill-btn on"><i class="bi bi-check2"></i> In use</span>'
      : it.blocked ? '<span class="g-pill-btn dis">Unavailable</span>'
      : it.have ? '<button type="button" class="g-pill-btn" data-act="use">Use</button>'
      : pick.confirm === e.key ? '<button type="button" class="g-pill-btn pri" data-act="get"><i class="bi bi-download"></i> Start download</button>'
      : '<button type="button" class="g-pill-btn pri" data-act="get"' + (HFM.isOffline() ? ' disabled title="Needs a connection"' : "") + '><i class="bi bi-' + (b.part ? "arrow-repeat" : "download") + '"></i> ' + (b.part ? "Resume " + Math.round(b.part * 100) + "%" : b.bytes ? HFM.fmtBytes(b.bytes) : "Get") + "</button>";
    var confirm = pick.confirm === e.key && !it.have ? '<div class="g-confirm"><b>' + HFM.fmtBytes(b.bytes) + " download</b> — uses about " + HFM.fmtBytes(b.bytes) + " of disk" + (b.vram ? " and ~" + (b.vram / 1000).toFixed(1) + " GB of video memory" : "") + (isFinite(c.free) ? " (" + HFM.fmtBytes(Math.max(0, c.free)) + " free)" : "") + ". Best on Wi‑Fi. It resumes if interrupted, so you can close this page and come back.</div>" : "";
    var why = b.fit.level !== "ok" ? b.fit.why : e.blurb;
    var meta = it.chrome ? "<span>Built in</span><span>On-device</span>" : "<span>" + (b.bytes ? HFM.fmtBytes(b.bytes) : "size unknown") + "</span><span>" + b.where + '</span><span class="g-rt">' + RTNAME[b.rt] + "</span>";
    var tags = e.tags.map(function (t) { return '<u class="tg">' + (TAGNAME[t] || t) + "</u>"; }).join("");
    var more = "";
    if (open && !it.chrome) {
      more = '<div class="g-r-more">' + (opts.length > 1 ? '<div class="g-opts" role="radiogroup" aria-label="Runs with">' + opts.map(function (o) {
        return '<button type="button" role="radio" aria-checked="' + (o === b) + '" class="g-opt' + (o === b ? " on" : "") + '" data-act="rt" data-rt="' + o.rt + '"' + (o.fit.level === "block" ? " disabled" : "") + "><b>" + RTNAME[o.rt] + "</b><span>" + o.where + " · " + (o.bytes ? HFM.fmtBytes(o.bytes) : "size unknown") + (o.vram ? " · ~" + (o.vram / 1000).toFixed(1) + " GB video memory" : "") + (o.fit.level === "block" ? " · " + esc(o.fit.why) : "") + "</span>" + (o.have ? "<em>saved</em>" : "") + "</button>";
      }).join("") + "</div>"
        : '<p class="g-set-d">Runs with <b>' + RTNAME[b.rt] + "</b> on your " + (b.where === "GPU" ? "graphics card" : "processor") + (b.vram ? " — about " + (b.vram / 1000).toFixed(1) + " GB of video memory" : "") + ".</p>") +
        '<div class="g-r-ops">' + opts.filter(function (o) { return o.have && !o.run; }).map(function (o) { return '<button type="button" class="g-link" data-act="del" data-rt="' + o.rt + '">Remove ' + (opts.length > 1 ? RTNAME[o.rt] + " copy " : "") + "from this device</button>"; }).join("") + (e.custom ? '<button type="button" class="g-link" data-act="forget">Remove from my list</button>' : "") + "</div></div>";
    }
    return '<div class="g-r' + (it.run ? " on" : "") + (it.blocked ? " block" : "") + '" data-key="' + key + '" data-ids="' + esc(ids) + '"><div class="g-r-main"><div class="g-r-t"><b>' + esc(e.name) + "</b>" + (rec ? '<u class="pick">recommended</u>' : "") + (it.have && !it.chrome ? '<u class="ok">saved</u>' : "") + tags + "</div><small>" + esc(why) + '</small><div class="g-r-meta">' + meta + (it.chrome ? "" : '<button type="button" class="g-link" data-act="more" aria-expanded="' + open + '">' + (open ? "Hide details" : "Details") + "</button>") + "</div>" +
      '<div class="g-r-prog"' + (busy ? "" : " hidden") + '><i style="width:' + (busy ? Math.round(sheet.dl.pct * 100) : 0) + '%"></i></div>' + (busy ? '<div class="g-r-pt">' + dlText() + "</div>" : "") + confirm + more + '</div><div class="g-r-act">' + act + "</div></div>";
  }
  /** Redraws only the list (so typing in the search box never loses focus). */
  function drawList() {
    var host = $("#mm-list"), c = pick.ctx; if (!host || !c) return;
    var all = HFM.entries().map(function (e) { return itemOf(e, c); }); all.unshift(chromeItem(c)); pick.items = {}; all.forEach(function (it) { pick.items[it.e.key] = it; });
    var items = all.filter(function (it) { return matches(it, pick.q, pick.f); }), filtering = !!pick.q.trim() || pick.f !== "all";
    var by = Object.create(null); items.forEach(function (it) { (by[it.e.maker || "Other"] = by[it.e.maker || "Other"] || []).push(it); });
    var order = HFM.MAKER_ORDER.filter(function (m) { return by[m]; }).concat(Object.keys(by).filter(function (m) { return HFM.MAKER_ORDER.indexOf(m) < 0; }));
    var rank = function (it) { return it.run ? 0 : it.have ? 1 : it.blocked ? 3 : 2; };
    var html = order.map(function (m) {
      var list = by[m].sort(function (a, b) { return rank(a) - rank(b) || a.size - b.size || a.e.name.localeCompare(b.e.name, undefined, { numeric: true }); }), k = "acc:" + m;
      var saved = list.filter(function (it) { return it.have && !it.chrome; }).length, inuse = list.some(function (it) { return it.run; }), fam = {}; list.forEach(function (it) { if (it.e.family) fam[it.e.family] = 1; });
      var open = pick.open[k] !== undefined ? pick.open[k] : (filtering || inuse || saved > 0);
      return '<details class="mm-acc" data-k="' + esc(k) + '"' + (open ? " open" : "") + "><summary>" + avatar(m) + '<span class="mm-acc-t"><b>' + esc(m === "Other" ? "Other & added by you" : m) + "</b><small>" + Object.keys(fam).slice(0, 4).join(" · ") + "</small></span>" +
        '<span class="mm-acc-n">' + (inuse ? '<u class="live">in use</u>' : "") + (saved ? '<u class="ok">' + saved + " saved</u>" : "") + "<em>" + list.length + "</em></span></summary><div class=\"g-rows\">" + list.map(function (it) { return itemHtml(it, c); }).join("") + "</div></details>";
    }).join("");
    if (!filtering) {   // image & voice helpers
      var media = HFM.catalog.filter(function (m) { return m.kind === "vlm" || m.kind === "asr"; }), mo = pick.open["acc:media"];
      html += '<details class="mm-acc" data-k="acc:media"' + (mo ? " open" : "") + "><summary>" + avatar("Add-ons") + '<span class="mm-acc-t"><b>Image &amp; voice add-ons</b><small>Let any chat model read pictures and voice clips</small></span><span class="mm-acc-n"><em>' + media.length + '</em></span></summary><div class="g-rows">' + media.map(function (m) { return rowHtml(m, c.conf, c.cached, c.d); }).join("") + "</div></details>";
    }
    if (!items.length) html = '<p class="g-empty">' + (pick.q ? "No listed models match “" + esc(pick.q) + "”." : "No models match this filter.") + "</p>";
    if (pick.q.trim().length > 1) html += '<button type="button" class="mm-tofind" data-act="tofind"><i class="bi bi-search"></i><span>Search Hugging Face for “' + esc(pick.q.trim()) + '”</span><i class="bi bi-arrow-right"></i></button>';
    host.innerHTML = html; wireMedia(host);
  }
  /** One tap on "Use" or "Get": pin this model on the runtime that suits the device, fetching it first if it isn't here yet. */
  async function chooseModel(it) {
    var o = it.b;
    if (it.chrome) { eng.setPref("engine", "chrome"); S.autoDl = false; await switchEngine(); renderEngine(); return; }
    if (!o.have && !(await HFM.probe(true))) { toast("You’re offline — that model isn’t on this device yet. Connect once to download it."); renderEngine(); return; }
    if (o.rt === "webllm") eng.setWlConf({ model: o.id }); else eng.setHfConf({ llm: o.id });
    eng.setPref("engine", o.rt); S.autoDl = true; S.closeOnReady = true; await switchEngine(); renderEngine();
  }
  async function removeCopy(rt, id) { eng.stopWorker(); eng.stopWL(); await (rt === "webllm" ? HFM.wlRemove(id) : HFM.remove(id)); }
  async function pickAction(btn) {
    var row = btn.closest(".g-r"), act = btn.dataset.act, it = row && row.dataset.key ? pick.items[row.dataset.key] : null, conf = eng.hfConf();
    if (act === "tofind") { pick.tab = "find"; pick.hubq = pick.q.trim(); renderEngine().then(function () { hubSearch(pick.hubq); }); return; }
    if (!it) return;
    if (act === "more") { pick.confirm = null; pick.open[it.e.key] = !pick.open[it.e.key]; return drawList(); }
    if (act === "rt") { pick.rt[it.e.key] = btn.dataset.rt; return drawList(); }
    if (act === "get" && !it.chrome && !it.have && !it.b.part && it.b.bytes >= 1.5e9 && pick.confirm !== it.e.key) { pick.confirm = it.e.key; return drawList(); }   // big download: say what it costs first
    pick.confirm = null;
    if (act === "use" || act === "get") return chooseModel(it);
    if (act === "cancel") { if (S.createCtl) S.createCtl.abort(); else { eng.stopWorker(); eng.stopWL(); } sheet.dl = null; return renderEngine(); }
    if (act === "del") { var o = it.opts.filter(function (x) { return x.rt === btn.dataset.rt; })[0]; if (!o) return; await removeCopy(o.rt, o.id); toast(it.e.name + " removed from this device."); return renderEngine(); }
    if (act === "forget") { var m = it.e.hf; if (!m) return; await HFM.remove(m.id); HFM.removeCustom(m.id); eng.setHfConf({ custom: (conf.custom || []).filter(function (x) { return x !== m.id; }) }); toast(m.name + " removed."); renderEngine(); }
  }

  /* ----- Find more: Hugging Face ----- */
  async function hubSearch(q) {
    q = (q || "").trim(); if (q.length < 2) return; pick.hubq = q; pick.hub = { q: q, loading: true }; drawHub();
    try {
      if (window.NanoTools && NanoTools.log) NanoTools.log("huggingface.co", "searched models for “" + q + "”");
      var r = await fetch("https://huggingface.co/api/models?filter=onnx&filter=transformers.js&filter=text-generation&sort=downloads&direction=-1&limit=30&search=" + encodeURIComponent(q)); if (!r.ok) throw new Error("Hugging Face answered " + r.status + ".");
      pick.hub = { q: q, res: (await r.json()).filter(function (x) { return (x.tags || []).indexOf("gguf") < 0; }).map(function (x) { return { id: x.id, dl: x.downloads, likes: x.likes }; }) };   // browser-ready ONNX repos only
    } catch (e) { pick.hub = { q: q, err: HFM.isOffline() ? "You’re offline — searching needs a connection." : "Couldn’t reach Hugging Face. " + ((e && e.message) || "") }; }
    drawHub();
  }
  function drawHub() {
    var host = $("#mm-hubres"); if (!host) return; var h = pick.hub;
    if (!h) { host.innerHTML = '<p class="g-set-d">Try a model family or a use — “qwen”, “gemma”, “coder”, “tiny”.</p>'; return; }
    if (h.loading) { host.innerHTML = '<p class="g-set-d"><span class="g-mini-spin"></span> Searching…</p>'; return; }
    if (h.err) { host.innerHTML = '<p class="g-set-d g-warn">' + esc(h.err) + "</p>"; return; }
    var have = pick.ctx ? pick.ctx.conf.custom || [] : [], res = h.res.filter(function (r) { return !HFM.byId(r.id) && have.indexOf(r.id) < 0; });
    host.innerHTML = res.length ? '<div class="g-rows">' + res.map(function (r) { return '<div class="g-r" data-hubid="' + esc(r.id) + '"><div class="g-r-main"><div class="g-r-t"><b>' + esc(r.id.split("/").pop()) + "</b></div><small>" + esc(r.id.split("/")[0]) + " · " + (r.dl || 0).toLocaleString() + ' downloads</small></div><div class="g-r-act"><button type="button" class="g-pill-btn" data-act="hubadd"><i class="bi bi-plus-lg"></i> Add</button></div></div>'; }).join("") + "</div>"
      : '<p class="g-set-d">Nothing new found for “' + esc(h.q) + "”.</p>";
  }
  function addCustom(id) {
    var conf = eng.hfConf(), cs = (conf.custom || []).slice(); if (cs.indexOf(id) < 0) cs.push(id); eng.setHfConf({ custom: cs }); toast(id.split("/").pop() + " added — find it under “Other & added by you” in Models."); return renderEngine();
  }
  function findBody(c) {
    var mine = HFM.ofKind("llm").filter(function (m) { return m.custom; });
    return '<div class="mm-card"><h3>Search Hugging Face</h3><p class="g-set-d">Thousands of browser-ready chat models (ONNX) are on the Hugging Face Hub. Only your search text is sent, and only when you search.</p>' +
      '<form class="mm-form" id="mm-hubform"><input type="search" id="mm-hubq" placeholder="e.g. qwen, gemma, coder…" autocomplete="off" spellcheck="false" aria-label="Search Hugging Face" value="' + esc(pick.hubq) + '"><button class="btn btn-p btn-sm" type="submit">Search</button></form><div id="mm-hubres"></div></div>' +
      '<div class="mm-card"><h3>Add by ID</h3><p class="g-set-d">Know the exact repository? Paste it, like <code>onnx-community/Qwen2.5-0.5B-Instruct</code>.</p><form class="mm-form" id="mm-addform"><input type="text" id="s-hf-custom" placeholder="org/name" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Hugging Face model id"><button class="btn btn-sm" type="submit">Add</button></form>' +
      '<p class="g-set-d">Sizes aren’t checked for models added this way, so very large ones can run out of memory.</p></div>' +
      '<div class="mm-card"><h3>Your added models</h3>' + (mine.length ? '<div class="mm-lines">' + mine.map(function (m) { return '<div class="mm-line"><div><b>' + esc(m.name) + "</b><small>" + esc(m.id) + '</small></div><button type="button" class="g-link" data-act="forget" data-id="' + esc(m.id) + '">Remove</button></div>'; }).join("") + "</div>" : '<p class="g-set-d">Nothing yet.</p>') + "</div>";
  }

  /* ----- Storage ----- */
  function storageBody(c, st, off) {
    var rows = [];
    HFM.catalog.forEach(function (m) { if ((c.cached[m.id] || 0) > 1e6) rows.push({ rt: "hf", id: m.id, name: m.name, bytes: c.cached[m.id], kind: m.kind }); });
    HFM.wlCatalog.forEach(function (m) { if ((c.wlCached[m.id] || 0) > 1e6) rows.push({ rt: "webllm", id: m.id, name: m.name, bytes: c.wlCached[m.id] }); else if (c.part[m.id]) rows.push({ rt: "webllm", id: m.id, name: m.name, bytes: m.bytes * c.part[m.id], partial: c.part[m.id] }); });
    rows.sort(function (a, b) { return b.bytes - a.bytes; });
    var used = rows.reduce(function (a, r) { return a + r.bytes; }, 0), pct = st.quota ? Math.max(used ? 1.5 : 0, Math.min(100, used / st.quota * 100)) : 0, info = S.engine || {};
    var rowsHtml = rows.length ? '<div class="mm-lines">' + rows.map(function (r) {
      return '<div class="mm-line" data-rt="' + r.rt + '" data-id="' + esc(r.id) + '"><div><b>' + esc(r.name) + (r.partial ? ' <u class="tg">incomplete · ' + Math.round(r.partial * 100) + "%</u>" : "") + "</b><small>" + HFM.fmtBytes(r.bytes) + " · " + RTNAME[r.rt] + (r.kind === "vlm" ? " · image add-on" : r.kind === "asr" ? " · voice add-on" : "") + "</small></div><span>" + (r.partial ? '<button type="button" class="g-link" data-act="resume">Resume</button> ' : "") + '<button type="button" class="g-link" data-act="rm">Remove</button></span></div>';
    }).join("") + "</div>" : '<p class="g-set-d">No models are saved on this device yet.</p>';
    var wipeBtn = pick.wipe ? '<div class="mm-danger-row"><span>Delete everything, ' + HFM.fmtBytes(used) + "?</span>" + '<button type="button" class="btn btn-sm mm-del" data-act="wipe-yes">Yes, delete all</button><button type="button" class="btn btn-sm" data-act="wipe-no">Keep</button></div>'
      : '<button type="button" class="btn btn-sm mm-del" data-act="wipe"' + (!rows.length ? " disabled" : "") + '><i class="bi bi-trash3"></i> Delete all model data</button>';
    return '<div class="mm-card"><div class="mm-meter"><div><b>' + HFM.fmtBytes(used) + "</b><small>of models on this device</small></div><div>" + (st.quota ? "<small>" + HFM.fmtBytes(Math.max(0, st.quota - st.usage)) + " free of " + HFM.fmtBytes(st.quota) + " your browser allows</small>" : "") + '</div></div><div class="mm-bar"><i style="width:' + pct + '%"></i></div>' +
      '<p class="g-set-d">' + (st.persisted ? '<i class="bi bi-check2-circle" style="color:var(--ok)"></i> Your browser has promised to keep these.' : 'The browser may clear them when space is low. <button type="button" class="g-link" data-act="persist">Ask it to keep them</button>') + "</p></div>" +
      '<div class="mm-card"><h3>Downloaded</h3>' + rowsHtml + "</div>" +
      '<div class="mm-card"><h3>Offline use</h3><p class="g-set-d">Save the app and your model once, and chat with no connection at all.</p>' + offlineCard(off, info, c.conf) + "</div>" +
      '<div class="mm-card"><h3>Performance</h3><p class="g-set-d">Where Transformers.js models run. WebLLM models always use the graphics card.</p><div class="g-seg" role="group" aria-label="Run on">' + [["auto", "Automatic"], ["webgpu", "Graphics card"], ["wasm", "Processor"]].map(function (m) { return '<button type="button" data-dev="' + m[0] + '" class="' + (c.conf.device === m[0] ? "on" : "") + '"' + (m[0] === "webgpu" && !c.d.webgpu ? " disabled" : "") + ">" + m[1] + "</button>"; }).join("") + "</div></div>" +
      '<div class="mm-card mm-danger"><h3>Delete all model data</h3><p class="g-set-d">Removes every downloaded model, unfinished download and saved model setting from this browser. Your chats aren’t touched. Models can be downloaded again any time.</p>' + wipeBtn + "</div>";
  }
  async function storageAction(btn) {
    var act = btn.dataset.act, line = btn.closest(".mm-line"), rt = line && line.dataset.rt, id = line && line.dataset.id;
    if (act === "persist") { var ok = await HFM.persist(); toast(ok ? "Your browser will keep the models." : "The browser declined — it may clear them when space is low."); return renderEngine(); }
    if (act === "dev") return;
    if (act === "wipe") { pick.wipe = true; return renderEngine(); }
    if (act === "wipe-no") { pick.wipe = false; return renderEngine(); }
    if (act === "wipe-yes") {
      pick.wipe = false; sheet.dl = null; eng.stopWorker(); eng.stopWL(); var n = await HFM.clearAll();
      eng.setHfConf({ llm: null, vlm: undefined, asr: undefined, cpuBad: [] }); eng.setWlConf({ model: null }); eng.setPref("engine", "auto"); S.autoDl = false;
      toast(n ? "Deleted " + n + " model files." : "Nothing to delete."); renderEngine(); await switchEngine(); return renderEngine();
    }
    if (act === "rm" && rt) { var nm = $("b", line).textContent.replace(/\s*incomplete.*$/, ""); await removeCopy(rt, id); toast(nm + " removed."); return renderEngine(); }
    if (act === "resume" && rt === "webllm") { var e = HFM.entries().filter(function (x) { return x.wl && x.wl.id === id; })[0]; if (!e) return; pick.rt[e.key] = "webllm"; pick.tab = "models"; var it = itemOf(e, pick.ctx); return chooseModel(it); }
  }

  /* ----- the shell ----- */
  async function renderEngine() {
    var box = $("#g-modelmenu"); if (!box || box.hidden || !HFM || !eng) return; await HFM.detect();
    var card = $(".g-sheet-card", box), body = $("#mm-body", box), keep = body ? body.scrollTop : 0, tab = pick.tab, hadFocus = document.activeElement ? document.activeElement.id : "";
    var mode = eng.mode(), info = S.engine || await eng.info(), conf = eng.hfConf(), cached = await HFM.cached(), wlCached = await HFM.wlCached(), st = await HFM.storage(), off = await HFM.offline(), d = HFM.device;
    pick.ctx = { mode: mode, info: info, conf: conf, cached: cached, wlCached: wlCached, d: d, part: HFM.wlPartial(), free: st.quota ? st.quota - st.usage : Infinity };
    var own = ownModel(info), auto = mode === "auto";
    // Phones get a trimmed picker: no Hugging Face hub search (more choice, more ways to pick something too big — see HFM.evictOtherModels).
    var tabsFor = d.mobile ? TABS.filter(function (x) { return x[0] !== "find"; }) : TABS, t = tabsFor.filter(function (x) { return x[0] === tab; })[0] || tabsFor[0]; tab = t[0];   // a stale "find" tab from a desktop session falls back to "models" here on a phone
    var onDevice = info.engine === "chrome" || (info.engine === "hf" ? !!cached[info.id] : info.engine === "webllm" && !!wlCached[eng.wlConf().model]);
    var using = info.engine === "chrome" ? ["Gemini Nano", "Built into Chrome"] : own ? [esc(info.model), (onDevice ? RTNAME[info.engine] + " · " + (info.device === "webgpu" ? "graphics card" : "processor") : "Not downloaded yet")] : ["No model", "Choose one above"];
    var rail = tabsFor.map(function (x) { return '<button type="button" role="tab" data-tab="' + x[0] + '" aria-selected="' + (x[0] === t[0]) + '" class="' + (x[0] === t[0] ? "on" : "") + '"><i class="bi bi-' + x[1] + '"></i><span>' + x[2] + "</span></button>"; }).join("");
    var main = t[0] === "find" ? findBody(pick.ctx) : t[0] === "storage" ? storageBody(pick.ctx, st, off)
      : '<div class="mm-tools"><div class="g-find"><i class="bi bi-search"></i><input type="search" id="g-pk-q" placeholder="Search models — name, maker, “code”…" autocomplete="off" spellcheck="false" aria-label="Search models" value="' + esc(pick.q) + '"></div>' +
        '<div class="g-fchips" role="group" aria-label="Filter models">' + FILTERS.map(function (f) { return '<button type="button" data-f="' + f[0] + '" class="' + (pick.f === f[0] ? "on" : "") + '" aria-pressed="' + (pick.f === f[0]) + '">' + f[1] + "</button>"; }).join("") + '</div></div>' +
        (eng.crashNote ? '<p class="g-note warn"><i class="bi bi-exclamation-triangle"></i> ' + esc(eng.crashNote) + "</p>" : "") + (d.mobile ? '<p class="g-note"><i class="bi bi-phone"></i> ' + (sheet.dl ? "Keep this screen on while it downloads. If you leave, it picks up where it stopped." : "Phones keep one downloaded model at a time — picking a new one removes the last.") + "</p>" : "") + '<div id="mm-list"></div>';
    var foot = tab !== "models" ? "" : '<footer class="mm-foot"><span class="mm-dot ' + (own && !onDevice ? "warn" : info.engine ? "ok" : "") + '"></span><div class="mm-using"><b>' + using[0] + "</b><small>" + using[1] + '</small></div><label class="mm-switch" title="Automatic: Gemini Nano when Chrome has it, otherwise the best model for this device"><span>Automatic</span><input type="checkbox" id="mm-auto"' + (auto ? " checked" : "") + '><i class="mm-knob"></i></label></footer>';
    card.classList.add("mm");
    card.innerHTML = '<nav class="mm-rail" role="tablist" aria-label="Sections"><div class="mm-brand"><b>Models</b><small>' + (d.mobile ? "Phone" : d.tablet ? "Tablet" : "Computer") + (d.webgpu ? " · WebGPU" : " · CPU only") + (d.memoryGB ? " · ≥" + d.memoryGB + " GB" : "") + "</small></div>" + rail + '</nav><section class="mm-main"><header class="mm-head"><div><h2>' + t[2] + "</h2><p>" + t[3] + '</p></div><button type="button" class="ibtn" data-close aria-label="Close"><i class="bi bi-x-lg"></i></button></header><div class="mm-body" id="mm-body">' + main + "</div>" + foot + "</section>";
    var nb = $("#mm-body", box); if (tab === "models") drawList(); else if (tab === "find") drawHub(); nb.scrollTop = keep;
    $("[data-close]", box).addEventListener("click", closeModelMenu);
    $$("[data-tab]", box).forEach(function (b) { b.addEventListener("click", function () { if (pick.tab === b.dataset.tab) return; pick.tab = b.dataset.tab; pick.wipe = false; renderEngine(); }); });
    if (tab === "models") {
      var qi = $("#g-pk-q"); if (hadFocus === "g-pk-q") { qi.focus(); qi.setSelectionRange(qi.value.length, qi.value.length); }
      qi.addEventListener("input", function () { pick.q = this.value; drawList(); });
      $$("[data-f]", box).forEach(function (b) { b.addEventListener("click", function () { pick.f = b.dataset.f; $$("[data-f]", box).forEach(function (x) { var on = x.dataset.f === pick.f; x.classList.toggle("on", on); x.setAttribute("aria-pressed", on); }); drawList(); }); });
      $("#mm-list", box).addEventListener("click", function (ev) {
        var sm = ev.target.closest("summary"); if (sm) { ev.preventDefault(); var dt = sm.parentNode; dt.open = !dt.open; pick.open[dt.dataset.k] = dt.open; return; }
        var b = ev.target.closest("[data-act]"); if (b && !b.disabled) pickAction(b);
      });
      $("#mm-auto", box).addEventListener("change", function () { if (this.checked) { eng.setPref("engine", "auto"); S.autoDl = false; switchEngine().then(renderEngine); } else { eng.setPref("engine", info.engine || "auto"); toast("Pinned — your choice stays until you turn Automatic back on."); renderEngine(); } });
    } else if (tab === "find") {
      $("#mm-hubform", box).addEventListener("submit", function (ev) { ev.preventDefault(); hubSearch($("#mm-hubq").value); });
      $("#mm-addform", box).addEventListener("submit", function (ev) {
        ev.preventDefault(); if (HFM.isOffline()) { toast("You’re offline — a new model has to be downloaded, so it needs a connection."); return; }
        var v = $("#s-hf-custom").value.trim(); if (!/^[\w.-]+\/[\w.-]+$/.test(v)) { toast("Use the form org/name, like onnx-community/Qwen2.5-0.5B-Instruct."); return; } addCustom(v);
      });
      $("#mm-body", box).addEventListener("click", async function (ev) {
        var b = ev.target.closest("[data-act]"); if (!b) return;
        if (b.dataset.act === "hubadd") return addCustom(b.closest(".g-r").dataset.hubid);
        if (b.dataset.act === "forget") { var m = HFM.byId(b.dataset.id); if (!m) return; await HFM.remove(m.id); HFM.removeCustom(m.id); eng.setHfConf({ custom: (eng.hfConf().custom || []).filter(function (x) { return x !== m.id; }) }); toast(m.name + " removed."); renderEngine(); }
      });
    } else {
      $("#mm-body", box).addEventListener("click", function (ev) { var b = ev.target.closest("[data-act]"); if (b && !b.disabled) storageAction(b); var dv = ev.target.closest("[data-dev]"); if (dv && !dv.disabled) { eng.setHfConf({ device: dv.dataset.dev }); eng.stopWorker(); switchEngine().then(renderEngine); } });
      wireOffline();
    }
  }
  /** The image & voice add-on rows (they use the older row layout). */
  function wireMedia(host) {
    $$(".g-r[data-id]", host).forEach(function (row) {
      var id = row.dataset.id, kind = row.dataset.kind, m = HFM.byId(id), use = $("[data-act=use]", row), get = $("[data-act=get]", row), del = $("[data-act=del]", row), cancel = $("[data-act=cancel]", row);
      if (use) use.addEventListener("click", function (e) { e.stopPropagation(); selectMedia(id, kind); });
      if (get) get.addEventListener("click", function (e) { e.stopPropagation(); selectMedia(id, kind); });
      if (cancel) cancel.addEventListener("click", function (e) { e.stopPropagation(); if (S.createCtl) S.createCtl.abort(); else eng.stopWorker(); sheet.dl = null; renderEngine(); });
      if (del) del.addEventListener("click", async function (e) { e.stopPropagation(); eng.stopWorker(); await HFM.remove(id); toast(m.name + " removed."); renderEngine(); });
    });
  }
  /** Image and voice add-ons: choose, and fetch if needed. */
  async function selectMedia(id, kind) {
    if (!(await HFM.isCached(id)) && !(await HFM.probe(true))) { toast("You’re offline — that model isn’t on this device yet. Connect once to download it."); renderEngine(); return; }
    var m = HFM.byId(id), p = {}; p[kind] = id; eng.setHfConf(p);
    if (await HFM.isCached(id)) { renderEngine(); return; }
    sheet.dl = { id: id, kind: kind, pct: 0 }; renderEngine();
    try { await eng.ensure(kind, null); toast(m.name + " is ready."); } catch (e) { if (!(e && e.name === "AbortError")) toast("Couldn’t download: " + ((e && e.message) || e)); }
    sheet.dl = null; renderEngine();
  }
  if (eng) {
    eng.on("loading", function (p) { sheet.dl = { id: p.model.id, kind: p.kind, pct: 0 }; if (sheet.open) renderEngine(); });
    eng.on("progress", function (p) {
      sheet.dl = { id: p.model.id, kind: p.kind, pct: p.loaded || 0, bytes: p.bytes, total: p.total, phase: p.phase, note: p.note };
      var tx = $("#g-dl-txt"); if (tx && p.total && p.kind === "llm") tx.textContent = dlText();
      var row = document.querySelector('.g-r[data-id="' + p.model.id + '"], .g-r[data-ids~="' + p.model.id + '"]'); if (!row) return;   // updated in place: no re-render, so nothing flickers
      var bar = $(".g-r-prog", row); bar.hidden = false; $("i", bar).style.width = Math.round((p.loaded || 0) * 100) + "%"; var pt = $(".g-r-pt", row); if (pt) pt.textContent = dlText();
    });
    eng.on("cached", function () { sheet.dl = null; if (sheet.open) renderEngine(); });
    eng.on("failed", function () { sheet.dl = null; if (sheet.open) renderEngine(); });   // a failed download must not leave a stale progress bar behind
  }

  function modelName() { var i = S.engine; return !i || !i.engine ? "No model" : i.engine === "chrome" ? "Gemini Nano" : i.model; }
  function drawModelBtn() {
    var b = $("#g-model"); if (!b || !eng) return; b.hidden = !eng.supported();
    if (S.loadPct != null) {   // loading: a live ring instead of the model name
      var pct = Math.round(S.loadPct * 100), C = 50.27;
      if (!b.dataset.ld) { b.dataset.ld = 1; b.innerHTML = '<svg class="g-ring-mini" viewBox="0 0 20 20" aria-hidden="true"><circle class="bg" cx="10" cy="10" r="8"/><circle class="arc" cx="10" cy="10" r="8"/></svg><span></span><i class="bi bi-chevron-up"></i>'; }
      $(".arc", b).style.strokeDashoffset = String(C * (1 - S.loadPct)); $("span", b).textContent = (S.loadPct > 0 ? "Loading " + pct + "%" : "Loading…"); return;
    }
    delete b.dataset.ld;
    var auto = eng.mode() === "auto", hf = ownModel(S.engine);
    b.innerHTML = '<i class="bi bi-' + (hf ? "box" : "cpu") + '"></i><span>' + (auto ? "<em>Auto</em> · " : "") + esc(modelName()) + (hf && S.engine.device === "webgpu" ? " · GPU" : hf ? " · CPU" : "") + '</span><i class="bi bi-chevron-up"></i>';
  }
  /** Loading a model you already have: no card. The composer itself shows it (ring on the model chip, hairline on the box), and you can keep typing. */
  var ph0 = null;
  function beginInline() {
    S.loadPct = 0; ph0 = ph0 || ui.input.placeholder; ui.form.classList.remove("off"); ui.form.classList.add("loading"); ui.input.disabled = false; ui.send.disabled = false;
    ui.input.placeholder = "Loading… you can type now"; drawModelBtn(); inlineProg(0);
  }
  function endInline() { if (S.loadPct == null) return; S.loadPct = null; ui.form.classList.remove("loading"); if (ph0) ui.input.placeholder = ph0; inlineProg(0); drawModelBtn(); }
  function inlineProg(p) { var i = $("#g-box-prog"); if (i) i.style.transform = "scaleX(" + (S.loadPct == null ? 0 : Math.max(0.03, p)) + ")"; }
  function closeModelMenu() { sheet.open = false; if (eng) eng.crashNote = ""; document.body.classList.remove("g-sheet-on"); var m = $("#g-modelmenu"); if (m) m.hidden = true; var b = $("#g-model"); if (b) { b.setAttribute("aria-expanded", "false"); } }
  async function openModelMenu() {
    var m = $("#g-modelmenu"), b = $("#g-model"); if (sheet.open) return closeModelMenu();
    sheet.open = true; m.hidden = false; b.setAttribute("aria-expanded", "true"); document.body.classList.add("g-sheet-on"); await renderEngine();
  }
  (function () {
    var m = $("#g-modelmenu"); if (!m) return; document.body.appendChild(m);   // outside the composer, so nothing in the page can dim or clip it
    $(".g-sheet-bg", m).addEventListener("click", closeModelMenu);
    var b = $("#g-model"); if (b) b.addEventListener("click", function () { openModelMenu(); });
  })();
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && sheet.open) closeModelMenu(); });

  /* ---------- Agent tab: tools, internet switch, network log ---------- */
  function renderNetLog() {
    var ul = $("#s-netlog"); if (!ul || !window.NanoTools) return; ul.innerHTML = ""; var log = NanoTools.netlog;
    if (!log.length) { ul.innerHTML = '<li class="g-nolog">No requests yet — nothing has left this page.</li>'; return; }
    log.slice(0, 8).forEach(function (e) { ul.appendChild(el("li", null, '<i class="bi bi-arrow-up-right"></i><b>' + esc(e.host) + "</b><span>" + esc(e.what) + "</span><time>" + new Date(e.t).toLocaleTimeString() + "</time>")); });
  }
  function renderAgent() {
    var chat = S.chat; if (!chat || !window.NanoTools) return;
    var t = chat.settings.tools, net = pref("net", true) === true, box = $("#s-tools-list");
    $("#s-tools-on").checked = !!t.on; $("#s-tools-steps").value = t.steps; $("#s-tools-steps-v").textContent = t.steps + (t.steps === 1 ? " call" : " calls"); $("#s-net").checked = net;
    box.innerHTML = '<h3 class="g-ch">Tools</h3>';
    ["local", "site", "app", "web"].forEach(function (g) {
      var list = NanoTools.tools.filter(function (x) { return x.group === g; }); if (!list.length) return;
      box.appendChild(el("div", "g-tg", "<span>" + esc(NanoTools.GROUPS[g]) + "</span>" + (g === "web" ? "<em>" + (net ? "allowed" : "off — enable under Internet below") + "</em>" : "")));
      list.forEach(function (tool) {
        var on = t.enabled.indexOf(tool.name) > -1, dis = tool.group === "web" && !net;
        var row = el("label", "g-tool-row" + (dis ? " dim" : ""), '<input type="checkbox"' + (on ? " checked" : "") + '><span class="g-knob"></span><span class="g-sw-t"><b><i class="bi bi-' + tool.icon + '"></i> ' + esc(tool.name) + (tool.net ? ' <span class="g-call-net"><i class="bi bi-globe2"></i> ' + esc(tool.net) + "</span>" : "") + "</b><small>" + esc(tool.description) + "</small></span>");
        $("input", row).addEventListener("change", function () { var i = t.enabled.indexOf(tool.name); if (this.checked && i < 0) t.enabled.push(tool.name); else if (!this.checked && i > -1) t.enabled.splice(i, 1); save(); drawMeters(); if (!S.chat.messages.length) renderChat(); });
        box.appendChild(row);
      });
    });
    renderNetLog();
  }
  function initAgent() {
    if (!window.NanoTools) { $$('[data-tab=agent], [data-pane=agent]').forEach(function (n) { n.hidden = true; }); return; }
    $("#s-tools-on").addEventListener("change", function () { var v = this.checked; setSet(function (st) { st.tools.on = v; }); drawMeters(); if (!S.chat.messages.length) renderChat(); toast(v ? "Tools are on for this chat." : "Tools are off for this chat."); });
    $("#s-tools-steps").addEventListener("input", function () { $("#s-tools-steps-v").textContent = this.value + (+this.value === 1 ? " call" : " calls"); });
    $("#s-tools-steps").addEventListener("change", function () { var v = +this.value; setSet(function (st) { st.tools.steps = v; }); });
    $("#s-net").addEventListener("change", function () {
      var v = this.checked;
      if (v && !confirm("Turn on internet tools?\n\nWhen the model uses one, only that tool’s own query (a place name, a word to define, a currency pair, a search term) is sent to the site named on the tool — Wikipedia, Open-Meteo, GitHub, Frankfurter, dictionaryapi.dev or southshore.photo. Your messages and chats never leave this device.\n\nFor “weather here”, your browser asks you for permission to share your location first (you can say no); the coordinates are rounded to about 1 km and sent only to Open-Meteo.\n\nEvery request is listed under Internet.")) { this.checked = false; return; }
      Store.setPref("net", v); renderAgent(); drawMeters(); if (S.chat && !S.chat.messages.length) renderChat(); toast(v ? "Internet tools allowed." : "Internet tools off.");
    });
    $("#g-netclear").addEventListener("click", function () { NanoTools.netlog.length = 0; renderNetLog(); });
    NanoTools.onNet(renderNetLog); syncers.push(renderAgent);
  }
  syncers.push(function () { renderEngine(); var c = $("#s-engine"); if (c && !c.dataset.w) { c.dataset.w = 1; c.innerHTML = '<h3 class="g-ch">Models</h3><p class="g-set-d" style="margin-top:0">Engine, downloads, storage and custom models live in the model switcher.</p><button class="btn btn-sm g-wide" type="button" id="s-open-models"><i class="bi bi-cpu"></i> Open model switcher</button>'; $("#s-open-models").addEventListener("click", function () { document.body.classList.remove("g-set-open"); openModelMenu(); }); } });
  /** Display options live in the browser, not in a chat: they follow you to every chat. */
  function applyView() { $(".g-app").classList.toggle("nowrap", pref("wrap", true) === false); }
  function initView() {
    [["#s-wrap", "wrap"], ["#s-autoscroll", "autoscroll"]].forEach(function (x) {
      var c = $(x[0]); c.checked = pref(x[1], true) !== false;
      c.addEventListener("change", function () { Store.setPref(x[1], c.checked); applyView(); if (x[1] === "autoscroll" && c.checked) toBottom(true); });
    }); applyView();
  }
  function initPanel() {
    initView(); initAgent();
    $$(".g-tabs button").forEach(function (b, i, all) {
      b.addEventListener("click", function () { setTab(b.dataset.tab); });
      b.addEventListener("keydown", function (e) { var d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!d) return; var n = all[(i + d + all.length) % all.length]; n.focus(); setTab(n.dataset.tab); });
    }); setTab(Store.prefs().tab || "context"); $("#g-panel-x").addEventListener("click", closePanels);
    var pb = $("#s-personas");
    PERSONAS.forEach(function (p) {
      var b = el("button", "g-persona", '<i class="bi bi-' + p.icon + '"></i>' + esc(p.name)); b.type = "button"; b.dataset.id = p.id;
      b.addEventListener("click", function () { S.chat.persona = p.id; S.chat.system = ""; if (!S.chat.messages.length && S.chat.titleAuto) { /* keep */ } save(); renderChat(); syncPanel(); }); pb.appendChild(b);
    });
    $("#s-system").addEventListener("change", function () { var v = this.value.trim(), p = persona(S.chat.persona);
      if (!v) { S.chat.system = ""; S.chat.persona = "assistant"; } else if (p && v === p.system) S.chat.system = ""; else { S.chat.system = v; S.chat.persona = "custom"; }
      syncPanel(); save(); drawMeters(); toast("System prompt updated — applies from the next message."); });
    [["#s-lang-in", "langIn"], ["#s-lang-out", "langOut"]].forEach(function (x) {
      LANGS.forEach(function (l) { $(x[0]).appendChild(new Option(l[1] + " (" + l[0] + ")", l[0])); });
      $(x[0]).addEventListener("change", async function () {
        var chat = S.chat, prev = chat[x[1]]; chat[x[1]] = this.value;
        try { var a = await NanoLM.availability({ expectedInputs: inputTypes(chat, false), expectedOutputs: [{ type: "text", languages: [chat.langOut] }] }); if (a === "unavailable") { chat[x[1]] = prev; this.value = prev; toast("That language isn’t available on this device."); return; } } catch (e) {}
        save(); drawMeters(); toast("Language updated — applies from the next message.");
      });
    });
    SAMPLING.forEach(function (s) { $("#s-sampling").appendChild(new Option(s, s)); });
    $("#s-sampling").addEventListener("change", function () { setSet(function (st) { st.samplingMode = $("#s-sampling").value; }); toast("Sampling updated — applies from the next message."); });
    $("#s-topk").addEventListener("input", function () { $("#s-topk-v").textContent = this.value; }); $("#s-temp").addEventListener("input", function () { $("#s-temp-v").textContent = (+this.value).toFixed(2); });
    ["#s-topk", "#s-temp"].forEach(function (id) { $(id).addEventListener("change", function () { setSet(function (st) { st.topK = +$("#s-topk").value; st.temperature = +$("#s-temp").value; }); }); });
    $("#s-stream").addEventListener("change", function () { var v = this.checked; setSet(function (st) { st.stream = v; }); });
    $("#s-auto").addEventListener("change", function () { var v = this.checked; setSet(function (st) { st.autoCompact = v; }); });
    syncers.push(bindRange("#s-compact-at", "#s-compact-at-v", function () { return S.chat.settings.compactAt; }, function (v) { setSet(function (st) { st.compactAt = v; }); }, function (v) { return v + "%"; }));
    syncers.push(bindRange("#s-keep", "#s-keep-v", function () { return S.chat.settings.keep; }, function (v) { setSet(function (st) { st.keep = v; }); }, function (v) { return v + (v === 1 ? " exchange" : " exchanges"); }));
    // Per-chat context budget: from 512 tokens up to the model's whole window (= auto).
    var br = $("#s-budget"), bv = $("#s-budget-v");
    var MIN_BUDGET = 1024;   // below this there's no room for the system prompt + a summary + the kept exchanges, so compaction can't help
    function bshow() { var max = +br.max; bv.textContent = +br.value >= max ? "auto · " + fmt(max) : fmt(+br.value) + " tokens"; $("#s-budget-warn").hidden = +br.value >= 2048 || +br.value >= max; }
    br.addEventListener("input", bshow); br.addEventListener("change", function () { var max = +br.max; setSet(function (st) { st.budget = +br.value >= max ? null : +br.value; }); S.chat.usage.eff = effWin(S.chat, S.chat.usage.win); save(); drawMeters(); });
    syncers.push(function () { var max = caps.win || S.chat.usage.win || 6144; br.min = Math.min(MIN_BUDGET, max); br.max = max; br.step = 1;
      var b = S.chat.settings.budget;
      if (b && b < +br.min) { S.chat.settings.budget = b = +br.min; S.chat.futile = false; S.chat.usage.eff = effWin(S.chat, S.chat.usage.win); save(); toast("Raised this chat’s budget to " + fmt(b) + " tokens — a smaller one can’t hold the system prompt and a summary."); }
      br.value = b ? Math.min(b, max) : max; bshow(); });
    $("#g-compact-now").addEventListener("click", function () { compact(S.chat, false); });
    $("#g-append-btn").addEventListener("click", appendContext);

    $("#s-c-mode").addEventListener("change", function () { var m = this.value; setSet(function (st) { st.constraint.mode = m; if (m !== "none" && !st.constraint.text) st.constraint.text = m === "regex" ? PRESETS.regex[0][1] : JSON.stringify(PRESETS.schema[1][1], null, 2); }); syncPanel(); });
    $("#s-c-preset").addEventListener("change", function () { var m = S.chat.settings.constraint.mode, p = (PRESETS[m] || [])[+this.value]; if (!p) return; setSet(function (st) { st.constraint.text = m === "regex" ? p[1] : JSON.stringify(p[1], null, 2); }); syncPanel(); });
    $("#s-c-text").addEventListener("input", function () { S.chat.settings.constraint.text = this.value; cStatus(); }); $("#s-c-text").addEventListener("change", function () { save(); });
    $("#s-c-omit").addEventListener("change", function () { var v = this.checked; setSet(function (st) { st.constraint.omit = v; }); });
    $("#s-prefill").addEventListener("change", function () { var v = this.value; setSet(function (st) { st.prefill = v; }); });
    $("#g-recheck").addEventListener("click", function () { init(true); });
    $$("[data-copy]").forEach(function (b) { b.addEventListener("click", function () { copy(b.dataset.copy, function () { toast("Copied."); }); }); });
    $("#g-copy-share").addEventListener("click", function () { copy($("#s-share").textContent, function () { toast("Embed code copied."); }); });
  }

  /* ---------- panels (mobile) ---------- */
  function closePanels() { document.body.classList.remove("g-hist-open", "g-set-open"); }

  /* ---------- wiring ---------- */
  function wire() {
    ui.form.addEventListener("submit", function (e) { e.preventDefault(); if (S.busy && S.ctl) S.ctl.abort(); else if (!S.ready) queueMsg(); else send(); });
    ui.input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!S.busy && S.ready) send(); else queueMsg(); } });
    ui.input.addEventListener("input", function () { ui.input.style.height = "auto"; ui.input.style.height = Math.min(ui.input.scrollHeight, 180) + "px"; drawHint(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") { if (S.busy && S.ctl) S.ctl.abort(); closePanels(); } });
    ui.attach.addEventListener("click", function () { ui.file.click(); }); ui.file.addEventListener("change", function () { addAtt(ui.file.files); ui.file.value = ""; });
    ui.mic.addEventListener("click", toggleRec);
    ui.input.addEventListener("paste", function (e) { var f = [].slice.call(e.clipboardData.files || []); if (f.length) { e.preventDefault(); addAtt(f); } });
    // Reading position: leave the bottom and auto-follow lets go; come back (or press "latest") and it follows again.
    ui.log.addEventListener("scroll", function () { S.stick = gap() < 48; jumpBtn(); }, { passive: true });
    ui.log.addEventListener("wheel", function (e) { if (e.deltaY < 0) { S.stick = false; jumpBtn(); } }, { passive: true });
    ui.log.addEventListener("touchmove", function () { if (gap() > 48) { S.stick = false; jumpBtn(); } }, { passive: true });
    $("#g-jump").addEventListener("click", function () { toBottom(true); });
    var main = $(".g-main"), dropEl = el("div", "g-drop", '<div><i class="bi bi-box-arrow-in-down"></i><b>Drop to attach</b><span>images · audio · text files</span></div>'), depth = 0;
    main.appendChild(dropEl);
    function hasFiles(e) { return e.dataTransfer && [].slice.call(e.dataTransfer.types).indexOf("Files") > -1; }
    main.addEventListener("dragenter", function (e) { if (hasFiles(e)) { depth++; dropEl.classList.add("on"); } });
    main.addEventListener("dragleave", function (e) { if (hasFiles(e) && --depth <= 0) { depth = 0; dropEl.classList.remove("on"); } });
    main.addEventListener("dragover", function (e) { if (hasFiles(e)) e.preventDefault(); });
    main.addEventListener("drop", function (e) { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; dropEl.classList.remove("on"); if (S.ready) addAtt(e.dataTransfer.files); });
    // A tool that needs the visitor to answer (the weather tool asking where): a typed place, or the browser's location.
    /** The question the asking tool wants sent back with the place filled in (golden hour keeps asking about golden hour). */
    function askQ(form) { var card = form.closest(".g-call"), msg = form.closest(".g-msg"), m = msg && S.chat.messages[+msg.dataset.i], j = msg ? $$(".g-call", msg).indexOf(card) : -1; return m && m.tools && m.tools[j] && m.tools[j].ask && m.tools[j].ask.q; }
    function answerAsk(form) {
      var card = form.closest(".g-call"), msg = form.closest(".g-msg"), m = msg && S.chat.messages[+msg.dataset.i], j = msg ? $$(".g-call", msg).indexOf(card) : -1;
      if (m && m.tools && m.tools[j]) { m.tools[j].answered = true; save(); }
      form.closest(".tw-ask").classList.add("done"); form.outerHTML = '<div class="tw-askdone"><i class="bi bi-check2"></i> You answered below.</div>';
    }
    ui.log.addEventListener("submit", function (e) {
      var f = e.target.closest && e.target.closest(".tw-askform"); if (!f) return; e.preventDefault();
      var place = f.elements.place.value.trim(); if (!place) return; if (S.busy) { toast("Wait for the current reply to finish."); return; }
      var q = askQ(f); answerAsk(f); send(q && q.place ? q.place.replace("{place}", place) : "What’s the weather in " + place + "?");
    });
    ui.log.addEventListener("click", async function (e) {
      var b = e.target.closest && e.target.closest(".tw-geo"); if (!b) return; var f = b.closest(".tw-askform"), note = f.parentNode.querySelector(".tw-askmsg");
      if (S.busy) { toast("Wait for the current reply to finish."); return; }
      b.disabled = true; note.textContent = "Waiting for your browser…";
      try { await NanoTools.locate(); var q2 = askQ(f); answerAsk(f); send(q2 && q2.here ? q2.here : "What’s the weather at my current location?"); }
      catch (err) { b.disabled = false; note.textContent = err.message + (err.reason === "denied" ? " Allow location for this site in the address bar, or type a place instead." : " Type a place instead."); }
    });
    // A game card (js/nano-dungeon.js) hands us the choice or the typed line; it goes into the chat as the visitor's next message.
    window.addEventListener("nano:gamectx", function (e) {
      var d = e.detail, card = d && d.card && d.card.closest(".g-call"), msg = card && card.closest(".g-msg"), m = msg && msg.dataset.i != null && S.chat && S.chat.messages[+msg.dataset.i], j = m && m.tools ? $$(".g-call", msg).indexOf(card) : -1, t = m && m.tools && m.tools[j];
      if (!t || t.name !== "dungeon" || !t.view) return;
      d.view = t.view; d.commit = function (v) { t.view = v; save(); }; d.ok = true;
    });
    // A thumbnail link from the portfolio feed expires after a few hours: fall back to the photo's permanent address.
    ui.log.addEventListener("error", function (e) { var i = e.target; if (i && i.tagName === "IMG" && i.dataset.fb && i.src !== i.dataset.fb) i.src = i.dataset.fb; }, true);
    ui.log.addEventListener("click", function (e) {
      var z = e.target.closest("[data-zoom]"); if (z) { zoom(z.dataset.zoom); return; }
      var zm = e.target.closest(".g-pic[data-mid]"); if (zm) { mediaUrl(S.chat.id, zm.dataset.mid).then(function (u) { if (u) zoom(u); }); return; }
      var b = e.target.closest(".g-copy");
      if (b) { copy($("code", b.closest(".g-code")).textContent, function () { b.textContent = "copied"; setTimeout(function () { b.textContent = "copy"; }, 1500); }); return; }
      var cm = e.target.closest(".g-copy-msg"); if (cm) { var i = +cm.closest(".g-msg").dataset.i, m = S.chat.messages[i]; copy(m ? (m.json || m.text) : cm.closest(".g-body").innerText, function () { cm.innerHTML = '<i class="bi bi-check2"></i> copied'; }); return; }
      var rg = e.target.closest(".g-regen"); if (rg) regenerate();
    });
    $("#g-newchat").addEventListener("click", function () { if (S.busy && S.ctl) S.ctl.abort(); newChat({ persona: S.chat ? S.chat.persona : "assistant" }); closePanels(); ui.input.focus(); });
    ui.search.addEventListener("input", renderList);
    ui.title.addEventListener("change", function () { setTitle(ui.title.value.trim() || "Untitled", false); });
    $("#g-btn-hist").addEventListener("click", function () { document.body.classList.toggle("g-hist-open"); document.body.classList.remove("g-set-open"); });
    $("#g-btn-set").addEventListener("click", function () { document.body.classList.toggle("g-set-open"); document.body.classList.remove("g-hist-open"); });
    $("#g-scrim").addEventListener("click", closePanels);
    $("#g-btn-md").addEventListener("click", function () { dl((S.chat.title || "chat").replace(/[^\w-]+/g, "-") + ".md", toMarkdown(S.chat), "text/markdown"); });
    $("#g-btn-branch").addEventListener("click", branch);
    $("#g-export-all").addEventListener("click", function () { dl("vii-chats-" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify(Store.exportAll(), null, 2), "application/json"); });
    $("#g-import-btn").addEventListener("click", function () { $("#g-import").click(); });
    $("#g-import").addEventListener("change", function () {
      var f = this.files[0]; this.value = ""; if (!f) return;
      f.text().then(function (t) { var n = Store.importAll(JSON.parse(t)); renderList(); storageInfo(); toast("Imported " + n + " chat" + (n === 1 ? "" : "s") + "."); }).catch(function (e) { toast(e.message || "Couldn’t import that file."); });
    });
    var clr = $("#g-clear"), armed = 0;
    clr.addEventListener("click", function () {
      if (!armed) { armed = 1; clr.textContent = "click again to erase all"; setTimeout(function () { armed = 0; clr.textContent = "erase all"; }, 3000); return; }
      armed = 0; clr.textContent = "erase all"; S.live.forEach(function (v, id) { drop(id); }); Store.clear(); Store.media.clear(); newChat(); renderList(); storageInfo(); toast("All chats erased.");
    });
  }
  function regenerate() {
    if (S.busy || !S.ready) return; var ms = S.chat.messages, a = ms.length - 1;
    if (a < 1 || ms[a].role !== "assistant" || ms[a - 1].role !== "user" || ms[a - 1].kind === "context") { toast("Only the last reply can be retried."); return; }
    var u = ms[a - 1]; ms.splice(a - 1, 2); drop(S.chat.id); save(); renderChat(); send(u.text);
  }

  /* ---------- boot ---------- */
  function banner(kind, html) { ui.banner.hidden = !html; ui.banner.className = "g-banner " + (kind || ""); ui.banner.innerHTML = html || ""; }
  function lock(on) { ui.form.classList.toggle("off", on); ui.input.disabled = on; ui.send.disabled = on; }
  function reqList() {
    return '<ul class="g-req"><li><b>Desktop Chrome</b> — listed for version 148 on the web. Windows 10/11, macOS 13+, Linux, or ChromeOS on a Chromebook Plus. Not Android or iOS.</li><li><b>Disk</b> — at least 22 GB free on the Chrome profile volume.</li><li><b>Hardware</b> — a GPU with more than 4 GB of VRAM, or 16 GB RAM and 4+ CPU cores.</li><li><b>Network</b> — an unmetered connection for the one-time model download.</li></ul>';
  }
  function helpBlock() {
    return '<p class="muted">Already on Chrome? Paste these into the address bar:</p><div class="g-cmds"><button type="button" class="btn btn-sm" data-copy="chrome://on-device-internals"><i class="bi bi-clipboard"></i> chrome://on-device-internals</button><button type="button" class="btn btn-sm" data-copy="chrome://flags/#prompt-api-for-gemini-nano"><i class="bi bi-clipboard"></i> …#prompt-api-for-gemini-nano</button><button type="button" class="btn btn-sm" data-copy="chrome://flags/#optimization-guide-on-device-model"><i class="bi bi-clipboard"></i> …#optimization-guide-on-device-model</button></div><p class="muted" style="margin-top:10px">The first shows model status and size; flag names change between versions, so only touch them if the model never shows up. <a href="https://developer.chrome.com/docs/ai/prompt-api" target="_blank" rel="noopener">Prompt API docs ↗</a></p>';
  }
  function bannerWire() { $$("[data-copy]", ui.banner).forEach(function (b) { b.addEventListener("click", function () { copy(b.dataset.copy, function () { toast("Copied — paste it into a new tab."); }); }); }); }

  async function startModel() {
    var first = document.body.classList.contains("g-setup-on");
    if (first) banner("setup", '<div class="g-setup"><div class="g-spin big"></div><h2 id="g-load-t">Preparing your AI…</h2><div class="g-dl"><i id="g-dl-bar"></i></div><span class="mono muted" id="g-dl-txt">Starting…</span><small>This only happens once. Keep this screen open.</small><button class="btn" id="g-dl-cancel" type="button">Cancel</button></div>');
    else { banner(); beginInline(); }
    S.createCtl = new AbortController(); var cx = $("#g-dl-cancel"); if (cx) cx.addEventListener("click", function () { S.createCtl.abort(); });
    // If Chrome is slow to bring the model up (common right after a hard refresh), say so and offer a clean restart.
    var slow = setTimeout(function () { var t = $("#g-load-t"), c = $("#g-dl-cancel"); var hfe = ownModel(S.engine); if (t && !S.ready) t.textContent = hfe ? "Still loading — bigger models take a little while to start…" : "Taking longer than usual — Chrome may still be loading the model…"; if (c && !hfe) c.textContent = "restart"; }, 12000);
    try {
      await ensureSession(S.chat, function (loaded) {
        var p = Math.max(0, Math.min(1, loaded > 1 ? loaded / 100 : loaded)), bar = $("#g-dl-bar"), tx = $("#g-dl-txt"), ti = $("#g-load-t");
        S.loadPct != null && (S.loadPct = p, inlineProg(p), requestAnimationFrame(drawModelBtn)); if (bar) bar.style.width = p * 100 + "%"; if (tx) tx.textContent = p >= 1 ? "download complete" : (p * 100).toFixed(0) + "%";
        if (ti && p >= 1) ti.textContent = "Starting the model…";   // after the download Chrome still loads it into memory
      });
      clearTimeout(slow); try { S.engine = await NanoEngine.info(); drawModelBtn(); if (NanoEngine.crashNote) { toast(NanoEngine.crashNote); NanoEngine.crashNote = ""; } } catch (x) {}
      S.ready = true; S.createCtl = null; document.body.classList.remove("g-setup-on"); endInline(); sheet.dl = null; if (S.closeOnReady) { S.closeOnReady = false; closeModelMenu(); toast(modelName() + " is ready."); } banner(); lock(false); setBadge("model ready · on-device", "ok"); setTimeout(flushQueue, 0); diag("model", "Model", "ready", "ok"); drawMeters(); syncPanel(); renderList(); ui.input.focus();
    } catch (e) {
      clearTimeout(slow); S.createCtl = null; endInline(); if (e && e.name === "AbortError") { init(true); return; }
      banner("bad", '<i class="bi bi-exclamation-triangle"></i><div><b>Couldn’t start the model</b><br>' + esc((e && e.message) || String(e)) + '</div><button class="btn btn-sm" id="g-retry" type="button">try again</button>'); $("#g-retry").addEventListener("click", startModel);
      setBadge("error", "bad"); lock(true); diag("model", "Model", (e && e.name) || "error", "bad");
    }
  }
  async function init(again) {
    var cv = chromeVersion();
    diag("browser", "Browser", cv ? cv.name + " " + cv.v : "not Chrome", cv && cv.v >= 148 ? "ok" : cv ? "warn" : "bad");
    diag("secure", "Secure context", window.isSecureContext ? "https" : "no", window.isSecureContext ? "ok" : "bad");
    diag("store", "Chat storage", Store.persistent ? "localStorage" : "memory only", Store.persistent ? "ok" : "warn");
    if (!NanoEngine.supported()) {
      caps.api = false; diag("api", "Prompt API", "missing", "bad"); setBadge("not supported in this browser", "bad"); lock(true);
      banner("bad", '<i class="bi bi-cpu"></i><div><b>This browser can’t run Gemini Nano yet.</b> You can still read and export saved chats. The page uses Chrome’s built-in <code>LanguageModel</code> API. What it needs:' + reqList() + helpBlock() + "</div>"); bannerWire(); return;
    }
    S.engine = await NanoEngine.info(); caps.api = true; drawModelBtn();
    if (window.HFModels) HFModels.persist();   // ask quietly on every start (an installed app is usually granted it): downloaded models must never be cleared to make room
    diag("api", "Engine", S.engine.engine === "chrome" ? "Chrome Gemini Nano" : ownModel(S.engine) ? S.engine.model + " · " + (S.engine.engine === "webllm" ? "WebLLM · " : "") + S.engine.device : "none", S.engine.engine ? "ok" : "bad");
    if (ownModel(S.engine)) diag("gpu", "WebGPU", HFModels.device.webgpu ? "yes" : "no — CPU", HFModels.device.webgpu ? "ok" : "warn");
    var TXT = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
    banner("", '<div class="g-spin"></div><div><b>Checking the on-device model…</b></div>');
    caps.avail = await availabilityRetry(TXT);
    async function has(type) { return (await availabilityRetry({ expectedInputs: [{ type: "text", languages: ["en"] }, { type: type }], expectedOutputs: TXT.expectedOutputs }, [0, 700])) !== "unavailable"; }
    if (caps.avail !== "unavailable") { var both = await Promise.all([has("image"), has("audio")]); caps.img = both[0]; caps.audio = both[1]; } else { caps.img = caps.audio = false; }
    try { caps.params = await NanoLM.params(); } catch (e) { caps.params = null; }
    diag("avail", "Text model", caps.avail, caps.avail === "available" ? "ok" : caps.avail === "unavailable" ? "bad" : "warn");
    diag("img", "Image input", caps.img ? "supported" : "no", caps.img ? "ok" : "warn"); diag("audio", "Audio input", caps.audio ? "supported" : "no", caps.audio ? "ok" : "warn");
    diag("params", "topK / temperature", caps.params ? "params() ok" : "not exposed", caps.params ? "ok" : "warn");
    ui.attach.hidden = false; ui.mic.hidden = !caps.audio; ui.file.accept = (caps.img ? "image/*," : "") + (caps.audio ? "audio/*," : "") + ".txt,.md,.json,.csv,.log,.js,.ts,.tsx,.jsx,.php,.py,.html,.css,.xml,.yml,.yaml,.sql,.sh,text/*";

    if (caps.avail === "available") { setBadge("model installed", "ok"); await startModel(); if (!again) boot2(); else syncPanel(); }
    else if (caps.avail === "downloadable" || caps.avail === "downloading") {
      setBadge(caps.avail === "downloading" ? "downloading model…" : "model not downloaded", "warn"); lock(true);
      var hfe = ownModel(S.engine), mob = HFModels.device.mobile;
      var empty = !S.chat || !S.chat.messages.length; document.body.classList.toggle("g-setup-on", empty);
      var what = hfe ? S.engine.model : "Gemini Nano", size = hfe ? HFModels.fmtBytes(S.engine.size) : "a few GB";
      banner(empty ? "setup" : "warn", empty
        ? '<div class="g-setup"><span class="g-brand-orb" aria-hidden="true"></span><h2>Set up your private AI</h2><p>It runs entirely on this ' + (mob ? "phone" : "device") + ' — nothing you type is sent anywhere. Download it once and it works offline.</p>' +
          '<button class="btn btn-p" id="g-dl" type="button"><i class="bi bi-download"></i> ' + (caps.avail === "downloading" ? "Resume " : "Download ") + esc(what) + " · " + size + "</button>" +
          (hfe ? '<a href="#" data-open-model class="g-blink">Choose a different model</a>' : "") + "<small>" + (mob ? "Use Wi‑Fi and keep this screen open while it downloads." : "Keep this tab open while it downloads.") + "</small></div>"
        : '<i class="bi bi-cloud-arrow-down"></i><div><b>Get ' + esc(what) + '</b><span class="g-bsub">' + size + ' one-time download</span><a href="#" data-open-model class="g-blink">Choose a different model</a></div><button class="btn btn-p btn-sm" id="g-dl" type="button"><i class="bi bi-download"></i> Download</button>');
      var dlb = $("#g-dl"); dlb.addEventListener("click", async function () { if (!(await HFModels.probe(true))) { toast("You’re offline — connect to download the model. Once it’s saved it works with no connection."); init(true); return; } await startModel(); boot2(); });
      if (HFModels.isOffline()) { dlb.disabled = true; dlb.title = "Needs a connection"; dlb.insertAdjacentHTML("afterend", '<small class="g-offnote"><i class="bi bi-wifi-off"></i> You’re offline. Connect once to download the model; after that it works with no connection.</small>'); }
      if (S.autoDl) { S.autoDl = false; $("#g-dl").click(); }
      var om = $("[data-open-model]", ui.banner); if (om) om.addEventListener("click", function (e) { e.preventDefault(); openModelMenu(); });
    } else {
      setBadge("unavailable on this device", "bad"); lock(true);
      banner("bad", '<i class="bi bi-cpu"></i><div><b>Chrome says this device can’t run it.</b> You can still read and export saved chats. <code>availability()</code> returned <code>unavailable</code> — usually the hardware or disk requirements aren’t met, or the model component isn’t enabled:' + reqList() + helpBlock() + '</div><button class="btn btn-sm" id="g-again" type="button"><i class="bi bi-arrow-repeat"></i> check again</button>'); bannerWire();
      $("#g-again").addEventListener("click", function () { init(true); });
    }
  }
  /** The connection came or went (js/hf-models.js watches it): say so, pause what needs it, and bring it back when it returns. */
  document.body.classList.toggle("g-offline", !!(window.HFModels && HFModels.isOffline()));
  window.addEventListener("nano:net", function (e) {
    var on = !!e.detail.online; document.body.classList.toggle("g-offline", !on);
    toast(on ? "Back online." : "You’re offline. Saved chats and downloaded models still work."); if (S.chat) drawMeters();
    drawOffline(); if (sheet.open) renderEngine(); if (on && $("#g-dl") && !S.ready) init(true);
  });
  var booted2 = false;
  function boot2() { if (booted2) return; booted2 = true; lock(false); applyQuery(); }
  function applyQuery() {
    var q = new URLSearchParams(location.search);
    if (q.get("persona") && persona(q.get("persona")) && S.chat && !S.chat.messages.length) { S.chat.persona = q.get("persona"); save(); renderChat(); syncPanel(); }
    if (q.get("q")) { ui.input.value = q.get("q"); if (q.get("send") === "1") send(); }
  }

  function start() {
    var q = new URLSearchParams(location.search);
    if (q.get("embed") === "1") document.documentElement.classList.add("embed");
    initPanel(); wire(); storageInfo(); lock(true);
    var last = q.get("chat") === "new" ? null : (q.get("chat") || Store.prefs().last), list = Store.list();
    if (last && Store.get(last)) openChat(last); else if (list.length && q.get("chat") !== "new" && !q.get("persona") && !q.get("q")) openChat(list[0].id); else newChat({ persona: persona(q.get("persona")) ? q.get("persona") : "assistant" });
    // ?chat= is a one-shot link: drop it so a reload goes back to the last chat instead of starting another.
    if (q.has("chat")) { q.delete("chat"); try { history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash); } catch (e) {} }
    init().then(function () { if (!S.ready) { renderChat(); boot2(); lock(true); } });
  }
  start();
})();
