// The destruction integrity warning ("N of M published strokes are missing", mixed layout, snapshot kept) is for the GM only.
//   A. a player's client does not run the check: no console warning, status.warning stays empty (even with a real mismatch)
//   B. a GM's client does run it and says the mismatch
//   C. a GM's warning seen before the republished manifest arrived (right after an undo) clears once the new manifest is checked;
//      onUpdateScene's manifest-only branch re-runs integrity() on a GM after taking the manifest over
//   node dev/destruction-integrity-gm.test.mjs
import { fnSrc } from "./src-family.mjs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
class ForcedDeletion {}
globalThis.Hooks ??= { on() {}, once() {}, callAll() {}, call() {} };
globalThis.foundry = { data: { operators: { ForcedDeletion } }, utils: { deepClone: (v) => structuredClone(v) } };
globalThis.canvas = { dimensions: { sceneRect: { x: 0, y: 0, width: 1200, height: 800 } }, grid: { size: 100 } };
const mk = () => { const C = class {}; return new Proxy(C, { get: (t, k) => (k in t ? t[k] : mk()) }); };
globalThis.PIXI ??= new Proxy({}, { get: (t, k) => (t[k] ??= mk()) });
globalThis.CONFIG ??= {};
globalThis.game = {
  user: { isGM: true, id: "gm" }, users: [], settings: { get: () => null, register() {} }, modules: new Map(),
  i18n: { localize: (x) => x, format: (x, d) => `${x} ${JSON.stringify(d)}` }
};
{ let i = 0; foundry.utils.randomID = () => `i${String(++i).padStart(15, "0")}`; }
globalThis.window ??= globalThis; globalThis.document ??= { addEventListener() {} };
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const MID = "moinen-maps";
const DS = await imp("scripts/destruction/destruction.mjs");

let fails = 0, n = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } };
const warns = [];
const realWarn = console.warn;
console.warn = (...a) => { if ( String(a[0]).includes("destruction:") ) warns.push(a[0]); else realWarn(...a); };

const scene = { id: "SCN", width: 1200, height: 800, flags: { [MID]: {} }, update: async () => {} };
canvas.scene = scene;
const S = DS.ensureState();
const id = DS.paintStroke({ discs: [[300, 300, 40]] });
S.enabled = true;
// the manifest published BEFORE the undo still names a stroke this scene no longer holds
const before = { v: 2, dir: "x", base: "b", c: { [id]: "sig1", gone1: "sig2" } };
const after = { v: 2, dir: "x", base: "b", c: { [id]: "sig1" } };

/* A. player */
game.user.isGM = false;
S.baked = before; DS.status.warning = "stale";
DS.integrity(scene);
ok(DS.status.warning === "", `A: a player's status.warning stays empty (${JSON.stringify(DS.status.warning)})`);
ok(warns.length === 0, `A: a player logs nothing (${JSON.stringify(warns)})`);

/* B. GM */
game.user.isGM = true;
DS.integrity(scene);
ok(/strokesGone/.test(DS.status.warning) && /"n":1/.test(DS.status.warning) && /"total":2/.test(DS.status.warning), `B: a GM is told 1 of 2 strokes is missing (${DS.status.warning})`);
ok(warns.length === 1, `B: a GM logs the mismatch once (${warns.length})`);

/* C. the republished manifest arrives */
S.baked = after;
DS.integrity(scene);
ok(DS.status.warning === "", `C: checked against the republished manifest, the GM's warning clears (${JSON.stringify(DS.status.warning)})`);
ok(warns.length === 1, "C: nothing more is logged");
const up = fnSrc("scripts/destruction/destruction.mjs", "onUpdateScene");
const branch = up.slice(up.indexOf("if ( manifestOnly"), up.indexOf("return;", up.indexOf("if ( manifestOnly")));
ok(/S\.baked = F\?\.baked \?\? S\.baked;[\s\S]*if \( gm \) integrity\(scene\);[\s\S]*tell\("status"\);/.test(branch),
  "C: the manifest-only branch re-runs integrity() on a GM after taking the manifest over, before telling the panel");
ok(/function integrity\(scene\) \{\s*if \( !game\.user\?\.isGM \) \{ status\.warning = ""; return; \}/.test(fnSrc("scripts/destruction/destruction.mjs", "integrity")),
  "A: integrity() returns first thing on a non-GM client");

console.warn = realWarn;
console.log(fails ? `destruction-integrity-gm: ${fails} of ${n} FAILED` : `destruction-integrity-gm: ${n} checks passed`);
process.exit(fails ? 1 : 0);
