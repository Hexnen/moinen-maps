/* BUGHUNT6 S1: the map lettering window's Save ("Comic sound effects on the map", sfx-table-ui.mjs #save) for a group whose STORED size
   is 0 (the older way to say "none", SFXSIZE before MAPSWITCH). The window shows such a group switched off at today's size (sfx-prefs
   shownOf / sfx-size shownPair); the GM ticks "on" and saves. Before the fix the window wrote only the keys whose shown value changed
   (sfxOn*), and only where they differed from the stored value: the switch was already stored on, so nothing was written and the group
   stayed off ("Saved." and still off). The tabs' controls and the macro api go through sfx-size pairWrites, which writes the size too;
   the window now asks the same rule (sfx-prefs saveWrites). Pure: no Foundry.
   Run: node dev/sfx-table-save.test.mjs */
import * as PF from "../scripts/sfx/sfx-prefs.mjs";
import { SIZE_SETTING, ON_SETTING, stepWith } from "../scripts/sfx/sfx-size.mjs";

let n = 0, bad = 0;
const ok = (c, m) => { n++; if ( !c ) { bad++; console.log("FAIL", m); } };

/** the world store: raw stored values (a key not stored reads its default) */
const world = (o) => (k) => (k in o ? o[k] : PF.TABLE[k]?.def);
/** what the window's Save writes today (sfx-table-ui #save), given the stored world and the form `next` filled from `base` */
function saveNow(get, next, base) {
  const mine = PF.changedKeys(next, base), out = {};
  if ( typeof PF.saveWrites === "function" ) return PF.saveWrites(next, mine, get);
  for ( const k of mine ) if ( next[k] !== PF.clean(k, get(k)) ) out[k] = next[k];
  return out;
}
const apply = (store, w) => ({ ...store, ...w });
const stepOfStore = (store, g) => stepWith(world(store)(ON_SETTING[g]), world(store)(SIZE_SETTING[g]), g);

for ( const g of ["destruction", "fire", "weather", "tokens"] ) {
  // (a world from before MAPSWITCH: the group's size stored 0, its switch never stored = on)
  for ( const onStored of [undefined, true, false] ) {
    const store = { [SIZE_SETTING[g]]: 0, ...(onStored === undefined ? {} : { [ON_SETTING[g]]: onStored }) };
    const base = PF.shownOf(world(store));
    ok(base[ON_SETTING[g]] === false, `${g} on=${onStored}: a stored size 0 shows switched off`);
    // the GM ticks "on" (the slider left at today's size) and saves
    const next = { ...base, [ON_SETTING[g]]: true };
    const after = apply(store, saveNow(world(store), next, base));
    ok(stepOfStore(after, g) === 2, `${g} on=${onStored}: ticked on + Save letters at today's size (got step ${stepOfStore(after, g)})`);
    ok(PF.shownOf(world(after))[ON_SETTING[g]] === true, `${g} on=${onStored}: the window shows it on after Save`);
    // the GM ticks on and moves the slider to 3
    const next3 = { ...base, [ON_SETTING[g]]: true, [SIZE_SETTING[g]]: 3 };
    const after3 = apply(store, saveNow(world(store), next3, base));
    ok(stepOfStore(after3, g) === 3, `${g} on=${onStored}: on + size 3 saves step 3 (got ${stepOfStore(after3, g)})`);
  }
  // an ordinary group: switch off and back, size change: only the keys that differ are written
  const store = { [SIZE_SETTING[g]]: 2, [ON_SETTING[g]]: true }, base = PF.shownOf(world(store));
  const w = saveNow(world(store), { ...base, [ON_SETTING[g]]: false }, base);
  ok(JSON.stringify(w) === JSON.stringify({ [ON_SETTING[g]]: false }), `${g}: switching off writes the switch alone (${JSON.stringify(w)})`);
  const w2 = saveNow(world(store), { ...base, [SIZE_SETTING[g]]: 3 }, base);
  ok(JSON.stringify(w2) === JSON.stringify({ [SIZE_SETTING[g]]: 3 }), `${g}: a size change writes the size alone (${JSON.stringify(w2)})`);
  // a key the GM did not touch is never written (BUGFIX5), even when the store differs from the form
  const w3 = saveNow(world({ ...store, sfxLayer: "top" }), { ...base, [SIZE_SETTING[g]]: 1 }, base);
  ok(!("sfxLayer" in w3), `${g}: an untouched row is not written back`);
}
// other keys as before
{
  const base = PF.shownOf(world({})), w = saveNow(world({}), { ...base, sfxLayer: "top", sfxImpact: false }, base);
  ok(w.sfxLayer === "top" && w.sfxImpact === false && Object.keys(w).length === 2, `plain keys written as edited (${JSON.stringify(w)})`);
}

console.log(bad ? `sfx-table-save: ${bad} of ${n} failed` : `sfx-table-save: ${n} checks passed`);
process.exitCode = bad ? 1 : 0;
