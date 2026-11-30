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

async function load(m) {
  const { MLCEngine, prebuiltAppConfig } = await lib();
  if (!navigator.gpu) { const e = new Error("This browser has no WebGPU, which WebLLM needs."); e.name = "NotSupportedError"; throw e; }
  const rec = prebuiltAppConfig.model_list.find(r => r.model_id === m.model);
  if (!rec) { const e = new Error("WebLLM has no model called " + m.model + "."); e.name = "NotSupportedError"; throw e; }
  if (engine && loaded === m.model) return post(m.id, "ready", { ctx: ctxOf(rec) });
  await free();
  let last = 0, best = 0;
  engine = new MLCEngine({
    initProgressCallback: r => {   // throttled to a few updates a second, and never goes backwards
      const now = Date.now(); best = Math.max(best, Math.min(1, r.progress || 0)); if (now - last < 150 && best < 1) return; last = now;
      post(m.id, "progress", { loaded: best, text: r.text || "" });
    }
  });
  await engine.reload(m.model);
  loaded = m.model; post(m.id, "progress", { loaded: 1, text: "" });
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
