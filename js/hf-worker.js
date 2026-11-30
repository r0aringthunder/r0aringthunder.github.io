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

/** Folds the per-file download events into one overall 0..1 figure. */
function progressor(id) {
  var files = {};
  return function (p) {
    if (!p) return;
    if (p.status === "progress_total" && typeof p.progress === "number") return post(id, "progress", { loaded: p.progress / 100, bytes: p.loaded, total: p.total });
    if (p.status === "progress" && p.file) {
      files[p.file] = { l: p.loaded || 0, t: p.total || 0 };
      var l = 0, t = 0; for (var k in files) { l += files[k].l; t += files[k].t; }
      post(id, "progress", { loaded: t ? l / t : 0, bytes: l, total: t, file: p.file });
    } else if (p.status === "ready" || p.status === "done") post(id, "progress", { status: p.status, file: p.file });
  };
}

async function handle(m) {
  if (m.type === "load") return load(m);
  if (m.type === "generate") return generate(m);
  if (m.type === "vlm") return vlm(m);
  if (m.type === "count") return count(m);
  if (m.type === "transcribe") return transcribe(m);
  if (m.type === "unload") { if (m.kind === "llm") { S.llm = null; S.llmKey = ""; } if (m.kind === "asr") { S.asr = null; S.asrKey = ""; } if (m.kind === "vlm") { S.vlm = null; S.vlmProc = null; S.vlmKey = ""; } return post(m.id, "done", {}); }
}

async function load(m) {
  var key = m.kind + "|" + m.model + "|" + m.device + "|" + m.dtype, opts = { dtype: m.dtype, device: m.device, progress_callback: progressor(m.id) };
  if (m.kind === "llm") {
    if (S.llmKey !== key) { S.llm = null; S.llm = await TF.pipeline("text-generation", m.model, opts); S.llmKey = key; }
  } else if (m.kind === "asr") {
    if (S.asrKey !== key) { S.asr = null; S.asr = await TF.pipeline("automatic-speech-recognition", m.model, opts); S.asrKey = key; }
  } else if (m.kind === "vlm") {
    if (S.vlmKey !== key) {
      S.vlm = null; S.vlmProc = await TF.AutoProcessor.from_pretrained(m.model, { progress_callback: opts.progress_callback });
      S.vlm = await TF.AutoModelForVision2Seq.from_pretrained(m.model, { dtype: m.dtype, device: m.device, progress_callback: opts.progress_callback }); S.vlmKey = key;
    }
  }
  post(m.id, "ready", { device: m.device, dtype: m.dtype });
}

function tokenCount(tok, text) {
  var enc = tok(text, { add_special_tokens: false }), t = enc.input_ids;
  return t.dims ? t.dims[t.dims.length - 1] : t.length;
}
async function count(m) {
  if (!S.llm) throw new Error("No chat model is loaded.");
  var tok = S.llm.tokenizer, text = tok.apply_chat_template(m.messages, { tokenize: false, add_generation_prompt: !!m.generation });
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
  var input = m.prefill != null ? tok.apply_chat_template(m.messages, { tokenize: false, add_generation_prompt: true }) + m.prefill : m.messages;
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
