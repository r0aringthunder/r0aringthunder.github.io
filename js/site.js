if("serviceWorker" in navigator&&location.protocol!=="file:")addEventListener("load",function(){navigator.serviceWorker.register("/sw.js").catch(function(){})});
(function () {
  var root = document.documentElement, $ = function (s, c) { return (c || document).querySelector(s); }, $$ = function (s, c) { return [].slice.call((c || document).querySelectorAll(s)); };
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function store(v) { try { localStorage.setItem("theme", v); } catch (e) {} }
  function theme(t) { root.setAttribute("data-theme", t); var b = $("#theme-btn"); if (b) b.innerHTML = '<i class="bi bi-' + (t === "dark" ? "sun" : "moon-stars") + '"></i>'; }
  function toggleTheme() { var n = root.getAttribute("data-theme") === "dark" ? "light" : "dark"; store(n); theme(n); }

  var PAGES = [
    ["Home", "/", "house"], ["Resume", "/resume", "file-earmark-text"], ["Projects", "/projects", "terminal"],
    ["Photography", "/photography", "camera"], ["Team", "/team", "people"], ["Contact", "/contact", "calendar-event"], ["AI workbench (Gemini Nano)", "/ai", "stars"], ["Ask AI about Will", "/ai?persona=will", "person-badge"]
  ];
  var LINKS = [
    ["southshore.photo", "https://southshore.photo", "camera"], ["QualGent.ai", "https://qualgent.ai", "phone"],
    ["GitHub", "https://github.com/r0aringthunder", "github"], ["LinkedIn", "https://www.linkedin.com/in/will-mercer-2aa55015b/", "linkedin"],
    ["Blog", "https://blog.wdmvii.com", "journal-text"], ["Status page", "https://status.wdmvii.com", "activity"]
  ];

  /* ---- command palette ---- */
  var pal, input, list, items = [], sel = 0;
  function actions() {
    return [["Toggle theme", "t", "circle-half", toggleTheme], ["Copy page link", "", "link-45deg", function () { try { navigator.clipboard.writeText(location.href); } catch (e) {} }],
      ["Schedule a call", "", "calendar-event", function () { location.href = "/contact"; }]];
  }
  function build() {
    pal = document.createElement("div"); pal.className = "pal"; pal.setAttribute("role", "dialog"); pal.setAttribute("aria-label", "Command palette");
    pal.innerHTML = '<div class="pal-box"><input type="text" placeholder="Type a command or search…" aria-label="Search commands" autocomplete="off" spellcheck="false"><ul role="listbox"></ul><div class="pal-foot"><span><kbd>↑↓</kbd> navigate</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span></div></div>';
    document.body.appendChild(pal); input = $("input", pal); list = $("ul", pal);
    pal.addEventListener("mousedown", function (e) { if (e.target === pal) close(); });
    input.addEventListener("input", render);
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { sel = Math.min(sel + 1, items.length - 1); mark(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { sel = Math.max(sel - 1, 0); mark(); e.preventDefault(); }
      else if (e.key === "Enter") { run(items[sel]); e.preventDefault(); }
    });
  }
  function render() {
    var q = input.value.trim().toLowerCase(), all = [];
    PAGES.forEach(function (p) { all.push({ g: "Pages", t: p[0], i: p[2], h: p[1], s: p[1] }); });
    LINKS.forEach(function (p) { all.push({ g: "Links", t: p[0], i: p[2], h: p[1], s: "↗", ext: 1 }); });
    actions().forEach(function (a) { all.push({ g: "Actions", t: a[0], i: a[2], f: a[3], s: a[1] }); });
    items = all.filter(function (x) { return !q || x.t.toLowerCase().indexOf(q) > -1 || (x.s || "").indexOf(q) > -1; });
    sel = 0; list.innerHTML = ""; var g = "";
    items.forEach(function (x, n) {
      if (x.g !== g) { g = x.g; var h = document.createElement("li"); h.className = "grp"; h.textContent = g; h.setAttribute("role", "presentation"); list.appendChild(h); }
      var li = document.createElement("li"); li.setAttribute("role", "option"); li.dataset.n = n;
      li.innerHTML = '<i class="bi bi-' + x.i + '"></i>' + x.t + "<small>" + (x.s || "") + "</small>";
      li.addEventListener("click", function () { run(x); }); li.addEventListener("mousemove", function () { sel = n; mark(); });
      list.appendChild(li);
    });
    if (!items.length) list.innerHTML = '<li class="grp">No results</li>';
    mark();
  }
  function mark() { $$("li[data-n]", list).forEach(function (li) { var on = +li.dataset.n === sel; li.setAttribute("aria-selected", on); if (on) li.scrollIntoView({ block: "nearest" }); }); }
  function run(x) { if (!x) return; close(); if (x.f) x.f(); else if (x.ext) window.open(x.h, "_blank", "noopener"); else location.href = x.h; }
  function open() { if (!pal) build(); pal.classList.add("open"); input.value = ""; render(); input.focus(); }
  function close() { if (pal) pal.classList.remove("open"); }

  /* ---- lightbox / contact sheet ---- */
  var lb;
  function lightbox(btn) {
    if (!lb) {
      lb = document.createElement("div"); lb.className = "lb"; lb.setAttribute("role", "dialog"); lb.setAttribute("aria-modal", "true");
      lb.innerHTML = '<button class="ibtn lb-x" aria-label="Close"><i class="bi bi-x-lg"></i></button><div class="lb-in"><figure class="lb-fig"><img alt=""><i class="lb-scan" aria-hidden="true"></i></figure><div class="lb-meta"></div></div>';
      document.body.appendChild(lb); lb.addEventListener("click", function (e) { if (e.target === lb || $(".lb-x", lb).contains(e.target)) lb.classList.remove("open"); });
    }
    var img = $("img", lb), meta = $(".lb-meta", lb), src = btn.dataset.src, file = btn.dataset.file || src.split("?")[0].split("/").pop();
    img.src = src; img.alt = btn.dataset.title;
    function fill() {
      var w = img.naturalWidth, h = img.naturalHeight, g = (function f(a, b) { return b ? f(b, a % b) : a; })(w, h);
      meta.innerHTML = "<h4>" + btn.dataset.title + "</h4>" +
        [["frame", btn.dataset.n], ["file", file], ["format", file.split(".").pop().toUpperCase()], ["size", w + " × " + h], ["ratio", (w / g) + ":" + (h / g)], ["megapixels", (w * h / 1e6).toFixed(2) + " MP"]]
          .map(function (r) { return '<div class="lb-r"><span>' + r[0] + "</span><span>" + r[1] + "</span></div>"; }).join("") + (btn.dataset.note ? '<p style="margin-top:12px">' + btn.dataset.note + "</p>" : "");
      // Lets js/nano.js add "describe with AI" (and anything else that wants to) without this file knowing about it.
      document.dispatchEvent(new CustomEvent("wdm:lightbox", { detail: { btn: btn, img: img, meta: meta } }));
    }
    meta.innerHTML = ""; if (img.complete && img.naturalWidth) fill(); else img.onload = fill;
    lb.classList.add("open");
  }

  /* ---- terminal typing ---- */
  function typeTerm(t) {
    var lines = $$(".t-line", t); if (reduce || !lines.length) return;
    lines.forEach(function (l) { l.classList.add("t-hide"); });
    var i = 0;
    (function next() {
      if (i >= lines.length) return; var l = lines[i++]; l.classList.remove("t-hide");
      var c = $(".cmd", l);
      if (!c) return void setTimeout(next, 140);
      var full = c.textContent; c.textContent = ""; var n = 0;
      (function tick() { c.textContent = full.slice(0, ++n); if (n < full.length) setTimeout(tick, 28 + Math.random() * 30); else setTimeout(next, 320); })();
    })();
  }

  function clock() {
    var els = $$("[data-clock]"); if (!els.length) return;
    function t() { var s = new Date().toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hour12: false }); els.forEach(function (e) { e.textContent = s + " CT"; }); }
    t(); setInterval(t, 15000);
  }

  document.addEventListener("DOMContentLoaded", function () {
    theme(root.getAttribute("data-theme") || "dark");
    var tb = $("#theme-btn"); if (tb) tb.addEventListener("click", toggleTheme);
    var mb = $("#menu-btn"), ln = $("#links"); if (mb) mb.addEventListener("click", function () { mb.setAttribute("aria-expanded", ln.classList.toggle("open")); });
    $$("[data-pal]").forEach(function (b) { b.addEventListener("click", open); });
    document.addEventListener("click", function (e) { var b = e.target.closest && e.target.closest(".fr[data-src], .tw-frame[data-src]"); if (b) lightbox(b); });   // contact-sheet frames and photos shown by an AI tool
    $$(".spot").forEach(function (c) { c.addEventListener("pointermove", function (e) { var r = c.getBoundingClientRect(); c.style.setProperty("--mx", e.clientX - r.left + "px"); c.style.setProperty("--my", e.clientY - r.top + "px"); }); });
    document.addEventListener("keydown", function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); pal && pal.classList.contains("open") ? close() : open(); }
      else if (e.key === "Escape") { close(); if (lb) lb.classList.remove("open"); }
      else if (e.key === "/" && !/input|textarea/i.test(document.activeElement.tagName)) { e.preventDefault(); open(); }
    });
    var els = $$(".rv");
    if ("IntersectionObserver" in window) { var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }); }, { threshold: .06 }); els.forEach(function (el) { io.observe(el); }); }
    else els.forEach(function (el) { el.classList.add("in"); });
    clock(); var t = $(".term[data-type]"); if (t) typeTerm(t);
  });
})();

function pingSite(url, every, id) {
  var el = document.getElementById(id);
  function run() {
    fetch(url, { mode: "no-cors" }).then(function () { if (el) { el.className = "dot on"; el.title = "Last successful check: " + new Date().toLocaleTimeString(); } })
      .catch(function () { if (el) { el.className = "dot off"; el.title = "Last failed check: " + new Date().toLocaleTimeString(); } });
  }
  run(); setInterval(run, every);
}
