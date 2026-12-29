// node dev/bar-toggles.test.mjs: TOGL - the VRAM meter's and the director bar's toggles in the map's group of the left menu
// (scripts/bar-toggles.mjs). With small Foundry stubs (settings in memory, hooks recorded):
//   1. the toggles are the bars' own client settings ("vramMeter": hidden by default, user 2026-12-29; "dirBarShown": shown by default);
//   2. the VRAM toggle keeps the mode it had ("warn" survives off/on), "auto" when there was none;
//   3. who gets which toggle: the GM both, a player the meter's only, the director's not when the director is killed;
//   4. a setting changed elsewhere (the settings window) moves the toggle; the meter's tooltip says when a player's meter shows;
//   5. the pin filter's toggle is "pinPanel" (TOGL-4: hidden by default), for everyone; the filter's own X moves it;
//   6. a browser still holding "shown" from the old default gets the legend hidden once (PINS-1), then keeps its own choice;
//   7. LETRZOOM: the GM's toggle of the lettering table's "zoomFollow" reads L.table, writes L.setTable, follows the hook
//      "moinenLettersTable"; none for a player, none on an engine without the key;
//   8. MAPLETR: the "Lettering settings" button for everyone opens the map lettering window on its Lettering tab.
const hooks = {};
const on = (n, f) => { (hooks[n] ??= []).push(f); return hooks[n].length; };
globalThis.Hooks = { on, once: on, off() {}, callAll: (n, ...a) => { for ( const f of hooks[n] ?? [] ) f(...a); } };
globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
globalThis.foundry ??= { utils: { escapeHTML: (s) => s } };
globalThis.CONFIG ??= { moinenMaps: {} };
const store = new Map(), defs = new Map();
globalThis.game = {
  user: { isGM: true },
  i18n: { lang: "en", localize: (k) => k, format: (k) => k },
  settings: {
    register: (m, k, d) => defs.set(k, d),
    get: (m, k) => { if ( !defs.has(k) ) throw new Error(`not registered ${k}`); return store.has(k) ? store.get(k) : structuredClone(defs.get(k).default); },
    set: async (m, k, v) => { store.set(k, v); defs.get(k)?.onChange?.(v); return v; }
  },
  combats: null, modules: { get: () => null }
};
globalThis.canvas = { ready: false };
let activated = null;
let renders = 0;
globalThis.ui = { controls: { controls: {}, control: null, rendered: true, activate: (o) => { activated = o; }, render: () => { renders++; } } };

let fails = 0;
const ok = (c, m) => { console.log(`${c ? "ok  " : "FAIL"} ${m}`); if ( !c ) fails++; };

const VU = await import("../scripts/vram-ui.mjs");
const B = await import("../scripts/director/bar.mjs");
await import("../scripts/bar-toggles.mjs");
const { GROUP } = await import("../scripts/workspace/registry.mjs");
B.registerBar();                                                // (director/index.mjs calls it in the module)
try { (await import("../scripts/filter.mjs")).registerFilterSettings(); } catch (e) { console.log("filter settings:", e.message); }
for ( const f of hooks.init ?? [] ) { try { f(); } catch { /* other modules' init needs more of Foundry */ } }

const build = () => {
  const controls = { [GROUP]: { name: GROUP, tools: {} } };
  for ( const f of hooks.getSceneControlButtons ?? [] ) { try { f(controls); } catch { /* tools.mjs needs the scene */ } }
  return controls[GROUP].tools;
};

// 1. defaults
ok(defs.get("vramMeter")?.scope === "client" && defs.get("dirBarShown")?.scope === "client" && defs.get("dirBarShown").default === true,
  "both toggles are client settings (this user, this browser); the director bar defaults to shown");
let t = build();
ok(t.mmVramBar?.toggle && defs.get("vramMeter").default === "off" && t.mmVramBar.active === false && t.mmDirBar?.toggle && t.mmDirBar.active === true, "GM, untouched: the meter hidden, the director bar on");
ok(t.mmVramBar.icon === "fa-solid fa-memory" && t.mmDirBar.icon === "fa-solid fa-clapperboard", "icons: the meter's memory chip, the bar's clapperboard");

// 2. the meter's mode survives the toggle
await game.settings.set("moinen-maps", "vramMeter", "warn");
await VU.setVramOn(false);
ok(game.settings.get("moinen-maps", "vramMeter") === "off" && VU.vramOn() === false, "off: vramMeter = off");
await VU.setVramOn(true);
ok(game.settings.get("moinen-maps", "vramMeter") === "warn", "on again: back to the mode it had (warn)");
store.delete("vramMeterState"); await game.settings.set("moinen-maps", "vramMeter", "off");
await VU.setVramOn(true);
ok(game.settings.get("moinen-maps", "vramMeter") === "auto", "on with nothing remembered: auto");

// 3. the director bar's toggle and who gets what
t = build();
t.mmDirBar.onChange(null, false);
ok(game.settings.get("moinen-maps", "dirBarShown") === false && B.barShown() === false, "the director toggle off: dirBarShown = false");
t.mmDirBar.onChange(null, true);
ok(B.barShown() === true, "and on again");
game.user.isGM = false;
t = build();
ok(t.mmVramBar && !t.mmDirBar, "a player: the meter's toggle, not the director's (the director bar is the GM's)");
ok(t.mmVramBar.title === "MOINENMAPS.Tool.vramBarLow", "a player's meter in auto: the tooltip says it shows when memory runs low");
game.user.isGM = true; CONFIG.moinenMaps.noDirector = true;
ok(!build().mmDirBar, "director killed (CONFIG.moinenMaps.noDirector): no director toggle");
CONFIG.moinenMaps.noDirector = false;

// 4. a change made elsewhere moves the toggle
t = build();
ui.controls.controls = { [GROUP]: { name: GROUP, tools: t } }; ui.controls.control = ui.controls.controls[GROUP];
activated = null;
await game.settings.set("moinen-maps", "vramMeter", "off");
ok(activated?.toggles?.mmVramBar === false, "the settings window sets the meter off: the toggle follows (activate toggles)");
ui.controls.control = null;
await game.settings.set("moinen-maps", "dirBarShown", false);
ok(t.mmDirBar.active === false, "the bar hidden while another group is open: the stored toggle follows");

// 5. the pin filter's toggle is the setting "pinPanel" (TOGL-4: hidden by default), for everyone; the filter's X moves it
ok(defs.get("pinPanel")?.scope === "client" && defs.get("pinPanel").default === false, "pinPanel: client setting, default hidden (TOGL-4)");
t = build();
ok(t.mmPinBar?.toggle && t.mmPinBar.active === false && t.mmPinBar.icon === "fa-solid fa-map-pin", "GM, fresh browser: the pin filter's toggle, off");
t.mmPinBar.onChange(null, true);
ok(game.settings.get("moinen-maps", "pinPanel") === true && build().mmPinBar.active === true, "the pin toggle on: pinPanel = true, the rebuilt menu shows it on");
t.mmPinBar.onChange(null, false);
ok(game.settings.get("moinen-maps", "pinPanel") === false, "the pin toggle off: pinPanel = false");
t.mmPinBar.onChange(null, true);
ok(game.settings.get("moinen-maps", "pinPanel") === true, "and on again");
t = build();                                                          // (the menu as drawn with the filter on)
ui.controls.controls = { [GROUP]: { name: GROUP, tools: t } }; ui.controls.control = ui.controls.controls[GROUP]; activated = null;
await game.settings.set("moinen-maps", "pinPanel", false);            // what the filter's X does
ok(activated?.toggles?.mmPinBar === false, "the filter closed with its X: the toggle follows");
game.user.isGM = false;
ok(!!build().mmPinBar, "a player gets the pin filter's toggle too");
// a player's meter set to "Always" in the settings window while the group is open: the tooltip loses "(when memory runs low)" at once
t = build(); ui.controls.controls = { [GROUP]: { name: GROUP, tools: t } }; ui.controls.control = ui.controls.controls[GROUP];
await game.settings.set("moinen-maps", "vramMeter", "auto"); t.mmVramBar.title = "MOINENMAPS.Tool.vramBarLow"; renders = 0;
await game.settings.set("moinen-maps", "vramMeter", "always");
ok(t.mmVramBar.title === "MOINENMAPS.Tool.vramBar" && renders === 1, "a player's meter set to Always: the open menu's tooltip follows (one render)");
game.user.isGM = true;

// 6. TOGL-4 / PINS-1: a browser still holding "shown" from the old default gets it hidden once; afterwards its own choice is kept
const F = await import("../scripts/filter.mjs");
store.set("pinPanel", true); store.delete("pinPanelHiddenOnce");      // a seat from before the change (any stored "shown")
F.hideLegendOnce();
ok(game.settings.get("moinen-maps", "pinPanel") === false && store.get("pinPanelHiddenOnce") === true, "old stored 'shown': hidden once, marked done");
await game.settings.set("moinen-maps", "pinPanel", true);              // the seat turns it on again
F.hideLegendOnce();
ok(game.settings.get("moinen-maps", "pinPanel") === true, "after that the seat's own 'shown' is kept (next load does not hide it again)");
store.delete("pinPanel"); store.delete("pinPanelHiddenOnce"); let sets = 0;
const realSet = game.settings.set; game.settings.set = async (m, k, v) => { if ( k === "pinPanel" ) sets++; return realSet(m, k, v); };
F.hideLegendOnce();
ok(game.settings.get("moinen-maps", "pinPanel") === false && sets === 0 && store.get("pinPanelHiddenOnce") === true, "fresh browser: hidden, nothing rewritten");
store.set("pinPanel", false); store.delete("pinPanelHiddenOnce");
F.hideLegendOnce();
ok(game.settings.get("moinen-maps", "pinPanel") === false && sets === 0, "old stored 'hidden': stays hidden, untouched");
game.settings.set = realSet;

// 7. LETRZOOM: the lettering table's zoomFollow, through the engine's public API only (the stub stands for LETR 1.9.40+)
{
  let table = { enabled: true, scale: 1, zoomFollow: false }, writes = [];
  const fakeL = {
    get table() { return { ...table }; },
    async setTable(v) { if ( !game.user.isGM ) return false; writes.push(v); table = { ...table, ...v }; Hooks.callAll("moinenLettersTable", { ...table }, {}); return true; }
  };
  ui.controls.controls = {}; ui.controls.control = null;
  ok(!build().mmLetrZoom, "before the engine is in: no lettering toggle");
  globalThis.MoinenLetters = { engine: () => Promise.resolve(fakeL) };
  ui.controls.controls = { [GROUP]: { name: GROUP, tools: {} } }; ui.controls.rendered = true;
  let resets = 0; const realRender = ui.controls.render; ui.controls.render = (o) => { if ( o?.reset ) resets++; renders++; };
  for ( const f of hooks.ready ?? [] ) { try { f(); } catch { /* other modules' ready needs more of Foundry */ } }
  await new Promise((r) => setTimeout(r, 0));
  ok(resets === 1, "the engine arrives after the first menu: the menu is rebuilt once (render reset)");
  t = build();
  ok(t.mmLetrZoom?.toggle && t.mmLetrZoom.active === false && t.mmLetrZoom.icon === "fa-solid fa-text-height" && t.mmLetrZoom.title === "MOINENMAPS.Tool.letrZoom",
    "GM: the lettering toggle, off like the table (default), text-height icon");
  t.mmLetrZoom.onChange(null, true); await new Promise((r) => setTimeout(r, 0));
  ok(writes.length === 1 && writes[0].zoomFollow === true && Object.keys(writes[0]).length === 1 && table.zoomFollow === true, "on: one L.setTable({ zoomFollow: true }), nothing else written");
  t.mmLetrZoom.onChange(null, true); await new Promise((r) => setTimeout(r, 0));
  ok(writes.length === 1, "on again while on: nothing written");
  t.mmLetrZoom.active = true;                                        // (Foundry flips the clicked toggle itself)
  ui.controls.controls = { [GROUP]: { name: GROUP, tools: t } }; ui.controls.control = ui.controls.controls[GROUP]; activated = null;
  await fakeL.setTable({ zoomFollow: false });                       // what the lettering settings window does
  ok(activated?.toggles?.mmLetrZoom === false, "the table changed in the lettering window: the toggle follows");
  ui.controls.control = null;
  await fakeL.setTable({ zoomFollow: true });
  ok(t.mmLetrZoom.active === true, "changed while another group is open: the stored toggle follows");
  game.user.isGM = false;
  ok(!build().mmLetrZoom, "a player: no lettering toggle (the table is the GM's)");
  game.user.isGM = true;
  table = { enabled: true, scale: 1 };
  ok(!build().mmLetrZoom, "an engine without zoomFollow (older than 1.9.40): no toggle");
  ui.controls.render = realRender; delete globalThis.MoinenLetters;
}

// 8. MAPLETR: a button (no toggle) for everyone that opens the map's lettering window on its Lettering tab (through api.sfx.open)
{
  const opened = [];
  const realGet = game.modules.get;
  game.modules.get = (id) => (id === "moinen-maps" ? { api: { sfx: { open: (o) => { opened.push(o); return {}; } } } } : null);
  for ( const gm of [true, false] ) {
    game.user.isGM = gm;
    const b = build().mmLetters;
    ok(b?.button === true && !b.toggle && b.icon === "fa-solid fa-burst" && b.title === "MOINENMAPS.Tool.letters" && b.order === 903, `${gm ? "GM" : "player"}: the lettering settings button`);
    b.onChange(); ok(opened.at(-1)?.tab === "letters", `${gm ? "GM" : "player"}: it opens the window on the Lettering tab`);
  }
  game.user.isGM = true;
  game.modules.get = () => null;
  let threw = false; try { build().mmLetters.onChange(); } catch { threw = true; }
  ok(!threw, "without the module's api (not ready yet): the button does nothing, throws nothing");
  game.modules.get = realGet;
}

console.log(fails ? `${fails} failed` : "bar-toggles: all ok");
process.exit(fails ? 1 : 0);
