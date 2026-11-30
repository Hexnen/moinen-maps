import { MODULE_ID, sceneConfig } from "./config.mjs";
import { activeToolName } from "./tools.mjs";
import { hideCard } from "./attrs.mjs";
import { trackMarkers } from "./workspace/markers.mjs";
import { CL, ERASE, PAINT, cursor, hoverAt, live, readList, save } from "./districts.mjs";
import { boolean, finish, isNone, pointInRings, strokePaths, toPath } from "./districts-bake.mjs";

/*
 * Split from districts.mjs (cleanup C7, MM-25): the GM's district brush: the cursor ring, the live stroke and its commit through
 * districts.mjs save (the writer). Its stroke, last point and brush preview are its own; districts.mjs resets them through
 * forgetPoint / clearBrushDraft / endBrush and re-exports previewBrush.
 */

/* ------------------------------------------------------------------ painting */

const opt = (k) => game.settings.get(MODULE_ID, k);
let stroke = null, lastMove = 0;

let lastPoint = null;
const brushActive = () => game.user.isGM && [PAINT, ERASE].includes(activeToolName());
const worldPoint = (ev) => canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY });
let brushDraft = null;   // live preview of the brush options being adjusted in the workspace (size, colour)
/** (the pointer left the canvas) */
function forgetPoint() { lastPoint = null; }
/** (teardown) */
function clearBrushDraft() { brushDraft = null; }
/** (teardown) */
function endBrush() { lastPoint = null; stroke = null; }
const bopt = (k) => brushDraft?.[k] ?? opt(k);
const brushRadius = () => canvas.grid.size * bopt("districtSize") / 2;

function drawCursor(p) {
  if ( !cursor ) return;
  lastPoint = p;
  const erase = activeToolName() === ERASE, r = brushRadius();
  cursor.clear();
  cursor.lineStyle(Math.max(1.5, 2 / canvas.stage.scale.x), erase || isNone(bopt("districtColor")) ? 0xFFFFFF : Color.from(bopt("districtColor")), 0.95).drawCircle(p.x, p.y, r);
  cursor.lineStyle(Math.max(1, 1 / canvas.stage.scale.x), 0x15110F, 0.6).drawCircle(p.x, p.y, r + 2 / canvas.stage.scale.x);
  if ( erase ) cursor.lineStyle(0).beginFill(0xFFFFFF, 0.12).drawCircle(p.x, p.y, r).endFill();
}

function drawLive() {
  live.clear();
  if ( !stroke ) return;
  const col = stroke.erase || isNone(bopt("districtColor")) ? 0xFFFFFF : Color.from(bopt("districtColor"));
  live.lineStyle({ width: brushRadius() * 2, color: col, alpha: 1, join: PIXI.LINE_JOIN.ROUND, cap: PIXI.LINE_CAP.ROUND });
  const p = stroke.pts;
  live.moveTo(p[0][0], p[0][1]);
  if ( p.length === 1 ) live.lineTo(p[0][0] + 0.01, p[0][1]);
  for ( let i = 1; i < p.length; i++ ) live.lineTo(p[i][0], p[i][1]);
  trackMarkers(live, { ring: true, base: stroke.erase ? 0.3 : 0.38 });   // times the GM's marker opacity (never invisible)
}

function onDown(ev) {
  if ( ev.button !== 0 || !brushActive() || stroke ) return;
  if ( canvas.notes.hover || canvas.tokens.hover ) return;
  ev.stopImmediatePropagation(); ev.preventDefault();
  const p = worldPoint(ev);
  stroke = { pts: [[p.x, p.y]], erase: activeToolName() === ERASE };
  drawLive();
}
function onMove(ev) {
  const now = performance.now();
  if ( brushActive() ) {
    const p = worldPoint(ev); drawCursor(p); hideCard();
    if ( stroke ) {
      const last = stroke.pts.at(-1);
      if ( Math.hypot(p.x - last[0], p.y - last[1]) > brushRadius() * 0.25 ) { stroke.pts.push([p.x, p.y]); drawLive(); }
    }
    return;
  }
  cursor?.clear();
  if ( now - lastMove < 40 ) return;
  lastMove = now;
  hoverAt(ev);
}
async function onUp(ev) {
  if ( !stroke || ev.button !== 0 ) return;
  const s = stroke; stroke = null; live.clear();
  await commit(s);
}
function cancelStroke() { stroke = null; live?.clear(); }
const typing = (ev) => { const t = ev.target; return t instanceof HTMLElement && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName)); };

async function commit({ pts, erase }) {
  const r = brushRadius(), sp = strokePaths(pts, r), C = CL();
  const list = readList();
  const hit = (d) => boolean(C.ClipType.ctIntersection, d.rings.map(toPath), sp).length > 0;
  if ( erase ) {
    let changed = false;
    for ( const d of [...list] ) {
      if ( !hit(d) ) continue;
      const rings = finish(boolean(C.ClipType.ctDifference, d.rings.map(toPath), sp));
      changed = true;
      if ( rings.length ) d.rings = rings; else list.splice(list.indexOf(d), 1);
    }
    if ( changed ) await save(list);
    return;
  }
  let target = null;
  if ( opt("districtMerge") ) {
    const start = pts[0];
    target = [...list].reverse().find((d) => pointInRings(start[0], start[1], d.rings)) ?? [...list].reverse().find(hit);
  }
  if ( target ) {
    target.rings = finish(boolean(C.ClipType.ctUnion, target.rings.map(toPath), sp));
  } else {
    const rings = finish(sp);
    if ( !rings.length ) return;
    list.push({ id: foundry.utils.randomID(), name: "", color: sceneConfig(canvas.scene).districtNoColor ? "none" : opt("districtColor"), border: sceneConfig(canvas.scene).districtNoBorder ? "none" : opt("districtBorder"), fill: opt("districtFill"), ...(opt("districtFill") === "dots" ? { dots: opt("districtDots") } : {}),
      opacity: opt("districtOpacity"), ink: opt("districtInk"), inkColor: opt("districtInkColor"), inkOpacity: opt("districtInkOpacity"), inkWidth: opt("districtInkWidth"),
      hover: { mode: "inherit" }, revealed: false, rings });
  }
  await save(list);
}

/**
 * Live preview of the brush options while they are being adjusted in the workspace (a slider being dragged): the ring shows `draft`
 * ({ districtSize, districtColor }) over the stored options; null ends the preview. Nothing is stored here.
 */
export function previewBrush(draft) {
  brushDraft = draft;
  if ( !cursor ) return;
  if ( draft ) drawCursor(lastPoint ?? canvas.canvasCoordinatesFromClient({ x: innerWidth / 2, y: innerHeight / 2 }));
  else if ( brushActive() && lastPoint ) drawCursor(lastPoint);
  else { cursor.clear(); lastPoint = null; }
}

// (for districts.mjs and its other parts)
export { opt, stroke, lastMove, lastPoint, brushActive, worldPoint, forgetPoint, clearBrushDraft, endBrush, drawCursor, onDown, onMove, onUp, cancelStroke, typing };
