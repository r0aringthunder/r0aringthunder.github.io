/* A tiny, safe Markdown renderer for chat replies: headings, lists, bold/italic, inline code, fenced code
   (also while it is still streaming in), and simple tables. Everything is HTML-escaped first. */
(function () {
  "use strict";
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function inline(s) {
    return esc(s).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*\n]*)\*/g, "$1<em>$2</em>");
  }
  function table(rows) {
    var cells = function (r) { return r.replace(/^\s*\||\|\s*$/g, "").split("|").map(function (c) { return inline(c.trim()); }); };
    var head = cells(rows[0]), body = rows.slice(2).map(cells);
    return '<div class="g-table"><table><thead><tr>' + head.map(function (c) { return "<th>" + c + "</th>"; }).join("") + "</tr></thead><tbody>" +
      body.map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + c + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
  }
  function block(text) {
    var out = [], para = [], list = null, tbl = null;
    function fp() { if (para.length) { out.push("<p>" + inline(para.join("\n")).replace(/\n/g, "<br>") + "</p>"); para = []; } }
    function fl() { if (list) { out.push("<" + list.t + ">" + list.items.join("") + "</" + list.t + ">"); list = null; } }
    function ft() { if (tbl) { out.push(tbl.length >= 2 && /^[\s|:-]+$/.test(tbl[1]) ? table(tbl) : "<p>" + inline(tbl.join("\n")).replace(/\n/g, "<br>") + "</p>"); tbl = null; } }
    text.split("\n").forEach(function (line) {
      var h = /^(#{1,4})\s+(.*)/.exec(line), ul = /^\s*[-*•]\s+(.*)/.exec(line), ol = /^\s*\d+[.)]\s+(.*)/.exec(line), tr = /^\s*\|.*\|\s*$/.test(line);
      if (tr) { fp(); fl(); (tbl = tbl || []).push(line); return; }
      ft();
      if (h) { fp(); fl(); out.push('<h4 class="g-h' + h[1].length + '">' + inline(h[2]) + "</h4>"); }
      else if (ul || ol) { fp(); var t = ul ? "ul" : "ol"; if (list && list.t !== t) fl(); list = list || { t: t, items: [] }; list.items.push("<li>" + inline((ul || ol)[1]) + "</li>"); }
      else if (!line.trim()) { fp(); fl(); }
      else { fl(); para.push(line); }
    });
    fp(); fl(); ft(); return out.join("");
  }
  function code(lang, body) {
    return '<div class="g-code"><div class="g-code-h"><span>' + esc(lang || "text") + '</span><button type="button" class="g-copy">copy</button></div><pre><code>' + esc(body.replace(/\n$/, "")) + "</code></pre></div>";
  }
  function md(src) {
    var out = "", last = 0, re = /```([\w+#.-]*)[ \t]*\n?([\s\S]*?)(```|$)/g, m;
    while ((m = re.exec(src))) { out += block(src.slice(last, m.index)) + code(m[1], m[2]); last = re.lastIndex; }
    return out + block(src.slice(last));
  }
  window.GMd = { render: md, esc: esc, code: code };
})();
