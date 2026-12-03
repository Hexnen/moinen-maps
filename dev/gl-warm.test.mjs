// gl-warm.mjs: the shared shader pre-warm (fire first display). Offline, a mock WebGL2 context:   node dev/gl-warm.test.mjs
// Regression for the player-side "no fire for seconds" bug (2026-11-09): the background links were polled ONLY by requestAnimationFrame
// (a background tab never gets one: the warm-up, and the fire's first display waiting for it, stalled) and ran one after another (on a
// program-cache miss ten programs took ~14 s, one slow link holding all the rest).
import assert from "node:assert/strict";

const C = { VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, LINK_STATUS: 3, ACTIVE_ATTRIBUTES: 4, COMPLETION_STATUS_KHR: 5 };
let polls = 0;
function mockGl({ ext = true, linkPolls = () => 3 } = {}) {
  const live = new Set(), log = [], stat = { maxRunning: 0, readsWhileRunning: 0 };
  // (a link RUNS from linkProgram until a completion poll says done; a sync read meanwhile would wait for it in a real GPU process)
  const running = () => [...live].filter((o) => o.running).length;
  const read = (p) => { if ( [...live].some((o) => o.running && o !== p) ) stat.readsWhileRunning++; };
  const gl = {
    ...C, log, live, stat,
    getExtension: (n) => (ext && n === "KHR_parallel_shader_compile" ? { COMPLETION_STATUS_KHR: C.COMPLETION_STATUS_KHR } : null),
    createShader: () => { const s = { sh: 1 }; live.add(s); return s; },
    shaderSource: (s, src) => { s.src = src; }, compileShader() {},
    createProgram: () => { const p = { left: 0, links: 0, attribs: ["b", "a"] }; live.add(p); return p; },
    attachShader: (p, s) => { (p.sh ??= []).push(s); },
    linkProgram: (p) => { p.links++; p.left = linkPolls(p.sh[1].src, p.links); p.running = true; stat.maxRunning = Math.max(stat.maxRunning, running()); log.push(["link", p.sh[1].src, polls]); },
    getProgramParameter: (p, k) => {
      if ( k === C.COMPLETION_STATUS_KHR ) { if ( p.left > 0 ) { p.left--; return false; } p.running = false; return true; }
      read(p); p.running = false;
      if ( k === C.LINK_STATUS ) return true;
      if ( k === C.ACTIVE_ATTRIBUTES ) return p.attribs.length;
    },
    getActiveAttrib: (p, i) => { read(p); return { name: p.attribs[i] }; },
    bindAttribLocation() {},
    deleteProgram: (p) => live.delete(p), deleteShader: (s) => live.delete(s)
  };
  return gl;
}

// the browser: requestAnimationFrame NEVER fires (a background tab); timers do
let rafCalls = 0;
globalThis.requestAnimationFrame = () => { rafCalls++; return rafCalls; };
globalThis.cancelAnimationFrame = () => {};
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (f, ms, ...a) => realTimeout(() => { polls++; f(...a); }, Math.min(ms ?? 0, 1), ...a);
const compiled = [];
globalThis.PIXI = { Shader: class { constructor(p) { this.p = p; } } };
const setRenderer = (gl) => {
  globalThis.canvas = { app: { renderer: { gl, CONTEXT_UID: 7, shader: {
    bind: (s) => { compiled.push(s.p.name); (s.p.glPrograms ??= {})[7] = {}; }, reset() {} } } } };
};
const { warmPrograms, warmLink, warming, warmingCount, adoptStats } = await import("../scripts/gl-warm.mjs");
const prog = (name, v300 = true) => ({ name, vertexSrc: `${v300 ? "#version 300 es\n" : ""}void main(){}`, fragmentSrc: name });
const within = (p, ms, what) => Promise.race([p, new Promise((_, no) => realTimeout(() => no(new Error(`${what}: stalled (> ${ms} ms)`)), ms))]);

// 1. no requestAnimationFrame at all: the warm-up still finishes (timer poll), every program compiled by PIXI once, GL objects freed
{
  const gl = mockGl(); setRenderer(gl); compiled.length = 0;
  const list = ["art", "emb", "tile", "fuel", "show"].map((n) => prog(n));
  await within(warmPrograms(list, () => true), 3000, "background tab");
  assert.deepEqual(compiled, ["art", "emb", "tile", "fuel", "show"]);
  assert.equal(gl.live.size, 0, "throwaway programs and shaders deleted");
  assert.ok(rafCalls > 0, "a frame is still asked for (a fronted tab polls once a frame)");
}

// 2. parallel (stall audit 2026-12-03): every background link starts at once, and no synchronous GL read (relink, adoption) is made
// while any link runs; with CONFIG.moinenMaps.warmLinks = 6: six start at once, never more than six run together, a slow one does not
// hold the others' start; all ten still done
{
  polls = 0;
  const gl0 = mockGl({ linkPolls: (src) => (src === "art" ? 40 : 2) }); setRenderer(gl0); compiled.length = 0;
  const names = ["art", "emb", "tile", "fuel", "show", "front", "smoke", "ground", "emit", "occ"];
  await within(warmPrograms(names.map((n) => prog(n)), () => true), 5000, "parallel");
  const all = gl0.log.filter(([k]) => k === "link");
  assert.equal(all.length, 10);
  assert.ok(all.every(([, , at]) => at === 0), "all ten links issued at once, before the first poll");
  assert.equal(gl0.stat.readsWhileRunning, 0, "no sync read while a link runs");
  assert.equal(compiled.length, 10);
  polls = 0;
  const gl = mockGl({ linkPolls: (src) => (src === "art" ? 40 : 2) }); setRenderer(gl); compiled.length = 0;
  globalThis.CONFIG = { moinenMaps: { warmLinks: 6 } };
  await within(warmPrograms(names.map((n) => prog(n)), () => true), 5000, "pool 6");
  delete globalThis.CONFIG;
  const first = gl.log.filter(([k]) => k === "link");
  assert.equal(first.length, 10);
  assert.equal(first.filter(([, , at]) => at === 0).length, 6, "six links issued at once, before the first poll");
  assert.ok(first.slice(6).every(([, , at]) => at < 40), "the rest start before the slow one is done");
  assert.ok(gl.stat.maxRunning <= 6, `at most six links at once (${gl.stat.maxRunning})`);
  assert.equal(gl.stat.readsWhileRunning, 0, "no sync read while a link runs");
  assert.equal(compiled.length, 10);
  assert.equal(gl.live.size, 0);
  // CONFIG.moinenMaps.warmLinks sets the pool; GLSL 1 relinks (a sync attribute read) also wait for the running links
  const gl2 = mockGl({ linkPolls: (src, n) => (src === "s0" ? 30 : 1 + n) }); setRenderer(gl2); compiled.length = 0;
  globalThis.CONFIG = { moinenMaps: { warmLinks: 3 } };
  await within(warmPrograms(["s0", "s1", "s2", "s3", "s4", "s5", "s6"].map((n) => prog(n, false)), () => true), 5000, "pool 3");
  delete globalThis.CONFIG;
  assert.equal(gl2.log.filter(([k]) => k === "link").length, 14, "each GLSL 1 program linked twice");
  assert.ok(gl2.stat.maxRunning <= 3, `at most three (${gl2.stat.maxRunning})`);
  assert.equal(gl2.stat.readsWhileRunning, 0);
  assert.equal(compiled.length, 7);
}

// 3. GLSL 1: the relink with sorted attribute bindings (as PIXI 7 does it) still happens, once, after the first link completes
{
  const gl = mockGl(); setRenderer(gl); compiled.length = 0;
  await within(warmPrograms([prog("g1", false), prog("g3", true)], () => true), 3000, "glsl1");
  const links = gl.log.filter(([k]) => k === "link").map(([, s]) => s);
  assert.deepEqual(links.sort(), ["g1", "g1", "g3"]);
}

// 4. already compiled programs are skipped; no longer live: it stops, frees everything, compiles nothing
{
  const gl = mockGl({ linkPolls: () => 1e9 }); setRenderer(gl); compiled.length = 0;
  const done = prog("done"); done.glPrograms = { 7: {} };
  let alive = true; realTimeout(() => { alive = false; }, 30);
  await within(warmPrograms([done, prog("slow")], () => alive), 3000, "cancel");
  assert.deepEqual(compiled, []);
  assert.equal(gl.live.size, 0);
  assert.ok(!gl.log.some(([, s]) => s === "done"), "a compiled program is not linked again");
}

// 5. warmLink alone (exported) also completes without requestAnimationFrame
{
  const gl = mockGl(); setRenderer(gl);
  await within(warmLink(gl, prog("one"), () => true), 3000, "warmLink");
  assert.equal(gl.live.size, 0);
}

// 6. no KHR_parallel_shader_compile: plain PIXI compiles (one per idle callback), all of them
{
  const gl = mockGl({ ext: false }); setRenderer(gl); compiled.length = 0;
  globalThis.requestIdleCallback = (f) => realTimeout(f, 1);
  await within(warmPrograms([prog("a"), prog("b")], () => true), 3000, "no ext");
  assert.deepEqual(compiled, ["a", "b"]);
  assert.equal(gl.log.length, 0, "no background links without the extension");
}

// 7. ADOPTION (zz-arrival): PIXI's own generateProgram is served the program linked in the background - no second compile or link, the
// linked GL program kept (not deleted) and stored where PIXI stores it; warming() tells the programs in flight
{
  const gl = mockGl({ linkPolls: () => 2 }); setRenderer(gl); compiled.length = 0;
  const S = canvas.app.renderer.shader; S.gl = gl;
  const gen = [];
  S.generateProgram = function (shader) {   // (PIXI 7's call order, enough of it)
    const g = this.gl, p = shader.program;
    const vs = g.createShader(g.VERTEX_SHADER); g.shaderSource(vs, p.vertexSrc); g.compileShader(vs);
    const fs = g.createShader(g.FRAGMENT_SHADER); g.shaderSource(fs, p.fragmentSrc); g.compileShader(fs);
    const prog = g.createProgram(); g.attachShader(prog, vs); g.attachShader(prog, fs); g.linkProgram(prog);
    if ( !g.getProgramParameter(prog, g.LINK_STATUS) ) throw new Error("link");
    g.deleteShader(vs); g.deleteShader(fs);
    gen.push(p.name); (p.glPrograms ??= {})[7] = { program: prog };
  };
  S._mmGenerate2 = S.generateProgram;
  const list = ["w1", "w2", "w3"].map((n) => prog(n));
  const n0 = adoptStats.n;
  const run = warmPrograms(list, () => true);
  assert.ok(list.every((p) => warming(p)) && warmingCount() === 3, "in flight while linking");
  await within(run, 3000, "adopt");
  assert.equal(warmingCount(), 0);
  assert.deepEqual(gen, ["w1", "w2", "w3"]);
  assert.deepEqual(compiled, [], "no PIXI recompile after an adoption");
  assert.equal(adoptStats.n - n0, 3);
  assert.equal(gl.log.filter(([k]) => k === "link").length, 3, "one link each: the background one");
  const kept = list.map((p) => p.glPrograms[7].program);
  assert.ok(kept.every((g) => gl.live.has(g)), "the adopted GL programs stay alive");
  assert.equal(gl.live.size, 3, "only the adopted programs remain (their shaders deleted)");
  assert.equal(gl.stat.readsWhileRunning, 0, "adopted with no link running");
  // a generateProgram that fails: the program is compiled by PIXI as before, nothing leaks
  // PIXI wants a program while its background link still runs: its generateProgram waits for THAT link and adopts it (no new compile)
  {
    const gl2 = mockGl({ linkPolls: () => 1e9 }); setRenderer(gl2); const S2 = canvas.app.renderer.shader; S2.gl = gl2;
    S2.generateProgram = S._mmGenerate2;
    const p = prog("hurry"), w0 = adoptStats.waited; let alive = true;
    const run2 = warmPrograms([p], () => alive);
    const links0 = gl2.log.filter(([k]) => k === "link").length;
    S2.generateProgram({ program: p });                     // (what ShaderSystem.bind does for an uncompiled program)
    assert.equal(adoptStats.waited - w0, 1, "adopted the running link");
    assert.equal(gl2.log.filter(([k]) => k === "link").length, links0, "no second link");
    assert.ok(gl2.live.has(p.glPrograms[7].program));
    alive = false; await within(run2, 3000, "hurry");
    // two warm-ups of one program at once share one link
    const gl3 = mockGl({ linkPolls: () => 3 }); setRenderer(gl3); const S3 = canvas.app.renderer.shader; S3.gl = gl3; S3.generateProgram = S._mmGenerate2;
    const q = prog("twice");
    await within(Promise.all([warmPrograms([q], () => true), warmPrograms([q], () => true)]), 3000, "shared");
    assert.equal(gl3.log.filter(([k, src]) => k === "link" && src === "twice").length, 1, "one link for two warm-ups");
    assert.ok(q.glPrograms?.[7], "adopted");
    setRenderer(gl); canvas.app.renderer.shader = S;
  }
  S.generateProgram = S._mmGenerate = () => { throw new Error("boom"); };
  gl.live.clear(); compiled.length = 0;
  await within(warmPrograms([prog("f1")], () => true), 3000, "adopt fail");
  assert.deepEqual(compiled, ["f1"]);
  assert.equal(gl.live.size, 0);
  // the A/B switch: CONFIG.moinenMaps.warmAdopt = false -> the old path (PIXI compile)
  S.generateProgram = S._mmGenerate = () => { throw new Error("not called"); };
  globalThis.CONFIG = { moinenMaps: { warmAdopt: false } }; compiled.length = 0;
  await within(warmPrograms([prog("off1")], () => true), 3000, "adopt off");
  assert.deepEqual(compiled, ["off1"]);
  delete globalThis.CONFIG;
  delete S.generateProgram; delete S._mmGenerate; delete S.gl;
}

// 8. afterReadyIdle: followed from canvasDraw (never cut off by a canvasReady listener returning false) to canvas.ready, then `ms` later
// in an idle callback; a scene torn down first cancels it
{
  const hooks = {}; globalThis.Hooks = { on: (k, f) => (hooks[k] ??= []).push(f) };
  globalThis.requestIdleCallback = (f) => realTimeout(f, 1);
  const { afterReadyIdle } = await import("../scripts/gl-warm.mjs");
  let runs = 0; afterReadyIdle(() => runs++, 5);
  const fire = (k) => (hooks[k] ?? []).forEach((f) => f());
  canvas.ready = false; fire("canvasDraw");
  await new Promise((r) => realTimeout(r, 30));
  assert.equal(runs, 0, "not before the scene is ready");
  canvas.ready = true;
  await within(new Promise((r) => { const t = () => (runs ? r() : realTimeout(t, 5)); t(); }), 3000, "afterReadyIdle");
  assert.equal(runs, 1);
  fire("canvasDraw"); fire("canvasTearDown");
  await new Promise((r) => realTimeout(r, 40));
  assert.equal(runs, 1, "cancelled by a teardown");
}

console.log("gl-warm: 8 checks ok (no-rAF background tab, parallel links in a pool with no read while linking, GLSL 1 relink, skip/cancel, warmLink, no-KHR, adoption + wait-for-link + shared link, afterReadyIdle)");
