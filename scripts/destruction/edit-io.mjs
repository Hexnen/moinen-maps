import { MODULE_ID } from "../config.mjs";
import * as Model from "./model.mjs";
import { LIVE_PARAMS } from "./core.mjs";
import * as Pin from "./stroke-params.mjs";
import * as Trace from "../net/trace.mjs";
import * as Store from "./store.mjs";
import * as Editor from "./editor.mjs";
import * as Carry from "../tokens/carry.mjs";
import * as Cine from "./cinematic.mjs";
import * as Cin from "./cinematic-core.mjs";
import * as Timed from "./timed-core.mjs";
import { makeTk } from "../tokens/carry-core.mjs";
import { tagged } from "../own-write.mjs";
import { S, artBox, carryGeo, carryOf, cineRefresh, display, ensureState, integrity, lookOf, markEdited, maybeBlast, now, paramsChanged, rebake, scheduleBake, scheduleComposite, simplify, strokes, tell, timedTimers, toArt } from "./destruction.mjs";

/*
 * Split from destruction.mjs (cleanup C7, MM-22): the GM's edits (strokes, undo / redo, looks, paint from code), the save of the scene
 * flag and the backup restore. destruction.mjs re-exports its public names; ensureState and setEnabled stay there (they reset the bake
 * state), and the flags this file raises go through markEdited / paramsChanged.
 */

/* ---------------------------------------------------------------- editing (GM) */

/**
 * A stroke ended: `box` (mask pixels) and `stroke` { buf (levels on the whole mask grid), erase, type, a, b (scene points), path }.
 * It becomes a new stroke object at the top; nothing painted before it changes. Without `stroke.buf` (clear), only the bake follows.
 */
export function edited(box, stroke = null) {
  if ( !S ) return;
  S.rev = Model.nextRev();
  if ( box && stroke?.buf ) {
    const ab = artBox(box);
    const a = stroke.a ? toArt(stroke.a) : [(ab.x0 + ab.x1) / 2, (ab.y0 + ab.y1) / 2];
    // follows the stroke: the brush path is kept with the stroke (art px, ms since it began); the bake and the entry read it
    let path = null;
    // (a tear keeps it always: its brush path is the tear's spine)
    if ( (S.params.directional || Model.TYPES[stroke.type ?? 0] === "gash" || stroke.keepPath) && stroke.path?.length > 1 && !stroke.erase ) path = simplify(stroke.path.map(([x, y, t]) => { const [ax, ay] = toArt({ x, y }); return [Math.round(ax), Math.round(ay), Math.round(t)]; }));
    // (a preset's stroke (scripts/presets) brings its own id, its own look `pr` and keeps its path: none of these is set by the brush)
    const id = typeof stroke.id === "string" && Model.safeId(stroke.id) && !S.objects.some((o) => o.id === stroke.id) ? stroke.id : foundry.utils.randomID(10);
    const ob = Model.makeObject(stroke.buf, S.mw, box, { id, erase: !!stroke.erase, type: stroke.type ?? 0, path: path?.flat() ?? null, cause: stroke.cause || (S.params.pin ? S.params.cause : 0) || 0, pr: stroke.pr ? Pin.pinDiff({ ...Pin.PIN_DEFAULTS, ...stroke.pr }) : S.params.pin ? Pin.pinDiff(S.params) : null });
    // a token carried by the stroke: its record (tokens/carry-core.mjs; not part of the signature, so nothing re-bakes)
    const tk = stroke.carry && !stroke.erase ? carryRecord(stroke) : null;
    if ( tk ) ob.tk = tk;
    // a preset's stroke (scripts/presets): its entry start on the shared clock and its firing (timed-core.mjs; not part of the signature)
    const at = Timed.cleanAt(stroke.at), ps = Timed.cleanPs(stroke.ps);
    if ( at !== null && !ob.k ) ob.at = at;
    if ( ps && !ob.k ) ob.ps = ps;
    ob.s = Model.nextSeq(S);                         // its place in the order (layout 3 stores the strokes key by key)
    // CINEMATIC: with the mode on (and the stroke in its scope) the stroke is STAGED: baked now, on screen at the show (cinematic.mjs); nothing about its pixels changes
    if ( !ob.k && Cin.stagedNow(S.params.cinematic, { k: ob.k, tk: ob.tk, p: Cin.flatPath(stroke.path, toArt) }, Cine.killed()) ) {
      const b = stroke.a && stroke.b ? toArt(stroke.b) : null;
      ob.cin = Cin.stampOf(S.objects, now(), stroke.a ? a : null, b ? [b[0] - a[0], b[1] - a[1]] : null);
    }
    S.objects = [...(S.objects ?? []), ob];
    redoStack.length = 0;
    Model.compositeOver(S, ob);       // (the mask holds the strokes before it; the live stroke already drew itself there)
    strokes.push({ box: ab, a, b: stroke.b ? toArt(stroke.b) : null, path, id });
    if ( tk ) expectCarry(ob, !!ob.cin);
  }
  markEdited();
  scheduleBake(); scheduleSave();
  tell("edited");
}

/** The `tk` of a stroke that was dragged from a token: where the token starts and ends, the path in art px (thinned). */
function carryRecord(stroke) {
  const pts = stroke.path?.length > 1 ? simplify(stroke.path.map(([x, y, t]) => { const [ax, ay] = toArt({ x, y }); return [Math.round(ax), Math.round(ay), Math.round(t)]; })) : null;
  const { ends, superhero } = stroke.carry, snap = stroke.carry.snap && !stroke.carry.free, r = Model.sceneRect();      // ("ignore the grid" beats snapping)
  // a token an earlier stroke is still about to carry (its bake has not finished): it is grabbed (and ploughs, and is ploughed) where that stroke puts it
  const pp = Carry.predicted(stroke.carry.grab.id), grab = pp ? { ...stroke.carry.grab, x0: pp.x, y0: pp.y } : stroke.carry.grab;
  const snapFn = snap ? (x, y, w, h) => { const c = canvas.grid.getSnappedPoint({ x: x + w / 2, y: y + h / 2 }, { mode: CONST.GRID_SNAPPING_MODES.CENTER }); return [c.x - w / 2, c.y - h / 2]; } : null;
  const tk = makeTk({ grab, a: stroke.a, b: stroke.b ?? stroke.a, path: pts, ends, rect: r, snap: snapFn });
  // SUPERHERO: the tokens it ploughs through, computed once from the scene as it is now (tokens/plough-core.mjs; part of `tk`, so it changes no pixel and no chunk id)
  if ( tk && superhero && game.user.isGM ) {
    try { const hit = Carry.ploughOf(tk, { geo: carryGeo(), snap: snapFn ? { grid: canvas.grid.size, fn: snapFn } : null, rect: r }); if ( hit.length ) tk.hit = hit; }
    catch ( err ) { console.warn("moinen-maps | superhero: the plough failed (the token is carried alone)", err); }
  }
  return tk;
}

/** A stroke that carries a token should enter (and with it the carry); if its entry never does (nothing to show, a failed bake), the carry plays on its own. */
function expectCarry(ob, staged = false) {
  const id = ob.id, scene = canvas.scene;
  Carry.expect(id, ob.tk, staged);
  if ( staged ) return;                               // (a staged stroke's carry plays in its show, cinematic.mjs)
  setTimeout(() => { if ( canvas.scene === scene && S?.objects?.some((q) => q.id === id) && !Carry.started(id) ) Carry.play({ objId: id, tk: ob.tk, start: performance.now(), k: 1, delay: 0, geo: carryGeo(), real: true }); }, 12000);
}

/**
 * The cause of one stroke object (0: unspecified, it follows the scene default). Only that stroke bakes again (its hash holds its
 * cause); everything else stays exactly as it was. The new look fades over the old one.
 */
export function setObjectCause(id, cause) {
  if ( !S || !game.user.isGM ) return false;
  const i = (S.objects ?? []).findIndex((o) => o.id === id);
  if ( i < 0 || S.objects[i].k ) return false;
  const c = Model.causeOf(cause);
  if ( (S.objects[i].c | 0) === c ) return false;
  S.objects = S.objects.map((o, k) => k === i ? Model.withCause(o, c) : o);
  Model.composite(S);
  S.rev = Model.nextRev();
  markEdited();
  scheduleBake(60); scheduleSave();
  tell("edited");
  return true;
}

let lookNoticeShown = false;
export function setParams(patch) {
  if ( !game.user.isGM ) return;
  const before = S?.params ?? Model.PARAM_DEFAULTS;
  const next = Model.cleanParams({ ...before, ...patch });
  // nothing really changed (a control echoing the stored value): no state, no bake, no save, no hook
  const changed = Object.keys(patch).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k]));
  if ( !changed.length ) return;
  if ( !S ) ensureState();
  S.params = next;
  // (once per session, when strokes already exist: a look setting reaches only the strokes painted from now on)
  if ( S.params.pin && !lookNoticeShown && S.objects?.length && changed.some((k) => k !== "cause" && Pin.PIN_SET.has(k)) ) { lookNoticeShown = true; ui.notifications?.info(game.i18n.localize("MOINENMAPS.Destr.lookNewOnlyNotice")); }
  // (a scene that pins: the look settings are the strokes' own, a change reaches the strokes painted from now on - nothing bakes)
  const live = changed.every((k) => LIVE_PARAMS.has(k) || (S.params.pin && Pin.PIN_SET.has(k)));
  display?.setIdle(S.params.idle, S.params.fxWho); display?.setLook(lookOf(S.params));
  if ( changed.includes("cinematic") ) { cineRefresh(); if ( game.user.isGM ) scheduleComposite(3000); }
  if ( !live ) { paramsChanged(); scheduleBake(250); }
  scheduleSave(); tell("params");
}

/**
 * "Apply to existing strokes": the Look settings as they are now become those of the given strokes (`ids`; null: every stroke, or the
 * ones in `scope`). Only a stroke whose settings really change is baked again - the one explicit way an old stroke takes a new setting.
 * Returns how many strokes changed.
 */
export function applyParams(ids = null) {
  if ( !S || !game.user.isGM ) return 0;
  if ( !S.params.pin ) Model.pinStrokes(S);
  const pr = Pin.pinDiff(S.params), cause = Model.causeOf(S.params.cause), want = ids ? new Set(ids) : null;
  let n = 0;
  S.objects = (S.objects ?? []).map((o) => {
    if ( o.k || (want && !want.has(o.id)) ) return o;
    if ( Pin.samePr(o.pr, pr) && (o.c | 0) === cause ) return o;
    n++; return Model.withPin(o, pr, cause);
  });
  if ( !n ) return 0;
  Model.composite(S);
  S.rev = Model.nextRev(); markEdited();
  paramsChanged(); scheduleBake(60); scheduleSave(); tell("edited"); tell("params");
  Trace.event("apply-params", { n });
  return n;
}

export function newVariation() {
  if ( !S ) return;
  S.seed = 1 + Math.floor(Math.random() * 99998);
  paramsChanged(true);
  scheduleBake(50); scheduleSave(); tell("params");
}
export function clearAll() {
  if ( !S ) return;
  redoStack.length = 0;
  for ( const o of S.objects ?? [] ) S.dropOk?.add(o.id);          // on purpose: the save may delete them all (no snapshot)
  S.objects = []; Model.composite(S);
  Cine.reset();
  Carry.cancelAll();
  edited(null);
  Editor.refreshOverlay();
}

/** Strokes taken back with undo, newest last ({ S, o }: the state they belong to). A new stroke, Clear all or another scene empties it. */
const redoStack = [];

/** Redo: the stroke the last undo took back comes again (as it was stored: same id, place and settings), and enters like a new one. */
export function redoLast() {
  while ( redoStack.length && redoStack.at(-1).S !== S ) redoStack.pop();
  if ( !S || !redoStack.length ) return false;
  let { o } = redoStack.pop();
  if ( S.objects.some((q) => q.id === o.id) ) return false;
  if ( o.tk ) o = { ...o, tk: { ...o.tk, rd: Date.now() } };       // (a redone carry: the mark that makes every other client play the carry too)
  // (after the strokes placed before it: with a preset's strokes painted since the undo it goes under them, as a reload would put it)
  const at = Timed.redoIndex(S.objects, o);
  if ( at === S.objects.length ) { S.objects = [...S.objects, o]; Model.compositeOver(S, o); }
  // (PERF: under later strokes only its own box changes - compositeBox redraws exactly that box in order, the same mask as a full
  // composite; a full one per redo made 40 redos ~9x slower than 40 undos)
  else { S.objects = [...S.objects.slice(0, at), o, ...S.objects.slice(at)]; Model.compositeBox(S, { x0: o.x0, y0: o.y0, x1: o.x0 + o.w - 1, y1: o.y0 + o.h - 1 }); }
  const box = { x0: o.x0, y0: o.y0, x1: o.x0 + o.w - 1, y1: o.y0 + o.h - 1 }, ab = artBox(box);
  if ( !o.k ) strokes.push({ box: ab, a: [(ab.x0 + ab.x1) / 2, (ab.y0 + ab.y1) / 2], b: null, path: null, id: o.id });
  S.rev = Model.nextRev(); markEdited();
  scheduleBake(); scheduleSave(); tell("edited");
  Editor.refreshOverlay(box);
  if ( carryOf(o.id) && !Cine.isPending(o.id) ) Carry.play({ objId: o.id, tk: o.tk, start: performance.now(), k: 1, delay: 0, geo: carryGeo(), real: true });   // (redone: the token is carried again; a staged stroke waits for its show)
  else if ( carryOf(o.id) ) Carry.expect(o.id, o.tk, true);
  return true;
}

/** Undo: the last stroke object goes; everything painted before it stays exactly as it was. */
export function undoLast() {
  if ( !S?.objects?.length ) return false;
  // (a preset's strokes are the preset's: its own undo takes the whole firing back - scripts/presets; the brush's undo skips them)
  const i = Timed.lastUndoable(S.objects);
  if ( i < 0 ) return false;
  const gone = S.objects[i];
  S.dropOk?.add(gone.id);                                           // on purpose (several undos within one save pause: each one)
  redoStack.push({ S, o: gone });                                   // (Ctrl+Shift+Z / Ctrl+Y: redoLast; a new stroke empties it)
  if ( redoStack.length > 100 ) redoStack.shift();
  S.objects = i === S.objects.length - 1 ? S.objects.slice(0, -1) : S.objects.filter((_, k) => k !== i);
  if ( gone.tk ) Carry.undo(gone.tk, gone.id);                       // (a carried token goes back to where it was grabbed)
  Model.compositeBox(S, { x0: gone.x0, y0: gone.y0, x1: gone.x0 + gone.w - 1, y1: gone.y0 + gone.h - 1 });     // (only its box changes)
  edited(null);
  Editor.refreshOverlay({ x0: gone.x0, y0: gone.y0, x1: gone.x0 + gone.w - 1, y1: gone.y0 + gone.h - 1 });
  return true;
}

/**
 * Take strokes away by id (GM; a preset's undo): they go from the state and the next save; on every client their areas fade out (a
 * preset's stroke dissolves pixel by pixel, display.dropsOut), what lies under them stays as it was. A carried token goes back. -> how many.
 */
export function removeStrokes(ids) {
  if ( !S || !game.user.isGM ) return 0;
  const want = new Set(Array.isArray(ids) ? ids : [ids]);
  const gone = (S.objects ?? []).filter((o) => want.has(o.id));
  if ( !gone.length ) return 0;
  for ( const o of gone ) {
    S.dropOk?.add(o.id);                                            // on purpose: the save deletes them (no snapshot)
    if ( o.tk ) Carry.undo(o.tk, o.id);
    clearTimeout(timedTimers.get(o.id)); timedTimers.delete(o.id);
  }
  S.objects = S.objects.filter((o) => !want.has(o.id));
  for ( const o of gone ) Model.compositeBox(S, { x0: o.x0, y0: o.y0, x1: o.x0 + o.w - 1, y1: o.y0 + o.h - 1 });
  edited(null);
  Editor.refreshOverlay();
  return gone.length;
}

/**
 * Paint one stroke from code (GM; scripts/presets): `discs` [[x, y, r, level?], ...] (scene px) and/or `mask` (a full-grid byte mask
 * of the scene's state, levels as the brush writes them), `type`, `level` (the discs' default), `cause`, `path` [[x, y, ms], ...]
 * (scene px; kept: the entry runs along it), `pr` its own look, `at` its entry start on the shared clock, `ps` its firing, `id` its
 * own id, `a` / `b` its start / end (scene px). The save follows as for a brush stroke (saveNow to write it at once). -> its id, or null.
 */
export function paintStroke({ discs = null, mask = null, type = "blast", level = 2, cause = 0, path = null, pr = null, at = null, ps = null, id = null, a = null, b = null } = {}) {
  if ( !game.user.isGM || !canvas.scene ) return null;
  const s = ensureState();
  const t = typeof type === "string" ? Math.max(0, Model.TYPES.indexOf(type)) : (type | 0) & 7;
  const buf = { mask: new Uint8Array(s.mw * s.mh), mw: s.mw, mh: s.mh, mpx: s.mpx };
  let box = null;
  const grow = (q) => { if ( q ) box = box ? { x0: Math.min(box.x0, q.x0), y0: Math.min(box.y0, q.y0), x1: Math.max(box.x1, q.x1), y1: Math.max(box.y1, q.y1) } : q; };
  if ( mask instanceof Uint8Array && mask.length === buf.mask.length ) {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for ( let i = 0; i < mask.length; i++ ) if ( mask[i] & 3 ) { buf.mask[i] = mask[i]; const x = i % s.mw, y = (i - x) / s.mw; if ( x < x0 ) x0 = x; if ( x > x1 ) x1 = x; if ( y < y0 ) y0 = y; if ( y > y1 ) y1 = y; }
    if ( x1 >= 0 ) grow({ x0, y0, x1, y1 });
  }
  for ( const d of Array.isArray(discs) ? discs : [] ) {
    const [x, y, r, lv] = d ?? [];
    if ( ![x, y, r].every(Number.isFinite) || r <= 0 ) continue;
    grow(Model.stamp(buf, x, y, r, { mode: "raise", level: Math.max(1, Math.min(3, Math.round(Number.isFinite(lv) ? lv : level))), type: t }));
  }
  if ( !box ) return null;
  const pts = Array.isArray(path) ? path.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [p[0], p[1], Number.isFinite(p[2]) ? p[2] : 0]) : [];
  const pt = (p) => (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? { x: p[0], y: p[1] } : p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null);
  const A = pt(a) ?? (pts.length ? { x: pts[0][0], y: pts[0][1] } : null), B = pt(b) ?? (pts.length > 1 ? { x: pts.at(-1)[0], y: pts.at(-1)[1] } : null);
  const n = S.objects.length;
  edited(box, { id, buf: buf.mask, erase: false, type: t, cause: Model.causeOf(cause), a: A, b: B, path: pts.length > 1 ? pts : null, keepPath: pts.length > 1,
    pr: pr && typeof pr === "object" ? pr : undefined, at, ps });
  Editor.refreshOverlay();
  return S.objects.length > n ? S.objects.at(-1).id : null;
}

/** Everyone sees every piece break again, at the same moment. */
export async function detonate() {
  if ( !S || !game.user.isGM ) return;
  S.blast = { id: foundry.utils.randomID(), t: now() + 350, box: null };
  await save();
  maybeBlast();
}

let saveFor = null;                  // the scene a pending save belongs to
let saveTimer = 0;
// saves of this GM on their way to the server (save() / flushSave between scene.update and its answer): they count as pending too
let savesInFlight = 0;
/** (teardown) a save on its timer goes (flushSave wrote it, when it could) */
function stopSave() { clearTimeout(saveTimer); saveTimer = 0; }
function scheduleSave(ms = 700) {
  clearTimeout(saveTimer);
  saveFor = canvas.scene;
  saveTimer = setTimeout(() => { saveTimer = 0; save(); }, ms);
}

/** A save still pending (a scene switch within the pause, the page going away): written now, to the scene it belongs to. */
function flushSave() {
  if ( !saveTimer || !S || !game.user.isGM || !saveFor ) return;
  clearTimeout(saveTimer); saveTimer = 0;
  const scene = saveFor, upd = Store.flagUpdate(S, scene);
  saveFor = null;
  if ( !Object.keys(upd).length ) return;
  savesInFlight++;
  const St = S;
  scene.update(upd, tagged()).then(() => Store.committed(St, upd), (err) => console.warn(`${MODULE_ID} | destruction: could not save`, err)).finally(() => { savesInFlight = Math.max(0, savesInFlight - 1); });
}

export async function save(extra = null) {
  if ( !S || !game.user.isGM || !canvas.scene ) return;
  clearTimeout(saveTimer); saveTimer = 0;
  // (`extra`: other keys written in the SAME update - a preset firing writes its fire strokes, its record and its damage at once)
  const St = S, mine = Store.flagUpdate(S, canvas.scene), upd = extra ? { ...mine, ...extra } : mine;
  if ( !Object.keys(upd).length ) return;                            // nothing changed: no write
  savesInFlight++;
  try { await canvas.scene.update(upd, tagged()); Store.committed(St, mine); } finally { savesInFlight = Math.max(0, savesInFlight - 1); }
  if ( Store.snapshotIn(upd) ) integrity(canvas.scene);               // a drop nobody asked for: say it (the snapshot is in the scene)
}

/* ---------------------------------------------------------------- API */

/**
 * Bring back strokes kept in the scene: `from` "v3" (the snapshot taken before a save dropped strokes nobody undid), "v2" (the copy
 * of the layout-2 array, written once with the scene's first layout-3 save) or "auto" (the snapshot when there is one). "merge"
 * (default): every kept stroke the scene lacks comes back after the strokes there are (nothing current is touched); "replace": the
 * scene's strokes become exactly the kept ones (strokes painted since are dropped - use only on purpose). Returns how many came back.
 */
export async function restoreBackup({ mode = "merge", from = "auto" } = {}) {
  if ( !game.user.isGM || !canvas.scene ) return 0;
  const s = ensureState(), back = Store.backupObjects(canvas.scene, s, from);
  if ( !back?.length ) { ui.notifications.warn(game.i18n.localize("MOINENMAPS.Destr.noBackup")); return 0; }
  const replace = mode === "replace";
  const have = new Set((replace ? [] : s.objects).map((o) => o.id));
  const add = back.filter((o) => !have.has(o.id));
  if ( replace ) for ( const o of s.objects ) s.dropOk?.add(o.id);
  else { let next = Model.nextSeq(s); for ( const o of add ) o.s = next++; }     // after the strokes there are, in their own order
  s.objects = replace ? add : [...s.objects, ...add];
  Model.composite(s); s.rev = Model.nextRev();
  markEdited();
  await save();
  integrity(canvas.scene);
  rebake(); Editor.refreshOverlay(); tell("edited");
  return add.length;
}

/** What a scene keeps (see restoreBackup): { v2: { at, n, ids }, v3: { at, n, gone } } (null where there is none). */
function backups(scene = canvas.scene) {
  const F = scene?.flags?.[MODULE_ID] ?? {}, B2 = F[Store.BACKUP], B3 = F[Store.SNAPSHOT];
  return { v2: B2 ? { at: B2.at, n: B2.n, ids: (B2.o ?? []).map((o) => o?.id) } : null, v3: B3 ? { at: B3.at, n: B3.n, gone: B3.gone ?? [] } : null };
}

// (for destruction.mjs and its other parts)
export { saveTimer, savesInFlight, stopSave, scheduleSave, flushSave, backups };
