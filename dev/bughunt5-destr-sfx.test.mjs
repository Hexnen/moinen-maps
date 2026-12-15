// Bughunt round 5 (destruction + map sfx).   node dev/bughunt5-destr-sfx.test.mjs
//   A. Store.flagUpdate writes a main flag field (enabled, params, seed, blast, entries) only where THIS client changed it since it last
//      loaded or wrote it (S.mainBase): another GM's newer value is not reverted by a stale save
//   B. destruction.mjs tags its own scene writes (own-write.mjs) and knows its echo by the tag, not by the user id
//   C. a canvas redraw of the SAME scene does not settle and remove a running cinematic show
//   D. the map lettering window: rows the GM did not edit follow the table; Save writes only the rows the GM edited
//   E. a fire word that comes due after the fire layer was hidden on this seat is not lettered; hiding cancels what was scheduled
import { srcOf, fnSrc } from "./src-family.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
class ForcedDeletion {}
globalThis.Hooks ??= { on() {}, once() {}, callAll() {}, call() {} };
globalThis.foundry = { data: { operators: { ForcedDeletion } }, utils: { deepClone: (v) => structuredClone(v) } };
globalThis.canvas = { dimensions: { sceneRect: { x: 0, y: 0, width: 1200, height: 800 } }, grid: { size: 100 } };
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const src = (p) => fs.readFileSync(path.join(root, p), "utf8");
const Model = await imp("scripts/destruction/model.mjs");
const Store = await imp("scripts/destruction/store.mjs");
const PF = await imp("scripts/sfx/sfx-prefs.mjs");
const MID = "moinen-maps", MAIN = `flags.${MID}.${Model.FLAG}.`;

let fails = 0, n = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } };

/* A. the main flag's baseline */
{
  const S0 = Model.blank({ width: 1200, height: 800 });
  const scene = { id: "SCN", width: 1200, height: 800, flags: { [MID]: { [Model.FLAG]: { ...Model.encodeMain({ ...S0, seed: 7, enabled: true, params: { ...Model.PARAM_DEFAULTS, pin: true }, entries: [] }), o: undefined } } } };
  const S = Model.load(scene);
  ok(S && S.mainBase && S.mainBase.enabled === true && S.mainBase.seed === 7, "A: Model.load keeps the main flag's fields as the baseline");
  // another GM switches the damage off and changes a look setting while this client's save waits
  const F = scene.flags[MID][Model.FLAG];
  F.enabled = false; F.params = { ...F.params, material: F.params.material === "stone" ? "wood" : "stone" };
  let upd = Store.flagUpdate(S, scene);
  ok(!(`${MAIN}enabled` in upd) && !(`${MAIN}params` in upd), "A: a stale save does not write enabled / params back over another GM's change");
  // this client changes the variation: written; the other GM's fields still not
  S.seed = 99;
  upd = Store.flagUpdate(S, scene);
  ok(upd[`${MAIN}seed`] === 99 && !(`${MAIN}enabled` in upd) && !(`${MAIN}params` in upd), "A: a field changed here is written, the others' are kept");
  Store.committed(S, upd);
  ok(S.mainBase.seed === 99, "A: committed() makes the written field the baseline");
  F.seed = 99;
  // this client switches the damage off itself (the scene already holds that): nothing to write; then back on: written
  S.enabled = false; upd = Store.flagUpdate(S, scene);
  ok(!(`${MAIN}enabled` in upd) && S.mainBase.enabled === false, "A: a field the scene already holds becomes the baseline");
  S.enabled = true; upd = Store.flagUpdate(S, scene);
  ok(upd[`${MAIN}enabled`] === true, "A: a later local change of it is written");
  // a published entries list read from the scene (manifest echo) is the baseline: an older local copy is not written back
  S.entries = [{ h: "a", t: 1 }]; Store.baseMain(S, "entries");
  F.entries = [{ h: "a", t: 1 }, { h: "b", t: 2 }];
  upd = Store.flagUpdate(S, scene);
  ok(!(`${MAIN}entries` in upd), "A: entries another GM published are not reverted by this client's older list");
  // a scene with no stored main flag yet (blank): every field written, as before
  const B = Model.blank({ width: 1200, height: 800 }), empty = { id: "E", width: 1200, height: 800, flags: { [MID]: {} } };
  const ub = Store.flagUpdate(B, empty);
  ok(`${MAIN}seed` in ub && `${MAIN}enabled` in ub && `${MAIN}params` in ub, "A: a blank state writes every field (no baseline)");
}

/* B. own writes by page tag */
{
  const s = srcOf("scripts/destruction/destruction.mjs");
  ok(/import \{ tagged, fromHere \} from "\.\.\/own-write\.mjs";/.test(s) && /const own = fromHere\(options\)/.test(s) && !/userId === game\.user\.id/.test(s),
    "B: onUpdateScene knows this page's echo by its tag (a second tab of the same GM is another client)");
  const ups = [...s.matchAll(/scene\.update\(upd(?:, (tagged\(\)))?\)/g)];
  ok(ups.length >= 3 && ups.every((m) => m[1] === "tagged()"), `B: every destruction write of this page is tagged (${ups.map((m) => m[1] ?? "none")})`);
  // exercised: a GM paints a stroke and saves; the scene write carries this page's tag (own-write.mjs PAGE)
  const mk = () => { const C = class {}; return new Proxy(C, { get: (t, k) => (k in t ? t[k] : mk()) }); };
  globalThis.PIXI ??= new Proxy({}, { get: (t, k) => (t[k] ??= mk()) });
  globalThis.CONFIG ??= {};
  globalThis.game = { user: { isGM: true, id: "gm" }, users: [], settings: { get: () => null, register() {} }, modules: new Map(), i18n: { localize: (x) => x } };
  { let i = 0; foundry.utils.randomID = () => `b${String(++i).padStart(14, "0")}`; }
  globalThis.window ??= globalThis; globalThis.document ??= { addEventListener() {} };
  const writes = [];
  canvas.scene = { id: "SCN", width: 1200, height: 800, flags: { [MID]: {} }, update: async (upd, options) => { writes.push(options); } };
  const OW = await imp("scripts/own-write.mjs"), DS = await imp("scripts/destruction/destruction.mjs");
  DS.ensureState();
  const id = DS.paintStroke({ discs: [[300, 300, 40]] });
  await DS.save();
  ok(id && writes.length === 1 && OW.fromHere(writes[0]) && writes[0][OW.KEY] === OW.PAGE, `B: a GM's stroke saved: the scene write is tagged with this page (${JSON.stringify(writes)})`);
  delete canvas.scene;
}

/* C. a redraw of the same scene */
{
  const c = src("scripts/destruction/cinematic.mjs"), d = srcOf("scripts/destruction/destruction.mjs");
  ok(/export function reset\(\{ leaving = true \} = \{\}\)/.test(c) && /if \( leaving && r && !r\.ended && gm\(\)/.test(c), "C: reset settles and removes the show only when leaving the scene");
  ok(/function teardown\(_canvas, options\)/.test(d) && /Cine\.reset\(\{ leaving \}\)/.test(d) && /options\.nextScene\?\.id \?\? null\) !== \(canvas\.scene\?\.id \?\? null\)/.test(d),
    "C: teardown passes whether canvasTearDown goes to another scene");
  const leaving = (options, cur) => !options || !("nextScene" in options) || (options.nextScene?.id ?? null) !== (cur ?? null);
  ok(leaving(undefined, "a") && leaving({ nextScene: { id: "b" } }, "a") && leaving({ nextScene: null }, "a") && !leaving({ nextScene: { id: "a" }, nextLevel: {} }, "a"),
    "C: the rule: another scene or none = leaving, the same scene = a redraw");
}

/* D. the table window */
{
  const table0 = PF.shownOf((k) => PF.TABLE[k].def);
  const keys = PF.TABLE_KEYS.filter((k) => typeof table0[k] !== "object");
  const [kEdit, kOther] = [keys.find((k) => k === "sfxLayer") ?? keys[0], keys.find((k) => /^sfxSize/.test(k)) ?? keys[1]];
  const alt = (k, v) => (typeof v === "boolean" ? !v : typeof v === "number" ? (v === 1 ? 2 : 1) : (PF.TABLE[k].choices ?? PF.WORD_SETS).find((c) => c !== v));
  const edited = { ...table0, [kEdit]: alt(kEdit, table0[kEdit]) };
  const table1 = { ...table0, [kOther]: alt(kOther, table0[kOther]) };   // another GM changed a row this GM did not touch
  const v = PF.rebaseForm(edited, table0, table1);
  ok(v[kEdit] === edited[kEdit] && v[kOther] === table1[kOther], `D: rebaseForm keeps the GM's edit (${kEdit}) and takes the table's new value for an untouched row (${kOther})`);
  ok(JSON.stringify(PF.changedKeys(v, table1)) === JSON.stringify([kEdit]), "D: after the rebase only the GM's own row is unsaved");
  const ui = src("scripts/sfx/sfx-table-ui.mjs");
  ok(/this\.v = PF\.rebaseForm\(this\.values\(\), this\.base \?\? table, table\); this\.base = table;/.test(ui) && /const mine = PF\.changedKeys\(next, this\.base \?\? this\.current\(\)\);/.test(ui)
    // (bughunt6 S1: the rows go through PF.saveWrites(next, mine, ...): the edited keys only, each where it differs from the stored value -
    // dev/sfx-table-save.test.mjs runs it)
    && /Object\.entries\(PF\.saveWrites\(next, mine, raw\)\)/.test(ui), "D: follow rebases a dirty form; Save writes only the GM's rows");
}

/* E. fire hidden on this seat */
{
  const s = srcOf("scripts/sfx/sfx.mjs");
  const play = fnSrc("scripts/sfx/sfx.mjs", "play");
  ok(/grpOf\(w\) === "fire" && !\(Fire\.shownHere\?\.\(\) \?\? true\) \) \{ seatSkip\(w, "fire-hidden"\); return; \}/.test(play), "E: play skips a fire word on a seat whose fire layer is hidden");
  ok(/else if \( !fireShownWas && was \) fireHidden\(\);/.test(s) && /function fireHidden\(\) \{[\s\S]{0,400}seenEvent\.delete\(k\)/.test(s), "E: hiding the layer cancels its scheduled words (keys leave seenEvent)");
}

console.log(fails ? `bughunt5-destr-sfx: ${fails} of ${n} FAILED` : `bughunt5-destr-sfx: ${n} checks passed`);
process.exit(fails ? 1 : 0);
