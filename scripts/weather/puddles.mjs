/**
 * THE PUDDLE PASS: reflections, rain rings and light glints ON the puddles the ground pass draws (puddle-glsl.mjs for the look).
 * One mesh in the weather's ground layer right after the ground (sortLayer 252, before the splashes: ground-layer.mjs), so the
 * parallax's drape lays it on the map with the rest of the ground. Its reflection is cached per art cell like the ground (cells.mjs).
 *
 * The client's setting `weatherPuddles` (weather.mjs puddleMode): "off" (no pass: the puddles as before), "simple" (the sky, rings,
 * lights and tokens: no depth march), "full" (+ what stands next to the puddle, from moinens-map-parallax's depth when that module
 * offers api.surface.gpu; without it "full" draws as "simple"). Performance Low caps it at "simple".
 *
 * COST: nothing while the ground is dry or the setting is off (the mesh is not visible: no draw, no cell pass, no CPU per frame).
 * Otherwise one cell pass + one show pass over the view (or one direct pass zoomed out) and, per frame on the CPU, the lights and
 * tokens near the view (a walk over the scene's light sources and tokens) and a few uniforms.
 */
import { PUDDLE_FRAG, PUDDLE_SHOW, MAX_LIGHTS, MAX_TOKENS } from "./puddle-glsl.mjs";
import { GROUND_VERT } from "./glsl.mjs";
import { CellCache, CELL_VERT, cellFrag, showFrag } from "./cells.mjs";
import { addToGround } from "./ground-layer.mjs";
import { parallaxSurface, surfUniforms, setSurfUniforms } from "./surface-ride.mjs";
import { gate } from "./model.mjs";

export const PUDDLE_MODES = ["off", "simple", "full"];
/** The look's constants: the reflection's weight in the water, the sky's share, the rain rings per rain strength (level 1..3). */
export const LOOK = { refl: 0.42, sky: 0.5, rings: [0.16, 0.32, 0.5] };
/** A light's and a token's height (grid squares): where its image lies in the water. */
export const LIGHT_SQ = 1.2, TOKEN_SQ = 1.5;

let progs = null;
/** The pass's programs: direct, cell, show (made once; linked by the weather's pre-warm, weather.mjs). */
export function puddlePrograms() {
  progs ??= [PIXI.Program.from(GROUND_VERT, PUDDLE_FRAG, "moinen-maps-weather-puddle"),
    PIXI.Program.from(CELL_VERT, cellFrag(PUDDLE_FRAG, "puddleFields", "cellPuddle"), "moinen-maps-weather-puddleCell"),
    PIXI.Program.from(GROUND_VERT, showFrag(PUDDLE_FRAG, PUDDLE_SHOW), "moinen-maps-weather-puddleShow")];
  return progs;
}

/**
 * The nearest `n` of `items` ({x, y, r} scene px, r = reach) that touch view rect v (scene px), nearest the view's centre first.
 * Pure (tests).
 */
export function nearestInView(items, v, n) {
  const cx = (v.x0 + v.x1) / 2, cy = (v.y0 + v.y1) / 2, out = [];
  for ( const it of items ) {
    if ( it.x + it.r < v.x0 || it.x - it.r > v.x1 || it.y + it.r < v.y0 || it.y - it.r > v.y1 ) continue;
    out.push([(it.x - cx) ** 2 + (it.y - cy) ** 2, it]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out.slice(0, n).map((e) => e[1]);
}

/** Average colour of rgba bytes (alpha-weighted, 0..1), or null when nothing is opaque. Pure (tests). */
export function averageRGB(px) {
  let r = 0, g = 0, b = 0, w = 0;
  for ( let i = 0; i < px.length; i += 4 ) { const a = px[i + 3] / 255; r += px[i] * a; g += px[i + 1] * a; b += px[i + 2] * a; w += a; }
  return w > 0.01 ? [r / w / 255, g / w / 255, b / w / 255] : null;
}

const GREY = [0.32, 0.32, 0.35];
const colours = new WeakMap();
let probe = null;
/** A token texture's average colour (once per base texture; a video or an unreadable image: grey). */
function tokenColour(t) {
  const bt = t.mesh?.texture?.baseTexture;
  if ( !bt ) return GREY;
  let c = colours.get(bt);
  if ( c ) return c;
  c = GREY;
  try {
    const src = bt.resource?.source;
    if ( src && !(src instanceof HTMLVideoElement) ) {
      probe ??= Object.assign(document.createElement("canvas"), { width: 6, height: 6 });
      const ctx = probe.getContext("2d", { willReadFrequently: true });
      ctx.clearRect(0, 0, 6, 6); ctx.drawImage(src, 0, 0, 6, 6);
      c = averageRGB(ctx.getImageData(0, 0, 6, 6).data) ?? GREY;
    }
  } catch { c = GREY; probe = null; }   // (a cross-origin image taints the probe for good: a new one next time)
  colours.set(bt, c);
  return c;
}

export class PuddlePass {
  /** `geom` = the ground's quad geometry (shared), `uniforms` = the common uniforms + uSky (display.mjs), `bm` = the weather blend. */
  constructor(geom, uniforms, bm) {
    const [direct, cell, show] = puddlePrograms();
    this.mesh = new PIXI.Mesh(geom, new PIXI.Shader(direct, {
      uTime: 0, uAlpha: 1, uPm: 0, uWet: 0, uPuddle: 2, uRain: 0, uRefl: new Float32Array([LOOK.refl, LOOK.sky, 0, 1]),
      uView: new Float32Array([0.5, 0.8]), uOrg: new Float32Array(4), uStageT: new Float32Array([1, 1, 0, 0]),
      uSurf: 0, ...surfUniforms(), uVision: PIXI.Texture.WHITE, uHasVis: 0, uScreenSz: new Float32Array([1, 1]),
      uLtA: new Float32Array(MAX_LIGHTS * 4), uLtB: new Float32Array(MAX_LIGHTS * 4), uLtN: 0,
      uTkA: new Float32Array(MAX_TOKENS * 4), uTkB: new Float32Array(MAX_TOKENS * 4), uTkN: 0,
      translationMatrix: new PIXI.Matrix().toArray(true), ...uniforms
    }));
    Object.assign(this.mesh, { eventMode: "none", elevation: 0, sortLayer: 252, sort: 0, _lastSortedIndex: 0 });
    this.mesh.state.blendMode = bm; this.mesh.state.depthTest = false; this.mesh.state.culling = false;
    this.mesh.visible = false;
    addToGround(this.mesh);
    this.cells = new CellCache(this.mesh, cell, show, { smooth: true });
    this.mode = "off"; this.surf = false;
    this.stats = { on: false, mode: "off", surf: false, lights: 0, tokens: 0, cpuMs: 0 };
    this.off = null;
  }

  get u() { return this.mesh.shader.uniforms; }

  /** New ground info / shelter (display.mjs setSources). */
  setCommon(c) { Object.assign(this.u, c); }

  /**
   * From the display's state (not per frame): `st` the client state, `ground` the ground's uniforms (the same wetness and puddle
   * level), `geo` the art grid, `mode` the client's puddle mode.
   */
  apply(st, ground, geo, mode) {
    const u = this.u, rain = st.fx?.rain;
    this.mode = PUDDLE_MODES.includes(mode) ? mode : "off";
    u.uWet = ground.uWet; u.uPuddle = ground.uPuddle;
    u.uRain = rain ? gate(LOOK.rings, rain.s ?? 0) * (rain.p ?? 0) * (st.perf ?? 1) : 0;
    u.uView[0] = st.view?.lift ?? 0.5; u.uView[1] = st.view?.squash ?? 0.8;
    u.uOrg[0] = geo.ox; u.uOrg[1] = geo.oy; u.uOrg[2] = geo.ap; u.uOrg[3] = geo.grid / geo.ap;
    this.geo = geo;
    const on = this.mode !== "off" && ground.uWet > 0.002 && ground.uPuddle < 1.3 && ground.uHasInfo === 1;
    this.mesh.visible = on;
    this.stats.on = on; this.stats.mode = this.mode;
    this.follow(on && this.mode === "full");
  }

  /** Follow the parallax's surface while buildings are reflected (its depth this frame), else forget it. */
  follow(want) {
    if ( want && !this.off ) {
      const S = parallaxSurface();
      if ( !S ) return;
      this.off = S.onFrame((surf) => {
        const g = surf?.gpu?.() ?? null, u = this.u;
        if ( !g || this.mesh.destroyed ) { this.setSurf(false); return; }
        setSurfUniforms(u, g, this.geo?.ap ?? 1, this.geo?.grid ?? 100);
        this.setSurf(true);
      });
    } else if ( !want && this.off ) { this.off(); this.off = null; this.setSurf(false); }
  }
  setSurf(on) {
    this.surf = on; this.stats.surf = on;
    const u = this.u; u.uSurf = on ? 1 : 0; u.uRefl[2] = on ? 1 : 0;
    if ( !on ) u.uSDepth = PIXI.Texture.WHITE;
  }

  /** Per frame while the weather ticks: time, the view, the lights and tokens near it, then the cell pass. */
  tick(T, v) {
    if ( !this.mesh.visible || !this.geo ) return;
    const t0 = performance.now(), u = this.u, g = this.geo, wt = canvas.stage.worldTransform, scr = canvas.app.renderer.screen;
    u.uTime = T;
    u.uStageT[0] = wt.a; u.uStageT[1] = wt.d; u.uStageT[2] = wt.tx; u.uStageT[3] = wt.ty;
    u.uScreenSz[0] = scr.width; u.uScreenSz[1] = scr.height;
    const vis = canvas.visibility?.tokenVision ? canvas.masks?.vision?.renderTexture : null;
    u.uHasVis = vis ? 1 : 0; if ( vis ) u.uVision = vis;
    u.uRefl[3] = 0.3 + 0.7 * Math.min(1, Math.max(0, canvas.environment?.darknessLevel ?? 0));
    this.lights(v, g); this.tokens(v, g);
    this.cells.update(g, v);
    this.stats.cpuMs = performance.now() - t0;
  }

  lights(v, g) {
    const u = this.u, A = u.uLtA, B = u.uLtB, list = [], Glob = foundry.canvas?.sources?.GlobalLightSource;
    for ( const s of canvas.effects?.lightSources?.values?.() ?? [] ) {
      if ( !s?.active || (Glob && s instanceof Glob) ) continue;
      const d = s.data, r = Math.max(d.bright ?? 0, d.dim ?? 0);
      if ( !(r > 0) ) continue;
      list.push({ x: d.x, y: d.y, r, s });
    }
    const pick = nearestInView(list, v, MAX_LIGHTS), cps = g.grid / g.ap;
    for ( let i = 0; i < pick.length; i++ ) {
      const { x, y, r, s } = pick[i], d = s.data, c = s.colorRGB ?? [1, 0.93, 0.8], o = i * 4;
      A[o] = (x - g.ox) / g.ap; A[o + 1] = (y - g.oy) / g.ap; A[o + 2] = r / g.ap; A[o + 3] = (d.bright > 0 ? 0.8 : 0.5) * Math.min(1, 0.5 + (d.alpha ?? 0.5));
      // (a highlight is whiter than the light's tint)
      B[o] = 0.45 + 0.55 * c[0]; B[o + 1] = 0.45 + 0.55 * c[1]; B[o + 2] = 0.45 + 0.55 * c[2]; B[o + 3] = LIGHT_SQ * cps;
    }
    u.uLtN = pick.length; this.stats.lights = pick.length;
  }

  tokens(v, g) {
    const u = this.u, A = u.uTkA, B = u.uTkB, list = [];
    for ( const t of canvas.tokens?.placeables ?? [] ) {
      if ( !t.visible || !t.renderable || t.isVisible === false || !t.mesh ) continue;
      const c = t.center;
      list.push({ x: c.x, y: c.y, r: Math.max(t.w, t.h) * 1.2, t });
    }
    const pick = nearestInView(list, v, MAX_TOKENS), cps = g.grid / g.ap;
    for ( let i = 0; i < pick.length; i++ ) {
      const { x, y, t } = pick[i], o = i * 4, col = tokenColour(t);
      A[o] = (x - g.ox) / g.ap; A[o + 1] = (y - g.oy) / g.ap; A[o + 2] = Math.min(t.w, t.h) / 2 / g.ap; A[o + 3] = TOKEN_SQ * cps * Math.max(0.5, Math.min(t.w, t.h) / g.grid);
      B[o] = col[0]; B[o + 1] = col[1]; B[o + 2] = col[2]; B[o + 3] = 1;
    }
    u.uTkN = pick.length; this.stats.tokens = pick.length;
  }

  /** Nothing to show (the weather stopped ticking). */
  hide() { this.mesh.visible = false; this.stats.on = false; this.follow(false); }

  status() { return { ...this.stats, cells: this.cells?.stats ? { ...this.cells.stats } : null }; }

  destroy() {
    this.off?.(); this.off = null;
    this.cells?.destroy(); this.cells = null;
    if ( this.mesh && !this.mesh.destroyed ) { this.mesh.parent?.removeChild(this.mesh); this.mesh.destroy(); }
  }
}
