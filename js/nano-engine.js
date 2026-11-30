/* NanoEngine — one interface over two ways of running a model on the visitor's own device.

     chrome   Chrome's built-in Gemini Nano (the Prompt API, `LanguageModel`). Desktop Chrome only.
     hf       Open models from Hugging Face run by Transformers.js in a Web Worker (WebGPU, or WASM on the CPU).
              Works in any modern browser — including phones.

   `window.NanoLM` has the same shape as Chrome's `LanguageModel` (availability / create / params) and always talks to the
   active engine, so the chat, the tool loop, compaction and the site components work unchanged on either. The `hf` sessions
   behave like Chrome's: promptStreaming, prompt, append, clone, destroy, measureContextUsage, contextUsage/contextWindow,
   `contextoverflow`, QuotaExceededError.

   What Transformers.js can't do natively is filled in here: JSON-schema / RegExp constrained output (prompt + validate +
   retry), audio input (Whisper turns it into text first) and image input (a small vision model). Nothing is downloaded until
   the visitor agrees, and weights are cached by the browser so it happens once. */
(function () {
  "use strict";
  var E = window.NanoEngine = {}, HF = window.HFModels;
  /** Open models run only on the /ai chat page. Everywhere else (home, photography…) the site uses Chrome's built-in model alone and otherwise shows its normal static content. */
  var HF_OK = /^\/ai\/?$/.test(location.pathname); E.hfAllowed = HF_OK;
  var TXT = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

  function pref(k, d) { try { var p = JSON.parse(localStorage.getItem("gnano:v1:prefs") || "{}"); return p[k] === undefined ? d : p[k]; } catch (e) { return d; } }
  function setPref(k, v) { try { var key = "gnano:v1:prefs", p = JSON.parse(localStorage.getItem(key) || "{}"); p[k] = v; localStorage.setItem(key, JSON.stringify(p)); } catch (e) {} }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function dom(name, msg, extra) { var e = new DOMException(msg, name); if (extra) Object.assign(e, extra); return e; }
  function log(host, what) { try { if (window.NanoTools && NanoTools.log) NanoTools.log(host, what); } catch (e) {} }
  E.pref = pref; E.setPref = function (k, v) { setPref(k, v); E.refresh(); };
  var listeners = {};
  E.on = function (t, f) { (listeners[t] = listeners[t] || []).push(f); };
  function emit(t, d) { (listeners[t] || []).forEach(function (f) { try { f(d); } catch (e) {} }); }

  /* ---------- Chrome's built-in model ---------- */
  var chrome = {
    name: "chrome", label: "Chrome’s built-in Gemini Nano",
    present: function () { return "LanguageModel" in self; },
    availability: function (o) { return LanguageModel.availability(o); },
    create: function (o) { o = Object.assign({}, o); delete o.lazyLLM; return LanguageModel.create(o); },
    params: function () { return typeof LanguageModel.params === "function" ? LanguageModel.params() : Promise.resolve(null); }
  };

  /* ---------- the worker ---------- */
  var W = { w: null, seq: 0, pending: {}, loading: 0, started: false };
  E.workerUrl = function () {
    if (window.__HF_WORKER__) return window.__HF_WORKER__;
    var s = document.querySelector('script[src*="nano-engine.js"]'), v = s && s.src.indexOf("?") > -1 ? s.src.split("?")[1] : "";
    return "/js/hf-worker.js" + (v ? "?" + v : "");
  };
  function worker() {
    if (W.w) return W.w;
    log("cdn.jsdelivr.net", "Transformers.js runtime (code only)");
    var w = new Worker(E.workerUrl(), { type: "module" });
    w.onmessage = function (ev) { var p = W.pending[ev.data.id]; if (p) p(ev.data); };
    w.onerror = function (ev) {
      var err = new Error("Couldn’t start the in-browser model runtime" + (ev && ev.message ? ": " + ev.message : ". Are you offline?"));
      Object.keys(W.pending).forEach(function (id) { var p = W.pending[id]; delete W.pending[id]; p({ type: "error", message: err.message, name: "NetworkError" }); });
      try { w.terminate(); } catch (e) {} if (W.w === w) W.w = null;
    };
    return (W.w = w);
  }
  /** One request to the worker. `on` receives progress/token events; resolves with the done/ready message. */
  function call(msg, on, transfer, signal) {
    return new Promise(function (res, rej) {
      var id = ++W.seq; msg.id = id;
      function onAbort() {
        if (msg.type === "generate" || msg.type === "vlm") { try { W.w && W.w.postMessage({ type: "interrupt" }); } catch (e) {} }
        else if (msg.type === "load") { E.stopWorker(); rej(dom("AbortError", "Download cancelled")); }   // the only way to stop a download is to end the worker; finished files stay cached
      }
      if (signal) { if (signal.aborted) return rej(dom("AbortError", "Aborted")); signal.addEventListener("abort", onAbort, { once: true }); }
      W.pending[id] = function (m) {
        if (m.type === "error") { delete W.pending[id]; var e = new Error(m.message); e.name = m.name || "Error"; rej(e); }
        else if (m.type === "done" || m.type === "ready") { delete W.pending[id]; res(m); }
        else if (on) on(m);
      };
      try { worker().postMessage(msg, transfer || []); } catch (e) { delete W.pending[id]; rej(e); }
    });
  }
  E.interrupt = function () { try { W.w && W.w.postMessage({ type: "interrupt" }); } catch (e) {} };
  E.stopWorker = function () { if (W.w) { try { W.w.terminate(); } catch (e) {} W.w = null; W.pending = {}; W.loaded = {}; W.loading = 0; } };

  /* ---------- which model is selected, and loading it ---------- */
  E.hfConf = function () {
    var c = pref("hf", {}) || {}; HF.addCustom(c.custom);
    var llm = c.llm && HF.byId(c.llm) ? c.llm : HF.recommend().id, lm = HF.byId(llm);
    if (HF.device.checked && lm && HF.fit(lm, HF.plan(lm, c.device || "auto")).level === "block") llm = HF.recommend().id;   // never start a model this device can't hold
    var bad = c.gpuBad || [], dev = c.device || "auto"; if ((bad.indexOf(llm) > -1 || bad.length >= 2) && dev !== "webgpu") dev = "wasm";   // two models garbled on this GPU: its 4-bit path is unreliable, so skip it for everything   // this GPU produced garbage for this model: stay on the CPU
    return { llm: llm, gpuBad: bad, vlm: c.vlm === undefined ? "HuggingFaceTB/SmolVLM-256M-Instruct" : c.vlm, asr: c.asr === undefined ? "onnx-community/whisper-tiny.en" : c.asr, device: dev, custom: c.custom || [] };
  };
  E.setHfConf = function (patch) { setPref("hf", Object.assign({}, pref("hf", {}), patch)); E.refresh(); };
  W.loaded = {};
  function cfgFor(kind) { var c = E.hfConf(); return kind === "llm" ? c.llm : kind === "vlm" ? c.vlm : c.asr; }
  /** Loads a model into the worker (downloading it first if needed); `progress(0..1)` reports the download. */
  E.ensure = async function (kind, progress, signal) {
    await HF.detect(); var id = cfgFor(kind), model = id && HF.byId(id); if (!model) throw dom("NotSupportedError", "No " + kind + " model is selected.");
    var c = E.hfConf(), plan = HF.plan(model, c.device), key = kind + "|" + id + "|" + plan.device + "|" + plan.dtype;
    if (W.loaded[kind] === key) return { model: model, plan: plan };
    var cached = await HF.isCached(id);
    if (!cached) HF.persist();   // before the first byte: a half-kept model is worse than none
    if (!cached && !(await HF.probe(true))) throw dom("NetworkError", "You’re offline — " + model.name + " hasn’t been downloaded to this device yet, so it needs a connection once. Downloaded models work with no connection at all.");
    if (!cached) log("huggingface.co", "downloading " + model.name + " (" + HF.fmtBytes(plan.bytes) + ") — saved in your browser");
    if (HF.device.mobile || (HF.device.memoryGB && HF.device.memoryGB <= 4)) {   // one model in memory at a time on small devices
      Object.keys(W.loaded).forEach(function (k) { if (k !== kind && W.loaded[k]) { try { call({ type: "unload", kind: k }); } catch (e) {} delete W.loaded[k]; } });
    }
    var got = 0, wake = null; try { if (navigator.wakeLock) wake = await navigator.wakeLock.request("screen"); } catch (e) {} W.loading++; emit("loading", { kind: kind, model: model, cached: cached });
    try { localStorage.setItem(GUARD, JSON.stringify({ kind: kind, id: id, device: plan.device })); } catch (e) {}   // still here on the next visit = the tab died while loading
    try {
      var pend = null, tmr = 0;   // coalesce progress to ~8 updates a second so the page is never flooded
      function flushP() { tmr = 0; var m = pend; pend = null; if (!m) return; if (progress) progress(m.loaded || 0); emit("progress", { kind: kind, model: model, loaded: m.loaded || 0, bytes: m.bytes, total: m.total }); }
      if (kind === "llm" && W.loaded.llm && W.loaded.llm !== key) { E.stopWorker(); }   // a different chat model: end the worker so the old one's memory is certainly released
      try { await call({ type: "load", kind: kind, model: id, device: plan.device, dtype: plan.dtype }, function (m) { if (m.type === "progress") { if (m.total) got = m.total; pend = m; if (!tmr) tmr = setTimeout(flushP, 120); } }, null, signal); }
      finally { if (tmr) clearTimeout(tmr); flushP(); }
      W.loaded[kind] = key; HF.markCached(id, got || plan.bytes); HF.markWarm(); HF.persist(); if (!cached) emit("cached", { model: model });
      if (kind === "llm" && plan.device === "webgpu" && !E.noCanary) {
        // Some GPUs / drivers turn 4-bit fp16 models into noise. Ask for a few words; if the reply isn't text, run this model on the CPU instead.
        var ok = true; try { var cr = await call({ type: "generate", messages: [{ role: "user", content: "Say hello in one short sentence." }], params: { max_new_tokens: 14, do_sample: false } }, null, null, signal); ok = sane(cr.text); } catch (x) { if (x && x.name === "AbortError") throw x; }
        if (!ok) { var cc = pref("hf", {}) || {}; cc.gpuBad = (cc.gpuBad || []).filter(function (z) { return z !== id; }).concat([id]); setPref("hf", cc); delete W.loaded[kind]; E.stopWorker(); E.refresh(); try { caches.open(HF.CACHE).then(function (ch) { return ch.delete("https://huggingface.co/" + id + "/resolve/main/onnx/model_" + plan.dtype + ".onnx"); }); } catch (x) {} /* the GPU weights are useless on this device: free the space */ E.crashNote = model.name + " produced garbled text on this GPU, so it now runs on the CPU (slower, but correct)."; log("this device", "GPU output check failed for " + model.name + " — switched to CPU"); return E.ensure(kind, progress, signal); }
      }
    } finally { W.loading = Math.max(0, W.loading - 1); try { localStorage.removeItem(GUARD); } catch (e) {} try { wake && wake.release(); } catch (e) {} }
    return { model: model, plan: plan };
  };
  /* Crash guard: a marker is set while a model loads. If it is still there on the next visit, the tab died mid-load (out of memory,
     or iOS closed the page because it went to the background). Memory failures step down; a backgrounded page only gets a hint. */
  var GUARD = "gnano:hf-loading";
  E.crashNote = "";
  document.addEventListener("visibilitychange", function () { if (document.visibilityState !== "hidden") return; try { var g = JSON.parse(localStorage.getItem(GUARD) || "null"); if (g) { g.bg = 1; localStorage.setItem(GUARD, JSON.stringify(g)); } } catch (e) {} });
  (function () {
    if (!HF_OK) return; var g; try { g = JSON.parse(localStorage.getItem(GUARD) || "null"); localStorage.removeItem(GUARD); } catch (e) { g = null; }
    if (!g) return;
    var c = pref("hf", {}) || {}, m = HF.byId(g.id), nm = m ? m.name : "a model";
    if (g.bg) { E.crashNote = "The download of " + nm + " was interrupted when the page left the screen. Keep this page open (and the phone awake) while it downloads — it picks up where it stopped."; return; }
    if (g.device === "webgpu") { c.device = "wasm"; E.crashNote = "Loading " + nm + " on the GPU crashed this browser, so it now runs on the CPU instead. You can switch back under Model → Engine."; }
    else if (g.kind === "llm" && g.id !== "onnx-community/SmolLM2-135M-Instruct-ONNX") { c.llm = "onnx-community/SmolLM2-135M-Instruct-ONNX"; E.crashNote = "Loading " + nm + " ran out of memory, so the smallest model is selected."; }
    else E.crashNote = "Loading " + nm + " ran out of memory on this device. Try a different browser, or close other tabs and apps first.";
    setPref("hf", c);
  })();
  /** Is this plausible language? Garbage from a broken GPU path is mostly digits and symbols. */
  function sane(t) { t = String(t || "").trim(); if (t.length < 3) return false; var letters = (t.match(/[A-Za-z\u00C0-\u024F ]/g) || []).length; return letters / t.length > 0.7 && /[A-Za-z]{2,}/.test(t); }
  /** Asks before fetching a model mid-chat (voice or vision). The page may replace E.consent with something nicer. */
  E.consent = function (model, plan) { return Promise.resolve(window.confirm("Download " + model.name + " (" + HF.fmtBytes(plan.bytes) + ") from huggingface.co?\n\nIt is saved in this browser, so it only happens once, and it runs on your device.")); };
  async function ensureWithConsent(kind, signal) {
    await HF.detect(); var id = cfgFor(kind), model = id && HF.byId(id); if (!model) throw dom("NotSupportedError", "No " + kind + " model is selected.");
    var plan = HF.plan(model, E.hfConf().device);
    if (W.loaded[kind] !== kind + "|" + id + "|" + plan.device + "|" + plan.dtype && !(await HF.isCached(id)) && !(await E.consent(model, plan))) throw dom("NotSupportedError", model.name + " isn't downloaded.");
    return E.ensure(kind, null, signal);
  }

  /* ---------- audio and images, for models that only read text ---------- */
  async function toMono16k(blob) {
    var AC = window.AudioContext || window.webkitAudioContext, ctx = new AC(), buf;
    try { buf = await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { try { ctx.close(); } catch (e) {} }
    var off = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * 16000)), 16000), src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
    return (await off.startRendering()).getChannelData(0);
  }
  E.transcribe = async function (blob, signal) {
    await ensureWithConsent("asr", signal); var audio = await toMono16k(blob);
    var r = await call({ type: "transcribe", audio: audio }, null, [audio.buffer], signal); return r.text || "";
  };

  /* ---------- structured output without constrained decoding ---------- */
  function jsonOf(text) {
    var t = String(text).replace(/^```(?:json)?\s*|\s*```$/g, "").trim(); try { return JSON.parse(t); } catch (e) {}
    var m = t.match(/[\[{][\s\S]*[\]}]/); if (m) { try { return JSON.parse(m[0]); } catch (e) {} } throw new Error("That wasn't valid JSON.");
  }
  function check(schema, v, path) {
    if (!schema || typeof schema !== "object") return; path = path || "value";
    var t = schema.type, type = Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
    if (t && !(t === type || (t === "integer" && Number.isInteger(v)) || (t === "number" && type === "number"))) throw new Error(path + " must be " + t + ".");
    if (schema.enum && schema.enum.indexOf(v) < 0) throw new Error(path + " must be one of " + schema.enum.join(", ") + ".");
    if (t === "object" && v) { (schema.required || []).forEach(function (k) { if (!(k in v)) throw new Error("Missing “" + k + "”."); }); Object.keys(schema.properties || {}).forEach(function (k) { if (k in v) check(schema.properties[k], v[k], k); }); }
    if (t === "array") { if (schema.maxItems != null && v.length > schema.maxItems) throw new Error(path + " has too many items."); if (schema.items) v.forEach(function (x, i) { check(schema.items, x, path + "[" + i + "]"); }); }
  }
  function constraintText(c) {
    return c instanceof RegExp ? "Reply with ONLY text that matches this regular expression, and nothing else: " + c.source
      : "Reply with ONLY valid JSON that matches this JSON Schema. No explanations, no code fences.\nSchema: " + JSON.stringify(c);
  }
  function validate(c, text) { if (c instanceof RegExp) { if (!new RegExp("^(?:" + c.source + ")$", c.flags.replace("g", "")).test(text.trim())) throw new Error("The reply must match " + c.source + "."); return text.trim(); } var j = jsonOf(text); check(c, j); return JSON.stringify(j); }

  /* ---------- a session, shaped like Chrome's ---------- */
  var SAMPLING = { "most-predictable": 0, "predictable": 0.3, "slightly-predictable": 0.5, "balanced": 0.7, "slightly-creative": 0.9, "creative": 1.1, "most-creative": 1.3 };
  function norm(role, content) {
    var parts = typeof content === "string" ? [{ type: "text", value: content }] : (content || []), o = { role: role, text: "", images: [], audios: [] };
    parts.forEach(function (p) { if (typeof p === "string") o.text += p; else if (p.type === "text") o.text += p.value || p.text || ""; else if (p.type === "image") o.images.push(p.value); else if (p.type === "audio") o.audios.push(p.value); });
    return o;
  }
  function HFSession(o, model) {
    this.model = model; this.sys = ""; this.hist = []; this.l = {}; this.dead = false; this.contextWindow = HF.device.mobile ? Math.min(model.ctx || 4096, 2048) : (model.ctx || 4096); this.contextUsage = 0;
    var t = o.temperature, s = o.samplingMode; this.temp = t != null ? t : (s && SAMPLING[s] != null ? SAMPLING[s] : 0.7); this.topK = o.topK; this.sample = !(s === "most-predictable" && t == null);
    var self = this; (o.initialPrompts || []).forEach(function (m) { var n = norm(m.role, m.content); if (m.role === "system") self.sys = n.text; else self.hist.push(self._h(n)); });
  }
  HFSession.prototype._h = function (n) { var note = (n.images.length ? "\n[" + n.images.length + " image(s) were attached]" : "") + (n.audios.length ? "\n[a voice clip was attached]" : ""); return { role: n.role, content: n.text + note }; };
  HFSession.prototype.addEventListener = function (t, f) { (this.l[t] = this.l[t] || []).push(f); };
  HFSession.prototype._emit = function (t) { (this.l[t] || []).forEach(function (f) { try { f({ type: t }); } catch (e) {} }); };
  HFSession.prototype._alive = function () { if (this.dead) throw dom("InvalidStateError", "Failed to execute on 'LanguageModel': The model execution session has been destroyed."); };
  HFSession.prototype.destroy = function () { this.dead = true; };
  HFSession.prototype._msgs = function (extra) { var m = []; if (this.sys) m.push({ role: "system", content: this.sys }); return m.concat(this.hist, extra || []); };
  HFSession.prototype._count = async function (msgs, gen) { await ensureWithConsent("llm"); return (await call({ type: "count", messages: msgs, generation: !!gen })).n; };
  HFSession.prototype.measureContextUsage = async function (input, o) {
    this._alive(); var n = norm("user", typeof input === "string" ? input : (Array.isArray(input) && input[0] ? input[0].content : "")), text = n.text + (o && o.responseConstraint && !o.omitResponseConstraintInput ? "\n\n" + constraintText(o.responseConstraint) : "");
    return Math.max(1, (await this._count(this._msgs([{ role: "user", content: text }]))) - (await this._count(this._msgs())));
  };
  HFSession.prototype.append = async function (msgs) {
    this._alive(); var self = this; (msgs || []).forEach(function (m) { self.hist.push(self._h(norm(m.role, m.content))); });
    this.contextUsage = await this._count(this._msgs()); if (this.contextUsage > this.contextWindow) throw dom("QuotaExceededError", "That doesn't fit in the model's context.", { requested: this.contextUsage, contextWindow: this.contextWindow });
  };
  HFSession.prototype.clone = async function () { this._alive(); var c = new HFSession({}, this.model); c.sys = this.sys; c.hist = this.hist.slice(); c.temp = this.temp; c.topK = this.topK; c.sample = this.sample; c.contextUsage = this.contextUsage; return c; };

  /** Runs one turn. `onDelta(text)` is called as text arrives (not used when the reply must satisfy a constraint). */
  HFSession.prototype._run = async function (input, o, onDelta) {
    this._alive(); o = o || {}; var self = this, signal = o.signal, turn, prefill = null;
    if (typeof input === "string") turn = norm("user", input);
    else { var arr = input || [], last = arr[arr.length - 1]; if (last && last.role === "assistant" && last.prefix) { prefill = typeof last.content === "string" ? last.content : norm("assistant", last.content).text; arr = arr.slice(0, -1); } turn = norm("user", (arr[0] && arr[0].content) || ""); }
    var constraint = o.responseConstraint, note = "";
    for (var a = 0; a < turn.audios.length; a++) note += "\n[Voice clip transcript: " + (await E.transcribe(turn.audios[a], signal)) + "]";
    var userText = turn.text + note + (constraint && !o.omitResponseConstraintInput ? "\n\n" + constraintText(constraint) : "");
    var msgs = this._msgs([{ role: "user", content: userText }]), reserve = Math.min(384, Math.floor(this.contextWindow / 4)), n = turn.images.length ? 0 : await this._count(msgs, true);   // a picture question goes to the vision model, which reads only the question
    while (n + reserve > this.contextWindow && this.hist.length >= 2) { this.hist.splice(0, 2); msgs = this._msgs([{ role: "user", content: userText }]); n = await this._count(msgs, true); this._emit("contextoverflow"); }
    if (n + 64 > this.contextWindow) throw dom("QuotaExceededError", "The input is too large for the model's context window.", { requested: n, contextWindow: this.contextWindow });
    var params = { max_new_tokens: Math.max(64, Math.min(HF.device.mobile ? 320 : 512, this.contextWindow - n)), do_sample: this.sample && this.temp > 0, temperature: this.temp || 0.7, top_k: this.topK || undefined, top_p: 0.95, repetition_penalty: 1.1 };
    var text = "", tries = 0, pending = msgs;
    for (;;) {
      var out;
      if (turn.images.length) {
        await ensureWithConsent("vlm", signal);
        out = (await call({ type: "vlm", image: turn.images[0], prompt: userText, params: params }, function (m) { if (m.type === "token" && !constraint && onDelta) onDelta(m.text); }, null, signal)).text;
      } else {
        out = (await call({ type: "generate", messages: pending, params: params, prefill: prefill }, function (m) { if (m.type === "token" && !constraint && onDelta) onDelta(m.text); }, null, signal)).text;
      }
      if (signal && signal.aborted) throw dom("AbortError", "Aborted");
      text = (prefill || "") + out;
      if (!constraint) break;
      try { text = validate(constraint, text); break; }
      catch (e) { if (++tries > 2) { break; } pending = pending.concat([{ role: "assistant", content: text }, { role: "user", content: e.message + " Reply again with ONLY the corrected value." }]); prefill = null; }
    }
    if (constraint && onDelta) onDelta(text);
    this.hist.push({ role: "user", content: turn.text + note + (turn.images.length ? "\n[" + turn.images.length + " image(s) were attached]" : "") }, { role: "assistant", content: text });
    if (!(turn.images.length && !W.loaded.llm)) this.contextUsage = await this._count(this._msgs());   // never fetch the chat model just to count tokens after a picture question
    return text;
  };
  HFSession.prototype.prompt = function (input, o) { return this._run(input, o, null); };
  HFSession.prototype.promptStreaming = function (input, o) {
    var self = this, ctl;
    return new ReadableStream({
      start: function (c) { ctl = c; self._run(input, o, function (d) { try { ctl.enqueue(d); } catch (e) {} }).then(function () { try { ctl.close(); } catch (e) {} }, function (e) { try { ctl.error(e); } catch (x) {} }); },
      cancel: function () { E.interrupt(); }
    });
  };

  var hf = {
    name: "hf", label: "In-browser models (Transformers.js)",
    present: function () { return HF_OK && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined"; },
    availability: async function (o) {
      if (!this.present()) return "unavailable"; await HF.detect();
      var c = E.hfConf(), types = ((o && o.expectedInputs) || []).map(function (x) { return x.type; }), id;
      if (types.indexOf("image") > -1) { id = c.vlm; if (!id) return "unavailable"; return (await HF.isCached(id)) ? "available" : "downloadable"; }
      if (types.indexOf("audio") > -1) { id = c.asr; if (!id) return "unavailable"; return (await HF.isCached(id)) ? "available" : "downloadable"; }
      if (W.loading) return "downloading"; return (await HF.isCached(c.llm)) ? "available" : "downloadable";
    },
    create: async function (o) {
      o = o || {}; var monitor = null; if (o.monitor) { var fs = []; monitor = { addEventListener: function (t, f) { if (t === "downloadprogress") fs.push(f); } }; o.monitor(monitor); monitor.fire = function (p) { fs.forEach(function (f) { f({ loaded: p }); }); }; }
      await HF.detect(); var c = E.hfConf(), types = ((o.expectedInputs) || []).map(function (x) { return x.type; }), model = HF.byId(c.llm);
      // A session that is only for looking at pictures shouldn't drag in the chat model too: it loads the first time text is needed.
      var lazy = o.lazyLLM && types.indexOf("image") > -1 && !(await HF.isCached(c.llm));
      if (!lazy) await E.ensure("llm", function (p) { monitor && monitor.fire(p); }, o.signal);
      return new HFSession(o, model);
    },
    params: function () { return Promise.resolve({ defaultTopK: 40, maxTopK: 100, defaultTemperature: 0.7, maxTemperature: 2 }); }
  };

  /* ---------- choosing the engine ---------- */
  E.chrome = chrome; E.hf = hf;
  E.mode = function () { return HF_OK ? pref("engine", "auto") : "chrome"; };
  var resolved = null;
  E.refresh = function () { resolved = null; };
  /** Chrome's model if it has one (waiting out the moment after a reload when it can briefly say "unavailable"), else the in-browser engine. */
  E.resolve = function () {
    if (resolved) return resolved;
    return (resolved = (async function () {
      var mode = E.mode();
      if (mode === "chrome" && chrome.present()) return chrome;
      if (mode === "hf" && hf.present()) return hf;
      if (chrome.present()) {
        for (var i = 0, waits = [0, 500, 1400, 3000]; i < waits.length; i++) { if (waits[i]) await sleep(waits[i]); try { if ((await chrome.availability(TXT)) !== "unavailable") return chrome; } catch (e) {} }
      }
      return hf.present() ? hf : null;
    })());
  };
  E.supported = function () { return chrome.present() || hf.present(); };
  /** What the UI says about the engine in use: name, model, how big a download would be. */
  E.info = async function () {
    var eng = await E.resolve(); await HF.detect();
    if (!eng) return { engine: null, label: "No on-device AI available" };
    if (eng === chrome) return { engine: "chrome", label: chrome.label, model: "Gemini Nano", size: null, source: "Chrome" };
    var c = E.hfConf(), m = HF.byId(c.llm), plan = HF.plan(m, c.device);
    return { engine: "hf", label: hf.label, model: m.name, id: m.id, size: plan.bytes, device: plan.device, dtype: plan.dtype, source: "huggingface.co" };
  };
  window.NanoLM = {
    availability: async function (o) { var e = await E.resolve(); return e ? e.availability(o) : "unavailable"; },
    create: async function (o) { var e = await E.resolve(); if (!e) throw dom("NotSupportedError", "No on-device model is available here."); return e.create(o); },
    params: async function () { var e = await E.resolve(); return e ? e.params() : null; }
  };
})();
