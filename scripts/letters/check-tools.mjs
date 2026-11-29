// LETR tools (contract v6): node checks of the engine-wide preferences, the plan filters (palette, motion, flash guard), the
// authoring API, the networking helper and the i18n tables. Run by check.mjs (both modules); `run(ok, ctx)` with ctx = { plan, bank }.
import fs from "node:fs";
import { TABLE, TABLE_DEFAULTS, cleanTableValue as clean, cleanTable as cleanAll, seatPrefs, reducedFor, resolveOpts, filterPlan, flashTimes, handFrom, CONTRAST, CVD, PHOTO } from "./prefs.mjs";
import { registerMood, registerPalette, registerFont, makeStyles, motionNames, shade } from "./author.mjs";
import { wireOpts, wireValue, unwire, missingToken, localStart, checkMsg, rateGate, OP_KEYS, senderIsGM, refusedHandle } from "./net.mjs";
import { STRINGS } from "./strings.mjs";
import { MOODS, MOOD_IDS, COLORS, FONTS, TICK, makePlan } from "./design.mjs";
import { paintPicture } from "./paint.mjs";

/* ENGDROP (1.9.19): the legacy SETTINGS / DEFAULTS / clean / cleanAll are gone; the table's own TABLE, cleanTableValue, cleanTable serve.
   DEFAULTS = what a plain seat applies at the table's defaults (the guard pinned on). */
const SETTINGS = TABLE, DEFAULTS = seatPrefs(TABLE_DEFAULTS, {});
export async function run(ok, { plan, bank, fontsApi }) {
  const P = (o = {}) => ({ ...DEFAULTS, ...o });
  const all = (p) => [...p.timeline.ent, ...p.timeline.hold, ...p.timeline.exit];

  /* settings: defaults, cleaning of stored values */
  ok(Object.keys(DEFAULTS).length === Object.keys(SETTINGS).length + 1 && DEFAULTS.enabled === true && DEFAULTS.scale === 1 && DEFAULTS.photosafe === true, "tools: defaults");
  ok(clean("scale", 99) === 2.5 && clean("scale", "x") === 1 && clean("motion", "wild") === "auto" && clean("enabled", "yes") === true && clean("limitWorld", 2) === 4, "tools: stored values are cleaned");
  ok(JSON.stringify(cleanAll({})) === JSON.stringify(TABLE_DEFAULTS), "tools: cleanAll of nothing = defaults");

  /* motion: the strongest reduction wins */
  ok(reducedFor("reduced", false, false) === true && reducedFor("auto", undefined, true) === true && reducedFor("auto", false, true) === false
    && reducedFor("full", undefined, true) === false && reducedFor("full", true, false) === true && reducedFor("gentle", undefined, false) === false, "tools: reduced motion table");

  /* options: master switch, size, styles, hand ids (F18) */
  ok(resolveOpts({ mood: "boom" }, P({ enabled: false })) === null, "tools: master off -> no word");
  ok(resolveOpts({ force: true }, P({ enabled: false })) !== null, "tools: force plays even when off (designer, still)");
  const src = { mood: "boom", seed: 1 };
  const ro = resolveOpts(src, P({ scale: 1.5 }));
  ok(ro._k === 1.5 && ro !== src && src._k === undefined, "tools: the size setting travels as _k, the caller's object untouched");
  const st = { hammer: { mood: "zap", palette: "volt", in: "pop", magnitude: 0.9, label: "Hammer" } };
  const r1 = resolveOpts({ style: "hammer", magnitude: 0.2 }, P(), st);
  ok(r1.mood === "zap" && r1.in === "pop" && r1.magnitude === 0.2 && r1.palette === "volt" && r1.label === undefined, "tools: a style lies under the call's own options");
  const r2 = resolveOpts({ hand: "bangers/jag/zig/volt/sticker/vgrad" }, P());
  ok(r2.hand.font === "bangers" && r2.hand.env === "zig" && r2.palette === "volt", "tools: hand given as the handle's id string is used (F18)");
  ok(handFrom("") === null && handFrom(null) === null && handFrom({ font: "anton" }).font === "anton", "tools: hand forms");
  const pin = plan("ZAP", { ...resolveOpts({ hand: "anton/plain/slant/ice/ink/flat", seed: 4 }, P()) });
  ok(pin.hand.font === "anton" && pin.hand.env === "slant" && pin.hand.fill === "flat", "tools: a pinned hand id reaches the plan");
  ok(resolveOpts({ font: "titan", seed: 1 }, P()).hand.font === "titan", "tools: font option pins the font");

  /* plan filters */
  const ctx = (o = {}) => ({ prefs: P(o.prefs), colors: COLORS, TICK, flashLog: o.log ?? [], now: 0, t0: o.t0 ?? 0, capPx: o.capPx ?? 40, vh: 800, preview: o.preview });
  const withFlash = (k) => { for ( let i = 0; i < 400; i++ ) { const p = plan("POW!", { mood: "impact", seed: `fl${k}${i}` }); if ( flashTimes(p, TICK).length ) return p; } return null; };
  const f0 = withFlash("a");
  ok(!!f0, "tools: some impact words carry a flash frame (test material)");
  if ( f0 ) {
    const ticks = all(f0).map((q) => q.ticks).join();
    const off = filterPlan(JSON.parse(JSON.stringify(f0)), {}, ctx({ prefs: { flashes: false } }));
    ok(flashTimes(off, TICK).length === 0 && all(off).map((q) => q.ticks).join() === ticks, "tools: flashes off removes flash frames, timing unchanged");
    const big = filterPlan(JSON.parse(JSON.stringify(f0)), {}, ctx({ capPx: 800 * PHOTO.bigVh + 1 }));
    ok(flashTimes(big, TICK).length === 0, "tools: photosensitivity guard: no flash on a big word");
    /* ENGTABLE (1.9.16): the guard is no setting any more and cannot be turned off; before, `photosafe: false` kept a big word's flash.
       Checked the other way round now (stricter): a `photosafe: false` that reaches the filter still drops the big word's flash */
    const unguarded = filterPlan(JSON.parse(JSON.stringify(f0)), {}, ctx({ prefs: { photosafe: false }, capPx: 700 }));
    ok(flashTimes(unguarded, TICK).length === 0, "tools: the guard cannot be turned off (photosafe false still drops a big word's flash)");
    /* rate: words started together cannot flash more than PHOTO.maxPerSec times a second on one client */
    /* (MOVE: a word may also flash on its exit, a second or more later: count the flashes in the busiest second, not in all) */
    const log = [], at = [];
    for ( let i = 0; i < 6; i++ ) { const q = filterPlan(JSON.parse(JSON.stringify(f0)), {}, ctx({ log, t0: i * 50 })); for ( const f of flashTimes(q, TICK) ) at.push(i * 50 + f.t); }
    const n = Math.max(0, ...at.map((a) => at.filter((b) => b >= a && b < a + PHOTO.windowMs).length));
    ok(n <= PHOTO.maxPerSec, `tools: at most ${PHOTO.maxPerSec} flashes a second (${n})`);
    const later = filterPlan(JSON.parse(JSON.stringify(f0)), {}, ctx({ log, t0: 5000 }));
    ok(flashTimes(later, TICK).length >= 1, "tools: the flash budget refills after a second");
    /* KEEPBOX (ADVX 6): a word's own flash inside an impact's second gives way and takes no slot; a big word still takes its slot */
    { const lg = [], w = filterPlan(JSON.parse(JSON.stringify(f0)), {}, { ...ctx({ log: lg, t0: 2000 }), impacts: [{ a0: 2600, a1: 2900 }] });
      ok(flashTimes(w, TICK).length === 0 && lg.length === 0, "tools: a word's flash inside an impact's second gives way and takes no slot");
      const lf = [], far = filterPlan(JSON.parse(JSON.stringify(f0)), {}, { ...ctx({ log: lf, t0: 2000 }), impacts: [{ a0: 9000, a1: 9300 }] });
      ok(flashTimes(far, TICK).length === flashTimes(f0, TICK).length && lf.length === flashTimes(f0, TICK).length, "tools: a word far from any impact keeps its flash");
      const lb = [], bg = filterPlan(JSON.parse(JSON.stringify(f0)), {}, ctx({ log: lb, t0: 2000, capPx: 800 * PHOTO.bigVh + 1 }));
      ok(flashTimes(bg, TICK).length === 0 && lb.length === flashTimes(f0, TICK).length, "tools: a word too big to flash on this seat still takes its slot (seats log alike)"); }
    const pv = filterPlan(JSON.parse(JSON.stringify(f0)), {}, ctx({ log: [0, 1, 2, 3], preview: true }));
    ok(flashTimes(pv, TICK).length >= 1, "tools: the designer's preview does not spend the flash budget");
  }
  /* misregistration plates never jump between drawings under the guard (zap buzz alternates them) */
  let jumpy = 0, steadyOk = true;
  for ( let i = 0; i < 30; i++ ) {
    const p = plan("BZZZT", { mood: "zap", seed: `mr${i}`, holdKind: "buzz" });
    if ( new Set(p.timeline.hold.map((q) => q.misreg)).size > 1 ) jumpy++;
    filterPlan(p, {}, ctx());
    if ( new Set(all(p).filter((q) => !q.impact).map((q) => q.misreg)).size > 1 ) steadyOk = false;
  }
  ok(jumpy > 0 && steadyOk, `tools: guard holds the colour plates still (${jumpy} jumpy plans fixed)`);
  /* gentle motion: smaller moves, no smear frames */
  {
    const a = plan("WHAM!", { mood: "impact", seed: "g1", in: "slam", holdKind: "shake" }), b = JSON.parse(JSON.stringify(a));
    filterPlan(b, {}, ctx({ prefs: { motion: "gentle" } }));
    const mag = (p) => all(p).reduce((s, q) => s + Math.abs(q.g.x) + Math.abs(q.g.y) + Math.abs(q.g.s - 1), 0);
    ok(mag(b) < mag(a) * 0.6 && all(b).every((q) => !q.smear), "tools: gentle motion damps moves and drops smears");
  }
  /* palettes */
  {
    const a = plan("OUCH", { mood: "pain", seed: "c1" });
    filterPlan(a, {}, ctx({ prefs: { palette: "contrast" } }));
    const w = a.hand.inkW;
    filterPlan(a, {}, ctx({ prefs: { palette: "contrast" } }));
    ok(a.hand.ink === CONTRAST.ink && a.hand.pal.fill[0] === CONTRAST.fill[0] && a.hand.tex === "none" && a.hand.inkW === w, "tools: high contrast palette, applied once");
    const own = plan("OUCH", { mood: "pain", seed: "c1", colors: ["#ff0000", "#aa0000", "#550000"] });
    filterPlan(own, { colors: ["#ff0000"] }, ctx({ prefs: { palette: "contrast" } }));
    ok(own.hand.pal.fill[0] === "#ff0000" && own.hand.ink === "#000000", "tools: high contrast keeps a caller's own colours, black ink");
    const pain = plan("OUCH", { mood: "pain", seed: "c2" }), heal = plan("+2", { mood: "heal", seed: "c2" });
    filterPlan(pain, {}, ctx({ prefs: { palette: "cvd" } })); filterPlan(heal, {}, ctx({ prefs: { palette: "cvd" } }));
    ok(pain.hand.pal.fill[1] !== heal.hand.pal.fill[1] && Object.keys(COLORS).every((k) => CVD[k]), "tools: colour-blind palette covers every family, pain and heal differ");
    const hue = (hex) => { const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); if ( mx === mn ) return -1; const d = mx - mn; let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
    const green = Object.values(CVD).filter((c) => c.fill.some((x) => { const h = hue(x); return h > 75 && h < 160; }));
    ok(green.length === 0, "tools: colour-blind palettes carry no green");
    const pf = plan("SPLASH", { mood: "splash", seed: "pf" });
    filterPlan(pf, { palette: "volt" }, ctx());
    ok(pf.hand.colorFam === "volt" && COLORS.volt.some((c) => c.fill[0] === pf.hand.pal.fill[0]) && pf.hand.id.split("/")[3] === "volt", "tools: palette by family name");
  }

  /* authoring */
  {
    ok(registerMood("frost", { extends: "crack", label: "ice cracking", sound: { pitch: 0.4, loud: 2 }, colors: { ice: 4 } }) === "frost" && MOOD_IDS.includes("frost"), "tools: register a mood");
    ok(MOODS.frost.sound.loud === 1 && MOODS.frost.sound.pitch === 0.4 && MOODS.frost.colors.ice === 4 && MOODS.frost.in.crackIn > 0, "tools: a registered mood extends and clamps");
    let threw = 0;
    for ( const bad of ["toString", "constructor", "__proto__", "auto", "Bad", "x y", ""] ) { try { registerMood(bad, {}); } catch { threw++; } }
    ok(threw === 7, "tools: reserved and malformed mood ids are refused (F15)");
    try { registerMood("weird", { fonts: { nofont: 1 } }); ok(false, "tools: unknown font in a mood refused"); } catch { ok(true, ""); }
    const p = plan("BRRR-KSSH", { mood: "frost", seed: 3 });
    ok(p.mood === "frost" && p.hand.colorFam === "ice", "tools: a registered mood letters a word");
    ok(registerPalette("venom", [["#e8ffb0", "#9be22a", "#2f6e1f"]]) === "venom" && COLORS.venom[0].fill[2] === "#2f6e1f" && /^#[0-9a-f]{6}$/.test(COLORS.venom[0].ext), "tools: register a palette (short form)");
    registerPalette("duo", { fill: ["#ffffff", "#ff00aa"], ext: "#220011", out2: ["#000000"], ink: "#000000" });
    ok(COLORS.duo[0].fill.length === 3 && COLORS.duo[0].ink === "#000000", "tools: register a palette (full form)");
    try { registerPalette("nope", [["red"]]); ok(false, "tools: bad colours refused"); } catch { ok(true, ""); }
    ok(shade("#808080", -0.5) === "#404040" && shade("#000", 0.5) === "#808080", "tools: shade");
    const buf = fs.readFileSync(new URL(FONTS.bangers.file, import.meta.url));
    await registerFont("grit", { buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), sharp: 0.9 }, bank);
    ok(FONTS.grit?.custom && bank.has("grit") && bank.glyph("grit", "Ż").contours.length > 0, "tools: register a font (Polish letters lettered)");
    const pg = plan("ŻÓŁW", { hand: { font: "grit" }, seed: 1 });
    const r = paintPicture(pg, bank, pg.timeline.hold[0], 120, (w, h) => ({ width: w, height: h, getContext: () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : (k.startsWith("create") ? () => ({ addColorStop() {} }) : (k === "getImageData" ? () => ({ data: new Uint8ClampedArray(4) }) : () => {}))), set: (t, k, v) => ((t[k] = v), true) }) }));
    ok(pg.hand.font === "grit" && r.canvas.width > 4, "tools: a registered font paints");
    const S = makeStyles();
    S.register("Młot Thora", { mood: "frost", palette: "venom", font: "grit", in: "pop", junk: 1 });
    ok(S.get("Młot Thora").junk === undefined && S.list().some((s) => s.name === "Młot Thora")   /* LOOK: built-in styles come first */, "tools: a style keeps only known keys, Polish names work");
    let bad = 0; for ( const [n, s] of [["x", { mood: "nomood" }], ["y", { palette: "nopal" }], ["z", { font: "nofont" }], ["", {}], ["toString", {}]] ) { try { S.register(n, s); } catch { bad++; } }
    ok(bad === 5, "tools: styles with unknown moods, palettes, fonts or bad names are refused");
    const fromWorld = new Set();
    S.syncWorld({ a: { mood: "boom" }, b: { mood: "zap" } }, fromWorld);
    S.syncWorld({ b: { mood: "zap" } }, fromWorld);
    ok(!S.get("a") && S.get("b") && S.get("Młot Thora"), "tools: world styles follow the setting, code-registered ones stay");
    /* BUGFIX4: a world style saved again with something this seat lacks (a GM-only palette) is not kept here with its OLD look */
    S.syncWorld({ b: { mood: "zap", palette: "only-on-the-gm" } }, fromWorld);
    ok(!S.get("b") && !fromWorld.has("b") && S.get("invincible"), "tools: a world style that no longer registers on this seat is dropped there, not kept stale");
    const mn = motionNames();
    ok(["slam", "pop", "crackIn"].every((k) => mn.in.includes(k)) && mn.hold.includes("buzz") && mn.out.includes("shatter"), "tools: the motion vocabulary for the designer");
  }

  /* networking */
  {
    const warned = [];
    const tokDoc = { documentName: "Token", id: "T1" }, tokObj = { document: tokDoc };
    const w = wireOpts({ at: tokObj, token: tokDoc, from: { x: 1, y: 2 }, mood: "boom", until: Promise.resolve(), parent: {}, colors: ["#fff"], sound: { loud: 1 }, reduced: true, junk: 1 }, OP_KEYS, (k) => warned.push(k));
    ok(w.at.token === "T1" && w.token.token === "T1" && w.mood === "boom" && w.colors[0] === "#fff" && w.until === undefined && w.reduced === undefined && w.junk === undefined, "tools: net: what travels (tokens as ids, no reduced, no unknown keys)");
    ok(warned.includes("until") && warned.includes("parent"), "tools: net: Promises and elements are refused with a warning");
    ok(wireValue(() => 1, "at", (k) => warned.push(`f${k}`)) === undefined && warned.includes("fat"), "tools: net: a function `at` cannot travel");
    const back = unwire(w, (id) => (id === "T1" ? tokDoc : null));
    ok(back.at === tokDoc && back.from.x === 1 && !missingToken(w, back), "tools: net: tokens come back on the receiving client");
    const gone = unwire(w, () => null);
    ok(missingToken(w, gone), "tools: net: a token missing there (another scene) skips the word");
    ok(localStart(1500, 1000, 50).delay === 500 && localStart(1000, 1300, 5000).startAt === 4700, "tools: net: shared start -> local delay / startAt (F6)");
    ok(checkMsg({ t: "letr", id: "a", op: "play", at: 1, text: "x".repeat(999) }).text.length === 160 && !checkMsg({ t: "letr", id: "a", op: "rm -rf", at: 1 }) && !checkMsg({ t: "x" }) && !checkMsg({ t: "letr", id: "a", op: "play" }), "tools: net: messages are checked and capped");
    const g = rateGate(3);
    ok([g("u", 0), g("u", 10), g("u", 20), g("u", 30), g("v", 30), g("u", 1100)].join() === "true,true,true,false,true,true", "tools: net: per-sender rate gate");
  }

  /* networking is GM only (TOOL-8, user ruling): a player's client never sends and fails quietly; every client refuses a word whose
     sender is not a GM. Foundry's server stamps the sender: custom socket events reach listeners as (data, senderUserId). */
  {
    const users = new Map([["gm1", { id: "gm1", isGM: true }], ["pl1", { id: "pl1", isGM: false }]]);
    ok(senderIsGM("gm1", (id) => users.get(id)) && !senderIsGM("pl1", (id) => users.get(id)) && !senderIsGM("nobody", (id) => users.get(id))
      && !senderIsGM(undefined, (id) => users.get(id)) && !senderIsGM("gm1", undefined), "tools: net: only a GM user of this world counts as a sender");
    const rh = refusedHandle("KRAK!");
    ok(rh.alive === false && rh.off === true && rh.refused === "gm-only" && typeof rh.stop === "function" && rh.finished instanceof Promise, "tools: net: a refused send returns a handle that is already over");

    const T = await import("./tools.mjs");
    const saved = { game: globalThis.game, warn: console.warn };
    const emitted = [], played = [], warns = [];
    const handle = () => ({ alive: true, stop() {}, finished: new Promise(() => {}) });
    const fakeL = { play: (text, o) => { played.push(["play", text, o]); return handle(); }, burst: (items) => { played.push(["burst", items.length]); return items.map(handle); },
      stream: (o) => { played.push(["stream", o?.text]); return handle(); } };
    const user = { id: "pl1", isGM: false };
    globalThis.game = { user, users: { get: (id) => users.get(id) }, time: { serverTime: 1e12 }, socket: { emit: (...a) => emitted.push(a) } };
    console.warn = (...a) => warns.push(a.join(" "));
    const st = T.state, keep = { engine: st.engine, host: st.host };
    try {
      st.host = "moinen-maps"; st.engine = fakeL;
      const net = T._net.netApi(fakeL);
      let threw = false, r = {};
      try {
        r.play = net.play("KRAK!", { mood: "boom" }); r.play2 = net.play("BUM!");
        r.burst = net.burst([{ text: "A" }, { text: "B" }], {}); r.stream = net.stream({ text: "RA-TA-TA" }); net.stop("x");
      } catch { threw = true; }
      ok(!threw && emitted.length === 0 && played.length === 0, "tools: net: a player's client sends nothing and does not throw (play, burst, stream, stop)");
      ok(r.play?.refused === "gm-only" && Array.isArray(r.burst) && r.burst.length === 0 && r.stream?.refused === "gm-only", "tools: net: a player gets handles that are already over (burst: [])");
      ok(warns.filter((w) => /only a GM shows lettering/.test(w)).length === 3, "tools: net: a player is told once per call kind on the console");
      user.isGM = true; user.id = "gm1";
      const h = net.play("KRAK!", { mood: "boom" });
      ok(emitted.length === 1 && emitted[0][0] === "module.moinen-maps" && emitted[0][1].op === "play" && played.length === 1 && h.netId, "tools: net: a GM sends and plays it locally");
      /* the receiving side */
      played.length = 0; warns.length = 0;
      const msg = { t: "letr", v: 1, op: "play", id: "n1", at: 1e12 + 100, scene: null, text: "ŁUP!", opts: { mood: "crash", space: "screen" } };
      T._net.onSocket(msg, "pl1");
      T._net.onSocket({ ...msg, id: "n2" }, undefined);
      T._net.onSocket({ ...msg, id: "n3" }, "stranger");
      T._net.onSocket({ ...msg, op: "stop", id: "n1" }, "pl1");
      ok(played.length === 0 && warns.some((w) => /non-GM user \(pl1\)/.test(w)), "tools: net: a client refuses a word (and a stop) from a player, an unknown or a missing sender");
      T._net.onSocket({ ...msg, id: "n4" }, "gm1");
      ok(played.length === 1 && played[0][1] === "ŁUP!" && played[0][2].delay > 0, "tools: net: a client plays a GM's word in step");
    } finally {
      globalThis.game = saved.game; console.warn = saved.warn; st.engine = keep.engine; st.host = keep.host;
    }
  }

  /* BUGFIX5 (1.9.36): world styles have ONE writer (the active GM's seat), which applies saves and deletes one after another onto the
     stored object; two GM seats saving close together no longer lose one style, a delete racing a save does not bring a style back */
  {
    const T = await import("./tools.mjs?styles");
    const users = new Map([["gmA", { id: "gmA", isGM: true }], ["gmB", { id: "gmB", isGM: true }], ["pl1", { id: "pl1", isGM: false }]]);
    const saved = { game: globalThis.game };
    const store = { styles: { Old: { mood: "boom" } } }, writes = [], emitted = [];
    const user = { id: "gmA", isGM: true };
    globalThis.game = { user, users: { get: (id) => users.get(id), activeGM: users.get("gmA") }, time: { serverTime: 1e12 },
      socket: { emit: (_c, m) => emitted.push(m) },
      settings: { get: (_ns, k) => store[k], set: async (_ns, k, v) => { await new Promise((r) => setTimeout(r, 5)); store[k] = v; writes.push(Object.keys(v).sort().join()); return v; } } };
    const st = T.state; st.host = "moinen-maps";
    try {
      /* the writer gets two requests at once, built from stale copies (neither knows the other's style) */
      T._net.onSocket({ t: "letr", v: 1, op: "style", id: "s1", to: "gmA", act: "save", name: "Boom", style: { mood: "boom" } }, "gmB");
      T._net.onSocket({ t: "letr", v: 1, op: "style", id: "s2", to: "gmA", act: "delete", name: "Old" }, "gmB");
      const own = T._net.saveStyle("Crack", { mood: "boom" });
      await own; await new Promise((r) => setTimeout(r, 30));
      ok(Object.keys(store.styles).sort().join() === "Boom,Crack" && writes.length === 3, `tools: styles: the writer applies saves and deletes in turn onto the stored object (${Object.keys(store.styles)})`);
      ok(emitted.filter((m) => m.op === "styleDone" && m.ok && m.to === "gmB").length === 2, "tools: styles: the writer answers the asking seat");
      T._net.onSocket({ t: "letr", v: 1, op: "style", id: "s3", to: "gmA", act: "save", name: "Evil", style: { mood: "boom" } }, "pl1");
      T._net.onSocket({ t: "letr", v: 1, op: "style", id: "s4", to: "gmA", act: "save", name: "invincible", style: { mood: "boom" } }, "gmB");
      await new Promise((r) => setTimeout(r, 30));
      ok(!store.styles.Evil && !store.styles.invincible && emitted.some((m) => m.id === "s4" && m.ok === false), "tools: styles: a player's request and a built-in name are refused");
      /* a GM seat that is not the writer sends its change and waits for the answer */
      user.id = "gmB"; emitted.length = 0; writes.length = 0;
      let doneB = false;
      const p = T._net.saveStyle("Zap", { mood: "boom" }).then(() => (doneB = true));
      const req = emitted.find((m) => m.op === "style");
      await new Promise((r) => setTimeout(r, 10));
      ok(req && req.to === "gmA" && req.act === "save" && req.name === "Zap" && writes.length === 0 && !doneB, "tools: styles: a GM seat that is not the writer asks the writer and writes nothing itself");
      T._net.onSocket({ t: "letr", v: 1, op: "styleDone", id: req.id, to: "gmB", ok: true }, "gmA");
      await p;
      ok(doneB, "tools: styles: the asking seat's save resolves on the writer's answer");
    } finally {
      globalThis.game = saved.game;
    }
  }

  /* i18n: both languages carry every key; every key the windows use exists */
  {
    const en = Object.keys(STRINGS.en), pl = Object.keys(STRINGS.pl);
    ok(en.length === pl.length && en.every((k) => k in STRINGS.pl), "tools: Polish and English strings match");
    const used = new Set();
    for ( const f of ["ui.mjs", "tools.mjs"] ) {
      const s = fs.readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
      for ( const m of s.matchAll(/\bT\("([A-Za-z.]+)"/g) ) used.add(`LETR.${m[1]}`);
      for ( const m of s.matchAll(/\bt\("([A-Za-z.]+)"/g) ) used.add(`LETR.${m[1]}`);
      for ( const m of s.matchAll(/"(LETR\.[A-Za-z.]+)"/g) ) used.add(m[1]);
    }
    const missing = [...used].filter((k) => !(k in STRINGS.en) && !/\.$/.test(k));
    ok(missing.length === 0, `tools: strings missing: ${missing.join(", ")}`);
    for ( const m of MOOD_IDS.filter((x) => !MOODS[x].custom) ) ok(`LETR.Mood.${m}` in STRINGS.pl, `tools: mood ${m} has a Polish name`);
    for ( const k of [...Object.keys(SETTINGS), "photosafe"] ) ok(`LETR.Settings.${k}.Name` in STRINGS.en && `LETR.Settings.${k}.Hint` in STRINGS.pl, `tools: setting ${k} has words`);
    /* every choice of a pick setting has a label in both languages (the window builds the keys from a template) */
    for ( const [k, d] of Object.entries(SETTINGS) ) if ( d.type === "pick" ) for ( const c of d.choices )
      ok(`LETR.Settings.${k}.${c}` in STRINGS.en && `LETR.Settings.${k}.${c}` in STRINGS.pl, `tools: setting ${k} choice ${c} has words`);
  }

  /* MODE (1.9.2): the invincible style's motion type is ONE setting the GM sets for the table (owner: the GM sets it for the table);
     smooth by default; a player cannot write it; the switch reaches the engine without a reload (applyPrefs on every onChange) */
  {
    const { MOTION_MODES, DEFAULT_MOTION } = await import("./motion.mjs");
    const pm = await import("./prefs.mjs");
    const d = SETTINGS.movement;
    ok(!!d && d.type === "pick" && d.default === "smooth" && DEFAULT_MOTION === "smooth" && d.choices.join() === MOTION_MODES.join(), "mode: setting movement = smooth | stepped, default smooth");
    /* FONTSEL 1.9.7: the table also holds the invincible face (world, the GM's): the pinned list of table keys grows by exactly it */
    /* ENGTABLE (1.9.16): every preference is the table's now (check-table.mjs). The LEGACY description keeps its old shape for
       invincible-plus-ultra's mirror (movement, face world; the rest the old client keys), but the engine registers none of the old ones */
    /* ENGDROP (1.9.19): plus-ultra's mirror is gone, and with it the legacy description of the old client settings */
    ok(["SETTINGS", "WORLD_KEYS", "scopeOf", "DEFAULTS", "clean", "cleanAll"].every((n) => !(n in pm)), "mode: the legacy description of the old client settings is gone (no mirror reads it)");
    ok(pm.TABLE.movement.default === "smooth" && pm.TABLE.movement.choices.join() === MOTION_MODES.join() && pm.TABLE_KEYS.includes("movement"), "mode: movement is a table key (world, the GM's)");
    ok(clean("movement", "bogus") === "smooth" && clean("movement", "stepped") === "stepped" && cleanAll({}).movement === "smooth", "mode: a stored value outside the choices falls back to smooth");
    ok("LETR.Settings.movement.ByGM" in STRINGS.en && "LETR.Settings.movement.ByGM" in STRINGS.pl && "LETR.Settings.Groups.Table" in STRINGS.pl, "mode: words for the player's read-only row and the table group");
    const T = await import("./tools.mjs");
    /* applyPrefs: limits and the motion type go to the engine */
    const modes = []; const fakeL = { limits: {}, motionMode: (m) => { if ( m ) modes.push(m); return m; } };
    T.applyPrefs(fakeL, cleanAll({ movement: "stepped", limitScreen: 5 }));
    ok(modes.join() === "stepped" && fakeL.limits.screen === 5, `mode: applyPrefs hands the table's motion type to the engine (${modes.join()})`);
    /* setPrefs (= setTable since ENGTABLE): a player's save writes nothing at all (every setting is the table's); a GM's does */
    const saved = globalThis.game, store = new Map(), sets = [];
    const fakeGame = (isGM) => ({ user: { isGM }, settings: { get: (ns, k) => (store.has(k) ? store.get(k) : DEFAULTS[k]), set: async (ns, k, v) => { sets.push(k); store.set(k, v); } } });
    const keepEngine = T.state.engine, keepPrefs = T.state.prefs, keepTable = T.state.table;
    try {
      T.state.engine = null;
      globalThis.game = fakeGame(false);
      await T.setPrefs({ movement: "stepped", scale: 1.5 });
      ok(sets.length === 0, `mode: a player's save writes no setting (wrote ${sets.join(",") || "none"})`);
      globalThis.game = fakeGame(true); sets.length = 0;
      await T.setPrefs({ movement: "stepped" });
      ok(sets.includes("movement") && T.state.prefs.movement === "stepped", "mode: the GM's save writes it and this client reads it back");
    } finally { globalThis.game = saved; T.state.prefs = keepPrefs; T.state.table = keepTable; T.state.engine = keepEngine; }
    const tsrc = fs.readFileSync(new URL("./tools.mjs", import.meta.url), "utf8"), usrc = fs.readFileSync(new URL("./ui.mjs", import.meta.url), "utf8");
    ok(/scope: "world"/.test(tsrc) && !/scope: "client"/.test(tsrc) && /onChange: \(\) => readPrefs\(\)/.test(tsrc) && /L\.gridClock\?\.\(gridOffset\)/.test(tsrc), "mode: settings registered as world settings only, re-read on change, stepped grid on the shared clock");
    ok(/if \( !gm \) \{ input = document\.createElement\("output"\)/.test(usrc) && /letr-s-ro/.test(usrc), "mode: the window gives the GM the control and a player the GM's choice as text");
  }

  /* FONTSEL (1.9.7): the invincible style's face is ONE setting the GM sets for the table (the owner: League Gothic by default, Anton
     to choose; the GM's like the motion type: every seat must see the same word shape); a player cannot write it; live without reload */
  {
    const D = await import("./design.mjs");
    const d = SETTINGS.face;
    ok(!!d && d.type === "pick" && d.default === "league" && D.DEFAULT_FACE === "league" && d.choices.join() === "league,anton" && D.INV_FACES.join() === "league,anton", "face: setting face = league | anton, default league");
    ok(D.INV_FACES.includes(d.default) && (await import("./prefs.mjs")).TABLE_KEYS.includes("face"), "face: the table's setting (a table key, the GM's)");
    ok(clean("face", "bogus") === "league" && clean("face", "anton") === "anton" && cleanAll({}).face === "league", "face: a stored value outside the choices falls back to League Gothic");
    ok(["Name", "Hint", "league", "anton", "ByGM"].every((k) => `LETR.Settings.face.${k}` in STRINGS.en && `LETR.Settings.face.${k}` in STRINGS.pl), "face: the setting's words in both languages");
    const T = await import("./tools.mjs");
    const faces = []; const fakeL = { limits: {}, motionMode: () => {}, invFace: (f) => { if ( f ) faces.push(f); return f; } };
    T.applyPrefs(fakeL, cleanAll({ face: "anton" }));
    ok(faces.join() === "anton", `face: applyPrefs hands the table's face to the engine (${faces.join()})`);
    const saved = globalThis.game, store = new Map(), sets = [];
    const fakeGame = (isGM) => ({ user: { isGM }, settings: { get: (ns, k) => (store.has(k) ? store.get(k) : DEFAULTS[k]), set: async (ns, k, v) => { sets.push(k); store.set(k, v); } } });
    const keepEngine = T.state.engine, keepPrefs = T.state.prefs, keepTable = T.state.table;
    try {
      T.state.engine = null;
      globalThis.game = fakeGame(false);
      await T.setPrefs({ face: "anton", scale: 1.25 });
      ok(sets.length === 0, `face: a player's save writes no setting (wrote ${sets.join(",") || "none"})`);
      globalThis.game = fakeGame(true); sets.length = 0;
      await T.setPrefs({ face: "anton" });
      ok(sets.includes("face") && T.state.prefs.face === "anton", "face: the GM's save writes it and this client reads it back");
    } finally { globalThis.game = saved; T.state.prefs = keepPrefs; T.state.table = keepTable; T.state.engine = keepEngine; }
    /* a plan follows the face; the legacy styles never take it */
    const fa = { adv: (f, c) => bank.adv(f, c) };
    const pl = (o) => D.makePlan("KA-BOOM!", { mood: "boom", seed: 3, ...o }, fa, []);
    ok(pl({ look: { style: "invincible" } }).hand.font === "league" && pl({ look: { style: "invincible", face: "anton" } }).hand.font === "anton" && pl({ look: { style: "invincible", face: "bogus" } }).hand.font === "league", "face: an invincible plan letters in the face asked for, League Gothic otherwise");
    ok(pl({ look: { style: "expressive", face: "league" } }).hand.font === pl({ look: { style: "expressive" } }).hand.font && pl({ look: { style: "expressive", face: "league" } }).hand.font !== "league", "face: the legacy style ignores look.face");
  }

  /* the engine's tool hooks are in place (source pins: the filters must run in play, start and still) */
  {
    const eng = fs.readFileSync(new URL("./engine.mjs", import.meta.url), "utf8"), idx = fs.readFileSync(new URL("./index.mjs", import.meta.url), "utf8");
    ok(/for \( const f of ext\.opts \)/.test(eng) && /return offHandle\(/.test(eng) && /for \( const f of ext\.plan \) f\(h\.plan, h\)/.test(eng) && /ext\.start/.test(eng), "tools: engine runs the opts / plan / start hooks");
    ok(/info\.size \* \(h\.opts\._k \?\? 1\)/.test(eng), "tools: the size setting applies after the legibility clamp");
    ok(/import \* as tools from "\.\/tools\.mjs"/.test(idx) && /REG\.toolsHooked/.test(idx), "tools: index registers the tools once (newest copy)");
  }
  /* the windows never assign over an ApplicationV2 getter (Foundry v14: children classList element form hasFrame id minimized parent
     rendered state title window are getters; `this.state = ...` threw in the live test while the fake env accepted it) */
  {
    const ui = fs.readFileSync(new URL("./ui.mjs", import.meta.url), "utf8");
    const GETTERS = ["children", "classList", "element", "form", "hasFrame", "id", "minimized", "parent", "rendered", "state", "title", "window"];
    const bad = GETTERS.filter((g) => new RegExp(`this\\.${g}\\s*=[^=]`).test(ui));
    ok(bad.length === 0, `tools: windows do not assign ApplicationV2 getters (${bad.join(", ") || "none"})`);
    /* a <form> window's control names shadow the form's own properties (LegacyOverrideBuiltIns): name="style" made Foundry's
       element.style write into a select, and the "letter this now" box never moved to the mouse (live test) */
    const SHADOW = ["style", "id", "action", "method", "target", "name", "elements", "length", "submit", "reset", "title", "hidden", "className", "dataset", "children", "parentNode", "classList", "focus", "contains"];
    const forms = ui.split(/\n(?=class |\/\* =)/).filter((part) => /tag: "form"/.test(part)).join("\n");
    const names = [...forms.matchAll(/name="([A-Za-z]+)"/g)].map((m) => m[1]).filter((n) => SHADOW.includes(n));
    ok(forms.length > 0 && names.length === 0, `tools: form windows use no control name that shadows a form property (${names.join(", ") || "none"})`);
  }
  /* LM: the screen-reader announcement respects visibility (1.6.0 read a hidden token's word to a player: announce ran before the
     visibility check); the start hook runs after place() decided h.seen, and announce() leaves an unseen word out */
  {
    const tsrc = fs.readFileSync(new URL("./tools.mjs", import.meta.url), "utf8"), esrc = fs.readFileSync(new URL("./engine.mjs", import.meta.url), "utf8");
    const body = tsrc.slice(tsrc.indexOf("function announce(h)"), tsrc.indexOf("state.liveQ.push"));
    ok(body.includes("if ( h.seen === false ) return;"), "tools: announce leaves out a word this user does not see");
    ok(/show\(h, c\); place\(h\);[^\n]*\n[^\n]*for \( const f of ext\.start \)/.test(esrc), "tools: start hooks run after place() decided the word's visibility");
  }

}
