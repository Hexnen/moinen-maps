import * as C from "./sfx-core.mjs";
import * as SEAT from "./sfx-seat.mjs";
import { UI_MS, UI_VISIT, grid, stats } from "./sfx.mjs";

/*
 * Split from sfx.mjs (cleanup C7, MM-24): this client's screen: its view of the map, the tokens' and pins' boxes and the interface
 * rectangles words keep off (uiCache: its own, cleared by clearUi).
 */

/* ---------------------------------------------------------------- this client's screen */

let uiCache = { t: -1e9, rects: [] };
/** (teardown) */
function clearUi() { uiCache = { t: -1e9, rects: [], boxes: [] }; }
/** The part of this seat's view world words and runs may stand in: the whole view (its panels are obstacles of their own). MAPEDGE kept
    it inside the scene's rectangle; the owner (2026-12-06: the word may go past the map): an effect word near the map's edge may reach
    past the map instead of being moved far from its effect - the room beyond the map's edge on this screen counts as room */
function mapView() { return view(); }
function view() {
  const v = canvas.app.renderer.screen, st = canvas.stage;
  const tl = st.toLocal({ x: 0, y: 0 }), br = st.toLocal({ x: v.width, y: v.height });
  return { x0: tl.x, y0: tl.y, x1: br.x, y1: br.y };
}
function tokenBoxes(v) {
  const out = [];
  for ( const t of canvas.tokens?.placeables ?? [] ) {
    if ( !t.visible || t.document?.hidden && !game.user.isGM ) continue;
    const b = t.bounds; if ( !b ) continue;
    if ( b.right < v.x0 || b.left > v.x1 || b.bottom < v.y0 || b.top > v.y1 ) continue;
    out.push({ x0: b.left, y0: b.top, x1: b.right, y1: b.bottom });
  }
  return out;
}
/** THUNDERFIT: the map's note pins this seat sees (scene px): the pin drawn over a note (pin.mjs: its tip at the note, its head about two
    thirds of its height above) or the note's own icon. Live at step 3 a blast's main word stood over the pins; a pin counts like a token
    for the placement. A pin this seat does not see (a hidden note, the user's pin filter) is no obstacle here. */
function pinBoxes(v) {
  const out = [];
  for ( const n of canvas.notes?.placeables ?? [] ) {
    try {
      if ( !n.visible || n.destroyed ) continue;
      const pin = n._mmPin, x = n.document?.x ?? n.x, y = n.document?.y ?? n.y;
      let b;
      if ( pin && !pin.destroyed ) { if ( (pin.pres ?? 1) < 0.5 ) continue; const S = pin.S || 40; b = { x0: x - 0.45 * S, y0: y - 1.05 * S, x1: x + 0.45 * S, y1: y + 0.08 * S }; }
      else { const r = n.bounds; if ( !r ) continue; b = { x0: r.left ?? r.x, y0: r.top ?? r.y, x1: r.right ?? r.x + r.width, y1: r.bottom ?? r.y + r.height }; }
      if ( b.x1 < v.x0 || b.x0 > v.x1 || b.y1 < v.y0 || b.y0 > v.y1 ) continue;
      out.push(b);
    } catch { /* a note being redrawn */ }
  }
  return out;
}
/** THUNDERFIT: this seat's visible pins on the screen (client px), for the unlocated words */
function pinRects() {
  try {
    const st = canvas.stage, rc = canvas.app.view.getBoundingClientRect();
    return pinBoxes(view()).map((b) => { const a = st.toGlobal({ x: b.x0, y: b.y0 }), c = st.toGlobal({ x: b.x1, y: b.y1 }); return { x0: rc.left + a.x, y0: rc.top + a.y, x1: rc.left + c.x, y1: rc.top + c.y }; });
  } catch { return []; }
}
/** the tokens every seat counts (sfx-seat sharedTokenBox: a document nobody hides, its box from the document), near view `v` */
function sharedTokens(v) {
  const G = grid(), out = [];
  for ( const d of canvas.scene?.tokens ?? [] ) {
    const b = SEAT.sharedTokenBox(d, G); if ( !b ) continue;
    if ( v && (b.x1 < v.x0 || b.x0 > v.x1 || b.y1 < v.y0 || b.y0 > v.y1) ) continue;
    out.push(b);
  }
  return out;
}
/** the note pins every seat counts (sfx-seat sharedPin: a note every player may see; its pin's box from the scene's pin size), near `v` */
function sharedPins(v) {
  const out = [], players = (game.users?.contents ?? [...(game.users ?? [])]).filter((u) => !u.isGM);
  for ( const n of canvas.notes?.placeables ?? [] ) {
    try {
      const d = n.document; if ( !d ) continue;
      if ( !SEAT.sharedPin(players, (u) => { const e = d.page ?? d.entry; return e ? e.testUserPermission(u, "LIMITED") : true; }) ) continue;
      const S = n._mmPin?.S || (Number(d.iconSize) || 40) * 1.3, x = d.x, y = d.y;
      const b = { x0: x - 0.45 * S, y0: y - 1.05 * S, x1: x + 0.45 * S, y1: y + 0.08 * S };
      if ( v && (b.x1 < v.x0 || b.x0 > v.x1 || b.y1 < v.y0 || b.y0 > v.y1) ) continue;
      out.push(b);
    } catch { /* a note being redrawn */ }
  }
  return out;
}
/** The interface panels over the canvas on this client (Foundry's and any module's), in scene px. */
function uiBoxes(force = false) {
  const now = performance.now();
  if ( !force && now - uiCache.t < UI_MS ) return uiCache.boxes;
  const t0 = now, board = canvas.app?.view ?? document.getElementById("board");
  const rect = board?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
  let rects = [];
  try {
    // (MAPEDGE: up to UI_VISIT elements - the walk stopped at 900 of a v14 page's ~8 000 before it reached plus-ultra's party panel
    // (#invincible-party, fixed, bottom-left): the GM's thunder lead-in and the player's fire-out word stood on it; ~5 ms per walk)
    rects = C.uiRects([...document.body.children], { style: (el) => getComputedStyle(el), vw: innerWidth, vh: innerHeight, max: UI_VISIT,
      skip: (el) => el === board || el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.tagName === "LINK" || el.classList?.contains("moinen-letters-layer") || el.classList?.contains("moinen-letter") || el.id === "tooltip" || el.classList?.contains("tooltip") || el.id === "pause" });
  } catch ( err ) { rects = []; }
  const st = canvas.stage;
  const boxes = C.toSceneBoxes(rects, (p) => st.toLocal({ x: p.x - rect.left, y: p.y - rect.top }));
  uiCache = { t: now, rects, boxes };
  stats.uiMs += performance.now() - t0;
  return boxes;
}

// (for sfx.mjs and its other parts)
export { uiCache, clearUi, mapView, view, pinRects, sharedTokens, sharedPins, uiBoxes, pinBoxes, tokenBoxes };
