/* LETR impact frames: the ink of each frame type, painted on a 2D context (one picture per drawing, painted ahead of time).
   env = { W, H (px), cx, cy (the subject's centre), hx, hy (where the blow lands), R (the subject's radius, px), dir (radians | null),
           mag (0..2), step (0..5, plan.mjs stepOf), kind, tone: { a, b }, sil: { src, sx, sy, sw, sh, w, h, rot } | null,
           local: null | { r }, panel: { r } (a local change of the scene), redOk, makeCanvas, ctx2d }
   Rule of the look: flat colour, hard shapes, and every ink shape carries a keyline of the opposite value, so it reads on any map
   (a dark busy scene as much as a pale one). */
import { INK, PAPER, FRAMES, LIMITS, isRed, safeColor, SAFE_RED, FIG_BRIGHT, FIG_TWIN, isFlash } from "./plan.mjs";
import { rng } from "../rng.mjs";
import { PINK, oklchOf } from "../design.mjs";
import * as G from "./shapes.mjs";

const TAU = Math.PI * 2;
/* ---------- LEADSTEP (1.9.30): the work done ahead, in small steps ----------
   The pixel work on a token's picture (cut-out, inked, negative, held twins, posterised) and the painting of a drawing ahead used to run
   as one piece each: 5-50 ms on a real cut-out portrait, a long frame wherever it landed (the talking-heads intro lead: a drawing painted
   ahead 930 ms before the show cost 7.5-12.6 ms in one frame; a warm-up piece running when a show was asked for cost 42-50 ms). The heavy
   functions are now GENERATORS that yield every STEP_PX pixels (and between their parts); the plain functions run them to the end
   (runSteps), so a stepped run and a plain run do the same arithmetic in the same order: the same pixels. Medians and quantiles are taken
   by an exact bucket selection (kthG) instead of a full sort: the same element, in steps. */
export const STEP_PX = 4096;
const STEP_MASK = STEP_PX - 1;
export function runSteps(g) { for ( ;; ) { const r = g.next(); if ( r.done ) return r.value; } }
/* the values at ranks `ks` (0-based, ascending) of v[0..n): exactly what a numeric sort would put there. Buckets of 1/64 over the
   luminance range 0..256 (a count per bucket, then only the bucket holding the rank is sorted) */
const KTH_NB = 16384, KTH_K = 64;
const kbk = (x) => (x > 0 ? Math.min(KTH_NB, Math.floor(x * KTH_K)) : 0);
export function* kthG(v, n, ks) {
  if ( !(n > 0) ) return ks.map(() => undefined);
  const cnt = new Uint32Array(KTH_NB + 1);
  for ( let i = 0; i < n; i++ ) { cnt[kbk(v[i])]++; if ( !(i & STEP_MASK) ) yield; }
  const out = [];
  for ( const k of ks ) {
    let acc = 0, b = 0;
    for ( ; b < KTH_NB; b++ ) { if ( acc + cnt[b] > k ) break; acc += cnt[b]; }
    const sub = new Float64Array(cnt[b]);
    let m = 0;
    for ( let i = 0; i < n; i++ ) { if ( kbk(v[i]) === b ) sub[m++] = v[i]; if ( !(i & STEP_MASK) ) yield; }
    sub.sort();
    out.push(sub[k - acc]);
  }
  return out;
}
const path = (ctx, p) => { ctx.moveTo(p[0], p[1]); for ( let i = 2; i < p.length; i += 2 ) ctx.lineTo(p[i], p[i + 1]); ctx.closePath(); };
function fillPolys(ctx, polys, color, key = null, kw = 0) {
  ctx.beginPath(); for ( const p of polys ) path(ctx, p);
  if ( key && kw > 0 ) { ctx.lineJoin = "round"; ctx.lineWidth = kw * 2; ctx.strokeStyle = key; ctx.stroke(); }
  ctx.fillStyle = color; ctx.fill();
}
function shape(ctx, p, fill, stroke, lw) {
  ctx.beginPath(); path(ctx, p);
  if ( stroke ) { ctx.lineJoin = "miter"; ctx.miterLimit = 3; ctx.lineWidth = lw * 2; ctx.strokeStyle = stroke; ctx.stroke(); }
  if ( fill ) { ctx.fillStyle = fill; ctx.fill(); }
}
function discs(ctx, list, color, grow = 0, dx = 0, dy = 0) {
  ctx.beginPath();
  for ( const [x, y, r] of list ) { ctx.moveTo(x + dx + r + grow, y + dy); ctx.arc(x + dx, y + dy, r + grow, 0, TAU); }
  ctx.fillStyle = color; ctx.fill();
}
const unit = (e) => Math.min(e.W, e.H);
/* how hard the blow is drawn: grows with the strength inside every step too, so a series of blows builds */
const gain = (e) => 0.5 + 0.5 * e.mag;
const stepOfEnv = (e) => (Number.isFinite(e.step) ? e.step : 3);
/* the star of a drawing that is not a full-field frame stays inside a disc of a sixth of the picture, however big the subject (a word, a
   wide blast); the weak steps draw it small, at the rim of the struck figure, so the figure stays in sight */
/* FIN-ENGINE (FXIT-E2, ADVI 16): the floors that keep a drawing legible scale with the SUBJECT's size on screen: a token of 20 px at a far
   zoom gets a star of a few token widths (at least LEGIBLE of the view's short side), not one sized for the viewport that covers its
   neighbours; at an ordinary zoom (a token of ~100 px) the view's floor holds as before. No subject (R 0): the view's floor. */
const LEGIBLE = 0.03;
export const floorOf = (e, k, near) => (e.R > 0 ? Math.min(unit(e) * k, Math.max(e.R * near, unit(e) * LEGIBLE)) : unit(e) * k);
/* the star's radius as 1.9.26 had it: the FLASH frames (a full field: shadow, window) keep it for the star the whole screen turns into */
export const flashR = (e) => {
  const st = stepOfEnv(e), cap = Math.sqrt(0.16 * e.W * e.H / Math.PI);
  if ( e.sil && st <= 1 ) return Math.min(Math.max(e.R * 0.5, floorOf(e, 0.04, 1.5)) * gain(e), cap);
  if ( e.sil && st === 2 ) return Math.min(Math.max(e.R * 0.85, floorOf(e, 0.07, 2.5)) * gain(e), cap);
  return Math.min(Math.max(e.R * 1.6, floorOf(e, 0.13, 4)) * gain(e), cap);
};
/* ---------- SAKUGATOKEN (1.9.27): the stickers stay on the token and its close surroundings ----------
   The owner, on the impact frames at full strength: «robi efekty tokenowe na cały ekran a powinno być tylko na tokenie. na cały ekran błysk i
   efekty ale nie naklejki», «na żetonie i bliskich okolicach», «naklejki spoko ale ze smakiem». Before, the ink pasted on for a struck token was
   sized from the VIEW (floors of 13-50 % of the short side, rings and halftone out to 3.2 x the star): a 60 px token got a 400 px halftone
   ring and cracks across a third of the screen. Now, when the subject is a token, every such piece is fitted inside nearR(e) from the token's
   centre (its own reach factor: how far past its radius its longest spike, drop or tick can go), placed where it was; the flash frames and
   the screen-wide effects are untouched. nearR = Infinity for a subject that is no token: nothing changes there */
export const nearR = (e) => (e.sil && e.R > 0 ? Math.max(e.R * LIMITS.nearK, unit(e) * LIMITS.nearMin) : Infinity);
/* a sticker of radius r centred at (x, y) whose ink reaches `reach` x r: the largest r (<= the wanted one) that keeps it inside nearR */
export const nearFit = (e, r, reach = 1, x = e.cx, y = e.cy) => {
  const n = nearR(e);
  if ( !Number.isFinite(n) ) return r;
  const room = Math.max(n - Math.hypot(x - e.cx, y - e.cy), n * 0.45);
  return Math.min(r, room / Math.max(1, reach));
};
/* the star of the drawings that are not a full field: 1.9.26's, held to the token's surroundings (the core size every sticker is built on) */
export const burstR = (e) => Math.min(flashR(e), nearR(e) * 0.6);
/* how far a star of radius 1 reaches: jitter, a long spike (x 1.45), the stretch along the blow */
const starReach = (e, o) => (1 + (o.jitter ?? 0.24)) * ((o.long ?? 3) > 0 ? 1.45 : 1) * (e.dir != null ? (o.stretch ?? 1.25) : 1);
/* ---------- SAKUGASTAR (1.9.28): the flash frames' star belongs to the token ----------
   The owner on 1.9.27's film: «gwiazda za duża» (the star is too big). 1.9.27 kept the black frame's star (shadow) and the star window
   (window) at the VIEW's size, counted as part of the flash: a red-and-yellow star over most of the screen round a token of a few percent of
   it. Now, when the subject is a token, the star is the token's collar: fitted by its whole reach inside nearR (the same surroundings every
   sticker keeps), two tones (the outer star and its core) so it reads round the figure; the black field stays the screen's flash and the
   focus lines (both tones) start just past the star's tips and run off the screen, so the frame stays a burst over the whole picture.
   No spike runs long (long 0): the reach is short, so the star itself can be as big as the surroundings allow. A subject that is no token
   keeps 1.9.27's star. Same plans, flash classes, guard, timings. */
export const FLASH_STAR = { spikes: 16, inner: 0.62, jitter: 0.2, stretch: 1.2, long: 0, coreK: 0.74 };
export const flashStar = (e) => {
  if ( !Number.isFinite(nearR(e)) ) return null;
  const reach = starReach(e, FLASH_STAR), r = nearFit(e, Math.max(flashR(e) * 2.1, e.R * 1.6), reach, e.cx, e.cy);
  return { r, reach, lineIn: r * reach * 1.04 };
};
export const WINDOW_STAR = { jitter: 0.25, stretch: 1.3, long: 0 };
export const windowStar = (e) => {
  const want = Math.max(flashR(e) * 2.3, unit(e) * 0.3);
  if ( !Number.isFinite(nearR(e)) ) return { r: want, jitter: 0.25, long: 4, near: false };
  const reach = starReach(e, WINDOW_STAR), r = nearFit(e, want, reach, e.cx, e.cy);
  return { r, jitter: WINDOW_STAR.jitter, long: 0, near: true, reach, lineIn: r * reach + unit(e) * 0.016 };
};

/* ---------- the struck figure ----------
   The token's picture is read once (our own small software canvas: no read-back of the WebGL board) and turned into:
   - a MASK: the figure's own outline. A picture with a transparent background gives it directly; a ROUND (or square) portrait,
     whose alpha is only a disc, has its background removed by the colour of the ring just inside its rim (flood fill from there),
     so the head and shoulders stand out instead of an inked disc;
   - an ART: the picture inked, hard black and white with ink edges ("bw"), or its negative ("neg").
   Pure helpers (figureMask, inkPixels) work on RGBA arrays; node checks run them on synthetic portraits. */
const lumOf = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
export const figureMask = (d, w, h) => runSteps(figureMaskG(d, w, h));
export function* figureMaskG(d, w, h) {
  const n = w * h, mask = new Uint8Array(n);
  let opaque = 0;
  for ( let i = 0; i < n; i++ ) { if ( d[i * 4 + 3] > 40 ) { mask[i] = 1; opaque++; } if ( !(i & STEP_MASK) ) yield; }
  if ( !opaque ) return { mask, round: false, kind: "empty" };
  const R = Math.min(w, h) / 2, cx = w / 2, cy = h / 2;
  const at = (x, y) => d[(Math.round(y) * w + Math.round(x)) * 4 + 3] > 40;
  /* the shape of the alpha: a disc (round portrait), the whole square (square portrait) or a figure of its own */
  let ring = 0, ringN = 0, corner = 0;
  for ( let k = 0; k < 64; k++ ) {
    const a = (k / 64) * TAU;
    ringN++; if ( at(cx + Math.cos(a) * R * 0.9, cy + Math.sin(a) * R * 0.9) ) ring++;
  }
  for ( const [x, y] of [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]] ) if ( at(x, y) ) corner++;
  const fill = opaque / n;
  const disc = ring / ringN > 0.9 && corner === 0 && fill > Math.PI / 4 * 0.85;
  const square = corner === 4 && fill > 0.92;
  if ( !disc && !square ) return { mask, round: false, kind: "alpha" };
  /* the background: the colours on a ring just inside the rim (upper two thirds: shoulders usually fill the bottom) */
  const rimR = disc ? R * 0.84 : R * 0.96, samples = [];
  for ( let k = 0; k < 96; k++ ) {
    const a = Math.PI * (0.9 + (k / 96) * 1.2) + Math.PI * 0.0;   // from lower left over the top to lower right
    const x = Math.round(cx + Math.cos(a) * rimR), y = Math.round(cy + Math.sin(a) * rimR);
    if ( x < 0 || y < 0 || x >= w || y >= h ) continue;
    const i = (y * w + x) * 4; samples.push([d[i], d[i + 1], d[i + 2], y * w + x]);
  }
  const tol = 58, close = (i, c) => Math.abs(d[i * 4] - c[0]) + Math.abs(d[i * 4 + 1] - c[1]) + Math.abs(d[i * 4 + 2] - c[2]) < tol * 1.6;
  /* flood fill from the rim samples through pixels near ANY rim colour that reached them (gradients follow) */
  const bg = new Uint8Array(n), q = [];
  for ( const s of samples ) if ( mask[s[3]] && !bg[s[3]] ) { bg[s[3]] = 1; q.push(s[3]); }
  /* the rim itself and everything outside it is background too */
  const rimCut = disc ? R * 0.9 : R * 2;
  for ( let y = 0; y < h; y++ ) { for ( let x = 0; x < w; x++ ) { const i = y * w + x; if ( mask[i] && Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > rimCut ) bg[i] = 1; } if ( (y & 15) === 15 ) yield; }
  let pops = 0;
  while ( q.length ) {
    if ( !(++pops & STEP_MASK) ) yield;
    const i = q.pop(), x = i % w, y = (i - x) / w, ref = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
    for ( const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1] ) {
      if ( j < 0 || bg[j] || !mask[j] ) continue;
      if ( close(j, ref) ) { bg[j] = 1; q.push(j); }
    }
  }
  let fig = 0, inner = 0;
  const out = new Uint8Array(n);
  for ( let i = 0; i < n; i++ ) {
    if ( !(i & STEP_MASK) ) yield;
    if ( mask[i] && !bg[i] ) { out[i] = 1; fig++; }
    else if ( mask[i] && bg[i] ) { const x = i % w, y = (i - x) / w; if ( Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= rimCut ) inner++; }
  }
  const share = fig / opaque;
  /* a background that could not be told from the figure (a busy painting: the fill did not spread inside the rim): keep the disc,
     the inked art still shows the picture */
  if ( share < 0.1 || share > 0.88 || inner / opaque < 0.12 ) return { mask, round: true, kind: disc ? "disc" : "square", cut: false, share };
  return { mask: out, round: true, kind: disc ? "disc" : "square", cut: true, share };
}
/* the picture inked: ink where it is dark or where an edge runs, paper elsewhere; `neg` swaps them. -> RGBA array */
export const inkPixels = (d, w, h, mask, neg = false) => runSteps(inkPixelsG(d, w, h, mask, neg));
export function* inkPixelsG(d, w, h, mask, neg = false) {
  const n = w * h, L = new Float32Array(n), out = new Uint8ClampedArray(n * 4);
  const vals = new Float32Array(n);
  let nv = 0;
  for ( let i = 0; i < n; i++ ) { L[i] = lumOf(d, i * 4); if ( mask[i] ) vals[nv++] = L[i]; if ( !(i & STEP_MASK) ) yield; }
  const med = nv ? (yield* kthG(vals, nv, [nv >> 1]))[0] : 128;
  const dark = Math.min(med * 0.78, 150);
  const ink = [0x0b, 0x0b, 0x10], paper = [0xff, 0xfd, 0xf2];
  for ( let y = 0; y < h; y++ ) for ( let x = 0; x < w; x++ ) {
    const i = y * w + x;
    if ( !(i & STEP_MASK) ) yield;
    if ( !mask[i] ) continue;
    let g = 0;
    if ( x > 0 && y > 0 && x < w - 1 && y < h - 1 ) {
      const gx = L[i + 1 - w] + 2 * L[i + 1] + L[i + 1 + w] - L[i - 1 - w] - 2 * L[i - 1] - L[i - 1 + w];
      const gy = L[i + w - 1] + 2 * L[i + w] + L[i + w + 1] - L[i - w - 1] - 2 * L[i - w] - L[i - w + 1];
      g = Math.hypot(gx, gy);
    }
    /* the outline of the figure itself is inked too */
    const edge = (x > 0 && !mask[i - 1]) || (x < w - 1 && !mask[i + 1]) || (y > 0 && !mask[i - w]) || (y < h - 1 && !mask[i + w]);
    let isInk = L[i] < dark || g > 150 || edge;
    if ( neg ) isInk = !isInk;
    const c = isInk ? ink : paper;
    out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = 255;
  }
  return out;
}
const ctx2d = (e, c) => (e.ctx2d ? e.ctx2d(c) : c.getContext("2d"));
/* CRITFREEZE (live, two seats, a critical with two figures: of the 0.7 s its 19 drawings took to paint, 0.57 s was the raster of the 38 figure
   layers, 15 ms each, on the page's own thread: every drawing canvas was a read-back canvas (willReadFrequently: rastered in software), and a
   figure layer is some forty scaled copies of the art). A figure LAYER is only ever shown, never read: the env may hand it a plain 2D
   context (ctxLayer: the browser draws it with the graphics card where it can, 4 ms a layer live); the art canvases, whose pixels the
   treatments read, keep ctx2d. The same draws either way */
const ctxLayer = (e, c) => (e.ctxLayer ? e.ctxLayer(c) : ctx2d(e, c));
/* FIN-ENGINE: the figure of a token picture (cut-out, inked art, tints) is worked out once per picture and shared by every impact on it
   (before: once per impact; a series of five blows did the cut-out five times) */
const SHARED = new WeakMap();
const sharedOf = (s) => { if ( !s?.src || typeof s.src !== "object" ) return null; let m = SHARED.get(s.src); if ( !m ) { m = new Map(); SHARED.set(s.src, m); } return m; };
const skey = (s, k) => `${s.sx},${s.sy},${s.sw},${s.sh}|${k}`;
/* the figure of this env (cached): { w, h, mask (canvas, alpha = the figure), art: { bw, neg } (canvases) } or a fallback without pixels */
function figureOf(e) {
  const s = e.sil; if ( !s ) return null;
  if ( e._tints?.has("fig") ) return e._tints.get("fig");
  return runSteps(figureOfG(e));
}
/* LEADSTEP: figureOf in steps (the read-back, the cut-out, each inked picture); kept in the same caches when done (a figure another
   caller finished meanwhile is taken as it is) */
export function* figureOfG(e) {
  const s = e.sil; if ( !s ) return null;
  e._tints ??= new Map();
  if ( e._tints.has("fig") ) return e._tints.get("fig");
  const sh = sharedOf(s), sk = skey(s, "fig");
  const known = () => { if ( e._tints.has("fig") ) return e._tints.get("fig"); if ( sh?.has(sk) ) { const f0 = sh.get(sk); e._tints.set("fig", f0); return f0; } return null; };
  { const f0 = known(); if ( f0 ) return f0; }
  const k = Math.min(1, 256 / Math.max(s.sw, s.sh));
  const w = Math.max(2, Math.round(s.sw * k)), h = Math.max(2, Math.round(s.sh * k));
  let fig = { w, h, pixels: false }, img = null, c = null, m0 = null;
  /* IMPWARM (1.9.39): the token's picture as figPix read it (the same size, the same draw on the same kind of canvas: the same bytes) and its
     cut-out are taken as they are; read here only when figPix has not read it (a second read of a big token picture was the dearest single
     step of a warm-up, 20-40 ms, and the cut-out ran twice) */
  const P0 = e._figs?.get(s) ?? sh?.get(skey(s, "figpix"));
  if ( P0?.pixels && P0.w === w && P0.h === h && P0.fm ) { img = { data: P0.d }; m0 = P0.fm; }
  else {
    try {
      c = e.makeCanvas(w, h); const x = ctx2d(e, c);
      x.drawImage(s.src, s.sx, s.sy, s.sw, s.sh, 0, 0, w, h);
      img = typeof x.getImageData === "function" ? x.getImageData(0, 0, w, h) : null;
    } catch { img = null; c = null; }
  }
  yield;
  try {
    if ( img?.data?.length === w * h * 4 ) {
      const m = m0 ?? (yield* figureMaskG(img.data, w, h));
      const put = (rgba) => { const cv = e.makeCanvas(w, h), cx = ctx2d(e, cv), id = cx.createImageData(w, h); id.data.set(rgba); cx.putImageData(id, 0, 0); return cv; };
      const alpha = new Uint8ClampedArray(w * h * 4);
      for ( let i = 0; i < w * h; i++ ) { if ( m.mask[i] ) { alpha[i * 4] = alpha[i * 4 + 1] = alpha[i * 4 + 2] = 255; alpha[i * 4 + 3] = 255; } if ( !(i & STEP_MASK) ) yield; }
      const mask = put(alpha); yield;
      const bw = put(yield* inkPixelsG(img.data, w, h, m.mask, false)); yield;
      const neg = put(yield* inkPixelsG(img.data, w, h, m.mask, true));
      fig = { w, h, pixels: true, round: m.round, cut: !!m.cut, mask, art: { bw, neg } };
      if ( c ) { c.width = 0; c.height = 0; }
    } else if ( c ) fig.src = c;
  } catch { fig = { w, h, pixels: false }; }
  { const f0 = known(); if ( f0 ) return f0; }
  e._tints.set("fig", fig); sh?.set(sk, fig);
  return fig;
}
function tint(e, color) {
  const s = e.sil; if ( !s ) return null;
  e._tints ??= new Map();
  let c = e._tints.get(color);
  if ( c ) return c;
  const sh = sharedOf(s), sk = skey(s, `tint:${color}`);
  if ( sh?.has(sk) ) { c = sh.get(sk); e._tints.set(color, c); return c; }
  const f = figureOf(e);
  const k = Math.min(1, 256 / Math.max(s.sw, s.sh));
  c = e.makeCanvas(f?.w ?? Math.max(2, Math.round(s.sw * k)), f?.h ?? Math.max(2, Math.round(s.sh * k)));
  const x = ctx2d(e, c);
  try { if ( f?.mask ) x.drawImage(f.mask, 0, 0, c.width, c.height); else x.drawImage(s.src, s.sx, s.sy, s.sw, s.sh, 0, 0, c.width, c.height); } catch { return null; }
  x.globalCompositeOperation = "source-in"; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  e._tints.set(color, c); sh?.set(sk, c);
  return c;
}
/* the subject's own picture in hard black and white ("bw") or as its negative ("neg"): the struck figure, inked */
function art(e, mode) {
  const s = e.sil; if ( !s ) return null;
  const f = figureOf(e);
  if ( f?.art ) return f.art[mode] ?? null;
  e._tints ??= new Map();
  const key = `art:${mode}`;
  if ( e._tints.has(key) ) return e._tints.get(key);
  let c = null;
  try {
    const k = Math.min(1, 256 / Math.max(s.sw, s.sh));
    c = e.makeCanvas(Math.max(2, Math.round(s.sw * k)), Math.max(2, Math.round(s.sh * k)));
    const x = ctx2d(e, c);
    if ( !("filter" in x) ) c = null;
    else { x.filter = `grayscale(1) brightness(1.15) contrast(4)${mode === "neg" ? " invert(1)" : ""}`; x.drawImage(s.src, s.sx, s.sy, s.sw, s.sh, 0, 0, c.width, c.height); x.filter = "none"; }
  } catch { c = null; }
  e._tints.set(key, c);
  return c;
}
/* SAKUGATOKEN (1.9.27): the frames that show the struck figure alone on a full field (shadow, glare, swap) draw it at its token's own
   size and place (the owner: the token does not get bigger; the field, the lines and the star behind it are the flash). blowUp below is
   the 1.9.26 enlargement, kept exported and no longer applied */
const figUp = (e) => (e.sil ? LIMITS.figScale : 1);
/* how much the silhouette is enlarged in the frames that show it alone (the struck figure fills its share of the frame at any zoom) */
export function blowUp(e) {
  if ( !e.sil ) return 1;
  const want = unit(e) * (0.2 + 0.09 * e.mag), have = Math.max(e.sil.w, e.sil.h);
  return Math.max(1, Math.min(8, want / Math.max(1, have)));
}
function sil(ctx, e, o) {
  if ( o.own && e.sil ) { const r = ownSil(ctx, e, o); if ( r ) return true; }
  const s = e.sil, t = s && tint(e, o.color);
  if ( !t ) return false;
  const k = o.scale ?? 1, w = s.w * k, h = s.h * k;
  ctx.save();
  ctx.translate(o.x ?? e.cx, o.y ?? e.cy);
  if ( o.stretch && e.dir != null ) { ctx.rotate(e.dir); ctx.scale(o.stretch, 1 / Math.sqrt(o.stretch)); ctx.rotate(-e.dir); }
  ctx.rotate(s.rot ?? 0);
  if ( o.blend ) ctx.globalCompositeOperation = o.blend;
  if ( o.alpha != null ) ctx.globalAlpha = o.alpha;
  if ( o.outline ) {
    const ot = tint(e, o.outline), ow = o.outlineW ?? unit(e) * 0.006;
    if ( ot ) for ( let i = 0; i < 12; i++ ) ctx.drawImage(ot, -w / 2 + Math.cos((i / 12) * TAU) * ow, -h / 2 + Math.sin((i / 12) * TAU) * ow, w, h);
  }
  ctx.drawImage(t, -w / 2, -h / 2, w, h);
  const a = o.art ? art(e, o.art) : null;
  if ( a ) ctx.drawImage(a, -w / 2, -h / 2, w, h);
  ctx.restore();
  return true;
}

/* IMPACT4: the enlarged struck figure of the frames that show it alone (shadow, glare, swap) in its OWN art turned (the colour negative on
   the black frame, posterised on the white one, inked on the colour one): the owner's "colour inversion on the token", big, on the two flash
   drawings where the whole picture changes anyway. A round portrait shows its cut-out figure, a square or cut-out token its whole art.
   -> false when the picture cannot be read (the old inked silhouette then) */
function ownSil(ctx, e, o) {
  const s = e.sil, P = figPix(e, s);
  if ( !P.pixels ) return false;
  const disc = !!P.cut && P.kind === "disc";
  let art = o.own === "inv" ? P.inv : o.own === "ink" ? P.ink : (() => { const lit = e.tone.a, k = `own:post:${lit}`; let a = P.post.get(k); if ( !a ) { a = P.put(postPixels(P.d, P.w, P.h, P.alpha, P.cut, hexRgb(safeColor(lit)))); P.post.set(k, a); } return a; })();
  if ( disc ) { const k = `own:cut:${o.own}`; let c = P.held.get(k); if ( !c ) { c = e.makeCanvas(P.w, P.h); const x = ctx2d(e, c), m = cutTint(e, P, "#ffffff"); if ( m ) { x.drawImage(m, 0, 0); x.globalCompositeOperation = "source-in"; } x.drawImage(art, 0, 0); P.held.set(k, c); } art = c; }
  const shape = disc ? tint(e, o.color) : alphaTint(e, s, o.color), ot = disc ? tint(e, o.outline ?? INK) : alphaTint(e, s, o.outline ?? INK);
  const k = o.scale ?? 1, w = s.w * k, h = s.h * k, ow = o.outlineW ?? unit(e) * 0.006;
  ctx.save();
  ctx.translate(o.x ?? e.cx, o.y ?? e.cy);
  ctx.rotate(s.rot ?? 0);
  if ( ot ) for ( let i = 0; i < 12; i++ ) ctx.drawImage(ot, -w / 2 + Math.cos((i / 12) * TAU) * ow, -h / 2 + Math.sin((i / 12) * TAU) * ow, w, h);
  if ( shape ) for ( let i = 0; i < 12; i++ ) ctx.drawImage(shape, -w / 2 + Math.cos((i / 12) * TAU) * ow * 0.45, -h / 2 + Math.sin((i / 12) * TAU) * ow * 0.45, w, h);
  ctx.drawImage(art, -w / 2, -h / 2, w, h);
  ctx.restore();
  return true;
}

/* ---------- IMPACT3 (1.9.20): the figures take part ----------
   The way a hand-animated impact cut reads: the fighters themselves change at the instant of the hit (their colours flip to the
   negative, jump to a flat posterised palette, or stand in their own colours against a negative world), a hard rim of light runs on
   their outline on the side the blow comes from, and the frame shakes and holds while their palette jumps. On a map seen from above
   the fighters are the tokens: every figure (env.figs: the struck token, the attacker, the tokens a caller names in `also`; only those
   this seat may see) is drawn at its own place, size and turn on the screen from its own art, never enlarged, never a box round it.
   Pure pixel helpers (invPixels, postPixels, redSafePixels) work on RGBA arrays; node checks run them. */
const SAFE_RGB = [0xb0, 0x28, 0x40], SAFE_L = 0.299 * SAFE_RGB[0] + 0.587 * SAFE_RGB[1] + 0.114 * SAFE_RGB[2];
/* saturated red (R / (R+G+B) >= 0.7, the guard's rule) becomes the deep crimson SAFE_RED at the pixel's own lightness: a figure's
   negative never shows saturated red (a cyan costume inverts to red), whatever its art */
export const redSafePixels = (o) => runSteps(redSafePixelsG(o));
export function* redSafePixelsG(o) {
  for ( let i = 0; i < o.length; i += 4 ) {
    if ( !(i & (STEP_MASK << 2)) ) yield;
    const r = o[i], g = o[i + 1], b = o[i + 2], s = r + g + b;
    if ( !(o[i + 3] > 0) || s <= 0 || r / s < 0.7 ) continue;
    const k = Math.min(255 / SAFE_RGB[0], (0.299 * r + 0.587 * g + 0.114 * b) / SAFE_L);
    o[i] = Math.round(SAFE_RGB[0] * k); o[i + 1] = Math.round(SAFE_RGB[1] * k); o[i + 2] = Math.round(SAFE_RGB[2] * k);
  }
  return o;
}
/* IMPACT5 (ENGPINK, the owner: «Nie chcę żeby najczęstsze napisy były różowe»): a colour the ENGINE turns (a token's negative, its hue
   negative or hue cycle) never lands in the pink band (design.mjs PINK: OKLCH hue 290..360 / 0..15, chroma >= 0.04, lightness >= 0.3): a
   green costume's negative is magenta. Such a colour is turned out of the band at its own OKLCH lightness: to blue-violet (hue 284) from
   the band's violet half, to red-orange (hue 22, then red-safe) from its red half; chroma is lowered only as far as sRGB needs. The token's
   OWN colours (the treatment "o") are its art and stay as painted. -> [r, g, b] (8-bit) or null when the colour is not pink */
const isPinkLch = (o) => o.C >= PINK.minC && o.L >= PINK.minL && (o.h >= PINK.from || o.h < PINK.to);
const okLin = (L, A, B) => {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
};
const UNPINK_PIX = new Map();
export function unpinkRgb(r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  if ( UNPINK_PIX.has(key) ) return UNPINK_PIX.get(key);
  const o = oklchOf(r / 255, g / 255, b / 255);
  let out = null;
  if ( isPinkLch(o) ) {
    const h = ((o.h >= 340 || o.h < PINK.to) ? 22 : 284) * Math.PI / 180;
    let C = o.C;
    for ( let k = 0; k < 40; k++, C *= 0.92 ) {
      const v = okLin(o.L, C * Math.cos(h), C * Math.sin(h));
      if ( v.every((x) => x >= -1e-4 && x <= 1.0001) || k === 39 ) { out = v.map((x) => toS(Math.max(0, Math.min(1, x)))); break; }
    }
    if ( out && out[0] / Math.max(1, out[0] + out[1] + out[2]) >= 0.7 ) { const k = Math.min(255 / SAFE_RGB[0], (0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2]) / SAFE_L); out = SAFE_RGB.map((c) => Math.round(c * k)); }
    if ( out && isPinkLch(oklchOf(out[0] / 255, out[1] / 255, out[2] / 255)) ) { const y = Math.round(0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2]); out = [y, y, y]; }
  }
  if ( UNPINK_PIX.size > 65536 ) UNPINK_PIX.clear();
  UNPINK_PIX.set(key, out);
  return out;
}
export const unpinkPixels = (o) => runSteps(unpinkPixelsG(o));
export function* unpinkPixelsG(o) {
  for ( let i = 0; i < o.length; i += 4 ) {
    if ( !(i & (STEP_MASK << 2)) ) yield;
    if ( !(o[i + 3] > 0) ) continue;
    const u = unpinkRgb(o[i], o[i + 1], o[i + 2]);
    if ( u ) { o[i] = u[0]; o[i + 1] = u[1]; o[i + 2] = u[2]; }
  }
  return o;
}
/* the art's colour negative (alpha kept) */
export const invPixels = (d) => runSteps(invPixelsG(d));
export function* invPixelsG(d) {
  const o = new Uint8ClampedArray(d.length);
  for ( let i = 0; i < d.length; i += 4 ) { o[i] = 255 - d[i]; o[i + 1] = 255 - d[i + 1]; o[i + 2] = 255 - d[i + 2]; o[i + 3] = d[i + 3] > 40 ? 255 : 0; if ( !(i & (STEP_MASK << 2)) ) yield; }
  return yield* unpinkPixelsG(yield* redSafePixelsG(o));
}
/* the art in its own colours (alpha made hard, red made safe) */
export const origPixels = (d) => runSteps(origPixelsG(d));
export function* origPixelsG(d) {
  const o = new Uint8ClampedArray(d);
  for ( let i = 3; i < o.length; i += 4 ) { o[i] = o[i] > 40 ? 255 : 0; if ( !((i - 3) & (STEP_MASK << 2)) ) yield; }
  return yield* redSafePixelsG(o);
}
/* the art posterised to three flat tones by its own lightness (ink, the accent, paper; the darkest 38 % ink, the next 34 % accent):
   inside a round portrait the cut-away background goes ink, so the head and shoulders stand out */
export const postPixels = (d, w, h, alpha, cut, accent) => runSteps(postPixelsG(d, w, h, alpha, cut, accent));
export function* postPixelsG(d, w, h, alpha, cut, accent) {
  const n = w * h, o = new Uint8ClampedArray(n * 4), L = new Float32Array(n), vals = new Float32Array(n);
  const fig = cut ?? alpha;
  let nv = 0;
  for ( let i = 0; i < n; i++ ) { L[i] = lumOf(d, i * 4); if ( fig[i] ) vals[nv++] = L[i]; if ( !(i & STEP_MASK) ) yield; }
  const rk = (p) => Math.min(nv - 1, Math.floor(nv * p));
  const [v1, v2] = nv ? yield* kthG(vals, nv, [rk(0.38), rk(0.72)]) : [128, 128];
  const t1 = v1, t2 = Math.max(t1 + 1, v2);
  const ink = [0x0b, 0x0b, 0x10], paper = [0xff, 0xfd, 0xf2];
  for ( let i = 0; i < n; i++ ) {
    if ( !(i & STEP_MASK) ) yield;
    if ( !alpha[i] ) continue;
    const c = !fig[i] ? ink : L[i] < t1 ? ink : L[i] < t2 ? accent : paper;
    o[i * 4] = c[0]; o[i * 4 + 1] = c[1]; o[i * 4 + 2] = c[2]; o[i * 4 + 3] = 255;
  }
  return yield* redSafePixelsG(o);
}
const hexRgb = (c) => { const m = /^#([0-9a-f]{6})/i.exec(String(c)); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [255, 212, 0]; };

/* ---------- IMPACT4 (1.9.21): colour changes that hold luminance ----------
   WCAG 2.3.1 measures a flash in RELATIVE LUMINANCE (linear sRGB, 0.2126 R + 0.7152 G + 0.0722 B): a change of under a tenth of the maximum
   is no transition at all. So a token's colours may be turned (hue negative, hue cycle, duotone in the accents) on any area, at any zoom,
   on every drawing, as long as every pixel keeps its own luminance: the impact moves ink (hue), not light. Each colour is fitted back to
   the pixel's original luminance exactly (scaled, then mixed with white when a channel would clip), then pushed off saturated red at the
   same luminance (mixed toward the grey of that luminance until R / (R+G+B) < 0.7). The 8-bit rounding leaves under 0.004 of error
   (check-figures measures every pixel). */
const LIN = new Float32Array(256);
for ( let i = 0; i < 256; i++ ) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
/* linear -> 8-bit sRGB, the code whose luminance is NEAREST (a table and the midpoints between codes: no pow per pixel) */
const MIDL = new Float32Array(255); for ( let i = 0; i < 255; i++ ) MIDL[i] = (LIN[i] + LIN[i + 1]) / 2;
const TOS = new Uint8Array(4097); for ( let i = 0, c = 0; i <= 4096; i++ ) { while ( c < 255 && i / 4096 > MIDL[c] ) c++; TOS[i] = c; }
const toS = (v) => { if ( !(v > 0) ) return 0; if ( v >= 1 ) return 255; let c = TOS[Math.round(v * 4096)]; while ( c < 255 && v > MIDL[c] ) c++; while ( c > 0 && v < MIDL[c - 1] ) c--; return c; };
export const relY = (r, g, b) => 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
/* linear rgb -> the same hue and saturation as far as possible, at luminance Y exactly; -> 8-bit [r, g, b], never saturated red */
export function fitY(lr, lg, lb, Y) {
  let r = lr, g = lg, b = lb;
  const yc = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if ( !(yc > 1e-7) ) r = g = b = Y;
  else {
    const k = Y / yc; r *= k; g *= k; b *= k;
    const m = Math.max(r, g, b);
    if ( m > 1 ) { r /= m; g /= m; b /= m; const y1 = Y / m, t = (Y - y1) / Math.max(1e-7, 1 - y1); r += (1 - r) * t; g += (1 - g) * t; b += (1 - b) * t; }
  }
  let o = [toS(r), toS(g), toS(b)];
  for ( let mix = 0.12; mix <= 1.0001 && o[0] / Math.max(1, o[0] + o[1] + o[2]) >= 0.7; mix += 0.12 ) o = [toS(r + (Y - r) * mix), toS(g + (Y - g) * mix), toS(b + (Y - b) * mix)];
  return o;
}
/* rgb (8-bit) -> hsl (0..1) and back */
function hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if ( d < 1e-6 ) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function rgbOfHsl(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h * 6) % 2) - 1)), m = l - c / 2, k = Math.floor(h * 6) % 6;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][k];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}
/* the art's colours turned, every pixel at its own luminance. mode "n" = the opposite hue, "h" = turned by `turn` (0..1 of a circle),
   "d" = duotone: the darker half of the figure in accent A, the lighter in accent B (rgb arrays), each at its own luminance. Saturation is
   raised (a dull art still shows the turn); a grey pixel stays grey in n / h. -> RGBA */
export const heldPixels = (d, mode, o = {}) => runSteps(heldPixelsG(d, mode, o));
export function* heldPixelsG(d, mode, o = {}) {
  const out = new Uint8ClampedArray(d.length), n = d.length / 4;
  let mid = 0.18;
  if ( mode === "d" ) {   // the median luminance of the figure (a histogram of 1024 bins, no sort)
    const hg = new Uint32Array(1025); let cnt = 0;
    for ( let i = 0; i < n; i++ ) { if ( d[i * 4 + 3] > 40 ) { hg[Math.round(relY(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) * 1024)]++; cnt++; } if ( !(i & STEP_MASK) ) yield; }
    if ( cnt ) { let acc = 0, k = 0; for ( ; k <= 1024; k++ ) { acc += hg[k]; if ( acc > cnt >> 1 ) break; } mid = Math.min(1024, k) / 1024; }
  }
  const A = o.a ?? [255, 212, 0], B = o.b ?? [25, 168, 255], turn = mode === "n" ? 0.5 : (o.turn ?? 0.33);
  const memo = new Map();   // token art repeats its colours: each colour is turned once
  for ( let i = 0; i < n; i++ ) {
    if ( !(i & STEP_MASK) ) yield;
    const j = i * 4, r = d[j], g = d[j + 1], b = d[j + 2];
    if ( !(d[j + 3] > 40) ) continue;
    const key = (r << 16) | (g << 8) | b, hit = memo.get(key);
    if ( hit !== undefined ) { out[j] = hit >>> 16; out[j + 1] = (hit >>> 8) & 255; out[j + 2] = hit & 255; out[j + 3] = 255; continue; }
    const Y = relY(r, g, b);
    let c;
    if ( mode === "d" ) c = Y < mid ? A : B;
    else { const [hh, ss, ll] = hsl(r, g, b); c = ss < 0.04 ? [r, g, b] : rgbOfHsl((hh + turn) % 1, Math.min(1, ss * 1.35 + 0.08), ll); }
    let f = fitY(LIN[Math.round(Math.max(0, Math.min(255, c[0])))], LIN[Math.round(Math.max(0, Math.min(255, c[1])))], LIN[Math.round(Math.max(0, Math.min(255, c[2])))], Y);
    /* IMPACT5: a turned colour out of the pink band, fitted back to the pixel's luminance (a grey of it if the fit drifts back in) */
    if ( mode !== "d" && unpinkRgb(f[0], f[1], f[2]) ) { const u = unpinkRgb(f[0], f[1], f[2]); f = fitY(LIN[u[0]], LIN[u[1]], LIN[u[2]], Y); if ( unpinkRgb(f[0], f[1], f[2]) ) f = fitY(Y, Y, Y, Y); }
    out[j] = f[0]; out[j + 1] = f[1]; out[j + 2] = f[2]; out[j + 3] = 255;
    memo.set(key, (f[0] << 16) | (f[1] << 8) | f[2]);
  }
  return out;
}

/* the pictures of one figure's art (worked out once per picture, shared by every impact on it) */
let PIX_UID = 0;
/* ENG24 (CALLER5-E3/E4): an art a drawing needs (a held twin, a posterised picture, a slice's projection) costs 10-35 ms of pixel work on a
   256 px picture (3-5 x that on a loaded machine). Worked out in the frame that shows the drawing, that frame ran 100-250 ms and the seats
   dropped DIFFERENT drawings. artJobs() walks a plan's drawings without drawing (e._jobs set) and lists the arts still missing as jobs the
   player works off between frames, before they are due. -> the art, or null in that dry walk */
function need(e, P, key, make, makeG = null) {
  if ( !e._jobs ) return make();
  const k = `${P.uid ?? 0}|${key}`;
  if ( !e._jobs.has(k) ) { if ( makeG ) make.g = makeG; e._jobs.set(k, make); }   // LEADSTEP: a job that can run in steps (job.g)
  return null;
}
function figPix(e, s) {
  if ( e._figs?.has(s) ) return e._figs.get(s);
  return runSteps(figPixG(e, s));
}
/* LEADSTEP: figPix in steps (the read-back, the alpha, the cut-out, the negative, the own colours, the inked picture) */
export function* figPixG(e, s) {
  const sh = sharedOf(s), sk = skey(s, "figpix");
  e._figs ??= new Map();
  const known = () => { if ( e._figs.has(s) ) return e._figs.get(s); if ( sh?.has(sk) ) { const v = sh.get(sk); e._figs.set(s, v); return v; } return null; };
  { const v = known(); if ( v ) return v; }
  const k = Math.min(1, 256 / Math.max(s.sw, s.sh));
  const w = Math.max(2, Math.round(s.sw * k)), h = Math.max(2, Math.round(s.sh * k));
  let P = { w, h, pixels: false, area: 0.8 }, img = null, c = null;
  try {
    c = e.makeCanvas(w, h); const x = ctx2d(e, c);
    x.drawImage(s.src, s.sx, s.sy, s.sw, s.sh, 0, 0, w, h);
    img = typeof x.getImageData === "function" ? x.getImageData(0, 0, w, h) : null;
  } catch { img = null; }
  yield;
  try {
    if ( img?.data?.length === w * h * 4 ) {
      const d = img.data, n = w * h, alpha = new Uint8Array(n);
      let on = 0; for ( let i = 0; i < n; i++ ) { if ( d[i * 4 + 3] > 40 ) { alpha[i] = 1; on++; } if ( !(i & STEP_MASK) ) yield; }
      const m = yield* figureMaskG(d, w, h);
      const put = (rgba) => { const cv = e.makeCanvas(w, h), cx = ctx2d(e, cv), id = cx.createImageData(w, h); id.data.set(rgba); cx.putImageData(id, 0, 0); return cv; };
      const inv = put(yield* invPixelsG(d)); yield;
      const orig = put(yield* origPixelsG(d)); yield;
      const ink = put(yield* inkPixelsG(d, w, h, alpha, false));
      P = { w, h, pixels: true, area: on / n, d, alpha, cut: m.cut ? m.mask : null, kind: m.kind, fm: m, uid: ++PIX_UID,
        inv, orig, ink, post: new Map(), held: new Map(), proj: new Map(), put };
    }
    if ( c ) { c.width = 0; c.height = 0; }
  } catch { P = { w, h, pixels: false, area: 0.8 }; }
  { const v = known(); if ( v ) return v; }
  e._figs.set(s, P); sh?.set(sk, P);
  return P;
}
/* IMPACT5 (item 2 / 11.1): the first use of a token's picture works its art out (cut-out, negative, inked, posterised, hue negative: tens
   of ms on a 256 px picture). Done in the frame that first showed a figure, that frame ran long and the drawing due then stood late or never
   showed. warmFigs does the work ahead (at the call, and for the visible tokens while the browser is idle): -> ms spent */
export function warmFigs(e, list = e.figs) {
  const t0 = globalThis.performance?.now?.() ?? Date.now();
  runSteps(warmFigsG(e, list));
  return (globalThis.performance?.now?.() ?? Date.now()) - t0;
}
/* LEADSTEP: warmFigs in steps (I.warm(list, { steps: true })): the same pictures, the same caches */
export function* warmFigsG(e, list = e.figs) {
  for ( const g of list ?? [] ) {
    if ( !g?.sil ) continue;
    const P = yield* figPixG(e, g.sil);
    if ( !P.pixels ) continue;
    yield* edgeOfG(P); yield* heldArtG(e, P, "n");
    yield* postArtG(e, P, rimFor(e, P));
    /* IMPWARM (1.9.39): the inked figure a play works out for its STRUCK token (figureOf, warmBase at the call) is worked out here too:
       any token warmed may be the next one struck (kept with its picture, the same on every env) */
    yield* figureOfG({ ...e, sil: g.sil, _tints: null });
  }
}
/* the posterised art lit by `lit` (cached per lit colour, as before) */
function postArt(e, P, lit) {
  return P.post.get(lit) || runSteps(postArtG(e, P, lit));
}
function* postArtG(e, P, lit) {
  if ( !P.post.get(lit) ) { const px = yield* postPixelsG(P.d, P.w, P.h, P.alpha, P.cut, hexRgb(safeColor(lit === PAPER || lit === INK ? e.tone.a : lit))); if ( !P.post.get(lit) ) P.post.set(lit, P.put(px)); }
  return P.post.get(lit);
}
/* ENG24: the base of every figure (its pictures, its edge colour): the part a drawing's treatment is decided on (figTreat reads the art's
   area), worked out at the call; the rest (held twins, posterised) are artJobs -> ms spent */
export function warmBase(e, list = e.figs) {
  const t0 = globalThis.performance?.now?.() ?? Date.now();
  runSteps(warmBaseG(e, list));
  return (globalThis.performance?.now?.() ?? Date.now()) - t0;
}
/* LEADSTEP: warmBase in steps (I.play's first job, I.warmFor's pieces) */
export function* warmBaseG(e, list = e.figs) {
  for ( const g of list ?? [] ) { if ( !g?.sil ) continue; const P = yield* figPixG(e, g.sil); if ( P.pixels ) yield* edgeOfG(P); }
  if ( e.sil ) yield* figureOfG(e);
}
/* the held art of a figure (IMPACT4), cached per treatment and parameter */
function heldArt(e, P, t, turn = 0.33) {
  if ( !P.pixels ) return null;
  const A = hexRgb(safeColor(e.tone.a)), B = hexRgb(safeColor(e.tone.b));
  const key = t === "d" ? `d:${A}:${B}` : t === "h" ? `h:${Math.round(turn * 12)}` : "n";
  const c = P.held.get(key);
  return c ?? need(e, P, key, () => P.held.get(key) ?? runSteps(heldArtG(e, P, t, turn)), () => heldArtG(e, P, t, turn));
}
/* LEADSTEP: the held art in steps (the same picture, kept under the same key) */
function* heldArtG(e, P, t, turn = 0.33) {
  if ( !P.pixels ) return null;
  const A = hexRgb(safeColor(e.tone.a)), B = hexRgb(safeColor(e.tone.b));
  const key = t === "d" ? `d:${A}:${B}` : t === "h" ? `h:${Math.round(turn * 12)}` : "n";
  if ( P.held.get(key) ) return P.held.get(key);
  const px = yield* heldPixelsG(P.d, t, { a: A, b: B, turn: Math.round(turn * 12) / 12 });
  if ( !P.held.get(key) ) P.held.set(key, P.put(px));
  return P.held.get(key);
}
/* the figure's whole outline (its alpha, not the cut-out) in one flat colour: needs no pixel read */
function alphaTint(e, s, color) {
  const sh = sharedOf(s), sk = skey(s, `atint:${color}`);
  if ( sh?.has(sk) ) return sh.get(sk);
  const k = Math.min(1, 256 / Math.max(s.sw, s.sh));
  const c = e.makeCanvas(Math.max(2, Math.round(s.sw * k)), Math.max(2, Math.round(s.sh * k))), x = ctx2d(e, c);
  try { x.drawImage(s.src, s.sx, s.sy, s.sw, s.sh, 0, 0, c.width, c.height); } catch { return null; }
  x.globalCompositeOperation = "source-in"; x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  sh?.set(sk, c);
  return c;
}
/* IMPACT4: the cut-out figure inside a portrait (a full-square or round token whose background the cut removed) as a flat colour: its
   edge gets the accent too, so a token whose art fills its square still shows WHO is struck, not only a lit square */
function cutTint(e, P, color) {
  if ( !P.cut ) return null;
  const key = `cut:${color}`;
  const c = P.held.get(key);
  return c ?? need(e, P, key, () => { if ( !P.held.has(key) ) { const rgb = hexRgb(color), a = new Uint8ClampedArray(P.w * P.h * 4); for ( let i = 0; i < P.w * P.h; i++ ) if ( P.cut[i] ) a.set([rgb[0], rgb[1], rgb[2], 255], i * 4); P.held.set(key, P.put(a)); } return P.held.get(key); });
}
/* the accent that lights the rims (seeded per impact: tone a or b; never saturated red under the guard) */
export const rimColor = (e) => { const c = e.rimTone === "b" ? e.tone.b : e.tone.a; return e.redOk ? c : isRed(c) ? (isRed(e.tone.b) ? PAPER : e.tone.b) : c; };
/* IMPACT5 (item 8): the rim lit on a figure must stand off ITS edge: a ringed portrait with a yellow ring got a yellow rim (nothing read).
   The figure's outer edge colour (the mean of its art's edge pixels: the same on every seat) is compared with the seeded accent, the other
   accent and paper; the seeded one stays unless it is close to the edge, then the one that stands off it most */
const lum8 = (v) => 0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2];
function edgeOf(P) {
  if ( P.edge !== undefined ) return P.edge;
  return runSteps(edgeOfG(P));
}
function* edgeOfG(P) {
  if ( P.edge !== undefined ) return P.edge;
  let r = 0, g = 0, b = 0, n = 0;
  const A = P.alpha, w = P.w, h = P.h;
  for ( let y = 1; y < h - 1; y++ ) {
    for ( let x = 1; x < w - 1; x++ ) {
      const i = y * w + x;
      if ( !A[i] || (A[i - 1] && A[i + 1] && A[i - w] && A[i + w]) ) continue;
      for ( const j of [i, i + 1, i - 1, i + w, i - w] ) if ( A[j] ) { r += P.d[j * 4]; g += P.d[j * 4 + 1]; b += P.d[j * 4 + 2]; n++; }
    }
    if ( (y & 15) === 15 ) yield;
  }
  if ( P.edge === undefined ) P.edge = n ? [r / n, g / n, b / n] : null;
  return P.edge;
}
export function rimFor(e, P) {
  const c0 = rimColor(e);
  if ( !P?.pixels ) return c0;
  const edge = edgeOf(P); if ( !edge ) return c0;
  const score = (c) => { const v = hexRgb(c); return Math.abs(lum8(v) - lum8(edge)) * 1.5 + Math.hypot(v[0] - edge[0], v[1] - edge[1], v[2] - edge[2]) * 0.5; };
  if ( score(c0) >= 120 ) return c0;
  const c1 = rimColor(Object.assign(Object.create(e), { rimTone: e.rimTone === "b" ? "a" : "b" }));
  return [c0, c1, PAPER, INK].reduce((best, c) => (score(c) > score(best) ? c : best), c0);
}
export const ENLARGED = new Set(["shadow", "glare", "swap"]);
/* how much a figure pops on a drawing with `z` (IMPACT4): the struck figure by z, the others by half as much; a figure small on this screen
   pops more (a token of a few dozen px at a far zoom), at most 2.2 x */
export const popOf = (e, g, z) => {
  if ( !(z > 1) ) return 1;
  const zz = g.role === "target" ? z : 1 + (z - 1) * 0.5, size = Math.max(Math.abs(g.sil.w), Math.abs(g.sil.h)), want = unit(e) * 0.085;
  return Math.min(2.2, zz * Math.max(1, Math.min(1.45, want / Math.max(1, size))));
};
/* which figures and what they show on this drawing, on this seat:
   -> null (no figures' part) | { t, list: [fig], each: [treatment], zs: [pop], slices: [share | 0], area }.
   The guard (IMPACT3 + IMPACT4): on a drawing that is not itself a flash, every change of LUMINANCE the figures make (a bright treatment i
   p k, and a figure popped bigger than its token: the scene round it is covered) is shared out of LIMITS.figArea of the view, the struck
   figure first, then the attacker, then the rest. A figure that does not fit keeps its place size first, then turns to its held twin
   (i -> n, p / k -> d: colours turned, luminance kept, no area taken) and gets a SLICE of the bright one cut along the blow with what area
   is left (a share of its own area, at least 8 %), else none. On a flash drawing (a full-field frame, a scene change that the guard
   counted) the figures take no area: that drawing is already one of the rationed flashes. The gentle variant: rims only, no pop. */
/* ---------- the figures stay on their tokens (1.9.27 SAKUGATOKEN) ----------
   The owner on the 1.9.23 cut-in (the star figure drawn enlarged at its place, up to 44 % of the view's short side, the ink laid round the
   enlarged copy): what belongs to a token stays ON THE TOKEN AND ITS CLOSE SURROUNDINGS, the whole screen carries only the flash and the
   effects, and THE TOKEN DOES NOT GET BIGGER. So a figure is drawn at its token's own size and place on every drawing (LIMITS.figScale = 1):
   no cut-in enlargement, no pop, no drift off the token (a copy moved off its token would show the token twice); what the figures DO on a
   drawing (rim, negative, hue turn, posterised, slice) is unchanged, and they still follow their token's own pose frame by frame. The ink
   that belongs to the struck token (stars, rings, splashes, flares, panels, echoes) is sized from the token again, with the legible floors
   of a far zoom; the full-field frames, the lines and the scene's changes are the screen's. `cu` / `kb` stay on the plan (the cut's
   envelope: lead-in, hold, release) and scale nothing. cutScale / cutOffset / frameEnv keep their names for the callers of 1.9.23-1.9.26. */
export const starOf = (e) => { const L = e.figs ?? []; return L.find((g) => g.role === "target" && g.sil) ?? L.find((g) => g.role === "from" && g.sil) ?? L.find((g) => g.sil) ?? null; };
const sizeOf = (g) => Math.max(1, Math.abs(g.sil.w), Math.abs(g.sil.h));
export function cutScale(e, g, f) { return LIMITS.figScale; }   // eslint-disable-line no-unused-vars
export function cutOffset(e, g, f, s) { return [0, 0]; }         // eslint-disable-line no-unused-vars
export function frameEnv(e, f) { return e; }                     // eslint-disable-line no-unused-vars
/* which figures and what they show on this drawing, on this seat: -> null | { t, list, each, zs (scales), offs ([dx, dy]), slices, area }.
   IMPACT5 (the owner: «Poluzuj»): on an ordinary seat every change of luminance the figures make (a bright treatment i p k; a figure enlarged
   over the scene) is shared out of LIMITS.figAreaOpen of min(W, H)^2, the star first, then the attacker, then the rest. Each figure is
   counted at its LARGEST possible size (its cut-in cap), so the decision depends on the figures' art and roles only, never on the zoom or
   the screen: every seat with the token in view shows the same treatment (before: 2.5 % of the view at the size on THAT screen, so the
   closer seat got the luminance-held twin). A figure that does not fit is not enlarged and turns to its held twin (i -> n, p / k -> d) with
   a slice of the bright art cut along the blow from what is left. On a flash drawing the figures take no area (already rationed). The
   gentle variant (and a photosensitive seat): rims only, nothing enlarged (unchanged). */
export function figTreat(e, f) {
  if ( !f?.fig || !e.figs?.length ) return null;
  const list = e.figs.filter((g) => g.sil && !(g.role === "target" && ENLARGED.has(f.type)));
  if ( !list.length ) return null;
  const t = e.local ? "r" : f.fig, n = list.length;
  const flash = !e.local && isFlash(f), u = unit(e), cap = LIMITS.figAreaOpen * Math.min(u * u, e.W * e.H), star = starOf(e);
  const each = new Array(n).fill(t), zs = new Array(n).fill(1), offs = Array.from({ length: n }, () => [0, 0]), slices = new Array(n).fill(0);
  let a = 0;
  if ( !e.local ) {
    const order = list.map((g, i) => i).sort((i, j) => (list[i] === star ? -1 : list[j] === star ? 1 : i - j));
    for ( const i of order ) {
      const g = list[i], s = cutScale(e, g, f), bright = FIG_BRIGHT.has(t);
      const size = sizeOf(g), max = (g === star ? LIMITS.cutMax : LIMITS.cutMaxOther) * u;
      const worst = Math.abs(g.sil.w * g.sil.h) * (g.area ?? figPix(e, g.sil).area) * Math.max(1, max / size) ** 2;
      if ( flash ) { zs[i] = s; offs[i] = cutOffset(e, g, f, s); continue; }
      const cost = bright || s > 1.001 ? worst : 0;
      if ( a + cost <= cap ) { a += cost; zs[i] = s; offs[i] = cutOffset(e, g, f, s); continue; }
      const twin = FIG_TWIN[t];
      if ( !twin ) continue;   // not enlarged, its own (non-bright) treatment
      const left = Math.min(worst * 0.5, cap - a), share = left >= worst * 0.08 ? left / worst : 0;
      a += share * worst; each[i] = twin; slices[i] = share ? +share.toFixed(4) : 0;
    }
  }
  return { t, list, each, zs, offs, slices, area: a, flash };
}
/* the projections of a figure's pixels on a direction (local units), sorted: the slice's cut line for a share of its area */
function* projG(P, key) {
  if ( !P.proj.has(key) ) {
    const c = Math.cos((key * Math.PI) / 16), s = Math.sin((key * Math.PI) / 16), l = [];
    for ( let y = 0; y < P.h; y++ ) { for ( let x = 0; x < P.w; x++ ) if ( P.alpha[y * P.w + x] ) l.push(((x + 0.5) / P.w - 0.5) * c + ((y + 0.5) / P.h - 0.5) * s); if ( (y & 15) === 15 ) yield; }
    const v = Float32Array.from(l); yield;
    if ( !P.proj.has(key) ) P.proj.set(key, v.sort());
  }
  return P.proj.get(key);
}
function cutAt(e, P, w, h, ang, share) {
  const key = Math.round(((ang % (Math.PI * 2)) + Math.PI * 2) / (Math.PI / 16)) % 32;
  const list = P.proj.get(key) ?? need(e, P, `proj:${key}`, () => runSteps(projG(P, key)), () => projG(P, key));
  if ( !list?.length ) return null;
  const v = list[Math.max(0, Math.min(list.length - 1, Math.floor(list.length * (1 - share))))];
  return { ang: (key * Math.PI) / 16, at: v };   // the slice = local points whose projection (x / w, y / h, on ang) is above `at`
}
/* ---------- SAKUGATOKEN (1.9.27): the morph ----------
   The owner: «raczej wolałbym morfowanie niż naklejki», «i token nie powinien się powiększać». The pop of 1.9.21-1.9.26 (`z`: the figure drawn
   up to 2.2 x bigger) and the cut-in (`cu`: up to 44 % of the short side) are gone; the same drawings now DEFORM the figure instead: its
   picture is cut in bands across the blow and the bands are shifted away from the blow (a bend, strongest in the middle, with a seeded
   ripple), then masked by the figure's own outline. Nothing leaves the outline (never bigger) and the gaps a band leaves show the figure's own
   unshifted picture (a smear), never the token under it. Contact drawings (`z` 1.25..1.55) bend hardest, a `kick: -1` drawing springs back,
   the held drawings of a cut (`cu`) quiver (the side alternates with the seed). Seeded from the drawing only: the same on every seat. Not on
   the gentle panel (rims only, as before) nor on a still seat (its drawing has no `z` / `cu`). -> 0..1 */
export function morphAmt(e, f, g) {
  if ( e.local || !f ) return 0;
  const z = Number(f.z) || 1, cu = Math.max(0, Math.min(1, Number(f.cu) || 0));
  const hit = z > 1 ? Math.min(1, (z - 1) / 0.55) : 0, m = Math.max(hit, 0.35 * cu);
  return g && g === starOf(e) ? m : m * 0.6;
}
/* the art `a` (P.w x P.h) bent by m along the local blow (lx, ly: toward the side the blow comes from), masked by `mask` -> a canvas */
export const morphStats = { made: 0 };
function morphed(e, P, a, mask, m, lx, ly, ph) {
  if ( e._jobs ) return a;
  const w = P.w, h = P.h, c = e.makeCanvas(w, h);
  c.morph = true; morphStats.made++;
  const x = ctx2d(e, c);
  const alongX = Math.abs(lx) >= Math.abs(ly), away = -(alongX ? (lx || 1) : ly) >= 0 ? 1 : -1;
  const amp = LIMITS.morphMax * Math.max(-1, Math.min(1, m)) * (alongX ? w : h), N = 12;   // m < 0: the spring back / the other side of a quiver
  x.drawImage(a, 0, 0, w, h);
  for ( let i = 0; i < N; i++ ) {
    const t0 = i / N, tc = t0 + 0.5 / N, prof = 0.72 * Math.sin(Math.PI * tc) + 0.28 * Math.sin(ph + tc * Math.PI * 2.2);
    const d = Math.round(away * amp * prof);
    if ( !d ) continue;
    if ( alongX ) { const y0 = Math.floor(t0 * h), y1 = Math.ceil((t0 + 1 / N) * h); x.drawImage(a, 0, y0, w, y1 - y0, d, y0, w, y1 - y0); }
    else { const x0 = Math.floor(t0 * w), x1 = Math.ceil((t0 + 1 / N) * w); x.drawImage(a, x0, 0, x1 - x0, h, x0, d, x1 - x0, h); }
  }
  x.globalCompositeOperation = "destination-in"; x.drawImage(mask, 0, 0, w, h); x.globalCompositeOperation = "source-over";
  return c;
}
/* one figure: ink line and lit rim round its true outline, then its art in the treatment (IMPACT4: popped by z, a held twin with a slice of
   the bright art, the cut-out figure's own edge lit inside a portrait) */
function drawFig(ctx, e, f, g, t, R, z = 1, slice = 0) {
  const s = g.sil, P = figPix(e, s), u = unit(e);
  const step = Number.isFinite(e.step) ? e.step : 3;
  const w = s.w, h = s.h;
  if ( t !== "r" && !P.pixels ) t = "r";
  /* the rim boils: its width and the angle of its copies change with every drawing (seeded); a small figure keeps a rim that reads */
  /* IMPACT5: the rim of an enlarged figure is drawn for its size on the screen (a cut-in gets a heavier edge accent) */
  const rw = Math.max(2.2, Math.min(u * (z > 1.2 ? 0.021 : 0.016), Math.min(w, h) * z * 0.05 * (1 + 0.16 * step))) * R.f(0.85, 1.15), iw = Math.max(1.4, rw * 0.5);
  const lit = rimFor(e, P), inkT = alphaTint(e, s, INK), litT = alphaTint(e, s, lit);
  const turn = R.f(0.17, 0.83);   // the hue cycle's angle on this drawing
  ctx.save();
  ctx.translate(g.cx, g.cy);
  /* the pop: bigger at its own place, stretched a little along the blow (the contact of a hand-drawn hit) */
  if ( z > 1 ) { if ( e.dir != null ) { ctx.rotate(e.dir); ctx.scale(z * 1.07, z / 1.07); ctx.rotate(-e.dir); } else ctx.scale(z, z); }
  ctx.rotate(s.rot ?? 0);
  if ( g.flipX || g.flipY ) ctx.scale(g.flipX ? -1 : 1, g.flipY ? -1 : 1);
  /* the side the blow comes from, in the figure's own frame */
  const da = e.dir != null ? e.dir + Math.PI - (s.rot ?? 0) : null;
  const lx = da != null ? Math.cos(da) * (g.flipX ? -1 : 1) : 0, ly = da != null ? Math.sin(da) * (g.flipY ? -1 : 1) : 0;
  const a0 = R.f(0, Math.PI * 2), rz = 1 / z;
  const ring = (img, r, sx = 0, sy = 0, iw0 = w, ih0 = h, n = 12) => { if ( !img ) return; for ( let i = 0; i < n; i++ ) { const a = a0 + (i / n) * Math.PI * 2; ctx.drawImage(img, -iw0 / 2 + Math.cos(a) * r + sx, -ih0 / 2 + Math.sin(a) * r + sy, iw0, ih0); } };
  ring(inkT, (rw + iw) * rz, lx * rw * 0.7 * rz, ly * rw * 0.7 * rz);
  ring(litT, rw * rz, lx * rw * 0.9 * rz, ly * rw * 0.9 * rz);
  const artOf = (tt) => {
    if ( tt === "i" ) return P.inv;
    if ( tt === "k" ) return P.ink;
    if ( tt === "p" ) { const a = P.post.get(lit); return a || !P.pixels ? a ?? null : need(e, P, `post:${lit}:${e.tone.a}`, () => postArt(e, P, lit), () => postArtG(e, P, lit)); }
    if ( tt === "n" || tt === "d" || tt === "h" ) return heldArt(e, P, tt, turn);
    return P.pixels ? P.orig : null;
  };
  const art = artOf(t);
  /* SAKUGATOKEN: the morph (the figure's picture rippled inside its own outline along the blow) on the contact and the hold */
  const mo = art && P.pixels && !e.local ? morphAmt(e, f, g) : 0, msk = mo > 0 ? alphaTint(e, s, INK) : null;
  const mph = (((Number(f.seed) || 0) * 2654435761) >>> 0) / 4294967296 * Math.PI * 2;
  const msgn = f.kick < 0 ? -1 : !(Number(f.z) > 1) && ((Number(f.seed) >>> 1) & 1) ? -1 : 1;
  const morph = (a, m = msk) => (mo > 0 && a && m ? morphed(e, P, a, m, mo * msgn, lx, ly, mph) : a);
  if ( art ) ctx.drawImage(morph(art), -w / 2, -h / 2, w, h);
  else { try { ctx.drawImage(s.src, s.sx, s.sy, s.sw, s.sh, -w / 2, -h / 2, w, h); } catch {} }
  /* the slice: the bright treatment on the struck side of a line along the blow, as much as the area left allows */
  if ( slice > 0 && P.pixels ) {
    const bt = FIG_BRIGHT.has(f.fig) ? f.fig : "i";
    const ang = da != null ? Math.atan2(ly, lx) : R.f(0, Math.PI * 2), cut = cutAt(e, P, w, h, ang, slice), b = artOf(bt);
    if ( cut && b ) {
      const c = Math.cos(cut.ang), sn = Math.sin(cut.ang), D = Math.hypot(w, h);
      /* the line in local px: points p with (p.x / w) c + (p.y / h) sn = at; the slice is beyond it */
      const n0 = [c / w, sn / h], nl = Math.hypot(n0[0], n0[1]), nx = n0[0] / nl, ny = n0[1] / nl, d0 = cut.at / nl;
      const ox = nx * d0, oy = ny * d0, tx = -ny, ty = nx;
      ctx.save(); ctx.beginPath();
      ctx.moveTo(ox + tx * D, oy + ty * D); ctx.lineTo(ox - tx * D, oy - ty * D); ctx.lineTo(ox - tx * D + nx * D, oy - ty * D + ny * D); ctx.lineTo(ox + tx * D + nx * D, oy + ty * D + ny * D); ctx.closePath();
      ctx.clip(); ctx.drawImage(morph(b), -w / 2, -h / 2, w, h); ctx.restore();
      /* the cut line itself: paper with an ink edge, inside the figure */
      ctx.save(); ctx.globalCompositeOperation = "source-atop"; ctx.lineCap = "butt";
      ctx.beginPath(); ctx.moveTo(ox + tx * D, oy + ty * D); ctx.lineTo(ox - tx * D, oy - ty * D);
      ctx.lineWidth = Math.max(2, rw * 0.9) * rz; ctx.strokeStyle = INK; ctx.stroke(); ctx.lineWidth = Math.max(1, rw * 0.4) * rz; ctx.strokeStyle = PAPER; ctx.stroke();
      ctx.restore();
    }
  }
  /* a portrait's own figure (the cut-out) gets an ink and accent edge inside the token: its edge is lit, not only the token's square */
  if ( P.cut && t !== "r" && t !== "p" ) {
    const ci = cutTint(e, P, INK), cl = cutTint(e, P, lit), ew = Math.max(1.2, rw * 0.45) * rz;
    if ( ci && cl ) { ctx.save(); ring(ci, ew * 1.9, 0, 0, w, h, 8); ring(cl, ew, lx * ew * 0.6, ly * ew * 0.6, w, h, 8); ctx.restore();
      const a2 = t === "o" ? P.orig : art; if ( a2 ) { ctx.save(); ctx.globalCompositeOperation = "source-over"; const m = cutTint(e, P, "#ffffff");
        /* the figure itself over its edge again: drawn through its own cut (a copy of the art masked by the cut) */
        const key = `cutart:${t}:${t === "h" ? Math.round(turn * 12) : ""}:${lit}`; let ca = P.held.get(key);
        if ( !ca && m ) { ca = e.makeCanvas(P.w, P.h); const x = ctx2d(e, ca); x.drawImage(m, 0, 0); x.globalCompositeOperation = "source-in"; x.drawImage(a2, 0, 0, P.w, P.h); P.held.set(key, ca); }
        if ( ca ) ctx.drawImage(morph(ca, m), -w / 2, -h / 2, w, h); ctx.restore(); } }
  }
  ctx.restore();
}
/* the figures' part of a drawing (painted last, over the drawing's own ink). With e.figLayers (the player) the figures are not painted here
   but each on its own small canvas that follows its token (paintFigLayers) */
function paintFigs(ctx, e, f) {
  if ( e.figLayers ) return;
  const tr = figTreat(e, f);
  if ( !tr ) return;
  const R = rng((f.seed ^ 0x5bd1e995) >>> 0);
  tr.list.forEach((g, i) => drawFig(ctx, e, f, { ...g, cx: g.cx + tr.offs[i][0], cy: g.cy + tr.offs[i][1] }, tr.each[i], R, tr.zs[i], tr.slices[i]));
}
/* IMPACT4: the figures of a drawing each on its own canvas, so the player can move it with its token (a knock-back, a fall, a shake the
   token's own reaction plays during the impact). -> [{ g, canvas, x, y, size (css px) }]; the same seeded draws as paintFigs */
export function paintFigLayers(e, f, q = 1) {
  return runSteps(paintFigLayersG(e, f, q));
}
/* LEADSTEP: one figure layer per step (`each(layer)` is called as each is drawn: the player rasters it there) */
export function* paintFigLayersG(e, f, q = 1, each = null) {
  const tr = figTreat(e, f);
  if ( !tr ) return [];
  const R = rng((f.seed ^ 0x5bd1e995) >>> 0), u = unit(e), out = [];
  for ( let i = 0; i < tr.list.length; i++ ) {
    const g = tr.list[i];
    if ( e.local && Math.hypot(g.cx - e.cx, g.cy - e.cy) > e.local.r ) { drawFig(skipCtx, e, f, g, tr.each[i], R, 1, 0); continue; }   // outside the gentle panel: nothing (the draws keep the seeded order)
    const zz = tr.zs[i], size = Math.ceil(Math.hypot(g.sil.w, g.sil.h) * zz * 1.12 + u * 0.08 + 8), [dx, dy] = tr.offs[i];
    const c = e.makeCanvas(Math.max(2, Math.round(size * q)), Math.max(2, Math.round(size * q))), x = ctxLayer(e, c);
    x.setTransform?.(q, 0, 0, q, 0, 0);
    drawFig(x, e, f, { ...g, cx: size / 2, cy: size / 2 }, tr.each[i], R, zz, tr.slices[i]);
    const L0 = { g, canvas: c, x: g.cx + dx - size / 2, y: g.cy + dy - size / 2, size, dx, dy };
    out.push(L0);
    if ( each ) each(L0);
    yield;
  }
  return out;
}
/* a context that draws nothing (keeps the seeded order of a figure that is not shown) */
const skipCtx = new Proxy({}, { get: () => () => {} });
/* ENG24: the arts a plan's drawings will need on this env and do not have yet (held twins, posterised pictures, slice projections, the
   subject's inked figure), as jobs in the order the drawings need them: [() => art]. The walk draws nothing: it runs every drawing's figure
   part on skipCtx with the same seeded draws as paintFigLayers / paintFigs, so the jobs are exactly the arts those will ask for (and a job
   not yet done when its drawing is painted is simply worked out there, as before: the picture is the same either way) */
export function artJobs(e, plan) {
  const jobs = new Map();
  if ( e?.sil && !e._tints?.has("fig") ) { const j = () => figureOf(e); j.g = () => figureOfG(e); jobs.set("fig", j); }
  e._jobs = jobs;
  try {
    for ( const f of plan?.frames ?? [] ) {
      if ( !f?.fig || !FRAMES[f.type] ) continue;
      const ee = e.figLayers ? e : frameEnv(guarded(e), f), tr = figTreat(ee, f);
      if ( !tr ) continue;
      const R = rng((f.seed ^ 0x5bd1e995) >>> 0);
      tr.list.forEach((g, i) => drawFig(skipCtx, ee, f, g, tr.each[i], R, tr.zs[i], tr.slices[i]));
    }
  } finally { delete e._jobs; }
  return [...jobs.values()];
}
/* the outline of a figure as a ring (for the knock-back echoes), cached per figure, colour and width */
function ringOf(e, s, color, wpx) {
  const key = `ring:${color}:${wpx.toFixed(1)}:${s.w.toFixed(0)}x${s.h.toFixed(0)}`, sh = sharedOf(s), sk = skey(s, key);
  if ( sh?.has(sk) ) return sh.get(sk);
  const m = Math.ceil(wpx + 2), c = e.makeCanvas(Math.max(2, Math.round(s.w + 2 * m)), Math.max(2, Math.round(s.h + 2 * m))), x = ctx2d(e, c);
  const tint = alphaTint(e, s, color); if ( !tint ) return null;
  for ( let i = 0; i < 10; i++ ) { const a = (i / 10) * Math.PI * 2; x.drawImage(tint, m + Math.cos(a) * wpx, m + Math.sin(a) * wpx, s.w, s.h); }
  x.globalCompositeOperation = "destination-out"; x.drawImage(tint, m, m, s.w, s.h);
  const out = { c, m };
  if ( sh ) {
    /* BUGFIX4: the key holds the figure's size on THIS screen (it changes with every zoom), so the rings of one picture are kept for its
       last few sizes only (oldest out), not for every zoom of a session */
    let keys = RINGS.get(sh); if ( !keys ) { keys = []; RINGS.set(sh, keys); }
    sh.set(sk, out); keys.push(sk);
    while ( keys.length > RING_KEEP ) sh.delete(keys.shift());
  }
  return out;
}
const RINGS = new WeakMap(), RING_KEEP = 8;

/* ---------- parts shared by several frames ---------- */
/* speed lines along the blow, or focus lines to the subject. Every ink line has a paper keyline and every paper line an ink one, so
   they read on a dark busy scene as on a pale one */
function lines(ctx, e, seed, o = {}) {
  const u = unit(e), D = Math.hypot(e.W, e.H), kw = u * 0.0022;
  const cx = o.cx ?? e.cx, cy = o.cy ?? e.cy;
  const col = o.color ?? INK, key = o.key ?? (col === INK ? PAPER : INK);
  const sec = o.second === null ? null : (o.second ?? PAPER), skey = sec === INK ? PAPER : INK;
  if ( e.dir != null && !o.radial ) {
    const gap = Math.max(e.R * 1.3, u * 0.08) * (o.gap ?? 1);
    fillPolys(ctx, G.speedLines(seed, { cx, cy, ang: e.dir, W: e.W, H: e.H, n: Math.round((o.n ?? 40) * 0.8), gap, fat: (o.fat ?? 1) * 1.35 }), col, key, kw);
    if ( sec ) fillPolys(ctx, G.speedLines(seed + 7, { cx, cy, ang: e.dir, W: e.W, H: e.H, n: Math.round((o.n ?? 40) * 0.4), gap: gap * 1.2, fat: (o.fat ?? 1) * 0.9 }), sec, skey, kw * 0.8);
  } else {
    const rIn = o.rIn ?? Math.max(e.R * 1.7, u * 0.2) * (o.gap ?? 1);
    fillPolys(ctx, G.focusLines(seed, { cx, cy, rIn, rOut: D * 1.05, n: o.n ?? 60, fat: (o.fat ?? 1) * 1.25 }), col, key, kw);
    if ( sec ) fillPolys(ctx, G.focusLines(seed + 7, { cx, cy, rIn: rIn * 1.15, rOut: D * 1.05, n: Math.round((o.n ?? 60) * 0.45), fat: (o.fat ?? 1) * 0.75 }), sec, skey, kw * 0.8);
  }
}
function burst(ctx, e, seed, o = {}) {
  const u = unit(e), x0 = o.cx ?? e.hx, y0 = o.cy ?? e.hy;
  const r = o.flash ? (o.r ?? burstR(e)) : nearFit(e, o.r ?? burstR(e), starReach(e, o), x0, y0);   // SAKUGATOKEN: on the token's surroundings
  const p = G.star(seed, { cx: x0, cy: y0, r, spikes: o.spikes ?? 15, inner: o.inner ?? 0.52, jitter: o.jitter ?? 0.24, stretch: e.dir != null ? (o.stretch ?? 1.25) : 1, ang: e.dir ?? 0, long: o.long ?? 3 });
  const lw = o.lw ?? Math.max(1.2, Math.min(u * 0.006, r * 0.06));
  if ( o.key ) shape(ctx, p, null, o.key, lw + Math.min(u * 0.011, r * 0.1));
  shape(ctx, p, o.fill ?? PAPER, o.stroke ?? INK, lw);
  if ( o.core ) {
    const q = G.star(seed + 3, { cx: o.cx ?? e.hx, cy: o.cy ?? e.hy, r: r * (o.coreK ?? 0.58), spikes: (o.spikes ?? 15) - 3, inner: 0.55, jitter: 0.2, stretch: e.dir != null ? (o.stretch ?? 1.25) : 1, ang: e.dir ?? 0, long: 1 });
    shape(ctx, q, o.core, null, 0);
  }
  return p;
}
function splash(ctx, e, seed, o = {}) {
  const u = unit(e);
  const x0 = o.cx ?? e.hx, y0 = o.cy ?? e.hy;
  const s = G.splat(seed, { cx: x0, cy: y0, r: nearFit(e, o.r ?? burstR(e) * 1.5, SPLAT_REACH, x0, y0), n: o.n ?? 24, ang: e.dir, spread: 0.8 });
  const key = o.key ?? PAPER, kw = u * 0.004;
  discs(ctx, s.blobs, key, kw);
  ctx.beginPath(); for ( const p of s.drops ) path(ctx, p); ctx.lineJoin = "round"; ctx.lineWidth = kw * 2; ctx.strokeStyle = key; ctx.stroke();
  discs(ctx, s.blobs, o.color ?? INK);
  fillPolys(ctx, s.drops, o.color ?? INK);
}
/* the halftone never fills the frame: its outer radius stays inside a disc of a quarter of the picture (a big subject, e.g. a word, would otherwise
   turn the whole frame into the accent colour: a full-field frame the guard does not count) */
export const dotsReach = (e, want) => Math.min(want, Math.sqrt(0.25 * e.W * e.H / Math.PI));
/* SAKUGATOKEN: how far a splat of radius 1 throws (a blob up to 1.25 out plus its own size), and a shock ring with its chunks and ticks */
const SPLAT_REACH = 1.45, RING_REACH = 1.75;
function halftone(ctx, e, seed, o = {}) {
  const u = unit(e), x0 = o.cx ?? e.cx, y0 = o.cy ?? e.cy;
  const r1 = o.whole ? o.r1 : nearFit(e, dotsReach(e, o.r1 ?? burstR(e) * 3.2), 1, x0, y0), r0 = o.whole ? o.r0 : Math.min(o.r0 ?? e.R * 0.9, r1 * 0.45);   // whole: only the (rationed) swap frame
  const d = G.dots(seed, { cx: x0, cy: y0, r0, r1, pitch: o.pitch ?? Math.min(Math.max(9, u * 0.021), Math.max(6, (r1 - r0) * 0.2)), ang: o.all ? null : e.dir, fan: o.fan ?? 1.15 });
  if ( o.under !== null ) discs(ctx, d, o.under ?? INK, 0, u * 0.004, u * 0.004);
  discs(ctx, d, o.color ?? e.tone.a);
}
/* a shock ring: a thick broken band in the accent with ink keylines, chunks thrown off its rim and short ticks running outward */
function ringsOf(ctx, e, seed, o = {}) {
  const u = unit(e), cx = o.cx ?? e.cx, cy = o.cy ?? e.cy, flat = o.flat ?? 1;
  const r = nearFit(e, Math.min(o.r ?? burstR(e) * 1.9, Math.sqrt(0.25 * e.W * e.H / Math.PI)), RING_REACH, cx, cy);
  const list = G.rings(seed, { r, w: Math.min(o.w ?? u * 0.026 * gain(e), r * 0.22), n: o.n ?? 2 });
  const arc = (extra, color) => { ctx.strokeStyle = color; ctx.lineCap = "butt"; for ( const a of list ) { ctx.beginPath(); ctx.lineWidth = Math.max(1, a.w + extra); ctx.ellipse(cx, cy, a.r, a.r * flat, 0, a.a0, a.a1); ctx.stroke(); } };
  arc(Math.min(u * 0.014, r * 0.09), INK); arc(Math.min(u * 0.005, r * 0.035), PAPER); arc(0, o.color ?? e.tone.a);
  const ch = G.chunks(seed + 5, { cx, cy, r: r * 1.08, flat, n: Math.round(10 + 8 * gain(e)), size: Math.min(u * 0.012 * gain(e), r * 0.1) });
  for ( const p of ch.chunks ) shape(ctx, p, INK, PAPER, u * 0.0025);
  fillPolys(ctx, ch.ticks, INK, PAPER, u * 0.002);
}
/* the big burst of a frame-filling drawing: under the guard a saturated red accent moves to the small core, the wide star takes the second colour */
export const bigTone = (e) => (!e.redOk && isRed(e.tone.a) && !isRed(e.tone.b) ? [e.tone.b, e.tone.a] : [e.tone.a, e.tone.b]);
const fieldColor = (e, c) => (!e.redOk && isRed(c) ? (isRed(e.tone.b) ? PAPER : e.tone.b) : c);

/* ---------- the frame types ---------- */
const PAINT = {
  pop(ctx, e, f) {
    const rb = burstR(e), u = unit(e);
    burst(ctx, e, f.seed, { fill: e.tone.a, core: PAPER, key: PAPER });
    const ro = nearFit(e, rb * 2.1, 1, e.hx, e.hy);
    fillPolys(ctx, G.focusLines(f.seed + 1, { cx: e.hx, cy: e.hy, rIn: Math.min(rb * 1.25, ro * 0.5), rOut: ro, n: 18, fat: 0.8 }), INK, PAPER, u * 0.002);
  },
  splat(ctx, e, f) {
    splash(ctx, e, f.seed);
    burst(ctx, e, f.seed + 2, { r: burstR(e) * 0.5, fill: e.tone.a, long: 1 });
  },
  lines(ctx, e, f) { lines(ctx, e, f.seed, { n: 84, fat: 0.8 }); },
  /* the scene in a jagged panel round the blow goes hard black and white (back "bw", clipped by backClip); ink lines inside it and a
     heavy keyline round it: a comic insert panel, local, counted by the guard */
  ink(ctx, e, f) {
    const p = panelPoly(e, f), u = unit(e);
    ctx.save(); ctx.beginPath(); path(ctx, p); ctx.clip();
    lines(ctx, e, f.seed, { n: 40, fat: 1, cx: e.hx, cy: e.hy });
    ctx.restore();
    ctx.beginPath(); path(ctx, p); ctx.lineJoin = "miter"; ctx.miterLimit = 3;
    ctx.lineWidth = u * 0.012; ctx.strokeStyle = PAPER; ctx.stroke();
    ctx.lineWidth = u * 0.006; ctx.strokeStyle = INK; ctx.stroke();
    burst(ctx, e, f.seed + 2, { r: burstR(e) * 0.8, fill: PAPER, key: PAPER, core: e.tone.a });
  },
  slam(ctx, e, f) {
    lines(ctx, e, f.seed, { n: 50, fat: 1.1, color: INK, second: PAPER });
    burst(ctx, e, f.seed + 2, { r: burstR(e) * (e.sil ? 0.55 : 0.9), fill: INK, stroke: PAPER, long: 4 });   // the scene's own negative is the picture: no silhouette over it
  },
  shadow(ctx, e, f) {
    ctx.fillStyle = INK; ctx.fillRect(0, 0, e.W, e.H);
    const k = figUp(e), u = unit(e);
    const [big, small] = bigTone(e);
    const fs = flashStar(e);
    if ( fs ) {
      /* SAKUGASTAR (1.9.28, the owner on 1.9.27's film: «gwiazda za duża»): the black field and its lines are the screen's flash; the star
         is the token's collar (inside nearR, two tones), the focus lines start just past its tips and run off the screen in both tones, so
         the burst still reads across the whole picture while the star itself stays on the token */
      lines(ctx, e, f.seed, { n: 44, fat: 0.85, color: small, key: INK, second: big, radial: true, rIn: fs.lineIn });
      burst(ctx, e, f.seed + 1, { cx: e.cx, cy: e.cy, r: fs.r, fill: big, stroke: PAPER, lw: Math.min(u * 0.005, fs.r * 0.05), core: small, ...FLASH_STAR, flash: true });
    } else {
      lines(ctx, e, f.seed, { n: 30, fat: 0.7, color: small, key: INK, second: null, radial: true, gap: 1.5 * Math.max(1, k * 0.6) });
      const r = Math.max(flashR(e) * 2.1, (e.sil ? Math.max(e.sil.w, e.sil.h) * k * 0.78 : 0));
      /* a subject that is no token (a point, an element): the star the whole screen turns into, as 1.9.26 / 1.9.27 drew it */
      burst(ctx, e, f.seed + 1, { cx: e.cx, cy: e.cy, r, fill: big, stroke: PAPER, lw: u * 0.005, core: e.sil ? small : PAPER, spikes: 19, long: 5, stretch: 1.4, flash: true });
    }
    sil(ctx, e, { color: PAPER, outline: INK, outlineW: u * 0.008, scale: k, art: "bw", own: "inv" });
  },
  glare(ctx, e, f) {
    ctx.fillStyle = PAPER; ctx.fillRect(0, 0, e.W, e.H);
    const k = figUp(e), u = unit(e);
    lines(ctx, e, f.seed, { n: 78, fat: 1.8, color: INK, key: PAPER, second: null, gap: Math.max(1, k * 0.7) });
    if ( !sil(ctx, e, { color: INK, outline: e.tone.a, outlineW: u * 0.007, scale: k, art: "neg", own: "post" }) ) burst(ctx, e, f.seed + 1, { cx: e.cx, cy: e.cy, r: burstR(e) * 1.2, fill: INK, stroke: e.tone.a, long: 4 });
    burst(ctx, e, f.seed + 2, { r: burstR(e) * 0.5, fill: e.tone.a, long: 2 });
  },
  swap(ctx, e, f) {
    const k = figUp(e), u = unit(e), bg = fieldColor(e, e.tone.a);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, e.W, e.H);
    halftone(ctx, e, f.seed, { color: INK, under: null, all: e.dir == null, whole: true, r0: 0, r1: Math.hypot(e.W, e.H) * 0.62, pitch: Math.max(12, u * 0.03), fan: 1.25 });
    lines(ctx, e, f.seed + 1, { n: 34, fat: 1.1, color: PAPER, key: INK, second: null, gap: Math.max(1, k * 0.7) });
    if ( !sil(ctx, e, { color: INK, outline: PAPER, outlineW: u * 0.008, scale: k, art: "neg", own: "ink" }) ) burst(ctx, e, f.seed + 2, { cx: e.cx, cy: e.cy, r: burstR(e) * 1.3, fill: INK, stroke: PAPER, long: 4 });
  },
  window(ctx, e, f) {
    const u = unit(e), ws = windowStar(e), r = ws.r;   // SAKUGASTAR: round a token the star window is its collar; the black field stays the screen's flash
    ctx.fillStyle = INK; ctx.fillRect(0, 0, e.W, e.H);
    if ( ws.near ) lines(ctx, e, f.seed + 9, { n: 40, fat: 0.8, color: fieldColor(e, e.tone.a), key: INK, second: PAPER, radial: true, rIn: ws.lineIn });
    const p = G.star(f.seed, { cx: e.cx, cy: e.cy, r, spikes: 17, inner: 0.6, jitter: ws.jitter, stretch: e.dir != null ? 1.3 : 1, ang: e.dir ?? 0, long: ws.long });
    ctx.save(); ctx.globalCompositeOperation = "destination-out"; ctx.beginPath(); path(ctx, p); ctx.fill(); ctx.restore();
    ctx.beginPath(); path(ctx, p); ctx.lineJoin = "miter"; ctx.miterLimit = 3;
    const ow = ws.near ? Math.min(u * 0.022, r * 0.12) : u * 0.022;   // SAKUGASTAR: a collar-sized window keeps a keyline in proportion
    ctx.lineWidth = ow; ctx.strokeStyle = e.tone.a; ctx.stroke();
    ctx.lineWidth = ow * 0.32; ctx.strokeStyle = PAPER; ctx.stroke();
  },
  /* the figure dragged back along the blow: a swept streak (many close copies make ONE continuous shape, not bars) in two colours with
     an ink keyline, torn by thin dry-brush gaps, the figure itself on its front end */
  smear(ctx, e, f) {
    const u = unit(e), g = gain(e);
    const a = e.dir ?? (((f.seed % 360) * Math.PI) / 180);
    /* SAKUGATOKEN: the streak ends inside the token's surroundings, and no copy is drawn bigger than the token (1.9.26: up to 1.04 x) */
    const len = Math.min(Math.max(e.R * 2.2, u * 0.07) * g, Math.max(nearR(e) - e.R, e.R));
    const back = (k) => ({ x: e.cx - Math.cos(a) * len * k, y: e.cy - Math.sin(a) * len * k });
    const N = 14;
    if ( e.sil ) {
      const sweep = (color, from, to, grow) => { for ( let i = N; i >= 0; i-- ) { const t = from + (to - from) * (i / N), p = back(t); sil(ctx, e, { color, x: p.x, y: p.y, scale: 1 + grow * (1 - t) }); } };
      const kw = u * 0.006;
      ctx.save();
      for ( const [dx, dy] of [[kw, 0], [-kw, 0], [0, kw], [0, -kw]] ) { ctx.save(); ctx.translate(dx, dy); sweep(INK, 1, 0, 0); ctx.restore(); }
      ctx.restore();
      sweep(e.tone.b, 1, 0.35, 0);
      sweep(e.tone.a, 0.55, 0.05, 0);
      /* dry-brush gaps along the streak */
      const gaps = G.speedLines(f.seed + 3, { cx: back(0.55).x, cy: back(0.55).y, ang: a, W: len * 1.1, H: e.R * 2.4, n: 9, gap: 0, fat: 0.45 });
      ctx.save(); ctx.globalCompositeOperation = "destination-out"; fillPolys(ctx, gaps, "#000"); ctx.restore();
      sil(ctx, e, { color: PAPER, outline: INK, outlineW: u * 0.005, art: "bw" });
    } else {
      /* no picture: a tapered streak of ink with an accent core */
      const w = Math.max(e.R, u * 0.03) * g, s = G.streak(f.seed, { x0: back(1).x, y0: back(1).y, x1: e.cx, y1: e.cy, w });
      shape(ctx, s.outer, e.tone.b, INK, u * 0.004); shape(ctx, s.inner, e.tone.a, null, 0);
    }
    lines(ctx, e, f.seed, { n: 18, fat: 0.9, gap: 0.8 });
  },
  tear(ctx, e, f) { PAINT.rip(ctx, e, f); },
  rip(ctx, e, f) {
    const u = unit(e), t = G.tear(f.seed, { cx: e.hx, cy: e.hy, ang: tearAngle(e, f), W: e.W, H: e.H, w: u * 0.04 * gain(e) });
    shape(ctx, t.band, PAPER, INK, u * 0.008);
    splash(ctx, e, f.seed + 1, { r: burstR(e) * 1.2, n: 16 });
  },
  dots(ctx, e, f) {
    halftone(ctx, e, f.seed, { all: e.dir == null });
    burst(ctx, e, f.seed + 2, { r: burstR(e) * 0.9, fill: e.tone.b, core: PAPER, key: PAPER });
  },
  shatter(ctx, e, f) {
    const u = unit(e), c = G.cracks(f.seed, crackOpts(e));
    for ( const p of c.cracks ) shape(ctx, p, PAPER, INK, u * 0.004);
    for ( const p of c.shards ) shape(ctx, p, INK, PAPER, u * 0.004);
    burst(ctx, e, f.seed + 2, { r: burstR(e) * 0.7, fill: e.tone.a, core: PAPER });
  },
  chroma(ctx, e, f) {
    const u = unit(e), d = u * 0.012 * gain(e), a = e.dir ?? 0;
    if ( e.sil && e.chromaBack === false ) {   // only when the scene itself cannot be split (no SVG backdrop filter)
      sil(ctx, e, { color: e.redOk ? "#ff2a4a" : "#c83a34",   /* ENGPINK 1.9.22: a red under the guard line, not pink (was #d0306a) */ x: e.cx - Math.cos(a) * d * 1.6, y: e.cy - Math.sin(a) * d * 1.6, blend: "screen", alpha: 0.85 });
      sil(ctx, e, { color: "#19e0ff", x: e.cx + Math.cos(a) * d * 1.6, y: e.cy + Math.sin(a) * d * 1.6, blend: "screen", alpha: 0.85 });
    }
    lines(ctx, e, f.seed, { n: 30, fat: 0.35, color: PAPER, second: null, gap: 1.3 });
  },
  ring(ctx, e, f) {
    const flat = e.kind === "landing" ? 0.62 : 1;
    ringsOf(ctx, e, f.seed, { flat });
    halftone(ctx, e, f.seed + 1, { all: true, r0: burstR(e) * 2.2, r1: burstR(e) * 3, color: e.tone.b });
  },
  /* what is left when the blow is over: the star's afterimage as a hollow outline, puffs of dust thrown along the blow, specks */
  fade(ctx, e, f) {
    const rb = burstR(e), u = unit(e);
    const star = G.star(f.seed + 4, { cx: e.hx, cy: e.hy, r: nearFit(e, rb * 1.2, starReach(e, { long: 2, stretch: 1.2, jitter: 0.22 }), e.hx, e.hy), spikes: 13, inner: 0.6, jitter: 0.22, stretch: e.dir != null ? 1.2 : 1, ang: e.dir ?? 0, long: 2 });
    ctx.beginPath(); path(ctx, star); ctx.lineJoin = "miter"; ctx.miterLimit = 3;
    ctx.lineWidth = Math.max(2, u * 0.007); ctx.strokeStyle = PAPER; ctx.stroke();
    ctx.lineWidth = Math.max(1, u * 0.003); ctx.strokeStyle = INK; ctx.stroke();
    /* SAKUGATOKEN: the dust, the specks and the afterimage settle on the token's surroundings (a puff reaches its spot plus ~1.4 of its size) */
    const pr = nearFit(e, rb * 1.9, 1.35, e.hx, e.hy), ps = Math.min(rb * 0.26, pr * 0.18), fo = nearFit(e, rb * 3, 1, e.hx, e.hy);
    const pf = G.puffs(f.seed + 2, { cx: e.hx, cy: e.hy, r: pr, ang: e.dir, n: 7, size: ps });
    discs(ctx, pf.flat(), INK, Math.max(1.2, u * 0.003)); discs(ctx, pf.flat(), PAPER);
    fillPolys(ctx, G.focusLines(f.seed, { cx: e.hx, cy: e.hy, rIn: Math.min(rb * 1.6, fo * 0.5), rOut: fo, n: 10, fat: 0.25, thin: true }), INK, PAPER, u * 0.0015);
    const s = G.splat(f.seed + 1, { cx: e.hx, cy: e.hy, r: nearFit(e, rb * 2.4, SPLAT_REACH, e.hx, e.hy), n: 9, ang: e.dir, spread: 1.1 });
    const small = s.blobs.slice(0, -2).map(([x, y, r]) => [x, y, r * 0.5]);
    discs(ctx, small, PAPER, u * 0.003); discs(ctx, small, e.tone.a);
  },
  rest() { /* a beat of nothing (the still drawing of reduced motion waits for the blow's instant) */ },
  /* IMPACT3: the held drawing of the hit: the figures (painted after, by paintFigs) with the struck one's knock-back echoes behind it
     along the blow and flares thrown off the point of contact; the scene untouched */
  fig(ctx, e, f) {
    const u = unit(e), g = gain(e), R = rng(f.seed);
    const tgt = starOf(e);   // IMPACT5: the cut's star (the struck figure, else the attacker), at its cut-in size and place
    const tr = figTreat(e, f), ti = tr ? tr.list.indexOf(tgt) : -1, S = ti >= 0 ? tr.zs[ti] : 1, [ox, oy] = ti >= 0 ? tr.offs[ti] : [0, 0];
    /* knock-back echoes: the struck figure's outline twice behind it along the blow, fading (thin outlines in the accent and in ink;
       not in the gentle panel) */
    if ( tgt && e.dir != null && tr && !e.local ) {
      const s = tgt.sil, wpx = Math.max(1.5, Math.min(s.w, s.h) * 0.03);
      const d = Math.min(Math.max(s.w, s.h) * S * 0.28 * g, Math.max(0, (nearR(e) - Math.max(s.w, s.h) / 2 - wpx * 3) / 2));   // SAKUGATOKEN: the echoes stay near
      const ra = ringOf(e, s, rimColor(e), wpx), rk = ringOf(e, s, INK, wpx * 1.8);
      for ( const [k, al] of [[2, 0.45], [1, 0.8]] ) {
        const x = tgt.cx + ox + Math.cos(e.dir) * d * k, y = tgt.cy + oy + Math.sin(e.dir) * d * k;
        ctx.save(); ctx.globalAlpha = al; ctx.translate(x, y); if ( S > 1 ) ctx.scale(S, S); ctx.rotate(s.rot ?? 0);
        if ( rk ) ctx.drawImage(rk.c, -s.w / 2 - rk.m, -s.h / 2 - rk.m);
        if ( ra ) ctx.drawImage(ra.c, -s.w / 2 - ra.m, -s.h / 2 - ra.m);
        ctx.restore();
      }
    }
    /* flares: wedges thrown off the point of contact, outward from the figure (ink with a paper keyline, an accent core) */
    const R0 = Math.max(e.R, u * 0.03);
    const out = Math.hypot(e.hx - e.cx, e.hy - e.cy) > 1 ? Math.atan2(e.hy - e.cy, e.hx - e.cx) : e.dir != null ? e.dir + Math.PI : R.f(0, Math.PI * 2);
    const n = 6 + Math.min(6, Math.round((Number.isFinite(e.step) ? e.step : 3) * 1.2));
    const ink = [], acc = [];
    const flareMax = nearFit(e, Infinity, 1, e.hx, e.hy);   // SAKUGATOKEN: a flare ends inside the token's surroundings
    for ( let i = 0; i < n; i++ ) {
      const a = out + R.f(-1.25, 1.25), len = Math.min(R0 * R.f(0.7, 1.9) * g, flareMax), wd = R0 * R.f(0.06, 0.14);
      const x0 = e.hx + Math.cos(a) * R0 * 0.1, y0 = e.hy + Math.sin(a) * R0 * 0.1, px = -Math.sin(a), py = Math.cos(a);
      const tri = [x0 + px * wd, y0 + py * wd, x0 - px * wd, y0 - py * wd, x0 + Math.cos(a) * len, y0 + Math.sin(a) * len];
      ink.push(tri);
      if ( i % 2 === 0 ) acc.push([x0 + px * wd * 0.45, y0 + py * wd * 0.45, x0 - px * wd * 0.45, y0 - py * wd * 0.45, x0 + Math.cos(a) * len * 0.62, y0 + Math.sin(a) * len * 0.62]);
    }
    fillPolys(ctx, ink, INK, PAPER, u * 0.0028);
    fillPolys(ctx, acc, rimColor(e));
    burst(ctx, e, f.seed + 2, { r: burstR(e) * 0.42, fill: PAPER, stroke: INK, spikes: 11, long: 2 });
  },
  /* the cracks and shards of `shatter` with the scene left alone (a later drawing of a hit, after the flashes are spent) */
  cracks(ctx, e, f) {
    const u = unit(e), c = G.cracks(f.seed, crackOpts(e));
    for ( const p of c.cracks ) shape(ctx, p, PAPER, INK, u * 0.004);
    for ( const p of c.shards ) shape(ctx, p, INK, PAPER, u * 0.004);
  }
};
const tearAngle = (e, f) => e.dir ?? ((f.seed % 180) * Math.PI) / 180;
/* the cracks of shatter / cracks: 1.9.26 ran them out to 9 token radii (half the view's short side); SAKUGATOKEN holds them to the token's
   surroundings (a crack runs out to 1.25 x r and wanders), their width with them */
function crackOpts(e) {
  const u = unit(e), r = nearFit(e, floorOf(e, 0.5, 9) * gain(e), 1.3, e.hx, e.hy);
  return { cx: e.hx, cy: e.hy, r, w: Math.min(Math.min(u * 0.022, Math.max(e.R > 0 ? e.R * 0.4 : u, u * 0.008)) * gain(e), Number.isFinite(nearR(e)) ? r * 0.12 : Infinity), n: 10 };
}

/* the gentle variant's panel: a jagged star of at most LIMITS.localArea of the viewport round the subject */
export const panelOf = (e, f) => G.star(f.seed + 11, { cx: e.cx, cy: e.cy, r: e.local.r, spikes: 14, inner: 0.72, jitter: 0.12, stretch: 1, ang: 0, long: 0 });
/* the panel of a drawing that changes the scene only round the blow (`local` frames: ink, shatter): never more than localArea */
/* SAKUGATOKEN: round a struck token the panel is part of its surroundings (a jagged star of jitter 0.14, stretched 1.12 along the blow) */
export const localPanelR = (e) => nearFit(e, Math.min(Math.sqrt((LIMITS.localArea * e.W * e.H) / Math.PI), Math.max(e.R * 2.4, floorOf(e, 0.17, 5)) * gain(e)), 1.14 * (e.dir != null ? 1.12 : 1));
export const panelPoly = (e, f) => (e.local ? panelOf(e, f) : G.star(f.seed + 13, { cx: e.cx, cy: e.cy, r: localPanelR(e), spikes: 13, inner: 0.74, jitter: 0.14, stretch: e.dir != null ? 1.12 : 1, ang: e.dir ?? 0, long: 0 }));

/* the part of the picture whose scene is changed by the drawing's `back` (a polygon for the player's clip, null = all of it) */
export function backClip(e, f) {
  if ( !f.back ) return null;
  if ( e.local ) return panelOf(e, f);
  if ( f.back === "split" ) return G.tear(f.seed, { cx: e.hx, cy: e.hy, ang: tearAngle(e, f), W: e.W, H: e.H, w: unit(e) * 0.04 * gain(e) }).sideA;
  if ( FRAMES[f.type]?.local ) return panelPoly(e, f);
  return null;
}

/* under the guard every colour a drawing uses is red-safe: a saturated red accent is drawn as a deep crimson (LIMITS.redArea) */
function guarded(e) {
  if ( e.redOk ) return e;
  if ( !isRed(e.tone?.a) && !isRed(e.tone?.b) ) return e;
  e._tints ??= new Map();
  return (e._safe ??= Object.assign(Object.create(e), { tone: { a: safeColor(e.tone.a), b: safeColor(e.tone.b) } }));
}
/* paint one drawing; returns false when the type is unknown */
export function paintFrame(ctx, e0, f) {
  const fn = PAINT[f.type];
  if ( !fn || !FRAMES[f.type] ) return false;
  const e = frameEnv(guarded(e0), f);   // IMPACT5: the ink round the cut-in
  ctx.save();
  if ( e.local ) {
    const p = panelOf(e, f);
    ctx.beginPath(); path(ctx, p); ctx.clip();
    fn(ctx, e, f);
    paintFigs(ctx, e, f);
    ctx.restore(); ctx.save();
    if ( f.back ) { ctx.beginPath(); path(ctx, p); ctx.lineJoin = "miter"; ctx.miterLimit = 3; ctx.lineWidth = unit(e) * 0.008; ctx.strokeStyle = INK; ctx.stroke(); }
  } else { fn(ctx, e, f); paintFigs(ctx, e, f); }
  ctx.restore();
  return true;
}
/* ANIME (1.9.43): the hand-drawn critical's drawings are the graphics card's (anime-gl.mjs); painted here each is its 2D twin */
for ( const t in FRAMES ) if ( FRAMES[t].twin ) PAINT[t] = PAINT[FRAMES[t].twin];
export const PAINTERS = Object.keys(PAINT);

/* ---------- LEADSTEP (1.9.30): a drawing's calls written down in one step, rastered in the next ----------
   deferCtx(ctx) gives the painters a stand-in context that only writes the calls down (in order: methods and property sets); replayG()
   then makes exactly those calls on the real context, all of them, in one go (the player reads one pixel after it: the raster). The real
   context gets the same calls in the same order with nothing in between: the same pixels. Anything that READS the context (a property,
   getImageData, measureText, isPointInPath, getTransform) first plays every call written so far, so a painter always reads the real state.
   Why not a few calls per step: live (Chrome 2D, software canvas) a raster in the middle of a drawing changed its pixels wherever it fell
   (between a path's strokes, between a rotated figure's blits; also a drawing rastered by strips under a clip, and one rastered on a worker's
   OffscreenCanvas): of 171 drawings checked only cuts between top-level pieces held, and those did not make the costly piece cheaper (the
   black frame's 24 paper-ring blits of a cut-in figure: one piece of 5-7 ms). So the raster of one drawing stays one step (impact/README.md
   "LEADSTEP"); what moved out of it is the art and the painters' own work (the first step) and the figure layers (a step each). */
const READ_OPS = new Set(["getImageData", "measureText", "isPointInPath", "isPointInStroke", "getTransform", "getLineDash", "getContextAttributes", "isContextLost"]);
const PURE_OPS = new Set(["createLinearGradient", "createRadialGradient", "createConicGradient", "createPattern", "createImageData"]);
export const deferStats = { reads: 0 };
export function deferCtx(ctx) {
  const ops = [];   // flat: name, args | value, kind (0 call, 1 set)
  let at = 0;
  const playAll = () => { for ( ; at < ops.length; at += 3 ) { const k = ops[at]; if ( ops[at + 2] ) ctx[k] = ops[at + 1]; else ctx[k](...ops[at + 1]); } };
  const fns = new Map();
  const proxy = new Proxy(ctx, {
    get(t, k) {
      const v = t[k];
      if ( typeof v === "function" ) {
        if ( PURE_OPS.has(k) ) return v.bind(t);
        if ( READ_OPS.has(k) ) return (...a) => { deferStats.reads++; playAll(); return v.apply(t, a); };
        let fn = fns.get(k);
        if ( !fn ) { fn = (...a) => { ops.push(k, a, 0); }; fns.set(k, fn); }
        return fn;
      }
      if ( ops.length > at ) { deferStats.reads++; playAll(); }
      return t[k];
    },
    set(t, k, v) { ops.push(k, v, 1); return true; }
  });
  // eslint-disable-next-line require-yield
  function* replayG() { playAll(); }
  return { ctx: proxy, ops, replayG, playAll, get pending() { return (ops.length - at) / 3; } };
}
