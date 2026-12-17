// The preset editor's saves while the world setting's round trip is still on its way:   node dev/presets-editor-save.test.mjs
// (a second change made before the server answered the first save was built on the stored preset and wrote the first one away)
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const RTT = 500, sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const hooks = new Map();
globalThis.Hooks = {
  on(h, fn) { if ( !hooks.has(h) ) hooks.set(h, new Set()); hooks.get(h).add(fn); return fn; },
  once(h, fn) { return this.on(h, fn); },
  off(h, fn) { hooks.get(h)?.delete(fn); },
  callAll(h, ...a) { for ( const f of [...(hooks.get(h) ?? [])] ) f(...a); }
};
const values = new Map(), defs = new Map();
globalThis.game = {
  user: { isGM: true },
  i18n: { has: () => false, localize: (k) => k, format: (k) => k, lang: "en" },
  modules: new Map(),
  settings: {
    register(m, k, d) { defs.set(k, d); },
    get(m, k) { return structuredClone(values.has(k) ? values.get(k) : defs.get(k)?.default); },
    // a world setting changes on this client only when the server answers; a client setting at once
    async set(m, k, v) { const copy = structuredClone(v); if ( defs.get(k)?.scope === "world" ) await sleep(RTT); values.set(k, copy); defs.get(k)?.onChange?.(copy); return copy; }
  }
};
globalThis.canvas = { scene: null, tokens: null, ready: false };
globalThis.ui = {};
globalThis.foundry = { utils: { escapeHTML: (s) => s, deepClone: (o) => structuredClone(o), mergeObject: (a, b) => ({ ...a, ...b }) } };
globalThis.document = { activeElement: null, body: {}, querySelector: () => null };

const Reg = await imp("scripts/workspace/registry.mjs");
Reg.registerSection({ id: "destruction", order: 1, title: "x", icon: "x" });
await imp("scripts/presets/section.mjs");
const S = await imp("scripts/presets/store.mjs");
const { BUILTIN } = await imp("scripts/presets/defs.mjs");
Hooks.callAll("init");

let fails = 0, n = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } };

const base = BUILTIN.find((d) => d.id === "bomb");
const copy = (id) => ({ ...structuredClone(base), id, name: id });
const stored = (id) => S.padById(id);
const reset = async () => { values.set("destrPresets", { v: 1, custom: [copy("one"), copy("two")], order: [] }); values.set("presetBar", { pad: "one" }); await sleep(10); };

const mount = () => {
  const on = {};
  const host = {
    innerHTML: "", isConnected: true,
    addEventListener(t, f) { on[t] = f; }, removeEventListener(t) { delete on[t]; },
    querySelector: () => null, querySelectorAll: () => [], contains: () => false
  };
  const panel = Reg.sectionById("destruction").panels.find((p) => p.id === "presets");
  const off = panel.mount(host, {});
  const click = (sel, dataset = {}) => on.click({ target: { closest: (s) => (s === sel ? { dataset } : null) } });
  return { host, off, click, icon: (ic) => click("[data-icon]", { icon: ic }), noEnd: () => click("[data-e-noend]") };
};

/* two changes of one preset, the second while the first save is on its way */
{
  await reset();
  const p = mount();
  p.icon("fa-solid fa-star");
  await sleep(350 + 60);                      // the debounce ran, the server has not answered
  p.noEnd();
  await sleep(350 + 2 * RTT + 150);
  const d = stored("one");
  ok(d.icon === "fa-solid fa-star", `the first change is kept (icon ${d.icon})`);
  ok(d.aftermath.dur === null, `the second change is kept (aftermath ${d.aftermath.dur})`);
  p.off();
}

/* another preset edited while the first one's save is on its way */
{
  await reset();
  const p = mount();
  p.icon("fa-solid fa-star");
  await sleep(350 + 60);
  values.set("presetBar", { pad: "two" });
  p.icon("fa-solid fa-skull");
  await sleep(350 + 3 * RTT + 150);
  ok(stored("one").icon === "fa-solid fa-star", `preset one keeps its change (${stored("one").icon})`);
  ok(stored("two").icon === "fa-solid fa-skull", `preset two keeps its change (${stored("two").icon})`);
  p.off();
}

/* another preset edited before the first one's save even started (the debounce is per panel, not per preset) */
{
  await reset();
  const p = mount();
  p.icon("fa-solid fa-star");
  values.set("presetBar", { pad: "two" });
  p.icon("fa-solid fa-skull");
  await sleep(350 + 3 * RTT + 150);
  ok(stored("one").icon === "fa-solid fa-star", `quick switch: preset one keeps its change (${stored("one").icon})`);
  ok(stored("two").icon === "fa-solid fa-skull", `quick switch: preset two keeps its change (${stored("two").icon})`);
  p.off();
}

/* the panel closed with a change not yet saved, and with one on its way */
{
  await reset();
  const p = mount();
  p.icon("fa-solid fa-star");
  p.off();
  const q = mount();
  q.noEnd();
  q.off();
  await sleep(350 + 3 * RTT + 150);
  const d = stored("one");
  ok(d.icon === "fa-solid fa-star" && d.aftermath.dur === null, `closing and reopening keeps both (${d.icon}, ${d.aftermath.dur})`);
}

/* a pad reorder while an edit's save is on its way */
{
  await reset();
  const p = mount();
  p.icon("fa-solid fa-star");
  await sleep(350 + 60);
  await S.setOrder(["two", "one"]);
  await sleep(2 * RTT + 150);
  ok(stored("one").icon === "fa-solid fa-star" && S.store().order[0] === "two", `a reorder keeps the edit (${stored("one").icon}, ${S.store().order})`);
  p.off();
}

console.log(fails ? `${fails}/${n} preset editor save checks FAILED` : `${n}/${n} preset editor save checks passed`);
process.exit(fails ? 1 : 0);
