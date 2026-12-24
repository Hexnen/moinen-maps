import * as M from "./model.mjs";
import { CLOUD_VERT, FIELD_FRAG, LIGHT_FRAG, SHADOW_FRAG, RAYS_FRAG, BODY_FRAG, OCT, NOCT } from "./clouds-glsl.mjs";
import { blendMode } from "./display.mjs";
import { weatherQ } from "./guard.mjs";
import { vortices } from "../wind.mjs";
import { bindBack } from "./rt-bind.mjs";
import { addToGround, leftGround } from "./ground-layer.mjs";
import { drawableAll } from "../gl-warm.mjs";

/**
 * THE CLOUD LAYER (the weather type Clouds, and the wind's cloud shadows: ONE field, so nothing is doubled). The look is in
 * clouds-glsl.mjs; the drift in model.mjs (cloudDrift: the scene wind integrated along the timeline, the same on every client).
 *
 * Per display frame: two passes into small world-aligned textures over the view (+ the margins the offsets reach), then three stage
 * meshes that each fetch them:
 *   FIELD   the cloud density, 8 texels per square (half float, linear)
 *   LIGHT   body / its sunlight / the ground shadow / the godrays, on the same grid
 *   SHADOW  sortLayer 254, elevation 0: on the ground and the roofs' level, under tokens, cars and fire (fire makes its own light);
 *           over the map (the scene rect), cut sharp at its edge
 *   RAYS    sortLayer 997, elevation Infinity: light added along the shafts, over the bodies (they glow up through the gaps and show
 *           through the thinner deck, dimmed where a body is); only while the godrays are on
 *   BODY    sortLayer 996, elevation Infinity: above everything (the viewer is above the clouds: rain falls out of them), over fire and
 *           smoke as anywhere else
 * THE EDGE (CLOUDEDGE, owner 2026-12-06): no fade margin. The bodies and the shafts cover the whole canvas rect (the map and its
 * padding) and run sharp up to its edge, where Foundry's mask of the primary group cuts everything drawn in it.
 * THE VIEW: a cloud floats H squares up, so its body is drawn lift x H higher up the screen than the ground under it, and its shadow
 * falls S x H away from the sun (the sun in the upper left, as every lit thing on the module's maps): cloud and shadow separate by
 * the view and the sun.
 *
 * COST: no clouds (and no wind cloud shadows) -> this display does not exist. Godrays off -> their loop and their mesh are skipped.
 * The frame guard (weatherQ) trims the ray samples and the field resolution, fades out the bodies' finest rim octave and blends the
 * godrays' ring of taps down to three while it holds the frame rate (all exactly the full look at q = 1).
 */
export const H = 4;                     // the cloud layer's height (squares)
export const SUN = [0.5, 0.38];         // the shadow's offset per square of height (from the sun in the upper left)
const TPS = 8, MAX_TEXELS = 1.6e6;
// the cover (share of the sky) -> the field's density threshold: the field's own quantiles (measured over 16 000 squares of it)
export const COVER_Q = [[0, 0.98], [0.01, 0.858], [0.05, 0.78], [0.1, 0.735], [0.2, 0.674], [0.3, 0.627], [0.4, 0.584], [0.5, 0.542], [0.6, 0.501], [0.7, 0.458], [0.8, 0.411], [0.9, 0.353], [0.95, 0.309], [0.99, 0.23], [1, 0.02]];
export function coverThr(c) {
  c = Math.min(1, Math.max(0, c));
  for ( let i = 1; i < COVER_Q.length; i++ ) {
    const [a, ta] = COVER_Q[i - 1], [b, tb] = COVER_Q[i];
    if ( c <= b ) return ta + (tb - ta) * (c - a) / (b - a);
  }
  return COVER_Q.at(-1)[1];
}
/** The radius (squares) of the godrays' ring of taps round each pixel (RAYS_FRAG: lit air beside shadowed air), read from the shader. */
export const RAY_RING = (() => { const m = RAYS_FRAG.match(/L4\(p \+ ([\d.]+) \* vec2\(cos\(t\), sin\(t\)\)\)/); if ( !m ) throw new Error("clouds: the rays' ring of taps not found"); return +m[1]; })();
/**
 * The margins (squares) of the field and light grid round the view (clipped to the canvas rect): [left, top, right, bottom]. A read past
 * the grid lands on texels this frame did not draw: right and below them the textures (which only grow) keep an older frame's values
 * (another place, another texel size) or 0; left and above, the edge texel. Every read must stay inside:
 *   the light pass (into the light texture, from the field): the body and its sunlight lift x H down the screen, the shadow S x H and
 *   the godray loop up to S x H toward the sun (up left): the old margins, 1.6 squares past those, 1 to the right;
 *   the godrays' stage pass reads the light texture's shafts (its godray loop) on a ring RAY_RING round each pixel: the ring plus that
 *   loop's reach, + 1 square (at least a texel) for the bilinear reads.
 * RIGHTGLOW (owner 2026-12-06, "map 3d"): the ring's right taps read past the old right margin (1 square), a bright band 1.5 squares
 * wide along the right edge of the view or the map that popped in and out as the view panned left.
 */
export function gridMargins(lift) {
  const sx = SUN[0] * H, sy = SUN[1] * H, r = RAY_RING;   // (the ring's radius every way: its taps at 60 degrees reach 0.87 of it)
  return [Math.max(sx + 1.6, r + sx + 1), Math.max(sy + 1.6, r + sy + 1), Math.max(1, r + 1), Math.max(lift * H + 1.6, r + lift * H + 1)];
}

let progs = {};
const prog = (k, v, f) => progs[k] ??= PIXI.Program.from(v, f, `moinen-maps-clouds-${k}`);
const RT_VERT = CLOUD_VERT;
/** The night veil's ceiling (nightCover; read every frame, so it can be tuned live): how far a light under a dense cloud core may lift
 * Foundry's illumination from the darkness toward the daylight (0: not at all, the first CLOUDEDGE veil; 1: no cap). CLOUDNIGHT
 * (owner 2026-12-06, "rozjaśnij noc pod chmurami"): 0.4 gives the deck back ~3/4 of its night brightness over lit streets while the
 * flame-shaped glow a fire painted on the cloud stays faint (measured on Test: Buildings, darkness 0.9: 0 / 0.3 / 0.4 / 0.5 / 1). */
export const NIGHT_VEIL = { ceil: 0.4 };
/** The layer's programs (made here, compiled by their first draw, or earlier by the idle pre-warm in weather.mjs). */
export function cloudPrograms() {
  return [prog("field", RT_VERT, FIELD_FRAG), prog("light", RT_VERT, LIGHT_FRAG), prog("shadow", CLOUD_VERT, SHADOW_FRAG), prog("rays", CLOUD_VERT, RAYS_FRAG),
    prog("body", CLOUD_VERT, BODY_FRAG)];
}
const IDENT = new PIXI.Matrix().toArray(true);
const ss = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };

export class CloudDisplay {
  constructor() {
    this.meshes = []; this.rtA = null; this.rtB = null;
    this.stats = { texels: 0, tps: 0, rays: 0, cover: 0, tickMs: 0 };
    this._tick = () => this.tick();
    this.ticking = false;
    this.off = new Float32Array(NOCT * 2);
    this.tor = new Float32Array(12);
    this._p = new PIXI.Point();
    this.build();
  }

  build() {
    const d = canvas.dimensions, sr = d.sceneRect, R = d.rect, bm = blendMode();
    this.grid = d.size;
    const quad = (r) => new PIXI.Geometry().addAttribute("aVertexPosition", [r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height], 2).addIndex([0, 1, 2, 0, 2, 3]);
    this.gScene = quad(sr); this.gAll = quad(R);
    const g = this.grid;
    const common = () => ({ uQ: 1, uLight: PIXI.Texture.WHITE, uGrid: new Float32Array([0, 0, TPS, g]), uSize: new Float32Array([1, 1]),
      uNight: 0, translationMatrix: IDENT });
    const place = (m, layer, elev) => { m.eventMode = "none"; Object.assign(m, { elevation: elev, sortLayer: layer, sort: 0, _lastSortedIndex: 0 });
      m.state.blendMode = bm; m.state.depthTest = false; m.state.culling = false; m.visible = false;
      // (the shadow lies on the map: in the weather's ground layer, ground-layer.mjs, which another module may lay on its surface)
      if ( layer === 254 ) addToGround(m); else canvas.primary.addChild(m);
      this.meshes.push(m); return m; };
    this.shadow = place(new PIXI.Mesh(this.gScene, new PIXI.Shader(prog("shadow", CLOUD_VERT, SHADOW_FRAG), { ...common(), uShade: new Float32Array(4), uPm: 0 })), 254, 0);
    this.rays = place(new PIXI.Mesh(this.gAll, new PIXI.Shader(prog("rays", CLOUD_VERT, RAYS_FRAG), { ...common(), uRay: new Float32Array(4), uEmit: new Float32Array(4) })), 997, Infinity);
    // the same shafts as light in Foundry's illumination at night (MAX_COLOR, as a light source; tick() attaches it): the scene's
    // darkness multiplies everything drawn on the map, the moonbeams included, so they lift the darkness where they fall (on the
    // map: the light ends at its edge, as the ground it lights)
    this.raysGlow = new PIXI.Mesh(this.gScene, new PIXI.Shader(prog("rays", CLOUD_VERT, RAYS_FRAG), { ...common(), uRay: new Float32Array(4), uEmit: new Float32Array(4) }));
    Object.assign(this.raysGlow, { eventMode: "none", blendMode: PIXI.BLEND_MODES.MAX_COLOR, visible: false });
    this.raysGlow.state.depthTest = false; this.raysGlow.state.culling = false;
    this.meshes.push(this.raysGlow);
    this.body = place(new PIXI.Mesh(this.gAll, new PIXI.Shader(prog("body", CLOUD_VERT, BODY_FRAG), { ...common(), uCl: new Float32Array(4), uTor: this.tor, uTorN: 0,
      uOff: this.off, uSeed: 1, uBolt: this.bolt = new Float32Array(4), uOcc: new Float32Array(4) })), 996, Infinity);
    // the bodies' cover in Foundry's illumination at night (nightCover; tick() attaches it): the same body, its alpha lowering the
    // illumination's ceiling (blend MIN: min(light, mix(1, ceiling, a))), so no light under a cloud lights it to full brightness
    const bu0 = this.body.shader.uniforms;
    this.veil = new PIXI.Mesh(this.gAll, new PIXI.Shader(prog("body", CLOUD_VERT, BODY_FRAG), { ...common(), uCl: bu0.uCl, uTor: this.tor, uTorN: 0,
      uOff: this.off, uSeed: 1, uBolt: this.bolt, uOcc: new Float32Array([0, 0, 0, 1]) }));   // (w: 1 / the bodies' opacity, nightCover)
    Object.assign(this.veil, { eventMode: "none", visible: false });
    this.veil.state.blendMode = PIXI.BLEND_MODES.MIN_COLOR; this.veil.state.depthTest = false; this.veil.state.culling = false;
    this.meshes.push(this.veil);
    // the two texture passes: one quad in texel units, drawn straight into its texture (as cells.mjs)
    this.rtQuad = new PIXI.Geometry().addAttribute("aVertexPosition", new Float32Array(8), 2).addIndex([0, 1, 2, 0, 2, 3]);
    const st = PIXI.State.for2d(); st.blend = false; st.depthTest = false; st.culling = false; this.rtState = st;
    this.fieldShader = new PIXI.Shader(prog("field", RT_VERT, FIELD_FRAG), { uGrid: new Float32Array(4), uOff: this.off, uSeed: 1, translationMatrix: IDENT });
    this.lightShader = new PIXI.Shader(prog("light", RT_VERT, LIGHT_FRAG), { uField: PIXI.Texture.WHITE, uGrid: new Float32Array(4), uSize: new Float32Array(2),
      uCl: new Float32Array(4), uSun: new Float32Array(SUN), uRays: 0, uRaysN: 20, translationMatrix: IDENT });
    this.ok = !!canvas.app.renderer.gl?.getExtension("EXT_color_buffer_float");
  }

  /** The weather's state (12 Hz) and the flag: what to show. */
  setState(st, P, now) {
    this.st = st; this.P = P;
    const cl = st?.fx?.clouds, cp = cl?.p ?? 0, CG = M.gates("clouds", cl?.s ?? 1);
    const wi = st?.fx?.wind, wp = wi?.p ?? 0, wc = wp * M.gate(M.TABLES.wind.cloud, wi?.s ?? 0) * M.WIND_CLOUD_COVER;
    // clouds condense out of a clear sky (their cover grows with their presence) and thin away again; the wind's shadows the same field
    const cc = CG.cover * ss(cp * 1.15);
    this.cover = Math.max(cc, wc);
    this.cp = cp; this.CG = CG; this.wc = wc;
    this.seed = P.seed | 0;
    const want = this.ok && this.cover > 0.002;
    this.arm(want);
  }

  arm(want) {
    if ( want === this.ticking ) return;
    this.ticking = want;
    if ( want ) canvas.app.ticker.add(this._tick); else { canvas.app.ticker.remove(this._tick); for ( const m of this.meshes ) m.visible = false; }
  }

  /** The view in squares. */
  viewSq() {
    const v = canvas.app.renderer.screen, st = canvas.stage, p = this._p, g = this.grid;
    p.set(0, 0); st.toLocal(p, undefined, p); const x0 = p.x / g, y0 = p.y / g;
    p.set(v.width, v.height); st.toLocal(p, undefined, p);
    return [x0, y0, p.x / g, p.y / g];
  }

  tick() {
    const t0 = performance.now(), P = this.P, st = this.st;
    if ( !P || !st || !canvas.stage ) return;
    // (its two texture passes and the meshes that read them: the clouds come once all are linked, gl-warm.mjs drawable)
    if ( !drawableAll(this.progs ??= cloudPrograms()) ) { for ( const m of this.meshes ) m.visible = false; return; }
    const now = this.now?.() ?? Date.now(), q = weatherQ();
    const lift = st.view?.lift ?? 0.5, g = this.grid;
    // the switches (mode, godrays) fade on the shared clock
    const C = P.clouds, sky = M.cloudSwitch(C.mode === "sky", C.modeT, now), rays = M.cloudSwitch(C.rays, C.raysT, now);
    const night = Math.min(1, Math.max(0, canvas.environment?.darknessLevel ?? 0));
    // the octaves' offsets: the drift x their motion share + their own evolution, mod the lattice period (in doubles)
    const [dx, dy] = M.cloudDrift(P, now), ts = now / 1000;
    for ( let k = 0; k < NOCT; k++ ) {
      const [fr, a, m, e] = OCT[k], c = Math.cos(a) * fr, s = Math.sin(a) * fr, X = dx * m, Y = dy * m;
      const ox = c * X - s * Y + e[0] * ts, oy = s * X + c * Y + e[1] * ts;
      this.off[k * 2] = ((ox % 256) + 256) % 256; this.off[k * 2 + 1] = ((oy % 256) + 256) % 256;
    }
    // the grid over the view (+ the margins every pass reads: gridMargins)
    const d = canvas.dimensions, R = d.rect;
    const [vx0, vy0, vx1, vy1] = this.viewSq(), [mL, mT, mR, mB] = gridMargins(lift);
    const X0 = Math.max(vx0, R.x / g) - mL, Y0 = Math.max(vy0, R.y / g) - mT;
    const X1 = Math.min(vx1, (R.x + R.width) / g) + mR, Y1 = Math.min(vy1, (R.y + R.height) / g) + mB;
    if ( X1 <= X0 || Y1 <= Y0 ) { for ( const m of this.meshes ) m.visible = false; return; }
    let tps = TPS * (q >= 0.999 ? 1 : 0.75 + 0.25 * q);
    while ( (X1 - X0) * (Y1 - Y0) * tps * tps > MAX_TEXELS && tps > 1 ) tps /= 2;
    const ox = Math.floor(X0 * tps) / tps, oy = Math.floor(Y0 * tps) / tps;
    const w = Math.ceil((X1 - ox) * tps), h = Math.ceil((Y1 - oy) * tps);
    this.ensure(w, h);
    const thr = coverThr(this.cover), soft = 0.035;
    // godrays: sun shafts by day, cooling to silver moonbeams at night (owner 2026-12-06: moon shafts at night too; until then they
    // faded out from darkness 0.6 and were gone at 0.95); at night they also light the darkness under them (raysGlow)
    const raysK = rays;
    const raysOn = this.cp > 0.001 && raysK > 0.001;
    const nRays = Math.max(10, Math.round(24 * (0.55 + 0.45 * q)));
    // FIELD, then LIGHT
    const fu = this.fieldShader.uniforms; fu.uGrid[0] = ox; fu.uGrid[1] = oy; fu.uGrid[2] = tps; fu.uSeed = this.seed;
    const lu = this.lightShader.uniforms;
    lu.uField = this.rtA; lu.uGrid[0] = ox; lu.uGrid[1] = oy; lu.uGrid[2] = tps; lu.uSize[0] = this.rtA.width; lu.uSize[1] = this.rtA.height;
    lu.uCl[0] = thr; lu.uCl[1] = soft; lu.uCl[2] = H; lu.uCl[3] = lift; lu.uRays = raysOn ? 1 : 0; lu.uRaysN = nRays;
    this.draw(this.rtA, this.fieldShader, w, h);
    this.draw(this.rtB, this.lightShader, w, h);
    // the stage passes
    for ( const m of this.meshes ) {
      const u = m.shader.uniforms;
      u.uLight = this.rtB; u.uGrid[0] = ox; u.uGrid[1] = oy; u.uGrid[2] = tps; u.uSize[0] = this.rtB.width; u.uSize[1] = this.rtB.height; u.uNight = night; u.uQ = q;
    }
    // shadow: the clouds' own darkness, the wind's lighter shadows where they make the cover
    const CG = this.CG, cc = this.cover > 0 ? Math.min(1, (CG.cover * ss(this.cp * 1.15)) / this.cover) : 0;
    // (the wind's shadows darken in with their cover: at a thin cover the threshold falls fastest, and a patch appeared within one or
    // two 12 Hz steps as the wind passed strength ~1; full from cover 0.06, so the steady levels 2 and 3 are unchanged)
    const su = this.shadow.shader.uniforms;
    su.uShade[0] = (cc * CG.shade + (1 - cc) * 0.2 * ss(this.wc / 0.06)) * (1 - 0.6 * night); su.uShade[1] = 1;
    this.shadow.visible = true;
    const ru = this.rays.shader.uniforms;
    ru.uRay[0] = raysOn ? this.cp * CG.rays * raysK : 0; ru.uRay[1] = this.cover; ru.uRay[2] = thr; ru.uRay[3] = Math.min(1, CG.body * ss(this.cp * 1.4) * sky);
    this.rays.visible = raysOn;
    const base = this.baseline(night);
    // (at night the bodies thin: under the dark sky they are seen mostly as the stars and map they hide, and where a light such as a
    // fire reaches them the scene's lighting would show them as flat bright shapes)
    const bu = this.body.shader.uniforms, bodyA = CG.body * ss(this.cp * 1.4) * sky * (1 - 0.25 * night);
    bu.uCl[0] = thr; bu.uCl[1] = soft; bu.uCl[2] = bodyA; bu.uCl[3] = 0.11; bu.uSeed = this.seed;
    this.vortex();
    this.body.visible = bodyA > 0.002;
    this.nightCover(base);
    this.nightRays(raysOn, base);
    this.stats.texels = w * h; this.stats.tps = tps; this.stats.rays = raysOn ? nRays : 0; this.stats.cover = this.cover; this.stats.thr = thr;
    this.stats.tickMs = performance.now() - t0;
  }

  /**
   * Foundry's illumination baseline now, mix(daylight, darkness, level), and its container; null by day (the baseline is the
   * daylight: nothing to draw there) or without lighting.
   */
  baseline(night) {
    const c = canvas.colors, box = canvas.effects?.illumination?.lights;
    const day = c?.ambientDaylight?.rgb, dark = c?.ambientDarkness?.rgb;
    const D = day && dark ? day.map((v, i) => v + (dark[i] - v) * night) : null;
    return box && D && D.some((v, i) => day[i] - v > 1 / 255) ? { box, D, day } : null;
  }

  /**
   * The bodies' cover in Foundry's illumination (CLOUDEDGE, owner 2026-12-06: the clouds no longer open over fire): at night a light
   * under a cloud, a fire's emission above all (white in the flames' shape, MAX), would light the body over it to full brightness, a
   * flat bright flame shape on the cloud. The veil, drawn after every light (blend MIN), caps the illumination under the body's
   * alpha at a ceiling between the baseline and the daylight (NIGHT_VEIL): the even glow of street lights and torches below it
   * passes, the hot centres (a fire's flame shape above all) are clipped to it (CLOUDNIGHT: the first veil pulled everything back
   * to the baseline, so the night under a cloud was black). Kept last but the moonbeams (nightRays: they light the ground under the
   * shafts).
   */
  nightCover(base) {
    const v = this.veil, on = !!base && this.body.visible;
    v.visible = on;
    if ( !on ) return;
    const { box, D, day } = base, c = NIGHT_VEIL.ceil;
    // (Foundry's lighting refresh empties the container and lights added later go after us: keep the veil after them)
    if ( v.parent !== box || box.children.at(-1) !== v && box.children.at(-1) !== this.raysGlow ) box.addChild(v);
    const u = v.shader.uniforms, bu = this.body.shader.uniforms;
    for ( let i = 0; i < 3; i++ ) u.uOcc[i] = D[i] + (day[i] - D[i]) * c;
    u.uOcc[3] = 1 / Math.max(0.05, bu.uCl[2]); u.uTorN = bu.uTorN; u.uSeed = bu.uSeed;
  }

  /**
   * The moonbeams in Foundry's illumination: the shafts' light added to its baseline where they fall, blend MAX_COLOR, the last in the
   * container (after the veil). Only at night (by day nothing is drawn).
   */
  nightRays(raysOn, base) {
    const g = this.raysGlow, on = raysOn && !!base;
    g.visible = on;
    if ( !on ) return;
    const { box, D } = base;
    // (Foundry's lighting refresh empties the container: put it back, as the fire and the storm do)
    if ( g.parent !== box || box.children.at(-1) !== g ) box.addChild(g);
    const gu = g.shader.uniforms, ru = this.rays.shader.uniforms;
    gu.uRay.set(ru.uRay); gu.uEmit[0] = D[0]; gu.uEmit[1] = D[1]; gu.uEmit[2] = D[2]; gu.uEmit[3] = 1;
  }

  /** Tornadoes thin the cloud bodies around them (their own wall cloud and deck are there). */
  vortex() {
    const list = vortices(), n = Math.min(3, list.length), T = this.tor;
    for ( let i = 0; i < n; i++ ) { const v = list[i]; T[i * 4] = v.x; T[i * 4 + 1] = v.y; T[i * 4 + 2] = Math.max(2, v.R * 1.3); T[i * 4 + 3] = v.p; }
    this.body.shader.uniforms.uTorN = n;
  }

  ensure(w, h) {
    if ( this.rtA && this.rtA.width >= w && this.rtA.height >= h ) return;
    const W = Math.max(this.rtA?.width ?? 0, Math.ceil(w / 64) * 64), Hh = Math.max(this.rtA?.height ?? 0, Math.ceil(h / 64) * 64);
    this.rtA?.destroy(true); this.rtB?.destroy(true);
    const mk = () => PIXI.RenderTexture.create({ width: W, height: Hh, resolution: 1, type: PIXI.TYPES.HALF_FLOAT, format: PIXI.FORMATS.RGBA,
      scaleMode: PIXI.SCALE_MODES.LINEAR, mipmap: PIXI.MIPMAP_MODES.OFF });
    this.rtA = mk(); this.rtB = mk();
  }

  /** One quad of w x h texels straight into a texture with PIXI's systems (as cells.mjs): bind, draw, bind back. */
  draw(rt, shader, w, h) {
    const r = canvas.app.renderer, RT = r.renderTexture;
    const qb = this.rtQuad.getBuffer("aVertexPosition"), b = qb.data;
    b[0] = 0; b[1] = 0; b[2] = w; b[3] = 0; b[4] = w; b[5] = h; b[6] = 0; b[7] = h; qb.update();
    r.batch.flush();
    const cur = RT.current, sf = (this._sf ??= new PIXI.Rectangle()).copyFrom(RT.sourceFrame), df = (this._df ??= new PIXI.Rectangle()).copyFrom(RT.destinationFrame);
    RT.bind(rt);
    r.shader.bind(shader);
    r.state.set(this.rtState);
    r.geometry.bind(this.rtQuad, shader);
    r.geometry.draw(PIXI.DRAW_MODES.TRIANGLES, 6, 0);
    bindBack(RT, cur, sf, df);
  }

  destroy() {
    canvas.app?.ticker?.remove(this._tick); this.ticking = false;
    for ( const m of this.meshes ) { m.parent?.removeChild(m); m.destroy(); }
    this.meshes = [];
    leftGround();
    this.gScene?.destroy(); this.gAll?.destroy(); this.rtQuad?.destroy();
    this.rtA?.destroy(true); this.rtB?.destroy(true); this.rtA = this.rtB = null;
  }
}
