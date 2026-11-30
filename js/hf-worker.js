/* The Transformers.js worker. Everything heavy happens here, off the page's main thread.

   Messages in  (all carry an `id`):  load · generate · vlm · count · transcribe · unload · interrupt
   Messages out (same `id`):          progress · token · done · result · ready · error

   Operations run one at a time (a queue), except `interrupt`, which stops the generation in progress. */
import * as TF from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

TF.env.allowLocalModels = false;
TF.env.useBrowserCache = true;        // weights are cached by the browser after the first download

var S = { llm: null, llmKey: "", asr: null, asrKey: "", vlmProc: null, vlm: null, vlmKey: "" }, cur = null, queue = Promise.resolve();
function post(id, type, data) { self.postMessage(Object.assign({ id: id, type: type }, data || {})); }

self.onmessage = function (e) {
  var m = e.data;
  if (m.type === "interrupt") { if (cur && cur.stop && cur.stop.interrupt) cur.stop.interrupt(); if (cur) cur.aborted = true; return; }
  queue = queue.then(function () { return handle(m); }).catch(function (err) { post(m.id, "error", { name: err && err.name, message: String((err && err.message) || err) }); });
};

/** Folds the per-file download events into one overall 0..1 figure. Throttled (a few updates a second) and never goes backwards:
    the library fires an event per network chunk, and flooding the page with them is what makes phones stall. */
function progressor(id, floor) {
  var files = {}, last = 0, best = 0;
  function emit(loaded, bytes, total, file, force, note) {
    var now = Date.now(); loaded = Math.min(1, Math.max(best, loaded || 0)); best = loaded;
    if (!force && now - last < 150) return; last = now; post(id, "progress", { loaded: loaded, bytes: bytes, total: total, file: file, note: note || "" });
  }
  var fn = function (p) {
    if (!p) return;
    if (p.status === "progress_total" && typeof p.progress === "number") return emit(p.progress / 100, p.loaded, p.total);
    if (p.status === "progress" && p.file) {
      files[p.file] = { l: p.loaded || 0, t: p.total || 0 };
      var l = 0, t = 0; for (var k in files) { l += files[k].l; t += files[k].t; }
      emit(t ? l / t : 0, l, t, p.file);
    }
  };
  fn.report = emit; return fn;
}

/* Downloads the big weight file straight into the browser cache as a stream, so it never sits in memory while downloading
   (the library buffers the whole file, then copies it to cache: about twice the model size at peak). The library then finds it cached. */
var SUF = { fp32: "", fp16: "_fp16", q8: "_quantized", int8: "_int8", uint8: "_uint8", q4: "_q4", q4f16: "_q4f16", bnb4: "_bnb4" };
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
/** One file into the cache with retries (backoff, a stall watchdog, a pause while offline, a size check). Resolves false if the file doesn't exist (404). */
async function fetchInto(cache, url, hint, onBytes, note) {
  for (var attempt = 1; ; attempt++) {
    var ctl = new AbortController(), stall = 0, got = 0, kick = function () { clearTimeout(stall); stall = setTimeout(function () { ctl.abort(); }, 30000); };
    try {
      for (var t0 = Date.now(); self.navigator.onLine === false && Date.now() - t0 < 600000;) { note("Offline — waiting for the connection to come back…"); await wait(1500); }
      kick(); var res = await fetch(url, { signal: ctl.signal });
      if (res.status === 404) { clearTimeout(stall); return false; }
      if (!res.ok) { var e = new Error("HTTP " + res.status); e.status = res.status; e.retryAfter = +res.headers.get("retry-after") || 0; throw e; }
      var total = +res.headers.get("content-length") || +res.headers.get("x-linked-size") || 0;
      var counter = new TransformStream({ transform: function (chunk, ctlr) { got += chunk.byteLength; onBytes(chunk.byteLength); kick(); ctlr.enqueue(chunk); } });
      var headers = new Headers({ "content-type": res.headers.get("content-type") || "application/octet-stream" }); if (total) headers.set("content-length", String(total));
      await cache.put(url, new Response(res.body.pipeThrough(counter), { status: 200, headers: headers })); clearTimeout(stall);
      if (total && got !== total) { await cache.delete(url); throw new Error("incomplete download (" + got + " of " + total + " bytes)"); }
      return true;
    } catch (err) {
      clearTimeout(stall); onBytes(-got);
      if (attempt >= 8 || (err.status >= 400 && err.status < 500 && err.status !== 429 && err.status !== 408)) throw err;
      note("Connection hiccup — retrying (" + attempt + " of 7)…"); await wait(err.retryAfter ? err.retryAfter * 1000 : Math.min(20000, 1000 * Math.pow(2, attempt - 1)) + Math.random() * 600);
    }
  }
}
/* Downloads the big weight files straight into the browser cache as a stream, so they never sit in memory while downloading
   (the library buffers the whole file, then copies it to cache: about twice the model size at peak). The library then finds them cached.
   Models over ~2 GB keep their weights in separate "_data" files; those are fetched too, each with retries, so one dropped connection doesn't cost the whole download. */
async function prefetch(m, report) {
  if (!self.caches || SUF[m.dtype] === undefined) return;
  var base = "https://huggingface.co/" + m.model + "/resolve/main/onnx/model" + SUF[m.dtype] + ".onnx", cache = await caches.open("transformers-cache");
  var names = [base]; for (var i = 0; i <= 12; i++) names.push(base + "_data" + (i ? "_" + i : ""));
  var done = 0, total = m.size || 0, note = "", noteFn = function (t) { note = t; report(Math.min(0.97, total ? done / total : 0), done, total, "model", true, t); };
  for (var k = 0; k < names.length; k++) {
    if (await cache.match(names[k])) continue;
    var ok;
    try { ok = await fetchInto(cache, names[k], 0, function (n) { done += n; if (total) report(Math.min(0.97, done / total), done, total, "model", false, ""); }, noteFn); } catch (e) { if (k === 0) throw e; ok = false; }
    if (k === 0 && !ok) return;   // not there: let the library report it properly
    if (k > 0 && !ok) break;      // the numbered data files stop at the first missing one
  }
}

async function handle(m) {
  if (m.type === "load") return load(m);
  if (m.type === "generate") return generate(m);
  if (m.type === "vlm") return vlm(m);
  if (m.type === "count") return count(m);
  if (m.type === "transcribe") return transcribe(m);
  if (m.type === "unload") { if (m.kind === "llm") { await freeLLM(); } if (m.kind === "asr") { S.asr = null; S.asrKey = ""; } if (m.kind === "vlm") { S.vlm = null; S.vlmProc = null; S.vlmKey = ""; } return post(m.id, "done", {}); }
}

/** Lean runtime settings: less graph optimisation work and no memory pools. Loads faster and peaks lower, at no cost to the answers. */
var LEAN = { graphOptimizationLevel: "basic", enableCpuMemArena: false, enableMemPattern: false };
async function freeLLM() { try { if (S.llm && S.llm.dispose) await S.llm.dispose(); } catch (e) {} S.llm = null; S.llmKey = ""; }

async function load(m) {
  var key = m.kind + "|" + m.model + "|" + m.device + "|" + m.dtype, pg = progressor(m.id), opts = { dtype: m.dtype, device: m.device, progress_callback: pg, session_options: LEAN };
  if (m.kind === "llm") {
    if (S.llmKey !== key) { await freeLLM(); await prefetch(m, pg.report); S.llm = await TF.pipeline("text-generation", m.model, opts); S.llmKey = key; }
  } else if (m.kind === "asr") {
    if (S.asrKey !== key) { S.asr = null; S.asr = await TF.pipeline("automatic-speech-recognition", m.model, opts); S.asrKey = key; }
  } else if (m.kind === "vlm") {
    if (S.vlmKey !== key) {
      S.vlm = null; S.vlmProc = await TF.AutoProcessor.from_pretrained(m.model, { progress_callback: pg });
      S.vlm = await TF.AutoModelForVision2Seq.from_pretrained(m.model, { dtype: m.dtype, device: m.device, progress_callback: pg, session_options: LEAN }); S.vlmKey = key;
    }
  }
  pg.report(1, 0, 0, "", true);
  post(m.id, "ready", { device: m.device, dtype: m.dtype });
}

function tokenCount(tok, text) {
  var enc = tok(text, { add_special_tokens: false }), t = enc.input_ids;
  return t.dims ? t.dims[t.dims.length - 1] : t.length;
}
async function count(m) {
  if (!S.llm) throw new Error("No chat model is loaded.");
  var tok = S.llm.tokenizer, text = tok.apply_chat_template(m.messages, m.noThink && m.generation ? { tokenize: false, add_generation_prompt: true, enable_thinking: false } : { tokenize: false, add_generation_prompt: !!m.generation });
  post(m.id, "done", { n: tokenCount(tok, text) });
}

function sampling(p) {
  p = p || {}; var o = { max_new_tokens: p.max_new_tokens || 512, do_sample: !!p.do_sample };
  if (o.do_sample) { o.temperature = p.temperature || 0.7; if (p.top_p) o.top_p = p.top_p; if (p.top_k) o.top_k = p.top_k; }
  if (p.repetition_penalty) o.repetition_penalty = p.repetition_penalty;
  return o;
}

async function generate(m) {
  if (!S.llm) throw new Error("No chat model is loaded.");
  var tok = S.llm.tokenizer, text = "", Stop = TF.InterruptableStoppingCriteria, stop = Stop ? new Stop() : null; cur = { stop: stop, aborted: false };
  // With a prefill the prompt is rendered to text and the prefill appended, so the model continues from it.
  // `noThink` (Qwen3 and friends): render the prompt ourselves so the template can be told not to open a thinking block.
  var input = m.prefill != null || m.noThink ? tok.apply_chat_template(m.messages, m.noThink ? { tokenize: false, add_generation_prompt: true, enable_thinking: false } : { tokenize: false, add_generation_prompt: true }) + (m.prefill || "") : m.messages;
  var streamer = new TF.TextStreamer(tok, { skip_prompt: true, skip_special_tokens: true, callback_function: function (t) { if (cur && cur.aborted) return; text += t; post(m.id, "token", { text: t }); } });
  try {
    var opts = sampling(m.params); opts.streamer = streamer; if (stop) opts.stopping_criteria = stop;
    await S.llm(input, opts);
  } finally { var aborted = cur && cur.aborted; cur = null; post(m.id, "done", { text: text, aborted: !!aborted }); }
}

async function vlm(m) {
  if (!S.vlm) throw new Error("No vision model is loaded.");
  var image = await TF.RawImage.fromBlob(m.image), text = "", P = S.vlmProc; cur = { aborted: false, stop: null };
  var content = [{ type: "image" }, { type: "text", text: m.prompt }];
  var prompt = P.apply_chat_template([{ role: "user", content: content }], { add_generation_prompt: true });
  var inputs = await P(prompt, [image], { do_image_splitting: false });
  var streamer = new TF.TextStreamer(P.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: function (t) { if (cur && cur.aborted) return; text += t; post(m.id, "token", { text: t }); } });
  try { var o = sampling(m.params); await S.vlm.generate(Object.assign({}, inputs, { max_new_tokens: o.max_new_tokens, do_sample: false, streamer: streamer })); }
  finally { var aborted = cur && cur.aborted; cur = null; post(m.id, "done", { text: text, aborted: !!aborted }); }
}

async function transcribe(m) {
  if (!S.asr) throw new Error("No speech model is loaded.");
  var out = await S.asr(m.audio, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: false });
  post(m.id, "done", { text: String(out && out.text || "").trim() });
}
