// LETR IMPWARM (1.9.39): the impact's warm-ups never hold the page. Live (stall audit 2026-12-03/04, world load): the idle warm-up worked
// ONE TOKEN WHOLE per idle callback (warmFigs: 30-120 ms, up to 290 ms on a loaded page), I.warm(list) worked whole in its caller's task, a
// play of a token not warmed yet worked its base whole in the call, and the struck figure's inked picture read the token picture a second
// time. Checks, on the engine's fake browser with a clock that runs in real time (so every budget is real):
//   - the scene's warm-up is worked off in steps inside idle periods: no idle callback runs longer than a few steps, while one token's
//     warm-up done whole costs several times that (the sensitivity probe: the measure can see a whole warm-up);
//   - the warm-up covers what a play needs at the call (the struck figure's inked picture too): a play of a warmed token works nothing out
//     in the call and lists no "fig" job;
//   - I.warm(list) queues (returns at once, works nothing in the call) and its tokens go before the scene's;
//   - a play of a token not warmed yet spends at most a few ms in the call and leaves the rest of its base as its first job;
//   - the inked figure made from figPix's read is the same picture as the one made from its own read (every pixel array put on a canvas).
// Run from check-impact.mjs (`run`), or alone: node scripts/letters/impact/check-impwarm.mjs -> "impact impwarm: N checks, F failed".
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

export async function run(ok) {
  if ( process.env.LETR_IMPWARM_LIFE ) return;
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--life"], { encoding: "utf8", env: { ...process.env, LETR_IMPWARM_LIFE: "1" }, timeout: 120000 });
  for ( const l of (r.stdout ?? "").split("\n").filter((x) => x.startsWith("FAIL")) ) console.log(l);
  ok(r.status === 0, `impwarm life: ${(r.stdout ?? "").trim().split("\n").at(-1)} ${r.stderr ? r.stderr.slice(0, 400) : ""}`);
}

async function life(ok) {
  const { setup } = await import("../testenv.mjs");
  const E = await setup();
  const { createImpact } = await import("./index.mjs");
  const D = await import("./draw.mjs");
  const board = document.createElement("div"); board.style.translate = ""; board.style.scale = "";
  document.getElementById = (id) => (id === "board" ? board : null);
  document.createElementNS = (ns, t) => { const el = document.createElement(t); el.querySelectorAll = () => [{ setAttribute() {} }, { setAttribute() {} }]; return el; };
  canvas.app = { ...(canvas.app ?? {}), ticker: { started: true, stop() {}, start() {} }, view: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } };
  const real = () => Number(process.hrtime.bigint()) / 1e6;
  /* the fake clock moves with real time too: a loop that stops on its budget stops on real milliseconds */
  const fake = performance.now, r0 = real();
  performance.now = () => fake() + (real() - r0);
  /* every canvas reads back a painted picture (an opaque square portrait with a figure on a plain ground), and every pixel array put on a
     canvas is recorded (its bytes, per canvas) */
  const puts = new Map();
  const hash = (d) => { let h = 2166136261 >>> 0; for ( let i = 0; i < d.length; i++ ) h = Math.imul(h ^ d[i], 16777619) >>> 0; return `${d.length}:${h}`; };
  globalThis.HTMLCanvasElement = document.createElement("canvas").constructor;
  const mk0 = document.createElement;
  let salt = 0;
  document.createElement = (t) => {
    const el = mk0.call(document, t);
    if ( t !== "canvas" ) return el;
    const x = el.getContext("2d"), my = ++salt;
    x.createImageData = (w, h) => ({ data: new Uint8ClampedArray(Math.max(0, w * h * 4) | 0) });
    x.putImageData = (id) => { puts.set(el, hash(id.data)); };
    x.getImageData = (x0, y0, w, h) => { const d = new Uint8ClampedArray(Math.max(0, w * h * 4) | 0), s = el._src ?? 0;
      for ( let j = 0; j < h; j++ ) for ( let i = 0; i < w; i++ ) { const o = (j * w + i) * 4, fig = Math.hypot(i - w / 2, j - h * 0.45) < Math.min(w, h) * 0.3;
        d[o] = fig ? (i * 7 + j * 3 + s) & 255 : 40; d[o + 1] = fig ? (i * 2 + j * 5) & 255 : 120; d[o + 2] = fig ? (i + j * 9) & 255 : 200; d[o + 3] = 255; }
      return { data: d }; };
    x.drawImage = (src) => { el._src = src?._src ?? src?._id ?? 0; };
    el._id = my;
    return el;
  };
  const tok = (id, x, y) => {
    const t = E.addToken(id, x, y, 0, {});
    const src = document.createElement("canvas"); src.width = 512; src.height = 512;
    t.mesh = { width: 100, height: 100, rotation: 0, scale: { x: 1, y: 1 }, texture: { baseTexture: { resource: { source: src } }, frame: { x: 0, y: 0, width: 512, height: 512 } } };
    t.visible = true; t.w = 100; t.h = 100;
    return t;
  };
  /* idle callbacks with a generous deadline, each timed in real ms */
  const idleMs = [];
  globalThis.requestIdleCallback = (fn) => setTimeout(() => { const t0 = real(); fn({ didTimeout: false, timeRemaining: () => 40 }); idleMs.push(real() - t0); }, 20);
  const P = { enabled: true, motion: "full", flashes: true, photosafe: true };
  const I = createImpact({ get prefs() { return P; } }, { state: { flashLog: [] } });
  const toks = ["a", "b", "c", "d", "e"].map((id, i) => tok(id, 1500 + i * 120, 1000));

  /* 1. the sensitivity probe: one token's warm-up done whole, on a page of its own (its own pictures: nothing shared) */
  const whole = (() => { const t = tok("probe", 1300, 1000), s = { src: t.mesh.texture.baseTexture.resource.source, sx: 0, sy: 0, sw: 512, sh: 512, w: 100, h: 100, rot: 0 };
    const env = { W: 1600, H: 900, tone: { a: "#ffd400", b: "#19a8ff" }, rimTone: "a", redOk: false, figs: [{ role: "also", cx: 0, cy: 0, sil: s }], makeCanvas: (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }, ctx2d: (c) => c.getContext("2d") };
    const t0 = real(); D.warmFigs(env); const ms = real() - t0; E.delToken("probe"); return ms; })();

  /* 2. the scene's warm-up: in steps, inside idle periods */
  idleMs.length = 0;
  Hooks.callAll("canvasReady");
  for ( let i = 0; i < 4000 && !(I.stats.warmed >= 1); i++ ) await E.tick(25);
  const most = Math.max(0, ...idleMs);
  if ( process.env.LETR_VERBOSE ) console.log("idle ms", idleMs.map((x) => x.toFixed(1)).join(" "), "whole", whole.toFixed(1), I.stats);
  ok(I.stats.warmed >= 1, `impwarm: the scene's warm-up ends (${I.stats.warmed ?? 0})`);
  ok(idleMs.length >= toks.length * 2, `impwarm: the warm-up of ${toks.length} tokens is worked off over many idle periods (${idleMs.length} callbacks)`);
  ok(most < Math.max(12, whole / 3), `impwarm: no idle callback holds the page long (longest ${most.toFixed(1)} ms; one token's warm-up whole ${whole.toFixed(1)} ms; step max ${(I.stats.warmStepMax ?? 0).toFixed(1)} ms)`);
  ok(whole > 12, `impwarm: the probe sees a whole warm-up (${whole.toFixed(1)} ms), so the measure can show one`);

  /* 3. a play of a warmed token works nothing out in the call and needs no inked-figure job */
  { const t0 = real(); const h = I.play({ kind: "crit", magnitude: 1.9, seed: 3, subject: toks[0], from: toks[1] }); const ms = real() - t0;
    const figJob = (h.jobs ?? []).some((j) => j.g && /figureOf/.test(String(j.g)));
    ok(h.alive && h.warmMs < 2 && !figJob, `impwarm: a play of warmed tokens works no base out in the call (${h.warmMs.toFixed(2)} ms base, ${ms.toFixed(1)} ms the whole call, fig job ${figJob})`);
    h.stop(); }

  /* 4. I.warm(list) queues: nothing in the call, its tokens first */
  { const n1 = tok("n1", 1900, 1100), n2 = tok("n2", 2000, 1100);
    const t0 = real(); const r = I.warm([n2, n1]); const ms = real() - t0;
    ok(r === 0 && ms < 3, `impwarm: I.warm(list) works nothing in the call (${ms.toFixed(2)} ms, -> ${r})`);
    const w0 = I.stats.warmed;
    for ( let i = 0; i < 4000 && I.stats.warmed === w0; i++ ) await E.tick(25);
    const t1 = real(); const h = I.play({ kind: "crit", magnitude: 1.9, seed: 4, subject: n1, from: n2 }); const ms1 = real() - t1;
    ok(I.stats.warmed > w0 && h.warmMs < 2, `impwarm: the named tokens were warmed in idle steps; their play works no base out (${h.warmMs.toFixed(2)} ms, call ${ms1.toFixed(1)} ms)`);
    h.stop(); }

  /* 5. a play of a token nobody warmed: a bounded piece in the call, the rest as its first job; it still plays out */
  { const cold = tok("cold", 2100, 1000);
    const t0 = real(); const h = I.play({ kind: "crit", magnitude: 1.9, seed: 5, subject: cold, from: toks[2], startAt: performance.now() + 800 }); const ms = real() - t0;
    ok(h.alive && h.warmMs < 8, `impwarm: a cold play works its base out for a few ms in the call (${h.warmMs.toFixed(1)} ms; the call ${ms.toFixed(1)} ms; whole warm-up ${whole.toFixed(1)} ms)`);
    const deferred = h.jobs.length >= 2 && typeof h.jobs[0].g === "function";
    ok(deferred || h.warmMs < 1, `impwarm: what is left of the base is the play's first job (${h.jobs.length} jobs, the first stepped ${deferred})`);
    for ( let i = 0; i < 300 && h.alive; i++ ) await E.tick(16);
    ok((await h.finished) === "done" && h.plan.frames.every((f) => f.cv !== undefined), "impwarm: the cold play still paints every drawing and plays out"); }

  /* 6. the inked figure from figPix's read = the inked figure from its own read (mask, inked, its negative: the same bytes) */
  { const t = tok("same", 2200, 1000), s = { src: t.mesh.texture.baseTexture.resource.source, sx: 0, sy: 0, sw: 512, sh: 512, w: 100, h: 100, rot: 0 };
    const envOf = () => ({ W: 1600, H: 900, sil: s, makeCanvas: (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }, ctx2d: (c) => c.getContext("2d") });
    const pics = (f) => [f.mask, f.art.bw, f.art.neg].map((c) => puts.get(c)).join("|");
    const own = D.runSteps(D.figureOfG(envOf()));             // its own read (nothing read before on this picture)
    const s2 = { ...s, src: document.createElement("canvas") }; s2.src._src = s.src._id; // the same picture (the same bytes read), a fresh cache
    const e2 = envOf(); e2.sil = s2; e2.figs = [{ role: "target", sil: s2 }];
    D.warmBase(e2);                                            // figPix reads it, then figureOf takes that read
    const shared = e2._tints.get("fig");
    ok(own.pixels && shared.pixels && pics(own) === pics(shared) && !pics(own).includes("undefined"), `impwarm: the inked figure made from figPix's read is the same picture (${pics(own) === pics(shared)})`); }
  E.restoreWarn?.();
}

if ( import.meta.url === pathToFileURL(process.argv[1] ?? "").href ) {
  let n = 0, failed = 0;
  const ok = (c, m) => { n++; if ( !c ) { failed++; console.log(`FAIL ${m}`); } };
  if ( process.argv.includes("--life") ) { await life(ok); console.log(`impwarm life: ${n} checks, ${failed} failed`); process.exit(failed ? 1 : 0); }
  await run(ok);
  console.log(`impact impwarm: ${n} checks, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
