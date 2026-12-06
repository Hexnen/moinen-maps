import { MODULE_ID, reducedMotion } from "../config.mjs";
import { sharedNow } from "../shared-clock.mjs";
import * as C from "./sfx-core.mjs";
import * as FM from "../fire/model.mjs";
import * as Fire from "../fire/fire.mjs";
import * as EV from "./sfx-events.mjs";
import * as SZ from "./sfx-size.mjs";
import * as SEAT from "./sfx-seat.mjs";
import * as BURN from "./sfx-burn.mjs";
import * as DIR from "./sfx-direct.mjs";
import { BURN_AFTER, CATCH_SHOW_MS, CLOCK_OK, CLOCK_WAIT, L, alive, burnLog, burns, capSeatLog, fireStage, gen, grid, known, ledger, seatLog, spoken, stats, toPerf } from "./sfx.mjs";
import { drawFor, grpOf, lang, layerOpts, mode, stepFor } from "./sfx-settings.mjs";
import { mapView, pinBoxes, sharedPins, sharedTokens, tokenBoxes, uiBoxes } from "./sfx-ui.mjs";
import { letrGround } from "../letters-ride.mjs";

/*
 * Split from sfx.mjs (cleanup C7, MM-24): the fire's lettering: MAPBURN3's one stage of every fire word and the burning fire's lines
 * (MAPBURN2). Its burn order, timer and lines up are its own (sfx.mjs clears them through clearBurnOrder / stopBurn / clearLinesUp).
 */

/* ---------------------------------------------------------------- MAPBURN3: the one stage of every fire word */

let linesUp = [];              // MAPBURN3: the burning lines up on this seat ({ h, cx, cy, t0 }): they leave before an event word lands in their areas
/** (teardown) */
function clearLinesUp() { linesUp = []; }
/** the fire events of the fire layer's strokes by their voice (sfx-burn EVENTS) */
const FIRE_EVENT = { fire: "catch", flare: "flare", out: "out", douse: "douse" };
/** an area's side (scene px): the lines' cells, the same on every seat */
const cellSize = () => (BURN.AREA_VH * SEAT.REF_VH) / SEAT.refZoom(grid(), 0);
/** a word sent off at shared instant `ts` (its own exit plays) */
function stopAt(h, ts) {
  const g0 = gen;
  setTimeout(() => { if ( g0 === gen ) { try { h.stop(); } catch { /* gone */ } } }, Math.max(0, toPerf(ts) - performance.now()));
}
function stageSkip(key, ts, why) {
  stats.staged = (stats.staged ?? 0) + 1;
  seatLog.push({ seat: game.user?.id ?? "", key, role: "main", ts: Math.round(ts), rule: why?.why ?? "stage", ...(why?.by ? { by: why.by } : {}), skipped: true });
  capSeatLog();
}
/** A fire event word `e` ({ key, type, t (shared ms: its word's instant), x, y (its word's place), ms }) asks the stage of its area:
    -> true (it speaks: the stage is its own for its standing time, a burning line up there leaves before it lands) | false. Asked once
    per event, when every seat learns of it (the strokes, the weather, a firing's record): the same answer on every seat. */
function stageAsk(e) {
  const old = fireStage.get(e.key);
  if ( old ) return old.spoke;
  const now = sharedNow();
  for ( const [k, o] of fireStage ) if ( o.t1 + BURN.STAGE.quiet < now ) fireStage.delete(k);
  const c = BURN.stageEntry(e, cellSize()), why = BURN.stageSilent([...fireStage.values()].filter((o) => o.spoke), c);
  fireStage.set(c.key, Object.assign(c, { spoke: !why, ...(why ?? {}) }));
  if ( why ) { stageSkip(c.key, c.t, why); return false; }
  for ( const l of linesUp ) if ( BURN.touching(l, c) && l.t0 < c.t1 && c.t - BURN.STAGE.clear < l.t0 + BURN.LINE.slot ) stopAt(l.h, c.t - BURN.STAGE.clear);
  return true;
}
/** what a fire word's rim place keeps off: the tokens and pins every seat counts (the layout would move a word standing on one) */
const keepOffBoxes = () => [...sharedTokens(null), ...sharedPins(null)];
/** a fire event word this seat moved (off a panel, a word up): does it still keep off the flames? (sfx-burn SEAT_COVER) */
function offFlames(w, at) {
  const now = sharedNow(), fires = [...(Fire.allStrokes?.() ?? new Map()).values()].filter((s) => s.k === "fire" && FM.burningAt(s, now));
  if ( !fires.length || !(w.size > 0) ) return true;
  return BURN.coverOk(at, BURN.EVENT_BOX.hw * w.size, BURN.EVENT_BOX.hh * w.size, BURN.fireShape(fires), BURN.SEAT_COVER);
}
/** the event words that speak (what a burning line gives way to) */
const stageSpoken = () => [...fireStage.values()].filter((o) => o.spoke);
/** which fire event a word is (a moment's word by its voice, a page's by its key) | null */
function fireTypeOf(w) {
  if ( w.stream || grpOf(w) !== "fire" ) return null;
  if ( !w.page ) return FIRE_EVENT[w.voice] ?? null;
  const k = String(w.key ?? "");
  return /\|catch$/.test(k) ? "catch" : /\|out\d+$/.test(k) ? "out" : /\|steam$/.test(k) ? "steam" : null;
}
/** the strokes burning together with fire stroke `st` (its group: the flames a word keeps off) */
function groupOf(st, fires = null) {
  const list = fires ?? [...(Fire.allStrokes?.() ?? new Map()).values()].filter((s) => s.k === "fire");
  const now = sharedNow(), live = list.filter((f) => f.id === st.id || f.o === undefined || f.o > now);
  return C.burnGroups(live, grid()).find((g) => g.some((s) => s.id === st.id)) ?? [st];
}
/** A fire event word moved to its fire's RIM (sfx-burn rimSpot, as a burning line): `e` its event or page word ({ x, y, r, rank, shrink }),
    `st` its stroke, `group` the flames (default: the strokes burning with `st`). Its box there is its subject and it may stand on it
    (`cover` 1): before, its subject was the fire's whole box - on a big fire a small word hid a small share of that box, so it was
    lettered ON the flames at the fire's start. -> the event at the rim | null (no rim within sfx-burn RIM_REACH: deep inside a fire
    bigger than a view the flames are the picture). Pure of this seat: the table's size, the scene's grid. */
function rimEvent(e, st, group = null) {
  const G = grid(), g = group ?? groupOf(st);
  if ( !g.length ) return { ...e };
  const size = SZ.sizeAt(EV.rankSize(e.rank ?? C.FIRE_RANK, SEAT.REF_VH / SEAT.refZoom(G, 0), e.shrink ?? 1), stepFor("fire"));
  const hw = (e.voice === "flare" ? BURN.EVENT_BOX.roar : BURN.EVENT_BOX.hw) * size, hh = BURN.EVENT_BOX.hh * size;
  const r = BURN.rimSpot({ x: e.x, y: e.y }, BURN.fireShape(g), { hw, hh, dir: DIR.plumeDeg(DIR.windOf(st)), reach: BURN.RIM_REACH * cellSize(), keepOff: keepOffBoxes() });
  if ( !r.clean ) return null;
  return { ...e, x: r.x, y: r.y, box: { x0: r.x - hw, y0: r.y - hh, x1: r.x + hw, y1: r.y + hh }, cover: 1 };
}
/** The fire words of a firing's page (its fires' one catch, their arranged hisses): moved to the rim and asked on the stage, in time order.
    A word the stage refuses keeps its place in the page (`staged`: pageWordNow leaves it out). */
function pageFireWords(rec, pg, all) {
  const fires = [...all.values()].filter((s) => s.k === "fire");
  const list = (pg.words ?? []).filter((w) => w.role === "catch" || w.role === "out").sort((a, b) => a.t - b.t);
  for ( const w of list ) {
    const st = all.get(w.role === "catch" ? w.gate : w.id); if ( !st ) continue;
    const q = rimEvent(w, st, groupOf(st, fires)), ts = Number(w.t) + (w.gate ? CATCH_SHOW_MS : 0), key = `pg|${rec.id}|${w.key}`;
    if ( !q ) { w.staged = true; stageSkip(key, ts, { why: "deep" }); continue; }
    Object.assign(w, { x: q.x, y: q.y, box: q.box, cover: 1 }); delete w.cands;
    if ( !stageAsk({ key, type: w.role, t: ts, x: w.x, y: w.y, ms: w.ms }) ) w.staged = true;
  }
}

/* ---------------------------------------------------------------- a burning fire's sound: its lines */

let burnOrder = [];            // MAPBURN2: the burn keys in the table's order (the biggest fire first): the voices of the areas
let burnTimer = 0;
/** (teardown, the lettering off) */
function clearBurnOrder() { burnOrder = []; }
/** (teardown, a new fire size) the burn's reconcile waiting on its timer is dropped */
function stopBurn() { clearTimeout(burnTimer); burnTimer = 0; }
function scheduleBurn(ms) { clearTimeout(burnTimer); const g0 = gen; burnTimer = setTimeout(() => { burnTimer = 0; if ( g0 === gen ) reconcileBurn(); }, ms); }
/** Which fires burn and are shown here: each group is a voice of the fire lettering (MAPBURN2: it speaks in lines - sfx-burn LINE -, an
    area of the map at most one line a turn, the word beside its flames; before, every spot of every fire lettered a run without a break). */
function reconcileBurn() {
  const want = new Map();
  const on = mode() === "all" && Fire.shownHere?.() && canvas?.ready && stepFor("fire") > 0;
  if ( on && L?.play ) {
    const now = sharedNow(), G = grid();
    // (MAPSFXSEAT: the table's fires - burning since their shared catch moment + BURN_AFTER, on every seat alike; before, from when its
    // flames first showed HERE, so a busy seat started a fire's sound seconds later, with other spots and phrases)
    const fires = [...(Fire.allStrokes?.() ?? new Map()).values()].filter((s) => s.k === "fire" && FM.burningAt(s, now) && Number(s.g ?? s.q ?? 0) + BURN_AFTER <= now);
    const geo = Fire.geo(), P = Fire.params0();
    // (MAPRIDE: each fire's own clock - the shared instant its group began to burn; MAPBURN2: `group` its strokes - the flames a word keeps off)
    const plans = C.burnGroups(fires, G).map((g) => ({ ...C.burnPlan(g, { grid: G, catchMs: (st) => FM.catchMs(st, geo, P), levelNow: (s, t) => FM.levelNow(s, Number.isFinite(t) ? t : undefined) }),
      start: Math.min(...g.map((s) => Number(s.g ?? s.q ?? 0))) + BURN_AFTER, group: g }))
      .sort((a, b) => b.prio - a.prio);
    const spots = [];
    for ( const p of plans ) {
      // (MAPBURN2: every fire of the table is a voice, on every seat alike - the amount of lettering is bounded by the areas (sfx-burn
      // areasOf / lineOf), not by a count of "live" fires any more: the quiet mode for the fires past a seat's cap is gone with the runs)
      // (a smaller fire whose words would sit on a bigger one's: heard in the bigger one's, not lettered on top of them; the table's
      // size - this seat's own lettering size setting moves its words off its panels only)
      // (MAPBURN: at the size the score's room has now - its top rung's share, sfx-burn topScale - so a smoulder's spots crowd by its own block)
      const all = p.points.map((_, i) => p.at(i, now)), em = burnSize(p, true) * 1.25 * BURN.topScale(BURN.heatOf(p.level(now)).top);
      // (THUNDERFIT: the spots of ONE fire crowd each other too when its words are big for the way its path runs on this screen - a far
      // zoom, a bigger size step; the first spot stays, a spot on an earlier one is heard in it)
      const idx = C.burnSpots(all, em), pts = idx.map((i) => all[i]);
      if ( C.burnCrowded(pts, spots, em) ) continue;
      spots.push(...pts.map((q) => ({ x: q.x, y: q.y, em })));
      want.set(p.key, { plan: p, live: true, idx });
    }
  }
  // (MAPRIDE: this seat's room for every voice, in the table's order: a word never stands in a room laid out before it; a spot with no
  // clean room on this seat is not lettered here)
  const rooms = burnRooms(want);
  // (a fire gone out, removed or regrouped: the word it has up - one word, a second and a half at most - plays its own exit; no run to stop)
  for ( const k of [...burns.keys()] ) if ( !want.has(k) ) burns.delete(k);
  for ( const [k, w] of want ) {
    const r = rooms.get(k) ?? [], b = burns.get(k) ?? { subs: [] };
    burns.set(k, Object.assign(b, { plan: w.plan, live: true, idx: w.idx.filter((i) => r[i]?.ok !== false), all: w.idx, off: r }));
  }
  burnOrder = [...want.keys()];
  stats.burns = burns.size;
  if ( burns.size ) speakDue();
  // (once a second, and just before each slot's instant: a line is handed to the engine LINE.lead ahead, to begin on the shared instant)
  if ( burns.size || (stepFor("fire") > 0 && [...(Fire.allStrokes?.() ?? new Map()).values()].some((s) => s.k === "fire")) ) {
    const S = BURN.LINE.slot, toSlot = S - (((sharedNow() + BURN.LINE.lead) % S) + S) % S;
    scheduleBurn(Math.max(40, Math.min(1000, toSlot)));
  }
}
/** Where each spot's words must move to stay off this client's interface panels (their phrases hover around the spot, in two seats
    one above the other, a little to either side: a box of about nine of their letters wide (an echo trails beside it) and three and a half high, mostly above
    it). Measured once a second with the burn. */
function burnRooms(want) {
  const out = new Map();
  try {
    // (off the panels, and off the event words still up: a debris word that landed where the fire then catches)
    // (THUNDERFIT: and off the map's pins - live, a burning fire's phrases stood on the scene's skull pin)
    // (MAPSFXSEAT: the seat rule's shift - off THIS seat's panels and pins; and off the table's words up, the same words on every seat)
    // (MAPRIDE: the run's real block - sfx-seat RUN: it is ~7.8 caps tall (two seats of phrases, the lower below the source), the old box was 4 caps short and the run took its own
    // height over the macro bar -, pins and tokens never under it, the runs laid out before it a panel to it; the engine keeps the run
    // inside that block - its `room` - and its phrases to the block's width - `maxWidth`)
    // (PASTMAP, owner 2026-12-06: this seat's whole view - a fire at the map's edge may letter past the map rather than far from it or
    // not at all; MAPEDGE had kept it inside the scene's rectangle)
    const now = sharedNow(), v0 = mapView(), z = canvas.stage?.scale?.x || 1, m = SEAT.SEAT_EDGE / z;
    const v = { x0: v0.x0 + m, y0: v0.y0 + m, x1: v0.x1 - m, y1: v0.y1 - m };
    // (panels are hard for a run, not a 6 % share as for a word: 6 % of a run's tall block is a whole phrase hidden at its edge - live, the
    // player's FOOOOOMF ran under the challenges panel)
    // (and off the words THIS seat drew where they stand here - the seat layout moves them from the table's place: live the player's
    // KA-BOOOOM!! stood where a run then lettered; a run that started first moves off within its next second)
    const soft = [...ledger.boxes(now, now + 1000), ...[...alive].map((r) => r.box).filter(Boolean)], taken = [];
    // (MAPCOST: this seat's panels, pins and tokens are read only once a run has a spot in this view - the panel walk visits up to UI_VISIT
    // page elements, and it ran every second for a fire nobody on this seat was looking at, and with the lettering off)
    let hard = null;
    const viewShift = Math.max(v.x1 - v.x0, v.y1 - v.y0) * 0.45;
    for ( const [key, w] of want ) {
      const p = w.plan, sc = L?.prefs?.scale ?? 1, arr = [], st = stepFor("fire");
      // (MAPBURN: the score's room - its roar's size x the share its heat reaches now: a smoulder keeps a smaller block clear than a blaze,
      // and the block grows with the fire, the engine reads `room` every frame - at THIS seat's size: the table's inside the seat's own
      // bounds - sfx-burn seatSize: far out the smallest phrase still legible (ADVM r2 item 8, J: unreadable chips at zoom 0.143), close in
      // the roar no taller than ROAR_VH of this window; the quiet mode keeps the engine's own clamp)
      const ts = w.live ? BURN.topScale(BURN.heatOf(p.level(now)).top) : 1, vh = globalThis.innerHeight || 900;
      const seatK = (kk) => (w.live ? BURN.seatSize(kk, { zoom: z, vh, capK: capK(), floorPx: SZ.floorPx(vh, 1, L.sizeModel) }) : kk);
      // (MAPBURN2: a line is one word: EFFWORDS its block is a line's own - sfx-burn lineBox, its measured ink -, not a run's; `k` = `ks`
      // the size of the fire's biggest word here)
      const motion = L?.motionMode?.() === "stepped" ? "stepped" : "smooth", box = BURN.lineBox;
      // (SIZE025: at a small fire size - 0.25 / 0.5 - the line is today's line on this seat drawn that share, no floor under it: `kd`)
      const kd = drawFor("fire"), k0 = burnSize(p, w.live) * sc, ks = seatK(k0) * ts * kd, k = ks;
      // (EFFWORDS: and a seat moves it at most LINE_SHIFT of its size from its rim - before 45 % of the view: live a fire at the map's top
      // edge lettered ~9 squares below itself, one by a panel 4 squares off; no clean place that near: smaller, else not lettered here)
      const maxShift = Math.min(viewShift, BURN.LINE_SHIFT * ks);
      // (MAPBURN2: and it stands at its fire's RIM, on the side its sparks go - downwind, sfx-direct plumeDeg; still air: up -, as near as
      // it can with at most COVER.fire of the fire under it - sfx-burn rimSpot: before, on the spot, on the flames. The word's box at
      // this seat's size, from the table's spot: `at0`)
      rimAt(p, ks);
      // (smaller on this seat where the table's size has no clean room - down to the legibility floor of its window, never under it -,
      // laid out from the lower steps up so a higher step never letters a run smaller: sfx-seat burnRoom; question MAPRIDE-3)
      const kMin = Math.min(k, (w.live ? BURN.minSize({ zoom: z, capK: capK(), floorPx: SZ.floorPx(vh, 1, L.sizeModel) }) * ts : SZ.floorPx(vh, 1, L.sizeModel) / z) * kd), below = [1, 2, 3].filter((s) => s < st).map((s) => seatK(burnSize(p, w.live, s) * sc) * ts * kd);
      // (a spot off this screen stays where it is: its words are not pulled into view, and it takes no room here)
      // (MAPBURN3: a spot with no rim within reach - deep inside a fire bigger than a view - is not lettered, on any seat)
      const deep = w.idx.filter((i) => p.at(i, now).deep);
      for ( const i of deep ) arr[i] = { dx: 0, dy: 0, box: null, ok: false, deep: true };
      const on = w.idx.filter((i) => { const q = p.at(i, now); return !q.deep && q.x > v0.x0 && q.x < v0.x1 && q.y > v0.y0 && q.y < v0.y1; });
      // (MAPSAME: one whose run would still reach into this view, cut at its edge, is not lettered here - sfx-seat offSpot)
      // (MAPEDGE: its run kept to its own block - the block offSpot judged - so a run "out" of this view stays out: with no room the engine let
      // its phrases spread past the block and a fire burning just above the GM's view lettered into it, cut by the top edge - ADVM r2 item 6, A)
      for ( const i of w.idx ) if ( !on.includes(i) && !deep.includes(i) ) { const q = p.at(i, now); arr[i] = { dx: 0, dy: 0, box: null, room: box(q, k, motion), ok: SEAT.offSpot(q, k, v0, motion, box) === "out", off: true }; }
      if ( on.length ) hard ??= [...uiBoxes(), ...pinBoxes(v0), ...tokenBoxes(v0)];
      const r = SEAT.burnRoom(on.map((i) => p.at(i, now)), { k, kMin, below, v, hard: hard ?? [], soft, taken, maxShift, motion, box });
      // (`f`: this seat's size for the run as a share of the table's - over 1 far out)
      // (MAPBURN3: where this seat had to move the word - off a panel, a pin, a token, a word up - it still keeps off the flames: a
      // place that puts more of the fire under it than the rim allows (sfx-burn COVER) is no room, the line is left out on this seat)
      on.forEach((i, j) => {
        const o = r[j];
        if ( o.ok && (o.dx || o.dy) ) { const q = p.at(i, now), kk = (ks * o.k) / k; if ( !BURN.coverOk({ x: q.x + o.dx, y: q.y + o.dy }, BURN.WORD_BOX.hw * kk, BURN.WORD_BOX.hh * kk, shapeOf(p), BURN.SEAT_COVER) ) r[j] = { ...o, ok: false, flames: true }; }
      });
      on.forEach((i, j) => { arr[i] = { ...r[j], f: r[j].k / (k0 * ts) }; if ( r[j].ok ) taken.push(r[j].box); });
      out.set(key, arr);
    }
  } catch ( err ) { console.warn(`${MODULE_ID} | sfx: a fire's room`, err); }
  return out;
}
/** MAPBURN: the cap height of the engine's lettering per unit of `size` in the table's face (League Gothic 1.27, another face its own):
    the seat bounds of a scored run are heights on this screen */
let capMemo = null;
function capK() {
  let face = ""; try { face = String(L?.invFace?.() ?? ""); } catch {}
  if ( capMemo?.face === face ) return capMemo.k;
  let k = 1.27;
  try { const z = L.sizeOf("FWOOM", { kind: C.kindOf("fire", known), space: "world", size: 100, fit: "world" }); if ( z?.sizeK > 0 ) k = z.sizeK; } catch {}
  capMemo = { face, k };
  return k;
}
/** MAPBURN2: a fire's spots moved to its rim for a word of size `ks` (scene px): `p.at` gives the word's place from here on, `p.at0`
    the table's spot (the areas sort by it). Worked out again only when the fire, the spot or the size moved. */
const rimMemo = new Map(), shapeMemo = new Map();
const sigOf = (p) => (p.group ?? []).map((s) => `${s.id}:${s.p?.length ?? 0}:${Math.round(s.r ?? 0)}`).join();
/** a fire's flames readied for point tests (sfx-burn fireShape), kept while its strokes stay as they are */
function shapeOf(p) {
  const sig = sigOf(p), m = shapeMemo.get(p.key);
  if ( m?.sig === sig ) return m.shape;
  const shape = BURN.fireShape(p.group ?? []);
  shapeMemo.set(p.key, { sig, shape }); if ( shapeMemo.size > 24 ) shapeMemo.delete(shapeMemo.keys().next().value);
  return shape;
}
let keepOffMemo = { t: -1e12, sig: "", boxes: [] };
/** the keep-off boxes, read at most twice a second (`sig`: where they are, to a quarter square) */
function keepOffAt(now) {
  if ( Math.abs(now - keepOffMemo.t) < 500 ) return keepOffMemo;
  const boxes = keepOffBoxes(), G = grid();
  return (keepOffMemo = { t: now, boxes, sig: boxes.map((b) => `${Math.round(b.x0 / (G / 4))},${Math.round(b.y0 / (G / 4))}`).join(";") });
}
function rimAt(p, ks) {
  if ( p.at0 ) return;
  const at0 = (p.at0 = p.at), sig = sigOf(p), G = grid();
  const hw = BURN.WORD_BOX.hw * ks, hh = BURN.WORD_BOX.hh * ks;
  // (MAPBURN3: the rim no farther than RIM_REACH areas from the spot - `deep`: none there, the spot is not lettered)
  const reach = BURN.RIM_REACH * cellSize();
  p.at = (i, now) => {
    // (the tokens and pins every seat counts: the rim place keeps off them - the tag follows them as they move)
    const off = keepOffAt(now);
    const q = at0(i, now), key = `${p.key}|${i}`, tag = `${off.sig}|${sig}|${Math.round(q.x / (G / 4))},${Math.round(q.y / (G / 4))}|${Math.round(ks)}`;
    const m = rimMemo.get(key);
    if ( m?.tag === tag ) return { x: m.x, y: m.y, ...(m.deep ? { deep: true } : {}) };
    const r = BURN.rimSpot(q, shapeOf(p), { hw, hh, dir: DIR.plumeDeg(DIR.windOf(p.st)), reach, keepOff: off.boxes });
    rimMemo.set(key, { tag, x: r.x, y: r.y, deep: !r.clean }); if ( rimMemo.size > 64 ) rimMemo.delete(rimMemo.keys().next().value);
    return { x: r.x, y: r.y, ...(r.clean ? {} : { deep: true }) };
  };
}
/** The cap height (scene px) of a burning fire's biggest word - its roar: a share (sfx-burn ROAR_REF) of the REFERENCE view's height at
    the reference zoom (MAPSFXSEAT: the same size on every seat), at the fire group's size step. MAPBURN2: clearly smaller than before
    (3.8 % against 6.4 %): the flames are the picture, the word a caption beside them. */
function burnSize(p, live, step = stepFor("fire")) {
  // (MAPRIDE: the level at the run's shared start, not this seat's now: the same size on every seat, one joining late too)
  const zoom = SEAT.refZoom(grid(), 0), lv = p.level(Number.isFinite(p.start) ? p.start : sharedNow());
  // (MAPBURN: a scored run's size is its ROAR's - the biggest phrase, the others are shares of it, sfx-burn RUNGS - the same for every
  // fire: how big a fire letters is how high its heat lets it climb, not another size per level; the quiet mode as before)
  const px = SEAT.REF_VH * (live ? BURN.ROAR_REF : 0.03); void lv;
  // (SFXSIZE: at the fire group's size step; the phrase spacing and the panel shifts use this size too)
  return SZ.sizeAt(Math.max(4, px / zoom), step);
}
/** MAPBURN2: the lines due now. The table's voices (every lettered spot of every burning fire, the biggest fire first) by area of the
    map - at their place and heat at the slot's own shared instant, so every seat sorts them alike -; an area whose colour the slot is
    speaks its line (sfx-burn lineOf), once: a seat that comes to it past LINE.join of the word's standing time leaves it out. */
function speakDue() {
  try {
    // (MAPRIDE: a line joins the shared clock only once this seat's clock has settled - live a player just after a reload was ~280 ms
    // off with the clock "ready" (ENGVIEW-1); its lines wait a second or two for it, at most CLOCK_WAIT after the page loaded)
    if ( (L?.clock?.error?.() ?? 0) > CLOCK_OK && performance.now() < CLOCK_WAIT ) return;
    const now = sharedNow(), S = BURN.LINE.slot, cell = (BURN.AREA_VH * SEAT.REF_VH) / SEAT.refZoom(grid(), 0);
    for ( let n = Math.floor((now - S) / S); n * S <= now + BURN.LINE.lead + 60; n++ ) {
      const t0 = n * S, sl = BURN.slotAt(t0), voices = [];
      for ( const key of burnOrder ) {
        // (a fire that was not burning yet at the slot's instant has no voice in it: the same on every seat, whenever it looks)
        const b = burns.get(key); if ( !b || b.plan.start > t0 ) continue;
        const lv = b.plan.level(t0);
        for ( const i of b.all ) { const q = (b.plan.at0 ?? b.plan.at)(i, t0); voices.push({ key, i, x: q.x, y: q.y, level: lv }); }
      }
      for ( const a of BURN.areasOf(voices, cell).values() ) {
        if ( a.colour !== sl.colour ) continue;
        const id = `${a.id}|${sl.turn}`; if ( spoken.has(id) ) continue;
        const line = BURN.lineOf(a, sl.turn); if ( !line ) continue;
        spoken.set(id, t0);
        letterLine(line, now);
      }
    }
    for ( const [id, t] of spoken ) if ( t < now - 3 * BURN.TURN_MS ) spoken.delete(id);
  } catch ( err ) { console.warn(`${MODULE_ID} | sfx: a fire's line`, err); }
}
/** One line of a fire on this seat: the word of the area's score (sfx-burn burnScore: the fire ladder climbed line by line, from shared
    data - the fire's id, the area's line number, the fire's heat at the line's instant), at this seat's size and place for it, begun on
    the line's shared instant. */
function letterLine(line, now) {
  const v = line.voice, i = v.i, b = burns.get(v.key), p = b?.plan;
  const no = BURN.lineNo(line, p?.start), rec = { area: line.area, turn: line.turn, t: line.t0, key: v.key, i, n: no };
  const note = (r) => { burnLog.push({ ...rec, ...r }); if ( burnLog.length > 40 ) burnLog.shift(); };
  const [acx, acy] = String(line.area).split(",").map(Number);
  try {
    if ( !p ) return;
    // (MAPBURN3: the one stage - a line whose slot meets a fire event word's standing time in its area or one that touches it gives
    // way; the table's rule, before any of this seat's own)
    const ev = BURN.lineYields(stageSpoken(), acx, acy, line.t0);
    if ( ev ) return note({ out: "stage", by: ev.key });
    const o = b.off?.[i];
    if ( o?.deep ) return note({ out: "deep" });
    // (a spot with no clean room on this seat, or off this view: not lettered here - the table's line is the same, this seat leaves it out)
    if ( !b.idx.includes(i) ) return note({ out: o?.flames ? "flames" : "room" });
    if ( o?.off ) return note({ out: "view" });
    const seed = `${canvas.scene?.id ?? ""}|burn|${p.seedId}`, red = reducedMotion(), kind = C.kindOf("fire", known);
    // (which voice of the score a spot is: its place among the table's spots of this fire - the second and third start further on in
    // the arc and stay a rung under the first, which owns the roar)
    const score = BURN.burnScore({ seed: `${seed}|${i}`, heat: (t) => p.level(t), word: (q) => { const w = L.word(kind, { ...q, lang: lang() }); return { text: w.text, mood: w.mood }; },
      colors: p.colors ?? null, reduced: red, spot: Math.max(0, b.all.indexOf(i)) });
    const ph = score(no, line.t0);
    if ( !ph ) return note({ out: "word" });
    if ( now >= line.t0 + ph.ms * BURN.LINE.join ) return note({ out: "late", text: ph.text });
    // (this seat's size for the fire's words: the table's, or smaller where its room was short - burnRooms; a word's own size is its
    // rung's share of it, floored at this window's legibility floor - far out the ladder flattens, the words and instants stay the table's)
    // (SIZE025: `f` holds a small size's share `kd` - burnRooms -; the rungs' floor is today's, then the share draws under it)
    const kd = drawFor("fire"), f = o?.f ?? kd, size = burnSize(p, true) * f, k = size * (L?.prefs?.scale ?? 1);
    const fl = BURN.floorScale(k / kd, { zoom: canvas.stage?.scale?.x || 1, capK: capK(), floorPx: SZ.floorPx(globalThis.innerHeight || 900, 1, L.sizeModel) });
    ph.scale = Math.max(ph.scale, Math.min(fl, BURN.fitScale(ph.text.length, ph.top)));
    // (its place: the fire's rim - burnRooms -, moved off this seat's panels, pins, tokens and the words up)
    const q = p.at(i, now), at = o ? { x: q.x + o.dx, y: q.y + o.dy } : q;
    // (MAPBURN: no glow where the word stands over the scene's lighting - there it is not darkened, and the glow was a soft orange box
    // behind the letters that outlived them, ADVM r2 item 8. One word: no echo, no shed sparks, no tail - EFFECTS1)
    const call = BURN.lineCall(ph, { kind, seed: `${seed}|${i}|${no}`, size, at, startAt: toPerf(line.t0), reduced: red,
      glow: BURN.glowFor(layerOpts().layer, "auto"), extra: { lang: lang(), ...layerOpts() } });
    const h = L.play(call.text, call.opts);
    letrGround(h, q.x, q.y);   // (a depth parallax: the line stands at its rim spot of the fire - letters-ride.mjs)
    if ( h ) {
      b.subs.push(h);
      // (MAPBURN3: its whole life inside its own slot - sent off LINE.exit before the slot ends -, and known to the stage while it is up)
      const up = { h, cx: acx, cy: acy, t0: line.t0 }; linesUp.push(up);
      stopAt(h, line.t0 + BURN.LINE.slot - BURN.LINE.exit);
      Promise.resolve(h.finished).finally(() => { const j = b.subs.indexOf(h); if ( j >= 0 ) b.subs.splice(j, 1); linesUp = linesUp.filter((l) => l !== up); });
    }
    note({ text: ph.text, rung: ph.rung, scale: +ph.scale.toFixed(3), size: +size.toFixed(1), x: Math.round(at.x), y: Math.round(at.y) });
  } catch ( err ) { console.warn(`${MODULE_ID} | sfx: a fire's line did not start`, err); }
}

// (for sfx.mjs and its other parts)
export { clearLinesUp, FIRE_EVENT, stopAt, stageSkip, stageAsk, offFlames, fireTypeOf, rimEvent, pageFireWords, clearBurnOrder, stopBurn, scheduleBurn, rimMemo, shapeMemo };
