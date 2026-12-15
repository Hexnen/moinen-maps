import { MODULE_ID } from "../config.mjs";
import * as Marks from "./marks.mjs";
import * as Places from "./places.mjs";
import * as Borders from "./borders.mjs";
import * as States from "./states.mjs";
import * as FireMod from "../fire/fire.mjs";
import { isActiveGM } from "../util/writer.mjs";
import { addDeletion, touched } from "../flag-diff.mjs";
import { ED, K, M, M0, MAP, RS, S, Z, loadId, pairAt, pinKeys, putOutStrokes, putState, redo, refresh, remark, save, scheduleSave, setZone, state, sx, sy, takeSave, tell, undo, ver, writeZones, zonePoint } from "./zones.mjs";
import { announce, borderBetween, cache, keyOfId, placeOf, placeOfDoc, zoneAtNow, zoneInfo } from "./zones-places.mjs";

/*
 * Split from zones.mjs (cleanup C7, MM-23): the play-state writes of a combat module (dev/zones-api.md 9-12) and graph(). A play write
 * puts its new state through putState and takes a pending save through takeSave (zones.mjs); zones.mjs re-exports its public names.
 */

/* ---------------------------------------------------------------- play state: writes for a combat module (dev/zones-api.md 9-12) */

const r1 = (v) => Math.round(v * 10) / 10;
const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const fail = (reason, more = {}) => ({ ok: false, reason, ...more });
let playDepth = 0, playDirty = false;
let GR = null;                       // graph(), kept until the zones change
/** (teardown) */
function dropGraph() { GR = null; }

/** Whether this client may write play state: the GM, and where several GMs are connected the active one (it alone executes combat). */
export function canWrite() {
  return !!game.user?.isGM && !!S && !!Z && isActiveGM({ orNone: true, match: "id" });
}

/** The active GM's name (the one whose client writes play state); "" when none is connected. */
export const activeGmName = () => game.users?.activeGM?.name ?? "";
/** Why a write was refused, in words for the one who tried (a result of apply() or one of its reasons). */
export function refusalText(r) {
  const reason = typeof r === "string" ? r : r?.reason ?? "other";
  const key = `MOINENMAPS.Zones.refused.${REFUSALS.includes(reason) ? reason : "other"}`;
  return game.i18n.format(key, { gm: activeGmName() || "?", reason });
}
const REFUSALS = ["notGM", "notActiveGM", "noZones", "noBorder", "noWall", "noDoor", "noZone", "noState", "noEdge", "badEdge", "badState"];

/**
 * Change the play state (border states, registry states, edges; also marks and walls on behalf of a combat action): `fn(s)` gets a
 * copy whose arrays it may replace (never change an entry in place) and returns true when it changed something. No undo step: the
 * editor's undo leaves play state alone, the caller keeps the inverse. Nothing is worked out from the lines again.
 */
function play(fn) {
  if ( !game.user.isGM || !S ) return false;
  const next = { ...S, walls: S.walls.slice(), marks: S.marks.slice(), plays: S.plays.slice(), states: S.states.slice(), edges: S.edges.slice() };
  // (edges and inverses name zones by key: the keys are written down before the first play write, as before an edit)
  pinKeys(next);
  const lines = JSON.stringify([S.walls, S.marks]);
  if ( !fn(next) ) return false;
  // (marks and walls are not play fields: an editor undo of an earlier step would put the old ones back over this write)
  if ( JSON.stringify([next.walls, next.marks]) !== lines ) undo.length = redo.length = 0;
  putState(next);
  remark(false);
  if ( playDepth ) playDirty = true; else playDone();
  return true;
}
function playDone() { refresh(); scheduleSave(); tell("edited"); announce("play"); }
/** (zones.mjs teardown) play writes of a batch still waiting to be told and saved: taken now (bughunt6 Z1) -> whether there were any */
function takePlayPending() { if ( !playDirty ) return false; playDirty = false; return true; }

/** A border named by its key ("z1|z2"), a border object, or two places: { a, b, pk, key } (ids) - null when they are not neighbours. */
function pairOf(b) {
  let ka, kb;
  if ( typeof b === "string" ) [ka, kb] = b.split("|");
  else if ( Array.isArray(b) ) { ka = placeOf(b[0])?.zone; kb = placeOf(b[1])?.zone; }
  else if ( b && typeof b.key === "string" ) [ka, kb] = b.key.split("|");
  const a = K?.idOf.get(ka), c = K?.idOf.get(kb);
  if ( a == null || c == null || a === c ) return null;
  const pk = Marks.pairKey(a, c);
  return Places.pairsOf(cache()).has(pk) ? { a, b: c, pk, key: Places.borderKey(ka, kb) } : null;
}
const wallRow = (pk) => S.walls.find(([x, y]) => pairAt(x, y) === pk) ?? null;

function opBorder(o) {
  const P = pairOf(o.border);
  if ( !P ) return fail("noBorder");
  const m = M0?.borders.get(P.pk) ?? null, prev = Borders.playOf(m);
  let next;
  if ( "play" in o || o.restore ) {
    if ( o.play && !m ) return fail("noWall");
    if ( o.play?.d != null && !m.door ) return fail("noDoor");
    next = o.restore ? null : Borders.normPlay(m, o.play);
  } else {
    const r = Borders.patchPlay(m, o);
    if ( r.error ) return fail(r.error);
    next = r.play;
  }
  const changed = JSON.stringify(next) !== JSON.stringify(prev);
  if ( changed ) play((s) => {
    s.plays = s.plays.filter(([x, y]) => pairAt(x, y) !== P.pk);
    if ( next ) s.plays.push([r1(m.x), r1(m.y), next]);
    return true;
  });
  return { ok: true, changed, inverse: { op: "border", border: P.key, play: prev }, result: borderBetween(...P.key.split("|")) };
}

function opBorderBuild(o) {
  const P = pairOf(o.border);
  if ( !P ) return fail("noBorder");
  const m = M0?.borders.get(P.pk) ?? null, row = wallRow(P.pk);
  const prevRaw = row ? copy(row.slice(2)) : null, prevPlay = Borders.playOf(m);
  let raw, nextPlay = null;
  if ( "raw" in o ) {
    raw = o.raw;
    if ( raw != null && (!Array.isArray(raw) || !Borders.KINDS[raw[0]]) ) return fail("badBorder");
    if ( raw ) { const e = Borders.cleanExt(raw[0], raw[1]); raw = e ? [raw[0], e] : [raw[0]]; }
    nextPlay = raw ? Borders.normPlay({ ...Borders.model(...raw) }, o.play) : null;
  } else {
    raw = Borders.buildFrom(m, o);
    if ( raw === undefined ) return fail("badBorder");
  }
  const changed = JSON.stringify(raw) !== JSON.stringify(prevRaw) || JSON.stringify(nextPlay) !== JSON.stringify(prevPlay);
  const at = m ?? Places.pairsOf(cache()).get(P.pk);
  if ( changed ) play((s) => {
    s.walls = s.walls.filter(([x, y]) => pairAt(x, y) !== P.pk);
    s.plays = s.plays.filter(([x, y]) => pairAt(x, y) !== P.pk);
    if ( raw ) s.walls.push([r1(at.x), r1(at.y), ...raw]);
    if ( raw && nextPlay ) s.plays.push([r1(at.x), r1(at.y), nextPlay]);
    return true;
  });
  return { ok: true, changed, inverse: { op: "borderBuild", border: P.key, raw: prevRaw, play: prevPlay }, result: borderBetween(...P.key.split("|")) };
}

const stateRow = (id) => S.states.find((row) => row[2].id === id) ?? null;
/** Give a new record its id from the scene counter ("s7", "e8"); a record that comes back with its id keeps it, and the counter
 *  stays ahead of it - an id is never given twice (an id in use is passed over: a scene saved while the counter lagged behind). */
function takeId(s, rec, letter) {
  const used = (id) => s.states.some((row) => row[2].id === id) || s.edges.some((e) => e.id === id);
  if ( !rec.id ) { do rec.id = `${letter}${s.playNext++}`; while ( used(rec.id) ); }
  else { const m = /^[se](\d+)$/.exec(rec.id); if ( m ) s.playNext = Math.max(s.playNext, Number(m[1]) + 1); }
}
/** A registry row as it is told: the state with the key of its zone (null: its zone is gone for now). */
const stateOut = ([x, y, r]) => ({ ...copy(r), zone: keyOfId(zoneAtNow(x, y)) });

function opStateAdd(o) {
  const st = o.state;
  if ( !st || typeof st !== "object" ) return fail("badState");
  let point = Array.isArray(o.point) && o.point.every(Number.isFinite) ? [o.point[0], o.point[1]] : null, at = st.at;
  if ( o.zone != null ) {
    const p = placeOf(o.zone);
    if ( !p || p.id < 0 ) return fail("noZone");
    // a spot string names the level the state holds on; a bare key names none
    if ( at == null && typeof o.zone === "string" && o.zone.includes(":") ) at = States.atOfSpot(p.spot);
    if ( !point || zoneAtNow(point[0], point[1]) !== p.id ) point = zonePoint(p.id);
  }
  if ( !point ) return fail("noZone");
  const rec = States.cleanState({ ...st, at });
  if ( !rec ) return fail("badState");
  if ( rec.id && stateRow(rec.id) ) return fail("idTaken");
  play((s) => {
    takeId(s, rec, "s");
    s.states.push([r1(point[0]), r1(point[1]), rec]);
    return true;
  });
  return { ok: true, changed: true, inverse: { op: "zoneState.remove", id: rec.id }, result: stateOut(stateRow(rec.id)) };
}
function opStateRemove(o) {
  const row = stateRow(o.id);
  if ( !row ) return fail("noState");
  const out = stateOut(row);
  play((s) => { s.states = s.states.filter((q) => q !== row); return true; });
  return { ok: true, changed: true, inverse: { op: "zoneState.add", zone: null, point: [row[0], row[1]], state: copy(row[2]) }, result: out };
}
function opStateUpdate(o) {
  const row = stateRow(o.id), patch = o.patch;
  if ( !row ) return fail("noState");
  if ( !patch || typeof patch !== "object" ) return fail("badState");
  const merged = { ...row[2] }, before = {};
  for ( const k of ["at", "level", "owner", "ends", "except", "data"] ) {
    if ( !(k in patch) ) continue;
    before[k] = copy(row[2][k]) ?? null;
    if ( patch[k] == null ) delete merged[k]; else merged[k] = patch[k];
  }
  const rec = States.cleanState(merged);
  if ( !rec ) return fail("badState");
  const changed = JSON.stringify(rec) !== JSON.stringify(row[2]);
  if ( changed ) play((s) => { s.states = s.states.map((q) => (q === row ? [q[0], q[1], rec] : q)); return true; });
  return { ok: true, changed, inverse: { op: "zoneState.update", id: o.id, patch: before }, result: stateOut(stateRow(o.id)) };
}

/** A stored edge as it is told: with `live` (it joins two zones of the map now). */
const edgeOut = (e) => ({ ...copy(e), live: ED.live.some((l) => l.id === e.id) });
function opEdgeAdd(o) {
  const e = o.edge;
  if ( !e || typeof e !== "object" ) return fail("badEdge");
  // the ends as spots: anything that names a place; `raw` keeps the spot strings as given (putting back an edge whose zone sleeps)
  const end = (w) => (o.raw && typeof w === "string" ? w : placeOf(w)?.spot ?? null);
  const a = end(e.a), b = end(e.b);
  if ( !a || !b ) return fail("noZone");
  const rec = States.cleanEdge({ ...e, a, b });
  if ( !rec ) return fail("badEdge");
  if ( rec.id && S.edges.some((q) => q.id === rec.id) ) return fail("idTaken");
  play((s) => {
    takeId(s, rec, "e");
    s.edges.push(rec);
    return true;
  });
  return { ok: true, changed: true, inverse: { op: "edge.remove", id: rec.id }, result: edgeOut(rec) };
}
function opEdgeRemove(o) {
  const e = S.edges.find((q) => q.id === o.id);
  if ( !e ) return fail("noEdge");
  const out = edgeOut(e);
  play((s) => { s.edges = s.edges.filter((q) => q !== e); return true; });
  return { ok: true, changed: true, inverse: { op: "edge.add", raw: true, edge: copy(e) }, result: out };
}

/** A zone's own marks changed for a combat action (as setZone, with the fire it paints or puts out), without an undo step. */
function opZone(o) {
  const p = placeOf(o.zone), patch = o.patch;
  if ( !p || p.id < 0 ) return fail("noZone");
  if ( !patch || typeof patch !== "object" ) return fail("badPatch");
  const own = M0?.zones.get(p.id) ?? {}, before = {};
  for ( const k of Object.keys(patch) ) before[k] = copy(own[k]) ?? null;
  // THE FIRE LAYER IN THE INVERSE (U72). A fire write also paints / puts out strokes on the fire layer; the own marks before say
  // nothing of them (a fire that was only painted has no mark: its inverse used to be { fire: null }, which repaints nothing, and
  // the inverse of a new fire put out whatever burned in the zone by then). The inverse now carries what was done there:
  //   fireLayer: { back: [the strokes put out, as they were], out: [the ids of the strokes painted] }
  // and an op that carries `fireLayer` (only the map hands those out) does exactly that on the layer - puts `out` out, gives `back`
  // back (fire.giveBack: the same strokes, growing again) - and writes the marks as given, with no painting of its own.
  if ( o.fireLayer !== undefined ) {
    const fl = o.fireLayer;
    if ( !fl || typeof fl !== "object" || !Array.isArray(fl.back ?? []) || !Array.isArray(fl.out ?? []) ) return fail("badOp");
    if ( !game.user.isGM || !S || !Z ) return fail("noZones");
    const done = { back: [], out: [] };
    putOutStrokes((fl.out ?? []).filter((id) => typeof id === "string"), done.back);
    try { done.out = FireMod.giveBack(fl.back ?? []); } catch ( err ) { console.warn(`${MODULE_ID} | zones: giving a fire back`, err); }
    const wrote = writeZones(new Map([[p.id, { ...own, ...patch }]]), null, play);
    return { ok: true, changed: wrote || done.back.length + done.out.length > 0, inverse: { op: "zone", zone: p.zone, patch: before, fireLayer: done }, result: zoneInfo(p.zone) };
  }
  const layer = { back: [], out: [] };
  const changed = setZone(p.id, patch, null, play, layer);
  const touched = layer.back.length + layer.out.length > 0;
  return { ok: true, changed: changed || touched, inverse: { op: "zone", zone: p.zone, patch: before, ...(touched ? { fireLayer: layer } : {}) }, result: zoneInfo(p.zone) };
}

/* ---- tokens: rows { id, x, y, alt, floor, air } (alt / floor / air: this module's token flags; null: not set) */

const tokenRow = (doc) => { const f = doc.flags?.[MODULE_ID] ?? {}; return { id: doc.id, x: sx(doc), y: sy(doc), alt: f.alt ?? null, floor: f.floor ?? null, air: f.air === true ? true : null }; };
function tokenUpdate(row) {
  const k = `flags.${MODULE_ID}`, u = { _id: row.id };
  if ( Number.isFinite(row.x) ) u.x = row.x;
  if ( Number.isFinite(row.y) ) u.y = row.y;
  for ( const n of ["alt", "floor", "air"] ) { if ( !(n in row) ) continue; if ( row[n] == null ) addDeletion(u, `${k}.${n}`); else u[`${k}.${n}`] = row[n]; }
  return u;
}
/**
 * Whether this client draws frames now. A tab in the background, a minimised window or a hidden pane draws none: a token's
 * movement animation never ends there, so a move made on such a client is not animated and is not waited for. The answer is
 * kept for `maxAge` ms. (No requestAnimationFrame at all: nothing to ask, taken as yes.)
 */
let framesAt = -Infinity, framesOk = true;
export async function drawsFrames(maxAge = 1000) {
  if ( typeof requestAnimationFrame !== "function" ) return true;
  if ( Date.now() - framesAt < maxAge ) return framesOk;
  framesOk = globalThis.document?.hidden === true ? false : await Promise.race([new Promise((r) => requestAnimationFrame(() => r(true))), new Promise((r) => setTimeout(() => r(false), 250))]);
  framesAt = Date.now();
  return framesOk;
}
/** The options of a token write: without animation on a client that draws no frames (unless the caller said `animate` itself). */
async function drawOptions(options = {}) {
  return "animate" in options || (await drawsFrames()) ? options : { ...options, animate: false };
}
const mayMove = (doc) => !!doc && (doc.canUserModify?.(game.user, "update") ?? doc.isOwner ?? false);
const tokenDoc = (id) => canvas.scene?.tokens.get?.(id) ?? [...(canvas.scene?.tokens ?? [])].find((d) => d.id === id) ?? null;
/**
 * Write token rows. `skipMissing`: a row whose token is no longer on the scene is left out and named in `missing` (an inverse: the
 * tokens that still exist go back; with none of them left nothing is written, `changed: false`). Without it: all or nothing.
 */
async function writeTokens(rows, options = {}, { skipMissing = false } = {}) {
  if ( !Array.isArray(rows) || !rows.every((r) => r && typeof r === "object" && typeof r.id === "string") ) return fail("badOp");
  const missing = rows.filter((r) => !tokenDoc(r.id)).map((r) => r.id);
  if ( missing.length && !skipMissing ) return fail("noToken", { missing });
  if ( missing.length ) rows = rows.filter((r) => !missing.includes(r.id));
  const docs = rows.map((r) => tokenDoc(r.id));
  if ( !docs.every(mayMove) ) return fail("notOwner");
  const before = docs.map(tokenRow);
  if ( rows.length ) {
    // (bughunt6 Z1: the scene of the rows, not whatever the canvas shows once drawOptions has waited for a frame)
    const scene = canvas.scene, opts = await drawOptions(options);
    if ( canvas.scene !== scene ) return fail("sceneChanged");
    try { await scene.updateEmbeddedDocuments("Token", rows.map(tokenUpdate), opts); }
    catch ( err ) { console.warn(`${MODULE_ID} | zones: token write`, err); return fail("error"); }
  }
  return { ok: true, changed: rows.length > 0, inverse: { op: "tokens", rows: before, skipMissing: true }, result: docs.map((d) => placeOfDoc(d)), ...(missing.length ? { missing } : {}) };
}

const OPS = {
  border: opBorder, borderBuild: opBorderBuild,
  "zoneState.add": opStateAdd, "zoneState.remove": opStateRemove, "zoneState.update": opStateUpdate,
  "edge.add": opEdgeAdd, "edge.remove": opEdgeRemove, zone: opZone
};
async function applyOne(op) {
  if ( !op || typeof op !== "object" ) return fail("badOp");
  if ( op.op === "batch" ) {
    if ( !Array.isArray(op.ops) ) return fail("badOp");
    const inv = [], results = [], gen = loadId();
    let changed = false;
    for ( let i = 0; i < op.ops.length; i++ ) {
      const r = await applyOne(op.ops[i]);
      // (bughunt6 Z1: a token write awaits; the GM may have gone to another scene meanwhile. The rest of the batch would land in THAT
      // scene's zones (the same keys z1, z2... exist there), and an undo of what was done would too: stop, and hand back the inverse
      // of what was written - the earlier play writes were saved to their own scene when it was torn down)
      if ( loadId() !== gen ) {
        if ( r.ok ) inv.push(r.inverse);
        return fail("sceneChanged", { at: i, partial: inv.length > 0, inverse: { op: "batch", ops: inv.reverse() } });
      }
      if ( !r.ok ) {
        // all or nothing: what was done is taken back, last first
        for ( const u of inv.reverse() ) await applyOne(u);
        return fail(r.reason, { at: i });
      }
      inv.push(r.inverse); results.push(r.result);
      if ( r.changed !== false ) changed = true;
    }
    return { ok: true, changed, inverse: { op: "batch", ops: inv.reverse() }, result: results };
  }
  if ( op.op === "tokens" ) return writeTokens(op.rows, { mmMove: typeof op.move === "string" ? op.move : "restore", ...(op.options && typeof op.options === "object" ? op.options : {}) }, { skipMissing: op.skipMissing === true });
  const fn = OPS[op.op];
  return fn ? fn(op) : fail("badOp");
}

/**
 * One write of play state for a combat action (the active GM's client): { ok, inverse, result, changed } or { ok: false, reason }.
 * `inverse` is an op that undoes exactly this write when given back to apply() - plain data, for an undo journal. Ops:
 *   { op: "border", border, wall?: { state, temp }, door?: { state } }        a border's state ({ restore: true }: as built)
 *   { op: "borderBuild", border, kind?, wall?: null | { armor, outer }, door?: null | { armor, state } }   build it anew
 *   { op: "zoneState.add", zone, state } | { op: "zoneState.update", id, patch } | { op: "zoneState.remove", id }
 *   { op: "edge.add", edge } | { op: "edge.remove", id }
 *   { op: "zone", zone, patch }                                               a zone's own marks (as setZone)
 *   { op: "tokens", rows: [{ id, x, y, alt, floor, air }], skipMissing? }     put tokens somewhere (the inverse of a move; the
 *                                                                             inverses the map hands out carry `skipMissing: true`:
 *                                                                             a token that is gone is left out and named in `missing`)
 *   { op: "batch", ops: [...] }                                               all or nothing, told and saved once
 * The scene is saved before the promise resolves (`save: false`: with the next save).
 */
export async function apply(op, { save: flush = true } = {}) {
  if ( !canWrite() ) return fail(!game.user?.isGM ? "notGM" : !S || !Z ? "noZones" : "notActiveGM");
  let r;
  playDepth++;
  try { r = await applyOne(op); }
  finally { playDepth--; if ( !playDepth && playDirty ) { playDirty = false; playDone(); } }
  if ( r.ok && flush && takeSave() ) await save();
  return r;
}

export const setBorderState = (border, patch = {}) => apply({ op: "border", border, ...patch });
export const buildBorder = (border, spec = {}) => apply({ op: "borderBuild", border, ...spec });
/** Put a border (or, with none named, every border) back as built: a GM action - nothing does this on its own (combat-plan 5.7 item 4). */
export function restoreBorders(border = null) {
  if ( border != null ) return apply({ op: "border", border, restore: true });
  const ops = [];
  for ( const m of M0?.borders.values() ?? [] ) if ( Borders.playOf(m) ) ops.push({ op: "border", border: Places.borderKey(keyOfId(m.a), keyOfId(m.b)), restore: true });
  return apply({ op: "batch", ops });
}
/** Whether any border is not as built (the menu offers "restore" then). */
export const bordersChanged = () => { for ( const m of M0?.borders.values() ?? [] ) if ( Borders.playOf(m) ) return true; return false; };

export const addZoneState = (zone, state) => apply({ op: "zoneState.add", zone, state });
export const updateZoneState = (id, patch) => apply({ op: "zoneState.update", id, patch });
export const removeZoneState = (id) => apply({ op: "zoneState.remove", id });
/**
 * The states of a zone as records (states.mjs): the registry's, the GM's own marks, what the map's layers show. A bare key or id:
 * every level; a spot, a place or a token: that level and the states that name no level; `anyLevel` true / false says it outright
 * (as tokensInZone). The spot string of the ground level is the bare key, so the ground level alone is asked for with
 * "z3:ground", a place, a token or { anyLevel: false }. No argument: the registry's states of the whole scene (each with `zone`,
 * the key of its zone).
 */
export function zoneStates(w = undefined, { anyLevel = null } = {}) {
  if ( !S ) return [];
  if ( w === undefined ) return S.states.map(stateOut);
  const p = placeOf(w);
  if ( !p || p.id < 0 ) return [];
  const bare = typeof w === "number" || (typeof w === "string" && !w.includes(":"));
  const at = (anyLevel ?? bare) ? null : States.atOfSpot(p.spot);
  return States.listStates(RS.get(p.id), M0?.zones.get(p.id), MAP.get(p.id), at).map((r) => ({ ...copy(r), zone: p.zone }));
}
export const zoneState = (id) => { const row = S ? stateRow(id) : null; return row ? stateOut(row) : null; };

export const addEdge = (edge) => apply({ op: "edge.add", edge });
export const removeEdge = (id) => apply({ op: "edge.remove", id });
/** Every stored edge, with `live` (it joins two zones now). The edges at a zone. */
export const edgeList = () => (S ? S.edges.map(edgeOut) : []);
export function edgesOf(w) {
  const p = placeOf(w);
  return p && p.id >= 0 ? ED.live.filter((e) => e.ids.includes(p.id)).map((e) => { const { ids, ...rest } = e; return { ...copy(rest), live: true }; }) : [];
}

/**
 * The zones and borders in the shape the combat rules library takes (C:/ipu-tactics scripts/rules/CONTRACT.md, "Zone graph"):
 *   { zones: [{ id (key), level: 0, terrain, rooftop, empty, wrecked, flammable, wreck, tags }],
 *     borders: [{ id (border key), a, b, wall: null | { armor, state }, door: null | { armor, state } }],
 *     edges: [{ id, kind, a, b (zone keys), spots: [a, b], ways }] }
 * `wreck`, `tags` and `edges` are more than the contract names. Kept until the zones change.
 */
export function graph() {
  if ( GR?.ver === ver ) return GR.data;
  const data = { zones: [], borders: [], edges: [] };
  if ( Z && K ) {
    for ( const z of Z.zones ) {
      const p = M?.zones.get(z.id) ?? {};
      data.zones.push({ id: keyOfId(z.id), level: 0, terrain: Marks.WRECK[p.terrain] ? p.terrain : null, rooftop: !!p.building && !p.wrecked, empty: !!p.empty, wrecked: !!p.wrecked, flammable: !!p.tags?.includes("flammable"), wreck: Marks.wreckOf(p), tags: Marks.tagsOf(p) });
    }
    for ( const [pk, pr] of Places.pairsOf(cache()) ) {
      const id = Places.borderKey(keyOfId(pr.a), keyOfId(pr.b)), [ka, kb] = id.split("|"), m = M?.borders.get(pk);
      data.borders.push({ id, a: ka, b: kb, ...Borders.contractOf(m?.wall ? m : null) });
    }
    for ( const e of ED.live ) data.edges.push({ id: e.id, kind: e.kind, a: keyOfId(e.ids[0]), b: keyOfId(e.ids[1]), spots: [e.a, e.b], ways: e.ways ? e.ways.slice() : null });
  }
  GR = { ver, data };
  return data;
}

// (for zones.mjs and its other parts)
export { r1, copy, fail, dropGraph, takePlayPending, play, pairOf, tokenRow, tokenUpdate, drawOptions, mayMove, tokenDoc, writeTokens };
