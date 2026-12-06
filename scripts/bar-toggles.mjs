import { MODULE_ID } from "./config.mjs";
import { GROUP } from "./workspace/registry.mjs";
import { vramOn, vramOnMode, setVramOn } from "./vram-ui.mjs";
import { barShown, setBarShown } from "./director/bar.mjs";

/**
 * TOGL: three on/off toggles in the map's group of Foundry's left menu (the scene controls, tools.mjs) - the VRAM meter (#mm-vram,
 * vram-ui.mjs), the director's bar (#mm-dir-bar, director/bar.mjs) and the floating pin filter (#mm-filter, filter-panel.mjs). Each
 * toggle IS its panel's own client setting (this user, this browser, kept across reloads) - "vramMeter" (any mode but "off"),
 * "dirBarShown", "pinPanel" (hidden by default since TOGL-4, filter.mjs) - so the settings window, the panel's own switches (the filter's X, the Pins dock's "floating" box) and the
 * toggle never disagree. Each goes to its panel's own audience: the meter's and the filter's to everyone (players see the meter in
 * "auto" while memory runs low, and the filter wherever pins are on), the director bar's to the GM, and only while the director exists
 * (CONFIG.moinenMaps.noDirector unset). A panel switched off leaves no box on the page (the meter and the filter are taken out; the
 * director bar stays with display: none, so the combat dock's size observer sees it come back), so what keeps clear of it (the turn
 * camera, the folded Orbit button, the party column, the combat dock) stops giving it room.
 *
 * LETRZOOM: a fourth toggle, the GM's only: the lettering table's switch "zoomFollow" (LETR 1.9.40: map words keep their scene size,
 * small from far away). It IS the table's value (world, written by a GM): read with the engine's public L.table, written with
 * L.setTable, followed through the engine's hook "moinenLettersTable" (fires on every seat after any change, also from the lettering
 * settings window), so the toggle and that window never disagree. A player gets no toggle (the table is the GM's); an engine without
 * the key (older than 1.9.40) or without L.setTable gives none either.
 *
 * MAPLETR (owner, 2026-12-06: «dodaj wszystkie ustawienia napisów które dotyczą moinen maps jako nową zakładkę/button w moinen maps»):
 * a button (not a toggle), for everyone: it opens the map's lettering window (sfx-table-ui.mjs, api.sfx.open) on its "Lettering" tab -
 * every lettering setting that changes the map's words: the engine's table settings (sfx-letr.mjs) beside the map's own (tab "Map").
 * The GM edits and saves for the table; a player reads, as in the engine's own window.
 */

const VRAM = "mmVramBar", DIR = "mmDirBar", PINS = "mmPinBar", ZOOM = "mmLetrZoom", LETTERS = "mmLetters";
/* MAPLETR: the map's lettering window through the module's api (no import of the window here: it needs Foundry's ApplicationV2) */
const openLetters = () => { try { return game.modules.get(MODULE_ID)?.api?.sfx?.open?.({ tab: "letters" }) ?? null; } catch { return null; } };
/** The meter's tooltip says when it shows: in "warn", and a player's "auto", only while memory runs low. */
function vramTitle() {
  const m = vramOnMode();
  return m === "warn" || (m === "auto" && !game.user.isGM) ? "MOINENMAPS.Tool.vramBarLow" : "MOINENMAPS.Tool.vramBar";
}
const pinsOn = () => { try { return !!game.settings.get(MODULE_ID, "pinPanel"); } catch { return false; } };
function setPinsOn(on) { if ( !!on === pinsOn() ) return null; try { return game.settings.set(MODULE_ID, "pinPanel", !!on); } catch { return null; } }

/* the lettering engine, once this page has it (MoinenLetters.engine() resolves after setup; read synchronously while the menu builds) */
let LE = null;
const zoomKnown = () => typeof LE?.setTable === "function" && LE.table && "zoomFollow" in LE.table;
const zoomOn = () => !!LE?.table?.zoomFollow;
function setZoomOn(on) {
  if ( !zoomKnown() || !!on === zoomOn() ) return null;
  return Promise.resolve(LE.setTable({ zoomFollow: !!on })).then((done) => { if ( done === false ) follow(ZOOM, zoomOn()); return done; })
    .catch((e) => { console.warn("moinen-maps | lettering zoom toggle", e); follow(ZOOM, zoomOn()); });
}

function addToggles(controls) {
  const g = controls[GROUP]; if ( !g ) return;
  g.tools ??= {};
  g.tools[PINS] = { name: PINS, order: 899, toggle: true, active: pinsOn(), icon: "fa-solid fa-map-pin", title: "MOINENMAPS.Tool.pinBar",
    onChange: (_ev, on) => { setPinsOn(on); } };
  g.tools[VRAM] = { name: VRAM, order: 900, toggle: true, active: vramOn(), icon: "fa-solid fa-memory", title: vramTitle(),
    onChange: (_ev, on) => { setVramOn(on); } };
  if ( game.user.isGM && !globalThis.CONFIG?.moinenMaps?.noDirector ) {
    g.tools[DIR] = { name: DIR, order: 901, toggle: true, active: barShown(), icon: "fa-solid fa-clapperboard",
      title: "MOINENMAPS.Tool.dirBar", onChange: (_ev, on) => { setBarShown(on); } };
  }
  if ( game.user.isGM && zoomKnown() ) {
    g.tools[ZOOM] = { name: ZOOM, order: 902, toggle: true, active: zoomOn(), icon: "fa-solid fa-text-height",
      title: "MOINENMAPS.Tool.letrZoom", onChange: (_ev, on) => { setZoomOn(on); } };
  }
  g.tools[LETTERS] = { name: LETTERS, order: 903, button: true, icon: "fa-solid fa-burst", title: "MOINENMAPS.Tool.letters", onChange: () => { openLetters(); } };
}

/** A setting changed elsewhere (the settings window, the panel's own switch, a macro): the toggle follows without a click. */
function follow(name, on) {
  const t = ui.controls?.controls?.[GROUP]?.tools?.[name];
  if ( !t || t.active === on ) return;
  if ( ui.controls.control?.name === GROUP && ui.controls.rendered ) ui.controls.activate({ toggles: { [name]: on } });
  else t.active = on;
}

// (after init: tools.mjs builds the group in a handler main.mjs adds while the modules load; these tools go into it afterwards)
Hooks.once("init", () => Hooks.on("getSceneControlButtons", addToggles));
Hooks.on("moinenMapsVram", () => {
  const t = ui.controls?.controls?.[GROUP]?.tools?.[VRAM];
  follow(VRAM, vramOn());
  // the mode changed between "Always" and "Only when memory runs low" (the settings window): the open menu shows the new tooltip
  const title = vramTitle();
  if ( t && t.title !== title ) { t.title = title; if ( ui.controls.control?.name === GROUP && ui.controls.rendered ) ui.controls.render(); }
});
Hooks.on("moinenMapsBarToggle", (which, on) => { if ( which === "dirBar" ) follow(DIR, on); });
Hooks.on("moinenMapsPanel", () => follow(PINS, pinsOn()));
// LETRZOOM: the table changed (the lettering window, a macro, another GM): the toggle follows
Hooks.on("moinenLettersTable", (table) => follow(ZOOM, !!table?.zoomFollow));
// the engine arrives after the first menu was built: take it, and rebuild the menu once if the GM's toggle was missing from it
Hooks.once("ready", () => {
  const reg = globalThis.MoinenLetters;
  if ( typeof reg?.engine !== "function" ) return;
  Promise.resolve(reg.engine()).then((L) => {
    LE = L ?? null;
    if ( !game.user.isGM || !zoomKnown() || !ui.controls?.controls?.[GROUP] ) return;
    if ( !ui.controls.controls[GROUP].tools?.[ZOOM] && ui.controls.rendered ) ui.controls.render({ reset: true });
  }).catch(() => {});
});
