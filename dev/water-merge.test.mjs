// Bughunt round 5 (water, two GMs): a save of this page after another client's save was kept back (a brush stroke, a rod drag, a
// save timer) is merged onto the scene's fresh set - only what changed here since this page last read or wrote it.
//   A. merge.mjs: masks pixel by pixel, settings key by key, rods rod by rod (a dragged / new rod next to the other GM's new ones)
//   B. water.mjs end to end (real saveGate, Model, flagUpdate; a fake scene that echoes like Foundry): a stroke while the other GM
//      saves paint and a rod - both GMs' paint and rods are on the scene after the stroke's save; a rod drag the same way
//   C. a save still on its way when the other GM's save arrives: the next merge waits for it (its change is not taken for one the
//      other side made and reverted)
//      node dev/water-merge.test.mjs
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
class ForcedDeletion {}
class K {}
globalThis.PIXI = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (t[k] = class extends K {})) });
const HOOKS = new Map();
globalThis.Hooks = { on(n, f) { (HOOKS.get(n) ?? HOOKS.set(n, []).get(n)).push(f); }, once() {}, off() {}, call() {}, callAll(n, ...a) { for ( const f of HOOKS.get(n) ?? [] ) f(...a); } };
const hasProperty = (o, p) => p.split(".").reduce((a, k) => (a && typeof a === "object" && k in a ? a[k] : undefined), o) !== undefined;
globalThis.foundry = { data: { operators: { ForcedDeletion } }, utils: { deepClone: (v) => structuredClone(v), hasProperty, randomID: () => Math.random().toString(36).slice(2, 18) } };
globalThis.window = globalThis;
globalThis.document = { addEventListener() {}, visibilityState: "visible", body: { classList: { toggle() {} } } };
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
const MID = "moinen-maps";
globalThis.canvas = { dimensions: { sceneRect: { x: 0, y: 0, width: 100, height: 100 } }, grid: { size: 80 } };
globalThis.game = { user: { id: "gmA", isGM: true }, scenes: { get: (id) => (id === scene?.id ? scene : null) }, settings: { get: () => null } };

const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const M = await imp("scripts/water/merge.mjs");
const Model = await imp("scripts/water/model.mjs");

let fails = 0, n = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } };
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------------------------------------------------------- A. the merge itself */
const set = (px, w, h, fill = {}, params = {}) => ({ px, w, h, enabled: true, params, masks: Object.fromEntries(Model.LAYERS.map((l) => {
  const m = new Uint8Array(w * h); for ( const i of fill[l] ?? [] ) m[i] = 1; return [l, m];
})) });
{
  const base = set(10, 10, 10, { water: [1, 2] }, { a: 1, b: 2, guides: [] });
  const ours = set(10, 10, 10, { water: [1, 2, 10, 11], river: [5] }, { a: 9, b: 2, guides: [] });   // a stroke + a setting
  const theirs = set(10, 10, 10, { water: [2, 50, 51] }, { a: 1, b: 7, guides: [{ pts: [1, 1, 5, 5] }] }); // erased 1, painted 50-51, setting b, a rod
  const m = M.mergeSet(base, ours, theirs, { layers: Model.LAYERS });
  const on = (l) => [...m.masks[l]].flatMap((v, i) => (v ? [i] : []));
  ok(J(on("water")) === J([2, 10, 11, 50, 51]), `A masks: this page's stroke and the other GM's paint and erase both kept (${J(on("water"))})`);
  ok(J(on("river")) === J([5]), "A masks: a layer only this page painted");
  ok(m.params.a === 9 && m.params.b === 7 && J(m.params.guides) === J([{ pts: [1, 1, 5, 5] }]), `A settings key by key, the other GM's rod kept (${J(m.params)})`);
  // a pixel both changed: this page's wins
  const o2 = set(10, 10, 10, { water: [] }), t2 = set(10, 10, 10, { water: [1, 2, 3] });
  ok(J([...M.mergeSet(base, o2, t2).masks.water].flatMap((v, i) => (v ? [i] : []))) === J([3]), "A masks: this page's erase of a pixel wins, the other's new one stays");
}
{
  const r = (x, extra = {}) => ({ pts: [x, 0, x + 5, 5], ...extra });
  const base = [r(0), r(10, { parent: 1, at: 0.5 })];
  // this page drags rod 1 (its branch follows) and adds one; the other GM added two rods (one a branch of rod 1) and removed nothing
  const ours = [r(1), r(10, { parent: 1, at: 0.5 }), r(30)];
  ours[1].pts[0] = 99;   // the branch's first point moved with its parent (attach)
  const theirs = [r(0), r(10, { parent: 1, at: 0.5 }), r(40), r(50, { parent: 1, at: 0.2 })];
  const g = M.mergeGuides(base, ours, theirs);
  ok(g.length === 5, `A rods: 2 + this page's new + the other GM's two (${J(g)})`);
  ok(g[0].pts[0] === 1 && g[1].pts[0] === 99 && g[1].parent === 1, "A rods: the dragged rod and its branch in place");
  ok(g.some((x) => x.pts[0] === 40) && g.some((x) => x.pts[0] === 50 && x.parent === 1) && g.some((x) => x.pts[0] === 30), "A rods: the other GM's rods (its branch on the dragged rod) and this page's new one");
  // this page removed rod 2 while the other GM added one: the removal and the addition both hold
  const g2 = M.mergeGuides(base, [r(0)], [r(0), r(10, { parent: 1, at: 0.5 }), r(40)]);
  ok(J(g2.map((x) => x.pts[0])) === J([0, 40]), `A rods: a removal here, an addition there (${J(g2)})`);
  // a branch of a rod the other GM deleted becomes a free rod, never points at a wrong one
  const g3 = M.mergeGuides([r(0), r(20)], [r(0), r(20), r(30, { parent: 2, at: 0.3 })], [r(0)]);
  ok(J(g3.map((x) => [x.pts[0], x.parent ?? null])) === J([[0, null], [30, null]]), `A rods: a branch whose parent is gone loses its parent (${J(g3)})`);
}
{
  // a grid change here: the other GM's paint is carried onto the new grid
  const base = set(10, 10, 10, {}), theirs = set(10, 10, 10, { water: [11] });   // (11: the pixel the new cell 0 samples)
  const rs = (S, px) => { const w = Math.ceil(100 / px), h = w, masks = {};
    for ( const l of Model.LAYERS ) { const out = new Uint8Array(w * h); for ( let y = 0; y < h; y++ ) for ( let x = 0; x < w; x++ ) out[y * w + x] = S.masks[l][Math.min(S.h - 1, Math.floor(((y + 0.5) * px) / S.px)) * S.w + Math.min(S.w - 1, Math.floor(((x + 0.5) * px) / S.px))]; masks[l] = out; }
    return { ...S, px, w, h, masks }; };
  const o = rs(set(10, 10, 10, { river: [99] }), 20);
  const m = M.mergeSet(base, o, theirs, { resample: rs, layers: Model.LAYERS });
  ok(m.px === 20 && m.masks.water[0] === 1 && m.masks.river[24] === 1, "A a grid change here: the other GM's paint and this page's on the new grid");
}

/* ---------------------------------------------------------------- B. water.mjs end to end */
const W = await imp("scripts/water/water.mjs");
const F = () => scene.flags[MID].water;
let scene;
function setPath(obj, keyPath, v) {
  const ks = keyPath.split("."), last = ks.pop();
  let o = obj; for ( const k of ks ) o = (o[k] ??= {});
  if ( v instanceof ForcedDeletion ) { delete o[last]; return; }
  if ( v && typeof v === "object" && !Array.isArray(v) && o[last] && typeof o[last] === "object" && !Array.isArray(o[last]) ) {
    for ( const [k, x] of Object.entries(v) ) setPath(o[last], k, x);
  } else o[last] = structuredClone(v);
}
/** Apply an update as Foundry does: the flags change, the updateScene hooks run (before the promise settles), then it settles. */
function apply(upd, options) {
  for ( const [k, v] of Object.entries(upd) ) setPath(scene, k, v);
  scene.writes.push({ upd, options });
  return W.onUpdateScene(scene, { flags: { [MID]: { water: {} } } }, options);
}
function makeScene(paint = []) {
  const m = new Uint8Array(100); for ( const i of paint ) m[i] = 1;
  scene = { id: "SW", width: 100, height: 100, writes: [], lag: 0,
    flags: { [MID]: { water: { v: 1, px: 10, enabled: false, params: { a: 1, guides: [] }, m: { water: Model.rleEncode(m), river: Model.rleEncode(new Uint8Array(100)), fall: Model.rleEncode(new Uint8Array(100)) } } } },
    async update(upd, options) { await sleep(this.lag); await apply(upd, options); return this; } };
  canvas.scene = scene;
}
const stored = (l = "water") => [...Model.rleDecode(F().m[l], 100)].flatMap((v, i) => (v ? [i] : []));
/** Another GM's save: paint `px` on the stored water layer and/or add a rod. */
async function otherSaves({ px = [], rod = null, layer = "water" } = {}) {
  const m = Model.rleDecode(F().m[layer], 100); for ( const i of px ) m[i] = 1;
  const upd = { [`flags.${MID}.water.m.${layer}`]: Model.rleEncode(m) };
  if ( rod ) upd[`flags.${MID}.water.params`] = { ...structuredClone(F().params), guides: [...F().params.guides, rod] };
  await apply(upd, { mmPage: "other-gm" });
}
{
  makeScene([0]);
  await W.onCanvasReady();
  const S = W.state();
  ok(S && S.masks.water[0] === 1, "B the scene's water loaded");
  // a stroke starts; the other GM saves paint and a rod in the middle of it
  W.holdLoad("stroke", true);
  S.masks.water[10] = 1; S.masks.water[11] = 1;
  await otherSaves({ px: [70, 71], rod: { pts: [1, 1, 4, 4] } });
  ok(W.state() === S, "B the other GM's save is not read in the middle of the stroke (the set painted into is kept)");
  S.masks.water[12] = 1;
  W.edited(); W.holdLoad("stroke", false);
  await sleep(1300);
  ok(J(stored()) === J([0, 10, 11, 12, 70, 71]), `B after the stroke's save: both GMs' paint on the scene (${J(stored())})`);
  ok(J(F().params.guides) === J([{ pts: [1, 1, 4, 4] }]), `B the other GM's rod survives the stroke's save (${J(F().params.guides)})`);
  ok(J([...W.state().masks.water].flatMap((v, i) => (v ? [i] : []))) === J([0, 10, 11, 12, 70, 71]), "B this page shows the merged set");

  // a rod drag (rods.mjs: holdLoad("rod") during the drag, setParams({ guides }) on release) while the other GM adds a rod
  W.holdLoad("rod", true);
  const mine = [...structuredClone(W.state().params.guides), { pts: [5, 5, 9, 9] }];
  W.state().params.guides = mine;                                                  // shown live while dragging
  await otherSaves({ rod: { pts: [2, 8, 3, 9] } });
  W.setParams({ guides: structuredClone(mine), guideOn: true }); W.holdLoad("rod", false);
  await sleep(1300);
  const gs = F().params.guides.map((g) => g.pts[0]);
  ok(gs.length === 3 && gs.includes(1) && gs.includes(5) && gs.includes(2), `B the drag's release keeps the other GM's new rod (${J(F().params.guides)})`);
  ok(F().params.guideOn === true && F().params.a === 1, "B the drag's other setting written, untouched ones kept");

  // C. this page's save still on its way when the other GM's save arrives: the next save waits, then merges
  scene.lag = 2000;                                    // (the second save comes due while the first is still on its way)
  W.state().masks.water[30] = 1; W.edited();
  await sleep(950);                                    // the save left, not back yet
  await otherSaves({ px: [80], layer: "river" });
  W.state().masks.water[31] = 1; W.edited();
  await sleep(5500);
  ok(J(stored()).includes("30,31") && J(stored("river")) === J([80]), `C a save in flight + the other GM's: this page's first save is not undone by its merged second one, the other GM's river kept (${J(stored())} ${J(stored("river"))})`);
  W.teardown();
}

console.log(`${n - fails}/${n} water merge checks passed`);
process.exit(fails ? 1 : 0);
