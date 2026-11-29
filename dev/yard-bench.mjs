// YARD BENCH (page module, lane GM tab, FRONTED): "does a map stutter while you look at it" on the real ticker at the display rate.
//   const Y = await import("/modules/moinen-maps/dev/yard-bench.mjs");
//   await Y.run({ mode: "pan" | "zoom" | "idle" | "drag", secs: 8 })   -> drawn-frame cadence, CPU / GPU per drawn frame, hitches, and
//                                                                         what each long frame did (listeners, uploads, shader links, GC)
//   Y.layers() / await Y.set({ rain, parallax, light, tileDrape, damageDrape, tokenShift, coins, tokenParallax, destruction })
// Measured per drawn frame (PIXI Ticker.update wrapped): cpu = the whole update (every listener + the render submit), gpu = a
// TIME_ELAPSED query around it, interval = rAF time to rAF time of consecutive DRAWN frames (what the eye sees), per-listener time
// (TickerListener.emit wrapped, so listeners added later are timed too), texture uploads (texImage2D / texSubImage2D: n, ms),
// shader compiles / links, render-texture creations, JS heap drops (> 1 MB between frames = a GC). Long animation frames (LoAF)
// are kept with their scripts (source + duration). Frame budget: 1000 / display Hz (6.06 ms at 165 Hz).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (a, f) => { if ( !a.length ) return null; const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(f * s.length))].toFixed(2); };
export const dist = (a, budget = 6.06) => ({ n: a.length, p50: q(a, 0.5), p95: q(a, 0.95), p99: q(a, 0.99), max: a.length ? +Math.max(...a).toFixed(1) : null,
  overBudget: a.filter((x) => x > budget).length, over16: a.filter((x) => x > 16.7).length });

function probe() {
  const R = canvas.app.renderer, gl = R.gl, T = canvas.app.ticker, ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const undo = [], frames = [];
  let cur = null, pending = [];
  const L = (globalThis.PIXI?.TickerListener ?? T._head.constructor).prototype;
  const emit = L.emit;
  const names = new WeakMap();
  const label = (l) => { const fn = l._fn ?? l.fn; let n = names.get(fn);
    if ( n === undefined ) { n = `${l.context?.constructor?.name ?? ""}.${fn?.name || "anon"}:${String(fn).slice(0, 60).replace(/\s+/g, " ")}`; names.set(fn, n); } return n; };
  L.emit = function(dt) {
    if ( !cur || !(this._fn ?? this.fn) ) return emit.call(this, dt);
    const t = performance.now();
    try { return emit.call(this, dt); }
    finally { const ms = performance.now() - t; if ( ms > 0.05 ) { const k = label(this); cur.L[k] = (cur.L[k] ?? 0) + ms; } }
  };
  undo.push(() => { L.emit = emit; });
  const count = (name, timed) => {
    const o = gl[name];
    gl[name] = function(...a) { const t = timed ? performance.now() : 0; try { return o.apply(gl, a); } finally {
      const f = cur ?? between; f.gl[name] = (f.gl[name] ?? 0) + 1; if ( timed ) f.gl[name + "Ms"] = (f.gl[name + "Ms"] ?? 0) + performance.now() - t; } };
    undo.push(() => { gl[name] = o; });
  };
  let between = { gl: {} };
  for ( const n of ["texImage2D", "texSubImage2D", "compressedTexImage2D", "linkProgram", "compileShader", "bufferData", "readPixels", "getError"] ) count(n, true);
  for ( const n of ["createTexture", "createFramebuffer", "drawElements", "drawArrays"] ) count(n, false);
  const rtc = PIXI.RenderTexture.create;
  PIXI.RenderTexture.create = function(...a) { const f = cur ?? between; f.gl.RT = (f.gl.RT ?? 0) + 1; return rtc.apply(this, a); };
  undo.push(() => { PIXI.RenderTexture.create = rtc; });
  const upd = T.update;
  let skipped = 0;
  const onPre = () => { if ( cur ) cur.drawn = true; };
  R.on("prerender", onPre);
  undo.push(() => R.off("prerender", onPre));
  let lastDrawn = null, lastHeap = performance.memory?.usedJSHeapSize ?? 0;
  T.update = function(time) {
    const h = performance.memory?.usedJSHeapSize ?? 0;
    cur = { L: {}, gl: between.gl, raf: time, gcMB: lastHeap - h > 1048576 ? +((lastHeap - h) / 1048576).toFixed(1) : 0 };
    between = { gl: {} };
    let qq = null; if ( ext ) { qq = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, qq); }
    const t0 = performance.now();
    try { return upd.call(this, time); }
    finally {
      cur.cpu = performance.now() - t0;
      if ( ext ) gl.endQuery(ext.TIME_ELAPSED_EXT);
      cur.q = qq; cur.start = t0;
      if ( cur.drawn ) { cur.iv = lastDrawn === null ? null : time - lastDrawn; lastDrawn = time; frames.push(cur); lastHeap = performance.memory?.usedJSHeapSize ?? 0; }
      else { between.gl = cur.gl; skipped++; }   // PIXI's own cap skipped this update (nothing drawn): not a frame
      pending.push(cur); cur = null;
      if ( pending.length > 6 ) resolveQ();
    }
  };
  undo.push(() => { T.update = upd; });
  function resolveQ(all = false) {
    while ( pending.length && (all || pending.length > 3) ) {
      const f = pending[0];
      if ( f.q ) { if ( !gl.getQueryParameter(f.q, gl.QUERY_RESULT_AVAILABLE) ) { if ( !all ) break; } else f.gpu = gl.getQueryParameter(f.q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(f.q); f.q = null; }
      pending.shift();
    }
  }
  const loaf = [];
  let po = null;
  try { po = new PerformanceObserver((l) => { for ( const e of l.getEntries() ) loaf.push({ t: +e.startTime.toFixed(0), d: +e.duration.toFixed(1), block: +(e.blockingDuration ?? 0).toFixed(1),
    render: +((e.renderStart ? e.startTime + e.duration - e.renderStart : 0)).toFixed(1),
    scripts: (e.scripts ?? []).map((s) => ({ d: +s.duration.toFixed(1), inv: s.invoker, src: `${(s.sourceURL ?? "").replace(/^.*\/modules\//, "")}:${s.sourceFunctionName ?? ""}`, force: +(s.forcedStyleAndLayoutDuration ?? 0).toFixed(1) })) }); });
    po.observe({ type: "long-animation-frame", buffered: false }); } catch { po = null; }
  return {
    frames, loaf, skipped: () => skipped,
    async stop() { po?.disconnect(); await sleep(250); resolveQ(true); for ( const u of undo.reverse() ) u(); }
  };
}

/** Display period (ms) from rAF while idle (no work of ours). */
export async function displayPeriod(n = 90) {
  const t = []; await new Promise((r) => { const f = (x) => { t.push(x); if ( t.length < n ) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); });
  const g = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b); return +g[g.length >> 1].toFixed(3);
}

const sceneCentre = () => { const r = canvas.dimensions.sceneRect; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };

/** Motions. Every motion is time based (same path whatever the frame rate). */
function motion(mode, secs, { scale = 1.6, amp = 0.35 } = {}) {
  const c = sceneCentre(), r = canvas.dimensions.sceneRect, t0 = performance.now();
  let wheelAt = 0, dir = -1;
  return () => {
    const s = (performance.now() - t0) / 1000;
    if ( mode === "pan" || mode === "drag" ) {
      // a hand drag: a slow loop over the map (about 1.6 loops / 8 s), one canvas.pan per drawn frame, like pointermove
      const w = 2 * Math.PI * s / 5;
      canvas.pan({ x: c.x + Math.sin(w) * r.width * amp, y: c.y + Math.sin(2 * w) * r.height * amp * 0.8, ...(mode === "pan" ? { scale } : {}) });
    } else if ( mode === "zoom" ) {
      // wheel notches every 120 ms, in for 1.5 s then out for 1.5 s (Foundry's wheel handler + the module's smooth zoom)
      if ( s - wheelAt > 0.12 ) { wheelAt = s; const ph = Math.floor(s / 1.5) % 2; dir = ph ? 1 : -1;
        canvas._onMouseWheel({ delta: dir, deltaY: dir, clientX: innerWidth / 2 + 120 * Math.sin(s), clientY: innerHeight / 2, preventDefault() {}, stopPropagation() {}, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, target: canvas.app.view }); }
    }
    return s < secs;
  };
}

/** Run one measured take. mode: idle | pan | drag | zoom. Returns the summary (and `rows` with `rows: true`). */
export async function run({ mode = "pan", secs = 8, scale = 1.6, warm = 0, rows = false, label = "" } = {}) {
  const P = await displayPeriod(), budget = P;
  const c = sceneCentre();
  if ( mode !== "keep" ) canvas.pan({ x: c.x, y: c.y, scale });
  if ( warm ) await sleep(warm);
  const p = probe(), T = canvas.app.ticker;
  const mv = mode === "idle" ? null : motion(mode, secs, { scale });
  let go = true;
  const drive = () => { if ( mv && go ) go = mv(); };
  T.add(drive, null, PIXI.UPDATE_PRIORITY.INTERACTION + 1);
  const t0 = performance.now();
  await sleep(secs * 1000);
  T.remove(drive);
  await p.stop();
  const F = p.frames.filter((f) => f.start >= t0);
  const iv = F.map((f) => f.iv).filter((x) => x !== null), cpu = F.map((f) => f.cpu), gpu = F.map((f) => f.gpu).filter((x) => x !== undefined);
  const missed = iv.filter((x) => x > 1.5 * P);
  const long = F.filter((f) => f.iv !== null && f.iv > 2.5 * P).map((f) => ({ t: Math.round(f.start - t0), iv: +f.iv.toFixed(1), cpu: +f.cpu.toFixed(1), gpu: f.gpu === undefined ? null : +f.gpu.toFixed(1), gc: f.gcMB,
    top: Object.entries(f.L).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${v.toFixed(1)} ${k}`), gl: Object.fromEntries(Object.entries(f.gl).filter(([k]) => !/draw/.test(k)).map(([k, v]) => [k, +v.toFixed?.(1) || v])) }));
  // per-listener mean over all frames
  const Lsum = {}; for ( const f of F ) for ( const [k, v] of Object.entries(f.L) ) Lsum[k] = (Lsum[k] ?? 0) + v;
  const listeners = Object.entries(Lsum).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => [+(v / F.length).toFixed(3), k]);
  const glSum = {}; for ( const f of F ) for ( const [k, v] of Object.entries(f.gl) ) glSum[k] = (glSum[k] ?? 0) + v;
  const loaf = p.loaf.filter((e) => e.t >= t0).map((e) => ({ ...e, t: Math.round(e.t - t0) }));
  const out = { label, mode, secs, P, hz: +(1000 / P).toFixed(0), fps: +(1000 * iv.length / iv.reduce((a, b) => a + b, 0)).toFixed(1), drawn: F.length, skipped: p.skipped(), maxFPS: T.maxFPS,
    interval: dist(iv, 1.5 * P), cpu: dist(cpu, budget), gpu: dist(gpu, budget), missed: missed.length, missedPct: +(100 * missed.length / Math.max(1, iv.length)).toFixed(1),
    gcs: F.filter((f) => f.gcMB).length, gcMB: +F.reduce((a, f) => a + f.gcMB, 0).toFixed(1), long: long.slice(0, 15), listeners,
    gl: Object.fromEntries(Object.entries(glSum).map(([k, v]) => [k, +(v / F.length).toFixed(2)])), loaf: loaf.slice(0, 10), loafN: loaf.length,
    heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576) };
  if ( rows ) out.rows = F.map((f) => [Math.round(f.start - t0), f.iv === null ? null : +f.iv.toFixed(2), +f.cpu.toFixed(2), f.gpu === undefined ? null : +f.gpu.toFixed(2), f.gcMB]);
  return out;
}

/* ------------------------------------------------------------------ layers (toggles for attribution) */
const MP = () => game.modules.get("moinen-maps")?.api, PX = () => game.modules.get("moinens-map-parallax")?.api;
export function layers() {
  const st = (m, k) => { try { return game.settings.get(m, k); } catch { return undefined; } };
  return {
    weather: canvas.scene?.getFlag("moinen-maps", "weather")?.keys?.at(-1)?.fx ?? null,
    pxEnabled: st("moinens-map-parallax", "enabled"), pxClientOff: st("moinens-map-parallax", "clientOff"), pxLightOff: st("moinens-map-parallax", "lightOff"), pxTokens: st("moinens-map-parallax", "tokens"),
    coins: st("moinens-ai-gen", "tokenThickness"), coinsOff: st("moinens-ai-gen", "tokenThicknessOff"), tokenParallax: st("moinens-ai-gen", "tokenParallax"), fxOff: st("moinens-ai-gen", "parallaxFxDeviceOff"),
    pacing: st("moinen-maps", "framePacing")
  };
}

/**
 * One layer on / off (this client; rain writes the scene's weather flag: test worlds only, `restore()` puts the stored flag back).
 * keys: rain, parallax (whole filter: map, tiles, damage drape, token shift), lean (the parallax move only), light (cursor light),
 * tokenShift, coins (thick tokens), tokenParallax (ai-gen), destruction (the damage layer hidden).
 */
let savedWeather;
export async function set(o = {}) {
  const px = PX(), mp = MP();
  if ( "rain" in o ) {
    savedWeather ??= foundry.utils.deepClone(canvas.scene.getFlag("moinen-maps", "weather"));
    if ( o.rain ) await canvas.scene.setFlag("moinen-maps", "weather", savedWeather);
    else await mp.weather.clear({ now: true });
  }
  if ( "parallax" in o ) px.setAttached(!!o.parallax);
  if ( "lean" in o ) await game.settings.set("moinens-map-parallax", "clientOff", !o.lean);
  if ( "light" in o ) await game.settings.set("moinens-map-parallax", "lightOff", !o.light);
  if ( "tokenShift" in o ) await game.settings.set("moinens-map-parallax", "tokens", !!o.tokenShift);
  if ( "coins" in o ) await game.settings.set("moinens-ai-gen", "tokenThicknessOff", !o.coins);
  if ( "tokenParallax" in o ) await game.settings.set("moinens-ai-gen", "tokenParallax", !!o.tokenParallax);
  if ( "tokenFx" in o ) await game.settings.set("moinens-ai-gen", "parallaxFxDeviceOff", !o.tokenFx);
  if ( "destruction" in o ) { const d = mp.destruction.display?.(); for ( const c of [d?.objs, d?.fx] ) if ( c ) c.visible = !!o.destruction; }
  await sleep(1500);
  return layers();
}
export async function restore() {
  return set({ rain: true, parallax: true, lean: true, light: true, tokenShift: true, coins: true, tokenParallax: true, tokenFx: true, destruction: true });
}

/**
 * Frame-time overlay for films (DOM canvas above the board): the last 3 s of DRAWN-frame intervals as bars (green within one
 * display period, amber within two, red beyond), lines at 6.06 and 16.7 ms, and fps / p95 / missed share / CPU of the last 2 s.
 * `overlay(false)` removes it. `title` = a label in the corner ("BEFORE" / "AFTER").
 */
let ov = null;
export function overlay(on = true, title = "") {
  if ( ov ) { canvas.app.renderer.off("prerender", ov.pre); delete canvas.app.ticker.update; ov.el.remove(); cancelAnimationFrame(ov.raf); ov = null; }
  if ( !on ) return false;
  const el = document.createElement("canvas"), W = 560, H = 170; el.width = W; el.height = H;
  Object.assign(el.style, { position: "fixed", left: "50%", top: "8px", transform: "translateX(-50%)", zIndex: 100000, pointerEvents: "none", background: "rgba(0,0,0,0.72)", borderRadius: "6px" });
  document.body.append(el);
  const g = el.getContext("2d"), rows = [];
  let last = null, t0 = 0;
  const T = canvas.app.ticker, upd = T.update;
  // the whole update timed (every listener + the render), a frame counted only when it drew (prerender)
  let drew = false;
  const pre = () => { drew = true; };
  T.update = function(time) { drew = false; const a = performance.now(); try { return upd.call(this, time); } finally {
    if ( drew ) { if ( last !== null ) rows.push({ t: time, iv: time - last, cpu: performance.now() - a }); last = time; } } };
  const post = () => {};
  canvas.app.renderer.on("prerender", pre);
  const P = 1000 / 165, y = (ms) => H - 18 - Math.min(ms, 50) / 50 * (H - 66);
  const draw = () => {
    const now = performance.now(); while ( rows.length && now - rows[0].t > 3000 ) rows.shift();
    g.clearRect(0, 0, W, H);
    g.font = "bold 15px sans-serif"; g.fillStyle = "#fff"; g.fillText(title, 10, 20);
    const rec = rows.filter((r) => now - r.t < 2000), iv = rec.map((r) => r.iv).sort((a, b) => a - b);
    if ( iv.length ) {
      const fps = 1000 * iv.length / iv.reduce((a, b) => a + b, 0), p95 = iv[Math.floor(iv.length * 0.95)], miss = rec.filter((r) => r.iv > 1.5 * P).length / rec.length;
      const cpu = rec.map((r) => r.cpu ?? 0).sort((a, b) => a - b), c50 = cpu[cpu.length >> 1];
      g.font = "13px monospace"; g.fillText(`${fps.toFixed(0)} fps  p95 ${p95.toFixed(1)} ms  missed ${(miss * 100).toFixed(1)}%  cpu p50 ${c50.toFixed(2)} ms`, 10, 40);
    }
    for ( const [ms, c] of [[P, "#4c4"], [16.7, "#e44"]] ) { g.strokeStyle = c; g.beginPath(); g.moveTo(0, y(ms)); g.lineTo(W, y(ms)); g.stroke(); }
    const bw = W / 500;
    rows.forEach((r, i) => { g.fillStyle = r.iv > 2 * P + 1 ? "#f33" : r.iv > 1.5 * P ? "#fb3" : "#3c3"; const x = W - (rows.length - i) * bw; g.fillRect(x, y(r.iv), Math.max(1, bw - 0.3), H - 18 - y(r.iv)); });
    g.font = "11px sans-serif"; g.fillStyle = "#ccc"; g.fillText("drawn-frame interval, last 3 s (green line 6.06 ms = 165 Hz, red 16.7 ms)", 10, H - 4);
    ov.raf = requestAnimationFrame(draw);
  };
  ov = { el, pre, post, raf: 0 };
  ov.raf = requestAnimationFrame(draw);
  return true;
}
