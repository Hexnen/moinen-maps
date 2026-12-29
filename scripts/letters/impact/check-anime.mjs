// LETR ANIME (1.9.43): the hand-drawn critical. Pure parts (the cut-out, the motion, the plan's twins and calm variants, the light's real
// swings) and its life in the player with a stand-in for the graphics card (the real card is looked at live): nothing left behind, on the
// end, on stop, on a scene change; one owner of the canvas; a card that is not there, is late or is lost = the 2D twins on the same ticks.
// Run from check-impact.mjs (`run`), or alone: node scripts/letters/impact/check-anime.mjs -> "impact anime: N checks, F failed".
import { readFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { FRAMES, KIND_IDS, KINDS, LIMITS, TICK, planImpact, safety, twinPlan, trimWind, isFlash } from "./plan.mjs";
import { reachOf, areaKind, ANIME, FIELDS, ampOf, isAnime, lookOf, phaseOf, poseAt } from "./anime.mjs";
import { cutFigureG, inkMapG } from "./cutout.mjs";
import { runSteps } from "./draw.mjs";

const P0 = { enabled: true, motion: "full", flashes: true, photosafe: true };
/* the light of a whole-view drawing, measured on rendered frames (mean luminance, rounded); the scene in between = 0.35, a jolt = the scene */
const LIGHT = { core: 0.06, blaze: 0.6, nova: 0.1, crack: 0.03, flare: 0.6, hold: 0.45, nega: 0.08, cut: 0.1, mind: 0.08, wave: 0.6, shadow: 0.03, glare: 0.8, slam: 0.5 };
/* swings of 0.1 or more in opposite directions, the way back to the scene included; two swings = one flash */
function flashes(frames) {
  let ref = 0.35, dir = 0, n = 0;
  for ( const v of [...frames.map((f) => (f.full ? LIGHT[f.type] : 0.35)), 0.35] ) { if ( Math.abs(v - ref) < 0.1 ) continue; const d = Math.sign(v - ref); if ( d !== dir ) { n++; dir = d; } ref = v; }
  return n / 2;
}
export async function run(ok) {
  const plans = [];
  for ( const kind of KIND_IDS ) for ( const m of [0.2, 0.5, 0.8, 1.1, 1.6, 2] ) for ( const seed of [1, "x"] ) { const mk = () => planImpact({ kind, magnitude: m, seed, dir: 20 }); if ( isAnime(mk()) ) plans.push([`${kind} ${m}`, mk]); }
  ok(plans.length >= 16, `anime: every critical and the strong knock-downs are the drawn cut (${plans.length})`);
  for ( const [n, mk] of plans ) {
    const raw = mk(), p = safety(mk(), P0, { flashLog: [], now: 0, t0: 0 });
    ok(JSON.stringify(raw.frames.map((f) => f.type)) === JSON.stringify(p.frames.map((f) => f.type)), `anime: ${n}: a lone blow is not thinned`);
    ok(flashes(p.frames) <= LIMITS.fullPerImpact, `anime: ${n}: the light swings ${flashes(p.frames)} times`);
    const tw = twinPlan(safety(mk(), P0, { flashLog: [], now: 0, t0: 0 }));
    ok(!isAnime(tw) && flashes(tw.frames) <= LIMITS.fullPerImpact && tw.ms === raw.ms && tw.frames.every((f, i) => f.ticks === raw.frames[i].ticks), `anime: ${n}: the 2D twins keep the ticks and the flash count (${flashes(tw.frames)})`);
    /* the budget already spent: no full-view drawing at all, the carried ones fall with the one that opened them */
    const s = safety(mk(), P0, { flashLog: [-300, -200], now: 0, t0: 0 });
    ok(s.frames.every((f) => !f.full) && s.frames.some((f) => f.type === "jolt" || f.type === "ripple") && !s.frames.some((f, i) => f.type === "recoil" && s.frames[i - 1]?.type === "jolt"), `anime: ${n}: with no budget left the drawings become jolts`);
    for ( const [pr, g] of [[{ ...P0, flashes: false }], [{ ...P0, motion: "gentle" }], [{ ...P0, impact: "local" }], [P0, true], [{ ...P0, motion: "reduced" }]] ) {
      const c = safety(mk(), pr, { flashLog: [], now: 0, t0: 0, callerGentle: g });
      ok(!isAnime(c) && c.frames.every((f) => !f.full), `anime: ${n}: a calm seat (${JSON.stringify(pr)}) gets no drawn full-view frame, no bent scene`);
    }
  }
  /* 1.9.45: how far a blast's picture reaches says how big it was: it grows with the step and with the radius on this screen, a small one
     far away stays small, only the strongest always takes the view; a blast has a point, no pair, and a word of its own for each strength */
  { const W = 1920, H = 1080, full = Math.hypot(W, H), r = [0, 1, 2, 3, 4, 5].map((s) => reachOf(s, 60, W, H));
    ok(r.every((v, i) => !i || v > r[i - 1]) && r[5] >= full && r[2] < H / 2 && reachOf(3, 20, W, H) < H / 5 && reachOf(4, 60, W, H) > reachOf(4, 30, W, H), `anime: a blast's reach grows with its strength and size (${r.map(Math.round)})`);
    ok(areaKind("blast") && areaKind("landing") && !KIND_IDS.some((k) => areaKind(k) && !["blast", "landing"].includes(k)), "anime: only the blast and the landing are drawn from a point");
    for ( const kind of ["blast", "landing"] ) {
      const st = [0.2, 0.5, 0.7, 1.1, 1.5, 1.9].map((m) => planImpact({ kind, magnitude: m, seed: 1 })), n = st.map((p) => p.frames.filter((f) => f.full).reduce((a, f) => a + f.ticks, 0));
      ok(n[0] === 0 && n[1] === 0 && n[2] >= 1 && n.every((v, i) => i < 2 || v > n[i - 1]) && st.every((p, i) => p.frames.some((f) => f.type === "nova") === (i === 5)), `anime: ${kind}: fewer drawings the weaker, the negative for the strongest alone (${n})`);
    } }
  /* a carried drawing on its own is a flash like any other */
  { const p = planImpact({ frames: ["flare", "lines", "hold", "lines", "flare", "nega"] }); ok(p.frames.filter(isFlash).length === 4, "anime: a white drawing that follows no other counts as a flash");
    const g = safety(p, P0, { flashLog: [], now: 0, t0: 0 }); ok(g.frames.filter((f) => f.full).length <= 2, "anime: ... and the guard rations it"); }
  /* the tension gives way to an impact still showing */
  { const p = planImpact({ kind: "crit", magnitude: 1.6, seed: 1 }), pk = p.peakMs, ms = p.ms; ok(trimWind(p, 60) === 2 * TICK && Math.abs(p.peakMs - (pk - 2 * TICK)) < 1e-6 && Math.abs(p.ms - (ms - 2 * TICK)) < 1e-6 && p.frames[0].ticks === 1, "anime: trimWind cuts whole ticks off the front, the blow stays");
    ok(trimWind(p, 500) === 0 && trimWind(p, 0) === 0 && trimWind(planImpact({ kind: "hit", magnitude: 0.5 }), 20) === 0 && trimWind(p, 40) === TICK && p.frames[0].type === "crack", "anime: trimWind never cuts into the drawings"); }

  /* the motion: finite, settles to nothing, the bodies keep their size (no scale of a body exists), bounded shove */
  { let bad = 0, end = 0;
    for ( const mag of [0, 1, 2] ) for ( const RT of [0, 40, 300] ) for ( const RA of [0, 60] ) for ( const type of ANIME ) for ( let t = 0; t <= 500; t += 10 ) {
      const S = { D: [0.6, -0.8], k: 1.3, mag, RT, RA, gap: 30 }, u = poseAt(type, { t, ms: 500 }, S, 1);
      if ( ![...u.shove, ...Object.values(u).filter((v) => typeof v === "number")].every(Number.isFinite) || Math.hypot(...u.shove) > 80 * S.k || u.zoom < 1 || u.zoom > 1.08 || "scale" in u ) bad++;
      if ( type === "recoil" && t === 500 && (Math.hypot(...u.shove) > 0.6 || u.zoom > 1.001 || u.split > 0.2 || Math.abs(u.stretch) > 1e-3 || Math.abs(u.sT) > 0.5 || Math.abs(u.sA) > 0.5 || u.sat < 1 || Math.abs(u.ringA) > 0.5) ) end++;
    }
    /* short cuts of every kind end on the scene as it is too (nothing is cut off in mid-swing) */
    let cutOff = 0;
    for ( const kind of KIND_IDS ) for ( const mag of [0.2, 0.5, 0.8, 2] ) for ( const [type, ms] of [["recoil", 167], ["jolt", 125], ["recoil", 330], ["ripple", 167], ["ripple", 330]] ) {
      const u = poseAt(type, { t: ms, ms }, { D: [0.6, -0.8], k: 1.3, mag, RT: 100, RA: 60, gap: 30, kind }, 1);
      if ( Math.hypot(...u.shove) > 0.6 || u.zoom > 1.001 || u.split > 0.2 || Math.abs(u.stretch) > 1e-3 || Math.abs(u.sT) > 0.5 || Math.abs(u.sA) > 0.5 || Math.abs(u.slip) > 0.3 || Math.abs(u.rip[0]) > 0.3 || Math.abs(u.ringA) > 0.5 || u.sat < 0.99 || u.dim > 0.01 ) cutOff++;
    }
    ok(!cutOff, `anime: short cuts end on the scene as it is (${cutOff})`);
    /* the weaker the blow the less it moves; no blow = nothing struck, nobody lunges */
    { const A = [0.25, 0.5, 0.75, 1.05, 1.6, 2].map(ampOf), S = { D: [1, 0], k: 1, mag: 1, RT: 70, RA: 70, gap: 200 };
      ok(A.every((v, i) => i === 0 || v > A[i - 1]) && A[0] < A[4] * 0.4, `anime: the distortion grows with the strength (${A.map((v) => v.toFixed(2))})`);
      ok(["stress", "word"].every((kind) => ["wind", "mind", "hold", "recoil", "ripple"].every((type) => { const u = poseAt(type, { t: 60, ms: 160 }, { ...S, kind }); return u.sT === 0 && u.sA === 0; })), "anime: stress and a word strike no body");
      ok(poseAt("cut", { t: 0, ms: 40 }, S).slip > 0 && poseAt("recoil", { t: 20, ms: 160 }, { ...S, kind: "slash" }).slip > 0 && poseAt("recoil", { t: 20, ms: 160 }, { ...S, kind: "hit" }).slip === 0, "anime: only a blade slips the picture along its line"); }
    ok(!bad, `anime: the motion is finite and bounded (${bad})`); ok(!end, `anime: the recoil ends on the scene as it is (${end})`);
    const f = planImpact({ kind: "crit", magnitude: 2, seed: 1 }).frames; ok(phaseOf(f, 0, 10).ms === f[0].ticks * TICK && f.every((x, i) => x.type === "wind" || !ANIME.has(x.type) || lookOf(x, i).mode === 0 || FIELDS[lookOf(x, i).field]), "anime: every drawing has its ink"); }

  /* the cut-out: a transparent figure keeps its own outline; a coin loses its ring; a painted disc stays a disc; nothing = nothing */
  { const W = 96, pic = (fn) => { const d = new Uint8ClampedArray(W * W * 4); for ( let y = 0; y < W; y++ ) for ( let x = 0; x < W; x++ ) { const c = fn(x - W / 2 + 0.5, y - W / 2 + 0.5); if ( c ) d.set([...c, 255], (y * W + x) * 4); } return d; };
    const at = (m, x, y) => m[(y + W / 2) * W + x + W / 2];
    const a = runSteps(cutFigureG(pic((x, y) => (Math.abs(x) < 30 && Math.abs(y) < 12 ? [90, 120, 60] : null)), W, W));
    ok(a.kind === "alpha" && at(a.mask, 0, 0) > 200 && at(a.mask, 0, 30) < 20, `anime: a cut-out token keeps its outline (${a.kind})`);
    const e = runSteps(cutFigureG(pic(() => null), W, W)); ok(e.kind === "empty" && e.mask.every((v) => !v), "anime: an empty picture gives no figure");
    const r = pic((x, y) => { const q = Math.hypot(x, y); return q > 46 ? null : [(x * 7 + y * 3) & 255, (x * y) & 255, (y * 9) & 255]; }), b = runSteps(cutFigureG(r, W, W)), ink = runSteps(inkMapG(r, b.mask, W, W));
    ok(at(b.mask, 0, 0) > 200 && b.mask.filter((v) => v > 127).length > W * W * 0.35 && ink.length === W * W, `anime: a painted disc stays a solid picture (${b.kind})`); }

  /* 1.9.46: a framed portrait's plain ground does not sit on the ink's threshold (grey) in a finer picture; a token's stays as it was */
  { const n = 64, d = new Uint8ClampedArray(n * n * 4); for ( let i = 0; i < n * n; i++ ) { const x = i % n, v = x < 40 ? 120 : (x * 9 + ((i / n) | 0) * 5) & 255; d.set([v, v, v, 255], i * 4); }
    const m = new Uint8ClampedArray(n * n).fill(255), a = runSteps(inkMapG(d, m, n, n)), b = runSteps(inkMapG(d, m, n, n, true));
    ok(Math.abs(a[32 * n + 8] - 107) <= 2 && b[32 * n + 8] < 90, `anime: a plain ground goes dark, not grey (${a[32 * n + 8]} -> ${b[32 * n + 8]})`); }

  /* 1.9.47: the place a figure leaves has the figure's own outline: the function of the shader itself, read as JS (a square challenge was cut to a disc) */
  { const src = readFileSync(new URL("./anime-gl.mjs", import.meta.url), "utf8"), body = /float outBy\(vec2 v,float R,vec4 S\)\{(.*?)\}\r?\n/.exec(src)?.[1] ?? "";
    const js = body.replace(/vec2 a=abs\(vec2\((.+?),(.+?)\)\)\/S\.xy;/, "const a={x:Math.abs($1)/S.x,y:Math.abs($2)/S.y};").replace(/float /g, "const ").replace(/length\(v\)/g, "Math.hypot(v.x,v.y)").replace(/\b(cos|sin|max)\(/g, "Math.$1(");
    let f = null; try { f = new Function("v", "R", "S", js); } catch { /* said below */ } ok(!!f && body.length > 0, "anime: the outline of the left place can be read");
    if ( f && body ) {
      const R = 100, turned = (x, y, r) => ({ x: x * Math.cos(r) - y * Math.sin(r), y: x * Math.sin(r) + y * Math.cos(r) }), card = (z) => ({ x: 1, y: 1, z, w: 1 }), coin = { x: 1, y: 1, z: 0, w: 0 };
      for ( const r of [0, 0.35, -0.8, Math.PI / 4] ) ok(f(turned(97, 97, r), R, card(r)) < 1 && f(turned(-97, 97, r), R, card(r)) < 1 && f(turned(104, 0, r), R, card(r)) > 1, `anime: a square turned by ${r.toFixed(2)} keeps its corners`);
      ok(f({ x: 97, y: 48 }, R, { x: 1, y: 0.5, z: 0, w: 1 }) < 1 && f({ x: 0, y: 55 }, R, { x: 1, y: 0.5, z: 0, w: 1 }) > 1, "anime: an oblong picture by its own two sides");
      ok(f({ x: 97, y: 97 }, R, coin) > 1.3 && f({ x: 0, y: 99 }, R, coin) < 1, "anime: a coin stays a circle");
    }
    ok(/vec2 off\(vec2 s,vec2 c,float R,float d,vec4 S,vec2 M\)\{[^}]*outBy\(v,R,S\)[^}]*smoothstep\(0\.,\.08\*R,length\(M\)\)/.test(src), "anime: who has not moved leaves no place");
    const whole = (hole) => { const d = new Uint8ClampedArray(64 * 64 * 4); for ( let i = 0; i < 4096; i++ ) { const x = i % 64, y = i >> 6; d[i * 4] = 90 + x; d[i * 4 + 1] = 60 + y; d[i * 4 + 2] = 120; d[i * 4 + 3] = hole && Math.hypot(x - 31.5, y - 31.5) > 31 ? 0 : 255; } return d; };
    ok(runSteps(cutFigureG(whole(false), 64, 64)).kind === "alpha", "anime: a square picture is no coin"); }
  if ( !process.env.LETR_ANIME_LIFE ) {
    const { spawnSync } = await import("node:child_process");
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--life"], { encoding: "utf8", env: { ...process.env, LETR_ANIME_LIFE: "1" }, timeout: 120000 });
    for ( const l of (r.stdout ?? "").split("\n").filter((x) => x.startsWith("FAIL")) ) console.log(l);
    ok(r.status === 0, `anime life: ${(r.stdout ?? "").trim().split("\n").at(-1)} ${r.stderr ? r.stderr.slice(0, 600) : ""}`);
  }
}

/* a WebGL2 context that answers yes to everything and counts what is made and freed */
function fakeGL(log) {
  const made = new Set(), n = (k) => { const o = { k }; made.add(o); return o; }, listeners = {};
  const base = { made, listeners, drawingBufferWidth: 8, getExtension: (k) => (log.noExt ? null : { COMPLETION_STATUS_KHR: "done" }), createTexture: () => n("tex"), createFramebuffer: () => n("fb"), createVertexArray: () => ({}), createShader: () => ({}), createProgram: () => ({}),
    deleteTexture: (o) => made.delete(o), deleteFramebuffer: (o) => made.delete(o), getProgramParameter: (p, k) => { if ( k === "done" ) { log.polls++; return log.done; } if ( k === "LINK" ) { if ( !log.done && !log.noExt ) log.waited++; return !log.broken; } return 0; },
    getProgramInfoLog: () => "", getShaderInfoLog: () => "broken", LINK_STATUS: "LINK", ACTIVE_UNIFORMS: "AU", drawArrays: () => { log.draws++; }, readPixels: () => { log.waited++; } };
  return new Proxy(base, { get: (t, k) => (k in t ? t[k] : /^[A-Z0-9_]+$/.test(String(k)) ? String(k) : () => null) });
}
async function life(ok) {
  const { setup } = await import("../testenv.mjs");
  const E = await setup(), log = { draws: 0, polls: 0, waited: 0, done: true, noExt: false, broken: false }, gls = [];
  globalThis.WebGL2RenderingContext = class {};
  const mk0 = document.createElement;
  document.createElement = (t) => { const el = mk0.call(document, t); if ( t !== "canvas" ) return el; const g0 = el.getContext.bind(el), on = {}; el.addEventListener = (k, f) => { on[k] = f; };
    el.getContext = (k, a) => { if ( k !== "webgl2" ) return g0(k, a); const g = fakeGL(log); g.listeners.on = on; gls.push(g); return g; }; return el; };
  const { createImpact } = await import("./index.mjs");
  const board = document.createElement("div");
  document.getElementById = (id) => (id === "board" ? board : null);
  document.createElementNS = (ns, t) => { const el = document.createElement(t); el.querySelectorAll = () => [{ setAttribute() {} }, { setAttribute() {} }]; return el; };
  const post = new Set(); let started = true;
  globalThis.canvas ??= {};
  canvas.app = { ...(canvas.app ?? {}), stage: canvas.stage, ticker: { get started() { return started; }, stop() { started = false; }, start() { started = true; } }, view: { width: 1600, height: 900, getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    renderer: { on: (k, f) => post.add(f), off: (k, f) => post.delete(f), render: () => { for ( const f of [...post] ) f(); } } };
  const P = { ...P0 }, mk = () => createImpact({ get prefs() { return P; } }, { state: { flashLog: [] } });
  const kids = () => document.body.children.flatMap((r) => r.children ?? []).length;
  const sp = { kind: "crit", magnitude: 1.9, seed: 3, dir: 10, subject: { x: 700, y: 400 } };
  /* the first blow of a page: the card is asked, not waited for; the twins are shown */
  log.done = false;
  let I = mk(), h = I.play(sp);
  ok(h.alive && !h.gl && !isAnime(h.plan), "anime life: before the card is ready the 2D twins are shown"); h.stop();
  await E.tick(3000);
  ok(I.card === "compiling" && log.polls > 3 && log.waited === 0, `anime life: a compiling shader is polled, never waited for (${I.card}, ${log.polls} polls, ${log.waited} waits)`);
  log.done = true; await E.tick(1500); ok(I.card === "ready", `anime life: ready when the driver says so (${I.card})`);
  h = I.play(sp); ok(!!h.gl && isAnime(h.plan), "anime life: then the drawn cut plays");
  let on = 0, most = 0, d0 = log.draws; for ( let t = 0; t < h.plan.ms + 100; t += 16 ) { await E.tick(16); const n = document.body.children.flatMap((r) => (r.children ?? []).flatMap((w) => w.children ?? [])).filter((c) => c.className === "letr-anime" && c.style.display === "block").length; if ( n ) on++; most = Math.max(most, n); }
  ok(on > 30 && most === 1 && log.draws - d0 > 20, `anime life: its canvas is shown through the blow (${on} frames, ${log.draws - d0} draws)`);
  ok(!h.alive && kids() === 0 && post.size === 0 && started, "anime life: at the end nothing is left: canvas, listener, held scene");
  for ( const how of ["stop", "scene"] ) { await E.tick(1500); h = I.play({ ...sp, seed: how }); await E.tick(260); ok(post.size === 1, "anime life: the board is watched while a blow shows"); if ( how === "stop" ) h.stop(); else I.stopAll?.(); ok(!h.alive && kids() === 0 && post.size === 0 && started, `anime life: ${how}: undone at once`); }
  await E.tick(30000); ok(gls.at(-1).made.size <= 0, `anime life: the view-sized pictures are given back between fights (${gls.at(-1).made.size} left)`);
  ok(log.waited === 0, "anime life: nothing is read back from the card (a read waits for it)");
  /* two in a row, the second one named while the first still shows: one canvas, the second one waits for it */
  { const T = performance.now(), a = I.play({ ...sp, seed: "a", blowAt: T + 300 }), b = I.play({ ...sp, seed: "b", blowAt: T + 1500 }); ok(!!a.gl && !!b.gl, "anime life: two named blows"); await E.tick(3200); ok(!a.alive && !b.alive && kids() === 0 && post.size === 0, "anime life: two in a row leave nothing"); }
  /* 1.9.46: a show over the map: the board is never watched, rendered or copied, whatever is drawn; the finer figure is a picture of its own */
  { let renders = 0; const R = canvas.app.renderer, r0 = R.render; R.render = () => { renders++; r0(); };
    ok(I.can?.above === true && I.can.detail > 224, "anime life: the options are named (I.can)");
    for ( const s of [{ kind: "hit", frames: ["crack", "flare", "nega", "recoil"] }, { kind: "blast", frames: ["core", "blaze", "nova"] }] ) {
      h = I.play({ ...sp, ...s, seed: s.kind, above: true, detail: 640 }); ok(!!h.gl && h.gl.above && h.gl.reach === 0, `anime life: over the map: ${s.kind} is drawn, on the whole view`);
      const d = log.draws; let watched = 0; for ( let t = 0; t < h.plan.ms + 100; t += 16 ) { await E.tick(16); watched = Math.max(watched, post.size); }
      ok(watched === 0 && renders === 0 && log.draws > d && !h.alive && kids() === 0, `anime life: over the map: the board is left alone (${watched} watchers, ${renders} renders, ${log.draws - d} draws)`); await E.tick(1500); }
    R.render = r0;
    /* its hit is its own: a stronger blow of the map inside it is refused, one begun before ends where it starts */
    const T = performance.now(), up = I.play({ ...sp, kind: "hit", frames: ["crack", "flare", "nega"], seed: "up", above: true, blowAt: T + 1000 }), before = I.play({ ...sp, kind: "crit", magnitude: 2, seed: "under", blowAt: T + 900 }), late = I.play({ ...sp, kind: "crit", magnitude: 2, seed: "under2", blowAt: T + 1060 });
    ok(up.alive && !before.alive && !late.alive && (await late.finished) === "busy", "anime life: over the map: a critical under it does not replace it"); await E.tick(3000);
    const T2 = performance.now(), old = I.play({ ...sp, kind: "crit", magnitude: 2, seed: "o", blowAt: T2 + 200 }), over = I.play({ ...sp, kind: "hit", frames: ["crack", "flare", "nega"], seed: "p", above: true, blowAt: T2 + 700 });
    await E.tick(1500); ok((await old.finished) === "replaced" && (await over.finished) === "done", "anime life: over the map: a critical begun before it ends where it starts"); await E.tick(1500); }
  /* a calm seat never asks its card */
  { const n = gls.length; for ( const o of [{ motion: "reduced" }, { flashes: false }] ) { Object.assign(P, P0, o); const J = mk(); const x = J.play(sp); await E.tick(3000); ok(!x.gl && J.card === "none" && gls.length === n, `anime life: ${JSON.stringify(o)}: no card, no drawn frame`); } Object.assign(P, P0); }
  /* the card is lost in the middle of a blow: the blow ends clean, the next one is drawn in twins, and after it comes back in full */
  { h = I.play({ ...sp, seed: "lost" }); await E.tick(200); gls.at(-1).listeners.on.webglcontextlost({ preventDefault() {} }); await E.tick(h.plan.ms + 100); ok(!h.alive && kids() === 0 && started && I.card === "lost", "anime life: a lost card ends the blow clean");
    await E.tick(1200); h = I.play({ ...sp, seed: "l2" }); ok(h.alive && !h.gl, "anime life: ... the next one is drawn in twins"); await E.tick(1500);
    gls.at(-1).listeners.on.webglcontextrestored(); await E.tick(3000); h = I.play({ ...sp, seed: "l3" }); ok(!!h.gl, "anime life: ... and in full once the card is back"); h.stop(); }
  /* a shader that does not compile */
  { log.broken = true; const w = console.warn; console.warn = () => {}; const J = mk(); J.play(sp).stop(); await E.tick(4000); console.warn = w; ok(J.card === "off" && !J.play({ ...sp, seed: "z" }).gl, `anime life: a shader that fails = the twins for good (${J.card})`); J.stopAll?.(); log.broken = false; }
}

if ( import.meta.url === pathToFileURL(process.argv[1] ?? "").href ) {
  let n = 0, failed = 0;
  const ok = (c, m) => { n++; if ( !c ) { failed++; console.log(`FAIL ${m}`); } };
  if ( process.argv.includes("--life") ) { await life(ok); console.log(`anime life: ${n} checks, ${failed} failed`); process.exit(failed ? 1 : 0); }
  await run(ok);
  console.log(`impact anime: ${n} checks, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
