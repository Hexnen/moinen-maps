import { MODULE_ID } from "../config.mjs";
import * as Zones from "./zones.mjs";
import * as HL from "./highlight.mjs";
import { ZoneHighlightLayer } from "./highlight-layer.mjs";
import { pairKey } from "./marks.mjs";
import * as View from "./view.mjs";
import * as Room from "./room.mjs";
import { piecesHtml } from "./signs-core.mjs";

/**
 * Highlights and zone picking, wired (dev/zones-api.md 17-18): the public calls a combat module makes, the module socket that
 * carries a highlight or a pick request to the users it is meant for, and the pointer while a zone is being picked.
 *
 *  - api.highlight(spec) shows a set of zones and borders with colours and labels: on the calling client, and (a GM's call) on the
 *    clients of the users it names. A highlight goes over the socket ONLY to those users (the server honours `recipients`), so a
 *    player's browser never receives what is not meant for it. It belongs to the scene it was made on and is gone when that scene
 *    closes; a client that opens the scene later asks for what is meant for it.
 *  - api.pick(opts) lets this client's user - or, asked by a GM, another user - click one of the allowed zones; the call resolves
 *    with the chosen place, or with why none was chosen.
 *
 *  - The free part of the screen: other interface parts say which edges of the window their bars cover (api.uiInset), the rest
 *    is found by looking (what lies over the map's canvas). The pick's banner keeps clear of what is at the top, zones on offer
 *    that no click can reach (under a bar, off the screen) are counted at the edge they lie beyond and brought in on request
 *    (api.reveal).
 *
 * Highlights and picks are not stored anywhere: they are a show, not a state. Nothing here reads a rule.
 */

const CHANNEL = `module.${MODULE_ID}`;
const STORE = new HL.HighlightStore();
/** What this client sent to others: id -> { h (the cleaned highlight), remote ("all" | [userId]) }. */
const SENT = new Map();
let layer = null, autoId = 0, PICK = null, pickSeq = 0, askSeq = 0;
/** Picks asked of other users: request id -> { user, resolve, timer }. */
const ASKED = new Map();

const L = (k, d) => (d ? game.i18n.format(`MOINENMAPS.Zones.${k}`, d) : game.i18n.localize(`MOINENMAPS.Zones.${k}`));
const me = () => game.user?.id ?? null;
const sceneId = () => canvas.scene?.id ?? null;
const gmIds = () => (game.users?.filter?.((u) => u.isGM) ?? []).map((u) => u.id);
const emit = (msg, recipients = null) => { try { game.socket?.emit(CHANNEL, { t: "zones", scene: sceneId(), b: HL.BOOT, ...msg }, ...(recipients ? [{ recipients }] : [])); } catch ( err ) { console.warn(`${MODULE_ID} | zones: socket`, err); } };
const wire = (h) => ({ id: h.id, zones: h.zones, borders: h.borders, order: h.order });

/* ---------------------------------------------------------------- drawing */

const idOf = (key) => Zones.zonesApi.idOf(key);
function pairOfIds(a, b) { return Zones.zones()?.adj.get(a)?.has(b) ? pairKey(a, b) : null; }

/** What shows now: the highlights, with the zones a running pick offers laid over them where they carry no highlight of their own. */
function shown() {
  const out = STORE.compose(idOf, pairOfIds);
  if ( PICK ) for ( const [id, e] of PICK.allowed ) {
    const has = out.zones.get(id);
    // (an area shown under the pointer - board.mjs pickArea - stays on top of what is on offer)
    if ( has?.of?.startsWith("~area") ) continue;
    if ( !has || e.label ) {
      // (section 40: the signs go with the words they stand for - the label's with the label, the tip's with the tip)
      const signs = { ...(e.label ? e.signs?.label ? { label: e.signs.label } : {} : has?.signs?.label ? { label: has.signs.label } : {}), ...(e.tip ? e.signs?.tip ? { tip: e.signs.tip } : {} : has?.signs?.tip ? { tip: has.signs.tip } : {}) };
      out.zones.set(id, { zone: e.zone, id, color: e.color, style: "fill", label: e.label ?? has?.label ?? null, tip: e.tip ?? has?.tip ?? null, ...(Object.keys(signs).length ? { signs } : {}), of: "~pick" });
    }
  }
  return out;
}

/** Draw again (cheap when nothing changed: the layer keeps what it drew under one key). */
export function redraw() {
  const Z = Zones.zones();
  if ( !canvas?.ready && !layer ) return;
  if ( !layer ) {
    if ( !Z || (!STORE.size && !PICK) ) return;
    layer = new ZoneHighlightLayer();
  }
  const look = Zones.look();
  const marks = new Map();
  for ( const [pk, m] of Zones.marks()?.borders ?? [] ) if ( Number.isFinite(m.x) ) marks.set(pk, { x: m.x, y: m.y });
  layer.render(Z, Z ? shown() : { zones: new Map(), borders: new Map() }, {
    zoom: canvas.stage?.scale.x ?? 1, key: `${STORE.version}|${Zones.zonesApi.version()}|${PICK?.seq ?? 0}`,
    pick: PICK?.allowed ?? null, marks,
    // (a label keeps clear of the badges, icons and passage marks the zones show to this user, and of the tokens this user sees)
    // (section 41: and of the pills the board puts at tokens and on lines - a token's hit chance never lies under a zone's warning)
    blocks: () => ({ boxes: [...(look && Zones.visibleToMe() ? Zones.displayBoxes() : []), ...boardLabelBlocks(), ...uiBlocks()], tokens: tokenBoxes() }),
    zoneAt: (x, y) => Zones.zonesApi.zoneAt(x, y), grid: Zones.gridSize()
  });
}

/** The board's pills as boxes the highlights' labels keep clear of (as hard as a token: a label under a label cannot be read). */
function boardLabelBlocks() {
  try { return (boardLabels() ?? []).map((b) => ({ zone: null, kind: "label", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 })); } catch { return []; }
}
/**
 * The panels other modules declared (uiAvoid boxes, uiInset bars) as boxes in scene pixels, kind "ui": a warning on a zone keeps
 * out from under them where it can (section 41). Nothing declared: nothing (a table without such modules looks as before).
 */
function uiBlocks() {
  if ( (!AVOIDS.size && !INSETS.size) || typeof canvas?.canvasCoordinatesFromClient !== "function" ) return [];
  const out = [], toScene = (b) => {
    const a = canvas.canvasCoordinatesFromClient({ x: b.x0, y: b.y0 }), c = canvas.canvasCoordinatesFromClient({ x: b.x1, y: b.y1 });
    if ( [a.x, a.y, c.x, c.y].every(Number.isFinite) ) out.push({ zone: null, kind: "ui", x0: a.x, y0: a.y, x1: c.x, y1: c.y });
  };
  try {
    for ( const b of uiAvoids() ) toScene(b);
    const i = uiInsets(), W = vw(), H = vh();
    if ( i && Number.isFinite(W) && Number.isFinite(H) ) {
      if ( i.top > 0 ) toScene({ x0: 0, y0: 0, x1: W, y1: i.top });
      if ( i.bottom > 0 ) toScene({ x0: 0, y0: H - i.bottom, x1: W, y1: H });
      if ( i.left > 0 ) toScene({ x0: 0, y0: 0, x1: i.left, y1: H });
      if ( i.right > 0 ) toScene({ x0: W - i.right, y0: 0, x1: W, y1: H });
    }
  } catch {}
  return out;
}
/** U125 (a): the same panels for the board's token labels (scene px; nothing declared: none) */
export const uiBlocksScene = () => uiBlocks().map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 }));
/** The tokens this user sees, as boxes in scene pixels, where they stand (their documents: not where an animation has them now). */
function tokenBoxes() {
  const g = Zones.gridSize(), out = [];
  for ( const t of canvas.tokens?.placeables ?? [] ) {
    const d = t.document;
    if ( !d || !(t.visible || t.controlled) ) continue;
    out.push({ x0: d.x, y0: d.y, x1: d.x + (d.width ?? 1) * g, y1: d.y + (d.height ?? 1) * g });
  }
  return out;
}
/**
 * A token came, went or moved: the labels take their spots again - once the change is known and once more when the move's animation
 * and the sight that follows it are over. Nothing while no label shows.
 */
let placeTimers = [];
function onTokens(doc, change = null) {
  if ( !layer?.items.length || doc?.parent !== canvas.scene ) return;
  if ( change && !["x", "y", "width", "height", "hidden"].some((k) => k in change) ) return;
  for ( const t of placeTimers ) clearTimeout(t);
  placeTimers = [60, 900].map((ms) => setTimeout(() => layer?.place(), ms));
}

/* ---------------------------------------------------------------- the free part of the screen */

/** What other interface parts declared: id -> spec ({ top, right, bottom, left }, each px | Element | selector | () => px; or a function giving that). */
const INSETS = new Map();
const vw = () => Number(globalThis.innerWidth), vh = () => Number(globalThis.innerHeight);
const hasDom = () => Number.isFinite(vw()) && Number.isFinite(vh()) && typeof globalThis.document?.elementFromPoint === "function" && typeof canvas?.clientCoordinatesFromCanvas === "function";
/** How far an element reaches in from a side of the window (0: not there, not shown). */
function reachOf(side, el) {
  if ( typeof el === "string" ) { try { el = document.querySelector(el); } catch { el = null; } }
  if ( typeof el?.getBoundingClientRect !== "function" ) return 0;
  const r = el.getBoundingClientRect();
  if ( !(r.width > 0 && r.height > 0) ) return 0;
  try { const cs = getComputedStyle(el); if ( cs.visibility === "hidden" || cs.display === "none" ) return 0; } catch {}
  return side === "top" ? r.bottom : side === "bottom" ? vh() - r.top : side === "left" ? r.right : vw() - r.left;
}
function resolveInset(spec) {
  let o = spec;
  if ( typeof o === "function" ) { try { o = o(); } catch { o = null; } }
  if ( !o || typeof o !== "object" ) return null;
  const out = {};
  for ( const s of View.SIDES ) {
    let v = o[s];
    if ( typeof v === "function" ) { try { v = v(); } catch { v = 0; } }
    out[s] = typeof v === "number" ? v : v ? reachOf(s, v) : 0;
  }
  return View.cleanInsets(out);
}
/**
 * Say which edges of the window an interface part covers, so the map's own interface keeps clear of it (the pick's banner, the
 * zones a pick has to bring into view):
 *   uiInset("my-module.dock", { bottom: 180 })                 px in from that side
 *   uiInset("my-module.dock", { bottom: "#my-dock" })          an element (or a selector): measured whenever it is asked, 0 while it is not shown
 *   uiInset("my-module.dock", () => ({ bottom: n }))           worked out whenever it is asked
 *   uiInset("my-module.dock", null)                            taken back
 * Per client, until reload. Returns the function that takes it back.
 */
export function uiInset(id, spec = null) {
  id = String(id ?? "");
  if ( !id ) return () => {};
  // (a running pick lays itself out again: its banner and its chips keep clear of what was just declared)
  const again = () => { const p = PICK; if ( p ) setTimeout(() => layoutPick(p), 0); };
  if ( spec == null || spec === false ) INSETS.delete(id); else INSETS.set(id, spec);
  again();
  return () => { if ( INSETS.get(id) === spec ) { INSETS.delete(id); again(); } };
}
/** The declared insets now, as one: { top, right, bottom, left } in px (`extra`: one more, counted with them). */
export const uiInsets = (extra = null) => View.sumInsets([...[...INSETS.values()].map(resolveInset), View.cleanInsets(extra)]);

/* ---------------------------------------------------------------- boxes the map's floating things keep clear of (section 41) */

/** What other interface parts asked the map to keep clear of: id -> what (an element, a selector, a box, a function, a list of them). */
const AVOIDS = new Map();
/** One "what" as client boxes (an element or a selector: where it is now, nothing while it is absent or not shown). */
function boxesOf(what, depth = 0) {
  if ( what == null || what === false || depth > 3 ) return [];
  if ( typeof what === "function" ) { let v; try { v = what(); } catch { v = null; } return boxesOf(v, depth + 1); }
  if ( Array.isArray(what) ) return what.flatMap((w) => boxesOf(w, depth + 1));
  if ( typeof what === "string" ) {
    let els = [];
    try { els = [...(document.querySelectorAll?.(what) ?? [])]; } catch { els = []; }
    return els.flatMap((e) => boxesOf(e, depth + 1));
  }
  if ( typeof what.getBoundingClientRect === "function" ) {
    if ( what.isConnected === false ) return [];
    try { const cs = getComputedStyle(what); if ( cs.visibility === "hidden" || cs.display === "none" ) return []; } catch {}
    const r = what.getBoundingClientRect();
    const b = Room.cleanBox({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
    return b ? [b] : [];
  }
  const b = Room.cleanBox(what);
  return b ? [b] : [];
}
/**
 * Ask the map's floating things - a menu at a thing (api.menu, the menus of api.onContext), the director's "My view" chip - to keep
 * clear of a part of the screen that is not a bar along an edge (a panel at the side, a banner at the bottom centre, a desk):
 *   uiAvoid("my-module.desk", "#my-desk")                 an element or a selector (every match): measured whenever it is asked
 *   uiAvoid("my-module.note", { x, y, width, height })     a box in client px (also { x0, y0, x1, y1 })
 *   uiAvoid("my-module.all", () => [el, box, ...])         worked out whenever it is asked
 *   uiAvoid("my-module.desk", null)                        taken back
 * Per client, until reload. Returns the function that takes it back. A box that leaves no room is given up as little as it can be:
 * the thing stands where it covers the least of the boxes.
 */
export function uiAvoid(id, what = null) {
  id = String(id ?? "");
  if ( !id ) return () => {};
  if ( what == null || what === false ) AVOIDS.delete(id); else AVOIDS.set(id, what);
  return () => { if ( AVOIDS.get(id) === what ) AVOIDS.delete(id); };
}
/** The boxes asked for, as they are now: [{ id, x0, y0, x1, y1 }] in client px (`extra`: more of them, for this call). */
export function uiAvoids(extra = null) {
  const out = [];
  for ( const [id, what] of AVOIDS ) for ( const b of boxesOf(what) ) out.push({ id, ...b });
  for ( const b of boxesOf(extra) ) out.push({ id: null, ...b });
  return out;
}

/* ---------------------------------------------------------------- the labels of the map, as one layout (section 41) */

/** Where the board's labels stand (board.mjs: token marks' pills, lines' pills): () => [{ x0, y0, x1, y1 }] in scene px. */
let boardLabels = () => [];
export function setBoardLabels(fn) { boardLabels = typeof fn === "function" ? fn : () => []; }
/** The board's labels moved: the highlights' labels take their spots again (soon, once). */
// (after the last change of a burst: while a marked token walks its label moves on every frame; the highlights follow when it stops)
let labelsTimer = 0;
export function boardLabelsMoved() {
  if ( !layer?.items.length ) return;
  clearTimeout(labelsTimer);
  labelsTimer = setTimeout(() => { labelsTimer = 0; try { layer?.place(); } catch {} }, 120);
}
/** The labels of the highlights as they stand now, in scene px: [{ x0, y0, x1, y1 }]. */
export function highlightLabelBoxes() {
  if ( !layer?.root?.visible || !layer.items.length ) return [];
  return layer.items.map((it) => {
    const s = it.c.scale?.x ?? 1, w = (it.w / 2) * s, h = 11 * s, x = it.c.position.x, y = it.c.position.y;
    return { x0: x - w, y0: y - h, x1: x + w, y1: y + h };
  });
}

/** perf4: "moinenMapsPicking" (on: true | false) on this client, synchronously, right after <body> gains or loses `mm-z-picking`. */
const sayPicking = (on) => { try { globalThis.Hooks?.callAll?.("moinenMapsPicking", !!on); } catch ( err ) { console.warn(`${MODULE_ID} | zones: picking hook`, err); } };
const CELL = 40;
const ours = (e) => !!e?.closest?.(".mm-z-pickway, .mm-z-pick");
/**
 * uxd (P3-1, U139): a hit test (`elementFromPoint`) costs about 0.5 ms on a page with a long chat log, because the browser walks every
 * positioned element of every chat card, wherever the point is. The chat log lies inside the sidebar, whose own boxes answer the same
 * points the same way (something that is not the map), so for the length of one SYNCHRONOUS look the log is taken out of hit testing
 * (`visibility: hidden` on the log list, put back before the look returns: no frame is drawn in between, nothing is seen) and each hit
 * test costs a fraction. Only a log that lies wholly inside an ancestor that itself answers hit tests (checked once per look, at the
 * log's middle: not the map) and holds no focus is taken out; otherwise the look runs as before. `quietHits.off = false` turns it on.
 * OFF BY DEFAULT (uxd, measured live on lane 5, 100 chat cards, 1600x900): a full look took ~575 ms with it and ~408 ms without - the
 * style recalculation of the hidden log (~300 ms forced layout) costs more than the cheaper hit tests save. Kept for a future try.
 */
const QUIET_SEL = "#sidebar .chat-log, #chat .chat-log, #chat-log";
export const quietHits = { off: true, last: 0, skipOff: false, skipped: 0 };
/**
 * perf4 (P3-1): a panel that lies WHOLLY OUTSIDE the window (Foundry's chat panel while the sidebar is folded: x >= the window's width,
 * its log ~1000 positioned elements) still costs every hit test, wherever the point is. For the length of one SYNCHRONOUS look such a
 * panel's contents are skipped (`content-visibility: hidden` on the panel, put back before the look returns: no frame is drawn in
 * between, the panel cannot be seen anyway). Unlike the `visibility` try above this restyles nothing (~2 ms to set and to put back, the
 * rendering state is kept) and does not change an answer: no point of the window lies in the panel (its log scrolls inside it, so
 * nothing of it reaches into the window; checked live: the same free cells with and without it).
 * Measured live (lane 5, 101 chat cards, 1600x900): 100 hit tests 40 -> 9 ms, a full look 336 -> 68 ms. `quietHits.skipOff = true`: off.
 */
const SKIP_SEL = ["#chat"];
export const offWindow = (r, W, H) => !!r && r.width > 0 && r.height > 0 && (r.left >= W || r.right <= 0 || r.top >= H || r.bottom <= 0);
function skipping(fn) {
  if ( quietHits.skipOff || typeof document?.querySelectorAll !== "function" || typeof getComputedStyle !== "function" ) return fn(new Set());
  const done = [];
  try {
    const W = vw(), H = vh();
    for ( const el of document.querySelectorAll(SKIP_SEL.join(", ")) ) {
      if ( !el?.isConnected || el.style.contentVisibility || done.some((d) => d.el.contains?.(el) || el.contains?.(d.el)) ) continue;
      if ( document.activeElement && el.contains?.(document.activeElement) ) continue;
      if ( !offWindow(el.getBoundingClientRect?.(), W, H) ) continue;
      const cs = getComputedStyle(el);
      if ( cs.display === "none" || cs.position === "fixed" ) continue;
      done.push({ el });
      el.style.setProperty("content-visibility", "hidden");
    }
    quietHits.skipped = done.length;
    return fn(new Set(done.map((d) => d.el)));
  } finally {
    for ( const d of done ) d.el.style.removeProperty("content-visibility");
  }
}
/** fn(skipped): run for one synchronous look; `skipped` - the panels whose contents no hit test reaches while it runs. */
function quietly(fn) {
  return skipping((skipped) => quietOld(() => fn(skipped)));
}
function quietOld(fn) {
  if ( quietHits.off || typeof document?.querySelectorAll !== "function" || typeof getComputedStyle !== "function" ) return fn();
  const hid = [];
  try {
    for ( const el of document.querySelectorAll(QUIET_SEL) ) {
      if ( !el?.isConnected || hid.some((h) => h.el === el || h.el.contains?.(el)) ) continue;
      if ( document.activeElement && el.contains?.(document.activeElement) ) continue;
      const r = el.getBoundingClientRect?.();
      if ( !(r?.width > 0 && r?.height > 0) || getComputedStyle(el).visibility === "hidden" ) continue;
      hid.push({ el, was: el.style.visibility, prio: el.style.getPropertyPriority?.("visibility") ?? "", r });
      el.style.setProperty("visibility", "hidden", "important");
    }
    // (a log whose place would answer "the map" once it is hidden is put back at once: hiding it must not change an answer)
    const view = canvas?.app?.view;
    for ( let i = hid.length - 1; i >= 0; i-- ) {
      const { r } = hid[i], cx = Math.min(Math.max(r.left + r.width / 2, 0), vw() - 1), cy = Math.min(Math.max(r.top + Math.min(r.height / 2, 200), 0), vh() - 1);
      const e = document.elementFromPoint(cx, cy);
      if ( !e || e === view ) { const h = hid.splice(i, 1)[0]; h.el.style.setProperty("visibility", h.was, h.prio); }
    }
    quietHits.last = hid.length;
    return fn();
  } finally {
    for ( const h of hid ) { if ( h.was ) h.el.style.setProperty("visibility", h.was, h.prio); else h.el.style.removeProperty("visibility"); }
  }
}
/** The largest stretch of the window with nothing over the map's canvas, found by looking: { x, y, w, h } (to 40 px). null: cannot look. */
function measureFree() {
  const g = freeGrid();
  if ( !g ) return null;
  quietly((skipped) => lookAll(g, skipped));
  return freeRect(g);
}
/**
 * pfb (PERF5-2): one synchronous look at every cell, with as few hit tests as it takes. A hit test costs as much as the page has
 * positioned and transformed boxes ABOVE the map (every one is walked, wherever the point is: on a player's page in a fight ~70 us,
 * the party cards and the dock alone ~40 of it), and most cells are the map itself, where nothing stops the walk early - so the
 * ~880 cells of a 1600x900 window took 60-85 ms, twice when a pick starts. Now: the boxes of the page are read first (coverCells,
 * a few ms) and only the cells a box lies over are hit-tested, plus every cell around one found covered, outward for as long as
 * covered cells are found (View.floodFree: a decoration or a line of text that reaches beyond its box is followed). A cell no box
 * comes near is the map - what a hit test there would answer; a cell found covered by a solid box answers for that box's other cells
 * (solidBox). The answers are the ones the look by hit tests alone gives (checked live: GM and player, 1366x768 / 1600x900 / 1920x1080,
 * sidebar open and folded, a sheet open, chat popped out - 24 of 24 the same grid, banner and chips). Known limit: something hit at a
 * cell centre that lies in no element's box and is not joined to one through covered cell centres (a pseudo-element placed far from
 * its element) is not seen. `quietHits.coverOff = true` looks at every cell as before; `quietHits.solidOff = true` without solid boxes.
 * quietHits.look: { cells, looked, hits, cover, free (the cells: 1 the map), coverMs, ms } of the last synchronous look.
 */
function lookAll(g, skipped) {
  const t0 = globalThis.performance?.now?.() ?? Date.now();
  let cover = null;
  if ( !quietHits.coverOff ) { try { cover = coverCells(g, skipped); } catch ( err ) { cover = null; console.warn(`${MODULE_ID} | zones: cover`, err); } }
  const t1 = globalThis.performance?.now?.() ?? Date.now();
  let looked = g.free.length, hits = g.free.length;
  if ( cover ) {
    // (a cell found covered by a solid box: every other cell of that box is covered too - not hit-tested again; never where the
    // pick's own banner or chips lie, which answer "the map")
    const known = new Int8Array(g.free.length).fill(-1), boxes = new Map(), clips = new Map(), mine = oursCells(g);
    hits = 0;
    looked = View.floodFree(g.free, cover, g.cols, g.rows, (i) => {
      if ( known[i] >= 0 ) return known[i];
      hits++;
      const e = cellAt(g, i);
      if ( e === g.view || ours(e) ) return 1;
      if ( quietHits.solidOff || !e ) return 0;
      let s = boxes.get(e);
      if ( s === undefined ) { try { s = solidBox(e, clips); } catch { s = null; } boxes.set(e, s); }
      if ( s ) {
        const c0 = Math.max(0, Math.ceil(s.left / CELL - 0.5)), c1 = Math.min(g.cols - 1, Math.floor(s.right / CELL - 0.5));
        const r0 = Math.max(0, Math.ceil(s.top / CELL - 0.5)), r1 = Math.min(g.rows - 1, Math.floor(s.bottom / CELL - 0.5));
        for ( let r = r0; r <= r1; r++ ) for ( let c = c0; c <= c1; c++ ) { const j = r * g.cols + c, x = (c + 0.5) * CELL, y = (r + 0.5) * CELL;
          if ( !mine[j] && x > s.left && x < s.right && y > s.top && y < s.bottom ) known[j] = 0; }
      }
      return 0;
    });
  }
  else for ( let i = 0; i < g.free.length; i++ ) g.free[i] = freeCell(g, i);
  quietHits.look = { cells: g.free.length, looked, hits, cover: !!cover, free: g.free, coverMs: +(t1 - t0).toFixed(2), ms:+((globalThis.performance?.now?.() ?? Date.now()) - t0).toFixed(2) };
}
/** The element a click at the centre of cell `i` reaches. */
const cellAt = (g, i) => document.elementFromPoint(((i % g.cols) + 0.5) * CELL, (Math.floor(i / g.cols) + 0.5) * CELL);
/** The cells the pick's own banner and chips lie over (with a margin): they answer "the map", nothing is inferred there. */
function oursCells(g) {
  const out = new Uint8Array(g.free.length);
  for ( const e of document.querySelectorAll?.(".mm-z-pickway, .mm-z-pick") ?? [] ) View.markCells(out, g.cols, g.rows, CELL, e.getBoundingClientRect(), CELL);
  return out;
}
/**
 * pfb: the part of the window where an element that a hit test just reached answers every hit test (or something above it does) - so
 * no cell there is the map: { left, top, right, bottom }, or null when that cannot be told for sure. A hit test reached its box (or
 * its words or an in-flow pseudo-element, painted with the box), so that box lies above the map, at every point (the order of
 * painting is one for the whole page). Only an HTML box that takes hit tests all over: one rectangle (not a run of text across lines,
 * a table part), not turned or skewed (itself and every ancestor: translated only), no clip-path, mask or clip, no positioned or
 * transformed pseudo-element (that one could have been what was hit), no shadow root; less its rounded corners; cut to every ancestor
 * that clips (its padding box, less its rounded corners). Smaller than the truth is always safe: those cells are hit-tested.
 */
const MATRIX = /^matrix\(\s*([-\d.e]+),\s*([-\d.e]+),\s*([-\d.e]+),\s*([-\d.e]+),/;
function flat(cs) {
  if ( (cs.rotate && cs.rotate !== "none") || (cs.scale && cs.scale !== "none") || (cs.perspective && cs.perspective !== "none") ) return false;
  if ( cs.transform === "none" || !cs.transform ) return true;
  const m = MATRIX.exec(cs.transform);
  return !!m && Number(m[1]) === 1 && Number(m[2]) === 0 && Number(m[3]) === 0 && Number(m[4]) === 1;
}
const unclipped = (cs) => (cs.clipPath ?? "none") === "none" && (cs.maskImage ?? "none") === "none" && (cs.webkitMaskImage ?? "none") === "none" && (cs.clip ?? "auto") === "auto";
function radiusOf(cs, w, h) {
  let r = 0;
  for ( const k of ["borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius"] ) {
    const v = String(cs[k] ?? "0");
    if ( v.includes("%") ) return Math.max(w, h);
    for ( const p of v.split(/\s+/) ) r = Math.max(r, parseFloat(p) || 0);
  }
  return r;
}
function clipOf(a, clips) {
  if ( clips.has(a) ) return clips.get(a);
  const cs = getComputedStyle(a);
  let k = { ok: flat(cs) && unclipped(cs), box: null };
  if ( k.ok && (cs.overflowX !== "visible" || cs.overflowY !== "visible" || /paint|strict|content/.test(cs.contain ?? "") || (cs.contentVisibility ?? "visible") !== "visible") ) {
    // (client sizes are in the element's own px: scaled to the window's by its box - a zoomed interface)
    const r = a.getBoundingClientRect(), sx = a.offsetWidth > 0 ? r.width / a.offsetWidth : 1, sy = a.offsetHeight > 0 ? r.height / a.offsetHeight : 1;
    const x0 = r.left + a.clientLeft * sx, y0 = r.top + a.clientTop * sy, rad = radiusOf(cs, r.width, r.height) * Math.max(sx, sy, 1);
    k.box = a.offsetWidth > 0 || a.offsetHeight > 0 ? { left: x0 + rad, top: y0 + rad, right: x0 + a.clientWidth * sx - rad, bottom: y0 + a.clientHeight * sy - rad } : { left: 0, top: 0, right: 0, bottom: 0 };
  }
  clips.set(a, k);
  return k;
}
function solidBox(e, clips) {
  const HE = globalThis.HTMLElement;
  if ( typeof HE !== "function" || !(e instanceof HE) || e.shadowRoot || e.getRootNode?.() !== document || /^(img|area|map)$/i.test(e.tagName) ) return null;
  const cs = getComputedStyle(e);
  if ( cs.pointerEvents === "none" || cs.visibility !== "visible" || cs.display === "inline" || /contents|table|ruby/.test(cs.display) || !flat(cs) || !unclipped(cs) ) return null;
  for ( const p of ["::before", "::after"] ) {
    const s = getComputedStyle(e, p);
    if ( s.content !== "none" && s.content !== "normal" && s.display !== "none" && (s.position !== "static" || !flat(s)) ) return null;
  }
  if ( e.getClientRects().length !== 1 ) return null;
  const r = e.getBoundingClientRect(), rad = radiusOf(cs, r.width, r.height) * Math.max(e.offsetWidth > 0 ? r.width / e.offsetWidth : 1, e.offsetHeight > 0 ? r.height / e.offsetHeight : 1, 1);
  let x0 = r.left + rad, y0 = r.top + rad, x1 = r.right - rad, y1 = r.bottom - rad;
  for ( let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement ) {
    const k = clipOf(a, clips);
    if ( !k.ok ) return null;
    if ( k.box ) { x0 = Math.max(x0, k.box.left); y0 = Math.max(y0, k.box.top); x1 = Math.min(x1, k.box.right); y1 = Math.min(y1, k.box.bottom); }
  }
  return x1 - x0 > 1 && y1 - y0 > 1 ? { left: x0, top: y0, right: x1, bottom: y1 } : null;
}
/** What may answer a hit test instead of the map, as the cells it lies over (null: cannot tell - every cell is looked at). */
const COVER = { margin: 2, big: 0.03, max: 30000 };
function coverCells(g, skipped) {
  const doc = globalThis.document, El = globalThis.Element;
  if ( typeof El !== "function" || !(doc?.body instanceof El) || typeof doc.elementsFromPoint !== "function" || typeof getComputedStyle !== "function" ) return null;
  const { W, H, cols, rows, view } = g, cover = new Uint8Array(cols * rows), big = W * H * COVER.big;
  const inW = (r) => Math.max(0, Math.min(W, r.right) - Math.max(0, r.left)) * Math.max(0, Math.min(H, r.bottom) - Math.max(0, r.top));
  const mid = (r) => [Math.min(Math.max((Math.max(0, r.left) + Math.min(W, r.right)) / 2, 0), W - 1), Math.min(Math.max((Math.max(0, r.top) + Math.min(H, r.bottom)) / 2, 0), H - 1)];
  // the map takes the hit wherever nothing lies over it: it fills the window, takes hit tests, and the page itself is under it
  const vr = view.getBoundingClientRect(), vcs = getComputedStyle(view);
  if ( vcs.pointerEvents === "none" || vcs.visibility !== "visible" ) return null;
  const order = doc.elementsFromPoint(...mid(vr)), iv = order.indexOf(view);
  if ( iv < 0 || order.slice(0, iv).some((e) => e === doc.body || e === doc.documentElement) ) return null;
  for ( let i = 0; i < cover.length; i++ ) {
    const x = ((i % cols) + 0.5) * CELL, y = (Math.floor(i / cols) + 0.5) * CELL;
    if ( !(x >= vr.left && x < vr.right && y >= vr.top && y < vr.bottom) ) cover[i] = 1;
  }
  // a pseudo-element that is drawn (content) and takes hit tests (its own pointer-events, visibility)
  const pseudoHits = (e) => ["::before", "::after"].some((p) => { const s = getComputedStyle(e, p); return s.content !== "none" && s.content !== "normal" && s.display !== "none" && s.pointerEvents !== "none" && s.visibility === "visible"; });
  // a large box of its own (a panel, a layer over the whole window) counts only when it can answer a hit test above the map: the
  // order of the boxes at a point of it says (one per such box; the order of painting is the same at every point)
  const ownCounts = (e, r) => {
    const cs = getComputedStyle(e);
    if ( (cs.pointerEvents === "none" || cs.visibility !== "visible") && !pseudoHits(e) ) return false;
    const at = doc.elementsFromPoint(...mid(r)), ie = at.indexOf(e), i = at.indexOf(view);
    return !(i >= 0 && ie > i);
  };
  let left = COVER.max;
  const walk = (parent) => {
    for ( const e of parent.children ?? [] ) {
      if ( e === view || skipped?.has?.(e) ) continue;
      if ( --left < 0 ) return false;
      const r = e.getBoundingClientRect();
      if ( !(r.width > 0 && r.height > 0) ) { if ( getComputedStyle(e).display === "none" ) continue; }
      else if ( inW(r) <= big || ownCounts(e, r) ) View.markCells(cover, cols, rows, CELL, r, COVER.margin);
      if ( !walk(e) ) return false;
      if ( e.shadowRoot && !walk(e.shadowRoot) ) return false;
    }
    return true;
  };
  return walk(doc.body) ? cover : null;
}
/** The cells looked at: one per CELL px of the window (null: cannot look). */
function freeGrid() {
  if ( !hasDom() || !canvas?.app?.view ) return null;
  const W = vw(), H = vh(), cols = Math.floor(W / CELL), rows = Math.floor(H / CELL);
  if ( cols < 2 || rows < 2 ) return null;
  return { view: canvas.app.view, W, H, cols, rows, free: new Uint8Array(cols * rows) };
}
/** Whether the map is what a click at the centre of cell `i` reaches (1) or something lies over it (0). */
function freeCell(g, i) {
  const e = document.elementFromPoint(((i % g.cols) + 0.5) * CELL, (Math.floor(i / g.cols) + 0.5) * CELL);
  return e === g.view || ours(e) ? 1 : 0;
}
function freeRect(g) {
  const { W, H, cols, rows } = g, R = View.largestRect(g.free, cols, rows);
  if ( !R ) return null;
  const x = R.c0 * CELL, y = R.r0 * CELL;
  return { x, y, w: (R.c1 === cols - 1 ? W : (R.c1 + 1) * CELL) - x, h: (R.r1 === rows - 1 ? H : (R.r1 + 1) * CELL) - y };
}
/**
 * perf3: the same look as measureFree, spread over frames - at most FREE_SLICE_MS of hit tests per frame. A hit test costs about
 * 0.5 ms on a page with a long chat log (every positioned element of every card is walked), so the ~880 cells of a 1600x900
 * window at once held the page for 400-700 ms; this one is for the look now and then while a pick runs, where nothing waits on
 * the answer. done(rect | null) as measureFree would answer for a window that did not change meanwhile; done(undefined): the window
 * changed size while looking (that lays the pick out anyway). Returns a function that stops it (done is then never called).
 */
// uxd (U139): the slice is a share of the page's own frame time - 4 ms on a page that draws 60 frames a second or more, up to 10 ms on
// one that draws 30 (where a fixed 4 ms made the look take 110 frames, 3.6-5.2 s) - so the look takes about as many frames everywhere
const FREE_SLICE_MS = 4, FREE_SLICE_MAX = 10, FREE_SLICE_SHARE = 0.25;
export const freeSlice = (frameMs) => Math.min(FREE_SLICE_MAX, Math.max(FREE_SLICE_MS, (Number(frameMs) || 0) * FREE_SLICE_SHARE));
function measureFreeSoon(done) {
  const g = freeGrid();
  if ( !g ) { queueMicrotask(() => done(null)); return () => {}; }
  let i = 0, stop = false, h = null, last = 0;
  const now = () => globalThis.performance?.now?.() ?? Date.now();
  const later = (fn) => (globalThis.document?.visibilityState === "hidden" || typeof requestAnimationFrame !== "function" ? { t: setTimeout(fn, 0) } : { r: requestAnimationFrame(fn) });
  const step = () => {
    h = null;
    if ( stop ) return;
    if ( vw() !== g.W || vh() !== g.H ) { stop = true; done(undefined); return; }
    const t0 = now(), budget = freeSlice(last ? t0 - last : 0);
    last = t0;
    quietly(() => { while ( i < g.free.length ) { g.free[i] = freeCell(g, i); i++; if ( now() - t0 >= budget ) break; } });
    if ( i < g.free.length ) { h = later(step); return; }
    stop = true;
    done(freeRect(g));
  };
  h = later(step);
  return () => { stop = true; if ( h?.t ) clearTimeout(h.t); if ( h?.r && typeof cancelAnimationFrame === "function" ) cancelAnimationFrame(h.r); h = null; };
}
const sameFree = (f, o) => !(!f !== !o || (f && (f.x !== o.x || f.y !== o.y || f.w !== o.w || f.h !== o.h)));
/** The free stretch: the declared insets, narrowed by what was found by looking. */
const safeNow = (extra = null, free = null) => View.safeRect(vw(), vh(), uiInsets(extra), free);
/**
 * The part of the window the map can be seen and clicked in: { x, y, width, height } in client px - the window less the declared
 * insets (uiInset; `inset`: one more for this call), narrowed to the largest stretch nothing lies over (`measure: false`: the
 * declared insets only). null: no window to measure.
 */
export function safeArea({ inset = null, measure = true } = {}) {
  if ( !Number.isFinite(vw()) || !Number.isFinite(vh()) ) return null;
  const r = safeNow(inset, measure ? measureFree() : null);
  return { x: r.x, y: r.y, width: r.w, height: r.h };
}

const toClient = (pt) => canvas.clientCoordinatesFromCanvas(pt);
/** A zone's box in scene px (kept with the zone). */
const BOXES = new WeakMap();
function boxOf(z) {
  let b = BOXES.get(z);
  if ( b ) return b;
  b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for ( const part of z.parts ) for ( let i = 0, r = part[0]; i < r.length; i += 2 ) { b.x0 = Math.min(b.x0, r[i]); b.x1 = Math.max(b.x1, r[i]); b.y0 = Math.min(b.y0, r[i + 1]); b.y1 = Math.max(b.y1, r[i + 1]); }
  BOXES.set(z, b);
  return b;
}
/** Whether a click can reach a zone as the screen is now: some point of it is in the window with nothing over the map there. */
function reachable(z) {
  const view = canvas.app.view, W = vw(), H = vh();
  const hit = (c) => c.x >= 0 && c.y >= 0 && c.x < W && c.y < H && document.elementFromPoint(c.x, c.y) === view;
  if ( hit(toClient(z.label)) ) return true;
  const b = boxOf(z), p = toClient({ x: b.x0, y: b.y0 }), q = toClient({ x: b.x1, y: b.y1 });
  const x0 = Math.max(0, p.x), y0 = Math.max(0, p.y), x1 = Math.min(W, q.x), y1 = Math.min(H, q.y);
  if ( !(x1 - x0 > 4 && y1 - y0 > 4) ) return false;
  const N = 6;
  for ( let j = 0; j < N; j++ ) for ( let i = 0; i < N; i++ ) {
    const c = { x: x0 + ((i + 0.5) * (x1 - x0)) / N, y: y0 + ((j + 0.5) * (y1 - y0)) / N };
    const s = canvas.canvasCoordinatesFromClient(c);
    if ( Zones.zonesApi.zoneAt(s.x, s.y) === z.id && hit(c) ) return true;
  }
  return false;
}

/** Move the view so that what is on the screen shifts by (dx, dy) client px, scaled by k around the client point `about`. */
async function shiftView(dx, dy, k = 1, about = null, animate = true) {
  const st = canvas.stage, s = st.scale.x, vc = { x: st.position?.x ?? vw() / 2, y: st.position?.y ?? vh() / 2 };
  const c = about ?? vc, s2 = s * k;
  // the scene point under `about` stays under it (scaling), then everything shifts
  const wx = st.pivot.x + (c.x - vc.x) / s, wy = st.pivot.y + (c.y - vc.y) / s;
  const to = { x: wx - (c.x + dx - vc.x) / s2, y: wy - (c.y + dy - vc.y) / s2, scale: s2 };
  if ( animate && typeof canvas.animatePan === "function" && (await Zones.drawsFrames()) ) { try { await canvas.animatePan({ ...to, duration: 320 }); return; } catch {} }
  canvas.pan(to);
}

/**
 * Bring zones into the free part of the screen (the declared insets and what lies over the map counted): the view slides - and
 * with `fit`, zooms out when they do not fit as it is - by the least that puts their label points there. One place or a list
 * (anything that names a place). opts: { inset (one more inset for this call), margin (px kept to the edge of the free stretch;
 * default a fifth of it, 140 at most), fit = false, animate = true }. Several zones that do not fit without `fit`: the first is
 * brought in. Resolves with { ok: true, moved } or { ok: false, reason: "noZones" | "noScene" }.
 */
export async function reveal(where, { inset = null, margin = null, fit = false, animate = true } = {}) {
  const Z = Zones.zones();
  if ( !Z || !canvas?.ready || !hasDom() ) return { ok: false, reason: "noScene" };
  const pts = [];
  for ( const w of Array.isArray(where) ? where : [where] ) {
    const p = Zones.placeOf(w && typeof w === "object" && typeof w.spot === "string" && !("level" in w) ? w.spot : w), z = p && p.id >= 0 ? Z.zones[p.id] : null;
    if ( z ) pts.push(toClient(z.label));
  }
  if ( !pts.length ) return { ok: false, reason: "noZones" };
  const safe = safeNow(inset, PICK?.way?.free ?? measureFree());
  const m = Number.isFinite(margin) && margin >= 0 ? margin : Math.min(140, Math.min(safe.w, safe.h) / 5);
  let box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for ( const p of pts ) box = { x0: Math.min(box.x0, p.x), y0: Math.min(box.y0, p.y), x1: Math.max(box.x1, p.x), y1: Math.max(box.y1, p.y) };
  let f = View.fitBox(box, safe, m);
  if ( f.k < 1 && !fit ) f = { ...View.nudge(pts[0], safe, m), k: 1 };
  const moved = Math.abs(f.dx) > 0.5 || Math.abs(f.dy) > 0.5 || f.k < 1;
  if ( moved ) await shiftView(f.dx, f.dy, f.k, { x: safe.x + safe.w / 2, y: safe.y + safe.h / 2 }, animate);
  return { ok: true, moved };
}

/* ---------------------------------------------------------------- highlights */

/**
 * Show a set of zones and borders (highlight.mjs has the shape):
 *   highlight({ id?, zones: [key | spot | { zone, color, style, label, tip }], borders: [key | [a, b] | { border, color, style, label, tip }],
 *               color, style, borderColor, borderStyle, users, order })
 * `users`: absent - this client only; "all"; "gm"; a user id or a list of them (a GM's call; a player's highlight stays on the
 * player's own client). The same `id` again replaces what it showed, for everyone it was shown to. Returns the id, or null when
 * the spec names nothing.
 */
export function highlight(spec) {
  const h = HL.cleanHighlight(spec, me());
  // (the same id with nothing left to show replaces the set too: what stood under it goes, here and where it was sent)
  if ( !h ) { const id = HL.idOf(spec); if ( id != null ) clearHighlights(id); return null; }
  if ( h.users && !game.user?.isGM ) h.users = null;
  // (the page load is part of a made-up id: the same user's second tab counts from 1 too, and its sets must not take this one's place)
  h.id ??= `${me() ?? "x"}.${HL.BOOT}.${++autoId}`;
  const aud = HL.audience(h.users, me(), gmIds());
  // the users it was shown to before and is not meant for now lose it
  const old = SENT.get(h.id);
  if ( old ) {
    const still = aud.remote === "all" ? null : new Set(aud.remote ?? []);
    const gone = old.remote === "all" ? (aud.remote === "all" ? [] : "all") : old.remote.filter((u) => still && !still.has(u));
    if ( gone === "all" ) emit({ op: "hl", del: [h.id] });
    else if ( gone.length ) emit({ op: "hl", del: [h.id] }, gone);
  }
  if ( aud.remote ) { SENT.set(h.id, { h, remote: aud.remote }); emit({ op: "hl", set: [wire(h)] }, aud.remote === "all" ? null : aud.remote); }
  else SENT.delete(h.id);
  if ( aud.local ) STORE.set(h, null); else STORE.remove({ id: h.id });
  redraw();
  return h.id;
}

/**
 * Take highlights away: clearHighlights(id), clearHighlights({ id }), clearHighlights({ prefix }) (every id that starts with it),
 * clearHighlights() (everything this client made), clearHighlights({ all: true }) (also what others showed here - on this client
 * only). What this client sent to other users goes from their screens too. Returns how many went from this client's screen.
 * Anything else (null, a number, { id: null }) names no set: nothing goes, 0.
 */
export function clearHighlights(o = {}) {
  const f = HL.clearFilter(o);
  if ( !f ) return 0;                                                   // what names no set (null, an id of nothing) takes nothing away
  const match = (id) => (f.id == null || id === f.id) && (f.prefix == null || id.startsWith(f.prefix));
  for ( const [id, s] of [...SENT] ) {
    if ( !match(id) ) continue;
    emit({ op: "hl", del: [id] }, s.remote === "all" ? null : s.remote);
    SENT.delete(id);
  }
  const gone = STORE.remove({ id: f.id ?? null, prefix: f.prefix ?? null, ...(f.all || f.id != null || f.prefix != null ? {} : { from: null }) });
  if ( gone.length ) redraw();
  return gone.length;
}

/** The highlights on this client's screen: [{ id, zones, borders, order, from (null: made here, else the user id of the GM who sent it) }]. */
export const highlights = () => STORE.list().map((h) => ({ id: h.id, zones: h.zones.map((e) => ({ ...e })), borders: h.borders.map((e) => ({ ...e })), order: h.order, from: h.from }));

/**
 * The zones a mover can reach, highlighted with their distance (api.reach counted for the profile): within one movement action
 * in the "move" colour, only with the stress option in the "stress" colour, its own zone outlined; farther zones are left out
 * unless `beyond: true` (grey, dashed). opts: { id = "reach", users, max, beyond, labels = true, order }. Returns the id (null:
 * nowhere to go).
 */
export function showReach(where, profile = {}, { id = "reach", users = null, max = Infinity, beyond = false, labels = true, order = 0 } = {}) {
  const rows = Zones.reach(where, profile, { max });
  const zones = [];
  for ( const r of rows ) {
    const w = r.cost?.within ?? (r.d === 0 ? "free" : "plain");
    if ( w === "no" && !beyond ) continue;
    zones.push({ zone: r.zone, color: w === "free" ? "here" : w === "plain" ? "move" : w === "stress" ? "stress" : "blocked", style: w === "free" ? "outline" : w === "no" ? "dashed" : "fill", label: labels && r.d > 0 ? String(r.d) : null });
  }
  return zones.length ? highlight({ id, zones, users, order }) : null;
}

/* ---------------------------------------------------------------- picking a zone */

/** Put a tip beside the pointer (client px), on the other side of it where it would leave the window. */
export function placeTip(el, at) {
  const r = el.getBoundingClientRect?.() ?? null, w = r?.width || 0, h = r?.height || 0, vw = Number(globalThis.innerWidth) || 1e9, vh = Number(globalThis.innerHeight) || 1e9;
  let x = at.x + 16, y = at.y + 18;
  if ( x + w > vw - 6 ) x = at.x - 12 - w;
  if ( y + h > vh - 6 ) y = at.y - 12 - h;
  el.style.left = `${Math.max(6, x)}px`; el.style.top = `${Math.max(6, y)}px`;
}

/**
 * Let a user pick a zone by clicking it. Resolves - never rejects - with
 *   { ok: true, zone (key), id, spot, place, x, y }                       the place picked and the scene point of the click
 *   { ok: false, reason: "cancelled" | "replaced" | "noZones" | "sceneChanged" | "timeout" | "userGone" | "notGM" | "noScene" }
 * opts: { zones: [key | spot | { zone | spot, label, tip, color }] (absent: any zone), title, hint, color, timeout (ms),
 *         user (a user or user id: ask that user - a GM's call; absent: this client's user),
 *         inset ({ top, right, bottom, left } px: covered edges of the window, on top of what uiInset declared),
 *         reveal (true: zones on offer no click can reach are counted at the edge they lie beyond and brought in on a click there,
 *                 and when none is in reach at the start the nearest comes into view; "fit": at the start the view moves so that all
 *                 of them are in reach; false: the view is left alone), edgePan (false: resting the pointer at such an edge does not slide the map) }
 * A spot string in `zones` ("z3:elevated", "z3:f2") is the place the answer carries; a bare key answers with the zone's ground
 * level. The zones on offer are shown in their colour with their label (a highlight already on a zone stays, unless the entry
 * brings a label of its own); the others are dimmed. A click on a zone on offer picks it; Escape, a right-click or the Cancel
 * button gives it up; a new pick replaces a running one. Right-drag still pans, the wheel still zooms.
 */
export function pick(opts = {}) {
  const user = opts?.user?.id ?? opts?.user ?? null;
  if ( user && user !== me() ) return askUser(user, opts);
  const P = HL.cleanPick(opts);
  if ( !P ) return Promise.resolve({ ok: false, reason: "noZones" });
  // (board.mjs: what a move or an area pick adds under the pointer - this client's own picks only)
  if ( opts?._ext && typeof opts._ext === "object" ) P.ext = opts._ext;
  return pickHere(P);
}
export const picking = () => !!PICK;
/** Give up the pick running on this client (`user`: the pick a GM asked of that user). True when there was one. */
export function cancelPick({ user = null } = {}) {
  const u = user?.id ?? user;
  if ( u && u !== me() ) {
    let any = false;
    for ( const [rid, a] of ASKED ) if ( a.user === u ) { any = true; emit({ op: "pickCancel", rid }, [u]); }
    return any;
  }
  if ( !PICK ) return false;
  endPick({ ok: false, reason: "cancelled" });
  return true;
}

/** The zones a pick offers, by their id now: id -> entry. */
function allowedOf(P) {
  const allowed = new Map();
  if ( P.zones ) for ( const e of P.zones ) { const id = idOf(e.zone); if ( id >= 0 ) allowed.set(id, e); }
  else for ( const z of Zones.zones()?.zones ?? [] ) { const key = Zones.zonesApi.keyOf(z.id); allowed.set(z.id, { zone: key, spot: key, label: null, tip: null, color: P.color }); }
  return allowed;
}

function pickHere(P) {
  if ( PICK ) endPick({ ok: false, reason: "replaced" });
  const Z = Zones.zones();
  if ( !Z || !canvas?.ready ) return Promise.resolve({ ok: false, reason: "noZones" });
  const allowed = allowedOf(P);
  if ( !allowed.size ) return Promise.resolve({ ok: false, reason: "noZones" });
  return new Promise((resolve) => {
    PICK = { P, allowed, resolve, seq: ++pickSeq, offs: [], hover: -1, down: null, rdown: null, raf: 0, at: null, banner: null, tip: null, rid: null, from: null, slid: -Infinity, wheel: -Infinity,
      // fxl2 (U211): where the user last aimed - the scene point under the pointer at its last own move (or at a refused press), and when
      aimW: null, aimT: -Infinity, aimWait: -Infinity,
      // the way to zones no click can reach: the free stretch found by looking, the zones hidden per side, their chips, the slide
      way: { free: null, safe: null, hidden: [], chips: new Map(), timer: 0, due: 0, push: null, first: true } };
    startPick();
    redraw();
    // (board.mjs: the pick runs - only now is anything said about it to others)
    try { P.ext?.start?.(); } catch ( err ) { console.warn(`${MODULE_ID} | zones: pick`, err); }
  });
}
/** End the pick running on this client when `test(ext)` says so (board.mjs: the mover of a move pick was deleted). True when it ended. */
export function endPickIf(test, result) {
  if ( !PICK ) return false;
  let hit = false;
  try { hit = !!test(PICK.P.ext ?? null); } catch { hit = false; }
  if ( hit ) endPick(result);
  return hit;
}

function endPick(result) {
  const p = PICK;
  if ( !p ) return;
  PICK = null;
  for ( const off of p.offs ) { try { off(); } catch {} }
  cancelAnimationFrame(p.raf);
  clearTimeout(p.way.timer); if ( p.way.push ) cancelAnimationFrame(p.way.push.raf); p.way.push = null;
  for ( const c of p.way.chips.values() ) c.remove();
  p.way.chips.clear();
  p.banner?.remove(); p.tip?.remove();
  document.body.classList.remove("mm-z-picking", "mm-z-pick-ok", "mm-z-pick-no");
  sayPicking(false);
  layer?.setHover(-1);
  try { result = p.P.ext?.end?.(result) ?? result; } catch ( err ) { console.warn(`${MODULE_ID} | zones: pick`, err); }
  redraw();
  p.resolve(result);
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const GAP = 8;
/** The interface part an element belongs to, as a box: the piece that sits directly on the page (a bar, a panel), else the element itself. */
function partBox(e) {
  let w = e;
  while ( w.parentElement && w.parentElement !== document.body && w.parentElement.id !== "interface" ) w = w.parentElement;
  const r = w.getBoundingClientRect();
  return r.height > vh() * 0.45 ? e.getBoundingClientRect() : r;
}
/** Does this element draw anything of its own (a fill, an image, a border, a picture, words)? */
function painted(e, cs) {
  if ( /^(img|svg|canvas|video)$/i.test(e.tagName ?? "") ) return true;
  const bg = cs.backgroundColor ?? "";
  if ( bg && bg !== "transparent" && !/,\s*0\)$/.test(bg) ) return true;
  if ( (cs.backgroundImage ?? "none") !== "none" ) return true;
  if ( parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0 ) return true;
  for ( const n of e.childNodes ?? [] ) if ( n.nodeType === 3 && n.nodeValue.trim() ) return true;
  return false;
}
/**
 * The boxes of what is drawn inside a stretch of the window but lets clicks through (pointer-events: none: a tracker bar on a
 * player's screen) - a look by points cannot find those. Whole-window overlays (weather, tints) are left out.
 */
function unseenBoxes(x0, y0, x1, y1, skip) {
  const out = [];
  if ( typeof getComputedStyle !== "function" || !document.body?.children ) return out;
  const view = canvas.app.view, tall = vh() * 0.45;
  let left = 3000;
  const walk = (e) => {
    for ( const c of e.children ?? [] ) {
      if ( --left < 0 ) return;
      if ( c === view || skip(c) ) continue;
      const cs = getComputedStyle(c);
      if ( cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0 ) continue;
      const r = c.getBoundingClientRect();
      const hit = r.width > 0 && r.height > 0 && r.right > x0 && r.left < x1 && r.bottom > y0 && r.top < y1;
      if ( hit && cs.pointerEvents === "none" && r.height < tall && painted(c, cs) ) out.push({ top: r.top, bottom: r.bottom });
      if ( hit || !(r.width > 0 && r.height > 0) ) walk(c);          // a part without a size of its own may still hold placed pieces
    }
  };
  walk(document.body);
  return out;
}
/**
 * Put the banner where nothing else is. uxd (U160, U140): at the BOTTOM of the window, centred on the free stretch, just above the
 * declared bottom bar (a dock and the panel armed on it) - where the eye and the hand are when a pick starts (the button that armed
 * it), one place for one action - and above whatever else lies in its column there (found by looking, as before: the armed panel
 * over the dock, a strip that lets clicks through; not the places a panel keeps for itself while empty). It stays in the lower half
 * (no room there: it stays where it was). It lets clicks through to the
 * map (only its Cancel button takes them) and fades while the pointer is under it: a zone under it is seen and picked.
 */
function placeBanner(p) {
  const el = p.banner;
  if ( !el || !hasDom() || typeof document.elementsFromPoint !== "function" || typeof el.getBoundingClientRect !== "function" ) return;
  const r = el.getBoundingClientRect(), w = r.width, h = r.height, view = canvas.app.view;
  if ( !(w > 0 && h > 0) ) return;
  const s = safeNow(p.P.inset, p.way.free), cx = s.w >= w + 2 * GAP ? s.x + s.w / 2 : vw() / 2;
  const x0 = Math.min(Math.max(cx - w / 2, GAP), Math.max(GAP, vw() - w - GAP));
  const start = vh() - uiInsets(p.P.inset).bottom - GAP - h, minY = vh() * 0.5;
  const skip = (e) => e === el || ours(e) || e.classList?.contains("mm-z-tip");
  const unseen = unseenBoxes(x0, minY - GAP, x0 + w, start + h + GAP, skip);
  let y = start;
  quietly(() => {
    for ( let n = 0; n < 8; n++ ) {
      const boxes = [...unseen];
      for ( let j = 0; j < 3; j++ ) for ( let i = 0; i < 7; i++ ) {
        const px = x0 + 2 + ((w - 4) * i) / 6, py = y - GAP + 1 + ((h + 2 * GAP - 2) * j) / 2;      // the gap around it is looked at too
        for ( const e of document.elementsFromPoint(px, py) ) {
          if ( e === view || e === document.body || e === document.documentElement ) break;
          if ( el.contains(e) || skip(e) ) continue;
          const b = partBox(e); boxes.push({ top: b.top, bottom: b.bottom });
          break;
        }
      }
      const next = View.clearYUp(y, h, boxes, GAP, minY);
      if ( next === y ) break;
      y = next;
    }
  });
  el.style.left = `${Math.round(x0 + w / 2)}px`; el.style.top = `${Math.round(y)}px`;
  p.bannerBox = { x0, y0: y, x1: x0 + w, y1: y + h };
}

const CHEVRON = { top: "fa-chevron-up", bottom: "fa-chevron-down", left: "fa-chevron-left", right: "fa-chevron-right" };
/** Count the zones on offer no click can reach, per side of the free stretch, and show a chip at each such side. */
function updateWay(p) {
  const w = p.way;
  clearTimeout(w.timer); w.timer = 0;
  if ( PICK !== p || !hasDom() ) return;
  const Z = Zones.zones();
  w.safe = safeNow(p.P.inset, w.free);
  w.hidden = [];
  // (any zone may be picked: there is always one in reach - nothing to lead to)
  if ( Z && p.P.zones && p.P.reveal !== false ) quietly(() => { for ( const id of p.allowed.keys() ) {
    const z = Z.zones[id];
    if ( !z || reachable(z) ) continue;
    // (its side: the edge of the free stretch its label lies beyond - under a window inside the stretch: the edge it is nearest to)
    const at = toClient(z.label);
    w.hidden.push({ id, at, side: View.sideOf(at, w.safe, true) });
  } });
  const count = { top: 0, right: 0, bottom: 0, left: 0 };
  for ( const hd of w.hidden ) count[hd.side]++;
  const s = w.safe, br = p.banner?.getBoundingClientRect?.() ?? null;
  for ( const side of View.SIDES ) {
    let chip = w.chips.get(side);
    if ( !count[side] ) { if ( chip ) { chip.remove(); w.chips.delete(side); } continue; }
    if ( !chip ) {
      chip = document.createElement("button");
      chip.type = "button"; chip.className = `mm-z-pickway mm-z-pickway-${side}`;
      chip.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); leadTo(p, side); });
      document.body.append(chip);
      w.chips.set(side, chip);
    }
    const text = L(`pick.way.${side}`, { n: count[side] });
    if ( chip.dataset.n !== String(count[side]) ) {
      chip.dataset.n = String(count[side]);
      chip.innerHTML = `<i class="fa-solid ${CHEVRON[side]}" inert></i><span>${esc(L("pick.more", { n: count[side] }))}</span>`;
      chip.setAttribute("aria-label", text); chip.dataset.tooltip = text; chip.dataset.tooltipDirection = side === "bottom" ? "UP" : side === "top" ? "DOWN" : side === "left" ? "RIGHT" : "LEFT";
    }
    // on its edge of the free stretch, as near the middle of the window as the stretch lets it; clear of the banner where that lies
    // on the same edge (uxd: the banner stands at the bottom - the bottom chip goes above it)
    const mid = (c, a, len) => Math.min(Math.max(c, a + Math.min(70, len / 2)), a + len - Math.min(70, len / 2));
    let x = mid(vw() / 2, s.x, s.w), y = mid(vh() / 2, s.y, s.h);
    const onBanner = !!br && br.width > 0 && br.right > x - 60 && br.left < x + 60, half = s.y + s.h / 2;
    if ( side === "top" ) y = Math.max(s.y, onBanner && br.top < half ? br.bottom : 0) + GAP;
    else if ( side === "bottom" ) y = Math.min(s.y + s.h, onBanner && br.bottom > half ? br.top : Infinity) - GAP;
    else if ( side === "left" ) x = s.x + GAP;
    else x = s.x + s.w - GAP;
    chip.style.left = `${Math.round(x)}px`; chip.style.top = `${Math.round(y)}px`;
  }
  // nothing on offer is in reach when the pick starts: the nearest comes into view (`reveal: "fit"`: all of them, as far as they fit)
  if ( w.first ) {
    w.first = false;
    if ( p.P.zones && p.P.reveal === "fit" ) reveal([...p.allowed.values()].map((e) => e.zone), { inset: p.P.inset, fit: true });
    // uxd (U142): a move pick whose zones lie partly out of reach - the camera frames the mover with the nearest of them (as many as
    // fit at the user's zoom; the director's frame: the user's camera switch, the hand rule, never a zoom change), so the zones on
    // offer show without a hunt for the "N more" chip. Nothing in reach at all and the camera did not move: the nearest, as before.
    else if ( w.hidden.length && pickFocus(p) ) framePick(p).then((r) => { if ( PICK === p && !r?.ok && r?.reason !== "replaced" && w.hidden.length === p.allowed.size ) leadTo(p, null); });
    else if ( w.hidden.length && w.hidden.length === p.allowed.size ) leadTo(p, null);
  }
}
/** The mover of a move pick (board.mjs pickMove: `ext.token`), as a token this client draws, or null. */
function pickFocus(p) {
  const id = p?.P?.ext?.token ?? null, d = id ? canvas.scene?.tokens?.get?.(id) : null;
  return d?.object && !d.object.destroyed ? d : null;
}
/** The zones a pick offers, nearest to its mover first (scene distance from the token's middle to the zone's label point): [key]. */
function nearestZones(p, d) {
  const Z = Zones.zones(), g = Zones.gridSize(), c = { x: d.x + ((d.width ?? 1) * g) / 2, y: d.y + ((d.height ?? 1) * g) / 2 };
  const out = [];
  for ( const [id, e] of p.allowed ) { const z = Z?.zones?.[id]; if ( z?.label ) out.push({ k: e.zone, d: Math.hypot(z.label.x - c.x, z.label.y - c.y) }); }
  return out.sort((a, b) => a.d - b.d).map((o) => o.k);
}
/**
 * What the director's `frame` adds while a move pick runs: a frame asked for the pick's mover with no zones of its own (a combat
 * module showing "its" unit when Move is armed) takes the pick's nearest zones along, so both frames ask for the same view and the
 * later one does not undo the earlier. null: nothing to add.
 */
export function pickFrame(focusId) {
  const p = PICK, d = p ? pickFocus(p) : null;
  if ( !d || d.id !== focusId || !p.P.zones || p.P.reveal === false || !p.way.hidden.length ) return null;
  return { zones: nearestZones(p, d), fit: "near" };
}
function framePick(p) {
  const d = pickFocus(p), frame = globalThis.game?.modules?.get?.(MODULE_ID)?.api?.zones?.frame;
  if ( !d || typeof frame !== "function" ) return Promise.resolve(null);
  return Promise.resolve(frame({ tokens: [d.id], zones: nearestZones(p, d), fit: "near", level: "turn", hand: true, why: "pick" })).catch(() => null)
    .then((r) => { if ( PICK === p ) scheduleWay(p, 0); return r; });
}
/** Look again a little later (a pan, a bar that opened): once per `ms`, however often it is asked (a sooner asking wins). */
function scheduleWay(p, ms = 150) {
  if ( PICK !== p || !hasDom() ) return;
  const due = Date.now() + ms;
  if ( p.way.timer && p.way.due <= due ) return;
  clearTimeout(p.way.timer);
  p.way.due = due;
  p.way.timer = setTimeout(() => { p.way.timer = 0; updateWay(p); }, ms);
}
/** Bring the nearest hidden zone of a side (null: of any side) into the free stretch. */
function leadTo(p, side) {
  const w = p.way, s = w.safe;
  if ( !s ) return;
  const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
  let best = null;
  for ( const hd of w.hidden ) {
    if ( side && hd.side !== side ) continue;
    const d = Math.hypot(hd.at.x - c.x, hd.at.y - c.y);
    if ( !best || d < best.d ) best = { hd, d };
  }
  const key = best ? Zones.zonesApi.keyOf(best.hd.id) : null;
  if ( key ) reveal(key, { inset: p.P.inset }).then(() => scheduleWay(p, 0));
}
/** The banner, the free stretch and the chips, laid out for the screen as it is now. */
function layoutPick(p, free = undefined) {
  if ( PICK !== p || !hasDom() ) return;
  // (the free stretch first: the banner is centred on it. `free`: a look spread over frames has just found it - not looked at again)
  p.way.free = free === undefined ? measureFree() : free;
  placeBanner(p);
  updateWay(p);
}
/**
 * The pointer rests at an edge of the free stretch beyond which zones on offer lie hidden: after a moment the map slides that
 * way, slowly at first, for as long as the pointer stays and something is still hidden there.
 */
const PUSH = { band: 44, dwell: 450, ramp: 400, speed: 620 };
/** fxn (D134): a press this soon after a slide the pointer did not make picks nothing (ms); a pan this soon after the wheel is the user's.
 *  fxl2 (U211): `again` - a click refused because the map slid away from the user's aim is taken at the same place only this long after the
 *  refusal (a second click meant after reading the tip, not the second half of a double click). */
const SLIDE = { settle: 300, wheel: 150, again: 450 };
/**
 * fxl2 (U211): the zone under the pointer is the one the user aimed at? After a slide the pointer did not make (the camera framing the
 * pick's mover once Move is armed, a reveal, another module's camera) the zone now under a still pointer is not the one the user saw
 * there: FF7 - a click aimed before the camera re-centred walked a hero into a burning zone. A press is taken when no such slide came
 * since the user last aimed (a pointer move, or a refused press `again` ms back), or when the zone under the scene point aimed at is the
 * zone under the pointer now (the slide did not change what is under it). Pure: `zoneAt(point) -> id`.
 * -> true: take the press
 */
export function aimHolds({ slid = -Infinity, aimT = -Infinity, aimW = null, now = 0, at = null, zoneAt = () => -1, wait = -Infinity } = {}) {
  if ( now < wait ) return false;                                   // just refused: the second half of a double click is not a new aim
  if ( !(slid > aimT) ) return true;                                // nothing slid since the user aimed
  if ( !aimW || !at ) return false;                                 // never aimed (the pointer rested since the pick began) and the map slid
  const was = zoneAt(aimW);
  return was >= 0 && was === zoneAt(at);
}
const pickNow = () => globalThis.performance?.now?.() ?? Date.now();
/** A slide the pointer makes (the edge slide, a right drag): the pick knows it as the user's own. */
let panning = false;
function ownPan(to) { panning = true; try { canvas.pan(to); } finally { panning = false; } }
/** A camera move is running (Foundry's animatePan, the director's own under the same name): the map is gliding under the pointer. */
function gliding() {
  try { return typeof globalThis.foundry?.canvas?.animation?.CanvasAnimation?.getAnimation?.("canvas.animatePan")?.duration === "number"; } catch { return false; }
}
function pushAt(p, at) {
  const w = p.way;
  let dir = null;
  if ( at && w.safe && p.P.edgePan !== false && w.hidden.length ) {
    const d = View.pushOf(at, w.safe, PUSH.band), has = (side) => w.hidden.some((hd) => hd.side === side);
    const x = d.x < 0 && has("left") ? -1 : d.x > 0 && has("right") ? 1 : 0, y = d.y < 0 && has("top") ? -1 : d.y > 0 && has("bottom") ? 1 : 0;
    if ( x || y ) dir = { x, y };
  }
  if ( !dir ) { if ( w.push ) { cancelAnimationFrame(w.push.raf); w.push = null; } return; }
  if ( w.push ) { w.push.x = dir.x; w.push.y = dir.y; return; }
  const now = () => globalThis.performance?.now?.() ?? Date.now();
  const st = w.push = { x: dir.x, y: dir.y, since: now(), last: now(), raf: 0 };
  const step = () => {
    if ( PICK !== p || w.push !== st || !canvas?.ready ) return;
    const t = now(), dt = Math.min(50, t - st.last), held = t - st.since - PUSH.dwell;
    st.last = t;
    if ( held > 0 ) {
      const k = Math.min(1, held / PUSH.ramp), px = (PUSH.speed * k * k * dt) / 1000, s = canvas.stage.scale.x;
      ownPan({ x: canvas.stage.pivot.x + (st.x * px) / s, y: canvas.stage.pivot.y + (st.y * px) / s });
      scheduleWay(p, 120);
      if ( !w.hidden.some((hd) => (st.x < 0 && hd.side === "left") || (st.x > 0 && hd.side === "right") || (st.y < 0 && hd.side === "top") || (st.y > 0 && hd.side === "bottom")) ) { w.push = null; return; }
    }
    st.raf = requestAnimationFrame(step);
  };
  st.raf = requestAnimationFrame(step);
}

/** uxd (U140): the banner lets clicks through; while the pointer is under it, it fades so the zone under it shows. */
function underBanner(p, at) {
  const el = p.banner, b = p.bannerBox;
  if ( !el?.classList ) return;
  el.classList.toggle("is-under", !!(at && b && at.x >= b.x0 - 4 && at.x <= b.x1 + 4 && at.y >= b.y0 - 4 && at.y <= b.y1 + 4));
}
/**
 * A right click on the map while a pick runs (D130). On a zone on offer that has another way (board.mjs pickMove `alt`): the pick
 * answers with `alt: true`. On a zone on offer with NO other way, in a pick that has other ways at all: the pick stays and the tip
 * says that a left click makes the move (before: the pick was given up, and a menu of another module opened over the map). Anywhere
 * else - and in a pick that knows no other ways (an area, a plain pick) - it gives the pick up, as Escape does.
 */
function rightClick(p, ev) {
  if ( PICK !== p || !canvas?.ready ) return;
  const pt = canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY }), id = Zones.zonesApi.zoneAt(pt.x, pt.y), e = p.allowed.get(id);
  const alt = p.P.ext?.alt;
  if ( e && alt?.(e) ) { const place = Zones.placeOf(e.spot) ?? Zones.placeOf(e.zone); endPick({ ok: true, zone: e.zone, id, spot: place?.spot ?? e.zone, place, x: pt.x, y: pt.y, alt: true }); return; }
  if ( e && typeof alt === "function" ) { oneWay(p, { x: ev.clientX, y: ev.clientY }); return; }
  endPick({ ok: false, reason: "cancelled" });
}
/** The tip at the pointer says, for a moment, that this zone has one way only (a left click makes it). */
function oneWay(p, at) {
  if ( !p.tip ) { p.tip = document.createElement("div"); p.tip.className = "mm-z-tip mm-z-pick-tip"; document.body.append(p.tip); }
  p.tip.classList.remove("no");
  p.tip.innerHTML = `<b>${esc(L("pick.oneWay"))}</b><small>${esc(L("pick.oneWayHint"))}</small>`;
  placeTip(p.tip, at);
  // (the next pointer move shows the zone's own tip again)
  p.hover = -2;
}
/** fxl2 (U211): the tip at the pointer says, for a moment, that the map moved under it and the click was not taken (the next pointer move
 *  shows the zone's own tip again). */
function slidAway(p, at) {
  if ( typeof globalThis.document?.createElement !== "function" ) return;
  if ( !p.tip ) { p.tip = document.createElement("div"); p.tip.className = "mm-z-tip mm-z-pick-tip"; document.body.append(p.tip); }
  p.tip.classList.add("no");
  p.tip.innerHTML = `<b>${esc(L("pick.slid"))}</b><small>${esc(L("pick.slidHint"))}</small>`;
  placeTip(p.tip, at);
  p.hover = -2;
}
/**
 * D130: while a pick runs, a right press on the map is the pick's ALONE - Foundry (the token HUD) and other modules listening on the
 * window (a power menu opened by a right click on the map) never see it. A drag still pans the map (done here, as Foundry would); a
 * click goes to rightClick. Listening on the window in the capture phase from the module's first moment, so it comes before any
 * listener another module adds later; nothing is done while no pick runs.
 */
let guard = null;
function onGuardDown(ev) {
  const p = PICK;
  if ( !p || ev.button !== 2 || !canvas?.ready || ev.target !== canvas.app?.view ) return;
  ev.stopImmediatePropagation?.(); ev.preventDefault?.();
  if ( guard ) guard.off();
  const g = guard = { x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY, drag: false, off: null };
  const move = (e) => {
    if ( guard !== g ) return;
    // bh4 (BH4-5): a release that never reached the page (Alt+Tab, the button let go over another window) - the right button is up: the
    // drag is over, the map does not follow a pointer with no button held
    if ( typeof e.buttons === "number" && !(e.buttons & 2) ) { g.off(); return; }
    if ( !g.drag && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 5 ) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    g.drag = true;
    const s = canvas.stage.scale.x;
    ownPan({ x: canvas.stage.pivot.x - dx / s, y: canvas.stage.pivot.y - dy / s });
    g.x = e.clientX; g.y = e.clientY;
  };
  const up = (e) => {
    if ( guard !== g || e.button !== 2 ) return;
    g.off();
    e.stopImmediatePropagation?.(); e.preventDefault?.();
    // (the context menu event that follows the button coming up is the pick's too)
    const ctx = (c) => { c.preventDefault?.(); c.stopImmediatePropagation?.(); };
    window.addEventListener("contextmenu", ctx, true);
    setTimeout(() => window.removeEventListener("contextmenu", ctx, true), 400);
    if ( !g.drag && PICK === p ) rightClick(p, e);
  };
  const lost = () => { if ( guard === g ) g.off(); };      // bh4 (BH4-5): the window lost the pointer or the focus: the drag is over
  g.off = () => { if ( guard === g ) guard = null; window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", lost, true); window.removeEventListener("blur", lost); };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", lost, true);
  window.addEventListener("blur", lost);
}
if ( typeof globalThis.window?.addEventListener === "function" ) globalThis.window.addEventListener("pointerdown", onGuardDown, true);

function startPick() {
  const p = PICK, view = canvas.app.view;
  // the banner: what is asked, how to answer, a way out
  // (`banner: false`: the caller's own bar says what is asked - an armed action on its dock)
  if ( p.P.banner !== false ) {
    const el = p.banner = document.createElement("div");
    el.className = "mm-z-pick";
    el.setAttribute("role", "status");
    el.innerHTML = `<i class="fa-solid fa-location-crosshairs" inert></i>
      <span class="mm-z-pick-text"><b>${esc(p.P.title ?? L("pick.title"))}</b><small>${esc(p.P.hint ?? L("pick.hint"))}</small></span>
      <button type="button" data-act="cancel">${esc(L("pick.cancel"))} <kbd>Esc</kbd></button>`;
    el.querySelector("button").addEventListener("click", () => endPick({ ok: false, reason: "cancelled" }));
    document.body.append(el);
  }
  document.body.classList.add("mm-z-picking");
  // perf4: said right after the class, before the first look at the screen, so a module that keys something on it (a panel that steps
  // back and lets the pointer through while this user picks) can write it in the same task (zones-api.md section 43)
  sayPicking(true);
  // where the banner has room, which zones no click can reach: now, once more when the other interface parts have answered the
  // pick (a panel that opened), whenever the view or the window changes, and when a look now and then finds the free stretch
  // changed (a panel that opened or closed later)
  if ( hasDom() ) {
    layoutPick(p);
    const again = setTimeout(() => layoutPick(p), 420);
    // (perf3: the look is spread over frames - measureFreeSoon; a stretch found changed is laid out at once, as before. uxd, U139:
    // with what that look found - not looked at again in one go - and a window of Foundry's that opens or closes, or the sidebar
    // folding, starts a look at once (and once more when its animation is over) instead of waiting for the next 1.5 s tick)
    let looking = null, more = false;
    const look = () => {
      if ( PICK !== p ) return;
      if ( looking ) { more = true; return; }
      const me = looking = { stop: null };
      me.stop = measureFreeSoon((f) => {
        if ( looking === me ) looking = null;
        if ( PICK !== p ) return;
        if ( f !== undefined && !sameFree(f, p.way.free) ) layoutPick(p, f);
        if ( more ) { more = false; look(); }
      });
    };
    const watch = setInterval(look, 1500);
    const kicks = new Set(), kick = () => { if ( PICK !== p ) return; for ( const ms of [60, 450] ) { const t = setTimeout(() => { kicks.delete(t); look(); }, ms); kicks.add(t); } };
    const KICKS = ["renderApplicationV2", "closeApplicationV2", "renderApplication", "closeApplication", "collapseSidebar", "changeSidebarTab"];
    const kickIds = KICKS.map((k) => [k, Hooks.on(k, kick)]);
    p.offs.push(() => { for ( const t of kicks ) clearTimeout(t); kicks.clear(); }, () => { for ( const [k, id] of kickIds ) Hooks.off(k, id); });
    const onPan = () => scheduleWay(p), onSize = () => layoutPick(p);
    Hooks.on("canvasPan", onPan);
    window.addEventListener("resize", onSize);
    p.offs.push(() => clearTimeout(again), () => clearInterval(watch), () => { looking?.stop?.(); looking = null; }, () => Hooks.off("canvasPan", onPan), () => window.removeEventListener("resize", onSize));
  }

  const world = (ev) => canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY });
  const zoneAt = (pt) => Zones.zonesApi.zoneAt(pt.x, pt.y);
  const setHover = (id, at) => {
    const ok = p.allowed.has(id);
    document.body.classList.toggle("mm-z-pick-ok", ok);
    document.body.classList.toggle("mm-z-pick-no", !ok && id >= 0);
    const ext = p.P.ext;
    if ( id < 0 ) { if ( p.hover !== -1 ) { try { ext?.hover?.(null, null); } catch {} } p.hover = -1; layer?.setHover(-1); p.tip?.remove(); p.tip = null; return; }
    if ( !p.tip ) { p.tip = document.createElement("div"); p.tip.className = "mm-z-tip mm-z-pick-tip"; document.body.append(p.tip); p.hover = -2; }
    if ( id !== p.hover ) {
      p.hover = id; layer?.setHover(ok ? id : -1);
      // beside the cursor: the zone's name with what the caller said about it
      const e = ok ? p.allowed.get(id) : null, sh = e ? shown().zones.get(id) : null;
      const label = e?.label ?? sh?.label ?? null, tip = e?.tip ?? sh?.tip ?? null;
      const ls = e?.label ? e.signs?.label : sh?.signs?.label, ts = e?.tip ? e.signs?.tip : sh?.signs?.tip;
      p.tip.classList.toggle("no", !e);
      let more = "";
      try { ext?.hover?.(e, at); more = e ? ext?.tip?.(e) ?? "" : ""; } catch ( err ) { console.warn(`${MODULE_ID} | zones: pick`, err); }
      p.tip.innerHTML = e ? `<b>${esc(L("zone.title", { n: Zones.zoneName(id) }))}</b>${label ? ` · ${piecesHtml(ls, label)}` : ""}${tip ? `<small>${piecesHtml(ts, tip)}</small>` : ""}${more}` : esc(L("pick.notHere"));
    }
    else if ( ok && ext?.move ) { try { ext.move(p.allowed.get(id), at); } catch {} }
    placeTip(p.tip, at);
  };
  const onMove = (ev, own = true) => {
    // fxl2 (U211): a move of the pointer itself is an aim (a pointer event at the same place - the browser's own after a change under
    // it - is not); the slide's own call below is not one either
    if ( own && !(p.at && p.at.x === ev.clientX && p.at.y === ev.clientY) && canvas?.ready ) { p.aimW = world(ev); p.aimT = pickNow(); p.aimWait = -Infinity; }
    p.at = { x: ev.clientX, y: ev.clientY };
    if ( p.raf ) return;
    p.raf = requestAnimationFrame(() => { p.raf = 0; if ( PICK !== p || !p.at || !canvas.ready ) return; setHover(zoneAt(canvas.canvasCoordinatesFromClient(p.at)), p.at); pushAt(p, p.at); underBanner(p, p.at); });
  };
  const onLeave = () => { p.at = null; setHover(-1, { x: 0, y: 0 }); pushAt(p, null); underBanner(p, null); };
  // (the map slid under a pointer that did not move: what is under it now - fxn (D134): after ANY slide, so the zone the tip names
  // is the one under the pointer also while the camera glides for the pick. A slide the pointer did not make (the camera framing the
  // pick, a reveal, another module's camera; not the edge slide, a right drag or the wheel) is noted: a press during it or just
  // after it is not taken, the zone under the pointer was not the one the user aimed at)
  const onSlid = () => {
    if ( !panning && pickNow() - p.wheel > SLIDE.wheel ) p.slid = pickNow();
    if ( p.at && !p.raf ) onMove({ clientX: p.at.x, clientY: p.at.y }, false);
  };
  const onWheel = () => { p.wheel = pickNow(); };
  Hooks.on("canvasPan", onSlid);
  view.addEventListener("wheel", onWheel, { passive: true });
  p.offs.push(() => Hooks.off("canvasPan", onSlid), () => view.removeEventListener("wheel", onWheel));
  // a left press is the pick's (no token is selected or dragged under it); a right press still pans when dragged
  const onDown = (ev) => {
    if ( ev.button === 2 ) { p.rdown = { x: ev.clientX, y: ev.clientY }; return; }
    if ( ev.button !== 0 ) return;
    ev.stopImmediatePropagation(); ev.preventDefault();
    // fxn (D134): the map is still sliding (a camera move runs, or a slide has just been made) under the pointer - the press picks
    // nothing; the tip shows what is under the pointer now, a second click takes it
    p.down = gliding() || pickNow() - p.slid < SLIDE.settle ? null : { x: ev.clientX, y: ev.clientY, t: pickNow() };
    if ( !p.down ) slidAway(p, { x: ev.clientX, y: ev.clientY });       // fxl2 (U211): the tip says why nothing happened
  };
  const onUp = (ev) => {
    if ( ev.button === 2 ) {
      // (a right press the guard did not take - pickGuard: it always does on a page; this path stays for a press it never saw)
      const r = p.rdown; p.rdown = null;
      if ( r && Math.hypot(ev.clientX - r.x, ev.clientY - r.y) < 5 && ev.target === view ) rightClick(p, ev);
      return;
    }
    if ( ev.button !== 0 || !p.down ) return;
    const d = p.down; p.down = null;
    if ( Math.hypot(ev.clientX - d.x, ev.clientY - d.y) >= 6 ) return;
    if ( p.slid >= d.t || gliding() ) return;                         // fxn (D134): the map slid (or glides) between the press and the release
    const pt = world(ev), id = zoneAt(pt), e = p.allowed.get(id);
    if ( !e ) return;
    // fxl2 (U211): the map slid since the user aimed and another zone lies under the pointer now - not taken; the tip says so, and the
    // place clicked counts as aimed at for a click a moment later
    const now = pickNow();
    if ( !aimHolds({ slid: p.slid, aimT: p.aimT, aimW: p.aimW, now, at: pt, zoneAt, wait: p.aimWait }) ) {
      if ( now >= p.aimWait ) { p.aimW = pt; p.aimT = now; p.aimWait = now + SLIDE.again; }
      slidAway(p, { x: ev.clientX, y: ev.clientY });
      return;
    }
    const place = Zones.placeOf(e.spot) ?? Zones.placeOf(e.zone);
    endPick({ ok: true, zone: e.zone, id, spot: place?.spot ?? e.zone, place, x: pt.x, y: pt.y });
  };
  const onKey = (ev) => { if ( ev.key === "Escape" ) { ev.preventDefault(); ev.stopPropagation(); endPick({ ok: false, reason: "cancelled" }); } };
  const onCtx = (ev) => ev.preventDefault();
  // fxp (U184): the left press is taken on the WINDOW in the capture phase. PIXI listens for pointerdown on the canvas in the capture
  // phase itself, registered long before any pick: on the canvas the pick came second, so a token under the click was selected (Foundry
  // controls on the press) and the GM's desk jumped to that character. The window's capture phase runs before every listener on the canvas.
  const onDownW = (ev) => { if ( ev.target === view ) onDown(ev); };
  window.addEventListener("pointerdown", onDownW, true);
  view.addEventListener("pointermove", onMove, { passive: true });
  view.addEventListener("pointerleave", onLeave);
  view.addEventListener("contextmenu", onCtx);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("keydown", onKey, true);
  p.offs.push(
    () => window.removeEventListener("pointerdown", onDownW, true), () => view.removeEventListener("pointermove", onMove), () => view.removeEventListener("pointerleave", onLeave),
    () => view.removeEventListener("contextmenu", onCtx), () => window.removeEventListener("pointerup", onUp), () => window.removeEventListener("keydown", onKey, true)
  );
  if ( p.P.timeout ) { const t = setTimeout(() => { if ( PICK === p ) endPick({ ok: false, reason: "timeout" }); }, p.P.timeout); p.offs.push(() => clearTimeout(t)); }
}

/** A GM asks another user to pick: the request goes to that user alone, the answer comes back the same way. */
function askUser(user, opts) {
  if ( !game.user?.isGM ) return Promise.resolve({ ok: false, reason: "notGM" });
  const u = game.users?.get?.(user);
  if ( !u?.active ) return Promise.resolve({ ok: false, reason: "userGone" });
  if ( !HL.cleanPick(opts) ) return Promise.resolve({ ok: false, reason: "noZones" });
  const rid = `${me()}.${HL.BOOT}.${++askSeq}`, t = Number(opts.timeout);
  return new Promise((resolve) => {
    const a = { user, resolve, timer: 0 };
    // (the asked client runs the timeout too; this one a little later, in case the answer never comes)
    if ( Number.isFinite(t) && t > 0 ) a.timer = setTimeout(() => answer(rid, { ok: false, reason: "timeout" }), t + 3000);
    ASKED.set(rid, a);
    emit({ op: "pick", rid, pick: { zones: opts.zones ?? null, title: opts.title ?? null, hint: opts.hint ?? null, color: opts.color ?? null, timeout: opts.timeout ?? 0, banner: opts.banner ?? null, reveal: opts.reveal ?? null, edgePan: opts.edgePan ?? null, inset: View.cleanInsets(opts.inset) } }, [user]);
  });
}
function answer(rid, result) {
  const a = ASKED.get(rid);
  if ( !a ) return;
  ASKED.delete(rid);
  clearTimeout(a.timer);
  a.resolve(result);
}

/* ---------------------------------------------------------------- the socket */

/** The server adds the sender's user id. Highlights and pick requests are taken from GMs only; an answer only from the user asked. */
function onSocket(msg, sender) {
  if ( !msg || msg.t !== "zones" ) return;
  const from = sender ? game.users?.get?.(sender) : null, gm = !!from?.isGM;
  if ( msg.op === "hl" ) {
    if ( !gm || msg.scene !== sceneId() ) return;
    let any = false;
    for ( const id of Array.isArray(msg.del) ? msg.del : [] ) { const h = STORE.get(String(id)); if ( h && h.from != null ) { STORE.remove({ id: h.id }); any = true; } }
    for ( const raw of Array.isArray(msg.set) ? msg.set : [] ) {
      const h = HL.cleanHighlight(raw, me());
      if ( !h?.id ) continue;
      h.users = null; h.boot = msg.b ?? null;
      STORE.set(h, sender); any = true;
    }
    if ( any ) redraw();
  }
  // a client opened this scene: it gets again what was meant for it
  else if ( msg.op === "hello" ) {
    // (its client has just opened the scene: what an earlier page load of it showed here, it no longer knows - a reload)
    // (a hello that names the page it replaced (`pb`) drops only that page's: the same user's other tab keeps its own)
    if ( sender && ("pb" in msg ? dropFrom(sender, undefined, msg.pb ?? null) : dropFrom(sender, msg.b ?? null)) ) redraw();
    if ( !sender || msg.scene !== sceneId() || !SENT.size ) return;
    const set = [...SENT.values()].filter((s) => s.remote === "all" || s.remote.includes(sender)).map((s) => wire(s.h));
    if ( set.length ) emit({ op: "hl", set }, [sender]);
  }
  else if ( msg.op === "pick" ) {
    if ( !gm || typeof msg.rid !== "string" ) return;
    const reply = (result) => emit({ op: "picked", rid: msg.rid, result }, [sender]);
    const P = msg.scene === sceneId() ? HL.cleanPick(msg.pick) : null;
    if ( !P ) { reply({ ok: false, reason: msg.scene === sceneId() ? "noZones" : "noScene" }); return; }
    const before = PICK;
    pickHere(P).then((r) => { if ( PICK?.rid === msg.rid ) PICK.rid = null; reply(r); });
    if ( PICK && PICK !== before ) { PICK.rid = msg.rid; PICK.from = sender; }
  }
  else if ( msg.op === "pickCancel" ) { if ( gm && PICK && PICK.rid === msg.rid ) endPick({ ok: false, reason: "cancelled" }); }
  else if ( msg.op === "picked" ) {
    const a = ASKED.get(msg.rid);
    if ( !a || a.user !== sender ) return;
    answer(msg.rid, msg.result && typeof msg.result === "object" ? msg.result : { ok: false, reason: "cancelled" });
    // (every tab of the user asked runs the pick: the ones that did not answer end it too)
    emit({ op: "pickCancel", rid: msg.rid }, [sender]);
  }
}

/** Take away the highlights a user's client showed here (it reloaded or left: it can no longer take them away itself). `keep`:
 *  the page load whose highlights stay (the one that has just said hello); `only`: just that page load's (a hello's `pb`; null: none).
 *  True when something went. */
function dropFrom(uid, keep = undefined, only = undefined) {
  if ( only === null ) return false;
  let any = false;
  for ( const h of STORE.list() ) if ( h.from === uid && (only !== undefined ? h.boot === only : (keep === undefined || h.boot !== keep)) ) { STORE.remove({ id: h.id }); any = true; }
  return any;
}

/* ---------------------------------------------------------------- lifecycle */

function onTearDown() {
  if ( PICK ) endPick({ ok: false, reason: "sceneChanged" });
  // the picks this client asked of other users belonged to this scene: they are told to stop, a late answer is not taken
  for ( const [rid, a] of [...ASKED] ) { emit({ op: "pickCancel", rid }, [a.user]); answer(rid, { ok: false, reason: "sceneChanged" }); }
  // what this client showed to others belonged to this scene
  for ( const [id, s] of SENT ) emit({ op: "hl", del: [id] }, s.remote === "all" ? null : s.remote);
  SENT.clear();
  STORE.remove({});
  for ( const t of placeTimers ) clearTimeout(t);
  placeTimers = [];
  layer?.destroy(); layer = null;
}

export const interactApi = {
  /** Highlight zones and borders for chosen users; take highlights away; what is highlighted here; a mover's reach, highlighted. */
  highlight, clearHighlights, highlights, showReach,
  /** Let a user pick a zone by click (resolves with the place), give a pick up, whether one runs here. */
  pick, cancelPick, picking,
  /** Which edges of the window another interface part covers; the declared insets; the free part of the window; bring zones into it. */
  uiInset, uiInsets, safeArea, reveal,
  /** Parts of the screen the map's menus and its "My view" chip keep clear of (section 41). */
  uiAvoid, uiAvoids,
  HIGHLIGHT_COLORS: HL.COLORS, highlightLib: HL,
  /** (internal, for the director's frame: what a running move pick adds to a frame of its mover - section 38) */
  _pickFrame: pickFrame
};

export function registerInteract() {
  // (at a page load canvasReady comes BEFORE ready: the first hello waits for the listener, or the answers to it are lost - board.mjs)
  let listening = false;
  Hooks.once("ready", () => { game.socket?.on(CHANNEL, onSocket); listening = true; if ( globalThis.canvas?.ready && canvas.scene ) emit({ op: "hello", pb: HL.PREV_BOOT }); });
  Hooks.on("canvasReady", () => { if ( listening && canvas.scene ) emit({ op: "hello", pb: HL.PREV_BOOT }); redraw(); });
  Hooks.on("canvasTearDown", onTearDown);
  // the zones were redrawn, their look or their marks changed: the highlights follow
  Hooks.on("moinenMapsZones", (kind) => {
    if ( kind === "section" || !(layer || STORE.size || PICK) ) return;
    // (the zones on offer are kept by id: the GM redrew the lines under a running pick)
    if ( PICK && (kind === "edited" || kind === "loaded") ) {
      PICK.allowed = allowedOf(PICK.P); PICK.seq = ++pickSeq;
      if ( !PICK.allowed.size ) { endPick({ ok: false, reason: "noZones" }); return; }
    }
    redraw();
  });
  // tokens hide what lies under them: the labels step aside
  Hooks.on("updateToken", (doc, change) => onTokens(doc, change));
  Hooks.on("createToken", (doc) => onTokens(doc));
  Hooks.on("deleteToken", (doc) => onTokens(doc));
  // (section 41: the panels stay where they are on the screen while the map slides under them - the labels look again once it stops)
  Hooks.on("canvasPan", () => { if ( AVOIDS.size || INSETS.size ) boardLabelsMoved(); });
  // a user who was asked to pick left; the GM who asked this user left (nobody to answer to); what a user showed here goes with them
  Hooks.on("userConnected", (user, connected) => {
    if ( connected ) return;
    for ( const [rid, a] of [...ASKED] ) if ( a.user === user.id ) answer(rid, { ok: false, reason: "userGone" });
    if ( PICK?.rid && PICK.from === user.id ) endPick({ ok: false, reason: "userGone" });
    if ( dropFrom(user.id) ) redraw();
  });
}
