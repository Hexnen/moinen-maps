// Weather sounds, the runtime's table settings (scripts/weather/sound.mjs setPrefs) under small Foundry stubs:   node dev/weather-sound-runtime.test.mjs
//   W1 (bughunt6): two patches asked before the first write is back both land (each merges onto the setting as stored at its turn);
//      built on the value read at the call, the second wrote the first's key back to its old value.
//   A player's write is refused and writes nothing; a patch that changes nothing writes nothing.
// SOUND_SCRIPTS=<dir> runs it against another tree's scripts/ (e.g. a `git archive` of the base) to show the fault there.
import path from "node:path";
import { pathToFileURL } from "node:url";

let n = 0, fails = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } };

const any = (name) => new Proxy(function () {}, {
  get(t, k) { if ( k === Symbol.toPrimitive ) return () => 0; if ( k === "then" ) return undefined; if ( k === Symbol.iterator ) return function* () {}; if ( !(k in t) ) t[k] = any(`${name}.${String(k)}`); return t[k]; },
  apply: () => any(`${name}()`), construct: () => any(`new ${name}`), set(t, k, v) { t[k] = v; return true; }
});
const hooks = new Map();
globalThis.Hooks = { on(h, fn) { if ( !hooks.has(h) ) hooks.set(h, []); hooks.get(h).push(fn); return hooks.get(h).length; }, once(h, fn) { return this.on(h, fn); }, off() {},
  callAll(h, ...a) { for ( const fn of hooks.get(h) ?? [] ) fn(...a); return true; }, call(h, ...a) { return this.callAll(h, ...a); } };
// the world setting: a write is stored only when the "server" answers (a few ms later), as Foundry's setWorld; onChange then
const store = new Map(), regs = new Map();
let writes = 0;
globalThis.game = { ready: true, user: { id: "gm", isGM: true }, users: { activeGM: null },
  settings: { get: (m, k) => (store.has(`${m}.${k}`) ? structuredClone(store.get(`${m}.${k}`)) : structuredClone(regs.get(`${m}.${k}`)?.default)),
    register(m, k, o) { regs.set(`${m}.${k}`, o); }, registerMenu() {},
    set: async (m, k, v) => { writes++; await new Promise((r) => setTimeout(r, 15)); store.set(`${m}.${k}`, structuredClone(v)); regs.get(`${m}.${k}`)?.onChange?.(v); return v; } },
  i18n: { localize: (k) => k, format: (k) => k }, modules: new Map([["moinen-maps", { id: "moinen-maps", active: true, api: null }]]), time: { serverTime: Date.now() }, socket: any("socket") };
let warned = 0;
globalThis.ui = { notifications: { warn() { warned++; }, info() {}, error() {} } };
globalThis.foundry = new Proxy({ utils: { randomID: () => "x", deepClone: (o) => structuredClone(o), mergeObject: (a, b) => Object.assign(a, b), getProperty: () => undefined, debounce: (f) => f } },
  { get: (t, k) => (k in t ? t[k] : (t[k] = any(`foundry.${String(k)}`))) });
globalThis.CONFIG = new Proxy({}, { get: (t, k) => (t[k] ??= any(`CONFIG.${String(k)}`)) });
globalThis.CONST = any("CONST"); globalThis.PIXI = any("PIXI");
globalThis.canvas = new Proxy({ ready: false, scene: null, grid: { size: 100 } }, { get: (t, k) => (k in t ? t[k] : (t[k] = any(`canvas.${String(k)}`))) });
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.document = new Proxy({ addEventListener() {}, createElement: () => any("el"), querySelector: () => null, querySelectorAll: () => [] }, { get: (t, k) => (k in t ? t[k] : (t[k] = any(`document.${String(k)}`))) });
globalThis.window = globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 16);

const root = process.env.SOUND_SCRIPTS ? path.resolve(process.env.SOUND_SCRIPTS) : path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "../scripts");
const Snd = await import(pathToFileURL(path.join(root, "weather/sound.mjs")).href);
Snd.registerWeatherSound();
Hooks.callAll("init");

// W1: two patches without await: both land
{
  const a = Snd.setPrefs({ rain: 0.5 }), b = Snd.setPrefs({ wind: 0.3 });
  await Promise.all([a, b]);
  const p = Snd.prefs();
  ok(p.rain === 0.5 && p.wind === 0.3, `W1 two patches in flight both land (rain ${p.rain}, wind ${p.wind})`);
  const c = Snd.setPrefs({ on: false }), d = Snd.setPrefs({ thunder: 1.5 }), e = Snd.setPrefs({ all: 0.8 });
  await Promise.all([c, d, e]);
  const q = Snd.prefs();
  ok(q.on === false && q.thunder === 1.5 && q.all === 0.8 && q.rain === 0.5 && q.wind === 0.3, `W1 three patches + the earlier ones (${JSON.stringify(q)})`);
  const r = await Snd.setPrefs({ rain: 0.5 });
  ok(r.rain === 0.5, "setPrefs resolves to the settings in force");
}
// a patch that changes nothing writes nothing; a failed write does not block the next
{
  const w0 = writes;
  await Snd.setPrefs({ rain: 0.5 });
  ok(writes === w0, "a patch that changes nothing writes nothing");
  const set0 = game.settings.set;
  game.settings.set = async () => { throw new Error("refused"); };
  let threw = false;
  try { await Snd.setPrefs({ rain: 1.2 }); } catch { threw = true; }
  game.settings.set = set0;
  const after = await Snd.setPrefs({ wind: 0.9 });
  ok(threw && after.wind === 0.9, "a failed write rejects its caller and the next write still goes through");
}
// W2 (bughunt6): the switch clicked twice before the first write is back goes off and on again (a function patch, asked at its turn)
{
  const on0 = Snd.prefs().on;
  const a = Snd.soundApi.toggle(), b = Snd.soundApi.toggle();
  await Promise.all([a, b]);
  ok(Snd.prefs().on === on0, `W2 two quick toggles end where they began (${on0} -> ${Snd.prefs().on})`);
  await Snd.soundApi.toggle();
  ok(Snd.prefs().on === !on0, "W2 one toggle flips the switch");
  await Snd.soundApi.toggle(on0);
  ok(Snd.prefs().on === on0, "W2 toggle(value) sets that value");
}
// a player's write is refused
{
  game.user.isGM = false; const w0 = writes, warn0 = warned;
  const p = await Snd.setPrefs({ rain: 2 });
  game.user.isGM = true;
  ok(writes === w0 && warned === warn0 + 1 && p.rain !== 2, "a player's patch writes nothing (warned)");
}

console.log(fails ? `${fails}/${n} FAILED` : `all ${n} checks passed`);
process.exit(fails ? 1 : 0);
