import * as Model from "./model.mjs";
import * as Timed from "./timed-core.mjs";
import { PR_KEYS, PR_BOOLS, MATERIALS } from "../presets/core.mjs";

/**
 * STRIKES: the public entry for OTHER MODULES (`api.destruction.strike`): "here, this kind and cause, this size, from this way, at this
 * moment". It paints ordinary timed strokes through the layer's own paintStroke, exactly as a preset firing does (presets/write.mjs),
 * so every client holds a mark until its moment and opens it then. Pure rules here, the layer is handed in (makeStrikes).
 *   strike(list, { by })   list: one mark or several (written in ONE scene update):
 *       points   [[x, y, ms, r, level], ...] scene px, ms after the mark's start, r in GRID SQUARES, level 1..3: one stroke however many
 *       type     Model.TYPES; cause Model.CAUSES; pr the stroke's own look (as a preset pins it)
 *       dir      [dx, dy] the way it came (px, any length): the stroke's start and end lie along it
 *       inMs     ms from now until it opens (default 0; at most AHEAD)
 *       by       a name [\w-]{1,28}: whose marks these are. The brush's undo leaves them alone (as a preset's), clearStrikes takes them away
 *     -> the ids ([] when nothing could be written: not a GM, no scene on this screen, no usable mark)
 *     A mark enters silently (isLent): whoever asked for it brings the sound and the picture of the blow.
 *   strikes(by)            the marks of that name on the scene on this screen: [{ id, x, y, r (squares), level, type, at }], oldest first
 *   withdraw(ids, { by })  take marks of that name away again (a play that was cut off before its contact; the oldest of too many)
 *   clearStrikes(by)       all of them. What the GM painted and what presets fired stays
 */
export const LINK = 1, AHEAD = 30000, MOST = 40, POINTS = 64;
const num = Number.isFinite, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** The `ps` of a name's marks (a firing id is 12 letters without a "by-": the two never meet). */
export const ownerOf = (by) => (typeof by === "string" && /^[\w-]{1,28}$/.test(by) ? `by-${by}` : null);

/** Is this stored stroke a mark another module asked for? It enters without a sound word or an impact frame of ours (sfx/sfx.mjs). */
export const isLent = (ob) => typeof ob?.ps === "string" && ob.ps.startsWith("by-");

const cleanLook = (pr) => {
  if ( !pr || typeof pr !== "object" ) return null;
  const out = {};
  for ( const [k, [lo, hi]] of Object.entries(PR_KEYS) ) if ( num(pr[k]) ) out[k] = clamp(pr[k], lo, hi);
  for ( const k of PR_BOOLS ) if ( typeof pr[k] === "boolean" ) out[k] = pr[k];
  if ( MATERIALS.includes(pr.material) ) out.material = pr.material;
  return out;
};
/** One mark -> the layer's paint call, or null. env { grid (px), rect, now (shared ms) } */
export function specOf(m, ps, { grid, rect, now }) {
  if ( !m || !Model.TYPES.includes(m.type) || !Array.isArray(m.points) ) return null;
  const inside = ([x, y]) => x >= rect.x && y >= rect.y && x <= rect.x + rect.width && y <= rect.y + rect.height;
  const P = m.points.filter((p) => Array.isArray(p) && num(p[0]) && num(p[1]) && num(p[3]) && p[3] > 0 && inside(p)).slice(0, POINTS)
    .map(([x, y, ms, r, lv]) => [x, y, num(ms) ? Math.max(0, Math.round(ms)) : 0, clamp(r, 0.02, 6) * grid, clamp(Math.round(num(lv) ? lv : 1), 1, 3)]).sort((a, b) => a[2] - b[2]);
  if ( !P.length ) return null;
  const at = Math.round(now + clamp(num(m.inMs) ? m.inMs : 0, 0, AHEAD) + P[0][2]);
  const out = { discs: P.map(([x, y, , r, l]) => [x, y, r, l]), type: m.type, cause: Model.causeOf(m.cause), pr: cleanLook(m.pr), at, ps };
  const l = Array.isArray(m.dir) && num(m.dir[0]) && num(m.dir[1]) ? Math.hypot(...m.dir) : 0;
  // (many points: the entry runs along them, each opens at its own ms - as a gun preset's lane; one point with a way: its start and end)
  // (only a stroke that follows its path opens point after point (entry-clock.mjs `simul`): said here for the stroke itself, whatever the scene's
  // brush is set to, unless whoever asked said otherwise)
  if ( P.length > 1 ) { out.path = P.map(([x, y, ms]) => [x, y, ms - P[0][2]]); if ( out.pr?.directional === undefined ) out.pr = { ...out.pr, directional: P.at(-1)[2] > P[0][2] }; }
  else if ( l > 0 ) { const [x, y, , r] = P[0], u = m.dir[0] / l, v = m.dir[1] / l; out.a = [x - u * r * 0.5, y - v * r * 0.5]; out.b = [x + u * r * 0.5, y + v * r * 0.5]; }
  return out;
}
/** What lies there of one name, out of the layer's strokes. S { objects, mpx }, rect: the scene, grid px */
export function marksOf(S, ps, rect, grid) {
  return (S?.objects ?? []).filter((o) => !o.k && o.ps === ps).map((o) => ({ id: o.id, x: rect.x + (o.x0 + o.w / 2) * S.mpx, y: rect.y + (o.y0 + o.h / 2) * S.mpx,
    r: Math.max(o.w, o.h) * S.mpx / 2 / grid, level: Model.objBytes(o).reduce((m, b) => Math.max(m, b & 3), 0), type: Model.TYPES[o.t], at: Timed.cleanAt(o.at) }));
}

/** host: { ready() (a GM with a scene), state(), rect(), grid(), now(), id(), paint(spec), remove(ids), save() } */
export function makeStrikes(host) {
  const ids = (by) => new Set(marksOf(host.state(), ownerOf(by), host.rect(), host.grid()).map((m) => m.id));
  const api = {
    link: LINK,
    async strike(list, { by } = {}) {
      const ps = ownerOf(by); if ( !ps || !host.ready() ) return [];
      const env = { grid: host.grid(), rect: host.rect(), now: host.now() }, out = [];
      for ( const m of (Array.isArray(list) ? list : [list]).slice(0, MOST) ) { const s = specOf(m, ps, env), id = s && host.paint({ ...s, id: host.id() }); if ( id ) out.push(id); }
      if ( out.length ) await host.save();
      return out;
    },
    strikes: (by) => (ownerOf(by) && host.state() ? marksOf(host.state(), ownerOf(by), host.rect(), host.grid()) : []),
    async withdraw(list, { by } = {}) {
      if ( !ownerOf(by) || !host.ready() || !host.state() ) return 0;
      const mine = ids(by), n = host.remove((Array.isArray(list) ? list : [list]).filter((id) => mine.has(id))); if ( n ) await host.save(); return n;
    },
    clearStrikes: (by) => api.withdraw([...(host.state() ? ids(by) : [])], { by })
  };
  return api;
}
