/* NanoToolUI, part two: the card each new tool draws (see js/nano-tools-extra.js for the tools, css/tools.css for the look).
   A card is built only from the small `view` object its tool kept, so it can be redrawn from a saved chat without calling anything again.
   Live things (the timer, the page-opening countdown, the audio button, copy buttons) are wired once, by delegation, at the bottom. */
(function () {
  "use strict";
  var UI = window.NanoToolUI; if (!UI) return;
  var esc = UI.esc, count = UI.count;
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function skel(cls, rows) { var h = ""; for (var i = 0; i < (rows || 2); i++) h += '<div class="tw-skel' + (i === 1 ? " s" : i === 0 ? " w" : "") + '"></div>'; return '<div class="tw ' + cls + ' run">' + h + "</div>"; }
  function chip(label, value, icon) { return '<span class="tw-ch"><i class="bi bi-' + icon + '"></i>' + (label ? "<em>" + esc(label) + "</em>" : "") + esc(value) + "</span>"; }

  /* ---------- timer / stopwatch ---------- */
  function timer(v) {
    var cd = v.kind === "countdown";
    return '<div class="tw tw-timer" data-id="' + esc(v.id) + '" data-kind="' + esc(v.kind) + '" data-start="' + (+v.start || 0) + '" data-total="' + (+v.seconds || 0) + '">' +
      '<div class="tw-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="bg" cx="50" cy="50" r="44"/><circle class="arc" cx="50" cy="50" r="44"/></svg><div class="tw-tdig"><b>--:--</b><small></small></div></div>' +
      '<div class="tw-tbody"><div class="tw-tlabel">' + esc(v.label || (cd ? "Countdown" : "Stopwatch")) + '</div><div class="tw-tsub" aria-live="polite">…</div>' +
      '<div class="tw-tbtns"><button type="button" class="tw-btn" data-t="pause"><i class="bi bi-pause-fill"></i> <span>Pause</span></button>' + (cd ? '<button type="button" class="tw-btn" data-t="add"><i class="bi bi-plus-lg"></i> 1 min</button>' : "") + '<button type="button" class="tw-btn" data-t="reset"><i class="bi bi-arrow-counterclockwise"></i> Reset</button></div></div></div>';
  }
  var TS = {};
  function tstate(id) { return TS[id] || (TS[id] = { shift: 0, paused: 0, add: 0, rang: false }); }
  function fmt(sec, hours) { sec = Math.max(0, Math.floor(sec)); var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return (h || hours ? h + ":" + pad(m) : m) + ":" + pad(s); }
  function chime() {
    try { var AC = window.AudioContext || window.webkitAudioContext, c = new AC(); [0, .28, .56].forEach(function (t) { var o = c.createOscillator(), g = c.createGain(); o.type = "sine"; o.frequency.value = 880; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(.0001, c.currentTime + t); g.gain.exponentialRampToValueAtTime(.25, c.currentTime + t + .02); g.gain.exponentialRampToValueAtTime(.0001, c.currentTime + t + .24); o.start(c.currentTime + t); o.stop(c.currentTime + t + .26); }); setTimeout(function () { c.close(); }, 1500); } catch (e) {}
  }
  function tick() {
    var els = document.querySelectorAll(".tw-timer"); if (!els.length) return;
    [].forEach.call(els, function (el) {
      var id = el.dataset.id, s = tstate(id), total = +el.dataset.total, start = +el.dataset.start, cd = el.dataset.kind === "countdown", now = s.paused || Date.now(), elapsed = (now - start - s.shift) / 1000;
      var b = el.querySelector(".tw-tdig b"), small = el.querySelector(".tw-tdig small"), arc = el.querySelector(".arc"), sub = el.querySelector(".tw-tsub"), pb = el.querySelector('[data-t="pause"]'), C = 276.46;
      if (cd) {
        var left = total + s.add - elapsed, done = left <= 0;
        b.textContent = fmt(Math.ceil(left), total >= 3600); small.textContent = done ? "done" : "left"; arc.style.strokeDashoffset = (C * (1 - Math.max(0, Math.min(1, left / (total + s.add))))).toFixed(1);
        sub.textContent = done ? "Finished " + new Date(start + (total + s.add) * 1000 + s.shift).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : (s.paused ? "Paused" : "Ends at " + new Date(start + (total + s.add) * 1000 + s.shift + (s.paused ? 0 : 0)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
        el.classList.toggle("done", done); pb.disabled = done;
        if (done && !s.rang) { s.rang = true; if (Date.now() - (start + (total + s.add) * 1000 + s.shift) < 15000) { chime(); el.classList.add("ring"); } }
      } else {
        b.textContent = fmt(elapsed, false); small.textContent = "elapsed"; arc.style.strokeDashoffset = (C * (1 - (elapsed % 60) / 60)).toFixed(1); sub.textContent = s.paused ? "Paused" : "Running"; el.classList.remove("done");
      }
      el.classList.toggle("paused", !!s.paused); pb.querySelector("span").textContent = s.paused ? "Resume" : "Pause"; pb.querySelector("i").className = "bi bi-" + (s.paused ? "play-fill" : "pause-fill");
    });
  }
  setInterval(tick, 250);

  /* ---------- random ---------- */
  var PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
  function random(v) {
    var k = v.kind, i;
    if (k === "dice") {
      var h = v.rolls.map(function (n, ix) {
        if (v.sides === 6) { var cells = ""; for (i = 1; i <= 9; i++) cells += "<s" + (PIPS[n].indexOf(i) > -1 ? ' class="on"' : "") + "></s>"; return '<div class="tw-die" style="--i:' + ix + '" role="img" aria-label="' + n + '">' + cells + "</div>"; }
        return '<div class="tw-die n" style="--i:' + ix + '"><b>' + n + "</b><small>d" + v.sides + "</small></div>";
      }).join("");
      return '<div class="tw tw-dice"><div class="tw-dicerow">' + h + "</div>" + (v.rolls.length > 1 ? '<div class="tw-dtot"><small>total</small>' + count(v.total) + "</div>" : "") + "</div>";
    }
    if (k === "coin") return '<div class="tw tw-coins">' + v.flips.map(function (f, ix) { return '<div class="tw-coinbox" style="--i:' + ix + '"><div class="tw-coin ' + f + '"><i class="h">H</i><i class="t">T</i></div><span>' + f + "</span></div>"; }).join("") + "</div>";
    if (k === "number") return '<div class="tw tw-num"><div class="tw-bignum">' + count(v.value) + '</div><div class="tw-range-chip">between ' + esc(v.min) + " and " + esc(v.max) + "</div></div>";
    if (k === "pick") return '<div class="tw tw-pick">' + v.items.map(function (x, ix) { return '<span class="' + (ix === v.winner ? "win" : "") + '" style="--i:' + ix + '">' + (ix === v.winner ? '<i class="bi bi-stars"></i> ' : "") + esc(x) + "</span>"; }).join("") + "</div>";
    return '<div class="tw tw-pw"><code>' + esc(v.value) + '</code><button type="button" class="tw-btn" data-copy="' + esc(v.value) + '"><i class="bi bi-clipboard"></i> Copy</button>' + (v.bits ? '<div class="tw-meter" title="about ' + v.bits + ' bits"><i style="--w:' + Math.min(100, v.bits / 1.4) + '%"></i></div><small>' + v.length + " characters · about " + v.bits + " bits · made on this device</small>" : "<small>made on this device</small>") + "</div>";
  }

  /* ---------- color ---------- */
  function color(v) {
    function ctr(txt, on) { var m = String(txt).match(/^([\d.]+):1 \((.+)\)$/) || [0, "", ""]; return '<span class="tw-cc ' + (m[2] === "fail" ? "bad" : "ok") + '" style="background:' + esc(v.hex) + ";color:" + on + '"><b>Aa</b> ' + esc(m[1]) + " · " + esc(m[2]) + "</span>"; }
    return '<div class="tw tw-color"><div class="tw-sw" style="background:' + esc(v.hex) + '"><span>' + esc(v.name || v.hex) + '</span></div><div class="tw-cbody"><div class="tw-vals">' +
      [["HEX", v.hex], ["RGB", v.rgb], ["HSL", v.hsl], ["CMYK", v.cmyk]].map(function (x) { return '<button type="button" data-copy="' + esc(x[1]) + '" title="Copy"><small>' + x[0] + "</small>" + esc(x[1]) + "</button>"; }).join("") + '</div><div class="tw-ctr">' + ctr(v.w, "#fff") + ctr(v.b, "#000") + '</div><div class="tw-pal">' + v.pal.map(function (c, i) { return '<button type="button" data-copy="' + esc(c) + '" style="--i:' + i + ";background:" + esc(c) + '" title="' + esc(c) + '" aria-label="Copy ' + esc(c) + '"></button>'; }).join("") + "</div></div></div>";
  }

  /* ---------- text stats ---------- */
  function textStats(v) {
    return '<div class="tw tw-ts"><div class="tw-tiles"><div><small>words</small>' + count(v.words) + "</div><div><small>characters</small>" + count(v.chars) + "</div><div><small>sentences</small>" + count(v.sentences) + "</div><div><small>read</small>" + count(v.read) + "<small> min</small></div></div>" +
      (v.top && v.top.length ? '<div class="tw-chips tw-top">' + v.top.map(function (t, i) { return '<span style="--i:' + i + '">' + esc(t) + "</span>"; }).join("") + "</div>" : "") +
      (v.out ? '<div class="tw-out"><div class="tw-outh"><small>' + esc(String(v.action).replace(/_/g, " ")) + '</small><button type="button" class="tw-btn" data-copy="' + esc(v.out) + '"><i class="bi bi-clipboard"></i> Copy</button></div><pre>' + esc(v.out) + (v.more ? "\n…" : "") + "</pre></div>" : "") + "</div>";
  }

  /* ---------- date math ---------- */
  var MS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function leaf(iso, wk, tag) { var p = iso.split("-"); return '<div class="tw-leaf"><i>' + MS[+p[1] - 1] + "</i><b>" + (+p[2]) + "</b><small>" + esc(wk) + "</small><em>" + p[0] + "</em>" + (tag ? '<u>' + esc(tag) + "</u>" : "") + "</div>"; }
  function dateMath(v) {
    var mid;
    if (v.result) return '<div class="tw tw-dm">' + leaf(v.date, v.weekday) + '<div class="tw-dmid"><b>+ ' + esc(v.added) + '</b><i class="bi bi-arrow-right"></i></div>' + leaf(v.result.date, v.result.weekday, v.result.days_from_today === 0 ? "today" : "") + "</div>";
    if (v.other) { var n = Math.abs(v.days_between); return '<div class="tw tw-dm">' + leaf(v.date, v.weekday) + '<div class="tw-dmid"><b>' + count(n) + '</b><small>days</small><i class="bi bi-arrow-' + (v.days_between < 0 ? "left" : "right") + '"></i><small>' + esc(v.weeks_between) + " weeks</small></div>" + leaf(v.other.date, v.other.weekday) + "</div>"; }
    mid = '<div class="tw-dmid"><b>' + esc(v.relative) + "</b><small>day " + v.day_of_year + " · week " + v.iso_week + (v.leap_year ? " · leap year" : "") + "</small></div>";
    return '<div class="tw tw-dm">' + leaf(v.date, v.weekday, v.days_from_today === 0 ? "today" : "") + mid + "</div>";
  }

  /* ---------- exif ---------- */
  function exif(v) {
    var img = v.thumb ? '<img alt="" src="' + esc(v.thumb) + '">' : '<i class="bi bi-camera2 big"></i>';
    if (v.none) return '<div class="tw tw-exif"><div class="tw-vf">' + img + '</div><div class="tw-exinfo"><b>No camera metadata</b><small>' + esc(v.file) + (v.dim ? " · " + esc(v.dim) : "") + '</small><p>Screenshots, PNGs and photos that were re-saved or shared through apps usually have it stripped.</p></div></div>';
    var hud = [v.s, v.f, v.iso ? "ISO " + v.iso : ""].filter(Boolean).map(function (x, i) { return '<span style="--i:' + i + '">' + esc(String(x).replace(/ s$/, "")) + "</span>"; }).join("");
    var chips = [v.mm && ["", v.mm, "arrows-angle-expand"], v.mm35 && ["35mm eq.", v.mm35, "aspect-ratio"], v.ev && ["", v.ev, "plus-slash-minus"], v.flash && ["flash", v.flash, "lightning-charge"], v.taken && ["", v.taken, "calendar3"], v.dim && ["", v.dim, "arrows-fullscreen"], v.gps && ["", "location saved in file", "geo-alt"]].filter(Boolean);
    return '<div class="tw tw-exif"><div class="tw-vf">' + img + '<b class="tw-focus"></b><div class="tw-hud">' + hud + '</div></div><div class="tw-exinfo"><b>' + esc(v.cam || "Unknown camera") + "</b><small>" + esc(v.lens || v.file || "") + '</small><div class="tw-chips">' + chips.map(function (c) { return chip(c[0], c[1], c[2]); }).join("") + "</div></div></div>";
  }

  var stat = UI.stat;

  /* ---------- golden hour ---------- */
  function goldenHour(v, inl) {
    var sub = inl ? v.long : v.place + " · " + v.long;
    if (!v.m) return UI.sec("tw-gh", "sunrise", "Golden hour", sub, '<p class="tw-note">' + (v.polar === "day" ? "The sun doesn’t set here on this date — midnight sun — so there is no golden hour in the usual sense." : "The sun doesn’t rise here on this date — polar night.") + "</p>");
    var m = v.m, pc = function (x) { return Math.max(0, Math.min(100, x / 14.4)).toFixed(2) + "%"; };
    var seg = function (cls, a, i) { return a ? '<i class="' + cls + '" style="left:' + pc(a[0]) + ";width:" + (Math.max(0, a[1] - a[0]) / 14.4).toFixed(2) + '%;--i:' + i + '"></i>' : ""; };
    var track = '<div class="tw-tl"><div class="tw-tl-track"><i class="day" style="left:' + pc(m.rise) + ";width:" + ((m.set - m.rise) / 14.4).toFixed(2) + '%"></i>' + seg("blue", m.bAm, 1) + seg("gold", m.gAm, 2) + seg("gold", m.gPm, 3) + seg("blue", m.bPm, 4) +
      (v.isNow != null ? '<u class="now" style="left:' + pc(v.isNow) + '" title="now"></u>' : "") + '</div><div class="tw-tl-ticks"><span>12a</span><span>6a</span><span>noon</span><span>6p</span><span>12a</span></div></div>';
    var big = '<div class="tw-sstats">' + stat("Sunrise", esc(v.t.rise)) + stat("Solar noon", esc(v.t.noon)) + stat("Sunset", esc(v.t.set)) + stat("Daylight", esc(v.len)) + "</div>";
    function cell(cls, name, t) { return t ? '<div class="tw-hr ' + cls + '"><small><i></i>' + name + "</small><b>" + esc(t) + "</b></div>" : ""; }
    var hrs = cell("gold", "Golden · AM", v.t.gAm) + cell("gold", "Golden · PM", v.t.gPm) + cell("blue", "Blue · AM", v.t.bAm) + cell("blue", "Blue · PM", v.t.bPm);
    return UI.sec("tw-gh", "sunrise", "Golden hour", sub, track + big + (hrs ? '<div class="tw-hrs">' + hrs + "</div>" : ""));
  }

  /* ---------- moon & tides ---------- */
  function moonSvg(p, north) {
    var r = 40, rx = Math.abs(Math.cos(2 * Math.PI * p)) * r, waxing = p < .5, crescent = p < .25 || p > .75, ts = waxing ? (crescent ? 0 : 1) : (crescent ? 1 : 0);
    return '<svg class="tw-moonsvg" viewBox="0 0 100 100" aria-hidden="true"><defs><radialGradient id="mg" cx="38%" cy="34%" r="75%"><stop offset="0" stop-color="#fffdf2"/><stop offset="1" stop-color="#d9d2b4"/></radialGradient></defs><circle cx="50" cy="50" r="40" class="dk"/><path class="lit" d="M50,10 A40,40 0 0 ' + (waxing ? 1 : 0) + " 50,90 A" + rx.toFixed(2) + ",40 0 0 " + ts + ' 50,10 Z"' + (north ? "" : ' transform="rotate(180 50 50)"') + "/></svg>";
  }
  /** Sea level over the day as a soft area chart; the highs and lows sit on it as dots (HTML, so they stay round when the chart stretches). */
  function tideChart(ex) {
    var pts = ex.map(function (e) { return { x: e.m / 1440 * 200, f: e.ft, hi: e.hi }; }), fs = pts.map(function (p) { return p.f; }), lo = Math.min.apply(null, fs), hi = Math.max.apply(null, fs), sp = hi - lo || 1, H = 56, y = function (f) { return 8 + (1 - (f - lo) / sp) * (H - 20); };
    var first = pts[0], last = pts[pts.length - 1], seq = [{ x: first.x - 80, y: y(first.hi ? lo : hi) }].concat(pts.map(function (p) { return { x: p.x, y: y(p.f) }; }), [{ x: last.x + 80, y: y(last.hi ? lo : hi) }]), d = "", i, s;
    for (i = 0; i < seq.length - 1; i++) for (s = 0; s <= 14; s++) { var t = s / 14, e = (1 - Math.cos(Math.PI * t)) / 2; d += (d ? "L" : "M") + (seq[i].x + (seq[i + 1].x - seq[i].x) * t).toFixed(1) + "," + (seq[i].y + (seq[i + 1].y - seq[i].y) * e).toFixed(1); }
    var dots = pts.map(function (p, k) { return '<i class="' + (p.hi ? "hi" : "lo") + '" style="left:' + (p.x / 2).toFixed(2) + "%;top:" + (y(p.f) / H * 100).toFixed(2) + "%;--i:" + k + '"></i>'; }).join("");
    return '<div class="tw-tide"><div class="tw-tide-plot"><svg viewBox="0 0 200 ' + H + '" preserveAspectRatio="none" aria-hidden="true"><path class="fill" d="' + d + "L280," + H + "L-80," + H + 'Z"/><path class="ln" d="' + d + '"/></svg>' + dots + '</div><div class="tw-tl-ticks"><span>12a</span><span>6a</span><span>noon</span><span>6p</span><span>12a</span></div></div>';
  }
  function moon(v, inl) {
    var name = String(v.name).replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }), label = v.tides ? "Moon &amp; tides" : "Moon", sub = inl ? v.long : v.place + " · " + v.long;
    var cycle = '<div class="tw-cyc" title="Day ' + Math.round(v.age) + ' of 29.5"><i style="--p:' + Math.max(0, Math.min(100, v.age / 29.53 * 100)).toFixed(1) + '%"></i></div>';
    var top = '<div class="tw-mtop">' + moonSvg(v.phase, v.north) + '<div class="tw-minfo"><b>' + esc(name) + "</b><small>" + count(v.lit) + "% lit · day " + Math.round(v.age) + " of 29.5</small>" + cycle + '</div></div><div class="tw-sstats tw-mnext">' + stat("Next full", esc(v.full || "—")) + stat("Next new", esc(v.nw || "—")) + "</div>";
    var tides = v.tides ? tideChart(v.tides) + '<div class="tw-hrs tw-tlist">' + v.tides.map(function (e) { return '<div class="tw-hr ' + (e.hi ? "hi" : "lo") + '"><small><i class="bi bi-arrow-' + (e.hi ? "up" : "down") + '"></i>' + (e.hi ? "High" : "Low") + "</small><b>" + esc(e.t) + "<em>" + (e.ft > 0 ? "+" : "") + e.ft + " ft</em></b></div>"; }).join("") + "</div>" : '<p class="tw-note"><i class="bi bi-water"></i> ' + esc(v.tideNote || "") + "</p>";
    return UI.sec("tw-moon", "moon-stars", label, sub, top + tides);
  }

  /* ---------- air quality ---------- */
  var AQC = ["#3bb273", "#e8c53a", "#f08c3b", "#e5484d", "#9b5de5", "#8c2f4a"], AQLO = [0, 50, 100, 150, 200, 300, 500];
  function aqLevel(a) { for (var j = 0; j < 6; j++) if (a <= AQLO[j + 1]) return j; return 5; }
  function aqPos(aqi) { var l = aqLevel(aqi); return Math.min(1, (l + Math.min(1, (aqi - AQLO[l]) / (AQLO[l + 1] - AQLO[l]))) / 6); }
  function airQuality(v, inl) {
    var col = AQC[Math.min(5, v.level)], pos = (aqPos(v.aqi) * 100).toFixed(1);
    var spec = '<div class="tw-spec"><div class="tw-spec-bar">' + AQC.map(function (c, i) { return '<i style="--c:' + c + ";--i:" + i + '"></i>'; }).join("") + '</div><b class="mark" style="--p:' + pos + "%;--c:" + col + '"></b><div class="tw-spec-l"><span>0</span><span>50</span><span>100</span><span>150</span><span>200</span><span>300+</span></div></div>';
    var gases = [["PM2.5", v.pm25], ["PM10", v.pm10], ["Ozone", v.o3], ["NO₂", v.no2]].filter(function (x) { return x[1] != null; }).map(function (x) { return stat(x[0], Math.round(x[1] * 10) / 10 + "<em> µg/m³</em>"); }).join("");
    var nx = (v.next || []), bars = nx.map(function (a, k) { return a == null ? "" : '<i style="--h:' + Math.max(8, Math.min(100, a / 1.5)) + "%;--c:" + AQC[aqLevel(a)] + ";--i:" + k + '"' + (k === (v.peakAt != null ? v.peakAt : 0) ? ' class="now"' : "") + ' title="' + esc(a) + '"></i>'; }).join("");
    var head = '<div class="tw-aqhead"><div class="tw-aqv" style="color:' + col + '">' + count(v.aqi) + "<small>US AQI</small></div><div><b style=\"color:" + col + '">' + esc(v.cat) + "</b><p>" + esc(v.advice) + "</p>" + (v.main ? '<span class="tw-ch"><i class="bi bi-exclamation-circle"></i>mostly ' + esc(v.main) + "</span>" : "") + "</div></div>";
    return UI.sec("tw-aq", "wind", "Air quality", v.peak ? (inl ? "Forecast · daily peak" : v.place + " · " + v.long + " · peak") : inl ? "US AQI" : v.place, head + spec + (gases ? '<div class="tw-sstats tw-gas">' + gases + "</div>" : "") + (bars ? '<div class="tw-fc"><div class="tw-fc-bars">' + bars + '</div><div class="tw-tl-ticks">' + (v.peak ? "<span>12a</span><span>noon</span><span>11p</span>" : "<span>now</span><span>+12 h</span><span>+24 h</span>") + '</div></div>' : ""));
  }
  UI.sub.golden_hour = goldenHour; UI.sub.air_quality = airQuality; UI.sub.sun_moon = moon;

  /* ---------- site search / resume / pages / theme ---------- */
  function siteSearch(v) {
    var re = v.words && v.words.length ? new RegExp("(" + v.words.map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }).join("|") + ")", "ig") : null;
    return '<div class="tw tw-hits">' + v.hits.map(function (h, i) { return '<a class="tw-hit tw-link" style="--i:' + i + '" href="' + esc(h.path) + '"><b><span class="tw-pg-chip">' + esc(h.page) + "</span> " + esc(h.where) + "<i class=\"bi bi-arrow-right-short\"></i></b><p>" + (re ? esc(h.text).replace(re, "<mark>$1</mark>") : esc(h.text)) + "</p></a>"; }).join("") + "</div>";
  }
  function resume(v) {
    var jobs = (v.jobs || []).map(function (j, i) { return '<div class="tw-job" style="--i:' + i + '"><div class="tw-jtop"><code>' + esc(j.commit) + "</code><span>" + esc(j.from) + " → " + esc(j.to) + "</span>" + (j.current ? '<em><i class="dot on"></i> current</em>' : "") + "</div><b>" + esc(j.role) + "</b><small>" + esc(j.company) + (j.place ? " · " + esc(j.place) : "") + "</small><ul>" + j.bullets.map(function (b) { return "<li>" + esc(b) + "</li>"; }).join("") + "</ul></div>"; }).join("");
    var sk = (v.skills || []).map(function (s, i) { return '<div class="tw-skg" style="--i:' + i + '"><small>' + esc(s.group) + '</small><div class="tw-chips">' + s.items.map(function (x) { return "<span>" + esc(x) + "</span>"; }).join("") + "</div></div>"; }).join("");
    return '<div class="tw tw-resume">' + jobs + sk + '<a class="tw-link tw-more" href="/resume">Open the full resume <i class="bi bi-arrow-right-short"></i></a></div>';
  }
  function openPage(v) {
    var id = "np" + (v.id || v.name);
    return '<div class="tw tw-nav" data-go="' + esc(v.path) + '" data-ext="' + (v.external ? 1 : 0) + '" data-here="' + (v.here ? 1 : 0) + '" data-id="' + esc(id) + '"><i class="bi bi-' + esc(v.icon) + ' big"></i><div class="tw-navt"><b>' + esc(v.name) + "</b><small>" + esc(v.external ? v.path.replace(/^https?:\/\//, "") : v.path) + '</small></div><div class="tw-navbtns">' +
      (v.here ? '<span class="tw-askdone"><i class="bi bi-check2"></i> You’re already here</span>' : '<a class="tw-btn p" href="' + esc(v.path) + '"' + (v.external ? ' target="_blank" rel="noopener"' : "") + '>' + (v.external ? "Open" : "Go now") + ' <i class="bi bi-arrow-right"></i></a>' + (v.external ? "" : '<button type="button" class="tw-btn" data-navcancel>Stay here</button>')) + "</div>" +
      (v.here || v.external ? "" : '<div class="tw-navbar"><i></i></div>') + "</div>";
  }
  function theme(v) {
    return '<div class="tw tw-theme ' + (v.theme === "dark" ? "to-dark" : "to-light") + '"><div class="tw-tpill"><i class="bi bi-sun-fill"></i><i class="bi bi-moon-stars-fill"></i><b></b></div><div><b>' + (v.changed ? "Switched to " + esc(v.theme) + " mode" : "Already in " + esc(v.theme) + " mode") + "</b>" + (v.changed ? "<small>Saved for next time</small>" : "") + "</div></div>";
  }

  /* ---------- github / currency / dictionary ---------- */
  var LANG = { JavaScript: "#f1e05a", TypeScript: "#3178c6", PHP: "#8892bf", Python: "#3572a5", HTML: "#e34c26", CSS: "#a56de2", Shell: "#89e051", Go: "#00add8", Rust: "#dea584", Java: "#b07219", Kotlin: "#a97bff", Swift: "#f05138", Blade: "#f7523f", Vue: "#41b883", Dockerfile: "#384d54" };
  function github(v) {
    var repos = (v.list || []).map(function (r, i) { return '<a class="tw-repo tw-link" style="--i:' + i + '" href="' + esc(r.h) + '" target="_blank" rel="noopener"><b>' + esc(r.n) + "</b>" + (r.d ? "<p>" + esc(r.d) + "</p>" : "") + "<small>" + (r.l ? '<span><i class="ld" style="background:' + (LANG[r.l] || "var(--muted)") + '"></i>' + esc(r.l) + "</span>" : "") + (r.s ? '<span><i class="bi bi-star"></i>' + esc(r.s) + "</span>" : "") + "<span>" + esc(r.u) + "</span></small></a>"; }).join("");
    var acts = (v.acts || []).map(function (a, i) { return '<li style="--i:' + i + '"><i class="bi bi-circle-fill"></i><span><b>' + esc(a.r) + "</b> " + esc(a.w) + "</span><time>" + esc(a.t) + "</time></li>"; }).join("");
    return '<div class="tw tw-gh2"><a class="tw-ghead tw-link" href="' + esc(v.url) + '" target="_blank" rel="noopener"><img alt="" src="' + esc(v.avatar) + '"><div><b>' + esc(v.name) + "</b><small>@" + esc(v.user) + (v.bio ? " · " + esc(v.bio) : "") + '</small></div><div class="tw-ghs"><span>' + count(v.repos) + "<small>repos</small></span><span>" + count(v.followers) + "<small>followers</small></span></div></a>" + (repos ? '<div class="tw-repos">' + repos + "</div>" : "") + (acts ? '<ul class="tw-acts"><li class="h">Recent activity</li>' + acts + "</ul>" : "") + "</div>";
  }
  function spark(s) {
    if (!s || s.length < 3) return ""; var lo = Math.min.apply(null, s), hi = Math.max.apply(null, s), sp = hi - lo || 1, pts = s.map(function (x, i) { return (i / (s.length - 1) * 200).toFixed(1) + "," + (4 + (1 - (x - lo) / sp) * 32).toFixed(1); }).join(" ");
    return '<svg class="tw-spark" viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,40 ' + pts + ' 200,40"/><polyline points="' + pts + '"/></svg>';
  }
  function currency(v) {
    var fmt = function (n) { return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }); };
    return '<div class="tw tw-cur"><div class="tw-conv"><div class="tw-side"><b>' + esc(fmt(v.amount)) + "</b><span>" + esc(v.from) + '</span></div><div class="tw-bridge"><i></i><em></em><i class="bi bi-chevron-double-right"></i></div><div class="tw-side to">' + count(v.result) + "<span>" + esc(v.to) + "</span></div></div>" +
      '<div class="tw-curm"><span>1 ' + esc(v.from) + " = " + esc(v.rate) + " " + esc(v.to) + "</span>" + (v.date ? "<span>ECB · " + esc(v.date) + "</span>" : "") + (v.ch != null ? '<span class="' + (v.ch >= 0 ? "up" : "dn") + '"><i class="bi bi-graph-' + (v.ch >= 0 ? "up" : "down") + '-arrow"></i> ' + (v.ch >= 0 ? "+" : "") + esc(v.ch) + "% / 30 days</span>" : "") + "</div>" + spark(v.series) + "</div>";
  }
  function define(v) {
    return '<div class="tw tw-def"><div class="tw-dh"><div><b>' + esc(v.word) + "</b>" + (v.ph ? "<small>" + esc(v.ph) + "</small>" : "") + "</div>" + (v.audio ? '<button type="button" class="tw-btn tw-say" data-audio="' + esc(v.audio) + '" aria-label="Hear it"><i class="bi bi-volume-up-fill"></i></button>' : "") + "</div>" +
      v.m.map(function (m, i) { return '<div class="tw-dm1" style="--i:' + i + '"><em>' + esc(m.pos) + "</em><ol>" + m.defs.map(function (d) { return "<li>" + esc(d.d) + (d.e ? "<q>" + esc(d.e) + "</q>" : "") + "</li>"; }).join("") + "</ol>" + (m.syn && m.syn.length ? '<div class="tw-chips">' + m.syn.map(function (s) { return "<span>" + esc(s) + "</span>"; }).join("") + "</div>" : "") + "</div>"; }).join("") + "</div>";
  }

  /* ---------- register ---------- */
  UI.add("timer", timer);
  UI.add("random", random, '<div class="tw tw-dice run"><div class="tw-dicerow"><div class="tw-die ghost"></div><div class="tw-die ghost"></div></div></div>');
  UI.add("color", color, skel("tw-color", 3));
  UI.add("text_stats", textStats, skel("tw-ts", 3));
  UI.add("date_math", dateMath, skel("tw-dm", 2));
  UI.add("exif_peek", exif, '<div class="tw tw-exif run"><div class="tw-vf"><i class="bi bi-camera2 big"></i><b class="tw-focus"></b></div><div class="tw-exinfo"><div class="tw-skel w"></div><div class="tw-skel s"></div></div></div>');
  UI.add("golden_hour", UI.card(goldenHour), '<div class="tw tw-card run"><div class="tw-skel w"></div><div class="tw-skel s"></div><div class="tw-skel"></div></div>');
  UI.add("sun_moon", UI.card(moon), '<div class="tw tw-card run"><div class="tw-skel w"></div><div class="tw-skel s"></div><div class="tw-skel"></div></div>');
  UI.add("air_quality", UI.card(airQuality), '<div class="tw tw-card run"><div class="tw-skel w"></div><div class="tw-skel s"></div><div class="tw-skel"></div></div>');
  UI.add("site_search", siteSearch, '<div class="tw tw-hits run"><div class="tw-hit"><div class="tw-skel w"></div><div class="tw-skel"></div></div><div class="tw-scan"></div></div>');
  UI.add("resume_query", resume, skel("tw-resume", 3));
  UI.add("open_page", openPage);
  UI.add("theme", theme);
  UI.add("github", github, skel("tw-gh2", 3));
  UI.add("currency", currency, '<div class="tw tw-cur"><div class="tw-conv run"><div class="tw-side"><b>···</b></div><div class="tw-bridge"><i></i><em></em><i class="bi bi-chevron-double-right"></i></div><div class="tw-side to"><b>···</b></div></div></div>');
  UI.add("define", define, skel("tw-def", 3));

  /* ---------- behaviour, wired once ---------- */
  function copy(text, btn) {
    function ok() { if (!btn) return; btn.classList.add("copied"); var h = btn.innerHTML; if (btn.dataset.h == null) btn.dataset.h = h; if (/Copy/.test(h) || btn.classList.contains("tw-btn")) btn.innerHTML = '<i class="bi bi-check2"></i> Copied'; setTimeout(function () { btn.classList.remove("copied"); if (btn.dataset.h != null) btn.innerHTML = btn.dataset.h; }, 1300); }
    try { navigator.clipboard.writeText(text).then(ok, ok); } catch (e) { ok(); }
  }
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("[data-copy]"); if (t) { copy(t.dataset.copy, t); return; }
    var tb = e.target.closest && e.target.closest(".tw-timer [data-t]");
    if (tb) {
      var el = tb.closest(".tw-timer"), s = tstate(el.dataset.id), a = tb.dataset.t;
      if (a === "pause") { if (s.paused) { s.shift += Date.now() - s.paused; s.paused = 0; } else s.paused = Date.now(); }
      else if (a === "add") { s.add += 60; s.rang = false; el.classList.remove("done", "ring"); }
      else if (a === "reset") { s.shift = Date.now() - (+el.dataset.start); s.paused = 0; s.add = 0; s.rang = false; el.classList.remove("done", "ring"); }
      tick(); return;
    }
    var sy = e.target.closest && e.target.closest("[data-audio]");
    if (sy) { try { if (window.NanoTools) NanoTools.log("api.dictionaryapi.dev", "pronunciation audio"); var au = new Audio(sy.dataset.audio); sy.classList.add("on"); au.addEventListener("ended", function () { sy.classList.remove("on"); }); au.addEventListener("error", function () { sy.classList.remove("on"); }); au.play().catch(function () { sy.classList.remove("on"); }); } catch (x) {} return; }
    var nc = e.target.closest && e.target.closest("[data-navcancel]"); if (nc) { var nv = nc.closest(".tw-nav"); nv.dataset.cancelled = "1"; nv.classList.add("stopped"); nc.outerHTML = '<span class="tw-askdone"><i class="bi bi-check2"></i> Staying here</span>'; }
  });
  /** A fresh "take me to…" card counts down and then goes there; a card loaded from a saved chat never does. */
  var base = UI.animate;
  UI.animate = function (root) {
    base(root); tick();   // draw a fresh timer's first frame at once instead of waiting for the next beat
    [].forEach.call(root.querySelectorAll(".g-calls:not(.still) .tw-nav[data-ext='0'][data-here='0']:not([data-armed])"), function (n) {
      n.setAttribute("data-armed", "1"); var key = "nano:nav:" + n.dataset.id, seen = false; try { seen = sessionStorage.getItem(key); sessionStorage.setItem(key, "1"); } catch (e) {} if (seen) { n.classList.add("stopped"); return; }
      setTimeout(function () { if (document.body.contains(n) && !n.dataset.cancelled) location.href = n.dataset.go; }, 1900);
    });
    [].forEach.call(root.querySelectorAll(".g-calls:not(.still) .tw-theme:not([data-done])"), function (n) { n.setAttribute("data-done", "1"); });
  };
})();
