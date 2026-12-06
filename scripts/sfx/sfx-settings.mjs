import { MODULE_ID } from "../config.mjs";
import { letters } from "../letters/index.mjs";
import * as SZ from "./sfx-size.mjs";
import * as PF from "./sfx-prefs.mjs";
import * as UI from "./sfx-table-ui.mjs";
import * as T from "./sfx-table.mjs";
import * as RX from "./sfx-react.mjs";
import { L, refresh, sizeChanged, impactChanged } from "./sfx.mjs";

/*
 * Split from sfx.mjs (cleanup C7, MM-24): the lettering's settings (registration, reads), the guard of the table's world values, their
 * migration and the size pair bridge with Token Reactions (the S6 seam: onPairWritten). sfx.mjs re-exports its public names and wires
 * its hooks.
 */

/* ---------------------------------------------------------------- settings */

const get = (k, d) => { try { return game.settings.get(MODULE_ID, k); } catch { return d; } };
// (GMALLMAPS: every value is the TABLE's - world settings the GM writes; no seat override any more)
export const mode = () => PF.clean("sfxLetters", get("sfxLetters", "all"));
// (every seat must see the same word for the same moment: the WORLD's word set alone. MAPWIN: a set no GM's seat has named yet ("auto")
// is the shared one on every seat, never this seat's interface language - sfx-prefs wordsOf; fixWords names it)
const lang = () => PF.wordsOf(get("sfxWordsWorld", "auto"));
// SFXSIZE: the size step of a group's lettering (sfx-size.mjs; world settings, the GM's for the table: every seat letters the same)
// (MAPSWITCH: 0 also while the group's switch is off - sfx-size stepWith; the switch is a world setting like the size)
export const stepFor = (g) => SZ.stepWith(get(SZ.ON_SETTING[g], true), get(SZ.SIZE_SETTING[g], SZ.SIZE_DEFAULT), g);
// SIZE025: the draw factor of a group's words on top of its layout step (1; 0.25 / 0.5 at the small sizes: laid out as today's, drawn smaller)
export const drawFor = (g) => SZ.drawWith(get(SZ.ON_SETTING[g], true), get(SZ.SIZE_SETTING[g], SZ.SIZE_DEFAULT), g);
// IMPACTSW: the impact frames of map blasts, the table's switch apart from the words (world sfxImpact, on by default)
export const impactOn = () => PF.clean("sfxImpact", get("sfxImpact", true));
/** IMPACTSW: the one write path of the switch (the Destruction tab, the macro api): only a GM, only when it differs */
export async function setImpact(on) {
  if ( !game.user?.isGM || !!on === impactOn() ) return false;
  await game.settings.set(MODULE_ID, "sfxImpact", !!on);
  return true;
}
const grpOf = T.grpOf;

function registerSettings() {
  const T = (k) => `MOINENMAPS.Sfx.${k}`;
  // GMALLMAPS: every option of the map's lettering is the TABLE's: world scope, the GM's (restricted; a player's write is cancelled on
  // his seat: guardWrite), live on every seat (onChange; a reset deletes the document: deleteSetting), shown in ONE window for everyone
  // (sfx-table-ui.mjs, menu below; config: false keeps them out of Foundry's list, where a player would not see them at all)
  const live = (fn) => () => { fn?.(); UI.follow(); };
  game.settings.register(MODULE_ID, "sfxLetters", { name: T("set"), hint: T("setHint"), scope: "world", config: false, restricted: true, type: String, default: "all",
    choices: { all: T("all"), big: T("big"), off: T("off") }, onChange: live(() => refresh()) });
  // SFXSIZE: the lettering's size per group, chosen by the GM for the table (0 none, 1 = 0.7, 2 today's size, 3 = 1.4; SIZE025 also the
  // codes 0.25 and 0.5 - sfx-size SIZE_CODES; `range` only describes it, Foundry does not check it for a setting kept out of its list); live
  for ( const g of SZ.SIZE_GROUPS ) game.settings.register(MODULE_ID, SZ.SIZE_SETTING[g], { name: T(`size.${g}`), hint: T(`size.${g}Hint`), scope: "world", config: false,
    restricted: true, type: Number, default: SZ.SIZE_DEFAULT, range: { min: 0, max: 3, step: 0.25 }, onChange: live(() => sizeChanged(g)) });
  // MAPSWITCH: the on / off switch per group, shown with the size in the group's own tab (sfx-tabs.mjs) and in the table window; live
  for ( const g of SZ.SIZE_GROUPS ) game.settings.register(MODULE_ID, SZ.ON_SETTING[g], { name: T(`on.${g}`), hint: T(`on.${g}Hint`), scope: "world", config: false,
    restricted: true, type: Boolean, default: true, onChange: live(() => sizeChanged(g)) });
  // IMPACTSW (owner, 2026-12-06: «osobny włącznik impact frames dla zniszczeń bo teraz wchodzą razem z napisami»): the impact frames
  // of map blasts on / off apart from the words, the table's; live (off: the frames up or asked stop, the next blast's word flashes itself)
  game.settings.register(MODULE_ID, "sfxImpact", { name: T("impact"), hint: T("impactHint"), scope: "world", config: false, restricted: true, type: Boolean, default: true,
    onChange: live(() => impactChanged()) });
  // (the lettering engine's world layers, LETR contract v3; the next word takes the new layer)
  game.settings.register(MODULE_ID, "sfxLayer", { name: T("layer"), hint: T("layerHint"), scope: "world", config: false, restricted: true, type: String, default: "overlay",
    choices: Object.fromEntries(LAYER_IDS.map((k) => [k, T(`layers.${k}`)])), onChange: live() });
  game.settings.register(MODULE_ID, "sfxWordsWorld", { name: T("wordsWorld"), hint: T("wordsWorldHint"), scope: "world", config: false, restricted: true, type: String, default: "auto",
    choices: { auto: T("wordsAuto"), en: T("wordsEn"), pl: T("wordsPl") }, onChange: live(() => fixWords()) });
  game.settings.register(MODULE_ID, PF.MIGRATED_KEY, { scope: "world", config: false, type: Number, default: 0 });
  game.settings.registerMenu(MODULE_ID, "sfxTable", { name: T("table.menu"), label: T("table.open"), hint: T("table.menuHint"), icon: "fa-solid fa-burst",
    type: UI.TableMenu, restricted: false });
}

/** The engine's world layers (LETR contract v3), bottom to top (sfx-prefs.mjs). */
export const LAYER_IDS = PF.LAYER_IDS;
const layerOpts = () => { const k = get("sfxLayer", "overlay"); return { layer: LAYER_IDS.includes(k) ? k : "overlay" }; };

/* GMALLMAPS: the table's lettering options. A player's own write of one is cancelled on his seat with a notice (the server would refuse
   it anyway, with an error); a reset (the GM's "Defaults") deletes the documents, which fires no onChange: follow it here. */
function guardWrite(doc, change) {
  const key = String(doc?.key ?? change?.key ?? "");
  if ( !key.startsWith(`${MODULE_ID}.`) ) return true;
  if ( PF.mayWrite(key.slice(MODULE_ID.length + 1), game.user?.isGM) ) return true;
  ui.notifications?.warn(game.i18n.localize("MOINENMAPS.Sfx.table.refused"));
  return false;
}
function onDeleted(doc) {
  const key = String(doc?.key ?? "");
  if ( !key.startsWith(`${MODULE_ID}.`) || !PF.TABLE_KEYS.includes(key.slice(MODULE_ID.length + 1)) ) return;
  for ( const g of SZ.SIZE_GROUPS ) if ( key.endsWith(`.${SZ.SIZE_SETTING[g]}`) || key.endsWith(`.${SZ.ON_SETTING[g]}`) ) { sizeChanged(g); UI.follow(); return; }
  if ( key.endsWith(".sfxImpact") ) { impactChanged(); UI.follow(); return; }
  refresh(); UI.follow(); fixWords();
}
/* MAPWIN: the table's word set is NAMED ("en" / "pl") by the active GM's seat, from its interface language, whenever the world holds
   none: at ready (a new world), and at once when the value turns "auto" again (a deleted document, a macro, an older window's
   "Defaults"). Until then every seat letters the shared set (sfx-prefs wordsOf), so seats in two languages never letter two words. */
let fixing = false;
async function fixWords() {
  if ( fixing || !game.user?.isActiveGM || PF.WORD_SETS.includes(get("sfxWordsWorld", "auto")) ) return false;
  fixing = true;
  try { await game.settings.set(MODULE_ID, "sfxWordsWorld", PF.wordsFor(game.i18n?.lang)); return true; }
  catch { return false; }
  finally { fixing = false; }
}
/* the migration (sfx-prefs migrationPlan), on the first GM seat after the update; a player is told once if his old values differed */
const worldDoc = (k) => { try { return game.settings.storage?.get("world")?.getSetting?.(`${MODULE_ID}.${k}`, null) ?? null; } catch { return null; } };
const localOld = (k) => { try { return PF.parseLocal(globalThis.localStorage?.getItem(`${MODULE_ID}.${k}`)); } catch { return undefined; } };
async function migrate() {
  if ( !game.user?.isGM ) return null;
  const plan = PF.migrationPlan({ world: (k) => { const d = worldDoc(k); return d ? PF.docValue(d) : undefined; }, local: localOld, done: get(PF.MIGRATED_KEY, 0) });
  if ( !plan.run ) return plan;
  for ( const [k, v] of Object.entries(plan.writes) ) await game.settings.set(MODULE_ID, k, v);
  await game.settings.set(MODULE_ID, PF.MIGRATED_KEY, PF.MIGRATION);
  const keys = Object.keys(plan.writes);
  if ( keys.length ) {
    console.info(`${MODULE_ID} | sfx: the map lettering options are the table's now; taken over: ${keys.map((k) => `${k} = ${plan.writes[k]} (${plan.from[k]})`).join(", ")}`);
    ui.notifications?.info(game.i18n.localize("MOINENMAPS.Sfx.table.migrated"));
  }
  return plan;
}
function noticeOnce() {
  try {
    if ( game.user?.isGM ) return;
    const ls = globalThis.localStorage; if ( !ls || ls.getItem(PF.NOTICE_LS) !== null ) return;
    ls.setItem(PF.NOTICE_LS, String(Date.now()));
    if ( PF.playerDiffers(localOld, tableNow()) ) ui.notifications?.info(game.i18n.localize("MOINENMAPS.Sfx.table.moved"));
  } catch {}
}
/** the lettering engine's own table window (its look and motion, shared by every module that letters), or null without one */
async function engineMenu() {
  try { const e = L ?? await letters(); if ( typeof e?.openSettings === "function" ) { await e.openSettings(); return true; } } catch {}
  return false;
}
/** a file of the engine copy the page RUNS (the registry's copy of the same VERSION and module, L.build), or null - never this module's own
    copy by a static import (another module's newer copy may be the one running): MAPSFXSEAT size.mjs, MAPLETR prefs.mjs */
export async function servingModule(e, file) {
  try {
    const all = globalThis.MoinenLetters?.copies ?? [], m = e?.build?.module;
    const c = all.find((q) => q.version === e.version && (!m || String(q.base).includes(`/${m}/`))) ?? all.find((q) => q.version === e.version);
    if ( !c?.base ) return null;
    return await import(new URL(file, c.base).href);
  } catch { return null; }
}
/** MAPLETR: the engine and the running copy's table description (prefs.mjs: TABLE, cleanTableValue) for the map window's Lettering
    tab, or null (no engine, an engine older than the table: no L.setTable) */
async function letrTable() {
  try {
    const e = L ?? await letters();
    if ( typeof e?.setTable !== "function" || !e.table ) return null;
    const P = await servingModule(e, "./prefs.mjs");
    return P?.TABLE && typeof P.cleanTableValue === "function" ? { L: e, P } : null;
  } catch { return null; }
}
/* MAPSWITCH: a group's switch and size as the world holds them, and the one write path of the tabs' controls (sfx-tabs.mjs) and the
   macro api: only a GM, only what differs (sfx-size pairWrites). */
const pairOf = (g) => ({ on: get(SZ.ON_SETTING[g], true), size: get(SZ.SIZE_SETTING[g], SZ.SIZE_DEFAULT) });
export const groupShown = (g) => SZ.shownPair(pairOf(g).on, pairOf(g).size, g);
export async function setGroup(g, want) {
  if ( !game.user?.isGM || !SZ.SIZE_GROUPS.includes(g) ) return false;
  const w = SZ.pairWrites(pairOf(g), want ?? {}, g);
  // (the size first: a group switched on shows at its new size from its first word)
  if ( w.size !== undefined ) await game.settings.set(MODULE_ID, SZ.SIZE_SETTING[g], w.size);
  if ( w.on !== undefined ) await game.settings.set(MODULE_ID, SZ.ON_SETTING[g], w.on);
  return true;
}
/* MAPSWITCH: the words of token reactions (sfx-react.mjs: another module's two table values) follow the tokens group and the group
   follows them. Only the GM seat whose own write changed one of the two pairs makes the other equal (the hooks name the writer), and
   nothing is read back while it writes (`bridging`), so one change is one pass. */
const reactHas = () => { try { return !!game.modules.get(RX.REACT.module)?.active && game.settings.settings.has(`${RX.REACT.module}.${RX.REACT.on}`) && game.settings.settings.has(`${RX.REACT.module}.${RX.REACT.size}`); } catch { return false; } };
const reactNow = () => ({ on: game.settings.get(RX.REACT.module, RX.REACT.on), size: game.settings.get(RX.REACT.module, RX.REACT.size) });
export const reactLinked = () => reactHas();
let bridging = null, bridgeNext = null;      // the direction being written ("out" | "in"); a change of the other pair meanwhile
async function bridge(dir) {
  if ( !game.user?.isGM || !reactHas() ) return false;
  if ( bridging ) { bridgeNext = dir; return false; }
  bridging = dir;
  try {
    if ( dir === "out" ) {
      const w = RX.toReact(pairOf("tokens"), reactNow());
      if ( w.size !== undefined ) await game.settings.set(RX.REACT.module, RX.REACT.size, w.size);
      if ( w.on !== undefined ) await game.settings.set(RX.REACT.module, RX.REACT.on, w.on);
    } else {
      const w = RX.fromReact(reactNow(), pairOf("tokens"));
      if ( w.size !== undefined ) await game.settings.set(MODULE_ID, SZ.SIZE_SETTING.tokens, w.size);
      if ( w.on !== undefined ) await game.settings.set(MODULE_ID, SZ.ON_SETTING.tokens, w.on);
    }
  } catch ( err ) { console.warn(`${MODULE_ID} | sfx: token reactions' lettering did not follow`, err); }
  finally { bridging = null; }
  // (the pair this pass read changed again while it wrote - the GM's second control, a quick second click: one more pass)
  if ( bridgeNext ) { const d = bridgeNext; bridgeNext = null; return bridge(d); }
  return true;
}
/** a world setting written (created, updated, deleted): the writer's own GM seat makes the other pair equal. The pair a pass is
    writing reports its own writes here too: not a change to follow (following it mid-pass would take a half-written pair back). */
function onPairWritten(doc, userId) {
  if ( userId !== game.user?.id ) return;
  const key = String(doc?.key ?? "");
  if ( key === `${MODULE_ID}.${SZ.ON_SETTING.tokens}` || key === `${MODULE_ID}.${SZ.SIZE_SETTING.tokens}` ) { if ( bridging !== "in" ) bridge("out"); }
  else if ( key === `${RX.REACT.module}.${RX.REACT.on}` || key === `${RX.REACT.module}.${RX.REACT.size}` ) { if ( bridging !== "out" ) bridge("in"); }
}
/** the table's lettering as this seat applies it (sfx-prefs tableOf over the world values) */
export const tableNow = () => PF.tableOf((k) => get(k, PF.TABLE[k]?.def));

// (for sfx.mjs and its other parts)
export { get, lang, grpOf, registerSettings, layerOpts, guardWrite, onDeleted, fixWords, migrate, noticeOnce, engineMenu, letrTable, bridge, onPairWritten };
