// bughunt6 (zones): regressions found in round 6. Harness copied from zones-play.test.mjs.
//   node dev/zones-bughunt6.test.mjs
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (f) => import(pathToFileURL(path.join(root, f)).href);
const MOD = "moinen-maps";

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if ( !ok ) failed++; };
const J = JSON.stringify;

/* ---- a stand-in Foundry: hooks, settings, one scene with tokens; anything drawn is a stub that swallows every call */
const stub = () => new Proxy(class Stub { constructor() { return new Proxy(this, { get: (t, k) => (k in t ? t[k] : typeof k === "symbol" ? undefined : stub()) }); } },
  { get: (t, k) => (k in t ? t[k] : typeof k === "symbol" ? undefined : k === "prototype" ? t.prototype : stub()), apply: () => stub() });
const hooks = new Map();
globalThis.Hooks = {
  on(name, fn) { if ( !hooks.has(name) ) hooks.set(name, []); hooks.get(name).push(fn); return fn; },
  once(name, fn) { return this.on(name, fn); },
  off(name, fn) { const l = hooks.get(name); if ( l?.includes(fn) ) l.splice(l.indexOf(fn), 1); },
  callAll(name, ...args) { for ( const fn of [...(hooks.get(name) ?? [])] ) fn(...args); return true; },
  call(name, ...args) { for ( const fn of [...(hooks.get(name) ?? [])] ) if ( fn(...args) === false ) return false; return true; }
};
const settings = new Map();
globalThis.PIXI = stub();
globalThis.foundry = stub();
globalThis.CONFIG = {};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.document = { addEventListener() {}, visibilityState: "visible", body: { append() {} }, createElement: () => stub() };
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
const warned = [];
globalThis.ui = { notifications: { info() {}, warn: (m) => warned.push(m) } };
globalThis.game = {
  user: { isGM: true, id: "gm" },
  users: { activeGM: { id: "gm" } },
  i18n: { lang: "en", localize: (k) => k, format: (k) => k, has: () => false },
  settings: { register: (m, k, o) => settings.set(k, o.default), get: (m, k) => { if ( !settings.has(k) ) throw new Error(`no setting ${k}`); return settings.get(k); } },
  scenes: { get: () => scene },
  modules: { get: () => ({}) }
};

const expand = (flat) => { const o = {}; for ( const [k, v] of Object.entries(flat) ) { const ps = k.split("."); let t = o; ps.slice(0, -1).forEach((p) => { t = t[p] ??= {}; }); t[ps.at(-1)] = v; } return o; };
const applyFlags = (flags, ch) => { for ( const [k, v] of Object.entries(ch ?? {}) ) { if ( k.startsWith("-=") ) delete flags[k.slice(2)]; else flags[k] = v; } };
let scene = null;
const writes = [];                                                   // every token write: { ids, options }
function makeScene(flag, tokens = []) {
  const s = { id: "scene1", flags: { [MOD]: flag ? { zones: flag } : {} }, saves: 0 };
  s.update = async (data) => { s.saves++; for ( const [k, v] of Object.entries(data) ) { const ZK = `flags.${MOD}.zones`; if ( k === ZK ) s.flags[MOD].zones = JSON.parse(JSON.stringify(v)); else if ( k.startsWith(`${ZK}.`) ) { const z = (s.flags[MOD].zones ??= {}), sub = k.slice(ZK.length + 1); if ( sub.startsWith("-=") ) delete z[sub.slice(2)]; else if ( v?.constructor?.name === "ForcedDeletion" || JSON.stringify(v) === undefined ) delete z[sub]; else z[sub] = JSON.parse(JSON.stringify(v)); } } return s; };   // (a save writes only the parts it changed: zones.mjs save)
  s.tokens = tokens.map(([id, x, y, fl, size]) => makeToken(s, id, x, y, fl, size));
  s.updateEmbeddedDocuments = async (type, updates, options = {}) => {
    writes.push({ ids: updates.map((u) => u._id), options });
    for ( const u of updates ) { const { _id, ...flat } = u; await s.tokens.find((t) => t.id === _id).update(flat, options); }
    return updates;
  };
  return s;
}
function makeToken(s, id, x, y, fl = {}, size = 1) {
  const d = { id, name: id, uuid: `Scene.${s.id}.Token.${id}`, x, y, width: size, height: size, actorId: `actor-${id}`, isOwner: true, parent: s, documentName: "Token", flags: { [MOD]: { ...fl } }, object: null };
  d.getFlag = (m, k) => d.flags[m]?.[k];
  d.update = async (flat, options = {}) => {
    const ch = expand(flat);
    if ( Hooks.call("preUpdateToken", d, ch, options, game.user.id) === false ) return undefined;
    for ( const k of ["x", "y"] ) if ( k in ch ) d[k] = ch[k];
    applyFlags(d.flags[MOD], ch.flags?.[MOD]);
    Hooks.callAll("updateToken", d, ch, options, game.user.id);
    return d;
  };
  d.unsetFlag = (m, k) => d.update({ [`flags.${m}.-=${k}`]: null });
  d.setFlag = (m, k, v) => d.update({ [`flags.${m}.${k}`]: v });
  return d;
}
function open(s) {
  scene = s;
  const any = new (stub())();
  globalThis.canvas = new Proxy({
    scene: s, ready: true, dimensions: { size: 100, width: 1000, height: 400, sceneRect: { x: 0, y: 0, width: 1000, height: 200 } }, grid: { size: 100 },
    app: { view: { addEventListener() {}, removeEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) }, ticker: { add() {}, remove() {} }, renderer: any },
    tokens: { controlled: [], placeables: [] }, stage: { scale: { x: 1 } }
  }, { get: (t, k) => (k in t ? t[k] : any) });
  Hooks.callAll("canvasReady");
}

const Zones = await imp("scripts/zones/zones.mjs");
const { api: moduleApi } = await imp("scripts/attrs.mjs");
let painted = 0, putOut = 0;
moduleApi.fire = { paint: () => { painted++; return "f1"; }, remove: () => { putOut++; } };
Zones.registerZones();
Hooks.callAll("init");
const api = Zones.zonesApi;
const events = [];
Hooks.on(api.EVENT_HOOK, (type, payload) => events.push({ type, ...payload }));
const take = () => events.splice(0);
const flagOf = () => ({ v: 1, s: [[1, [200, -20, 200, 220]], [2, [400, -20, 400, 220]], [3, [600, -20, 600, 220]], [4, [800, -20, 800, 220]]], next: 5, preset: null, snap: 0.25, smooth: 0, look: { who: "all" }, show: "off", w: [[200, 100, "wall"]], m: [] });

// (scenes by id, as Foundry's collection: the copied harness answers the open scene for any id)
const SCENES = new Map();
game.scenes.get = (id) => SCENES.get(id) ?? null;
const makeSceneAs = (id, ...a) => { const s = makeScene(...a); s.id = id; SCENES.set(id, s); return s; };
/* ---- Z1: a scene change in the middle of a play batch must not write the rest of the batch into the scene now on the canvas */
{
  const A = makeSceneAs("sceneA", flagOf(), [["a1", 0, 0]]);
  const B = makeSceneAs("sceneB", flagOf(), [["b1", 0, 0]]);
  open(A);
  const orig = A.updateEmbeddedDocuments;
  A.updateEmbeddedDocuments = async (...a) => { const r = await orig(...a); open(B); return r; };   // the GM views another scene while the token write is on its way
  const r = await api.apply({ op: "batch", ops: [{ op: "tokens", rows: [{ id: "a1", x: 100, y: 0 }] }, { op: "border", border: "z1|z2", wall: { state: "breached" } }] });
  await new Promise((res) => setTimeout(res, 600));
  const bWall = api.borderBetween("z1", "z2")?.wall?.state;
  check(bWall === "intact" && !B.flags[MOD].zones.bs && !B.flags[MOD].zones.q, `the border op of scene A's batch is not written into scene B (B's wall: ${bWall}; B saves ${B.saves})`);
  check(r.ok === false, `the batch reports the scene change (ok ${r.ok}, reason ${r.reason})`);
  A.updateEmbeddedDocuments = orig;
}
/* ---- Z1b: play writes made before the token write of a batch are saved to their own scene when it is left mid-batch */
{
  const A = makeSceneAs("sceneA", flagOf(), [["a1", 0, 0]]);
  const B = makeSceneAs("sceneB", flagOf(), [["b1", 0, 0]]);
  open(A);
  const orig = A.updateEmbeddedDocuments;
  A.updateEmbeddedDocuments = async (...a) => { const r = await orig(...a); open(B); return r; };
  const r = await api.apply({ op: "batch", ops: [{ op: "border", border: "z1|z2", wall: { state: "breached" } }, { op: "tokens", rows: [{ id: "a1", x: 100, y: 0 }] }, { op: "border", border: "z3|z4", restore: true }] });
  await new Promise((res) => setTimeout(res, 600));
  check(J(A.flags[MOD].zones.bs ?? A.flags[MOD].zones.q ?? null).includes("breached"), `the breach written before the scene change is saved to scene A (A: ${J(A.flags[MOD].zones)} saves ${A.saves})`);
  check(!J(B.flags[MOD].zones).includes("breached") && r.ok === false && r.reason === "sceneChanged" && r.inverse?.ops?.length === 2, `scene B untouched; the batch hands back the inverse of the two writes done (${r.reason}, ${r.inverse?.ops?.length}; B ${J(B.flags[MOD].zones)})`);
  A.updateEmbeddedDocuments = orig;
}

/* ---- Z2: the zones bar shows the scene's settings as they are now, not as they were when the bar was opened */
{
  const A = makeSceneAs("sceneC", flagOf(), []);
  open(A);
  const Reg = await imp("scripts/workspace/registry.mjs");
  await imp("scripts/zones/section.mjs");
  const sec = Reg.sectionById("zones");
  const host = { innerHTML: "", addEventListener() {}, removeEventListener() {}, contains: () => false, querySelector: () => null };
  globalThis.document.activeElement = null;
  const off = sec.bar(host, { tool: "mm-z-draw" });
  const val = (name) => (new RegExp(`id="mm-ws-${name}-\\d+" name="[^"]*" value="([^"]+)"`).exec(host.innerHTML) ?? [])[1];
  check(val("smooth") === "0", `the bar opens with the scene's smoothing (${val("smooth")})`);
  api.setParams({ smooth: 0.6, snap: 0.5 });
  Hooks.callAll("moinenMapsZones", "edited");
  check(val("smooth") === "0.6" && val("snap") === "0.5", `after a change the bar shows the new smoothing and joining (${val("smooth")}, ${val("snap")})`);
  off?.();
}

console.log(failed ? `${failed} failed` : "all zones bughunt6 checks passed");
process.exit(failed ? 1 : 0);