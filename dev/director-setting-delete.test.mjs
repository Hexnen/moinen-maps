// The director's world settings (dirStage: source-stage.mjs stageSettings, dirMove: source-move.mjs moveSettings) are kept in a cache
// (setCache) that their onChange drops. A reset to the defaults DELETES the Setting document, and Foundry runs no onChange for a delete
// (client/documents/setting.mjs; hook order client/data/client-backend.mjs): with the Director panel closed the cache kept the deleted
// value until a reload (found in cleanup C6, MM-13). Both now drop it on "deleteSetting" too (setting-cache.mjs onWorldSetting).
// Real modules in node with a stand-in Foundry: the settings store, the hooks, the init that registers them.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

const MOD = "moinen-maps";
const hooks = new Map(), once = new Map();
const callAll = (h, ...a) => { for ( const f of [...(hooks.get(h) ?? [])] ) f(...a); };
let hid = 0;
globalThis.Hooks = {
  on: (h, f) => { if ( !hooks.has(h) ) hooks.set(h, []); hooks.get(h).push(f); return ++hid; },
  once: (h, f) => { if ( !once.has(h) ) once.set(h, []); once.get(h).push(f); return ++hid; },
  off: () => {}, callAll, call: (h, ...a) => { callAll(h, ...a); return true; }
};
const world = new Map(), regs = new Map();
globalThis.game = {
  settings: {
    register: (m, k, cfg) => regs.set(`${m}.${k}`, cfg),
    get: (m, k) => { const id = `${m}.${k}`; if ( !regs.has(id) ) throw new Error(`not registered: ${id}`); return world.has(id) ? world.get(id) : regs.get(id).default; },
    set: () => {}
  },
  user: { id: "gm", isGM: true }, users: [], i18n: { localize: (k) => k, format: (k) => k }
};
globalThis.foundry = { utils: { randomID: () => "x" } };
globalThis.CONFIG = {};
globalThis.window = globalThis;
globalThis.document = { addEventListener() {}, removeEventListener() {} };
globalThis.PIXI = new Proxy({}, { get: () => class {} });

const Move = await imp("scripts/director/source-move.mjs");
const Stage = await imp("scripts/director/source-stage.mjs");
for ( const f of once.get("init") ?? [] ) f();
ok(regs.has(`${MOD}.dirMove`) && regs.has(`${MOD}.dirStage`), "init registered both world settings");

/** a world value written (Foundry: the document created / updated, then the setting's onChange) */
const write = (k, v) => { world.set(`${MOD}.${k}`, v); regs.get(`${MOD}.${k}`).onChange?.(v); };
/** the Setting document deleted (a reset): no onChange, only the document hook */
const del = (k, key = `${MOD}.${k}`) => { world.delete(`${MOD}.${k}`); callAll("deleteSetting", { key }, {}, "gm"); };

// ---- dirMove
ok(Move.moveSettings().move === true, "dirMove: the default (move on)");
write("dirMove", { move: false });
ok(Move.moveSettings().move === false, "dirMove: a written value is read (onChange dropped the cache)");
world.delete(`${MOD}.dirMove`);
ok(Move.moveSettings().move === false, "dirMove: the read is kept (the cache this fix is about: nothing told it yet)");
callAll("deleteSetting", { key: `other-module.dirMove` }, {}, "gm");
ok(Move.moveSettings().move === false, "dirMove: another module's setting of the same name going changes nothing");
callAll("deleteSetting", { key: `${MOD}.dirMove` }, {}, "gm");
ok(Move.moveSettings().move === true, "dirMove: its Setting document deleted (a reset): the default is read again");
write("dirMove", { move: false }); del("dirMove");
ok(Move.moveSettings().move === true, "dirMove: write, then reset: the default");

// ---- dirStage
ok(Stage.stageSettings().on === true, "dirStage: the default (on)");
write("dirStage", { on: true, bars: "never", back: 9 });
ok(Stage.stageSettings().bars === "never" && Stage.stageSettings().back === 9, "dirStage: a written value is read");
del("dirStage");
const s = Stage.stageSettings();
ok(s.on === true && s.bars === "hits" && s.back === 5, `dirStage: its Setting document deleted: the defaults are read again (${JSON.stringify(s)})`);

console.log(`director-setting-delete: ${n} checks passed`);
