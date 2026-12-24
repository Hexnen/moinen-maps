// SHADER STOPS ON A FIRST LOAD: how long the page stands still because a program's result is asked for before it is translated.
// Every run is a browser that was never used AND shaders this machine has never seen (`--salt`: a no-op line in every fragment
// shader; the graphics driver keeps finished shaders across browsers, so a fresh profile alone is not a first load).
// The module's files come from --maps-dir through a small proxy in front of the lane: the lane's junctions are not touched.
//
//   node <render gate> <name> -- node dev/shader-stall.mjs --lane 8 --agent <slot name> --out <dir>
//        [--maps-dir <tree>]          whose moinen-maps is served (default: this tree; "lane" = what the lane has)
//        [--scenes blank,storm]       blank = an empty map | storm = rain, lightning, a tornado, the lens
//        [--reps 1] [--no-salt] [--fire ready,12]   when a bomb goes off: at once | s after the canvas is ready
//        [--seconds 30] [--label s] [--shots] [--still]   --still: a png of the settled scene with every clock held
// Result per run: stops of the page (GL calls over 50 ms) whose program is this module's, all others in one line, the worst frame gap,
// and <out>/<label>-<scene>-<rep>.json with every program (size, whose, linked how often, linked / done / asked times) and stack.
// It refuses a lane that --agent does not hold and any world but "invincible". The temporary scenes and every setting of moinen-maps
// that changed meanwhile (a newer version migrating the lane's) are put back at the end.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startHeadless, closeBrowser, session, firstPage, CHROME } from "./lib/browser.mjs";

const argv = process.argv.slice(2), has = (k) => argv.includes(`--${k}`), arg = (k, d) => { const i = argv.indexOf(`--${k}`); return i < 0 ? d : argv[i + 1]; };
const die = (m) => { console.error(m); process.exit(2); }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LANE = Number(arg("lane", 8)), AGENT = arg("agent"), OUT = path.resolve(arg("out", "shader-stall")), LABEL = arg("label", "run");
const MAPS = arg("maps-dir", HERE) === "lane" ? null : path.resolve(arg("maps-dir", HERE));
const SCENES = arg("scenes", "blank,storm").split(","), REPS = Number(arg("reps", 1)), SECONDS = Number(arg("seconds", 30)), FIRE = arg("fire", "ready,12").split(",");
if ( !AGENT || !(LANE >= 1 && LANE <= 20) ) die(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 18).join("\n"));
if ( !process.env.RENDER_GATE ) die("no browser beside the render gate: node <scratchpad>/render.mjs <name> -- node dev/shader-stall.mjs ...");
const lock = `C:/mmwt-ultra/slot${LANE === 5 ? "" : LANE}.lock.json`;
if ( (fs.existsSync(lock) ? JSON.parse(fs.readFileSync(lock, "utf8")).name : null) !== AGENT ) die(`lane ${LANE} is not held by "${AGENT}"`);
fs.mkdirSync(OUT, { recursive: true });

/* ---------------------------------------------------------------- the page, before anything else runs in it */
const WATCH = (salt) => {
  Error.stackTraceLimit = 40;
  const S = window.__stall = { slow: [], progs: [], gaps: [], long: [], marks: {}, asked: [], src: {}, err: [] };
  const now = () => performance.now(), src = new WeakMap(), of = new WeakMap(), rec = new WeakMap();
  let cur = null, n = 0;
  const stack = () => new Error().stack.split("\n").slice(3, 30).map((l) => l.trim().replace(/^at /, "").replace(/https?:\/\/[^/]+\//, "").replace(/\?[^:]*/, ""));
  const salted = (s) => {
    if ( !salt || /gl_Position/.test(s) || s.includes(`x<-${salt.toFixed(4)}`) ) return s;
    const L = [...s.matchAll(/\bvoid\s+main\s*\([^)]*\)\s*\{/g)].at(-1);
    return L ? `${s.slice(0, L.index + L[0].length)} if(gl_FragCoord.x<-${salt.toFixed(4)}) discard; ${s.slice(L.index + L[0].length)}` : s;
  };
  const hash = (s) => { let h = 5381; for ( let i = 0; i < s.length; i++ ) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return `${s.length}-${h.toString(36)}`; };
  const P = WebGL2RenderingContext.prototype;
  const wrap = (k, f) => { const was = P[k]; P[k] = function (...a) { return f.call(this, was, a); }; };
  wrap("shaderSource", function (was, [s, t]) { src.set(s, t); return was.call(this, s, salted(t)); });
  wrap("attachShader", function (was, [p, s]) { (of.get(p) ?? of.set(p, []).get(p)).push(src.get(s) ?? ""); return was.call(this, p, s); });
  wrap("linkProgram", function (was, [p]) {
    let e = rec.get(p);
    if ( e ) { e.relinked = now(); return was.call(this, p); }                 // (the GLSL 1 relink of one program: not a second program)
    const t = of.get(p) ?? [], f = t.at(-1) ?? "", key = hash(t.join("\n"));
    S.src[key] ??= f;
    e = { id: n++, key, size: t.reduce((q, s) => q + s.length, 0), begun: now(), done: null, asked: null, waited: 0, drawn: null, by: stack().find((l) => /modules\//.test(l)) ?? stack()[0] };
    S.progs.push(e); rec.set(p, e); return was.call(this, p);
  });
  const note = (t, k, e) => { const d = now() - t; if ( d > 50 ) S.slow.push({ at: t, ms: d, call: k, id: e?.id ?? null, key: e?.key ?? null, stack: stack() }); return d; };
  wrap("getProgramParameter", function (was, a) {
    const e = rec.get(a[0]), t = now(), r = was.apply(this, a), d = note(t, a[1] === 0x91B1 ? "COMPLETION_STATUS" : "getProgramParameter", e);
    if ( e ) { if ( a[1] === 0x91B1 ) { if ( r ) e.done ??= now(); } else { e.asked ??= t; e.waited += d; } }
    return r;
  });
  wrap("useProgram", function (was, a) { cur = rec.get(a[0]) ?? null; return was.apply(this, a); });
  for ( const k of ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"] ) wrap(k, function (was, a) {
    const t = now(), first = cur && cur.drawn == null; if ( first ) cur.drawn = t;
    const r = was.apply(this, a); note(t, first ? `first ${k}` : k, cur); return r;
  });
  const done = new Set(["shaderSource", "attachShader", "linkProgram", "getProgramParameter", "useProgram", "drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "constructor"]);
  for ( const k of Object.getOwnPropertyNames(P) ) {
    if ( done.has(k) || typeof Object.getOwnPropertyDescriptor(P, k)?.value !== "function" ) continue;
    wrap(k, function (was, a) { const t = now(), r = was.apply(this, a); note(t, k, rec.get(a[0]) ?? cur); return r; });
  }
  let last = now();
  const tick = () => { const t = now(); if ( t - last > 100 ) S.gaps.push([last, t - last]); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  try { new PerformanceObserver((l) => { for ( const e of l.getEntries() ) S.long.push([e.startTime, e.duration]); }).observe({ type: "longtask", buffered: true }); } catch { /* none */ }
  addEventListener("error", (e) => S.err.push(String(e.message).slice(0, 200)));
  const hk = setInterval(() => { if ( !globalThis.Hooks?.on ) return; clearInterval(hk); for ( const h of ["canvasInit", "canvasReady", "ready"] ) Hooks.on(h, () => { S.marks[h] ??= now(); }); }, 5);
};

/* ---------------------------------------------------------------- the lane as these browsers see it */
const MIME = { mjs: "text/javascript", js: "text/javascript", json: "application/json", png: "image/png", webp: "image/webp", css: "text/css", svg: "image/svg+xml", ogg: "audio/ogg", woff2: "font/woff2", html: "text/html" };
let serve = MAPS;
const proxy = http.createServer((q, r) => {
  const p = decodeURIComponent(new URL(q.url, "http://x").pathname), at = serve && p.startsWith("/modules/moinen-maps/") ? path.join(serve, p.slice(21)) : null;
  if ( at && fs.existsSync(at) && fs.statSync(at).isFile() ) { r.writeHead(200, { "Content-Type": MIME[at.split(".").pop().toLowerCase()] ?? "application/octet-stream", "Cache-Control": "no-store" }); return r.end(fs.readFileSync(at)); }
  q.pipe(http.request({ host: "localhost", port: 30000 + LANE, path: q.url, method: q.method, headers: q.headers }, (a) => { r.writeHead(a.statusCode, a.headers); a.pipe(r); }).on("error", () => r.destroy()));
}).on("upgrade", (q, s, head) => {
  const t = net.connect(30000 + LANE, "localhost", () => { t.write(`${q.method} ${q.url} HTTP/1.1\r\n${q.rawHeaders.reduce((o, h, i) => o + (i % 2 ? `${h}\r\n` : `${h}: `), "")}\r\n`); t.write(head); t.pipe(s); s.pipe(t); });
  t.on("error", () => s.destroy()); s.on("error", () => t.destroy());
});
await new Promise((ok) => proxy.listen(0, "localhost", ok));
const BASE = `http://localhost:${proxy.address().port}`;

async function page(fn, { salt = 0, watch = false } = {}) {
  const { b, port } = await startHeadless({ kind: "shader-stall", exe: CHROME, args: ["--window-size=1280,800", "--no-first-run", "--no-default-browser-check", "--mute-audio", "--hide-scrollbars", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"] });
  const stop = setTimeout(() => { console.error("a browser was open for 5 minutes: closed"); closeBrowser(b, { port }).then(() => process.exit(1)); }, 300000);
  try {
    const s = await session((await firstPage(port)).webSocketDebuggerUrl);
    const ev = async (body) => {
      const r = await s.send("Runtime.evaluate", { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true });
      if ( r.error || r.result?.exceptionDetails ) throw new Error(r.error ? JSON.stringify(r.error) : r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text);
      return r.result?.result?.value;
    };
    await s.send("Page.enable"); await s.send("Runtime.enable");
    await s.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await s.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    if ( watch ) await s.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${WATCH})(${salt})` });
    await s.send("Page.navigate", { url: `${BASE}/join` });
    for ( let i = 0; ; i++ ) { await sleep(300); if ( await ev("return !!document.querySelector('select[name=userid]')").catch(() => false) ) break; if ( i > 200 ) throw new Error("no join form"); }
    await ev(`localStorage.setItem("core.performanceMode", "3"); const s = document.querySelector("select[name=userid]"), o = [...s.options].find((x) => x.textContent.trim() === "claude"); if ( !o || o.disabled ) throw new Error("the user claude is not free");
      s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true })); setTimeout(() => document.querySelector("button[name=join]").click(), 0);`);
    for ( let i = 0; ; i++ ) { await sleep(300); if ( await ev("return !!(globalThis.game?.ready && (globalThis.canvas?.ready || !game.scenes.viewed))").catch(() => false) ) break; if ( i > 400 ) throw new Error(`the game was not ready: ${await ev("return location.pathname + \" \" + (document.querySelector(\".notification.error\")?.textContent ?? \"\")").catch(() => "?")}`); }
    if ( await ev("return game.world.id") !== "invincible" ) throw new Error("not the test world");
    return await fn({ s, ev });
  } finally { clearTimeout(stop); await closeBrowser(b, { port }); }
}

/* ---------------------------------------------------------------- whose shader: most of its lines stand in the module's files */
const corpus = (() => { const o = []; const walk = (d) => { for ( const e of fs.readdirSync(d, { withFileTypes: true }) ) { const f = path.join(d, e.name); if ( e.isDirectory() ) walk(f); else if ( /\.mjs$/.test(e.name) ) o.push([path.relative(MAPS ?? "C:/mmwt-tactics", f).replaceAll("\\", "/"), fs.readFileSync(f, "utf8")]); } }; walk(path.join(MAPS ?? "C:/mmwt-tactics", "scripts")); return o; })();
const whose = new Map();
function owner(key, text) {
  if ( whose.has(key) ) return whose.get(key);
  const L = [...new Set(text.split("\n").map((l) => l.trim()).filter((l) => l.length > 24))], hits = new Map(); let any = 0;
  for ( const l of L ) { let f = false; for ( const [n, t] of corpus ) if ( t.includes(l) ) { hits.set(n, (hits.get(n) ?? 0) + 1); f = true; } if ( f ) any++; }
  const o = L.length && any / L.length > 0.4 ? [...hits].sort((a, b) => b[1] - a[1])[0][0] : null;
  whose.set(key, o); return o;
}

/* ---------------------------------------------------------------- the run */
const SETTINGS = `return Object.fromEntries(game.settings.storage.get("world").contents.filter((s) => s.key.startsWith("moinen-maps.")).map((s) => [s.key, s._source.value]))`;
const DROP = `const F = game.scenes.filter((s) => s.flags?.world?.shaderStall); const was = game.scenes.get(F[0]?.flags.world.shaderStall.was); if ( F.length && was && !was.active ) await was.activate(); for ( const s of F ) await s.delete(); return F.length;`;
const MAKE = (kind) => `const was = game.scenes.active?.id ?? null, bg = "worlds/invincible/maps/warehouse-interior.webp", t = Date.now();
  const weather = ${JSON.stringify(kind)} === "storm" ? { v: 2, on: true, seed: 7, keys: [{ t: t - 60000, dur: 0, preset: "storm", level: 3 }], ground: { puddles: true }, lens: { on: true, level: "auto", strength: 1 }, storm: { on: true, bolts: true, t: t - 60000 },
    tornadoes: [{ id: "stall1", path: [[900, 600], [1500, 900], [1700, 700]], t0: t - 20000, level: 3, end: "stay", damage: false, seed: 5 }] } : null;
  const s = await Scene.create({ name: "MM STALL ${kind}", navigation: true, width: 2400, height: 1600, padding: 0, background: { src: bg }, grid: { type: 1, size: 100 }, tokenVision: false, fog: { mode: 0 }, flags: { world: { shaderStall: { was, t } }, ...(weather ? { "moinen-maps": { weather } } : {}) } });
  const lv = s.levels?.contents?.[0]; if ( lv && !lv.background?.src ) await lv.update({ background: { src: bg } });
  await s.activate(); return s.id;`;
const rows = [];
let before = null, touched = false, code = 0;
try {
  serve = null; before = await page(({ ev }) => ev(SETTINGS)); serve = MAPS;
  for ( const kind of SCENES ) for ( let rep = 1; rep <= REPS; rep++ ) {
    touched = true;
    await page(async ({ ev }) => { await ev(DROP); await ev(MAKE(kind)); });
    const salt = has("no-salt") ? 0 : 1 + Math.random() * 9000, name = `${LABEL}-${kind}-${rep}`;
    const T = await page(async ({ s, ev }) => {
      const at = async () => ev("return performance.now() - __stall.marks.canvasReady"), shots = [];
      for ( const f of FIRE ) {
        if ( Number(f) > 0 ) await sleep(Math.max(0, Number(f) * 1000 - await at()));
        await ev(`const x = 1100, y = 800; const r = await game.modules.get("moinen-maps").api.presets.fire("bomb", { a: [x, y] }, { seed: 11 }); __stall.asked.push(performance.now()); __stall.fid = r?.id; return true;`);
        if ( has("shots") ) for ( let i = 0; i < 6; i++ ) { const r = await s.send("Page.captureScreenshot", { format: "jpeg", quality: 85 }); fs.writeFileSync(path.join(OUT, `${name}-${f}-${i}.jpg`), Buffer.from(r.result.data, "base64")); }
      }
      await sleep(Math.max(0, SECONDS * 1000 - await at()));
      // the picture, for a comparison of two versions: the scene ten minutes after it was made, the shared clock held and stepped by hand
      if ( has("still") ) {
        await ev(`window.__stall = structuredClone(__stall); const { sharedNow } = await import("/modules/moinen-maps/scripts/shared-clock.mjs"), D = Date.now, skew = sharedNow() - D(), T0 = canvas.scene.flags.world.shaderStall.t + 600000 - skew;
          Date.now = () => T0; await new Promise((r) => setTimeout(r, 6000));
          const tk = canvas.app.ticker; tk.stop(); let h = 7; Math.random = () => (h = (h * 16807) % 2147483647) / 2147483647;   // (performance.now runs on: the link pool lives by it)
          for ( let i = 0; i < 240; i++ ) { Date.now = () => T0 + Math.floor(i * 1000 / 60); tk.update(performance.now()); if ( i % 20 === 0 ) await new Promise((r) => setTimeout(r, 30)); }
          canvas.app.renderer.render(canvas.stage); for ( const e of document.body.children ) if ( e.id !== "board" ) e.style.visibility = "hidden";
          window.__again = (on) => { (CONFIG.moinenMaps ??= {}).shaderWait = on; h = 7; tk.update(performance.now()); canvas.app.renderer.render(canvas.stage); }; return true;`);
        // (as it is three times, once with the waiting off, once as it is again: what a wait changes once every program is linked is nothing)
        const G = `const G = await import("/modules/moinen-maps/scripts/gl-warm.mjs").catch(() => ({})); return JSON.stringify({ gate: G.gateStats, settled: G.skipsSettled?.(), warming: G.warmingCount?.() })`;
        for ( const [i, on] of [true, true, true, false, true].entries() ) { await ev(`__again(${on}); return true;`); await sleep(300); const r = await s.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(OUT, `${name}-still-${i}${on ? "" : "-nowait"}.png`), Buffer.from(r.result.data, "base64")); console.log(`    still ${i} ${on ? "" : "(no wait) "}${await ev(G)}`); }
      }
      return ev(`const m = game.modules.get("moinen-maps"); return { ...__stall, version: m.version, arrival: m.api.arrival?.status?.() ?? null, blasts: game.scenes.active ? Object.keys(canvas.scene.flags["moinen-maps"] ?? {}) : [] };`);
    }, { salt, watch: true });
    const c = T.marks.canvasReady, times = new Map(); for ( const p of T.progs ) { p.whose = owner(p.key, T.src[p.key]); times.set(p.key, (times.get(p.key) ?? 0) + 1); } for ( const p of T.progs ) p.times = times.get(p.key);
    const byId = new Map(T.progs.map((p) => [p.id, p])), slow = T.slow.map((x) => ({ ...x, at: Math.round(x.at - c), ms: Math.round(x.ms), size: byId.get(x.id)?.size, whose: byId.get(x.id)?.whose, times: byId.get(x.id)?.times, linkedBefore: byId.has(x.id) ? Math.round(x.at - c - (byId.get(x.id).begun - c)) : null }));
    const ours = slow.filter((x) => x.whose), other = slow.filter((x) => !x.whose), mine = T.progs.filter((p) => p.whose);
    const row = { name, kind, rep, salt, maps: MAPS ?? "lane", ready: Math.round(c), fired: T.asked.map((a) => Math.round(a - c)), programs: T.progs.length, ours: mine.length, twice: new Set(mine.filter((p) => p.times > 1).map((p) => p.key)).size, worstOurs: Math.max(0, ...ours.map((x) => x.ms)), worstOther: Math.max(0, ...other.map((x) => x.ms)), worstGapAfter: Math.round(Math.max(0, ...T.gaps.filter(([a, d]) => a + d > c).map((g) => g[1]))) };
    rows.push(row);
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify({ row, slow, progs: T.progs, gaps: T.gaps.map(([a, d]) => [Math.round(a - c), Math.round(d)]), long: T.long.map(([a, d]) => [Math.round(a - c), Math.round(d)]), marks: T.marks, arrival: T.arrival, err: T.err, src: T.src }));
    console.log(`${name}: ${row.programs} programs, ours ${row.ours}, linked more than once ${row.twice} | worst stop: ours ${row.worstOurs} ms, others ${row.worstOther} ms | worst frame gap after the canvas ${row.worstGapAfter} ms | bombs at ${row.fired.join(", ")}${T.arrival ? ` | arrival ${T.arrival.why} ${T.arrival.holdMs} ms, left ${T.arrival.leftLinking}, waited ${T.arrival.waited}` : ""}`);
    for ( const x of ours.sort((a, b) => b.ms - a.ms).slice(0, 12) ) console.log(`    ${String(x.ms).padStart(6)} ms at ${String(x.at).padStart(6)}  ${x.call.padEnd(20)} ${x.whose} ${x.size} ch, x${x.times}, begun ${x.linkedBefore} ms before | ${x.stack.filter((l) => /modules\//.test(l)).slice(0, 3).map((l) => l.replace(/modules\/|scripts\//g, "")).join(" < ")}`);
    for ( const x of other.sort((a, b) => b.ms - a.ms).slice(0, 4) ) console.log(`    (other) ${String(x.ms).padStart(6)} ms at ${x.at} ${x.call} ${x.size ?? "-"} ch | ${x.stack.filter((l) => /modules\//.test(l)).slice(0, 2).join(" < ")}`);
    if ( T.err.length ) console.log(`    ERRORS ${T.err.slice(0, 3).join(" | ")}`);
  }
} catch ( e ) { console.error(e.stack); code = 1; } finally {
  serve = null;
  if ( touched ) try {
    console.log("put back:", await page(({ ev }) => ev(`const was = ${JSON.stringify(before)}; let n = 0, changed = [];
      for ( const s of [...game.settings.storage.get("world").contents].filter((x) => x.key.startsWith("moinen-maps.")) ) { if ( !(s.key in was) ) { changed.push("- " + s.key); await s.delete(); } else if ( s._source.value !== was[s.key] ) { changed.push("~ " + s.key); await s.update({ value: was[s.key] }); } }
      n = await (async () => { ${DROP} })(); return n + " scene(s) removed; settings " + (changed.join(", ") || "unchanged");`)));
  } catch ( e ) { console.error(`NOT put back (scenes "MM STALL ..."): ${e.message}`); code = 1; }
  fs.writeFileSync(path.join(OUT, `${LABEL}-report.json`), JSON.stringify(rows, null, 1));
  process.exit(code);
}
