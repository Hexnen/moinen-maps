/**
 * SHADER PRE-WARM (fire, weather, arrival, load warm-up, firing presets): since 2026-12-03 the shared library moinen-glwarm
 * (scripts/shared/glwarm/, vendored byte-identically from Data/dev-shared/moinen-glwarm: never edit it here, run its sync.mjs), the
 * same code this file held before (the link pool with adoption, afterReadyIdle). This file only points the pool's knobs at this
 * module's CONFIG and keeps the import path every caller uses:
 *   CONFIG.moinenMaps.warmLinks = n     caps the background links running at once (default: the library's LINKS, 12 - a burst of all
 *                                       of a scene's links held every other module's links in the GPU process 1.4 s on a fresh profile)
 *   CONFIG.moinenMaps.warmAdopt = false the throwaway twin + PIXI's own compile instead of adoption (A/B)
 */
import { configureWarm, LINKS, warmPrograms, warming } from "./shared/glwarm/index.mjs";

configureWarm({
  links: () => globalThis.CONFIG?.moinenMaps?.warmLinks ?? LINKS,
  adopt: () => globalThis.CONFIG?.moinenMaps?.warmAdopt !== false
});

export { warmPrograms, warmLink, warming, warmingCount, adoptStats, poolStats, afterReadyIdle } from "./shared/glwarm/index.mjs";

/* ---------------------------------------------------------------- nothing is drawn with a program that is not linked */

/**
 * THE DRAW WAITS, NOT THE PAGE (2026-12-24, dev/shader-stall.mjs: a first load with new shaders). PIXI asks for a program's link state in
 * the first draw that uses it, and that answer waits in the GPU process for the program and for everything queued before it: 0.3-3.6 s of a
 * frozen page for one small program behind a cold scene's links. The arrival's hold covers most first draws, not those of a layer that
 * starts before the early links do, after the hold's cap, or in the middle of play (a first bomb on a scene without damage).
 *   drawable(p)      may `p` be drawn with NOW without waiting? While it may not, its link runs in the background (started here when no
 *                    warm-up has it), and the caller leaves the draw out or uses its cheaper form; it asks again in its next frame.
 *   drawableAll(l)   the same for a list; every one that is missing is started.
 *   gateMeshes(l)    every PIXI.Mesh drawn with one of these programs is left out until its program is linked.
 *   skipped(p)       a draw was left out: a one-shot baker redraws once skipsSettled() (arrival.mjs arrivalSkips).
 * Never stuck: a program whose background link ended without a usable program goes to PIXI as before (its error log too).
 * `CONFIG.moinenMaps.shaderWait = false`: off (A/B).
 */
const tried = new WeakSet(), gated = new WeakSet(), left = new Set();
export const gateStats = { skips: 0, started: 0, gaveUp: 0 };
const rendererNow = () => globalThis.canvas?.app?.renderer;

export function drawable(p) {
  const r = rendererNow();
  if ( !p || !r?.gl || p.glPrograms?.[r.CONTEXT_UID] || tried.has(p) || globalThis.CONFIG?.moinenMaps?.shaderWait === false ) return true;
  if ( !warming(p) ) {
    const live = () => rendererNow() === r;
    gateStats.started++;
    warmPrograms([p], live).catch(() => {}).then(() => { if ( live() && !p.glPrograms?.[r.CONTEXT_UID] ) { tried.add(p); gateStats.gaveUp++; } });
  }
  return false;
}
export function drawableAll(list) {
  let ok = true;
  for ( const p of list ) if ( !drawable(p) ) ok = false;
  return ok;
}
export function skipped(p) { gateStats.skips++; if ( p ) left.add(p); }
/** Can everything that was left out be drawn now? */
export function skipsSettled() {
  for ( const p of left ) if ( drawable(p) ) left.delete(p);
  return !left.size;
}

const HOOK = Symbol.for("moinen-maps.meshGate");
export function gateMeshes(list) {
  for ( const p of list ) if ( p ) gated.add(p);
  const M = globalThis.PIXI?.Mesh?.prototype;
  if ( !M?._renderDefault || M[HOOK] ) return list;
  const draw = M._renderDefault;
  M._renderDefault = function(renderer) {
    const p = this.shader?.program;
    if ( p && gated.has(p) && !drawable(p) ) return skipped(p);
    return draw.call(this, renderer);
  };
  M[HOOK] = true;
  return list;
}
