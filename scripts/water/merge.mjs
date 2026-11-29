import { equal } from "../flag-diff.mjs";

/**
 * THREE-WAY MERGE of a water set (bughunt round 5): a save of this page while another client's save was kept back (a brush stroke,
 * a rod drag or a save timer was running: water.mjs holdLoad / own-write.mjs saveGate) is laid onto the scene's FRESH set, carrying
 * only what this page changed since it last read or wrote the set (`base`): the masks pixel by pixel, the settings key by key, the
 * rods rod by rod. Neither side's paint, settings or rods are lost (the same pixel / setting changed on both: this page's wins).
 * Pure: the sets are decoded ({ px, w, h, enabled, params, masks }), `resample(S, px)` is the model's (node-tested in
 * dev/water-merge.test.mjs).
 */

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

/** The set as it is now, copied (what a later merge compares this page's changes with). */
export function snapshot(S) {
  if ( !S ) return null;
  return { px: S.px, w: S.w, h: S.h, enabled: S.enabled !== false, params: clone(S.params ?? {}),
    masks: Object.fromEntries(Object.entries(S.masks ?? {}).map(([k, m]) => [k, m.slice()])) };
}

/** `ours` laid onto `theirs`: what `ours` changed against `base`. */
export function mergeSet(base, ours, theirs, { resample, layers = Object.keys(ours.masks) } = {}) {
  if ( !theirs ) return ours;
  if ( !base ) return ours;
  // one grid for all three: this page's art-pixel size when it changed it, else the scene's (nearest neighbour both ways, so a pixel
  // this page did not touch resamples the same in `ours` and in `base`)
  const px = ours.px !== base.px ? ours.px : theirs.px;
  const at = (S) => (S.px === px || !resample ? S : resample(S, px));
  const B = at(base), O = at(ours), T = at(theirs);
  const masks = {};
  for ( const l of layers ) {
    const t = T.masks[l], o = O.masks[l], b = B.masks[l];
    const out = t ? t.slice() : new Uint8Array(O.w * O.h);
    if ( o && b && o.length === out.length && b.length === out.length ) {
      for ( let i = 0; i < out.length; i++ ) if ( o[i] !== b[i] ) out[i] = o[i];
    } else if ( o && o.length === out.length ) out.set(o);
    masks[l] = out;
  }
  return { ...theirs, px: T.px, w: T.w, h: T.h, masks, enabled: ours.enabled !== base.enabled ? ours.enabled : theirs.enabled,
    params: mergeParams(base.params ?? {}, ours.params ?? {}, theirs.params ?? {}) };
}

/** Settings key by key; the rods (`guides`) rod by rod when both sides changed them. */
export function mergeParams(base, ours, theirs) {
  const out = {};
  for ( const k of new Set([...Object.keys(theirs), ...Object.keys(ours), ...Object.keys(base)]) ) {
    const mine = !equal(ours[k], base[k]);
    let v;
    if ( !mine ) v = theirs[k];
    else if ( k === "guides" && !equal(theirs[k], base[k]) ) v = mergeGuides(base[k], ours[k], theirs[k]);
    else v = ours[k];
    if ( v !== undefined ) out[k] = clone(v);
  }
  return out;
}

/**
 * The rods: an array whose branches name their parent by its 1-based index, with no ids, so a rod is known by what it is (its points,
 * kind, place on its parent and its parent's own signature). Rods this page removed (or changed: a drag) are taken out of the scene's
 * list where it still holds them; the rods this page added (or the changed ones) go in at the place of the rod they replace, else at
 * the end; the parent indexes are rebuilt. A rod both sides changed ends up twice (both edits survive; the GM removes one).
 */
export function mergeGuides(base, ours, theirs) {
  const B = Array.isArray(base) ? base : [], O = Array.isArray(ours) ? ours : [], T = Array.isArray(theirs) ? theirs : [];
  const sB = sigs(B), sO = sigs(O), sT = sigs(T);
  // this page's unchanged rods use up the base's; what is left of the base was removed (or changed) here
  const left = new Map();
  sB.forEach((s, i) => { if ( !left.has(s) ) left.set(s, []); left.get(s).push(i); });
  const added = [];
  sO.forEach((s, j) => { const l = left.get(s); if ( l?.length ) l.shift(); else added.push(j); });
  const removedBase = new Set([...left.values()].flat());
  // the scene's list, without the rods removed here
  const entries = T.map((r, i) => ({ rod: r, from: "t", i, alive: true }));
  const placeOfBase = new Map();          // base index -> the entry it was in the scene's list
  for ( const bi of [...removedBase].sort((a, b) => a - b) ) {
    const e = entries.find((x, i) => x.alive && sT[i] === sB[bi]);
    if ( e ) { e.alive = false; placeOfBase.set(bi, e); }
  }
  // this page's new / changed rods: in place of the rod they replace (same index in base and here), else at the end
  const ofOurs = new Map();
  const tail = [];
  for ( const j of added ) {
    const e = { rod: O[j], from: "o", i: j, alive: true };
    ofOurs.set(j, e);
    const p = removedBase.has(j) ? placeOfBase.get(j) : null;
    if ( p && !p.replaced ) { p.replaced = e; } else tail.push(e);
  }
  const list = [];
  for ( const e of entries ) { if ( e.alive ) list.push(e); else if ( e.replaced ) list.push(e.replaced); }
  list.push(...tail);
  // parents: the scene's rods point into the scene's list, this page's into its own
  const byT = (i) => { const e = entries[i]; if ( !e ) return null; return e.alive ? e : (e.replaced ?? null); };
  const byO = (j) => {
    if ( ofOurs.has(j) ) return ofOurs.get(j);
    const k = sT.findIndex((s, i) => s === sO[j] && entries[i].alive);
    return k >= 0 ? entries[k] : null;
  };
  const index = new Map(list.map((e, k) => [e, k + 1]));
  return list.map((e) => {
    const r = clone(e.rod);
    if ( r.parent ) {
      const par = e.from === "t" ? byT(r.parent - 1) : byO(r.parent - 1);
      const k = par && index.get(par);
      if ( k && k !== index.get(e) ) r.parent = k; else { delete r.parent; delete r.at; }
    }
    return r;
  });
}

/** Each rod's signature (its parent's included, not its parent's index). */
function sigs(list) {
  const memo = new Array(list.length);
  const sig = (i, depth = 0) => {
    if ( memo[i] !== undefined ) return memo[i];
    const r = list[i] ?? {};
    const par = r.parent && depth < 16 && list[r.parent - 1] && r.parent - 1 !== i ? sig(r.parent - 1, depth + 1) : null;
    const s = JSON.stringify([r.pts ?? null, r.kind ?? null, r.parent ? (r.at ?? 0) : null, par]);
    memo[i] = s;
    return s;
  };
  return list.map((_, i) => sig(i));
}
