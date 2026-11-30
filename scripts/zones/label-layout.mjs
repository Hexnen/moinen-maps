import { MODULE_ID } from "../config.mjs";
import * as Zones from "./zones.mjs";
import * as View from "./view.mjs";
import { PICK, hasDom, layer, uiInsets, vh, vw } from "./interact.mjs";

/*
 * Split from interact.mjs (cleanup C7, MM-25): the labels of the map as one layout (section 41): the board labels, the free part of the
 * screen measured under the page (cells, covers, the free rectangle), the safe area and reveal(). interact.mjs re-exports its public
 * names.
 */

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

// (for interact.mjs and its other parts)
export { boardLabels, sayPicking, ours, quietly, measureFree, measureFreeSoon, sameFree, safeNow, toClient, reachable };
