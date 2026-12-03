import * as M from "./model.mjs";
import { GROUND_VERT, GROUND_FRAG, RAIN_VERT, RAIN_FRAG } from "./glsl.mjs";
import { PART_VERT, PART_FRAG, HAZE_FRAG } from "./fx-glsl.mjs";
import { snowScore, driftScore, sortedScores, quantileThr } from "./fields.mjs";
import { footprintK } from "../fire/shader.mjs";
import { CellCache, CELL_VERT, cellFrag, showFrag } from "./cells.mjs";
import { weatherQ } from "./guard.mjs";
import { SPEED_SQ, dirVec, vortices } from "../wind.mjs";
import { addToGround, leftGround } from "./ground-layer.mjs";
import { createSurfaceRide, surfUniforms } from "./surface-ride.mjs";
import { PuddlePass } from "./puddles.mjs";

/**
 * Shows the WEATHER of the open scene: GPU-first passes in Foundry's primary group, every pixel a pure function of (art cell, shared
 * clock), so every client draws the same frame and nothing is simulated or sent per frame.
 *
 *   (GROUND, SPLASH and the cloud shadows sit in ONE container, ground-layer.mjs: another module may lay it on its map's surface;
 *   the AIR and PARTS ride that map with their surface program variants while it leans, surface-ride.mjs)
 *   GROUND  sortLayer 252 (elevation 0): one quad over the scene (only visible fragments run), wet darkening of the map's own colours,
 *           puddles, sparse sheen glints. Above the destruction layer (247-249), districts (250, 251); below cars (255) and fire (256).
 *   PUDDLES sortLayer 252 after the ground: reflections, rain rings and light glints on its puddles (puddles.mjs; the client's
 *           setting weatherPuddles).
 *   SPLASH  sortLayer 253: the same instanced drops as the air pass, drawn where they LAND: splash crowns, ripples on water / puddles.
 *   AIR     sortLayer 995, elevation Infinity (as core weather): instanced 1-px streaks falling in the oblique view (lift), ending on
 *           their ground point; hidden under roofs by Foundry's depth mask (1 fetch), in Suppress Weather regions by the shelter mask.
 *
 * BLENDING (R1): every pass writes (add, k) with the custom blend ONE, SRC_ALPHA: the frame under a pixel becomes dst x k + add. So wet
 * ground darkens the map's own hues (k < 1), a streak is mix(what is under it, sky) with no texture fetch, a glint is mix(map, sky).
 *
 * INSTANCES: world tiles of 64 art px over the view (+ the margin a falling drop needs); per tile N slots per depth layer; the vertex
 * shader finds its tile and slot from gl_InstanceID, so following the view costs a few uniforms, not CPU per particle.
 *
 *   PARTS   sortLayer 995, elevation Infinity: one instanced draw per kind (snow flakes + spindrift, sand grit, dust motes, ember
 *           sparks, wind lines + debris), the same tiles-of-slots scheme as the rain; a kind that is not on is not drawn.
 *   HAZE    sortLayer 990 (above tokens, below the air): sand haze, dust haze, ember smoke in flat dithered bands (map mixed per cell).
 *   The ground pass also carries snow cover, sand drifts and streamers, dust sun shafts, the wind's grass combing and water ruffle,
 *   and every effect's tint (cold, ochre, warm, the fire-lit evening, the wind's dim); cover and drift shares come from the scene's own score quantiles (fields.mjs).
 *
 * COST: no weather -> this display does not exist (no object, no ticker). With weather: one ticker listener (a few uniforms; the
 * state is resolved at most 12 times a second), one draw call per pass that has something to draw. The ground and the haze are one
 * value per art cell: zoomed in (a cell over 1.6 device px across) each is computed once per CELL into a float texture and the stage
 * pass only fetches it (cells.mjs; the same pixels, a fraction of the cost at zoom 3 / DPR 2).
 */
const KINDS = [["snow", 1, 64], ["sand", 2, 64], ["dust", 3, 64], ["embers", 4, 64], ["wind", 5, 64]];
const PART_MAX = 60000;

/** Each particle kind's live slots per tile per layer in the client state `st` (null: off), and the embers' big-spark share. */
export function partDensOf(st) {
  const fx = st?.fx ?? {}, perf = st?.perf ?? 1, noNear = st?.noNear, on = (e) => !!fx[e] && fx[e].p > 0.0005;
  const sn = fx.snow, SG = M.gates("snow", sn?.s ?? 0), sp = sn?.p ?? 0;
  const sa = fx.sand, AG = M.gates("sand", sa?.s ?? 0), ap_ = sa?.p ?? 0;
  const du = fx.dust, DG = M.gates("dust", du?.s ?? 0), dp = du?.p ?? 0;
  const em = fx.embers, EG = M.gates("embers", em?.s ?? 0), ep = em?.p ?? 0;
  const wi = fx.wind, WG = M.gates("wind", wi?.s ?? 0), wp = wi?.p ?? 0;
  return {
    snow: on("snow") ? [SG.mid * sp * perf, SG.far * sp * perf, noNear ? 0 : SG.near * sp * perf, SG.drift * sp * perf * 10.7] : null,
    sand: on("sand") ? [AG.grit * ap_ * perf, 0, 0, 0] : null,
    dust: on("dust") ? [DG.motes * dp * perf, 0, 0, 0] : null,
    embers: on("embers") ? [EG.spark * ep * perf, 0, 0, 0] : null,
    wind: on("wind") ? [WG.lines * wp * perf, WG.debris * wp * perf, 0, 0] : null,
    embBig: EG.big
  };
}
const BLEND = "MM_WEATHER";
const MAX_INSTANCES = 150000;
export const SKY = [0.80, 0.86, 0.93];

/** The custom blend (dst x srcAlpha + src; dst alpha kept), registered once per renderer (again after a context loss). */
export function blendMode() {
  const r = canvas.app.renderer, gl = WebGL2RenderingContext, modes = r.state.blendModes;
  let pos = PIXI.BLEND_MODES[BLEND];
  const want = [gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE, gl.FUNC_ADD, gl.FUNC_ADD];
  if ( pos === undefined || !modes[pos] || modes[pos][1] !== gl.SRC_ALPHA || modes[pos][2] !== gl.ZERO ) {
    pos = modes.push(want) - 1;
    PIXI.BLEND_MODES[BLEND] = pos; PIXI.BLEND_MODES[pos] = BLEND;
    const pm = PIXI.utils.premultiplyBlendMode;
    if ( pm?.[0] && pm?.[1] ) { pm[0][pos] = pos; pm[1][pos] = pos; }
  }
  return pos;
}

let progs = {};
const prog = (k, v, f) => progs[k] ??= PIXI.Program.from(v, f, `moinen-maps-weather-${k}`);
const WHITE = () => PIXI.Texture.WHITE;

/** The display's programs (made here, compiled by their first draw, or earlier by the idle pre-warm in weather.mjs). */
export function displayPrograms() {
  return [prog("ground", GROUND_VERT, GROUND_FRAG), prog("rain", RAIN_VERT, RAIN_FRAG), prog("part", PART_VERT, PART_FRAG), prog("haze", GROUND_VERT, HAZE_FRAG),
    ...cellProgs()];
}
// the cached passes (cells.mjs): per source its cell pass and its show pass (the ground's adds its glints per screen px)
const GLINTS = "vec2 fw = fwidth(c); f = groundGlints(c, max(max(fw.x, fw.y), 1e-3), f);";
const cellProgs = () => [prog("groundCell", CELL_VERT, cellFrag(GROUND_FRAG, "groundFields", "cellGround")), prog("groundShow", GROUND_VERT, showFrag(GROUND_FRAG, GLINTS)),
  prog("hazeCell", CELL_VERT, cellFrag(HAZE_FRAG, "smoothFields", "cellHaze")), prog("hazeShow", GROUND_VERT, showFrag(HAZE_FRAG))];

function place(obj, sortLayer, elevation = 0) {
  obj.eventMode = "none";
  Object.assign(obj, { elevation, sortLayer, sort: 0, _lastSortedIndex: 0 });
  return obj;
}

export class WeatherDisplay {
  constructor() {
    this.geo = null; this.info = null; this.shelter = null;
    this.meshes = [];
    this.state = null; this.view = null;
    this.stats = { instances: 0, tickMs: 0, drawn: [], guard: 1 };
    // the per-frame scratch (no garbage per frame)
    this._v = { x0: 0, y0: 0, x1: 0, y1: 0 }; this._p = new PIXI.Point(); this._d3 = [0, 0, 0]; this._d4 = [0, 0, 0, 0]; this._pp = [0, 0, 0, 0]; this._p3 = [0, 0, 0];
    this._tick = () => this.tick();
    this.ticking = false;
    this.vortA = new Float32Array(12); this.vortB = new Float32Array(12); this.vortN = 0;   // (shared by every pass)
  }

  /** The common uniforms (ground info, shelter, art grid, seed). */
  common(seed) {
    const g = this.geo, I = this.info, S = this.shelter;
    return {
      uInfo: I?.texture ?? WHITE(), uInfoGeo: new Float32Array([I?.w ?? 1, I?.h ?? 1, I?.scale ?? 1]), uHasInfo: I ? 1 : 0,
      uShelter: S?.texture ?? WHITE(), uHasShelter: S ? 1 : 0, uArtSize: new Float32Array([g.aw, g.ah]), uSeed: seed | 0,
      uVortA: this.vortA, uVortB: this.vortB, uVortN: 0
    };
  }

  /** Make (or keep) the passes for this geometry. */
  build(geo, seed) {
    const same = this.geo && JSON.stringify(this.geo) === JSON.stringify(geo) && this.seed === seed;
    if ( same && this.meshes.length ) return;
    this.destroyMeshes();
    this.geo = geo; this.seed = seed;
    const { ap, ox, oy, aw, ah } = geo, x1 = ox + aw * ap, y1 = oy + ah * ap;
    const bm = blendMode();
    // ground: one quad over the scene
    const gg = new PIXI.Geometry()
      .addAttribute("aVertexPosition", [ox, oy, x1, oy, x1, y1, ox, y1], 2)
      .addAttribute("aCell", [0, 0, aw, 0, aw, ah, 0, ah], 2)
      .addIndex([0, 1, 2, 0, 2, 3]);
    this.ground = place(new PIXI.Mesh(gg, new PIXI.Shader(prog("ground", GROUND_VERT, GROUND_FRAG), {
      ...this.common(seed), uTime: 0, uK: footprintK(), uQ: 1, uWet: 0, uPuddle: 2, uSheen: 0, uSky: new Float32Array(SKY), uAlpha: 1,
      uSnow: new Float32Array([9, 1, 0, 0]), uSand: new Float32Array([9, 0, 9, 0]), uSandW: new Float32Array([1, 0, 0, 0]), uDust: new Float32Array(2),
      uEmb: new Float32Array(4), uWindG: new Float32Array(4), uWindV: new Float32Array([1, 0, 0, 0]), uCps: geo.grid / ap, uAny: 0, uPm: 0,
      translationMatrix: new PIXI.Matrix().toArray(true) })), 252);
    // rain: one instanced quad geometry for both the air and the splash draws
    const rg = new PIXI.Geometry()
      .addAttribute("aVertexPosition", [ox, oy, x1, oy, x1, y1, ox, y1], 2)
      .addAttribute("aCorner", [0, 0, 1, 0, 1, 1, 0, 1], 2)
      .addIndex([0, 1, 2, 0, 2, 3]);
    rg.instanced = true; rg.instanceCount = 0;
    this.rainGeom = rg;
    const ru = (mode) => ({ ...this.common(seed), uMode: mode, uTime: 0, uTiles: new Float32Array([0, 0, 1, 1]), uPer: new Float32Array([0, 0, 0]),
      uDens: new Float32Array([0, 0, 0]), uOrigin: new Float32Array([ox, oy, ap, geo.grid / ap]), uWindDir: new Float32Array([1, 0]),
      uWindK: new Float32Array([0, 0.5]), uView: new Float32Array([0.5, 0.8]), uVF: new Float32Array([235, 170, 420]), uExpK: 1,
      uSplash: new Float32Array([1, 0.5]), uPuddle: 2, uWetP: 0, uI: 1, uSky: new Float32Array(SKY), uAlpha: 1, uFlash: 0,
      uScreen: new Float32Array([1, 1]), uDepth: WHITE(), uDepthElev: 1, uHasDepth: 0, uPx: 1, uPm: 0, ...surfUniforms(), translationMatrix: new PIXI.Matrix().toArray(true) });
    this.splash = place(new PIXI.Mesh(rg, new PIXI.Shader(prog("rain", RAIN_VERT, RAIN_FRAG), ru(1))), 253);
    this.air = place(new PIXI.Mesh(rg, new PIXI.Shader(prog("rain", RAIN_VERT, RAIN_FRAG), ru(0))), 995, Infinity);
    this.rainMeshes = [this.splash, this.air];
    // particles: one instanced geometry + mesh per kind
    this.parts = {}; this.partGeoms = []; this.densR = {};
    for ( const [name, kind, ts] of KINDS ) {
      const pg = new PIXI.Geometry()
        .addAttribute("aVertexPosition", [ox, oy, x1, oy, x1, y1, ox, y1], 2)
        .addAttribute("aCorner", [0, 0, 1, 0, 1, 1, 0, 1], 2)
        .addIndex([0, 1, 2, 0, 2, 3]);
      pg.instanced = true; pg.instanceCount = 0;
      this.partGeoms.push(pg);
      this.densR[name] = new Float32Array(56).fill(1); this.densR[name][53] = 0;
      this.parts[name] = place(new PIXI.Mesh(pg, new PIXI.Shader(prog("part", PART_VERT, PART_FRAG), { ...this.common(seed), uKind: kind, uTime: 0, uDensR: this.densR[name],
        uTiles: new Float32Array([0, 0, 1, 1]), uTileSz: ts, uPer: new Float32Array(4), uDens: new Float32Array(4), uOrigin: new Float32Array([ox, oy, ap, geo.grid / ap]),
        uWindDir: new Float32Array([1, 0]), uWindK: new Float32Array([0, 0.5]), uView: new Float32Array([0.5, 0.8]), uVF: new Float32Array(4), uI: 1, uAlpha: 1,
        uScreen: new Float32Array([1, 1]), uDepth: WHITE(), uDepthElev: 1, uHasDepth: 0, uPx: 1, ...surfUniforms(), translationMatrix: new PIXI.Matrix().toArray(true) })), 995, Infinity);
    }
    // haze: one quad over the scene, above tokens
    this.haze = place(new PIXI.Mesh(gg, new PIXI.Shader(prog("haze", GROUND_VERT, HAZE_FRAG), { ...this.common(seed), uTime: 0, uK: footprintK(), uQ: 1, uAlpha: 1,
      uSandH: new Float32Array(4), uSandW: new Float32Array([1, 0, 0, 0]), uDustH: new Float32Array(4), uSmoke: new Float32Array(4),
      uAvg: new Float32Array([0.5, 0.5, 0.5]), uCps: geo.grid / ap, translationMatrix: new PIXI.Matrix().toArray(true) })), 990);
    for ( const m of [this.ground, this.splash, this.air, ...Object.values(this.parts), this.haze] ) {
      m.state.blendMode = bm; m.state.depthTest = false; m.state.culling = false;
      m.visible = false;
      if ( m === this.ground || m === this.splash ) addToGround(m); else canvas.primary.addChild(m);
      this.meshes.push(m);
    }
    // the puddles' reflections, rings and glints (right after the ground in the ground layer)
    this.puddles = new PuddlePass(gg, { ...this.common(seed), uSky: new Float32Array(SKY) }, bm);
    // the falling weather on a leaning map (moinens-map-parallax, when it offers its surface)
    this.ride = createSurfaceRide(() => [[this.air, "rain"], ...Object.values(this.parts).map((m) => [m, "part"])], { grid: () => this.geo?.grid ?? 100, ap: () => this.geo?.ap ?? 1 });
    // the per-cell caches of the ground and the haze (cells.mjs)
    const [gc, gs, hc, hs] = cellProgs();
    this.groundCells = new CellCache(this.ground, gc, gs, { smooth: true });
    this.hazeCells = new CellCache(this.haze, hc, hs, { smooth: true });
  }

  /** New ground info / shelter textures (the owner built them): rebind. */
  setSources(info, shelter) {
    this.info = info; this.shelter = shelter;
    if ( !this.geo ) return;
    const c = this.common(this.seed);
    for ( const m of this.meshes ) Object.assign(m.shader.uniforms, c);
    this.puddles?.setCommon(c);
    if ( this.haze && info?.avg ) this.haze.shader.uniforms.uAvg.set(info.avg);
    this.snowSorted = null; this.driftSorted = null; this.driftDir = null;
  }

  /** The resolved weather to show (model.resolve + the client's caps), from the engine at <= 12 Hz. */
  setState(st) {
    this.state = st;
    const any = !!st && Object.keys(st.fx).length > 0 || (st?.wet ?? 0) > 0.002 || (st?.cover ?? 0) > 0.002;
    this.arm(any);
    if ( any ) this.apply();
  }

  arm(want) {
    if ( want === this.ticking ) return;
    this.ticking = want;
    if ( want ) canvas.app.ticker.add(this._tick); else { canvas.app.ticker.remove(this._tick); for ( const m of this.meshes ) m.visible = false; this.puddles?.hide(); }
  }

  /** Uniforms from the state (not per frame). */
  apply() {
    const st = this.state, g = this.geo; if ( !st || !g ) return;
    const rain = st.fx.rain, s = rain?.s ?? 0, p = rain?.p ?? 0, G = M.gates("rain", s);
    const perf = st.perf ?? 1;
    this.dens = rain ? [G.mid * p * perf, G.far * p * perf, st.noNear ? 0 : G.near * p * perf] : [0, 0, 0];
    // (the puddles stay after the rain and dry out with the ground: model.mjs puddleLevel)
    const wet = st.wet ?? 0, puddle = st.puddles === false ? 2 : M.puddleLevel(s, p, wet);
    const wd = dirVec(st.wind?.dir ?? 0), cps = g.grid / g.ap, speed = (st.wind?.str ?? 0) * SPEED_SQ * cps;
    const gu = this.ground.shader.uniforms;
    gu.uWet = wet; gu.uPuddle = puddle; gu.uSheen = G.sheen * (st.sheen === false ? 0 : 1);
    this.puddles?.apply(st, gu, g, st.reflect ?? "off");
    for ( const m of [this.splash, this.air] ) {
      const u = m.shader.uniforms;
      u.uWindDir[0] = wd[0]; u.uWindDir[1] = wd[1]; u.uWindK[0] = speed; u.uWindK[1] = st.wind?.gust ?? 0.5;
      u.uView[0] = st.view?.lift ?? 0.5; u.uView[1] = st.view?.squash ?? 0.8;
      u.uVF[0] = G.vMid; u.uVF[1] = G.vFar; u.uVF[2] = 420; u.uExpK = G.exp;
      u.uSplash[0] = G.crown; u.uSplash[1] = G.ripple; u.uPuddle = puddle; u.uWetP = wet; u.uI = 1;
    }
    // ---- snow, sand, dust, embers
    const fx = st.fx, wsp = speed, gustK = st.wind?.gust ?? 0.5, lift = st.view?.lift ?? 0.5, noNear = st.noNear;
    const on = (e) => !!fx[e] && fx[e].p > 0.0005;
    const gu2 = this.ground.shader.uniforms, hz = this.haze.shader.uniforms;
    this.partDens = {}; this.reach = {};
    const D = partDensOf(st);
    const setPart = (name, dens, windDir, speedK, vf, I) => {
      this.partDens[name] = dens;
      const u = this.parts[name].shader.uniforms;
      u.uWindDir[0] = windDir[0]; u.uWindDir[1] = windDir[1]; u.uWindK[0] = speedK; u.uWindK[1] = gustK;
      u.uView[0] = lift; u.uView[1] = st.view?.squash ?? 0.8; u.uVF.set(vf); u.uI = I;
    };
    // SNOW
    const sn = fx.snow, SG = M.gates("snow", sn?.s ?? 0), sp = sn?.p ?? 0;
    if ( on("snow") ) {
      setPart("snow", D.snow, wd, wsp, [SG.vMid, SG.vFar, 60, 0], sp);
      const Wm = wsp * 1.3 * 3.4 * 1.15 + 16;
      this.reach.snow = [Math.min(0, -wd[0] * Wm) - 16, Math.max(0, -wd[0] * Wm) + 16, Math.min(0, -wd[1] * Wm) - lift * 250 - 16, Math.max(0, -wd[1] * Wm) + 16];
      this.lastThick = SG.thick;
    }
    const cover = st.cover ?? 0;
    gu2.uSnow[0] = cover > 0.002 ? this.snowThr(cover) : 9; gu2.uSnow[1] = this.lastThick ?? 1; gu2.uSnow[2] = on("snow") ? SG.cold * sp : 0;
    gu2.uSnow[3] = st.sheen === false ? 0 : 0.0025;
    // SAND (a sandstorm blows: at least 2.4 squares / s)
    const sa = fx.sand, AG = M.gates("sand", sa?.s ?? 0), ap_ = sa?.p ?? 0, sandSp = Math.max(wsp, 0.6 * SPEED_SQ * cps);
    if ( on("sand") ) {
      setPart("sand", D.sand, wd, sandSp, [AG.hop, AG.len, 0, 0], ap_);
      const R = sandSp * 2.4 + 8;
      this.reach.sand = [Math.min(0, wd[0] * R) - 8, Math.max(0, wd[0] * R) + 8, Math.min(0, wd[1] * R) - lift * 9 - 8, Math.max(0, wd[1] * R) + 8];
    }
    gu2.uSand[0] = AG.rib; gu2.uSand[1] = AG.ribK; gu2.uSand[2] = on("sand") && AG.drift * ap_ > 0.002 ? this.driftThr(AG.drift * ap_, st.wind?.dir ?? 0, wd) : 9; gu2.uSand[3] = on("sand") ? AG.ochre * ap_ : 0;
    gu2.uSandW[0] = wd[0]; gu2.uSandW[1] = wd[1]; gu2.uSandW[2] = sandSp * 1.1; gu2.uSandW[3] = on("sand") ? ap_ : 0;
    hz.uSandH[0] = on("sand") ? AG.haze * AG.hazeD * ap_ : 0; hz.uSandH[1] = AG.hazeL3;
    hz.uSandW[0] = wd[0]; hz.uSandW[1] = wd[1]; hz.uSandW[2] = sandSp;
    // DUST (calm air: a slow drift)
    const du = fx.dust, DG = M.gates("dust", du?.s ?? 0), dp = du?.p ?? 0, dustSp = Math.max(4, 0.12 * wsp);
    if ( on("dust") ) {
      setPart("dust", D.dust, wd, dustSp, [0, 0, 0, 0], dp);
      const R = dustSp * 10 + 8;
      this.reach.dust = [Math.min(0, wd[0] * R) - 8, Math.max(0, wd[0] * R) + 8, Math.min(0, wd[1] * R) - lift * 60 - 8, Math.max(0, wd[1] * R) + 8];
    }
    gu2.uDust[0] = on("dust") ? DG.shaft * dp : 0; gu2.uDust[1] = on("dust") ? DG.warm * dp : 0;
    hz.uDustH[0] = on("dust") ? DG.haze * dp : 0; hz.uDustH[1] = wd[0] * dustSp; hz.uDustH[2] = wd[1] * dustSp;
    // EMBERS (sparks carried by the wind; at least 1.6 squares / s)
    const em = fx.embers, EG = M.gates("embers", em?.s ?? 0), ep = em?.p ?? 0, embSp = Math.max(wsp, 0.4 * SPEED_SQ * cps);
    if ( on("embers") ) {
      setPart("embers", D.embers, wd, embSp, [EG.swarm, EG.big, 0, 0], ep);
      // a spark crosses its anchor mid-life: half its flight either way along the wind (+ the sway, + its height)
      const R = embSp * 1.3 * 3.4 * 1.46 * 0.5 + 16;
      this.reach.embers = [-Math.abs(wd[0]) * R - 16, Math.abs(wd[0]) * R + 16, -Math.abs(wd[1]) * R - lift * 80 - 16, Math.abs(wd[1]) * R + 16];
    }
    gu2.uEmb[0] = 0; gu2.uEmb[1] = EG.dim; gu2.uEmb[2] = on("embers") ? ep : 0;
    hz.uSmoke[0] = on("embers") ? EG.smoke * ep : 0; hz.uSmoke[1] = EG.smokeL3; hz.uSmoke[2] = wd[0] * embSp; hz.uSmoke[3] = wd[1] * embSp;
    // WIND (visible wind: lines and debris in the air, combing / ruffle / cloud shadows on the ground, blown dust at 3); at least a
    // breeze (1.4 squares / s) even when the scene wind is calm, slower at the lower levels
    const wi = fx.wind, WG = M.gates("wind", wi?.s ?? 0), wp = wi?.p ?? 0, windSp = Math.max(wsp, 0.35 * SPEED_SQ * cps) * WG.spd;
    if ( on("wind") ) {
      setPart("wind", D.wind, wd, windSp, [WG.lineGate, WG.lineLen, WG.bob, 0], wp);
      const R = windSp * 1.4 * 3.4 * 1.2 * 0.5 + 24;
      this.reach.wind = [-Math.abs(wd[0]) * R - 24, Math.abs(wd[0]) * R + 24, -Math.abs(wd[1]) * R - lift * 30 - 24, Math.abs(wd[1]) * R + 24];
    }
    // (the wind's cloud shadows are drawn by the one cloud layer, clouds.mjs: uWindG.z stays 0)
    gu2.uWindG[0] = on("wind") ? wp : 0; gu2.uWindG[1] = WG.comb; gu2.uWindG[2] = 0; gu2.uWindG[3] = WG.dim;
    gu2.uWindV[0] = wd[0]; gu2.uWindV[1] = wd[1]; gu2.uWindV[2] = windSp; gu2.uWindV[3] = on("wind") ? WG.ruffle * wp : 0;
    const wHaze = on("wind") ? WG.haze * wp : 0;
    if ( wHaze > hz.uDustH[0] ) { hz.uDustH[0] = wHaze; hz.uDustH[1] = wd[0] * windSp * 0.8; hz.uDustH[2] = wd[1] * windSp * 0.8; }
    const anyGround = wet > 0.002 || cover > 0.002 || ["snow", "sand", "dust", "embers", "wind"].some(on);
    gu2.uAny = anyGround ? 1 : 0;
    this.ground.visible = anyGround;
    this.haze.visible = hz.uSandH[0] > 0.001 || hz.uDustH[0] > 0.001 || hz.uSmoke[0] > 0.001;
    this.densHist();
  }

  /**
   * D7: each particle kind's layer densities then / now at the whole seconds A - i (i = 0..11, A = floor(clock) + 1 at this step; uDensR;
   * [12]: the largest; [13].x: A - the frame's clock, set per frame; embers .w: the big-spark share then), from the client state at those
   * times (`stAt`, set by weather.mjs; A itself is the planned state): the shader gates a slot by the density at its birth, so a
   * strength ramp turns no particle on or off mid-life; fixed whole seconds, so that birth density is the same on every frame of its
   * life. All exactly 1 (not computed) once the weather has been steady for 11 s: the steady weather is unchanged.
   */
  densHist() {
    const st = this.state; if ( !this.densR || !st ) return;
    const now = this.now?.() ?? Date.now(), k = st.key, cur = partDensOf(st), Tc = this.clock(), x0 = Math.floor(Tc) + 1 - Tc;
    this.densA = Tc + x0;
    const ramp = !!this.stAt && !!k && now - (k.t + (k.dur ?? 0)) <= 11500, past = [];
    if ( ramp ) for ( let a = 0; a <= 11; a++ ) past.push(partDensOf(this.stAt(now + (x0 - a) * 1000)));
    for ( const [name] of KINDS ) {
      const R = this.densR[name], c = cur[name];
      if ( !R ) continue;
      R[53] = ramp ? 1 : 0;
      if ( !ramp ) { R.fill(1); R[53] = 0; }
      else for ( let i = 0; i < 4; i++ ) {
        let mx = 1;
        for ( let a = 0; a <= 11; a++ ) { const d = past[a][name]?.[i] ?? 0, c0 = c?.[i] ?? 0, r = c0 > 0 ? Math.min(d / c0, 1e3) : d > 0 ? 1e3 : 1; R[a * 4 + i] = r; mx = Math.max(mx, r); }
        R[48 + i] = mx;
      }
      if ( name === "embers" ) for ( let a = 0; a < 12; a++ ) R[a * 4 + 3] = ramp ? past[a].embBig : cur.embBig;
    }
  }

  /** The snow score threshold for a cover share (the scene's own quantile; none without the ground info). */
  snowThr(cover) {
    const I = this.info; if ( !I?.samples?.length ) return 9;
    this.snowSorted ??= sortedScores(I.samples, (p) => snowScore(p.x, p.y, p.lum, p.con, this.seed));
    return quantileThr(this.snowSorted, Math.min(1, cover));
  }
  /** The drift score threshold for a share at a wind direction (re-sorted when the direction moves by a degree). */
  driftThr(share, dir, wd) {
    const I = this.info; if ( !I?.samples?.length ) return 9;
    const key = Math.round(dir);
    if ( this.driftDir !== key || !this.driftSorted ) {
      this.driftDir = key;
      this.driftSorted = sortedScores(I.samples, (p) => driftScore(p.x, p.y, p.con, this.seed, wd[0], wd[1]));
    }
    return quantileThr(this.driftSorted, Math.min(1, share));
  }

  /** The view in scene px. */
  viewRect() {
    const v = canvas.app.renderer.screen, st = canvas.stage, p = this._p, o = this._v;
    p.set(0, 0); st.toLocal(p, undefined, p); o.x0 = p.x; o.y0 = p.y;
    p.set(v.width, v.height); st.toLocal(p, undefined, p); o.x1 = p.x; o.y1 = p.y;
    return o;
  }



  tick() {
    const t0 = performance.now(), g = this.geo, st = this.state;
    if ( !g || !st || !canvas.stage ) return;
    // the state moves along the timeline at most 12 times a second (the engine resolves it; may destroy this display)
    const s12 = Math.floor((this.now?.() ?? Date.now()) * 0.012);
    if ( s12 !== this.s12 ) { this.s12 = s12; this.onStep?.(); if ( !this.geo ) return; this.densHist(); }
    const T = this.clock();
    const gq = this.stats.guard = weatherQ(), fk = footprintK() * (0.5 + 0.5 * gq);   // (the guard: fewer drops / particles / glints, back at 1; uK itself is unused by the look)
    this.ground.shader.uniforms.uTime = T; this.ground.shader.uniforms.uK = fk; this.ground.shader.uniforms.uQ = gq;   // (uQ: the glints thin)
    // the tiles over the view (+ the margin: drops fall from above their ground point and drift from upwind)
    const v = this.viewRect(), ap = g.ap;
    const ax0 = (v.x0 - g.ox) / ap, ay0 = (v.y0 - g.oy) / ap, ax1 = (v.x1 - g.ox) / ap, ay1 = (v.y1 - g.oy) / ap;
    const mx = 96, tx0 = Math.max(0, Math.floor((ax0 - mx) / 64)), ty0 = Math.max(0, Math.floor((ay0 - 64) / 64));
    const tx1 = Math.min(Math.ceil(g.aw / 64) - 1, Math.floor((ax1 + mx) / 64)), ty1 = Math.min(Math.ceil(g.ah / 64) - 1, Math.floor((ay1 + 128) / 64));
    const ntx = Math.max(0, tx1 - tx0 + 1), nty = Math.max(0, ty1 - ty0 + 1), tiles = ntx * nty;
    const d0 = this.dens ?? this._d3, dens = this._d3;
    for ( let i = 0; i < 3; i++ ) dens[i] = (d0[i] ?? 0) * gq;
    const want = tiles * (Math.ceil(dens[0]) + Math.ceil(dens[1]) + Math.ceil(dens[2]));
    if ( want > MAX_INSTANCES ) { const f = MAX_INSTANCES / want; for ( let i = 0; i < 3; i++ ) dens[i] *= f; }   // (far zoomed out: fewer drops, never a stall)
    const per = this._p3; for ( let i = 0; i < 3; i++ ) per[i] = Math.ceil(dens[i] - 1e-6);
    const sum = per[0] + per[1] + per[2];
    const n = sum > 0 ? tiles * sum : 0;
    this.rainGeom.instanceCount = n;
    const scr = canvas.screenDimensions ?? [canvas.app.renderer.screen.width, canvas.app.renderer.screen.height];
    const px = 1 / Math.max(1e-6, Math.abs(canvas.stage.worldTransform.a) * ap * (canvas.app.renderer.resolution || 1));   // art px per device px
    const depth = canvas.masks?.depth?.renderTexture ?? null;
    for ( const m of this.rainMeshes ) {
      const u = m.shader.uniforms;
      u.uTime = T;
      u.uTiles[0] = tx0; u.uTiles[1] = ty0; u.uTiles[2] = Math.max(1, ntx); u.uTiles[3] = Math.max(1, nty);
      u.uPer[0] = per[0]; u.uPer[1] = per[1]; u.uPer[2] = per[2];
      u.uDens[0] = dens[0]; u.uDens[1] = dens[1]; u.uDens[2] = dens[2];
      u.uScreen[0] = scr[0]; u.uScreen[1] = scr[1]; u.uPx = px;
      m.visible = n > 0;
    }
    const au = this.air.shader.uniforms;
    if ( depth ) { au.uDepth = depth; au.uHasDepth = 1; au.uDepthElev = canvas.masks.depth.mapElevation(Infinity); } else au.uHasDepth = 0;
    // particles: each kind's tiles over the view, widened by where a slot's particle can be seen from its anchor (reach)
    let partN = 0;
    for ( const [name, , TS] of KINDS ) {
      const m = this.parts[name], u = m.shader.uniforms, d0 = this.partDens?.[name], R = this.reach?.[name];
      if ( !d0 || !R || !(d0[0] + d0[1] + d0[2] + d0[3] > 0) ) { m.visible = false; continue; }
      const px0 = Math.max(0, Math.floor((ax0 - R[1]) / TS)), py0 = Math.max(0, Math.floor((ay0 - R[3]) / TS));
      const px1 = Math.min(Math.ceil(g.aw / TS) - 1, Math.floor((ax1 - R[0]) / TS)), py1 = Math.min(Math.ceil(g.ah / TS) - 1, Math.floor((ay1 - R[2]) / TS));
      const pnx = Math.max(0, px1 - px0 + 1), pny = Math.max(0, py1 - py0 + 1), pt = pnx * pny;
      const dd = this._d4, pp = this._pp, DR = this.densR[name];   // (D7: a layer keeps the slots of the densest birth still alive: x its largest ratio)
      let want = 0; for ( let i = 0; i < 4; i++ ) { dd[i] = d0[i] * gq; want += Math.ceil(dd[i] * Math.max(1, DR[48 + i])); }
      want *= pt;
      if ( want > PART_MAX ) { const f = PART_MAX / want; for ( let i = 0; i < 4; i++ ) dd[i] *= f; }
      for ( let i = 0; i < 4; i++ ) pp[i] = Math.ceil(dd[i] * Math.max(1, DR[48 + i]) - 1e-6);
      const ps = pp[0] + pp[1] + pp[2] + pp[3];
      const pn = ps > 0 ? pt * ps : 0;
      m.geometry.instanceCount = pn;
      let dA = (this.densA ?? T) - T; if ( dA > 1800 ) dA -= 3600; else if ( dA < -1800 ) dA += 3600;   // (the clock wraps at 3600 s)
      DR[52] = dA;
      u.uTime = T; u.uTiles[0] = px0; u.uTiles[1] = py0; u.uTiles[2] = Math.max(1, pnx); u.uTiles[3] = Math.max(1, pny);
      u.uPer.set(pp); u.uDens.set(dd); u.uScreen[0] = scr[0]; u.uScreen[1] = scr[1]; u.uPx = px;
      if ( depth ) { u.uDepth = depth; u.uHasDepth = 1; u.uDepthElev = au.uDepthElev; } else u.uHasDepth = 0;
      m.visible = pn > 0;
      partN += pn;
    }
    if ( this.haze.visible ) { this.haze.shader.uniforms.uTime = T; this.haze.shader.uniforms.uK = fk; this.haze.shader.uniforms.uQ = gq; }   // (uQ: the sand's lit sides fade)
    if ( this.ground.visible ) this.groundCells.update(g, v);
    this.puddles?.tick(T, v);
    if ( this.haze.visible ) this.hazeCells.update(g, v);
    this.vortex(n > 0 || partN > 0);
    this.stats.instances = n; this.stats.tiles = tiles; this.stats.parts = partN;
    this.stats.tickMs = performance.now() - t0;
  }

  /**
   * The tornadoes' swirl on the drops and particles (wind.mjs vortices, art cells): set on every pass that reads it, and only while
   * there is a tornado (or one just went: its count back to 0).
   */
  vortex(any) {
    const list = any ? vortices() : [], g = this.geo, n = Math.min(3, list.length);
    if ( !n && !this.vortN ) return;
    const k = g.grid / g.ap;
    for ( let i = 0; i < n; i++ ) {
      const v = list[i];
      const A = this.vortA, B = this.vortB, o = i * 4;
      A[o] = (v.x * g.grid - g.ox) / g.ap; A[o + 1] = (v.y * g.grid - g.oy) / g.ap; A[o + 2] = v.R * k; A[o + 3] = v.r0 * k;
      B[o] = v.w * k; B[o + 1] = v.inflow * k; B[o + 2] = v.p; B[o + 3] = 0;
    }
    this.vortN = n;
    for ( const m of [this.splash, this.air, ...Object.values(this.parts)] ) m.shader.uniforms.uVortN = n;
  }

  /** Shader time: the shared clock in seconds, mod one hour (every periodic term is whole cycles per hour). */
  clock() { return this.fixedT ?? ((this.now?.() ?? Date.now()) / 1000) % 3600; }

  destroyMeshes() {
    this.ride?.stop(); this.ride = null;
    this.groundCells?.destroy(); this.hazeCells?.destroy(); this.groundCells = this.hazeCells = null;
    this.puddles?.destroy(); this.puddles = null;
    for ( const m of this.meshes ) { m.parent?.removeChild(m); m.destroy(); }
    this.meshes = [];
    leftGround();
    this.rainGeom?.destroy(); this.rainGeom = null;
    for ( const pg of this.partGeoms ?? [] ) pg.destroy();
    this.partGeoms = []; this.parts = {}; this.haze = null;
    this.ground?.geometry?.destroy?.();
  }

  destroy() {
    canvas.app?.ticker?.remove(this._tick); this.ticking = false;
    this.destroyMeshes();
    this.geo = null;
  }
}
