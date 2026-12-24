import { MODULE_ID } from "./config.mjs";
import { api } from "./attrs.mjs";
import { warmPrograms, warming, warmingCount, adoptStats, poolStats, gateStats } from "./gl-warm.mjs";
import * as Progress from "./progress.mjs";
import { upload, nextFrame } from "./net/reveal.mjs";

/**
 * ARRIVAL (zz-arrival, 2026-11-28): the first entry onto a heavy scene (ZZ-ultra: weather at max with a lens, storm and tornadoes,
 * fire, damage, water, 60 lights) stuttered for seconds. Measured cold (dev/zz-ultra-arrival.md): the frames after canvasReady were
 * held by SHADER LINKS done on the main thread at first use - Foundry's own light shaders (~0.6 s in one frame), the weather's, the
 * tornado's, the lens's (0.6-2.7 s EACH on a cold program cache, 14 s in all on a fresh profile) - and by the GPU uploads of the
 * scene's big textures, all inside the first seconds the scene was on screen.
 *
 * Two parts, both lossless (the same programs, the same picture; only when the work happens moves):
 *  1. EARLY LINKS: from canvasInit (the texture load: the main thread mostly waits) every program the scene is known to draw with is
 *     linked in the background (gl-warm.mjs: KHR_parallel_shader_compile, then ADOPTED by PIXI - no second compile). Each layer
 *     names its programs for a scene (`arrivalPrograms(fn)`); at canvasReady the stage itself is walked too (every mesh's and filter's
 *     program, Foundry's light sources' layers): whatever is there and not linked yet joins.
 *  2. THE HOLD: from canvasReady the new scene is not PRESENTED (the renderer's display render of the stage is skipped, and so is a
 *     layer's own render-texture pass that would draw with a program still linking; the ticker, every layer's preparation and
 *     Foundry's own refreshes run as usual) until those links are done - at most HOLD_MAX ms. Meanwhile the screen keeps what it showed
 *     during the load (Foundry's transition picture of the previous scene, or the loading screen); the progress line says "Opening the
 *     scene" if it lasts. Then the scene shows with its programs linked: no first-use link stalls in the frames people watch. A program
 *     PIXI wants before its link is done waits for that link (gl-warm.mjs), never compiles a second time. Textures are NOT pre-uploaded:
 *     tried, it put +300 MB of hidden layers' textures on the GPU (Foundry keeps the stage hidden until its transition, so what the first
 *     frame draws cannot be told) for no measurable gain.
 * `CONFIG.moinenMaps.arrivalHold = false` (or localStorage "mm-arrival" = "off") turns the hold off; `CONFIG.moinenMaps.arrivalWarm =
 * false` the early links (A/B). `api.arrival.status()` tells what the last arrival did.
 */
const HOLD_MAX = 6000;          // ms after canvasReady at the most (a cold GPU program cache, a login: what is not linked by then is waited for at first use)
// ... unless the links are still MOVING then (a program adopted or finished within PROGRESS_MS): held on, up to HOLD_HARD. Stall hunt
// 2026-12-04, The Warehouse on a fresh profile: the first wave of ~70 links was read at ~5 s and the GLSL 1 programs' relinks (core's light
// shaders among them) were still running at 6 s; the release frame then waited for them, 450-650 ms of one frozen frame. With the hold kept
// while they move the scene shows ~1 s later on that first-ever load, without the frozen frame; a stuck link still ends at HOLD_HARD.
const HOLD_HARD = 10000;
const PROGRESS_MS = 3000;
const POLL = 25;                // ms between checks while holding
const WALK_FOR = 600;           // ms after canvasReady the stage is walked again for programs made by the first ticks (light meshes, filters)
// ... and every WALK_EVERY ms after that while the hold lasts (cold stall 2026-12-06, fresh profile, a heavy scene: Map Edge Glow's mesh came
// ~0.4 s after canvasReady, after its map analysis; the early walks had passed and a hold over HOLD_MAX lets go without the late walk, so
// PIXI compiled its program in the release frame, 118-145 ms; Foundry's lighting program the same, 35-52 ms)
const WALK_EVERY = 500;

const off = () => { if ( globalThis.CONFIG?.moinenMaps?.arrivalHold === false ) return true; try { return localStorage.getItem("mm-arrival") === "off"; } catch { return false; } };
const warmOff = () => globalThis.CONFIG?.moinenMaps?.arrivalWarm === false;

const providers = [];
/** A layer names the programs it will draw a scene with: `fn(scene)` -> Program[] (or a promise of them); called at canvasInit. */
export function arrivalPrograms(fn) { providers.push(fn); }

let life = 0, held = false, holdT0 = 0, initT0 = 0, last = null, skips = 0;
// (the arrival's OWN links in flight: the hold waits for these, not for every warm-up of the page - stall hunt 2026-12-04: on a cold
// profile the presets' and the fire's idle warm-ups, started 3 s after canvasReady, joined the pool and kept warmingCount() up, so the
// hold ran to its cap with 56 programs linking and the release frame waited for the stage's last links, 300-500 ms)
let own = 0;
/**
 * AFTER THE ARRIVAL: background warm-ups that the scene's first frames do not draw with (the firing presets' programs, the fire's idle
 * warm-up, its continuous-level variants) start once the arrival is over - its hold released, or no hold - so they never queue in front
 * of the links the hold waits for. -> Promise (resolves at once when no arrival is in progress).
 */
let arriving = false, waiters = [];
export function afterArrival() { return arriving ? new Promise((res) => waiters.push(res)) : Promise.resolve(); }
function arrived() { arriving = false; const w = waiters; waiters = []; for ( const f of w ) f(); }

/**
 * A pass skipped by the hold is skipped SILENTLY for its caller: a one-shot baker (the destruction band cache draws a band once and keeps
 * it) would keep a blank texture. Such a baker reads `arrivalSkips()` around its draw and, when it moved, draws again once the hold is
 * over (`arrivalHeld()` false). A per-frame pass needs nothing: its next frame draws.
 */
export const arrivalSkips = () => skips + gateStats.skips;   // (a draw left out for its program, gl-warm.mjs: the same)
export const arrivalHeld = () => held;

/**
 * ARRIVAL WORK (stall hunt 3, 2026-12-04): canvasReady runs every layer's handler in ONE task - on ZZ-ultra 240 ms of this module's own
 * work in one frame (the tornadoes' first frame 90, the zones' first drawing 36-70, ...). A layer's part that the first PRESENTED frame
 * needs but the canvasReady task does not is queued here: while a hold is coming (canvasInit .. canvasReady) or on, each job runs in a
 * task of its own after a frame, in order, and the hold is let go only once all have run - at its cap the rest runs at once, before
 * the release. The scene is not presented meanwhile, so the picture it first shows is the same. Without a hold (off): run now.
 * `ready()` (optional): the job waits (a frame at a time, WORK_WAIT frames at the most) until it says true.
 * -> Promise (resolves when the job has run, or was dropped by a scene change)
 */
const WORK_WAIT = 90;
let pending = false;
const work = [];
let working = false;
/** Would a job queued now wait for a frame of its own (a hold is coming or on)? */
export const arrivalQueues = () => (held || pending) && !off();
export function arrivalWork(fn, { ready = null } = {}) {
  if ( !arrivalQueues() ) { fn(); return Promise.resolve(); }
  return new Promise((done) => {
    work.push({ fn, ready, my: life, n: 0, done });
    if ( !working ) runWork();
  });
}
function runJob(j) {
  try { j.fn(); } catch ( err ) { console.error(`${MODULE_ID} | arrival work`, err); }
  if ( last ) last.work = (last.work ?? 0) + 1;
  j.done();
}
async function runWork() {
  working = true;
  try {
    while ( work.length ) {
      await nextFrame();
      await new Promise((res) => setTimeout(res, 0));   // (a task of its own, after the frame)
      const j = work[0]; if ( !j ) break;
      if ( j.my !== life ) { work.shift(); j.done(); continue; }
      if ( j.ready && ++j.n < WORK_WAIT && !j.ready() ) continue;
      work.shift(); runJob(j);
    }
  } finally { working = false; }
}
/** The queued jobs now, in order (the hold's cap, a release). */
function flushWork() { for ( const j of work.splice(0) ) { if ( j.my === life ) runJob(j); else j.done(); } }

/**
 * THE MAP FIRST (stall hunt 3): the scene's map texture went to the GPU in ONE upload in whichever pass first drew with it - the
 * tornadoes' first frame, the damage's band cache, Foundry's first frame: 58-82 ms (a 16-64 MPx picture). From the moment it is
 * loaded (the canvas draw) it goes up in row bands, a few ms a frame, through the page's upload queue (net/reveal.mjs upload: the same
 * texture as one upload makes). `mapUp()`: it is on the GPU (or there is none).
 */
let mapDone = true;
export const mapUp = () => mapDone;
function mapTexture() {
  // (the scene's map as Foundry's texture loader has it, by its path: loaded early in the draw, before the map's mesh is made)
  const src = canvas.level?.background?.src;
  try { return src ? foundry.canvas.TextureLoader.loader.getCache(src) : null; } catch { return null; }
}
async function upMap(my) {
  mapDone = false;
  try {
    // (the map is loaded during the draw: looked for once a frame until canvasReady, a little after)
    let bt = null;
    for ( let i = 0; i < 600 && my === life && !(bt = mapTexture()); i++ ) { if ( canvas.ready && i > 30 ) break; await nextFrame(); }
    if ( bt && my === life && !globalThis.CONFIG?.moinenMaps?.noMapBands ) { if ( last ) last.mapMpx = Math.round(bt.realWidth * bt.realHeight / 1e5) / 10; await upload([bt], 6); }
  } finally { if ( my === life ) mapDone = true; }
}

/** The renderer's display render of the stage is skipped while holding (render-texture renders - a layer's own passes - are not). */
function hookRender() {
  const R = canvas.app?.renderer; if ( !R || R._mmArrival ) return;
  const render = R.render;
  R.render = function (obj, options, ...rest) {
    if ( held ) {
      const rt = options?.renderTexture ?? (options instanceof PIXI.RenderTexture ? options : null);
      if ( obj === canvas.stage && !rt ) { if ( last ) last.skipped++; return; }
      // a layer's own pass (into its render texture) that would draw with a program still linking in the background: not now - PIXI
      // would wait for that link in this frame (seconds on a cold cache: a lens pass held one frame 4.5 s); nothing is shown meanwhile
      if ( obj !== canvas.stage && usesWarming(obj) ) { skips++; if ( last ) last.passSkipped++; return; }
    }
    return render.call(this, obj, options, ...rest);
  };
  R._mmArrival = true;
}

/** Does `obj` (a layer's pass: a mesh, or a few) draw with a program that is still linking in the background? */
function usesWarming(obj) {
  if ( !warmingCount() ) return false;
  const stack = [obj];
  for ( let n = 0; stack.length && n < 64; n++ ) {
    const o = stack.pop();
    if ( !o ) continue;
    if ( o.shader?.program && warming(o.shader.program) ) return true;
    if ( o.filters ) for ( const f of o.filters ) if ( f?.program && warming(f.program) ) return true;
    if ( o.children?.length ) for ( const c of o.children ) stack.push(c);
  }
  return false;
}

/** Every program the display objects under `root` draw with (meshes' shaders, filters), and the light sources' layers. */
function stagePrograms(root) {
  const out = new Set(), seen = new Set(), stack = [root];
  const add = (p) => { if ( p && typeof p.vertexSrc === "string" && typeof p.fragmentSrc === "string" ) out.add(p); };
  while ( stack.length ) {
    const o = stack.pop();
    if ( !o || seen.has(o) || o.destroyed ) continue;
    seen.add(o);
    add(o.shader?.program);
    // (a blur filter draws with its two passes' programs, not its own: the first presented frame linked one, 62-69 ms, stall hunt 2026-12-04)
    if ( o.filters ) for ( const f of o.filters ) { add(f?.program); add(f?.blurXFilter?.program); add(f?.blurYFilter?.program); }
    if ( o.children?.length ) for ( const c of o.children ) stack.push(c);
  }
  // (the batch renderers' shaders - core's occlusion / depth samplers among them: made at the renderer's start, compiled by their first
  // flush, ~20 ms each in the first presented frame)
  for ( const pl of Object.values(canvas.app?.renderer?.plugins ?? {}) ) add(pl?._shader?.program);
  const fx = canvas.effects;
  // (core's illumination baseline is drawn by hand from the lights' render, never a child of the stage: its program was compiled in
  // the release frame, 73-93 ms, stall hunt 2026-12-04)
  add(fx?.illumination?.baselineMesh?.shader?.program);
  for ( const coll of [fx?.lightSources, fx?.darknessSources, canvas.environment?.globalLightSource ? [canvas.environment.globalLightSource] : null] ) {
    if ( !coll ) continue;
    for ( const s of (coll.values?.() ?? coll) ) for ( const l of Object.values(s?.layers ?? {}) ) { add(l?.shader?.program); if ( l?.mesh && !seen.has(l.mesh) ) stack.push(l.mesh); }
  }
  while ( stack.length ) { const o = stack.pop(); if ( !o || seen.has(o) ) continue; seen.add(o); add(o.shader?.program); for ( const c of o.children ?? [] ) stack.push(c); }
  return [...out];
}

/**
 * CORE FIRST (2026-12-03, stall-load on The Warehouse, cold page): the programs CORE's first frames draw with - the stage's SMAA
 * passes (canvas.stage.filters, Foundry's performance mode: core makes the filter only after canvasInit), the blur passes, the
 * smooth-graphics shader (PIXI.Graphics: the first Graphics baked or drawn) - were never in the early links: PIXI compiled them in
 * those frames, during the load, behind this module's early links of the scene in the GPU process: the SMAA edge pass (a small
 * program) waited 1011 ms, its weights pass 300 ms, the graphics shader 266 ms. Their links now start FIRST at canvasInit, before
 * every other early link of the scene, and PIXI adopts them (gl-warm.mjs); the scene's own early links (the providers' lists here,
 * load-warm.mjs) start once they are done or after CORE_FIRST_MS (started together they still met the SMAA pass's first use half
 * linked: 0.6-1 s). The same programs, the same picture: only when they are linked moves.
 */
const CORE_SRC = /SMAA_|vBlurTexCoords/;
const CORE_FIRST_MS = 1500;
let coreLife = -1, coreP = Promise.resolve();
function corePrograms() {
  const r = canvas.app?.renderer, uid = r?.CONTEXT_UID, out = new Set();
  const add = (p) => { if ( p && typeof p.vertexSrc === "string" && typeof p.fragmentSrc === "string" && !p.glPrograms?.[uid] ) out.add(p); };
  // (PIXI keeps one Program per source, PIXI.Program.from: the stage's SMAA filter and the blur filters made theirs there. Core makes
  // the stage's SMAA filter only after canvasInit, once the textures are loaded - with its default config: one made here makes the
  // very same programs, the filter itself is dropped)
  try { const F = foundry.canvas?.rendering?.filters?.SMAAFilter; if ( F && canvas.performance?.smaa ) new F().destroy?.(); } catch { /* compiled on first use */ }
  for ( const p of Object.values(PIXI.utils?.ProgramCache ?? {}) ) if ( CORE_SRC.test(p?.fragmentSrc ?? "") ) add(p);
  try { const g = new PIXI.Graphics(); add(g._resolveDirectShader?.(r)?.program); g.destroy(); } catch { /* compiled on first use */ }
  return [...out];
}
/** The core programs of this scene load linked first (once per load): resolves when they are done, or after CORE_FIRST_MS. */
export function coreFirst() {
  if ( coreLife === life ) return coreP;
  coreLife = life;
  let run = null;
  try { if ( canvas.app?.renderer?.gl ) run = startWarm(corePrograms(), life); } catch ( err ) { console.warn(`${MODULE_ID} | arrival core programs`, err); }
  if ( last ) last.core = run ? "linking" : "none";
  return coreP = run ? Promise.race([run, new Promise((res) => setTimeout(res, CORE_FIRST_MS))]) : Promise.resolve();
}

function startWarm(list, my) {
  if ( warmOff() || !list.length ) return null;
  own++;
  return warmPrograms(list, () => my === life && !!canvas.app?.renderer).catch(() => {}).finally(() => { own--; });
}

function release(why) {
  if ( !held ) return;
  // (what is still queued runs now, before the first presented frame)
  if ( why !== "teardown" ) flushWork();
  held = false; pending = false;
  if ( last ) Object.assign(last, { why, holdMs: Math.round(performance.now() - holdT0), leftLinking: warmingCount(), adopted: adoptStats.n - last.adopted0, waited: adoptStats.waited - last.waited0, pool: { ...poolStats } });
  // (the line shows only for a hold long enough to have shown it; a short one leaves no "done" line behind)
  Progress.end("arrival", performance.now() - holdT0 > 1500);
  // (one presented frame now: the ticker would draw it on its next tick anyway)
  arrived();
}

function onInit(c) {
  const my = ++life;
  held = false; initT0 = performance.now();
  pending = !!c.scene && !off();
  last = { scene: c.scene?.name ?? null, early: 0, walked: 0, skipped: 0, passSkipped: 0, holdMs: 0, why: "", leftLinking: 0, adopted0: adoptStats.n, adopted: 0, waited0: adoptStats.waited, waited: 0, loadMs: 0 };
  if ( c.scene && canvas.app?.renderer?.gl ) upMap(my);
  if ( warmOff() || !c.scene ) { arrived(); return; }
  arriving = !off();
  const core = coreFirst();
  // (the providers' lists: after this handler returns, so every layer's own canvasInit work has run; the load is long enough; their
  // links start once core's first-frame programs are linked)
  setTimeout(async () => {
    if ( my !== life || !canvas.app?.renderer?.gl ) return;
    const lists = await Promise.all(providers.map(async (fn) => { try { return (await fn(c.scene)) ?? []; } catch ( err ) { console.warn(`${MODULE_ID} | arrival programs`, err); return []; } }));
    await core;
    if ( my !== life ) return;
    const list = lists.flat();
    last.early = list.length;
    startWarm(list, my);
  }, 0);
}

function onReady() {
  const my = life;
  if ( last ) last.loadMs = Math.round(performance.now() - initT0);
  if ( off() || !canvas.app?.renderer ) { pending = false; flushWork(); arrived(); return; }
  hookRender();
  held = true; holdT0 = performance.now();
  Progress.job("arrival", { title: "MOINENMAPS.Prog.title.arrival" }).stage("MOINENMAPS.Prog.st.arrival", null, { indeterminate: true });
  // after every canvasReady handler (the layers make their displays there): the stage's programs
  let walks = 0, walkAt = 0, seen = -1, movedAt = performance.now();
  const lateTried = new Set();
  const walk = () => {
    if ( my !== life || !held ) return;
    walks++; walkAt = performance.now() - holdT0;
    const progs = stagePrograms(canvas.stage);
    last.walked = Math.max(last.walked, progs.length);
    startWarm(progs, my);
  };
  queueMicrotask(walk);
  const poll = () => {
    if ( my !== life || !held ) return;
    const el = performance.now() - holdT0;
    if ( el < WALK_FOR ? walks < 4 && el > walks * 150 : el - walkAt >= WALK_EVERY ) walk();
    const moved = warmingCount() + 1000 * adoptStats.n;
    if ( moved !== seen ) { seen = moved; movedAt = performance.now(); }
    if ( el >= HOLD_MAX && own && (el >= HOLD_HARD || performance.now() - movedAt > PROGRESS_MS) ) return release("cap");
    // (done: nothing linking, and the stage walked again after the first ticks - the light meshes come then; past HOLD_MAX: nothing
    // linking, whatever is still queued)
    if ( !own && (walks >= 2 && !work.length || el >= HOLD_MAX) ) {
      // (one more walk before the release: a program the stage got after the early walks - core's vision / illumination shaders made by a
      // later perception refresh - is linked first instead of by the first presented frame, 70 ms on a fresh profile. Also past HOLD_MAX
      // (cold stall 2026-12-06: a hold over HOLD_MAX let go here without this walk, and a player's release frame compiled Map Edge Glow's,
      // a light's and a line program, ~800 ms in one task), each program once, never past HOLD_HARD)
      const uid = canvas.app?.renderer?.CONTEXT_UID;
      const late = el >= HOLD_HARD ? [] : stagePrograms(canvas.stage).filter((p) => !p.glPrograms?.[uid] && !warming(p) && !lateTried.has(p));
      if ( !late.length ) return release("ready");
      for ( const p of late ) lateTried.add(p);
      last.late = (last.late ?? 0) + late.length;
      startWarm(late, my);
    }
    setTimeout(poll, POLL);
  };
  setTimeout(poll, POLL);
}

export function registerArrival() {
  Hooks.on("canvasInit", onInit);
  Hooks.on("canvasReady", onReady);
  Hooks.on("canvasTearDown", () => { life++; release("teardown"); pending = false; for ( const j of work.splice(0) ) j.done(); arrived(); });
  api.arrival = { status: () => (last ? { ...last, holding: held, mapUp: mapDone, workLeft: work.length } : null), programs: () => stagePrograms(canvas.stage).length };
}
