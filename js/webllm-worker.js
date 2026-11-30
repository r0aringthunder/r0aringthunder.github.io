/* The WebLLM worker. The model runs on the GPU (WebGPU); everything heavy happens here, off the page's main thread.

   Messages in  (all carry an `id`):  load · generate · unload · interrupt
   Messages out (same `id`):          progress · token · done · ready · error

   Operations run one at a time (a queue), except `interrupt`, which stops the generation in progress.
   The runtime is loaded from the CDN only when this worker is first asked for a model, so visitors who never choose WebLLM never fetch it. */
const LIB = "https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm";   // pinned; keep in step with HFModels.WL.LIB

let WL = null, engine = null, loaded = "", cur = null, queue = Promise.resolve(), pg = null;
const post = (id, type, data) => self.postMessage(Object.assign({ id, type }, data || {}));

self.onmessage = e => {
  const m = e.data;
  if (m.type === "interrupt") { if (cur) cur.aborted = true; try { engine && engine.interruptGenerate(); } catch (x) {} return; }
  queue = queue.then(() => handle(m)).catch(err => post(m.id, "error", { name: err && err.name, message: String((err && err.message) || err) }));
};

async function lib() { if (!WL) WL = await import(LIB); return WL; }

async function handle(m) {
  if (m.type === "load") return load(m);
  if (m.type === "generate") return generate(m);
  if (m.type === "unload") { await free(); return post(m.id, "done", {}); }
}

async function free() { try { if (engine) await engine.unload(); } catch (e) {} engine = null; loaded = ""; }

/* ---------- downloading, done properly ----------
   WebLLM's own downloader runs 4 loops of Cache.add() with no retry: one dropped connection on any of a big model's ~100 files aborts the whole thing, and
   it reports progress twice (download 0→100%, then "loading from cache" 0→100%). So the files are fetched here instead — a few at a time, each retried with
   backoff, with a stall watchdog, a size check and a pause while offline — straight into the same Cache API stores WebLLM reads from. Files that are
   already there are skipped, so an interrupted download resumes where it stopped. WebLLM then finds everything cached and only loads it onto the GPU. */
const wait = ms => new Promise(r => setTimeout(r, ms));
const TRIES = 8, STALL_MS = 30000;
async function untilOnline(note) { const t0 = Date.now(); while (self.navigator.onLine === false && Date.now() - t0 < 10 * 60000) { note("Offline — waiting for the connection to come back…"); await wait(1500); } }

/** One file into a cache. `onBytes(n)` is told about every chunk (and, on a failed attempt, the negative of what that attempt had counted). */
async function fetchInto(cache, url, expected, onBytes, note) {
  for (let attempt = 1; ; attempt++) {
    const ctl = new AbortController(); let stall = 0, got = 0; const kick = () => { clearTimeout(stall); stall = setTimeout(() => ctl.abort(), STALL_MS); };
    try {
      await untilOnline(note); kick();
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) { const e = new Error("HTTP " + res.status + " for " + url.split("/").pop()); e.status = res.status; e.retryAfter = +res.headers.get("retry-after") || 0; throw e; }
      const counter = new TransformStream({ transform(chunk, c) { got += chunk.byteLength; onBytes(chunk.byteLength); kick(); c.enqueue(chunk); } });
      await cache.put(new Request(url), new Response(res.body.pipeThrough(counter), { status: 200, headers: { "content-type": res.headers.get("content-type") || "application/octet-stream" } }));
      clearTimeout(stall);
      if (expected && got !== expected) { await cache.delete(new Request(url)); throw new Error("incomplete download of " + url.split("/").pop() + " (" + got + " of " + expected + " bytes)"); }
      return;
    } catch (err) {
      clearTimeout(stall); onBytes(-got);   // what a failed attempt fetched doesn't count
      const fatal = err.status >= 400 && err.status < 500 && err.status !== 429 && err.status !== 408;
      if (attempt >= TRIES || fatal) throw err;
      const back = err.retryAfter ? err.retryAfter * 1000 : Math.min(20000, 1000 * 2 ** (attempt - 1)) + Math.random() * 600;
      note("Connection hiccup — retrying (" + attempt + " of " + (TRIES - 1) + ")…"); await wait(back);
    }
  }
}

/** Makes sure every file the model needs is in the caches. Resolves true if anything had to be downloaded. */
async function prefetch(rec, report) {
  if (!self.caches || rec.model_manifest) return false;
  let base = rec.model + (rec.model.endsWith("/") ? "" : "/"); if (!/.+\/resolve\/.+\//.test(base)) base += "resolve/main/"; base = new URL(base).href;
  let note = "", done = 0, total = 0, last = 0;
  const say = (force) => { const now = Date.now(); if (!force && now - last < 150) return; last = now; report({ loaded: total ? Math.min(0.9, (done / total) * 0.9) : 0, bytes: Math.max(0, done), total, phase: "download", note }); };
  const noteFn = t => { note = t; say(true); };
  const [cfgC, modC, wasmC] = await Promise.all(["webllm/config", "webllm/model", "webllm/wasm"].map(n => caches.open(n)));
  const json = async (cache, url) => { let r = await cache.match(url); if (!r) { await fetchInto(cache, url, 0, () => {}, noteFn); r = await cache.match(url); } return r.json(); };
  const cfg = await json(cfgC, base + "mlc-chat-config.json"), tc = await json(modC, base + "tensor-cache.json");
  const jobs = [];
  const want = async (cache, url, size) => { if (!(await cache.match(url))) jobs.push({ cache, url, size }); };
  await want(modC, base + ((cfg.tokenizer_files || []).includes("tokenizer.json") ? "tokenizer.json" : "tokenizer.model"), 0);
  if (/^https?:/.test(rec.model_lib || "") && !/localhost/.test(rec.model_lib)) await want(wasmC, rec.model_lib, 0);
  const seen = new Set(); for (const sh of tc.records) { if (seen.has(sh.dataPath)) continue; seen.add(sh.dataPath); await want(modC, new URL(sh.dataPath, base).href, sh.nbytes); }
  if (!jobs.length) return false;
  total = jobs.reduce((a, j) => a + (j.size || 4e6), 0); say(true);
  const queue = jobs.slice().sort((a, b) => b.size - a.size);   // big files first, so the stragglers at the end are small
  const worker = async () => { for (let j; (j = queue.shift());) { const mine = j.size || 4e6; let counted = 0; await fetchInto(j.cache, j.url, j.size, n => { counted += n; done += n; say(false); }, noteFn); done += mine - counted; counted = mine; note = ""; say(false); } };
  await Promise.all([worker(), worker(), worker()]);   // three at a time: kinder to the connection than four, and plenty to fill it
  note = ""; say(true); return true;
}

async function load(m) {
  const { MLCEngine, prebuiltAppConfig } = await lib();
  if (!navigator.gpu) { const e = new Error("This browser has no WebGPU, which WebLLM needs."); e.name = "NotSupportedError"; throw e; }
  const rec = prebuiltAppConfig.model_list.find(r => r.model_id === m.model);
  if (!rec) { const e = new Error("WebLLM has no model called " + m.model + "."); e.name = "NotSupportedError"; throw e; }
  if (engine && loaded === m.model) return post(m.id, "ready", { ctx: ctxOf(rec) });
  await free();
  const downloaded = await prefetch(rec, p => post(m.id, "progress", p));
  let last = 0, best = 0;
  const lo = downloaded ? 0.9 : 0;   // one timeline: the download fills 0–90%, loading onto the GPU the rest
  engine = new MLCEngine({
    initProgressCallback: r => {   // throttled to a few updates a second, and never goes backwards
      const now = Date.now(); best = Math.max(best, Math.min(1, r.progress || 0)); if (now - last < 150 && best < 1) return; last = now;
      post(m.id, "progress", { loaded: lo + (1 - lo) * best, phase: "load", text: r.text || "" });
    }
  });
  await engine.reload(m.model);
  loaded = m.model; post(m.id, "progress", { loaded: 1, phase: "load" });
  post(m.id, "ready", { ctx: ctxOf(rec) });
}
const ctxOf = rec => (rec.overrides && rec.overrides.context_window_size) || 4096;

async function generate(m) {
  if (!engine) throw new Error("No WebLLM model is loaded.");
  const p = m.params || {};
  const req = { messages: m.messages, stream: true, stream_options: { include_usage: true }, temperature: p.temperature != null ? p.temperature : 0.7, top_p: p.top_p || 0.95, max_tokens: p.max_tokens || 512 };
  if (p.repetition_penalty) req.repetition_penalty = p.repetition_penalty;
  if (m.think === false) req.extra_body = { enable_thinking: false };   // Qwen3: skip the thinking block instead of generating and hiding it
  if (m.schema) req.response_format = { type: "json_object", schema: m.schema };   // constrained decoding, so the reply always parses
  cur = { aborted: false }; let text = "", usage = null, finish = "";
  const run = async r => {
    const it = await engine.chat.completions.create(r);
    for await (const c of it) {
      if (c.usage) usage = c.usage;
      const ch = c.choices && c.choices[0]; if (!ch) continue;
      if (ch.finish_reason) finish = ch.finish_reason;
      const d = ch.delta && ch.delta.content; if (d && !cur.aborted) { text += d; post(m.id, "token", { text: d }); }
    }
  };
  try {
    try { await run(req); }
    catch (err) {
      // A schema the grammar compiler can't handle shouldn't lose the reply: ask again without constraining the decoder (the page validates and retries on its own).
      if (!m.schema || cur.aborted || text) throw err;
      delete req.response_format; await run(req);
    }
  } catch (err) { cur = null; try { await engine.resetChat(); } catch (e) {} throw err; }   // reported as an error, not as an empty reply
  const aborted = cur.aborted; cur = null; try { await engine.resetChat(); } catch (e) {}
  post(m.id, "done", { text, aborted, usage, finish });
}
