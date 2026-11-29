import { MODULE_ID } from "../config.mjs";
import * as Water from "./water.mjs";
import * as Progress from "../progress.mjs";
import * as Model from "./model.mjs";
import { TABS, SECTIONS, LOOK_GROUPS, COLOR_NAMES, FRAME_CHOICES, EXTRA_RANGE } from "./schema.mjs";
import { ALPHA_GROUPS, ALPHA_START } from "./paint.mjs";
import * as Rods from "./rods.mjs";
import { FX_DEFAULTS } from "./ripples.mjs";
import { REFLECT_DEFAULTS } from "./reflect.mjs";
import { SUBMERGE_DEFAULTS } from "./submerge.mjs";
import { useTool } from "../workspace/shell.mjs";
import { writeControl, isEcho, optFold, keepFolds } from "../workspace/ui.mjs";

/**
 * The water settings: every setting of the engine, on six tabs (Look, Water, River, Fall, Rods, Output), applied live
 * (the map re-bakes a moment after the last change). A change to the colours or opacity repaints without baking.
 * Shown as a panel of the Water workspace dock (it used to be a window of its own).
 */

const T = (k) => game.i18n.localize(`MOINENMAPS.${k}`);
const has = (k) => game.i18n.has(`MOINENMAPS.${k}`);
const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
const label = (key) => has(`Water.f.${key}`) ? T(`Water.f.${key}`) : key;
const hint = (key) => has(`Water.h.${key}`) ? T(`Water.h.${key}`) : "";
const hexOf = (c) => `#${String(c).replace("#", "")}`;

let panel = null;

// which named groups of each tab are open ("tab.section"), kept while the panel is drawn again; the scene group starts open
const folds = new Set(["output.scene"]);
/** A named group led by an on/off switch (tide, tokens in the water...): its other rows show only while the switch is on. */
const leadToggle = (fields) => fields[0]?.kind === "toggle" ? fields[0].key : null;
const LEADS = new Set(Object.values(SECTIONS).flatMap((secs) => secs.filter(([name]) => name).map(([, f]) => leadToggle(f)).filter(Boolean)));

/** Build the settings into `host` (a dock panel), opened on `tab`. Returns the cleanup. */
export function mountWaterSettings(host, { tab } = {}) {
  panel?.destroy();
  panel = new WaterSettings(host, tab);
  const mine = panel;
  return () => mine.destroy();
}

/** Show one tab of the docked settings, if they are on screen (the workspace follows the active water tool). */
export function showWaterTab(tab) {
  if ( !panel || panel.tab === tab || !TABS.includes(tab) ) return;
  panel.tab = tab; panel.render();
}

class WaterSettings {
  tab = "look";
  #hook = null;
  #progHook = null;
  #rodHook = null;
  #palTimer = 0;
  #listeners = null;
  #offFolds = null;
  #loading = false;          // the body shows the 'loading' hint (the engine's tables were not there yet)

  /** @param {HTMLElement} host */
  constructor(host, tab) {
    this.element = host;
    if ( TABS.includes(tab) ) this.tab = tab;
    host.classList.add("mm-wp", "mm-water-panel");
    this.#listeners = { click: (ev) => this.#onClick(ev), input: (ev) => this.#onInput(ev), key: (ev) => this.#onKey(ev) };
    host.addEventListener("click", this.#listeners.click);
    host.addEventListener("input", this.#listeners.input);
    host.addEventListener("change", this.#listeners.input);
    host.addEventListener("keydown", this.#listeners.key);
    this.#offFolds = keepFolds(host, folds);
    // (the engine's tables can arrive after 'loaded' - the GM's lite start only tells 'status' then: a body still loading is drawn again)
    this.#hook = (kind) => { if ( kind === "status" ) { if ( this.#loading && Water.waterInfo() ) this.render(); else this.#updateStatus(); } else if ( kind === "loaded" ) this.render(); };
    this.#rodHook = () => { if ( this.tab === "rods" ) this.render(); };
    Hooks.on("moinenMapsRods", this.#rodHook);
    Hooks.on("moinenMapsWater", this.#hook);
    // (the bake's line follows its job 4 times a second: progress.mjs)
    this.#progHook ??= Hooks.on("moinenMapsProgress", () => this.#updateStatus());
    this.render();
  }

  destroy() {
    const host = this.element;
    if ( this.#listeners ) {
      host.removeEventListener("click", this.#listeners.click); host.removeEventListener("input", this.#listeners.input);
      host.removeEventListener("change", this.#listeners.input); host.removeEventListener("keydown", this.#listeners.key);
      this.#listeners = null;
    }
    this.#offFolds?.(); this.#offFolds = null;
    if ( this.#hook ) Hooks.off("moinenMapsWater", this.#hook);
    if ( this.#progHook ) { Hooks.off("moinenMapsProgress", this.#progHook); this.#progHook = null; }
    if ( this.#rodHook ) Hooks.off("moinenMapsRods", this.#rodHook);
    this.#hook = this.#rodHook = null;
    clearTimeout(this.#palTimer);
    if ( panel === this ) panel = null;
  }

  /** Redraw the panel; the dock keeps its scroll position. */
  async render() {
    if ( !this.element?.isConnected ) return;
    this.element.innerHTML = this.#html();
  }

  #html() {
    const S = Water.state(), info = Water.waterInfo();
    this.#loading = !!S && !info;
    const body = !S ? this.#emptyHtml() : !info ? `<p class="hint">${esc(T("Water.loading"))}</p>` : this.#tabHtml(S, info);
    const tabs = TABS.map((id) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${this.tab === id}"${this.tab === id ? "" : ' tabindex="-1"'}>${esc(T(`Water.tab.${id}`))}</button>`).join("");
    return `<div class="mm-water-head"><div class="mm-wp-status" role="status" aria-live="polite">${esc(this.#statusText())}</div>
      ${S ? `<button type="button" class="mm-ws-icon" data-act="variation" aria-label="${esc(T("Water.variation"))}" data-tooltip="${esc(T("Water.variation"))}"><i class="fa-solid fa-dice" inert></i></button>` : ""}</div>
      <nav class="mm-wp-tabs" role="tablist" aria-label="${esc(T("Water.title"))}">${tabs}</nav>
      <div class="mm-wp-body" role="tabpanel">${body}</div>
      ${S ? `<footer class="mm-ws-danger mm-water-foot"><button type="button" data-act="clear" class="mm-danger"><i class="fa-solid fa-trash" inert></i> ${esc(T("Water.clear"))}</button></footer>` : ""}`;
  }

  /* ---------------------------------------------------------------- status */

  #statusText() {
    const st = Water.waterStatus(), S = Water.state();
    if ( st.error ) return `${T("Water.error")}: ${st.error}`;
    if ( !S || !Model.hasPaint(S) ) return T("Water.noPaint");
    if ( st.baking ) return Progress.current("water") ? Progress.line("water") : game.i18n.format("MOINENMAPS.Water.baking", { n: Math.round(st.progress * 100) });
    return T("Water.ready");
  }

  #updateStatus() {
    const el = this.element?.querySelector(".mm-wp-status"); if ( el ) el.textContent = this.#statusText();
  }

  /* ---------------------------------------------------------------- markup */

  #emptyHtml() {
    return `<p class="hint">${esc(T("Water.empty"))}</p><button type="button" data-act="create"><i class="fa-solid fa-plus" inert></i> ${esc(T("Water.create"))}</button>`;
  }

  /** The tab's first, unnamed group as plain rows; every named group folds (a switch-led group shows its rows only while on). */
  #tabHtml(S, info) {
    const P = { ...FX_DEFAULTS, ...REFLECT_DEFAULTS, ...SUBMERGE_DEFAULTS, ...S.params };
    return (SECTIONS[this.tab] ?? []).map(([name, fields]) => {
      if ( !name ) return `<section class="mm-wp-sec">${fields.map((f) => this.#field(f, S, info)).join("")}</section>`;
      const lead = leadToggle(fields);
      const body = lead
        ? `${this.#field(fields[0], S, info)}<div data-dep="${lead}"${P[lead] ? "" : " hidden"}>${fields.slice(1).map((f) => this.#field(f, S, info)).join("")}</div>`
        : fields.map((f) => this.#field(f, S, info)).join("");
      return optFold({ id: `${this.tab}.${name}`, title: T(`Water.sec.${name}`), open: folds, body, cls: lead && !P[lead] ? "is-off" : "" });
    }).join("");
  }

  #rangeOf(key, info) {
    const r = info.range?.[key] ?? EXTRA_RANGE[key] ?? [0, 10];
    return Array.isArray(r) ? r : [r[1], r[2]];
  }

  #row(name, text, tip, control) {
    return `<div class="mm-wp-row"><label for="mm-wp-${name}"${tip ? ` data-tooltip="${esc(tip)}"` : ""}>${esc(text)}</label><div class="mm-wp-ctl">${control}</div></div>`;
  }

  #field(f, S, info) {
    const P = { ...FX_DEFAULTS, ...REFLECT_DEFAULTS, ...SUBMERGE_DEFAULTS, ...S.params };
    switch ( f.kind ) {
      case "range": {
        const [lo, hi] = this.#rangeOf(f.key, info);
        return this.#row(f.key, label(f.key), hint(f.key), `<range-picker id="mm-wp-${f.key}" name="${f.key}" min="${lo}" max="${hi}" step="1" value="${Number(P[f.key] ?? lo)}"></range-picker>`);
      }
      case "toggle":
        return this.#row(f.key, label(f.key), hint(f.key), `<input type="checkbox" id="mm-wp-${f.key}" name="${f.key}"${P[f.key] ? " checked" : ""}>`);
      case "select": {
        const opts = f.options.map((o) => `<option value="${o}"${P[f.key] === o ? " selected" : ""}>${esc(T(`Water.o.${f.key}.${o}`))}</option>`).join("");
        return this.#row(f.key, label(f.key), hint(f.key), `<select id="mm-wp-${f.key}" name="${f.key}">${opts}</select>`);
      }
      case "looks":
        return LOOK_GROUPS.map(([g, names]) => `<div class="mm-wp-looks"><h5>${esc(T(`Water.looks.${g}`))}</h5><div class="mm-wp-looklist">${names.filter((n) => info.looks[n]).map((n) => {
          const cols = info.looks[n].colors ?? [];
          return `<button type="button" data-look="${n}" aria-pressed="${P.style === n}" data-tooltip="${esc(T(`Water.look.${n}`))}"><span class="mm-wp-swatches">${cols.slice(1, 6).map((c) => `<i style="background:#${c}" inert></i>`).join("")}</span><span>${esc(T(`Water.look.${n}`))}</span></button>`;
        }).join("")}</div></div>`).join("");
      case "colors":
        return `<div class="mm-wp-colors">${COLOR_NAMES.map((n, i) => `<label class="mm-wp-color" data-tooltip="${esc(T(`Water.c.${n}`))}"><span>${esc(T(`Water.c.${n}`))}</span><color-picker name="color${i}" value="${hexOf(P.colors?.[i] ?? "000000")}"></color-picker></label>`).join("")}</div>`;
      case "palette": {
        const base = hexOf(P.palBase ?? P.colors?.[2] ?? "3f6c9a");
        const row = (k) => { const [lo, hi] = this.#rangeOf(k, info); return this.#row(k, label(k), hint(k), `<range-picker id="mm-wp-${k}" name="${k}" min="${lo}" max="${hi}" step="1" value="${Number(P[k] ?? info.defaults[k])}"></range-picker>`); };
        return `${this.#row("palBase", label("palBase"), hint("palBase"), `<color-picker id="mm-wp-palBase" name="palBase" value="${base}"></color-picker>`)}${row("palHue")}${row("palSat")}${row("palRange")}`;
      }
      case "frames":
        return this.#row("frames", label("frames"), hint("frames"), `<select id="mm-wp-frames" name="frames">${FRAME_CHOICES.map((n) => `<option value="${n}"${Number(P.frames) === n ? " selected" : ""}>${n}</option>`).join("")}</select>`);
      case "px": {
        const r = Model.sceneRect(), least = Model.clampPx(1, r);
        return this.#row("px", label("px"), hint("px"), `<range-picker id="mm-wp-px" name="px" min="${least}" max="64" step="1" value="${S.px}"></range-picker>`)
          + `<p class="hint mm-wp-pxinfo" aria-live="polite">${esc(this.#pxInfo(S))}</p>`;
      }
      case "enabled":
        return this.#row("enabled", label("enabled"), hint("enabled"), `<input type="checkbox" id="mm-wp-enabled" name="enabled"${S.enabled ? " checked" : ""}>`);
      case "opacity":
        return this.#row("alpha.all", T("Water.a.all"), T("Water.a.allHint"), `<range-picker id="mm-wp-alpha.all" name="alpha.all" min="0" max="100" step="5" value="${Number(P.alpha?.all ?? 100)}"></range-picker>`)
          + ALPHA_GROUPS.map((g) => this.#row(`alpha.${g}`, T(`Water.a.${g}`), "", `<range-picker id="mm-wp-alpha.${g}" name="alpha.${g}" min="0" max="100" step="5" value="${Number(P.alpha?.[g] ?? ALPHA_START[g] ?? 100)}"></range-picker>`)).join("");
      case "rods": {
        const kind = game.settings.get(MODULE_ID, "waterRodKind"), branch = game.settings.get(MODULE_ID, "waterRodBranch"), n = (P.guides ?? []).length;
        return `${this.#row("rodKind", T("Water.rod.kind"), T("Water.rod.kindHint"), `<select id="mm-wp-rodKind" name="rodKind"><option value="flow"${kind === "flow" ? " selected" : ""}>${esc(T("Water.rod.flow"))}</option><option value="lip"${kind === "lip" ? " selected" : ""}>${esc(T("Water.rod.lip"))}</option></select>`)}
          ${this.#row("rodBranch", T("Water.rod.branch"), T("Water.rod.branchHint"), `<input type="checkbox" id="mm-wp-rodBranch" name="rodBranch"${branch ? " checked" : ""}>`)}
          <div class="mm-wp-rodbtns"><button type="button" data-act="rod-tool" data-tooltip="${esc(T("Water.rodsHint"))}"><i class="fa-solid fa-bezier-curve" inert></i> ${esc(T("Water.rod.draw"))}</button>
            <button type="button" data-act="rod-reverse" data-tooltip="${esc(T("Water.rod.reverseHint"))}"><i class="fa-solid fa-arrows-left-right" inert></i> ${esc(T("Water.rod.reverse"))}</button>
            <button type="button" data-act="rod-undo"><i class="fa-solid fa-rotate-left" inert></i> ${esc(T("Water.rod.undo"))}</button>
            <button type="button" data-act="rod-clear" class="mm-danger"><i class="fa-solid fa-trash" inert></i> ${esc(T("Water.rod.clear"))} (${n})</button></div>`;
      }
      default:
        return "";
    }
  }

  /** What the art-pixel size means for this scene: the grid of art pixels and a rough bake time (about 20 µs a pixel on a typical machine). */
  #pxInfo(S) {
    const secs = Math.max(1, Math.round(S.w * S.h * 2e-5));
    return game.i18n.format("MOINENMAPS.Water.pxInfo", { w: S.w, h: S.h, s: secs });
  }

  /* ---------------------------------------------------------------- events */

  async #onClick(ev) {
    const b = ev.target.closest("button"); if ( !b ) return;
    const S = Water.state();
    if ( b.dataset.tab ) { this.tab = b.dataset.tab; return this.render(); }
    if ( b.dataset.look ) { Water.applyLook(b.dataset.look); return this.render(); }
    if ( b.dataset.act === "create" ) {
      try { await Water.ensureState(); }
      catch ( err ) { console.error(`${MODULE_ID} | water engine`, err); ui.notifications.error(T("Water.engineFailed")); return; }
      return this.render();
    }
    if ( b.dataset.act === "rod-tool" ) return useTool("water", Rods.RODS_TOOL);
    if ( b.dataset.act === "rod-reverse" ) return Rods.reverseSelected();
    if ( b.dataset.act === "rod-undo" ) return Rods.undoRod();
    if ( b.dataset.act === "rod-clear" ) { Rods.clearRods(); return this.render(); }
    if ( b.dataset.act === "variation" ) { Water.newVariation(); return; }
    if ( b.dataset.act === "clear" && S ) {
      const scene = canvas.scene;
      const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: T("Water.clear") }, content: `<p>${esc(T("Water.clearConfirm"))}</p>`, rejectClose: false });
      if ( ok && canvas.scene === scene ) Water.clearAll();   // (only the scene it was asked about: not one the canvas moved to meanwhile)
    }
  }

  #onKey(ev) {
    const t = ev.target.closest?.('[role="tab"]'); if ( !t || !["ArrowLeft", "ArrowRight"].includes(ev.key) ) return;
    const i = TABS.indexOf(this.tab) + (ev.key === "ArrowRight" ? 1 : -1);
    this.tab = TABS[(i + TABS.length) % TABS.length];
    this.render().then(() => this.element?.querySelector(`[data-tab="${this.tab}"]`)?.focus());
  }

  /** The value a control shows for `name` (as #field draws it): a change to that same value is no edit. */
  #shown(name) {
    const S = Water.state(), P = { ...FX_DEFAULTS, ...REFLECT_DEFAULTS, ...SUBMERGE_DEFAULTS, ...S.params };
    if ( /^color\d$/.test(name) ) return P.colors?.[Number(name.slice(5))];
    if ( name.startsWith("alpha.") ) { const g = name.slice(6); return P.alpha?.[g] ?? (g === "all" ? 100 : ALPHA_START[g] ?? 100); }
    if ( name === "palBase" ) return P.palBase ?? P.colors?.[2];
    if ( name === "rodKind" ) return game.settings.get(MODULE_ID, "waterRodKind");
    if ( name === "rodBranch" ) return game.settings.get(MODULE_ID, "waterRodBranch");
    if ( name === "px" ) return S.px;
    if ( name === "enabled" ) return S.enabled;
    return P[name];
  }

  #onInput(ev) {
    if ( isEcho() ) return;
    const S = Water.state(); if ( !S ) return;
    const el = ev.target.closest?.("range-picker, color-picker, select, input[type=checkbox]"); if ( !el || !el.name ) return;
    // a range-picker / color-picker commits with "change"; its "input" (its inner slider being dragged, or the copy it sends with
    // every change) carries no new value
    if ( ev.type === "input" && el.matches("range-picker, color-picker") ) return;
    const name = el.name;
    const value = el.matches("input[type=checkbox]") ? el.checked : el.matches("select") ? el.value : el.value;
    const was = this.#shown(name);
    if ( value === was || (was != null && String(value).replace("#", "").toLowerCase() === String(was).replace("#", "").toLowerCase()) ) return;
    if ( name.startsWith("color") && /^color\d$/.test(name) ) {
      const colors = [...S.params.colors]; colors[Number(name.slice(5))] = String(value).replace("#", "").toLowerCase();
      return Water.setParams({ colors });
    }
    if ( name.startsWith("alpha.") ) return Water.setParams({ alpha: { ...S.params.alpha, [name.slice(6)]: Number(value) } });
    if ( ["palBase", "palHue", "palSat", "palRange"].includes(name) ) return this.#palette(name, value);
    if ( name === "rodKind" ) return game.settings.set(MODULE_ID, "waterRodKind", String(value));
    if ( name === "rodBranch" ) return game.settings.set(MODULE_ID, "waterRodBranch", !!value);
    if ( name === "px" ) { Water.setPx(Number(value)); const i = this.element?.querySelector(".mm-wp-pxinfo"); if ( i ) i.textContent = this.#pxInfo(Water.state()); return; }
    if ( name === "enabled" ) return Water.setEnabled(!!value);
    if ( name === "frames" ) return Water.setParams({ frames: Number(value) });
    if ( name === "fallStyle" || name === "light" || name === "fxWho" || name === "reflectType" || name === "reflectWho" || name === "reflectBlurType" || name === "submergeWho" ) return Water.setParams({ [name]: String(value) });
    if ( typeof value === "boolean" ) {
      Water.setParams({ [name]: value });
      // a group's switch shows or hides the group's other rows (in place: nothing else of the panel is drawn again)
      if ( LEADS.has(name) ) { const dep = this.element?.querySelector(`[data-dep="${name}"]`); if ( dep ) { dep.hidden = !value; dep.closest(".mm-ws-group")?.classList.toggle("is-off", !value); } }
      return;
    }
    const num = Number(value); if ( Number.isFinite(num) ) Water.setParams({ [name]: num });
  }

  /** Six colours from one, as the base colour or a slider moves. */
  #palette(name, value) {
    const S = Water.state(), P = S.params;
    const next = { palBase: P.palBase ?? hexOf(P.colors[2]), palHue: P.palHue, palSat: P.palSat, palRange: P.palRange, [name]: name === "palBase" ? value : Number(value) };
    clearTimeout(this.#palTimer);
    this.#palTimer = setTimeout(async () => {
      try {
        if ( !await Water.colorsFrom(String(next.palBase).replace("#", "").toLowerCase(), next.palHue, next.palSat, next.palRange) ) return;
      } catch ( err ) { console.warn(`${MODULE_ID} | water palette`, err); return; }
      const cols = Water.state()?.params?.colors;
      if ( !cols ) return;
      // silent: setting a <color-picker> from code reports a change, which would write each colour back again
      this.element?.querySelectorAll("color-picker[name^=color]").forEach((cp) => writeControl(cp, hexOf(cols[Number(cp.name.slice(5))])));
    }, 120);
  }
}
