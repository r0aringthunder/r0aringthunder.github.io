/* Resumable downloads for model files, shared by the Transformers.js worker and the WebLLM worker.

   A model file can be hundreds of megabytes, and a connection that long-lived does get dropped (Wi‑Fi, VPNs, CDN limits). The browser's own fetch then
   throws everything away and starts again from zero, which on a bad connection means never finishing. Here a drop only costs the seconds it takes to
   reconnect: the request is repeated with `Range: bytes=<where we got to>-` and the stream carries on from that exact byte. Memory stays flat because
   the bytes go straight from the network into the Cache API as they arrive.

   fetchInto(cache, url, expected, onBytes, note) → true when the file is in `cache`, false if the server says 404.
     expected  the size in bytes if known (0 if not): checked when the file is complete
     onBytes   called with the size of every chunk as it arrives (never negative here)
     note      called with a short human-readable status when something needs saying ("Connection hiccup — …") */
const TRIES = 8, STALL_MS = 30000;
const wait = ms => new Promise(r => setTimeout(r, ms));
async function untilOnline(note) { const t0 = Date.now(); while (self.navigator.onLine === false && Date.now() - t0 < 10 * 60000) { note("Offline — waiting for the connection to come back…"); await wait(1500); } }
const fatal = e => e && (e.restart || (e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408));

function resumable(url, expected, onBytes, note) {
  let pos = 0, size = expected || 0, reader = null, ctl = null, stall = 0, attempt = 0, encoded = false;
  const kick = () => { clearTimeout(stall); stall = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, STALL_MS); };
  async function open() {
    ctl = new AbortController(); kick();
    const res = await fetch(url, { headers: { Range: "bytes=" + pos + "-" }, signal: ctl.signal });
    if (res.status !== 200 && res.status !== 206) { const e = new Error("HTTP " + res.status + " for " + url.split("/").pop()); e.status = res.status; e.retryAfter = +res.headers.get("retry-after") || 0; throw e; }
    // Text files (JSON configs, tokenizers) may be compressed in transit, and the browser hides the Content-Encoding header on cross-origin responses, so neither the
    // content type nor the size can be trusted for them: byte offsets and sizes could describe compressed bytes we never see. Only weight files are binary and arrive
    // as-is, so only those are resumed and size-checked; anything else is simply restarted if it fails.
    encoded = !/\.(bin|onnx|onnx_data(_\d+)?|safetensors)$/i.test(new URL(url).pathname);
    if (encoded) { size = 0; if (pos > 0) { const e = new Error("this file is compressed in transit and can’t be resumed"); e.restart = true; throw e; } }
    else if (res.status === 206) { const m = /\/(\d+)\s*$/.exec(res.headers.get("content-range") || ""); if (m && !size) size = +m[1]; }
    else {   // 200: the server ignored Range — fine for the first request, impossible to resume after that
      if (pos > 0) { const e = new Error("the server can’t resume this download"); e.restart = true; throw e; }
      if (!size) size = +res.headers.get("content-length") || 0;
    }
    reader = res.body.getReader();
  }
  const drop = () => { clearTimeout(stall); try { ctl && ctl.abort(); } catch (e) {} reader = null; };
  const backoff = err => err && err.retryAfter ? err.retryAfter * 1000 : Math.min(15000, 800 * 2 ** (attempt - 1)) + Math.random() * 500;
  /** (Re)connects, retrying with backoff; throws only when out of tries or the server says no.
      Single-flight: a ReadableStream starts pulling as soon as it exists, so the first read and prime() can ask at the same moment — two live connections
      would overwrite each other's reader and splice bytes from both into the file. */
  let opening = null;
  function ensureOpen() { return opening || (opening = openLoop().finally(() => { opening = null; })); }
  async function openLoop() {
    for (;;) {
      try { await untilOnline(note); await open(); return; }
      catch (err) {
        drop(); if (fatal(err) || ++attempt >= TRIES) throw err;
        note("Connection hiccup — " + (pos ? "continuing from " + Math.round(pos / 1e6) + " MB" : "retrying") + " (" + attempt + " of " + (TRIES - 1) + ")…"); await wait(backoff(err));
      }
    }
  }
  const stream = new ReadableStream({
    async pull(c) {
      for (;;) {
        try {
          if (!reader) await ensureOpen();
          kick(); const { done, value } = await reader.read(); clearTimeout(stall);
          if (done) { if (size && pos < size) throw new Error("the connection closed early (" + pos + " of " + size + " bytes)"); c.close(); return; }
          pos += value.byteLength; onBytes(value.byteLength); attempt = 0; c.enqueue(value); return;
        } catch (err) {
          drop(); if (fatal(err) || ++attempt >= TRIES) { c.error(err); return; }
          note("Connection hiccup — continuing from " + Math.round(pos / 1e6) + " MB (" + attempt + " of " + (TRIES - 1) + ")…"); await wait(backoff(err));
        }
      }
    },
    cancel() { drop(); }
  }, { highWaterMark: 0 });   // read only when the cache asks, never ahead of it
  return { stream, prime: ensureOpen, got: () => pos, size: () => size };
}

/** One attempt at a whole file. */
async function once(cache, url, expected, onBytes, note) {
  let counted = 0; const r = resumable(url, expected, n => { counted += n; onBytes(n); }, note);
  try {
    await r.prime();   // connect first, so the size is known and a missing file (404) is reported before anything is stored
    const headers = { "content-type": "application/octet-stream" }; if (r.size()) headers["content-length"] = String(r.size());
    await cache.put(new Request(url), new Response(r.stream, { status: 200, headers }));
  } catch (err) {
    if (counted) onBytes(-counted);   // what a failed file fetched doesn't count
    try { await cache.delete(new Request(url)); } catch (e) {}
    if (err && err.status === 404) return false;
    throw err;
  }
  const want = expected || r.size();
  if (want && r.got() !== want) { onBytes(-counted); try { await cache.delete(new Request(url)); } catch (e) {} const e = new Error("incomplete download of " + url.split("/").pop() + " (" + r.got() + " of " + want + " bytes)"); e.restart = true; throw e; }
  return true;
}

/** The file is in the cache when this resolves true (false: the server has no such file). A file that can't be resumed is started over, up to 3 times. */
export async function fetchInto(cache, url, expected, onBytes, note) {
  for (let attempt = 1; ; attempt++) {
    try { return await once(cache, url, expected, onBytes, note); }
    catch (err) { if (!(err && err.restart) || attempt >= 3) throw err; note("Starting " + url.split("/").pop() + " over (" + attempt + " of 2)…"); await wait(800 * attempt); }
  }
}
