/**
 * THE DENT'S SHAPE (pure, no PIXI; dev/destruction-depthshape.test.mjs): what a depth reader (moinens-map-parallax, its
 * dev/destruction.md) needs to lower the ground exactly where the damage is DRAWN, not where the brush went. Nothing here is
 * recomputed: it is read from what the bake already made.
 *
 * - dentOf: once per area, when display.build has its atlas (the only moment every area's pixels are sure to be on the page): its
 *   COVER (its own pixels: the torn outline everything else follows, core.mjs) and the pieces that stay at the surface - the plates
 *   that are not chips and did not sink (z0 >= 0: cracked plates that stay, the heaved plates of a crater's lip; a cave-in's slumping
 *   plates and the chips on the floor sink with it), the heaved ones (z0 > 0) marked as the LIP. Only for the kinds that open the
 *   ground (OPEN): scorch, cracks and tears are marks drawn over what lies under them (substrate.mjs), they never fill a hole in.
 *   One byte per art pixel of its rect, kept with the area (its atlas may be let go later: freeAtlas).
 * - rasterDent: the dents of the areas in draw order inside an art px rect, as mask bytes (model.mjs: level bits 0-1, type bits 2-4;
 *   a later area wins where it lies, an erase stroke clears, like the composite mask) plus PLATE / LIP bits. An area without its
 *   pixels (a composite shell) falls back to its stroke's painted cells.
 */
import { byteOf, TYPES, K } from "./model.mjs";
import { levelAt } from "./substrate.mjs";

/** Bits of a dent byte (dentOf) and of a raster byte above the mask byte (rasterDent). */
export const DENT = Object.freeze({ COVER: 1, PLATE: 2, LIP: 4 });
export const RASTER = Object.freeze({ PLATE: 32, LIP: 64 });
/** The kinds that open the ground (the others draw over what is under them). */
export const OPEN = Object.freeze(["blast", "collapse", "flood"]);

/**
 * An area's dent from its atlas. `buf` RGBA atlas `W` wide; `cover` { sx, sy (atlas px), w, h, x, y (art px) }; `pieces` [{ sx, sy, w,
 * h, x, y (art px of its top-left at rest), chip, z0 }]. null for a kind that does not open the ground or an area without a cover.
 * @returns {{x, y, w, h, px: Uint8Array}|null}  art px rect and DENT bits per pixel
 */
export function dentOf(type, buf, W, cover, pieces = []) {
  if ( !OPEN.includes(type) || !cover || !buf ) return null;
  const plates = pieces.filter((p) => !p.chip && p.z0 >= 0 && p.w > 0 && p.h > 0);
  let x0 = cover.x, y0 = cover.y, x1 = cover.x + cover.w, y1 = cover.y + cover.h;
  for ( const p of plates ) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x + p.w); y1 = Math.max(y1, p.y + p.h); }
  const w = x1 - x0, h = y1 - y0, px = new Uint8Array(w * h);
  const lay = (s, bit, cut) => {
    for ( let y = 0; y < s.h; y++ ) {
      const src = ((s.sy + y) * W + s.sx) * 4 + 3, dst = (s.y - y0 + y) * w + s.x - x0;
      for ( let x = 0; x < s.w; x++ ) if ( buf[src + x * 4] >= cut ) px[dst + x] |= bit;
    }
  };
  lay(cover, DENT.COVER, 1);
  for ( const p of plates ) lay(p, p.z0 > 0 ? DENT.PLATE | DENT.LIP : DENT.PLATE, 128);
  return { x: x0, y: y0, w, h, px };
}

/**
 * The raster of art px rect `r` {x0, y0, x1, y1} (x1 / y1 exclusive) from `list` in draw order:
 *   { dent, type, obj }   an area with its dent (obj: its stroke as destruction.mjs objectsIn gives it, for its level per pixel)
 *   { type, obj }         an area without one: its stroke's painted cells (K x K art px each)
 *   { erase: { x, y, w, h, data } }   an erase stroke (RGBA, alpha = erased)
 * @returns {Uint8Array} (x1 - x0) * (y1 - y0) bytes: mask byte | RASTER bits
 */
export function rasterDent(r, list) {
  const RW = r.x1 - r.x0, RH = r.y1 - r.y0, out = new Uint8Array(Math.max(0, RW) * Math.max(0, RH));
  if ( !(RW > 0 && RH > 0) ) return out;
  const span = (x, y, w, h) => ({ ax0: Math.max(r.x0, x), ay0: Math.max(r.y0, y), ax1: Math.min(r.x1, x + w), ay1: Math.min(r.y1, y + h) });
  for ( const it of list ) {
    if ( it.erase ) {
      const e = it.erase, s = span(e.x, e.y, e.w, e.h);
      for ( let ay = s.ay0; ay < s.ay1; ay++ ) for ( let ax = s.ax0; ax < s.ax1; ax++ ) if ( e.data[((ay - e.y) * e.w + ax - e.x) * 4 + 3] ) out[(ay - r.y0) * RW + ax - r.x0] = 0;
      continue;
    }
    const t = TYPES.indexOf(it.type);
    if ( t < 0 || !OPEN.includes(it.type) || !it.obj ) continue;
    const o = it.obj, d = it.dent;
    if ( !d ) {
      // (no pixels: the stroke's painted cells, as the mask has them)
      const b = o.bytes; if ( !b ) continue;
      const s = span(o.x0 * K, o.y0 * K, o.w * K, o.h * K);
      for ( let ay = s.ay0; ay < s.ay1; ay++ ) for ( let ax = s.ax0; ax < s.ax1; ax++ ) {
        const l = b[(Math.floor(ay / K) - o.y0) * o.w + Math.floor(ax / K) - o.x0] & 3;
        if ( l ) out[(ay - r.y0) * RW + ax - r.x0] = byteOf(l, t);
      }
      continue;
    }
    const s = span(d.x, d.y, d.w, d.h);
    for ( let ay = s.ay0; ay < s.ay1; ay++ ) for ( let ax = s.ax0; ax < s.ax1; ax++ ) {
      const v = d.px[(ay - d.y) * d.w + ax - d.x]; if ( !v ) continue;
      const q = (ay - r.y0) * RW + ax - r.x0;
      if ( v & DENT.COVER ) out[q] = byteOf(levelAt(o, ax, ay, K), t);
      // a plate stays at the surface only over a hole (a chip of it on intact ground changes nothing); a heaved one is the lip
      if ( v & DENT.PLATE && out[q] & 31 ) out[q] |= RASTER.PLATE;
      if ( v & DENT.LIP ) out[q] |= RASTER.LIP;
    }
  }
  return out;
}
