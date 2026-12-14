// The zones' visibility switch (scene "show": always / combat / off) through the real model.mjs and zones.mjs with a stand-in Foundry:
// what is stored, what an old scene reads as, who sees the zones in and out of a fight, and that a fight switches them live.
//   node dev/zones-visibility.test.mjs
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imp = (f) => import(pathToFileURL(path.join(root, f)).href);
const MOD = "moinen-maps";

let failed = 0;
const check = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if ( !ok ) failed++; };

const stub = () => new Proxy(class Stub { constructor() { return new Proxy(this, { get: (t, k) => (k in t ? t[k] : typeof k === "symbol" ? undefined : stub()) }); } },
  { get: (t, k) => (k in t ? t[k] : typeof k === "symbol" ? undefined : k === "prototype" ? t.prototype : stub()), apply: () => stub() });
const hooks = new Map(), settings = new Map();
globalThis.Hooks = {
  on(n, fn) { if ( !hooks.has(n) ) hooks.set(n, []); hooks.get(n).push(fn); return fn; },
  once(n, fn) { return this.on(n, fn); }, off() {},
  callAll(n, ...a) { for ( const fn of [...(hooks.get(n) ?? [])] ) fn(...a); return true; },
  call(n, ...a) { this.callAll(n, ...a); return true; }
};
globalThis.PIXI = stub(); globalThis.foundry = stub(); globalThis.CONFIG = {}; globalThis.window = globalThis;
globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
globalThis.document = { addEventListener() {}, visibilityState: "visible", body: { append() {} }, createElement: () => stub() };
globalThis.requestAnimationFrame = () => 0; globalThis.cancelAnimationFrame = () => {};
globalThis.ui = { notifications: { info() {}, warn() {} } };
const combats = [];
globalThis.game = {
  user: { isGM: true, id: "gm" }, users: { activeGM: { id: "gm" } }, combats,
  i18n: { lang: "en", localize: (k) => k, format: (k) => k, has: () => false },
  settings: { register: (m, k, o) => settings.set(k, o.default), get: (m, k) => settings.get(k) },
  scenes: { get: () => null }, modules: { get: () => ({}) }
};

const Model = await imp("scripts/zones/model.mjs");
const sceneOf = (flag) => ({ id: "s1", flags: { [MOD]: flag ? { zones: flag } : {} }, update: async () => {} });
const flag = (extra = {}) => ({ v: 1, s: [[1, [500, -20, 500, 420]]], next: 2, snap: 0.25, smooth: 0, look: { who: "all" }, ...extra });
const load = (f) => Model.load(sceneOf(f));

/* ---- what is stored */
check(load(flag()).show === "combat" && load(null).show === "combat", "no switch stored (old and new scenes): in combat");
check(!("show" in Model.encode(load(flag()))), "the default is not written: an old scene encodes without the field");
check(Model.encode(load(flag({ show: "always" }))).show === "always" && load(flag({ show: "off" })).show === "off", "always and off are stored and read back");
check(load(flag({ show: "sometimes" })).show === "combat", "an unknown value reads as the default");
const none = load(flag({ look: { who: "none" } }));
check(none.show === "off" && none.look.who === "all", "an old scene with who = nobody reads as off, audience everyone");
check(load(flag({ look: { who: "none" }, show: "always" })).show === "always", "a stored switch wins over the old who");
const S = load(flag({ show: "off" })), base = Model.encode(S);
S.show = "combat";
const upd = Model.saveUpdate(S, sceneOf(flag({ show: "off" })), base);
check(Object.keys(upd).some((k) => k.endsWith("zones.show") || k.endsWith("zones.-=show")), "going back to the default deletes the stored field");

/* ---- who sees them, live */
// (the drawing itself is not looked at: a render is only counted)
const { ZoneDisplay } = await imp("scripts/zones/display.mjs");
let drawn = 0;
ZoneDisplay.prototype.render = function() { drawn++; };
ZoneDisplay.prototype.prebuildIcons = () => true;
const Zones = await imp("scripts/zones/zones.mjs");
function open(f) {
  const any = new (stub())(), scene = sceneOf(f);
  globalThis.canvas = new Proxy({
    scene, ready: true, dimensions: { size: 100, width: 1000, height: 400, sceneRect: { x: 0, y: 0, width: 1000, height: 400 } }, grid: { size: 100 },
    app: { view: { addEventListener() {}, removeEventListener() {} }, ticker: { add() {}, remove() {} }, renderer: any },
    tokens: { controlled: [], placeables: [] }, stage: { scale: { x: 1 } }
  }, { get: (t, k) => (k in t ? t[k] : any) });
  Hooks.callAll("canvasReady");
}
Zones.registerZones();
Hooks.callAll("init");
const seen = () => { const out = {}; for ( const isGM of [true, false] ) { game.user.isGM = isGM; out[isGM ? "gm" : "player"] = Zones.visibleToMe(); } game.user.isGM = true; return `${+out.gm}${+out.player}`; };
const fight = (scene = { id: "s1" }, started = true) => combats.splice(0, combats.length, { scene, started });
const calm = () => combats.splice(0);

open(flag());
check(Zones.zones()?.zones.length === 2, "the scene has its two zones");
check(seen() === "00", "default, no fight: nobody sees them (the GM too)");
fight({ id: "s1" }, false); check(seen() === "00", "a combat that has not started does not count");
fight(); check(seen() === "11", "a started fight on this scene: GM and player see them");
fight({ id: "other" }); check(seen() === "00", "a fight on another scene does not count");
fight(null); check(seen() === "11", "a fight tied to no scene counts");
calm(); check(seen() === "00", "the fight is over: hidden again");
open(flag({ show: "always" })); check(seen() === "11", "always: seen without a fight");
open(flag({ show: "off" })); fight(); check(seen() === "00", "off: hidden in a fight too");
Zones.present({ show: true }); check(seen() === "00", "off: a combat module's present({ show }) does not override it");
Zones.present(null);
open(flag()); calm();
Zones.present({ show: true }); check(seen() === "11", "in combat: a combat module's present({ show }) shows them");
Zones.present(null);
open(flag({ look: { who: "gm" }, show: "always" })); check(seen() === "10", "audience only the GM still holds");

open(flag({ show: "off" }));
Zones.setInSection(true);
check(seen() === "10", "the zones section open: the GM sees what they edit, the player does not");
check(Zones.controlsForMe() && !Zones.shownToPlayers(), "off: the players are not shown anything");
Zones.setInSection(false);
open(flag()); calm();
check(!Zones.visibleToMe() && Zones.controlsForMe(), "waiting for a fight, the token HUD's altitude control stays");
fight(); check(Zones.shownToPlayers(), "in a fight the players see them");
calm();

/* ---- the switch and undo */
open(flag()); Zones.setParams({ show: "always" });
check(Zones.state().show === "always" && seen() === "11", "setParams sets the switch");
Zones.addStroke([0, 200, 1000, 200]); Zones.setParams({ show: "off" }); Zones.undoEdit();
check(Zones.state().show === "off", "undoing a line leaves the switch as it is");
Zones.setParams({ show: "bogus" }); check(Zones.state().show === "off", "an unknown value is ignored");
open(flag()); calm(); Hooks.callAll("deleteCombat");
for ( const isGM of [true, false] ) {
  game.user.isGM = isGM;
  const n = drawn;
  fight(); Hooks.callAll("updateCombat", combats[0], { round: 1 });
  const on = drawn > n, m = drawn;
  Hooks.callAll("updateCombat", combats[0], { turn: 1 });
  const same = drawn === m;
  calm(); Hooks.callAll("deleteCombat");
  fight(); Hooks.callAll("createCombat", combats[0]);
  check(on && same && drawn > m, `${isGM ? "GM" : "player"}: a fight starting draws the zones at once, a turn inside it draws nothing again`);
  calm(); Hooks.callAll("deleteCombat");
}
game.user.isGM = true;

console.log(failed ? `${failed} failed` : "all zones visibility checks passed");
process.exit(failed ? 1 : 0);
