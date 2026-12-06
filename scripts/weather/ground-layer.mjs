/**
 * THE WEATHER'S GROUND LAYER: one container in the primary group (sortLayer 252, elevation 0) holding every weather pass that lies
 * ON the map: the ground (wet ground, puddles, snow cover, sand drifts and streamers, wind combing, every tint; display.mjs, 252),
 * the rain's splashes (253) and the cloud shadows (clouds.mjs, 254), in that order; a tornado's ground (252, after the weather's
 * ground and puddles) and its marks (252.5; tornado.mjs) too. Nothing else of the primary group sorts between 252 and 254.
 *
 * Why one container: another module may lay the whole layer on its map's surface with ONE filter (moinens-map-parallax drape.mjs, a
 * read-only link: api.weather.depthLink v1, weather.mjs). Such a filter draws the layer into its own texture, where the weather blend
 * (dst x k + add, display.mjs blendMode) has no frame under it. So while the container carries a filter, its passes write the same
 * look LINEARLY: (add, 1 - k) with premultiplied "over" blending (the uniform uPm of their programs; dst x k + add = dst x (1 - a) +
 * add with a = 1 - k), and the filter's result is laid over the frame with blendModePm (the same "over", the frame's alpha kept). No
 * filter: the passes draw as ever (uPm 0, the weather blend). The switch is read when the container renders (no listener, no cost).
 */
import { blendMode } from "./display.mjs";

const PM = "MM_WEATHER_PM";
/** The premultiplied "over" with the destination's alpha kept (ONE, ONE_MINUS_SRC_ALPHA; alpha ZERO, ONE), registered once per renderer. */
export function blendModePm() {
  const r = canvas.app.renderer, gl = WebGL2RenderingContext, modes = r.state.blendModes;
  let pos = PIXI.BLEND_MODES[PM];
  if ( pos === undefined || !modes[pos] || modes[pos][1] !== gl.ONE_MINUS_SRC_ALPHA || modes[pos][2] !== gl.ZERO ) {
    pos = modes.push([gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE, gl.FUNC_ADD, gl.FUNC_ADD]) - 1;
    PIXI.BLEND_MODES[PM] = pos; PIXI.BLEND_MODES[pos] = PM;
    const pm = PIXI.utils.premultiplyBlendMode;
    if ( pm?.[0] && pm?.[1] ) { pm[0][pos] = pos; pm[1][pos] = pos; }
  }
  return pos;
}

let layer = null;

/** Is the layer filtered now (a filter that will run)? */
const filtered = (c) => !!c.filters?.length && c.filters.some((f) => f && f.enabled !== false);

function make() {
  const c = new PIXI.Container();
  c.eventMode = "none";
  Object.assign(c, { elevation: 0, sortLayer: 252, sort: 0, _lastSortedIndex: 0 });
  c.pm = false;
  c.switches = 0;
  const render = c.render;
  c.render = function(renderer) {
    const pm = filtered(this);
    if ( pm !== this.pm ) setPm(this, pm);
    return render.call(this, renderer);
  };
  canvas.primary.addChild(c);
  return c;
}

/** The passes' writing mode: linear premultiplied (pm) or the weather blend. */
function setPm(c, pm) {
  c.pm = pm; c.switches++;
  const bm = pm ? PIXI.BLEND_MODES.NORMAL : blendMode();
  for ( const m of c.children ) {
    if ( m.state ) m.state.blendMode = bm;
    if ( m.shader?.uniforms ) m.shader.uniforms.uPm = pm ? 1 : 0;
  }
}

/** The layer (made in the primary group on first use; again after a scene change tore it down). */
export function groundLayer() {
  if ( !layer || layer.destroyed || layer.parent !== canvas.primary ) {
    if ( layer && !layer.destroyed ) layer.destroy({ children: false });
    layer = make();
  }
  return layer;
}

/** Put mesh `m` (with its sortLayer 252..254) into the layer, in sortLayer order; it takes the layer's current writing mode. */
export function addToGround(m) {
  const c = groundLayer();
  let i = 0;
  while ( i < c.children.length && (c.children[i].sortLayer ?? 0) <= (m.sortLayer ?? 0) ) i++;
  c.addChildAt(m, i);
  if ( c.pm ) { if ( m.state ) m.state.blendMode = PIXI.BLEND_MODES.NORMAL; if ( m.shader?.uniforms ) m.shader.uniforms.uPm = 1; }
  return c;
}

/** A pass left the layer (its display is destroyed): the layer goes too once it is empty. */
export function leftGround() {
  if ( layer && !layer.destroyed && !layer.children.length ) {
    layer.parent?.removeChild(layer);
    layer.destroy({ children: false });
    layer = null;
  }
}

/** For the link: the layer while something in it is drawn this frame, else null (nothing to lay on a surface). */
export function groundShown() {
  if ( !layer || layer.destroyed || layer.parent !== canvas.primary || !layer.visible ) return null;
  for ( const m of layer.children ) if ( m.visible && !m.destroyed ) return layer;
  return null;
}

/** Tests and status: the layer's state. */
export const groundStatus = () => (layer && !layer.destroyed ? { children: layer.children.length, pm: layer.pm, switches: layer.switches, filtered: filtered(layer) } : null);
