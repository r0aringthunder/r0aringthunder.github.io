(function () {
  var root = document.documentElement;
  function get() { try { return localStorage.getItem("theme"); } catch (e) { return null; } }
  function set(v) { try { localStorage.setItem("theme", v); } catch (e) {} }
  function apply(t) {
    root.setAttribute("data-theme", t);
    var b = document.getElementById("theme-btn");
    if (b) b.innerHTML = '<i class="bi bi-' + (t === "dark" ? "sun" : "moon-stars") + '"></i>';
  }
  document.addEventListener("DOMContentLoaded", function () {
    apply(root.getAttribute("data-theme") || "light");
    var tb = document.getElementById("theme-btn");
    if (tb) tb.addEventListener("click", function () {
      var n = root.getAttribute("data-theme") === "dark" ? "light" : "dark"; set(n); apply(n);
    });
    var mb = document.getElementById("menu-btn"), links = document.getElementById("links");
    if (mb && links) mb.addEventListener("click", function () {
      var o = links.classList.toggle("open"); mb.setAttribute("aria-expanded", o);
    });
    var els = document.querySelectorAll(".rv");
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
      }, { threshold: .08 });
      els.forEach(function (el) { io.observe(el); });
    } else els.forEach(function (el) { el.classList.add("in"); });
  });
})();

/* Live status dots: <i class="dot" data-ping="https://…"> */
function pingSite(url, every, id) {
  var el = document.getElementById(id);
  function run() {
    fetch(url, { mode: "no-cors" }).then(function () {
      if (el) { el.className = "dot on"; el.title = "Last successful check: " + new Date().toLocaleTimeString(); }
    }).catch(function () {
      if (el) { el.className = "dot off"; el.title = "Last failed check: " + new Date().toLocaleTimeString(); }
    });
  }
  run(); setInterval(run, every);
}
