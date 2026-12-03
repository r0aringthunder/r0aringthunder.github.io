/* NanoTools, part two: timer, random, color, text_stats, date_math, exif_peek, golden_hour, sun_moon, air_quality,
   site_search, open_page, theme, resume_query, github, currency, define.

   Each tool is registered with T.register() and brings its own pieces:
     run(args, ctx)  → the result the model sees (a string or a small JSON-safe object)
     view(result)    → what its card draws (js/nano-tool-ui-extra.js)
     brief(result)   → the few words on the card's status line
     direct(result)  → a ready-made markdown answer, so open models need no second pass
   and one function in T.heuristics that spots the tool's questions in plain text.

   golden_hour, air_quality and sun_moon are also "extras" of the weather tool: T.extra[name] does the work for both,
   so "weather and golden hour in Paris" is one card and "golden hour in Paris on Friday" is a card of its own. */
(function () {
  "use strict";
  var T = window.NanoTools; if (!T) return;
  var enc = encodeURIComponent, arg = T.arg, net = T.fetchJSON;
  var HOUR = 36e5, DAY = 864e5;
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function r1(n) { return Math.round(n * 10) / 10; }
  function titleCase(s) { return String(s).replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }); }
  function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
  /** A random integer in [0, n) from the browser's secure generator (no modulo bias). */
  function rnd(n) {
    var a = new Uint32Array(1), lim = Math.floor(4294967296 / n) * n;
    do { crypto.getRandomValues(a); } while (a[0] >= lim);
    return a[0] % n;
  }
  function withView(text, view) { if (text && typeof text === "object") Object.defineProperty(text, "_v", { value: view, enumerable: false }); return text; }
  function ymdIn(tz, d) {
    var p = {}; try { new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(d || new Date()).forEach(function (x) { if (x.type !== "literal") p[x.type] = +x.value; }); } catch (e) { var n = d || new Date(); return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() }; }
    return { y: p.year, m: p.month, d: p.day };
  }
  function iso(o) { return o.y + "-" + pad(o.m) + "-" + pad(o.d); }
  function fmtTime(d, tz) { try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(d); } catch (e) { return d.toISOString().slice(11, 16); } }
  function minsOfDay(d, tz) { var p = {}; try { new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(d).forEach(function (x) { if (x.type !== "literal") p[x.type] = +x.value; }); } catch (e) {} return (p.hour || 0) * 60 + (p.minute || 0); }

  /* =====================================================================================================
     Dates: "tomorrow", "next friday", "December 25", "2026-12-25", "Easter", "Mardi Gras"…  (all as plain y/m/d, no time zones)
     ===================================================================================================== */
  var MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  var DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  function U(o) { return Date.UTC(o.y, o.m - 1, o.d); }
  function fromU(ms) { var d = new Date(ms); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
  function addDays(o, n) { return fromU(U(o) + n * DAY); }
  function addMonths(o, n) { var t = o.y * 12 + (o.m - 1) + n, y = Math.floor(t / 12), m = t - y * 12 + 1, last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return { y: y, m: m, d: Math.min(o.d, last) }; }
  function dow(o) { return new Date(U(o)).getUTCDay(); }
  function nthWeekday(y, m, wd, n) {   // n-th (1-based) weekday of a month; n = -1 for the last
    if (n > 0) { var first = dow({ y: y, m: m, d: 1 }); return { y: y, m: m, d: 1 + (wd - first + 7) % 7 + (n - 1) * 7 }; }
    var last = new Date(Date.UTC(y, m, 0)).getUTCDate(), ld = dow({ y: y, m: m, d: last }); return { y: y, m: m, d: last - (ld - wd + 7) % 7 };
  }
  function easter(y) {   // the anonymous Gregorian algorithm
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    var mm = Math.floor((h + l - 7 * m + 114) / 31), dd = (h + l - 7 * m + 114) % 31 + 1; return { y: y, m: mm, d: dd };
  }
  var HOLIDAYS = [
    [/^christmas eve$/, function (y) { return { y: y, m: 12, d: 24 }; }], [/^christmas( day)?$/, function (y) { return { y: y, m: 12, d: 25 }; }],
    [/^new year'?s? eve$/, function (y) { return { y: y, m: 12, d: 31 }; }], [/^new year'?s?( day)?$/, function (y) { return { y: y, m: 1, d: 1 }; }],
    [/^halloween$/, function (y) { return { y: y, m: 10, d: 31 }; }], [/^valentine'?s?( day)?$/, function (y) { return { y: y, m: 2, d: 14 }; }],
    [/^st\.? patrick'?s? day$/, function (y) { return { y: y, m: 3, d: 17 }; }], [/^(independence day|(the )?(fourth|4th) of july)$/, function (y) { return { y: y, m: 7, d: 4 }; }],
    [/^easter$/, easter], [/^mardi gras$/, function (y) { return addDays(easter(y), -47); }],
    [/^thanksgiving$/, function (y) { return nthWeekday(y, 11, 4, 4); }], [/^memorial day$/, function (y) { return nthWeekday(y, 5, 1, -1); }], [/^labou?r day$/, function (y) { return nthWeekday(y, 9, 1, 1); }]
  ];
  /** Reads a day. `today` is a y/m/d. Returns { y, m, d, yearGiven } or null. A month and day with no year means the next one coming up. */
  function parseDay(s, today) {
    s = String(s == null ? "" : s).trim().toLowerCase().replace(/^on\s+/, "").replace(/[.,]+$/, "").replace(/\s+/g, " "); var m, o;
    if (!s || s === "today" || s === "now" || s === "tonight") return { y: today.y, m: today.m, d: today.d };
    if (s === "tomorrow") return addDays(today, 1); if (s === "yesterday") return addDays(today, -1); if (s === "day after tomorrow") return addDays(today, 2);
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return ok({ y: +m[1], m: +m[2], d: +m[3], yearGiven: true });
    function upcoming(mo, d, y, yg) {
      var c = { y: y || today.y, m: mo, d: d, yearGiven: yg }; if (!yg && U(c) < U(today)) c.y++; return ok(c);
    }
    function ok(c) { var dt = new Date(Date.UTC(c.y, c.m - 1, c.d)); return dt.getUTCMonth() === c.m - 1 && dt.getUTCDate() === c.d ? c : null; }
    if ((m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/))) { var yy = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : 0; return upcoming(+m[1], +m[2], yy, !!yy); }
    var mon = "(" + MONTHS.map(function (x) { return x.slice(0, 3) + "[a-z]*"; }).join("|") + ")";
    function mi(w) { for (var i = 0; i < 12; i++) if (MONTHS[i].indexOf(w.slice(0, 3)) === 0) return i + 1; return 0; }
    if ((m = s.match(new RegExp("^" + mon + "\\.? (\\d{1,2})(?:st|nd|rd|th)?(?: (\\d{4}))?$")))) return upcoming(mi(m[1]), +m[2], m[3] ? +m[3] : 0, !!m[3]);
    if ((m = s.match(new RegExp("^(\\d{1,2})(?:st|nd|rd|th)? (?:of )?" + mon + "(?: (\\d{4}))?$")))) return upcoming(mi(m[2]), +m[1], m[3] ? +m[3] : 0, !!m[3]);
    var yr = null; if ((m = s.match(/^(.*?)(?: (\d{4}))?$/)) && m[2]) { yr = +m[2]; s = m[1]; }
    for (var i = 0; i < HOLIDAYS.length; i++) if (HOLIDAYS[i][0].test(s)) {
      if (yr) return Object.assign(HOLIDAYS[i][1](yr), { yearGiven: true });
      o = HOLIDAYS[i][1](today.y); if (U(o) < U(today)) o = HOLIDAYS[i][1](today.y + 1); return o;
    }
    if ((m = s.match(/^(next |last |this )?([a-z]+day)$/))) {
      var wd = DAYS.indexOf(m[2]); if (wd < 0) return null; var cur = dow(today), diff = (wd - cur + 7) % 7;
      if (m[1] === "last ") return addDays(today, -((cur - wd + 7) % 7 || 7));
      if (m[1] === "next ") return addDays(today, diff || 7);
      return addDays(today, diff);
    }
    if ((m = s.match(/^in (\d+) (day|week|month|year)s?$/))) return m[2] === "day" ? addDays(today, +m[1]) : m[2] === "week" ? addDays(today, 7 * m[1]) : addMonths(today, m[2] === "month" ? +m[1] : 12 * m[1]);
    return null;
  }
  function longDate(o) { return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date(U(o))); }
  function dayOfYear(o) { return Math.round((U(o) - Date.UTC(o.y, 0, 1)) / DAY) + 1; }
  function isoWeek(o) { var d = new Date(U(o)), n = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - n); var y0 = Date.UTC(d.getUTCFullYear(), 0, 1); return Math.ceil(((d - y0) / DAY + 1) / 7); }
  function rel(n) { return n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : n > 0 ? "in " + plural(n, "day") : plural(-n, "day") + " ago"; }
  T.parseDay = parseDay;

  /* =====================================================================================================
     The sky: sun and moon positions (the public-domain formulas from Meeus / the SunCalc library, rewritten here)
     ===================================================================================================== */
  var rad = Math.PI / 180, J1970 = 2440588, J2000 = 2451545, OBL = rad * 23.4397, J0 = .0009;
  function toJ(d) { return d.valueOf() / DAY - .5 + J1970; } function fromJ(j) { return new Date((j + .5 - J1970) * DAY); } function toDays(d) { return toJ(d) - J2000; }
  function rAsc(l, b) { return Math.atan2(Math.sin(l) * Math.cos(OBL) - Math.tan(b) * Math.sin(OBL), Math.cos(l)); }
  function decl(l, b) { return Math.asin(Math.sin(b) * Math.cos(OBL) + Math.cos(b) * Math.sin(OBL) * Math.sin(l)); }
  function sunM(d) { return rad * (357.5291 + .98560028 * d); }
  function eclL(M) { return M + rad * (1.9148 * Math.sin(M) + .02 * Math.sin(2 * M) + .0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI; }
  function sunCoords(d) { var L = eclL(sunM(d)); return { dec: decl(L, 0), ra: rAsc(L, 0) }; }
  function approxT(Ht, lw, n) { return J0 + (Ht + lw) / (2 * Math.PI) + n; }
  function transitJ(ds, M, L) { return J2000 + ds + .0053 * Math.sin(M) - .0069 * Math.sin(2 * L); }
  /** When the sun crosses each given angle (degrees above the horizon) on the day of `date`, at this place. */
  function sunTimes(date, lat, lng, angles) {
    var lw = rad * -lng, phi = rad * lat, d = toDays(date), n = Math.round(d - J0 - lw / (2 * Math.PI)), ds = approxT(0, lw, n), M = sunM(ds), L = eclL(M), dc = decl(L, 0), Jn = transitJ(ds, M, L), out = { noon: fromJ(Jn), polar: null };
    angles.forEach(function (a) {
      var cosw = (Math.sin(a * rad) - Math.sin(phi) * Math.sin(dc)) / (Math.cos(phi) * Math.cos(dc));
      if (cosw > 1 || cosw < -1) { out[a] = null; if (a === -.833) out.polar = cosw > 1 ? "night" : "day"; return; }
      var Js = transitJ(approxT(Math.acos(cosw), lw, n), M, L); out[a] = { rise: fromJ(Jn - (Js - Jn)), set: fromJ(Js) };
    });
    return out;
  }
  function moonCoords(d) {
    var L = rad * (218.316 + 13.176396 * d), M = rad * (134.963 + 13.064993 * d), F = rad * (93.272 + 13.22935 * d), l = L + rad * 6.289 * Math.sin(M), b = rad * 5.128 * Math.sin(F);
    return { ra: rAsc(l, b), dec: decl(l, b), dist: 385001 - 20905 * Math.cos(M) };
  }
  function moonIll(date) {
    var d = toDays(date), s = sunCoords(d), m = moonCoords(d), sd = 149598000, phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra)),
      inc = Math.atan2(sd * Math.sin(phi), m.dist - sd * Math.cos(phi)), ang = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra), Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
    return { fraction: (1 + Math.cos(inc)) / 2, phase: .5 + .5 * inc * (ang < 0 ? -1 : 1) / Math.PI };
  }
    function phaseName(p) {
    if (p < .03 || p > .97) return "new moon"; if (Math.abs(p - .25) < .03) return "first quarter"; if (Math.abs(p - .5) < .03) return "full moon"; if (Math.abs(p - .75) < .03) return "last quarter";
    return p < .25 ? "waxing crescent" : p < .5 ? "waxing gibbous" : p < .75 ? "waning gibbous" : "waning crescent";
  }
  /** The next time the phase reaches `target` (0 = new, .5 = full), found by stepping an hour at a time. */
  function nextPhase(from, target) {
    var prev = moonIll(from).phase;
    for (var h = 1; h < 24 * 31; h++) {
      var t = new Date(from.getTime() + h * HOUR), p = moonIll(t).phase, hit = target === 0 ? prev > .9 && p < .1 : prev < .5 && p >= .5;
      if (hit) return t; prev = p;
    }
    return null;
  }
  /** The place's local noon for a y/m/d, as an instant: what the sun formulas want. */
  function localNoon(o, lon) { return new Date(Date.UTC(o.y, o.m - 1, o.d, 12) - lon / 15 * HOUR); }

  /* ---------- the extras: golden hour, air quality, moon & tides — shared by the weather tool and their own tools ---------- */
  function dayOf(pl, o) {
    var today = ymdIn(pl.tz), d = parseDay(o && o.date, today);
    if (!d) throw new Error("I couldn't read the date “" + o.date + "”. Try a day like tomorrow, Friday or 2026-12-25.");
    return { day: d, today: today };
  }
  function span(a, b, tz) { return fmtTime(a, tz) + " – " + fmtTime(b, tz); }
  T.extra.golden_hour = async function (pl, o) {
    var dd = dayOf(pl, o), day = dd.day, when = localNoon(day, pl.lon), tz = pl.tz;
    var t = sunTimes(when, pl.lat, pl.lon, [-.833, -4, 6, -8, -6]), label = pl.label || "your location";
    var view = { place: label, date: iso(day), long: longDate(day), tz: tz, polar: t.polar };
    var text = { place: label, date: iso(day), timezone: tz };
    if (t.polar && !t[-.833]) {
      text.note = t.polar === "day" ? "The sun doesn't set at this latitude on this date (midnight sun), so there is no golden hour in the usual sense." : "The sun doesn't rise at this latitude on this date (polar night).";
      return { text: text, view: view };
    }
    var rs = t[-.833], g = t[6], gb = t[-4], bl = t[-8], m = function (d) { return minsOfDay(d, tz); };
    view.m = { rise: m(rs.rise), set: m(rs.set), noon: m(t.noon), gAm: g && gb ? [m(gb.rise), m(g.rise)] : null, gPm: g && gb ? [m(g.set), m(gb.set)] : null, bAm: bl && gb ? [m(bl.rise), m(gb.rise)] : null, bPm: bl && gb ? [m(gb.set), m(bl.set)] : null };
    view.t = { rise: fmtTime(rs.rise, tz), set: fmtTime(rs.set, tz), noon: fmtTime(t.noon, tz), gAm: g && gb ? span(gb.rise, g.rise, tz) : null, gPm: g && gb ? span(g.set, gb.set, tz) : null, bAm: bl && gb ? span(bl.rise, gb.rise, tz) : null, bPm: bl && gb ? span(gb.set, bl.set, tz) : null };
    var len = Math.round((rs.set - rs.rise) / 6e4); view.len = Math.floor(len / 60) + " h " + pad(len % 60) + " min";
    view.isNow = iso(day) === iso(dd.today) ? m(new Date()) : null;
    text.sunrise = view.t.rise; text.sunset = view.t.set; text.solar_noon = view.t.noon; text.daylight = view.len;
    if (view.t.gAm) { text.golden_hour_morning = view.t.gAm; text.golden_hour_evening = view.t.gPm; }
    if (view.t.bPm) { text.blue_hour_morning = view.t.bAm; text.blue_hour_evening = view.t.bPm; }
    return { text: text, view: view };
  };

  var AQ_BANDS = [[50, "Good", "Air quality is satisfactory; little or no risk."], [100, "Moderate", "Acceptable, though unusually sensitive people may notice effects."], [150, "Unhealthy for sensitive groups", "People with lung or heart disease, older adults and children should limit long outdoor exertion."],
    [200, "Unhealthy", "Everyone may begin to feel effects; sensitive groups more serious ones. Cut back on strenuous outdoor activity."], [300, "Very unhealthy", "Health alert: everyone may experience serious effects. Stay indoors if you can."], [9999, "Hazardous", "Emergency conditions. Avoid outdoor activity."]];
  function aqBand(v) { for (var i = 0; i < AQ_BANDS.length; i++) if (v <= AQ_BANDS[i][0]) return { level: i, name: AQ_BANDS[i][1], advice: AQ_BANDS[i][2] }; return { level: 5, name: AQ_BANDS[5][1], advice: AQ_BANDS[5][2] }; }
  /** Day facts shared with the weather tool: the date as the visitor said it, in the place's own time zone, and how far away it is. */
  T.dayInfo = function (pl, date) { var dd = dayOf(pl, { date: date }); return { day: dd.day, today: dd.today, iso: iso(dd.day), long: longDate(dd.day), offset: Math.round((U(dd.day) - U(dd.today)) / DAY) }; };
  T.extra.air_quality = async function (pl, o, ctx) {
    var di = o && o.date ? T.dayInfo(pl, o.date) : null, off = di ? di.offset : 0;
    if (off < 0) throw new Error("Past air quality isn’t available — only today and the next few days.");
    if (off > 5) throw new Error("The air-quality outlook only reaches about 5 days ahead, and that date is " + off + " days away.");
    var hv = "us_aqi,pm2_5,pm10,ozone,nitrogen_dioxide,us_aqi_pm2_5,us_aqi_pm10,us_aqi_ozone,us_aqi_nitrogen_dioxide,us_aqi_sulphur_dioxide,us_aqi_carbon_monoxide";
    var j = await net("open-meteo.com", "air quality for " + (pl.label || "your location (rounded to ~1 km)"), "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=" + pl.lat + "&longitude=" + pl.lon + "&current=" + hv + "&hourly=" + hv + "&forecast_days=" + Math.max(2, off + 1) + "&timezone=auto", ctx && ctx.signal);
    var c = j.current || {}, h = j.hourly || {}, peakAt = null, next;
    if (off > 0) {   // a later day: its worst hour is the headline, and the bars are that whole day
      var idx = []; (h.time || []).forEach(function (t, i) { if (String(t).slice(0, 10) === di.iso) idx.push(i); });
      if (!idx.length) throw new Error("No air-quality forecast for that day yet.");
      var pk = idx[0]; idx.forEach(function (i) { if ((h.us_aqi[i] == null ? -1 : h.us_aqi[i]) > (h.us_aqi[pk] == null ? -1 : h.us_aqi[pk])) pk = i; });
      if (h.us_aqi[pk] == null) throw new Error("No air-quality forecast for that day yet.");
      c = {}; Object.keys(h).forEach(function (k) { if (k !== "time") c[k] = h[k][pk]; });
      next = idx.map(function (i) { return h.us_aqi[i] == null ? null : Math.round(h.us_aqi[i]); }); peakAt = idx.indexOf(pk);
    } else {
      if (c.us_aqi == null) throw new Error("No air-quality data for this place.");
      var i0 = Math.max(0, (h.time || []).indexOf(c.time)); next = (h.us_aqi || []).slice(i0, i0 + 24).map(function (v) { return v == null ? null : Math.round(v); });
    }
    var band = aqBand(c.us_aqi), subs = { "PM2.5": c.us_aqi_pm2_5, PM10: c.us_aqi_pm10, ozone: c.us_aqi_ozone, "nitrogen dioxide": c.us_aqi_nitrogen_dioxide, "sulphur dioxide": c.us_aqi_sulphur_dioxide, "carbon monoxide": c.us_aqi_carbon_monoxide }, main = null;
    Object.keys(subs).forEach(function (k) { if (subs[k] != null && (main === null || subs[k] > subs[main])) main = k; });
    var view = { place: pl.label || "Near you", aqi: Math.round(c.us_aqi), level: band.level, cat: band.name, advice: band.advice, main: main, pm25: c.pm2_5, pm10: c.pm10, o3: c.ozone, no2: c.nitrogen_dioxide, so2: c.sulphur_dioxide, co: c.carbon_monoxide, next: next, time: c.time };
    var text = { place: view.place, us_aqi: view.aqi, category: band.name, advice: band.advice, main_pollutant: main, pm2_5_ugm3: c.pm2_5, pm10_ugm3: c.pm10, ozone_ugm3: c.ozone };
    if (off > 0) { view.peak = true; view.peakAt = peakAt; view.long = di.long; text.for_date = di.iso; text.note = "forecast daily peak, not a current reading"; }
    return { text: text, view: view };
  };

  T.extra.sun_moon = async function (pl, o, ctx) {
    var dd = dayOf(pl, o), day = dd.day, noon = localNoon(day, pl.lon), ill = moonIll(noon), age = Math.round(ill.phase * 29.53 * 10) / 10;
    var nf = nextPhase(noon, .5), nn = nextPhase(noon, 0), tz = pl.tz;
    function dshort(d) { return d ? new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" }).format(d) : null; }
    var view = { place: pl.label || "your location", date: iso(day), long: longDate(day), phase: ill.phase, name: phaseName(ill.phase), lit: Math.round(ill.fraction * 100), age: age, full: dshort(nf), nw: dshort(nn), tides: null, tideNote: null, north: pl.lat >= 0 };
    var text = { place: view.place, date: view.date, moon_phase: view.name, illumination_pct: view.lit, age_days: age, next_full_moon: view.full, next_new_moon: view.nw };
    // Tides: modelled sea level from Open-Meteo's marine API. Only coastal points have it; inland places come back empty.
    try {
      var a = addDays(day, -1), b = addDays(day, 1);
      var j = await net("open-meteo.com", "tides near " + (pl.label || "your location (rounded to ~1 km)"), "https://marine-api.open-meteo.com/v1/marine?latitude=" + pl.lat + "&longitude=" + pl.lon + "&hourly=sea_level_height_msl&timezone=auto&start_date=" + iso(a) + "&end_date=" + iso(b), ctx && ctx.signal);
      var tt = (j.hourly && j.hourly.time) || [], v = (j.hourly && j.hourly.sea_level_height_msl) || [], ex = [];
      for (var i = 1; i < v.length - 1; i++) {
        if (v[i - 1] == null || v[i] == null || v[i + 1] == null) continue;
        var hi = v[i] >= v[i - 1] && v[i] > v[i + 1], lo = v[i] <= v[i - 1] && v[i] < v[i + 1]; if (!hi && !lo) continue;
        var den = v[i - 1] - 2 * v[i] + v[i + 1], off = den ? .5 * (v[i - 1] - v[i + 1]) / den : 0, mins = Math.round((+tt[i].slice(11, 13) + off) * 60), dayStr = tt[i].slice(0, 10);
        if (dayStr !== iso(day)) continue; if (mins < 0 || mins >= 1440) continue;
        var h12 = Math.floor(mins / 60) % 24; ex.push({ hi: hi, m: mins, t: ((h12 + 11) % 12 + 1) + ":" + pad(mins % 60) + (h12 < 12 ? " AM" : " PM"), ft: Math.round(v[i] * 3.281 * 10) / 10 });
      }
      if (ex.length) { view.tides = ex; text.tides = ex.map(function (e) { return (e.hi ? "high " : "low ") + e.t + " (" + (e.ft > 0 ? "+" : "") + e.ft + " ft)"; }); }
      else view.tideNote = "No tide data here: it's inland, or too far from open water.";
    } catch (e) { view.tideNote = "Tides unavailable right now."; }
    if (!view.tides) text.tides = view.tideNote;
    return { text: text, view: view };
  };

  /** A standalone companion tool: finds the place, runs the shared extra, hands back the result with its card data. */
  function companion(name, group, icon, description, hint, extraArgs, mapView, brief, direct) {
    return T.register({ name: name, group: "web", net: "open-meteo.com", icon: icon, timeout: 60000, description: description, hint: hint,
      args: Object.assign({ location: arg("string", "a city or town, e.g. Hammond or Austin, Texas — or \"here\" for the visitor's own location", false) }, extraArgs),
      run: async function (a, ctx) {
        var pl = await T.place(a.location, ctx, T.askQ(name, [], a.date));
        if (!pl) return "Couldn't find a place called “" + String(a.location).trim() + "”. Ask the visitor for a city and state or country.";
        var r = await T.extra[name](pl, { date: a.date }, ctx); return withView(r.text, r.view);
      },
      view: function (r) { return r && r._v ? r._v : null; }, brief: brief, direct: direct });
  }
  companion("golden_hour", "web", "sunrise", "Sunrise, sunset, golden hour and blue hour for any place and any date (today if no date is given).",
    "Use it for sunrise, sunset, golden hour, blue hour or daylight length. Pass the date as the visitor said it (tomorrow, Friday, December 25). If the visitor also wants the weather, call weather with include golden_hour instead.",
    { date: arg("string", "the day, e.g. tomorrow, friday, December 25 or 2026-12-25; omit for today", false) }, null,
    function (r) { return r && r.sunrise ? "sunrise " + r.sunrise + " · sunset " + r.sunset : "no sunrise"; },
    function (r) {
      if (r.note) return "**" + r.place + "** · " + r.date + ": " + r.note;
      return "**Golden hour in " + r.place + "** on " + r.date + " (" + String(r.timezone).replace(/_/g, " ") + ")\n\n- Sunrise **" + r.sunrise + "**, sunset **" + r.sunset + "** (" + r.daylight + " of daylight)\n" + (r.golden_hour_morning ? "- Morning golden hour: **" + r.golden_hour_morning + "**\n- Evening golden hour: **" + r.golden_hour_evening + "**\n" : "") + (r.blue_hour_evening ? "- Blue hour: " + r.blue_hour_morning + " and **" + r.blue_hour_evening + "**\n" : "") + "\n*Computed on this device; the place lookup came from Open-Meteo.*";
    });
  companion("air_quality", "web", "wind", "The current air quality (US AQI) for a place, with the main pollutant and a 24-hour outlook.",
    "Use it for air quality, AQI, smog or pollution. If the visitor also wants the weather, call weather with include air_quality instead.", {}, null,
    function (r) { return typeof r === "object" ? "AQI " + r.us_aqi + " · " + r.category : "no data"; },
    function (r) { return "**Air quality in " + r.place + ":** US AQI **" + r.us_aqi + "** — " + r.category.toLowerCase() + (r.main_pollutant ? " (mostly " + r.main_pollutant + ")" : "") + ". " + r.advice + "\n\n*Source: Open-Meteo (CAMS)*"; });
  companion("sun_moon", "web", "moon-stars", "The moon's phase for any date, plus high and low tides for coastal places.",
    "Use it for the moon phase, full or new moon dates, or tides. If the visitor also wants the weather, call weather with include sun_moon instead.",
    { date: arg("string", "the day, e.g. tomorrow, friday or 2026-12-25; omit for today", false) }, null,
    function (r) { return typeof r === "object" ? r.moon_phase + " · " + r.illumination_pct + "%" : "no data"; },
    function (r) { return "**Moon in " + r.place + "** on " + r.date + ": **" + r.moon_phase + "**, " + r.illumination_pct + "% lit. Next full moon " + r.next_full_moon + ", next new moon " + r.next_new_moon + ".\n\n" + (Array.isArray(r.tides) ? "Tides: " + r.tides.join(" · ") : "*" + r.tides + "*") + "\n\n*Moon computed on this device; tides from Open-Meteo's marine model.*"; });

  /* =====================================================================================================
     timer
     ===================================================================================================== */
  function parseDuration(s) {
    s = String(s || "").toLowerCase(); var tot = 0, found = false, re = /(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/g, m;
    while ((m = re.exec(s))) { found = true; var n = +m[1], u = m[2][0]; tot += u === "h" ? n * 3600 : u === "m" ? n * 60 : n; }
    if (!found && (m = s.match(/^\s*(\d+(?:\.\d+)?)\s*$/))) { found = true; tot = +m[1] * 60; }   // a bare number means minutes
    return found ? Math.round(tot) : 0;
  }
  function fmtDur(sec) { var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60, o = []; if (h) o.push(h + " h"); if (m) o.push(m + " min"); if (s && !h) o.push(s + " s"); return o.join(" ") || "0 s"; }
  T.register({ name: "timer", group: "local", icon: "stopwatch", description: "Start a countdown timer or a stopwatch that runs live in the chat.",
    hint: "Use it for 'set a timer for 10 minutes' or 'start a stopwatch'. Leave duration empty for a stopwatch.",
    args: { duration: arg("string", "e.g. 12 minutes, 1h 30m, 90 seconds; omit for a stopwatch", false), label: arg("string", "what it's for, e.g. pasta", false) },
    run: function (a) {
      var sec = a.duration ? parseDuration(a.duration) : 0, now = Date.now(), label = a.label ? String(a.label).slice(0, 40) : "";
      if (a.duration && !sec && !/stopwatch/i.test(a.duration)) throw new Error("I couldn't read “" + a.duration + "” as a length of time. Try “12 minutes” or “1h 30m”.");
      if (sec > 86400) throw new Error("Timers can run for up to 24 hours.");
      var kind = sec ? "countdown" : "stopwatch";
      return { kind: kind, seconds: sec, label: label, id: "t" + now.toString(36), start: now, end: sec ? now + sec * 1000 : null, summary: kind === "countdown" ? "Started a " + fmtDur(sec) + " countdown" + (label ? " for “" + label + "”" : "") + ". It is running on the page now." : "Started a stopwatch. It is running on the page now." };
    },
    view: function (r) { return { kind: r.kind, seconds: r.seconds, label: r.label, id: r.id, start: r.start, end: r.end }; },
    brief: function (r) { return r.kind === "countdown" ? fmtDur(r.seconds) : "stopwatch"; },
    direct: function (r) { return "⏱ " + r.summary + " The card above keeps counting; I'll chime when it ends."; } });

  /* =====================================================================================================
     random
     ===================================================================================================== */
  var PW = { lower: "abcdefghijkmnopqrstuvwxyz", upper: "ABCDEFGHJKLMNPQRSTUVWXYZ", digit: "23456789", sym: "!@#$%^&*-_=+?" };
  T.register({ name: "random", group: "local", icon: "dice-5", description: "Roll dice, flip a coin, pick a random number or item from a list, or make a password or UUID — with real randomness.",
    hint: "Use it for anything random: dice, coin flips, picking between options, random numbers, passwords. The model can't be random itself.",
    args: { kind: arg("string", "dice, coin, number, pick, password or uuid"), spec: arg("string", "dice: 2d6 or d20 · coin: how many · number: 1-100 · pick: a comma-separated list · password: length", false, 600) },
    run: function (a) {
      var k = String(a.kind || "").toLowerCase().replace(/[^a-z]/g, ""), sp = String(a.spec || "").trim(), m;
      if (/^(dice|die|roll|d)$/.test(k) || /^\d*d\d+$/i.test(k)) {
        if (/^\d*d\d+$/i.test(k)) sp = sp || k;
        m = sp.match(/(\d+)?\s*d\s*(\d+)/i) || (sp.match(/^(\d+)$/) && [0, sp, 6]); var n = m ? Math.max(1, Math.min(12, +m[1] || 1)) : 1, sides = m ? Math.max(2, Math.min(1000, +m[2] || 6)) : 6, rolls = [], tot = 0;
        for (var i = 0; i < n; i++) { var r = 1 + rnd(sides); rolls.push(r); tot += r; }
        return { kind: "dice", dice: n + "d" + sides, sides: sides, rolls: rolls, total: tot };
      }
      if (k === "coin" || k === "flip" || k === "coinflip") { var c = Math.max(1, Math.min(10, +(sp.match(/\d+/) || [1])[0])), f = []; for (var j = 0; j < c; j++) f.push(rnd(2) ? "heads" : "tails"); return { kind: "coin", flips: f, heads: f.filter(function (x) { return x === "heads"; }).length }; }
      if (k === "number" || k === "integer" || k === "int") {
        var nums = sp.match(/-?\d+/g) || [], lo = nums.length > 1 ? +nums[0] : 1, hi = nums.length > 1 ? +nums[1] : nums.length ? +nums[0] : 100; if (lo > hi) { var t = lo; lo = hi; hi = t; }
        if (hi - lo > 1e9) throw new Error("That range is too wide (keep it under a billion)."); return { kind: "number", min: lo, max: hi, value: lo + rnd(hi - lo + 1) };
      }
      if (k === "pick" || k === "choose" || k === "choice" || k === "item") {
        var items = sp.split(/\s*(?:,|;|\n|\bor\b)\s*/i).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 24); if (items.length < 2) throw new Error("Give me at least two things to pick from.");
        var w = rnd(items.length); return { kind: "pick", items: items, winner: w, value: items[w] };
      }
      if (k === "password" || k === "pass" || k === "passphrase") {
        var len = Math.max(8, Math.min(64, +(sp.match(/\d+/) || [16])[0])), all = PW.lower + PW.upper + PW.digit + PW.sym, pw = [PW.lower, PW.upper, PW.digit, PW.sym].map(function (s) { return s[rnd(s.length)]; });
        while (pw.length < len) pw.push(all[rnd(all.length)]);
        for (var q = pw.length - 1; q > 0; q--) { var z = rnd(q + 1), tmp = pw[q]; pw[q] = pw[z]; pw[z] = tmp; }
        return { kind: "password", length: len, value: pw.join(""), bits: Math.round(len * Math.log2(all.length)) };
      }
      if (k === "uuid" || k === "guid") return { kind: "uuid", value: crypto.randomUUID ? crypto.randomUUID() : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (ch) { var v = rnd(16); return (ch === "x" ? v : (v & 3) | 8).toString(16); }) };
      throw new Error("Pick one: dice, coin, number, pick, password or uuid.");
    },
    view: function (r) { return r; },
    brief: function (r) { return r.kind === "dice" ? r.rolls.join(" + ") + (r.rolls.length > 1 ? " = " + r.total : "") : r.kind === "coin" ? r.flips.join(", ") : r.kind === "password" ? r.length + " characters" : String(r.value); },
    direct: function (r) {
      return r.kind === "dice" ? "🎲 **" + r.dice + "** → " + r.rolls.join(", ") + (r.rolls.length > 1 ? " (total **" + r.total + "**)" : "") : r.kind === "coin" ? "🪙 " + r.flips.map(function (x) { return "**" + x + "**"; }).join(", ")
        : r.kind === "number" ? "🔢 **" + r.value + "** (from " + r.min + " to " + r.max + ")" : r.kind === "pick" ? "🎯 I pick **" + r.value + "**." : r.kind === "password" ? "🔑 `" + r.value + "` (" + r.length + " characters, about " + r.bits + " bits). Generated on this device." : "`" + r.value + "`";
    } });
  /** One heuristic for the pure-page tools; each rule is small and only fires on clear wording. */
  var CUR = { usd: "USD", dollar: "USD", dollars: "USD", buck: "USD", bucks: "USD", eur: "EUR", euro: "EUR", euros: "EUR", gbp: "GBP", pound: "GBP", pounds: "GBP", sterling: "GBP", jpy: "JPY", yen: "JPY", cad: "CAD", aud: "AUD", chf: "CHF", franc: "CHF", francs: "CHF", cny: "CNY", yuan: "CNY", rmb: "CNY", inr: "INR", rupee: "INR", rupees: "INR", mxn: "MXN", peso: "MXN", pesos: "MXN", brl: "BRL", real: "BRL", reais: "BRL", krw: "KRW", won: "KRW", sek: "SEK", krona: "SEK", nok: "NOK", dkk: "DKK", nzd: "NZD", sgd: "SGD", hkd: "HKD", zar: "ZAR", rand: "ZAR", pln: "PLN", zloty: "PLN", czk: "CZK", huf: "HUF", ron: "RON", bgn: "BGN", try: "TRY", lira: "TRY", thb: "THB", baht: "THB", idr: "IDR", ils: "ILS", shekel: "ILS", shekels: "ILS", php: "PHP", myr: "MYR", isk: "ISK" };

  /* =====================================================================================================
     color
     ===================================================================================================== */
  var _cx; function ctx2d() { return _cx || (_cx = document.createElement("canvas").getContext("2d")); }
  function parseColor(s) {
    s = String(s).trim().toLowerCase(); var m, r, g, b;
    if ((m = s.match(/^#?([0-9a-f]{3,8})$/)) && [3, 4, 6, 8].indexOf(m[1].length) > -1 && (s[0] === "#" || /[0-9]/.test(m[1]) || m[1].length === 6)) {
      var h = m[1]; if (h.length < 6) h = h.split("").map(function (c) { return c + c; }).join(""); return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
    }
    if ((m = s.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/))) return { r: Math.min(255, +m[1]), g: Math.min(255, +m[2]), b: Math.min(255, +m[3]) };
    if ((m = s.match(/^(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})$/))) return { r: Math.min(255, +m[1]), g: Math.min(255, +m[2]), b: Math.min(255, +m[3]) };
    if ((m = s.match(/^hsla?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%?[\s,]+([\d.]+)%?/))) return hslToRgb(+m[1], +m[2], +m[3]);
    try { var c = ctx2d(); c.fillStyle = "#010203"; c.fillStyle = s; var v = c.fillStyle; if (v !== "#010203" && /^#/.test(v)) return { r: parseInt(v.slice(1, 3), 16), g: parseInt(v.slice(3, 5), 16), b: parseInt(v.slice(5, 7), 16), named: s }; } catch (e) {}
    return null;
  }
  function hslToRgb(h, s, l) { h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(100, s)) / 100; l = Math.max(0, Math.min(100, l)) / 100; var a = s * Math.min(l, 1 - l), f = function (n) { var k = (n + h / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return { r: f(0), g: f(8), b: f(4) }; }
  function rgbToHsl(c) {
    var r = c.r / 255, g = c.g / 255, b = c.b / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
    if (d) { s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
    return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
  }
  function hex(c) { return "#" + [c.r, c.g, c.b].map(function (v) { return pad2(v.toString(16)); }).join(""); } function pad2(s) { return s.length < 2 ? "0" + s : s; }
  function lum(c) { var f = function (v) { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b); }
  function ratio(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
  function grade(r) { return r >= 7 ? "AAA" : r >= 4.5 ? "AA" : r >= 3 ? "AA large" : "fail"; }
  T.register({ name: "color", group: "local", icon: "palette", description: "Convert a colour between hex, RGB, HSL and CMYK, check text contrast (WCAG), and suggest matching colours.",
    hint: "Use it for colour codes, colour conversion, contrast checks or matching palettes. Accepts #hex, rgb(), hsl() and CSS colour names.",
    args: { color: arg("string", "e.g. #ff6b35, rgb(20, 120, 200), hsl(200 80% 50%) or tomato") },
    run: function (a) {
      var c = parseColor(a.color); if (!c) throw new Error("I couldn't read “" + a.color + "” as a colour. Try #ff6b35, rgb(255, 107, 53) or a name like tomato.");
      var h = rgbToHsl(c), k = 1 - Math.max(c.r, c.g, c.b) / 255, cm = k >= 1 ? [0, 0, 0, 100] : [c.r, c.g, c.b].map(function (v) { return Math.round((1 - v / 255 - k) / (1 - k) * 100); }).concat([Math.round(k * 100)]);
      var white = ratio(c, { r: 255, g: 255, b: 255 }), black = ratio(c, { r: 0, g: 0, b: 0 });
      function pal(dh) { return hex(hslToRgb(h.h + dh, h.s, h.l)); }
      return { input: a.color, name: c.named || null, hex: hex(c), rgb: "rgb(" + c.r + ", " + c.g + ", " + c.b + ")", hsl: "hsl(" + h.h + ", " + h.s + "%, " + h.l + "%)", cmyk: "cmyk(" + cm.join("%, ") + "%)",
        contrast_on_white: Math.round(white * 100) / 100 + ":1 (" + grade(white) + ")", contrast_on_black: Math.round(black * 100) / 100 + ":1 (" + grade(black) + ")", best_text: white >= black ? "white" : "black",
        complementary: pal(180), analogous: [pal(-30), pal(30)], triadic: [pal(120), pal(240)] };
    },
    view: function (r) { return { hex: r.hex, rgb: r.rgb, hsl: r.hsl, cmyk: r.cmyk, name: r.name, w: r.contrast_on_white, b: r.contrast_on_black, pal: [r.analogous[0], r.hex, r.analogous[1], r.complementary, r.triadic[0], r.triadic[1]] }; },
    brief: function (r) { return r.hex; },
    direct: function (r) { return "**" + (r.name ? r.name + " = " : "") + r.hex + "**\n\n- " + r.rgb + "\n- " + r.hsl + "\n- " + r.cmyk + "\n- Contrast: " + r.contrast_on_white + " on white, " + r.contrast_on_black + " on black (best text: " + r.best_text + ")\n- Complementary " + r.complementary + " · analogous " + r.analogous.join(", ") + " · triadic " + r.triadic.join(", "); } });

  /* =====================================================================================================
     text_stats
     ===================================================================================================== */
  var STOP = /^(the|a|an|and|or|but|of|to|in|on|at|for|with|is|are|was|were|be|it|this|that|as|by|from|i|you|he|she|we|they|my|your|not|have|has|had|do|does|so|if|than|then|there|their|its)$/;
  function slug(s) { return s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }
  var ACTIONS = {
    base64_encode: function (s) { var b = new TextEncoder().encode(s), bin = ""; for (var i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]); return btoa(bin); },
    base64_decode: function (s) { try { var bin = atob(s.trim()), b = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return new TextDecoder().decode(b); } catch (e) { throw new Error("That isn't valid base64."); } },
    url_encode: function (s) { return encodeURIComponent(s); }, url_decode: function (s) { try { return decodeURIComponent(s); } catch (e) { throw new Error("That isn't valid URL encoding."); } },
    json_format: function (s) { try { return JSON.stringify(JSON.parse(s), null, 2); } catch (e) { throw new Error("That isn't valid JSON: " + e.message); } },
    upper: function (s) { return s.toUpperCase(); }, lower: function (s) { return s.toLowerCase(); }, title: function (s) { return titleCase(s.toLowerCase()); }, slug: slug,
    reverse: function (s) { return Array.from(s).reverse().join(""); }, sort_lines: function (s) { return s.split("\n").sort(function (a, b) { return a.localeCompare(b); }).join("\n"); },
    dedupe_lines: function (s) { var seen = {}; return s.split("\n").filter(function (l) { if (seen[l]) return false; seen[l] = 1; return true; }).join("\n"); }
  };
  var ACT_ALIAS = { encode: "base64_encode", base64: "base64_encode", decode: "base64_decode", uppercase: "upper", lowercase: "lower", titlecase: "title", slugify: "slug", json: "json_format", format_json: "json_format", prettify: "json_format", dedupe: "dedupe_lines", sort: "sort_lines" };
  T.register({ name: "text_stats", group: "local", icon: "fonts", description: "Count words, characters and reading time in some text (or an attached file), and transform it: base64, URL encoding, JSON formatting, case, slugs, sorting.",
    hint: "Use it for word or character counts, reading time, or to encode, decode or reformat text. If the user attached a text file, leave text empty to use it.",
    args: { text: arg("string", "the text to measure or transform; omit to use the attached file", false, 20000), action: arg("string", "optional: stats, base64_encode, base64_decode, url_encode, url_decode, json_format, upper, lower, title, slug, reverse, sort_lines, dedupe_lines", false) },
    run: function (a, ctx) {
      var text = a.text, src = "message"; if (!text && ctx.files && ctx.files.length) { text = ctx.files.map(function (f) { return f.text; }).join("\n\n"); src = ctx.files.map(function (f) { return f.name; }).join(", "); }
      if (!text) throw new Error("Give me some text, or attach a text file."); text = String(text);
      var words = text.match(/[\p{L}\p{N}'’-]+/gu) || [], sentences = (text.match(/[^.!?\n]+[.!?]+(?=\s|$)|[^.!?\n]+$/gm) || []).filter(function (x) { return x.trim(); }), paras = text.split(/\n\s*\n/).filter(function (x) { return x.trim(); }), freq = {};
      words.forEach(function (w) { w = w.toLowerCase(); if (w.length > 2 && !STOP.test(w)) freq[w] = (freq[w] || 0) + 1; });
      var top = Object.keys(freq).sort(function (x, y) { return freq[y] - freq[x] || x.length - y.length; }).slice(0, 5).map(function (w) { return w + " ×" + freq[w]; });
      var longest = words.reduce(function (m, w) { return w.length > m.length ? w : m; }, ""), out = { source: src, words: words.length, characters: text.length, characters_no_spaces: text.replace(/\s/g, "").length, sentences: sentences.length, paragraphs: paras.length, lines: text.split("\n").length,
        reading_time_min: Math.max(1, Math.round(words.length / 238)), speaking_time_min: Math.max(1, Math.round(words.length / 150)), avg_word_length: words.length ? r1(words.join("").length / words.length) : 0, longest_word: longest, top_words: top };
      var act = String(a.action || "").toLowerCase().replace(/[^a-z0-9_]/g, ""); act = ACT_ALIAS[act] || act;
      if (act && act !== "stats") { if (!ACTIONS[act]) throw new Error("I can't do “" + a.action + "”. Try one of: " + Object.keys(ACTIONS).join(", ") + "."); out.action = act; out.output = ACTIONS[act](text).slice(0, 6000); }
      return out;
    },
    view: function (r) { return { words: r.words, chars: r.characters, sentences: r.sentences, read: r.reading_time_min, top: r.top_words, action: r.action || null, out: r.output ? r.output.slice(0, 1500) : null, more: r.output && r.output.length > 1500 }; },
    brief: function (r) { return r.action ? r.action.replace(/_/g, " ") : r.words + " words"; },
    direct: function (r) { return r.output ? "**" + r.action.replace(/_/g, " ") + ":**\n\n```\n" + r.output.slice(0, 3000) + "\n```" : "**" + r.words + " words**, " + r.characters + " characters (" + r.characters_no_spaces + " without spaces), " + r.sentences + " sentences, " + r.paragraphs + " paragraphs. About " + r.reading_time_min + " min to read." + (r.top_words.length ? " Most used: " + r.top_words.join(", ") + "." : ""); } });

  /* =====================================================================================================
     date_math
     ===================================================================================================== */
  T.register({ name: "date_math", group: "local", icon: "calendar-date", description: "Date arithmetic: the weekday of any date, days until or since a date (Christmas, Mardi Gras…), days between two dates, or a date N days/weeks/months away.",
    hint: "Use it for 'what day is…', 'how many days until…', 'days between…', or 'what's the date in 90 days'. Models are bad at calendar maths.",
    args: { date: arg("string", "e.g. today, 2026-12-25, December 25, Christmas, next friday", false), other: arg("string", "a second date, to get the gap between the two", false), add: arg("string", "an amount to add to `date`, e.g. 90 days, 3 weeks, -2 months, 1 year", false) },
    run: function (a) {
      var today = ymdIn(Intl.DateTimeFormat().resolvedOptions().timeZone), d = parseDay(a.date, today); if (!d) throw new Error("I couldn't read the date “" + a.date + "”. Try 2026-12-25, December 25 or next friday.");
      var diff = Math.round((U(d) - U(today)) / DAY), out = { date: iso(d), weekday: longDate(d).split(",")[0], long: longDate(d), days_from_today: diff, relative: rel(diff), day_of_year: dayOfYear(d), iso_week: isoWeek(d), leap_year: new Date(Date.UTC(d.y, 1, 29)).getUTCMonth() === 1, today: iso(today) };
      if (a.other) { var o = parseDay(a.other, today); if (!o) throw new Error("I couldn't read the date “" + a.other + "”."); var gap = Math.round((U(o) - U(d)) / DAY); out.other = { date: iso(o), weekday: longDate(o).split(",")[0], long: longDate(o) }; out.days_between = gap; out.weeks_between = r1(gap / 7); }
      if (a.add) {
        var m = String(a.add).toLowerCase().match(/(-?\d+)\s*(day|week|month|year)s?(\s*(ago|before))?/); if (!m) throw new Error("I couldn't read “" + a.add + "”. Try 90 days, 3 weeks or -2 months.");
        var n = +m[1] * (m[4] ? -1 : 1), r = m[2] === "day" ? addDays(d, n) : m[2] === "week" ? addDays(d, 7 * n) : addMonths(d, m[2] === "month" ? n : 12 * n);
        out.added = n + " " + m[2] + (Math.abs(n) === 1 ? "" : "s"); out.result = { date: iso(r), weekday: longDate(r).split(",")[0], long: longDate(r), days_from_today: Math.round((U(r) - U(today)) / DAY) };
      }
      return out;
    },
    view: function (r) { return r; }, brief: function (r) { return r.result ? r.result.date : r.other ? Math.abs(r.days_between) + " days" : r.relative; },
    direct: function (r) {
      if (r.result) return "**" + r.long + "** + " + r.added + " = **" + r.result.long + "**.";
      if (r.other) return "From **" + r.long + "** to **" + r.other.long + "** is **" + plural(Math.abs(r.days_between), "day") + "** (" + r.weeks_between + " weeks)" + (r.days_between < 0 ? ", counting backwards." : ".");
      return "**" + r.long + "** — " + r.relative + ". Day " + r.day_of_year + " of the year, week " + r.iso_week + ".";
    } });

  /* =====================================================================================================
     exif_peek — the camera settings stored inside a photo (JPEG), read entirely on this device
     ===================================================================================================== */
  function exifParse(buf) {
    var v = new DataView(buf); if (v.byteLength < 12 || v.getUint16(0) !== 0xFFD8) return null;
    var off = 2, start = -1;
    while (off + 4 < v.byteLength) { var mk = v.getUint16(off), len = v.getUint16(off + 2); if (mk === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) { start = off + 10; break; } if ((mk & 0xFF00) !== 0xFF00 || mk === 0xFFDA) break; off += 2 + len; }
    if (start < 0) return null;
    var le = v.getUint16(start) === 0x4949; if (v.getUint16(start + 2, le) !== 42) return null;
    var SZ = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
    function val(type, cnt, p) {
      var out = [], i;
      for (i = 0; i < Math.min(cnt, 64); i++) {
        if (type === 3) out.push(v.getUint16(p + i * 2, le)); else if (type === 4) out.push(v.getUint32(p + i * 4, le)); else if (type === 1 || type === 7) out.push(v.getUint8(p + i));
        else if (type === 5) out.push(v.getUint32(p + i * 8, le) / (v.getUint32(p + i * 8 + 4, le) || 1)); else if (type === 10) out.push(v.getInt32(p + i * 8, le) / (v.getInt32(p + i * 8 + 4, le) || 1)); else if (type === 9) out.push(v.getInt32(p + i * 4, le));
      }
      if (type === 2) { var s = ""; for (i = 0; i < cnt; i++) { var ch = v.getUint8(p + i); if (!ch) break; s += String.fromCharCode(ch); } return s.trim(); }
      return type === 5 && out.length === 1 || out.length === 1 ? out[0] : out;
    }
    function ifd(o) {
      var t = {}, n = v.getUint16(start + o, le); if (n > 400) return t;
      for (var i = 0; i < n; i++) {
        var e = start + o + 2 + i * 12; if (e + 12 > v.byteLength) break; var tag = v.getUint16(e, le), type = v.getUint16(e + 2, le), cnt = v.getUint32(e + 4, le), size = (SZ[type] || 1) * cnt, p = size > 4 ? start + v.getUint32(e + 8, le) : e + 8;
        if (p + size > v.byteLength) continue; try { t[tag] = val(type, cnt, p); } catch (x) {}
      }
      return t;
    }
    var a = ifd(v.getUint32(start + 4, le)), b = a[0x8769] ? ifd(a[0x8769]) : {}, g = a[0x8825] ? ifd(a[0x8825]) : {};
    return { a: a, b: b, g: g };
  }
  var FLASH = function (n) { return n == null ? null : (n & 1) ? "fired" : "off"; };
  T.register({ name: "exif_peek", group: "local", icon: "camera2", description: "Read the camera settings hidden in a photo you attach (JPEG): camera, lens, aperture, shutter speed, ISO and more. Nothing leaves your device.",
    hint: "Use it only when the visitor has attached a photo and asks about its camera, lens, settings, when it was taken or its metadata.",
    args: {},
    run: async function (a, ctx) {
      var im = (ctx.images || [])[0]; if (!im) throw new Error("Attach a photo (JPEG) to your message and I can read its camera settings.");
      var buf = await im.blob.arrayBuffer(), x = exifParse(buf), thumb = null, dim = null;
      try { var bmp = await createImageBitmap(im.blob), w = 84, h = Math.max(1, Math.round(bmp.height * w / bmp.width)), cv = document.createElement("canvas"); cv.width = w; cv.height = h; cv.getContext("2d").drawImage(bmp, 0, 0, w, h); dim = bmp.width + " × " + bmp.height; thumb = cv.toDataURL("image/jpeg", .5); bmp.close && bmp.close(); } catch (e) {}
      if (!x || !(x.a[0x010F] || x.a[0x0110] || x.b[0x829A] || x.b[0x829D])) { var none = { file: im.name, size_kb: Math.round(im.blob.size / 1024), dimensions: dim, exif: false, note: "This image has no camera metadata. Screenshots, PNGs, WebP and photos exported with metadata stripped (many social apps do this) carry none." }; return withView(none, { file: im.name, thumb: thumb, dim: dim, none: true }); }
      var A = x.a, B = x.b, G = x.g, cam = [A[0x010F], A[0x0110]].filter(Boolean).join(" ").replace(/^(\w+) \1/i, "$1"), exp = B[0x829A], lat = null, lon = null;
      function dms(p, ref) { if (!Array.isArray(p) || p.length < 3) return null; var d = p[0] + p[1] / 60 + p[2] / 3600; return Math.round((/[SW]/i.test(ref) ? -d : d) * 100) / 100; }
      lat = dms(G[2], G[1]); lon = dms(G[4], G[3]);
      var res = { file: im.name, camera: cam || null, lens: B[0xA434] || null, aperture: B[0x829D] ? "f/" + r1(B[0x829D]) : null, shutter: exp ? (exp >= 1 ? r1(exp) + " s" : "1/" + Math.round(1 / exp) + " s") : null, iso: B[0x8827] || null,
        focal_length: B[0x920A] ? Math.round(B[0x920A]) + " mm" : null, focal_length_35mm: B[0xA405] ? B[0xA405] + " mm" : null, exposure_comp: B[0x9204] != null ? (B[0x9204] > 0 ? "+" : "") + r1(B[0x9204]) + " EV" : null, flash: FLASH(B[0x9209]),
        taken: B[0x9003] ? String(B[0x9003]).replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3") : null, software: A[0x0131] || null, dimensions: dim, size_kb: Math.round(im.blob.size / 1024), location_embedded: lat != null && lon != null ? "yes (about " + lat + ", " + lon + ")" : "no", exif: true };
      Object.keys(res).forEach(function (k) { if (res[k] == null) delete res[k]; });
      return withView(res, { file: im.name, thumb: thumb, dim: dim, cam: res.camera, lens: res.lens, f: res.aperture, s: res.shutter, iso: res.iso, mm: res.focal_length, mm35: res.focal_length_35mm, ev: res.exposure_comp, flash: res.flash, taken: res.taken, gps: lat != null && lon != null, soft: res.software });
    },
    view: function (r) { var v = r._v; if (v && v.thumb && JSON.stringify(v).length > 5200) v.thumb = null; return v; },
    brief: function (r) { return r.exif === false ? "no EXIF" : [r.aperture, r.shutter, r.iso ? "ISO " + r.iso : ""].filter(Boolean).join(" · ") || r.camera || "read"; },
    direct: function (r) { return r.exif === false ? r.note : "**" + (r.camera || "Camera unknown") + "**" + (r.lens ? " with " + r.lens : "") + "\n\n" + ["aperture", "shutter", "iso", "focal_length", "exposure_comp", "taken"].filter(function (k) { return r[k]; }).map(function (k) { return "- " + k.replace(/_/g, " ") + ": **" + r[k] + "**"; }).join("\n") + (r.location_embedded && r.location_embedded[0] === "y" ? "\n\n*This photo has a location embedded in it.*" : ""); } });

  /* =====================================================================================================
     the site: site_search, resume_query, open_page, theme
     ===================================================================================================== */
  var SITE = [["home", "/", "house", ["home", "homepage", "main", "landing", "index"]], ["resume", "/resume", "file-earmark-text", ["resume", "cv", "experience", "work history"]], ["projects", "/projects", "terminal", ["projects", "project", "portfolio of projects", "work", "things he built"]],
    ["photography", "/photography", "camera", ["photography", "photos", "photo", "gallery", "pictures", "portfolio"]], ["team", "/team", "people", ["team", "people", "about the team"]], ["contact", "/contact", "calendar-event", ["contact", "contact me", "schedule a call", "book a call", "email"]], ["ai", "/ai", "stars", ["ai", "chat", "vii", "gemini", "nano", "workbench", "assistant"]]];
  var LINKS = [["southshore.photo", "https://southshore.photo", "camera", ["southshore", "southshore.photo", "photography business", "south shore"]], ["QualGent", "https://qualgent.ai", "phone", ["qualgent", "qualgent.ai"]], ["GitHub", "https://github.com/r0aringthunder", "github", ["github", "git hub", "code"]],
    ["LinkedIn", "https://www.linkedin.com/in/will-mercer-2aa55015b/", "linkedin", ["linkedin"]], ["blog", "https://blog.wdmvii.com", "journal-text", ["blog", "posts", "writing"]], ["status page", "https://status.wdmvii.com", "activity", ["status", "uptime", "status page"]], ["map background generator", "https://map.wdmvii.com", "map", ["map", "mbg", "map generator", "map bg"]]];
  var pageCache = {};
  async function loadPage(path) {
    if (pageCache[path]) return pageCache[path];
    var tries = [path === "/" ? "/index.html" : path, path === "/" ? "/" : path + ".html"], html = null;
    for (var i = 0; i < tries.length && !html; i++) { try { var r = await fetch(tries[i], { credentials: "same-origin" }); if (r.ok) { var tx = await r.text(); if (/<main|<body/i.test(tx)) html = tx; } } catch (e) {} }
    if (!html) throw new Error("Couldn't read " + path + ".");
    var doc = new DOMParser().parseFromString(html, "text/html"); [].slice.call(doc.querySelectorAll("script,style,noscript,svg,header,footer,nav,template")).forEach(function (n) { n.remove(); });
    return (pageCache[path] = doc);
  }
  function clean(s) { return String(s).replace(/\s+/g, " ").trim(); }
  var SW = /^(the|a|an|and|or|of|to|in|on|at|for|with|is|are|was|were|be|it|this|that|about|what|which|where|who|how|does|do|did|site|website|page|pages|find|search|look|show|me|tell|will|his|her|has|have|your|you|can|any|there)$/;
  T.register({ name: "site_search", group: "site", icon: "search-heart", description: "Search the text of this website (home, resume, projects, photography, team, contact) and find which page mentions something.",
    hint: "Use it when asked to find or search something on this site, or which page covers a topic.",
    args: { query: arg("string", "the words to look for, e.g. Laravel, Mardi Gras, wedding photography") },
    run: async function (a) {
      var words = String(a.query).toLowerCase().split(/[^a-z0-9+#.]+/).filter(function (w) { return w.length > 1 && !SW.test(w); }); if (!words.length) throw new Error("What should I search for?");
      var hits = [];
      for (var i = 0; i < SITE.length - 1; i++) {
        var pg = SITE[i], doc; try { doc = await loadPage(pg[1]); } catch (e) { continue; } var head = clean((doc.querySelector("h1") || {}).textContent || pg[0]);
        [].slice.call(doc.querySelectorAll("h1,h2,h3,p,li,.desc")).forEach(function (n) {
          if (n.tagName !== "LI" && n.closest("li")) return; var tx = clean(n.textContent); if (tx.length < 12 || tx.length > 700) return;
          var low = tx.toLowerCase(), sc = 0; words.forEach(function (w) { var k = low.indexOf(w); if (k > -1) sc += 2 + (k === 0 || /\W/.test(low[k - 1]) ? 1 : 0) + (/^h\d$/i.test(n.tagName) ? 2 : 0); });
          if (!sc) return; var hd = n.closest(".entry,.card,section"); var h3 = hd && hd.querySelector("h3,h2"); var id = (n.closest("[id]") || {}).id;
          hits.push({ page: pg[0], path: pg[1] + (id ? "#" + id : ""), where: clean(h3 ? h3.textContent : head), text: tx.length > 220 ? tx.slice(0, 217) + "…" : tx, score: sc / Math.log(8 + tx.length) });
        });
      }
      hits.sort(function (x, y) { return y.score - x.score; });
      var seen = {}, out = hits.filter(function (h) { var k = h.page + "|" + h.where; if (seen[k]) return false; seen[k] = 1; return true; }).slice(0, 5).map(function (h) { delete h.score; return h; });
      if (!out.length) return "Nothing on this site mentions “" + a.query + "”.";
      Object.defineProperty(out, "_q", { value: words, enumerable: false }); return out;
    },
    view: function (r, a) { return typeof r === "string" ? null : { query: a.query, words: r._q || [], hits: r }; },
    brief: function (r) { return typeof r === "string" ? "no matches" : r.length + (r.length === 1 ? " match" : " matches"); },
    direct: function (r) { return typeof r === "string" ? r : "Found on this site:\n\n" + r.map(function (h) { return "- **" + h.page + "** · " + h.where + ": " + h.text + " ([open](" + h.path + "))"; }).join("\n"); } });

  T.register({ name: "resume_query", group: "site", icon: "file-earmark-person", description: "Look through Will's resume: jobs by company or year, and skills by category.",
    hint: "Use it for questions about Will's jobs, employers, roles, years, or which languages and tools he knows. Pass a company, year or skill, or leave empty for everything.",
    args: { query: arg("string", "a company, year, role or skill, e.g. QualGent, 2022, Laravel; omit for everything", false) },
    run: async function (a) {
      var doc = await loadPage("/resume"), q = String(a.query || "").toLowerCase(), yr = (q.match(/\b(19|20)\d{2}\b/) || [])[0], words = q.split(/[^a-z0-9+#.]+/).filter(function (w) { return w.length > 1 && !SW.test(w) && !/^(19|20)\d{2}$/.test(w) && !/^(resume|experience|work|worked|job|jobs|role|roles|skills?|stack|employer|employers|years?|history)$/.test(w); });
      var jobs = [].slice.call(doc.querySelectorAll(".entry")).map(function (e) {
        var top = clean((e.querySelector(".e-top") || {}).textContent || ""), m = top.match(/^(\S+)\s*·\s*(\d{4}-\d{2})\s*→\s*(\d{4}-\d{2}|present)/), subs = [].slice.call(e.querySelectorAll(".e-sub > span:not(.tag):not(:nth-child(2))")).map(function (s) { return clean(s.textContent); });
        return { commit: m ? m[1] : "", from: m ? m[2] : "", to: m ? m[3] : "", role: clean((e.querySelector("h3") || {}).textContent || ""), company: subs[0] || "", place: subs[1] || "", current: e.classList.contains("cur"), bullets: [].slice.call(e.querySelectorAll("li")).map(function (li) { return clean(li.textContent); }) };
      });
      var skills = [].slice.call(doc.querySelectorAll(".sk")).map(function (s) { return { group: clean((s.querySelector("h3") || {}).textContent || ""), items: [].slice.call(s.querySelectorAll(".chips span")).map(function (c) { return clean(c.textContent); }) }; });
      function jobHit(j) {
        if (yr) { var y0 = +j.from.slice(0, 4), y1 = j.to === "present" ? new Date().getFullYear() : +j.to.slice(0, 4); if (+yr < y0 || +yr > y1) return false; }
        if (!words.length) return true; var blob = (j.role + " " + j.company + " " + j.place + " " + j.bullets.join(" ")).toLowerCase(); return words.some(function (w) { return blob.indexOf(w) > -1; });
      }
      var jf = jobs.filter(jobHit), sf = skills.map(function (s) { var items = words.length ? s.items.filter(function (i) { return words.some(function (w) { return i.toLowerCase().indexOf(w) > -1 || s.group.toLowerCase().indexOf(w) > -1; }); }) : s.items; return { group: s.group, items: items }; }).filter(function (s) { return s.items.length; });
      if (!jf.length && !(words.length ? sf : yr ? [] : skills).length) return "Nothing on the resume matches “" + a.query + "”.";
      return { query: a.query || "", jobs: jf, skills: words.length ? sf : yr ? [] : skills };
    },
    view: function (r) { return typeof r === "string" ? null : { query: r.query, jobs: r.jobs.map(function (j) { return { commit: j.commit, from: j.from, to: j.to, role: j.role, company: j.company, place: j.place, current: j.current, bullets: j.bullets.slice(0, 3).map(function (b) { return b.length > 150 ? b.slice(0, 147) + "…" : b; }) }; }).slice(0, 4), skills: r.skills.slice(0, 4).map(function (s) { return { group: s.group, items: s.items.slice(0, 14) }; }) }; },
    brief: function (r) { return typeof r === "string" ? "no matches" : r.jobs.length + " role" + (r.jobs.length === 1 ? "" : "s") + (r.skills.length ? " · " + r.skills.length + " skill group" + (r.skills.length === 1 ? "" : "s") : ""); },
    direct: function (r) { return typeof r === "string" ? r : r.jobs.map(function (j) { return "**" + j.role + "** · " + j.company + " (" + j.from + " → " + j.to + ")\n" + j.bullets.map(function (b) { return "- " + b; }).join("\n"); }).concat(r.skills.map(function (s) { return "**" + s.group + ":** " + s.items.join(", "); })).join("\n\n"); } });

  function findPage(q) {
    q = String(q || "").toLowerCase().replace(/^the\s+/, "").replace(/\s+(page|section|site)$/, "").trim(); var best = null, bs = 0;
    SITE.concat(LINKS).forEach(function (p, i) { p[3].concat([p[0].toLowerCase()]).forEach(function (al) { var sc = al === q ? 100 : q.indexOf(al) > -1 ? 40 + al.length : al.indexOf(q) > -1 && q.length > 2 ? 20 : 0; if (sc > bs) { bs = sc; best = { name: p[0], path: p[1], icon: p[2], external: /^https?:/.test(p[1]) }; } }); });
    return best;
  }
  T.register({ name: "open_page", group: "site", icon: "box-arrow-up-right", description: "Take the visitor to a page of this site (resume, projects, photography, team, contact…) or one of Will's links (GitHub, LinkedIn, blog, southshore.photo).",
    hint: "Use it when asked to go to, open or take them to a page or link. The chat is saved, so they can come back.",
    args: { page: arg("string", "e.g. resume, photography, contact, github, blog") },
    run: function (a) {
      var p = findPage(a.page); if (!p) throw new Error("I don't know a page called “" + a.page + "”. I can open: " + SITE.concat(LINKS).map(function (x) { return x[0]; }).join(", ") + ".");
      p.id = Date.now().toString(36); if (!p.external && location.pathname.replace(/\/$/, "") === p.path.replace(/\/$/, "") && p.path !== "/") p.here = true; return p;
    },
    view: function (r) { return r; }, brief: function (r) { return r.name; },
    direct: function (r) { return r.here ? "You're already on **" + r.name + "**." : "Opening **" + r.name + "** now… [or click here](" + r.path + ")."; } });

  T.register({ name: "theme", group: "site", icon: "circle-half", description: "Switch this site between dark and light mode.",
    hint: "Use it when asked for dark mode, light mode, or to switch or toggle the theme.",
    args: { mode: arg("string", "dark, light or toggle", false) },
    run: function (a) {
      var root = document.documentElement, cur = root.getAttribute("data-theme") === "light" ? "light" : "dark", m = String(a.mode || "toggle").toLowerCase(), want = /light|day|bright/.test(m) ? "light" : /dark|night/.test(m) ? "dark" : cur === "dark" ? "light" : "dark";
      if (want !== cur) { var b = document.getElementById("theme-btn"); if (b) b.click(); else { root.setAttribute("data-theme", want); try { localStorage.setItem("theme", want); } catch (e) {} } }
      return { theme: want, previous: cur, changed: want !== cur };
    },
    view: function (r) { return r; }, brief: function (r) { return r.changed ? r.theme + " mode" : "already " + r.theme; },
    direct: function (r) { return r.changed ? "Switched to **" + r.theme + " mode**." : "It's already in **" + r.theme + " mode**."; } });

  /* =====================================================================================================
     the internet: github, currency, define
     ===================================================================================================== */
  function ago(iso) { var s = (Date.now() - new Date(iso).getTime()) / 1000; return s < 3600 ? Math.max(1, Math.round(s / 60)) + "m ago" : s < 86400 ? Math.round(s / 3600) + "h ago" : s < 86400 * 60 ? Math.round(s / 86400) + "d ago" : Math.round(s / 86400 / 30) + "mo ago"; }
  T.register({ name: "github", group: "web", net: "api.github.com", icon: "github", timeout: 20000, description: "Will's GitHub profile (r0aringthunder): his most recently updated repositories and latest public activity.",
    hint: "Use it for questions about Will's GitHub, repositories, code, open source work or recent activity.",
    args: { user: arg("string", "a GitHub username; omit for Will's (r0aringthunder)", false), query: arg("string", "optional text to filter repository names", false) },
    run: async function (a, ctx) {
      var u = String(a.user || "r0aringthunder").replace(/^@/, ""); if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(u)) throw new Error("That isn't a GitHub username.");
      var base = "https://api.github.com/users/" + u, res = await Promise.all([net("api.github.com", "profile of " + u, base, ctx.signal), net("api.github.com", "repositories of " + u, base + "/repos?sort=pushed&per_page=30", ctx.signal), net("api.github.com", "public activity of " + u, base + "/events/public?per_page=30", ctx.signal).catch(function () { return []; })]);
      var p = res[0], q = String(a.query || "").toLowerCase(), repos = (res[1] || []).filter(function (r) { return !r.fork && (!q || (r.name + " " + (r.description || "")).toLowerCase().indexOf(q) > -1); }).slice(0, 6).map(function (r) { return { name: r.name, description: r.description || "", language: r.language || "", stars: r.stargazers_count, pushed: r.pushed_at, url: r.html_url }; });
      var seen = {}, acts = (res[2] || []).map(function (e) {
        var repo = (e.repo && e.repo.name || "").replace(/^[^/]+\//, ""), pl = e.payload || {}, what = null;
        if (e.type === "PushEvent") { var c = pl.commits && pl.commits.length ? pl.commits[pl.commits.length - 1].message.split("\n")[0] : ""; what = c ? "pushed “" + c.slice(0, 70) + "”" : "pushed commits"; }
        else if (e.type === "CreateEvent") what = "created " + (pl.ref_type || "repo") + (pl.ref ? " " + pl.ref : ""); else if (e.type === "PullRequestEvent") what = pl.action + " a pull request"; else if (e.type === "IssuesEvent") what = pl.action + " an issue"; else if (e.type === "WatchEvent") what = "starred"; else if (e.type === "ReleaseEvent") what = "published a release"; else if (e.type === "ForkEvent") what = "forked";
        if (!what) return null; var k = repo + what; if (seen[k]) return null; seen[k] = 1; return { repo: repo, what: what, at: e.created_at };
      }).filter(Boolean).slice(0, 5);
      if (!repos.length && q) return "No repositories of " + u + " match “" + a.query + "”.";
      return withView({ user: p.login, name: p.name || "", bio: p.bio || "", public_repos: p.public_repos, followers: p.followers, profile: p.html_url, repositories: repos.map(function (r) { return { name: r.name, description: r.description, language: r.language, stars: r.stars, updated: ago(r.pushed) }; }), recent_activity: acts.map(function (x) { return x.repo + ": " + x.what + " (" + ago(x.at) + ")"; }) },
        { user: p.login, name: p.name || p.login, bio: p.bio || "", avatar: p.avatar_url, repos: p.public_repos, followers: p.followers, url: p.html_url, list: repos.map(function (r) { return { n: r.name, d: String(r.description).slice(0, 90), l: r.language, s: r.stars, u: ago(r.pushed), h: r.url }; }), acts: acts.map(function (x) { return { r: x.repo, w: x.what, t: ago(x.at) }; }) });
    },
    view: function (r) { return typeof r === "string" ? null : r._v; }, brief: function (r) { return typeof r === "string" ? "no matches" : r.public_repos + " repos"; },
    direct: function (r) { return typeof r === "string" ? r : "**" + (r.name || r.user) + "** on GitHub (" + r.public_repos + " public repos, " + r.followers + " followers)\n\n" + r.repositories.map(function (x) { return "- **" + x.name + "**" + (x.language ? " (" + x.language + ")" : "") + (x.description ? " — " + x.description : "") + " · updated " + x.updated; }).join("\n") + (r.recent_activity.length ? "\n\nRecent activity:\n" + r.recent_activity.map(function (x) { return "- " + x; }).join("\n") : "") + "\n\n*Source: [GitHub](" + r.profile + ")*"; } });

  function curCode(s) { s = String(s || "").toLowerCase().trim().replace(/^(us|u\.s\.|american)\s+/, "").replace(/\s+/g, " "); if (/^canadian (dollars?)$/.test(s)) return "CAD"; if (/^australian (dollars?)$/.test(s)) return "AUD"; if (/^new zealand (dollars?)$/.test(s)) return "NZD"; if (/^mexican pesos?$/.test(s)) return "MXN"; if (/^(british )?pounds?( sterling)?$/.test(s)) return "GBP"; if (/^swiss francs?$/.test(s)) return "CHF"; return CUR[s] || (/^[a-z]{3}$/i.test(s) ? s.toUpperCase() : null); }
  T.register({ name: "currency", group: "web", net: "api.frankfurter.dev", icon: "currency-exchange", description: "Convert money between currencies using the European Central Bank's daily rates, with a 30-day trend.",
    hint: "Use it to convert money (dollars, euros, yen, pesos…). Use convert_units for everything that isn't money.",
    args: { amount: arg("number", "how much"), from: arg("string", "currency code or name, e.g. USD, euros"), to: arg("string", "currency code or name, e.g. JPY, pounds") },
    run: async function (a, ctx) {
      var f = curCode(a.from), t = curCode(a.to), n = +a.amount; if (!f || !t) throw new Error("I don't know the currency “" + (f ? a.to : a.from) + "”."); if (!isFinite(n)) throw new Error("amount must be a number.");
      if (f === t) return withView({ amount: n, from: f, to: t, result: n, rate: 1, date: "today" }, { amount: n, from: f, to: t, result: n, rate: 1, date: "", series: [] });
      var start = new Date(Date.now() - 32 * DAY).toISOString().slice(0, 10), res;
      try { res = await Promise.all([net("api.frankfurter.dev", "rate " + f + " → " + t, "https://api.frankfurter.dev/v1/latest?base=" + f + "&symbols=" + t, ctx.signal), net("api.frankfurter.dev", "30-day trend " + f + " → " + t, "https://api.frankfurter.dev/v1/" + start + "..?base=" + f + "&symbols=" + t, ctx.signal).catch(function () { return null; })]); }
      catch (e) { if (/404|422/.test(e.message)) throw new Error("The ECB doesn't publish a rate for " + f + " → " + t + "."); throw e; }
      var rate = res[0].rates[t], series = res[1] && res[1].rates ? Object.keys(res[1].rates).sort().map(function (d) { return res[1].rates[d][t]; }).filter(function (x) { return x != null; }) : [];
      var out = { amount: n, from: f, to: t, rate: rate, result: Math.round(n * rate * 100) / 100, date: res[0].date, change_30d_pct: series.length > 2 ? Math.round((rate / series[0] - 1) * 1000) / 10 : null };
      return withView(out, { amount: n, from: f, to: t, result: out.result, rate: rate, date: res[0].date, series: series.slice(-24).map(function (x) { return Math.round(x * 1e5) / 1e5; }), ch: out.change_30d_pct });
    },
    view: function (r) { return r._v; }, brief: function (r) { return r.result + " " + r.to; },
    direct: function (r) { return "**" + r.amount.toLocaleString() + " " + r.from + " = " + r.result.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + r.to + "**\n\nRate: 1 " + r.from + " = " + r.rate + " " + r.to + " (ECB, " + r.date + ")" + (r.change_30d_pct != null ? "; " + (r.change_30d_pct >= 0 ? "up " : "down ") + Math.abs(r.change_30d_pct) + "% over 30 days" : "") + ".\n\n*Source: Frankfurter / European Central Bank*"; } });

  T.register({ name: "define", group: "web", net: "api.dictionaryapi.dev", icon: "book", description: "Look up an English word: how to say it, what it means and an example.",
    hint: "Use it for 'define X', 'what does X mean' or how to pronounce a single word. Use wikipedia for people, places and topics.",
    args: { word: arg("string", "one English word, e.g. serendipity") },
    run: async function (a, ctx) {
      var w = String(a.word).trim().toLowerCase().replace(/[^a-z' -]/g, "").slice(0, 40); if (!w) throw new Error("Which word?");
      var j; try { j = await net("api.dictionaryapi.dev", "definition: " + w, "https://api.dictionaryapi.dev/api/v2/entries/en/" + enc(w), ctx.signal); } catch (e) { if (/404/.test(e.message)) return "No dictionary entry for “" + w + "”."; throw e; }
      var e0 = j[0] || {}, ph = (e0.phonetics || []).filter(function (p) { return p.audio; })[0] || {}, text = e0.phonetic || (e0.phonetics || []).map(function (p) { return p.text; }).filter(Boolean)[0] || "";
      var meanings = (e0.meanings || []).slice(0, 3).map(function (m) { return { pos: m.partOfSpeech, defs: (m.definitions || []).slice(0, 2).map(function (d) { return { d: String(d.definition).slice(0, 200), e: d.example ? String(d.example).slice(0, 140) : "" }; }), syn: (m.synonyms || []).slice(0, 4) }; });
      return withView({ word: e0.word || w, phonetic: text, meanings: meanings.map(function (m) { return { part_of_speech: m.pos, definitions: m.defs.map(function (d) { return d.d + (d.e ? " (e.g. “" + d.e + "”)" : ""); }), synonyms: m.syn }; }), source: "dictionaryapi.dev" }, { word: e0.word || w, ph: text, audio: ph.audio || "", m: meanings });
    },
    view: function (r) { return typeof r === "string" ? null : r._v; }, brief: function (r) { return typeof r === "string" ? "not found" : r.word; },
    direct: function (r) { return typeof r === "string" ? r : "**" + r.word + "**" + (r.phonetic ? " " + r.phonetic : "") + "\n\n" + r.meanings.map(function (m) { return "*" + m.part_of_speech + "*\n" + m.definitions.map(function (d, i) { return (i + 1) + ". " + d; }).join("\n"); }).join("\n\n") + "\n\n*Source: dictionaryapi.dev*"; } });

  /* =====================================================================================================
     the heuristics: plain-language triggers for each tool
     ===================================================================================================== */
  function quoted(t) { var m = t.match(/["“]([\s\S]{1,2000}?)["”]/) || t.match(/`([^`]{1,2000})`/); return m ? m[1] : ""; }
  var DATE_G = function () { return new RegExp("\\b(?:" + T.DATE_SRC + ")\\b", "gi"); };
  T.heuristics.push(function (t, l, names, add, out, o) {
    var m;
    // timer
    if (/\b(timer|countdown|stopwatch|remind me in)\b/.test(l) && /\b(set|start|begin|make|run|create|put|give|need|want|new|for|stopwatch|countdown)\b/.test(l)) {
      var sec = parseDuration(l.replace(/\bfor\b/, " ")), lb = (l.match(/\b(?:for|called|named|labell?ed|to time)\s+(?:my |the |a |an )?([a-z][a-z ]{1,24}?)(?:\s+(?:for|in)\b|[?.!,]|$)/) || [])[1];
      if (lb && /\b(minutes?|seconds?|hours?|timer|countdown)\b/.test(lb)) lb = "";
      add("timer", Object.assign(/stopwatch/.test(l) || !sec ? {} : { duration: fmtDur(sec) }, lb ? { label: lb } : {}));
    }
    // random
    var dice = l.match(/\b(\d+)?\s*d\s*(\d{1,3})\b/) && /\b(roll|dice|die|d\d)/.test(l) ? l.match(/\b(\d+)?\s*d\s*(\d{1,3})\b/) : null;
    if (dice) add("random", { kind: "dice", spec: (dice[1] || 1) + "d" + dice[2] });
    else if (/\b(roll|rolls)\b.*\b(dice|die)\b|\b(dice|die)\b.*\broll/.test(l) || /\broll a (die|dice)\b/.test(l)) add("random", { kind: "dice", spec: ((l.match(/\b(\d+|two|three|four|five|six)\s+(?:dice|dies)\b/) || [])[1] || "1").replace(/two/, 2).replace(/three/, 3).replace(/four/, 4).replace(/five/, 5).replace(/six/, 6) + "d6" });
    else if (/\b(flip|toss)\b.*\bcoins?\b|\bheads or tails\b|\bcoin (flip|toss)\b/.test(l)) add("random", { kind: "coin", spec: (l.match(/\b(\d+)\s*coins?\b/) || [])[1] || "" });
    else if ((m = l.match(/\b(?:random|pick|give me)\b[^0-9\-]*(?:number|integer)?[^0-9\-]*(-?\d+)\s*(?:-|to|and|through)\s*(-?\d+)/)) && /\brandom|pick|number\b/.test(l)) add("random", { kind: "number", spec: m[1] + "-" + m[2] });
    else if (/\b(generate|make|create|give me)\b.*\b(password|passphrase)\b/.test(l)) add("random", { kind: "password", spec: (l.match(/(\d+)\s*(?:-| )?(?:char|character|digit|letter)/) || l.match(/\blength (?:of )?(\d+)/) || [])[1] || "16" });
    else if (/\b(generate|make|create|give me)\b.*\b(uuid|guid)\b/.test(l)) add("random", { kind: "uuid" });
    else if ((m = t.match(/\b(?:pick|choose|decide|select)\b[^:]*?(?:between|from|one of|:)\s+(.{3,300}?)[?.!]*$/i)) && /,|\bor\b/i.test(m[1])) add("random", { kind: "pick", spec: m[1] });
    // color
    if (/\b(colou?rs?|hex|rgb|hsl|palette|contrast|shade|swatch)\b|#[0-9a-f]{3,8}\b/i.test(l)) {
      var cm = t.match(/#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3,4}\b/i) || t.match(/\b(?:rgba?|hsla?)\([^)]*\)/i) || t.match(/\b\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\b/);
      if (!cm) { var ws = l.match(/[a-z]+/g) || []; for (var wi = 0; wi < ws.length && !cm; wi++) if (ws[wi].length > 2 && !/^[0-9a-f]{3,8}$/.test(ws[wi]) && !/^(color|colour|palette|contrast|shade|hex|code|what|the|for|and|convert|make|give|show|tell|rgb|hsl|swatch|matching|goes|with|good|best|text|like|are|this|that|colors|colours)$/.test(ws[wi]) && parseColor(ws[wi])) cm = [ws[wi]]; }
      if (cm) add("color", { color: cm[0] });
    }
    // text_stats
    var qt = quoted(t), act = /\bbase ?64\b/.test(l) ? (/\bdecode\b/.test(l) ? "base64_decode" : "base64_encode") : /\burl[- ]?(en|de)code/.test(l) ? (/decode/.test(l) ? "url_decode" : "url_encode") : /\b(format|prettify|pretty[- ]print|beautify)\b.*\bjson\b/.test(l) ? "json_format" : /\bslug(ify)?\b/.test(l) ? "slug" : /\b(uppercase|upper case|all caps)\b/.test(l) ? "upper" : /\b(lowercase|lower case)\b/.test(l) ? "lower" : /\btitle case\b/.test(l) ? "title" : /\bsort\b.*\blines\b/.test(l) ? "sort_lines" : /\b(dedupe|remove duplicate)\b/.test(l) ? "dedupe_lines" : /\breverse\b.*\b(text|string|this|the following|["“])/.test(l) ? "reverse" : "";
    var counting = /\b(word count|character count|how many (words|characters|letters|sentences)|count (the |my )?(words|characters|letters)|reading time|how long (is|would|to) (this|it) (take )?to read)\b/.test(l);
    if ((act || counting) && (qt || (m = t.match(/:\s*([\s\S]{2,})$/)) || o.files)) add("text_stats", Object.assign({}, qt || (m && m[1]) ? { text: (qt || m[1]).trim() } : {}, act ? { action: act } : {}));
    // date_math
    var dates = (l.match(DATE_G()) || []).map(function (x) { return x.replace(/^on /, "").trim(); }).filter(function (x) { return !/^(today|tonight|now)$/.test(x); }), addm = l.match(/(\d+)\s*(day|week|month|year)s?\s*(from now|from today|from|after|ago|before|later|away)?\b/);
    var datey = /\b(how (many )?(days?|weeks?|months?)|how long|days? (until|till|since|between|to|before|after)|countdown to|what (day|weekday|date)( of the week)?|which day|what('s| is) the date|date (in|on)|when is)\b/.test(l);
    var sky = out.some(function (x) { return /^(weather|golden_hour|air_quality|sun_moon)$/.test(x.tool); });
    if (datey && !sky && !/\b(timer|stopwatch)\b/.test(l)) {
      if (addm && /from now|from today|after|ago|before|later|away|from/.test(addm[3] || "") && !/\bhow (many|long)\b/.test(l.replace(/\bhow (many|long) (days?|weeks?|months?) (is|are|until|till|since|between)/, ""))) {
        add("date_math", { date: dates[0] || "today", add: (/ago|before/.test(addm[3] || "") ? "-" : "") + addm[1] + " " + addm[2] + "s" });
      } else if (dates.length) { add("date_math", dates.length > 1 ? { date: dates[0], other: dates[1] } : { date: dates[0] }); }
      else if (/\bwhat day\b.*\b(today|is it)\b/.test(l)) { /* the datetime tool already covers "what day is it" */ }
      if (out.some(function (x) { return x.tool === "date_math"; })) { for (var di = out.length - 1; di >= 0; di--) if (out[di].tool === "datetime" || out[di].tool === "calculator") out.splice(di, 1); }
    } else if (addm && /\b(date|day)\b/.test(l) && /from now|from today/.test(addm[3] || "")) add("date_math", { date: "today", add: addm[1] + " " + addm[2] + "s" });
    // exif_peek
    if (o.images && /\b(exif|metadata|camera settings|settings (did|was|were)|what (camera|lens|aperture|iso|shutter|focal)|which (camera|lens)|shot (with|on)|taken with|how was (this|it) (shot|taken)|aperture|shutter speed|f[- ]?stop)\b/.test(l)) add("exif_peek", {});
    // site_search / resume_query / open_page / theme
    var mine = /\b(will|will's|mercer|his|he|your|you|r0aringthunder|wdmvii)\b/.test(l);
    if (/\b(search|find|look for|looking for)\b.*\b(this|the|your|his|will'?s)\s+(site|website|pages?)\b|\b(site|website) search\b|\bwhich page\b|\bwhere (on|in) (this|the|your) (site|website)\b|\bdoes (this|the|your) (site|website) (mention|say|have|talk|cover)\b/.test(l)) {
      var sq = quoted(t) || t.replace(/\b(please|can you|could you|search|find|look for|looking for|on|in|the|this|your|his|will'?s|site|website|pages?|for|which page|where|mentions?|covers?|talks? about|does|say|have)\b/gi, " ").replace(/[?.!]/g, " ").replace(/\s+/g, " ").trim(); if (sq) add("site_search", { query: sq.slice(0, 120) });
    }
    if (mine && /\b(resume|résumé|cv|work history|jobs?|employers?|worked (at|for)|where (has|did|does) (he|will)|employment|career|what (languages|tools|technologies)|stack|skills|(?:in|during|back in) (?:19|20)\d{2})\b/.test(l) && !/\b(photo|photography|picture)\b/.test(l)) {
      var rq = (l.match(/\b(?:19|20)\d{2}\b/) || [])[0] || (t.match(/\b(QualGent|Hire Dragons|southshore(?:\.photo)?)\b/i) || [])[0] || (t.match(/\b(Laravel|PHP|Python|TypeScript|JavaScript|Docker|AWS|MySQL|Stripe|Nginx|Git|Linux)\b/i) || [])[0] || "";
      add("resume_query", rq ? { query: rq } : {}); for (var ri = out.length - 1; ri >= 0; ri--) if (out[ri].tool === "about_will") out.splice(ri, 1);
    }
    if (/\b(take me|bring me|go to|go over to|open|navigate to|head to|jump to|send me to)\b/.test(l) && !/\b(photos? of|pictures? of|latest|recent)\b/.test(l) && (m = findPage((l.match(/\b(?:take me|bring me|go|go over|open|navigate|head|jump|send me)\s+(?:to\s+)?(?:the\s+|your\s+|his\s+|will'?s\s+)?([a-z.]+(?:\s+[a-z.]+)?)/) || [])[1])) && (m.external || /\b(page|site|section|home|resume|projects|photography|team|contact|github|linkedin|blog|status|southshore|qualgent)\b/.test(l))) add("open_page", { page: m.name });
    if (out.some(function (x) { return /^(site_search|resume_query|open_page)$/.test(x.tool); })) for (var si = out.length - 1; si >= 0; si--) if (out[si].tool === "wikipedia") out.splice(si, 1);
    if (/\b(dark|light) (mode|theme)\b|\b(switch|toggle|change|turn)\b.*\b(theme|dark|light)\b|\bgo (dark|light)\b|\b(too|it'?s) (bright|dark)\b/.test(l)) add("theme", { mode: /\bdark\b|too bright/.test(l) && !/\bnot dark|too dark|light (mode|theme)\b/.test(l) ? "dark" : /\blight\b|too dark/.test(l) ? "light" : "toggle" });
    // github / currency / define
    if (/\bgithub\b|\brepos?\b|\brepositor(y|ies)\b|\bopen[- ]source\b|\bcommits?\b/.test(l) && (mine || /\bgithub\b/.test(l)) && !/\b(photo|photography|open|go to|take me)\b/.test(l)) {
      var gu = (t.match(/github\.com\/([\w-]+)/i) || t.match(/@([\w-]{2,39})/) || [])[1]; add("github", gu && gu.toLowerCase() !== "r0aringthunder" ? { user: gu } : {});
    }
    if ((m = l.match(/(-?\d[\d,]*(?:\.\d+)?)\s*(?:k\b)?\s*((?:u\.?s\.? |canadian |australian |british |swiss |mexican |new zealand )?[a-z]{3,12})\s+(?:to|in|into|as|for)\s+((?:u\.?s\.? |canadian |australian |british |swiss |mexican |new zealand )?[a-z]{3,12})\b/)) && curCode(m[2]) && curCode(m[3]) && curCode(m[2]) !== curCode(m[3]) && (CUR[m[2].replace(/^(u\.?s\.? )/, "")] || m[2].length === 3) && (CUR[m[3]] || m[3].length === 3 || /\s/.test(m[3]))) add("currency", { amount: +m[1].replace(/,/g, ""), from: curCode(m[2]), to: curCode(m[3]) });
    else if ((m = l.match(/\bhow much is\s+(-?\d[\d,]*(?:\.\d+)?)\s+([a-z]{3,12})\s+in\s+([a-z]{3,12})\b/)) && curCode(m[2]) && curCode(m[3])) add("currency", { amount: +m[1].replace(/,/g, ""), from: curCode(m[2]), to: curCode(m[3]) });
    if ((m = t.match(/^\s*(?:please\s+)?(?:can you\s+)?(?:define|definition of|what(?:'s| is| does)? the (?:definition|meaning) of|meaning of)\s+(?:the (?:word )?|a |an )?["“']?([A-Za-z][A-Za-z'-]{1,30})["”']?\s*[?.!]*$/i) || t.match(/^\s*what does\s+["“']?([A-Za-z][A-Za-z'-]{1,30})["”']?\s+mean\s*[?.!]*$/i) || t.match(/^\s*how (?:do (?:you|i) )?(?:say|pronounce)\s+["“']?([A-Za-z][A-Za-z'-]{1,30})["”']?\s*[?.!]*$/i))) add("define", { word: m[1].toLowerCase() });
    // wikipedia answers "what is …" for anything, so once a specific tool has claimed the message it steps aside
    if (out.some(function (x) { return x.tool !== "wikipedia"; })) for (var wi2 = out.length - 1; wi2 >= 0; wi2--) if (out[wi2].tool === "wikipedia" && /\b(#[0-9a-f]{3,8}|rgb|hsl|hex|colou?r|moon|tide|aqi|air quality|timer|github|define|mean)\b/i.test(JSON.stringify(out[wi2].args))) out.splice(wi2, 1);
  });
})();
