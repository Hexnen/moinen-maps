/**
 * THE MAP'S ELEMENTS FOR A DEPTH PARALLAX (read-only link: api.parallaxLink v1; reader: moinens-map-parallax, its scripts/maps.mjs
 * and dev/maps-elements.md). The pattern of the destruction's and the weather's depthLink v1: moinen-maps only SAYS what it draws and
 * how it lies on the map; the parallax module decides what to do with it. Without such a reader nothing here is ever read: a
 * registration is one Map entry, no listener, no per-frame work.
 *
 * Three kinds of entries, each a display object this module drew on the canvas:
 *   drape(obj, opts)   lies FLAT on the map (painted on its surface): districts, roads, water, the zones, the fire's bed and flames...
 *                      The reader may put ONE container-mode filter on `obj` (and gives back its own filters / filterArea when it
 *                      takes it off). opts:
 *                        id       a name (status, tests)
 *                        bounds   () => scene px rect {x, y, w, h} that `obj` may draw in, or null when it draws nothing; omitted =
 *                                 the scene rect. Asked again only when the camera or `rev` changes.
 *                        screen   true: the reader takes the whole screen (things that move every frame: cars, fire, effects)
 *                        rev      () => anything; a change means `bounds` changed
 *                        blend    the blend of its children when it is not NORMAL only (see below): "add" = some children ADD
 *                                 (the reader keeps their light additive), "multiply" = every child is a MULTIPLY of the map (the
 *                                 reader lays the result with MULTIPLY)
 *                        glow     true: it gives its own light (flames, lit windows, effects): laid on the surface but not
 *                                 shaded by a light of the reader (a cursor light darkens what lies outside it)
 *   stand(obj, at)     STANDS at one ground point like a token (a billboard: a pin): `at()` = that point {x, y} in scene px. The
 *                      reader moves `obj` rigidly (its pivot) by the shift the map's surface at that point is drawn with.
 *   follow(obj, token) belongs to a token (its drop shadow, ghost, carry dust, submerge veil, board pill): the reader gives `obj`
 *                      the shift it gives that token (a Token or its id), whatever height the token stands at.
 * A destroyed object leaves its list by itself; forget(obj) takes it out earlier. `rev()` changes with every change of the lists.
 * The reader owns `obj.pivot` of stand / follow entries while the parallax is drawn (none of them uses its pivot otherwise) and puts
 * it back to 0 when it stops.
 * Published as api.parallaxLink by main.mjs.
 */
const DRAPES = new Map(), STANDS = new Map(), FOLLOWS = new Map();
let rev = 0;

function track(list, obj, entry) {
  if ( !obj || obj.destroyed ) return obj;
  const had = list.has(obj);
  list.set(obj, entry);
  rev++;
  if ( !had ) obj.once?.("destroyed", () => forget(obj));
  return obj;
}

/** `obj` lies flat on the map (see the header). Returns `obj`. */
export const drape = (obj, opts = {}) => track(DRAPES, obj, { id: String(opts.id ?? "drape"), bounds: opts.bounds ?? null, screen: !!opts.screen, rev: opts.rev ?? null, blend: opts.blend ?? null, glow: !!opts.glow });
/** `obj` stands at the ground point `at()` (see the header). Returns `obj`. */
export const stand = (obj, at, id = "stand") => track(STANDS, obj, { id, at });
/** `obj` rides with token `token` (a Token or its id; see the header). Returns `obj`. */
export const follow = (obj, token, id = "follow") => track(FOLLOWS, obj, { id, token: typeof token === "string" ? token : token?.id ?? token?.document?.id ?? null });

/** `obj` out of every list (it stays as it is). */
export function forget(obj) {
  let n = 0;
  for ( const L of [DRAPES, STANDS, FOLLOWS] ) if ( L.delete(obj) ) n++;
  if ( n ) rev++;
}

const live = (L) => { for ( const o of L.keys() ) if ( o.destroyed ) L.delete(o); return L; };

/** The link (frozen, version 1). The Maps are read-only for the reader: entries [obj, opts]. */
export const parallaxLink = Object.freeze({
  v: 1,
  rev: () => rev,
  drapes: () => live(DRAPES),
  stands: () => live(STANDS),
  follows: () => live(FOLLOWS)
});
