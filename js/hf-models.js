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
    // llm = chat · vlm = looks at images · asr = speech to text.  `tags` feed the filters; `wasm: null` means the model has no CPU build (GPU only).
    { id: "onnx-community/gemma-3-270m-it-ONNX", kind: "llm", name: "Gemma 3 270M", family: "Gemma", blurb: "Google’s tiniest model. Fast, for simple tasks.", tags: [], mobile: true, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 273 * MB }, wasm: { dtype: "q8", bytes: 545 * MB } },
    { id: "onnx-community/SmolLM2-135M-Instruct-ONNX", kind: "llm", name: "SmolLM2 135M", family: "SmolLM", blurb: "Smallest and fastest. Short, simple answers.", tags: [], mobile: true, ctx: 2048, webgpu: { dtype: "q4f16", bytes: 117 * MB }, wasm: { dtype: "q8", bytes: 136 * MB } },
    { id: "onnx-community/LFM2-350M-ONNX", kind: "llm", name: "LFM2 350M", family: "LFM", blurb: "Liquid AI’s tiny, very fast model. GPU only.", tags: [], mobile: true, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 255 * MB }, wasm: null },
    { id: "onnx-community/SmolLM2-360M-Instruct-ONNX", kind: "llm", name: "SmolLM2 360M", family: "SmolLM", blurb: "Best balance for phones. Decent everyday answers.", tags: [], mobile: true, ctx: 4096, recommendMobile: true, webgpu: { dtype: "q4f16", bytes: 272 * MB }, wasm: { dtype: "q8", bytes: 363 * MB } },
    { id: "onnx-community/Qwen3-0.6B-ONNX", kind: "llm", name: "Qwen3 0.6B", family: "Qwen", blurb: "Alibaba’s smallest Qwen3. Quick, multilingual.", tags: ["multilingual"], mobile: true, ctx: 4096, noThink: true, webgpu: { dtype: "q4f16", bytes: 570 * MB }, wasm: { dtype: "q8", bytes: 618 * MB } },
    { id: "onnx-community/Qwen2.5-0.5B-Instruct", kind: "llm", name: "Qwen2.5 0.5B", family: "Qwen", blurb: "Stronger reasoning and instruction following. Multilingual.", tags: ["multilingual"], mobile: false, ctx: 4096, recommendDesktop: true, webgpu: { dtype: "q4f16", bytes: 483 * MB }, wasm: { dtype: "q8", bytes: 512 * MB } },
    { id: "onnx-community/Qwen2.5-Coder-0.5B-Instruct", kind: "llm", name: "Qwen2.5 Coder 0.5B", family: "Qwen", blurb: "Tiny coding assistant.", tags: ["code"], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 555 * MB }, wasm: { dtype: "q8", bytes: 639 * MB } },
    { id: "onnx-community/LFM2-700M-ONNX", kind: "llm", name: "LFM2 700M", family: "LFM", blurb: "Liquid AI’s fast, memory-light model. GPU only.", tags: [], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 496 * MB }, wasm: null },
    { id: "onnx-community/gemma-3-1b-it-ONNX", kind: "llm", name: "Gemma 3 1B", family: "Gemma", blurb: "Google’s small model. Higher quality, bigger download.", tags: [], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 764 * MB }, wasm: { dtype: "q8", bytes: 1526 * MB } },
    { id: "onnx-community/LFM2-1.2B-ONNX", kind: "llm", name: "LFM2 1.2B", family: "LFM", blurb: "Liquid AI’s best small model. GPU only.", tags: [], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 760 * MB }, wasm: null },
    { id: "onnx-community/Llama-3.2-1B-Instruct-ONNX", kind: "llm", name: "Llama 3.2 1B", family: "Llama", blurb: "Meta’s small model. Good general chat on a desktop GPU.", tags: [], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 1090 * MB }, wasm: { dtype: "q8", bytes: 1237 * MB } },
    { id: "onnx-community/Qwen2.5-1.5B-Instruct", kind: "llm", name: "Qwen2.5 1.5B", family: "Qwen", blurb: "Strong instruction following for its size. Multilingual.", tags: ["multilingual"], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 1222 * MB }, wasm: { dtype: "q8", bytes: 1579 * MB } },
    { id: "onnx-community/Qwen2.5-Coder-1.5B-Instruct", kind: "llm", name: "Qwen2.5 Coder 1.5B", family: "Qwen", blurb: "Writes and explains code. A good size for a laptop.", tags: ["code"], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 1344 * MB }, wasm: { dtype: "q8", bytes: 1795 * MB } },
    { id: "onnx-community/Qwen3-1.7B-ONNX", kind: "llm", name: "Qwen3 1.7B", family: "Qwen", blurb: "Strong for its size, multilingual.", tags: ["multilingual"], mobile: false, ctx: 4096, noThink: true, webgpu: { dtype: "q4f16", bytes: 1426 * MB }, wasm: { dtype: "q8", bytes: 1742 * MB } },
    { id: "onnx-community/DeepSeek-R1-Distill-Qwen-1.5B-ONNX", kind: "llm", name: "DeepSeek R1 1.5B", family: "DeepSeek", blurb: "Thinks step by step before answering. Slow, but good at maths and logic.", tags: ["reasoning"], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 1369 * MB }, wasm: { dtype: "q8", bytes: 1845 * MB } },
    { id: "onnx-community/Qwen2.5-Coder-3B-Instruct", kind: "llm", name: "Qwen2.5 Coder 3B", family: "Qwen", blurb: "Better code, still light.", tags: ["code"], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 2368 * MB }, wasm: { dtype: "q8", bytes: 3416 * MB } },
    { id: "onnx-community/Llama-3.2-3B-Instruct-ONNX", kind: "llm", name: "Llama 3.2 3B", family: "Llama", blurb: "Noticeably smarter than the 1B. Wants a desktop GPU.", tags: [], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 2408 * MB }, wasm: { dtype: "q8", bytes: 3214 * MB } },
    { id: "onnx-community/Phi-3.5-mini-instruct-onnx-web", kind: "llm", name: "Phi-3.5 mini", family: "Phi", blurb: "Microsoft’s compact model. GPU only.", tags: [], mobile: false, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 2317 * MB }, wasm: null },
    { id: "onnx-community/Qwen3-4B-ONNX", kind: "llm", name: "Qwen3 4B", family: "Qwen", blurb: "A big step up in reasoning and writing. GPU only.", tags: ["multilingual"], mobile: false, ctx: 4096, noThink: true, webgpu: { dtype: "q4f16", bytes: 2833 * MB }, wasm: null },
    { id: "HuggingFaceTB/SmolVLM-256M-Instruct", kind: "vlm", name: "SmolVLM 256M", blurb: "Looks at images and describes or answers questions about them. Experimental.", mobile: true, ctx: 4096, webgpu: { dtype: "q4f16", bytes: 189 * MB }, wasm: { dtype: "q8", bytes: 260 * MB } },
    { id: "onnx-community/whisper-tiny.en", kind: "asr", name: "Whisper tiny (English)", blurb: "Turns voice clips into text so any chat model can use them.", mobile: true, wasm: { dtype: "q8", bytes: 41 * MB }, webgpu: { dtype: "q8", bytes: 41 * MB } },
    { id: "onnx-community/whisper-base", kind: "asr", name: "Whisper base (multilingual)", blurb: "More accurate, and speaks many languages.", mobile: false, wasm: { dtype: "q8", bytes: 77 * MB }, webgpu: { dtype: "q8", bytes: 77 * MB } }
  ];
  /** Models the visitor added by id (Hugging Face ONNX text-generation repos). Sizes are unknown until downloaded. */
  M.addCustom = function (ids) {
    (ids || []).forEach(function (id) { if (!M.byId(id)) M.catalog.push({ id: id, kind: "llm", name: id.split("/").pop(), blurb: "Added by you.", mobile: false, ctx: 4096, custom: true, webgpu: { dtype: "q4f16", bytes: 0 }, wasm: { dtype: "q8", bytes: 0 } }); });
  };
  /** Who makes a model family, for grouping the list. */
  var MAKERS = { Llama: "Meta", Gemma: "Google", Qwen: "Alibaba", Phi: "Microsoft", Mistral: "Mistral AI", SmolLM: "Hugging Face", DeepSeek: "DeepSeek", LFM: "Liquid AI", Hermes: "Nous Research", OLMo: "Ai2", StableLM: "Stability AI", MiniCPM: "OpenBMB", Gemini: "Google" };
  M.makerOf = function (family) { return MAKERS[family] || "Other"; };
  M.MAKER_ORDER = ["Meta", "Google", "Alibaba", "Microsoft", "Mistral AI", "Hugging Face", "DeepSeek", "Liquid AI", "Nous Research", "Ai2", "Stability AI", "OpenBMB", "Other"];
  M.removeCustom = function (id) { M.catalog = M.catalog.filter(function (m) { return !(m.custom && m.id === id); }); };
  /* ---------- one list of models, whichever runtime can run them ----------
     The same model is often available twice (Llama 3.2 1B as a WebLLM build and as an ONNX build for Transformers.js). People choose a model, not a
     runtime, so the two catalogs are merged by model: { key, name, family, blurb, tags, hf, wl, ... } where `hf` / `wl` are the runtime-specific entries. */
  /** Removes every downloaded model and its bookkeeping from this browser. Resolves with how many cached files were deleted. */
  M.clearAll = async function () {
    var n = 0;
    if (window.caches) {
      try { var names = await caches.keys(); for (var i = 0; i < names.length; i++) { if (names[i] === M.CACHE || names[i].indexOf("webllm/") === 0) { try { n += (await (await caches.open(names[i])).keys()).length; } catch (e) {} await caches.delete(names[i]); } } } catch (e) {}
    }
    try { [REC, WL.REC, "gnano:wl-partial", "gnano:hf-loading", "gnano:wl-loading"].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {}
    return n;
  };
  M.keyOf = function (id) { return String(id).split("/").pop().toLowerCase().split(/[^a-z0-9.]+/).filter(function (t) { return t && ["instruct", "it", "onnx", "mlc", "chat", "web"].indexOf(t) < 0; }).join(""); };
  M.entries = function () {
    var map = Object.create(null), list = [];
    function get(k) { if (!map[k]) { map[k] = { key: k, tags: [], hf: null, wl: null, custom: false, recM: false, recD: false }; list.push(map[k]); } return map[k]; }
    function fill(e, m) { e.name = e.name || m.name; e.family = e.family || m.family || ""; e.blurb = e.blurb || m.blurb; (m.tags || []).forEach(function (t) { if (e.tags.indexOf(t) < 0) e.tags.push(t); }); e.custom = e.custom || !!m.custom; e.maker = e.maker || M.makerOf(e.family); e.recM = e.recM || !!m.recommendMobile; e.recD = e.recD || !!m.recommendDesktop; }
    M.ofKind("llm").forEach(function (m) { var e = get(m.custom ? "custom:" + m.id : M.keyOf(m.id)); e.hf = m; fill(e, m); });
    M.wlCatalog.forEach(function (m) { var e = get(M.keyOf(m.id)); e.wl = m; fill(e, m); });
    return list;
  };
  M.byId = function (id) { return M.catalog.filter(function (m) { return m.id === id; })[0] || null; };
  M.ofKind = function (k) { return M.catalog.filter(function (m) { return m.kind === k; }); };

  /* ---------- what this device can do ---------- */
  M.cpuBad = [];   // models that failed on the CPU with a missing-operator error (kept in the prefs, set by the engine): from then on they count as GPU-only
  M.device = { webgpu: false, mobile: false, phone: false, tablet: false, memoryGB: null, checked: false };
  M.detect = async function () {
    if (M.device.checked) return M.device;
    var d = M.device; d.checked = true;
    var ua = navigator.userAgent, iPad = /iPad/i.test(ua), iPadOs = navigator.maxTouchPoints > 1 && /Macintosh/.test(ua), androidTablet = /Android/i.test(ua) && !/Mobile/i.test(ua);
    // Phone vs. tablet matters here (budgets, picker UI): a tablet is first-class like desktop. Device signals first — UA
    // tokens and touch capability — not window width, so resizing a desktop browser narrow never mistakes it for a phone.
    // The screen-size fallback only covers a touch device whose UA gives no useful token, and reads the OS's physical
    // display (`screen`), not the resizable browser viewport (`innerWidth`).
    d.phone = /iPhone|iPod/i.test(ua) || (/Android/i.test(ua) && /Mobile/i.test(ua)) ||
      (!iPad && !iPadOs && !androidTablet && matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600);
    d.tablet = !d.phone && (iPad || iPadOs || androidTablet || matchMedia("(pointer: coarse)").matches);
    d.mobile = d.phone;   // every budget/fit/recommend check below reads "mobile" as the restricted tier; tablets now size like desktop.
    d.memoryGB = navigator.deviceMemory || null;                       // Chrome only, capped at 8
    try { if (navigator.gpu) { var a = await navigator.gpu.requestAdapter(); d.webgpu = !!a; d.fp16 = !!(a && a.features && a.features.has("shader-f16")); } } catch (e) { d.webgpu = false; }
    return d;
  };
  /** Which runtime a model should use here: WebGPU when the browser has it (and fp16 for the q4f16 weights), else WASM on the CPU. */
  M.plan = function (model, prefDevice) {
    var d = M.device, gpu = prefDevice === "webgpu" ? d.webgpu : prefDevice === "wasm" ? false : d.webgpu && d.fp16 !== false;
    var cfg = gpu ? model.webgpu : model.wasm;
    if (!cfg) return { device: "wasm", dtype: model.webgpu.dtype, bytes: model.webgpu.bytes, noCpu: true };   // GPU-only model on a device without a GPU
    return { device: gpu ? "webgpu" : "wasm", dtype: cfg.dtype, bytes: cfg.bytes };
  };
  /** How much model a device can safely hold. Phones and low-memory machines get a small budget so a tab is never killed mid-load.
      Returns { level: "ok" | "warn" | "block", why }. The budget counts the weights; the runtime needs roughly the same again. */
  M.budget = function () { var d = M.device, g = d.memoryGB; return d.mobile ? (g && g <= 2 ? 150e6 : 300e6) : !g ? 1.2e9 : g <= 4 ? 600e6 : g < 16 ? 1.2e9 : 2.4e9; };
  M.fit = function (model, plan) {
    var b = M.budget(), d = M.device, n = plan.bytes;
    if (plan.device === "wasm" && M.cpuBad.indexOf(model.id) > -1) return { level: "block", why: "Can’t run on the CPU — this model needs a graphics card (WebGPU)." };
    if (plan.noCpu) return { level: "block", why: "Needs a GPU (WebGPU), and this model has no CPU version." };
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
    { id: "Llama-3.2-1B-Instruct", name: "Llama 3.2 1B", family: "Llama", blurb: "Meta’s small model. A good first pick for everyday chat.", tags: [], ctx: 4096, bytes: 705 * MB, f16: "Llama-3.2-1B-Instruct-q4f16_1-MLC", f32: "Llama-3.2-1B-Instruct-q4f32_1-MLC", vram16: 879, vram32: 1129, recommendDesktop: true },
    { id: "Llama-3.2-3B-Instruct", name: "Llama 3.2 3B", family: "Llama", blurb: "Noticeably smarter than the 1B. Wants a desktop GPU.", tags: [], ctx: 4096, bytes: 1817 * MB, f16: "Llama-3.2-3B-Instruct-q4f16_1-MLC", f32: "Llama-3.2-3B-Instruct-q4f32_1-MLC", vram16: 2264, vram32: 2952 },
    { id: "Llama-3.1-8B-Instruct", name: "Llama 3.1 8B", family: "Llama", blurb: "Meta’s most capable model here. Needs a strong GPU.", tags: [], ctx: 4096, bytes: 4527 * MB, f16: "Llama-3.1-8B-Instruct-q4f16_1-MLC", f32: "Llama-3.1-8B-Instruct-q4f32_1-MLC", vram16: 5001, vram32: 6101 },
    { id: "DeepSeek-R1-Distill-Qwen-7B", name: "DeepSeek R1 7B", family: "DeepSeek", blurb: "Thinks step by step before answering. Slow, but good at maths and logic.", tags: ["reasoning"], ctx: 4096, bytes: 4292 * MB, f16: "DeepSeek-R1-Distill-Qwen-7B-q4f16_1-MLC", f32: "DeepSeek-R1-Distill-Qwen-7B-q4f32_1-MLC", vram16: 5107, vram32: 5900 },
    { id: "DeepSeek-R1-Distill-Llama-8B", name: "DeepSeek R1 8B", family: "DeepSeek", blurb: "Thinks step by step before answering. Slow, but good at maths and logic.", tags: ["reasoning"], ctx: 4096, bytes: 4527 * MB, f16: "DeepSeek-R1-Distill-Llama-8B-q4f16_1-MLC", f32: "DeepSeek-R1-Distill-Llama-8B-q4f32_1-MLC", vram16: 5001, vram32: 6101 },
    { id: "Hermes-3-Llama-3.2-3B", name: "Hermes 3 3B", family: "Hermes", blurb: "A Llama 3.2 tuned for following instructions and role-play.", tags: [], ctx: 4096, bytes: 1817 * MB, f16: "Hermes-3-Llama-3.2-3B-q4f16_1-MLC", f32: "Hermes-3-Llama-3.2-3B-q4f32_1-MLC", vram16: 2264, vram32: 2952 },
    { id: "Hermes-3-Llama-3.1-8B", name: "Hermes 3 8B", family: "Hermes", blurb: "A Llama 3.1 tuned for following instructions and role-play.", tags: [], ctx: 4096, bytes: 4527 * MB, f16: "Hermes-3-Llama-3.1-8B-q4f16_1-MLC", f32: "Hermes-3-Llama-3.1-8B-q4f32_1-MLC", vram16: 4876, vram32: 5779 },
    { id: "Phi-3.5-mini-instruct", name: "Phi-3.5 mini", family: "Phi", blurb: "Microsoft’s compact model. Strong at reasoning for its size.", tags: [], ctx: 4096, bytes: 2152 * MB, f16: "Phi-3.5-mini-instruct-q4f16_1-MLC", f32: "Phi-3.5-mini-instruct-q4f32_1-MLC", vram16: 3672, vram32: 5483 },
    { id: "Phi-4-mini-instruct", name: "Phi-4 mini", family: "Phi", blurb: "Microsoft’s newer model. Good at reasoning and code.", tags: ["code"], ctx: 4096, bytes: 2180 * MB, f16: "Phi-4-mini-instruct-q4f16_1-MLC", f32: "Phi-4-mini-instruct-q4f32_1-MLC", vram16: 3438, vram32: 4221 },
    { id: "Mistral-7B-Instruct-v0.3", name: "Mistral 7B", family: "Mistral", blurb: "A well-rounded classic. Needs a strong GPU.", tags: [], ctx: 4096, bytes: 4081 * MB, f16: "Mistral-7B-Instruct-v0.3-q4f16_1-MLC", f32: "Mistral-7B-Instruct-v0.3-q4f32_1-MLC", vram16: 4573, vram32: 5619 },
    { id: "SmolLM3-3B", name: "SmolLM3 3B", family: "SmolLM", blurb: "Hugging Face’s 3B model. Long context, multilingual.", tags: ["multilingual"], ctx: 4096, bytes: 1747 * MB, f16: "SmolLM3-3B-q4f16_1-MLC", f32: "SmolLM3-3B-q4f32_1-MLC", vram16: 2053, vram32: 2589 },
    { id: "SmolLM2-1.7B-Instruct", name: "SmolLM2 1.7B", family: "SmolLM", blurb: "Hugging Face’s mid-size model. Quick and capable.", tags: [], ctx: 4096, bytes: 966 * MB, f16: "SmolLM2-1.7B-Instruct-q4f16_1-MLC", f32: "SmolLM2-1.7B-Instruct-q4f32_1-MLC", vram16: 1774, vram32: 2692 },
    { id: "SmolLM2-360M-Instruct", name: "SmolLM2 360M", family: "SmolLM", blurb: "Tiny and quick. Short, simple answers.", tags: [], ctx: 4096, bytes: 207 * MB, f16: "SmolLM2-360M-Instruct-q4f16_1-MLC", f32: "SmolLM2-360M-Instruct-q4f32_1-MLC", vram16: 376, vram32: 580, recommendMobile: true },
    { id: "gemma-4-E2B-it", name: "Gemma 4 E2B", family: "Gemma", blurb: "Google’s newest small model. Efficient for its quality.", tags: ["multilingual"], ctx: 4096, bytes: 2831 * MB, f16: "gemma-4-E2B-it-q4f16_1-MLC", f32: "gemma-4-E2B-it-q4f32_1-MLC", vram16: 3387, vram32: 3863 },
    { id: "gemma-2-2b-it", name: "Gemma 2 2B", family: "Gemma", blurb: "Google’s model. Natural writing and good answers.", tags: [], ctx: 4096, bytes: 1493 * MB, f16: "gemma-2-2b-it-q4f16_1-MLC", f32: "gemma-2-2b-it-q4f32_1-MLC", vram16: 1895, vram32: 2509 },
    { id: "gemma-2-9b-it", name: "Gemma 2 9B", family: "Gemma", blurb: "Google’s large model. Excellent writing; needs a big GPU.", tags: [], ctx: 4096, bytes: 5222 * MB, f16: "gemma-2-9b-it-q4f16_1-MLC", f32: "gemma-2-9b-it-q4f32_1-MLC", vram16: 6422, vram32: 8383 },
    { id: "gemma-2-2b-jpn-it", name: "Gemma 2 2B Japanese", family: "Gemma", blurb: "Gemma 2 tuned for Japanese.", tags: ["multilingual"], ctx: 4096, bytes: 1493 * MB, f16: "gemma-2-2b-jpn-it-q4f16_1-MLC", f32: "gemma-2-2b-jpn-it-q4f32_1-MLC", vram16: 1895, vram32: 2509 },
    { id: "gemma3-1b-it", name: "Gemma 3 1B", family: "Gemma", blurb: "Google’s small model. Needs a GPU with 16-bit support.", tags: [], ctx: 4096, bytes: 602 * MB, f16: "gemma3-1b-it-q4f16_1-MLC", f32: null, vram16: 711, vram32: null },
    { id: "OLMo-2-1124-7B-Instruct", name: "OLMo 2 7B", family: "OLMo", blurb: "A fully open model from AI2. Needs a strong GPU.", tags: [], ctx: 4096, bytes: 4116 * MB, f16: "OLMo-2-1124-7B-Instruct-q4f16_1-MLC", f32: "OLMo-2-1124-7B-Instruct-q4f32_1-MLC", vram16: 6479, vram32: 9086 },
    { id: "OLMo-2-0425-1B-Instruct", name: "OLMo 2 1B", family: "OLMo", blurb: "A fully open small model from AI2.", tags: [], ctx: 4096, bytes: 845 * MB, f16: "OLMo-2-0425-1B-Instruct-q4f16_1-MLC", f32: "OLMo-2-0425-1B-Instruct-q4f32_1-MLC", vram16: 1777, vram32: 2454 },
    { id: "Qwen3-0.6B", name: "Qwen3 0.6B", family: "Qwen", blurb: "Alibaba’s smallest Qwen3. Quick, multilingual.", tags: ["multilingual"], ctx: 4096, bytes: 352 * MB, f16: "Qwen3-0.6B-q4f16_1-MLC", f32: "Qwen3-0.6B-q4f32_1-MLC", vram16: 1403, vram32: 1925, think: false },
    { id: "Qwen3-1.7B", name: "Qwen3 1.7B", family: "Qwen", blurb: "Strong for its size, multilingual.", tags: ["multilingual"], ctx: 4096, bytes: 984 * MB, f16: "Qwen3-1.7B-q4f16_1-MLC", f32: "Qwen3-1.7B-q4f32_1-MLC", vram16: 2037, vram32: 2635, think: false },
    { id: "Qwen3-4B", name: "Qwen3 4B", family: "Qwen", blurb: "A big step up in reasoning and writing.", tags: ["multilingual"], ctx: 4096, bytes: 2279 * MB, f16: "Qwen3-4B-q4f16_1-MLC", f32: "Qwen3-4B-q4f32_1-MLC", vram16: 3432, vram32: 4328, think: false },
    { id: "Qwen3-8B", name: "Qwen3 8B", family: "Qwen", blurb: "One of the strongest here. Needs a big GPU.", tags: ["multilingual"], ctx: 4096, bytes: 4624 * MB, f16: "Qwen3-8B-q4f16_1-MLC", f32: "Qwen3-8B-q4f32_1-MLC", vram16: 5696, vram32: 6853, think: false },
    { id: "Qwen3.5-0.8B", name: "Qwen3.5 0.8B", family: "Qwen", blurb: "The newest small Qwen. Quick, multilingual.", tags: ["multilingual"], ctx: 4096, bytes: 447 * MB, f16: "Qwen3.5-0.8B-q4f16_1-MLC", f32: "Qwen3.5-0.8B-q4f32_1-MLC", vram16: 1629, vram32: 1894 },
    { id: "Qwen3.5-2B", name: "Qwen3.5 2B", family: "Qwen", blurb: "The newest Qwen at a friendly size.", tags: ["multilingual"], ctx: 4096, bytes: 1083 * MB, f16: "Qwen3.5-2B-q4f16_1-MLC", f32: "Qwen3.5-2B-q4f32_1-MLC", vram16: 2245, vram32: 2592 },
    { id: "Qwen3.5-4B", name: "Qwen3.5 4B", family: "Qwen", blurb: "Newest Qwen. Strong reasoning and writing.", tags: ["multilingual"], ctx: 4096, bytes: 2390 * MB, f16: "Qwen3.5-4B-q4f16_1-MLC", f32: "Qwen3.5-4B-q4f32_1-MLC", vram16: 3868, vram32: 4680 },
    { id: "Qwen3.5-9B", name: "Qwen3.5 9B", family: "Qwen", blurb: "Newest Qwen at its largest here. Needs a big GPU.", tags: ["multilingual"], ctx: 4096, bytes: 5061 * MB, f16: "Qwen3.5-9B-q4f16_1-MLC", f32: "Qwen3.5-9B-q4f32_1-MLC", vram16: 6433, vram32: 7545 },
    { id: "Qwen2.5-0.5B-Instruct", name: "Qwen2.5 0.5B", family: "Qwen", blurb: "Stronger reasoning and instruction following. Multilingual.", tags: ["multilingual"], ctx: 4096, bytes: 290 * MB, f16: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-0.5B-Instruct-q4f32_1-MLC", vram16: 945, vram32: 1060 },
    { id: "Qwen2.5-1.5B-Instruct", name: "Qwen2.5 1.5B", family: "Qwen", blurb: "Strong instruction following for its size. Multilingual.", tags: ["multilingual"], ctx: 4096, bytes: 880 * MB, f16: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-1.5B-Instruct-q4f32_1-MLC", vram16: 1630, vram32: 1889 },
    { id: "Qwen2.5-3B-Instruct", name: "Qwen2.5 3B", family: "Qwen", blurb: "A solid all-rounder. Multilingual.", tags: ["multilingual"], ctx: 4096, bytes: 1748 * MB, f16: "Qwen2.5-3B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-3B-Instruct-q4f32_1-MLC", vram16: 2505, vram32: 2894 },
    { id: "Qwen2.5-7B-Instruct", name: "Qwen2.5 7B", family: "Qwen", blurb: "Very capable and multilingual. Needs a strong GPU.", tags: ["multilingual"], ctx: 4096, bytes: 4296 * MB, f16: "Qwen2.5-7B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-7B-Instruct-q4f32_1-MLC", vram16: 5107, vram32: 5900 },
    { id: "Qwen2.5-Coder-0.5B-Instruct", name: "Qwen2.5 Coder 0.5B", family: "Qwen", blurb: "Tiny coding assistant.", tags: ["code"], ctx: 4096, bytes: 290 * MB, f16: "Qwen2.5-Coder-0.5B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-Coder-0.5B-Instruct-q4f32_1-MLC", vram16: 945, vram32: 1060 },
    { id: "Qwen2.5-Coder-1.5B-Instruct", name: "Qwen2.5 Coder 1.5B", family: "Qwen", blurb: "Writes and explains code. A good size for a laptop.", tags: ["code"], ctx: 4096, bytes: 880 * MB, f16: "Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-Coder-1.5B-Instruct-q4f32_1-MLC", vram16: 1630, vram32: 1889 },
    { id: "Qwen2.5-Coder-3B-Instruct", name: "Qwen2.5 Coder 3B", family: "Qwen", blurb: "Better code, still light.", tags: ["code"], ctx: 4096, bytes: 1748 * MB, f16: "Qwen2.5-Coder-3B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-Coder-3B-Instruct-q4f32_1-MLC", vram16: 2505, vram32: 2894 },
    { id: "Qwen2.5-Coder-7B-Instruct", name: "Qwen2.5 Coder 7B", family: "Qwen", blurb: "The best coder here. Needs a strong GPU.", tags: ["code"], ctx: 4096, bytes: 4296 * MB, f16: "Qwen2.5-Coder-7B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-Coder-7B-Instruct-q4f32_1-MLC", vram16: 5107, vram32: 5900 },
    { id: "Qwen2.5-Math-1.5B-Instruct", name: "Qwen2.5 Math 1.5B", family: "Qwen", blurb: "Built for maths problems and step-by-step working.", tags: ["math"], ctx: 4096, bytes: 880 * MB, f16: "Qwen2.5-Math-1.5B-Instruct-q4f16_1-MLC", f32: "Qwen2.5-Math-1.5B-Instruct-q4f32_1-MLC", vram16: 1630, vram32: 1889 },
    { id: "stablelm-2-zephyr-1_6b", name: "StableLM 2 Zephyr 1.6B", family: "StableLM", blurb: "A chatty small model from Stability AI.", tags: [], ctx: 4096, bytes: 933 * MB, f16: "stablelm-2-zephyr-1_6b-q4f16_1-MLC", f32: "stablelm-2-zephyr-1_6b-q4f32_1-MLC", vram16: 2088, vram32: 2999 },
    { id: "TinyLlama-1.1B-Chat-v1.0", name: "TinyLlama 1.1B", family: "TinyLlama", blurb: "Very small and fast. Short context.", tags: [], ctx: 2048, bytes: 621 * MB, f16: "TinyLlama-1.1B-Chat-v1.0-q4f16_1-MLC", f32: "TinyLlama-1.1B-Chat-v1.0-q4f32_1-MLC", vram16: 697, vram32: 840 },
    { id: "Ministral-3-3B-Reasoning-2512", name: "Ministral 3 3B Reasoning", family: "Mistral", blurb: "Mistral’s small model that thinks before it answers.", tags: ["reasoning"], ctx: 4096, bytes: 1946 * MB, f16: "Ministral-3-3B-Reasoning-2512-q4f16_1-MLC", f32: "Ministral-3-3B-Reasoning-2512-q4f32_1-MLC", vram16: 2864, vram32: 3532 },
    { id: "Ministral-3-3B-Instruct-2512-BF16", name: "Ministral 3 3B", family: "Mistral", blurb: "Mistral’s small, efficient chat model.", tags: ["multilingual"], ctx: 4096, bytes: 1946 * MB, f16: "Ministral-3-3B-Instruct-2512-BF16-q4f16_1-MLC", f32: "Ministral-3-3B-Instruct-2512-BF16-q4f32_1-MLC", vram16: 2864, vram32: 3532 },
    { id: "MiniCPM5-2B", name: "MiniCPM5 2B", family: "MiniCPM", blurb: "A compact model that punches above its weight.", tags: [], ctx: 4096, bytes: 1426 * MB, f16: "MiniCPM5-2B-q4f16_1-MLC", f32: "MiniCPM5-2B-q4f32_1-MLC", vram16: 1586, vram32: 1941 },
    { id: "LFM2.5-1.2B-Instruct", name: "LFM2.5 1.2B", family: "LFM", blurb: "Liquid AI’s fast, memory-light model.", tags: [], ctx: 4096, bytes: 663 * MB, f16: "LFM2.5-1.2B-Instruct-q4f16_1-MLC", f32: "LFM2.5-1.2B-Instruct-q4f32_1-MLC", vram16: 1001, vram32: 1172 },
    { id: "LFM2.5-350M", name: "LFM2.5 350M", family: "LFM", blurb: "Liquid AI’s tiny, very fast model.", tags: [], ctx: 4096, bytes: 204 * MB, f16: "LFM2.5-350M-q4f16_1-MLC", f32: "LFM2.5-350M-q4f32_1-MLC", vram16: 532, vram32: 632 }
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
  /** How much of each model's download is already on the device ({ id: 0..1 }), so an interrupted one can say "Resume 62%". */
  var WLP = "gnano:wl-partial";
  M.wlPartial = function () { try { return JSON.parse(localStorage.getItem(WLP) || "{}") || {}; } catch (e) { return {}; } };
  M.wlSetPartial = function (id, f) { try { var r = M.wlPartial(); if (f > 0.01) r[id] = Math.min(0.99, f); else delete r[id]; localStorage.setItem(WLP, JSON.stringify(r)); } catch (e) {} };
  M.wlIsCached = async function (id) { return !!(await M.wlCached())[id]; };
  M.wlRemove = async function (id) {
    var m = M.wlById(id), n = 0, r = wlRecs(); delete r[id]; wlSetRecs(r); M.wlSetPartial(id, 0); if (!m || !window.caches) return 0;
    var pre = [m.f16, m.f32].filter(Boolean).map(wlPrefix);
    for (var cn of [WL.MODEL_CACHE, WL.CONFIG_CACHE]) {
      try { var c = await caches.open(cn), keys = await c.keys(); await Promise.all(keys.map(function (rq) { if (pre.some(function (p) { return rq.url.indexOf(p) === 0; })) { n++; return c.delete(rq); } })); } catch (e) {}
    }
    return n;
  };
  /** Phones keep only one chat model cached at a time: a second one just sits there risking the memory budget above was
      built to avoid. Called right after a model finishes downloading; removes every other cached chat model, in whichever
      runtime it lives. Image/voice add-on models (vlm/asr) are untouched — they're small and not what's being swapped. */
  M.evictOtherModels = async function (keepId, keepIsWl) {
    if (!M.device.mobile) return;
    var hf = await M.cached();
    for (var id in hf) { if (keepIsWl || id !== keepId) { var m = M.byId(id); if (m && m.kind === "llm") await M.remove(id); } }
    var wl = await M.wlCached();
    for (var wid in wl) { if (!keepIsWl || wid !== keepId) await M.wlRemove(wid); }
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
