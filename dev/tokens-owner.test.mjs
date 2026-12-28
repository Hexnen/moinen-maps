// One owner for a token's picture (fx.mjs with moinen-pixel-vfx, item 297):   node dev/tokens-owner.test.mjs
//   without that module, or with its states switched off (owns answers false), a dead token gets our death look exactly as before;
//   with it, nothing of ours is on a token whose state it draws, and the hook "pixelVfxStates" hands the token over both ways;
//   a dead one it lets go of lies there at once (no second death), and a dead one never leaves a second time.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let n = 0;
const ok = (c, m) => { if ( !c ) { console.error(`FAIL ${m}`); process.exit(1); } n++; };
const hooks = new Map();
globalThis.Hooks = { on: (h, f) => { (hooks.get(h) ?? hooks.set(h, []).get(h)).push(f); }, once() {}, call() {}, callAll: (h, ...a) => { for ( const f of hooks.get(h) ?? [] ) f(...a); } };
const xy = (x = 0, y = x) => ({ x, y, set(a, b = a) { this.x = a; this.y = b; }, copyFrom(o) { this.x = o.x; this.y = o.y; } });
class Node { constructor() { Object.assign(this, { children: [], position: xy(), scale: xy(1), anchor: xy(0.5), skew: xy(), rotation: 0, alpha: 1, tint: 0xffffff, visible: true, destroyed: false }); }
  addChild(...c) { for ( const k of c ) { this.children.push(k); k.parent = this; } return c[0]; } removeChild(c) { this.children = this.children.filter((k) => k !== c); c.parent = null; } destroy() { this.destroyed = true; }
  beginFill() { return this; } drawRect() { return this; } endFill() { return this; } lineStyle() { return this; } moveTo() { return this; } lineTo() { return this; } clear() { return this; } }
globalThis.PIXI = { Point: class { constructor() { Object.assign(this, xy()); } }, Container: Node, Sprite: Node, Graphics: Node, Texture: { WHITE: {}, EMPTY: {}, from: () => ({}) }, BLEND_MODES: { ADD: 1, MULTIPLY: 2 }, UPDATE_PRIORITY: { NORMAL: 0, LOW: -25, HIGH: 25 }, filters: {}, ColorMatrixFilter: class { constructor() { this.matrix = []; this.alpha = 1; } desaturate() {} greyscale() {} } };
const get = (o, p) => String(p).split(".").reduce((q, k) => q?.[k], o);
globalThis.foundry = { utils: { getProperty: get, hasProperty: (o, p) => get(o, p) !== undefined, mergeObject: (a, b) => ({ ...structuredClone(a ?? {}), ...structuredClone(b ?? {}) }), deepClone: structuredClone, isEmpty: (o) => !o || !Object.keys(o).length } };
globalThis.CONFIG = { specialStatusEffects: { DEFEATED: "dead" }, Canvas: {} };
globalThis.CONST = { CANVAS_PERFORMANCE_MODES: { LOW: 0 } };
globalThis.Actor = class {};
const scene = { id: "s", flags: {} };
globalThis.canvas = { ready: true, scene, stage: null, dimensions: { size: 100 }, grid: { size: 100 }, performance: { mode: 3 }, primary: new Node(), app: { ticker: { add() {}, remove() {} }, renderer: null }, tokens: { placeables: [], get: (id) => canvas.tokens.placeables.find((t) => t.document.id === id) } };
globalThis.game = { system: { id: "invincible" }, combats: [], combat: null, user: { isGM: true }, settings: { get: () => undefined }, modules: { get: () => null } };
globalThis.matchMedia = () => ({ matches: false });

const F = await import(pathToFileURL(path.join(root, "scripts/tokens/fx.mjs")).href), D = await import(pathToFileURL(path.join(root, "scripts/token-drop.mjs")).href);
F.registerTokenFx();
const make = (id) => { const t = new Node(), actor = { statuses: new Set(), effects: [] }, doc = { id, name: id, actor, parent: scene, flags: {}, x: 0, y: 0, width: 1, height: 1, rotation: 0, getSize: () => ({ width: 100, height: 100 }), object: t };
  Object.assign(t, { id, document: doc, actor, mesh: new Node(), center: { x: 50, y: 50 }, w: 100, h: 100, isDragged: false, renderFlags: { set() {} }, _refreshMesh() { t.mesh.scale.set(1); t.mesh.alpha = 1; t.mesh.tint = 0xffffff; }, _refreshRotation() { t.mesh.rotation = 0; }, _refreshPosition() { t.mesh.position.set(50, 50); } });
  actor.getActiveTokens = () => [t]; t.mesh.position.set(50, 50); canvas.tokens.placeables.push(t); Hooks.callAll("drawToken", t); return t; };
const wait = () => new Promise((r) => setTimeout(r, 5));
const step = (k = 60) => F._stepTokenFx(k, 3);
const kill = async (t, on = true) => { t.actor.statuses[on ? "add" : "delete"]("dead"); Hooks.callAll("updateActor", t.actor); await wait(); };
const lies = (t) => { const r = F._rigOf(t); return !!r?.corpse || r?.fx?.kind === "death"; };

/* 1. without the other module: as it always was */
let t = make("a"); await kill(t); step();
ok(t._mmDead === true && lies(t) && !t._mmOwned, "no moinen-pixel-vfx: our death");
await kill(t, false); step(); ok(t._mmDead === false && !lies(t), "and up again");

/* 2. its states are off (or a style was picked by hand): owns is false, ours again */
let owned = new Set(); globalThis.PixelVFX = { states: { owns: (d) => owned.has((d.document ?? d).id) } };
t = make("b"); await kill(t); step(); ok(t._mmDead === true && lies(t), "it does not own him: our death");

/* 3. it draws him: nothing of ours, from the first moment */
t = make("c"); owned.add("c"); await kill(t); step();
ok(t._mmDead === false && t._mmOwned === true && t._mmGone === true && !lies(t), "its state: no death look of ours");
ok(t.mesh.scale.x === 1 && t.mesh.rotation === 0 && !t.mesh.filters, "his mesh is untouched");
ok(F.preview(t, "death") === false, "no preview over it");

/* 4. handed over both ways */
owned.delete("c"); Hooks.callAll("pixelVfxStates", t, false); await wait();
ok(t._mmDead === true && F._rigOf(t)?.corpse && F._rigOf(t)?.fx === null, "its states go off: he lies there, he does not die again");
step(); owned.add("c"); Hooks.callAll("pixelVfxStates", t, true); await wait();
ok(!lies(t) && t._mmOwned, "and on: ours goes at once"); step(); ok(!F._rigOf(t)?.applied, "and stays off his mesh");
owned.delete("c"); t.actor.statuses.delete("dead"); Hooks.callAll("pixelVfxStates", t, false); await wait(); step();
ok(t._mmDead === false && t._mmGone === false && !lies(t), "alive: nobody's");

/* 5. only kneeling (Health 0, not dead by our rule) */
t = make("d"); owned.add("d"); Hooks.callAll("pixelVfxStates", t, true); await wait();
ok(t._mmOwned === true && t._mmGone === false && t._mmDead === false, "he kneels: his, but not dead (he may still leave)");

/* 6. a broken answer never breaks a token */
globalThis.PixelVFX = { states: { owns() { throw new Error("x"); } } }; t = make("e"); await kill(t); step(); ok(lies(t), "it throws: ours, as before");
ok(typeof D.onDeleteToken === "function", "token-drop is there");
console.log(`tokens-owner: ${n} checks passed`);
process.exit(0);
