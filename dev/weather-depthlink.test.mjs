// node dev/weather-depthlink.test.mjs (WXDEPTH, 2026-12-03) — the weather on a leaning map (moinens-map-parallax), from this side:
//   PLAIN    without the parallax every weather program is what it was: the shader files differ from the base commit only by the
//            uPm switch (0 = the old expression, to the character); the surface code lives only in the variants
//   VARIANT  surface-glsl.mjs: every anchor found exactly once, the variants carry the landing fetch, the lean and the ray test, no
//            constant arrays, under the link-size caps; the GLSL lean is the map's own (its march read backwards)
//   LAYER    ground-layer.mjs on a stub PIXI: the ground, the splashes and the cloud shadows in ONE container at 252, sorted; a filter
//            on it switches the passes to linear (NORMAL blend, uPm 1) when it renders, and back; empty -> gone
//   LINK     api.weather.depthLink v1: frozen, layers() null while nothing is drawn, the blend for the filter's result
//   RIDE     surface-ride.mjs on a stub surface api: variants swapped in only when linked and the parallax is drawn, uniforms from
//            gpu(), back to the plain shaders on onFrame(null) and on stop (listener removed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

// ---------------------------------------------------------------- PLAIN: the shader files vs the base commit, uPm aside
const BASE = process.env.WXDEPTH_BASE ?? "733aa88";
// PUDDLES (2026-12-03): the ground's puddle field and weight moved into the shared GLSL (the puddle pass reads the same puddles,
// puddle-glsl.mjs); the same expressions, so the base with exactly these moves applied must equal the current file
function puddleMoves(b) {
  const field = "float puddleField(vec2 c) {\n  vec2 p = c / 46.0;\n  float w = vnoise(p * 0.37 + 11.0, uSeed + 70);\n  return fbm3(p + 0.6 * vec2(w, -w), uSeed + 5);\n}\n";
  const cut = (s, a, by = "") => { assert.equal(s.split(a).length, 2, `puddle move anchor once: ${a.slice(0, 50)}`); return s.replace(a, () => by); };
  const water = "float waterS(vec4 i) { return sst(i.b - i.r - 0.04, 0.02) * sst(0.36 - lumOf(i.rgb), 0.02); }\n";
  b = cut(b, field + "\n");
  b = cut(b, water, water
    + "// THE PUDDLES (the ground draws them, the puddle pass reflects in them: puddle-glsl.mjs): the field, where the ground can hold one\n"
    + "// (flat, bright, not water), the field's threshold at puddle level p and wetness W; a puddle = el x sst(field - thr, 0.025)\n" + field
    + "float puddleEl(vec4 inf) { return sst(0.035 - inf.a * 0.25, 0.008) * sst(lumOf(inf.rgb) - 0.25, 0.02) * (1.0 - waterS(inf)); }\n"
    + "float puddleThr(float p, float W) { return p + (1.0 - min(W, 1.0)) * 0.35; }\n");
  return cut(b, "      float thr = uPuddle + (1.0 - min(W, 1.0)) * 0.35;\n      float el = sst(0.035 - con, 0.008) * sst(lum - 0.25, 0.02) * (1.0 - water);\n      float pw = el * sst(gPd - thr, 0.025);\n",
    "      float thr = puddleThr(uPuddle, W);\n      float pw = puddleEl(inf) * sst(gPd - thr, 0.025);\n");
}
const strip = (s) => s.split("\n").filter((l) => !/uniform float uPm;/.test(l)).join("\n").replace(/uPm > 0\.5 \? [^:]+ : /g, "");
// NIGHTRAYS (2026-12-06): the moonbeams' night emission into Foundry's illumination (clouds.mjs raysGlow) added these lines to
// clouds-glsl.mjs and nothing else: the current file with them taken out must equal the base
const NIGHT_RAYS = [
  "/** The moonbeams' light added to Foundry's illumination at night, per unit of shaft (clouds.mjs raysGlow). */",
  "export const RAYS_EMIT = 0.35;",
  "uniform vec4 uEmit;          // w = 1: the shafts' light into Foundry's illumination (MAX, clouds.mjs raysGlow): rgb = its baseline now",
  "  // (at night the scene's darkness multiplies what is drawn on the map: the shafts' own light also lifts the darkness where they",
  "  // fall, added to the baseline, so the moonbeams light the ground under them; by day the baseline is the daylight: no change)",
  "  if ( uEmit.w > 0.5 ) { if ( a <= 0.002 ) discard; fragColor = vec4(uEmit.rgb + vec3(0.62, 0.72, 0.95) * ${RAYS_EMIT.toFixed(3)} * a, 1.0); return; }"
];
const noNightRays = (s) => { let c = s; for ( const l of NIGHT_RAYS ) { assert.equal(c.split(l + "\n").length, 2, `NIGHTRAYS line once: ${l.slice(0, 50)}`); c = c.replace(l + "\n", () => ""); } return c; };
// CLOUDEDGE (2026-12-06, owner): no fade at the map's edge (edgeFade, uEdge, uEdgeW gone) and no opening over fire (uFire gone):
// the base with exactly these edits applied must equal the current file
function cloudEdge(b) {
  const cut = (s, a, by = "") => { assert.equal(s.split(a).length, 2, `CLOUDEDGE anchor once: ${a.slice(0, 50)}`); return s.replace(a, () => by); };
  b = cut(b, "uniform vec4 uEdge;          // the rect the pass fades out at: x0, y0, x1, y1 (squares)\nuniform float uEdgeW;        // the fade's width (squares)\n");
  b = cut(b, "float edgeFade(vec2 p) {\n  vec2 e = min(p - uEdge.xy, uEdge.zw - p);\n  return smoothstep(0.0, 1.0, clamp(min(e.x, e.y) / uEdgeW, 0.0, 1.0));\n}\n`;\n",
    "`;\n// (CLOUDEDGE, owner 2026-12-06: no fade at the map's edge: the shadow ends sharp at the map, the bodies and shafts at the canvas edge)\n");
  b = cut(b, " * uShade.x * edgeFade(p);", " * uShade.x;");
  b = cut(b, "uRay.x * edgeFade(p) * min(", "uRay.x * min(");
  b = cut(b, ") and open over burning fire\n// (its heat breaks the cloud above it, and the flames stay in view)\n", "); over fire and smoke as\n// anywhere else (owner 2026-12-06: no gap around them)\n");
  b = cut(b, "uniform vec4 uFire[12];      // burning fire: x, y, reach (squares), presence\nuniform int uFireN;\n");
  // (and the bodies' veil in Foundry's illumination at night, clouds.mjs nightCover: uOcc)
  b = cut(b, "uniform vec4 uBolt;          // the rain's lightning (storm.mjs): x, y, reach (squares), light (0: exactly the plain clouds)\n",
    "uniform vec4 uBolt;          // the rain's lightning (storm.mjs): x, y, reach (squares), light (0: exactly the plain clouds)\n"
    + "uniform vec4 uOcc;           // w > 0: the body's cover into Foundry's illumination at night (clouds.mjs nightCover): rgb = its baseline now, w = 1 / the bodies' opacity\n");
  b = cut(b, "  if ( a <= 0.001 ) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }\n  float l = clamp(",
    "  if ( a <= 0.001 ) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }\n"
    + "  // (at night a light under the cloud, a fire's flames above all, must not light the body over it: the cover pulls Foundry's\n"
    + "  // illumination back to the baseline, mix(light, baseline, k), k the body's own cover (its opacity divided out: a dense core takes\n"
    + "  // all the light under it), so the body is as dark as anywhere else and the lights show through its gaps and thin rims only)\n"
    + "  if ( uOcc.w > 0.0 ) { float k = min(1.0, a * uOcc.w); fragColor = vec4(uOcc.rgb * k, 1.0 - k); return; }\n  float l = clamp(");
  return cut(b, "  for ( int k = 0; k < 12; k++ ) {\n    if ( k >= uFireN ) break;\n    float r = length(p - uFire[k].xy) / uFire[k].z;\n"
    + "    a *= 1.0 - 0.95 * uFire[k].w * (1.0 - smoothstep(0.45, 1.0, r + 0.25 * (n + 0.5) * r));\n  }\n  a *= uCl.z * edgeFade(p);\n", "  a *= uCl.z;\n");
}
// CLOUDNIGHT (2026-12-06, owner "rozjaśnij noc pod chmurami"): the night veil caps the illumination (blend MIN, clouds.mjs
// NIGHT_VEIL) instead of pulling it back to the baseline; outside the body it draws nothing (discard), not black
function cloudNight(b) {
  const cut = cutOnce("CLOUDNIGHT");
  b = cut(b, "(clouds.mjs nightCover): rgb = its baseline now, w = 1 / the bodies' opacity",
    "(clouds.mjs nightCover, blend MIN): rgb = the light's ceiling under a dense core, w = 1 / the bodies' opacity");
  b = cut(b, "  if ( b.r < t - 0.08 ) { fragColor", "  if ( b.r < t - 0.08 ) { if ( uOcc.w > 0.0 ) discard; fragColor");
  b = cut(b, "  if ( a <= 0.001 ) { fragColor", "  if ( a <= 0.001 ) { if ( uOcc.w > 0.0 ) discard; fragColor");
  return cut(b, "  // (at night a light under the cloud, a fire's flames above all, must not light the body over it: the cover pulls Foundry's\n"
    + "  // illumination back to the baseline, mix(light, baseline, k), k the body's own cover (its opacity divided out: a dense core takes\n"
    + "  // all the light under it), so the body is as dark as anywhere else and the lights show through its gaps and thin rims only)\n"
    + "  if ( uOcc.w > 0.0 ) { float k = min(1.0, a * uOcc.w); fragColor = vec4(uOcc.rgb * k, 1.0 - k); return; }\n",
    "  // (at night a light under the cloud, a fire's flames above all, must not light the body over it to full brightness: the cover\n"
    + "  // caps Foundry's illumination (blend MIN) at a ceiling, mix(1, ceiling, k), k the body's own cover (its opacity divided out: a\n"
    + "  // dense core holds the whole cap). Light below the ceiling passes untouched, so the deck glows over a lit street as before; only\n"
    + "  // the hot centres are clipped, so a fire's white flame shape melts into its glow; the gaps and thin rims show the lights whole)\n"
    + "  if ( uOcc.w > 0.0 ) { float k = min(1.0, a * uOcc.w); fragColor = vec4(mix(vec3(1.0), uOcc.rgb, k), 0.0); return; }\n");
}
// TORNADO (2026-12-06): the tornado's ground cache keeps the weather blend's value (its cell pass drops the uPm switch) and the smooth
// show pass of cells.mjs applies it; these lines (and their comments) besides the uPm switch
const cutOnce = (tag) => (s, a, by = "") => { assert.equal(s.split(a).length, 2, `${tag} anchor once: ${a.slice(0, 50)}`); return s.replace(a, () => by); };
function tornadoCells(b) {
  const cut = cutOnce("TORNADO cells");
  b = cut(b, "/** The smooth show pass of a pass whose cached value is its final colour (the tornado's ground): a B-spline read of the cells. */",
    "/** The smooth show pass of a pass whose cached value is its final colour (the tornado's ground): a B-spline read of the cells; while\n"
    + " * the weather's ground layer is filtered (uPm, ground-layer.mjs) the weather blend's (add, k) is written as (add, 1 - k). */");
  return cut(b, "void main() { fragColor = bspline(uCells, ${v} - uCellO, uCellSz); }", "void main() { vec4 f = bspline(uCells, ${v} - uCellO, uCellSz); fragColor = vec4(f.rgb, f.a); }");
}
function tornadoGround(b) {
  const cut = cutOnce("TORNADO glsl");
  const line = 'export const GROUND_CELL_FRAG = GROUND_FRAG.replace("void main() {\\n  vec2 c = vP;", "uniform vec2 uCellO;\\nvoid main() {\\n  vec2 c = uCellO + floor(gl_FragCoord.xy) + 0.5;");';
  return cut(b, "/** The ground's cell pass (weather/cells.mjs): the same cell function, one fragment per art cell of a float texture. */\n" + line,
    "/** The ground's cell pass (weather/cells.mjs): the same cell function, one fragment per art cell of a float texture. It always caches\n"
    + " * the weather blend's (add, k): the ground layer switches uPm when it renders, after the frame's cells were made, so the show pass\n"
    + " * (cells.mjs showSmooth) applies the switch. */\n" + line.slice(0, -1) + '\n  .replace("fragColor = vec4(add, k);", "fragColor = vec4(add, k);");');
}
// (2026-12-24, the draw waits for its program: gl-warm.mjs drawable) no shader text, only when the cells are used
function drawWaits(b) {
  const cut = cutOnce("CELLS wait");
  b = cut(b, "import { warming } from \"../gl-warm.mjs\";",
    "import { drawableAll } from \"../gl-warm.mjs\";");
  b = cut(b, "    // (both programs compiled now, with the pass's other programs, not on the first frame the view zooms in: a hitch otherwise; not\n"
    + "    // while a background link of them runs - the arrival's or the pre-warm's, gl-warm.mjs - which PIXI then adopts: no blocking compile)\n"
    + "    if ( this.ok && !warming(cellProg) && !warming(showProg) ) try { const r = canvas.app.renderer; r.shader.bind(this.cellShader, true); r.shader.bind(this.showShader, true); r.shader.reset(); } catch { /* compiled on first use */ }",
    "    // (both programs linked in the background from now on, with the pass's other programs, not on the first frame the view zooms in: a hitch\n"
    + "    // otherwise. They were compiled HERE when no warm-up had them yet - a scene that loads faster than the arrival's early links start:\n"
    + "    // 0.3-1.6 s of a frozen page for each, 2026-12-24. Until they are linked the pass draws directly, `update`)\n"
    + "    this.progs = [cellProg, showProg];\n"
    + "    if ( this.ok ) drawableAll(this.progs);");
  b = cut(b, "    if ( !want ) { this.use(false); return false; }",
    "    // (the cells once both programs are linked; the direct pass, the same function per screen px, until then - and not even that one's\n"
    + "    // program linked: the mesh is left out, gl-warm.mjs gateMeshes)\n"
    + "    if ( !want || !drawableAll(this.progs) ) { this.use(false); return false; }");
  return b;
}
const BASE_EDITS = { "glsl.mjs": puddleMoves, "clouds-glsl.mjs": (b) => cloudNight(cloudEdge(b)), "cells.mjs": (b) => drawWaits(tornadoCells(b)), "tornado-glsl.mjs": tornadoGround };
for ( const f of ["glsl.mjs", "fx-glsl.mjs", "clouds-glsl.mjs", "cells.mjs", "tornado-glsl.mjs"] ) {
  let base = null;
  try { base = execFileSync("git", ["show", `${BASE}:scripts/weather/${f}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { /* no git here */ }
  if ( base === null ) { console.log(`(PLAIN: no git base ${BASE}, ${f} not compared)`); continue; }
  const cur = fs.readFileSync(path.join(root, "scripts/weather", f), "utf8").replace(/\r\n/g, "\n");
  const b0 = base.replace(/\r\n/g, "\n");
  eq(strip(f === "clouds-glsl.mjs" ? noNightRays(cur) : cur), strip(BASE_EDITS[f]?.(b0) ?? b0), `PLAIN ${f}: only the uPm switch (and the listed puddle moves / cloud / tornado edits) differ from ${BASE}`);
}

// CLOUDEDGE (clouds.mjs): the bodies and the shafts over the whole canvas rect (sharp to its edge, where Foundry masks the primary
// group), the shadow and the night glow over the map; no edge fade, no fire openings
{
  const C = fs.readFileSync(path.join(root, "scripts/weather/clouds.mjs"), "utf8");
  const has = (t) => C.includes(t);
  ok(has("this.body = place(new PIXI.Mesh(this.gAll,") && has("this.rays = place(new PIXI.Mesh(this.gAll,"), "CLOUDEDGE: bodies and shafts over the canvas rect");
  ok(has("this.shadow = place(new PIXI.Mesh(this.gScene,") && has("this.raysGlow = new PIXI.Mesh(this.gScene,"), "CLOUDEDGE: shadow and night glow on the map");
  ok(!/fireHoles|uFire|uEdge/.test(C), "CLOUDEDGE: no fire openings, no edge fade");
  ok(has("this.veil = new PIXI.Mesh(this.gAll, new PIXI.Shader(prog(\"body\"") && has("uOcc: new Float32Array([0, 0, 0, 1])") && has("uOcc: new Float32Array(4) })), 996"),
    "CLOUDEDGE: the night veil is the body program in veil mode; the body itself never (uOcc w 0)");
  ok(has("this.nightCover(base);\n    this.nightRays(raysOn, base);"), "CLOUDEDGE: the veil before the moonbeams in the illumination");
  // CLOUDNIGHT: the veil caps (MIN) at a ceiling between the baseline and the daylight, not at the baseline
  ok(has("this.veil.state.blendMode = PIXI.BLEND_MODES.MIN_COLOR;"), "CLOUDNIGHT: the veil's blend is MIN (a ceiling, not a pull to the baseline)");
  ok(has("for ( let i = 0; i < 3; i++ ) u.uOcc[i] = D[i] + (day[i] - D[i]) * c;") && /export const NIGHT_VEIL = \{ ceil: 0\.4 \};/.test(C),
    "CLOUDNIGHT: the ceiling = baseline + NIGHT_VEIL.ceil (0.4) x (daylight - baseline)");
}

// TORNADO (tornado.mjs, 2026-12-06): on a leaning map the ground and the marks lie on it (passes of the weather's ground layer, the
// marks' and the ground's programs switch to linear with uPm), the art stands at its base (parallax-link stand, a token's rigid shift)
{
  const T = fs.readFileSync(path.join(root, "scripts/weather/tornado.mjs"), "utf8");
  const G = await import("../scripts/weather/tornado-glsl.mjs");
  ok(T.includes("if ( m === this.show ) canvas.primary.addChild(m); else addToGround(m);") && /for \( const \[m, layer\] of \[\[this\.ground, 252\], \[this\.marks, 252\.5\], \[this\.show, 993\]\] \)/.test(T),
    "TORNADO the ground and the marks in the ground layer, the art in the primary group");
  ok(T.includes('stand(this.show, () => (this.show.visible ? this.base : null), "tornado");') && T.includes("this.base.x = g.ox + bx * g.ap; this.base.y = g.oy + by * g.ap;"),
    "TORNADO the art stands at its base (scene px), nothing while hidden");
  ok(/m\.parent\?\.removeChild\(m\); \}\n    leftGround\(\);/.test(T), "TORNADO a destroyed view leaves the ground layer");
  ok(T.includes("uTrack: this.track, uAlpha: 1, uPm: 0 }") && T.includes("uStage: stage, uPm: 0,"), "TORNADO uPm uniforms (ground, marks)");
  ok(G.GROUND_FRAG.includes("fragColor = vec4(add, uPm > 0.5 ? 1.0 - k : k);") && !G.GROUND_CELL_FRAG.includes("uPm > 0.5") && G.GROUND_CELL_FRAG.includes("fragColor = vec4(add, k);"),
    "TORNADO the ground switches, its cell pass caches the weather value");
  ok(G.PART_FRAG.includes("fragColor = uStage == 1 ? vec4(c * a, uPm > 0.5 ? a : 1.0 - a) : vec4(c * a, a);"), "TORNADO the marks switch (the art's debris never)");
  const { showSmooth } = await import("../scripts/weather/cells.mjs");
  ok(showSmooth("vP").includes("fragColor = vec4(f.rgb, uPm > 0.5 ? 1.0 - f.a : f.a);"), "TORNADO the cached ground's show pass switches");
  // the linear write is the weather blend: dst x k + add == dst x (1 - a) + add with a = 1 - k (premultiplied "over")
  for ( const [dst, k, add] of [[0.6, 0.8, 0.05], [0.2, 0.31, 0], [1, 1, 0.1]] ) ok(Math.abs((dst * k + add) - (dst * (1 - (1 - k)) + add)) < 1e-12, "TORNADO linear = weather blend");
}

// ---------------------------------------------------------------- stub PIXI / canvas
class Container {
  constructor() { this.children = []; this.parent = null; this.destroyed = false; this.visible = true; this.filters = null; this.rendered = 0; }
  addChild(c) { return this.addChildAt(c, this.children.length); }
  addChildAt(c, i) { c.parent?.removeChild(c); this.children.splice(i, 0, c); c.parent = this; return c; }
  removeChild(c) { const i = this.children.indexOf(c); if ( i >= 0 ) this.children.splice(i, 1); c.parent = null; return c; }
  render() { this.rendered++; }
  destroy() { this.destroyed = true; this.parent?.removeChild(this); }
}
const GL = { ONE: 1, ZERO: 0, SRC_ALPHA: 770, ONE_MINUS_SRC_ALPHA: 771, FUNC_ADD: 32774 };
globalThis.WebGL2RenderingContext = GL;
const blendModes = [[GL.ONE, GL.ONE_MINUS_SRC_ALPHA]];
let uid = 7;
class Shader { constructor(program, uniforms) { this.program = program; this.uniforms = uniforms; } destroy() { this.uniformGroup = null; } }
const progs = [];
globalThis.PIXI = {
  Container, Shader, BLEND_MODES: { NORMAL: 0 }, utils: { premultiplyBlendMode: [[], []] }, Texture: { WHITE: { white: 1 } },
  Program: { from: (v, f, name) => { const p = { vertexSrc: v, fragmentSrc: f, name, glPrograms: {} }; progs.push(p); return p; } }
};
const primary = new Container();
const ticker = { add() {}, remove() {} };
globalThis.canvas = { ready: true, primary, stage: { scale: { x: 0.8 } }, dimensions: { sceneRect: { x: 100, y: 50, width: 4000, height: 3000 }, size: 100 },
  app: { ticker, renderer: { CONTEXT_UID: uid, gl: null, state: { blendModes }, shader: { bind(s) { s.program.glPrograms[uid] = {}; }, reset() {} } } } };
const modules = new Map();
globalThis.game = { modules, settings: { get: () => undefined, register() {} }, i18n: { localize: (k) => k, format: (k) => k }, user: { isGM: true } };
globalThis.CONFIG = {};
// everything else the weather files touch at import (fire meshes, hooks, ...): inert proxies, as in weather-api.test
const any = (name) => new Proxy(function () {}, {
  get(t, k) { if ( k === Symbol.toPrimitive ) return () => 0; if ( k === "then" ) return undefined; if ( k === Symbol.iterator ) return function* () {}; if ( !(k in t) ) t[k] = any(`${name}.${String(k)}`); return t[k]; },
  apply: () => any(`${name}()`), construct: () => any(`new ${name}`), set(t, k, v) { t[k] = v; return true; }
});
const fallback = (o, name) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (t[k] = any(`${name}.${String(k)}`))) });
globalThis.PIXI = fallback(globalThis.PIXI, "PIXI");
globalThis.CONFIG = fallback(globalThis.CONFIG, "CONFIG");
globalThis.foundry = any("foundry"); globalThis.CONST = any("CONST"); globalThis.ui = any("ui");
globalThis.Hooks = { on() {}, once() {}, off() {}, callAll() { return true; }, call() { return true; } };
globalThis.document ??= any("document"); globalThis.window ??= globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 16);

// ---------------------------------------------------------------- VARIANT
const SG = await import("../scripts/weather/surface-glsl.mjs");
const { RAIN_VERT, RAIN_FRAG } = await import("../scripts/weather/glsl.mjs");
const { PART_VERT, PART_FRAG } = await import("../scripts/weather/fx-glsl.mjs");
const S = SG.surfaceSources();
for ( const [k, [vs, fsrc], pv, pf] of [["rain", S.rain, RAIN_VERT, RAIN_FRAG], ["part", S.part, PART_VERT, PART_FRAG]] ) {
  ok(!/sH\(|sShift|sHidden|uSDepth/.test(pv + pf), `VARIANT ${k}: the plain sources carry no surface code`);
  ok(vs.includes("sShift(") && vs.includes("sH(uOrigin.xy +") && vs.includes("flat out vec"), `VARIANT ${k} vert: lands and leans`);
  ok(fsrc.includes("if ( sHidden(vScr * uScreen,") && fsrc.includes("uniform vec4 uOrigin;"), `VARIANT ${k} frag: the ray test`);
  for ( const s of [vs, fsrc] ) ok(!/const\s+(float|int|vec\d|ivec\d)\s+\w+\s*\[/.test(s), `VARIANT ${k}: no const arrays`);
  ok(fsrc.length < 23500, `VARIANT ${k}: ${fsrc.length} chars under the display cap`);
  // the plain source is the variant minus the put-in lines
  let back = vs; for ( const [, add] of SG.SWAPS[k === "rain" ? "rainVert" : "partVert"] ) back = back.replace(add, "");
  eq(back, pv, `VARIANT ${k} vert: only additions`);
}
ok(S.rain[1].split("sTap(").length - 1 === SG.SURF_TAPS.length + 1, "rain: one call per tap (+ the definition)");
eq(S.part[0].split("sP = ").length - 1, 7 + 1, "part: every kind says where it stands (7 branches + the declaration)");
assert.throws(() => SG.swapIn("nothing here", [["missing anchor\n", "x"]], "t"), /anchor missing/);
assert.throws(() => SG.swapIn("a\na\n", [["a\n", "x"]], "t"), /not unique/);
n += 2;

// the GLSL lean, read in JS (sDrawn, sLean): a surface point drawn at s reads its own flat place back in the map's march
// (s - L(s) (h - ground) = P), capped or not, raised or dug
const sLean = (s, c, kz, cap) => { let L = [kz * (s[0] - c[0]), kz * (s[1] - c[1])]; const m = Math.hypot(...L); return m > cap ? L.map((x) => x * cap / Math.max(m, 1e-6)) : L; };
const sDrawn = (P, h, g, c, kz, cap) => {
  const dh = h - g, r = [P[0] - c[0], P[1] - c[1]], den = 1 - kz * dh;
  let s = [c[0] + r[0] / Math.max(den, 0.05), c[1] + r[1] / Math.max(den, 0.05)];
  if ( den <= 0.05 || kz * Math.hypot(s[0] - c[0], s[1] - c[1]) > cap ) { const k = cap * dh / Math.max(Math.hypot(...r), 1e-6); s = [P[0] + r[0] * k, P[1] + r[1] * k]; }
  return s;
};
const C = [800, 450];
for ( const [kz, cap] of [[0.09, 54], [0.18 * 0.5 * 1.6, 54], [0.03, 1000]] ) for ( const P of [[810, 460], [100, 50], [1500, 800], [790, 900]] ) for ( const h of [0.2, 0.45, 0.8, 1.4, 0.05] ) {
  const s = sDrawn(P, h, 0.2, C, kz, cap), L = sLean(s, C, kz, cap);
  const back = [s[0] - L[0] * (h - 0.2), s[1] - L[1] * (h - 0.2)];
  ok(Math.hypot(back[0] - P[0], back[1] - P[1]) < 1e-6 * (1 + Math.hypot(...P)), `VARIANT lean round trip kz ${kz} P ${P} h ${h}: ${back}`);
}
// ...and the GLSL text is that formula
ok(SG.SURF_GLSL.includes("float den = 1.0 - uSLean.z * dh;") && SG.SURF_GLSL.includes("s = P + r * (uSLean.w * dh / max(length(r), 1e-6));"), "VARIANT: the GLSL is the tested formula");

// ---------------------------------------------------------------- LAYER
const GLm = await import("../scripts/weather/ground-layer.mjs");
const { blendMode } = await import("../scripts/weather/display.mjs");
const WB = blendMode(), PMB = GLm.blendModePm();
eq(blendModes[WB].slice(0, 4), [GL.ONE, GL.SRC_ALPHA, GL.ZERO, GL.ONE], "LAYER the weather blend");
eq(blendModes[PMB].slice(0, 4), [GL.ONE, GL.ONE_MINUS_SRC_ALPHA, GL.ZERO, GL.ONE], "LAYER the filter's blend keeps the frame's alpha");
eq(GLm.blendModePm(), PMB, "LAYER registered once");
const mesh = (sortLayer) => ({ sortLayer, visible: false, destroyed: false, parent: null, state: { blendMode: WB }, shader: { uniforms: { uPm: 0 } } });
const shadow = mesh(254), ground = mesh(252), splash = mesh(253);
eq(GLm.groundShown(), null, "LAYER none yet");
GLm.addToGround(shadow); GLm.addToGround(ground); GLm.addToGround(splash);
const L = GLm.groundLayer();
eq(L.children.map((m) => m.sortLayer), [252, 253, 254], "LAYER sorted by sortLayer whatever the order they come in");
eq([L.sortLayer, L.elevation, L.parent === primary], [252, 0, true], "LAYER in the primary group at 252");
eq(GLm.groundShown(), null, "LAYER nothing visible: the link gives null");
ground.visible = true;
eq(GLm.groundShown(), L, "LAYER something drawn: the layer");
L.render({});
eq([ground.state.blendMode, ground.shader.uniforms.uPm, L.switches], [WB, 0, 0], "LAYER no filter: the weather blend, uPm 0, no switch");
L.filters = [{ enabled: true }];
L.render({});
eq([ground.state.blendMode, splash.state.blendMode, shadow.state.blendMode, ground.shader.uniforms.uPm, shadow.shader.uniforms.uPm], [0, 0, 0, 1, 1], "LAYER filtered: linear (NORMAL, uPm 1)");
const late = mesh(253); GLm.addToGround(late);
eq([late.state.blendMode, late.shader.uniforms.uPm], [0, 1], "LAYER a pass added while filtered writes linear at once");
L.filters = [{ enabled: false }]; L.render({});
eq([ground.state.blendMode, ground.shader.uniforms.uPm, late.shader.uniforms.uPm], [WB, 0, 0], "LAYER a disabled filter: back to the weather blend");
L.filters = null; L.render({});
eq(L.switches, 2, "LAYER one switch each way, none per frame");
for ( const m of [ground, splash, shadow, late] ) L.removeChild(m);
GLm.leftGround();
ok(L.destroyed && !primary.children.includes(L), "LAYER empty: gone");
eq(GLm.groundStatus(), null, "LAYER status none");
const L2 = GLm.groundLayer(); primary.removeChild(L2);
ok(GLm.groundLayer() !== L2, "LAYER torn down with the scene: made again");
GLm.leftGround();

// ---------------------------------------------------------------- LINK (weather.mjs)
const W = await import("../scripts/weather/weather.mjs");
const link = W.weatherApi.depthLink;
ok(Object.isFrozen(link) && link.v === 1 && typeof link.layers === "function" && typeof link.bounds === "function", "LINK v1, frozen");
eq(link.layers(), null, "LINK no layer: null");
eq(link.bounds(), { x: 100, y: 50, w: 4000, h: 3000 }, "LINK bounds: the scene rect");
eq(link.blend, PMB, "LINK the filter's blend");
const g2 = mesh(252); g2.visible = true; GLm.addToGround(g2);
eq(link.layers()?.ground, GLm.groundLayer(), "LINK the layer while drawn");
GLm.groundLayer().removeChild(g2); GLm.leftGround();

// ---------------------------------------------------------------- RIDE (surface-ride.mjs)
const R = await import("../scripts/weather/surface-ride.mjs");
eq(R.createSurfaceRide(() => [], { grid: () => 100, ap: () => 4 }), null, "RIDE no parallax module: no ride");
let subs = new Set(), gpu = null;
const surf = { version: 1, gpu: () => gpu, onFrame(fn) { subs.add(fn); return () => subs.delete(fn); } };
const px = { active: true, api: { surface: surf } };
modules.set("moinens-map-parallax", px);
ok(R.parallaxSurface() === surf, "RIDE the surface api");
px.active = false; eq(R.parallaxSurface(), null, "RIDE inactive module: none"); px.active = true;
const mk = () => { const sh = { program: { name: "plain" }, uniforms: { ...R.surfUniforms() } }; return { destroyed: false, shader: sh, plain: sh }; };
const air = mk(), snow = mk();
const ride = R.createSurfaceRide(() => [[air, "rain"], [snow, "part"]], { grid: () => 100, ap: () => 4 });
ok(!!ride && subs.size === 1, "RIDE subscribed once");
const frame = (s) => { for ( const fn of [...subs] ) fn(s); };
frame(surf);
ok(air.shader === air.plain, "RIDE parallax not drawn (gpu null): plain");
gpu = { depth: { d: 1 }, map: [10, 20, 4000, 3000], lo: -0.1, ground: 0.2, hMin: 0, hMax: 0.7, cx: 800, cy: 450, kz: 0.09, cap: 54, perSquare: 1 / 2.2 };
frame(surf);
ok(air.shader === air.plain, "RIDE not linked yet: plain (no compile on this frame)");
const [rp, pp] = R.surfacePrograms();
for ( let i = 0; i < 28; i++ ) frame(surf);
await new Promise((r) => setTimeout(r, 300));
ok(!rp.glPrograms[uid] && !pp.glPrograms[uid], "RIDE no link before 30 calm frames (not inside the weather's own warm-up burst)");
for ( let i = 0; i < 3; i++ ) frame(surf);
await new Promise((r) => setTimeout(r, 1200));   // (no KHR extension in the stub: one PIXI compile per idle callback)
ok(!!rp.glPrograms[uid] && !!pp.glPrograms[uid], "RIDE the variants were linked in the background");
frame(surf);
ok(air.shader.program === rp && snow.shader.program === pp, "RIDE drawn + linked: the variants");
ok(air.shader.uniforms === air.plain.uniforms, "RIDE the variant shares the plain shader's uniforms");
const u = air.shader.uniforms;
eq([u.uSDepth, [...u.uSMap], [...u.uSLean], u.uSZoom], [gpu.depth, [10, 20, 1 / 4000, 1 / 3000].map(Math.fround), [800, 450, 0.09, 54].map(Math.fround), 0.8], "RIDE uniforms from gpu()");
eq([...u.uSH].map((x) => +x.toFixed(6)), [0.2, -0.1, 0.7, +(1 / 2.2 * 4 / 100).toFixed(6)], "RIDE heights + height units per art px");
frame(null);
ok(air.shader === air.plain && snow.shader === snow.plain, "RIDE onFrame(null): plain again");
frame(surf); ok(air.shader.program === rp, "RIDE back on");
ride.stop();
ok(air.shader === air.plain && subs.size === 0, "RIDE stop: plain shaders, listener removed");
frame(surf); ok(air.shader === air.plain, "RIDE after stop: nothing");
eq(ride.status().swaps, 4, "RIDE swaps only on change");

console.log(`weather-depthlink: ok (${n} checks: plain programs unchanged, variants land / lean / hide, one ground layer, link v1, ride on and off, tornado ground lies / art stands)`);
