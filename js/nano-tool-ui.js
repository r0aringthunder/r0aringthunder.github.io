/* NanoToolUI — what a tool call looks like.

   Every tool draws its own widget from the small `view` data the tool kept (see VIEW in nano-tools.js): a calculator
   display, an analog clock, a weather card with animated sky, a film strip of real photos, a context gauge, and so on.
   While a tool runs it shows its own "working" animation. Entrance animations only play for a call that just
   happened; calls loaded from a saved chat are drawn still (`.still` on the container). */
(function () {
  "use strict";
  var UI = window.NanoToolUI = {};
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function num(n, dec) { return Number(n).toLocaleString(undefined, { minimumFractionDigits: dec || 0, maximumFractionDigits: dec == null ? 2 : dec }); }
  function decs(n) { var s = String(n), i = s.indexOf("."); return i < 0 ? 0 : Math.min(6, s.length - i - 1); }
  function count(n, cls) { var d = decs(n); return '<b class="' + (cls || "") + '" data-count="' + esc(n) + '" data-dec="' + d + '">' + num(n, d) + "</b>"; }

  /* ---------- calculator ---------- */
  var KEYS = ["7", "8", "9", "/", "4", "5", "6", "*", "1", "2", "3", "-", "0", ".", "^", "+"], KEYLABEL = { "/": "÷", "*": "×", "-": "−" };
  function calc(v) {
    var expr = String(v.expression), used = {}, order = 0;
    expr.replace(/\s+/g, "").split("").forEach(function (ch) { if (used[ch] == null && KEYS.indexOf(ch) > -1) used[ch] = order++; if (ch === "%" || ch === "(") { /* no key */ } });
    var keys = KEYS.map(function (k) { var i = used[k]; return '<i class="' + (i != null ? "hit" : "") + '"' + (i != null ? ' style="--i:' + i + '"' : "") + ">" + (KEYLABEL[k] || k) + "</i>"; }).join("");
    return '<div class="tw tw-calc"><div class="tw-lcd"><div class="tw-expr" style="--n:' + Math.min(expr.length, 40) + '"><span>' + esc(expr) + '</span></div><div class="tw-res"><span class="tw-eq">=</span>' + count(v.result) + '</div></div><div class="tw-keys">' + keys + "</div></div>";
  }

  /* ---------- clock ---------- */
  function clock(v) {
    var d = new Date(v.iso), tz = v.tz, p = {};
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(d).forEach(function (x) { if (x.type !== "literal") p[x.type] = +x.value; }); } catch (e) { p = { hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds() }; }
    var h = ((p.hour || 0) % 12) * 30 + (p.minute || 0) * .5, m = (p.minute || 0) * 6 + (p.second || 0) * .1, s = (p.second || 0) * 6, ticks = "";
    for (var i = 0; i < 12; i++) ticks += '<i style="--r:' + i * 30 + 'deg"' + (i % 3 === 0 ? ' class="q"' : "") + "></i>";
    var time = "", date = "", zone = "";
    try {
      time = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d);
      date = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long", month: "long", day: "numeric" }).format(d);
      zone = (new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(d).filter(function (x) { return x.type === "timeZoneName"; })[0] || {}).value || "";
    } catch (e) {}
    return '<div class="tw tw-clock"><div class="tw-face">' + ticks + '<i class="tw-h" style="--a:' + h + 'deg"></i><i class="tw-m" style="--a:' + m + 'deg"></i><i class="tw-s" style="--a:' + s + 'deg"></i><b class="tw-pin"></b></div>' +
      '<div class="tw-digital"><div class="tw-time">' + esc(time) + '</div><div class="tw-date">' + esc(date) + '</div><div class="tw-zone"><i class="bi bi-geo-alt"></i> ' + esc(String(tz).replace(/_/g, " ")) + (zone ? " · " + esc(zone) : "") + "</div></div></div>";
  }

  /* ---------- unit conversion ---------- */
  function conv(v) {
    return '<div class="tw tw-conv"><div class="tw-side"><b>' + num(v.value, decs(v.value)) + "</b><span>" + esc(v.from) + '</span></div><div class="tw-bridge"><i></i><em></em><i class="bi bi-chevron-double-right"></i></div>' +
      '<div class="tw-side to">' + count(v.result) + "<span>" + esc(v.to) + "</span></div></div>";
  }

  /* ---------- weather ---------- */
  function skyType(code) {
    if (code === 0 || code === 1) return "clear"; if (code === 2) return "partly"; if (code === 3) return "cloud"; if (code === 45 || code === 48) return "fog";
    if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return "rain"; if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow"; if (code >= 95) return "storm"; return "cloud";
  }
  function particles(n, tag) { var h = ""; for (var i = 0; i < n; i++) h += "<" + tag + ' style="--x:' + (8 + (i * 61) % 84) + "%;--d:" + ((i * 137) % 900) + "ms;--s:" + (0.7 + (i % 3) * 0.25) + '"></' + tag + ">"; return h; }
  function sky(type, day) {
    var cloud = '<div class="sk-cloud"><i></i><i></i><i></i></div>', sun = '<div class="sk-sun"><b></b>' + [0, 45, 90, 135, 180, 225, 270, 315].map(function (r) { return '<i style="--r:' + r + 'deg"></i>'; }).join("") + "</div>";
    if (type === "clear") return day ? sun : '<div class="sk-moon"></div><i class="sk-star" style="--x:70%;--y:12%"></i><i class="sk-star" style="--x:20%;--y:20%;--d:600ms"></i><i class="sk-star" style="--x:82%;--y:62%;--d:1200ms"></i>';
    if (type === "partly") return (day ? sun : '<div class="sk-moon"></div>') + cloud;
    if (type === "rain") return cloud + '<div class="sk-drops">' + particles(8, "i") + "</div>";
    if (type === "snow") return cloud + '<div class="sk-flakes">' + particles(8, "i") + "</div>";
    if (type === "storm") return cloud + '<svg class="sk-bolt" viewBox="0 0 24 32"><path d="M14 0 3 18h7l-2 14 13-20h-8z"/></svg><div class="sk-drops">' + particles(5, "i") + "</div>";
    if (type === "fog") return '<div class="sk-fog"><i></i><i></i><i></i><i></i></div>';
    return cloud;
  }
  /** One section of a "day" card: a small label row (what it is, where and when), then its body. Weather draws the
      sections it was asked for inside its own card; a tool called on its own wraps one in a card of its own (UI.card). */
  function sec(cls, icon, label, sub, body) {
    return '<section class="tw-sec ' + cls + '"><header class="tw-sh"><span><i class="bi bi-' + icon + '"></i>' + label + "</span><small>" + esc(sub) + "</small></header>" + body + "</section>";
  }
  UI.sec = sec;
  UI.card = function (render) { return function (v, c) { return '<div class="tw tw-card">' + render(v, false) + "</div>"; }; };
  function stat(label, val) { return "<div><small>" + label + "</small><b>" + val + "</b></div>"; }
  UI.stat = stat;

  function weatherCard(v) {
    var n = v.now || {}, type = skyType(v.code), days = v.days || [], night = v.day === false, cur = Math.round(n.temperature_f);
    var lo = Math.min.apply(null, days.map(function (d) { return d.low_f; }).concat([n.temperature_f])), hi = Math.max.apply(null, days.map(function (d) { return d.high_f; }).concat([n.temperature_f])), span = Math.max(1, hi - lo);
    var rows = days.map(function (d, i) {
      var dt = new Date(d.date + "T12:00:00"), name = i === 0 && !v.ahead ? "Today" : dt.toLocaleDateString("en-US", { weekday: "short" }), l = (d.low_f - lo) / span * 100, w = Math.max(5, (d.high_f - d.low_f) / span * 100);
      var dot = i === 0 && !v.ahead && isFinite(n.temperature_f) ? '<u style="--p:' + Math.max(0, Math.min(100, (n.temperature_f - d.low_f) / Math.max(1, d.high_f - d.low_f) * 100)).toFixed(1) + '%"></u>' : "";
      return '<div class="tw-wd" style="--i:' + i + '"><span class="n">' + name + '</span><span class="r">' + (d.rain_chance_pct ? '<i class="bi bi-droplet-fill"></i>' + d.rain_chance_pct + "%" : "") + '</span><em>' + Math.round(d.low_f) + '°</em><div class="tr"><i style="--l:' + l.toFixed(1) + "%;--w:" + w.toFixed(1) + '%">' + dot + "</i></div><b>" + Math.round(d.high_f) + "°</b></div>";
    }).join("");
    var when = v.when ? '<small class="tw-when"><i class="bi bi-calendar-event"></i> ' + esc(v.when.replace(/, \d{4}$/, "")) + (v.ahead > 0 ? " · " + (v.ahead === 1 ? "tomorrow" : "in " + v.ahead + " days") : "") + "</small>" : "";
    if (v.note) return '<section class="tw-wmain"><div class="tw-wnow"><small class="tw-place"><i class="bi bi-geo-alt-fill"></i> ' + esc(v.place) + "</small>" + when + '<p class="tw-note"><i class="bi bi-hourglass-split"></i>' + esc(v.note) + "</p></div></section>";
    var low = v.ahead > 0 && n.low_f != null ? " · low " + Math.round(n.low_f) + "°" : "";
    return '<section class="tw-wmain"><div class="tw-wnow"><small class="tw-place"><i class="bi bi-geo-alt-fill"></i> ' + esc(v.place) + "</small>" + when + '<div class="tw-temp">' + count(cur) + '<span>°F</span></div><div class="tw-cond">' + esc(n.conditions || "") + low + '</div></div><div class="tw-sky">' + sky(type, !night) + "</div></section>" +
      '<section class="tw-wstats">' + stat(v.ahead > 0 ? "Feels up to" : "Feels like", Math.round(n.feels_like_f) + "°") + stat(v.ahead > 0 ? "Wind up to" : "Wind", Math.round(n.wind_mph) + '<em> mph</em>') + stat("Precip", (n.precipitation_in || 0) + "<em> in</em>") + "</section>" +
      (rows ? '<section class="tw-wdays">' + rows + "</section>" : "");
  }

  /** The weather card, and inside it whatever was asked for alongside it (golden hour, air quality, moon & tides), each drawn by its own renderer. */
  UI.sub = {};
  function weather(v) {
    var x = v.x || {}, extra = Object.keys(x).map(function (k) { return x[k] && UI.sub[k] ? UI.sub[k](x[k], true) : ""; }).join("");
    return '<div class="tw tw-wx sky-' + skyType(v.code) + (v.day === false ? " night" : "") + '">' + weatherCard(v) + extra + "</div>";
  }

  /* ---------- wikipedia ---------- */
  function wiki(v) {
    var art = v.thumb ? '<div class="tw-thumb"><img alt="" src="' + esc(v.thumb) + '" loading="lazy"></div>' : '<div class="tw-thumb tw-w">W</div>';
    return '<div class="tw tw-wiki">' + art + '<div class="tw-wbody"><div class="tw-wtitle">' + esc(v.title) + "</div>" + (v.tagline ? '<div class="tw-wtag">' + esc(v.tagline) + "</div>" : "") + '<p>' + esc(v.extract) + '</p><a href="' + esc(v.url || "#") + '" target="_blank" rel="noopener"><i class="bi bi-wikipedia"></i> Read on Wikipedia <i class="bi bi-arrow-up-right"></i></a></div></div>';
  }

  /* ---------- photos ---------- */
  function photos(v) {
    var list = v.photos || []; if (!list.length) return '<div class="tw tw-empty"><i class="bi bi-image"></i> No photos came back.</div>';
    return '<div class="tw tw-film">' + list.map(function (p, i) {
      var rot = [-2.2, 1.6, -1, 2.4, -1.6, 1.1, -2, 1.5][i % 8];
      // data-src & co. are what the site's lightbox reads (js/site.js): clicking a photo opens it there, with "describe with AI".
      return '<button type="button" class="tw-frame" style="--i:' + i + ";--rot:" + rot + 'deg" data-src="' + esc(p.url) + '" data-title="' + esc(p.title || p.alt) + '" data-alt="' + esc(p.alt) + '" data-note="' + esc(p.cat || "") + '" data-n="' + String(i + 1).padStart(2, "0") + '" aria-label="Open ' + esc(p.title || p.alt) + '"><img alt="' + esc(p.alt) + '" src="' + esc(p.thumb) + '" data-fb="' + esc(p.url) + '" loading="lazy"><span class="tw-no">' + String(i + 1).padStart(2, "0") + "A</span></button>";
    }).join("") + "</div>";
  }

  /* ---------- Will ---------- */
  function about() {
    var p = (window.Nano && Nano.profile) || { now: [] };
    var chips = (p.now || []).map(function (n, i) { return '<span style="--i:' + i + '">' + esc(String(n.what).replace(/^Founding Backend Engineer at /, "Founding Backend Eng · ").replace(/^Founder of /, "Founder · ")) + "</span>"; }).join("") + '<span style="--i:2">Hire Dragons · 2019–25</span>';
    return '<div class="tw tw-id"><div class="tw-avatar"><img alt="" src="/assets/team/profile.webp"></div><div class="tw-idbody"><b>Will Mercer</b><small><i class="bi bi-geo-alt-fill"></i> ' + esc(p.location || "Louisiana") + '</small><div class="tw-chips">' + chips + "</div></div></div>";
  }

  /* ---------- visitor ---------- */
  function visitor(v) {
    var pages = v.pages || {}, keys = Object.keys(pages).sort(function (a, b) { return pages[b] - pages[a]; }).slice(0, 4), max = Math.max.apply(null, keys.map(function (k) { return pages[k]; }).concat([1]));
    var bars = keys.map(function (k, i) { return '<div class="tw-pg" style="--i:' + i + '"><span>' + esc(k === "/" ? "home" : k.slice(1)) + '</span><div><i style="--w:' + (pages[k] / max * 100) + '%"></i></div><em>' + pages[k] + "</em></div>"; }).join("");
    return '<div class="tw tw-vis"><div class="tw-tiles"><div><small>visits</small>' + count(v.visits) + '</div><div><small>page views</small>' + count(v.views || 0) + "</div>" + (v.favorite ? '<div><small>favourite</small><b class="t">' + esc(v.favorite) + "</b></div>" : "") + '</div><div class="tw-pgs">' + bars + "</div></div>";
  }

  /* ---------- search ---------- */
  function search(v) {
    var q = String(v.query || ""), hits = v.hits || [];
    if (!hits.length) return '<div class="tw tw-empty"><i class="bi bi-search"></i> No saved chat mentions “' + esc(q) + "”.</div>";
    var re = q ? new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig") : null;
    return '<div class="tw tw-hits">' + hits.map(function (h, i) { return '<div class="tw-hit" style="--i:' + i + '"><b><i class="bi bi-chat-left-text"></i> ' + esc(h.chat) + "</b><p>…" + (re ? esc(h.snippet).replace(re, "<mark>$1</mark>") : esc(h.snippet)) + "…</p></div>"; }).join("") + "</div>";
  }

  /* ---------- chat stats ---------- */
  function stats(v) {
    var pct = v.token_budget ? Math.min(100, v.tokens_used / v.token_budget * 100) : 0, hot = pct >= 80;
    return '<div class="tw tw-stats"><div class="tw-gauge' + (hot ? " hot" : "") + '"><svg viewBox="0 0 64 64"><circle class="bg" cx="32" cy="32" r="26"/><circle class="arc" cx="32" cy="32" r="26" style="--p:' + (pct * 1.634).toFixed(1) + '"/></svg><b>' + Math.round(pct) + '<small>%</small></b></div>' +
      '<div class="tw-tiles"><div><small>tokens used</small>' + count(v.tokens_used || 0) + '</div><div><small>budget</small>' + count(v.token_budget || 0) + '</div><div><small>messages</small>' + count(v.messages || 0) + '</div><div><small>compacted</small>' + count(v.compactions || 0) + "×</div></div></div>";
  }

  UI.esc = esc; UI.num = num; UI.decs = decs; UI.count = count;
  var RUN = {};
  /** js/nano-tool-ui-extra.js registers a tool's card (render) and, optionally, its "working…" animation (run). */
  UI.add = function (name, render, run) { W[name] = render; if (run) RUN[name] = run; };
  var W = { calculator: calc, datetime: clock, convert_units: conv, weather: weather, wikipedia: wiki, portfolio_photos: photos, about_will: about, visitor_info: visitor, search_chats: search, chat_stats: stats };

  /* ---------- while it runs ---------- */
  Object.assign(RUN, {
    calculator: '<div class="tw tw-calc"><div class="tw-lcd"><div class="tw-expr think"><span>calculating</span></div><div class="tw-res"><span class="tw-eq">=</span><b class="blink">…</b></div></div></div>',
    datetime: '<div class="tw tw-clock"><div class="tw-face spin">' + Array.apply(null, Array(12)).map(function (_, i) { return '<i style="--r:' + i * 30 + 'deg"' + (i % 3 === 0 ? ' class="q"' : "") + "></i>"; }).join("") + '<i class="tw-h" style="--a:0deg"></i><i class="tw-m" style="--a:0deg"></i><i class="tw-s" style="--a:0deg"></i><b class="tw-pin"></b></div><div class="tw-digital"><div class="tw-skel"></div><div class="tw-skel s"></div></div></div>',
    convert_units: '<div class="tw tw-conv run"><div class="tw-side"><b>···</b></div><div class="tw-bridge"><i></i><em></em><i class="bi bi-chevron-double-right"></i></div><div class="tw-side to"><b>···</b></div></div>',
    weather: '<div class="tw tw-wx sky-cloud run"><section class="tw-wmain"><div class="tw-wnow"><div class="tw-skel s"></div><div class="tw-skel w"></div><div class="tw-skel s"></div></div><div class="tw-sky"><div class="sk-cloud"><i></i><i></i><i></i></div></div></section></div>',
    wikipedia: '<div class="tw tw-wiki run"><div class="tw-thumb tw-w spin"><i class="bi bi-globe2"></i></div><div class="tw-wbody"><div class="tw-skel w"></div><div class="tw-skel"></div><div class="tw-skel"></div><div class="tw-skel s"></div></div></div>',
    portfolio_photos: '<div class="tw tw-film run">' + [0, 1, 2].map(function (i) { return '<span class="tw-frame ghost" style="--i:' + i + '"></span>'; }).join("") + "</div>",
    about_will: '<div class="tw tw-id run"><div class="tw-avatar"></div><div class="tw-idbody"><div class="tw-skel w"></div><div class="tw-skel s"></div></div></div>',
    visitor_info: '<div class="tw tw-vis run"><div class="tw-tiles"><div><div class="tw-skel"></div></div><div><div class="tw-skel"></div></div></div></div>',
    search_chats: '<div class="tw tw-hits run"><div class="tw-hit"><div class="tw-skel w"></div><div class="tw-skel"></div></div><div class="tw-scan"></div></div>',
    chat_stats: '<div class="tw tw-stats run"><div class="tw-gauge"><svg viewBox="0 0 64 64"><circle class="bg" cx="32" cy="32" r="26"/></svg><b class="blink">…</b></div><div class="tw-tiles"><div><div class="tw-skel"></div></div><div><div class="tw-skel"></div></div></div></div>'
  });

  /* ---------- a question the tool can't answer by itself ---------- */
  function ask(c) {
    var why = (c.ask && c.ask.message) || "A place is needed.";
    return '<div class="tw tw-ask' + (c.answered ? " done" : "") + '"><div class="tw-askhead"><i class="bi bi-geo-alt-fill"></i><div><b>Where should I check?</b><small>' + esc(why) + " Type a place, or share your location.</small></div></div>" +
      (c.answered ? '<div class="tw-askdone"><i class="bi bi-check2"></i> You answered below.</div>' :
        '<form class="tw-askform"><input type="text" name="place" placeholder="City, e.g. Hammond, Louisiana" autocomplete="off" aria-label="Place"><button type="submit" class="tw-btn p">Check</button><button type="button" class="tw-btn tw-geo"><i class="bi bi-crosshair"></i> Use my location</button></form><div class="tw-askmsg" aria-live="polite"></div>') + "</div>";
  }
  UI.widget = function (c) {
    if (c.st === "ask") return ask(c);
    if (c.st === "err") return '<div class="tw tw-err"><i class="bi bi-exclamation-triangle"></i><span>' + esc(c.error || "Something went wrong.") + "</span></div>";
    if (c.st === "run") return RUN[c.name] || '<div class="tw tw-empty"><span class="g-mini-spin"></span> working…</div>';
    var f = W[c.name]; if (!f || !c.view) return c.brief ? '<div class="tw tw-empty"><i class="bi bi-check2"></i> ' + esc(c.brief) + "</div>" : "";
    try { return f(c.view, c); } catch (e) { return c.brief ? '<div class="tw tw-empty">' + esc(c.brief) + "</div>" : ""; }
  };

  /** Counts numbers up from zero inside freshly drawn (not "still") cards. */
  UI.animate = function (root) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    [].slice.call(root.querySelectorAll(".g-calls:not(.still) [data-count]:not([data-done])")).forEach(function (el) {
      el.setAttribute("data-done", "1"); var to = parseFloat(el.dataset.count), dec = +el.dataset.dec || 0, t0 = performance.now(), dur = 900, delay = 250;
      if (!isFinite(to)) return; el.textContent = num(0, dec);
      (function tick(now) {
        var t = Math.max(0, Math.min(1, (now - t0 - delay) / dur)), e = 1 - Math.pow(1 - t, 3);
        el.textContent = num(to * e, dec); if (t < 1) requestAnimationFrame(tick); else el.textContent = num(to, dec);
      })(t0);
    });
  };
})();
