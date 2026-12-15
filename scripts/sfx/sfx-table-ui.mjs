/* GMALLMAPS: the window of the map lettering's table options ("Comic sound effects on the map"). One place for every option of what the
   table sees of the map's sound words (sfx-prefs.mjs TABLE): which sounds, the words, the layer, the size per group. The GM edits and saves
   them for everyone (world settings; every seat follows at once); a player opens the same window and reads the GM's choices. The look
   and motion of the lettering itself (shared by every module that letters) is the engine's own table window: one button opens it, nothing
   of it is repeated here. Under the table's rows, what only this screen decides: its performance mode and its reduced motion.
   MAPWIN (ADVM 11): the window says what the table holds and what is only in the form. A status line over the buttons names the unsaved
   rows ("Not saved: 2 changes. The table still sees the old values."), each changed row shows the table's value next to the edited one,
   "Save for the table" works only while something differs, "Discard" puts the table's values back, "Defaults" fills the form and is off
   when the form already holds them. The word set has two choices (English / Polish); "Defaults" names it from the GM's language.
   Opened from the module's settings (menu "sfxTable") and api.sfx.open(). Same visual family as the engine's window (its tokens).
   MAPLETR (owner, 2026-12-06): two tabs. "Map" = the rows above; "Lettering" = the lettering engine's table settings that change the
   map's words (sfx-letr.mjs: which and why), read from L.table, written with L.setTable on the same Save (only the keys the GM changed),
   followed live through the engine's hook "moinenLettersTable". Also opened from the map's left menu (bar-toggles.mjs, everyone; a
   player reads). The status line, the changed rows and "Defaults" / "Discard" cover both tabs.
   IMPACTSW (owner, 2026-12-06): a third fieldset on the Map tab, "Impact frames": the blasts' frames on / off apart from the words
   (sfxImpact; the same switch as the Destruction tab's panel, sfx-tabs.mjs). */
import { MODULE_ID } from "../config.mjs";
import * as PF from "./sfx-prefs.mjs";
import * as LR from "./sfx-letr.mjs";
import { SIZE_GROUPS, SIZE_SETTING, ON_SETTING, choicesOf as sizeChoices, posOf, codeAt, shareOf } from "./sfx-size.mjs";
import { esc } from "../util/html.mjs";
import { T as T0 } from "../util/i18n.mjs";

const { ApplicationV2 } = foundry.applications.api;
const T = (k) => T0(`Sfx.${k}`);
const get = (k) => { try { return PF.clean(k, game.settings.get(MODULE_ID, k)); } catch { return PF.TABLE[k]?.def; } };
const isGM = () => !!game.user?.isGM;
const GROUPS = [["letters", ["sfxLetters", "sfxWordsWorld", "sfxLayer"]], ["size", SIZE_GROUPS.map((g) => SIZE_SETTING[g])], ["impact", ["sfxImpact"]]];
/** IMPACTSW: a plain on / off row (a table key with no size beside it) */
const BOOL = (k) => !!PF.TABLE[k]?.bool && !SIZE_OF_ON(k);
const SIZE_OF = Object.fromEntries(SIZE_GROUPS.map((g) => [SIZE_SETTING[g], g]));
const SIZE_OF_ON = (k) => SIZE_GROUPS.some((g) => ON_SETTING[g] === k);
// (MAPSWITCH: a size row holds its group's switch too - the same pair as the group's tab shows: on / off and the size; SIZE025: the slider's
// positions 1..n are the group's size codes, sfx-size SIZE_CHOICES, named by their share of today's size in percent)
const ON_OF = (k) => ON_SETTING[SIZE_OF[k]];
const choiceLabel = (k, c) => (k === "sfxLetters" ? T(c) : k === "sfxLayer" ? T(`layers.${c}`) : T(`words${c === "en" ? "En" : "Pl"}`));
const choicesOf = (k) => (k === "sfxWordsWorld" ? PF.WORD_SETS : PF.TABLE[k].choices);
const F = (k, data) => T(k).replace(/\{(\w+)\}/g, (m, n) => (n in data ? data[n] : m));
/** a group's size code as the sliders name it (here and in the tabs, sfx-tabs): its share of today's size in percent; 0 none */
export const stepText = (v) => (v > 0 ? T("size.pct").replace("{n}", String(Math.round(shareOf(v) * 100))) : T("size.step0"));
const valueText = (k, v, all = null) => (SIZE_OF[k] ? (all && all[ON_OF(k)] === false ? T("size.step0") : stepText(v)) : BOOL(k) ? T(v ? "table.on" : "off") : choiceLabel(k, v));

let deps = { table: () => null, guiLang: () => "en", perf: () => "high", reduced: () => false, engineMenu: async () => false, letr: async () => null };
/* MAPLETR: the engine's own strings (LETR.*, merged into game.i18n by the engine in the seat's language) */
const tL = (k) => game.i18n.localize(`LETR.${k}`);
const hasL = (k) => !!game.i18n?.has?.(k);
const TABS = ["map", "letters"];
/** sfx.mjs hands in what the window shows of this seat (no import back into the runtime) */
export function wire(d) { deps = { ...deps, ...d }; }

class TableWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "moinen-maps-sfx-table", tag: "form", classes: ["mm-sfxt"],
    window: { title: 'MOINENMAPS.Sfx.table.title', icon: "fa-solid fa-burst", contentClasses: ["standard-form"] },
    position: { width: 640, height: "auto" },
    form: { handler: TableWindow.#save, submitOnChange: false, closeOnSubmit: false },
    actions: { reset: TableWindow.#reset, discard: TableWindow.#discard, engine: TableWindow.#engine, pane: TableWindow.#pane }
  };
  constructor(o = {}) {
    super(); this.v = null; this.dirty = false; this.base = null;   // (v: the values the next render fills the form with; null = the table's; base: the table the form was filled from)
    // (MAPLETR: the same for the Lettering tab - lv / lbase over the engine's table; letr = { L, P } of the running engine, or null)
    this.lv = null; this.lbase = null; this.letr = null; this.tab = TABS.includes(o.tab) ? o.tab : "map";
  }
  /** MAPLETR: the engine's table as the Lettering tab shows it ({} without an engine) */
  letrTable() { const e = this.letr; return e ? LR.shownTable(e.P, e.L.table) : {}; }
  /** the Lettering tab's form values ({} without an engine or before the first render) */
  letrValues() { const e = this.letr; if ( !e || !this.element ) return {}; return LR.fromForm(e.P, new foundry.applications.ux.FormDataExtended(this.element).object); }
  letrDefaults() { return this.letr ? LR.defaults(this.letr.P) : null; }
  /** what the table holds, as the window shows it (the word set as every seat letters it) */
  current() { return PF.shownOf((k) => { try { return game.settings.get(MODULE_ID, k); } catch { return PF.TABLE[k]?.def; } }); }
  defaults() { return PF.defaultsFor(deps.guiLang()); }
  async _renderHTML() {
    if ( !this.v || !this.base ) this.base = this.current();
    // (MAPLETR: the running engine's table; the Lettering tab's form values, null = the table's)
    try { this.letr = (await deps.letr()) ?? null; } catch { this.letr = null; }
    if ( !this.lv || !this.lbase ) this.lbase = this.letrTable();
    const lv = this.lv ?? this.lbase;
    const gm = isGM(), v = this.v ?? this.base, f = foundry.applications.fields;
    const id = (k) => `mm-sfxt-${k}`;
    const row = (k) => {
      let input;
      if ( !gm ) input = `<output class="mm-sfxt-ro" id="${id(k)}">${esc(valueText(k, v[k], v))}</output>`;
      else if ( SIZE_OF[k] ) input = `<label class="mm-sfxt-on" data-tooltip="${esc(T(`on.${SIZE_OF[k]}Hint`))}"><input type="checkbox" name="${ON_OF(k)}"${v[ON_OF(k)] ? " checked" : ""}> <span>${esc(T("table.on"))}</span></label>`
        + `<span class="mm-sfxt-slide"><input type="range" id="${id(k)}" name="${k}" min="1" max="${sizeChoices(SIZE_OF[k]).length}" step="1" value="${posOf(SIZE_OF[k], v[k])}" data-dtype="Number">`
        + `<output for="${id(k)}">${esc(stepText(v[k]))}</output></span>`;
      else if ( BOOL(k) ) input = `<label class="mm-sfxt-on"><input type="checkbox" id="${id(k)}" name="${k}"${v[k] ? " checked" : ""}> <span>${esc(T("table.on"))}</span></label>`;
      else { const s = f.createSelectInput({ name: k, value: v[k], options: choicesOf(k).map((c) => ({ value: c, label: choiceLabel(k, c) })) }); s.id = id(k); input = s.outerHTML; }
      const hint = SIZE_OF[k] ? "" : `<p class="hint">${esc(T(`table.hint.${k}`))}</p>`;
      // (a GM's row: the table's value, shown only while the form holds another one - refreshDirty)
      const was = gm ? `<p class="mm-sfxt-was" hidden></p>` : "";
      return `<div class="form-group mm-sfxt-row${SIZE_OF[k] && !v[ON_OF(k)] ? " is-off" : ""}" data-key="${k}"><label for="${id(k)}">${esc(T(`table.short.${k}`))}</label><div class="form-fields">${input}</div>${was}${hint}</div>`;
    };
    const perf = deps.perf() ?? "high", red = !!deps.reduced();
    const seatLine = (on, name, text) => `<li class="${on ? "is-on" : ""}"><i class="fa-solid ${on ? "fa-circle-check" : "fa-circle"}" aria-hidden="true"></i><span><b>${esc(name)}</b> ${esc(text)}</span></li>`;
    // MAPLETR: the Lettering tab - the engine's rows that change the map's words (sfx-letr.mjs), or a line saying there is no engine
    const E = this.letr, photo = !!E?.L?.seat?.photosensitive;
    const select = ({ id: sid, name, value, options }) => { const s = f.createSelectInput({ name, value, options }); s.id = sid; return s.outerHTML; };
    const letrBody = E ? `<p class="hint mm-sfxt-intro">${esc(T("table.letr.intro"))}</p>${LR.groupsHtml({ P: E.P, t: tL, has: hasL, esc, gm, v: lv, select })}`
      : `<p class="hint mm-sfxt-intro">${esc(T("table.noEngine"))}</p>`;
    const tabBtn = (k) => `<button type="button" role="tab" class="mm-sfxt-tab${this.tab === k ? " is-active" : ""}" data-action="pane" data-tab="${k}" aria-selected="${this.tab === k}" aria-controls="mm-sfxt-pane-${k}">`
      + `<i class="fa-solid ${k === "map" ? "fa-map" : "fa-font"}" aria-hidden="true"></i> ${esc(T(`table.tab.${k}`))}</button>`;
    const root = document.createElement("div");
    root.className = `mm-sfxt-body${gm ? " is-gm" : " is-player"}${v.sfxLetters === "off" ? " is-off" : ""}${E && !lv.enabled ? " is-letr-off" : ""}`;
    root.innerHTML = `
      <p class="mm-sfxt-banner"><i class="fa-solid ${gm ? "fa-users" : "fa-lock"}" aria-hidden="true"></i><span>${esc(T(gm ? "table.banner.gm" : "table.banner.player"))}</span></p>
      <nav class="mm-sfxt-tabs" role="tablist">${TABS.map(tabBtn).join("")}</nav>
      <div class="mm-sfxt-pane" id="mm-sfxt-pane-map" role="tabpanel" data-tab="map"${this.tab === "map" ? "" : " hidden"}>
      ${GROUPS.map(([g, keys]) => `<fieldset data-group="${g}"><legend>${esc(T(`table.group.${g}`))}</legend>${keys.map(row).join("")}`
        + `${g === "size" ? `<p class="hint mm-sfxt-foot">${esc(T("table.hint.size"))}</p>` : ""}</fieldset>`).join("")}
      </div>
      <div class="mm-sfxt-pane" id="mm-sfxt-pane-letters" role="tabpanel" data-tab="letters"${this.tab === "letters" ? "" : " hidden"}>${letrBody}</div>
      <section class="mm-sfxt-seat" aria-label="${esc(T("table.seat.title"))}"><h4>${esc(T("table.seat.title"))}</h4><ul>
        ${seatLine(perf !== "high", T("table.seat.perf"), T(`table.seat.perf_${perf}`))}
        ${seatLine(red, T("table.seat.reduced"), T(red ? "table.seat.reducedOn" : "table.seat.reducedOff"))}
        ${E ? seatLine(photo, ...LR.photoKeys(photo).map(tL)) : ""}</ul></section>
      ${gm ? `<div class="mm-sfxt-state" role="status" aria-live="polite"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><span class="mm-sfxt-state-text"></span>`
        + `<button type="button" class="mm-sfxt-discard" data-action="discard" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i> ${esc(T("table.discard"))}</button></div>` : ""}
      <footer class="form-footer">
        <button type="button" data-action="engine" data-tooltip="${esc(T("table.engineHint"))}"><i class="fa-solid fa-pen-nib"></i> ${esc(T("table.engine"))}</button>
        ${gm ? `<button type="button" class="mm-sfxt-reset" data-action="reset" data-tooltip="${esc(T("table.resetHint"))}"><i class="fa-solid fa-arrow-rotate-left"></i> ${esc(T("table.reset"))}</button>
        <button type="submit" class="mm-sfxt-save"><i class="fa-solid fa-floppy-disk"></i> ${esc(T("table.save"))}</button>` : ""}
      </footer>`;
    return root;
  }
  _replaceHTML(result, content) { content.replaceChildren(result); }
  _onRender() {
    win = this;
    this.refreshDirty();
    // (the form element outlives each render: its listeners once)
    if ( this.wired ) return;
    this.wired = true;
    const el = this.element;
    el.addEventListener("input", (e) => {
      const t = e.target;
      if ( t?.type === "range" ) {
        const o = t.parentElement?.querySelector("output"), k = t.dataset.letr;
        if ( o ) o.textContent = k && this.letr ? LR.valueText(this.letr.P, tL, k, Number(t.value)) : SIZE_OF[t.name] ? stepText(codeAt(SIZE_OF[t.name], t.value)) : stepText(Number(t.value));
      }
      this.refreshDirty();
    });
    el.addEventListener("change", (e) => {
      this.refreshDirty();
      if ( e.target?.name === LR.fieldName("enabled") ) el.querySelector(".mm-sfxt-body")?.classList.toggle("is-letr-off", !e.target.checked);
      if ( e.target?.name === "sfxLetters" ) el.querySelector(".mm-sfxt-body")?.classList.toggle("is-off", e.target.value === "off");
      if ( e.target?.type === "checkbox" ) e.target.closest(".mm-sfxt-row")?.classList.toggle("is-off", !e.target.checked);
    });
  }
  _onClose() { if ( win === this ) win = null; }
  /** MAPWIN: what the form holds against what the table holds: the status line, the changed rows (with the table's value), the buttons.
      Nothing is "changed" by touching a control and putting it back. -> the changed keys */
  refreshDirty() {
    const el = this.element; if ( !el || !isGM() ) return [];
    const table = this.current(), edited = this.values(), mapKeys = PF.changedKeys(edited, table);
    // (MAPLETR: the Lettering tab's changed keys count with the map's)
    const E = this.letr, ltable = this.letrTable(), ledited = this.letrValues(), lkeys = E ? LR.changed(E.P, ledited, ltable) : [];
    const keys = [...mapKeys, ...lkeys];
    this.dirty = keys.length > 0;
    for ( const row of el.querySelectorAll(".mm-sfxt-row[data-key]") ) {
      const k = row.dataset.key, on = mapKeys.includes(k) || (!!SIZE_OF[k] && mapKeys.includes(ON_OF(k))), was = row.querySelector(".mm-sfxt-was");
      row.classList.toggle("is-changed", on);
      if ( was ) { was.hidden = !on; was.textContent = on ? F("table.was", { value: valueText(k, table[k], table) }) : ""; }
    }
    for ( const row of el.querySelectorAll(".mm-sfxt-row[data-letr-key]") ) {
      const k = row.dataset.letrKey, on = lkeys.includes(k), was = row.querySelector(".mm-sfxt-was");
      row.classList.toggle("is-changed", on);
      if ( was ) { was.hidden = !on; was.textContent = on ? F("table.was", { value: LR.valueText(E.P, tL, k, ltable[k]) }) : ""; }
    }
    // (a tab holding an unsaved change says so)
    for ( const b of el.querySelectorAll(".mm-sfxt-tab") ) b.classList.toggle("is-changed", b.dataset.tab === "map" ? mapKeys.length > 0 : lkeys.length > 0);
    const st = el.querySelector(".mm-sfxt-state");
    if ( st ) {
      st.classList.toggle("is-dirty", this.dirty);
      st.querySelector("i").className = `fa-solid ${this.dirty ? "fa-circle-exclamation" : "fa-circle-check"}`;
      st.querySelector(".mm-sfxt-state-text").textContent = this.dirty ? F(keys.length === 1 ? "table.state.dirtyOne" : "table.state.dirty", { n: keys.length }) : T("table.state.clean");
      st.querySelector(".mm-sfxt-discard").hidden = !this.dirty;
    }
    const save = el.querySelector(".mm-sfxt-save"); if ( save ) { save.disabled = !this.dirty; save.classList.toggle("is-dirty", this.dirty); }
    const reset = el.querySelector(".mm-sfxt-reset"); if ( reset ) reset.disabled = PF.changedKeys(edited, this.defaults()).length === 0;
    if ( reset && E && LR.changed(E.P, ledited, this.letrDefaults()).length ) reset.disabled = false;
    return keys;
  }
  /** the table changed (this GM saved, another GM, a macro, a reset): show it - a GM in the middle of an edit keeps his form, and its
      status line and rows are compared with the table's new values */
  follow() {
    /* BUGFIX5: the rows the GM did not edit take the table's new value (else Save wrote the old one back over another GM's change) */
    if ( isGM() && this.dirty && this.element ) {
      const table = this.current();
      // (MAPLETR: the Lettering tab the same way - the GM's edited keys stay, the others take the engine table's new value)
      if ( this.letr ) { const lt = this.letrTable(); this.lv = LR.rebase(this.letr.P, this.letrValues(), this.lbase ?? lt, lt); this.lbase = lt; }
      this.v = PF.rebaseForm(this.values(), this.base ?? table, table); this.base = table;
      this.render(); return;
    }
    this.v = null; this.lv = null; this.render();
  }
  values() {
    const fd = new foundry.applications.ux.FormDataExtended(this.element).object, o = {};
    for ( const k of PF.TABLE_KEYS ) if ( k in fd ) o[k] = PF.clean(k, SIZE_OF[k] ? codeAt(SIZE_OF[k], fd[k]) : fd[k]);
    return o;
  }
  static async #save() {
    if ( !isGM() ) return;
    const next = this.values(), keys = PF.changedKeys(next, this.current());
    // (MAPLETR: the Lettering tab's keys the GM changed against the engine table the form was filled from, written with L.setTable)
    const E = this.letr, lnext = this.letrValues(), lw = E ? LR.writes(E.P, lnext, this.lbase ?? this.letrTable()) : {};
    if ( !keys.length && !Object.keys(lw).length ) return;
    /* BUGFIX5: only the rows the GM edited (against the table the form was filled from), never every row of the form */
    const mine = PF.changedKeys(next, this.base ?? this.current());
    this.dirty = false; this.v = null; this.lv = null;
    // (the stored value, not the shown one: a word set no GM named yet is written even when the form shows the shared set; BUGHUNT6 S1:
    // a group's switch and size as the tabs write them - sfx-prefs saveWrites / sfx-size pairWrites: a stored size 0 switched on gets its size)
    const raw = (k) => { try { return game.settings.get(MODULE_ID, k); } catch { return PF.TABLE[k]?.def; } };
    for ( const [k, val] of Object.entries(PF.saveWrites(next, mine, raw)) ) await game.settings.set(MODULE_ID, k, val);
    if ( E && Object.keys(lw).length && (await E.L.setTable(lw)) === false ) ui.notifications?.warn(tL(LR.REFUSED));
    ui.notifications?.info(T("table.saved"));
    this.render();
  }
  /** "Defaults" FILLS THE FORM (nothing reaches the table before "Save for the table": the status line says so) */
  static #reset() { if ( !isGM() ) return; this.lv = this.letrDefaults(); this.v = this.defaults(); this.render(); }
  /** "Discard": the form shows the table's values again */
  static #discard() { if ( !isGM() ) return; this.lv = null; this.v = null; this.render(); }
  /** MAPLETR: switch the tab without a render (the form keeps what the GM typed in either tab). (The action is "pane": "tab" is
      ApplicationV2's own action, which wants a tab group.) */
  static #pane(_ev, target) {
    const k = target?.dataset?.tab; if ( !TABS.includes(k) || !this.element ) return;
    this.tab = k;
    for ( const b of this.element.querySelectorAll(".mm-sfxt-tab") ) { const on = b.dataset.tab === k; b.classList.toggle("is-active", on); b.setAttribute("aria-selected", String(on)); }
    for ( const p of this.element.querySelectorAll(".mm-sfxt-pane") ) p.hidden = p.dataset.tab !== k;
    this.setPosition({ height: "auto" });
  }
  static async #engine() { if ( !(await deps.engineMenu()) ) ui.notifications?.warn(T("table.noEngine")); }
}

let win = null;
/** open (or bring forward) the window; `o.tab` = "map" | "letters" (MAPLETR) picks the tab */
export function open(o = {}) {
  if ( win?.rendered ) {
    win.bringToFront();
    if ( TABS.includes(o?.tab) && o.tab !== win.tab ) win.element?.querySelector(`.mm-sfxt-tab[data-tab="${o.tab}"]`)?.click();
    return win;
  }
  win = new TableWindow(o ?? {}); win.render({ force: true });
  return win;
}
/** a table value changed on this seat (onChange / deleteSetting): an open window shows it */
export function follow() { try { if ( win?.rendered ) win.follow(); } catch {} }
/** the settings menu entry: its button opens the window (players too: they read the table) */
export class TableMenu extends ApplicationV2 { render() { open(); return this; } }
