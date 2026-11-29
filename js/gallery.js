/* Portfolio contact sheets: pulls photos from the southshore.photo public API (allowed for *.wdmvii.com only) and
   shows a few, with a way to see more. If the API is unreachable the static frames already on the page stay. */
(function () {
  var meta = document.querySelector('meta[name="photo-api"]'), API = meta && meta.content;
  if (!API) return;

  document.querySelectorAll("[data-portfolio]").forEach(function (sheet) {
    var per = +sheet.dataset.per || 8, mode = sheet.dataset.mode, grid = sheet.querySelector(".sheet-grid"),
        count = sheet.querySelector("[data-count]"), hint = sheet.querySelector("[data-hint]"), btn = sheet.querySelector("[data-more-btn]"),
        shown = 0, replaced = false, busy = false;

    function frame(p, n) {
      var b = document.createElement("button"), i = document.createElement("img"), s = document.createElement("span"), num = String(n).padStart(2, "0");
      b.type = "button"; b.className = "fr"; b.dataset.src = p.url; b.dataset.title = p.caption || p.alt || "Photo " + num; b.dataset.n = num;
      b.dataset.file = "photo-" + p.id + ".jpg"; if (p.alt) b.dataset.alt = p.alt; if (p.category) b.dataset.note = p.category; b.setAttribute("aria-label", "Open " + b.dataset.title);
      i.src = p.thumb_url || p.url; i.alt = p.alt || b.dataset.title; i.loading = "lazy"; if (p.width && p.height) { i.width = p.width; i.height = p.height; }
      s.className = "n"; s.textContent = num + "A"; b.appendChild(i); b.appendChild(s); return b;
    }

    function load(page) {
      if (busy) return; busy = true; if (btn) btn.disabled = true;
      fetch(API + "?per_page=" + per + "&page=" + page, { headers: { Accept: "application/json" } })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (res) {
          if (res.data && res.data.length) {
            if (!replaced) { grid.innerHTML = ""; replaced = true; }
            res.data.forEach(function (p) { grid.appendChild(frame(p, ++shown)); });
          } else if (!replaced) return;
          if (count) count.textContent = shown + " OF " + res.meta.total + " FRAMES";
          if (hint) hint.textContent = "Click a frame to inspect";
          if (btn) {
            btn.hidden = !res.meta.has_more; btn.dataset.next = res.meta.next_page || "";
            if (mode === "link") btn.textContent = "view all " + res.meta.total + " →";
          }
        })
        .catch(function () { if (hint && !replaced) hint.textContent = "Live portfolio unavailable — visit southshore.photo"; })
        .then(function () { busy = false; if (btn) btn.disabled = false; });
    }

    if (btn && mode === "button") btn.addEventListener("click", function () { if (btn.dataset.next) load(+btn.dataset.next); });
    load(1);
  });
})();
