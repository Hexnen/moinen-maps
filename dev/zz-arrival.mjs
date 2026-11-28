// FIRST ENTRY onto a heavy scene (ZZ-ultra), cold: a FRESH browser profile (empty HTTP cache, IndexedDB, GPU program cache), headed
// Chrome on the real display (vsync), one seat. Records from the document's start: every rAF interval, long animation frames (LoAF, with
// their scripts), long tasks, the GL calls that block the main thread (texture uploads, program link waits, readPixels), Foundry's
// canvas hooks, and a CPU profile (sampling) - then cuts the timeline into windows and attributes each long frame.
//
//   node dev/zz-arrival.mjs run   --base <origin> --user <name> --to <scene> [--back <scene>] [--mode switch|login] [--ms 30000]
//                                 [--settle 8000] [--w 1920 --h 1080] [--throttle 1] [--profile 1] [--out f.json] [--label s] [--cfg js]
//        switch: log in (lands on the active scene = --back), settle, then canvas.draw(--to) by Scene#view (GM or player);
//        login:  log in while --to is ALREADY the active scene (the entry is the page's first canvas)
//   node dev/zz-arrival.mjs admin --base <origin> --user <name> --js "<async body>"     one fresh GM page, run js, print the value, close
//   node dev/zz-arrival.mjs table f1.json [f2.json ...]                                  summary rows (markdown)
// --cfg: an async body run in the page BEFORE the entry (e.g. CONFIG.moinenMaps.x = false for an A/B of one switch).
import fs from "node:fs";
import { launchBrowser, closeBrowser } from "./lib/tmp.mjs";
import { CHROME } from "./lib/browser.mjs";

const argv = process.argv.slice(2), cmd = argv[0];
const flag = (k, d) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ CDP */
async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.addEventListener("open", r); ws.addEventListener("error", j); });
  let id = 0; const pend = new Map(), handlers = [];
  ws.addEventListener("message", (m) => { const q = JSON.parse(m.data); if ( q.id && pend.has(q.id) ) { pend.get(q.id)(q); pend.delete(q.id); } else if ( q.method ) for ( const h of handlers ) h(q); });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (body, timeout = 300000) => {
    const r = await send("Runtime.evaluate", { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true, timeout });
    if ( r.result?.exceptionDetails ) throw new Error(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
    if ( r.error ) throw new Error(JSON.stringify(r.error));
    return r.result?.result?.value;
  };
  return { send, ev, on: (h) => handlers.push(h), close: () => ws.close() };
}

async function openBrowser({ w, h }) {
  const args = ["--remote-debugging-port=0", `--window-size=${w},${h}`, "--window-position=0,0", "--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist",
    "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows", "--no-first-run", "--no-default-browser-check", "--lang=pl", "--enable-precise-memory-info",
    "--disable-extensions", "--disable-component-extensions-with-background-pages", "--disable-background-networking", "about:blank"];
  const b = launchBrowser(CHROME, args, { kind: "zz-arrival" });
  let port = null;
  for ( let i = 0; i < 100 && !port; i++ ) {
    await sleep(200);
    try { const p = Number(fs.readFileSync(`${b.prof}/DevToolsActivePort`, "utf8").split(/\r?\n/)[0]); if ( (await fetch(`http://127.0.0.1:${p}/json/version`)).ok ) port = p; } catch { }
  }
  if ( !port ) throw new Error("no CDP port");
  let t; for ( let i = 0; i < 50 && !t; i++ ) { try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); } catch { } if ( !t ) await sleep(200); }
  const s = await cdp(t.webSocketDebuggerUrl);
  await s.send("Page.enable"); await s.send("Runtime.enable");
  await s.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  return { b, port, s };
}

async function login(s, base, user) {
  await s.send("Page.navigate", { url: `${base}/join` });
  for ( let i = 0; i < 60; i++ ) { await sleep(500); try { if ( await s.ev("return !!document.querySelector('select[name=userid]')", 3000) ) break; } catch { } }
  await s.ev(`const s = document.querySelector('select[name=userid]'); const o = [...s.options].find((o) => o.textContent.trim() === ${JSON.stringify(user)});
    if ( !o ) throw new Error("no user"); s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true })); document.querySelector('button[name=join]').click(); return o.value;`);
}
async function waitReady(s, ms = 240000) {
  const t0 = Date.now();
  while ( Date.now() - t0 < ms ) { await sleep(500); try { if ( await s.ev("return !!(globalThis.game?.ready && globalThis.canvas?.ready)", 3000) ) return Date.now() - t0; } catch { } }
  throw new Error("not ready");
}

/* ------------------------------------------------------------------ page recorder (from the document start) */
const REC = `(() => {
  if ( window.__zz ) return;
  const now = () => performance.now();
  const S = window.__zz = { t0: now(), raf: [], loaf: [], long: [], gl: [], marks: [], err: [] };
  const f = () => { S.raf.push(now()); requestAnimationFrame(f); }; requestAnimationFrame(f);
  try { new PerformanceObserver((l) => { for ( const e of l.getEntries() ) S.loaf.push({ t: e.startTime, d: e.duration, blk: e.blockingDuration, render: e.renderStart, style: e.styleAndLayoutStart,
    sc: (e.scripts ?? []).filter((x) => x.duration >= 3).map((x) => [Math.round(x.startTime), Math.round(x.duration), x.invokerType, (x.invoker || "").slice(0, 80), (x.sourceURL || "").replace(/^https?:\\/\\/[^/]+\\//, "").replace(/\\?.*$/, ""), x.sourceFunctionName || "", Math.round(x.forcedStyleAndLayoutDuration || 0)]) }); })
    .observe({ type: "long-animation-frame", buffered: true }); } catch { }
  try { new PerformanceObserver((l) => { for ( const e of l.getEntries() ) S.long.push([e.startTime, e.duration]); }).observe({ type: "longtask", buffered: true }); } catch { }
  addEventListener("error", (e) => S.err.push(String(e.message).slice(0, 200)));
  addEventListener("unhandledrejection", (e) => S.err.push("rej " + String(e.reason?.message ?? e.reason).slice(0, 200)));
  // GL calls that can block the main thread (WebGL2 and 1 prototypes, so every context of the page is seen)
  // every call of these (any duration), for the order of GPU work around a stall: [t, ms, name, detail]
  S.calls = [];
  for ( const P of [globalThis.WebGL2RenderingContext?.prototype] ) if ( P ) for ( const k of ["linkProgram", "compileShader", "generateMipmap", "texStorage2D", "texImage2D", "deleteProgram"] ) {
    const o = P[k]; if ( typeof o !== "function" ) continue;
    P[k] = function(...a) { const t = now(); try { return o.apply(this, a); } finally { if ( S.callsOn !== false ) S.calls.push([t, +(now() - t).toFixed(2), k, k === "texStorage2D" ? a[3] + "x" + a[4] + " L" + a[1] : k === "linkProgram" ? new Error().stack.split("\\n").slice(2, 9).map((l) => l.trim().replace(/^at /, "").replace(/https?:\\/\\/[^/]+\\//, "").replace(/\\?[^:]*/, "")).join(" < ") : ""]); } };
  }
  const KEYS = ["texImage2D", "texSubImage2D", "compressedTexImage2D", "texImage3D", "texSubImage3D", "texStorage2D", "generateMipmap", "getProgramParameter", "getShaderParameter", "readPixels", "finish", "clientWaitSync", "getError", "bufferData", "getParameter"];
  for ( const P of [globalThis.WebGL2RenderingContext?.prototype, globalThis.WebGLRenderingContext?.prototype] ) if ( P ) for ( const k of KEYS ) {
    const o = P[k]; if ( typeof o !== "function" ) continue;
    P[k] = function(...a) { const t = now(); try { return o.apply(this, a); } finally { const ms = now() - t; if ( ms > 1 ) {
      let what = "";
      if ( /^tex|^compressed/.test(k) ) { const src = a.find((x) => x && typeof x === "object" && "width" in x); what = src ? src.width + "x" + src.height : (a.length >= 9 ? a[3] + "x" + a[4] : ""); }
      if ( k === "getProgramParameter" ) { try { const sh = this.getAttachedShaders(a[0]).map((x) => this.getShaderSource(x)).find((x) => /gl_FragColor|out\\s+(highp\\s+|mediump\\s+|lowp\\s+)?vec4|fragColor/.test(x ?? "")) ?? "";
        what = sh.replace(/#version[^\\n]*\\n|precision[^;]*;|#define[^\\n]*\\n|\\s+/g, " ").trim().slice(0, 100); } catch { } }
      S.gl.push([t, +ms.toFixed(1), k, what, ms > 8 ? new Error().stack.split("\\n").slice(2, 8).map((l) => l.trim().replace(/^at /, "").replace(/https?:\\/\\/[^/]+\\//, "").replace(/\\?[^:]*/, "")).join(" < ") : ""]); } } };
  }
  const hk = setInterval(() => { if ( !globalThis.Hooks?.on ) return; clearInterval(hk);
    for ( const h of ["init", "setup", "ready", "canvasInit", "canvasDraw", "canvasReady", "canvasTearDown", "drawGridLayer"] ) Hooks.on(h, () => S.marks.push([h, now()]));
  }, 20);
})();`;

/* ------------------------------------------------------------------ profile cut */
function cutter(prof, off) {
  const nodes = new Map(prof.nodes.map((n) => [n.id, n])), parent = new Map();
  for ( const n of prof.nodes ) for ( const c of n.children ?? [] ) parent.set(c, n.id);
  const times = []; let clock = prof.startTime;
  for ( let i = 0; i < prof.samples.length; i++ ) { clock += prof.timeDeltas[i] ?? 0; times.push(clock / 1000 - off); }
  const cat = (n) => {
    const u = n.callFrame.url, f = n.callFrame.functionName;
    if ( f === "(garbage collector)" ) return "gc"; if ( f === "(program)" ) return "program"; if ( f === "(idle)" ) return "idle";
    if ( /\/modules\/moinen-maps\//.test(u) ) return "mm"; if ( /pixi/i.test(u) ) return "pixi";
    if ( /\/scripts\/foundry\.mjs|\/client\/|\/common\//.test(u) ) return "foundry"; if ( /\/modules\/|\/systems\//.test(u) ) return "otherMod";
    return u === "" ? "native" : "other";
  };
  const memo = new Map();
  const chain = (id) => { if ( memo.has(id) ) return memo.get(id); const n = nodes.get(id), p = parent.has(id) ? chain(parent.get(id)) : { mm: null, om: null, path: [] };
    const c = cat(n); const r = { mm: c === "mm" ? n : p.mm, om: c === "otherMod" ? n : p.om }; memo.set(id, r); return r; };
  const short = (n) => `${n.callFrame.functionName || "anon"} ${(n.callFrame.url.replace(/^.*\/(modules|systems)\//, "").replace(/\?.*$/, "") || "native")}:${n.callFrame.lineNumber + 1}`;
  return (a, b) => {
    const by = {}, mm = new Map(), om = new Map(), self = new Map(); let busy = 0;
    for ( let i = 0; i < prof.samples.length; i++ ) {
      const t = times[i]; if ( t < a || t > b ) continue;
      const ms = (prof.timeDeltas[i + 1] ?? 0) / 1000, n = nodes.get(prof.samples[i]), c = cat(n);
      if ( c === "idle" ) continue; busy += ms;
      const ch = chain(n.id), k = ch.mm ? "mm" : ch.om ? "otherMod" : c;
      by[k] = (by[k] ?? 0) + ms;
      if ( ch.mm ) mm.set(short(ch.mm), (mm.get(short(ch.mm)) ?? 0) + ms);
      if ( ch.om && !ch.mm ) om.set(short(ch.om), (om.get(short(ch.om)) ?? 0) + ms);
      self.set(short(n), (self.get(short(n)) ?? 0) + ms);
    }
    const top = (m, k) => [...m].sort((x, y) => y[1] - x[1]).slice(0, k).filter(([, v]) => v >= 0.5).map(([q, v]) => `${q} ${v.toFixed(1)}`);
    return { busy: +busy.toFixed(1), by: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, +v.toFixed(1)])), mm: top(mm, 10), om: top(om, 5), self: top(self, 10) };
  };
}

/* ------------------------------------------------------------------ analysis */
function analyse(rec, prof, off, t0) {
  const mk = (h) => rec.marks.filter(([k]) => k === h).map(([, t]) => t).filter((t) => t >= t0);
  const ready = mk("canvasReady")[0] ?? null, init = mk("canvasInit")[0] ?? null;
  const zero = ready ?? t0;
  const gaps = []; for ( let i = 1; i < rec.raf.length; i++ ) if ( rec.raf[i] >= t0 ) gaps.push([rec.raf[i - 1], rec.raf[i] - rec.raf[i - 1]]);
  const cut = prof ? cutter(prof, off) : null;
  const win = (a, b) => { const g = gaps.filter(([t, d]) => t + d > zero + a && t + d <= zero + b).map(([, d]) => d); const s = [...g].sort((x, y) => x - y);
    const q = (p) => s.length ? +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1) : null;
    return { from: a, to: b, frames: g.length, fps: +(g.length / ((b - a) / 1000)).toFixed(1), p50: q(0.5), p95: q(0.95), max: q(1), over17: g.filter((d) => d > 17).length, over33: g.filter((d) => d > 33.4).length, over50: g.filter((d) => d > 50).length, over100: g.filter((d) => d > 100).length, lost: +g.reduce((x, d) => x + Math.max(0, d - 6.06), 0).toFixed(0) }; };
  const windows = [[-99999, 0], [0, 1000], [1000, 2000], [2000, 3000], [3000, 5000], [5000, 10000], [10000, 15000], [15000, 20000], [20000, 30000], [30000, 60000]].map(([a, b]) => win(a, b));
  // per 500 ms bins: the worst frame and frames
  const bins = []; for ( let a = -2000; a < 30000; a += 500 ) { const g = gaps.filter(([t, d]) => t + d > zero + a && t + d <= zero + a + 500); bins.push([a, g.length, +Math.max(0, ...g.map(([, d]) => d)).toFixed(0)]); }
  const longs = gaps.filter(([, d]) => d > 50).map(([t, d]) => {
    const a = t, b = t + d;
    const loaf = rec.loaf.filter((l) => l.t < b && l.t + l.d > a).flatMap((l) => l.sc.map((x) => `${x[2]}:${x[3]} ${x[4].split("/").pop()}:${x[5]} ${x[1]}${x[6] ? " layout" + x[6] : ""}`)).slice(0, 8);
    const gl = rec.gl.filter(([q, ms]) => q >= a && q <= b && ms > 2).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([, ms, k, w, st]) => `${k} ${w} ${ms}${st ? " @ " + st.slice(0, 200) : ""}`);
    const glSum = +rec.gl.filter(([q]) => q >= a && q <= b).reduce((s, x) => s + x[1], 0).toFixed(1);
    return { at: Math.round(a - zero), ms: +d.toFixed(1), glSum, gl, loaf, prof: cut ? cut(a, b) : null };
  });
  return {
    marks: Object.fromEntries(["init", "setup", "ready", "canvasTearDown", "canvasInit", "canvasDraw", "canvasReady"].map((h) => [h, rec.marks.filter(([k]) => k === h).map(([, t]) => Math.round(t - zero))])),
    loadMs: ready != null && init != null ? Math.round(ready - init) : null, windows, bins, longs,
    glTotal: { upload: +rec.gl.filter(([q, , k]) => q >= t0 && /^tex|^compressed|Mipmap/.test(k)).reduce((s, x) => s + x[1], 0).toFixed(0), link: +rec.gl.filter(([q, , k]) => q >= t0 && /Parameter/.test(k)).reduce((s, x) => s + x[1], 0).toFixed(0), read: +rec.gl.filter(([q, , k]) => q >= t0 && /readPixels|finish|clientWait|getError/.test(k)).reduce((s, x) => s + x[1], 0).toFixed(0) },
    prof: cut ? { load: init != null && ready != null ? cut(init, ready) : null, s0_2: cut(zero, zero + 2000), s2_5: cut(zero + 2000, zero + 5000), s5_15: cut(zero + 5000, zero + 15000), s15_30: cut(zero + 15000, zero + 30000) } : null,
    errs: rec.err
  };
}

/* ------------------------------------------------------------------ commands */
const base = flag("base"), user = flag("user", "Gamemaster");
if ( cmd === "admin" ) {
  const { b, port, s } = await openBrowser({ w: 1280, h: 800 });
  try { await login(s, base, user); await waitReady(s); console.log(JSON.stringify(await s.ev(flag("js")))); }
  finally { s.close(); await closeBrowser(b, { port }); }
  process.exit(0);
}
if ( cmd === "table" ) {
  console.log("| run | load ms | 0-1 s max/fps | 1-2 s | 2-3 s | 3-5 s | 5-10 s | 10-15 s | 15-20 s | 20-30 s | frames >50 ms (0-30 s) | worst |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
  for ( const f of argv.slice(1) ) {
    const r = JSON.parse(fs.readFileSync(f, "utf8")), a = r.a, w = a.windows.slice(1, 9);
    const n50 = a.longs.filter((l) => l.at >= 0 && l.at < 30000).length, worst = a.longs.filter((l) => l.at >= -200).sort((x, y) => y.ms - x.ms)[0];
    console.log(`| ${r.label} | ${a.loadMs} | ${w.map((x) => `${x.max}/${x.fps}`).join(" | ")} | ${n50} | ${worst ? `${worst.ms} @${worst.at}` : "-"} |`);
  }
  process.exit(0);
}
if ( cmd !== "run" ) { console.log("run | admin | table (see the header)"); process.exit(1); }

const to = flag("to", "ZZ-ultra"), back = flag("back", null), mode = flag("mode", "switch"), winMs = Number(flag("ms", 30000)), settle = Number(flag("settle", 8000));
const w = Number(flag("w", 1920)), h = Number(flag("h", 1080)), throttle = Number(flag("throttle", 1)), useProf = flag("profile", "1") !== "0";
const out = flag("out", null), label = flag("label", `${user}-${mode}`), cfg = flag("cfg", null);
const { b, port, s } = await openBrowser({ w, h });
let res = null, bs = null;
const traceEvents = [];
async function traceStart() {
  bs = await cdp((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl);
  bs.on((m) => { if ( m.method === "Tracing.dataCollected" ) traceEvents.push(...m.params.value); });
  await bs.send("Tracing.start", { traceConfig: { recordMode: "recordContinuously", includedCategories: ["toplevel", "gpu", "gpu.service", "gpu.decoder", "viz", "cc", "blink", "v8.execute", "devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame", "disabled-by-default-gpu.service", "disabled-by-default-gpu.decoder", "webgl", "image", "skia.gpu", "loading"] }, transferMode: "ReportEvents" });
}
async function traceEnd(file) {
  const done = new Promise((r) => bs.on((m) => { if ( m.method === "Tracing.tracingComplete" ) r(); }));
  await bs.send("Tracing.end"); await done; fs.writeFileSync(file, JSON.stringify({ traceEvents })); bs.close();
}
try {
  await s.send("Page.addScriptToEvaluateOnNewDocument", { source: REC });
  await s.send("Page.bringToFront");
  if ( throttle > 1 ) await s.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  const tsNow = async () => (await s.send("Performance.getMetrics")).result.metrics.find((q) => q.name === "Timestamp").value * 1000;
  await s.send("Performance.enable", { timeDomain: "timeTicks" });
  if ( useProf ) { await s.send("Profiler.enable"); await s.send("Profiler.setSamplingInterval", { interval: 250 }); }
  const t00 = Date.now();
  if ( mode === "login" && useProf ) await s.send("Profiler.start");
  await login(s, base, user);
  const readyMs = await waitReady(s);
  let t0 = 0;
  const info = await s.ev(`return { scene: canvas.scene?.name, active: game.scenes.active?.name, user: game.user.name, isGM: game.user.isGM, dpr: devicePixelRatio, screen: [innerWidth, innerHeight],
    mm: game.modules.get("moinen-maps")?.version, gl: (() => { const g = canvas.app.renderer.gl, d = g.getExtension("WEBGL_debug_renderer_info"); return d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : "?"; })() };`);
  if ( mode === "switch" ) {
    if ( back && info.scene !== back ) { await s.ev(`await game.scenes.getName(${JSON.stringify(back)}).view(); return 1;`); await sleep(3000); }
    for ( let k = 0; k < 40; k++ ) { if ( await s.ev("return !!canvas.ready") ) break; await sleep(500); }
    await sleep(settle);
    if ( cfg ) await s.ev(cfg);
    await s.ev(`for ( const a of [...foundry.applications.instances.values()] ) if ( a.hasFrame && a.rendered ) await a.close(); return 1;`);
    if ( useProf ) await s.send("Profiler.start");
    if ( flag("trace") ) await traceStart();
    t0 = await s.ev("return performance.now();");
    await s.ev(`const sc = game.scenes.getName(${JSON.stringify(to)}); if ( !sc ) throw new Error("no scene"); sc.view(); return 1;`);
    if ( flag("trace") ) { await sleep(Number(flag("traceMs", 7000))); await traceEnd(flag("trace")); }
  } else if ( cfg ) await s.ev(cfg);
  const tEntry = Date.now();
  if ( flag("shots") ) {   // --shots "300,1000,3000,25000" --shotdir d: JPEG screen shots at those ms after canvasReady (a visual run: shots cost frames)
    const offs = flag("shots").split(",").map(Number), dir = flag("shotdir", "."); fs.mkdirSync(dir, { recursive: true });
    let rT = null;
    for ( let k = 0; k < 400 && rT === null; k++ ) { rT = await s.ev(`const m = (window.__zz?.marks ?? []).filter(([h, t]) => h === "canvasReady" && t >= ${t0}); return m.length ? m.at(-1)[1] : null;`); if ( rT === null ) await sleep(25); }
    for ( const o of offs ) {
      const now = await s.ev("return performance.now();"); if ( rT + o > now ) await sleep(rT + o - now);
      const shot = await s.send("Page.captureScreenshot", { format: "jpeg", quality: 85 });
      fs.writeFileSync(`${dir}/${label}-${o}.jpg`, Buffer.from(shot.result.data, "base64"));
    }
  }
  await sleep(Math.max(0, winMs + 1500 - (Date.now() - tEntry)));
  const offs = [];
  for ( let k = 0; k < 5; k++ ) { const m0 = await tsNow(); const pn = await s.ev("return performance.now();"); const m1 = await tsNow(); offs.push([m1 - m0, (m0 + m1) / 2 - pn]); }
  const off = offs.sort((x, y) => x[0] - y[0])[0][1];
  const rec = await s.ev(`const S = window.__zz; return { raf: S.raf.map((x) => +x.toFixed(2)), loaf: S.loaf, long: S.long, gl: S.gl, marks: S.marks, err: S.err, calls: ${flag("calls") ? "S.calls.filter((c) => c[0] > performance.now() - " + (Number(flag("ms", 30000)) + 6000) + ")" : "[]"} };`);
  const prof = useProf ? (await s.send("Profiler.stop")).result.profile : null;
  const after = await s.ev(`const A = game.modules.get("moinen-maps").api; let d = null, f = null; try { d = A.destruction.status(); d = { baking: d.baking, waiting: d.waiting }; } catch { } try { f = A.fire.status(); f = { pending: f.pending }; } catch { }
    let marks = null; try { marks = A.destruction.net.trace().marks.map((m) => [m.name, m.t]); } catch { }
    let arrival = null; try { arrival = A.arrival?.status?.() ?? null; } catch { }
    let vram = null; try { vram = { sum: A.diag?.vram?.(), byFile: Object.fromEntries(Object.entries(A.vram.byFile()).slice(0, 12)) }; } catch { }
    return { scene: canvas.scene?.name, destr: d, fire: f, heapMB: Math.round(performance.memory.usedJSHeapSize / 1048576), marks, arrival, vram };`);
  const a = analyse(rec, prof, off, t0);
  res = { label, at: new Date().toISOString(), mode, to, back, info, readyMs, throttle, w, h, after, wall: Date.now() - t00, a };
  if ( flag("keepprof") && prof ) fs.writeFileSync(flag("keepprof"), JSON.stringify(prof));
  if ( flag("keeprec") ) fs.writeFileSync(flag("keeprec"), JSON.stringify(rec));
} finally { s.close(); await closeBrowser(b, { port }); }
if ( out ) fs.writeFileSync(out, JSON.stringify(res, null, 1));
const a = res.a;
console.log(`${label}: ${res.info.scene} -> ${res.after.scene} | load ${a.loadMs} ms | marks ${JSON.stringify(a.marks)}`);
for ( const x of a.windows ) console.log(`  ${String(x.from).padStart(6)}..${String(x.to).padEnd(6)} frames ${String(x.frames).padStart(4)} fps ${String(x.fps).padStart(5)} p50 ${x.p50} p95 ${x.p95} max ${x.max} >33 ${x.over33} >50 ${x.over50} >100 ${x.over100} lost ${x.lost}`);
console.log("  gl", JSON.stringify(a.glTotal), "errs", a.errs.length);
for ( const l of a.longs.filter((q) => q.at > -3000).sort((x, y) => y.ms - x.ms).slice(0, 12) ) console.log(`  LONG ${l.ms} @${l.at} gl ${l.glSum} | ${l.prof ? JSON.stringify(l.prof.by) + " mm " + l.prof.mm.slice(0, 4).join("; ") + " | self " + l.prof.self.slice(0, 3).join("; ") : ""} | ${l.loaf.slice(0, 3).join("; ")} | ${l.gl.slice(0, 2).join("; ")}`);
process.exit(0);
