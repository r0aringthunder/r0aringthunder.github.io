/* NanoEngine — one interface over two ways of running a model on the visitor's own device.

     chrome   Chrome's built-in Gemini Nano (the Prompt API, `LanguageModel`). Desktop Chrome only.
     hf       Open models from Hugging Face run by Transformers.js in a Web Worker (WebGPU, or WASM on the CPU).
              Works in any modern browser — including phones.
     webllm   MLC's WebLLM in its own Web Worker: bigger models compiled for WebGPU (Llama, Gemma, Phi, Qwen…), with the decoder
              itself constrained to a JSON Schema. GPU only, and only used when the visitor picks it — Auto never starts it.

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
  E.interrupt = function () { try { W.w && W.w.postMessage({ type: "interrupt" }); } catch (e) {} try { WLW.w && WLW.w.postMessage({ type: "interrupt" }); } catch (e) {} };
  E.stopWorker = function () { if (W.w) { try { W.w.terminate(); } catch (e) {} W.w = null; W.pending = {}; W.loaded = {}; W.loading = 0; } };

  /* ---------- which model is selected, and loading it ---------- */
  E.hfConf = function () {
    var c = pref("hf", {}) || {}; HF.addCustom(c.custom); HF.cpuBad = c.cpuBad || [];
    var llm = c.llm && HF.byId(c.llm) ? c.llm : HF.recommend().id, lm = HF.byId(llm);
    if (HF.device.checked && lm && HF.fit(lm, HF.plan(lm, c.device || "auto")).level === "block") llm = HF.recommend().id;   // never start a model this device can't hold
    var bad = c.gpuBad || [], dev = c.device || "auto"; if ((bad.indexOf(llm) > -1 || bad.length >= 2) && dev !== "webgpu") dev = "wasm";   // two models garbled on this GPU: its 4-bit path is unreliable, so skip it for everything   // this GPU produced garbage for this model: stay on the CPU
    return { llm: llm, gpuBad: bad, vlm: c.vlm === undefined ? "HuggingFaceTB/SmolVLM-256M-Instruct" : c.vlm, asr: c.asr === undefined ? "onnx-community/whisper-tiny.en" : c.asr, device: dev, custom: c.custom || [] };
  };
  E.setHfConf = function (patch) { setPref("hf", Object.assign({}, pref("hf", {}), patch)); E.refresh(); };
  W.loaded = {};
  function cfgFor(kind) { var c = E.hfConf(); return kind === "llm" ? c.llm : kind === "vlm" ? c.vlm : c.asr; }
  var hfFlight = {};   // kind -> a load in progress, keyed by model id: asking again for the same model joins it instead of starting a second one that would race the first in the shared worker
  E.ensure = function (kind, progress, signal) {
    var id = cfgFor(kind), fl = hfFlight[kind];
    if (fl && fl.id === id) { if (progress) fl.fns.push(progress); return fl.p; }
    var f = hfFlight[kind] = { id: id, fns: progress ? [progress] : [] };
    f.p = ensureOne(kind, function (v) { f.fns.forEach(function (fn) { try { fn(v); } catch (e) {} }); }, signal)
      .then(function (r) { if (hfFlight[kind] === f) delete hfFlight[kind]; return r; }, function (e) { if (hfFlight[kind] === f) delete hfFlight[kind]; throw e; });
    return f.p;
  };
  /** Loads a model into the worker (downloading it first if needed); `progress(0..1)` reports the download. */
  async function ensureOne(kind, progress, signal) {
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
      function flushP() { tmr = 0; var m = pend; pend = null; if (!m) return; if (progress) progress(m.loaded || 0); emit("progress", { kind: kind, model: model, loaded: m.loaded || 0, bytes: m.bytes, total: m.total, note: m.note || "" }); }
      if (kind === "llm" && W.loaded.llm && W.loaded.llm !== key) { E.stopWorker(); }   // a different chat model: end the worker so the old one's memory is certainly released
      try { await call({ type: "load", kind: kind, model: id, device: plan.device, dtype: plan.dtype, size: plan.bytes }, function (m) { if (m.type === "progress") { if (m.total) got = m.total; pend = m; if (!tmr) tmr = setTimeout(flushP, 120); } }, null, signal); }
      finally { if (tmr) clearTimeout(tmr); flushP(); }
      W.loaded[kind] = key; HF.markCached(id, got || plan.bytes); HF.markWarm(); HF.persist(); if (kind === "llm") await HF.evictOtherModels(id, false); if (!cached) emit("cached", { model: model });
      if (kind === "llm" && plan.device === "webgpu" && !E.noCanary) {
        // Some GPUs / drivers turn 4-bit fp16 models into noise. Ask for a few words; if the reply isn't text, run this model on the CPU instead.
        var ok = true; try { var cr = await call({ type: "generate", messages: [{ role: "user", content: "Say hello in one short sentence." }], params: { max_new_tokens: 14, do_sample: false } }, null, null, signal); ok = sane(cr.text); } catch (x) { if (x && x.name === "AbortError") throw x; }
        if (!ok) { var cc = pref("hf", {}) || {}; cc.gpuBad = (cc.gpuBad || []).filter(function (z) { return z !== id; }).concat([id]); setPref("hf", cc); delete W.loaded[kind]; E.stopWorker(); E.refresh(); try { caches.open(HF.CACHE).then(function (ch) { return ch.delete("https://huggingface.co/" + id + "/resolve/main/onnx/model_" + plan.dtype + ".onnx"); }); } catch (x) {} /* the GPU weights are useless on this device: free the space */ E.crashNote = model.name + " produced garbled text on this GPU, so it now runs on the CPU (slower, but correct)."; log("this device", "GPU output check failed for " + model.name + " — switched to CPU"); return ensureOne(kind, progress, signal); }
      }
    } catch (e) { emit("failed", { kind: kind, model: model }); throw hfFriendly(e, model, plan); }
    finally { W.loading = Math.max(0, W.loading - 1); try { localStorage.removeItem(GUARD); } catch (e) {} try { wake && wake.release(); } catch (e) {} }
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
  /** Plain-language versions of what goes wrong when a model downloads or loads. */
  function hfFriendly(e, m, plan) {
    var msg = String((e && e.message) || e), name = (e && e.name) || "Error", out = null;
    if (name === "AbortError" || name === "QuotaExceededError" || name === "NotSupportedError") return e;
    if (plan && plan.device === "wasm" && /could not find an implementation|not implemented|no kernel|unsupported (op|operator)|GatherBlockQuantized/i.test(msg)) {   // an operator the CPU build of onnxruntime doesn't have
      var cc = pref("hf", {}) || {}; cc.cpuBad = (cc.cpuBad || []).filter(function (z) { return z !== m.id; }).concat([m.id]); setPref("hf", cc); E.refresh();
      var gx = new Error(m.name + " can’t run on the CPU — it needs a graphics card (WebGPU), which this browser doesn’t have. Choose another model; it’s now marked as unavailable here."); gx.name = "NotSupportedError"; return gx;
    }
    if (/network error|failed to fetch|networkerror|HTTP 5\d\d|HTTP 429|HTTP 408|incomplete download|load failed|timed out|aborted/i.test(msg)) out = ["NetworkError", "The download was interrupted. Tap “try again” and it picks up where it stopped — files already saved aren’t downloaded twice. (" + msg.slice(0, 120) + ")"];
    else if (/out of memory|oom|device.*lost|allocate|GPUOutOfMemory|bad_alloc|Aborted\(\)/i.test(msg)) out = ["OutOfMemory", "This device ran out of memory loading " + m.name + ". Close other tabs and apps and try again, or choose a smaller model."];
    if (!out) return e; var x = new Error(out[1]); x.name = out[0]; return x;
  }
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

  /* ---------- reasoning models: keep the thinking out of the chat ----------
     Qwen3, DeepSeek-R1 and friends write "<think> … </think>" before the answer. Only the answer is shown. For models that always think (tag "reasoning") the
     template has usually opened the block already, so everything up to "</think>" is hidden. If a reply never closes it, the raw text is shown rather than nothing. */
  function stripThink(text, assumeOpen) {
    var t = String(text), i = t.indexOf("</think>");
    if (i > -1 && (assumeOpen || t.indexOf("<think>") === -1 || t.indexOf("<think>") > i)) t = t.slice(i + 8);
    else if (t.indexOf("<think>") > -1) { var j = t.indexOf("</think>"); t = j > -1 ? t.slice(0, t.indexOf("<think>")) + t.slice(j + 8) : t; }
    return t.replace(/^\s+/, "");
  }
  /** A streaming version: `push(delta)` forwards only answer text to `emit`. */
  function thinkFilter(emit, assumeOpen) {
    var buf = "", raw = "", open = !!assumeOpen, closed = false, plain = true;
    return {
      push: function (d) {
        raw += d; buf += d;
        for (;;) {
          if (open) { var i = buf.indexOf("</think>"); if (i < 0) { buf = buf.slice(-8); return; } buf = buf.slice(i + 8).replace(/^\s+/, ""); open = false; closed = true; continue; }
          var j = buf.indexOf("<think>"); if (j > -1) { if (j > 0) { emit(buf.slice(0, j)); plain = false; } buf = buf.slice(j + 7); open = true; continue; }
          var k = buf.lastIndexOf("<"); if (k > -1 && buf.length - k < 7 && "<think>".indexOf(buf.slice(k)) === 0) { if (k > 0) { emit(buf.slice(0, k)); plain = false; } buf = buf.slice(k); return; }
          if (buf) { emit(buf); plain = false; } buf = ""; return;
        }
      },
      /** Called when the reply ends. A block that never closed means the model answered without thinking: show what it wrote. */
      end: function () { if (open && !closed && plain) emit(raw.replace(/<\/?think>/g, "").replace(/^\s+/, "")); }
    };
  }
  function isReasoner(model) { return !!(model && model.tags && model.tags.indexOf("reasoning") > -1); }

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
  HFSession.prototype._count = async function (msgs, gen) { await ensureWithConsent("llm"); return (await call({ type: "count", messages: msgs, generation: !!gen, noThink: !!this.model.noThink })).n; };
  HFSession.prototype.measureContextUsage = async function (input, o) {
    this._alive(); var n = norm("user", typeof input === "string" ? input : (Array.isArray(input) && input[0] ? input[0].content : "")), text = n.text + (o && o.responseConstraint && !o.omitResponseConstraintInput ? "\n\n" + constraintText(o.responseConstraint) : "");
    return Math.max(1, (await this._count(this._msgs([{ role: "user", content: text }]))) - (await this._count(this._msgs())));
  };
  HFSession.prototype.append = async function (msgs) {
    this._alive(); var self = this; (msgs || []).forEach(function (m) { self.hist.push(self._h(norm(m.role, m.content))); });
    this.contextUsage = await this._count(this._msgs()); if (this.contextUsage > this.contextWindow) throw dom("QuotaExceededError", "That doesn't fit in the model's context.", { requested: this.contextUsage, contextWindow: this.contextWindow });
  };
  HFSession.prototype.clone = async function () { this._alive(); var c = new this.constructor({}, this.model); c.sys = this.sys; c.hist = this.hist.slice(); c.temp = this.temp; c.topK = this.topK; c.sample = this.sample; c.contextUsage = this.contextUsage; return c; };

  /** The one step that differs per engine: turn the prepared messages into reply text. */
  HFSession.prototype._gen = async function (msgs, params, prefill, constraint, signal, onDelta) {
    return (await call({ type: "generate", messages: msgs, params: params, prefill: prefill, noThink: !!this.model.noThink }, function (m) { if (m.type === "token" && onDelta) onDelta(m.text); }, null, signal)).text;
  };
  HFSession.prototype._llmLoaded = function () { return !!W.loaded.llm; };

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
    var reason = isReasoner(this.model), params = { max_new_tokens: Math.max(64, Math.min(reason ? 1536 : HF.device.mobile ? 320 : 512, this.contextWindow - n)), do_sample: this.sample && this.temp > 0, temperature: this.temp || 0.7, top_k: this.topK || undefined, top_p: 0.95, repetition_penalty: 1.1 };
    var text = "", tries = 0, pending = msgs;
    for (;;) {
      var out;
      if (turn.images.length) {
        await ensureWithConsent("vlm", signal);
        out = (await call({ type: "vlm", image: turn.images[0], prompt: userText, params: params }, function (m) { if (m.type === "token" && !constraint && onDelta) onDelta(m.text); }, null, signal)).text;
      } else {
        var filt = !constraint && onDelta ? thinkFilter(onDelta, reason) : null;
        out = await this._gen(pending, params, prefill, constraint, signal, filt ? filt.push : null); if (filt) filt.end();
      }
      if (signal && signal.aborted) throw dom("AbortError", "Aborted");
      text = (prefill || "") + stripThink(out, reason);
      if (!constraint) break;
      try { text = validate(constraint, text); break; }
      catch (e) { if (++tries > 2) { break; } pending = pending.concat([{ role: "assistant", content: text }, { role: "user", content: e.message + " Reply again with ONLY the corrected value." }]); prefill = null; }
    }
    if (constraint && onDelta) onDelta(text);
    this.hist.push({ role: "user", content: turn.text + note + (turn.images.length ? "\n[" + turn.images.length + " image(s) were attached]" : "") }, { role: "assistant", content: text });
    if (!(turn.images.length && !this._llmLoaded())) this.contextUsage = await this._count(this._msgs());   // never fetch the chat model just to count tokens after a picture question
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


  /* ---------- WebLLM: its own worker, its own models, the same session shape ---------- */
  var WLW = { w: null, seq: 0, pending: {}, loading: 0, loaded: "", ctx: 4096, ratio: 3.4 };   // ratio: characters per token, learned from WebLLM's own usage numbers
  var WL_GUARD = "gnano:wl-loading";
  E.wlWorkerUrl = function () {
    if (window.__WL_WORKER__) return window.__WL_WORKER__;
    var s = document.querySelector('script[src*="nano-engine.js"]'), v = s && s.src.indexOf("?") > -1 ? s.src.split("?")[1] : "";
    return "/js/webllm-worker.js" + (v ? "?" + v : "");
  };
  function wlWorker() {
    if (WLW.w) return WLW.w;
    log("cdn.jsdelivr.net", "WebLLM runtime (code only)");
    var w = new Worker(E.wlWorkerUrl(), { type: "module" });
    w.onmessage = function (ev) { var p = WLW.pending[ev.data.id]; if (p) p(ev.data); };
    w.onerror = function (ev) {
      var err = new Error("Couldn’t start WebLLM" + (ev && ev.message ? ": " + ev.message : ". Are you offline?"));
      Object.keys(WLW.pending).forEach(function (id) { var p = WLW.pending[id]; delete WLW.pending[id]; p({ type: "error", message: err.message, name: "NetworkError" }); });
      try { w.terminate(); } catch (e) {} if (WLW.w === w) { WLW.w = null; WLW.loaded = ""; }
    };
    return (WLW.w = w);
  }
  function wlCall(msg, on, signal) {
    return new Promise(function (res, rej) {
      var id = ++WLW.seq; msg.id = id;
      function onAbort() {
        if (msg.type === "generate") { try { WLW.w && WLW.w.postMessage({ type: "interrupt" }); } catch (e) {} }
        else if (msg.type === "load") { E.stopWL(); rej(dom("AbortError", "Download cancelled")); }   // finished files stay cached; the rest is picked up next time
      }
      if (signal) { if (signal.aborted) return rej(dom("AbortError", "Aborted")); signal.addEventListener("abort", onAbort, { once: true }); }
      WLW.pending[id] = function (m) {
        if (m.type === "error") { delete WLW.pending[id]; var e = new Error(m.message); e.name = m.name || "Error"; rej(e); }
        else if (m.type === "done" || m.type === "ready") { delete WLW.pending[id]; res(m); }
        else if (on) on(m);
      };
      try { wlWorker().postMessage(msg); } catch (e) { delete WLW.pending[id]; rej(e); }
    });
  }
  E.stopWL = function () { if (WLW.w) { try { WLW.w.terminate(); } catch (e) {} } WLW.w = null; WLW.pending = {}; WLW.loaded = ""; WLW.loading = 0; };
  /** The model chosen for WebLLM, always one this device can hold. */
  E.wlConf = function () {
    var c = pref("wl", {}) || {}, m = c.model && HF.wlById(c.model) || HF.wlRecommend();
    if (HF.device.checked && HF.wlFit(m, HF.wlPlan(m)).level === "block") m = HF.wlRecommend();
    return { model: m.id };
  };
  E.setWlConf = function (patch) { setPref("wl", Object.assign({}, pref("wl", {}), patch)); E.refresh(); };
  /** Plain-language versions of what goes wrong when a big model downloads or loads. */
  function wlFriendly(e, m, saved) {
    var msg = String((e && e.message) || e), name = (e && e.name) || "Error", out = null;
    if (name === "AbortError" || name === "QuotaExceededError" || name === "NotSupportedError") return e;
    if (/network error|failed to fetch|networkerror|HTTP 5\d\d|HTTP 429|HTTP 408|incomplete download|load failed|timed out|aborted/i.test(msg)) out = ["NetworkError", "The download was interrupted" + (saved > 0.02 ? " — " + Math.round(saved * 100) + "% is saved on this device" : "") + ". Tap “try again” and it picks up where it stopped. (" + msg.slice(0, 120) + ")"];
    else if (/out of memory|oom|device.*lost|createbuffer|allocate|maxbuffersize|exceeds.*limit|GPUOutOfMemory|Device was lost/i.test(msg)) out = ["OutOfMemory", "Your graphics card ran out of memory loading " + m.name + " (it needs about " + (HF.wlPlan(m).vram / 1000).toFixed(1) + " GB of video memory). Close other tabs and apps and try again, or choose a smaller model."];
    else if (/quota|storage|disk/i.test(msg)) out = ["QuotaExceededError", "There isn’t enough free space in this browser to save " + m.name + ". Free some space or choose a smaller model."];
    if (!out) return e; var x = new Error(out[1]); x.name = out[0]; return x;
  }
  var wlFlight = null;   // a load in progress: asking again joins it (a second load would restart the first from 0%)
  /** Loads the chosen model onto the GPU (downloading it first if needed); `progress(0..1)` reports it. */
  E.wlEnsure = function (progress, signal) {
    var id = E.wlConf().model; if (wlFlight && wlFlight.id === id) { if (progress) wlFlight.fns.push(progress); return wlFlight.p; }
    var f = wlFlight = { id: id, fns: progress ? [progress] : [] };
    f.p = wlLoad(function (v) { f.fns.forEach(function (fn) { try { fn(v); } catch (e) {} }); }, signal).then(function (r) { if (wlFlight === f) wlFlight = null; return r; }, function (e) { if (wlFlight === f) wlFlight = null; throw e; });
    return f.p;
  };
  async function wlLoad(progress, signal) {
    await HF.detect(); var c = E.wlConf(), m = HF.wlById(c.model), plan = HF.wlPlan(m), pm = { id: m.id, name: m.name, kind: "llm" };
    if (!plan.modelId) throw dom("NotSupportedError", m.name + " needs a GPU feature this device doesn’t have.");
    if (WLW.loaded === plan.modelId && WLW.w) return { model: m, plan: plan };
    var cached = await HF.wlIsCached(m.id), saved = HF.wlPartial()[m.id] || 0;
    if (!cached) HF.persist();
    if (!cached && !(await HF.probe(true))) throw dom("NetworkError", "You’re offline — " + m.name + " hasn’t been downloaded to this device yet, so it needs a connection once. Downloaded models work with no connection at all.");
    if (!cached) {   // is there room? (the browser reports what it will let this site keep)
      var st = await HF.storage(), need = m.bytes * (1 - saved) * 1.08 + 250e6;
      if (st.quota && st.quota - st.usage < need) throw dom("QuotaExceededError", "Not enough free space to save " + m.name + ": it needs about " + HF.fmtBytes(need) + " and this browser has " + HF.fmtBytes(Math.max(0, st.quota - st.usage)) + " left. Free some space or choose a smaller model.");
      log("huggingface.co", "downloading " + m.name + " (" + HF.fmtBytes(m.bytes) + ") — saved in your browser"); log("raw.githubusercontent.com", "GPU program for " + m.name);
    }
    var wake = null; try { if (navigator.wakeLock) wake = await navigator.wakeLock.request("screen"); } catch (e) {}
    WLW.loading++; emit("loading", { kind: "llm", model: pm, cached: cached });
    try { localStorage.setItem(WL_GUARD, JSON.stringify({ id: m.id })); } catch (e) {}   // still here on the next visit = the tab died while loading
    try {
      var pend = null, tmr = 0;
      function flushP() { tmr = 0; var x = pend; pend = null; if (!x) return; if (progress) progress(x.loaded || 0); if (x.phase === "download") HF.wlSetPartial(m.id, x.loaded / 0.9); emit("progress", { kind: "llm", model: pm, loaded: x.loaded || 0, bytes: x.phase === "download" && x.bytes != null ? x.bytes : (x.loaded || 0) * m.bytes, total: x.phase === "download" && x.total ? x.total : m.bytes, phase: x.phase, note: x.note || "" }); }
      try { var r = await wlCall({ type: "load", model: plan.modelId }, function (x) { if (x.type === "progress") { pend = x; if (!tmr || x.note) { clearTimeout(tmr); tmr = setTimeout(flushP, x.note ? 0 : 120); } } }, signal); WLW.ctx = r.ctx || 4096; }
      finally { if (tmr) clearTimeout(tmr); flushP(); }
      WLW.loaded = plan.modelId; HF.wlMarkCached(m.id, m.bytes); HF.wlSetPartial(m.id, 0); HF.markWarmWL(); HF.persist(); await HF.evictOtherModels(m.id, true); if (!cached) emit("cached", { model: pm });
    } catch (e) { emit("failed", { kind: "llm", model: pm }); throw wlFriendly(e, m, HF.wlPartial()[m.id] || 0); }
    finally { WLW.loading = Math.max(0, WLW.loading - 1); try { localStorage.removeItem(WL_GUARD); } catch (e) {} try { wake && wake.release(); } catch (e) {} }
    return { model: m, plan: plan };
  }
  /* Crash guard, as above: a marker is set while a WebLLM model loads and is still there on the next visit if the tab died (usually out of GPU memory). */
  document.addEventListener("visibilitychange", function () { if (document.visibilityState !== "hidden") return; try { var g = JSON.parse(localStorage.getItem(WL_GUARD) || "null"); if (g) { g.bg = 1; localStorage.setItem(WL_GUARD, JSON.stringify(g)); } } catch (e) {} });
  (function () {
    if (!HF_OK) return; var g; try { g = JSON.parse(localStorage.getItem(WL_GUARD) || "null"); localStorage.removeItem(WL_GUARD); } catch (e) { g = null; }
    if (!g) return; var m = HF.wlById(g.id), nm = m ? m.name : "a model";
    if (g.bg) { E.crashNote = "The download of " + nm + " was interrupted when the page left the screen. Keep this page open (and the device awake) while it downloads — it picks up where it stopped."; return; }
    var c = pref("wl", {}) || {}; c.model = HF.wlCatalog[0].id; setPref("wl", c); if (pref("engine", "auto") === "webllm") setPref("engine", "auto");
    E.crashNote = "Loading " + nm + " crashed this tab — most likely the GPU ran out of memory. WebLLM is off and the smallest model is selected; pick a smaller one under Models, or close other tabs first.";
  })();

  /** A session on the GPU. Everything but turning messages into text is inherited: history, compaction hooks, constraints, prefill, voice and picture input. */
  function WLSession(o, model) { HFSession.call(this, o, model); }
  WLSession.prototype = Object.create(HFSession.prototype); WLSession.prototype.constructor = WLSession;
  WLSession.prototype._llmLoaded = function () { return true; };
  /** WebLLM doesn't expose its tokenizer to the page, so the count is an estimate, corrected by the real figure WebLLM reports after each reply. */
  WLSession.prototype._count = async function (msgs, gen) { var n = 0; msgs.forEach(function (m) { n += String(m.content || "").length + 12; }); return Math.ceil(n / WLW.ratio) + (gen ? 4 : 0); };
  WLSession.prototype._gen = async function (msgs, params, prefill, constraint, signal, onDelta) {
    var model = HF.wlById(E.wlConf().model);
    if (!WLW.loaded || !WLW.w) { var plan = HF.wlPlan(model); if (!(WLW.loaded === plan.modelId) && !(await HF.wlIsCached(model.id)) && !(await E.consent(model, { bytes: model.bytes }))) throw dom("NotSupportedError", model.name + " isn't downloaded."); await E.wlEnsure(null, signal); }
    var out = msgs.map(function (m) { return { role: m.role, content: m.content }; });
    if (prefill) { var last = out[out.length - 1]; last.content += "\n\nBegin your reply with exactly: " + prefill; }   // WebLLM can't continue a half-written reply, so ask for it
    var chars = 0; out.forEach(function (m) { chars += String(m.content).length + 12; });
    var p = { temperature: params.do_sample ? params.temperature : 0, top_p: params.top_p, max_tokens: params.max_new_tokens, repetition_penalty: params.repetition_penalty }, r;
    try { r = await wlCall({ type: "generate", messages: out, params: p, schema: constraint && !(constraint instanceof RegExp) ? JSON.stringify(constraint) : null, think: model.think }, function (m) { if (m.type === "token" && onDelta) onDelta(m.text); }, signal); }
    catch (e) { if (e && e.name === "ContextWindowSizeExceededError") throw dom("QuotaExceededError", "The input is too large for the model's context window.", { requested: this.contextUsage, contextWindow: this.contextWindow }); throw e; }
    if (r.usage && r.usage.prompt_tokens > 20) WLW.ratio = Math.max(1.5, Math.min(8, WLW.ratio * 0.5 + (chars / r.usage.prompt_tokens) * 0.5));
    var text = r.text; if (prefill && text.indexOf(prefill) === 0) text = text.slice(prefill.length); return text;
  };

  var wl = {
    name: "webllm", label: "WebLLM (WebGPU)",
    present: function () { return HF_OK && typeof Worker !== "undefined" && !!navigator.gpu; },
    usable: async function () { if (!this.present()) return false; await HF.detect(); return HF.device.webgpu; },
    availability: async function (o) {
      if (!(await this.usable())) return "unavailable";
      var types = ((o && o.expectedInputs) || []).map(function (x) { return x.type; });
      if (types.indexOf("image") > -1 || types.indexOf("audio") > -1) return hf.availability(o);   // pictures and voice clips use the small helper models
      var m = HF.wlById(E.wlConf().model); if (!HF.wlPlan(m).modelId) return "unavailable";
      if (WLW.loading) return "downloading"; return (await HF.wlIsCached(m.id)) ? "available" : "downloadable";
    },
    create: async function (o) {
      o = o || {}; var monitor = null; if (o.monitor) { var fs = []; monitor = { addEventListener: function (t, f) { if (t === "downloadprogress") fs.push(f); } }; o.monitor(monitor); monitor.fire = function (p) { fs.forEach(function (f) { f({ loaded: p }); }); }; }
      await HF.detect(); var c = E.wlConf(), types = (o.expectedInputs || []).map(function (x) { return x.type; }), model = HF.wlById(c.model);
      var lazy = o.lazyLLM && types.indexOf("image") > -1 && !(await HF.wlIsCached(c.model));   // a picture-only session shouldn't drag the chat model in too
      if (!lazy) await E.wlEnsure(function (p) { monitor && monitor.fire(p); }, o.signal);
      return new WLSession(o, model);
    },
    params: function () { return Promise.resolve({ defaultTopK: 40, maxTopK: 100, defaultTemperature: 0.7, maxTemperature: 2 }); }
  };

  /* ---------- choosing the engine ---------- */
  E.chrome = chrome; E.hf = hf; E.wl = wl;
  E.mode = function () { return HF_OK ? pref("engine", "auto") : "chrome"; };
  var resolved = null;
  E.refresh = function () { resolved = null; };
  function settle(p) { return p.then(function (e) { if (e !== wl && (WLW.w || WLW.loaded)) E.stopWL(); return e; }); }   // another engine took over: give the GPU memory back
  /** Chrome's model if it has one (waiting out the moment after a reload when it can briefly say "unavailable"), else the in-browser engine. */
  E.resolve = function () {
    if (resolved) return resolved;
    return (resolved = settle((async function () {
      var mode = E.mode();
      if (mode === "chrome" && chrome.present()) return chrome;
      if (mode === "hf" && hf.present()) return hf;
      if (mode === "webllm" && await wl.usable()) return wl;
      if (chrome.present()) {
        for (var i = 0, waits = [0, 500, 1400, 3000]; i < waits.length; i++) { if (waits[i]) await sleep(waits[i]); try { if ((await chrome.availability(TXT)) !== "unavailable") return chrome; } catch (e) {} }
      }
      return hf.present() ? hf : null;
    })()));
  };
  E.supported = function () { return chrome.present() || hf.present(); };
  /** What the UI says about the engine in use: name, model, how big a download would be. */
  E.info = async function () {
    var eng = await E.resolve(); await HF.detect();
    if (!eng) return { engine: null, label: "No on-device AI available" };
    if (eng === chrome) return { engine: "chrome", label: chrome.label, model: "Gemini Nano", size: null, source: "Chrome" };
    if (eng === wl) { var wm = HF.wlById(E.wlConf().model), wp = HF.wlPlan(wm); return { engine: "webllm", label: wl.label, model: wm.name, id: wp.modelId, size: wm.bytes, device: "webgpu", dtype: /q4f16/.test(wp.modelId || "") ? "q4f16" : "q4f32", source: "huggingface.co" }; }
    var c = E.hfConf(), m = HF.byId(c.llm), plan = HF.plan(m, c.device);
    return { engine: "hf", label: hf.label, model: m.name, id: m.id, size: plan.bytes, device: plan.device, dtype: plan.dtype, source: "huggingface.co" };
  };
  window.NanoLM = {
    availability: async function (o) { var e = await E.resolve(); return e ? e.availability(o) : "unavailable"; },
    create: async function (o) { var e = await E.resolve(); if (!e) throw dom("NotSupportedError", "No on-device model is available here."); return e.create(o); },
    params: async function () { var e = await E.resolve(); return e ? e.params() : null; }
  };
})();
