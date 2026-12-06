// MAPLETR (owner, 2026-12-06: «dodaj wszystkie ustawienia napisów które dotyczą moinen maps jako nową zakładkę/button w moinen maps»):
// the map lettering window's "Lettering" tab = the lettering engine's table settings that change the map's words (scripts/sfx/sfx-letr.mjs),
// described by the engine's own table (here the real scripts/letters/prefs.mjs, as the running copy hands it in), labelled with the
// engine's own strings, read from L.table and written with L.setTable (only what the GM changed).
//   KEYS    every engine table key is decided: shown, or photosafe (not a setting); an older engine's missing key is not shown
//   VALUES  shownTable / defaults / changed / writes / rebase / fromForm against the engine's own cleaning
//   ROWS    GM rows = the engine's control types with its ranges and choices; player rows read-only; labels / hints the engine's strings
//   WINDOW  sfx-table-ui wiring (source): writes through L.setTable with LR.writes, follows the hook, tabs, no static engine import
//   TEXTS   the new map strings in both languages
import fs from "node:fs";
import * as P from "../scripts/letters/prefs.mjs";
import { STRINGS } from "../scripts/letters/strings.mjs";
import * as LR from "../scripts/sfx/sfx-letr.mjs";

let fails = 0, n = 0;
const ok = (c, m) => { n++; if ( !c ) { fails++; console.log(`FAIL ${m}`); } else if ( process.env.LETR_VERBOSE ) console.log(`ok   ${m}`); };
const src = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

/* KEYS */
{
  const keys = LR.letrKeys(P);
  const left = P.TABLE_KEYS.filter((k) => !keys.includes(k));
  ok(left.length === 0, `every engine table key is shown or decided (not decided: ${left.join(", ") || "none"}; a new engine key needs a decision in sfx-letr.mjs)`);
  ok(!keys.includes("photosafe") && !("photosafe" in P.TABLE), "photosafe is no setting (left out)");
  ok(new Set(keys).size === keys.length, "no key twice");
  const old = { ...P, TABLE: Object.fromEntries(Object.entries(P.TABLE).filter(([k]) => k !== "zoomFollow")) };
  ok(!LR.letrKeys(old).includes("zoomFollow") && LR.letrKeys(old).length === keys.length - 1, "an engine without zoomFollow (older than 1.9.40): that row is not shown");
}

/* VALUES */
{
  const table = { ...P.TABLE_DEFAULTS, scale: 1.5, motion: "full", extra: 1 };
  const shown = LR.shownTable(P, table);
  ok(shown.scale === 1.5 && shown.motion === "auto" && !("extra" in shown), "shownTable: the engine's cleaning (an old 'full' motion reads 'auto'), only the shown keys");
  ok(JSON.stringify(LR.defaults(P)) === JSON.stringify(Object.fromEntries(LR.letrKeys(P).map((k) => [k, P.TABLE_DEFAULTS[k]]))), "defaults: the engine's own");
  const form = { ...shown, scale: 0.25, zoomFollow: true };
  ok(JSON.stringify(LR.changed(P, form, shown)) === JSON.stringify(["scale", "zoomFollow"]), "changed: only the keys that differ");
  ok(LR.changed(P, { ...shown, scale: "1.5" }, shown).length === 0, "a number as text is the same value (cleaned)");
  ok(JSON.stringify(LR.writes(P, form, shown)) === JSON.stringify({ scale: 0.25, zoomFollow: true }), "writes: only the GM's changed keys");
  ok(LR.writes(P, { ...shown, scale: 9 }, shown).scale === P.TABLE.scale.max, "writes are cleaned (clamped to the engine's range)");
  const table2 = { ...shown, palette: "cvd" };                     // another GM changed a row this GM did not touch
  const v = LR.rebase(P, form, shown, table2);
  ok(v.scale === 0.25 && v.zoomFollow === true && v.palette === "cvd", "rebase: the GM's edits stay, an untouched row takes the table's new value");
  ok(JSON.stringify(LR.writes(P, v, table2)) === JSON.stringify({ scale: 0.25, zoomFollow: true }), "after the rebase Save writes only the GM's rows (never the other GM's back)");
  const flat = LR.fromForm(P, { "letr.scale": "0.5", "letr.enabled": false, "letr.face": "anton", "sfxLayer": "top" });
  const nest = LR.fromForm(P, { letr: { scale: 0.5, enabled: false, face: "anton" } });
  ok(flat.scale === 0.5 && flat.enabled === false && flat.face === "anton" && !("sfxLayer" in flat) && JSON.stringify(flat) === JSON.stringify(nest), "fromForm: flat or nested names, typed, the map's own keys ignored");
  ok(LR.fieldName("scale") === "letr.scale" && !LR.letrKeys(P).some((k) => /^sfx/.test(k)), "form names never meet the map's sfx* keys");
}

/* ROWS */
{
  const t = (k) => STRINGS.en[`LETR.${k}`] ?? `?${k}`, has = (k) => k in STRINGS.en, esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const select = ({ id, name, value, options }) => `<select id="${id}" name="${name}">${options.map((o) => `<option value="${o.value}"${o.value === value ? " selected" : ""}>${o.label}</option>`).join("")}</select>`;
  const v = LR.shownTable(P, P.TABLE_DEFAULTS);
  const gm = { P, t, has, esc, gm: true, v, select }, pl = { ...gm, gm: false };
  for ( const k of LR.letrKeys(P) ) {
    const d = P.TABLE[k], g = LR.rowHtml(gm, k), r = LR.rowHtml(pl, k);
    if ( d.type === "bool" ) ok(new RegExp(`<input type="checkbox" id="mm-sfxt-letr-${k}" name="letr\\.${k}"`).test(g), `${k}: GM checkbox`);
    else if ( d.type === "pick" ) ok((g.match(/<option /g) ?? []).length === d.choices.length && g.includes(`name="letr.${k}"`), `${k}: GM select with the engine's ${d.choices.length} choices`);
    else ok(g.includes(`min="${d.min}" max="${d.max}" step="${d.step}"`) && g.includes(`data-letr="${k}"`), `${k}: GM slider over the engine's range ${d.min}..${d.max} step ${d.step}`);
    ok(!/<input|<select/.test(r) && r.includes('class="mm-sfxt-ro"'), `${k}: player row read-only`);
    ok(!g.includes("?Settings") && !r.includes("?Settings"), `${k}: every label / hint / value is an engine string`);
  }
  ok(LR.valueText(P, t, "scale", 0.25) === "25 %" && LR.valueText(P, t, "zoomFollow", true) === "On" && LR.valueText(P, t, "impact", "local") === "Local", "values in words (size as percent)");
  ok(P.TABLE.scale.min === 0.25 && LR.rowHtml(gm, "scale").includes('min="0.25"'), "the size slider reaches 0.25 (SIZE025) without a change here");
  const html = LR.groupsHtml(gm);
  ok((html.match(/<fieldset /g) ?? []).length === LR.LETR_GROUPS.length && LR.LETR_GROUPS.every(([g]) => html.includes(`data-group="letr-${g}"`)), "one fieldset per engine group");
  for ( const lang of ["en", "pl"] ) {
    const S = STRINGS[lang], need = ["Settings.On", "Settings.OffValue", "Settings.Limits.Hint", "Settings.Seat.photo.Name", "Settings.Seat.photo.On", "Settings.Seat.Off", "Settings.Refused",
      ...LR.LETR_GROUPS.map(([g]) => `Settings.Groups.${g}`),
      ...LR.letrKeys(P).flatMap((k) => [`Settings.${k}.Name`, ...(k === "limitWorld" ? [] : k === "limitScreen" ? [] : [`Settings.${k}.Hint`]), ...(P.TABLE[k].type === "pick" ? P.TABLE[k].choices.map((c) => `Settings.${k}.${c}`) : [])])];
    const miss = need.filter((k) => typeof S[`LETR.${k}`] !== "string");
    ok(miss.length === 0, `the engine has every string the tab uses in ${lang} (missing: ${miss.join(", ") || "none"})`);
  }
}

/* WINDOW (source) */
{
  const ui = src("scripts/sfx/sfx-table-ui.mjs"), lr = src("scripts/sfx/sfx-letr.mjs"), sfx = src("scripts/sfx/sfx.mjs"), set = src("scripts/sfx/sfx-settings.mjs");
  ok(!/from "[^"]*letters\//.test(ui) && !/from "[^"]*letters\//.test(lr) && !/^import /m.test(lr), "no static import of an engine file (the running copy's table is handed in)");
  ok(/const P = await servingModule\(e, "\.\/prefs\.mjs"\);/.test(set) && /typeof e\?\.setTable !== "function"/.test(set), "the table description comes from the RUNNING engine copy; no tab on an engine without L.setTable");
  ok(/lw = E \? LR\.writes\(E\.P, lnext, this\.lbase \?\? this\.letrTable\(\)\) : \{\};/.test(ui) && /await E\.L\.setTable\(lw\)/.test(ui) && !/game\.settings\.set\([^)]*moinen-letters/.test(ui),
    "Save writes the lettering keys the GM changed through L.setTable only (never moinen-letters.* settings directly)");
  ok(/Hooks\.on\("moinenLettersTable", \(\) => UI\.follow\(\)\);/.test(sfx) && /this\.lv = LR\.rebase\(this\.letr\.P, this\.letrValues\(\), this\.lbase \?\? lt, lt\); this\.lbase = lt;/.test(ui), "the window follows the engine table live (a dirty form is rebased)");
  ok(/static #pane\(/.test(ui) && /p\.hidden = p\.dataset\.tab !== k/.test(ui) && !/static #pane\([^)]*\) \{[^}]*this\.render\(/.test(ui), "tabs switch without a render (typed values stay)");
  ok(/data-action="pane"/.test(ui) && !/data-action="tab"/.test(ui) && !/\btab: TableWindow\./.test(ui), "the tab buttons' action is not ApplicationV2's own 'tab' (it wants a tab group and throws)");
  ok(/this\.lv = this\.letrDefaults\(\); this\.v = this\.defaults\(\); this\.render\(\);/.test(ui) && /this\.lv = null; this\.v = null; this\.render\(\);/.test(ui), "Defaults / Discard cover the Lettering tab too (form only)");
  ok(/open: \(o\) => UI\.open\(o\),/.test(sfx), "api.sfx.open({ tab }) picks the tab");
}

/* TEXTS */
{
  const J = (l) => JSON.parse(src(`lang/${l}.json`)), en = J("en"), pl = J("pl");
  for ( const k of ["Tool.letters", "Sfx.table.tab.map", "Sfx.table.tab.letters", "Sfx.table.letr.intro"] ) {
    const a = en[`MOINENMAPS.${k}`], b = pl[`MOINENMAPS.${k}`];
    ok(typeof a === "string" && a.length > 2 && typeof b === "string" && b.length > 2 && a !== b, `${k}: English and its own Polish text`);
  }
}

console.log(fails ? `sfx-letr: ${fails} of ${n} FAILED` : `sfx-letr: ${n} checks passed`);
process.exit(fails ? 1 : 0);
