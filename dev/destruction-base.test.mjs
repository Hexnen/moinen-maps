// Destruction strokes vs another GM (bughunt round 3, finding 1): Store.flagUpdate writes a stroke only where THIS client changed it
// since it last loaded or wrote it (S.base, filled by Model.load and by Store.committed after a save landed).   node dev/destruction-base.test.mjs
//   A. a first save writes every stroke; committed() makes them the baseline
//   B. another GM changes a stroke this client did not touch: the save does not write the old value back
//   C. another GM deletes (undoes) a stroke this client did not touch: the save does not bring it back
//   D. a local change whose save FAILED (no committed) is still written by the next save (not taken for the scene's)
//   E. a new stroke whose save failed is still written by the next save
//   F. undo (deleted, committed) then redo of the same stroke: written again
//   G. Model.load fills the baseline from the scene's strokes
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
class ForcedDeletion {}
globalThis.Hooks ??= { on() {}, once() {}, callAll() {}, call() {} };
globalThis.foundry = { data: { operators: { ForcedDeletion } }, utils: { deepClone: (v) => structuredClone(v) } };
globalThis.canvas = { dimensions: { sceneRect: { x: 0, y: 0, width: 1200, height: 800 } }, grid: { size: 100 } };
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const Model = await imp("scripts/destruction/model.mjs");
const Store = await imp("scripts/destruction/store.mjs");
const MID = "moinen-maps", PRE = `flags.${MID}.${Model.OBJS}.`;

let fails = 0, n = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } };

/** Apply a flagUpdate to the fake scene the way Foundry merges it (ForcedDeletion at any depth deletes). */
function merge(target, v) {
  for ( const [k, x] of Object.entries(v) ) {
    if ( x instanceof ForcedDeletion ) delete target[k];
    else if ( x && typeof x === "object" && !Array.isArray(x) ) { target[k] = target[k] && typeof target[k] === "object" ? target[k] : {}; merge(target[k], x); }
    else target[k] = x;
  }
}
function apply(scene, upd) {
  for ( const [key, v] of Object.entries(upd) ) {
    if ( !key.startsWith("flags.") ) continue;
    const parts = key.split(".").slice(1);
    let t = scene.flags;
    for ( const p of parts.slice(0, -1) ) t = (t[p] ??= {});
    const last = parts.at(-1);
    if ( v instanceof ForcedDeletion ) delete t[last];
    else if ( v && typeof v === "object" && !Array.isArray(v) ) { t[last] = t[last] && typeof t[last] === "object" ? t[last] : {}; merge(t[last], v); }
    else t[last] = v;
  }
}
const writes = (upd, id) => Object.hasOwn(upd, PRE + id);
const deletes = (upd, id) => upd[PRE + id] instanceof ForcedDeletion;

const S0 = Model.blank({ width: 1200, height: 800 });
const mk = (id, x0) => {
  const buf = new Uint8Array(S0.mw * S0.mh);
  for ( let y = 0; y < 5; y++ ) for ( let x = 0; x < 6; x++ ) buf[(20 + y) * S0.mw + x0 + x] = 1 + ((x + y) % 3);
  return Model.makeObject(buf, S0.mw, { x0, y0: 20, x1: x0 + 5, y1: 24 }, { id, type: 0, path: [x0 * 2, 40, 0, x0 * 2 + 9, 44, 300], pr: { directional: true } });
};
const scene = { id: "SCN", width: 1200, height: 800, flags: { [MID]: {} } };
const S = { ...S0, base: new Map(), seen: new Set(), dropOk: new Set(), seed: 7, params: { ...Model.PARAM_DEFAULTS, pin: true }, objects: [mk("aaa1", 10), mk("bbb2", 40)] };
S.objects.forEach((o, i) => { o.s = i; });
const stored = () => scene.flags[MID][Model.OBJS] ?? {};
/** A local change of a stroke that is part of its stored form (its place in the order). */
const touch = (id) => { const o = S.objects.find((x) => x.id === id); o.s += 10; };

/* A */
{
  const u = Store.flagUpdate(S, scene);
  ok(writes(u, "aaa1") && writes(u, "bbb2"), "A the first save writes both strokes");
  ok(S.base.size === 0, "A nothing is the baseline before the write landed");
  apply(scene, u); Store.committed(S, u);
  ok(S.base.has("aaa1") && S.base.has("bbb2"), "A committed: both are the baseline");
  ok(Object.keys(Store.flagUpdate(S, scene)).filter((k) => k.startsWith(PRE)).length === 0, "A an unchanged state writes no stroke");
}

/* B */
{
  const theirs = { ...structuredClone(stored().aaa1), s: 99 };
  stored().aaa1 = theirs;                                  // another GM's change
  touch("bbb2");                                           // and a local change of another stroke
  const u = Store.flagUpdate(S, scene);
  ok(!writes(u, "aaa1"), "B the other GM's change of an untouched stroke is not written over");
  ok(writes(u, "bbb2"), "B the local change is written");
  apply(scene, u); Store.committed(S, u);
  ok(stored().aaa1.s === 99, "B the scene keeps the other GM's value");
}

/* C */
{
  delete stored().aaa1;                                    // another GM undid it
  const u = Store.flagUpdate(S, scene);
  ok(!writes(u, "aaa1"), "C a stroke deleted elsewhere is not brought back");
  apply(scene, u);
  ok(!("aaa1" in stored()), "C still gone on the scene");
  S.objects = S.objects.filter((o) => o.id !== "aaa1");    // (the reload on the other GM's echo drops it here too)
}

/* D */
{
  touch("bbb2");
  const failed = Store.flagUpdate(S, scene);
  ok(writes(failed, "bbb2"), "D the change is in the update");
  // the save fails: not applied, not committed
  const u = Store.flagUpdate(S, scene);
  ok(writes(u, "bbb2"), "D the next save still writes the local change (a failed save does not make it the baseline)");
  apply(scene, u); Store.committed(S, u);
  ok(stored().bbb2.s === S.objects.find((o) => o.id === "bbb2").s, "D landed");
}

/* E */
{
  const c = mk("ccc3", 70); c.s = 50; S.objects.push(c);
  Store.flagUpdate(S, scene);                              // failed
  const u = Store.flagUpdate(S, scene);
  ok(writes(u, "ccc3"), "E a new stroke whose save failed is still written");
  apply(scene, u); Store.committed(S, u);
}

/* F */
{
  const keep = S.objects.find((o) => o.id === "ccc3");
  S.objects = S.objects.filter((o) => o !== keep); S.dropOk.add("ccc3");
  const u = Store.flagUpdate(S, scene);
  ok(deletes(u, "ccc3"), "F undo deletes the stroke");
  apply(scene, u); Store.committed(S, u);
  ok(!S.base.has("ccc3"), "F a landed deletion leaves the baseline");
  S.objects.push(keep);
  const r = Store.flagUpdate(S, scene);
  ok(writes(r, "ccc3"), "F redo writes it again");
}

/* G */
{
  const L = Model.load(scene);
  ok(L.base instanceof Map && L.base.has("bbb2") && !L.base.has("aaa1"), "G load: the baseline is the scene's strokes");
  ok(Model.blank({ width: 1200, height: 800 }).base instanceof Map, "G blank: an empty baseline");
}

console.log(fails ? `${fails} of ${n} checks failed` : `destruction-base: ${n} checks passed`);
process.exit(fails ? 1 : 0);
