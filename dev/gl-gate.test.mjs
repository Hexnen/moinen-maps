// THE DRAW WAITS, NOT THE PAGE (scripts/gl-warm.mjs drawable / gateMeshes): nothing of the module is drawn with a program that is not
// linked, its link runs in the background meanwhile, and a program that cannot be linked there still goes to PIXI. A fake context whose
// links finish when the test says so. Run: node dev/gl-gate.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

let n = 0; const ok = (v, m) => { n++; assert.ok(v, m); };
globalThis.requestAnimationFrame = (f) => setTimeout(f, 1);
let done = false, links = 0;
const gl = new Proxy({
  getExtension: () => ({ COMPLETION_STATUS_KHR: 0x91B1 }), createProgram: () => ({}), createShader: () => ({}), linkProgram: () => { links++; },
  getProgramParameter: (p, k) => (k === 0x91B1 ? done : true), getShaderParameter: () => done, isContextLost: () => false, fenceSync: undefined
}, { get: (t, k) => (k in t ? t[k] : /^[A-Z_0-9]+$/.test(String(k)) ? 1 : () => null) });
const R = { CONTEXT_UID: 7, gl, shader: { gl, generateProgram(s) { this.gl.createShader(1); this.gl.createShader(2); s.program.glPrograms[7] = { program: this.gl.createProgram() }; return s.program.glPrograms[7]; } } };
globalThis.CONFIG = { moinenMaps: {} };
globalThis.canvas = { app: { renderer: R } };
let drawn = 0;
globalThis.PIXI = { Mesh: class { constructor(p) { this.shader = { program: p }; } _renderDefault() { drawn++; } } };
const prog = () => ({ vertexSrc: "#version 300 es\nvoid main(){}", fragmentSrc: "#version 300 es\nvoid main(){}", glPrograms: {}, attributeData: {}, uniformData: {} });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const G = await import("../scripts/gl-warm.mjs");
const a = prog(), b = prog();
ok(G.drawable(a) === false, "a program that is not linked may not be drawn with");
ok(G.warming(a), "and its link runs in the background");
G.drawable(a); G.drawable(a);
await wait(30);
ok(links === 1, `asked again: still one link (${links})`);
G.gateMeshes([a]);
const m = new PIXI.Mesh(a), other = new PIXI.Mesh(b);
m._renderDefault(R); ok(drawn === 0 && G.gateStats.skips === 1, "a gated mesh is left out while its program links");
other._renderDefault(R); ok(drawn === 1, "a mesh of any other program is drawn as ever");
ok(G.skipsSettled() === false, "what was left out cannot be drawn yet");
done = true;
for ( let i = 0; i < 200 && !a.glPrograms[7]; i++ ) await wait(10);
ok(a.glPrograms[7], "linked"); ok(links === 1, "adopted: never linked a second time");
ok(G.drawable(a) && G.skipsSettled(), "and then it is drawn");
m._renderDefault(R); ok(drawn === 2, "the gated mesh too");

// a program nobody can link in the background: PIXI's own way after one try, never left out for ever
R.shader.generateProgram = R.shader._mmGenerate = () => { throw new Error("no link"); };
const c = prog(); ok(!G.drawable(c), "tried in the background");
for ( let i = 0; i < 200 && !G.drawable(c); i++ ) await wait(10);
ok(G.drawable(c) && !c.glPrograms[7], "given to PIXI when that ends without a program");
CONFIG.moinenMaps.shaderWait = false; ok(G.drawable(prog()), "CONFIG.moinenMaps.shaderWait = false: off");

// no draw path of the module compiles a program by itself
const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
ok(!/shader\.bind\([^)]*, true\)/.test(src("weather/cells.mjs")), "cells: no eager compile");
for ( const f of ["weather/cells.mjs", "weather/clouds.mjs", "weather/tornado.mjs", "weather/lens.mjs", "destruction/sharp-batch.mjs", "destruction/masked-map.mjs", "destruction/static-cache.mjs", "destruction/piece-gpu.mjs", "destruction/display.mjs"] )
  ok(/drawable(All)?\(/.test(src(f)), `${f}: asks before it draws`);
console.log(`gl-gate: ${n} checks passed`);
process.exit(0);
