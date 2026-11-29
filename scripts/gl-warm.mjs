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
  const step = () => {
    if ( over ) return true;
    if ( !gl.getProgramParameter(prog, ext.COMPLETION_STATUS_KHR) ) return false;
    if ( stage === 0 && gl.getProgramParameter(prog, gl.LINK_STATUS) ) {
      const names = [];
      for ( let i = 0, n = gl.getProgramParameter(prog, gl.ACTIVE_ATTRIBUTES); i < n; i++ ) {
        const a = gl.getActiveAttrib(prog, i);
        if ( a && !a.name.startsWith("gl_") ) names.push(a.name);
      }
      names.sort((a, b) => (a > b ? 1 : -1)).forEach((name, i) => gl.bindAttribLocation(prog, i, name));
      gl.linkProgram(prog); stage = 1;
      return false;
    }
    return (over = true);
  };
  /** Finish NOW, blocking (PIXI wants the program this frame): the rest of the link is waited for, not a second compile started. */
  const finish = () => {
    if ( over ) return;
    if ( stage === 0 && gl.getProgramParameter(prog, gl.LINK_STATUS) ) {
      const names = [];
      for ( let i = 0, n = gl.getProgramParameter(prog, gl.ACTIVE_ATTRIBUTES); i < n; i++ ) {
        const a = gl.getActiveAttrib(prog, i);
        if ( a && !a.name.startsWith("gl_") ) names.push(a.name);
      }
      names.sort((a, b) => (a > b ? 1 : -1)).forEach((name, i) => gl.bindAttribLocation(prog, i, name));
      gl.linkProgram(prog); stage = 1;
    }
    over = true;
  };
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
  return { step, finish, adopt, drop, get kept() { return kept; } };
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
 * Pre-warm the PIXI programs `list` on the canvas renderer while `live()` holds. With KHR_parallel_shader_compile ALL their background
 * links are started at once and polled together (the GPU process links them in parallel: on a program-cache miss ten programs one
 * after another took ~14 s, the first fire display waiting the whole time); each one that finishes is adopted by PIXI (adopt, no second
 * compile); one that could not be adopted is compiled by PIXI, one per poll step (a cache hit). Without the extension: one plain PIXI compile per idle callback. Resolves when done (or no longer live).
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
 * compiled itself while its twin was half done held one frame 4.5 s).
 */
const shared = new Map();         // Program -> { job, refs }
function hookGenerate(r) {
  const S = r.shader;
  if ( !S || S._mmGenerate || typeof S.generateProgram !== "function" ) return;
  const own = S.generateProgram;
  S._mmGenerate = own;
  S.generateProgram = function (shader) {
    const e = shared.get(shader?.program);
    if ( e && !e.job.kept && globalThis.CONFIG?.moinenMaps?.warmAdopt !== false ) {
      try { e.job.finish(); if ( e.job.adopt(r) ) { adoptStats.waited++; return shader.program.glPrograms[r.CONTEXT_UID]; } } catch { /* PIXI's own compile */ }
    }
    return own.call(this, shader);
  };
}
function share(gl, ext, p) {
  let e = shared.get(p);
  if ( !e ) { e = { job: linkJob(gl, ext, p), refs: 0 }; shared.set(p, e); }
  e.refs++;
  return e;
}
function unshare(p, e) { if ( --e.refs > 0 ) return; e.job.drop(); if ( shared.get(p) === e ) shared.delete(p); }

async function warmList(r, gl, uid, ext, cold, live) {
  const pixi = (p) => { try { r.shader.bind(new PIXI.Shader(p, {}), true); r.shader.reset(); } catch { /* compiled on first use */ } };
  if ( ext ) {
    hookGenerate(r);
    const mine = [];
    try {
      for ( const p of cold ) { try { mine.push([p, share(gl, ext, p)]); } catch { /* compiled on first use */ } }
      let open = mine.slice();
      while ( live() && open.length ) {
        // adoption reads every attribute / uniform off the GL program (~0.5 ms each): when dozens of links finish together (a cold
        // scene: 76 programs) adopting them all in one poll step held one frame 20-30 ms (yard-perf 2026-11-29). At most ADOPT_MS of
        // adoption per step; the rest wait for the next frame (PIXI wanting one meanwhile still takes it through hookGenerate).
        const t0 = performance.now();
        open = open.filter(([p, e]) => { try { if ( p.glPrograms?.[uid] ) return false; if ( !e.job.step() ) return true;
          if ( performance.now() - t0 > ADOPT_MS ) return true; e.job.adopt(r); return false; } catch { return false; } });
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
