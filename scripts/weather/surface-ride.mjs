/**
 * FALLING WEATHER ON A LEANING MAP (moinens-map-parallax's api.surface v1, read only when that module is active and offers gpu()).
 * Neither module needs the other: without it this file does nothing, and the passes draw with their plain programs.
 *
 * While the parallax is drawn (surface.onFrame, before each render) the rain streaks and every particle kind draw with their SURFACE
 * program variant (the plain source with lines put in, surface-glsl.mjs), which:
 *   LANDS  each drop / flake / mote on the surface where it falls: one depth fetch per instance (vertex shader) at its landing point
 *          (rain, snow) or the point under it (the rest), so a drop ends on the roof, not on the ground under the building;
 *   LEANS  it like the map: drawn L (H - ground) from its flat place, H = that surface + its own height (art px x uSH.w), L the map's
 *          lean at the drawn point (core.mjs leanAt; the forward solve of the map's march): a drop leans more the higher it is;
 *   HIDES  every fragment behind a higher surface: SURF_TAPS depth fetches along the view ray above it (the map's march, cut short);
 *          approximate (a thin occluder between the taps can be missed), owner-approved 2026-12-03.
 * The splashes and everything else on the ground are laid on the surface by the parallax's drape of the ground layer (ground-layer.mjs).
 * The variants are linked in the background first (gl-warm.mjs; with the scene's arrival, or alone once the weather's own warm-up is
 * over); until then, and whenever the parallax stops (onFrame(null)), the
 * plain programs draw, exactly as without the parallax.
 */
import { surfaceSources } from "./surface-glsl.mjs";
import { warmPrograms, warming, warmingCount } from "../gl-warm.mjs";

export const PX_ID = "moinens-map-parallax";
/** Frames without any other background link before the variants' own starts. */
const WARM_CALM = 30;
let progs = null;
/** The two variant programs (rain, particles; surface-glsl.mjs). */
export function surfacePrograms() {
  if ( !progs ) {
    const S = surfaceSources();
    progs = { rain: PIXI.Program.from(S.rain[0], S.rain[1], "moinen-maps-weather-rain-surf"), part: PIXI.Program.from(S.part[0], S.part[1], "moinen-maps-weather-part-surf") };
  }
  return [progs.rain, progs.part];
}

/** moinens-map-parallax's surface api when it is active and offers what this needs (v1 with gpu()), else null. */
export function parallaxSurface() {
  const m = game.modules.get(PX_ID);
  const s = m?.active ? m.api?.surface : null;
  return s && s.version === 1 && typeof s.gpu === "function" && typeof s.onFrame === "function" ? s : null;
}

/** The uniforms the variants read (also set on the plain programs' uniform objects, where they are unused). */
export const surfUniforms = () => ({ uSDepth: PIXI.Texture.WHITE, uSMap: new Float32Array([0, 0, 1, 1]), uSLean: new Float32Array(4), uSH: new Float32Array(4), uSZoom: 1 });

/** The surface uniforms (SURF_GLSL) of uniforms object `u` from the parallax's gpu() `g` this frame (art px `ap`, grid px `grid`). */
export function setSurfUniforms(u, g, ap, grid) {
  u.uSDepth = g.depth;
  u.uSMap[0] = g.map[0]; u.uSMap[1] = g.map[1]; u.uSMap[2] = 1 / Math.max(1e-6, g.map[2]); u.uSMap[3] = 1 / Math.max(1e-6, g.map[3]);
  u.uSLean[0] = g.cx; u.uSLean[1] = g.cy; u.uSLean[2] = g.kz; u.uSLean[3] = g.cap;
  u.uSH[0] = g.ground; u.uSH[1] = g.lo; u.uSH[2] = g.hMax; u.uSH[3] = g.perSquare * ap / grid;
  u.uSZoom = Math.abs(canvas.stage.scale.x) || 1;
}

/**
 * One display's ride. `meshes()` = the meshes that may ride ([mesh, "rain" | "part"]). Returns { stop(), status() } or null when
 * the parallax module offers nothing.
 */
export function createSurfaceRide(meshes, { grid, ap }) {
  const S = parallaxSurface();
  if ( !S ) return null;
  const st = { frames: 0, on: false, ready: false, swaps: 0, ms: 0 };
  const plain = new Map(), variant = new Map();
  let warmed = null, dead = false;
  const uid = () => canvas.app.renderer.CONTEXT_UID;
  const linked = () => !!progs && progs.rain.glPrograms?.[uid()] && progs.part.glPrograms?.[uid()] && !warming(progs.rain) && !warming(progs.part);
  let calm = 0;
  /** The variants' background link starts once nothing else is linking for WARM_CALM frames in a row (not inside the weather's own
   * warm-up burst: see weather.mjs programsOf). */
  function warm() {
    if ( warmed ) return;
    calm = warmingCount() ? 0 : calm + 1;
    if ( calm < WARM_CALM && !surfacePrograms().every((p) => p.glPrograms?.[uid()]) ) return;
    const list = surfacePrograms();
    warmed = warmPrograms(list, () => !dead && canvas.ready).catch(() => {});
  }
  function use(on) {
    if ( on === st.on ) return;
    st.on = on; st.swaps++;
    for ( const [m, kind] of meshes() ) {
      if ( !m || m.destroyed ) continue;
      if ( on ) {
        if ( !plain.has(m) ) plain.set(m, m.shader);
        let v = variant.get(m);
        if ( !v ) { v = new PIXI.Shader(kind === "rain" ? progs.rain : progs.part, m.shader.uniforms); variant.set(m, v); }
        m.shader = v;
      } else if ( plain.has(m) ) m.shader = plain.get(m);
    }
  }
  const off = S.onFrame((surf) => {
    if ( dead ) return;
    const t0 = performance.now();
    const g = surf?.gpu?.() ?? null;
    if ( !g ) { use(false); return; }
    warm();
    if ( !linked() ) { use(false); return; }
    st.ready = true;
    for ( const [m] of meshes() ) if ( m && !m.destroyed ) setSurfUniforms(m.shader.uniforms, g, ap(), grid());
    use(true);
    st.frames++; st.ms += performance.now() - t0;
  });
  return {
    /** The display rebuilt its meshes: forget the old shaders (the next frame makes the new ones). */
    reset() { const was = st.on; use(false); st.on = false; plain.clear(); for ( const v of variant.values() ) v.destroy?.(); variant.clear(); st.on = false; return was; },
    stop() { dead = true; use(false); off(); plain.clear(); for ( const v of variant.values() ) v.destroy?.(); variant.clear(); },
    status: () => ({ ...st })
  };
}
