/**
 * SHADER PRE-WARM, shared (fire and weather): PIXI programs compiled and linked in the
 * background after a scene opens, so the frame that first draws with them does not block on the GPU process (on a program-cache miss
 * one link is 0.3 s to several seconds of frozen main thread).
 *
 * With KHR_parallel_shader_compile each program is first compiled and linked off the main thread EXACTLY as PIXI 7's generateProgram
 * will (the program's own processed sources, the same link; for GLSL 1 the sorted attribute bindings and the relink), polled once a
 * frame, and then ADOPTED (zz-arrival, 2026-11-28): the linked program is handed to PIXI's own ShaderSystem.generateProgram with
 * its compile and link calls answered by the finished program (adopt), so PIXI reads the attributes, uniforms and locations off it
 * exactly as it does off its own link - the same GLProgram, with no second compile. (Before: the twin was thrown away and PIXI
 * compiled the program again, one per frame, "a cache hit of a few ms" - on D3D11 with a cold program cache 20-140 ms each, and
 * seconds for one whose twin had not finished.) A program whose link failed, or that uses transform feedback, is left to PIXI (its
 * error log as ever). Without the extension: one plain PIXI compile per idle callback. Programs PIXI has already compiled are skipped.
 * One background link per program is shared by every warm-up that asks for it at once, and PIXI wanting a program whose link is
 * still running waits for that link and adopts it (hookGenerate) instead of compiling it a second time.
 * `CONFIG.moinenMaps.warmAdopt = false` goes back to the throwaway twin (A/B).
 */

// one poll step: the next frame, or 50 ms, whichever comes first - a background tab gets no requestAnimationFrame at all (Chrome),
// so a frame-only poll stalled the whole warm-up (and with it the first fire display) until the tab was fronted
const frame = () => new Promise((res) => {
  let t = 0; const id = requestAnimationFrame(() => { clearTimeout(t); res(); });
  t = setTimeout(() => { cancelAnimationFrame(id); res(); }, 50);
});
const idle = () => new Promise((res) => (globalThis.requestIdleCallback ?? setTimeout)(() => res(), { timeout: 1000 }));
/** Adoption time per poll step (ms): finished links beyond it are adopted in the next frames. */
const ADOPT_MS = 3;

/**
 * Start one program's background compile + link, the way PIXI 7's generateProgram does it (its throwaway twin warms the cache).
 * Returns a stepper: each call checks completion once (never blocks) and moves the job on (the GLSL 1 relink with sorted attribute
 * bindings once the first link is done); true when finished (or failed). `drop()` frees the GL objects.
 */
function linkJob(gl, ext, p) {
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const vs = sh(gl.VERTEX_SHADER, p.vertexSrc), fs = sh(gl.FRAGMENT_SHADER, p.fragmentSrc), prog = gl.createProgram();
  gl.attachShader(prog, vs); gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  let stage = /^[ 	]*#[ 	]*version[ 	]+300[ 	]+es[ 	]*$/m.test(p.vertexSrc) ? 1 : 0, over = false, kept = false;
  /** Is the link running now done? Never blocks (COMPLETION_STATUS_KHR only). */
  const poll = () => over || !!gl.getProgramParameter(prog, ext.COMPLETION_STATUS_KHR);
  /** After poll() said done, a GLSL 1 program's first link: its attribute names, sorted (the sync reads), else null. */
  const names = () => {
    if ( over || stage !== 0 || !gl.getProgramParameter(prog, gl.LINK_STATUS) ) return null;
    const out = [];
    for ( let i = 0, n = gl.getProgramParameter(prog, gl.ACTIVE_ATTRIBUTES); i < n; i++ ) {
      const a = gl.getActiveAttrib(prog, i);
      if ( a && !a.name.startsWith("gl_") ) out.push(a.name);
    }
    return out.sort((a, b) => (a > b ? 1 : -1));
  };
  /** The GLSL 1 relink with the sorted attribute bindings (no reads): a link runs again. */
  const relink = (list) => { list.forEach((name, i) => gl.bindAttribLocation(prog, i, name)); gl.linkProgram(prog); stage = 1; };
  /** After poll() said done: the relink (false: a link runs again), else true (finished). */
  const advance = () => {
    if ( over ) return true;
    const n = names();
    if ( n ) { relink(n); return false; }
    return (over = true);
  };
  const step = () => (poll() ? advance() : false);
  /** Finish NOW, blocking (PIXI wants the program this frame): the rest of the link is waited for, not a second compile started. */
  const finish = () => { if ( !over && !advance() ) over = true; };
  /** The finished program becomes PIXI's (renderer `r`): true when adopted. Only after step() returned true. */
  const adopt = (r) => {
    if ( !over || kept || globalThis.CONFIG?.moinenMaps?.warmAdopt === false ) return false;
    const uid = r.CONTEXT_UID;
    if ( r.gl !== gl || p.glPrograms?.[uid] || p.extra?.transformFeedbackVaryings ) return false;
    if ( !gl.getProgramParameter(prog, gl.LINK_STATUS) ) return false;
    kept = adoptProgram(r, p, prog, vs, fs);
    return kept;
  };
  const drop = () => { over = true; if ( !kept ) gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs); };
  return { step, poll, names, relink, advance, finish, adopt, drop, get kept() { return kept; } };
}

/**
 * PIXI's own ShaderSystem.generateProgram for program `p`, its GL calls served by the program already linked (`prog` from shaders `vs`,
 * `fs`): createShader / createProgram hand those out, shaderSource / compileShader / attachShader / linkProgram / bindAttribLocation are
 * done already (the same sources, the same sorted bindings and relink, linkJob), deleteShader waits for drop(); every other call (the
 * link status, the active attributes and uniforms, their locations) goes to the real context. The result is what PIXI's own compile
 * makes, stored where it stores it (any wrapper of generateProgram still runs).
 */
export const adoptStats = { n: 0, ms: 0, failed: 0, waited: 0 };
function adoptProgram(r, p, prog, vs, fs) {
  const S = r.shader, real = S.gl, t0 = performance.now();
  const shaders = [vs, fs]; let si = 0;
  const served = {
    createShader: () => shaders[si++] ?? null, shaderSource: () => {}, compileShader: () => {},
    createProgram: () => prog, attachShader: () => {}, linkProgram: () => {}, bindAttribLocation: () => {}, deleteShader: () => {},
    transformFeedbackVaryings: () => {}
  };
  const proxy = new Proxy(real, { get(t, k) { if ( k in served ) return served[k]; const v = t[k]; return typeof v === "function" ? v.bind(t) : v; } });
  let ok = false;
  try {
    S.gl = proxy;
    (S._mmGenerate ?? S.generateProgram).call(S, { program: p });
    ok = !!p.glPrograms?.[r.CONTEXT_UID] && si === 2;
  } catch { ok = false; } finally { S.gl = real; }
  if ( !ok ) { if ( p.glPrograms ) delete p.glPrograms[r.CONTEXT_UID]; adoptStats.failed++; return false; }
  adoptStats.n++; adoptStats.ms += performance.now() - t0;
  return true;
}

/** One program compiled and linked in the background (linkJob), polled to the end while `live()` holds. */
export async function warmLink(gl, p, live) {
  const ext = gl?.getExtension?.("KHR_parallel_shader_compile");
  if ( !ext ) return idle();
  const j = linkJob(gl, ext, p);
  try { while ( live() && !j.step() ) await frame(); } finally { j.drop(); }
}

/** Programs being warmed now (any caller): a first use may skip its own eager compile (warming), the arrival waits for them (zz-arrival). */
const inFlight = new Map();       // Program -> count of warm-ups that hold it
export const warming = (p) => inFlight.has(p);
export const warmingCount = () => inFlight.size;
const hold = (list, d) => { for ( const p of list ) { const n = (inFlight.get(p) ?? 0) + d; if ( n > 0 ) inFlight.set(p, n); else inFlight.delete(p); } };

/**
 * Pre-warm the PIXI programs `list` on the canvas renderer while `live()` holds. With KHR_parallel_shader_compile their background links
 * run in parallel in the GPU process (on a program-cache miss ten programs one after another took ~14 s, the first fire display waiting
 * the whole time; the link pool below); each one that finishes is adopted by PIXI (adopt, no second compile); one
 * that could not be adopted is compiled by PIXI, one per poll step (a cache hit). Without the extension: one plain PIXI compile per idle
 * callback. Resolves when done (or no longer live).
 */
export async function warmPrograms(list, live) {
  const r = canvas.app.renderer, gl = r.gl, uid = r.CONTEXT_UID;
  const ext = gl?.getExtension?.("KHR_parallel_shader_compile");
  const cold = [...new Set(list)].filter((p) => p && !p.glPrograms?.[uid]);
  hold(cold, 1);
  try { await warmList(r, gl, uid, ext, cold, live); } finally { hold(cold, -1); }
}

/**
 * ONE background link per program, shared by every warm-up that asks for it (the arrival's early list, the weather's and the fire's
 * own pre-warm, the arrival's stage walk: before, each started its own twin, so the GPU process linked the same big program two or
 * three times over). And when PIXI wants a program whose link is still running (its first draw came first), PIXI's generateProgram
 * waits for THAT link and adopts it (finish + adopt) instead of compiling it again from the start (zz-arrival: a lens program PIXI
 * compiled itself while its twin was half done held one frame 4.5 s). One not started yet (queued in the pool) PIXI compiles itself.
 */
const shared = new Map();         // Program -> { p, r, job (null while queued), refs, done }
function hookGenerate(r) {
  const S = r.shader;
  if ( !S || S._mmGenerate || typeof S.generateProgram !== "function" ) return;
  const own = S.generateProgram;
  S._mmGenerate = own;
  S.generateProgram = function (shader) {
    const e = shared.get(shader?.program);
    if ( e?.job && !e.job.kept && globalThis.CONFIG?.moinenMaps?.warmAdopt !== false ) {
      try { e.job.finish(); if ( e.job.adopt(r) ) { e.done = true; adoptStats.waited++; return shader.program.glPrograms[r.CONTEXT_UID]; } } catch { /* PIXI's own compile */ }
    }
    return own.call(this, shader);
  };
}
function share(r, gl, ext, p) {
  let e = shared.get(p);
  if ( !e ) { e = { p, r, gl, ext, job: null, refs: 0, done: false }; shared.set(p, e); }
  e.refs++;
  return e;
}
function unshare(p, e) { if ( --e.refs > 0 ) return; e.done = true; e.job?.drop(); if ( shared.get(p) === e ) shared.delete(p); }

/**
 * THE LINK POOL (stall audit 2026-12-03): a SYNCHRONOUS GL read - adoption reads every attribute and uniform off a program, the GLSL 1
 * relink reads its attributes - waits in the GPU process behind every link still queued there, finished program or not: with a cold
 * scene's ~70 links started at once, one adoption blocked the main thread 2 s on a fresh profile (world load 962-2063 ms tasks). Now
 * the main thread only reads from GL (adopts, relinks) when NO background link runs: while links run, the finished ones wait; when none
 * runs, they are adopted (ADOPT_MS per step) and the next links start. Completion is only polled (COMPLETION_STATUS_KHR never waits).
 * All links still start at once by default (a cap of 6 was tried: the links took so much longer that the arrival hold ran out and PIXI
 * waited for the lens's link in a frame, 3.2 s); `CONFIG.moinenMaps.warmLinks` = n caps the links running at once (then once n finished
 * ones wait, no new link starts). The same links, the same adoptions; only when the reads happen.
 */
const LINKS = Infinity;
const READ_WAIT = 1500;         // ms a finished link may wait for its adoption while new links still start
let pumping = false;
async function pump() {
  if ( pumping ) return;
  pumping = true;
  try { while ( shared.size ) { await frame(); drive(); } } finally { pumping = false; }
}
function drive() {
  let busy = 0, waiting = 0;
  const ready = [], queued = [];
  for ( const e of shared.values() ) {
    if ( e.done ) continue;
    if ( e.p.glPrograms?.[e.r.CONTEXT_UID] ) { e.done = true; continue; }       // (PIXI has it: compiled itself, or adopted by another way)
    if ( !e.job ) { queued.push(e); continue; }
    try { if ( e.job.poll() ) { ready.push(e); e.readyAt ??= performance.now(); } else busy++; } catch { e.done = true; }
  }
  const cap = Math.max(1, globalThis.CONFIG?.moinenMaps?.warmLinks ?? LINKS);
  // (finished ones are read only when no link runs: a GL read now would wait for the links still running)
  if ( ready.length && !busy ) {
    // (all the reads first - the adoptions, the GLSL 1 programs' attribute names - then the relinks those need, which run links again)
    const t0 = performance.now(), re = [];
    for ( const e of ready ) {
      if ( re.length >= cap || performance.now() - t0 > ADOPT_MS ) { waiting++; continue; }
      try { const n = e.job.names(); if ( n ) { re.push([e, n]); continue; } e.job.advance(); e.job.adopt(e.r); } catch { /* PIXI compiles it (warmList) */ }
      e.done = true;
    }
    for ( const [e, n] of re ) { try { e.job.relink(n); busy++; } catch { e.done = true; } }
    if ( waiting || busy ) return;
  }
  // (new links keep starting while fewer than `cap` finished ones wait and none has waited READ_WAIT ms; then the running ones are let
  // finish, so the waiting ones get read: a stream of new warm-ups never keeps the finished ones waiting for ever)
  else if ( ready.length >= cap || ready.some((e) => performance.now() - e.readyAt > READ_WAIT) ) return;
  for ( const e of queued ) {
    if ( busy >= cap ) break;
    try { e.job = linkJob(e.gl, e.ext, e.p); busy++; } catch { e.done = true; }
  }
}

async function warmList(r, gl, uid, ext, cold, live) {
  const pixi = (p) => { try { r.shader.bind(new PIXI.Shader(p, {}), true); r.shader.reset(); } catch { /* compiled on first use */ } };
  if ( ext ) {
    hookGenerate(r);
    const mine = [];
    try {
      for ( const p of cold ) { try { mine.push([p, share(r, gl, ext, p)]); } catch { /* compiled on first use */ } }
      drive(); pump();                             // (the first links start now, not a frame later)
      let open = mine;
      while ( live() && open.length ) {
        open = open.filter(([p, e]) => !e.done && !p.glPrograms?.[uid]);
        if ( open.length ) await frame();
      }
    } finally { for ( const [p, e] of mine ) unshare(p, e); }
  }
  for ( const p of cold ) {
    if ( !live() ) return;
    if ( p.glPrograms?.[uid] ) continue;
    await (ext ? frame() : idle());
    if ( !live() || p.glPrograms?.[uid] ) continue;
    pixi(p);
  }
}

/**
 * Run `fn` a few seconds after every scene is ready, in an idle callback (cancelled when the scene goes first): the background
 * pre-warms of the firing presets (blast-wire, rocket-wire) start there, on every client, so a firing finds its programs linked.
 * Followed from canvasDraw (Hooks.callAll: never cut off) to canvas.ready, not from canvasReady: that hook is called with Hooks.call and a
 * listener of another module returning false stops every later one (moinen-pixel-vfx's parallaxInit did on scenes without its layer).
 */
export function afterReadyIdle(fn, ms = 3000) {
  let t = 0, n = 0;
  const stop = () => { clearTimeout(t); t = 0; n++; };
  Hooks.on("canvasDraw", () => {
    stop();
    const my = n;
    const wait = () => {
      if ( my !== n ) return;
      if ( !canvas?.ready ) { t = setTimeout(wait, 250); return; }
      t = setTimeout(() => { t = 0; if ( my === n ) (globalThis.requestIdleCallback ?? ((f) => f()))(fn, { timeout: 4000 }); }, ms);
    };
    t = setTimeout(wait, 250);
  });
  Hooks.on("canvasTearDown", stop);
}
