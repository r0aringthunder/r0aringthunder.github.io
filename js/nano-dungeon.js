/* The Dark Room — a small text adventure the chat agent runs with a tool, in the spirit of "A Dark Room".

   How it chains with the chat:
     - the visitor asks to play ("let's play a dark room game"); the router calls `dungeon` with action "new"
     - the tool returns what just happened (the agent narrates it) and draws a question card: the situation, a few
       lettered choices, and a box to type something else, the way an assistant asks a multiple-choice question
     - a click or a typed line is sent into the chat as "▸ …"; the router sees the game is on and calls `dungeon` again

   The whole game state (a few hundred bytes) rides along in the card's saved view, so a reloaded chat picks up where it
   stopped, and nothing here touches the network. Every roll comes from a seeded generator kept in that state. */
(function () {
  "use strict";
  var T = window.NanoTools, UI = window.NanoToolUI; if (!T || !UI) return;
  var arg = T.arg, esc = UI.esc;

  /* ---------- small helpers ---------- */
  function rnd(s) { s.seed = (s.seed + 0x6D2B79F5) | 0; var t = Math.imul(s.seed ^ (s.seed >>> 15), 1 | s.seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  function between(s, a, b) { return a + Math.floor(rnd(s) * (b - a + 1)); }
  function pick(s, a) { return a[Math.floor(rnd(s) * a.length)]; }
  function chance(s, p) { return rnd(s) < p; }
  function fresh() { var a = new Uint32Array(1); crypto.getRandomValues(a); return { v: 1, seed: a[0] | 0, t: 0, ph: "intro", st: 0, name: "", fire: 0, wood: 0, fur: 0, scrap: 0, trap: 0, age: 0, hut: 0, str: 0, wp: 0, hp: 10, mhp: 10, dep: 0, kills: 0, over: 0, enc: null }; }
  var FIRE = ["dead", "smoldering", "flickering", "burning", "roaring"];
  var DEPTHS = ["The Cellar", "The Bone Hall", "The Weeping Stair", "The Black Vault", "The Warden’s Court"];
  var BEASTS = [["giant rat", 4, [1, 2]], ["skeleton", 7, [1, 3]], ["ghoul", 10, [2, 3]], ["wraith", 13, [2, 4]]];
  var RIDDLES = [
    { q: "I speak without a mouth and hear without ears. I have no body, but the dark brings me to life. What am I?", a: ["echo", "an echo"] },
    { q: "The more of me you take, the more you leave behind. What am I?", a: ["footsteps", "footstep", "steps", "step"] },
    { q: "I have cities but no houses, mountains but no trees, and water but no fish. What am I?", a: ["map", "a map"] },
    { q: "What can you break without ever touching it?", a: ["promise", "a promise", "silence", "the silence"] },
    { q: "I have keys but open no locks, and space but no room. What am I?", a: ["keyboard", "a keyboard", "piano", "a piano"] }
  ];
  function C(id, label, desc, off) { return { id: id, label: label, desc: desc || "", off: !!off }; }

  /* ---------- what the player can do right now ---------- */
  function choices(s) {
    if (s.over) return [C("again", "Begin again", "wake in the dark, once more")];
    if (s.ph === "intro") return s.st === 0 ? [C("fall", "A fall", "sharp things in your pockets"), C("bell", "A bell", "far above, still tolling"), C("blank", "Nothing at all", "an empty head is a light one")] : [C("silent", "Stay silent", "let the dark name you")];
    var c = [], e = s.enc;
    if (s.ph === "room") {
      if (!s.fire) return [C("light", "Light the fire", "strike flint against the dark")];
      if (s.wood > 0) c.push(C("stoke", "Stoke the fire", "costs 1 wood"));
      c.push(C("gather", "Search the dark for wood", "1 to 3 wood"));
      if (s.str === 1) c.push(C("speak", "Speak with the stranger", "they have been watching you"));
      if (s.str === 2) {
        c.push(s.trap ? C("check", "Check the trap", "fur, if it has had time") : C("trap", "Build a trap", "5 wood · you have " + s.wood, s.wood < 5));
        if (!s.wp) c.push(C("spear", "Sharpen a spear", "3 wood + 2 fur · you have " + s.wood + " / " + s.fur, s.wood < 3 || s.fur < 2));
        if (!s.hut) c.push(C("hut", "Raise a hut", "10 wood · you have " + s.wood, s.wood < 10));
      }
      if (s.hp < s.mhp && s.wood > 0) c.push(C("warm", "Warm yourself", "heal 3 · costs 1 wood"));
      if (s.str === 2 && s.fire >= 2) c.push(C("door", "Open the iron door", "stairs, and the dark below"));
      return c;
    }
    if (e.k === "beast") return [C("atk", "Attack", s.wp ? "spear in hand" : "bare hands"), C("brace", "Brace", "take the next blow on your guard")].concat(e.boss ? [] : [C("flee", "Flee", "even odds you slip away")]);
    if (e.k === "chest") return [C("open", "Force it open", "quick, but it may bite"), C("pry", "Pry it carefully", "slower, safer"), C("leave", "Leave it", "some things stay shut")];
    if (e.k === "riddle") return [C("hint", "Offer a scrap for a hint", "costs 1 scrap", s.scrap < 1), C("pass", "Walk past in silence", "")];
    if (e.k === "merchant") return [C("tonic", "Buy a tonic", "2 scrap · heal 5", s.scrap < 2), C("trade", "Trade fur for scrap", "2 fur for 3 scrap", s.fur < 2), C("leave", "Move on", "")];
    if (e.k === "rest") return [C("rest", "Rest here", "heal 4"), C("leave", "Move on", "")];
    return [C("down", s.dep === 4 ? "Descend toward the Warden" : "Descend deeper", "depth " + (s.dep + 1))].concat(e.searched ? [] : [C("search", "Search the room", "there may be scrap")], [C("up", "Climb back to the fire", "it is still burning, for now")]);
  }

  function newEnc(s) {
    var d = s.dep; if (d >= 5) return { k: "beast", n: "Warden", hp: 20, d: [2, 4], boss: 1 };
    var r = rnd(s);
    if (r < .45) { var b = BEASTS[Math.min(3, d - 1)]; return { k: "beast", n: b[0], hp: b[1], d: b[2] }; }
    if (r < .63) return { k: "chest" };
    if (r < .77) return { k: "riddle", i: between(s, 0, RIDDLES.length - 1) };
    if (r < .88) return { k: "merchant" };
    return { k: "rest" };
  }

  /* ---------- the world moves ---------- */
  function tick(s, L) {
    s.t++; s.age++;
    if (s.fire > 0 && s.t % 7 === 0) { s.fire--; L.push(s.fire ? "The fire shrinks." : "The fire dies. The dark comes back."); }
    if (s.str === 0 && s.fire >= 2 && s.t >= 5) { s.str = 1; L.push("A ragged stranger shuffles in from the dark and sits at the edge of the light."); }
  }
  function die(s, L) { s.hp = 0; s.over = 2; L.push("Your legs go first. The stone is cold, and then it is not anything at all."); }
  function win(s, L) {
    s.kills++; var e = s.enc;
    if (e.boss) { s.over = 1; L.push("The Warden folds like old cloth. Somewhere above, a door you never saw swings open."); return; }
    var sc = between(s, 0, 2); s.scrap += sc; L.push("The " + e.n + " falls." + (sc ? " You find " + sc + " scrap." : "")); s.enc = { k: "clear" };
  }
  function fight(s, L, mode) {
    var e = s.enc;
    if (mode === "flee") { if (chance(s, .5)) { L.push("You slip into the dark and the " + e.n + " loses you."); s.enc = { k: "clear" }; return; } L.push("You turn to run, but the " + e.n + " is quicker."); }
    else if (mode === "atk") {
      var d = between(s, 2, 4) + s.wp * 2;
      if (chance(s, .72 + s.wp * .1)) { e.hp -= d; L.push("You strike the " + e.n + " for " + d + "."); } else L.push("You swing and find only air.");
      if (e.hp <= 0) return win(s, L);
    } else { e.br = 1; L.push("You raise your guard."); }
    if (chance(s, .6)) { var dm = between(s, e.d[0], e.d[1]); if (e.br) dm = Math.max(0, dm - 2); s.hp -= dm; L.push(dm ? "The " + e.n + " hits you for " + dm + "." : "The blow glances off your guard."); } else L.push("The " + e.n + " lunges and misses.");
    e.br = 0; if (s.hp <= 0) die(s, L);
  }

  function act(s, id, text, L) {
    var e = s.enc;
    switch (id) {
      case "fall": s.scrap = 2; s.st = 1; L.push("You remember falling. Your pockets are full of sharp, shining things."); return;
      case "bell": s.wood = 1; s.st = 1; L.push("A bell, somewhere far above. You find a candle stub in your coat."); return;
      case "blank": s.mhp = s.hp = 12; s.st = 1; L.push(text && !/^nothing/i.test(text) ? "You make something up. The dark doesn’t argue." : "Nothing. It is almost restful."); return;
      case "silent": case "name": s.name = id === "silent" ? "Wanderer" : text.replace(/[<>&"`]/g, "").slice(0, 24) || "Wanderer"; s.ph = "room"; L.push("The dark settles around the word. You are " + s.name + "."); return;
      case "again": var f = fresh(); Object.keys(s).forEach(function (k) { delete s[k]; }); Object.assign(s, f); L.push("You open your eyes. Nothing changes."); return;
      case "light": if (s.wood > 0) s.wood--; s.fire = 1; L.push("Flint sparks. The fire catches, small and stubborn."); break;
      case "stoke": s.wood--; s.fire = Math.min(4, s.fire + 1); L.push(["", "The fire catches again.", "The flames climb, and the walls come back one by one.", "The fire burns steady.", "The fire roars. The room is warm."][s.fire]); break;
      case "gather": var n = between(s, 1, 3); s.wood += n; L.push(pick(s, ["You feel your way along the wall and come back with ", "Splintered boards, a broken chair: ", "Something out there lets you take "]) + n + " wood."); if (chance(s, .15)) L.push("Something shifts in the dark. You don’t look."); break;
      case "speak": s.str = 2; L.push("“First one to light it in a long while,” the stranger says. “Bring me wood, and I’ll build you things. Traps. Spears. A door that opens.”"); break;
      case "trap": s.wood -= 5; s.trap = 1; s.age = 0; L.push("The stranger bends wire and bone into a trap and sets it in the corner."); break;
      case "check": if (s.age < 3) L.push("The trap is empty. Give it time."); else { var fu = between(s, 1, 3); s.fur += fu; s.age = 0; L.push("The trap held something. +" + fu + " fur."); } break;
      case "spear": s.wood -= 3; s.fur -= 2; s.wp = 1; L.push("A spear, lashed together. It sits better in your hand than your hand did."); break;
      case "hut": s.wood -= 10; s.hut = 1; s.mhp += 3; s.hp = Math.min(s.mhp, s.hp + 3); L.push("A hut goes up against the far wall. You sleep a little easier. (+3 max health)"); break;
      case "warm": s.wood--; s.hp = Math.min(s.mhp, s.hp + 3); L.push("You hold your hands to the flames. The cold lets go a little."); break;
      case "door": s.ph = "dg"; s.dep = 1; s.enc = newEnc(s); L.push("The iron door groans open. Stairs spiral down into a deeper dark."); return;
      case "atk": case "brace": case "flee": fight(s, L, id); return;
      case "open": var r = rnd(s); if (r < .5) { var g = between(s, 2, 5); s.scrap += g; L.push("The lid gives. Inside: " + g + " scrap."); } else if (r < .8) { s.hp -= 2; s.scrap += 1; L.push("A needle bites your thumb as the lid pops. 2 damage, but you take 1 scrap."); if (s.hp <= 0) return die(s, L); } else L.push("Empty. Whoever came before you thought of that."); s.enc = { k: "clear" }; return;
      case "pry": if (chance(s, .85)) { var g2 = between(s, 1, 3); s.scrap += g2; L.push("Patience pays: " + g2 + " scrap."); } else L.push("The lock holds. You leave it be."); s.enc = { k: "clear" }; return;
      case "hint": s.scrap--; L.push("The shrine whispers: “It begins with " + RIDDLES[e.i].a[0].replace(/^an? /, "").charAt(0).toUpperCase() + ".”"); return;
      case "solve": s.mhp++; s.hp = Math.min(s.mhp, s.hp + 3); L.push("The glass hums. “Yes.” Warmth settles into your bones. (+1 max health)"); s.enc = { k: "clear" }; return;
      case "wrong": L.push("The shrine is silent. That isn’t it."); return;
      case "pass": L.push("You walk on, and the whispering stops."); s.enc = { k: "clear" }; return;
      case "tonic": s.scrap -= 2; s.hp = Math.min(s.mhp, s.hp + 5); L.push("Something bitter and bright. You feel stitched back together."); return;
      case "trade": s.fur -= 2; s.scrap += 3; L.push("The peddler weighs the fur, nods, and counts out three scrap."); return;
      case "rest": s.hp = Math.min(s.mhp, s.hp + 4); L.push("You rest against the warm stones. The ache fades."); s.enc = { k: "clear" }; return;
      case "leave": L.push("You move on."); s.enc = { k: "clear" }; return;
      case "down": s.dep++; s.enc = newEnc(s); L.push(s.dep >= 5 ? "The air changes. Something old is awake down here." : "You descend."); return;
      case "search": e.searched = 1; if (chance(s, .6)) { var g3 = between(s, 1, 2); s.scrap += g3; L.push("Behind a loose stone: " + g3 + " scrap."); } else L.push("Dust, and a very old bone."); return;
      case "up": s.ph = "room"; s.enc = null; s.dep = 0; s.hp = Math.min(s.mhp, s.hp + 3); L.push("You climb back toward the light. The fire is still there."); break;
    }
    if (s.ph === "room") tick(s, L);
  }

  /* ---------- reading what the visitor typed ---------- */
  var SYN = { atk: "attack fight hit strike stab slash kill swing", brace: "brace defend guard block shield", flee: "flee run escape retreat", light: "light ignite kindle spark flint", stoke: "stoke feed fuel burn fire wood", gather: "gather search wood find forage collect chop", speak: "speak talk stranger greet ask", trap: "build trap", check: "check trap collect", spear: "spear sharpen weapon craft", hut: "hut raise shelter", warm: "warm heal", door: "door open iron enter north", down: "descend deeper down stairs", up: "climb return back fire upstairs", search: "search loot look room", open: "open force break chest", pry: "pry careful lock", hint: "hint offer scrap clue", pass: "pass walk silence ignore", tonic: "tonic buy potion", trade: "trade sell fur", rest: "rest sleep camp", leave: "leave move skip", fall: "fall falling fell drop", bell: "bell ring tolling", blank: "nothing blank empty none", silent: "silent silence quiet", again: "again restart begin retry" };
  function norm(x) { return String(x).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim(); }
  function match(cs, text) {
    var t = norm(text), i, best = null, bs = 0; if (!t) return null;
    for (i = 0; i < cs.length; i++) if (norm(cs[i].label) === t) return cs[i];
    if (/^[a-g1-7]$/.test(t)) { i = /\d/.test(t) ? +t - 1 : t.charCodeAt(0) - 97; if (cs[i]) return cs[i]; }
    var toks = t.split(" ");
    cs.forEach(function (c) {
      var words = norm(c.label).split(" ").concat((SYN[c.id] || "").split(" ")).filter(function (w) { return w.length > 2 && !/^(the|your|and|for)$/.test(w); }), sc = 0;
      toks.forEach(function (w) { if (w.length > 2 && words.some(function (x) { return x === w || (w.length > 3 && x.indexOf(w.slice(0, 4)) === 0); })) sc++; });
      if (sc > bs) { bs = sc; best = c; }
    });
    return best;
  }

  /** One turn. `input` is the label that was clicked, or whatever the visitor typed. Returns the lines to narrate. */
  function step(s, input) {
    var L = [], text = String(input || "").replace(/^\s*▸\s*/, "").trim(), cs = choices(s), c, e = s.enc;
    if (!text || /^(look|help|\?|status|inventory|where am i|what now)$/i.test(text)) return { lines: [], noop: true };
    if (s.over) { c = match(cs, text) || /again|begin|restart|new|play/i.test(text) ? cs[0] : null; if (!c) return { lines: [], noop: true }; act(s, c.id, text, L); return { lines: L }; }
    if (e && e.k === "riddle" && RIDDLES[e.i].a.indexOf(norm(text).replace(/^(it s|it is|its|the|an?) /, "")) > -1) { act(s, "solve", text, L); return { lines: L }; }
    c = match(cs, text);
    if (s.ph === "intro" && s.st === 1) { act(s, c && c.id === "silent" ? "silent" : "name", text, L); return { lines: L }; }
    if (s.ph === "intro") { act(s, c ? c.id : "blank", text, L); return { lines: L }; }
    if (e && e.k === "riddle" && (!c || (c.id !== "hint" && c.id !== "pass" && norm(c.label) !== norm(text)))) { act(s, "wrong", text, L); return { lines: L }; }
    if (!c) { L.push("“" + text.slice(0, 60) + "” — nothing comes of it."); return { lines: L, noop: true }; }
    if (c.off) { L.push("Not yet — " + (c.desc || "you can’t afford it") + "."); return { lines: L, noop: true }; }
    act(s, c.id, text, L); return { lines: L };
  }

  /* ---------- what the card shows ---------- */
  function titleOf(s) { return s.over === 1 ? "Daylight" : s.over === 2 ? "The end" : s.ph === "intro" ? "You wake in the dark" : s.ph === "room" ? "The Dark Room" : "Depth " + s.dep + " · " + DEPTHS[Math.min(4, s.dep - 1)]; }
  function textOf(s) {
    var e = s.enc, nm = s.name || "stranger";
    if (s.over === 1) return "Daylight, thin and strange, spills down the stairs. " + nm + ", you walk up into it. " + s.kills + " things fell to you on the way.";
    if (s.over === 2) return "The fire up above burns on without " + nm + ". Wake up again?";
    if (s.ph === "intro") return s.st === 0 ? "Cold stone under your cheek. The smell of old smoke. You can’t remember how you got here.\n\nWhat do you remember?" : "Something in the dark is waiting to hear it.\n\nWhat is your name?";
    if (s.ph === "room") return ["The room is cold and utterly dark. Somewhere close, flint waits.", "The fire is smoldering. Shadows lean in.", "The fire is flickering. The walls of the room come back, one by one.", "The fire burns steadily. An iron door glints in the north wall.", "The fire roars. For a moment, you almost feel safe."][s.fire] + (s.str === 1 ? "\n\nA ragged stranger sits at the edge of the light, watching you." : "");
    if (e.k === "beast") return "A " + e.n + " blocks the way." + (e.hp < (e.boss ? 10 : 4) ? " It looks badly hurt." : "") + (e.boss ? " The Warden is enormous, and in no hurry." : "");
    if (e.k === "chest") return "An old chest sits in a niche, its lock gone green with age.";
    if (e.k === "riddle") return "A shrine of black glass whispers:\n\n“" + RIDDLES[e.i].q + "”";
    if (e.k === "merchant") return "A hooded peddler waits beside a lantern. “Scrap buys breath,” they murmur.";
    if (e.k === "rest") return "A dead campfire, still faintly warm. No one is near.";
    return "The way is quiet. Stairs lead on, down; the fire’s light is far behind you.";
  }
  function stats(s) {
    var o = [];
    if (s.ph !== "intro") o.push({ k: "health", v: s.hp + "/" + s.mhp, p: Math.round(Math.max(0, s.hp) / s.mhp * 100) });
    if (s.ph === "room") o.push({ k: "fire", v: FIRE[s.fire], n: s.fire });
    if (s.ph === "dg") o.push({ k: "depth", v: s.dep + " of 5" });
    return o;
  }
  function inv(s) {
    var o = [];
    if (s.wood || s.str) o.push({ k: "wood", v: s.wood }); if (s.fur || s.trap) o.push({ k: "fur", v: s.fur }); if (s.scrap) o.push({ k: "scrap", v: s.scrap });
    if (s.wp) o.push({ k: "spear", v: "✓" }); if (s.hut) o.push({ k: "hut", v: "✓" });
    return o;
  }
  /** Everything the card draws, and (in `state`) everything the game needs to carry on. `log` keeps the last few things that happened, newest first. */
  function scene(s, lines, prev) {
    var e = s.enc, L = lines || [];
    return { state: s, title: titleOf(s), text: textOf(s), log: L.slice().reverse().concat(prev || []).slice(0, 4), nl: L.length, stats: stats(s), inv: inv(s), choices: choices(s), over: s.over,
      say: s.over ? "" : s.ph === "intro" && s.st === 1 ? "type your name…" : e && e.k === "riddle" ? "speak your answer…" : "or try something else…" };
  }
  T.dungeon = { step: step, fresh: fresh, scene: scene, choices: choices };

  /** Starting a game is the only thing the chat does: the card plays itself from there, locally, with no model in the loop. */
  T.register({ name: "dungeon", silent: true, group: "local", icon: "fire", description: "A small text adventure in the spirit of A Dark Room: light a fire, gather wood, meet a stranger, then descend into the dungeon. Opens an interactive game card.",
    hint: "Use it when the visitor wants to play the dark room / dungeon / text adventure game. It opens a game that plays itself, so add nothing after it.",
    args: {},
    run: function () { var sc = scene(fresh(), ["You open your eyes. Nothing changes."]), out = { game: "The Dark Room", started: true }; Object.defineProperty(out, "_v", { value: sc, enumerable: false }); return out; },
    view: function (r) { return r && r._v ? r._v : null; }, brief: function () { return "new game"; }, direct: function () { return ""; } });

  /* ---------- drawing ---------- */
  var KEY = ["A", "B", "C", "D", "E", "F", "G"];
  function stHTML(c) { return '<div class="tw-dgst" data-k="' + esc(c.k) + '"><em>' + esc(c.k) + "</em><b>" + esc(c.v) + "</b>" + (c.p != null ? '<i class="bar"><u style="width:' + c.p + '%"></u></i>' : "") + (c.n != null ? '<span class="pips">' + [1, 2, 3, 4].map(function (i) { return '<i class="' + (c.n >= i ? "on" : "") + '"></i>'; }).join("") + "</span>" : "") + "</div>"; }
  function itHTML(c) { return '<span class="tw-dgit" data-k="' + esc(c.k) + '"><em>' + esc(c.k) + "</em><b>" + esc(c.v) + "</b></span>"; }
  function optHTML(o, i) { return '<button type="button" class="tw-dgo' + (o.off ? " off" : "") + '" data-dg="' + esc(o.label) + '" style="--i:' + i + '"' + (o.off ? " disabled" : "") + "><kbd>" + KEY[i] + "</kbd><span><b>" + esc(o.label) + "</b>" + (o.desc ? "<small>" + esc(o.desc) + "</small>" : "") + "</span></button>"; }
  function paras(t) { return String(t).split(/\n\n/); }
  function render(v) {
    return '<div class="tw tw-dg' + (v.over ? " over" : "") + '"><header class="tw-dgh"><span><i class="bi bi-fire"></i>The Dark Room</span><small class="t">' + esc(v.title) + "</small></header>" +
      '<div class="tw-dgstats">' + v.stats.map(stHTML).join("") + '</div><div class="tw-dginv">' + v.inv.map(itHTML).join("") + '</div><div class="tw-dglog">' + (v.log || []).map(function (l) { return "<p>" + esc(l) + "</p>"; }).join("") + "</div>" +
      '<div class="tw-dgtext">' + paras(v.text).map(function (p) { return "<p>" + esc(p) + "</p>"; }).join("") + '</div><div class="tw-dgopts">' + v.choices.map(optHTML).join("") + '</div><div class="tw-dgq" aria-live="polite"></div>' +
      '<form class="tw-dgform" autocomplete="off"' + (v.say ? "" : " hidden") + '><input name="say" maxlength="120" placeholder="' + esc(v.say || "") + '" aria-label="Type your own action"><button type="submit" aria-label="Send"><i class="bi bi-arrow-return-left"></i></button></form></div>';
  }
  UI.add("dungeon", render, '<div class="tw tw-dgrun run"><div class="tw-skel w"></div><div class="tw-skel s"></div><div class="tw-skel"></div></div>');

  /* ---------- updating it in place ---------- */
  var calm = function () { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  function bump(n, dir) { n.classList.remove("bump", "up", "down"); void n.offsetWidth; n.classList.add("bump"); if (dir) n.classList.add(dir); }
  /** Rows keyed by name (health, fire, wood…): a changed value pulses in place, a new row fades in, a vanished one fades out. */
  function sync(box, items, html, sel) {
    var old = {}, seen = {}; [].forEach.call(box.querySelectorAll(sel), function (n) { old[n.dataset.k] = n; });
    items.forEach(function (it) {
      var n = old[it.k]; seen[it.k] = 1;
      if (n) {
        var b = n.querySelector("b"), was = parseFloat(b.textContent), now = parseFloat(it.v);
        if (b.textContent !== String(it.v)) { b.textContent = it.v; bump(n, isFinite(was) && isFinite(now) ? (now < was ? "down" : now > was ? "up" : "") : ""); }
        var u = n.querySelector(".bar u"); if (u) u.style.width = it.p + "%";
        if (it.n != null) [].forEach.call(n.querySelectorAll(".pips i"), function (p, i) { p.classList.toggle("on", it.n > i); });
      } else { var t = document.createElement("div"); t.innerHTML = html(it); n = t.firstChild; n.classList.add("in"); box.appendChild(n); }
    });
    Object.keys(old).forEach(function (k) { if (!seen[k]) { old[k].classList.add("out"); setTimeout(function () { old[k].parentNode && old[k].parentNode.removeChild(old[k]); }, 320); } });
  }
  function syncLog(box, log, nl) {
    for (var i = Math.min(nl, log.length) - 1; i >= 0; i--) { var p = document.createElement("p"); p.textContent = log[i]; p.className = "new"; box.insertBefore(p, box.firstChild); }
    while (box.children.length > 4) box.removeChild(box.lastChild);
  }
  /** The scene types itself out, like a terminal. A click on the text finishes it at once. */
  function typeText(el, ps, done) {
    clearTimeout(el._t); el.innerHTML = ps.map(function (p) { return "<p></p>"; }).join("");
    var kids = el.children, total = ps.join("").length, per = Math.max(1, Math.ceil(total / 80)), pi = 0, ci = 0, ended = false;
    function end() { if (ended) return; ended = true; clearTimeout(el._t); ps.forEach(function (p, i) { kids[i].textContent = p; kids[i].classList.remove("cur"); }); el.classList.remove("typing"); el._finish = null; done && done(); }
    if (calm() || !total) { end(); return; }
    el.classList.add("typing"); el._finish = end;
    (function tick() {
      if (pi >= ps.length) return end();
      ci = Math.min(ps[pi].length, ci + per); kids[pi].textContent = ps[pi].slice(0, ci); kids[pi].classList.add("cur");
      if (ci >= ps[pi].length) { kids[pi].classList.remove("cur"); pi++; ci = 0; }
      el._t = setTimeout(tick, 16);
    })();
  }
  function qLabel(card) { var q = card.querySelector(".tw-dgq"); q.textContent = card._q.length ? "queued · " + card._q.map(function (it) { var t = it.text; return "▸ " + (t.length > 22 ? t.slice(0, 21) + "…" : t); }).join("   ") : ""; q.classList.toggle("on", card._q.length > 0); }
  function ready(card) {   // the scene has finished typing: the options are live and anything queued runs now
    card._busy = false; card.querySelector(".tw-dgopts").classList.remove("wait"); drain(card);
  }
  function drain(card) {
    if (card._busy || !card._q.length) { qLabel(card); return; }
    var t = card._q.shift(); qLabel(card); perform(card, t);
  }
  /** A click or a typed line. If the scene is still typing, or the game is mid-turn, it waits its turn in a queue. */
  function enqueue(card, text, btn) {
    var it = { text: text, click: !!btn };   // a click belongs to the scene it was made in; typed words are good in any scene
    if (card._busy) { card._q.push(it); if (btn) btn.classList.add("queued"); qLabel(card); } else perform(card, it);
  }
  function perform(card, it, tries) {
    var d = { card: card }; window.dispatchEvent(new CustomEvent("nano:gamectx", { detail: d }));
    if (!d.ok) { if ((tries || 0) < 10) { card._busy = true; setTimeout(function () { card._busy = false; perform(card, it, (tries || 0) + 1); }, 250); } else drain(card); return; }
    var s = JSON.parse(JSON.stringify(d.view.state));
    if (it.click && !choices(s).some(function (c) { return c.label === it.text && !c.off; })) { drain(card); return; }   // that choice is gone: the moment has passed
    var r = step(s, it.text), v = scene(s, r.lines, d.view.log);
    d.commit(v); apply(card, v);
  }
  function apply(card, v) {
    var q = function (s) { return card.querySelector(s); };
    card.dataset.live = "1"; card.classList.toggle("over", !!v.over);
    var t = q(".tw-dgh .t"); if (t.textContent !== v.title) { t.textContent = v.title; t.classList.remove("flip"); void t.offsetWidth; t.classList.add("flip"); }
    sync(q(".tw-dgstats"), v.stats, stHTML, ".tw-dgst"); sync(q(".tw-dginv"), v.inv, itHTML, ".tw-dgit"); syncLog(q(".tw-dglog"), v.log, v.nl);
    var box = q(".tw-dgopts"); box.innerHTML = v.choices.map(optHTML).join("");
    var f = q(".tw-dgform"); f.hidden = !v.say; f.elements.say.placeholder = v.say || ""; f.elements.say.value = "";
    var ps = paras(v.text), same = ps.join("\n\n") === card._text; card._text = ps.join("\n\n");
    if (same) { ready(card); return; }
    card._busy = true; box.classList.add("wait"); typeText(q(".tw-dgtext"), ps, function () { ready(card); });
  }
  function init(card) {
    card.dataset.ready = "1"; card._q = []; card._busy = false;
    var tx = card.querySelector(".tw-dgtext"), ps = [].map.call(tx.children, function (p) { return p.textContent; }); card._text = ps.join("\n\n");
    if (card.closest(".g-calls:not(.still)") && !calm()) { card._busy = true; card.dataset.live = "1"; card.querySelector(".tw-dgopts").classList.add("wait"); typeText(tx, ps, function () { ready(card); }); }
  }

  document.addEventListener("click", function (e) {
    var tx = e.target.closest && e.target.closest(".tw-dgtext.typing"); if (tx && tx._finish) { tx._finish(); return; }
    var b = e.target.closest && e.target.closest(".tw-dgo"); if (!b || b.disabled) return;
    var card = b.closest(".tw-dg"); if (!card || card.classList.contains("done") || !card._q) return;
    enqueue(card, b.dataset.dg, b);
  });
  document.addEventListener("submit", function (e) {
    var f = e.target.closest && e.target.closest(".tw-dgform"); if (!f) return; e.preventDefault();
    var v = f.elements.say.value.trim(), card = f.closest(".tw-dg"); if (!v || !card || card.classList.contains("done") || !card._q) return;
    f.elements.say.value = ""; enqueue(card, v, null);
  });
  // New cards get set up as they appear; only the newest card of a game takes answers, older ones (and other games) rest.
  var raf = 0;
  function settle() { raf = 0; var all = document.querySelectorAll(".tw-dg"); for (var i = 0; i < all.length - 1; i++) all[i].classList.add("done"); }
  new MutationObserver(function () {
    [].forEach.call(document.querySelectorAll(".tw-dg:not([data-ready])"), init);
    if (!raf) raf = requestAnimationFrame(settle);
  }).observe(document.body, { childList: true, subtree: true });

  /* ---------- routing: when the chat should start the game ---------- */
  T.heuristics.push(function (t, l, names, add, out) {
    if (names.indexOf("dungeon") < 0) return;
    var start = /\b(play|start|begin|launch|run|restart|new|let'?s (play|do))\b[^.?!]{0,40}\b(dark room|dungeon|text[- ]?(based )?(adventure|game)|adventure game|rpg)\b|\b(dark room|dungeon) (game|adventure)\b|\blet'?s play( a game)?\b|^\s*(the )?(dungeon|dark room|text adventure)\s*[.!]?\s*$/i.test(t);
    if (start) { out.length = 0; add("dungeon", {}); }
  });
})();
