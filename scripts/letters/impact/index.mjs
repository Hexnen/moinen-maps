/* LETR impact frames: the player and the API (L.impact). A few full-force drawings at the instant of a hit, over the scene (or over
   the whole interface), on the engine's 24-tick clock; README.md in this folder is the manual.

     const L = await letters(), I = L.impact;
     I.play({ kind: "crit", subject: token, dir: 20, magnitude: 1.6, seed: "roll:abc", startAt });

   How it is drawn: one fixed layer; the scene behind is changed by a backdrop filter (hard black and white, inverted, split), the
   ink (stars, lines, silhouettes, halftone, splashes) is painted ahead of time on 2D canvases, one per drawing, and a drawing change
   only swaps which canvas shows. Nothing of Foundry's is kept changed: the frame punch (a shove of the board element) and the
   hit-stop (the canvas ticker held) are undone at the last drawing, by a watchdog timer too. */
import { planImpact, safety, frameAt, punchAt, localRadius, pick, modeFor, TICK, LIMITS, FRAMES, FRAME_IDS, KINDS, KIND_IDS, TONES, STEP_AT, SERIES_STEP, SERIES_MAX, INK, PAPER, stepOf, tierOf, TIER_AT, seriesBoost, isFlash, peakOf, twinPlan, trimWind } from "./plan.mjs";
import { paintFrame, backClip, paintFigLayers, frameEnv, warmBase, artJobs, PAINTERS, nearR, deferCtx, paintFigLayersG, warmFigsG, warmBaseG, runSteps } from "./draw.mjs";
import { ANIME, isAnime } from "./anime.mjs";       // ANIME (1.9.43): the hand-drawn critical, its pure part
import { SIDE_MAX } from "./cutout.mjs";
import { createAnime, figureG } from "./anime-gl.mjs";   // ... and its drawer on the graphics card

const NS = "moinen-letters", KEY = "impact", MODES = ["full", "local", "off"];
const MAX_PIX = 2.2e6;        // backing pixels of one drawing (a 4K screen is painted at about 1080p: ink is flat, nobody sees it in 40 ms)
const now = () => performance.now();
const BACK = {
  bw: "grayscale(1) brightness(1.3) contrast(60)",
  bwinv: "grayscale(1) brightness(1.3) contrast(60) invert(1)",
  split: "grayscale(1) brightness(1.3) contrast(60) invert(1)",
  chroma: "url(#moinen-impact-chroma)"
};

export function createImpact(L, tools = null) {
  const stats = { played: 0, paintMs: 0, paintMax: 0, painted: 0, showMax: 0, frameMax: 0, last: null };
  const roots = new Map(), ani = createAnime(stats);
  /* FIN-ENGINE: the impacts alive (playing or waiting for their shared start). One AT A TIME means: no two whose time windows overlap; a
     series planned ahead (blows 1.7 s apart, all called at once) plays every blow (before, each new call replaced the waiting one) */
  const lives = new Set();
  /* KEEPBOX: the time windows of every impact planned on this page { a0, a1 (this page's clock, from the shared start), mag, at (its flash
     instants in the log), h }; one at a time is decided on these. The engine's words read them too (tools.state.impactWins): a word's own
     flash accent inside an impact's second gives way (prefs.filterPlan), so a seat's private words never change what the impacts draw. */
  const wins = [];
  if ( tools?.state ) tools.state.impactWins = wins;
  let seq = 0, localMode = null, stopHeld = false, chromaOk = null;

  /* ---------- preferences ----------
     ENGTABLE (1.9.16): full / local / off is the TABLE's (L.prefs.impact, the world setting `moinen-letters.table` chosen by the GM);
     the engine registers no client setting. setMode(v) is the GM's write to the table (a player's is refused: it returns the table's
     mode); without the tools (node) it sets this page's own value. */
  const tableMode = () => { const v = L?.prefs?.impact; return MODES.includes(v) ? v : null; };
  const mode = () => (tools?.setTable ? tableMode() : null) ?? (MODES.includes(localMode) ? localMode : tableMode() ?? "full");
  async function setMode(v) {
    if ( !MODES.includes(v) ) return mode();
    if ( tools?.setTable && globalThis.game?.settings ) { await tools.setTable({ impact: v }); return mode(); }
    localMode = v; return v;
  }
  const prefs = () => ({ enabled: true, motion: "auto", flashes: true, photosafe: true, ...(L?.prefs ?? {}), impact: mode() });
  const osReduced = () => { try { return !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  const flashLog = () => tools?.state?.flashLog ?? (createImpact._log ??= []);

  /* ---------- the subject: where the blow lands on this client's screen ---------- */
  const isTokenRef = (a) => !!a && (typeof a === "string" || a.document?.documentName === "Token" || a.documentName === "Token");
  const tokenObj = (a) => { const t = typeof a === "string" ? globalThis.canvas?.tokens?.get?.(a) : a?.documentName === "Token" ? a.object : a; return t && !t.destroyed && t.center && t.document ? t : null; };
  const drawable = (s) => !!s && ["HTMLImageElement", "HTMLCanvasElement", "ImageBitmap", "HTMLVideoElement", "OffscreenCanvas"].some((n) => globalThis[n] && s instanceof globalThis[n]);
  const boardRect = () => { try { return canvas.app.view.getBoundingClientRect(); } catch { return { left: 0, top: 0 }; } };
  /* where a point of the map given as the subject is on this screen NOW (null: the subject is no point of the map) */
  const pointOf = (spec) => { const a = spec.subject; return spec.space === "world" && a && !isTokenRef(a) && !isWord(a) && Number.isFinite(a.x) && Number.isFinite(a.y) && typeof a.getBoundingClientRect !== "function"
    ? () => { try { const p = toClient({ x: a.x + (a.w ?? a.width ?? 0) / 2, y: a.y + (a.h ?? a.height ?? 0) / 2 }); return [p.x, p.y]; } catch { return null; } } : null; };
  const toClient = (p) => { const g = canvas.stage.toGlobal(p), r = boardRect(); return { x: r.left + g.x, y: r.top + g.y }; };
  function silOf(src, frame, w, h, rot = 0) {
    if ( !drawable(src) ) return null;
    const sw = frame?.width ?? src.videoWidth ?? src.naturalWidth ?? src.width, sh = frame?.height ?? src.videoHeight ?? src.naturalHeight ?? src.height;
    if ( !(sw > 0 && sh > 0 && w > 0 && h > 0) ) return null;
    return { src, sx: frame?.x ?? 0, sy: frame?.y ?? 0, sw, sh, w, h, rot };
  }
  /* may this user see that token? (the same rule for the struck token and for the attacker a `from` names) */
  const seesToken = (t, spec) => spec.vision === "none" || (!!t.visible && !(t.document.hidden && !globalThis.game?.user?.isGM));
  /* -> { cx, cy, R, sil, hidden } in client px */
  function subjectOf(spec) {
    const a = spec.subject ?? spec.at, W = innerWidth, H = innerHeight;
    const zoom = globalThis.canvas?.stage?.scale?.x || 1;
    if ( isTokenRef(a) ) {
      const t = tokenObj(a);
      if ( !t || !globalThis.canvas?.ready ) return { hidden: true };
      if ( !seesToken(t, spec) ) return { hidden: true };
      const c = toClient(t.center), m = t.mesh;
      const w = Math.abs(m?.width ?? t.w ?? 100) * zoom, h = Math.abs(m?.height ?? t.h ?? 100) * zoom;
      const tex = m?.texture;
      return { cx: c.x, cy: c.y, R: Math.max(w, h) / 2, sil: silOf(tex?.baseTexture?.resource?.source, tex?.frame, w, h, m?.rotation ?? 0),
        flipX: (m?.scale?.x ?? 1) < 0, flipY: (m?.scale?.y ?? 1) < 0 };
    }
    if ( a && typeof a.getBoundingClientRect === "function" ) {
      const r = a.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, R: Math.max(r.width, r.height) / 2, sil: silOf(a, null, r.width, r.height) };
    }
    if ( a && (a.box || a.sprite) && a.finished ) {   // a LETR word (its handle)
      try {
        if ( a.sprite && !a.sprite.destroyed ) { const b = a.sprite.getBounds(), r = boardRect(); return { cx: r.left + b.x + b.width / 2, cy: r.top + b.y + b.height / 2, R: Math.max(b.width, b.height) / 2, sil: silOf(a.shown?.canvas, null, b.width, b.height) }; }
        const cv = a.box?.firstElementChild ?? a.box, r = cv.getBoundingClientRect();
        return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, R: Math.max(r.width, r.height) / 2, sil: silOf(cv, null, r.width, r.height) };
      } catch { /* falls through to the middle of the view */ }
    }
    if ( a && Number.isFinite(a.x) && Number.isFinite(a.y) ) {
      const world = spec.space === "world" && globalThis.canvas?.ready;
      const k = world ? zoom : 1;
      const w = Number.isFinite(a.w) ? a.w : 0, h = Number.isFinite(a.h) ? a.h : 0;
      const c = world ? toClient({ x: a.x + w / 2, y: a.y + h / 2 }) : { x: a.x + w / 2, y: a.y + h / 2 };
      const R = (Number.isFinite(spec.area) ? spec.area : Number.isFinite(a.radius) ? a.radius : Math.max(w, h) / 2) * k;
      return { cx: c.x, cy: c.y, R, sil: null };
    }
    return { cx: W / 2, cy: H * 0.45, R: 0, sil: null };
  }
  /* IMPACT3: a figure that takes part beside the struck one (the attacker a `from` names, the tokens `also` names): a token this seat may
     see (the same rule as the subject: a hidden token is never drawn, so its outline tells nothing), or an element with a picture */
  function figOf(a, spec, role) {
    try {
      if ( isTokenRef(a) ) {
        const t = tokenObj(a);
        if ( !t || !globalThis.canvas?.ready || !seesToken(t, spec) ) return null;
        const s = subjectOf({ ...spec, subject: t });
        return s.sil ? { role, cx: s.cx, cy: s.cy, sil: s.sil, flipX: s.flipX, flipY: s.flipY, id: t.id ?? t.document?.id ?? null, ref: t } : null;
      }
      if ( a && typeof a.getBoundingClientRect === "function" ) {
        const r = a.getBoundingClientRect(), sil = silOf(a, null, r.width, r.height);
        return sil ? { role, cx: r.left + r.width / 2, cy: r.top + r.height / 2, sil, ref: a } : null;
      }
    } catch {}
    return null;
  }
  const FIGS_MAX = 8;
  function figsOf(spec, sub) {
    if ( spec.figures === false ) return [];
    const out = [];
    if ( sub.sil ) { const a = spec.subject ?? spec.at, t = isTokenRef(a) ? tokenObj(a) : null;
      out.push({ role: "target", word: isWord(a), cx: sub.cx, cy: sub.cy, sil: sub.sil, flipX: !!sub.flipX, flipY: !!sub.flipY, id: t ? t.id ?? t.document?.id ?? null : null, ref: t ?? (typeof a?.getBoundingClientRect === "function" ? a : null) }); }
    const seen = new Set(out.map((g) => g.id).filter(Boolean));
    const add = (a, role) => { if ( out.length >= FIGS_MAX ) return; const g = figOf(a, spec, role); if ( g && !(g.id && seen.has(g.id)) ) { out.push(g); if ( g.id ) seen.add(g.id); } };
    if ( spec.from ) add(spec.from, "from");
    for ( const a of (Array.isArray(spec.also) ? spec.also : spec.also ? [spec.also] : []) ) add(a, "also");
    for ( const g of out ) { g.base = trackOf(g); if ( Number(spec.detail) > 0 ) g.sil.side = Number(spec.detail); }   // 1.9.46: a figure as large as the view, drawn finer
    return out;
  }
  /* IMPACT4: where a figure's token is NOW on this screen (its picture as last rendered: a reaction pose, a knock-back, a fall, the frame's
     shove move it), so its figure follows it through the impact instead of standing where the blow found it. Tokens: the mesh's world
     transform (the pose the renderer drew; one frame old at most; frozen while the hit-stop holds the ticker); elements: their box.
     -> { x, y, rot, sx, sy } | null */
  function trackOf(g) {
    try {
      const a = g.ref;
      if ( !a ) return null;
      if ( a.mesh !== undefined ) {
        const m = a.mesh; if ( !m || m.destroyed || a.destroyed ) return null;
        const wt = m.worldTransform, v = canvas.app.view, r = v.getBoundingClientRect(), kx = r.width / (v.clientWidth || r.width || 1), ky = r.height / (v.clientHeight || r.height || 1);
        if ( !wt || !Number.isFinite(wt.tx) ) return null;
        return { x: r.left + kx * wt.tx, y: r.top + ky * wt.ty, rot: Math.atan2(wt.b, wt.a), sx: Math.hypot(wt.a, wt.b), sy: Math.hypot(wt.c, wt.d) };
      }
      if ( typeof a.getBoundingClientRect === "function" ) {
        const r = a.getBoundingClientRect(); let rot = 0;
        try { const t = globalThis.getComputedStyle?.(a)?.transform; if ( t && t !== "none" && typeof DOMMatrix === "function" ) { const m = new DOMMatrix(t); rot = Math.atan2(m.b, m.a); } } catch {}
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, rot, sx: a.offsetWidth || r.width || 1, sy: a.offsetHeight || r.height || 1 };
      }
    } catch {}
    return null;
  }
  /* the shown drawing's figure canvases follow their tokens (a CSS transform about each figure's centre; nothing repainted) */
  function followFigs(h) {
    const f = h.plan.frames[h.idx];
    if ( !f?.figEls?.length ) return;
    for ( const L0 of f.figEls ) {
      const g = L0.g, b = g.base, c = b ? trackOf(g) : null;
      let tf = "";
      if ( b && c ) {
        const dx = c.x - b.x, dy = c.y - b.y, dr = c.rot - b.rot, kx = c.sx / (b.sx || 1), ky = c.sy / (b.sy || 1);
        if ( Math.abs(dx) > 0.3 || Math.abs(dy) > 0.3 || Math.abs(dr) > 0.002 || Math.abs(kx - 1) > 0.004 || Math.abs(ky - 1) > 0.004 )
          tf = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px) rotate(${dr.toFixed(4)}rad) scale(${kx.toFixed(4)},${ky.toFixed(4)})`;
      }
      if ( L0.el.style.transform !== tf ) L0.el.style.transform = tf;
    }
  }
  function envOf(spec, plan, sub) {
    const W = innerWidth, H = innerHeight, m = Math.min(W, H) * 0.04;
    const cx = Math.max(m, Math.min(W - m, sub.cx)), cy = Math.max(m, Math.min(H - m, sub.cy));
    const R = Math.min(sub.R || 0, Math.min(W, H) * 0.45);
    let dir = plan.dir;
    const from = spec.from;
    if ( dir == null && from ) {   // the blow comes from a token or a point: its direction on THIS screen
      try {
        /* a token this user cannot see gives no direction (it would tell where it stands): the blow is then radial */
        const ft = isTokenRef(from) ? tokenObj(from) : null;
        const p = isTokenRef(from) ? (ft && seesToken(ft, spec) ? toClient(ft.center) : null) : typeof from.getBoundingClientRect === "function" ? (() => { const r = from.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })() : (spec.space === "world" && globalThis.canvas?.ready ? toClient(from) : from);
        if ( p && Number.isFinite(p.x) && Math.hypot(sub.cx - p.x, sub.cy - p.y) > 1 ) dir = Math.atan2(sub.cy - p.y, sub.cx - p.x);
      } catch {}
    }
    const e = { W, H, cx, cy, R, dir, mag: plan.magnitude, step: plan.step, kind: plan.kind, tone: plan.tone, sil: sub.sil, redOk: false, above: spec.above === true, figLayers: plan.mode === "full",   // IMPACT4: figure layers follow their tokens; the gentle panel keeps its figures inside its clip
      figs: figsOf(spec, sub), rimTone: plan.rimTone,   /* IMPACT3: the figures that take part on this seat (the ones it may see) */   /* ENGTABLE: the guard is always on (red stays rationed) */
      /* the gentle panel: round the subject, sized from it (FIN-ENGINE FXIT-E2: a far-zoom token gets a panel of a few token widths) */
      local: plan.mode === "full" ? null : { r: Math.min(localRadius(W, H), Math.max(R * 2.6, R > 0 ? Math.min(Math.min(W, H) * 0.2, Math.max(R * 6, Math.min(W, H) * 0.06)) : Math.min(W, H) * 0.2)) },
      chromaBack: chromaOk !== false,
      /* pictures are painted once and shown once: a software canvas keeps the whole cost inside paint() (a GPU canvas defers the
         tessellation of thousands of halftone dots to the frame that first shows it: measured as a stall of several hundred ms) */
      makeCanvas: (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; },
      ctx2d: (c) => c.getContext("2d", { willReadFrequently: true }),
      ctxLayer: (c) => c.getContext("2d"),   // CRITFREEZE: a figure layer is shown, never read (draw.mjs ctxLayer)
      /* GPUPAINT (1.9.31): a caller that passes paint: "gpu" gets its drawings on graphics-card 2D canvases, sent to the card ahead
         without waiting (gpuKick), never rastered or read back on the page's thread; the pixels differ a little (the card's filtering
         and blending), so it is opt-in: every other call paints exactly as before */
      gpu: spec.paint === "gpu" && typeof globalThis.createImageBitmap === "function" };
    /* where the blow lands: on the struck figure's rim on the side it comes from; the weak steps put it right on the rim (the figure
       stays in sight), a figure struck from nowhere in particular gets its rim spot from the seed */
    /* SAKUGATOKEN (1.9.27): round a struck token the gentle panel is the token's surroundings too (a jagged star reaching 1.12 x its radius) */
    if ( e.local && Number.isFinite(nearR(e)) ) e.local.r = Math.min(e.local.r, Math.max(e.R * 1.6, nearR(e) / 1.12));
    const rim = sub.sil && plan.step <= 2 ? (plan.step <= 1 ? 0.95 : 0.85) : 0.7;
    const ha = dir != null ? dir : (sub.sil && plan.step <= 2 ? -Math.PI * (0.2 + ((plan.seed >>> 3) % 60) / 100) : null);
    e.ax = sub.cx; e.ay = sub.cy;   // a blast's own point, also just off this view
    e.hx = ha != null ? cx - Math.cos(ha) * R * rim : cx; e.hy = ha != null ? cy - Math.sin(ha) * R * rim : cy;
    return e;
  }

  /* ---------- the layer ---------- */
  function rootFor(over, z) {
    const key = over === "ui" ? "ui" : "scene";
    let el = roots.get(key);
    if ( !el?.isConnected ) {
      el = document.createElement("div");
      el.id = `moinen-impact-${key}`;
      el.setAttribute("aria-hidden", "true");
      Object.assign(el.style, { position: "fixed", inset: "0", pointerEvents: "none", overflow: "hidden", contain: "strict", isolation: "isolate" });
      document.body.appendChild(el);
      roots.set(key, el);
    }
    /* scene: over the map, under the bars and windows (one under the lettering's `hud` layer); ui: over every window, one under
       the lettering's `screen` layer, so a word on that layer stays readable on top of the frame */
    const top = Number(globalThis.foundry?.applications?.api?.ApplicationV2?._maxZ) || 0;
    el.style.zIndex = String(Number.isFinite(z) ? z : key === "ui" ? Math.min(9989, Math.max(999, top)) : 4);
    return el;
  }
  function chromaFilter(dx, dy) {
    let svg = document.getElementById("moinen-impact-svg");
    if ( !svg ) {
      const ns = "http://www.w3.org/2000/svg";
      svg = document.createElementNS(ns, "svg");
      svg.id = "moinen-impact-svg"; svg.setAttribute("width", "0"); svg.setAttribute("height", "0"); svg.setAttribute("aria-hidden", "true");
      Object.assign(svg.style, { position: "fixed", left: "0", top: "0", pointerEvents: "none" });
      svg.innerHTML = `<filter id="moinen-impact-chroma" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">
<feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r"/><feOffset in="r" dx="0" dy="0" result="ro"/>
<feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" result="gb"/><feOffset in="gb" dx="0" dy="0" result="gbo"/>
<feBlend in="ro" in2="gbo" mode="screen"/></filter>`;
      document.body.appendChild(svg);
    }
    const [a, b] = svg.querySelectorAll("feOffset");
    a.setAttribute("dx", (-dx).toFixed(1)); a.setAttribute("dy", (-dy).toFixed(1)); b.setAttribute("dx", dx.toFixed(1)); b.setAttribute("dy", dy.toFixed(1));
  }
  const punchTarget = (h) => h.spec.punchTarget ?? document.getElementById("board");
  function setPunch(h, p) {
    const el = punchTarget(h); if ( !el?.style ) return;
    if ( !h.punched ) { if ( !p ) return; h.punched = { el, translate: el.style.translate, scale: el.style.scale }; }
    if ( p ) { el.style.translate = `${(p.x * innerWidth).toFixed(1)}px ${(p.y * innerHeight).toFixed(1)}px`; el.style.scale = p.s.toFixed(4); }
    else { el.style.translate = h.punched.translate; el.style.scale = h.punched.scale; h.punched = null; }
  }
  /* hit-stop: the canvas ticker is held for the drawing's ticks (tokens, weather and effects stand still), never longer than
     LIMITS.maxStopTicks per impact; released at the next drawing, at the end, and by the watchdog */
  function setStop(on) {
    const tk = globalThis.canvas?.app?.ticker;
    if ( on && !stopHeld && tk?.started ) { tk.stop(); stopHeld = true; }
    else if ( !on && stopHeld ) { stopHeld = false; try { tk?.start(); } catch {} }
  }

  /* ---------- FIN-ENGINE (FXIS-E3): keep a rectangle readable under the impact ----------
     spec.keep = a rectangle { x, y, w, h } (client px; scene units with space: "world"), an HTML element, a LETR word's handle, or a list of
     them. Every drawing and the scene's change get a hole there (clip-path, even-odd), re-measured on every frame, so a word that moves
     (its entrance, the frame punch) stays readable through every drawing. spec.keepPad = the margin round it (px, default 6). */
  function boxOf(a, spec) {
    try {
      if ( a && (a.box || a.sprite) && a.finished ) {   // a LETR word
        if ( !a.alive || !a.shown ) return null;
        if ( a.sprite && !a.sprite.destroyed ) {
          if ( !a.sprite.visible ) return null;
          const b = a.sprite.getBounds(), v = canvas.app.view, r = v.getBoundingClientRect(), kx = r.width / (v.clientWidth || r.width || 1), ky = r.height / (v.clientHeight || r.height || 1);
          return { x0: r.left + b.x * kx, y0: r.top + b.y * ky, x1: r.left + (b.x + b.width) * kx, y1: r.top + (b.y + b.height) * ky };
        }
        const el = a.box?.firstElementChild ?? a.box, r = el?.getBoundingClientRect?.();
        return r ? { x0: r.left, y0: r.top, x1: r.right ?? r.left + r.width, y1: r.bottom ?? r.top + r.height } : null;
      }
      if ( a && typeof a.getBoundingClientRect === "function" ) { const r = a.getBoundingClientRect(); return { x0: r.left, y0: r.top, x1: r.left + r.width, y1: r.top + r.height }; }
      if ( a && Number.isFinite(a.x) && Number.isFinite(a.y) ) {
        const w = Number.isFinite(a.w) ? a.w : 0, h = Number.isFinite(a.h) ? a.h : 0;
        if ( spec.space === "world" && globalThis.canvas?.ready ) { const p = toClient({ x: a.x, y: a.y }), q = toClient({ x: a.x + w, y: a.y + h }); return { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) }; }
        return { x0: a.x, y0: a.y, x1: a.x + w, y1: a.y + h };
      }
    } catch {}
    return null;
  }
  const isWord = (a) => !!a && !!(a.box || a.sprite) && !!a.finished;
  const keepList = (spec) => (spec.keep ? (Array.isArray(spec.keep) ? spec.keep : [spec.keep]) : []);
  /* the boxes cut out of the drawings: rectangles and elements only. A LETR word is not cut out (KEEPBOX, below) */
  function keepBoxes(spec) {
    if ( !spec.keep ) return null;
    const pad = Number.isFinite(spec.keepPad) ? Math.max(0, spec.keepPad) : 6, out = [];
    for ( const a of keepList(spec) ) { if ( isWord(a) ) continue; const b = boxOf(a, spec); if ( b && b.x1 > b.x0 && b.y1 > b.y0 ) out.push([b.x0 - pad, b.y0 - pad, b.x1 + pad, b.y1 + pad]); }
    return out;
  }

  /* ---------- KEEPBOX (ADVX 7): a kept WORD is drawn ON the impact, the way a letterer puts the sound effect over the panel ----------
     Before, a kept word got a rectangular hole through every drawing and the scene's change: a hard box of un-inverted scene cut into the
     drawing ("a crude dark rectangle" in the review). Now nothing is cut: the word's own current picture is copied onto the top of the
     impact, at the word's exact place, turn and size on this screen (followed every frame), and while a drawing changes the scene (a black,
     white or inverted field, a black-and-white panel, a colour split) it is knocked out of the drawing by a paper rim and a thin ink line
     round the letters' own shape, with a short ink drop along the blow: readable on black, white and any scene, drawn, never a box.
     The scene keeps the word too (under the copy), so the word never jumps when the impact ends. The rim follows the letters (an SVG
     morphology filter on the copy: no pixel is read). `keepPad` does not apply to words. */
  const RIM = { paper: 0.06, ink: 0.024, drop: 1.4, paperMin: 2.5, paperMax: 12, inkMin: 1.5, inkMax: 4 };
  /* does this drawing change the scene behind the word? (then the word gets its rim) */
  const changesScene = (f) => !!f && (!!f.full || !!f.back || f.cls !== "scene");
  const mulM = (p, l) => ({ a: p.a * l.a + p.c * l.b, b: p.b * l.a + p.d * l.b, c: p.a * l.c + p.c * l.d, d: p.b * l.c + p.d * l.d, tx: p.a * l.tx + p.c * l.ty + p.tx, ty: p.b * l.tx + p.d * l.ty + p.ty });
  /* where the word's picture stands on this screen: { src (its canvas), w, h (the picture's box in local units), m (local -> client px,
     a CSS matrix), alpha, dim } or null when it is not shown */
  function wordPose(a) {
    try {
      if ( !a.alive || !a.shown?.canvas ) return null;
      const src = a.shown.canvas;
      if ( a.sprite ) {
        const sp = a.sprite;
        if ( sp.destroyed || !sp.visible || !sp.parent ) return null;
        const tw = sp.texture?.width || src.width, th = sp.texture?.height || src.height;
        /* the transform the engine set THIS frame (its world transform is only updated at the canvas's next render) */
        let l = null;
        try { sp.transform?.updateLocalTransform?.(); l = sp.transform?.localTransform ?? null; } catch {}
        const p = sp.parent.worldTransform, wt = l && p ? mulM(p, l) : sp.worldTransform;
        if ( !wt ) return null;
        const v = canvas.app.view, r = v.getBoundingClientRect(), kx = r.width / (v.clientWidth || r.width || 1), ky = r.height / (v.clientHeight || r.height || 1);
        const x0 = -(sp.anchor?.x ?? 0) * tw, y0 = -(sp.anchor?.y ?? 0) * th;
        const m = [kx * wt.a, ky * wt.b, kx * wt.c, ky * wt.d, r.left + kx * (wt.tx + wt.a * x0 + wt.c * y0), r.top + ky * (wt.ty + wt.b * x0 + wt.d * y0)];
        const tint = Number.isFinite(sp.tint) ? sp.tint : 0xffffff;
        return { src, w: tw, h: th, m, alpha: (sp.alpha ?? 1) * (sp.parent.worldAlpha ?? 1), dim: ((tint >> 16) & 255) / 255 };
      }
      const box = a.box;
      if ( !box?.isConnected || box.firstElementChild !== src || box.style.visibility === "hidden" ) return null;
      const st = src.style, w = parseFloat(st.width) || src.width, h = parseFloat(st.height) || src.height;
      const pr = box.parentElement?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      let m;
      if ( typeof DOMMatrix === "function" ) {
        const M = new DOMMatrix().translate(pr.left || 0, pr.top || 0).multiply(new DOMMatrix(box.style.transform || "none")).translate(parseFloat(st.left) || 0, parseFloat(st.top) || 0);
        m = [M.a, M.b, M.c, M.d, M.e, M.f];
      } else { const r = src.getBoundingClientRect(); m = [r.width / w, 0, 0, r.height / h, r.left, r.top]; }
      const br = /brightness\(([\d.]+)\)/.exec(box.style.filter ?? "");
      return { src, w, h, m, alpha: Number(box.style.opacity || 1), dim: br ? Number(br[1]) : 1 };
    } catch { return null; }
  }
  let keepSeq = 0;
  function keepSvg() {
    let svg = document.getElementById("moinen-impact-keep");
    if ( !svg ) {
      const ns = "http://www.w3.org/2000/svg";
      svg = document.createElementNS(ns, "svg");
      svg.id = "moinen-impact-keep"; svg.setAttribute("width", "0"); svg.setAttribute("height", "0"); svg.setAttribute("aria-hidden", "true");
      Object.assign(svg.style, { position: "fixed", left: "0", top: "0", pointerEvents: "none" });
      document.body.appendChild(svg);
    }
    return svg;
  }
  /* one rim filter per kept word (its widths follow the word's size on this screen) */
  function rimFilter(c, paper, ink, dx, dy) {
    const key = [paper, ink, dx, dy].map((v) => v.toFixed(2)).join(",");
    if ( c.rimKey === key ) return;
    c.rimKey = key;
    if ( !c.fid ) {
      c.fid = `moinen-impact-keep-${++keepSeq}`;
      const f = document.createElementNS("http://www.w3.org/2000/svg", "filter");
      f.id = c.fid; f.setAttribute("x", "-40%"); f.setAttribute("y", "-80%"); f.setAttribute("width", "180%"); f.setAttribute("height", "260%");
      f.setAttribute("color-interpolation-filters", "sRGB");
      keepSvg().appendChild(f); c.filter = f;
    }
    c.filter.innerHTML = `<feMorphology in="SourceAlpha" operator="dilate" radius="${paper.toFixed(2)}" result="pa"/>
<feFlood flood-color="${PAPER}"/><feComposite in2="pa" operator="in" result="paper"/>
<feMorphology in="SourceAlpha" operator="dilate" radius="${(paper + ink).toFixed(2)}" result="ia"/>
<feFlood flood-color="${INK}"/><feComposite in2="ia" operator="in" result="ink"/>
<feOffset in="ink" dx="${dx.toFixed(2)}" dy="${dy.toFixed(2)}" result="drop"/>
<feMerge><feMergeNode in="drop"/><feMergeNode in="ink"/><feMergeNode in="paper"/><feMergeNode in="SourceGraphic"/></feMerge>`;
  }
  function keepWords(h, f) {
    const words = h.gl && f.type === "wind" && (h.plan.kind === "blast" || h.plan.kind === "landing") ? [] : keepList(h.spec).filter(isWord);   // (a word still flying in while a blast draws breath: the scene's own is enough, a copy would stand beside it)
    if ( !words.length ) return 0;
    h.copies ??= new Map();
    if ( !h.top ) { h.top = document.createElement("div"); Object.assign(h.top.style, { position: "absolute", inset: "0", zIndex: "2", pointerEvents: "none" }); h.wrap.appendChild(h.top); }
    const rim = changesScene(f);
    let n = 0;
    for ( const a of words ) {
      let c = h.copies.get(a);
      /* during the hit-stop the board is not redrawn: the copy stands still with it */
      const pose = stopHeld && c?.pose ? c.pose : wordPose(a);
      if ( !c ) {
        const el = document.createElement("div"), cv = document.createElement("canvas");
        Object.assign(el.style, { position: "absolute", left: "0", top: "0", transformOrigin: "0 0", pointerEvents: "none", display: "none" });
        Object.assign(cv.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%" });
        el.appendChild(cv); h.top.appendChild(el);
        c = { el, cv, src: null }; h.copies.set(a, c);
      }
      if ( !pose ) { if ( c.el.style.display !== "none" ) c.el.style.display = "none"; continue; }
      c.pose = pose;
      if ( c.src !== pose.src || c.srcW !== pose.src.width || c.srcH !== pose.src.height ) {
        c.src = pose.src; c.srcW = pose.src.width; c.srcH = pose.src.height;
        c.cv.width = pose.src.width; c.cv.height = pose.src.height;
        try { const x = c.cv.getContext("2d"); x.clearRect(0, 0, c.cv.width, c.cv.height); x.drawImage(pose.src, 0, 0); } catch {}
      }
      const [ma, mb, mc, md, me, mf] = pose.m, s = Math.hypot(ma, mb) || 1;
      Object.assign(c.el.style, { width: `${pose.w}px`, height: `${pose.h}px`, transform: `matrix(${[ma, mb, mc, md, me, mf].map((v) => +v.toFixed(4)).join(",")})`,
        opacity: String(Math.max(0, Math.min(1, pose.alpha))), display: "block" });
      const dim = pose.dim < 0.995 ? `brightness(${pose.dim.toFixed(3)})` : "";
      if ( c.cv.style.filter !== dim ) c.cv.style.filter = dim;
      if ( rim ) {
        /* the rim in screen px from the word's height on this screen, then in the copy's own units */
        const hs = pose.h * (Math.hypot(mc, md) || s);
        const paper = Math.min(RIM.paperMax, Math.max(RIM.paperMin, hs * RIM.paper)) / s, ink = Math.min(RIM.inkMax, Math.max(RIM.inkMin, hs * RIM.ink)) / s;
        /* the drop goes along the blow (in the copy's own frame), else down and right like a cast shadow */
        const dir = h.env?.dir, ux = dir != null ? Math.cos(dir) : 0.6, uy = dir != null ? Math.sin(dir) : 0.8, det = ma * md - mb * mc || 1;
        const lx = (md * ux - mc * uy) / det * s, ly = (-mb * ux + ma * uy) / det * s, ln = Math.hypot(lx, ly) || 1, k = (ink * RIM.drop) / ln;
        rimFilter(c, paper, ink, lx * k, ly * k);
        const want = `url(#${c.fid})`;
        if ( c.el.style.filter !== want ) c.el.style.filter = want;
      } else if ( c.el.style.filter ) c.el.style.filter = "";
      n++;
    }
    return n;
  }
  const n1 = (v) => v.toFixed(1);
  /* the even-odd path of a shape with the boxes cut out (pts = a polygon in client px, null = the whole view) */
  function holePath(pts, boxes, W, H) {
    let d = pts ? `M${n1(pts[0])} ${n1(pts[1])}` + Array.from({ length: pts.length / 2 - 1 }, (_, k) => ` L${n1(pts[k * 2 + 2])} ${n1(pts[k * 2 + 3])}`).join("") + " Z" : `M0 0 H${n1(W)} V${n1(H)} H0 Z`;
    for ( const [x0, y0, x1, y1] of boxes ) d += ` M${n1(x0)} ${n1(y0)} H${n1(x1)} V${n1(y1)} H${n1(x0)} Z`;
    return `path(evenodd, "${d}")`;
  }
  function applyKeep(h) {
    const f = h.plan.frames[h.idx];
    if ( !f?.cv || !h.spec.keep ) return;
    const words = keepWords(h, f);
    const boxes = keepBoxes(h.spec) ?? [];
    h.kept = boxes.length + words;
    const key = boxes.map((b) => b.map(n1).join(",")).join(";") + "|" + h.idx;
    if ( key === h.keepKey ) return;
    h.keepKey = key;
    f.cv.style.clipPath = boxes.length ? holePath(null, boxes, h.env.W, h.env.H) : "";
    if ( h.gl && ani.el ) ani.el.style.clipPath = f.cv.style.clipPath;
    if ( h.back.style.display !== "none" ) h.back.style.clipPath = boxes.length ? holePath(f.clipPts, boxes, h.env.W, h.env.H) : (f.clip || "none");
  }

  /* ---------- one impact ---------- */
  /* LEADSTEP (1.9.30): a drawing is painted in steps (draw.mjs deferCtx): the painters' calls written down with the art they need
     (step 1), played onto the real canvas and rastered (step 2: one go, see draw.mjs why), then each figure layer in a step of its own.
     f.cv is set only when the whole drawing is done (every caller reads `f.cv !== undefined` as "painted"); a drawing still in steps is
     f._pg. paint(h, i) finishes it at once (a drawing due now), paintFor(h, i, ms) runs its steps while ~ms last (one step at least).
     The real canvas gets the same calls in the same order either way: the same pixels. */
  /* ANIME: is this drawing the graphics card's on this blow? (then nothing is painted here, the 2D canvas is an empty place-holder) */
  const glShown = (h, f) => !!h.gl && ANIME.has(f.type);
  /* the picture of such a drawing, every display frame: the camera moves on between the drawings' ticks. What lies on top of it (a kept
     word) goes with the camera */
  function glFrame(h, i, t) {
    const el = ani.el, on = glShown(h, h.plan.frames[i]);
    const m = on ? ani.draw(h.gl, i, Math.max(0, t)) : null;
    if ( m && el.parentNode !== h.wrap ) h.wrap.appendChild(el);
    if ( el?.parentNode === h.wrap ) el.style.display = m ? "block" : "none";
    if ( h.top ) { h.top.style.transformOrigin = "0 0"; h.top.style.transform = m ? `matrix(${m.zoom.toFixed(5)},0,0,${m.zoom.toFixed(5)},${m.x.toFixed(2)},${m.y.toFixed(2)})` : ""; }
  }
  const pace = { until: Infinity };
  function* paintG(h, i) {
    const f = h.plan.frames[i], e = h.env, blank = f.type === "rest" || glShown(h, f);
    const q = Math.min(globalThis.devicePixelRatio || 1, Math.sqrt(MAX_PIX / (e.W * e.H)));
    const c = blank ? e.makeCanvas(1, 1) : e.makeCanvas(Math.max(1, Math.round(e.W * q)), Math.max(1, Math.round(e.H * q)));
    f._pc = c;
    const ctx = e.gpu && !blank ? e.ctxLayer(c) : e.ctx2d(c);   // GPUPAINT: a card canvas (never read)
    ctx.setTransform?.(c.width / e.W, 0, 0, c.height / e.H, 0, 0);
    if ( blank ) ctx.setTransform?.(1, 0, 0, 1, 0, 0);
    const rec = deferCtx(ctx);
    if ( !glShown(h, f) ) try { paintFrame(rec.ctx, e, f); } catch ( err ) { console.warn("LETR | impact drawing failed", err); }
    yield;
    try { yield* rec.replayG(); } catch ( err ) { console.warn("LETR | impact drawing failed", err); }
    if ( e.gpu && !blank ) gpuKick(c); else rasterNow(ctx);
    Object.assign(c.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", display: "none" });
    const clip = backClip(frameEnv(e, f), f);   // IMPACT5: a panel round the cut-in, the same polygon the drawing's ink outlines
    /* IMPACT4: the figures of this drawing, each on its own canvas that follows its token */
    let figEls = [];
    if ( !blank && e.figs?.length ) {
      yield;
      try {
        figEls = (yield* paintFigLayersG(e, f, q, (L0) => (e.gpu ? gpuKick(L0.canvas) : flushLayer(L0.canvas)))).map((L0) => { const el = L0.canvas; Object.assign(el.style, { position: "absolute", left: `${L0.x.toFixed(1)}px`, top: `${L0.y.toFixed(1)}px`, width: `${L0.size}px`, height: `${L0.size}px`, display: "none", transformOrigin: "50% 50%" }); return { el, g: L0.g }; });
      } catch ( err ) { figEls = []; console.warn("LETR | impact figures failed", err); }
    }
    f.cv = c; f._pc = null;
    f.clipPts = clip;
    f.clip = clip ? `polygon(${Array.from({ length: clip.length / 2 }, (_, k) => `${clip[k * 2].toFixed(1)}px ${clip[k * 2 + 1].toFixed(1)}px`).join(",")})` : "";
    h.wrap?.appendChild(c);
    f.figEls = figEls;
    for ( const L0 of figEls ) h.wrap?.appendChild(L0.el);
    stats.painted++;
  }
  /* one step of drawing i (at most ~ms, the first step at least) -> true when the drawing is painted */
  function paintFor(h, i, ms) {
    const f = h.plan.frames[i];
    if ( !f || f.cv !== undefined ) return true;
    const t0 = now();
    pace.until = t0 + ms;
    let done = false;
    try {
      f._pg ??= paintG(h, i);
      for ( ;; ) { const r = f._pg.next(); if ( r.done ) { done = true; break; } if ( now() >= pace.until ) break; }
    } catch ( err ) { console.warn("LETR | impact drawing failed", err); done = true; }
    finally { pace.until = Infinity; }
    if ( done ) { f._pg = null; if ( f.cv === undefined ) { f.cv = f._pc ?? null; f._pc = null; f.figEls ??= []; } }
    const dt = now() - t0;
    stats.paintMs += dt; h.paintMs += dt; if ( dt > (stats.stepMax ?? 0) ) stats.stepMax = dt; stats.steps = (stats.steps ?? 0) + 1;
    return done;
  }
  function paint(h, i) {
    const f = h.plan.frames[i];
    if ( !f || f.cv !== undefined ) return;
    const t0 = now();
    paintFor(h, i, Infinity);
    const ms = now() - t0;
    if ( ms > stats.paintMax ) stats.paintMax = ms;
  }
  /* a drawing left half painted (its impact ended, or a prepared one was played on another view) */
  function dropPaint(f) { if ( f._pg ) { try { f._pg.return(); } catch {} f._pg = null; } if ( f._pc ) { f._pc.width = 0; f._pc.height = 0; f._pc = null; } }
  /* ENG24 (CALLER5-E3): a 2D canvas only RECORDS what is drawn on it; the browser rasters it in the frame that first shows it (live: 1-6 ms
     the view, 10-28 ms a figure layer of some 40 scaled copies). Reading one pixel rasters it now, where the drawing is painted (ahead,
     between frames), not in the frame that shows it */
  function rasterNow(ctx) { try { ctx?.getImageData?.(0, 0, 1, 1); } catch {} }
  /* a figure layer (a plain graphics-card 2D canvas, CRITFREEZE) is read back once when drawn, as before. LEADSTEP tried a snapshot
     instead (createImageBitmap: no wait for the card), live it changed the layers' pixels (the read decides how the layer is rastered),
     so the read stays; it is the step's main cost (~4 ms of waiting in a lead frame). */
  function flushLayer(c) { rasterNow(c.getContext?.("2d", { willReadFrequently: true })); }
  /* GPUPAINT (1.9.31, paint: "gpu"): send a card canvas's drawing to the graphics card now, without waiting for it: a snapshot
     (createImageBitmap) makes the browser raster the canvas on the card's process ahead of its show; the page's thread only hands the
     calls over (live, talking-heads intros, 7 variants: the longest painting step 8.6-13.2 ms -> 0.5-0.7 ms; the pixels differ only at
     anti-aliased shape edges, see impact README "GPUPAINT") */
  function gpuKick(c) { try { stats.gpuKicks = (stats.gpuKicks ?? 0) + 1; const p = globalThis.createImageBitmap(c); p?.then?.((b) => b?.close?.(), () => {}); } catch {} }
  function show(h, i) {
    const t0 = now(), f = h.plan.frames[i], old = h.plan.frames[h.idx];
    paint(h, i);
    if ( f.cv.parentNode !== h.wrap ) h.wrap.appendChild(f.cv);
    f.cv.style.display = "block";
    for ( const L0 of f.figEls ?? [] ) { if ( L0.el.parentNode !== h.wrap ) h.wrap.appendChild(L0.el); L0.el.style.display = "block"; }
    if ( old?.cv && old !== f ) { old.cv.remove(); old.cv.width = 0; old.cv.height = 0; old.cv = null; dropFigs(old); }
    h.idx = i;
    const b = h.back.style;
    let back = f.back ? BACK[f.back] : "";
    if ( f.back === "chroma" ) {
      const d = Math.min(innerWidth, innerHeight) * LIMITS.chromaMax * (0.5 + 0.25 * h.plan.magnitude), a = h.env.dir ?? 0;
      chromaFilter(Math.cos(a) * d, Math.sin(a) * d);
      if ( chromaOk === false ) back = "";
    }
    if ( back ) { b.backdropFilter = back; b.webkitBackdropFilter = back; b.clipPath = f.clip || "none"; b.display = "block"; }
    else b.display = "none";
    setStop(!!f.stop);
    if ( h.spec.keep ) { h.keepKey = null; applyKeep(h); }
    const ms = now() - t0; if ( ms > stats.showMax ) stats.showMax = ms;
    /* IMPACT5 (IMPCALL-1): what this seat showed and when (ms after the start), and how long the display frame that presented it took */
    if ( h.trace ) h.trace.push({ i, type: f.type, fig: f.fig ?? null, at: h.t0 != null ? +(now() - h.t0).toFixed(1) : null, frame: null, lag: +(h.lag ?? 0).toFixed(1) });
    h.shownT = t0;
    if ( !h.isReady ) { h.isReady = true; h._ready(true); }
  }
  function dropFigs(f) { for ( const L0 of f.figEls ?? [] ) { L0.el.remove?.(); L0.el.width = 0; L0.el.height = 0; } f.figEls = null; }
  function finish(h, why) {
    if ( !h.alive ) return;
    h.alive = false;
    lives.delete(h);
    /* KEEPBOX: a blow stopped by its caller (or a scene change) frees the rest of its window and the flash instants it will not show */
    if ( why === "stopped" && h.win ) { const t = now(); cutAt(h.win, t, t); }
    if ( h.raf ) cancelAnimationFrame(h.raf);
    if ( h.dog ) clearTimeout(h.dog);
    try { setPunch(h, null); } catch {}
    setStop(false);
    if ( h.gl ) { try { ani.end(h.gl); } catch {} }
    for ( const f of h.plan.frames ) { if ( f.cv ) { f.cv.remove?.(); f.cv.width = 0; f.cv.height = 0; f.cv = null; } dropFigs(f); dropPaint(f); }
    if ( h.copies ) { for ( const c of h.copies.values() ) { c.filter?.remove?.(); c.cv.width = 0; c.cv.height = 0; } h.copies = null; }
    h.wrap?.remove(); h.wrap = null;
    stats.last = { kind: h.plan.kind, mode: h.plan.mode, frames: h.plan.frames.length, ms: h.plan.ms, paintMs: +h.paintMs.toFixed(2), frameMax: +h.frameMax.toFixed(2), why };
    if ( h.frameMax > stats.frameMax ) stats.frameMax = h.frameMax;
    if ( !h.isReady ) h._ready(false);
    h._done(why);
  }
  /* FIN-ENGINE: painting ahead (an impact waiting for its shared start) is shared out: at most AHEAD_MS of it per display frame over every
     waiting impact (live: five blows of a series called at once painted five full-view drawings in one frame, a 70 ms frame). The next
     drawing of an impact that is PLAYING is always painted. */
  const AHEAD_MS = 6, AHEAD_N = 2, LONG_MS = 50;
  /* LEADSTEP: painting ahead in the frame loop gives steps AHEAD_STEP ms per display frame over every waiting impact (the rest is painted
     between frames, feed()); before, a whole drawing (its art, its raster and its figure layers) per frame */
  const AHEAD_STEP = 1.5;
  /* KEEPBOX (ADVX 6): every seat shows every drawing. On the clock alone a seat at a low frame rate, or one that drops a frame, jumps
     over a one-tick drawing (41.7 ms) that the other seat shows: one seat a star, the other nothing. The drawing that is due is shown,
     but a drawing passed by less than CATCH_MS that this page never showed comes first, for one display frame; only a seat stalled for
     longer (a hidden tab, a long freeze) skips. Nothing is added (same drawings, same flash count), a drawing only stands a frame late. */
  const CATCH_MS = LIMITS.maxFrameTicks * TICK;
  /* ENG24 (CALLER5-E3): a seat whose frames run long (a loaded machine: 100-250 ms) passed several drawings per frame; CATCH_MS let it
     catch up only one drawing that ended less than 4 ticks ago, so it dropped the rest, and each seat dropped DIFFERENT ones. Now a passed
     drawing this page never showed comes next (one per display frame) while it ended less than LAG_MS ago: the seat runs late by at most
     LAG_MS and shows every drawing. Past that only the KEY drawings are still caught (a flash, a hit-stop, the peak: what the blow is),
     while they ended less than 2 x LAG_MS ago; plain drawings in between are skipped. Same drawings and flash count; the impact may end up
     to 2 x LAG_MS late on a slow seat (the watchdog waits for it) */
  const LAG_MS = 10 * TICK;
  const keyOf = (h, j) => { const f = h.plan.frames[j]; return !!f && (isFlash(f) || !!f.stop || j === (h.peakI ??= peakOf(h.plan).index)); };
  /* -> the drawing to show at `el` ms after the start, -1 = over. A blow cut by a stronger one (h.cutAt) keeps only the drawings that
     began at least a tick before the cut, each ending at the cut at the latest: every seat keeps the same ones whatever its frame rate */
  function nextDrawing(h, el) {
    const fr = h.plan.frames, lim = h.cutAt != null && h.t0 != null ? h.cutAt - h.t0 : Infinity;
    const span = [];
    let a = 0;
    for ( let j = 0; j < fr.length; j++ ) { const b = a + fr[j].ticks * TICK; if ( a > lim - TICK + 1e-6 ) break; span.push([a, Math.min(b, lim)]); a = b; }
    let due = -1;
    for ( let j = 0; j < span.length; j++ ) if ( el >= span[j][0] && el < span[j][1] ) { due = j; break; }
    if ( due < 0 && el < (span[0]?.[0] ?? 0) ) due = 0;
    const upTo = due < 0 ? span.length : due;
    for ( let j = h.idx + 1; j < upTo; j++ ) {   // passed, never shown here: now, while not too long ago
      if ( span[j][1] > el - Math.max(CATCH_MS, LAG_MS) || (span[j][1] > el - 2 * LAG_MS && keyOf(h, j)) ) { h.lag = Math.max(0, el - span[j][0]); return j; }
    }
    h.lag = 0;
    return due;
  }
  let aheadTs = null, aheadUsed = 0, aheadN = 0;
  function loop(h, ts) {
    h.raf = 0;
    if ( !h.alive ) return;
    const t = now(), gap = h.lastT != null ? t - h.lastT : 0;
    if ( h.lastT != null && h.idx >= 0 ) { if ( gap > h.frameMax ) h.frameMax = gap; const tr = h.trace?.[h.trace.length - 1]; if ( tr && tr.frame == null ) tr.frame = +gap.toFixed(1); }
    h.lastT = t;
    if ( h.t0 == null ) { paint(h, 0); h.t0 = now(); }   // no shared start: the clock starts when the first drawing is ready
    /* FIN-ENGINE: a shared start (startAt, or blowAt - peakMs) waits; before, blowAt alone was taken for an own start and drawing 0
       stood on screen from the call to the blow (live: seconds of a full-view drawing) */
    const el = Math.max(t, h.shared ? t : h.t0) - h.t0;
    if ( h.gl && el > -500 ) { try { ani.prepStep(h.gl); } catch {} }   // ANIME: one piece of the blow's ink a frame, ahead and under the tension
    if ( el < 0 ) {   // waiting for a shared start: paint ahead, one drawing per frame, inside the frame's shared budget
      const n = h.plan.frames.findIndex((f) => f.cv === undefined);
      const fk = ts ?? Math.floor(now() / 8); if ( fk !== aheadTs ) { aheadTs = fk; aheadUsed = 0; aheadN = 0; }
      if ( n >= 0 && aheadUsed < AHEAD_STEP && aheadN < AHEAD_N ) { const p0 = now(); paintFor(h, n, AHEAD_STEP - aheadUsed); aheadUsed += now() - p0; aheadN++; }
    } else {
      const i = nextDrawing(h, Math.max(0, el));
      if ( i < 0 ) { finish(h, h.cutAt != null ? "replaced" : "done"); return; }
      /* IMPACT5 (item 2): a key drawing (a flash, a hit-stop) shown in a frame that then ran long (a stall: the browser may have put the
         picture up late or not at all) stays for one more display frame before the next one replaces it; only after such a stall */
      const cur = h.plan.frames[h.idx];
      /* ENG24: not on a seat already running late (every frame of a loaded machine is long: holding each key drawing doubled its lag) */
      if ( i !== h.idx && cur && gap > LONG_MS && !((h.lag ?? 0) > CATCH_MS) && h.heldOnce !== h.idx && h.shownT != null && t - h.shownT <= gap + 2 && (isFlash(cur) || cur.stop) ) { h.heldOnce = h.idx; stats.held = (stats.held ?? 0) + 1; }
      else if ( i !== h.idx ) show(h, i);
      let a = 0; for ( let k = 0; k < i; k++ ) a += h.plan.frames[k].ticks * TICK;
      const p = punchAt(h.plan, i, Math.floor((el - a) / TICK));
      if ( h.gl ) { try { glFrame(h, i, el - a); } catch ( err ) { console.warn("LETR | impact drawing failed", err); } }
      if ( !glShown(h, h.plan.frames[i]) && (p || h.punched) ) setPunch(h, p);
      followFigs(h);
      if ( h.spec.keep ) applyKeep(h);
      if ( h.plan.frames[i + 1] && h.plan.frames[i + 1].cv === undefined ) paint(h, i + 1);
      /* IMPACT5: and one more ahead while this frame has time (a drawing painted in the frame it is due in makes that frame long);
         LEADSTEP: a step of it, inside what is left of AHEAD_MS */
      if ( now() - t < AHEAD_MS && h.plan.frames[i + 2] && h.plan.frames[i + 2].cv === undefined ) paintFor(h, i + 2, Math.max(0.5, AHEAD_MS - (now() - t)));
    }
    h.raf = requestAnimationFrame((x) => loop(h, x));
  }
  /* KEEPBOX: a stronger blow cuts an earlier one at the stronger one's start (shared time); the flash instants the cut one will now never
     show give their place in the log back (only those still ahead on this page: what may already have shown stays counted) */
  function cutAt(w, at, t) {
    w.a1 = Math.max(w.a0, Math.min(w.a1, at));
    const log = flashLog(), gone = w.at.filter((x) => x >= w.a1 && x > t);
    for ( const x of gone ) { const i = log.indexOf(x); if ( i >= 0 ) log.splice(i, 1); }
    w.at = w.at.filter((x) => !gone.includes(x));
    const h = w.h;
    if ( h?.alive ) h.cutAt = w.a1;   // the frame loop ends it (nextDrawing), after the drawings it keeps
  }
  const ended = (plan, why, extra = {}) => ({ id: `imp${++seq}`, plan, mode: plan?.mode ?? "off", alive: false, off: why === "off", isReady: false,
    ready: Promise.resolve(false), finished: Promise.resolve(why), stop() {}, ...extra });

  const figJobs = (figs) => (figs ?? []).filter((g) => g?.sil).map((g) => { const j = () => runSteps(figureG(g.sil)); j.g = () => figureG(g.sil); return j; });
  function play(spec0 = {}, over = {}) {
    const armed = spec0?._armed ? spec0 : null;
    const spec = armed ? { ...armed.spec, ...over } : { ...(spec0 && typeof spec0 === "object" ? spec0 : {}) };
    const P = prefs();
    if ( modeFor(P, { osReduced: osReduced(), callerReduced: spec.reduced, callerGentle: spec.gentle }) === "off" ) return ended(null, "off");
    const t = now();
    const plan = planImpact(spec);
    plan.tableMs = plan.ms;
    /* FIN-ENGINE: blowAt = the instant of the blow itself (e.g. L.contactAt of the word it belongs to): the impact starts its lead-in earlier */
    let startAt = Number.isFinite(spec.startAt) ? spec.startAt : Number.isFinite(spec.blowAt) ? spec.blowAt - plan.peakMs : null;
    if ( startAt != null && startAt > t + 60000 ) { console.warn("LETR | impact startAt is far in the future: it must be this page's performance.now(); ignored"); startAt = null; }
    /* KEEPBOX (ADVX 6): every seat must decide alike from the same calls. One impact at a time is decided on the impacts' TIME WINDOWS on
       the shared clock (`wins`: every call that was planned, also one this seat shows late or cannot see), never on what happens to be
       alive on this page: before, a seat that got a call a little later (or dropped a frame) found the earlier blow already over and
       showed both, while the other seat refused one. A stronger blow cuts the earlier one AT ITS OWN START (time), not at its arrival. */
    /* 1.9.46: a show over the map (`above`) owns the screen while it hits: no blow of the map under it takes its drawings away */
    const rank = plan.magnitude + (spec.above === true ? 100 : 0);
    let a0 = startAt ?? t; const a1 = a0 + plan.ms;
    for ( let i = wins.length - 1; i >= 0; i-- ) if ( wins[i].a1 < t - 5000 ) wins.splice(i, 1);
    const clashOf = () => wins.filter((w) => w.a1 > w.a0 && a0 < w.a1 && w.a0 < a1);
    let clash = clashOf();
    if ( clash.length && !clash.every((w) => rank > w.mag) ) {
      const cut = startAt != null ? trimWind(plan, Math.max(...clash.map((w) => w.a1)) - a0) : 0;   // ANIME: shared times only, so every seat cuts alike
      if ( cut ) { startAt += cut; a0 = startAt; clash = clashOf(); }
      if ( clash.length && !clash.every((w) => rank > w.mag) ) return ended(plan, "busy");
    }
    for ( const w of clash ) cutAt(w, a0, t);
    /* the guard runs for every planned call, shown here or not (late, hidden): a seat that cannot see one blow of a series thins the
       next blows exactly like the seat that sees it (the photosensitivity budget is spent the same on both; never less than shown) */
    safety(plan, P, { osReduced: osReduced(), callerReduced: spec.reduced, callerGentle: spec.gentle, flashLog: flashLog(), now: t, t0: a0 });
    if ( !plan.frames.length ) return ended(plan, "off");
    const win = { a0, a1, mag: rank, at: plan.guard?.at ?? [], h: null };
    wins.push(win);
    if ( startAt != null && t > startAt + plan.ms ) return ended(plan, "late");
    const sub = armed && !over.subject ? armed.sub : subjectOf(spec);
    if ( sub.hidden ) return ended(plan, "hidden");
    let done, rdy;
    const h = { id: `imp${++seq}`, spec, plan, mode: plan.mode, alive: true, isReady: false, idx: -1, t0: startAt, shared: startAt != null, paintMs: 0, frameMax: 0, win,
      ready: new Promise((r) => (rdy = r)), finished: new Promise((r) => (done = r)), stop: () => finish(h, "stopped") };
    h._done = done; h._ready = rdy; win.h = h;
    /* ANIME: the graphics card's drawings when this seat has them ready, else their 2D twins on the same ticks (and the card is asked) */
    const card = plan.mode === "full" && isAnime(plan) && !armed?.twin && ani.ready();   // (a play of a prepare made in twins keeps them)
    if ( !card && isAnime(plan) ) { twinPlan(plan); if ( plan.mode === "full" ) ani.boot(); }
    h.env = envOf(spec, plan, sub);
    if ( card ) h.gl = ani.session(h, trackOf, () => keepList(spec).filter(isWord).map((a) => boxOf(a, spec)).filter(Boolean), pointOf(spec));   // (a blast's point follows the map: a view that moves during it)
    /* IMPACT5 (item 2): the figures' art is worked out NOW, at the call (usually ahead of the blow), never in a frame of the impact */
    /* ENG24 (CALLER5-E3/E4): only the figures' base at the call; every other art the drawings need is a job worked off one per task
       between frames (never in a frame of the impact), then the drawings are painted ahead the same way */
    /* IMPWARM (1.9.39): the base is usually made already (the idle warm-up, I.warm, warmFor, a series' earlier blow: then this costs
       nothing); a base not made yet (a token that came on the scene a moment ago, a picture element) is worked out here only for
       CALL_STEP ms, the rest becomes the first job (in steps between frames, like every art job) and the art jobs are listed when it is
       done. A drawing due before that works out what it needs itself, as before: the same pictures either way */
    if ( h.gl ) { h.warmMs = 0; h.jobs = figJobs(h.env.figs); }
    else try {
      const it = warmBaseG(h.env), t1 = now(), until = t1 + CALL_STEP;
      let base = false;
      for ( ;; ) { const r = it.next(); if ( r.done ) { base = true; break; } if ( now() >= until ) break; }
      h.warmMs = now() - t1;
      if ( base ) h.jobs = artJobs(h.env, plan);
      else {
        const j = () => runSteps(it); j.g = () => it;
        const list = () => { const js = artJobs(h.env, plan); h.jobs.splice(1, 0, ...js); h.jobN += js.length; };
        h.jobs = [j, list];
      }
    } catch { h.warmMs = 0; h.jobs = []; }
    h.jobN = h.jobs.length;
    h.trace = [];
    /* drawings painted by prepare() are kept when the view and the frame type are still the same */
    if ( armed?.env && armed.env.W === h.env.W && armed.env.H === h.env.H && !!armed.env.gpu === !!h.env.gpu && Math.hypot(armed.env.cx - h.env.cx, armed.env.cy - h.env.cy) < 2 && armed.plan.mode === plan.mode ) {
      h.env._tints = armed.env._tints;
      /* the figures keep the tokens' places at prepare time (they follow from there) */
      h.env.figs = armed.env.figs;
      plan.frames.forEach((f, i) => { const g = armed.plan.frames[i]; if ( g?.cv && g.type === f.type && g.seed === f.seed && g.fig === f.fig ) { f.cv = g.cv; f.clip = g.clip; f.clipPts = g.clipPts; f.figEls = g.figEls; g.cv = null; g.figEls = null; } });
    }
    if ( armed ) { armed.stepping = false; for ( const g of armed.plan.frames ) { if ( g.cv ) { g.cv.width = 0; g.cv.height = 0; g.cv = null; } dropFigs(g); dropPaint(g); } }
    h.wrap = document.createElement("div");
    Object.assign(h.wrap.style, { position: "absolute", inset: "0" });
    h.back = document.createElement("div");
    Object.assign(h.back.style, { position: "absolute", inset: "0", display: "none" });
    h.wrap.appendChild(h.back);
    (spec.parent instanceof HTMLElement ? spec.parent : rootFor(h.gl ? "scene" : spec.over, spec.z)).appendChild(h.wrap);   // ANIME: the bent picture of the board lies over the board only, never over the windows
    lives.add(h); stats.played++;
    /* the watchdog: whatever happens to the frame loop (a hidden tab, an error), the impact is gone and the scene is free again */
    /* ENG24: a seat that runs late (LAG_MS) and whose frame loop is alive gets up to 2 x LAG_MS more, once */
    const dog = () => { if ( !h.dogX && h.lag > 0 && h.lastT != null && now() - h.lastT < 250 ) { h.dogX = true; h.dog = setTimeout(dog, 2 * LAG_MS); } else finish(h, "done"); };
    h.dog = setTimeout(dog, Math.max(0, (startAt ?? t) - t) + plan.ms + 300);
    h.raf = requestAnimationFrame((x) => loop(h, x));
    feed(h);
    return h;
  }
  /* ENG24: between frames, one piece of work per task: the art jobs first, then the next drawings painted ahead (at most FEED_N ahead of the
     one on screen: each is a full-view canvas). A drawing still unpainted when it is due is painted in its frame, as before */
  const FEED_N = 5, FEED_SOON = 250, FEED_EARLY = 1500, FEED_GAP = 8;
  /* LEADSTEP: a feed task does at most FEED_STEP ms of work (an art job or a drawing in steps), and while the page has an idle period it
     works inside it (its deadline: the next frame); the next step comes FEED_GAP later as before */
  const FEED_STEP = 2.5;
  /* IMPWARM: the longest a play works on its figures' base in the call (play) */
  const CALL_STEP = 4;
  let feedT = -Infinity;
  const idleOk = typeof globalThis.requestIdleCallback === "function" && !globalThis.__letrRealST;
  /* run fn with the step's length in ms: in the page's next idle period (at most FEED_STEP, at least 0.8 ms), or as a plain task */
  const stepSlot = (fn) => { if ( !idleOk ) { task(() => fn(FEED_STEP)); return; } requestIdleCallback((dl) => fn(dl.didTimeout ? 1 : Math.max(0.8, Math.min(FEED_STEP, dl.timeRemaining() - 0.5))), { timeout: 60 }); };
  /* one job: a plain function runs whole; a job with .g (LEADSTEP) runs as a generator, one step of at most ms -> true when done */
  function runJob(h, job, ms) {
    if ( !job.g ) { job(); return true; }
    job._it ??= job.g();
    const until = now() + ms;
    for ( ;; ) { const r = job._it.next(); if ( r.done ) return true; if ( now() >= until ) return false; }
  }
  const task = (() => {
    const MC = globalThis.MessageChannel;
    if ( typeof MC !== "function" || globalThis.__letrRealST ) return (fn) => setTimeout(fn, 0);
    const ch = new MC(), q = [];
    ch.port1.onmessage = () => { const fn = q.shift(); if ( fn ) fn(); };
    return (fn) => { q.push(fn); ch.port2.postMessage(0); };
  })();
  function feed(h, ms = FEED_STEP) {
    if ( !h.alive ) return;
    const job = h.jobs?.[0];
    if ( job ) { const t0 = now(); let done = true; try { done = runJob(h, job, ms); } catch {} if ( done ) h.jobs.shift(); h.jobMs = (h.jobMs ?? 0) + now() - t0; if ( done ) task(() => feed(h)); else stepSlot((m) => feed(h, m)); return; }
    /* drawings are painted ahead only for an impact that plays or starts within FEED_SOON (a series called at once waits in the frame
       loop's shared budget, FIN-ENGINE), and one painting per FEED_GAP ms over every impact (a task between frames delays the next frame) */
    const t = now(), fr = h.plan.frames, top = Math.min(fr.length, Math.max(0, h.idx) + 1 + FEED_N);
    /* (live 1.9.24, a loaded seat: waiting for FEED_SOON left the drawings to the impact's own frames; the impact that starts NEXT, within
       FEED_EARLY, is painted ahead from the call on) */
    const next = h.t0 == null || t >= h.t0 - FEED_SOON || (h.t0 - t < FEED_EARLY && [...lives].every((x) => x === h || !x.alive || (x.t0 ?? -Infinity) > h.t0));
    if ( !next ) { setTimeout(() => feed(h), Math.min(200, Math.max(1, h.t0 - FEED_SOON - t + 1))); return; }
    if ( t - feedT < FEED_GAP ) { setTimeout(() => feed(h), FEED_GAP); return; }
    for ( let j = Math.max(0, h.idx + 1); j < top; j++ ) if ( fr[j].cv === undefined ) {
      /* LEADSTEP: the first step (the painters' calls written down) runs in a task; every later step in the page's idle period */
      feedT = now(); paintFor(h, j, ms); feedT = now();
      stepSlot((m) => feed(h, m)); return;
    }
    if ( top < fr.length ) setTimeout(() => feed(h), TICK);   // the window moves with the drawing on screen
  }
  /* paint an impact ahead of the blow (the subject's silhouette and every drawing, for the view as it is now); play it with
     prepared.play({ startAt }) or I.play(prepared, { startAt }) */
  /* LEADSTEP: prepare(spec, { steps: true }) paints nothing at the call; a.step(ms) paints on, one step of at most ~ms (the drawings in
     order), -> true while there is more; a.done; a.cancel() drops what is half painted. Played before it is done, the play takes the
     drawings already painted and paints the rest itself (the same pixels) */
  function prepare(spec0 = {}, o = {}) {
    const spec = { ...(spec0 && typeof spec0 === "object" ? spec0 : {}) };
    const P = prefs(), plan = planImpact(spec), sub = subjectOf(spec);
    plan.tableMs = plan.ms;
    safety(plan, P, { osReduced: osReduced(), callerReduced: spec.reduced, callerGentle: spec.gentle, flashLog: flashLog(), now: now(), t0: now(), preview: true });
    const a = { _armed: true, spec, plan, sub, env: null, play: (o2 = {}) => play(a, o2), done: true, step: () => false, cancel() {} };
    /* ANIME: with the card ready there is nothing to paint ahead here (the play lays its own ink a frame at a time); without it the 2D twins */
    if ( isAnime(plan) && !(plan.mode === "full" && ani.ready()) ) { twinPlan(plan); a.twin = true; }
    if ( !sub.hidden && plan.frames.length && !isAnime(plan) ) {
      a.env = envOf(spec, plan, sub); const h = { plan, env: a.env, wrap: null, paintMs: 0 };
      if ( !o?.steps ) { for ( let i = 0; i < plan.frames.length; i++ ) paint(h, i); a.paintMs = h.paintMs; }
      else {
        a.done = false; a.stepping = true; a.paintMs = 0;
        a.step = (ms = FEED_STEP) => {
          if ( a.done || !a.stepping ) return false;
          const until = now() + ms;
          for ( let i = plan.frames.findIndex((f) => f.cv === undefined); i >= 0 && i < plan.frames.length; i++ ) {
            if ( plan.frames[i].cv !== undefined ) continue;
            if ( !paintFor(h, i, Math.max(0.3, until - now())) || now() >= until ) break;
          }
          a.paintMs = h.paintMs;
          a.done = plan.frames.every((f) => f.cv !== undefined);
          return !a.done;
        };
        a.cancel = () => { a.stepping = false; a.done = true; for ( const f of plan.frames ) dropPaint(f); };
      }
    }
    return a;
  }
  /* the plan this client would show (no flash budget used) */
  function planFor(spec = {}) {
    const plan = planImpact(spec);
    plan.tableMs = plan.ms;   // ENG24 (CALLER5-E1): the table's length (the full plan, before this seat's safety): a still seat waits as long
    return safety(plan, prefs(), { osReduced: osReduced(), callerReduced: spec.reduced, callerGentle: spec.gentle, flashLog: flashLog(), now: now(), t0: now(), preview: true });
  }
  /* one frame type held to look at (gallery, design): at most LIMITS.galleryTicks */
  const show1 = (type, spec = {}) => play({ ...spec, frames: [{ type, ticks: Math.min(LIMITS.galleryTicks, spec.ticks ?? 12), punch: 0 }], demo: true });
  /* IMPACT5: work out the art of tokens ahead (the struck token, the attacker, a crowd): I.warm(tokens) at once, or with no argument the
     tokens this seat sees on the scene, one per idle moment (done on canvasReady). Hidden tokens are never read. -> ms spent (at once) */
  const ctxOf = (c) => c.getContext("2d", { willReadFrequently: true }), mk = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const warmEnv = (figs) => ({ W: innerWidth, H: innerHeight, tone: TONES.hero, rimTone: "a", redOk: false, figs, makeCanvas: mk, ctx2d: ctxOf });
  /* LEADSTEP: a generator as a stepper: step(ms) runs it for at most ~ms (one step at least) -> true while there is more; done; cancel() */
  function stepper(g) {
    let done = false, ms = 0;
    return {
      step(budget = FEED_STEP) { if ( done ) return false; const t0 = now(), until = t0 + budget; try { for ( ;; ) { const r = g.next(); if ( r.done ) { done = true; break; } if ( now() >= until ) break; } } catch { done = true; } ms += now() - t0; return !done; },
      get done() { return done; }, get ms() { return ms; },
      cancel() { if ( !done ) { done = true; try { g.return(); } catch {} } }
    };
  }
  /* I.warm(list, { steps: true }): the same work as I.warm(list) in steps (a stepper: step(ms) -> more?, done, cancel()), for a caller
     that warms in its own idle moments and must give way at once to a show (nothing it leaves half done is kept or shown) */
  /* IMPWARM (1.9.39, stall audit 2026-12-03/04: at world load the idle warm-up held the page 50-290 ms at a time, the first impact after it
     paid what it had not reached): the warm-up ran ONE TOKEN WHOLE per idle callback (warmFigs: the picture read, cut-out, negative,
     inked, held twin, posterised: 30-120 ms on a real token picture, more on a loaded page), and only looked at the idle deadline before it
     started. Now every warm-up is one queue worked off in STEPS inside the page's idle periods (at most IDLE_STEP ms a step, 1 ms when the
     idle callback came by its timeout; the same generators as before, so the same pictures and the same caches): the tokens a caller names
     (I.warm(list)) go first, then the tokens this seat sees on the scene. I.warm(list) no longer works in the call: it queues (-> 0, the ms
     spent in the call); a play that comes before the queue reached its figures works their base out in steps itself (play). */
  const IDLE_STEP = 6;
  let idleQ = [], idleOn = false, idleIt = null;
  const idleCb = (fn) => (globalThis.requestIdleCallback ?? ((f) => setTimeout(f, 50)))(fn, { timeout: 2000 });
  function* idleWorkG() {
    while ( idleQ.length ) {
      const a = idleQ.shift();
      if ( !a || a.destroyed ) continue;
      const g = figOf(a, {}, "also");
      if ( g ) { yield* warmFigsG(warmEnv([g])); if ( ani.state !== "none" && ani.state !== "off" ) yield* figureG(g.sil); }
      yield;
    }
  }
  function idleStep(dl) {
    idleOn = false;
    const t0 = now(), until = t0 + (!dl || dl.didTimeout ? 1 : Math.max(0.8, Math.min(IDLE_STEP, (dl.timeRemaining?.() ?? IDLE_STEP) - 0.5)));
    let more = true;
    try { idleIt ??= idleWorkG(); for ( ;; ) { const r = idleIt.next(); if ( r.done ) { more = false; break; } if ( now() >= until ) break; } } catch { more = false; }
    if ( !more ) idleIt = null;
    const ms = now() - t0;
    stats.warmMs = (stats.warmMs ?? 0) + ms; if ( ms > (stats.warmStepMax ?? 0) ) stats.warmStepMax = ms;
    if ( idleIt || idleQ.length ) { idleOn = true; idleCb(idleStep); }
    else stats.warmed = (stats.warmed ?? 0) + 1;
  }
  const idleGo = () => { if ( !idleOn && (idleIt || idleQ.length) ) { idleOn = true; idleCb(idleStep); } };
  function warm(list, o = {}) {
    if ( list == null ) { warmIdle(); return o?.steps ? stepper((function* () {})()) : 0; }
    const arr = Array.isArray(list) ? list : [list];
    if ( o?.steps ) return stepper(warmFigsG(warmEnv(arr.map((a) => figOf(a, {}, "also")).filter(Boolean))));
    try { idleQ.unshift(...arr.filter((a) => a && !idleQ.includes(a))); idleGo(); } catch {}
    return 0;
  }
  function warmIdle() {
    let toks = [];
    try { toks = [...(globalThis.canvas?.tokens?.placeables ?? [])]; } catch {}
    for ( const t of toks ) if ( t && !idleQ.includes(t) ) idleQ.push(t);
    idleGo();
  }
  /* CRITFREEZE (live, two seats, a critical with two figures, asked ~200 ms before its start: the arts its drawings need, a held twin per
     figure and tone, are 3 jobs of ~31 ms, one task each, in the last frames before the blow: display frames of 50-67 ms as the word lands).
     I.warmFor(spec): a caller that knows the blow before it knows its instant (a roll whose dice still tumble) names it; the figures' bases
     and then the very arts I.play(spec) would queue as jobs are worked out one per idle moment of the page (the same plan, the same seeded
     walk: artJobs). Nothing is painted, shown or counted (no window, no flash budget); the arts are kept with the figures' pictures, so the
     play finds them made and queues nothing. What is not made by then is made by the play, as before: the picture is the same either way.
     -> the pieces of work queued (0: nothing to show on this seat) */
  let forQ = [], forOn = false;
  const forIdle = (fn) => (globalThis.requestIdleCallback ?? ((f) => setTimeout(f, 30)))(fn, { timeout: 250 });
  /* LEADSTEP: a piece that can run in steps (fn.g) runs inside the idle period it got (at most FEED_STEP ms a step, 1 ms when the idle
     callback came by its timeout) and goes on in the next one; stats.warmFor counts whole pieces, as before */
  function forStep(dl) {
    forOn = false;
    while ( forQ.length && !forQ[0].length ) forQ.shift();
    const fn = forQ[0]?.[0];
    if ( !fn ) return;
    const t0 = now();
    const ms0 = !dl || dl.didTimeout ? 1 : Math.max(0.8, Math.min(FEED_STEP, (dl.timeRemaining?.() ?? FEED_STEP) - 0.5));
    let done = true;
    try { done = runJob(null, fn, ms0); } catch { done = true; }
    if ( done ) forQ[0].shift();
    const ms = now() - t0;
    fn._ms = (fn._ms ?? 0) + ms;
    if ( ms > (stats.warmForStepMax ?? 0) ) stats.warmForStepMax = ms;
    if ( done ) { stats.warmFor = (stats.warmFor ?? 0) + 1; stats.warmForMs = (stats.warmForMs ?? 0) + fn._ms; if ( fn._ms > (stats.warmForMax ?? 0) ) stats.warmForMax = fn._ms; }
    if ( forQ.some((q) => q.length) ) { forOn = true; forIdle(forStep); }
  }
  function warmFor(spec0 = {}) {
    try {
      const spec = { ...(spec0 && typeof spec0 === "object" ? spec0 : {}) };
      if ( modeFor(prefs(), { osReduced: osReduced(), callerReduced: spec.reduced, callerGentle: spec.gentle }) === "off" ) return 0;
      const plan = planImpact(spec), sub = subjectOf(spec);
      if ( sub.hidden || !plan.frames.length ) return 0;
      if ( isAnime(plan) && !(plan.mode === "full" && ani.ready()) ) twinPlan(plan);
      const env = envOf(spec, plan, sub);
      const piece = (list) => { const j = () => warmBase(env, list); j.g = () => warmBaseG(env, list); return j; };
      const q = isAnime(plan) ? figJobs(env.figs) : (env.figs ?? []).filter((g) => g?.sil).map((g) => piece([g]));
      if ( !q.length ) q.push(piece([]));
      if ( !isAnime(plan) ) q.push(() => { for ( const job of artJobs(env, plan) ) q.push(job); });
      if ( forQ.length > 3 ) forQ.splice(0, forQ.length - 3);   // (a few blows named at once at most: the older ones are made by their play)
      forQ.push(q);
      if ( !forOn ) { forOn = true; forIdle(forStep); }
      return q.length;
    } catch { return 0; }
  }
  /* ENG24 (CALLER5-E4): the first impact of a session was cold (its frames ran about twice as long as later ones: the painters' code not yet
     compiled, the backdrop filters not yet built). Once per page, while the browser is idle: every frame type painted once on a tiny canvas,
     then every backdrop filter shown for one frame on a 1 px box. Nothing a user can see */
  let rehearsed = false;
  function rehearse() {
    if ( rehearsed || typeof document === "undefined" ) return;
    rehearsed = true;
    const idle = (fn) => (globalThis.requestIdleCallback ?? ((f) => setTimeout(f, 50)))(fn, { timeout: 3000 });
    const made = [], mk1 = (w, h) => { const c = mk(w, h); made.push(c); return c; };   // every canvas of the rehearsal, freed at its end
    const env = { W: 160, H: 90, cx: 80, cy: 45, R: 10, dir: 0.6, mag: 2, step: 3, kind: "hit", tone: TONES.hero, sil: null, redOk: false, figLayers: false, figs: [],
      rimTone: "a", local: null, chromaBack: true, makeCanvas: mk1, ctx2d: ctxOf };
    /* a throwaway 24 px figure, so the figures' code (cut-out, held twins, posterised, layers) runs once too */
    let figs = [];
    try { const src = mk1(24, 24), x = ctxOf(src); x.fillStyle = "#c84"; x.beginPath(); x.arc(12, 12, 9, 0, Math.PI * 2); x.fill(); x.fillStyle = "#38c"; x.fillRect(8, 6, 8, 6);
      figs = [{ role: "target", cx: 80, cy: 45, sil: { src, sx: 0, sy: 0, sw: 24, sh: 24, w: 20, h: 20, rot: 0 } }]; } catch {}
    const types = [...PAINTERS].map((type) => [type, null]).concat(["i", "p", "k", "n", "d", "h", "o"].map((fig) => ["fig", fig])), backs = Object.values(BACK).filter((v) => v && !v.startsWith("url("));
    const touch = () => {
      const v = backs.shift(); if ( !v || !document.body ) return;
      const d = document.createElement("div");
      Object.assign(d.style, { position: "fixed", left: "0", top: "0", width: "1px", height: "1px", pointerEvents: "none", backdropFilter: v, webkitBackdropFilter: v });
      document.body.appendChild(d);
      requestAnimationFrame(() => requestAnimationFrame(() => { d.remove(); idle(touch); }));
    };
    const step = (dl) => {
      while ( types.length && (!dl || dl.timeRemaining() > 8) ) {
        const [type, fig] = types.shift();
        try {
          const c = mk1(160, 90), x = ctxOf(c), f = { type, ticks: 1, seed: 7, punch: 0, ...(fig ? { fig, z: 1.25 } : {}) }, e = fig ? { ...env, sil: figs[0]?.sil ?? null, figs } : env;
          paintFrame(x, e, f); x.getImageData(0, 0, 1, 1); c.width = 0;
          if ( fig ) for ( const L0 of paintFigLayers({ ...e, figLayers: true }, f, 1) ) { L0.canvas.getContext("2d").getImageData(0, 0, 1, 1); L0.canvas.width = 0; }
        } catch {}
      }
      if ( types.length ) idle(step); else { for ( const c of made.splice(0) ) { c.width = 0; c.height = 0; } stats.rehearsed = true; idle(touch); }
    };
    idle(step);
  }
  /* STALLAUDIT (2026-12-03): canvasReady is a STOPPABLE hook (Foundry calls it with Hooks.call): a listener of another module that
     returns false ends it before ours, and live the warm-ups never ran on any seat (a module's parallax listener returned false on
     every scene) - the first impact of a session painted its first drawing cold (150-160 ms task). So the scene's warm-ups also start
     from canvasDraw (Hooks.callAll, never stopped) once the canvas is ready, unless canvasReady came first; the same work, once */
  let sceneN = 0, drawN = 0;
  /* ANIME: only a seat that shows full drawings asks its card for them (a calm seat never does) */
  const card = () => { if ( globalThis.document && modeFor(prefs(), { osReduced: osReduced() }) === "full" ) ani.boot(); };
  const onScene = () => { sceneN++; card(); warmIdle(); rehearse(); };
  try { globalThis.Hooks?.on?.("canvasReady", onScene); } catch {}
  try {
    globalThis.Hooks?.on?.("canvasDraw", () => {
      const n = sceneN, my = ++drawN;
      const wait = () => { if ( my !== drawN || sceneN !== n ) return; if ( globalThis.canvas?.ready ) onScene(); else setTimeout(wait, 250); };
      setTimeout(wait, 250);
    });
  } catch {}
  try { if ( globalThis.canvas?.ready && globalThis.Hooks ) { card(); rehearse(); } } catch {}   // an engine loaded after the scene was drawn
  function stopAll() { for ( const h of [...lives] ) finish(h, "stopped"); setStop(false); }
  /* ANIME: a token put on the scene after it opened (a reinforcement, a summon) has its figure ready too: worked out in the same idle queue
     a moment later, when its picture is loaded */
  try { globalThis.Hooks?.on?.("createToken", (doc) => setTimeout(() => { try { const t = doc?.object; if ( t && !t.destroyed && t.visible && modeFor(prefs(), { osReduced: osReduced() }) !== "off" ) { idleQ.push(t); idleGo(); } } catch {} }, 600)); } catch {}
  try { globalThis.Hooks?.on?.("canvasTearDown", stopAll); } catch {}

  const api = {
    play, prepare, plan: planFor, show: show1, stopAll, pick, mode, setMode, warm, warmFor,
    /* IMPACT5 (item 11.2): what THIS seat shows ("full" | "local" | "static" | "off": its own photosensitivity and motion settings applied);
       mode() stays the table's setting */
    seatMode: () => modeFor(prefs(), { osReduced: osReduced() }),
    kinds: KIND_IDS.map((id) => ({ id, pl: KINDS[id].pl, en: KINDS[id].en, tone: KINDS[id].tone })),
    frames: FRAME_IDS.map((id) => ({ id, pl: FRAMES[id].pl, en: FRAMES[id].en, full: FRAMES[id].full })),
    tones: Object.keys(TONES), limits: LIMITS, steps: STEP_AT, series: { step: SERIES_STEP, max: SERIES_MAX }, stats,
    /* ENGVIEW (1.9.18): the engine's own strength ladders, for a caller that picks its own drawings by strength (no hand copy of the
       bounds): stepOf(m) 0..5 (bounds `steps`), tierOf(m) the four tiers of the first build 0..3 (bounds `tiers`: 0.35 / 0.85 / 1.35),
       seriesBoost(n) what place n of a series adds to the strength */
    stepOf, tierOf, tiers: TIER_AT, seriesBoost,
    /* ANIME: "ready" = this seat's card draws the critical; else the 2D twins are shown (none | booting | compiling | lost | off) */
    get card() { return ani.state; },
    /* 1.9.46: what a caller above the map may ask for (an older engine has no `can`): above = spec.above, detail = the finest spec.detail */
    can: Object.freeze({ above: true, detail: SIDE_MAX }),
    get busy() { return [...lives].some((x) => x.alive); },
    /* the chromatic split needs a backdrop filter that takes an SVG filter: false turns the scene's split off (the ink still splits) */
    set chroma(v) { chromaOk = v; }, get chroma() { return chromaOk; },
    async gallery(o = {}) { const g = await import("./gallery.mjs"); return g.gallery(api, o); }
  };
  return api;
}

/* the engine's hook (index.mjs): L.impact */
export function attachImpact(L, tools = null) {
  if ( !L || L.impact ) return L?.impact ?? null;
  const I = createImpact(L, tools);
  Object.defineProperty(L, "impact", { value: I, enumerable: true, configurable: true });
  return I;
}
