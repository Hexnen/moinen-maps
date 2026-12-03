// node dev/weather-puddles.test.mjs (PUDDLES, 2026-12-03) - reflections, rain rings and light glints on the rain's puddles:
//   PURE     nearestInView (lights / tokens near the view, nearest the centre first, capped), averageRGB (a token's colour)
//   SHARED   the ground and the puddle pass read ONE puddle (field, weight, threshold in GLSL_COMMON; no copy in either program)
//   GLSL     the three programs: cell / show / direct made from one source, ripples and glints per screen px only, no const arrays,
//            the surface code is SURF_GLSL's (not a copy), the march is cut short (10 taps + 3 halvings)
//   PASS     PuddlePass on a stub PIXI: in the ground layer right after the ground, shown only while wet with puddles and the mode not
//            off; rings only while it rains; follows the parallax surface only in "full" (uSurf from gpu(), 0 on onFrame(null),
//            listener gone when the mode drops or the pass is destroyed); lights (global and inactive skipped) and tokens (hidden
//            skipped) into the uniform arrays, capped; destroy leaves nothing in the layer
//   WIRING   display.mjs makes / ticks / destroys it; weather.mjs registers the client setting, pre-warms the programs, caps Low
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); n++; };

// ---------------------------------------------------------------- stub PIXI / canvas (as weather-depthlink.test)
class Container {
  constructor() { this.children = []; this.parent = null; this.destroyed = false; this.visible = true; this.filters = null; }
  addChild(c) { return this.addChildAt(c, this.children.length); }
  addChildAt(c, i) { c.parent?.removeChild?.(c); this.children.splice(i, 0, c); c.parent = this; return c; }
  removeChild(c) { const i = this.children.indexOf(c); if ( i >= 0 ) this.children.splice(i, 1); c.parent = null; return c; }
  destroy() { this.destroyed = true; this.parent?.removeChild(this); }
}
class Shader { constructor(program, uniforms) { this.program = program; this.uniforms = uniforms; } destroy() {} }
class Mesh { constructor(geometry, shader) { this.geometry = geometry; this.shader = shader; this.state = {}; this.visible = true; this.destroyed = false; this.parent = null; } destroy() { this.destroyed = true; } }
class Geometry { addAttribute() { return this; } addIndex() { return this; } getBuffer() { return { data: new Float32Array(8), update() {} }; } destroy() {} }
const GL = { ONE: 1, ZERO: 0, SRC_ALPHA: 770, ONE_MINUS_SRC_ALPHA: 771, FUNC_ADD: 32774 };
globalThis.WebGL2RenderingContext = GL;
const progs = [];
globalThis.PIXI = {
  Container, Shader, Mesh, Geometry, BLEND_MODES: { NORMAL: 0 }, utils: { premultiplyBlendMode: [[], []] }, Texture: { WHITE: { white: 1 } },
  State: { for2d: () => ({}) }, Matrix: class { toArray() { return [1, 0, 0, 0, 1, 0, 0, 0, 1]; } }, Rectangle: class {},
  Program: { from: (v, f, name) => { const p = { vertexSrc: v, fragmentSrc: f, name, glPrograms: {} }; progs.push(p); return p; } }
};
const primary = new Container();
const lightSources = new Map(), tokens = [];
class GlobalLightSource {}
globalThis.foundry = { canvas: { sources: { GlobalLightSource } } };
globalThis.canvas = { ready: true, primary, stage: { scale: { x: 1 }, worldTransform: { a: 1, d: 1, tx: 0, ty: 0 } },
  app: { renderer: { CONTEXT_UID: 7, gl: null, state: { blendModes: [[1, 771]] }, shader: { bind() {}, reset() {} }, screen: { width: 1600, height: 900 } } },
  effects: { lightSources }, tokens: { placeables: tokens }, environment: { darknessLevel: 0.8 }, visibility: { tokenVision: false }, masks: {} };
const modules = new Map();
globalThis.game = { modules };
globalThis.Hooks = { on() {}, once() {}, off() {}, callAll() { return true; } };

const P = await import("../scripts/weather/puddles.mjs");
const PG = await import("../scripts/weather/puddle-glsl.mjs");
const G = await import("../scripts/weather/glsl.mjs");
const SG = await import("../scripts/weather/surface-glsl.mjs");
const GLm = await import("../scripts/weather/ground-layer.mjs");

// ---------------------------------------------------------------- PURE
const V = { x0: 0, y0: 0, x1: 1000, y1: 600 };
const items = [{ x: 500, y: 300, r: 10, id: "c" }, { x: 1200, y: 300, r: 100, id: "out" }, { x: 1080, y: 300, r: 100, id: "edge" }, { x: 100, y: 100, r: 5, id: "far" }, { x: 520, y: 310, r: 1, id: "c2" }];
eq(P.nearestInView(items, V, 8).map((i) => i.id), ["c", "c2", "far", "edge"], "PURE nearest the centre first, the reach counts, outside dropped");
eq(P.nearestInView(items, V, 2).map((i) => i.id), ["c", "c2"], "PURE capped");
eq(P.nearestInView([], V, 3), [], "PURE none");
eq(P.averageRGB(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255, 9, 9, 9, 0])), [0.5, 0, 0.5], "PURE alpha-weighted average, transparent ignored");
eq(P.averageRGB(new Uint8ClampedArray([255, 255, 255, 0])), null, "PURE nothing opaque: null");

// ---------------------------------------------------------------- SHARED
const fieldDefs = (s) => s.split("float puddleField(vec2 c) {").length - 1;
ok(G.GLSL_COMMON.includes("float puddleField(vec2 c) {") && G.GLSL_COMMON.includes("float puddleEl(vec4 inf)") && G.GLSL_COMMON.includes("float puddleThr(float p, float W)"), "SHARED the puddle lives in GLSL_COMMON");
eq(fieldDefs(G.GROUND_FRAG), 1, "SHARED the ground has the field once (from COMMON)");
eq(fieldDefs(PG.PUDDLE_FRAG), 1, "SHARED the puddle pass has the field once (from COMMON)");
ok(G.GROUND_FRAG.includes("float pw = puddleEl(inf) * sst(gPd - thr, 0.025);") && G.GROUND_FRAG.includes("float thr = puddleThr(uPuddle, W);"), "SHARED the ground's puddle weight");
ok(PG.PUDDLE_FRAG.includes("el * sst(puddleField(c) - puddleThr(uPuddle, W), 0.025)"), "SHARED the pass's puddle weight is the ground's");

// ---------------------------------------------------------------- GLSL
const [direct, cell, show] = P.puddlePrograms();
eq([direct.name, cell.name, show.name], ["moinen-maps-weather-puddle", "moinen-maps-weather-puddleCell", "moinen-maps-weather-puddleShow"], "GLSL three programs");
ok(P.puddlePrograms()[0] === direct, "GLSL made once");
ok(cell.fragmentSrc.includes("fragColor = cellPuddle(c);") && !cell.fragmentSrc.includes("ripples(c, max"), "GLSL the cell pass: the reflection only");
ok(show.fragmentSrc.includes("bspline(uCells, c + rp.xy * 1.1 - uCellO, uCellSz)") && show.fragmentSrc.includes("f = puddleLook(c, f, r, rp);"), "GLSL the show pass: rings shake a second read, then the look");
ok(direct.fragmentSrc.includes("vec4 f = puddleLook(c, b, b, ripples(c, max(fw.x, fw.y)));"), "GLSL the direct pass: one evaluation");
for ( const p of [direct, cell, show] ) {
  ok(!/const\s+(float|int|vec\d|ivec\d)\s+\w+\s*\[/.test(p.fragmentSrc), `GLSL ${p.name}: no const arrays`);
  ok(p.fragmentSrc.split("uniform float uPm;").length - 1 === (p === cell ? 0 : 1), `GLSL ${p.name}: uPm declared once (the cell pass: none)`);
  ok(p.fragmentSrc.includes(SG.SURF_GLSL), `GLSL ${p.name}: the surface code is SURF_GLSL's`);
}
ok(PG.PUDDLE_FRAG.includes("for ( int i = 1; i <= 10; i++ )") && PG.PUDDLE_FRAG.includes("for ( int j = 0; j < 3; j++ )"), "GLSL the march: 10 taps + 3 halvings");
ok(PG.PUDDLE_FRAG.includes(`uniform vec4 uLtA[${PG.MAX_LIGHTS}];`) && PG.PUDDLE_FRAG.includes(`uniform vec4 uTkA[${PG.MAX_TOKENS}];`), "GLSL the light / token arrays");

// ---------------------------------------------------------------- PASS
const bm = 9;
const groundMesh = { sortLayer: 252, visible: true, destroyed: false, parent: null, state: {}, shader: { uniforms: { uPm: 0 } } };
const splashMesh = { sortLayer: 253, visible: true, destroyed: false, parent: null, state: {}, shader: { uniforms: { uPm: 0 } } };
GLm.addToGround(groundMesh); GLm.addToGround(splashMesh);
const pass = new P.PuddlePass(new Geometry(), { uHasInfo: 1, uSky: new Float32Array([0.8, 0.86, 0.93]) }, bm);
const layer = GLm.groundLayer();
eq(layer.children.map((m) => m === pass.mesh ? "puddle" : m.sortLayer), [252, "puddle", 253], "PASS right after the ground, before the splashes");
ok(pass.mesh.state.blendMode === bm && pass.mesh.visible === false, "PASS the weather blend, hidden until wet");
const geo = { ap: 3, ox: 100, oy: 50, grid: 96, aw: 1000, ah: 800 };
const ground = { uWet: 0, uPuddle: 0.6, uHasInfo: 1 };
const st = (rain) => ({ fx: rain ? { rain } : {}, perf: 1, view: { lift: 0.5, squash: 0.8 } });
pass.apply(st({ p: 1, s: 2 }), ground, geo, "full");
ok(!pass.mesh.visible, "PASS dry ground: nothing");
ground.uWet = 0.8;
pass.apply(st({ p: 1, s: 2 }), ground, geo, "off");
ok(!pass.mesh.visible, "PASS mode off: nothing");
pass.apply(st({ p: 1, s: 2 }), ground, geo, "simple");
ok(pass.mesh.visible && pass.u.uRain > 0.4, "PASS wet + rain: shown, rings");
pass.apply(st(null), ground, geo, "simple");
ok(pass.mesh.visible && pass.u.uRain === 0, "PASS rain stopped, puddles still wet: shown, no rings");
pass.apply(st({ p: 1, s: 2 }), { ...ground, uPuddle: 2 }, geo, "simple");
ok(!pass.mesh.visible, "PASS puddles off (level 1 / scene switch): nothing");
eq([...pass.u.uOrg], [100, 50, 3, 32], "PASS the art grid");
// the parallax surface: followed only in full
let sub = null, subs = 0;
const gpu = { depth: { d: 1 }, map: [0, 0, 2000, 1500], lo: 0, ground: 0.2, hMin: 0, hMax: 0.9, cx: 800, cy: 450, kz: 0.05, cap: 40, perSquare: 0.25 };
modules.set("moinens-map-parallax", { active: true, api: { surface: { version: 1, gpu: () => gpu, onFrame: (fn) => { sub = fn; subs++; return () => { sub = null; }; } } } });
pass.apply(st({ p: 1, s: 2 }), ground, geo, "simple");
ok(sub === null, "PASS simple: the surface is not followed");
pass.apply(st({ p: 1, s: 2 }), ground, geo, "full");
ok(typeof sub === "function" && subs === 1, "PASS full: one listener");
pass.apply(st({ p: 1, s: 2 }), ground, geo, "full");
ok(subs === 1, "PASS full again: still one listener");
sub({ gpu: () => gpu });
ok(pass.u.uSurf === 1 && pass.u.uRefl[2] === 1 && pass.u.uSDepth === gpu.depth && Math.abs(pass.u.uSH[3] - 0.25 * 3 / 96) < 1e-12, "PASS a frame of the parallax: depth bound, buildings on");
sub(null);
ok(pass.u.uSurf === 0 && pass.u.uRefl[2] === 0 && pass.u.uSDepth === PIXI.Texture.WHITE, "PASS the parallax stopped: flat again");
sub({ gpu: () => gpu });
pass.apply(st({ p: 1, s: 2 }), ground, geo, "simple");
ok(sub === null && pass.u.uSurf === 0, "PASS mode down to simple: listener gone, flat");
// lights and tokens
const light = (x, y, o = {}) => ({ active: true, data: { x, y, bright: 50, dim: 100, alpha: 0.5, ...o }, colorRGB: [1, 0.5, 0] });
lightSources.set("g", Object.assign(new GlobalLightSource(), { active: true, data: { x: 0, y: 0, bright: 1e6, dim: 1e6 } }));
lightSources.set("off", { ...light(500, 300), active: false });
lightSources.set("dark", light(500, 300, { bright: 0, dim: 0 }));
for ( let i = 0; i < 12; i++ ) lightSources.set(`l${i}`, light(300 + i * 40, 300));
const tok = (x, y, o = {}) => ({ visible: true, renderable: true, isVisible: true, mesh: {}, center: { x, y }, w: 96, h: 96, ...o });
tokens.push(tok(500, 300), tok(600, 300, { visible: false }), tok(700, 300, { isVisible: false }), tok(5000, 300));
pass.apply(st({ p: 1, s: 2 }), ground, geo, "simple");
pass.tick(12.5, { x0: 0, y0: 0, x1: 1600, y1: 900 });
eq(pass.u.uLtN, PG.MAX_LIGHTS, "PASS lights capped (global, inactive and radius-0 skipped)");
ok(Math.abs(pass.u.uLtA[0] - (740 - 100) / 3) < 1e-4 && Math.abs(pass.u.uLtA[1] - (300 - 50) / 3) < 1e-4, "PASS the nearest light first, in art cells");
ok(pass.u.uLtB[0] === 1 && Math.abs(pass.u.uLtB[1] - (0.45 + 0.55 * 0.5)) < 1e-6 && Math.abs(pass.u.uLtB[3] - P.LIGHT_SQ * 32) < 1e-4, "PASS a light's whiter tint and its height");
eq(pass.u.uTkN, 1, "PASS tokens: only visible ones in view");
ok(Math.abs(pass.u.uRefl[3] - (0.3 + 0.7 * 0.8)) < 1e-6, "PASS glints stronger at night");
ok(pass.u.uTime === 12.5 && pass.u.uScreenSz[0] === 1600, "PASS time and screen");
pass.hide();
ok(!pass.mesh.visible, "PASS hide");
pass.destroy();
ok(pass.mesh.destroyed && !layer.children.includes(pass.mesh) && sub === null, "PASS destroy: out of the layer, nothing followed");

// ---------------------------------------------------------------- WIRING (source text)
const disp = fs.readFileSync(path.join(root, "scripts/weather/display.mjs"), "utf8"), wx = fs.readFileSync(path.join(root, "scripts/weather/weather.mjs"), "utf8");
ok(disp.includes("this.puddles = new PuddlePass(") && disp.includes("this.puddles?.tick(T, v);") && disp.includes("this.puddles?.destroy(); this.puddles = null;") && disp.includes("this.puddles?.hide();"), "WIRING display makes, ticks, hides and destroys the pass");
ok(disp.includes("this.puddles?.apply(st, gu, g, st.reflect ?? \"off\");"), "WIRING display applies the client's mode");
ok(wx.includes('game.settings.register(MODULE_ID, "weatherPuddles"') && wx.includes('scope: "client"'), "WIRING the client setting");
ok(wx.includes("list.push(...puddlePrograms());"), "WIRING pre-warmed with the weather's programs");
ok(/m === "full" && perfMode\(\) === "low" \? "simple" : m/.test(wx), "WIRING Performance Low caps at simple");
console.log(`weather-puddles: ok (${n} checks: pure helpers, one shared puddle, three programs, the pass on a stub, wiring)`);
