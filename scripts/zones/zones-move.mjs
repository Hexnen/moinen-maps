import { MODULE_ID } from "../config.mjs";
import * as Geo from "./geometry.mjs";
import { zonesText } from "./presets.mjs";
import * as Marks from "./marks.mjs";
import * as Places from "./places.mjs";
import * as Moves from "./moves.mjs";
import { flashToken } from "./board.mjs";
import { methodOf, byHandOf } from "./room.mjs";
import { esc } from "../util/html.mjs";
import { ED, K, M, S, Z, gridSize, sx, sy } from "./zones.mjs";
import { rawAlt } from "./zones-altitude.mjs";
import { cache, emit, keyOfId, mkPlace, placeOf, placeOfDoc, zoneAtNow } from "./zones-places.mjs";
import { drawOptions, drawsFrames, fail, mayMove, tokenDoc, tokenRow, tokenUpdate, writeTokens, zoneStates } from "./zones-play.mjs";

/*
 * Split from zones.mjs (cleanup C7, MM-23): movement (dev/zones-api.md 13-14): costs, plans, moves, the tactical drag and the GM's free
 * placement. zones.mjs re-exports its public names and wires its hooks.
 */

/* ---------------------------------------------------------------- movement (dev/zones-api.md 13-14) */

const BEFORE = [];
let moveSeq = 0, TACT = null;

/**
 * Ask to be asked before every step of every move made through `move()` on this client: fn(ctx) -> nothing | false |
 * { stop: true, reason, data } | { pass: true }, or a promise of one (moves.mjs runSteps). Returns the function that stops asking.
 */
export function beforeStep(fn) {
  if ( typeof fn !== "function" ) return () => {};
  BEFORE.push(fn);
  return () => { const i = BEFORE.indexOf(fn); if ( i >= 0 ) BEFORE.splice(i, 1); };
}

const docOf = (t) => { const d = t?.document ?? t; return d?.documentName === "Token" ? d : null; };
const centerOf = (doc) => { const g = gridSize(); return { x: sx(doc) + (doc.width * g) / 2, y: sy(doc) + (doc.height * g) / 2 }; };
/** A scene point for whatever names one: a token (its middle), { x, y }, or a place / key / spot (the middle of its zone). */
function pointOf(w) {
  const d = docOf(w);
  if ( d ) return centerOf(d);
  if ( w && typeof w === "object" && Number.isFinite(w.x) && Number.isFinite(w.y) ) return { x: w.x, y: w.y };
  const p = placeOf(w), z = p && p.id >= 0 ? Z.zones[p.id] : null;
  return z ? { x: z.label.x, y: z.label.y } : null;
}

/** What getting from one place to another costs a mover: { plan, cost, reachable } (moves.mjs plan / costOf). */
export function moveCost(a, b, profile = {}) {
  const pl = plan(a, b, profile);
  return { reachable: !!pl, plan: pl, cost: pl?.cost ?? null };
}
/** The move of a mover from a to b, step by step (temporary edges included), with its cost; null: no way. */
export function plan(a, b, profile = {}) {
  const p = placeOf(a), q = placeOf(b), prof = Moves.profileOf(profile);
  return p && q && prof ? Moves.plan(cache(), keyOfId, p, q, prof) : null;
}
/**
 * Where a mover can get to from a place: [{ zone, id, d, cost }] nearest first (`max`: no farther than this many borders and edges).
 * Counted from the level the mover is on, as plan() and moveCost() count it: `d` and `cost` are those of the plan to the zone's
 * ground (the stairs down a building included), and a zone this mover has no plan to from there (a walker hanging in the air, a
 * place its way of moving cannot be at) is left out. The mover's own zone is always the first row (d 0). `flat: true`: the borders
 * and edges alone, from the ground of the mover's zone whatever level it is on.
 */
export function reach(w, profile = {}, { max = Infinity, flat = false } = {}) {
  const p = placeOf(w), prof = Moves.profileOf(profile);
  if ( !p || p.id < 0 || !prof ) return [];
  const rows = Moves.reach(cache(), p.id, prof, max);
  // (on the plain ground the plan to a zone has exactly the horizontal steps: nothing more to work out)
  if ( flat === true || (p.level === "ground" && !p.airborne) ) return rows.map((r) => ({ zone: keyOfId(r.id), id: r.id, d: r.d, cost: r.cost }));
  const out = [];
  for ( const r of rows ) {
    if ( r.id === p.id ) { out.push({ zone: keyOfId(r.id), id: r.id, d: 0, cost: Moves.costOf(0, prof) }); continue; }
    const pl = Moves.plan(cache(), keyOfId, p, mkPlace({ id: r.id }), prof);
    if ( pl ) out.push({ zone: keyOfId(r.id), id: r.id, d: pl.total, cost: pl.cost });
  }
  return out.sort((a, b) => a.d - b.d || a.id - b.id);
}
/** The level a thrown or pushed mover keeps: elevated stays up (in the air), everything else comes out on the ground. */
const forcedEnd = (A, id) => mkPlace(A.level === "elevated" ? { id, alt: "elevated", air: true } : A.level === "underground" ? { id, alt: "underground" } : { id });
/**
 * The steps along a chain of zones somebody chose (keys, the first the mover's own zone): a forced move the GM edited, a route
 * picked by hand. `end`: { level, floor, airborne } of the last place (default: the ground; `forced`: the level the mover is on).
 * null: the chain does not hang together.
 */
export function planAlong(from, zoneKeys, { profile = null, end = null, forced = false } = {}) {
  const A = placeOf(from);
  if ( !A || A.id < 0 || !Array.isArray(zoneKeys) || !zoneKeys.length ) return null;
  const ids = zoneKeys.map((k) => K?.idOf.get(k) ?? -1);
  if ( ids.some((i) => i < 0) ) return null;
  const last = ids[ids.length - 1];
  const prof = Moves.profileOf(profile ?? { way: forced && A.level === "elevated" ? "air" : "walk" });
  if ( !prof ) return null;
  const B = end && typeof end === "object" ? placeOf({ ...end, id: last, zone: undefined, x: undefined, y: undefined }) : forced ? forcedEnd(A, last) : mkPlace({ id: last });
  if ( !B ) return null;
  // a forced chain that stays in the mover's zone goes straight up or down, one vertical zone a step
  if ( forced && end && ids.length === 1 && ids[0] === A.id && B ) {
    const steps = Moves.levelSteps(M, keyOfId, A, Moves.rungOf(M, B));
    return { ...Moves.planOfLevels(keyOfId, A, B, prof, steps), forced: true, vertical: true };
  }
  const pl = Moves.planAlong(cache(), keyOfId, A, ids, prof, B, { stairs: !forced });
  return pl && (forced ? { ...pl, forced: true } : pl);
}
/**
 * The chain of zones, levels and borders a forced move takes (Knockback, Slam, a throw): from where the mover is, `distance` zones
 * along a direction. The direction: `direction: { dx, dy }` or `{ angle }` (degrees, 0 = east, 90 = south), `awayFrom` (a token, a
 * point or a place: straight away from it) or `toward`. The result is a plan (as planAlong, `forced: true`) with
 * `ray: { dx, dy, end: "distance" | "edge", points }`; its borders that stop the mover carry `blocked: true` with their wall and
 * door - what hitting one does is the combat module's (answer the step). A GM who wants another chain: planAlong(from, keys, { forced: true }).
 * null: no direction (the two are on the same point), or the mover is in no zone.
 */
export function forcedChain(who, { direction = null, awayFrom = null, toward = null, distance = 1, profile = null } = {}) {
  const A = placeOf(who), from = pointOf(who);
  if ( !A || A.id < 0 || !from ) return null;
  const dz = vertical(direction);
  if ( dz ) return risePlan(A, from, dz, distance, profile);
  let dir = null;
  if ( direction && Number.isFinite(direction.angle) ) { const r = (direction.angle * Math.PI) / 180; dir = { dx: Math.cos(r), dy: Math.sin(r) }; }
  else if ( direction && Number.isFinite(direction.dx) && Number.isFinite(direction.dy) ) dir = { dx: direction.dx, dy: direction.dy };
  else if ( awayFrom != null ) { const p = pointOf(awayFrom); if ( p ) dir = { dx: from.x - p.x, dy: from.y - p.y }; }
  else if ( toward != null ) { const p = pointOf(toward); if ( p ) dir = { dx: p.x - from.x, dy: p.y - from.y }; }
  const L = dir ? Math.hypot(dir.dx, dir.dy) : 0;
  if ( !(L > 1e-6) ) return null;
  const g = gridSize(), dm = canvas.dimensions ?? {};
  const R = Moves.rayChain(cache(), zoneAtNow, from, dir, Math.max(0, Math.floor(Number(distance) || 0)), g / 4, Math.hypot(dm.width ?? 0, dm.height ?? 0) || 1e5);
  if ( !R ) return null;
  const pl = planAlong(A, R.ids.map(keyOfId), { profile, forced: true });
  return pl && { ...pl, ray: { dx: dir.dx / L, dy: dir.dy / L, end: R.end, points: R.points } };
}

/** A direction that is straight up or down: "up" | "down", { vertical: "up" | "down" }, { dz } with no dx / dy. -> 1 | -1 | 0 */
function vertical(d) {
  const v = typeof d === "string" ? d : d && typeof d === "object" ? (d.vertical ?? (Number.isFinite(d.dz) && !Number(d.dx) && !Number(d.dy) ? d.dz : null)) : null;
  return v === "up" || v > 0 ? 1 : v === "down" || v < 0 ? -1 : 0;
}
/**
 * The chain of a forced move straight up or down (moves.mjs riseChain): a plan with `forced: true`, `vertical: true` and
 * `ray: { dx: 0, dy: 0, dz, end: "distance" | "top" | "ground", points }`. Up ends in the air (above a building: over its
 * rooftop), down ends where it stops; every step says what it passes through (`slab`).
 */
function risePlan(A, from, dz, distance, profile) {
  const prof = Moves.profileOf(profile ?? { way: A.level === "elevated" ? "air" : "walk" });
  const R = prof ? Moves.riseChain(M, keyOfId, A, dz, Math.max(0, Math.floor(Number(distance) || 0))) : null;
  if ( !R ) return null;
  const n = Marks.floorsOf(M, A.id), h = R.rung;
  // (where no step is taken the mover stays as it is: standing on a rooftop is not turned into flying)
  const B = !R.steps.length ? A : mkPlace(h < 0 ? { id: A.id, alt: "underground" } : h > n ? { id: A.id, alt: "elevated", air: true } : { id: A.id, floor: h });
  return { ...Moves.planOfLevels(keyOfId, A, B, prof, R.steps), forced: true, vertical: true, ray: { dx: 0, dy: 0, dz, end: R.end, points: [{ x: from.x, y: from.y }] } };
}

/** The tokens of the scene as rectangles, without some of them. */
function takenRects(skip) {
  const g = gridSize(), out = [];
  for ( const d of canvas.scene?.tokens ?? [] ) if ( !skip.has(d.id) ) out.push({ x: sx(d), y: sy(d), w: d.width * g, h: d.height * g });
  return out;
}
/**
 * A free spot for a token inside a zone: { x, y, crowded } - the token's top-left corner (moves.mjs freeSpot). `token`: whose size
 * to fit and who not to count as in the way; `near`: a point to stay close to (default: the middle of the zone).
 */
export function freeSpot(w, { token = null, near = null, skip = null } = {}) {
  const p = placeOf(w), z = p && p.id >= 0 ? Z.zones[p.id] : null;
  if ( !z ) return null;
  const doc = docOf(token), g = gridSize();
  const out = new Set(skip ?? []); if ( doc ) out.add(doc.id);
  return Moves.freeSpot(z, { w: (doc?.width ?? 1) * g, h: (doc?.height ?? 1) * g, taken: takenRects(out), near, grid: g });
}

/** The token rows that put some tokens into a zone on a level: each on a free spot of its own near a point. */
function rowsInto(docs, zid, flags, near) {
  const g = gridSize(), z = Z.zones[zid], taken = takenRects(new Set(docs.map((d) => d.id))), rows = [];
  for ( const d of docs ) {
    const w = d.width * g, h = d.height * g;
    // a token that already stands in the zone stays where it is (a change of level only)
    const here = zoneAtNow(sx(d) + w / 2, sy(d) + h / 2) === zid;
    const sp = here ? { x: sx(d), y: sy(d) } : Moves.freeSpot(z, { w, h, taken, near, grid: g });
    taken.push({ x: sp.x, y: sp.y, w, h });
    rows.push({ id: d.id, x: sp.x, y: sp.y, ...flags });
  }
  return rows;
}
const levelFlags = (alt, floor, air) => ({ alt: alt === "ground" ? null : alt, floor: floor > 0 ? floor : null, air: air ? true : null });

/**
 * Put a token (with `group`: several) into a free spot of a zone, on the level the place names - no route, no steps, nobody
 * asked (a teleport, a GM's placement, a return from the sky). Off-map areas change the level only. Returns { ok, inverse, place }.
 */
export async function moveToZone(token, w, { group = [], near = null, options = {} } = {}) {
  const doc = docOf(token), p = placeOf(w);
  if ( !doc || !S || doc.parent !== canvas.scene ) return fail("noToken");
  if ( !p || (!p.area && p.id < 0) ) return fail("noZone");
  const docs = [doc, ...group.map(docOf).filter((d) => d && d !== doc && d.parent === canvas.scene)];
  const rows = p.area ? docs.map((d) => ({ id: d.id, alt: p.area, floor: null, air: null })) : rowsInto(docs, p.id, levelFlags(p.level === "floor" ? "ground" : p.level, p.floor, p.airborne), near);
  const r = await writeTokens(rows, { mmMove: `put${++moveSeq}`, ...options });
  return r.ok ? { ok: true, inverse: r.inverse, place: placeOfDoc(doc) } : r;
}

const stopWayOf = (way) => (way === "swim" || way === "range" ? "walk" : way === "swing" ? "air" : way);
/**
 * When the tokens' movement has played (best effort: a token without a canvas object has nothing to wait for). It stops waiting
 * when the client stops drawing frames (the animation would never end) and after 4 s at the latest.
 */
async function settled(docs) {
  const waits = docs.map((d) => d.object?.movementAnimationPromise).filter((p) => p && typeof p.then === "function");
  if ( !waits.length ) return;
  let over = false, timer = 0;
  const frozen = (async () => { while ( !over && (await drawsFrames(0)) ) await new Promise((r) => setTimeout(r, 200)); })();
  await Promise.race([Promise.allSettled(waits), frozen, new Promise((r) => { timer = setTimeout(r, 4000); })]);
  over = true; clearTimeout(timer);
}

/**
 * Move a token step by step: to a place (`to`, the route worked out from `profile`) or along a plan made before (`plan`: from
 * plan(), planAlong(), forcedChain()). Before every step the beforeStep listeners are asked and may stop the move (moves.mjs
 * runSteps); a border that stops the mover and that nobody opened or passed stops it too. Every step is ONE write of all the
 * movers (`group`: tokens that go along - carried, pulled, passengers, a group of minions - each to a free spot of its own in the
 * same zone and on the same level), so a group moves as one operation.
 *   opts: { profile, plan, group, drop: { x, y } (where in the last zone to end up near), forced, data (handed to the listeners),
 *           wait (default true: each step waits for the tokens to get there), options (for the token updates) }
 * The context a listener gets: { op, index, last, step, remaining, token, group, profile, plan, forced, data, from, to (places),
 *   border (as it is now) | edge, statesFrom, statesTo (the states of the zone left and of the zone entered) }.
 * Returns { ok, op, done, total, stopped: null | { index, reason, data, step }, place, inverse } - `inverse`: a "tokens" op that
 * puts every mover back where it started (null when no step was taken).
 * Runs on the client that calls it (a combat engine: the active GM's); the tokens must be the caller's to move.
 */
export async function move(token, to, o = {}) {
  const doc = docOf(token);
  if ( !doc || !S || !Z || doc.parent !== canvas.scene ) return fail("noToken");
  const group = [...new Set((o.group ?? []).map(docOf).filter((d) => d && d !== doc && d.parent === canvas.scene))], all = [doc, ...group];
  if ( !all.every(mayMove) ) return fail("notOwner");
  const A = placeOfDoc(doc), prof = Moves.profileOf(o.profile ?? (o.plan ? { way: o.plan.way === "range" ? "walk" : o.plan.way } : {}));
  if ( !prof ) return fail("badProfile");
  let pl = o.plan ?? null;
  if ( pl ) { if ( !Array.isArray(pl.steps) || (pl.from && pl.from.spot !== A.spot) ) return fail("stalePlan"); }
  else { const B = placeOf(to); pl = B ? Moves.plan(cache(), keyOfId, A, B, prof) : null; }
  if ( !pl ) return fail("noRoute");
  const op = `mv${++moveSeq}`, forced = !!(o.forced ?? pl.forced), steps = pl.steps, start = all.map(tokenRow), stopWay = stopWayOf(pl.way);
  const ids = all.map((d) => d.id), base = { op, token: doc.id, uuid: doc.uuid, group: ids.slice(1), forced };
  const idOfSpot = (spot) => { const s = Places.parseSpot(spot); return s ? { ...s, id: K?.idOf.get(s.key) ?? -1 } : null; };
  // the border of a step as it is NOW (a listener may have breached it; the GM may have redrawn the map under a long move)
  const liveBorder = (step) => { const a = idOfSpot(step.from), b = idOfSpot(step.to); return a && b && a.id >= 0 && b.id >= 0 ? Places.borderInfo(cache(), keyOfId, a.id, b.id) : null; };
  let still = false;
  emit("moveStarted", { ...base, way: pl.way, total: steps.length, zones: pl.zones?.slice() ?? [] });
  const R = await Moves.runSteps({
    steps, listeners: BEFORE,
    context: (step, index) => {
      const a = idOfSpot(step.from), b = idOfSpot(step.to);
      return {
        op, index, last: index === steps.length - 1, step, remaining: steps.slice(index), token: doc, group, profile: prof, plan: pl, forced, data: o.data ?? null,
        from: placeOfDoc(doc), to: placeOf(step.to),
        border: step.kind === "border" ? liveBorder(step) : null, edge: step.kind === "edge" ? step.edge : null,
        statesFrom: a && a.id >= 0 ? zoneStates(step.from, { anyLevel: false }) : [], statesTo: b && b.id >= 0 ? zoneStates(step.to, { anyLevel: false }) : []      // a step's ends are spots: that level (a ground spot is the bare key)
      };
    },
    blocked: (step) => {
      const b = idOfSpot(step.to);
      if ( !b || b.id < 0 ) return true;                                   // the zone is gone
      if ( step.kind === "border" ) { const br = liveBorder(step); return !br || !!br.stops[stopWay]; }
      if ( step.kind === "edge" ) return !ED.live.some((e) => e.id === step.edge?.id);
      return false;
    },
    perform: async (step, index) => {
      const s = idOfSpot(step.to), last = index === steps.length - 1;
      // in the air while passing; at the end as the plan's end says (a rooftop is stood on)
      const air = s.alt === "elevated" && (last ? !!pl.end?.airborne : true);
      const flags = levelFlags(s.alt, s.floor, air);
      let rows;
      if ( step.kind === "level" ) rows = all.map((d) => ({ id: d.id, ...flags }));
      else {
        const drop = last && o.drop && zoneAtNow(o.drop.x, o.drop.y) === s.id ? o.drop : null;
        rows = rowsInto(all, s.id, flags, drop ?? (step.kind === "border" && step.border ? { x: step.border.x, y: step.border.y } : null));
      }
      const opts = await drawOptions({ ...(o.options ?? {}), mmMove: op });
      // a token deleted while the move runs: without the mover the move ends here; one that only went along is left behind
      if ( !tokenDoc(doc.id) ) return { stop: true, reason: "noToken", data: { token: doc.id } };
      rows = rows.filter((r) => tokenDoc(r.id));
      if ( opts.animate === false ) still = true;
      await canvas.scene.updateEmbeddedDocuments("Token", rows.map(tokenUpdate), opts);
      if ( o.wait !== false && opts.animate !== false ) await settled(all.filter((d) => tokenDoc(d.id)));
    },
    after: (step, index) => emit("moveStep", { ...base, index, step, place: placeOfDoc(doc) })
  });
  emit("moveEnded", { ...base, done: R.done, total: steps.length, stopped: R.stopped, place: placeOfDoc(doc) });
  return { ok: true, op, done: R.done, total: steps.length, stopped: R.stopped, place: placeOfDoc(doc), inverse: R.done ? { op: "tokens", rows: start, skipMissing: true } : null, animated: R.done > 0 && !still };
}

/**
 * Cost confirmation when a token is dragged during tactical play (combat-plan 5.7 item 16). While it is on, a drag of a token
 * into ANOTHER zone by this client's user is not taken as it is: the route and its cost are worked out for the mover's profile
 * and `confirm(ctx)` is asked. A drag inside the zone goes through (moving inside a zone is free: book-dump 2383). A drop
 * outside every zone, and a drop into a zone from outside them, is a change of zone too: it is asked with `plan: null`,
 * `reachable: false` and the place outside (`zone: null`) as `to` / `from`; a yes moves nothing (there is no plan). The GM's own
 * such drop (`gm: true`, the free placement not switched off) is a placement like an Alt-drop: written, and `place(ctx)` told.
 *   tactical({ profile(tokenDoc) -> profile, confirm(ctx) -> true | false | Promise, when(tokenDoc) -> bool, gm: false })
 *   tactical(false)      off
 * ctx: { token, from, to (places), drop: { x, y } (the middle of where it was dropped), profile, plan, cost, reachable }.
 * confirm answers true: the map moves the token along the plan with move() (step by step, the listeners asked) - for a client
 * that may move it; anything else: the token stays (a combat module that sends the move to the GM as an intent answers false
 * after sending it). No `confirm`: a yes / no dialog with the cost. `gm: true` asks the GM's own drags too.
 * `levels: true` (with a `confirm`): a change of LEVEL this client's user makes outside a move - the token HUD's altitude button,
 * setAltitude / setFloor / setLevel - is held back the same way (book-dump 2386-2388: changing altitude is movement and has a
 * price, which is the combat module's to name). ctx: { token, from, to, level: true, drop: null, profile, plan, cost, reachable }
 * (`plan` null to or from an off-map area, or when this way of moving cannot be there). confirm answers true: the level is
 * written as it was asked for; anything else: the token stays where it is. Moves made through move() / moveToZone() / apply()
 * are never held.
 */
export function tactical(opts) {
  TACT = opts === false || opts == null ? null : { profile: opts.profile ?? null, confirm: opts.confirm ?? null, when: opts.when ?? null, gm: opts.gm === true, levels: opts.levels === true,
    free: opts.free === false ? false : true, place: typeof opts.place === "function" ? opts.place : null };
  return !!TACT;
}
/** Does tactical play hold a change of level of this token by this client's user (tactical({ levels: true, confirm }))? */
function levelHeld(doc) {
  if ( !TACT?.levels || !TACT.confirm || !S || !Z || !doc || doc.parent !== canvas.scene || (game.user.isGM && !TACT.gm) ) return false;
  try { return !TACT.when || !!TACT.when(doc); } catch { return false; }
}
/** The level flags an update would leave on a token: { alt, floor, air } (null: not set), or null when it touches none of them. */
function levelAfter(doc, changed) {
  const fm = changed?.flags?.[MODULE_ID];
  if ( !fm || typeof fm !== "object" ) return null;
  const cur = doc.flags?.[MODULE_ID] ?? {}, out = { alt: cur.alt ?? null, floor: cur.floor ?? null, air: cur.air === true ? true : null };
  let any = false;
  for ( const n of ["alt", "floor", "air"] ) {
    // (a value that is no plain string, number or true is a deletion, however this Foundry writes one)
    if ( n in fm ) { const v = fm[n]; out[n] = typeof v === "string" || typeof v === "number" || v === true ? v : null; any = true; }
    else if ( `-=${n}` in fm ) { out[n] = null; any = true; }
  }
  return any ? out : null;
}
/** The map's own token HUD (its altitude button) is writing a level of this token: an update of IT made then is a user's hand, not a
 *  script (section 41). Kept per token: another token moved meanwhile (a drag, a script) keeps its own answer. */
const HUD_HAND = new Map();                                          // token id -> HUD writes of it still running
async function byHud(doc, fn) {
  const id = doc?.id;
  HUD_HAND.set(id, (HUD_HAND.get(id) ?? 0) + 1);
  try { return await fn(); } finally { const n = HUD_HAND.get(id) - 1; if ( n > 0 ) HUD_HAND.set(id, n); else HUD_HAND.delete(id); }
}
/** How an update held by tactical play was made (zones-api 41): { method: Foundry's TokenMovementMethod, byHand }. A change of level
 *  alone carries no movement: the map's own HUD says "hud", anything else is "api" (a script: setLevel, a macro). */
function howMoved(doc, options, levelOnly = false) {
  const method = HUD_HAND.has(doc.id) ? "hud" : (levelOnly ? null : methodOf(options, doc.id)) ?? "api";
  return { method, byHand: byHandOf(method) };
}
/** Ask the combat module about a level change that was held back; a yes writes it (`write`: another way to make it, the orbit scene). */
async function askLevel(doc, lv, write = null, how = null) {
  const T = TACT;
  if ( !T?.confirm ) return;
  try {
    const g = gridSize(), from = placeOfDoc(doc);
    const to = mkPlace({ id: Geo.zoneAt(Z, sx(doc) + (doc.width * g) / 2, sy(doc) + (doc.height * g) / 2), alt: Places.ALT_VALUES.includes(lv.alt) ? lv.alt : "ground", floor: lv.floor, air: lv.air === true });
    if ( !from || Places.placeSig(from) === Places.placeSig(to) ) return;
    const prof = Moves.profileOf(T.profile?.(doc) ?? {}) ?? Moves.profileOf({});
    let pl = null;
    try { pl = from.area || to.area ? null : Moves.plan(cache(), keyOfId, from, to, prof); } catch { pl = null; }
    const hw = typeof how === "string" ? { method: how, byHand: byHandOf(how) } : how ?? { method: "api", byHand: false };
    const yes = await T.confirm({ token: doc, from, to, level: true, drop: null, profile: prof, plan: pl, cost: pl?.cost ?? null, reachable: !!pl || !!from.area || !!to.area, ...hw });
    if ( yes !== true ) return;
    if ( write ) await write();
    else { const { _id, ...flat } = tokenUpdate({ id: doc.id, alt: lv.alt ?? null, floor: lv.floor ?? null, air: lv.air === true ? true : null }); await doc.update(flat, { mmMove: `lv${++moveSeq}` }); }
  } catch ( err ) { console.warn(`${MODULE_ID} | zones: tactical level change`, err); }
}
function onPreUpdateToken(doc, changed, options, userId) {
  if ( !TACT || !S || !Z || userId !== game.user.id || options?.mmMove || doc.parent !== canvas.scene ) return;
  if ( !("x" in changed || "y" in changed) ) {
    // a change of level alone (the HUD's altitude button, setLevel): held while tactical play asks for it
    try {
      const lv = levelAfter(doc, changed);
      if ( !lv || !levelHeld(doc) ) return;
      const g = gridSize(), from = placeOfDoc(doc);
      const to = mkPlace({ id: Geo.zoneAt(Z, sx(doc) + (doc.width * g) / 2, sy(doc) + (doc.height * g) / 2), alt: Places.ALT_VALUES.includes(lv.alt) ? lv.alt : "ground", floor: lv.floor, air: lv.air === true });
      if ( !from || Places.placeSig(from) === Places.placeSig(to) ) return;      // the same place (a stale flag cleared): nothing to price
      askLevel(doc, lv, null, howMoved(doc, options, true));
      return false;
    } catch ( err ) { console.warn(`${MODULE_ID} | zones: tactical level change`, err); }
    return;
  }
  if ( game.user.isGM && !TACT.gm ) return;
  try {
    if ( TACT.when && !TACT.when(doc) ) return;
    // a GM who holds Alt while dropping the token PLACES it: no route, no price, nobody asked; the caller is told afterwards
    const how = howMoved(doc, options);
    const placeFree = () => {
      FREE.set(doc.id, { from: placeOfDoc(doc), how, row: { id: doc.id, x: sx(doc), y: sy(doc), alt: doc.flags?.[MODULE_ID]?.alt ?? null, floor: doc.flags?.[MODULE_ID]?.floor ?? null, air: doc.flags?.[MODULE_ID]?.air === true ? true : null } });
      if ( options && typeof options === "object" ) options.mmFree = true;
    };
    if ( game.user.isGM && TACT.free && altDown() ) { placeFree(); return; }
    const g = gridSize(), drop = { x: (changed.x ?? sx(doc)) + (doc.width * g) / 2, y: (changed.y ?? sy(doc)) + (doc.height * g) / 2 };
    const from = placeOfDoc(doc), id = zoneAtNow(drop.x, drop.y);
    // a move from one zone into another is a move that costs - also out of the zones and back into one (two free drags would
    // otherwise pass every wall); on an off-map level (sky, orbit) there is nothing to count
    if ( !from || from.area ) return;
    // (the GM's own drop out of the zones or into them from outside has no route to price: it is a placement, told like an Alt-drop)
    if ( game.user.isGM && TACT.free && (from.id < 0) !== (id < 0) ) { placeFree(); return; }
    const fl = doc.flags?.[MODULE_ID] ?? {}, lv = levelAfter(doc, changed);
    if ( id === from.id ) {
      // dropped where it stood (or outside the zones both times): free, unless the same update changes the level too
      if ( !lv || !levelHeld(doc) ) return;
      const to = mkPlace({ id, alt: Places.ALT_VALUES.includes(lv.alt) ? lv.alt : "ground", floor: lv.floor, air: lv.air === true });
      if ( Places.placeSig(from) === Places.placeSig(to) ) return;
      const { _id, ...flat } = tokenUpdate({ id: doc.id, ...("x" in changed ? { x: changed.x } : {}), ...("y" in changed ? { y: changed.y } : {}), alt: lv.alt ?? null, floor: lv.floor ?? null, air: lv.air === true ? true : null });
      askLevel(doc, lv, () => doc.update(flat, { mmMove: `lv${++moveSeq}` }), how);
      return false;
    }
    // (a level written in the same update is where the mover asks to end up; else it keeps the level it travels on)
    const alt = lv ? (Places.ALT_VALUES.includes(lv.alt) ? lv.alt : "ground") : rawAlt(doc);
    const to = mkPlace({ id, alt: alt === "underground" || alt === "elevated" || Places.AREAS.includes(alt) ? alt : "ground", floor: lv ? lv.floor : 0, air: lv ? lv.air === true : fl.air === true });
    askDrag(doc, from, to, drop, how);
    return false;
  } catch ( err ) { console.warn(`${MODULE_ID} | zones: tactical drag`, err); }
}
/** Is Alt held on this client (Foundry's keyboard, else what the last key or pointer event of this window said; a window that
 *  lost the focus holds no key: the key-up of an Alt+Tab never arrives). */
let altKey = false;
function altDown() {
  try { const k = game.keyboard; if ( typeof k?.isModifierActive === "function" ) return !!k.isModifierActive("Alt") || altKey; } catch {}
  return altKey;
}
/** (registerZones) what this window's keys and pointer say about Alt */
function trackAlt() {
  // (a press or a release of the pointer says it too: the drop of a drag is told before the token is written)
  for ( const ev of ["keydown", "keyup", "pointerdown", "pointerup"] ) window.addEventListener(ev, (e) => { altKey = !!e.altKey; }, true);
  window.addEventListener("blur", () => { altKey = false; });
}
/** Tokens a GM is placing free of cost right now: token id -> { from (place), row (where it stood, for the inverse) }. */
const FREE = new Map();
/** A GM's free placement was written: say so on the token and tell the combat module (tactical({ place })). */
function onFreePlaced(doc, options) {
  const f = FREE.get(doc.id);
  if ( !f || !options?.mmFree ) return;
  FREE.delete(doc.id);
  const g = gridSize(), to = placeOfDoc(doc);
  try { flashToken(doc, game.i18n.localize("MOINENMAPS.Zones.board.free")); } catch {}
  try { TACT?.place?.({ token: doc, from: f.from, to, drop: { x: sx(doc) + (doc.width * g) / 2, y: sy(doc) + (doc.height * g) / 2 }, free: true, inverse: { op: "tokens", rows: [f.row], skipMissing: true }, ...(f.how ?? {}) }); }
  catch ( err ) { console.warn(`${MODULE_ID} | zones: tactical placement`, err); }
}
async function askDrag(doc, from, to, drop, how = null) {
  const T = TACT;
  if ( !T ) return;
  try {
    const prof = Moves.profileOf(T.profile?.(doc) ?? {}) ?? Moves.profileOf({});
    const pl = Moves.plan(cache(), keyOfId, from, to, prof);
    // (`method` / `byHand`, section 41: a drag or the keys of this client's user, or an update a script made)
    const ctx = { token: doc, from, to, drop, profile: prof, plan: pl, cost: pl?.cost ?? null, reachable: !!pl, ...(how ?? { method: "api", byHand: false }) };
    const yes = T.confirm ? await T.confirm(ctx) : await askCost(ctx);
    if ( yes === true && pl ) await move(doc, to, { profile: prof, plan: pl, drop });
  } catch ( err ) { console.warn(`${MODULE_ID} | zones: tactical drag`, err); }
}
/** The map's own question when no combat module asks: the zones and the actions the move takes. */
async function askCost(ctx) {
  const DL = (k, d) => game.i18n.format(`MOINENMAPS.Zones.drag.${k}`, d ?? {});
  if ( !ctx.plan ) { ui.notifications.warn(DL("noWay", { name: ctx.token.name })); return false; }
  const c = ctx.cost;
  const text = c.stressActions != null && c.stressActions < c.actions ? DL("costStress", { name: ctx.token.name, zones: zonesText(c.total), n: c.actions, s: c.stressActions }) : DL("cost", { name: ctx.token.name, zones: zonesText(c.total), n: c.actions });
  try { return (await foundry.applications.api.DialogV2.confirm({ window: { title: DL("title") }, content: `<p>${esc(text)}</p>`, rejectClose: false })) === true; }
  catch { return false; }
}

// (for zones.mjs and its other parts)
export { moveSeq, TACT, levelHeld, byHud, askLevel, onPreUpdateToken, trackAlt, FREE, onFreePlaced };
