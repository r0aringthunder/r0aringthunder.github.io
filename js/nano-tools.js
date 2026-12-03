/* NanoTools — tool use for the on-device model.

   Chrome's Prompt API has no tool calling that ships today (the explainer's `tools` option is only a proposal), so the
   loop is run here, with the structured output the API does support:

     1. A short-lived "router" session is shown the enabled tools and the user's message and must answer with JSON:
        { action: "call" | "done", tool, args }.  (responseConstraint keeps it to that shape.)
     2. Each call is validated against the tool's argument list, run here in the page, and its result fed back to the router.
        After "done" (or a step limit) the results are handed to the normal chat session, which writes the answer.

   Local tools never leave the machine. Tools that talk to the internet are off until the visitor turns on
   "Allow internet tools", are listed per tool, and every request they make is written to a visible log. */
(function () {
  "use strict";
  var T = window.NanoTools = {}, enc = encodeURIComponent;
  function pref(k, d) { try { var p = JSON.parse(localStorage.getItem("gnano:v1:prefs") || "{}"); return p[k] === undefined ? d : p[k]; } catch (e) { return d; } }
  // Tools (and internet tools) are on by default. Visitors who saw the old "off" default once get the new one once; after that their choice sticks.
  try { var pp = JSON.parse(localStorage.getItem("gnano:v1:prefs") || "{}"); if (pp.toolsV !== 2) { if (pp.net === false) delete pp.net; pp.toolsV = 2; localStorage.setItem("gnano:v1:prefs", JSON.stringify(pp)); } } catch (e) {}

  /* ---------- the network log + the one place tools may touch the internet ---------- */
  T.netlog = []; var netListeners = [];
  T.onNet = function (f) { netListeners.push(f); };
  T.log = function (host, what) { logNet(host, what); };   // the engine writes its model downloads here too
  T.arg = arg;
  function logNet(host, what) { T.netlog.unshift({ t: Date.now(), host: host, what: what }); T.netlog.length = Math.min(T.netlog.length, 30); netListeners.forEach(function (f) { try { f(); } catch (e) {} }); }
  async function netFetch(host, what, url, signal) {
    if (pref("net", true) !== true) throw new Error("Internet tools are turned off (Agent → Internet).");
    if (navigator.onLine === false || (window.HFModels && HFModels.isOffline())) throw new Error("You’re offline — " + host + " can’t be reached. Everything else still works.");
    logNet(host, what);
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 8000);
    if (signal) signal.addEventListener("abort", function () { ctl.abort(); });
    try { var r = await fetch(url, { signal: ctl.signal, headers: { Accept: "application/json" } }); if (!r.ok) throw new Error(host + " answered " + r.status); return await r.json(); }
    catch (e) { if (e && e.name === "AbortError" && !(signal && signal.aborted)) throw new Error(host + " took too long to answer."); throw e; }
    finally { clearTimeout(t); }
  }
  T.fetchJSON = netFetch;

  /* ---------- calculator: a small parser, no eval ---------- */
  var FN = { sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, ln: Math.log, log: Math.log10, log2: Math.log2, exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max, pow: Math.pow };
  var CONST = { pi: Math.PI, e: Math.E };
  function calc(src) {
    var s = String(src).toLowerCase().replace(/,(?=\d{3}\b)/g, "").replace(/×/g, "*").replace(/÷/g, "/").replace(/\bof\b/g, "*").replace(/(\d+(?:\.\d+)?)\s*%/g, "($1/100)").replace(/\^/g, "**");
    var re = /\s*(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-z_][a-z0-9_]*|\*\*|[-+*\/%(),])/y, tok = [], m, pos = 0;
    while (pos < s.length && (m = (re.lastIndex = pos, re.exec(s)))) { tok.push(m[1]); pos = re.lastIndex; }
    if (s.slice(pos).trim()) throw new Error("Can't read “" + s.slice(pos).trim().slice(0, 12) + "” in the expression.");
    var i = 0;
    function peek() { return tok[i]; } function next() { return tok[i++]; }
    function expr() { var v = term(); while (peek() === "+" || peek() === "-") v = next() === "+" ? v + term() : v - term(); return v; }
    function term() { var v = power(); while (peek() === "*" || peek() === "/" || peek() === "%") { var o = next(), r = power(); v = o === "*" ? v * r : o === "/" ? v / r : v % r; } return v; }
    function power() { var b = unary(); if (peek() === "**") { next(); return Math.pow(b, power()); } return b; }
    function unary() { if (peek() === "-") { next(); return -unary(); } if (peek() === "+") { next(); return unary(); } return primary(); }
    function primary() {
      var t = next(); if (t === undefined) throw new Error("The expression ends too soon.");
      if (t === "(") { var v = expr(); if (next() !== ")") throw new Error("Missing a closing parenthesis."); return v; }
      if (/^[\d.]/.test(t)) return parseFloat(t);
      if (CONST[t] !== undefined) return CONST[t];
      if (FN[t]) { if (next() !== "(") throw new Error(t + " needs parentheses."); var a = []; if (peek() !== ")") { a.push(expr()); while (peek() === ",") { next(); a.push(expr()); } } if (next() !== ")") throw new Error("Missing a closing parenthesis."); return FN[t].apply(null, a); }
      throw new Error("Don't know “" + t + "”.");
    }
    var out = expr(); if (i < tok.length) throw new Error("Unexpected “" + tok[i] + "”.");
    if (!isFinite(out)) throw new Error("That isn't a finite number.");
    return Math.round(out * 1e10) / 1e10;
  }

  /* ---------- unit conversion ---------- */
  var U = {
    length: { m: 1, km: 1000, cm: .01, mm: .001, mi: 1609.344, yd: .9144, ft: .3048, in: .0254 },
    mass: { kg: 1, g: .001, mg: 1e-6, lb: .45359237, oz: .028349523125, st: 6.35029318 },
    volume: { l: 1, ml: .001, gal: 3.785411784, qt: .946352946, pt: .473176473, cup: .2365882365, floz: .0295735296, tbsp: .0147867648, tsp: .00492892159 },
    speed: { "m/s": 1, "km/h": 1 / 3.6, mph: .44704, kn: .514444444 },
    data: { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12 },
    time: { s: 1, min: 60, h: 3600, d: 86400, wk: 604800 }
  };
  var ALIAS = { meter: "m", meters: "m", metre: "m", metres: "m", kilometer: "km", kilometers: "km", kilometre: "km", kilometres: "km", mile: "mi", miles: "mi", foot: "ft", feet: "ft", inch: "in", inches: "in", yard: "yd", yards: "yd", pound: "lb", pounds: "lb", lbs: "lb", kilogram: "kg", kilograms: "kg", gram: "g", grams: "g", ounce: "oz", ounces: "oz", liter: "l", liters: "l", litre: "l", litres: "l", gallon: "gal", gallons: "gal", kph: "km/h", "kmh": "km/h", knot: "kn", knots: "kn", second: "s", seconds: "s", sec: "s", minute: "min", minutes: "min", hour: "h", hours: "h", hr: "h", day: "d", days: "d", week: "wk", weeks: "wk", celsius: "c", centigrade: "c", fahrenheit: "f", kelvin: "k", "°c": "c", "°f": "f", cups: "cup" };
  function unit(u) { u = String(u).toLowerCase().replace(/\s+/g, ""); return ALIAS[u] || u; }
  function convert(v, from, to) {
    from = unit(from); to = unit(to); v = +v; if (!isFinite(v)) throw new Error("value must be a number.");
    var temp = { c: 1, f: 1, k: 1 };
    if (temp[from] && temp[to]) { var c = from === "c" ? v : from === "f" ? (v - 32) * 5 / 9 : v - 273.15; return Math.round((to === "c" ? c : to === "f" ? c * 9 / 5 + 32 : c + 273.15) * 1e6) / 1e6; }
    for (var k in U) if (U[k][from] != null && U[k][to] != null) return Math.round(v * U[k][from] / U[k][to] * 1e8) / 1e8;
    throw new Error("Can't convert " + from + " to " + to + ".");
  }

  /* ---------- weather codes (WMO) ---------- */
  var WMO = { 0: "clear sky", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog", 51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "heavy freezing rain", 71: "light snow", 73: "snow", 75: "heavy snow", 80: "rain showers", 81: "rain showers", 82: "violent rain showers", 95: "thunderstorm", 96: "thunderstorm with hail", 99: "severe thunderstorm with hail" };

  /* ---------- the tools ---------- */
  function arg(type, desc, req, max) { return { type: type, desc: desc, required: req !== false, max: max }; }
  T.tools = [
    { name: "calculator", group: "local", icon: "calculator", description: "Exact arithmetic. Supports + - * / ^ %, parentheses, sqrt, abs, round, min, max, log, ln, sin, cos, tan, pi, e.",
      args: { expression: arg("string", "e.g. 0.18 * 2340 or sqrt(144) + 3^2") }, run: function (a) { return { expression: a.expression, result: calc(a.expression) }; } },
    { name: "datetime", group: "local", icon: "clock", description: "The current date and time, optionally in another time zone.",
      args: { timezone: arg("string", "IANA name such as America/Chicago or Asia/Tokyo; omit for the visitor's own", false) },
      run: function (a) {
        var tz = a.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone, d = new Date();
        try { return { timezone: tz, iso: d.toISOString(), local: new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "full", timeStyle: "long" }).format(d) }; } catch (e) { throw new Error("Unknown time zone “" + tz + "”."); }
      } },
    { name: "convert_units", group: "local", icon: "arrow-left-right", description: "Convert between units of length, mass, volume, speed, data size, time and temperature.",
      args: { value: arg("number", "the amount"), from: arg("string", "unit such as km, lb, mph, gb, c"), to: arg("string", "unit to convert to") },
      run: function (a) { return { value: +a.value, from: a.from, to: a.to, result: convert(a.value, a.from, a.to) }; } },
    { name: "about_will", group: "site", icon: "person-badge", description: "Facts about Will Mercer: his work, projects, skills, education, awards and contact details.",
      args: { topic: arg("string", "what to look up, e.g. QualGent, photography, skills; omit for everything", false) },
      run: function (a) {
        var p = (window.Nano && Nano.profile) || {}, q = String(a.topic || "").toLowerCase().split(/\W+/).filter(function (w) { return w.length > 2; });
        if (!q.length) return p;
        var hits = {}; Object.keys(p).forEach(function (k) { var blob = JSON.stringify(p[k]).toLowerCase(); if (q.some(function (w) { return blob.indexOf(w) > -1 || k.indexOf(w) > -1; })) hits[k] = p[k]; });
        return Object.keys(hits).length ? hits : p;
      } },
    { name: "visitor_info", group: "site", icon: "person-check", description: "What this site knows about the visitor from their own browser: visit count, favourite page, first visit.",
      args: {}, run: function () { return window.Nano ? Nano.visitor.summary() : {}; } },
    { name: "search_chats", group: "app", icon: "search", description: "Search the visitor's saved chats on this device for a word or phrase.",
      args: { query: arg("string", "words to look for") },
      run: function (a) {
        var S = window.GStore, q = String(a.query).toLowerCase(), out = []; if (!S) return [];
        S.list().forEach(function (e) {
          var c = S.get(e.id); if (!c) return;
          var hit = c.messages.filter(function (m) { return m.text && m.text.toLowerCase().indexOf(q) > -1; })[0];
          if (hit && out.length < 5) { var i = hit.text.toLowerCase().indexOf(q); out.push({ chat: c.title, role: hit.role, snippet: hit.text.slice(Math.max(0, i - 60), i + 120) }); }
        }); return out.length ? out : "No saved chat mentions “" + a.query + "”.";
      } },
    { name: "chat_stats", group: "app", icon: "speedometer2", description: "How much of its context window this chat has used, and how many times it was compacted.",
      args: {}, run: function (a, ctx) { var c = ctx.chat, u = c.usage || {}; return { title: c.title, messages: c.messages.length, tokens_used: u.used, token_budget: u.eff, context_window: u.win, compactions: c.compactions || 0 }; } },
    { name: "portfolio_photos", group: "web", net: "southshore.photo", icon: "camera", description: "Recent photos from Will's southshore.photo portfolio (titles and descriptions).",
      args: { limit: arg("number", "how many, 1 to 8", false) },
      run: async function (a, ctx) {
        var meta = document.querySelector('meta[name="photo-api"]'); if (!meta) throw new Error("This page has no portfolio feed.");
        var n = Math.max(1, Math.min(8, +a.limit || 4)), j = await netFetch("southshore.photo", "portfolio feed (" + n + " photos)", meta.content + "?per_page=" + n, ctx.signal);
        var items = j.data || [], out = items.map(function (p) { return { title: p.caption, description: p.alt, category: p.category, url: p.url }; });
        Object.defineProperty(out, "_photos", { value: items.map(function (p) { return { thumb: p.thumb_url || p.url, url: p.url, alt: p.alt || p.caption || "photo", title: p.caption || p.alt || "Photo", cat: p.category || "", w: p.width, h: p.height }; }), enumerable: false });   // for the card only: the model never sees these
        return out;
      } },
    { name: "wikipedia", group: "web", net: "en.wikipedia.org", icon: "globe2", description: "Look a topic up on Wikipedia and get the opening summary.",
      args: { query: arg("string", "the topic, e.g. large language models or Hammond, Louisiana") },
      run: async function (a, ctx) {
        var s = await netFetch("en.wikipedia.org", "search: " + a.query, "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=" + enc(a.query) + "&srlimit=1&format=json&origin=*", ctx.signal);
        var hit = s.query && s.query.search && s.query.search[0]; if (!hit) return "Wikipedia has nothing for “" + a.query + "”.";
        var p = await netFetch("en.wikipedia.org", "summary: " + hit.title, "https://en.wikipedia.org/api/rest_v1/page/summary/" + enc(hit.title.replace(/ /g, "_")), ctx.signal);
        var wiki = { title: p.title, summary: String(p.extract || "").slice(0, 900), url: p.content_urls && p.content_urls.desktop && p.content_urls.desktop.page };
        Object.defineProperty(wiki, "_card", { value: { thumb: p.thumbnail && p.thumbnail.source, tagline: p.description || "" }, enumerable: false });
        return wiki;
      } },
    { name: "weather", group: "web", net: "open-meteo.com", icon: "cloud-sun", timeout: 60000, description: "Weather for a place, or for where the visitor is: right now, or the forecast for any day up to about 16 days ahead, with a 5-day outlook. Can add golden hour, air quality and moon/tides for the same place and day to one answer.",
      args: { location: arg("string", "a city or town, e.g. Hammond or Austin, Texas — or \"here\" for the visitor's own location", false),
        include: arg("string", "optional extras for the same place, comma separated: golden_hour, air_quality, sun_moon", false),
        date: arg("string", "the day to report, e.g. tomorrow, friday, Jan 20 or 2026-12-25; omit for today", false) },
      run: async function (a, ctx) {
        var inc = parseInclude(a.include);
        // The visitor's own place comes from the browser's location API (they get the browser's permission prompt and can say no).
        // If it's blocked or unavailable the tool asks for a place instead of guessing one.
        var pl = await T.place(a.location, ctx, T.askQ("weather", inc, a.date));
        if (!pl) return "Couldn't find a place called “" + String(a.location).trim() + "”. Ask the visitor for a city and state or country.";
        var di = a.date ? T.dayInfo(pl, a.date) : { offset: 0, iso: null, long: null }, off = di.offset, beyond = off < 0 ? "Past days aren’t available — only today and the days ahead." : off > 15 ? "Forecasts only reach about 16 days ahead, and that date is " + off + " days away. Sun, moon and golden hour can still be worked out for it." : null, base = beyond ? 0 : off;
        var jobs = [netFetch("open-meteo.com", pl.here ? "forecast for your location (rounded to ~1 km)" : "forecast for " + pl.label, "https://api.open-meteo.com/v1/forecast?latitude=" + pl.lat + "&longitude=" + pl.lon + "&current=temperature_2m,apparent_temperature,wind_speed_10m,weather_code,precipitation,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,wind_speed_10m_max,precipitation_sum,precipitation_probability_max&forecast_days=" + Math.min(16, Math.max(5, base + 5)) + "&timezone=auto&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch", ctx.signal)];
        inc.forEach(function (n) { jobs.push(T.extra[n](pl, { date: a.date }, ctx).catch(function (e) { return { error: (e && e.message) || "failed" }; })); });
        var all = await Promise.all(jobs), w = all[0], c = w.current || {}, d = w.daily || {};
        var wx = { place: pl.label || ("Near you · " + String(w.timezone || "your location").replace(/_/g, " ")), now: { temperature_f: c.temperature_2m, feels_like_f: c.apparent_temperature, wind_mph: c.wind_speed_10m, conditions: WMO[c.weather_code] || "unknown", precipitation_in: c.precipitation },
          next_days: (d.time || []).map(function (t, i) { return { date: t, high_f: d.temperature_2m_max[i], low_f: d.temperature_2m_min[i], rain_chance_pct: d.precipitation_probability_max[i] }; }) }, code = c.weather_code, isDay = c.is_day !== 0;
        if (a.date) { wx.date = di.iso; wx.when = di.long; wx.days_from_today = off; }
        if (beyond) { wx.now = { conditions: "no forecast that far out" }; wx.next_days = []; wx.note = beyond; code = null; isDay = true; }
        else if (base > 0) {   // a later day: its forecast stands in for "right now"
          wx.now = { temperature_f: d.temperature_2m_max[base], low_f: d.temperature_2m_min[base], feels_like_f: d.apparent_temperature_max[base], wind_mph: d.wind_speed_10m_max[base], conditions: WMO[d.weather_code[base]] || "unknown", precipitation_in: d.precipitation_sum[base] };
          wx.next_days = wx.next_days.slice(base, base + 5); code = d.weather_code[base]; isDay = true;
        } else wx.next_days = wx.next_days.slice(0, 5);
        var xs = {}, xv = {};
        inc.forEach(function (n, i) { var r = all[i + 1]; if (r && r.error) xs[n] = { error: r.error }; else if (r) { xs[n] = r.text; xv[n] = r.view; } });
        if (inc.length) wx.extras = xs;
        Object.defineProperty(wx, "_x", { value: xv, enumerable: false });   // for the card only
        Object.defineProperty(wx, "_sky", { value: { code: code, day: isDay }, enumerable: false });
        return wx;
      } }
  ];
  var HERE = /^(here|local|locally|nearby|near me|near here|current|current (location|place|area)|my (current |local )?(location|area|city|town|place)|where i am|where i'm at|my area|home)$/i;
  /* ---------- places: one lookup shared by the weather tool and its companions (golden hour, air quality, moon & tides) ---------- */
  T.extra = {};   // name → async function (place, {date}, ctx) → { text, view }; filled in by js/nano-tools-extra.js
  var XALIAS = { golden_hour: "golden_hour", golden: "golden_hour", sunrise: "golden_hour", sunset: "golden_hour", air_quality: "air_quality", aqi: "air_quality", air: "air_quality", sun_moon: "sun_moon", moon: "sun_moon", tides: "sun_moon", tide: "sun_moon", moon_tides: "sun_moon" };
  function parseInclude(s) {
    var out = []; String(s || "").toLowerCase().split(/[,\s]+/).forEach(function (w) { var n = XALIAS[w.replace(/[^a-z_]/g, "")]; if (n && out.indexOf(n) < 0 && T.extra[n]) out.push(n); });
    return out;
  }
  var placeCache = {};
  /** Resolves a place name (or "here"). Returns { lat, lon, label, tz, here } or null when no such place exists.
      "here" asks the browser for its location; if that fails the thrown error carries `ask`, which makes the chat ask the visitor. */
  T.place = async function (q, ctx, askq) {
    q = String(q == null ? "" : q).trim();
    if (!q || HERE.test(q)) {
      try { var g = T.geo || await T.locate(); return { lat: g.lat, lon: g.lon, label: null, here: true, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }; }
      catch (e) { var need = new Error(e.message); need.ask = { kind: "location", reason: e.reason || "unavailable", message: e.message, q: askq || null }; throw need; }
    }
    var key = q.toLowerCase(); if (placeCache[key]) return placeCache[key];
    var parts = q.split(",").map(function (s) { return s.trim(); }), name = parts[0], region = parts.slice(1).join(" ").toLowerCase();
    var gj = await netFetch("open-meteo.com", "place: " + q, "https://geocoding-api.open-meteo.com/v1/search?name=" + enc(name) + "&count=10&language=en&format=json", ctx && ctx.signal);
    var cand = (gj.results || []).filter(function (r) { return !region || [r.admin1, r.country, r.country_code].some(function (f) { return f && String(f).toLowerCase().indexOf(region) > -1; }); });
    cand = (cand.length ? cand : (region ? [] : gj.results || [])).slice().sort(function (x, y) { return (y.population || 0) - (x.population || 0); });   // the best-known place of that name
    var pl = cand[0]; if (!pl) return null;
    return (placeCache[key] = { lat: pl.latitude, lon: pl.longitude, label: [pl.name, pl.admin1, pl.country].filter(Boolean).join(", "), here: false, tz: pl.timezone || "UTC" });
  };
  /** What the "where?" card sends when the visitor answers: the same question, with the place filled in. */
  var XNAME = { golden_hour: "golden hour", air_quality: "the air quality", sun_moon: "the moon and tides" };
  T.askQ = function (tool, inc, date) {
    var d = date ? (/^(today|tomorrow|tonight|yesterday)$/i.test(date) ? " " : " on ") + date : "", list;
    if (tool === "weather") { var w = ["the weather"].concat((inc || []).map(function (n) { return XNAME[n]; })); list = w.length > 1 ? w.slice(0, -1).join(", ") + " and " + w[w.length - 1] : w[0]; }
    else list = XNAME[tool];
    var q = tool === "golden_hour" ? "When is golden hour" : "What’s " + list;
    return { place: q + " in {place}" + d + "?", here: q + " at my current location" + d + "?" };
  };
  /** Asks the browser where the visitor is. Coordinates are rounded to ~1 km and kept only for this page view. */
  T.geo = null;
  T.locate = function () {
    return new Promise(function (resolve, reject) {
      function fail(reason, msg) { var e = new Error(msg); e.reason = reason; reject(e); }
      if (!navigator.geolocation) return fail("unavailable", "This browser can't share a location.");
      logNet("your browser", "asked for your location (nothing is sent anywhere yet)");
      navigator.geolocation.getCurrentPosition(function (p) { T.geo = { lat: Math.round(p.coords.latitude * 100) / 100, lon: Math.round(p.coords.longitude * 100) / 100 }; resolve(T.geo); },
        function (err) { err.code === 1 ? fail("denied", "Location access was blocked.") : err.code === 3 ? fail("timeout", "Finding your location took too long.") : fail("unavailable", "Your location isn't available right now."); },
        { enableHighAccuracy: false, timeout: 12000, maximumAge: 10 * 60 * 1000 });
    });
  };
  // A few words for the card's status line.
  var BRIEF = {
    calculator: function (r) { return String(r.result); }, datetime: function (r) { return String(r.local).split(" at ")[1] || r.local; }, convert_units: function (r) { return r.result + " " + r.to; },
    about_will: function () { return "profile facts"; }, visitor_info: function (r) { return "visit #" + r.visits; },
    search_chats: function (r) { return Array.isArray(r) ? r.length + (r.length === 1 ? " match" : " matches") : "no matches"; }, chat_stats: function (r) { return r.tokens_used + " / " + r.token_budget + " tokens"; },
    portfolio_photos: function (r) { return r.length + " photos"; }, wikipedia: function (r) { return typeof r === "string" ? "not found" : r.title; },
    weather: function (r) { return typeof r === "string" ? "not found" : r.note ? "no forecast" : Math.round(r.now.temperature_f) + "°F, " + r.now.conditions; }
  };
  T.tools.forEach(function (t) { t.brief = BRIEF[t.name]; });
  // What the card draws: small, JSON-safe, and kept with the message. It may hold things the model never sees (thumbnails, the weather code…).
  var VIEW = {
    calculator: function (r) { return { expression: r.expression, result: r.result }; }, about_will: function () { return { profile: true }; },
    datetime: function (r) { return { tz: r.timezone, iso: r.iso, local: r.local }; },
    convert_units: function (r) { return { value: r.value, from: r.from, to: r.to, result: r.result }; },
    visitor_info: function (r) { var p = {}; try { p = JSON.parse(localStorage.getItem("wdm:visitor:v1") || "{}").pages || {}; } catch (e) {} return { visits: r.visits, views: r.pageViews, favorite: r.favoritePage && r.favoritePage.label, first: r.firstVisit, pages: p }; },
    search_chats: function (r, a) { return { query: a.query, hits: Array.isArray(r) ? r : [] }; },
    chat_stats: function (r) { return r; },
    portfolio_photos: function (r) { return { photos: (r._photos || []).slice(0, 8) }; },
    wikipedia: function (r) { return typeof r === "string" ? null : { title: r.title, extract: String(r.summary || "").slice(0, 320), url: r.url, thumb: r._card && r._card.thumb, tagline: r._card && r._card.tagline }; },
    weather: function (r) { return typeof r === "string" ? null : { place: r.place, now: r.now, days: r.next_days, code: r._sky && r._sky.code, day: r._sky ? r._sky.day : true, x: r._x || null, when: r.when || null, ahead: r.days_from_today || 0, note: r.note || null }; }
  };
  T.tools.forEach(function (t) { t.view = VIEW[t.name]; });
  T.byName = function (n) { return T.tools.filter(function (t) { return t.name === n; })[0] || null; };
  T.GROUPS = { local: "On this device", site: "This site", app: "This app", web: "Internet" };
  T.defaults = T.tools.map(function (t) { return t.name; });   // every tool is on by default, internet tools included
  /** Adds a tool (js/nano-tools-extra.js). It brings its own brief / view / hint / direct, and is on by default. */
  T.register = function (def) { T.tools.push(def); T.defaults.push(def.name); return def; };
  /** Brings a saved chat's tool settings up to date: everything on once, and tools added later switch on by themselves. */
  T.migrate = function (t) {
    if (!t) return;
    t.enabled = t.enabled || []; t.seen = t.seen || [];
    if (t.v !== 2) { t.v = 2; t.on = true; }
    T.defaults.forEach(function (n) { if (t.seen.indexOf(n) < 0) { t.seen.push(n); if (t.enabled.indexOf(n) < 0) t.enabled.push(n); } });
  };
  T.blankSettings = function () { return { on: true, v: 2, enabled: T.defaults.slice(), seen: T.defaults.slice(), steps: 3 }; };
  /** The enabled tools that may actually run right now (an internet tool also needs the global switch). */
  T.available = function (enabled) {
    var net = pref("net", true) === true;
    return T.tools.filter(function (t) { return (enabled || []).indexOf(t.name) > -1 && (t.group !== "web" || net); });
  };
  function sig(t) { return t.name + "(" + Object.keys(t.args).map(function (k) { return k + (t.args[k].required ? "" : "?") + ": " + t.args[k].type; }).join(", ") + ")"; }

  /** A small model writes arguments badly: single quotes, bare keys, trailing commas, or just the value instead of an object.
      Repair what can be repaired, and when a tool needs nothing, run it with its defaults instead of failing. */
  function parseArgs(tool, raw) {
    if (raw && typeof raw === "object") return raw;
    var s = String(raw == null ? "" : raw).trim(); if (!s) return {};
    try { return JSON.parse(s); } catch (e) {}
    var m = s.match(/\{[\s\S]*\}/), t = (m ? m[0] : s).replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
    try { return JSON.parse(t); } catch (e) {}
    t = t.replace(/,\s*([}\]])/g, "$1").replace(/'([^']*)'/g, '"$1"').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":');
    try { return JSON.parse(t); } catch (e) {}
    var req = Object.keys(tool.args).filter(function (k) { return tool.args[k].required; });
    if (req.length === 1 && !/^[{\[]/.test(s)) { var o = {}; o[req[0]] = s.replace(/^["']|["']$/g, ""); return o; }   // wrote the value instead of an object
    if (!req.length) return {};                                                                                           // nothing is required: use the defaults
    throw new Error("Arguments weren't valid JSON.");
  }
  function validate(tool, raw) {
    var a = parseArgs(tool, raw);
    if (!a || typeof a !== "object" || Array.isArray(a)) a = {};
    var out = {};
    Object.keys(tool.args).forEach(function (k) {
      var spec = tool.args[k], v = a[k];
      if (v === undefined || v === null || v === "") { if (spec.required) throw new Error("Missing “" + k + "”."); return; }
      if (tool.name === "calculator" && k === "expression" && !/^[\d\s+\-*/^%().,a-z×÷]+$/i.test(String(v))) throw new Error("That isn’t a calculation."); if (spec.type === "number") { v = +v; if (!isFinite(v)) throw new Error("“" + k + "” must be a number."); } else v = String(v).slice(0, spec.max || 300);
      out[k] = v;
    });
    return out;
  }
  T.format = function (calls) {
    var done = calls.filter(function (c) { return c.st === "ok" || c.st === "err" || c.st === "ask"; }); if (!done.length) return "";
    // The tail instruction matters: without it a small model tends to continue by repeating the block it was just given.
    return "\n\n<tool_results>\n" + done.map(function (c, i) { return (i + 1) + ". " + c.name + " " + JSON.stringify(c.args) + " → " + (c.st === "ask" ? "could not run: " + (c.ask && c.ask.message || "a location is needed") + " Ask the user which place they mean (a card under your answer lets them type one or share their location). Do not guess a place." : c.st === "err" ? "error: " + c.error : c.text); }).join("\n") +
      "\n</tool_results>\nAnswer the user's message above in plain, natural language using these results (say where internet data came from). Never quote, repeat or mention the <tool_results> block itself.";
  };
  /** How a past tool turn is remembered when a chat is replayed into a fresh session: one short line, with none of the
      block's wording. The full block + instruction used to be replayed too, and a small model then imitated it on later turns. */
  T.note = function (calls) {
    var done = (calls || []).filter(function (c) { return c.st === "ok" || c.st === "err" || c.st === "ask"; }); if (!done.length) return "";
    return "\n(Looked up for this message — " + done.map(function (c) { return c.name + ": " + (c.st === "ask" ? "needed a place from the user" : c.st === "err" ? "failed" : String(c.text || c.brief || "").slice(0, 220)); }).join("; ") + ")";
  };
  /** Safety net: drops anything from where the model started echoing the tool block (or a remembered note) back. */
  T.stripEcho = function (text) {
    var i = String(text).search(/\n*(<\/?tool_results|\[Tool results|Tool results\s*[—-]|\(Looked up for this message|Answer the user's message above in plain)/i);
    return i < 0 ? text : text.slice(0, i).replace(/\s+$/, "");
  };
  // What the router is told about when to reach for each tool (the Agent tab shows only the plain description).
  var HINT = {
    weather: "When the visitor asks what a day will be like or what to expect, call weather with include golden_hour, air_quality, sun_moon and the date as they said it. If days_from_today is above 0, open the answer with how many days away it is ('In N days…'), then cover the weather, air quality, sun and moon, and golden hour from the result.",
    calculator: "Use it for any arithmetic, percentage or maths question.", datetime: "Use it for the current date or time, or the time in another place.", convert_units: "Use it whenever the user asks to convert between units.",
    about_will: "Use it for any question about Will Mercer, his work, projects or background.", visitor_info: "Use it when asked about the visitor's own visits to this site.", search_chats: "Use it when asked to find something from earlier chats.",
    chat_stats: "Use it when asked how big or full this chat is.", portfolio_photos: "Use it for any question about Will's photos, his portfolio or portfolio images.", wikipedia: "Use it for facts about a topic, person, place or event.", weather: "Use it for the weather or temperature in a place. When the visitor means their own location (my weather, local weather, here), pass location \"here\"."
  };
  T.tools.forEach(function (t) { t.hint = HINT[t.name] || ""; });


  /** Picks tools and arguments straight from the message. Small open models can't write reliable JSON, so on those the page
      decides what to call (and the model only writes the answer); Chrome's constrained model uses this first, then its own router. */
  var MON = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
  /** What a date sounds like in a sentence (also used to pull "tomorrow" or "December 25" out of a question). */
  T.DATE_SRC = "today|tonight|tomorrow|yesterday|day after tomorrow|(?:next |last |this |on )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?|(?:" + MON + ")\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:" + MON + ")(?:,?\\s*\\d{4})?|christmas(?: eve| day)?|new year'?s?(?: day| eve)?|halloween|valentine'?s?(?: day)?|easter|mardi gras|thanksgiving|independence day|(?:the )?(?:fourth|4th) of july|st\\.? patrick'?s? day|memorial day|labou?r day";
  function dayPhrase(l) { var m = String(l).match(new RegExp("\\b(?:" + T.DATE_SRC + ")\\b", "i")); return m ? m[0].trim().replace(/^on /, "") : ""; }
  T.dayPhrase = dayPhrase;
  /** "…in Hammond, Louisiana tomorrow" → "Hammond, Louisiana". Only capitalised place names count. */
  function placeFrom(t) {
    var m = String(t).match(/\b(?:in|for|at|near|around)\s+([A-Z][\w.'-]*(?:\s+[A-Z][\w.'-]*)*(?:,\s*[A-Z][\w .'-]*)?)/); if (!m) return "";
    return m[1].replace(/\s+(today|tomorrow|tonight|right now|now|please|on|at|for|this|next|and|with)\b.*$/i, "").replace(/[?.!\s]+$/, "");
  }
  T.placeFrom = placeFrom;
  var TZ = { tokyo: "Asia/Tokyo", london: "Europe/London", "new york": "America/New_York", chicago: "America/Chicago", "los angeles": "America/Los_Angeles", paris: "Europe/Paris", sydney: "Australia/Sydney", berlin: "Europe/Berlin", dubai: "Asia/Dubai", delhi: "Asia/Kolkata" };
  T.heuristics = [];   // js/nano-tools-extra.js adds one per new tool: function (text, lowercased, enabledNames, add, out, {images, files})
  T.heuristic = function (text, names, o) {
    var t = String(text || "").trim(), l = t.toLowerCase(), out = [], has = function (n) { return names.indexOf(n) > -1; }, m;
    if (!t || t.length > 400) return out;
    function add(tool, args) { if (has(tool) && !out.some(function (o) { return o.tool === tool; })) out.push({ tool: tool, args: args }); }
    // Weather and its companions. Asked together ("weather and golden hour in Paris") they become ONE weather call with extras;
    // asked alone ("when is golden hour in Paris tomorrow?") each is its own call.
    var inc = [];
    if (/\b(golden|magic|blue) hour\b|\bsun(rise|set)\b|\bdawn\b|\bdusk\b|\bsun ?(up|down)\b/.test(l)) inc.push("golden_hour");
    if (/\b(air quality|aqi|air pollution|pollution|smog|pm ?2\.?5|pollen)\b/.test(l)) inc.push("air_quality");
    if (/\b(moon|moonlight|tides?|lunar)\b/.test(l)) inc.push("sun_moon");
    var isWx = /\b(weather|temperature|forecast|how (hot|cold|warm)|is it (raining|snowing|sunny))\b/.test(l);
    // "What's Jan 20th going to be like?" / "What should I expect today?": the whole day at once: weather, air, sun, golden hour, moon.
    var dayRef = dayPhrase(l) || (/\b(today|tomorrow|tonight|the day|this (morning|afternoon|evening|weekend))\b/.exec(l) || [""])[0];
    var outlook = !!dayRef && !/\b(what time|what day|what date|how many|how long|until|till|since|between|ago)\b/.test(l) && (/\b(like|expect\w*|going to be|gonna be|shaping up|in store|look(s|ing)? like|outlook|prepare for|plan for|anything (i|we) should know)\b/.test(l) || /\bhow('s| is| will| does)\b[^?.!]*\b(look\w*|be|go|shape)\b/.test(l));
    if (outlook) { inc = ["golden_hour", "air_quality", "sun_moon"]; isWx = true; }
    if (isWx || inc.length) {
      var loc = placeFrom(t), day = dayPhrase(l) || (outlook && /\btomorrow\b/.test(l) ? "tomorrow" : "");
      loc = loc && !/^(my|the)\b/i.test(loc) && !new RegExp("^(?:" + T.DATE_SRC + ")$", "i").test(loc) ? loc : "here";
      // for a day that isn't today, the date maths comes first: "in 52 days, this is what to expect"
      if (outlook && day && !/^(today|tonight|now)$/i.test(day)) add("date_math", { date: day });
      if (isWx && has("weather")) { var wa = { location: loc }; if (inc.length) wa.include = inc.join(","); if (day) wa.date = day; add("weather", wa); }
      else inc.forEach(function (n) { var a = { location: loc }; if (day) a.date = day; add(n, a); });
    }
    if ((m = l.match(/(\d+(?:\.\d+)?)\s*%\s*of\s*(\d[\d,.]*)/))) add("calculator", { expression: m[1] + "/100*" + m[2].replace(/,/g, "") });
    else if ((m = l.match(/square root of\s*(\d+(?:\.\d+)?)/))) add("calculator", { expression: "sqrt(" + m[1] + ")" });
    else {
      var e = l.replace(/\bplus\b/g, "+").replace(/\bminus\b/g, "-").replace(/\b(times|multiplied by)\b/g, "*").replace(/\bdivided by\b/g, "/").replace(/\bx\b(?=\s*\d)/g, "*").replace(/(\d),(?=\d{3})/g, "$1");
      m = e.match(/\(?-?\d[\d\s.]*(?:[+\-*/^%]\s*\(?-?\d[\d\s.()]*)+/);
      if (m && /[+\-*/^%]/.test(m[0].replace(/^-/, ""))) add("calculator", { expression: m[0].trim() });
    }
    if (/\b(what('s| is)? (the )?(current |today'?s? )?(time|date|day)|what time is it|current (time|date))\b/.test(l)) {
      var tz; Object.keys(TZ).forEach(function (k) { if (l.indexOf(k) > -1) tz = TZ[k]; }); add("datetime", tz ? { timezone: tz } : {});
    }
    if ((m = l.match(/(-?\d+(?:\.\d+)?)\s*°?\s*([a-z°]{1,12})\s+(?:to|in|into)\s+([a-z°]{1,12})\b/))) { try { convert(+m[1], m[2], m[3]); add("convert_units", { value: +m[1], from: m[2], to: m[3] }); } catch (x) {} }
    if (/\b(photos?|pictures?|images?|portfolio|photography|southshore|south shore)\b/.test(l) && !/\b(attach|upload|this (photo|image|picture))\b/.test(l) && /\b(portfolio|southshore|south shore|show|latest|recent|see|your|his|will'?s?|some|any|tell me about|about)\b/.test(l)) add("portfolio_photos", { limit: 6 });
    if (/\b(will|mercer)\b/.test(l) && /\b(who|about|work|projects?|skills?|resume|experience|background|contact|education|awards?|qualgent)\b/.test(l)) add("about_will", { topic: t.slice(0, 120) });
    if (/\b(how many times|my visits?|have i (been|visited)|my favou?rite page)\b/.test(l)) add("visitor_info", {});
    if (/\b(context (window|usage|left)|how (full|many tokens)|tokens? (used|left))\b/.test(l)) add("chat_stats", {});
    var wq = null, w = /\bwikipedia\b/.test(l), ask = t.replace(/^\s*(?:please\s+)?(?:can you\s+|could you\s+)?(?:use|check|search|ask|look (?:it )?up on|via)\s+wikipedia\s+(?:to|and|for|about)?\s*/i, "").replace(/\s+(?:on|from|using|in)\s+wikipedia\b.*$/i, "").replace(/\s+wikipedia\b/i, "");
    if ((m = ask.match(/^(?:tell me (?:more )?about|what do you know about|look up|lookup|search(?: for)?|learn about|info(?:rmation)? (?:on|about)|explain|describe|who (?:is|was|are|were)|what (?:is|was|are|were)|give me (?:a )?(?:summary|overview) of)\s+(?:an?\s+|the\s+)?(.{2,80}?)[?.!\s]*$/i)) || (w && (m = ask.match(/^(.{2,80}?)[?.!\s]*$/)))) wq = m[1];
    // "describe this image", "explain that", "what is it" are about what the visitor attached or just said, never a Wikipedia topic
    var deictic = /^(?:this|that|these|those|it|them|the)\b|\b(?:image|images|picture|pictures|photo|photos|screenshot|attachment|file|audio|clip|recording)\b$/i.test(String(wq || "").trim());
    if (wq && !deictic && !(o && (o.images || o.files || o.audio) && !w) && !/\b(you|your|yourself|i|my|me|we|us|will|mercer|this (chat|site|page|conversation)|today|time|date|weather)\b/i.test(wq) && (w || !out.length)) add("wikipedia", { query: wq });
    T.heuristics.forEach(function (h) { try { h(t, l, names, add, out, o || {}); } catch (e) {} });
    return out;
  };


  /** For open models: a plain, correct answer built straight from tool results, so no slow (and unreliable) second model pass is needed.
      Returns "" when any call needs the model to interpret it (site facts, chats…), and the chat then answers as usual. */
  var f1 = function (n) { return String(Math.round(n * 100) / 100); };
  var DIRECT = {
    calculator: function (r) { return "`" + String(r.expression).replace(/`/g, "") + "` = **" + r.result + "**"; },
    datetime: function (r) { return "It’s **" + r.local + "** (" + String(r.timezone).replace(/_/g, " ") + ")."; },
    convert_units: function (r) { return "**" + r.value + " " + r.from + " = " + f1(r.result) + " " + r.to + "**"; },
    weather: function (r) {
      if (typeof r === "string") return r; var n = r.now, ahead = r.days_from_today || 0, out;
      if (r.note) out = "**" + r.place + "** · " + r.when + ": " + r.note;
      else if (ahead > 0) out = (ahead === 1 ? "**Tomorrow**" : "In **" + ahead + " days**") + " (" + r.when + ") in **" + r.place + "** expect **" + String(n.conditions).toLowerCase() + "**, a high of **" + Math.round(n.temperature_f) + "°F** and a low of **" + Math.round(n.low_f) + "°F** (feels like up to " + Math.round(n.feels_like_f) + "°F), wind up to " + Math.round(n.wind_mph) + " mph" + (n.precipitation_in ? ", about " + n.precipitation_in + " in of rain" : "") + ".";
      else out = "**" + r.place + "** right now: **" + Math.round(n.temperature_f) + "°F**, " + String(n.conditions).toLowerCase() + " (feels like " + Math.round(n.feels_like_f) + "°F), wind " + Math.round(n.wind_mph) + " mph.";
      var nx = (r.next_days || []).slice(ahead > 0 ? 1 : 0, ahead > 0 ? 4 : 3).map(function (x) { return new Date(x.date + "T12:00").toLocaleDateString("en-US", { weekday: "short" }) + " " + Math.round(x.high_f) + "°/" + Math.round(x.low_f) + "°" + (x.rain_chance_pct ? " · " + x.rain_chance_pct + "% rain" : ""); });
      var ex = r.extras ? Object.keys(r.extras).map(function (k) { var e = r.extras[k], t = e && !e.error && T.byName(k) && T.byName(k).direct; return e && e.error ? "**" + k.replace(/_/g, " ") + ":** " + e.error : t ? t(e) : ""; }).filter(Boolean) : [];
      return out + (nx.length ? "\n\n" + (ahead > 0 ? "The days after: " : "") + nx.join("  ·  ") : "") + (ex.length ? "\n\n" + ex.join("\n\n") : "") + (r.note ? "" : "\n\n*Source: Open-Meteo*");
    },
    wikipedia: function (r) { return typeof r === "string" ? r : "**" + r.title + "**\n\n" + r.summary + (r.url ? "\n\n*Source: [Wikipedia](" + r.url + ")*" : ""); },
    portfolio_photos: function (r) { return Array.isArray(r) && r.length ? "Recent photos from Will’s portfolio:\n\n" + r.map(function (p) { return "- **" + (p.title || "Photo") + "**" + (p.description ? " — " + p.description : ""); }).join("\n") + "\n\n*Source: southshore.photo*" : "I couldn’t find any photos right now."; }
  };
  T.direct = function (calls) {
    var ok = (calls || []).filter(function (c) { return c.st === "ok"; }); if (!ok.length || ok.length !== calls.length) return "";
    var parts = []; for (var i = 0; i < ok.length; i++) { var fn = DIRECT[ok[i].name] || (T.byName(ok[i].name) || {}).direct; if (!fn) return ""; try { parts.push(fn(ok[i].result)); } catch (e) { return ""; } }
    return parts.join("\n\n");
  };


  /** "What tools do you have?" is about the page, not the world: answer it from the real tool list instead of letting a model guess. */
  var META = /\b(what|which|list|show|tell me)\b[^?.!\n]{0,50}\b(tools?|abilities|capabilit\w+|functions|skills)\b|\bwhat can you (do|help)|\bdo you have (any )?(tools|access)\b|\bwhat (do you )?have access to\b|\bwhat are you able to\b/i;
  T.isMeta = function (text) { return META.test(String(text || "")); };
  T.toolsAnswer = function (enabled) {
    var net = pref("net", true) === true, all = T.tools, on = T.available(enabled), out = [];
    if (!on.length) return "I don’t have any tools turned on in this chat. Switch some on under **Settings → Agent** and I can calculate, set timers, check dates, look things up and more.";
    out.push("Here’s what I can use in this chat. I’ll pick one automatically when your message needs it:");
    ["local", "site", "app", "web"].forEach(function (g) {
      var list = on.filter(function (t) { return t.group === g; }); if (!list.length) return;
      out.push("**" + T.GROUPS[g] + "**\n" + list.map(function (t) { return "- `" + t.name + "` — " + t.description + (t.net ? " (uses " + t.net + ")" : ""); }).join("\n"));
    });
    var off = all.filter(function (t) { return t.group === "web" && (enabled || []).indexOf(t.name) > -1 && !net; });
    if (off.length) out.push("*Internet tools (" + off.map(function (t) { return t.name; }).join(", ") + ") are enabled for this chat but switched off globally — turn on **Allow internet tools** under Settings → Agent.*");
    out.push("Try: “what’s 18% of 2340?”, “weather and golden hour in Hammond, Louisiana”, “set a 12 minute timer”, “define serendipity”.");
    return out.join("\n\n");
  };

  /** Runs the router loop. `create(system)` must return a fresh LanguageModel session. Resolves { calls, aborted }. */
  T.route = async function (o) {
    var tools = T.available(o.enabled).slice(), calls = [], steps = Math.max(1, Math.min(4, o.steps || 3));
    if (T.isMeta(o.text)) return { calls: calls, aborted: false, direct: T.toolsAnswer(o.enabled) };
    if (!tools.length) return { calls: calls, aborted: false };
    var schema = { type: "object", properties: { action: { type: "string", enum: ["call", "done"] }, tool: { type: "string", enum: tools.map(function (t) { return t.name; }) }, args: { type: "string" } }, required: ["action"] };
    var system = "You are the tool-routing step of an assistant. Decide whether a tool is needed to answer the user's latest message.\n" +
      "Use a tool only when it clearly helps: exact arithmetic, the current date or time, unit conversion, live facts, or data about this site, the visitor or this chat. " +
      "If the message can be answered from general knowledge or the conversation, choose \"done\". Never call the same tool twice with the same arguments.\n\nTools:\n" +
      tools.map(function (t) { return "- " + sig(t) + " — " + t.description + (t.hint ? " " + t.hint : ""); }).join("\n") +
      "\n\nReply ONLY with JSON. For action \"call\", set \"tool\" and put the arguments as a JSON object written as a string in \"args\", for example {\"action\":\"call\",\"tool\":\"calculator\",\"args\":\"{\\\"expression\\\":\\\"2+2\\\"}\"}. Use {\"action\":\"done\"} when no (more) tools are needed.";
    var session = null, queue = T.heuristic(o.text, tools.map(function (t) { return t.name; }), { images: (o.images || []).length, files: (o.files || []).length, chat: o.chat });
    try {
      if (!(queue.length || o.noLLM)) session = await o.create(system);
      for (var step = 0; step < Math.max(steps, queue.length); step++) {
        if (!queue.length && !session) break;
        var d, q = queue.shift();
        if (q) d = { action: "call", tool: q.tool, args: q.args }; else {
        var prompt = (o.recent ? "Recent conversation:\n" + o.recent + "\n\n" : "") + "Latest user message: " + o.text + "\n\nTool results so far:\n" + (calls.filter(function (c) { return c.st !== "run"; }).map(function (c) { return c.name + " " + JSON.stringify(c.args) + " → " + (c.st === "err" ? "error: " + c.error : c.text); }).join("\n") || "(none)") + "\n\nWhat next?";
        var raw = await session.prompt(prompt, { signal: o.signal, responseConstraint: schema });
        try { d = JSON.parse(raw); } catch (e) { break; } }
        if (d.action !== "call") break;
        var tool = tools.filter(function (t) { return t.name === d.tool; })[0]; if (!tool) break;
        var call = { id: calls.length + 1, name: tool.name, group: tool.group, icon: tool.icon, host: tool.net || null, args: {}, st: "run" };
        var args; try { args = validate(tool, d.args); } catch (e) { call.args = {}; call.st = "err"; call.error = e.message; calls.push(call); o.onUpdate && o.onUpdate(calls); continue; }
        call.args = args; var key = tool.name + JSON.stringify(args); if (calls.some(function (c) { return c.key === key; })) break;   // asked the same thing again: stop looping
        call.key = key; calls.push(call); o.onUpdate && o.onUpdate(calls);
        var t0 = performance.now();
        try {
          var res = await Promise.race([Promise.resolve(tool.run(args, { chat: o.chat, signal: o.signal, images: o.images || [], files: o.files || [] })), new Promise(function (_, rej) { setTimeout(function () { rej(new Error("The tool took too long.")); }, tool.timeout || 12000); })]);
          call.result = res; try { call.brief = tool.brief ? tool.brief(res, args) : ""; } catch (e) { call.brief = ""; }
          try { call.view = tool.view ? tool.view(res, args) : null; } catch (e) { call.view = null; }
          call.text = typeof res === "string" ? res : JSON.stringify(res); if (call.text.length > 1400) call.text = call.text.slice(0, 1400) + "…"; call.st = "ok";
        } catch (e) {
          if (e && e.name === "AbortError" && o.signal && o.signal.aborted) throw e;
          if (e && e.ask) { call.st = "ask"; call.ask = e.ask; call.error = e.message; call.brief = "needs a place"; }   // the tool needs the visitor to answer something: show a prompt, don't guess
          else { call.st = "err"; call.error = (e && e.message) || "failed"; }
        }
        call.ms = Math.round(performance.now() - t0); o.onUpdate && o.onUpdate(calls);
        if (call.st === "ask") break;                                   // nothing more can be done until the visitor answers
      }
      return { calls: calls, aborted: false, direct: o.direct ? T.direct(calls) : "", silent: calls.length > 0 && calls.every(function (c) { return c.st === "ok" && (T.byName(c.name) || {}).silent; }) };   // a tool that is its own interface (a game) needs no spoken answer
    } catch (e) {
      if (e && e.name === "AbortError") { calls.forEach(function (c) { if (c.st === "run") { c.st = "err"; c.error = "stopped"; } }); return { calls: calls, aborted: true }; }
      calls.forEach(function (c) { if (c.st === "run") { c.st = "err"; c.error = "stopped"; } });
      return { calls: calls, aborted: false, failed: (e && e.message) || String(e) };    // a failed router never blocks the answer: the chat just answers without tools
    } finally { try { session && session.destroy(); } catch (e) {} }
  };
})();
