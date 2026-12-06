/* MAPLETR (owner, 2026-12-06: «dodaj wszystkie ustawienia napisów które dotyczą moinen maps jako nową zakładkę/button w moinen maps»):
   the lettering engine's TABLE settings that change the map's words, as rows of the map's own lettering window (sfx-table-ui.mjs, tab
   "Lettering"; opened from the map's left menu, bar-toggles.mjs). One source of truth: the rows read the engine's L.table and are written
   with L.setTable (only the keys the GM changed); the engine's hook "moinenLettersTable" makes the window follow a change made anywhere
   else (the engine's own window, a macro, another GM). Nothing of the table is stored or mirrored here.
   The rows are described by the RUNNING engine's own table (its prefs.mjs TABLE: type, choices, range, default; cleanTableValue), handed
   in as `P` (sfx-settings servingModule): no copied ranges or choices, so a new range (SIZE025) shows here without a change. The labels
   and hints are the engine's own strings (LETR.Settings.*, Polish and English, merged into game.i18n by the engine).
   Pure: no Foundry, no DOM at module scope (node-tested in dev/sfx-letr.test.mjs with the real engine's prefs.mjs).

   Which table settings change the map's words (all of them but one):
     enabled      the master switch: off = no map word at all
     scale        every map word's size (the map sizes its words by L.prefs.scale)
     zoomFollow   map words keep one size in the scene (LETR 1.9.40, the owner's switch for map words)
     face         the typeface of the map's words (invincible style)
     palette      their colours (a fire or a cause with its own colour keeps it)
     announce     screen readers read the map's words like any other
     movement     smooth or stepped motion of the map's words
     motion       full / gentle / reduced motion of the map's words
     flashes      the flash accents of blasts' main words
     impact       the impact frames of map blasts (MAPBLAST: "off" = none, "local" = in a panel)
     limitWorld   map words up at once on the map layer
     limitScreen  map sounds lettered over the interface (thunder heard everywhere, a sound with no place on the map)
   Left out: photosafe - not a setting (always on, nobody can turn it off); the engine's own window shows it as a fixed line. */

/** the groups and their keys, in the engine window's order (LETR.Settings.Groups.*) */
export const LETR_GROUPS = [
  ["Look", ["enabled", "scale", "zoomFollow", "face", "palette", "announce"]],
  ["Motion", ["movement", "motion"]],
  ["Flash", ["flashes", "impact"]],
  ["Limits", ["limitWorld", "limitScreen"]]
];
/** every key the map window shows (only those the running engine has: an older engine without zoomFollow shows none of it) */
export const letrKeys = (P) => LETR_GROUPS.flatMap(([, ks]) => ks).filter((k) => !!P?.TABLE?.[k]);
/** the form's name of a key (never the same as one of the map's own sfx* keys) */
export const fieldName = (k) => `letr.${k}`;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const clean = (P, k, v) => P.cleanTableValue(k, v);
/** the table's values of the shown keys, cleaned the engine's way */
export const shownTable = (P, table) => Object.fromEntries(letrKeys(P).map((k) => [k, clean(P, k, table?.[k])]));
/** the defaults of the shown keys (the engine's own) */
export const defaults = (P) => Object.fromEntries(letrKeys(P).map((k) => [k, P.TABLE[k].default]));
/** the keys whose form value differs from the table's (both cleaned) */
export const changed = (P, form, table) => letrKeys(P).filter((k) => k in (form ?? {}) && !same(clean(P, k, form[k]), clean(P, k, table?.[k])));
/** what to write: only the keys changed against the table the form was filled from (BUGFIX4: never every key of the form) */
export const writes = (P, form, base) => Object.fromEntries(changed(P, form, base).map((k) => [k, clean(P, k, form[k])]));
/** the table changed while a GM edits: his edited keys stay, the others take the table's new value */
export function rebase(P, form, base, table) {
  const v = shownTable(P, table);
  for ( const k of changed(P, form, base) ) v[k] = clean(P, k, form[k]);
  return v;
}
/** the form's values of the shown keys (FormDataExtended's object: flat "letr.k" names, or nested under "letr") */
export function fromForm(P, fd) {
  const o = {};
  for ( const k of letrKeys(P) ) {
    const raw = fd?.[fieldName(k)] ?? fd?.letr?.[k];
    if ( raw === undefined ) continue;
    o[k] = clean(P, k, P.TABLE[k].type === "num" ? Number(raw) : P.TABLE[k].type === "bool" ? !!raw : raw);
  }
  return o;
}

/* ---------------------------------------------------------------- rows (strings only) */

/** engine string keys the window uses outside the rows (a refused write; this screen's photosensitive mode line) */
export const REFUSED = "Settings.Refused";
export const photoKeys = (on) => ["Settings.Seat.photo.Name", on ? "Settings.Seat.photo.On" : "Settings.Seat.Off"];

const pct = (v) => `${Math.round(Number(v) * 100)} %`;
/** a value as words (a player's row, a slider's value, the table's value beside a changed row): t = (key) => the engine's string */
export function valueText(P, t, k, v) {
  const d = P.TABLE[k];
  if ( d.type === "bool" ) return t(v ? "Settings.On" : "Settings.OffValue");
  if ( d.type === "pick" ) return t(`Settings.${k}.${v}`);
  return k === "scale" ? pct(v) : String(v);
}
/** a row's label: the engine's short label inside its group when it has one, else the setting's name */
export const labelOf = (t, has, k) => (has(`LETR.Settings.Short.${k}`) ? t(`Settings.Short.${k}`) : t(`Settings.${k}.Name`));
/** the hint under a row (the two limits share one hint, under the second) */
const hintKey = (k) => (k === "limitWorld" ? null : k === "limitScreen" ? "Settings.Limits.Hint" : `Settings.${k}.Hint`);

/**
 * One row of the map window: label | control (GM) or the value in words (player), the table's value under a changed row, the hint.
 * `ctx` = { P, t, has, esc, gm, v (the form's values), select (({ name, value, options }) => <select> html) }.
 */
export function rowHtml(ctx, k) {
  const { P, t, has, esc, gm, v } = ctx, d = P.TABLE[k], id = `mm-sfxt-letr-${k}`, name = fieldName(k);
  let input;
  if ( !gm ) input = `<output class="mm-sfxt-ro" id="${id}">${esc(valueText(P, t, k, v[k]))}</output>`;
  else if ( d.type === "bool" ) input = `<input type="checkbox" id="${id}" name="${name}"${v[k] ? " checked" : ""}>`;
  else if ( d.type === "pick" ) input = ctx.select({ id, name, value: v[k], options: d.choices.map((c) => ({ value: c, label: t(`Settings.${k}.${c}`) })) });
  else input = `<span class="mm-sfxt-slide"><input type="range" id="${id}" name="${name}" data-letr="${k}" min="${d.min}" max="${d.max}" step="${d.step}" value="${v[k]}" data-dtype="Number">`
    + `<output for="${id}">${esc(valueText(P, t, k, v[k]))}</output></span>`;
  const hk = hintKey(k), hint = hk ? `<p class="hint">${esc(t(hk))}</p>` : "";
  const was = gm ? `<p class="mm-sfxt-was" hidden></p>` : "";
  return `<div class="form-group mm-sfxt-row" data-letr-key="${k}"><label for="${id}">${esc(labelOf(t, has, k))}</label><div class="form-fields">${input}</div>${was}${hint}</div>`;
}
/** the tab's fieldsets (only the groups with a key the running engine has) */
export function groupsHtml(ctx) {
  const keys = new Set(letrKeys(ctx.P));
  return LETR_GROUPS.map(([g, ks]) => [g, ks.filter((k) => keys.has(k))]).filter(([, ks]) => ks.length)
    .map(([g, ks]) => `<fieldset data-group="letr-${g}"><legend>${ctx.esc(ctx.t(`Settings.Groups.${g}`))}</legend>${ks.map((k) => rowHtml(ctx, k)).join("")}</fieldset>`).join("");
}
