// Bughunt wave 9:   node dev/bh9-scene-change.test.mjs
//  A. a water brush stroke / rod drag still under the button when the scene changes is kept and saved to its own scene (was lost)
//  B. district attributes written while the canvas moves to another scene still reach their own scene (were dropped)
//  C. two quick changes in the director's world settings (and the scene's arrival card) keep both (the second wrote the first away)
//  D. the director's frame() glide cut off by a scene change is not the user's own camera move (source pin)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
class ForcedDeletion {}
class Obj {
  constructor() { this.position = { set() {} }; this.scale = { set() {}, x: 1 }; this.baseTexture = { update() {} }; this.children = []; this.destroyed = false; }
  clear() { return this; } lineStyle() { return this; } drawCircle() { return this; } beginFill() { return this; } endFill() { return this; }
  moveTo() { return this; } lineTo() { return this; } drawRect() { return this; } drawPolygon() { return this; } closePath() { return this; }
  addChild(c) { return c; } once() {} destroy() { this.destroyed = true; }
  static from() { return new Obj(); }
}
globalThis.PIXI = new Proxy({ Sprite: Obj, Graphics: Obj, Texture: Obj }, { get: (t, k) => (k in t ? t[k] : (t[k] = class extends Obj {})) });
PIXI.SCALE_MODES = { NEAREST: 0 }; PIXI.MIPMAP_MODES = { OFF: 0 };
const HOOKS = new Map(), ONCE = new Map();
const reg = (m) => (n, f) => { (m.get(n) ?? m.set(n, []).get(n)).push(f); return f; };
globalThis.Hooks = { on: reg(HOOKS), once: reg(ONCE), off() {}, call() { return true; }, callAll(n, ...a) { for ( const f of HOOKS.get(n) ?? [] ) f(...a); } };
const hasProperty = (o, p) => p.split(".").reduce((a, k) => (a && typeof a === "object" && k in a ? a[k] : undefined), o) !== undefined;
let ids = 0;
globalThis.foundry = { data: { operators: { ForcedDeletion } }, utils: { deepClone: (v) => structuredClone(v), hasProperty, randomID: () => `id${++ids}`, objectsEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b), escapeHTML: (s) => s, mergeObject: (a, b) => ({ ...a, ...b }) } };
globalThis.window = globalThis;
const listeners = new Map();
const on = (t, f) => listeners.set(t, f);
globalThis.addEventListener = on; globalThis.removeEventListener = () => {};
globalThis.document = { addEventListener() {}, removeEventListener() {}, visibilityState: "visible", activeElement: null, body: { classList: { toggle() {}, remove() {}, add() {} } },
  querySelector: () => null,
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {} }) }) };
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} }, controls: { control: {}, tool: {}, async activate({ control, tool }) { this.control = { name: control }; this.tool = { name: tool }; } } };
globalThis.CONFIG = {};
class App { render() { this.rendered = true; return this; } close() { return this; } }
foundry.applications = { api: { ApplicationV2: App, DialogV2: class extends App {}, HandlebarsApplicationMixin: (B) => class extends B {} }, ux: {}, hud: {} };
foundry.appv1 = {}; foundry.canvas = { layers: {}, placeables: {} };

const MID = "moinen-maps";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if ( !c ) { fails++; console.log(`FAIL ${m}`); } };
const J = JSON.stringify;

/* a world settings store that answers late, as a server does */
const world = new Map(), regs = new Map();
const settings = {
  register: (m, k, cfg) => regs.set(`${m}.${k}`, cfg), registerMenu() {},
  get: (m, k) => structuredClone(world.has(`${m}.${k}`) ? world.get(`${m}.${k}`) : regs.get(`${m}.${k}`)?.default ?? null),
  async set(m, k, v) { await sleep(20); world.set(`${m}.${k}`, structuredClone(v)); regs.get(`${m}.${k}`)?.onChange?.(v); return v; }
};
function setPath(obj, keyPath, v) {
  const ks = keyPath.split("."), last = ks.pop();
  let o = obj; for ( const k of ks ) o = (o[k] ??= {});
  if ( v instanceof ForcedDeletion ) { delete o[last]; return; }
  if ( v && typeof v === "object" && !Array.isArray(v) && o[last] && typeof o[last] === "object" && !Array.isArray(o[last]) ) for ( const [k, x] of Object.entries(v) ) setPath(o[last], k, x);
  else o[last] = structuredClone(v);
}
const fakeDoc = (id, flags) => ({ id, width: 100, height: 100, flags: { [MID]: flags },
  getFlag(m, k) { return this.flags[m]?.[k]; },
  async update(upd) { await sleep(20); for ( const [k, v] of Object.entries(upd) ) setPath(this, k, v); return this; } });
let scene;
globalThis.canvas = { dimensions: { sceneRect: { x: 0, y: 0, width: 100, height: 100 } }, grid: { size: 80 }, stage: { scale: { x: 1 } },
  app: { view: { addEventListener: (t, f) => on(`view.${t}`, f), removeEventListener() {} } }, interface: new Obj(),
  canvasCoordinatesFromClient: ({ x, y }) => ({ x, y }) };
globalThis.game = { user: { id: "gm", isGM: true }, users: [], scenes: { get: (id) => (id === scene?.id ? scene : null) }, settings,
  i18n: { localize: (k) => k, format: (k) => k, has: () => false }, modules: { get: () => null }, journal: [], combats: null };

const imp = (p) => import(pathToFileURL(path.join(root, p)).href);

/* ---- A. water strokes and rod drags across a scene change */
const Model = await imp("scripts/water/model.mjs");
const W = await imp("scripts/water/water.mjs");
const Ed = await imp("scripts/water/editor.mjs");
const Rods = await imp("scripts/water/rods.mjs");
Ed.registerWaterEditorSettings(); Rods.registerRodSettings();
const Shell = await imp("scripts/workspace/shell.mjs");
const WsReg = await imp("scripts/workspace/registry.mjs");
WsReg.registerSection({ id: "tw", order: 1, title: "t", icon: "i", remember: false, tools: () => [{ name: "mm-w-water" }, { name: "mm-w-rods" }], panels: [] });
canvas.ready = true;
function waterScene(id) {
  const zero = () => Model.rleEncode(new Uint8Array(100));
  return fakeDoc(id, { water: { v: 1, px: 10, enabled: false, params: { guides: [] }, m: { water: zero(), river: zero(), fall: zero() } } });
}
const ev = (x, y) => ({ button: 0, clientX: x, clientY: y, stopImmediatePropagation() {}, preventDefault() {} });
{
  scene = canvas.scene = waterScene("A");
  const first = scene;
  await W.onCanvasReady();
  await Shell.useTool("tw", "mm-w-water");
  Ed.onCanvasReady();
  await listeners.get("view.pointerdown")(ev(15, 15));
  listeners.get("view.pointermove")(ev(55, 15));
  Ed.teardown(); W.teardown();                              // canvasTearDown: the button is still down
  await sleep(60);
  const painted = Model.rleDecode(first.flags[MID].water.m.water, 100).reduce((a, v) => a + v, 0);
  ok(painted > 0, `A a stroke cut by a scene change is saved to its scene (${painted} pixels)`);
}
{
  scene = canvas.scene = waterScene("B");
  const first = scene;
  await W.onCanvasReady();
  await Shell.useTool("tw", "mm-w-rods");
  Rods.onCanvasReady();
  await listeners.get("view.pointerdown")(ev(10, 10));
  listeners.get("view.pointermove")(ev(80, 60));
  Rods.teardown(); W.teardown();
  await sleep(60);
  ok(first.flags[MID].water.params.guides.length === 1, `A a rod drag cut by a scene change is saved to its scene (${J(first.flags[MID].water.params.guides)})`);
}

/* ---- B. attributes and a scene change */
{
  const Attrs = await imp("scripts/attrs.mjs");
  const district = { id: "d1", name: "D", points: [], attrs: [] };
  const A = fakeDoc("SA", { districts: [district] }), other = fakeDoc("SB", { districts: [] });
  const store = fakeDoc("store", { store: {} });
  store.getFlag = (m, k) => store.flags[m]?.[k]; 
  store.flags[MID].isStore = true; store.getFlag = (m, k) => store.flags[m]?.[k];
  game.journal = [store]; game.journal.get = (id) => game.journal.find((j) => j.id === id);
  canvas.scene = A;
  const p = Attrs.writeAttrs("d1", [{ id: "a", name: "Wealth", value: 3, players: true }]);
  canvas.scene = other;                                      // the GM moves on before the store has answered
  await p;
  const got = JSON.stringify(A.flags[MID].districts);
  ok(got.includes("Wealth"), `B the published attribute reaches its own scene (${got})`);
}

/* ---- C. quick changes of world settings and of the arrival card */
const fire = (handler, name, value) => handler({ target: { closest: () => ({ name, value, checked: value, matches: (s) => (typeof value === "boolean" ? s.includes("checkbox") : s.includes("number") && typeof value === "number") }) } });
const host = () => { const h = { on: {}, innerHTML: "", addEventListener(t, f) { (this.on[t] ??= []).push(f); }, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [] }; return h; };
{
  const Sec = await imp("scripts/director/section.mjs");            // registers the section the others extend
  const Move = await imp("scripts/director/source-move.mjs");
  const Stage = await imp("scripts/director/source-stage.mjs");
  const D = await imp("scripts/director/director.mjs");
  await imp("scripts/director/scene-panel.mjs");
  const Reg = await imp("scripts/workspace/registry.mjs");
  for ( const f of ONCE.get("init") ?? [] ) { try { f(); } catch { /* other modules' inits */ } }
  const panel = (id) => Reg.sections().find((s) => s.id === "director").panels.find((p) => p.id === id);
  const change = (h) => (e) => h.on.change.forEach((f) => f(e));   // (every listener, as the DOM would)

  const DirCore = await imp("scripts/director/core.mjs");
  const hm = host(); panel("dirMove").mount(hm);
  fire(change(hm), "move", false); fire(change(hm), "banner", false);
  await sleep(100);
  const mv = settings.get(MID, "dirMove");
  ok(mv.move === false && mv.banner === false, `C movement panel keeps both changes (${J(mv)})`);

  const hs = host(); panel("dirStage").mount(hs);
  fire(change(hs), "on", false); fire(change(hs), "bars", "never");
  await sleep(100);
  const st = settings.get(MID, "dirStage");
  ok(st.on === false && st.bars === "never", `C combat stage panel keeps both changes (${J(st)})`);

  const hd = host(); Sec.renderDirectorPanel(hd);
  fire(change(hd), "captions", !DirCore.resolve({}).captions); fire(change(hd), "softOn", !DirCore.resolve({}).softOn);
  await sleep(100);
  const over = settings.get(MID, "director").over;
  ok(Object.keys(over).length === 2, `C director panel keeps both changes (${J(over)})`);

  D.setPaused(true); D.setGmIntensity(0.5);
  await sleep(100);
  ok(J(settings.get(MID, "directorGm")) === J({ paused: true, k: 0.5 }), `C pause and intensity both kept (${J(settings.get(MID, "directorGm"))})`);

  const ha = host(); canvas.scene = fakeDoc("SC", {}); panel("arrival").mount(ha);
  const sc = canvas.scene;
  fire(change(ha), "s_title", "Docks"); fire(change(ha), "s_off", true);
  await sleep(120);
  const f = sc.flags[MID];
  ok(J(f).includes("Docks") && J(f).includes("true"), `C the scene card keeps the title and the switch (${J(f)})`);
}

/* ---- D. */
const src = fs.readFileSync(path.join(root, "scripts/director/source-stage.mjs"), "utf8").replace(/\r/g, "");
ok(/sceneSeq\+\+;/.test(src.slice(src.indexOf("function onTearDown("))) &&
  /if \( scene0 !== sceneSeq \) return no\("replaced"\);[\s\S]{0,400}SC\.frameEnd/.test(src), "D a glide cut by a scene change is not counted as the user's move");

console.log(`${n - fails}/${n} bughunt9 checks passed`);
process.exit(fails ? 1 : 0);
