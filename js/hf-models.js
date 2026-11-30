/* HFModels — the catalog of models the page can run in the browser with Transformers.js, what the device can handle,
   and what is already cached. Weights come from huggingface.co the first time and live in the browser's Cache API after
   that (cache name "transformers-cache"), so a model is downloaded once and then works offline.

   Sizes are the real ONNX weight files (measured from the Hub, Nov 2026): `webgpu` entries use fp16-activation q4 weights,
   `wasm` entries use the 8-bit quantized file that runs on any CPU. */
(function () {
  "use strict";
  var M = window.HFModels = {};
  M.LIB = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";   // pinned
  M.CACHE = "transformers-cache";
  var MB = 1e6;

  // kind: llm (chat) | vlm (looks at images) | asr (speech to text)
  M.catalog = [
    { id: "onnx-community/SmolLM2-135M-Instruct-ONNX", kind: "llm", name: "SmolLM2 135M", blurb: "Smallest and fastest. Short, simple answers.", mobile: true, ctx: 2048, webgpu: { dtype: "q4f16", bytes: 117 * MB }, wasm: { dtype: "q8", bytes: 136 * MB } },
    { id: "onnx-community/SmolLM2-360M-Instruct-ONNX", kind: "llm", name: "SmolLM2 360M", blurb: "Best balance for phones. Decent everyday answers.", mobile: true, ctx: 4096, recommendMobile: true, webgpu: { dtype: "q4f16", bytes: 272 * MB }, wasm: { dtype: "q8", bytes: 363 * MB } },
    { id: "onnx-community/Qwen2.5-0.5B-Instruct", kind: "llm", name: "Qwen2.5 0.5B", blurb: "Stronger reasoning and instruction following. Multilingual.", mobile: false, ctx: 4096, recommendDesktop: true, webgpu: { dtype: "q4f16", bytes: 483 * MB }, wasm: { dtype: "q8", bytes: 512 * MB } },
    { id: "onnx-community/gemma-3-1b-it-ONNX", kind: "llm", name: "Gemma 3 1B", blurb: "Google's small model. Higher quality, bigger download.", mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 763 * MB }, wasm: { dtype: "q8", bytes: 1526 * MB } },
    { id: "onnx-community/Llama-3.2-1B-Instruct-ONNX", kind: "llm", name: "Llama 3.2 1B", blurb: "Meta's small model. Good general chat on a desktop GPU.", mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 1090 * MB }, wasm: { dtype: "q8", bytes: 1237 * MB } },
    { id: "HuggingFaceTB/SmolVLM-256M-Instruct", kind: "vlm", name: "SmolVLM 256M", blurb: "Looks at images and describes or answers questions about them. Experimental.", mobile: true, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 189 * MB }, wasm: { dtype: "q8", bytes: 260 * MB } },
    { id: "onnx-community/whisper-tiny.en", kind: "asr", name: "Whisper tiny (English)", blurb: "Turns voice clips into text so any chat model can use them.", mobile: true, wasm: { dtype: "q8", bytes: 41 * MB }, webgpu: { dtype: "q8", bytes: 41 * MB } },
    { id: "onnx-community/whisper-base", kind: "asr", name: "Whisper base (multilingual)", blurb: "More accurate, and speaks many languages.", mobile: false, wasm: { dtype: "q8", bytes: 77 * MB }, webgpu: { dtype: "q8", bytes: 77 * MB } }
  ];
  /** Models the visitor added by id (Hugging Face ONNX text-generation repos). Sizes are unknown until downloaded. */
  M.addCustom = function (ids) {
    (ids || []).forEach(function (id) { if (!M.byId(id)) M.catalog.push({ id: id, kind: "llm", name: id.split("/").pop(), blurb: "Added by you.", mobile: false, ctx: 4096, custom: true, webgpu: { dtype: "q4f16", bytes: 0 }, wasm: { dtype: "q8", bytes: 0 } }); });
  };
  M.byId = function (id) { return M.catalog.filter(function (m) { return m.id === id; })[0] || null; };
  M.ofKind = function (k) { return M.catalog.filter(function (m) { return m.kind === k; }); };

  /* ---------- what this device can do ---------- */
  M.device = { webgpu: false, mobile: false, memoryGB: null, checked: false };
  M.detect = async function () {
    if (M.device.checked) return M.device;
    var d = M.device; d.checked = true;
    d.mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)) || matchMedia("(pointer: coarse)").matches && innerWidth < 900;
    d.memoryGB = navigator.deviceMemory || null;                       // Chrome only, capped at 8
    try { if (navigator.gpu) { var a = await navigator.gpu.requestAdapter(); d.webgpu = !!a; d.fp16 = !!(a && a.features && a.features.has("shader-f16")); } } catch (e) { d.webgpu = false; }
    return d;
  };
  /** Which runtime a model should use here: WebGPU when the browser has it (and fp16 for the q4f16 weights), else WASM on the CPU. */
  M.plan = function (model, prefDevice) {
    var d = M.device, gpu = prefDevice === "webgpu" ? d.webgpu : prefDevice === "wasm" ? false : d.webgpu && d.fp16 !== false;
    var cfg = gpu ? model.webgpu : model.wasm; return { device: gpu ? "webgpu" : "wasm", dtype: cfg.dtype, bytes: cfg.bytes };
  };
  /** How much model a device can safely hold. Phones and low-memory machines get a small budget so a tab is never killed mid-load.
      Returns { level: "ok" | "warn" | "block", why }. The budget counts the weights; the runtime needs roughly the same again. */
  M.budget = function () { var d = M.device, g = d.memoryGB; return d.mobile ? (g && g <= 2 ? 150e6 : 300e6) : g && g <= 4 ? 600e6 : 1.2e9; };
  M.fit = function (model, plan) {
    var b = M.budget(), d = M.device, n = plan.bytes;
    if (model.custom) return d.mobile ? { level: "block", why: "Custom models can’t be size-checked, so they’re off on phones." } : { level: "warn", why: "Size unknown — large models can run out of memory." };
    if (n > b) return { level: "block", why: d.mobile ? "Too large for a phone — it could crash this tab." : "Needs more memory than this device is likely to have free." };
    if (n > b * 0.75) return { level: "warn", why: "Heavy for this device. Close other tabs first." };
    return { level: "ok", why: "" };
  };
  M.recommend = function () {
    var d = M.device, llms = M.ofKind("llm"), pick = (d.mobile ? llms.filter(function (m) { return m.recommendMobile; })[0] : llms.filter(function (m) { return m.recommendDesktop; })[0]) || llms[0];
    if (M.fit(pick, M.plan(pick, "auto")).level === "block") pick = llms.filter(function (m) { return M.fit(m, M.plan(m, "auto")).level !== "block"; }).sort(function (a, b) { return M.plan(b, "auto").bytes - M.plan(a, "auto").bytes; })[0] || llms[0];
    return pick;
  };
  M.fmtBytes = function (n) { return n >= 1e9 ? (n / 1e9).toFixed(2).replace(/0$/, "") + " GB" : Math.round(n / 1e6) + " MB"; };

  /* ---------- cache: what is downloaded, how big, delete ----------
     Never read the cached files themselves to measure them: they are hundreds of MB and doing so can crash a phone's tab.
     "Downloaded" is a small record written when a load finishes, checked against the cache's key list (cheap). */
  var REC = "gnano:hf-saved";
  function recs() { try { return JSON.parse(localStorage.getItem(REC) || "{}") || {}; } catch (e) { return {}; } }
  function setRecs(r) { try { localStorage.setItem(REC, JSON.stringify(r)); } catch (e) {} }
  function modelOf(url) { var m = /huggingface\.co\/([^/]+\/[^/]+)\/resolve\//.exec(url); return m ? m[1] : null; }
  /** What the cache holds per model: how many files, and whether the weights, config and tokenizer are among them. */
  async function present() {
    var ids = {}; if (!window.caches) return ids;
    try {
      var c = await caches.open(M.CACHE), keys = await c.keys();
      keys.forEach(function (rq) {
        var id = modelOf(rq.url); if (!id) return; var h = ids[id] || (ids[id] = { n: 0, onnx: false, cfg: false, tok: false }), p = rq.url.split("?")[0];
        h.n++; if (/\.onnx(_data)?$/.test(p)) h.onnx = true; else if (/\/config\.json$/.test(p)) h.cfg = true; else if (/\/tokenizer(_config)?\.json$/.test(p)) h.tok = true;
      });
    } catch (e) {}
    return ids;
  };
  M.markCached = function (id, bytes) { var r = recs(); r[id] = bytes || r[id] || 1; setRecs(r); };
  /** { "<model id>": bytes } for fully downloaded models. The small record written when a load finishes is the proof of a complete download;
      but if the record is gone (site data partly cleared, a private window, another origin's copy of the page) a chat model whose weights, config and
      tokenizer are all in the cache still counts, so the files are never downloaded a second time just because a note was lost. */
  M.cached = async function () {
    var r = recs(), have = await present(), out = {}, dirty = false;
    Object.keys(r).forEach(function (id) { if (have[id]) out[id] = r[id]; else { delete r[id]; dirty = true; } });
    Object.keys(have).forEach(function (id) {
      var m = M.byId(id), h = have[id]; if (out[id] || !m || m.kind !== "llm" || !(h.onnx && h.cfg && h.tok)) return;
      var b = (m.webgpu && m.webgpu.bytes) || (m.wasm && m.wasm.bytes) || 1; out[id] = b; r[id] = b; dirty = true;
    });
    if (dirty) setRecs(r); return out;
  };
  M.isCached = async function (id) { var c = await M.cached(); return !!c[id]; };
  M.remove = async function (id) {
    var n = 0, r = recs(); delete r[id]; setRecs(r); if (!window.caches) return 0;
    try { var c = await caches.open(M.CACHE), keys = await c.keys(); await Promise.all(keys.map(function (rq) { if (modelOf(rq.url) === id) { n++; return c.delete(rq); } })); } catch (e) {}
    return n;
  };
  M.storage = async function () {
    try { var e = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null, p = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; return { usage: e && e.usage || 0, quota: e && e.quota || 0, persisted: p }; }
    catch (x) { return { usage: 0, quota: 0, persisted: false }; }
  };
  /** Asks the browser to keep this site's data (models, chats) instead of clearing it when space runs low. Safe to call any time, as often as you like.
      Chrome grants it quietly to an installed app or a site that is used often; otherwise it may decline, and the answer can change later. */
  M.persist = async function () {
    try { if (!navigator.storage || !navigator.storage.persist) return false; if (navigator.storage.persisted && await navigator.storage.persisted()) return true; return !!(await navigator.storage.persist()); }
    catch (e) { return false; }
  };

  /* ---------- WebLLM (MLC): GPU-only models, compiled for WebGPU ----------
     A second way to run models, next to Transformers.js. WebLLM's own cache holds the weights ("webllm/model" in the Cache API); this file only
     lists the few models offered, what a device needs to hold one, and what is already downloaded. Sizes are the real files on the Hub (Nov 2026);
     `vram` is what WebLLM says the model needs once loaded. Models with a q4f16 build need the GPU feature "shader-f16"; the rest fall back to q4f32. */
  var WL = M.WL = { LIB: "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm", MODEL_CACHE: "webllm/model", CONFIG_CACHE: "webllm/config", REC: "gnano:wl-saved" };   // pinned
  M.wlCatalog = [
    { id: "SmolLM2-360M-Instruct", name: "SmolLM2 360M", blurb: "Tiny and quick. Short, simple answers.", mobile: true, recommendMobile: true, ctx: 4096, bytes: 207 * MB, f16: "SmolLM2-360M-Instruct-q4f16_1-MLC", f32: "SmolLM2-360M-Instruct-q4f32_1-MLC", vram16: 376, vram32: 580 },
    { id: "Llama-3.2-1B-Instruct", name: "Llama 3.2 1B", blurb: "Meta’s small model. A good first pick for everyday chat.", mobile: true, recommendDesktop: true, ctx: 4096, bytes: 705 * MB, f16: "Llama-3.2-1B-Instruct-q4f16_1-MLC", f32: "Llama-3.2-1B-Instruct-q4f32_1-MLC", vram16: 879, vram32: 1129 },
    { id: "gemma3-1b-it", name: "Gemma 3 1B", blurb: "Google’s small model. Needs a GPU with 16-bit support.", mobile: false, ctx: 4096, bytes: 602 * MB, f16: "gemma3-1b-it-q4f16_1-MLC", f32: null, vram16: 711 },
    { id: "Qwen2.5-1.5B-Instruct", name: "Qwen2.5 1.5B", blurb: "Strong instruction following for its size. Multilingual.", mobile: false, ctx: 4096, bytes: 880 * MB, f16: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-1.5B-Instruct-q4f32_1-MLC", vram16: 1630, vram32: 1889 },
    { id: "gemma-2-2b-it", name: "Gemma 2 2B", blurb: "Google’s model. Natural writing and good answers.", mobile: false, ctx: 4096, bytes: 1493 * MB, f16: "gemma-2-2b-it-q4f16_1-MLC", f32: "gemma-2-2b-it-q4f32_1-MLC", vram16: 1895, vram32: 2509 },
    { id: "Llama-3.2-3B-Instruct", name: "Llama 3.2 3B", blurb: "Noticeably smarter. Wants a desktop GPU.", mobile: false, ctx: 4096, bytes: 1817 * MB, f16: "Llama-3.2-3B-Instruct-q4f16_1-MLC", f32: "Llama-3.2-3B-Instruct-q4f32_1-MLC", vram16: 2264, vram32: 2952 },
    { id: "Phi-4-mini-instruct", name: "Phi-4 mini", blurb: "Microsoft’s model. Good at reasoning and code.", mobile: false, ctx: 4096, bytes: 2180 * MB, f16: "Phi-4-mini-instruct-q4f16_1-MLC", f32: "Phi-4-mini-instruct-q4f32_1-MLC", vram16: 3438, vram32: 4221 },
    { id: "Llama-3.1-8B-Instruct", name: "Llama 3.1 8B", blurb: "The most capable here. Needs a strong GPU (about 5 GB of video memory).", mobile: false, ctx: 4096, bytes: 4527 * MB, f16: "Llama-3.1-8B-Instruct-q4f16_1-MLC", f32: "Llama-3.1-8B-Instruct-q4f32_1-MLC", vram16: 5001, vram32: 6101 }
  ];
  M.wlById = function (id) { return M.wlCatalog.filter(function (m) { return m.id === id; })[0] || null; };
  /** Which build of a model this GPU runs: the 16-bit one when "shader-f16" exists (smaller, faster), otherwise the 32-bit one if there is one. */
  M.wlPlan = function (m) {
    var f16 = M.device.fp16 !== false, id = f16 ? m.f16 : (m.f32 || null);
    return { modelId: id, bytes: m.bytes, vram: f16 ? m.vram16 : m.vram32 || 0, device: "webgpu" };
  };
  M.wlFit = function (m, plan) {
    var d = M.device, g = d.memoryGB;
    if (!d.webgpu) return { level: "block", why: "Needs WebGPU, which this browser doesn’t have." };
    if (!plan.modelId) return { level: "block", why: "Needs a GPU with 16-bit support, which this one lacks." };
    if (d.mobile && plan.vram > 1200) return { level: "block", why: "Too large for a phone — it could crash this tab." };
    if (d.mobile && plan.vram > 800) return { level: "warn", why: "Heavy for a phone. Keep this screen on and close other apps." };
    if (g && g <= 4 && plan.vram > 2000) return { level: "block", why: "Needs more memory than this device is likely to have free." };
    if (plan.vram > 4000) return { level: "warn", why: "Needs about " + (plan.vram / 1000).toFixed(1) + " GB of video memory. Close other tabs first." };
    return { level: "ok", why: "" };
  };
  M.wlRecommend = function () {
    var d = M.device, l = M.wlCatalog, pick = (d.mobile ? l.filter(function (m) { return m.recommendMobile; })[0] : l.filter(function (m) { return m.recommendDesktop; })[0]) || l[0];
    if (M.wlFit(pick, M.wlPlan(pick)).level === "block") pick = l.filter(function (m) { return M.wlFit(m, M.wlPlan(m)).level !== "block"; })[0] || l[0];
    return pick;
  };
  function wlRecs() { try { return JSON.parse(localStorage.getItem(WL.REC) || "{}") || {}; } catch (e) { return {}; } }
  function wlSetRecs(r) { try { localStorage.setItem(WL.REC, JSON.stringify(r)); } catch (e) {} }
  var wlPrefix = function (modelId) { return "https://huggingface.co/mlc-ai/" + modelId + "/resolve/main/"; };
  M.wlMarkCached = function (id, bytes) { var r = wlRecs(); r[id] = bytes || r[id] || 1; wlSetRecs(r); };
  /** { "<model id>": bytes } for fully downloaded WebLLM models: a small record written when a load finishes, checked against the cache's key list.
      (The weight files are never read to measure them.) */
  M.wlCached = async function () {
    var r = wlRecs(), out = {}, dirty = false, urls = [];
    if (window.caches) { try { urls = (await (await caches.open(WL.MODEL_CACHE)).keys()).map(function (k) { return k.url; }); } catch (e) {} }
    Object.keys(r).forEach(function (id) {
      var m = M.wlById(id), pre = m && [m.f16, m.f32].filter(Boolean).map(wlPrefix);
      if (pre && urls.some(function (u) { return pre.some(function (p) { return u.indexOf(p) === 0; }); })) out[id] = r[id]; else { delete r[id]; dirty = true; }
    });
    if (dirty) wlSetRecs(r); return out;
  };
  M.wlIsCached = async function (id) { return !!(await M.wlCached())[id]; };
  M.wlRemove = async function (id) {
    var m = M.wlById(id), n = 0, r = wlRecs(); delete r[id]; wlSetRecs(r); if (!m || !window.caches) return 0;
    var pre = [m.f16, m.f32].filter(Boolean).map(wlPrefix);
    for (var cn of [WL.MODEL_CACHE, WL.CONFIG_CACHE]) {
      try { var c = await caches.open(cn), keys = await c.keys(); await Promise.all(keys.map(function (rq) { if (pre.some(function (p) { return rq.url.indexOf(p) === 0; })) { n++; return c.delete(rq); } })); } catch (e) {}
    }
    return n;
  };

  /* ---------- the connection: is there really a network right now? ----------
     `navigator.onLine` only knows whether a network interface is up: it says "online" behind a dead Wi-Fi or a captive portal. So it can
     only prove we are offline; to prove we are online a tiny HEAD request is made. Non-GET requests are never handled by the service worker,
     so this one always goes to the real network and cannot be answered from the offline copy. */
  M.net = { online: navigator.onLine !== false, at: 0 };
  function netSet(v) { if (M.net.online === v) return; M.net.online = v; try { window.dispatchEvent(new CustomEvent("nano:net", { detail: { online: v } })); } catch (e) {} }
  /** Resolves true if the network can be reached now. Cached for a few seconds unless `force`. */
  M.probe = async function (force) {
    if (navigator.onLine === false) { M.net.at = Date.now(); netSet(false); return false; }
    if (!force && Date.now() - M.net.at < 8000) return M.net.online;
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 4000), ok = false;
    try { await fetch("/manifest.webmanifest?_p=" + Date.now(), { method: "HEAD", cache: "no-store", signal: ctl.signal }); ok = true; } catch (e) { ok = false; }
    clearTimeout(t); M.net.at = Date.now(); netSet(ok); return ok;
  };
  M.isOffline = function () { return !M.net.online; };
  window.addEventListener("offline", function () { M.net.at = Date.now(); netSet(false); });
  window.addEventListener("online", function () { M.probe(true); });
  setInterval(function () { if (document.visibilityState === "visible") M.probe(true); }, 20000);   // catches a dead connection the browser doesn't notice, and notices when it comes back
  M.probe(true);

  /* ---------- offline: is everything needed to start with no network on this device? ---------- */
  M.SHELL = "wdm-shell-v3"; M.VENDOR = "wdm-vendor-v1";   // the service worker's caches (sw.js)
  var WARM = "gnano:engine-warm", WARM_WL = "gnano:engine-warm-wl";
  M.markWarmWL = function () { try { if (navigator.serviceWorker && navigator.serviceWorker.controller) localStorage.setItem(WARM_WL, WL.LIB); } catch (e) {} };
  /** Remembers that the model runtime has run once while the service worker was in charge, which is what puts its files in the offline copy. */
  M.markWarm = function () { try { if (navigator.serviceWorker && navigator.serviceWorker.controller) localStorage.setItem(WARM, M.LIB); } catch (e) {} };
  /** { sw, app, fonts, engine, persisted, models } — each true when that part works offline right now. */
  M.offline = async function () {
    var o = { sw: false, app: false, fonts: false, engine: false, wlEngine: false, persisted: false, models: {}, wlModels: {} };
    try { o.sw = !!(navigator.serviceWorker && navigator.serviceWorker.controller); } catch (e) {}
    try { o.app = !!(await caches.match("/ai", { cacheName: M.SHELL })) && !!(await caches.match("/js/gemini.js", { cacheName: M.SHELL, ignoreSearch: true })) && !!(await caches.match("/js/hf-worker.js", { cacheName: M.SHELL, ignoreSearch: true })) && !!(await caches.match("/js/webllm-worker.js", { cacheName: M.SHELL, ignoreSearch: true })); } catch (e) {}
    try {
      var ks = await (await caches.open(M.VENDOR)).keys(), lib = ks.some(function (k) { return /@huggingface\/transformers@/.test(k.url); }), wl = ks.some(function (k) { return /@mlc-ai\/web-llm@/.test(k.url); });
      o.fonts = ks.some(function (k) { return /bootstrap-icons/.test(k.url); }); o.engine = lib && localStorage.getItem(WARM) === M.LIB; o.wlEngine = wl && localStorage.getItem(WARM_WL) === WL.LIB;
    } catch (e) {}
    try { o.persisted = (await M.storage()).persisted; } catch (e) {}
    try { o.models = await M.cached(); o.wlModels = await M.wlCached(); } catch (e) {}
    return o;
  };
  /** Has the service worker fetch the app and (optionally) the model runtime now, instead of waiting for them to be used. Resolves with its report, or null. */
  M.precache = function (engine, wl) {
    return new Promise(function (res) {
      if (!navigator.serviceWorker) return res(null);
      var done = false, to = setTimeout(function () { if (!done) { done = true; res(null); } }, 90000);
      navigator.serviceWorker.ready.then(function (reg) {
        navigator.serviceWorker.addEventListener("message", function h(e) { if (e.data && e.data.type === "precached") { navigator.serviceWorker.removeEventListener("message", h); if (!done) { done = true; clearTimeout(to); res(e.data); } } });
        (reg.active || navigator.serviceWorker.controller).postMessage({ type: "precache", engine: !!engine, wl: !!wl });
      }, function () { if (!done) { done = true; res(null); } });
    });
  };
})();
