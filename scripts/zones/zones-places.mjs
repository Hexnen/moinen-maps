import { MODULE_ID } from "../config.mjs";
import * as Geo from "./geometry.mjs";
import * as Marks from "./marks.mjs";
import * as Places from "./places.mjs";
import * as Borders from "./borders.mjs";
import * as States from "./states.mjs";
import { addDeletion } from "../flag-diff.mjs";
import { ED, EVENT_HOOK, K, LAST, M, M0, MAP, RS, S, TP, Z, gridSize, sx, sy, ver, zoneName } from "./zones.mjs";
import { rawAlt } from "./zones-altitude.mjs";

/*
 * Split from zones.mjs (cleanup C7, MM-23): places, distances and the zone events other modules read (dev/zones-api.md). Its lookups
 * (QC) and the states last told (SNAP) are its own; zones.mjs drops them on teardown (dropPlaces) and re-exports its public names.
 */

/* ---------------------------------------------------------------- places, distances and events for other modules (dev/zones-api.md) */

const zoneAtNow = (x, y) => Geo.zoneAt(Z, x, y);
const keyOfId = (id) => K?.keyOf.get(id) ?? null;
// QC: the lookups of this state (places.mjs makeCache); SNAP: the zone and border states last told
let QC = null, SNAP = null;
/** (teardown) */
function dropPlaces() { QC = SNAP = null; }
/** The lookups of the zones as they are now (kept until the zones or their marks change). */
function cache() { if ( !QC || QC.Z !== Z || QC.M !== M ) QC = Places.makeCache(Z, M, { states: RS, own: M0?.zones, map: MAP, links: ED.links }); return QC; }
const mkPlace = (o) => Object.freeze(Places.makePlace(M, keyOfId, o));

/** A token's place (its document's position and flags, not the animation); null for a token of another scene. Kept per token. */
function placeOfDoc(doc) {
  if ( !doc || !S || doc.parent !== canvas.scene ) return null;
  const fl = doc.flags?.[MODULE_ID] ?? {};
  const stamp = `${ver}|${sx(doc)}|${sy(doc)}|${doc.width}|${doc.height}|${fl.alt ?? ""}|${fl.floor ?? ""}|${fl.air === true ? 1 : 0}`;
  const hit = TP.get(doc.id);
  if ( hit?.stamp === stamp ) return hit.place;
  const g = gridSize();
  const place = mkPlace({ id: Geo.zoneAt(Z, sx(doc) + (doc.width * g) / 2, sy(doc) + (doc.height * g) / 2), alt: rawAlt(doc), floor: fl.floor, air: fl.air === true });
  TP.set(doc.id, { stamp, place });
  return place;
}

/**
 * A place from whatever a caller has: a token (placeable or document), a zone key or spot string ("z3", "z3:elevated", "z3:f2",
 * "@sky"), a zone id (its ground level), a place, or { x, y, level, floor, airborne } / { zone, level, floor, area, airborne }.
 * null when it names nothing (an unknown key).
 */
export function placeOf(w) {
  if ( w == null || !S ) return null;
  if ( typeof w === "number" ) return mkPlace({ id: Z?.zones[w] ? w : -1 });
  if ( typeof w === "string" ) {
    const s = Places.parseSpot(w);
    if ( !s ) return null;
    if ( s.key[0] === "@" ) return mkPlace({ alt: s.alt });
    const id = K?.idOf.get(s.key);
    return id == null ? null : mkPlace({ id, alt: s.alt, floor: s.floor });
  }
  if ( typeof w !== "object" ) return null;
  const doc = w.document ?? w;
  if ( doc.documentName === "Token" ) return placeOfDoc(doc);
  const alt = Places.AREAS.includes(w.area) ? w.area : w.level === "floor" ? "ground" : (w.level ?? "ground");
  let id = -1;
  if ( typeof w.zone === "string" && w.zone[0] !== "@" ) { id = K?.idOf.get(w.zone) ?? -1; if ( id < 0 ) return null; }
  else if ( Number.isFinite(w.x) && Number.isFinite(w.y) ) id = Geo.zoneAt(Z, w.x, w.y);
  else if ( Number.isInteger(w.id) && Z?.zones[w.id] ) id = w.id;
  return mkPlace({ id, alt, floor: w.floor, air: w.airborne === true });
}

/** The number of a zone as its badge shows it ("3", "III", "C", "03"), for whatever names a place; null: no such zone. */
export function nameOf(w) {
  const p = placeOf(w);
  return p && p.id >= 0 ? zoneName(p.id) : null;
}
/**
 * A zone named in words, as the map's own tips and menus name it: "Zone 3" in the user's language with the badge's numeral.
 * `level: true` adds the level of a place that is not on the ground ("Zone 3, floor 2"). An off-map area: its name. null: no such zone.
 */
export function titleOf(w, { level = false } = {}) {
  const p = placeOf(w);
  if ( !p ) return null;
  const ZL = (k, d) => (d ? game.i18n.format(`MOINENMAPS.Zones.${k}`, d) : game.i18n.localize(`MOINENMAPS.Zones.${k}`));
  if ( p.area ) return ZL(`place.${p.area}`);
  if ( p.id < 0 ) return null;
  const title = ZL("zone.title", { n: zoneName(p.id) });
  if ( !level || p.level === "ground" ) return title;
  return ZL("place.at", { zone: title, level: p.level === "floor" ? ZL("place.floor", { n: p.floor }) : ZL(`place.${p.level === "elevated" ? (p.roof ? "roof" : "air") : p.level}`) });
}

/** The tokens in a zone: [{ token: TokenDocument, place }]. A bare zone key or id means every level of it; a place, a spot or a
 *  token means that level only (the book's "same zone"), unless `anyLevel`. The ground level alone: "z3:ground" (the ground
 *  spot "z3" is the bare key), a place, or { anyLevel: false }. */
function tokensInZone(w, { anyLevel = null } = {}) {
  const at = placeOf(w);
  if ( !at || at.zone == null ) return [];
  const bare = typeof w === "number" || (typeof w === "string" && w[0] !== "@" && !w.includes(":"));
  const all = at.area ? false : (anyLevel ?? bare);
  const out = [];
  for ( const doc of canvas.scene?.tokens ?? [] ) {
    const p = placeOfDoc(doc);
    if ( p && (all ? !p.area && p.zone === at.zone : p.spot === at.spot) ) out.push({ token: doc, place: p });
  }
  return out;
}

function zonesWithin(w, n, { way = "range" } = {}) {
  const at = placeOf(w);
  if ( !at || at.id < 0 ) return [];
  return Places.within(cache(), at.id, n, way).map((r) => ({ zone: keyOfId(r.id), id: r.id, d: r.d }));
}
function borderBetween(a, b) {
  const p = placeOf(a), q = placeOf(b);
  return p && q && p.id >= 0 && q.id >= 0 && p.id !== q.id ? Places.borderInfo(cache(), keyOfId, p.id, q.id) : null;
}
function bordersOf(w) {
  const p = placeOf(w);
  if ( !p || p.id < 0 ) return [];
  return [...(Z.adj.get(p.id)?.keys() ?? [])].map((b) => Places.borderInfo(cache(), keyOfId, p.id, b));
}
function zoneInfo(w) { const p = placeOf(w); return p && p.id >= 0 ? Places.zoneInfo(cache(), keyOfId, p.id) : null; }

/**
 * Put a token on a level without moving it on the map: { level: "ground" | "underground" | "elevated" | "floor", floor, airborne }
 * or { area: "sky" | "orbit" | "dimension" | "chase" } (or a spot string; its zone part is not used). Elevated above a standing
 * building is its rooftop unless `airborne: true`. Owners only. (Orbit through the orbit scene: api.orbit.send, as the HUD does.)
 */
export async function setLevel(token, to) {
  const doc = token?.document ?? token;
  if ( !doc?.isOwner || to == null ) return;
  const s = typeof to === "string" ? Places.parseSpot(to) : null;
  const o = typeof to === "string" ? (s ? { area: Places.areaOfKey(s.key), level: s.floor ? "floor" : s.alt, floor: s.floor } : null) : to;
  if ( !o ) return;
  const k = `flags.${MODULE_ID}`, set = {};
  const put = (name, v) => { if ( v == null ) addDeletion(set, `${k}.${name}`); else set[`${k}.${name}`] = v; };
  let alt = null, floor = null, air = null;
  if ( Places.AREAS.includes(o.area) ) alt = o.area;
  else if ( o.level === "underground" ) alt = "underground";
  else if ( o.level === "elevated" ) { alt = "elevated"; if ( o.airborne === true ) air = true; }
  else if ( o.level === "floor" ) {
    const n = placeOfDoc(doc)?.id >= 0 ? Marks.floorsOf(M, placeOfDoc(doc).id) : 0, f = Math.round(Number(o.floor) || 0);
    if ( f > 0 && f <= n ) floor = f;
  } else if ( o.level !== "ground" && o.level != null ) return;
  put("alt", alt); put("floor", floor); put("air", air);
  return doc.update(set);
}

/* ---- events: Hooks.on("moinenMapsZoneEvent", (type, payload) => ...) on every client */

const emit = (type, payload) => Hooks.callAll(EVENT_HOOK, type, { type, scene: canvas.scene?.id ?? null, version: ver, ...payload });

/** Tell where a token is now, if that is not where it was last told to be: "tokenLeft" then "tokenEntered". */
function syncToken(doc, cause, userId = null, move = null) {
  const to = placeOfDoc(doc);
  if ( !to ) return;
  const from = LAST.get(doc.id) ?? null;
  LAST.set(doc.id, to);
  if ( Places.placeSig(from) === Places.placeSig(to) ) return;
  if ( !from && cause !== "create" ) return;          // first sight of a token that was already there
  const d = { token: doc.id, uuid: doc.uuid, actor: doc.actorId ?? null, from, to, zoneChanged: from?.zone !== to.zone, levelChanged: !from || from.level !== to.level || from.floor !== to.floor || from.airborne !== to.airborne, cause, userId, move };
  if ( from ) emit("tokenLeft", d);
  emit("tokenEntered", d);
}
function dropToken(doc, userId = null) {
  const from = LAST.get(doc.id) ?? null;
  LAST.delete(doc.id); TP.delete(doc.id);
  if ( from ) emit("tokenLeft", { token: doc.id, uuid: doc.uuid, actor: doc.actorId ?? null, from, to: null, zoneChanged: true, levelChanged: true, cause: "delete", userId });
}

/** The states of the zones and borders now, by stable key. */
function stateSnap() {
  const zs = new Map(), bs = new Map();
  if ( Z && K ) {
    for ( const z of Z.zones ) { const recs = RS.get(z.id) ?? NONE; zs.set(K.keyOf.get(z.id), { id: z.id, props: M?.zones.get(z.id) ?? {}, recs, sig: States.statesSig(recs) }); }
    for ( const [pk, p] of Places.pairsOf(cache()) ) {
      const ka = K.keyOf.get(p.a), kb = K.keyOf.get(p.b), m = M?.borders.get(pk);
      bs.set(Places.borderKey(ka, kb), { zones: [ka, kb], kind: m?.kind ?? "open", sig: Borders.sigOf(m), m: m?.wall ? m : null });
    }
  }
  const es = new Map((S?.edges ?? []).map((e) => [e.id, e]));
  return { zs, bs, es };
}
const NONE = Object.freeze([]);
const propKeys = (a, b) => {
  const out = [];
  for ( const k of new Set([...Object.keys(a), ...Object.keys(b)]) ) if ( (Array.isArray(a[k]) ? a[k].join() : a[k]) !== (Array.isArray(b[k]) ? b[k].join() : b[k]) ) out.push(k);
  return out;
};
/** Take the first picture of a scene (nothing is told: it has just been opened). */
function prime() {
  SNAP = stateSnap();
  LAST.clear();
  for ( const doc of canvas.scene?.tokens ?? [] ) { const p = placeOfDoc(doc); if ( p ) LAST.set(doc.id, p); }
}
/**
 * The zones or their marks changed (`source`: "edit" this GM's own change, "sync" the scene flag written by another client,
 * "layers" the fire / destruction / water layers): tell every zone and border whose state is not what it was, then every token
 * that is not where it was.
 */
function announce(source) {
  if ( !S ) return;
  const was = SNAP ?? { zs: new Map(), bs: new Map(), es: new Map() }, now = SNAP = stateSnap();
  for ( const [key, n] of now.zs ) {
    const o = was.zs.get(key);
    const changed = o ? propKeys(o.props, n.props) : Object.keys(n.props);
    // ("states": the registry's records of the zone changed - one came, went, or had its level, end or exemptions changed)
    if ( (o?.sig ?? "") !== n.sig ) changed.push("states");
    if ( o && !changed.length ) continue;
    emit("zoneChanged", { zone: key, id: n.id, before: o ? o.props : null, after: n.props, changed, added: !o, removed: false, source, statesBefore: o ? o.recs : NONE, statesAfter: n.recs });
  }
  for ( const [key, o] of was.zs ) if ( !now.zs.has(key) ) emit("zoneChanged", { zone: key, id: -1, before: o.props, after: null, changed: Object.keys(o.props), added: false, removed: true, source, statesBefore: o.recs, statesAfter: NONE });
  for ( const [key, n] of now.bs ) {
    const o = was.bs.get(key);
    // (before / after: what the border amounts to, as always; was / now: its wall and door - told too when only those changed)
    if ( o?.kind !== n.kind || (o && o.sig !== n.sig) ) emit("borderChanged", { border: key, zones: n.zones, before: o?.kind ?? null, after: n.kind, source, was: o ? Borders.partsOf(o.m) : null, now: Borders.partsOf(n.m) });
  }
  for ( const [key, o] of was.bs ) if ( !now.bs.has(key) ) emit("borderChanged", { border: key, zones: o.zones, before: o.kind, after: null, source, was: Borders.partsOf(o.m), now: null });
  for ( const [id, e] of now.es ) { const o = was.es.get(id); if ( !o || JSON.stringify(o) !== JSON.stringify(e) ) emit("edgeChanged", { edge: id, before: o ?? null, after: e, source }); }
  for ( const [id, o] of was.es ) if ( !now.es.has(id) ) emit("edgeChanged", { edge: id, before: o, after: null, source });
  for ( const doc of canvas.scene?.tokens ?? [] ) syncToken(doc, "zones");
}

// (for zones.mjs and its other parts)
export { zoneAtNow, keyOfId, dropPlaces, cache, mkPlace, placeOfDoc, tokensInZone, zonesWithin, borderBetween, bordersOf, zoneInfo, emit, syncToken, dropToken, prime, announce };
