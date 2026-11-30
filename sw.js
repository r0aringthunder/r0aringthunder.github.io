/* Service worker: makes /ai installable and usable offline. Same-origin GETs only; model weights live in the
   browser's own "transformers-cache" and are never touched here. Network first, cache as the fallback. */
const CACHE = "wdm-shell-v1";
const SHELL = ["/ai", "/css/site.css", "/css/nano.css", "/css/gemini.css", "/css/tools.css", "/manifest.webmanifest"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).catch(() => {})).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("wdm-shell-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith(fetch(r).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); } return res; })
    .catch(() => caches.match(r).then(m => m || (r.mode === "navigate" ? caches.match("/ai") : Response.error()))));
});
