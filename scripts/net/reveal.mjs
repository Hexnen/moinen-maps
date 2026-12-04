import { MODULE_ID } from "../config.mjs";
import { markOnce } from "./trace.mjs";

/**
 * ONE soft reveal of the baked layers when a scene opens. Before: the water came first, then the damage popped in stroke by stroke as
 * chunks landed, the shards of a big area appeared a few hundred per frame, the flooded holes stood empty until their water came, and
 * every new area's texture went to the GPU in the frame it was first drawn. Now each layer that has something to show registers
 * (`expect`) at canvasReady, keeps its containers hidden while it gets ready (`attach`: alpha 0), uploads its textures a little at a
 * time (`upload`), and says `ready`; when all are ready - or BUDGET ms after canvasReady at the latest - everything fades in together
 * (FADE ms). What arrives after the reveal is shown as before (per stroke). localStorage "mm-reveal" = "off": no holding at all.
 */
const BUDGET = 500, FADE = 260, LATE = 2500;
let phase = "done", readyAt = 0, budgetTimer = 0, budgetMs = BUDGET, budgetStart = 0;
const parts = new Map();          // name -> { ready, objs: Set }
const onGo = [];

const off = () => { try { return localStorage.getItem("mm-reveal") === "off"; } catch { return false; } };


/** A layer has something to show on this load: the reveal waits for it (until the budget runs out). */
export function expect(name) {
  if ( phase !== "holding" ) return;
  if ( !parts.has(name) ) parts.set(name, { ready: false, shown: false, objs: new Set() });
}

/** Containers to keep hidden until the reveal (alpha 0 now, faded to 1 then). After the reveal: nothing happens. */
export function attach(name, ...objs) {
  const p = parts.get(name);
  if ( phase !== "holding" && !(p && !p.shown) ) return;
  expect(name);
  for ( const o of objs ) if ( o && !o.destroyed && !parts.get(name).objs.has(o) ) { o.alpha = 0; parts.get(name).objs.add(o); }
}

/**
 * Still held back: the whole reveal (no name), or one layer (it has not faded in yet; a layer that was not ready when the others
 * faded in stays hidden until it is, then fades in by itself - it never pops).
 */
export function holding(name = null) {
  if ( !name ) return phase === "holding";
  const p = parts.get(name);
  return !!p && !p.shown && phase !== "done";
}

/** The layer is ready (or has nothing to show after all). */
export function ready(name) {
  const p = parts.get(name);
  if ( !p || p.ready ) return;
  p.ready = true;
  markOnce(`ready:${name}`);
  if ( phase === "holding" ) check();
  else if ( !p.shown ) fadeIn([p], "late");
}

/**
 * A layer with a long job on this load (a big bake, many downloads): the reveal waits up to ms (from the first frame) instead of the
 * usual budget - the others stay hidden with it - and then shows it with what it has; the rest of it comes in stroke by stroke.
 */
export function progressive(name, ms = 1500) {
  const p = parts.get(name);
  if ( phase !== "holding" || !p ) return;
  p.progressive = true;
  if ( ms <= budgetMs ) return;
  budgetMs = ms;
  markOnce("reveal:extended", { name, ms });
  if ( budgetStart ) { clearTimeout(budgetTimer); budgetTimer = setTimeout(() => go("budget"), Math.max(0, budgetStart + budgetMs - performance.now())); }
}

/** Called once when the reveal happens (budget or all ready). */
export function whenRevealed(fn) { if ( phase === "holding" ) onGo.push(fn); else fn(); }

function check() {
  if ( phase !== "holding" || !readyAt ) return;
  if ( [...parts.values()].every((p) => p.ready) ) go("ready");
}

function fadeIn(list, why) {
  for ( const p of list ) p.shown = true;
  const objs = list.flatMap((p) => [...p.objs]).filter((o) => !o.destroyed);
  markOnce(`fade:${why}:${[...parts].filter(([, p]) => list.includes(p)).map(([n]) => n).join("+")}`);
  const t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / FADE), a = k * k * (3 - 2 * k);
    for ( const o of objs ) if ( !o.destroyed ) o.alpha = a;
    if ( k >= 1 ) canvas.app?.ticker?.remove(step);
  };
  canvas.app?.ticker?.add(step);
  // a ticker that does not run (a hidden tab) never leaves the layers hidden
  setTimeout(() => { canvas.app?.ticker?.remove(step); for ( const o of objs ) if ( !o.destroyed ) o.alpha = 1; }, FADE + 400);
  if ( [...parts.values()].every((p) => p.shown) ) phase = "done";
}

let life = 0;                       // bumped per scene: a timer of the previous scene does nothing
function go(why) {
  if ( phase !== "holding" ) return;
  const my = life;
  phase = "revealing"; clearTimeout(budgetTimer);
  const late = [...parts].filter(([, p]) => !p.ready && !p.progressive).map(([n]) => n);
  markOnce("reveal", { why, late });
  fadeIn([...parts.values()].filter((p) => p.ready || p.progressive), "reveal");
  // a late layer comes in by itself when ready, and after LATE ms at the latest (what it has by then; the rest as it lands)
  if ( late.length ) setTimeout(() => { if ( my !== life ) return; const rest = [...parts.values()].filter((p) => !p.shown); if ( rest.length ) fadeIn(rest, "cap"); }, LATE);
  if ( !late.length ) phase = "done";
  for ( const fn of onGo.splice(0) ) { try { fn(); } catch ( err ) { console.error(`${MODULE_ID} | reveal`, err); } }
}

/**
 * Upload base textures to the GPU a few at a time, so neither the reveal nor the first frames of a loop pay for them all in one frame.
 * Mipmaps are made with the upload, once. ONE QUEUE FOR THE PAGE (stall hunt 2026-12-04): every caller's textures go up in the order
 * asked, at most `slice` ms (the smallest asked among the waiting calls) per animation frame between ALL callers. Before, each call
 * took its own `slice` ms per task: a scene's holes (one call each) and its destruction areas sent theirs in many tasks between two
 * frames, one 50-200 ms frame. Resolves when this call's textures are on the GPU.
 */
export const stats = { n: 0, ms: 0, max: 0, mpx: 0, frames: 0 };
const upQ = [];
let upRun = null;
export function upload(baseTextures, slice = 16) {
  const r = canvas.app?.renderer;
  if ( !r?.texture ) return Promise.resolve();
  const list = [...baseTextures].filter((t) => t && !t.destroyed && t.valid && !t._glTextures?.[r.CONTEXT_UID]);
  if ( !list.length ) return Promise.resolve();
  return new Promise((done) => {
    upQ.push({ r, list, i: 0, slice, done });
    upRun ??= drainUploads().finally(() => { upRun = null; });
  });
}
/** The next animation frame (or 50 ms: a page whose frames do not run - a hidden tab - still sends them). */
export const nextFrame = () => new Promise((res) => { const t = setTimeout(res, 50); requestAnimationFrame(() => { clearTimeout(t); res(); }); });
async function drainUploads() {
  while ( upQ.length ) {
    const t0 = performance.now(), slice = Math.min(...upQ.map((j) => j.slice));
    while ( upQ.length && performance.now() - t0 < slice ) {
      const j = upQ[0];
      if ( j.i >= j.list.length ) { upQ.shift(); try { j.r.texture.unbind?.(j.list.at(-1)); } catch { /* fine */ } j.done(); continue; }
      const t = j.list[j.i++];
      if ( t.destroyed || !t.valid || t._glTextures?.[j.r.CONTEXT_UID] ) continue;
      const t1 = performance.now();
      try { j.r.texture.bind(t, 0); } catch { /* a lost context: the render uploads it */ }
      const ms = performance.now() - t1;
      stats.n++; stats.ms += ms; stats.max = Math.max(stats.max, ms); stats.mpx += (t.realWidth ?? 0) * (t.realHeight ?? 0) / 1e6;
    }
    stats.frames++;
    if ( upQ.length ) await nextFrame();
  }
}

Hooks.on("canvasInit", () => {
  life++;
  clearTimeout(budgetTimer); parts.clear(); onGo.length = 0; readyAt = 0; budgetMs = BUDGET; budgetStart = 0;
  phase = off() ? "done" : "holding";
});
Hooks.on("canvasReady", () => {
  if ( phase !== "holding" ) return;
  readyAt = performance.now();
  // the budget counts from the first frame drawn after canvasReady: Foundry's own first frame (the map's texture going to the GPU)
  // can hold the page for a few hundred ms, and no layer could use that time anyway
  let started = false;
  const my = life;
  const start = () => { if ( started || my !== life ) return; started = true; budgetStart = performance.now(); clearTimeout(budgetTimer); budgetTimer = setTimeout(() => go("budget"), budgetMs); };
  canvas.app?.ticker?.addOnce(start);
  budgetTimer = setTimeout(start, 300);         // (a ticker that does not run)
  // every layer registers in its own canvasReady handler: look once they all ran
  setTimeout(check, 0);
});
Hooks.on("canvasTearDown", () => { clearTimeout(budgetTimer); if ( phase === "holding" ) go("teardown"); });
