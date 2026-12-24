import { MODULE_ID, reducedMotion } from "../config.mjs";
import { put, touched } from "../flag-diff.mjs";
import { api as moduleApi } from "../attrs.mjs";
import * as M from "./model.mjs";
import { WeatherDisplay, displayPrograms } from "./display.mjs";
import { buildInfoOff, buildShelter, shelterShapes, layoutOf } from "./sources.mjs";
import { sharedNow } from "../shared-clock.mjs";
import { perfMode } from "../perf-mode.mjs";
import * as DModel from "../destruction/model.mjs";
import * as D from "../destruction/destruction.mjs";
import { view as viewOf, VIEW_FLAG, cleanView } from "../view-angle.mjs";
import { setWindProvider, setVortexProvider, setFireWetProvider, windVecAt, SPEED_SQ } from "../wind.mjs";
import * as TM from "./tornado-model.mjs";
import { TornadoDisplay, tornadoPrograms, prepareDirt } from "./tornado.mjs";
import { SteamLayer, steamProgram } from "./steam.mjs";
import { guardInfo } from "./guard.mjs";
import { warmPrograms, gateMeshes } from "../gl-warm.mjs";
import { arrivalPrograms, arrivalWork, arrivalQueues, mapUp } from "../arrival.mjs";
import { CloudDisplay, cloudPrograms } from "./clouds.mjs";
import { groundShown, groundStatus, blendModePm } from "./ground-layer.mjs";
import { parallaxSurface, surfacePrograms } from "./surface-ride.mjs";
import { PUDDLE_MODES, puddlePrograms } from "./puddles.mjs";
import * as SM from "./storm-model.mjs";
import { StormDisplay, stormPrograms } from "./storm.mjs";
import { LOOK_KEY, LOOKS, DEFAULT_LOOK, cleanLook } from "./lens-look.mjs";
import * as LookUI from "./lens-look-ui.mjs";
import { saveGate } from "../own-write.mjs";
import { isActiveGM } from "../util/writer.mjs";
import { cachedSetting, dropCachedSettings } from "../setting-cache.mjs";
import { onTheatre } from "../util/theatre.mjs";

/**
 * WEATHER, the engine: the scene's weather flag (model.mjs), the display (display.mjs) and the lens (lens.mjs), the GM's changes
 * (each one a key on the timeline: one scene write, then every client ramps on its own from the shared clock), the client's caps.
 * Public API: `game.modules.get("moinen-maps").api.weather`. Hook fired: "moinenMapsWeather" ("loaded" | "changed" | "state").
 *
 * COST WHEN OFF: no display object, no ticker, no texture: only these hooks. A future key (a change scheduled ahead) is one timer.
 */
let P = M.cleanParams();
let display = null, lens = null, tornado = null, tornadoTimer = 0, steam = null, clouds = null, storm = null;
let info = null, shelter = null, infoKey = "", shelterKey = "", infoJob = 0, infoBusy = "";
let timer = 0, shelterTimer = 0;
let lastState = null;

export const tell = (kind) => Hooks.callAll("moinenMapsWeather", kind);
export const params0 = () => P;

/** The art grid (the destruction layer's, as fire's): { ap, ox, oy, grid, aw, ah }. */
export function geo() {
  const r = DModel.sceneRect(), ap = D.state()?.ap ?? DModel.artPx(), grid = canvas.grid?.size ?? 100;
  return { ap, ox: r.x, oy: r.y, grid, aw: Math.max(1, Math.ceil(r.width / ap)), ah: Math.max(1, Math.ceil(r.height / ap)) };
}

/* ---------------------------------------------------------------- the client's caps */

// PERF: game.settings.get of a client setting reads local storage and builds a Setting document (~65 us a call on a 2x-throttled
// player) and detailCap / lensCap run several times per weather step (~30 ms per 6 s there). Kept by the module's setting cache
// (setting-cache.mjs); dropped when a setting changes (its hooks, and these settings' own onChange, which Foundry calls BEFORE the
// hooks; a change written by another tab of the same browser: the storage event, sync migration stage 4). A failed read is not kept.
const dropSettings = dropCachedSettings;
const setting = (k, d) => cachedSetting(k, d);   // (a failed read is never kept: setting-cache)
/** The highest world level this client draws (0 = off): its own setting, Performance Low caps at 2. */
export function detailCap() {
  const s = setting("weatherDetail", "3"); if ( s === "off" ) return 0;
  const c = Math.max(1, Math.min(3, Number(s) || 3));
  return perfMode() === "low" ? Math.min(c, 2) : c;
}
/** The highest lens level this client draws (0 = none): its setting; none in Performance Low or with reduced motion. */
export function lensCap() {
  const s = setting("weatherLens", "3"); if ( s === "off" || perfMode() === "low" || reducedMotion() ) return 0;
  return Math.max(1, Math.min(3, Number(s) || 3));
}
/** What this client draws on the puddles (puddles.mjs): its setting, Performance Low caps it at "simple" (no depth march). */
export function puddleMode() {
  const s = setting("weatherPuddles", "full"), m = PUDDLE_MODES.includes(s) ? s : "full";
  return m === "full" && perfMode() === "low" ? "simple" : m;
}
/** DROPS: the table's look of the lens (world, the GM's: every seat draws the same; lens-look.mjs). */
export const lensLook = () => cleanLook(setting(LOOK_KEY, DEFAULT_LOOK));
const shown = () => P.on && (P.who !== "gm" || game.user.isGM) && detailCap() > 0;

/**
 * The resolved state for this client: strengths capped (M.capFx: v <= cap + 0.35, s as the old `s <= cap - 1 + 0.35` bit for bit;
 * every fx entry { v, p, s }), densities scaled by performance / reduced motion, the view.
 */
function clientState(now = sharedNow()) {
  const st = M.resolve(P, now), fx = M.capFx(st.fx, detailCap());
  const pm = perfMode(), still = reducedMotion();
  const perf = (pm === "low" ? 0.3 : pm === "medium" ? 0.6 : 1) * (still ? 0.5 : 1);
  return { ...st, fx, perf, noNear: pm !== "high", sheen: pm !== "low", puddles: P.ground.puddles, reflect: P.ground.puddles ? puddleMode() : "off", view: viewOf(), seed: P.seed, lensCap: lensCap() };
}

/* ---------------------------------------------------------------- load / follow */

function load(scene = canvas.scene) {
  P = M.cleanParams(scene?.flags?.[MODULE_ID]?.[M.FLAG]);
  loadedFor = scene?.id ?? null;
}
/**
 * The scene whose weather P holds. While the next scene loads (canvasTearDown .. canvasReady) canvas.scene is already that scene
 * but P is not its weather yet: an edit then (the bar stays clickable, a nudge timer fires) would save one scene's weather into the
 * other, so edits wait until P is the shown scene's.
 */
let loadedFor = null;
const live = () => !!canvas.scene && loadedFor === canvas.scene.id;

// This page's saves in flight (own-write.mjs): the echo of an earlier save (or another client's save) arriving while a later save of
// ours is still on its way must not reset P to the scene, which does not hold that later save yet - the next edit would be built on
// the older P and its save (put: arrays replaced) would drop the change in flight for good. The scene is read once the last is back.
const saves = saveGate({ reload: () => { if ( !canvas.scene ) return; const stormWas = !!P.storm?.on; load(); refresh(); if ( P.storm?.on && !stormWas ) prewarm(); tell("changed"); } });

/**
 * TORNADOES AFTER THE FIRST TASK (stall hunt 3, 2026-12-04): their first frame - the map's dirt colours read on the CPU (~20 ms), their
 * first draw, which sent the whole map to the GPU (58 ms) - made the weather's canvasReady 90 ms of one frame on ZZ-ultra. While the
 * arrival holds the scene (arrival.mjs ARRIVAL WORK) the dirt is read in a frame of its own, then the tornadoes are made and drawn once
 * the map is on the GPU (mapUp): the scene shows them as before. Without a hold: at once, as before.
 */
let tornadoLater = false;
function onCanvasReady() {
  teardown();
  if ( !canvas.scene || onTheatre() ) return;
  load();
  if ( P.tornadoes?.length && shown() && arrivalQueues() ) {
    tornadoLater = true;
    arrivalWork(() => { if ( tornadoLater ) prepareDirt(geo()); });
    arrivalWork(() => { if ( !tornadoLater ) return; tornadoLater = false; syncTornadoes(); }, { ready: mapUp });
  }
  refresh();
  prewarm();
  tell("loaded");
}

/**
 * PRE-WARM: the weather's shader programs compiled in the background after the scene loads, so the frame a weather starts does not
 * compile up to a dozen of them at once (the cold-start hitch: on a GPU process whose program cache misses, one link is 0.3-4 s of
 * blocked main thread). With KHR_parallel_shader_compile each program is first compiled and linked off the main thread, exactly as
 * PIXI will (the same sources, the same link, the same sorted attribute bindings and relink), polled once a frame; the browser's
 * program cache then holds it, and PIXI's own compile of it, one per frame, is a cache hit of a few ms. Without the extension: one
 * plain PIXI compile per idle callback (the shared scripts/gl-warm.mjs). Programs already compiled are skipped;
 * `CONFIG.moinenMaps.weatherPrewarm = false` turns it off. Only where the weather can show for this client; the lens's only where
 * the scene's lens is on.
 */
let warmJob = 0;
/** The programs the weather of params `p` draws with on this client (none where it cannot show here). */
async function programsOf(p, { surface = false } = {}) {
  if ( !(p.on && (p.who !== "gm" || game.user.isGM) && detailCap() > 0) ) return [];
  const list = [...displayPrograms(), ...cloudPrograms(), ...tornadoPrograms(), steamProgram()];
  if ( p.ground?.puddles !== false && puddleMode() !== "off" ) list.push(...puddlePrograms());
  // (the falling weather's variants that ride a leaning map, where moinens-map-parallax offers its surface: with the scene's arrival
  // only; a weather started on a shown scene links them later, alone (surface-ride.mjs): their translation on top of this burst held
  // the GPU process ~0.5 s and with it the page's next synchronous GL call, 2026-12-03 on D3D11)
  if ( surface && parallaxSurface() ) list.push(...surfacePrograms());
  if ( p.lens?.on ) try { list.push(...(await import("./lens.mjs")).lensPrograms(lensLook())); } catch { /* compiled on first use */ }
  if ( p.storm?.on ) {
    list.push(...stormPrograms());
    if ( p.storm.bolts ) try { list.push((await import("../presets/lightning.mjs")).strikeProgram()); } catch { /* compiled on first use */ }
  }
  // (a mesh of these is left out of a frame until its program is linked: gl-warm.mjs)
  return gateMeshes(list);
}
async function prewarm() {
  const job = ++warmJob;
  if ( globalThis.CONFIG?.moinenMaps?.weatherPrewarm === false || !shown() ) return;
  await warmPrograms(await programsOf(P), () => job === warmJob && canvas.ready);
}
// ARRIVAL (scripts/arrival.mjs): the same list from the incoming scene's flag at canvasInit, linked while the scene loads
arrivalPrograms((scene) => (globalThis.CONFIG?.moinenMaps?.weatherPrewarm === false ? [] : programsOf(M.cleanParams(scene?.flags?.[MODULE_ID]?.[M.FLAG]), { surface: true })));

export function teardown() {
  clearTimeout(timer); timer = 0; clearTimeout(shelterTimer); shelterTimer = 0;
  clearTimeout(tornadoTimer); tornadoTimer = 0; tornadoLater = false;
  tornado?.destroy(); tornado = null;
  cancelIdle();
  display?.destroy(); display = null;
  steam?.destroy(); steam = null;
  clouds?.destroy(); clouds = null;
  storm?.destroy(); storm = null;
  lens?.destroy?.(); lens = null;
  info?.texture?.destroy(true); info = null; infoKey = ""; infoBusy = ""; infoJob++;
  shelter?.texture?.destroy(true); shelter = null; shelterKey = "";
  lastState = null;
  wetCache = { t: -1, v: null }; wetSince = null;
  clearInterval(outTimer); outTimer = 0;
  saves.reset();
  P = M.cleanParams(); loadedFor = null;
}

function onUpdateScene(scene, changed, options) {
  if ( scene.id !== canvas.scene?.id || onTheatre() ) return;
  const f = changed?.flags?.[MODULE_ID]; if ( !f ) return;
  if ( !touched(f, M.FLAG, VIEW_FLAG) ) return;
  // (a later save of this page is still on its way: read the scene once it is back - own-write.mjs)
  if ( saves.echo(options) === "keep" ) return;
  const stormWas = !!P.storm?.on;
  load(scene);
  refresh();
  if ( P.storm?.on && !stormWas ) prewarm();   // (the lightning just switched on: its programs in the background before its first flash)
  tell("changed");
}

/**
 * Show what the flag says now: make or drop the display, (re)build its sources, hand it the state. With nothing to show the display
 * is destroyed; a key that starts later is one timer.
 */
export function refresh() {
  clearTimeout(timer); timer = 0;
  if ( !canvas.ready || !canvas.scene ) return;
  syncTornadoes();
  syncFireOut();
  const now = sharedNow(), st = shown() ? clientState(now) : null;
  const live = !!st && (Object.keys(st.fx).length > 0 || st.wet > 0.002 || st.cover > 0.002);
  lastState = st;
  if ( !live ) {
    if ( display ) { display.destroy(); display = null; }
    if ( lens ) { lens.destroy(); lens = null; }
    if ( steam ) { steam.destroy(); steam = null; }
    if ( clouds ) { clouds.destroy(); clouds = null; }
    if ( storm ) { storm.destroy(); storm = null; }
    // (a key that has just started fades in from nothing: its first few ms are below the presence cut, so look again shortly)
    const next = P.keys.find((k) => k.t + k.dur > now && Object.keys(k.fx ?? {}).length);
    if ( next && shown() ) timer = setTimeout(() => { timer = 0; refresh(); }, Math.min(2 ** 31 - 1, Math.max(16, next.t > now ? next.t - now + 20 : 100)));
    return;
  }
  const g = geo();
  display ??= new WeatherDisplay();
  display.now = sharedNow; display.stAt = clientState;
  display.build(g, P.seed);
  sources(g);
  display.setSources(info, shelter);
  display.onStep = () => step();
  display.setState(st);
  syncLens(st);
  syncSteam();
  syncClouds(st);
  syncStorm(st);
}

/* ---------------------------------------------------------------- the rain's lightning (storm-model.mjs, storm.mjs) */

// the rain's WORLD presence at a shared moment (no client caps: every client sees the same flashes), one function per stored state
let rainPOf = null, rainPFn = null;
const rainP = () => {
  if ( rainPOf !== P ) { const Q = P; rainPOf = Q; rainPFn = (t) => M.stateAt(Q, t).fx.rain?.p ?? 0; }
  return rainPFn;
};
let stageOpts = null, stageLoading = false;
/** The client's flash / reduced-motion opt-outs (director/stage.mjs, loaded on the first storm; until then: calm). */
const flashOpts = () => {
  if ( stageOpts ) return stageOpts();
  if ( !stageLoading ) { stageLoading = true; import("../director/stage.mjs").then((m) => { stageOpts = m.clientOpts; }).catch(() => { stageOpts = () => ({}); }); }
  return { noFlash: true };
};
/** The lightning while the scene's storm is on (or a flash of the settings before a switch-off is still running) and it rains here. */
function syncStorm(st) {
  const S = P.storm ?? null, now = sharedNow();
  const preview = !!storm && !!display && storm.extra.some((e) => e.t + e.end > now);   // (a GM's local test flash still running)
  // (after a switch-off: until its running flashes and the gloom's fade are over)
  const want = preview || (!!S && (S.on || (S.prev?.on && now - S.t < SM.GLOOM_MS + SM.SPAN[1])) && !!display && !!st && (st.fx.rain?.p ?? 0) > 0.01);
  if ( !want ) { if ( storm ) { storm.destroy(); storm = null; } return; }
  try {
    storm ??= new StormDisplay();
    storm.now = sharedNow; storm.opts = flashOpts;
    storm.update(S, P.seed, rainP(), geo(), st?.view ?? viewOf(), display, clouds, now);
  } catch ( err ) { console.warn(`${MODULE_ID} | weather: lightning`, err); storm?.destroy(); storm = null; }
}

/** The lightning's settings (GM): { on, rate (per minute), power 0..1, near 0..1, bolts }; takes effect a moment ahead on every client. */
export function setStorm(patch = {}) {
  if ( !game.user.isGM || !live() ) return null;
  P = M.cleanParams({ ...P, storm: SM.withChange(P.storm ?? null, patch, sharedNow() + M.LEAD_MS) });
  refresh(); tell("params");
  prewarm();
  save();
  return { ...SM.cleanCore(P.storm) };
}

/** The cloud layer (clouds.mjs): the Clouds weather and the wind's cloud shadows, one field; no cover -> no display. */
function syncClouds(st) {
  const want = !!st && (!!st.fx.clouds || (st.fx.wind?.p > 0 && st.fx.wind.s > 0.02));
  if ( !want ) { if ( clouds ) { clouds.destroy(); clouds = null; } return; }
  try {
    clouds ??= new CloudDisplay();
    clouds.now = sharedNow;
    clouds.setState(st, P, sharedNow());
  } catch ( err ) { console.warn(`${MODULE_ID} | weather: clouds`, err); clouds?.destroy(); clouds = null; }
}

/** Steam over fire (steam.mjs): while the weather is live; its ticker returns at once when no fire is under rain or snow. */
function syncSteam() {
  try {
    steam ??= new SteamLayer();
    steam.now = sharedNow; steam.view = viewOf;
    // (once per state: lastState is a new object every 12 Hz step, and geo() costs more than the rest of the steam's tick)
    let wKey, wVal = [0, 0];
    steam.wind = () => {
      if ( wKey === lastState ) return wVal;
      wKey = lastState;
      const w = lastState?.wind; if ( !w || !(w.str > 0) ) return (wVal = [0, 0]);
      const g = geo(), a = (w.dir ?? 0) * Math.PI / 180, v = w.str * SPEED_SQ * (g.grid / g.ap) * 0.5;
      return (wVal = [Math.cos(a) * v, Math.sin(a) * v]);
    };
    steam.arm(!reducedMotion());
  } catch ( err ) { console.warn(`${MODULE_ID} | weather: steam`, err); steam?.destroy(); steam = null; }
}

/* ---------------------------------------------------------------- tornadoes (their own display: tornado.mjs) */

/**
 * Show the scene's tornadoes that are forming, on the ground or roping out; none -> no display. One that starts later is a timer;
 * one that is finished drops out (the display tells when all of its tornadoes are gone).
 */
function syncTornadoes() {
  if ( tornadoLater ) return;            // (its first sync is queued: TORNADOES AFTER THE FIRST TASK)
  clearTimeout(tornadoTimer); tornadoTimer = 0;
  if ( !canvas.ready || !canvas.scene ) return;
  const now = sharedNow(), grid = canvas.grid?.size ?? 100;
  const list = shown() ? P.tornadoes.filter((T) => !TM.phase(T, now, grid).gone) : [];
  const live = list.filter((T) => T.t0 <= now + 1000), later = list.filter((T) => T.t0 > now + 1000);
  if ( later.length ) tornadoTimer = setTimeout(() => { tornadoTimer = 0; syncTornadoes(); }, Math.min(2 ** 31 - 1, Math.min(...later.map((T) => T.t0)) - now - 900));
  if ( !live.length ) { if ( tornado ) { tornado.destroy(); tornado = null; } return; }
  try {
    tornado ??= new TornadoDisplay();
    tornado.now = sharedNow;
    tornado.onEmpty = () => setTimeout(syncTornadoes, 0);
    tornado.sync(live, geo(), { view: viewOf(), cap: detailCap(), still: reducedMotion() });
  } catch ( err ) { console.warn(`${MODULE_ID} | weather: tornado`, err); tornado?.destroy(); tornado = null; }
}

/** A GM edit of the tornado list: the finished ones are dropped, the list cleaned, saved; every client follows the flag. */
function saveTornadoes(list) {
  if ( !live() ) return Promise.resolve(false);
  const now = sharedNow(), grid = canvas.grid?.size ?? 100;
  P = M.cleanParams({ ...P, tornadoes: list.filter((T) => !TM.phase(T, now, grid).gone) });
  syncTornadoes(); tell("changed");
  return save();
}

export const tornadoApi = {
  /**
   * A new tornado (GM): `path` = scene points [[x, y], ...] or [{ x, y }, ...] (one point: it stays there, wandering); { level 1..3,
   * speed squares / s, size, wander squares, end "loop" | "stop" | "ropeOut", at shared ms }. Returns its id (null: not GM, or 3
   * already on the scene).
   */
  add(path, { level = TM.DEFAULTS.level, speed = TM.DEFAULTS.speed, size = TM.DEFAULTS.size, wander = TM.DEFAULTS.wander, end = TM.DEFAULTS.end, at = null } = {}) {
    if ( !game.user.isGM || !canvas.scene ) return null;
    const now = sharedNow(), grid = canvas.grid?.size ?? 100;
    const alive = P.tornadoes.filter((T) => !TM.phase(T, now, grid).gone);
    if ( alive.length >= TM.MAX_TORNADOES ) { ui.notifications?.warn(game.i18n.localize("MOINENMAPS.Weather.tornadoMax")); return null; }
    const id = foundry.utils.randomID(10), t0 = Math.round(at ?? now + M.LEAD_MS);
    const T = TM.cleanTornado({ id, path, t0, level, lv0: level, lvT: t0, speed, size, wander, end });
    if ( !T ) return null;
    saveTornadoes([...alive, T]);
    return id;
  },
  /** Change a tornado (GM): { level 1..3 float (ramps over 5 s from the level now), end, damage }. */
  update(id, patch = {}) {
    if ( !game.user.isGM ) return null;
    const now = sharedNow();
    const list = P.tornadoes.map((T) => {
      if ( T.id !== id ) return T;
      // (D6: the new ramp starts from the level now, a float; level a float 1..3, 0 is not a rope-out: remove() is)
      const n = patch.level !== undefined ? TM.retarget(T, patch.level, now) : { ...T };
      if ( patch.end !== undefined && TM.ENDS.includes(patch.end) ) n.end = patch.end;
      if ( patch.damage !== undefined ) n.damage = patch.damage === true;
      return n;
    });
    saveTornadoes(list);
    return P.tornadoes.find((T) => T.id === id) ?? null;
  },
  /** Send a tornado away (GM): it ropes out over a few seconds; { now: true } removes it at once. */
  remove(id, { now: cut = false } = {}) {
    if ( !game.user.isGM ) return;
    const now = Math.round(sharedNow() + M.LEAD_MS);
    saveTornadoes(cut ? P.tornadoes.filter((T) => T.id !== id) : P.tornadoes.map((T) => T.id === id && (T.out === null || T.out > now) ? { ...T, out: now } : T));
  },
  /** Every tornado ropes out (GM); { now: true } removes them at once. */
  clear({ now: cut = false } = {}) {
    if ( !game.user.isGM ) return;
    const now = Math.round(sharedNow() + M.LEAD_MS);
    saveTornadoes(cut ? [] : P.tornadoes.map((T) => (T.out === null || T.out > now) ? { ...T, out: now } : T));
  },
  /** The scene's tornadoes with where they are now: [{ ...record, x, y, phase, s, v (the level now, 1..3: s + 1) }]. */
  list() {
    const now = sharedNow(), grid = canvas.grid?.size ?? 100;
    return P.tornadoes.map((T) => { const [x, y] = TM.baseAt(T, now, grid), s = TM.levelS(T, now); return { ...foundry.utils.deepClone(T), x, y, phase: TM.phase(T, now, grid), s, v: s + 1 }; });
  },
  /** Where a tornado's base is at shared ms `t` (default now): { x, y } scene px, or null. */
  positionAt(id, t = sharedNow()) { const T = P.tornadoes.find((T) => T.id === id); if ( !T ) return null; const [x, y] = TM.baseAt(T, t, canvas.grid?.size ?? 100); return { x, y }; },
  /** The wind a tornado adds at a scene point now: { x, y } squares / s. */
  windAt(x, y) {
    const g = canvas.grid?.size ?? 100; let vx = 0, vy = 0;
    for ( const v of TM.vortices(P.tornadoes, sharedNow(), g) ) { const [a, b] = TM.vortexWind(v, x / g, y / g); vx += a; vy += b; }
    return { x: vx, y: vy };
  },
  display: () => tornado,
  model: TM
};

/* ---------------------------------------------------------------- rain and snow over fire (research D9) */

/**
 * What the weather does to fire now, for the fire layer (wind.mjs fireWet): the WORLD state (no client caps: every client that sees
 * the weather dims the fire the same), cached for 50 ms. null = nothing (weather off, hidden from this player, or no keys).
 */
let wetCache = { t: -1, v: null };
function fireWetNow() {
  if ( !P.on || !canvas.scene || (P.who === "gm" && !game.user.isGM) || (!P.keys.length && !P.base) ) return null;
  const now = sharedNow(), t = Math.floor(now / 50);
  if ( t !== wetCache.t ) { const w = M.fireWet(M.resolve(P, now)); wetCache = { t, v: w.dim > 0 || w.steam > 0 ? w : null }; }
  return wetCache.v;
}

/**
 * RAIN PUTS FIRE OUT (opt-in per scene, P.fire.out): once it has rained hard enough for long enough (rain table fireOut: 90 / 45 / 20 s
 * at levels 1 / 2 / 3, presence at least 0.5), the active GM puts every burning fire stroke out through the fire API (one write; the
 * fire goes out on every client with its own out animation; undoable). Checked at most once a second; one writer, idempotent.
 */
let wetSince = null, outChecked = 0, outTimer = 0;
/* the check runs on its own 1 s timer, not on the display's ticker: a world rule must not depend on this client's weather detail
   setting (no display at "off"), on its performance mode or on the ticker (paused with the tab); fireOutCheck itself keeps it to the
   active GM */
function syncFireOut() {
  const want = !!(P.on && P.fire?.out);
  if ( want && !outTimer ) { outTimer = setInterval(() => { try { fireOutCheck(); } catch ( err ) { console.warn(`${MODULE_ID} | weather: rain puts fire out`, err); } }, 500); }   // (fireOutCheck keeps it to once a second)
  else if ( !want && outTimer ) { clearInterval(outTimer); outTimer = 0; wetSince = null; }
}
function fireOutCheck(now = sharedNow()) {
  if ( now - outChecked < 1000 ) return;
  outChecked = now;
  if ( !P.fire.out || !P.on || !isActiveGM({ match: "user" }) ) { wetSince = null; return; }
  const w = M.fireWet(M.resolve(P, now));
  if ( !Number.isFinite(w.outAfter) ) { wetSince = null; return; }
  // (since when it has rained hard enough, read from the weather's own timeline the first time - not from when this client began to
  // look: a GM who comes back to the scene, or a new active GM, does not start the wait again)
  wetSince ??= wetStart(now, w.outAfter * 1000);
  if ( now - wetSince < w.outAfter * 1000 ) return;
  // (the out time comes from the timeline, not from this check's moment: the active GM's second page - same user, its own timer -
  // may put the same fire out before this one's write reaches it, and then writes the same out time, so the animation does not jump.
  // A spell that began long before this page looked: the whole second now)
  const due = wetSince + w.outAfter * 1000, at = now - due <= 2000 ? due : Math.floor(now / 1000) * 1000;
  wetSince = null;
  const F = moduleApi.fire; if ( !F?.list ) return;
  // every fire stroke burning now: list() already holds timed preset fires whose out time is still to come; a stroke that has not
  // caught yet (q ahead) is left alone - the next check after it catches puts it out
  const ids = F.list().filter((x) => x.k === "fire" && !(x.q > now)).map((x) => x.id);
  // (not an undo step: a world rule, not the GM's edit - and each of the active GM's pages runs it, so each would push one)
  if ( ids.length ) F.remove(ids, { at, undoable: false });
}

/** The start of the wet spell that holds at `now`, looked back on the timeline in 1 s steps (at most `upTo` ms back). */
function wetStart(now, upTo) {
  // (whole seconds of the shared clock: every page that looks finds the same start)
  const t0 = Math.floor(now / 1000) * 1000;
  let t = t0;
  for ( let back = 1000; back <= upTo + 1000; back += 1000 ) {
    const at = t0 - back;
    if ( !Number.isFinite(M.fireWet(M.resolve(P, at)).outAfter) ) break;
    t = at;
  }
  return t;
}

/** At most 12 times a second (the display's ticker): the state moves along the timeline. */
function step() {
  if ( !display ) return;
  const st = clientState();
  lastState = st;
  if ( !Object.keys(st.fx).length && st.wet <= 0.002 && st.cover <= 0.002 && st.steady ) { refresh(); return; }
  display.setState(st);
  syncLens(st);
  syncClouds(st);
  syncStorm(st);
  const s1 = Math.floor(Date.now() / 1000);
  if ( s1 !== stateTold ) { stateTold = s1; tell("state"); }   // (the dock's status line, once a second)
}
let stateTold = 0;

/* ---------------------------------------------------------------- the lens (on-glass effects) */

let LensClass = null;
/** Lazily loaded (lens.mjs): a client without lens effects never loads its shaders. */
async function lensClass() { return LensClass ??= (await import("./lens.mjs")).WeatherLens; }
function syncLens(st) {
  // (a lens fixed at strength 0 draws nothing: M.lensP 0)
  const want = !!st && P.lens.on && st.lensCap > 0 && M.lensP(P) > 0 && Object.keys(st.fx).some((e) => M.TABLES[e]?.lens && (e !== "embers" || P.lens.heat));
  if ( !want ) { if ( lens ) { lens.destroy(); lens = null; } return; }
  if ( !lens ) {
    if ( lens === null && !LensClass ) { lens = false; lensClass().then(() => { lens = null; if ( display ) syncLens(lastState); }); return; }
    if ( lens === false ) return;
    lens = new LensClass();
    lens.now = sharedNow; lens.stAt = clientState;
  }
  lens.look = lensLook();   // (DROPS: a new look re-makes the lens's targets and programs on its next frame)
  lens.setState(st, P);
}

/* ---------------------------------------------------------------- sources (ground info, shelter) */

let idleId = 0, idleKey = "";
function cancelIdle() { if ( idleId ) { (globalThis.cancelIdleCallback ?? clearTimeout)(idleId); idleId = 0; } idleKey = ""; }
function sources(g) {
  const L = layoutOf(g.aw, g.ah);
  const bg = canvas.primary?.background?.texture?.baseTexture?.cacheId ?? canvas.level?.background?.src ?? canvas.scene?.firstLevel?.background?.src ?? "";
  const ik = `${canvas.scene.id}|${bg}|${g.ap}|${g.aw}x${g.ah}`;
  // (a build still waiting for another grid - the art grid the destruction layer loads a moment later - is dropped for this one)
  if ( idleId && idleKey !== ik ) cancelIdle();
  if ( ik !== infoKey && !idleId && infoBusy !== ik ) {
    const job = ++infoJob;
    idleKey = ik;
    // (the contrast and the samples are worked out in a worker: 14-39 ms on the page before)
    const run = async () => {
      idleId = 0; idleKey = "";
      if ( job !== infoJob || !display ) return;
      infoBusy = ik;
      try {
        const I = await buildInfoOff(g);
        if ( job !== infoJob || !display || canvas.scene?.id !== ik.split("|")[0] ) { I.texture.destroy(true); return; }
        info?.texture?.destroy(true); info = I; infoKey = ik; display?.setSources(info, shelter); lens?.setInfo?.(info);
      }
      catch ( err ) { console.warn(`${MODULE_ID} | weather: ground info`, err); if ( job === infoJob ) infoKey = ik; }
      finally { if ( job === infoJob ) infoBusy = ""; }
    };
    idleId = globalThis.requestIdleCallback ? requestIdleCallback(run, { timeout: 1500 }) : setTimeout(run, 50);
  }
  const shapes = shelterShapes(), sk = JSON.stringify([ik, shapes]);
  if ( sk !== shelterKey ) {
    shelterKey = sk;
    shelter?.texture?.destroy(true);
    try { shelter = buildShelter(g, L, shapes); } catch ( err ) { console.warn(`${MODULE_ID} | weather: shelter`, err); shelter = null; }
  }
}
/** Tiles or regions changed: the shelter is rebuilt (debounced), only while there is weather. */
function shelterSoon() {
  if ( !display ) return;
  clearTimeout(shelterTimer);
  shelterTimer = setTimeout(() => { shelterTimer = 0; if ( display ) { sources(geo()); display.setSources(info, shelter); } }, 250);
}

/* ---------------------------------------------------------------- edits (GM) */

async function write(upd) {
  if ( !game.user.isGM || !live() ) return false;
  try { await saves.send(canvas.scene, upd); return true; } catch ( err ) { console.warn(`${MODULE_ID} | weather: could not save`, err); return false; }
}
const flagKey = `flags.${MODULE_ID}.${M.FLAG}`;
// (the stored params are REPLACED: a base without the drift or an effect the old one had, a storm gone - deleted, not kept by the merge)
function save() { return write(put({}, flagKey, canvas.scene?.flags?.[MODULE_ID]?.[M.FLAG], { ...P, v: M.VERSION })); }

/**
 * A CHANGE on the timeline (GM): `change` = M.withKey's { preset?, level?, fx? (a patch), clouds?, wind?, i? (v1) }; `over` ms (the transition), `at` shared ms (default
 * now + the lead). One scene write; every client ramps from the shared clock.
 */
export function change(chg, { over = M.DEFAULT_DUR, at = null } = {}) {
  if ( !game.user.isGM || !live() ) return null;
  const now = at ?? sharedNow();
  const { keys, base } = M.withKey(P, chg, now, { dur: Math.max(0, Number(over) || 0), lead: at === null ? M.LEAD_MS : 0 });
  P = M.cleanParams({ ...P, keys, base });
  refresh(); tell("changed");
  save();
  return M.current(P);
}

/** Dry the ground now (GM): the newest started key stays (a running change goes on); the wetness starts again from 0. */
export function dryNow() {
  if ( !game.user.isGM || !live() ) return;
  const now = Math.round(sharedNow());
  const started = P.keys.filter((k) => k.t <= now), later = P.keys.filter((k) => k.t > now), keep = started[started.length - 1];
  const from = keep ? M.stateAt(P, keep.t) : M.stateAt(P, now);
  // (the cloud drift built up so far goes into the new base, as withKey's fold does: else the clouds jump back to drift 0 on every client)
  const drift = M.cloudDrift(P, now);
  P = M.cleanParams({ ...P, keys: [...(keep ? [keep] : []), ...later], base: { t: now, fx: from.fx, wind: from.wind, wet: 0, cover: 0, drift } });
  refresh(); tell("changed");
  save();
}

/** Layer settings (GM): { on, who, ground: {...}, lens: {...}, seed }. */
export function setParams(patch) {
  if ( !game.user.isGM || !live() ) return;
  P = M.cleanParams({ ...P, ...patch, ground: { ...P.ground, ...(patch.ground ?? {}) }, lens: { ...P.lens, ...(patch.lens ?? {}) }, fire: { ...P.fire, ...(patch.fire ?? {}) },
    clouds: { ...P.clouds, ...(patch.clouds ?? {}) } });
  refresh(); tell("params");
  save();
}

/** The cloud layer's look (GM): { mode "sky" | "shadows", rays }; each switch fades on the shared clock from a moment just ahead. */
export function setCloudLook({ mode, rays } = {}) {
  if ( !game.user.isGM ) return;
  const C = { ...P.clouds }, t = Math.round(sharedNow() + M.LEAD_MS);
  // (a switch back during a running fade starts from where the fade is: the new fade's start is moved so the weight is continuous)
  const flip = (on, T) => { const w = M.cloudSwitch(on, T, t); return t - Math.round(M.CLOUD_FADE * inv(on ? 1 - w : w)); };
  if ( mode !== undefined && M.CLOUD_MODES.includes(mode) && mode !== C.mode ) { C.modeT = flip(C.mode === "sky", C.modeT); C.mode = mode; }
  if ( rays !== undefined && !!rays !== C.rays ) { C.raysT = flip(C.rays, C.raysT); C.rays = !!rays; }
  setParams({ clouds: C });
}
/** The inverse of the smoothstep on 0..1 (the fade's progress for a weight). */
const inv = (y) => { y = Math.min(1, Math.max(0, y)); return 0.5 - Math.sin(Math.asin(1 - 2 * y) / 3); };

/** The scene's view angle (shared with fire): a preset name or { lift, squash }. */
export function setView(v) {
  if ( !game.user.isGM || !canvas.scene ) return;
  const cv = cleanView(typeof v === "string" ? { preset: v } : v);
  write(put({}, `flags.${MODULE_ID}.${VIEW_FLAG}`, canvas.scene?.flags?.[MODULE_ID]?.[VIEW_FLAG], { lift: cv.lift, squash: cv.squash }));
}

/* ---------------------------------------------------------------- the api */

/**
 * READ-ONLY LINK for a module that lays the map on a surface (moinens-map-parallax drape.mjs; the pattern of the destruction's
 * depthLink v1). Frozen, version 1:
 *   layers()  { ground } = the weather's ground layer (ground-layer.mjs: the ground, the splashes, the cloud shadows) while something
 *             in it is drawn, else null. A filter on it is seen by the layer itself, which then writes (add, 1 - k) (linear).
 *   bounds()  the scene rect (scene px {x, y, w, h}) the layer can draw in
 *   blend     the blend mode to lay such a filter's result over the frame with (premultiplied "over", the frame's alpha kept)
 * Nothing here is called without such a reader; the getters cost nothing.
 */
const depthLink = Object.freeze({
  v: 1,
  layers: () => { const g = groundShown(); return g ? { ground: g } : null; },
  bounds: () => { const r = canvas?.dimensions?.sceneRect; return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; },
  get blend() { return blendModePm(); }
});

export const weatherApi = {
  depthLink,
  /** The resolved WORLD state now (or at shared ms `t`): { fx: { eff: { v, p, s } }, wind, wet, cover, steady, until, key }. */
  state: (t) => M.resolve(P, t ?? sharedNow()),
  /**
   * Change the weather: a preset name ("clear", "rain", ...) or { preset?, fx?, wind? }; { level 0..3.35 (a float strength; the old
   * 1..3 mean the same), i 0..1 (v1 fine intensity: folds in as level + (i - 0.5) x 0.7), over ms, at shared ms }.
   */
  set(what, { level, i, over = M.DEFAULT_DUR, at = null } = {}) { return change(M.setChange(what, { level, i }), { over, at }); },
  /** Change only the strength of the current preset's effects: level(n 0..3.35 float (0 removes them), { i (v1), over }). */
  level(n, { i, over = M.DEFAULT_DUR } = {}) { return change(M.levelChange(n, { i }), { over }); },
  /**
   * Per-effect strengths: strength({ rain: 2.4, wind: 1, clouds: 0 }, { over, at }) patches the newest key (0 / null removes an effect,
   * the others are kept; GM). Always returns M.strengthsOf: { preset, level, target: { eff: v }, live: { eff: v }, steady, until }.
   * Without a patch it only reads.
   */
  strength(patch, { over = M.DEFAULT_DUR, at = null } = {}) {
    const c = M.strengthChange(patch);
    if ( c ) change(c, { over, at });
    return M.strengthsOf(P, sharedNow());
  },
  /** The scene wind: { dir (deg, 0 = right, 90 = down), str 0..1, gust 0..1 }, { over ms }. */
  wind(w, { over = 5000 } = {}) { return change({ wind: w }, { over }); },
  /** Lens effects (scene default): { on, level: "auto" | a fixed strength 0..3.35 (below 1 fades the level-1 lens in), strength 0..1, heat }. */
  lens(l = {}) { setParams({ lens: l }); return { ...P.lens }; },
  /**
   * DROPS: the table's look of the lens: "pixel" (default) or "smooth". `look()` reads it; `look(v)` (GM) writes the world setting, every
   * seat follows at once. Returns the look in force (a player's write is refused: the GM chooses for the table).
   */
  async look(v) {
    if ( v === undefined ) return lensLook();
    if ( !game.user?.isGM ) { ui.notifications?.warn(game.i18n.localize("MOINENMAPS.Weather.look.gmOnly")); return lensLook(); }
    const n = cleanLook(v); if ( n !== lensLook() ) await game.settings.set(MODULE_ID, LOOK_KEY, n);
    return lensLook();
  },
  /** DROPS: open the lens window (the table's look, read-only for a player; this seat's own lens cap). */
  openLook: () => LookUI.open(),
  clear({ over = M.DEFAULT_DUR } = {}) { return change({ preset: "clear" }, { over }); },
  presets: () => Object.keys(M.PRESETS),
  levels: (preset) => M.levels(preset),
  params: () => foundry.utils.deepClone(P), setParams, setView, view: () => viewOf(),
  /** The wind at a scene point now: { x, y } in squares per second, g the gust value. */
  windAt(x, y) {
    const st = M.resolve(P, sharedNow()), g = canvas.grid?.size ?? 100;
    const v = windVecAt(st.wind, x / g, y / g, (sharedNow() / 1000) % 3600, P.seed);
    return { x: v.x * SPEED_SQ, y: v.y * SPEED_SQ, g: v.g };
  },
  /** How much it rains at a point now (0..~1.35; 0 under a roof is not checked here), for other layers (fire). */
  rainAt() { const r = M.resolve(P, sharedNow()).fx.rain; return r ? r.p * M.gate([0.35, 0.7, 1], r.s) : 0; },
  /** How it stands on this client: what is drawn, instances, last tick ms, lens; `state` = this client's capped state (fx { v, p, s }). */
  status: () => ({ on: P.on, who: P.who, shown: shown(), display: !!display, ticking: !!display?.ticking, lens: !!lens, detail: detailCap(), lensCap: lensCap(),
    info: !!info, shelter: !!shelter, ...(display?.stats ?? {}), lensStats: lens?.stats ?? null, tornado: tornado ? { ...tornado.stats } : null, steam: steam ? { ...steam.stats } : null, clouds: clouds ? { ...clouds.stats, on: clouds.ticking } : null,
    storm: storm ? { ...storm.stats } : null, fireWet: fireWetNow(), state: lastState,
    surface: display?.ride?.status() ?? null, groundLayer: groundStatus(), puddles: display?.puddles?.status() ?? null }),
  /** The cloud layer: { level 0 (off) .. 3.35 (a float strength), mode "sky" | "shadows", rays true | false }, { over ms } (GM). Returns { level (the target strength), mode, rays, ... }. */
  clouds({ level, mode, rays } = {}, { over = M.DEFAULT_DUR } = {}) {
    if ( mode !== undefined || rays !== undefined ) setCloudLook({ mode, rays });
    if ( level !== undefined ) change(M.cloudsChange(level), { over });
    return { level: M.current(P)?.fx?.clouds ?? 0, ...P.clouds };
  },
  /** The rain's lightning: settings { on, rate, power, near, bolts } (GM; none: just read them). */
  lightning(patch) { if ( patch && Object.keys(patch).length ) return setStorm(patch); return SM.cleanCore(P.storm ?? null); },
  /** A local preview flash (this client only, nothing written): "far" | "mid" | "close". */
  previewFlash(kind = "close") {
    if ( !display || !lastState ) return null;
    if ( !storm ) { storm = new StormDisplay(); storm.now = sharedNow; storm.opts = flashOpts; storm.update(P.storm ?? null, P.seed, rainP(), geo(), lastState.view ?? viewOf(), display, clouds, sharedNow()); }
    return storm.preview(SM.KINDS.includes(kind) ? kind : "close", sharedNow());
  },
  /**
   * The storm's flashes that show any light in [t0, t1] (shared ms), the WORLD's (no client caps: whether this client draws the storm
   * or not, every seat gets the same list; [] while the weather is off or hidden from this player). The weather sounds hear them.
   */
  flashes(t0, t1) { return P.on && P.storm && !(P.who === "gm" && !game.user.isGM) ? SM.flashes(P.storm, P.seed, t0, t1, rainP()) : []; },
  stormDisplay: () => storm, stormModel: SM,
  display: () => display, lensDisplay: () => lens, cloudDisplay: () => clouds, tornadoDisplay: () => tornado, steamDisplay: () => steam, guard: guardInfo, refresh, model: M, geo,
  tornado: tornadoApi
};

/* ---------------------------------------------------------------- wiring */

export function registerWeatherSettings() {
  const ch = (k) => ({ off: `MOINENMAPS.Weather.cap.off`, 1: `MOINENMAPS.Weather.cap.1`, 2: `MOINENMAPS.Weather.cap.2`, 3: `MOINENMAPS.Weather.cap.3` });
  game.settings.register(MODULE_ID, "weatherDetail", { name: "MOINENMAPS.Weather.set.detail", hint: "MOINENMAPS.Weather.set.detailHint", scope: "client", config: true, type: String, default: "3", choices: ch(), onChange: () => { dropSettings(); refresh(); tell("client"); } });
  game.settings.register(MODULE_ID, "weatherLens", { name: "MOINENMAPS.Weather.set.lens", hint: "MOINENMAPS.Weather.set.lensHint", scope: "client", config: true, type: String, default: "3", choices: ch(), onChange: () => { dropSettings(); refresh(); tell("client"); } });
  // DROPS: the look of the lens, the TABLE's (GMALLMAPS rule): world, the GM's (restricted), out of Foundry's list (config: false: a
  // player would not see a restricted world setting there at all); shown to everyone in the lens window (menu below; the GM's weather
  // dock has it too), live on every seat (onChange: the lens re-makes itself on its next frame, the pre-warm links the new look)
  game.settings.register(MODULE_ID, LOOK_KEY, { name: "MOINENMAPS.Weather.look.name", hint: "MOINENMAPS.Weather.look.hint", scope: "world", config: false, restricted: true,
    type: String, default: DEFAULT_LOOK, choices: Object.fromEntries(LOOKS.map((k) => [k, `MOINENMAPS.Weather.look.${k}`])),
    onChange: () => { dropSettings(); refresh(); prewarm(); tell("client"); LookUI.follow(); } });
  game.settings.registerMenu(MODULE_ID, "weatherLensTable", { name: "MOINENMAPS.Weather.look.menu", label: "MOINENMAPS.Weather.look.open", hint: "MOINENMAPS.Weather.look.menuHint",
    icon: "fa-solid fa-droplet", type: LookUI.menuClass(), restricted: false });
  // the puddles' reflections, rain rings and light glints on this client (puddles.mjs): off / simple (no depth) / full
  game.settings.register(MODULE_ID, "weatherPuddles", { name: "MOINENMAPS.Weather.set.puddles", hint: "MOINENMAPS.Weather.set.puddlesHint", scope: "client", config: true, type: String, default: "full",
    choices: { off: "MOINENMAPS.Weather.set.puddlesOff", simple: "MOINENMAPS.Weather.set.puddlesSimple", full: "MOINENMAPS.Weather.set.puddlesFull" }, onChange: () => { dropSettings(); refresh(); prewarm(); tell("client"); } });
  // the GM's last transition time (s) in the bar
  game.settings.register(MODULE_ID, "weatherOver", { scope: "client", config: false, type: Number, default: 20 });
}

export function registerWeather() {
  moduleApi.weather = weatherApi;
  // (weather hidden from the players - who "gm" - leaves their fire alone too, as fireWetNow does)
  const hidden = () => P.who === "gm" && !game.user.isGM;
  setWindProvider(() => (P.on && canvas.scene && !hidden() ? M.resolve(P, sharedNow()).wind : null));
  setVortexProvider(() => (P.on && canvas.scene && !hidden() && P.tornadoes.length ? TM.vortices(P.tornadoes, sharedNow(), canvas.grid?.size ?? 100) : []));
  setFireWetProvider(fireWetNow);
  Hooks.once("init", registerWeatherSettings);
  Hooks.on("clientSettingChanged", dropSettings);
  Hooks.on("canvasReady", onCanvasReady);
  Hooks.on("canvasTearDown", teardown);
  Hooks.on("updateScene", onUpdateScene);
  Hooks.on("moinenMapsPerfMode", () => refresh());
  Hooks.on("moinenMapsDestruction", (kind) => { if ( kind === "loaded" && display ) refresh(); });
  for ( const h of ["createTile", "updateTile", "deleteTile", "createRegion", "updateRegion", "deleteRegion", "createRegionBehavior", "updateRegionBehavior", "deleteRegionBehavior"] ) Hooks.on(h, shelterSoon);
  Hooks.once("ready", () => { const m = game.modules.get(MODULE_ID); if ( m ) { m.api ??= moduleApi; m.api.weather ??= weatherApi; } });
}
