/* Media helpers for the /gemini composer: crop an image, trim an audio clip, read text files.
   No libraries — canvas for the cropper, Web Audio for decoding, playback and the waveform. */
(function () {
  "use strict";
  var M = window.NanoMedia = {};
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmtTime(s) { var m = Math.floor(s / 60); return m + ":" + (s % 60 < 10 ? "0" : "") + (s % 60).toFixed(1); }

  /* ---------- modal shell ---------- */
  function modal(title, icon) {
    var prevFocus = document.activeElement, root = el("div", "m-back"), card = el("div", "m-card", '<div class="m-head"><i class="bi bi-' + icon + '"></i><h3>' + title + '</h3><button class="ibtn m-x" type="button" aria-label="Close"><i class="bi bi-x-lg"></i></button></div><div class="m-body"></div><div class="m-foot"></div>');
    root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", title); root.appendChild(card); document.body.appendChild(root); document.body.classList.add("m-open");
    var api = { root: root, body: card.querySelector(".m-body"), foot: card.querySelector(".m-foot"), onClose: null };
    api.close = function (result) { document.removeEventListener("keydown", key, true); root.remove(); document.body.classList.remove("m-open"); try { prevFocus && prevFocus.focus(); } catch (e) {} if (api.onClose) api.onClose(result); };
    function key(e) { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); api.close(null); } else if (e.key === "Enter" && !/button|textarea|input/i.test((document.activeElement || {}).tagName || "") && api.apply) { e.preventDefault(); api.apply(); } }
    document.addEventListener("keydown", key, true); card.querySelector(".m-x").addEventListener("click", function () { api.close(null); });
    root.addEventListener("mousedown", function (e) { if (e.target === root) api.close(null); });
    return api;
  }
  function footer(m, applyLabel, extra) {
    m.foot.innerHTML = (extra || "") + '<span class="m-spacer"></span><button class="btn btn-sm" type="button" data-m="cancel">Cancel</button><button class="btn btn-p btn-sm" type="button" data-m="apply"><i class="bi bi-check2"></i> ' + applyLabel + "</button>";
    m.foot.querySelector("[data-m=cancel]").addEventListener("click", function () { m.close(null); });
    var a = m.foot.querySelector("[data-m=apply]"); a.addEventListener("click", function () { m.apply(); }); setTimeout(function () { a.focus(); }, 30); return a;
  }

  /* ---------- image cropper ---------- */
  M.cropImage = function (blob) {
    return new Promise(async function (resolve) {
      var bmp; try { bmp = await createImageBitmap(blob); } catch (e) { resolve(null); return; }
      var NW = bmp.width, NH = bmp.height, m = modal("Crop image", "crop"), done = false;
      var maxW = Math.min(window.innerWidth * 0.86, 880), maxH = Math.max(220, window.innerHeight * 0.56), scale = Math.min(maxW / NW, maxH / NH, 1), dw = Math.round(NW * scale), dh = Math.round(NH * scale);
      m.body.innerHTML = '<div class="m-stage" style="width:' + dw + "px;height:" + dh + 'px"><canvas width="' + dw + '" height="' + dh + '"></canvas><div class="m-shade"></div><div class="m-crop" tabindex="0" aria-label="Crop area. Drag to move, drag the handles to resize."><i data-h="nw"></i><i data-h="n"></i><i data-h="ne"></i><i data-h="e"></i><i data-h="se"></i><i data-h="s"></i><i data-h="sw"></i><i data-h="w"></i><b class="m-dim"></b></div></div>' +
        '<div class="m-ratios" role="group" aria-label="Aspect ratio"><button type="button" data-r="0" class="on">Free</button><button type="button" data-r="1">1:1</button><button type="button" data-r="1.3333">4:3</button><button type="button" data-r="0.75">3:4</button><button type="button" data-r="1.7778">16:9</button><button type="button" data-r="orig">Original</button></div>';
      m.body.querySelector("canvas").getContext("2d").drawImage(bmp, 0, 0, dw, dh);
      var box = m.body.querySelector(".m-crop"), shade = m.body.querySelector(".m-shade"), dim = m.body.querySelector(".m-dim"), c = { x: 0, y: 0, w: dw, h: dh }, ratio = 0, MIN = 24;
      function paint() {
        box.style.cssText = "left:" + c.x + "px;top:" + c.y + "px;width:" + c.w + "px;height:" + c.h + "px";
        shade.style.clipPath = "polygon(0 0,100% 0,100% 100%,0 100%,0 0," + c.x + "px " + c.y + "px," + c.x + "px " + (c.y + c.h) + "px," + (c.x + c.w) + "px " + (c.y + c.h) + "px," + (c.x + c.w) + "px " + c.y + "px," + c.x + "px " + c.y + "px)";
        dim.textContent = Math.round(c.w / scale) + " × " + Math.round(c.h / scale);
      }
      function fit(r) { // the biggest box of ratio r that fits inside the current crop, centred
        var w = c.w, h = w / r; if (h > c.h) { h = c.h; w = h * r; } c = { x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w: w, h: h };
      }
      m.body.querySelector(".m-ratios").addEventListener("click", function (e) {
        var b = e.target.closest("button"); if (!b) return; m.body.querySelectorAll(".m-ratios button").forEach(function (x) { x.classList.toggle("on", x === b); });
        ratio = b.dataset.r === "orig" ? NW / NH : +b.dataset.r; if (ratio) fit(ratio); paint();
      });
      var drag = null;
      box.addEventListener("pointerdown", function (e) { var h = e.target.dataset && e.target.dataset.h; drag = { h: h || "move", sx: e.clientX, sy: e.clientY, c: Object.assign({}, c) }; box.setPointerCapture(e.pointerId); e.preventDefault(); });
      box.addEventListener("pointermove", function (e) {
        if (!drag) return; var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy, o = drag.c, h = drag.h, n = Object.assign({}, o);
        if (h === "move") { n.x = clamp(o.x + dx, 0, dw - o.w); n.y = clamp(o.y + dy, 0, dh - o.h); c = n; paint(); return; }
        if (h.indexOf("w") > -1) { n.x = clamp(o.x + dx, 0, o.x + o.w - MIN); n.w = o.x + o.w - n.x; } if (h.indexOf("e") > -1) n.w = clamp(o.w + dx, MIN, dw - o.x);
        if (h.indexOf("n") > -1) { n.y = clamp(o.y + dy, 0, o.y + o.h - MIN); n.h = o.y + o.h - n.y; } if (h.indexOf("s") > -1) n.h = clamp(o.h + dy, MIN, dh - o.y);
        if (ratio) { // keep the ratio, anchored to the edge opposite the handle being dragged
          var horiz = h === "e" || h === "w" || (h.length === 2 && Math.abs(dx) >= Math.abs(dy)), w2 = horiz ? n.w : n.h * ratio, h2 = w2 / ratio;
          var maxW = (h.indexOf("w") > -1 ? o.x + o.w : dw - o.x), maxH = (h.indexOf("n") > -1 ? o.y + o.h : dh - o.y); if (w2 > maxW) { w2 = maxW; h2 = w2 / ratio; } if (h2 > maxH) { h2 = maxH; w2 = h2 * ratio; }
          n.w = Math.max(MIN, w2); n.h = Math.max(MIN / ratio, h2); if (h.indexOf("w") > -1) n.x = o.x + o.w - n.w; if (h.indexOf("n") > -1) n.y = o.y + o.h - n.h; if (h === "n" || h === "s") n.x = o.x + (o.w - n.w) / 2; if (h === "e" || h === "w") n.y = o.y + (o.h - n.h) / 2;
        }
        c = n; paint();
      });
      box.addEventListener("pointerup", function () { drag = null; }); box.addEventListener("pointercancel", function () { drag = null; });
      box.addEventListener("keydown", function (e) { var d = e.shiftKey ? 10 : 2, k = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key]; if (!k) return; e.preventDefault(); c.x = clamp(c.x + k[0], 0, dw - c.w); c.y = clamp(c.y + k[1], 0, dh - c.h); paint(); });
      m.apply = function () {
        // Crop at the image's own resolution: never scaled down (only absurdly large crops are capped), and lossless
        // PNG when the source was PNG/WebP (screenshots, UI, text) — JPEG at 0.97 for photos.
        if (done) return; done = true; var sx = c.x / scale, sy = c.y / scale, sw = c.w / scale, sh = c.h / scale, k = Math.min(1, 8192 / Math.max(sw, sh)), out = el("canvas"), lossless = /png|webp|gif|bmp/i.test(blob.type || "");
        out.width = Math.max(1, Math.round(sw * k)); out.height = Math.max(1, Math.round(sh * k)); var g = out.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(bmp, sx, sy, sw, sh, 0, 0, out.width, out.height);
        out.toBlob(function (b) { m.close(b); }, lossless ? "image/png" : "image/jpeg", 0.97);
      };
      m.onClose = function (r) { bmp.close && bmp.close(); resolve(r || null); };
      footer(m, "Apply crop", '<button class="btn btn-sm" type="button" data-m="reset"><i class="bi bi-arrow-counterclockwise"></i> Reset</button>');
      m.foot.querySelector("[data-m=reset]").addEventListener("click", function () { c = { x: 0, y: 0, w: dw, h: dh }; ratio = 0; m.body.querySelectorAll(".m-ratios button").forEach(function (x, i) { x.classList.toggle("on", i === 0); }); paint(); });
      paint();
    });
  };

  /* ---------- audio ---------- */
  function ctxClass() { return window.AudioContext || window.webkitAudioContext; }
  M.decode = async function (blob) { var ctx = new (ctxClass())(); try { return { buf: await ctx.decodeAudioData(await blob.arrayBuffer()), ctx: ctx }; } catch (e) { ctx.close(); return null; } };
  function peaksOf(buf, n) {
    var ch = buf.getChannelData(0), step = Math.max(1, Math.floor(ch.length / n)), out = new Float32Array(n);
    for (var i = 0; i < n; i++) { var mx = 0, s = i * step, e = Math.min(ch.length, s + step); for (var j = s; j < e; j += Math.max(1, (step / 24) | 0)) { var v = Math.abs(ch[j]); if (v > mx) mx = v; } out[i] = mx; }
    return out;
  }
  /** Small waveform + duration for the attachment tray. */
  M.audioPeaks = async function (blob, n) { var d = await M.decode(blob); if (!d) return null; var r = { peaks: peaksOf(d.buf, n || 48), duration: d.buf.duration }; d.ctx.close(); return r; };
  M.toWav = function (samples, rate) {
    var buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf), w = function (o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, samples.length * 2, true);
    for (var i = 0; i < samples.length; i++) { var s = clamp(samples[i], -1, 1); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
    return new Blob([buf], { type: "audio/wav" });
  };

  var MAX_CLIP = 60;
  M.clipAudio = function (blob) {
    return new Promise(async function (resolve) {
      var d = await M.decode(blob); if (!d) { resolve(null); return; }
      var buf = d.buf, ctx = d.ctx, dur = buf.duration, m = modal("Trim audio", "scissors"), start = 0, end = Math.min(dur, MAX_CLIP), src = null, raf = 0, t0 = 0;
      m.body.innerHTML = '<div class="m-wave"><canvas></canvas><div class="m-sel" tabindex="0" aria-label="Selected range"><i class="m-h l" data-h="l" aria-label="Start"></i><i class="m-h r" data-h="r" aria-label="End"></i></div><div class="m-play"></div></div>' +
        '<div class="m-times"><span>start <b id="m-s">0:00.0</b></span><span>length <b id="m-l"></b></span><span>end <b id="m-e"></b></span></div><p class="m-note">Drag the handles to keep only the part you need. Clips are limited to ' + MAX_CLIP + ' seconds.</p>';
      var wave = m.body.querySelector(".m-wave"), cv = wave.querySelector("canvas"), sel = wave.querySelector(".m-sel"), head = wave.querySelector(".m-play");
      function draw() {
        var w = wave.clientWidth, h = 112, dpr = window.devicePixelRatio || 1; cv.width = w * dpr; cv.height = h * dpr; cv.style.height = h + "px"; var g = cv.getContext("2d"); g.scale(dpr, dpr);
        var n = Math.floor(w / 3), p = peaksOf(buf, n), cs = getComputedStyle(document.documentElement); g.clearRect(0, 0, w, h);
        for (var i = 0; i < n; i++) { var x = i * 3, t = (i / n) * dur, on = t >= start && t <= end, ph = Math.max(2, p[i] * h * 0.9); g.fillStyle = on ? cs.getPropertyValue("--accent").trim() || "#ff5a36" : cs.getPropertyValue("--line-2").trim() || "#444"; g.fillRect(x, (h - ph) / 2, 2, ph); }
      }
      function paint() {
        var w = wave.clientWidth; sel.style.left = (start / dur) * w + "px"; sel.style.width = ((end - start) / dur) * w + "px";
        m.body.querySelector("#m-s").textContent = fmtTime(start); m.body.querySelector("#m-e").textContent = fmtTime(end); m.body.querySelector("#m-l").textContent = fmtTime(end - start); draw();
      }
      var drag = null;
      sel.addEventListener("pointerdown", function (e) { var h = e.target.dataset && e.target.dataset.h; drag = { h: h || "move", x: e.clientX, s: start, e: end }; sel.setPointerCapture(e.pointerId); stop(); e.preventDefault(); });
      sel.addEventListener("pointermove", function (e) {
        if (!drag) return; var dt = ((e.clientX - drag.x) / wave.clientWidth) * dur;
        if (drag.h === "l") start = clamp(drag.s + dt, Math.max(0, end - MAX_CLIP), end - 0.2); else if (drag.h === "r") end = clamp(drag.e + dt, start + 0.2, Math.min(dur, start + MAX_CLIP));
        else { var len = drag.e - drag.s; start = clamp(drag.s + dt, 0, dur - len); end = start + len; } paint();
      });
      sel.addEventListener("pointerup", function () { drag = null; }); sel.addEventListener("pointercancel", function () { drag = null; });
      function stop() { if (src) { try { src.onended = null; src.stop(); } catch (e) {} src = null; } cancelAnimationFrame(raf); head.style.display = "none"; var b = m.foot.querySelector("[data-m=play]"); if (b) b.innerHTML = '<i class="bi bi-play-fill"></i> Play selection'; }
      function play() {
        if (src) { stop(); return; } ctx.resume(); src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination); src.start(0, start, end - start); t0 = ctx.currentTime; src.onended = stop;
        m.foot.querySelector("[data-m=play]").innerHTML = '<i class="bi bi-stop-fill"></i> Stop'; head.style.display = "block";
        (function tick() { var t = start + (ctx.currentTime - t0); head.style.left = (t / dur) * wave.clientWidth + "px"; raf = requestAnimationFrame(tick); })();
      }
      m.apply = function () {
        stop(); var a = Math.floor(start * buf.sampleRate), b = Math.floor(end * buf.sampleRate), out = new Float32Array(b - a), chs = buf.numberOfChannels;
        for (var c = 0; c < chs; c++) { var data = buf.getChannelData(c); for (var i = 0; i < out.length; i++) out[i] += data[a + i] / chs; }   // mix down to mono
        m.close(M.toWav(out, buf.sampleRate));
      };
      m.onClose = function (r) { stop(); ctx.close(); resolve(r || null); };
      footer(m, "Use this clip", '<button class="btn btn-sm" type="button" data-m="play"><i class="bi bi-play-fill"></i> Play selection</button>');
      m.foot.querySelector("[data-m=play]").addEventListener("click", play); head.style.display = "none"; paint();
      window.addEventListener("resize", paint, { once: true });
    });
  };

  /* ---------- text files ---------- */
  M.TEXT = /\.(txt|md|markdown|json|csv|tsv|log|js|jsx|mjs|ts|tsx|php|py|rb|go|rs|java|kt|swift|c|h|cpp|cs|html|css|scss|xml|yml|yaml|toml|ini|sh|zsh|sql|env|vue|svelte)$/i;
  M.isTextFile = function (f) { return /^text\//.test(f.type) || /json|xml|javascript|yaml/.test(f.type) || M.TEXT.test(f.name); };
  M.readText = function (f, max) {
    max = max || 24000; return f.text().then(function (t) { return { name: f.name, size: f.size, text: t.slice(0, max), truncated: t.length > max, chars: Math.min(t.length, max) }; });
  };
  M.bytes = function (n) { return n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB" : (n / 1048576).toFixed(1) + " MB"; };
  M.time = fmtTime;
})();
