import { MODULE_ID } from "../config.mjs";
import { api as moduleApi } from "../attrs.mjs";
import * as Model from "./model.mjs";
import * as Geo from "./geometry.mjs";
import { ZoneDisplay, numeral } from "./display.mjs";
import { passageMarks } from "./place.mjs";
import { preset, presets, zonesText } from "./presets.mjs";
import * as Editor from "./editor.mjs";
import { arrivalWork } from "../arrival.mjs";
import { nextFrame } from "../net/reveal.mjs";
import * as Styles from "./styles.mjs";
import * as Marks from "./marks.mjs";
import * as Link from "./link.mjs";
import * as Keys from "./keys.mjs";
import * as Places from "./places.mjs";
import * as Borders from "./borders.mjs";
import * as States from "./states.mjs";
import * as Moves from "./moves.mjs";
import { quake, stopQuakes } from "./quake.mjs";
import * as FireMod from "../fire/fire.mjs";
import { sharedNow } from "../shared-clock.mjs";
import * as WaterMod from "../water/water.mjs";
import * as DestMod from "../destruction/destruction.mjs";
import { interactApi, registerInteract } from "./interact.mjs";
import { boardApi, registerBoard, flashToken } from "./board.mjs";
import { methodOf, byHandOf } from "./room.mjs";
import { saveGate, tagged, fromHere, KEY as PAGE_KEY } from "../own-write.mjs";
import { esc } from "../util/html.mjs";
import { isActiveGM } from "../util/writer.mjs";
import { del, addDeletion, touched } from "../flag-diff.mjs";
import { getSetting } from "../setting-cache.mjs";
import { altBadge, altBadges, altCost, altOf, floorOf, hasLifeSupport, onTokenHUD, rawAlt, setAltitude, setFloor, zoneOfToken } from "./zones-altitude.mjs";
import { announce, borderBetween, bordersOf, cache, dropPlaces, dropToken, keyOfId, nameOf, placeOf, prime, setLevel, syncToken, titleOf, tokensInZone, zoneAtNow, zoneInfo, zonesWithin } from "./zones-places.mjs";
import { activeGmName, addEdge, addZoneState, apply, buildBorder, canWrite, copy, drawsFrames, dropGraph, edgeList, edgesOf, graph, pairOf, play, r1, refusalText, removeEdge, removeZoneState, restoreBorders, setBorderState, takePlayPending, updateZoneState, zoneState, zoneStates } from "./zones-play.mjs";
import { FREE, TACT, beforeStep, forcedChain, freeSpot, move, moveCost, moveToZone, onFreePlaced, onPreUpdateToken, plan, planAlong, reach, tactical, trackAlt } from "./zones-move.mjs";
import { onTheatre } from "../util/theatre.mjs";

/**
 * Zones of the open scene. The GM draws loose pencil lines (scripts/zones/editor.mjs); every area the lines close off is a zone
 * (scripts/zones/geometry.mjs). Zones count movement the Year Zero way: the distance between two tokens is the number of zone
 * borders on the shortest route. The scene's preset (scripts/zones/presets.mjs) says what a distance costs: the badges of a selected
 * token's surroundings and the token ruler's label show it.
 *
 * Inside the Zones workspace section the GM sees the raw pencil lines; everywhere else (and for players) only the finished zones.
 * Public API: `game.modules.get("moinen-maps").api.zones`. Hook "moinenMapsZones" with ("loaded" | "edited" | "params" | "section").
 *
 * For other modules (a combat engine): stable zone keys (keys.mjs), places in three dimensions, the two distances, routes and
 * borders as data (places.mjs), and the hook "moinenMapsZoneEvent" (type, payload) - a token entered / left a zone, a zone's or a
 * border's state changed. All of it is described in dev/zones-api.md.
 *
 * Package M2 (same file, "play state" and "movement" below): borders as a wall with an optional door, each with its own Armor and
 * state (borders.mjs); the zone-state registry and temporary edges (states.mjs); a write path for the active GM's client where
 * every write returns its inverse (`apply`); movement from a mover profile, a listener asked before every step of a move, group
 * and forced moves, free spots, cost confirmation on a dragged token (moves.mjs). The map stores, reports and draws; what a state,
 * a wall or a step DOES to a character is the combat module's.
 */

let wreckedBefore = null;   // the zones wrecked at the last relink (null: just loaded - nothing quakes)
let S = null, Z = null, M = null, M0 = null, LS = null, MAP = new Map(), linkTimer = 0, display = null, saveTimer = 0, inSection = false, hover = -1, hoverRaf = 0, hoverAt = null;
let saveSceneId = null, lastSaved = "";
// (bughunt6 Z1) counts every load of the zones (a canvasReady): an async play write sees by it that the scene changed under it
let loadGen = 0, loadedSceneId = null;
export const loadId = () => loadGen;
// K: the zones' stable keys now (keys.mjs resolve); ver: counts every change of the zones or their marks (what caches hang on);
// TP: token id -> { stamp, place }; LAST: token id -> the place last told (QC, SNAP: zones-places.mjs; GR: zones-play.mjs)
// RS: the registry's states laid onto the zones (zone id -> [state]); ED: the temporary edges that join zones now ({ live, links })
let K = null, ver = 0, RS = new Map(), ED = { live: [], links: new Map() };
const TP = new Map(), LAST = new Map();
export const EVENT_HOOK = "moinenMapsZoneEvent";
const undo = [], redo = [];
const UNDO_MAX = 60;
/** (zones-play.mjs) a play write's new state */
function putState(next) { S = next; }
/** (zones-play.mjs) a save waiting on its timer is taken now: -> whether there was one */
function takeSave() { if ( !saveTimer ) return false; clearTimeout(saveTimer); saveTimer = 0; return true; }

export const tell = (kind) => Hooks.callAll("moinenMapsZones", kind);
export const state = () => S;
export const zones = () => Z;
/** The marks laid onto the zones now: { borders: Map pair -> {kind, x, y, a, b}, zones: Map id -> props } - the GM's own marks with what
 *  the map's layers say on top (link.mjs). `ownMarks` only the GM's, `mapStates` only the layers' (id -> props). */
export const marks = () => M;
export const ownMarks = () => M0;
export const mapStates = () => MAP;
/** A zone's name as the map writes it (1, I or A: the look's numeral format). */
export const zoneName = (id) => numeral(id + 1, look()?.numFormat ?? "arabic");
/** The numeral format the map writes zone numbers in now: "arabic" | "padded" | "roman" | "letters" | "kanji". */
export const numberFormat = () => look()?.numFormat ?? "arabic";
/** A number as the map writes zone numbers (`format`: one of Model.NUM_FORMATS; default: the format in force). null: not a number from 1. */
export const numeralOf = (n, format = null) => { const v = Math.floor(Number(n)); return Number.isFinite(v) && v >= 1 ? numeral(v, Model.NUM_FORMATS.includes(format) ? format : numberFormat()) : null; };
export const editing = () => inSection && !!game.user?.isGM;
export const gridSize = () => canvas.dimensions?.size ?? canvas.grid?.size ?? 100;
const sceneRect = () => { const r = canvas.dimensions?.sceneRect; return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; };

/* ---------------------------------------------------------------- settings */

function registerSettings() {
  const R = (k, type, def, onChange) => game.settings.register(MODULE_ID, k, { scope: "client", config: false, type, default: def, onChange });
  R("zonesDistances", Boolean, true, () => { refresh(); tell("params"); });
  R("zonesEraser", Number, 0.5, () => tell("params"));
  R("zonesRuler", Boolean, true, () => tell("params"));
  R("zonesQuake", Boolean, true);
  // world defaults: look presets saved by the GM, the default look preset and movement preset (scenes may pick their own)
  const W = (k, type, def) => game.settings.register(MODULE_ID, k, { scope: "world", config: false, type, default: def, onChange: () => { refresh(); tell("params"); } });
  W("zonesStyles", Object, { list: [] });
  W("zonesStyleDefault", String, "classic");
  W("zonesPresetDefault", String, "invincible");
  // zone states read from the fire, destruction and water layers (and fires of the zones painted on the fire layer)
  game.settings.register(MODULE_ID, "zonesLink", { scope: "world", config: false, type: Boolean, default: true, onChange: () => { relink(); refresh(); tell("params"); announce("layers"); } });
}
export const setting = (k, d) => getSetting(k, d);

/** The look in force on this scene: its own ("custom"), a look preset it picked, or the world's default; "who" is always its own. */
export function look() {
  if ( !S ) return null;
  const from = S.lookFrom ?? Styles.worldStyle();
  if ( from === "custom" ) return S.look;
  const st = Styles.style(from) ?? Styles.style("classic");
  return Model.cleanLook({ ...st.look, who: S.look.who });
}
/** The movement preset in force: the scene's own pick or the world's default. */
export function movePreset() {
  const id = S?.preset ?? Styles.worldPreset();
  return preset(id) ? id : "invincible";
}

/* ---------------------------------------------------------------- the zones of the lines */

/**
 * PERF (perf-arrival, 2026-11-09): the zones worked out from the same lines are the same (buildZones is pure, its result is never
 * changed): the last few are kept by their input, with their sample points, so a scene seen before in this session skips the geometry
 * in its canvasReady (street: ~20 ms in node, x2-4 on a slow client).
 */
const built = new Map(), BUILT_MAX = 6;
function rebuild() {
  const g = gridSize();
  // smoothing works on screen-sized steps of the line (scene pixels), so it looks the same on small- and large-grid maps
  const step = Math.max(3, Math.min(g * 0.15, 12));
  const edge = sceneRect();
  const key = S && S.strokes.size ? JSON.stringify([g, step, S.smooth, S.snap, edge, [...S.strokes.values()]]) : null;
  let hit = key ? built.get(key) : null;
  if ( hit ) { built.delete(key); built.set(key, hit); Z = hit.Z; }
  else {
    const lines = S ? [...S.strokes.values()].map((p) => Geo.smoothLine(p, S.smooth, step)) : [];
    // a zone is at least one grid square; the scene's edge closes zones where lines reach it
    Z = S && S.strokes.size ? Geo.buildZones(lines, { snap: S.snap * g, merge: 0.5, minArea: g * g, edge }) : null;
    if ( key ) { built.set(key, hit = { Z, LS: null }); if ( built.size > BUILT_MAX ) built.delete(built.keys().next().value); }
  }
  // walls and zone marks keep to the border / zone their point lies on, whatever the zones are numbered now
  LS = hit?.LS ?? null;
  remark();
  if ( hit && LS && hit.Z === Z ) hit.LS = LS;
}
/**
 * The marks, keys, registry states and edges laid onto the zones as they are (no geometry is worked out again). `readLayers` false:
 * what the map's layers show is kept as it was read last (a change of play state does not change the layers).
 */
function remark(readLayers = true) {
  M0 = Marks.resolve(Z, S?.walls, S?.marks, zoneAtNow, markTol(), S?.plays);
  K = Keys.resolve(Z, S?.keys, S?.keyNext, zoneAtNow);
  RS = Z ? States.resolveStates(S?.states, zoneAtNow) : new Map();
  ED = Z ? States.resolveEdges(S?.edges, (key) => K.idOf.get(key) ?? -1) : { live: [], links: new Map() };
  relink(readLayers);
}

/* ---------------------------------------------------------------- states from the map's layers (fire, destruction, water) */

/** What the layers hold now, in the form link.mjs reads. */
function layers() {
  const rect = canvas.dimensions?.sceneRect ?? { x: 0, y: 0 };
  let fire = null, water = null, dest = null;
  try { fire = FireMod.list(); } catch {}
  try { const w = WaterMod.state(); if ( w?.masks && w.enabled !== false ) water = { px: w.px, w: w.w, h: w.h, masks: w.masks, rect }; } catch {}
  try { const d = DestMod.state(); if ( d?.mask ) dest = { mask: d.mask, mw: d.mw, mh: d.mh, mpx: d.mpx, rect }; } catch {}
  return { fire, water, dest };
}
export const linkOn = () => setting("zonesLink", true) !== false;
/** The GM's marks with the layers' states on top. */
function relink(readLayers = true) {
  ver++;
  if ( readLayers ) MAP = new Map();
  if ( readLayers && Z && linkOn() ) {
    LS ??= Link.samplesOf(Z, (x, y) => Geo.zoneAt(Z, x, y), gridSize() / 4);
    try { MAP = Link.derive(LS, layers()); } catch ( err ) { console.warn(`${MODULE_ID} | zones: reading the layers`, err); }
  }
  const zones = new Map(M0?.zones ?? []);
  // the registry's states that the map knows how to show read as zone properties (states.mjs propsOf)
  for ( const [id, recs] of RS ) { const p = States.propsOf(recs); if ( Object.keys(p).length ) zones.set(id, States.mergeProps(zones.get(id), p)); }
  for ( const [id, p] of MAP ) zones.set(id, Link.merge(zones.get(id), p));
  M = { borders: M0?.borders ?? new Map(), zones };
  // a zone that has just become wrecked quakes (on every client: each one sees the marks or the layer change)
  // (remembered as scene points, not zone ids: editing the lines renumbers the zones; at most 3 at once, only where zones show)
  const wrecked = [...zones].filter(([, p]) => p?.wrecked).map(([id]) => id);
  if ( wreckedBefore && Z && setting("zonesQuake", true) !== false && visibleToMe() ) {
    const was = new Set(wreckedBefore.map(([x, y]) => Geo.zoneAt(Z, x, y)));
    let n = 0;
    for ( const id of wrecked ) if ( !was.has(id) && n < 3 ) {
      const z = Z.zones.find((q) => q.id === id);
      if ( z ) { n++; quake(z, { grid: gridSize(), inside: (x, y) => Geo.zoneAt(Z, x, y) === id }); }
    }
  }
  wreckedBefore = Z ? wrecked.map((id) => Z.zones.find((q) => q.id === id)?.label).filter(Boolean).map((l) => [l.x, l.y]) : null;
}
/** A layer changed: read it again (debounced: a stroke may fire several hooks). */
function onLayer(kind) {
  if ( !S || !["edited", "loaded", "gone"].includes(kind) ) return;
  clearTimeout(linkTimer);
  linkTimer = setTimeout(() => {
    linkTimer = 0;
    if ( !S ) return;
    // PERF (ultra1-zones): fire, smoke, dust and destruction change many times a second under heavy use, the zone states they give
    // seldom do: when the layers say the same as before, nothing to draw or tell (the marks M are made again only from the same parts)
    const before = mapKey(MAP), Mb = M, vb = ver;
    relink();
    if ( Mb && mapKey(MAP) === before ) { M = Mb; ver = vb; return; }
    // (the new icon rows first, a slice a frame: a scene's layers coming in gave many zones their state icons at once, 120 ms on
    // ZZ-ultra; display.mjs ICONS MADE AHEAD)
    iconsFirst(() => { refresh(); tell("linked"); announce("layers"); });
  }, 150);
}
const mapKey = (m) => JSON.stringify([...m]);
/** fn() once the icon rows the next render shows are made (a slice a frame; at once without a display that shows). */
function iconsFirst(fn) {
  const d = display;
  const step = () => {
    if ( display !== d ) return;
    if ( !display || !visibleToMe() || display.prebuildIcons(Z, M, { editing: editing(), terrainText: wreckText }) ) fn();
    else nextFrame().then(step);
  };
  step();
}

/**
 * Put out the fire painted in ONE zone (the fire layer lets it sink and smoke away), and only there (D205: the fire roll is per zone).
 * A stroke burning only here goes out whole; a stroke that also makes other zones burn is cut with erasers over this zone (link.mjs
 * putOutPlan). `layer` ({ back, out }, setZone): the strokes put out, as they were, go to `back`; the erasers painted to `out` (the
 * inverse puts an eraser out: the fire under it grows back). -> how many strokes went out or were cut.
 */
function putOutMap(id, layer = null) {
  if ( !LS ) return 0;
  let plan;
  try { plan = Link.putOutPlan(LS, id, FireMod.list(), gridSize() / 4); } catch ( err ) { console.warn(`${MODULE_ID} | zones: putting a fire out`, err); return 0; }
  let n = putOutStrokes(plan.remove, layer?.back);
  if ( plan.erase.length ) {
    // (each eraser just before now in the paint order: a fire the same write paints into the zone afterwards - setZone lowering a
    // fire - lies over it and burns)
    const base = FireMod.newId(), q = Math.round(sharedNow()) - 1;
    const raws = plan.erase.map((e, i) => ({ id: `${base}e${i.toString(36)}`, k: "erase", s: 1, r: e.r, p: e.p, q }));
    try { FireMod.addMany(raws)?.catch?.(() => {}); n += plan.erase.length; layer?.out.push(...raws.map((r) => r.id)); }
    catch ( err ) { console.warn(`${MODULE_ID} | zones: cutting a fire`, err); }
  }
  return n;
}
/** Put out every fire stroke that burns in any zone, whole (the end of the scene: clearStates with no zone). */
function putOutAllMap() {
  if ( !LS ) return 0;
  let fire; try { fire = FireMod.list(); } catch { return 0; }
  const cuts = Link.erasersOf(fire), ids = new Set();
  for ( const pts of LS.values() ) for ( const f of Link.fireIn(pts, fire, cuts) ) ids.add(f.s.id);
  return putOutStrokes([...ids]);
}
/** Put out strokes of the fire layer by id; `kept` (a list) gets the records of the ones that went, as they were before. -> how many */
function putOutStrokes(ids, kept = null) {
  if ( !ids.length ) return 0;
  try {
    const want = new Set(ids), recs = kept ? FireMod.list().filter((s) => want.has(s.id)).map(copy) : null;
    const n = FireMod.remove(ids);
    if ( n && recs ) kept.push(...recs);
    return n;
  } catch { return 0; }
}
/** Paint a fire into a zone on the fire layer: one blob around its middle, its level from the Intensity. */
function paintMap(id, intensity) {
  const z = Z?.zones.find((q) => q.id === id), api = moduleApi.fire;
  if ( !z || !api?.paint ) return null;
  try { return api.paint([[Math.round(z.label.x), Math.round(z.label.y)]], { radius: Math.round(Math.max(gridSize() * 0.4, Math.min(z.label.r * 0.85, gridSize() * 1.3))), level: intensity >= 10 ? 3 : intensity >= 8 ? 2 : 1, smoke: 2 }); }
  catch ( err ) { console.warn(`${MODULE_ID} | zones: painting fire`, err); return null; }
}
const markTol = () => gridSize() * 0.35;

/**
 * One language of zones for the table (dev/zones-api.md 31), per client until reload: what a combat module asks the zones to
 * show while it runs, on top of the scene's look - `numbers: "always"` (every zone carries its number badge, whatever the look
 * says), `distances: false` (no distance badges or bands around a selected token: a badge is always the zone's number),
 * `show: true` (the zones show on this client even where the scene keeps them to the GM).
 *   present({ numbers, distances, show })     present(null): as the scene says     present(): what is in force (or null)
 */
let PRESENT = null;
export function present(o) {
  if ( o === undefined ) return PRESENT ? { ...PRESENT } : null;
  const next = o && typeof o === "object" ? { numbers: ["always", "hover", "never"].includes(o.numbers) ? o.numbers : null, distances: o.distances === false ? false : null, show: o.show === true } : null;
  const none = !next || (next.numbers == null && next.distances == null && !next.show);
  if ( JSON.stringify(none ? null : next) === JSON.stringify(PRESENT) ) return present();
  PRESENT = none ? null : next;
  altBadges(); refresh(); tell("params");
  return present();
}
/** The look as it is drawn on this client: the look in force with what present() asks on top. */
const shownLook = () => { const l = look(); return l && PRESENT?.numbers ? { ...l, numbers: PRESENT.numbers } : l; };

/** A started fight on the viewed scene (a combat tied to no scene counts on every scene, as in Foundry's tracker). */
export function inCombat() {
  const id = canvas?.scene?.id;
  for ( const c of game.combats ?? [] ) if ( c.started && (!c.scene || c.scene.id === id) ) return true;
  return false;
}
/** The scene's visibility switch lets the zones show now ("always", "combat" while a fight runs, "off"). */
const showsNow = () => S.show === "always" || (S.show !== "off" && inCombat());
const mayI = () => look().who === "all" || game.user.isGM;

/**
 * Who sees the finished zones now: always the GM with the zones section open; else the scene's switch (`show`) and its audience
 * (look `who`). "off" is off for everyone; a combat module's present({ show }) overrides the audience and the "in combat" wait only.
 */
export function visibleToMe() {
  if ( !S || !Z ) return false;
  if ( editing() ) return true;
  if ( S.show === "off" ) return false;
  return !!PRESENT?.show || (mayI() && showsNow());
}
/** The zones' own controls (the token HUD's altitude picker) do not wait for a fight: only "off" and the audience take them away. */
export const controlsForMe = () => !!S && !!Z && (editing() || (S.show !== "off" && (!!PRESENT?.show || mayI())));
/** The players see the zones now (the director: whether a caption may name one). */
export const shownToPlayers = () => !!S && !!Z && S.show !== "off" && showsNow() && look().who === "all";

/** A fight started, ended or moved to another scene: show or hide at once, on every client. */
function onFight() {
  if ( !display || !S || visibleToMe() === display.root.visible ) return;
  if ( display.root.visible ) { hover = -1; iconTip(null); }
  refresh(); tell("params");
}

/** The one token selected (and owned) on this client, or null. */
function selectedToken() {
  const c = canvas.tokens?.controlled ?? [];
  return c.length === 1 && c[0].isOwner ? c[0] : null;
}

/**
 * Where a token document stands: its stored position. While a move plays, Foundry v14 slides the document's own x / y along
 * with the picture (they pass through other zones on the way), so everything that asks "where is it" reads the stored one.
 */
const sx = (d) => d._source?.x ?? d.x, sy = (d) => d._source?.y ?? d.y;
/** A token's centre where it stands (its document, not the animation). */
export function tokenCenter(t) {
  const d = t.document, g = gridSize();
  return { x: sx(d) + (d.width * g) / 2, y: sy(d) + (d.height * g) / 2 };
}

export function movesOf(actor) {
  const p = preset(movePreset());
  try { return p?.moves(actor) ?? []; } catch { return []; }
}

/** Draw again: the zones, and the distances around the selected token. */
export function refresh() {
  if ( !display ) return;
  display.visible = visibleToMe();
  if ( !display.root.visible ) return;
  let dist = null, bands = null, here = -1;
  const t = setting("zonesDistances", true) && DRIVER?.distances !== false && PRESENT?.distances !== false ? selectedToken() : null;
  // Sky High and Orbit are off the map (one zone of their own): no distances on the map from there
  if ( t && Z && !Places.AREAS.includes(rawAlt(t.document)) ) {
    const c = tokenCenter(t);
    here = Geo.zoneAt(Z, c.x, c.y);
    if ( here >= 0 ) {
      // each way of moving counts its own route past the walls (marks.mjs); the preset picks the cheapest and says what it costs
      const D = Places.movesFrom(cache(), here), p = preset(movePreset()), moves = movesOf(t.actor);
      // a token up on a floor (or on the roof of a building with floors) walks down first
      const v = Marks.vertical(M, here, t.document.getFlag(MODULE_ID, "floor"), altOf(t.document));
      dist = new Map(); bands = p ? new Map() : null;
      for ( const z of Z.zones ) {
        const dd = z.id === here ? Marks.distancesTo(D, z.id) : Marks.addVertical(Marks.distancesTo(D, z.id), v), b = p?.band(dd, moves);
        if ( b ) { bands.set(z.id, b); if ( b.d != null ) dist.set(z.id, b.d); }
        else if ( dd.walk != null ) dist.set(z.id, dd.walk);
      }
    }
  }
  display.hoverId = hover;
  display.render(Z, shownLook(), gridSize(), { dist, bands, here, hover, editing: editing(), zoom: canvas.stage.scale.x, marks: M, terrainText: wreckText, passages: passages() });
}
/** The passages (temporary edges) as the display marks them: every end that lies in a zone of the map now. */
function passages() {
  if ( !S?.edges.length || !Z ) return null;
  const byId = new Map(Z.zones.map((z) => [z.id, z]));
  return passageMarks(S.edges, (key) => K.idOf.get(key) ?? -1, (id) => byId.get(id)?.label ?? null);
}
/** What sits on the zones now (badges, icon rows, passage marks), as boxes in scene pixels (display.mjs boxes): for the highlights' labels. */
export const displayBoxes = () => display?.boxes() ?? [];

/* ---------------------------------------------------------------- numbers on hover */

/** The zone under the cursor (numbers "hover", border highlight): one check per frame at most, a redraw only when it changes. */
function onHoverMove(ev) {
  const L = shownLook();
  if ( !(L?.numbers === "hover" || L?.hoverHi) || !display?.root.visible ) return;
  hoverAt = { x: ev.clientX, y: ev.clientY };
  if ( hoverRaf ) return;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    if ( !hoverAt || !canvas.ready ) return;
    const p = canvas.canvasCoordinatesFromClient(hoverAt);
    setHover(Geo.zoneAt(Z, p.x, p.y));
  });
}
// numbers on hover need the badges again; the highlight alone only redraws its own layer
function setHover(id) { if ( id === hover ) return; hover = id; if ( shownLook()?.numbers === "hover" ) refresh(); else display?.drawHover(id); }
const onHoverLeave = () => { hoverAt = null; if ( hover >= 0 ) setHover(-1); iconTip(null); };

/** What a zone icon means, shown next to the cursor while it rests on the icon. */
let tipEl = null, tipRaf = 0, tipAt = null;
function onIconMove(ev) {
  if ( !display?.root.visible || !(M?.zones.size || S?.edges.length) ) { if ( tipEl ) iconTip(null); return; }
  tipAt = { x: ev.clientX, y: ev.clientY };
  if ( tipRaf ) return;
  tipRaf = requestAnimationFrame(() => {
    tipRaf = 0;
    if ( !tipAt || !display ) return;
    const r = canvas.app.view.getBoundingClientRect();
    iconTip(display.iconAt(tipAt.x - r.left, tipAt.y - r.top), tipAt);
  });
}
function iconTip(hit, at) {
  if ( !hit ) { tipEl?.remove(); tipEl = null; return; }
  const p = M?.zones.get(hit.z.id) ?? {}, ZL = (k) => game.i18n.localize(`MOINENMAPS.Zones.${k}`);
  const text = hit.key === "passage" ? `${States.EDGE_KINDS.includes(hit.pass.kind) ? ZL(`edge.kind.${hit.pass.kind}`) : hit.pass.kind} ↔ ${spotText(hit.end.far)}`
    : hit.key === "fire" ? `${ZL("state.fire")}: ${p.fire}`
    : hit.key === "terrain" ? `${ZL("terrain.label")}: ${ZL(`terrain.${p.terrain}`)}${wreckText(p.terrain) && p.terrain !== "none" ? ` (${wreckText(p.terrain)})` : ""}`
    : hit.key === "building" && p.floors && !p.wrecked ? `${ZL("feat.building")} · ${game.i18n.format("MOINENMAPS.Zones.floorsTip", { n: p.floors + 1 })}`
    : ZL(Marks.FEATURES.includes(hit.key) ? `feat.${hit.key}` : `state.${hit.key}`);
  if ( !tipEl ) { tipEl = document.createElement("div"); tipEl.className = "mm-z-tip"; document.body.append(tipEl); }
  tipEl.textContent = `${zoneName(hit.z.id)} · ${text}`;
  tipEl.style.left = `${at.x + 14}px`; tipEl.style.top = `${at.y + 16}px`;
}

/** A spot in words: "Zone 5", "Zone 5, elevated", an off-map area, or a zone that is gone. */
function spotText(spot) {
  const [k, lvl] = String(spot ?? "").split(":"), ZL = (key) => game.i18n.localize(`MOINENMAPS.Zones.${key}`);
  if ( k[0] === "@" ) return ZL(`area.${k.slice(1)}`);
  const id = K?.idOf.get(k) ?? -1;
  const where = id >= 0 ? game.i18n.format("MOINENMAPS.Zones.zone.title", { n: zoneName(id) }) : ZL("edge.gone");
  return lvl ? `${where}, ${/^f\d+$/.test(lvl) ? game.i18n.format("MOINENMAPS.Zones.floorN", { n: lvl.slice(1) }) : ZL(`reg.at.${lvl}`)}` : where;
}

/* ---------------------------------------------------------------- lifecycle */

function onCanvasReady() {
  teardown();
  if ( !canvas.scene || onTheatre() ) return;
  loadGen++; loadedSceneId = canvas.scene.id;
  S = Model.load(canvas.scene);
  lastSaved = JSON.stringify(Model.encode(S));
  display = new ZoneDisplay();
  hover = -1;
  canvas.app.view.addEventListener("pointermove", onHoverMove, { passive: true });
  canvas.app.view.addEventListener("pointerleave", onHoverLeave);
  canvas.app.view.addEventListener("pointermove", onIconMove, { passive: true });
  rebuild();
  // (stall hunt 3, 2026-12-04: the first drawing - badges, icons, every border: 36-60 ms - was part of the one canvasReady task of all
  // layers; it is made in a frame of its own while the arrival holds the scene, arrival.mjs ARRIVAL WORK; without a hold: now)
  // (the icon rows first, a few per frame: display.mjs ICONS MADE AHEAD; the refresh is queued once they are made)
  const d = display, ahead = () => { if ( display !== d ) return; if ( !visibleToMe() || display.prebuildIcons(Z, M, { editing: editing(), terrainText: wreckText }) ) arrivalWork(() => { if ( display === d ) refresh(); }); else arrivalWork(ahead); };
  arrivalWork(ahead);
  Editor.onCanvasReady();
  tell("loaded");
  prime();
}

function teardown() {
  loadGen++;
  // (bughunt6 Z1: play writes of a batch that was still running are told and saved only when it ends - by then S is another scene's:
  // they are saved to their own scene now)
  if ( takePlayPending() && S ) { clearTimeout(saveTimer); saveTimer = 0; saveSceneId = loadedSceneId; save(); }
  flushSave();
  clearTimeout(saveTimer); saveTimer = 0;
  saves.reset();
  Editor.teardown();
  canvas.app?.view?.removeEventListener("pointermove", onHoverMove);
  canvas.app?.view?.removeEventListener("pointerleave", onHoverLeave);
  canvas.app?.view?.removeEventListener("pointermove", onIconMove);
  cancelAnimationFrame(tipRaf); tipRaf = 0; iconTip(null);
  cancelAnimationFrame(hoverRaf); hoverRaf = 0; hoverAt = null; hover = -1;
  display?.destroy(); display = null;
  clearTimeout(linkTimer); linkTimer = 0;
  S = Z = M = M0 = LS = K = null; dropPlaces(); dropGraph(); MAP = new Map(); RS = new Map(); ED = { live: [], links: new Map() }; wreckedBefore = null; stopQuakes();
  TP.clear(); LAST.clear();
  undo.length = redo.length = 0;
}

function onUpdateScene(scene, changed, options) {
  if ( scene.id !== canvas.scene?.id || !S ) return;
  const f = changed.flags?.[MODULE_ID];
  if ( !f || !touched(f, Model.FLAG) ) return;
  // our own save is known by THIS page's tag, not by the user id: the same GM in a second tab has the same id, its saves were never
  // read here and our next save (the whole set) wrote the stale one over them. An edit of ours still waiting for its save (or on its
  // way) is kept; the scene is read once it is back (own-write.mjs).
  if ( saves.echo(options) !== "load" ) return;
  reloadZones(scene);
}
function reloadZones(scene = canvas.scene) {
  if ( !scene || !S ) return;
  S = Model.load(scene);
  lastSaved = JSON.stringify(Model.encode(S));
  // (another client's save is in S now: the undo steps are whole sets from before it and would write its lines and marks away)
  undo.length = redo.length = 0;
  rebuild(); refresh(); tell("loaded"); announce("sync");
}
const saves = saveGate({ reload: () => reloadZones(), waiting: () => !!saveTimer });

/* ---------------------------------------------------------------- editing (GM) */

const snapshot = () => JSON.stringify(Model.encode(S));
// (the play state - border states, registry states, edges - is not the editor's to undo: it stays as it is now)
const restore = (text) => {
  const now = S;
  S = Model.load({ flags: { [MODULE_ID]: { [Model.FLAG]: JSON.parse(text) } } });
  // (neither is the visibility switch: undoing a line does not show or hide the table's zones)
  if ( now ) for ( const k of [...Model.PLAY_FIELDS, "show"] ) S[k] = now[k];
};

/**
 * Change the lines: `fn(strokes, S)` edits a copy (a Map id -> points) and returns true when it changed something. One undo step.
 */
export function edit(fn) {
  if ( !game.user.isGM || !S ) return false;
  const before = snapshot();
  const next = Model.canonical(S);
  // the zones as they are keep their keys through whatever this edit does to the lines (keys.mjs)
  pinKeys(next);
  if ( !fn(next.strokes, next) ) return false;
  undo.push(before); if ( undo.length > UNDO_MAX ) undo.shift();
  redo.length = 0;
  S = Model.canonical(next);
  rebuild(); pinKeys(S); refresh(); scheduleSave(); tell("edited"); announce("edit");
  return true;
}

/** Write the keys of the zones as they are now into a state (GM; saved with it). */
function pinKeys(st) {
  if ( !Z ) return;
  const r = Keys.pin(Z, st.keys, st.keyNext, zoneAtNow);
  st.keys = r.anchors; st.keyNext = r.next;
  if ( st === S ) K = Keys.resolve(Z, S.keys, S.keyNext, zoneAtNow);
}

export function undoEdit() { const s = undo.pop(); if ( !s || !S ) return false; redo.push(snapshot()); restore(s); rebuild(); refresh(); scheduleSave(); tell("edited"); announce("edit"); return true; }
export function redoEdit() { const s = redo.pop(); if ( !s || !S ) return false; undo.push(snapshot()); restore(s); rebuild(); refresh(); scheduleSave(); tell("edited"); announce("edit"); return true; }
export const canUndo = () => undo.length > 0;
export const canRedo = () => redo.length > 0;

/** A new pencil line. */
export function addStroke(pts) {
  if ( !Array.isArray(pts) || pts.length < 4 ) return false;
  return edit((st, s) => { st.set(s.next++, pts.slice()); return true; });
}

/** Cut the lines along an eraser trail of radius r (scene pixels): every piece of line within r goes, the rest stays as pieces. */
export function eraseAlong(trail, r) {
  return edit((st, s) => {
    let changed = false;
    const near = (x, y) => {
      if ( trail.length === 2 ) return Math.hypot(x - trail[0], y - trail[1]) <= r;
      for ( let i = 2; i < trail.length; i += 2 ) {
        const ax = trail[i - 2], ay = trail[i - 1], bx = trail[i], by = trail[i + 1];
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        const t = L > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
        if ( Math.hypot(x - ax - dx * t, y - ay - dy * t) <= r ) return true;
      }
      return false;
    };
    const step = Math.max(1, r / 3);
    for ( const [id, p] of [...st] ) {
      // densify, so a cut lands within a third of the eraser of where it was meant
      const d = [p[0], p[1]];
      for ( let i = 2; i < p.length; i += 2 ) {
        const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
        for ( let k = 1; k <= n; k++ ) d.push(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n);
      }
      const pieces = []; let cur = [], hit = false;
      for ( let i = 0; i < d.length; i += 2 ) {
        if ( near(d[i], d[i + 1]) ) { hit = true; if ( cur.length >= 4 ) pieces.push(cur); cur = []; }
        else cur.push(d[i], d[i + 1]);
      }
      if ( cur.length >= 4 ) pieces.push(cur);
      if ( !hit ) continue;
      changed = true;
      st.delete(id);
      for ( const q of pieces ) st.set(s.next++, Geo.simplify(q, 0.6));
    }
    return changed;
  });
}

/** Trim: keep only the lines that bound zones (everything sticking out goes). */
export function trim() {
  if ( !Z ) return false;
  // a line that ends on the map's edge is pushed a little past it, so it still meets the edge after the flag's rounding
  const r = sceneRect(), out = (p) => {
    if ( !r ) return p;
    for ( const i of [0, p.length - 2] ) {
      if ( Math.abs(p[i] - r.x) < 1 ) p[i] = r.x - 2; else if ( Math.abs(p[i] - r.x - r.width) < 1 ) p[i] = r.x + r.width + 2;
      if ( Math.abs(p[i + 1] - r.y) < 1 ) p[i + 1] = r.y - 2; else if ( Math.abs(p[i + 1] - r.y - r.height) < 1 ) p[i + 1] = r.y + r.height + 2;
    }
    return p;
  };
  const core = Z.core.map((p) => out(Geo.simplify(p, 0.3))).filter((p) => p.length >= 4);
  return edit((st, s) => {
    const before = JSON.stringify([...st.values()]);
    st.clear();
    for ( const p of core ) st.set(s.next++, p);
    return JSON.stringify([...st.values()]) !== before;
  });
}

export const clearAll = () => edit((st) => { if ( !st.size ) return false; st.clear(); return true; });

/**
 * Scene settings: preset (movement; null / "" = the world's default), lookFrom (null / "" = world default, a look preset id, "custom"),
 * snap, smooth, show ("always" / "combat" / "off"), look. Changing the look (other than who sees it) while following a preset turns this scene's look into its own copy.
 */
export function setParams(patch) {
  if ( !game.user.isGM || !S ) return;
  const next = Model.canonical(S);
  if ( "preset" in patch && (!patch.preset || preset(patch.preset)) ) next.preset = patch.preset || null;
  if ( "lookFrom" in patch && (!patch.lookFrom || patch.lookFrom === "custom" || Styles.style(patch.lookFrom)) ) {
    // switching to its own look starts from the look it shows now
    if ( patch.lookFrom === "custom" && next.lookFrom !== "custom" ) next.look = Model.cleanLook({ ...look(), who: next.look.who });
    next.lookFrom = patch.lookFrom || null;
  }
  if ( Model.SHOW.includes(patch.show) ) next.show = patch.show;
  if ( patch.smooth != null ) next.smooth = Math.min(1, Math.max(0, Number(patch.smooth) || 0));
  if ( patch.snap != null ) next.snap = Math.min(Model.LIMITS.snap[1], Math.max(Model.LIMITS.snap[0], Number(patch.snap) || 0));
  if ( patch.look ) {
    const own = Object.keys(patch.look).some((k) => k !== "who");
    if ( own && next.lookFrom !== "custom" ) { next.look = Model.cleanLook({ ...lookOf(next), who: next.look.who }); next.lookFrom = "custom"; }
    next.look = Model.cleanLook({ ...next.look, ...patch.look });
  }
  if ( JSON.stringify(Model.encode(next)) === snapshot() ) return;
  const snapChanged = next.snap !== S.snap || next.smooth !== S.smooth;
  // joining and smoothing move the zones' outlines: their keys are written down first, and again for what comes out
  if ( snapChanged ) pinKeys(next);
  S = Model.canonical(next);
  if ( snapChanged ) { rebuild(); pinKeys(S); }
  refresh(); scheduleSave(); tell("params");
  if ( snapChanged ) announce("edit");
}

function lookOf(st) { const keep = S; S = st; try { return look(); } finally { S = keep; } }

function scheduleSave(ms = 400) {
  clearTimeout(saveTimer);
  saveSceneId = canvas.scene?.id ?? null;
  saveTimer = setTimeout(() => { saveTimer = 0; save(); }, ms);
}

export async function save() {
  if ( !game.user.isGM || !S ) return;
  const scene = game.scenes.get(saveSceneId) ?? canvas.scene;
  if ( !scene ) return;
  const payload = Model.encode(S), text = JSON.stringify(payload);
  if ( text === lastSaved ) { saves.idle(); return; }
  // (only the parts changed since this page last read or wrote the set: another GM client's lines, or the active GM's play state,
  // written meanwhile stay - a whole-set write put this page's stale copy of them back. Keys a part no longer has are deleted, not
  // left to the merge: Model.saveUpdate)
  let base = null; try { base = lastSaved ? JSON.parse(lastSaved) : null; } catch { base = null; }
  lastSaved = text;
  const upd = Model.saveUpdate(S, scene, base);
  if ( !Object.keys(upd).length ) { saves.idle(); return; }
  try { await saves.send(scene, upd); }
  catch ( err ) { lastSaved = ""; console.warn(`${MODULE_ID} | could not save the zones`, err); }
}

function flushSave() { if ( !saveTimer ) return; clearTimeout(saveTimer); saveTimer = 0; save(); }

/* ---------------------------------------------------------------- the section (raw lines inside, finished zones outside) */

export function setInSection(on) {
  on = !!on;
  if ( on === inSection ) return;
  inSection = on;
  refresh(); Editor.redraw(); tell("section");
}

/* ---------------------------------------------------------------- the token ruler: distance in zones */

/**
 * Zones between the explicit waypoints of a token's move, each leg counted on the shortest route; null when a point lies outside
 * every zone (the ruler then keeps its own label).
 */
function legsInZones(waypoint) {
  const pts = [];
  for ( let w = waypoint; w; w = w.previous ) if ( w === waypoint || w.explicit || !w.previous ) pts.unshift(w.center);
  const tot = { walk: 0, air: 0, through: 0, swim: 0, swing: 0 };
  for ( let i = 1; i < pts.length; i++ ) {
    const a = Geo.zoneAt(Z, pts[i - 1].x, pts[i - 1].y), b = Geo.zoneAt(Z, pts[i].x, pts[i].y);
    if ( a < 0 || b < 0 ) return null;
    const dd = Marks.distancesTo(Places.movesFrom(cache(), a), b);
    for ( const k in tot ) tot[k] = tot[k] == null || dd[k] == null ? undefined : tot[k] + dd[k];
  }
  return tot;
}

function patchRuler() {
  const cls = CONFIG.Token?.rulerClass;
  const proto = cls?.prototype;
  if ( !proto || typeof proto._getWaypointLabelContext !== "function" || proto._mmZones ) return;
  const orig = proto._getWaypointLabelContext;
  proto._mmZones = true;
  proto._getWaypointLabelContext = function(waypoint, state) {
    const ctx = orig.call(this, waypoint, state);
    try {
      if ( !ctx || !Z || !setting("zonesRuler", true) || DRIVER?.distances === false || !visibleToMe() || !waypoint.previous ) return ctx;
      const dd = legsInZones(waypoint);
      if ( dd == null ) return ctx;
      const band = preset(movePreset())?.band(dd, movesOf(this.token?.actor));
      const n = band ? band.d : dd.walk;
      const total = n == null ? game.i18n.localize("MOINENMAPS.Zones.noWay") : zonesText(n);
      ctx.cost = { total, units: band?.cost && n != null ? `· ${band.cost}` : "" };
      ctx.distance = { total };
      ctx.cssClass = `${ctx.cssClass ?? ""} mm-zones-label`;
    } catch ( err ) { console.warn(`${MODULE_ID} | zones ruler label`, err); }
    return ctx;
  };
}

/* ---------------------------------------------------------------- marks: walls, zone features and states (GM) */

const pairAt = (x, y) => { const nb = Marks.nearestBorder(Z, x, y, markTol()); return nb ? Marks.pairKey(nb.a, nb.b) : null; };

/** The border between two zones near a scene point (`tol` scene px), with its kind: { a, b, x, y, kind } or null. */
export function borderAt(x, y, tol = markTol()) {
  const nb = Marks.nearestBorder(Z, x, y, tol);
  if ( !nb ) return null;
  // (kind: the border as built, what the menu marks; now: what it amounts to at the moment - borders.mjs)
  const m = M?.borders.get(Marks.pairKey(nb.a, nb.b));
  return { ...nb, kind: m?.base ?? m?.kind ?? "open", now: m?.kind ?? "open", ...Borders.partsOf(m?.wall ? m : null) };
}

/** Mark the border nearest to a scene point: open, door, locked, wall, outer, reinforced. One undo step. */
export function setBorder(x, y, kind) {
  if ( !Z || !Marks.BORDER_KINDS.includes(kind) ) return false;
  const nb = Marks.nearestBorder(Z, x, y, markTol());
  if ( !nb ) return false;
  const key = Marks.pairKey(nb.a, nb.b);
  return edit((_st, s) => {
    const before = JSON.stringify(s.walls);
    s.walls = s.walls.filter(([wx, wy]) => pairAt(wx, wy) !== key);
    if ( kind !== "open" ) s.walls.push([nb.x, nb.y, kind]);
    if ( JSON.stringify(s.walls) === before ) return false;
    // a border marked anew is as built: what happened to the old one in play goes with it
    s.plays = s.plays.filter(([px, py]) => pairAt(px, py) !== key);
    return true;
  });
}

/**
 * Build a border from the GM's editor: spec = { kind?, wall?: null | { armor, outer }, door?: null | { armor, state } } laid over
 * the border as it is built (borders.mjs buildFrom). One undo step, like every other mark the GM makes on the map (the combat
 * module's buildBorder() goes through apply() instead: no undo step, an inverse). What happened to the border in play stays where
 * it still fits (an Armor changed under a breached wall leaves it breached). `border`: a border key, a border object or [a, b].
 */
export function editBorder(border, spec = {}) {
  if ( !game.user.isGM || !S || !Z ) return false;
  const P = pairOf(border);
  if ( !P ) return false;
  const m = M0?.borders.get(P.pk) ?? null, raw = Borders.buildFrom(m, spec);
  if ( raw === undefined ) return false;
  const at = m ?? Places.pairsOf(cache()).get(P.pk), prev = Borders.playOf(m);
  const nextPlay = raw ? Borders.normPlay(Borders.model(...raw), prev) : null;
  return edit((_st, s) => {
    const before = JSON.stringify([s.walls, s.plays]);
    s.walls = s.walls.filter(([x, y]) => pairAt(x, y) !== P.pk);
    s.plays = s.plays.filter(([x, y]) => pairAt(x, y) !== P.pk);
    if ( raw ) s.walls.push([r1(at.x), r1(at.y), ...raw]);
    if ( raw && nextPlay ) s.plays.push([r1(at.x), r1(at.y), nextPlay]);
    return JSON.stringify([s.walls, s.plays]) !== before;
  });
}

/** A point inside a zone to keep its mark on: where its mark is now, else `prefer` when it lies in the zone, else the label spot. */
function zonePoint(id, prefer) {
  for ( const [x, y] of S.marks ) if ( Geo.zoneAt(Z, x, y) === id ) return [x, y];
  if ( prefer && Geo.zoneAt(Z, prefer.x, prefer.y) === id ) return [prefer.x, prefer.y];
  const z = Z.zones.find((q) => q.id === id);
  return z ? [z.label.x, z.label.y] : null;
}

/** Write the props of some zones (id -> props; empty props drop the mark). One undo step (`via` play: none, a combat module's write). */
function writeZones(map, prefer, via = edit) {
  if ( !Z || !map.size ) return false;
  const at = new Map([...map.keys()].map((id) => [id, zonePoint(id, prefer)]));
  const body = (s) => {
    const before = JSON.stringify(s.marks);
    s.marks = s.marks.filter(([x, y]) => !map.has(Geo.zoneAt(Z, x, y)));
    for ( const [id, p] of map ) { const c = Marks.cleanProps(p); if ( Object.keys(c).length && at.get(id) ) s.marks.push([...at.get(id), c]); }
    return JSON.stringify(s.marks) !== before;
  };
  return via === edit ? edit((_st, s) => body(s)) : via(body);
}

/** Change a zone's features / attributes / states: { building, floors, tall, water, terrain, empty, tags: [..], wrecked, fire (0..12), dark, ice, flooded, lowgrav }. GM only. */
export function setZone(id, patch, at = null, via = edit, layer = null) {
  // the GM check comes first: the fire below is painted on / put out of the fire layer before the marks are written
  if ( !game.user.isGM || !S || !Z || id < 0 ) return false;
  // fire set from the menu: a new fire is painted on the fire layer too, a fire put out goes out there as well
  if ( "fire" in patch && linkOn() ) {
    const was = M?.zones.get(id)?.fire ?? 0, onMap = MAP.get(id)?.fire ?? 0, now = Number(patch.fire) || 0;
    // (`layer`: what was done on the fire layer, for the inverse of a combat action - { back: the strokes put out, as they were,
    // out: the ids of the strokes painted })
    const paint = () => { const st = paintMap(id, now); if ( layer && typeof st?.id === "string" ) layer.out.push(st.id); };
    if ( !was && now ) paint();
    else if ( was && !now ) putOutMap(id, layer);
    // lowered below what the painted fire reads as: the zone shows the higher of the two, so put that fire out and paint it
    // again no higher than the new Intensity (below 6 only the zone's own mark stays)
    else if ( onMap > now ) { putOutMap(id, layer); if ( now >= 6 ) paint(); }
  }
  return writeZones(new Map([[id, { ...(M0?.zones.get(id) ?? {}), ...patch }]]), at, via);
}

/** Clear the states (not the features) of one zone, or of every zone (end of the scene): the GM's marks, the fires painted on the
 *  map, and the registry's states (a GM action; nothing clears them on its own). */
export function clearStates(id = null) {
  // (the GM check comes before the fires on the map are put out)
  if ( !game.user.isGM || !S || !Z ) return false;
  const map = new Map();
  for ( const [zid, p] of M0?.zones ?? [] ) if ( (id == null || zid === id) && Marks.hasStates(p) ) map.set(zid, Marks.withoutStates(p));
  // the fires painted on the map go out with the states (wreckage and water stay: they are the map)
  let out = 0;
  if ( linkOn() ) {
    if ( id == null ) out += putOutAllMap();
    else if ( M?.zones.get(id)?.fire ) out += putOutMap(id);
  }
  const marks = writeZones(map);
  // the registry's states are play state: only the active GM's client writes them (as apply() does)
  const drop = S.states.some(([x, y]) => id == null || zoneAtNow(x, y) === id);
  if ( drop && !canWrite() ) ui.notifications?.warn(refusalText("notActiveGM"));
  const reg = drop && canWrite() && play((s) => {
    const keep = s.states.filter(([x, y]) => id != null && zoneAtNow(x, y) !== id);
    if ( keep.length === s.states.length ) return false;
    s.states = keep; return true;
  });
  return marks || reg || out > 0;
}

/** One round of fire (book: Fire Spreading): a D6 for every burning zone, the result written and told in the chat. */
export async function fireRound() {
  if ( !game.user.isGM || !Z || !M ) return null;
  // a combat module that runs the rules runs the fire too (dev/zones-api.md 19): the map rolls, writes and posts nothing
  if ( DRIVER ) {
    if ( typeof DRIVER.fireRound === "function" ) return DRIVER.fireRound();
    ui.notifications.info(game.i18n.format("MOINENMAPS.Zones.driven.fire", { by: DRIVER.title }));
    return null;
  }
  const { log } = Marks.fireRound(Z, M);
  const L = (k, d) => game.i18n.format(`MOINENMAPS.Zones.fire.${k}`, d ?? {});
  if ( !log.length ) { ui.notifications.info(L("none")); return log; }
  // write only the GM's own marks (what the layers say is read from them again); fires on the map go out / are painted too
  const own = new Map();
  for ( const r of log ) {
    if ( r.out ) { const p = { ...(M0.zones.get(r.id) ?? {}) }; delete p.fire; own.set(r.id, p); if ( linkOn() ) putOutMap(r.id); }
    else if ( r.to != null ) {
      const f = M.zones.get(r.id)?.fire ?? 6;
      own.set(r.to, { ...(own.get(r.to) ?? M0.zones.get(r.to) ?? {}), fire: f });
      if ( linkOn() ) paintMap(r.to, f);
    }
  }
  writeZones(own);
  const num = zoneName;
  const rows = log.map((r) => {
    const d = { n: num(r.id), r: r.roll, to: r.to != null ? num(r.to) : "" };
    return `<li>${r.out ? L("out", d) : r.to != null ? L("spread", d) : r.roll >= 5 ? L("blocked", d) : L("stays", d)}</li>`;
  });
  await ChatMessage.create({ speaker: { alias: game.i18n.localize("MOINENMAPS.Zones.fire.title") }, content: `<ul class="mm-z-fire">${rows.join("")}</ul>` });
  return log;
}

/* ---------------------------------------------------------------- who runs the rules (dev/zones-api.md 19; combat-spec gap G-Z9) */

/**
 * The map keeps a few rule mechanics of its own for tables that play without a combat module: the fire round (it rolls a D6 per
 * burning zone, writes the result and posts it), the wrecking table shown beside a zone's terrain, and the distance badges that
 * say what a move costs. A combat module that runs the rules takes them over on its client:
 *   rulesDriver({ id, title, fireRound?: async () => any, wreck?: { terrain: [strength, bonus] } | (terrain) => string | null, distances?: bool })
 *   rulesDriver(false)       back to the map's own (also: rulesDriver(false, id) - only when that driver is the one in charge)
 * While one is set: fireRound() and its buttons run the driver's `fireRound` (no such function: the buttons go and a call does
 * nothing but say who runs the fire); the numbers beside a terrain are the driver's `wreck` (none given: the map's table, as a
 * reference only); `distances: false` takes the map's own distance badges and ruler label away (the driver highlights instead).
 * Per client, not stored. Nothing else changes: what the map stores, reports and draws stays as it is.
 */
let DRIVER = null;
export function rulesDriver(opts, only = null) {
  if ( opts === false || opts == null ) { if ( only != null && DRIVER?.id !== only ) return false; DRIVER = null; }
  else {
    const id = String(opts.id ?? "driver");
    DRIVER = { id, title: String(opts.title ?? game.modules?.get?.(id)?.title ?? id), fireRound: typeof opts.fireRound === "function" ? opts.fireRound : null, wreck: opts.wreck ?? null, distances: opts.distances !== false };
  }
  if ( S ) { refresh(); tell("params"); }
  return !!DRIVER;
}
/** Who runs the rules on this client: { id, title, fireRound: bool, distances: bool } or null (the map's own mechanics). */
export const drivenBy = () => (DRIVER ? { id: DRIVER.id, title: DRIVER.title, fireRound: !!DRIVER.fireRound, distances: DRIVER.distances } : null);
/** Whether the fire round can be run from the map's buttons: always without a driver, with one only when it gave the routine. */
export const fireRoundOn = () => !DRIVER || !!DRIVER.fireRound;
/** What is written beside a terrain: "4/+1" (minimum Strength / attack bonus) - the driver's table when it gave one, else the map's. */
export function wreckText(terrain) {
  if ( !terrain ) return "";
  const W = DRIVER?.wreck;
  if ( typeof W === "function" ) { try { const s = W(terrain); return s == null ? "" : String(s); } catch { return ""; } }
  const row = W && typeof W === "object" ? W[terrain] : Marks.WRECK[terrain];
  if ( Array.isArray(row) ) return `${row[0]}/+${row[1]}`;
  return terrain === "none" ? "\u2014" : "";
}

/* ---------------------------------------------------------------- token altitude and floors: zones-altitude.mjs */
/* ---------------------------------------------------------------- places, distances and events for other modules: zones-places.mjs */
/* ---------------------------------------------------------------- play state (writes for a combat module): zones-play.mjs */
/* ---------------------------------------------------------------- movement: zones-move.mjs */
/* ---------------------------------------------------------------- public API */

export const zonesApi = {
  /** The decoded scene data (lines, preset, look) and the zones worked out from them. */
  state: () => (S ? Model.encode(S) : null),
  /** The look and movement preset in force here (after world defaults), and the look presets. */
  look, movePreset, styles: Styles,
  zones: () => Z,
  /** The zone at a scene point (-1: none), and zones between two points (null: outside, or no route). */
  zoneAt: (x, y) => Geo.zoneAt(Z, x, y),
  distance: (ax, ay, bx, by) => Geo.zoneDistance(Z, ax, ay, bx, by),
  /** Zones between two tokens. */
  tokenDistance(a, b) { const p = tokenCenter(a), q = tokenCenter(b); return Geo.zoneDistance(Z, p.x, p.y, q.x, q.y); },
  /** What a move of `d` zones costs this actor under the scene's preset. */
  band: (d, actor) => preset(movePreset())?.band(d, movesOf(actor)) ?? null,
  moves: (actor) => movesOf(actor),
  presets: () => presets().map((p) => ({ id: p.id, title: game.i18n.localize(p.title) })),
  addStroke, erase: eraseAlong, trim, clear: clearAll, undo: undoEdit, redo: redoEdit, setParams,
  /** Walls and doors, zone features and states (marks.mjs), fire, token altitude. */
  marks: () => M, ownMarks: () => M0, mapStates: () => MAP, borderAt, altCost, hasLifeSupport, setBorder, editBorder, setZone, clearStates, fireRound, altitude: altOf, setAltitude, floor: floorOf, setFloor, rules: Marks,
  refresh,
  /** Pure geometry, for tests and other modules. */
  geometry: Geo,

  /* ---- for a combat module (dev/zones-api.md): everything below takes and gives stable keys and places with their level */
  /** Counts every change of the zones or their marks: a cache built on these answers is good while it stays the same. */
  version: () => ver,
  LEVELS: Places.LEVELS, AREAS: Places.AREAS, WAYS: Places.WAYS, TAGS: Marks.TAGS, EVENT_HOOK,
  /** Stable keys: of a zone id (null: no such zone), the id of a key (-1), every key in id order. */
  keyOf: keyOfId,
  idOf: (key) => K?.idOf.get(key) ?? -1,
  keys: () => (Z ? Z.zones.map((z) => keyOfId(z.id)) : []),
  /** A zone's number as its badge shows it, a zone named in words, the numeral format in force, any number in that format. */
  zoneName: nameOf, zoneTitle: titleOf, numberFormat, numeral: numeralOf, NUM_FORMATS: Model.NUM_FORMATS,
  /** A place (zone key + level) from a token, a key, a spot string, an id, a point or a place; the place at a scene point. */
  place: placeOf,
  placeAt: (x, y, o = {}) => placeOf({ ...o, x, y, zone: undefined }),
  zoneOfToken: (token) => placeOf(token?.document ?? token),
  tokensInZone, zonesWithin,
  /** A zone / every zone as data for the rules (terrain and wrecking, building, empty, resource tags, states). */
  zone: zoneInfo,
  zoneList: () => (Z ? Z.zones.map((z) => Places.zoneInfo(cache(), keyOfId, z.id)) : []),
  /** The border between two neighbouring zones (null: not neighbours), the borders of a zone. */
  borderBetween, bordersOf,
  /** Range: borders on the shortest route, blocked ones too, and the levels between: { borders, levels, total } | null. */
  range: (a, b) => { const p = placeOf(a), q = placeOf(b); return p && q ? Places.range(cache(), p, q) : null; },
  /** The horizontal count alone (number | null). */
  borderDistance: (a, b) => { const p = placeOf(a), q = placeOf(b); return (p && q ? Places.range(cache(), p, q)?.borders : null) ?? null; },
  /** The route one way of moving can take (walk | air | through | swim | swing): { borders, levels, total } | null. */
  route: (a, b, way = "walk") => { const p = placeOf(a), q = placeOf(b); return p && q ? Places.routeLength(cache(), p, q, way) : null; },
  /** Both distances at once: { range, walk, air, through, swim, swing } (totals; null: no way). */
  distances(a, b) {
    const p = placeOf(a), q = placeOf(b), out = { range: null };
    for ( const w of Places.WAYS ) out[w] = null;
    if ( !p || !q ) return out;
    out.range = Places.range(cache(), p, q)?.total ?? null;
    for ( const w of Places.WAYS ) out[w] = Places.routeLength(cache(), p, q, w)?.total ?? null;
    return out;
  },
  /** The route step by step: zones, levels and borders crossed (way: "range" or a way of moving); null when there is none. */
  path: (a, b, { way = "walk" } = {}) => { const p = placeOf(a), q = placeOf(b); return p && q ? Places.path(cache(), keyOfId, p, q, way) : null; },
  setLevel,

  /* ---- package M2 (dev/zones-api.md sections 9-14) */
  WALL_STATES: Borders.WALL_STATES, DOOR_STATES: Borders.DOOR_STATES, STATE_KINDS: States.STATE_KINDS, EDGE_KINDS: States.EDGE_KINDS,
  /** One write for a combat module (the active GM's client): { ok, inverse, result } - the inverse is an op that undoes it. */
  apply, canWrite,
  setBorderState, buildBorder, restoreBorders,
  /** The zone-state registry: every state of a zone (or of the scene), one by id; add / change / remove (each returns its inverse). */
  zoneStates, zoneState, addZoneState, updateZoneState, removeZoneState,
  /** Temporary edges (portals, tunnels). */
  edges: edgeList, edgesOf, addEdge, removeEdge,
  /** The zones and borders in the shape the combat rules take (rules CONTRACT.md "Zone graph"). */
  graph,
  /** Movement: a mover profile, what a route costs it, where it can get to, its route step by step (temporary edges included). */
  profile: (p) => Moves.profileOf(p), moveCost, reach, plan, planAlong, forcedChain,
  /** A free spot for a token in a zone; put a token there; move a token (or a group) step by step, the listeners asked before each. */
  freeSpot, moveToZone, move, beforeStep, drawsFrames,
  /** Cost confirmation when a token is dragged during tactical play. */
  tactical, tacticalOn: () => !!TACT,
  /** The players see the zones now (the scene's visibility switch, the fight and the audience). */
  shownToPlayers,
  /** One language of zones while a combat module runs: numbers on every zone, no distance badges, zones shown to this client. */
  present,
  /** How much the camera follows a fight on this client (the director's combat stage): the user's switch and a combat module's default. */
  camera: (o) => moduleApi.directorStage?.camera?.(o) ?? null,
  /** Bring what a combat module names into the free part of this client's screen (dev/zones-api.md 38); "My view" takes it back. */
  frame: (spec) => moduleApi.directorStage?.frame?.(spec) ?? Promise.resolve({ ok: false, reason: "noStage" }),
  frameBack: () => { moduleApi.directorStage?.home?.(); },
  /** The action camera of a fight a combat module drives (dev/zones-api.md 39): a beat of an exchange, shot on this client only. */
  shot: (spec) => moduleApi.directorStage?.shot?.(spec) ?? Promise.resolve({ ok: false, reason: "noStage" }),
  shotEnd: () => moduleApi.directorStage?.shotEnd?.() ?? false,
  /** Who runs the rules: a combat module takes the map's own mechanics over (fire round, wrecking numbers, distance badges). */
  rulesDriver, drivenBy, wreckText,
  /** Why a write was refused, in the user's language; the active GM's name. */
  refusalText, activeGmName,
  /** The pure parts, for tests and other modules. */
  places: Places, keysLib: Keys, borders: Borders, statesLib: States, moves: Moves
};

export function registerZones() {
  // highlights and zone picking (interact.mjs): api.highlight, clearHighlights, highlights, showReach, pick, cancelPick, picking
  Object.assign(zonesApi, interactApi);
  registerInteract();
  // interaction on the map (board.mjs): token marks, lines, a move and an area under the pointer, menus, intentions
  Object.assign(zonesApi, boardApi);
  registerBoard();
  moduleApi.zones = zonesApi;
  Hooks.once("init", registerSettings);
  Hooks.once("setup", patchRuler);
  Hooks.once("ready", () => { patchRuler(); const m = game.modules.get(MODULE_ID); if ( m ) { m.api ??= moduleApi; m.api.zones ??= zonesApi; } });
  Hooks.on("canvasReady", onCanvasReady);
  Hooks.on("canvasTearDown", teardown);
  Hooks.on("updateScene", onUpdateScene);
  // "zones show in combat": follow fights as they start, end or change scene
  for ( const h of ["createCombat", "updateCombat", "deleteCombat"] ) Hooks.on(h, onFight);
  Hooks.on("controlToken", () => refresh());
  // badges and lines keep their size on screen: badges follow every zoom step, lines are drawn again after ~8 %
  Hooks.on("canvasPan", () => { if ( display?.root.visible ) display.onZoom(canvas.stage?.scale.x ?? 1); });
  Hooks.on("updateToken", (doc, changed) => {
    const fm = changed.flags?.[MODULE_ID];
    const alt = !!fm && touched(fm, "alt", "floor");
    if ( alt || "x" in changed || "y" in changed ) altBadge(doc.object);
    if ( ("x" in changed || "y" in changed || alt) && doc.object?.controlled ) refresh();
  });
  // where every token is, for "moinenMapsZoneEvent" (the document's position: told when the move is made, not when it has played)
  Hooks.on("updateToken", (doc, changed, _o, userId) => {
    if ( !S || doc.parent !== canvas.scene ) return;
    // (any change of this module's token flags is looked at: the place is only told when it really differs)
    const level = !!changed.flags?.[MODULE_ID];
    if ( level || "x" in changed || "y" in changed || "width" in changed || "height" in changed ) syncToken(doc, level && !("x" in changed || "y" in changed) ? "level" : "move", userId, _o?.mmMove ?? null);
  });
  // hook-veto: tactical play cancels the raw move and asks (cost / level) first
  Hooks.on("preUpdateToken", onPreUpdateToken);
  Hooks.on("updateToken", (doc, changed, options, userId) => { if ( FREE.size && userId === game.user.id ) onFreePlaced(doc, options); });
  if ( typeof window?.addEventListener === "function" ) trackAlt();
  Hooks.on("createToken", (doc, _o, userId) => { if ( S && doc.parent === canvas.scene ) syncToken(doc, "create", userId); });
  Hooks.on("deleteToken", (doc, _o, userId) => { if ( S && doc.parent === canvas.scene ) dropToken(doc, userId); });
  Hooks.on("drawToken", (t) => altBadge(t));
  Hooks.on("refreshToken", (t) => { if ( t._mmAlt || altOf(t.document) !== "ground" ) altBadge(t); });
  // a token that walks out of its building leaves its floor behind (the PAGE that moved it clears the flag). Cleanup MM-10: told by this
  // page's tag, not by the user id: the same user on a second tab or device has the same id, and every such page cleared it (one write
  // each). The move is tagged where it is made (preUpdateToken runs only on the page that sends it; Foundry sends the hook's options on
  // with the update, client-backend.mjs "Hooks may have changed options"); a move sent without that hook (noHook) carries no tag and
  // keeps the old rule, by user.
  Hooks.on("preUpdateToken", (doc, changed, options) => {
    if ( ("x" in changed || "y" in changed) && doc.getFlag(MODULE_ID, "floor") && !(PAGE_KEY in options) ) Object.assign(options, tagged());
  });
  Hooks.on("updateToken", (doc, changed, o, userId) => {
    const mine = PAGE_KEY in (o ?? {}) ? fromHere(o) : userId === game.user.id;
    if ( !mine || !("x" in changed || "y" in changed) || !doc.getFlag(MODULE_ID, "floor") || !Z || !doc.object ) return;
    if ( !floorOf(doc.object) ) doc.unsetFlag(MODULE_ID, "floor");
  });
  Hooks.on("moinenMapsZones", (kind) => { if ( kind !== "section" ) altBadges(); });
  Hooks.on("renderTokenHUD", onTokenHUD);
  for ( const h of ["moinenMapsFire", "moinenMapsWater", "moinenMapsDestruction"] ) Hooks.on(h, onLayer);
  Hooks.on("updateItem", (item) => { if ( item.parent && canvas.tokens?.controlled.some((t) => t.actor === item.parent) ) refresh(); });
  window.addEventListener("beforeunload", () => flushSave());
  document.addEventListener("visibilitychange", () => { if ( document.visibilityState === "hidden" ) flushSave(); });
}

export { ALTS, altCost, altOf, hasLifeSupport, setAltitude, setFloor } from "./zones-altitude.mjs";
export { nameOf, placeOf, setLevel, titleOf } from "./zones-places.mjs";
export { activeGmName, addEdge, addZoneState, apply, bordersChanged, buildBorder, canWrite, drawsFrames, edgeList, edgesOf, graph, refusalText, removeEdge, removeZoneState, restoreBorders, setBorderState, updateZoneState, zoneState, zoneStates } from "./zones-play.mjs";
export { beforeStep, forcedChain, freeSpot, move, moveCost, moveToZone, plan, planAlong, reach, tactical } from "./zones-move.mjs";
// (for the parts split from this file: zones-altitude.mjs, zones-places.mjs, zones-play.mjs, zones-move.mjs)
export { ED, K, LAST, M, M0, MAP, RS, S, TP, Z, pairAt, pinKeys, putOutStrokes, putState, redo, remark, scheduleSave, sx, sy, takeSave, undo, ver, writeZones, zonePoint };
