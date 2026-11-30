/* Service worker: makes /ai installable and fully usable offline.

   What it keeps, and how:
   - the app itself (page, styles, scripts, icons): precached when installed, then network-first with a short timeout, so an update
     shows up as soon as there is a connection and a dead connection never blocks the app. Offline, the saved copy is served.
   - the few things the page loads from CDNs (the icon font, the text fonts, and the Transformers.js runtime that runs open models):
     cache-first, filled the first time they are used, so they are there when there is no network.
   - NOT touched: model weights (Hugging Face) live in the browser's own "transformers-cache" (Transformers.js) or "webllm/…" (WebLLM) caches and are never read or copied here;
     analytics and everything else cross-origin goes straight to the network.

   Chat history is stored on the device and Chrome's own Gemini Nano model is part of the browser, so with this worker the whole
   thing runs with no connection at all. Open models need to have been downloaded once (they are kept; see js/hf-models.js). */
const SHELL = "wdm-shell-v3", VENDOR = "wdm-vendor-v1";
const APP = ["/ai", "/manifest.webmanifest", "/assets/favicon.ico", "/assets/pwa/icon-192.png", "/assets/pwa/icon-512.png", "/assets/pwa/apple-touch-icon.png",
  "/css/site.css", "/css/nano.css", "/css/gemini.css", "/css/tools.css",
  "/js/site.js", "/js/gallery.js", "/js/gemini-md.js", "/js/hf-models.js", "/js/hf-worker.js", "/js/webllm-worker.js", "/js/model-fetch.js", "/js/nano-engine.js", "/js/nano.js", "/js/gemini-store.js", "/js/nano-media.js",
  "/js/nano-tools.js", "/js/nano-tool-ui.js", "/js/nano-tools-extra.js", "/js/nano-tool-ui-extra.js", "/js/nano-dungeon.js", "/js/gemini.js"];
/* Small and always needed. The model runtime is bigger and only matters for open models, so it is fetched on request (see "precache"). */
const FONTS = ["https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/font/bootstrap-icons.min.css", "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600;700&display=swap"];
const ENGINE = ["https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2"];
const ENGINE_WL = ["https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/+esm"];   // WebLLM's runtime (about 6 MB of code); its model files and GPU programs live in its own Cache API stores ("webllm/…"), which this worker never touches
const VENDOR_HOSTS = ["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"];

const cors = u => new Request(u, { mode: "cors", credentials: "omit" });
const ok = r => r && r.status === 200 && r.type !== "opaque";
async function keep(cacheName, req, res) { try { const c = await caches.open(cacheName); await c.put(req, res); } catch (e) {} }
/** Fetches each address into a cache; one failing never stops the rest. */
async function fill(cacheName, urls, mk) {
  const c = await caches.open(cacheName); let done = 0;
  await Promise.all(urls.map(async u => { try { const rq = mk ? mk(u) : new Request(u, { cache: "reload" }), res = await fetch(rq); if (ok(res)) { await c.put(u, res); done++; } } catch (e) {} }));
  return done;
}

self.addEventListener("install", e => { e.waitUntil(Promise.all([fill(SHELL, APP), fill(VENDOR, FONTS, cors)]).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => (k.startsWith("wdm-shell-") && k !== SHELL) || (k.startsWith("wdm-vendor-") && k !== VENDOR)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

/* The page can ask for everything an offline start needs to be fetched now ("Make available offline"), including the model runtime. */
self.addEventListener("message", e => {
  const m = e.data; if (!m || m.type !== "precache") return;
  e.waitUntil((async () => {
    const a = await fill(SHELL, APP), b = await fill(VENDOR, FONTS.concat(m.engine ? ENGINE : [], m.wl ? ENGINE_WL : []), cors);
    if (e.source && e.source.postMessage) e.source.postMessage({ type: "precached", app: a, vendor: b, engine: !!m.engine, wl: !!m.wl });
  })());
});

const wait = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), ms))]);

/** The app: network first (updates arrive at once), the saved copy when the network is gone or too slow. */
async function app(e) {
  const r = e.request, nav = r.mode === "navigate", u = new URL(r.url), key = nav && u.pathname === "/ai" ? "/ai" : r;
  const net = fetch(r);
  try {
    const res = await wait(net, nav ? 3500 : 6000);
    if (ok(res)) { const copy = res.clone(); e.waitUntil((async () => { await keep(SHELL, key, copy); if (!nav) { try { const c = await caches.open(SHELL); (await c.keys()).forEach(k => { const ku = new URL(k.url); if (ku.pathname === u.pathname && ku.search !== u.search) c.delete(k); }); } catch (x) {} } })()); }
    return res;
  } catch (err) {
    const hit = await caches.match(key, { ignoreSearch: true, cacheName: SHELL }) || await caches.match(r, { ignoreSearch: true });
    if (hit) { net.catch(() => {}); return hit; }
    if (nav) { const home = await caches.match("/ai", { cacheName: SHELL }); if (home) return home; }
    try { return await net; } catch (x) { return Response.error(); }
  }
}

/** A library or font from a CDN: the saved copy first; otherwise fetch it (as a CORS request, so the copy is real and not an opaque blob) and keep it. */
async function vendor(e) {
  const r = e.request, c = await caches.open(VENDOR), hit = await c.match(r.url);
  if (hit) return hit;
  const res = await fetch(r.mode === "no-cors" ? cors(r.url) : r);
  if (ok(res)) e.waitUntil(keep(VENDOR, r.url, res.clone()));
  return res;
}

self.addEventListener("fetch", e => {
  const r = e.request; if (r.method !== "GET" || r.headers.has("range")) return;
  const u = new URL(r.url);
  if (u.origin === location.origin) return e.respondWith(app(e));
  if (VENDOR_HOSTS.includes(u.hostname)) return e.respondWith(vendor(e));
});
