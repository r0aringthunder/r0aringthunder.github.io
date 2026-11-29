/* Chat history for /gemini, kept in localStorage (falls back to memory if storage is blocked).
   One record per chat (gnano:v1:chat:<id>) plus a small index for the sidebar, so a big chat never
   makes the list slow and each chat carries its own context settings. */
(function () {
  "use strict";
  var P = "gnano:v1:", mem = {}, persistent = true;

  function rd(k, d) {
    try { var v = persistent ? localStorage.getItem(P + k) : mem[P + k]; return v == null ? d : JSON.parse(v); } catch (e) { return d; }
  }
  function wr(k, v) {
    var s = JSON.stringify(v);
    try { localStorage.setItem(P + k, s); return true; }
    catch (e) { mem[P + k] = s; persistent = false; return false; }
  }
  function rm(k) { try { localStorage.removeItem(P + k); } catch (e) {} delete mem[P + k]; }
  function keys() {
    var out = [];
    try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(P) === 0) out.push(k.slice(P.length)); } } catch (e) {}
    return out;
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  var Store = {
    uid: uid,
    get persistent() { return persistent; },

    /** A new, empty chat with its own context settings. */
    blank: function (over) {
      return Object.assign({
        id: uid(), title: "New chat", titleAuto: true, persona: "assistant", system: "", langIn: "en", langOut: "en",
        created: Date.now(), updated: Date.now(), pinned: false, summary: "", compactions: 0,
        settings: {
          budget: null,        // max tokens this chat may use; null = the model's whole window
          compactAt: 80,       // compact when usage reaches this % of the budget
          autoCompact: true,
          keep: 2,             // exchanges kept word-for-word when compacting
          stream: true,
          samplingMode: "", topK: null, temperature: null,
          constraint: { mode: "none", text: "", omit: false },
          prefill: ""
        },
        usage: { used: 0, win: 0, eff: 0 },
        messages: []
      }, over || {});
    },

    index: function () { return rd("index", []); },
    list: function () {
      return this.index().slice().sort(function (a, b) { return (b.pinned - a.pinned) || (b.updated - a.updated); });
    },
    get: function (id) { return rd("chat:" + id, null); },

    save: function (chat) {
      chat.updated = Date.now();
      var ok = wr("chat:" + chat.id, chat), idx = this.index(), e = {
        id: chat.id, title: chat.title, updated: chat.updated, persona: chat.persona, pinned: !!chat.pinned,
        used: chat.usage.used, win: chat.usage.win, eff: chat.usage.eff, n: chat.messages.length
      }, i = idx.findIndex(function (x) { return x.id === chat.id; });
      if (i < 0) idx.push(e); else idx[i] = e;
      wr("index", idx);
      return ok;
    },
    remove: function (id) { rm("chat:" + id); wr("index", this.index().filter(function (x) { return x.id !== id; })); },

    prefs: function () { return rd("prefs", {}); },
    setPref: function (k, v) { var p = rd("prefs", {}); p[k] = v; wr("prefs", p); },

    /** Bytes used (UTF-16, so two per character) by everything this page keeps. */
    bytes: function () {
      var n = 0;
      keys().forEach(function (k) { try { n += (k.length + (localStorage.getItem(P + k) || "").length) * 2; } catch (e) {} });
      return n;
    },

    exportAll: function () {
      var self = this;
      return { app: "wdmvii-gemini", version: 1, exported: new Date().toISOString(), chats: this.index().map(function (e) { return self.get(e.id); }).filter(Boolean) };
    },
    /** Adds the chats from an export; an id that already exists gets a fresh one so nothing is overwritten. */
    importAll: function (obj) {
      if (!obj || obj.app !== "wdmvii-gemini" || !Array.isArray(obj.chats)) throw new Error("That file isn’t a chat export from this page.");
      var have = {}, n = 0, self = this;
      this.index().forEach(function (e) { have[e.id] = 1; });
      obj.chats.forEach(function (c) {
        if (!c || !Array.isArray(c.messages)) return;
        var chat = Object.assign(self.blank(), c);
        chat.settings = Object.assign(self.blank().settings, c.settings || {});
        if (have[chat.id]) chat.id = uid();
        self.save(chat); n++;
      });
      return n;
    },
    clear: function () { keys().forEach(rm); mem = {}; }
  };

  window.GStore = Store;
})();
