import { sceneConfig } from "./config.mjs";
import { dotsCfg, paintDots } from "./dots.mjs";
import { CL, INK, SC, clamp } from "./districts.mjs";

/*
 * Split from districts.mjs (cleanup C7, MM-25): the districts' geometry (Clipper unions, simplification, label spot) and their bake
 * into the look and silhouette textures. No state of the scene: districts.mjs calls it and re-exports readForm.
 */

/* ------------------------------------------------------------------ geometry */

const toPath = (flat) => { const p = []; for ( let i = 0; i < flat.length; i += 2 ) p.push({ X: Math.round(flat[i] * SC), Y: Math.round(flat[i + 1] * SC) }); return p; };
const fromPath = (p) => { const f = []; for ( const q of p ) f.push(Math.round(q.X / SC), Math.round(q.Y / SC)); return f; };

function dp(pts, tol) {
  if ( pts.length < 3 ) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while ( stack.length ) {
    const [a, b] = stack.pop();
    let max = 0, idx = -1;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    for ( let i = a + 1; i < b; i++ ) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if ( d > max ) { max = d; idx = i; }
    }
    if ( max > tol && idx > 0 ) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

function simplifyRing(flat, tol) {
  const pts = []; for ( let i = 0; i < flat.length; i += 2 ) pts.push([flat[i], flat[i + 1]]);
  if ( pts.length < 3 ) return null;
  // a closed ring has identical ends, which breaks Douglas-Peucker: split at the point farthest from the start
  let k = 1, far = -1;
  pts.forEach((p, i) => { const d = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]); if ( d > far ) { far = d; k = i; } });
  const a = dp(pts.slice(0, k + 1), tol), b = dp(pts.slice(k).concat([pts[0]]), tol);
  const out = a.concat(b.slice(1, -1));
  return out.length >= 3 ? out.flat() : null;
}

/** A brush stroke (polyline of world points) to polygon paths. */
function strokePaths(pts, r) {
  const C = CL(), co = new C.ClipperOffset(2, 0.6 * SC);
  let path = pts.map(([x, y]) => ({ X: Math.round(x * SC), Y: Math.round(y * SC) }));
  if ( path.length === 1 ) path = [path[0], { X: path[0].X + SC, Y: path[0].Y }];
  co.AddPath(path, C.JoinType.jtRound, C.EndType.etOpenRound);
  const sol = new C.Paths();
  co.Execute(sol, r * SC);
  return sol;
}

function boolean(type, subj, clip) {
  const C = CL(), c = new C.Clipper(), sol = new C.Paths();
  c.AddPaths(subj, C.PolyType.ptSubject, true); c.AddPaths(clip, C.PolyType.ptClip, true);
  c.Execute(type, sol, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
  return sol;
}

/** Clean, simplify and convert Clipper paths to small flat rings. */
function finish(paths) {
  const C = CL(), S = canvas.grid.size;
  let cleaned = C.Clipper.SimplifyPolygons(paths, C.PolyFillType.pftNonZero);
  cleaned = C.Clipper.CleanPolygons(cleaned, SC * 0.8);
  let tol = S * 0.035, rings;
  for ( let tries = 0; tries < 4; tries++, tol *= 1.6 ) {
    rings = cleaned.filter((p) => Math.abs(C.Clipper.Area(p)) / (SC * SC) > (S * 0.25) ** 2)
      .map((p) => simplifyRing(fromPath(p), tol)).filter(Boolean);
    if ( rings.reduce((n, r) => n + r.length / 2, 0) <= 220 ) break;
  }
  return rings;
}

function pointInRings(x, y, rings) {
  let inside = false;
  for ( const r of rings ) {
    for ( let i = 0, j = r.length - 2; i < r.length; j = i, i += 2 ) {
      const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
      if ( (yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi ) inside = !inside;
    }
  }
  return inside;
}
const bboxOf = (rings) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for ( const r of rings ) for ( let i = 0; i < r.length; i += 2 ) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  return { x0, y0, x1, y1 };
};

/** Approximate pole of inaccessibility (the label spot): coarse grid, pick the inside point farthest from every edge. */
function labelSpot(rings, bb) {
  const N = 26, w = bb.x1 - bb.x0, h = bb.y1 - bb.y0;
  let best = { x: (bb.x0 + bb.x1) / 2, y: (bb.y0 + bb.y1) / 2, d: -1 };
  for ( let i = 0; i <= N; i++ ) for ( let j = 0; j <= N; j++ ) {
    const x = bb.x0 + (w * i) / N, y = bb.y0 + (h * j) / N;
    if ( !pointInRings(x, y, rings) ) continue;
    let d = Infinity;
    for ( const r of rings ) for ( let k = 0, m = r.length - 2; k < r.length; m = k, k += 2 ) {
      const ax = r[m], ay = r[m + 1], bx = r[k], by = r[k + 1], dx = bx - ax, dy = by - ay;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    if ( d > best.d ) best = { x, y, d };
  }
  return best;
}

/* ------------------------------------------------------------------ baking */

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hashStr = (s) => { let h = 7; for ( const c of s ) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };

function chaikin(pts, n) {
  for ( let k = 0; k < n; k++ ) {
    const out = [];
    for ( let i = 0; i < pts.length; i++ ) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    pts = out;
  }
  return pts;
}

let noisePattern;
function noiseCanvas() {
  if ( noisePattern ) return noisePattern;
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const ctx = c.getContext("2d"), img = ctx.createImageData(128, 128), r = rng(5);
  for ( let i = 0; i < img.data.length; i += 4 ) {
    const v = r() < 0.5 ? 255 : 0;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = (r() ** 2) * 60;
  }
  ctx.putImageData(img, 0, 0);
  return (noisePattern = c);
}

/** Per-district value, else the scene default, else the built-in default (0 and "" are real values, never "missing"). */
const pick = (v, fallback) => (v === undefined || v === null || (typeof v === "number" && Number.isNaN(v))) ? fallback : v;
const DKEYS = { opacity: "districtOpacity", ink: "districtInk", inkOpacity: "districtInkOpacity", inkWidth: "districtInkWidth", inkColor: "districtInkColor" };
function look(d) {
  const sc = sceneConfig(canvas.scene);
  return {
    opacity: clamp(Number(pick(d.opacity, sc.districtOpacity)), 0, 1),
    ink: pick(d.ink, sc.districtInk),                       // "ink" | "match" | "custom"
    inkColor: pick(d.inkColor, sc.districtInkColor),
    inkOpacity: clamp(Number(pick(d.inkOpacity, sc.districtInkOpacity)), 0, 1),
    inkWidth: clamp(Number(pick(d.inkWidth, sc.districtInkWidth)), 0.2, 4)
  };
}
/** Read a dialog form including custom elements (range-picker, color-picker), which FormData silently omits. */
export function readForm(form) {
  const out = {};
  for ( const el of form.querySelectorAll("[name]") ) {
    if ( el.type === "checkbox" ) out[el.name] = el.checked;
    else if ( el.type === "radio" ) { if ( el.checked ) out[el.name] = el.value; }
    else out[el.name] = el.value;
  }
  return out;
}
const isNone = (c) => !c || c === "none";
const mix = (hex, to, t) => {
  const a = Color.from(hex), b = Color.from(to);
  return `rgb(${[0, 1, 2].map((i) => Math.round(a.rgb[i] * 255 * (1 - t) + b.rgb[i] * 255 * t)).join(",")})`;
};

/** Texture resolution for a halftone district: follows the zoom (crisp dots when zoomed in), capped by texture size and memory. */
function dotRes(w, h) {
  const z = canvas.stage?.scale?.x ?? 1, dpr = window.devicePixelRatio || 1;
  const r = clamp(2 ** Math.ceil(Math.log2(Math.max(0.5, z * dpr))), 1, 4);
  return Math.max(0.25, Math.min(r, 4096 / Math.max(w, h), Math.sqrt(16e6 / (w * h))));
}

/** Bake a district into {look, silhouette} canvases. */
function bake(d) {
  const S = canvas.grid.size, rnd = rng(hashStr(d.id));
  const rings = d.rings.map((flat) => {
    let pts = []; for ( let i = 0; i < flat.length; i += 2 ) pts.push([flat[i], flat[i + 1]]);
    return chaikin(pts, 3);
  });
  const flatBB = bboxOf(rings.map((r) => r.flat()));
  const pad = S * 0.4, w = flatBB.x1 - flatBB.x0 + pad * 2, h = flatBB.y1 - flatBB.y0 + pad * 2;
  const res = d.fill === "dots" ? dotRes(w, h) : Math.min(2, 2048 / Math.max(w, h));
  // the silhouette is a soft blurred blob (hover highlight, map-hover mask): it never needs more than the plain districts' 2x,
  // even when a halftone look follows the zoom up to 4x (a 4x silhouette was up to 64 MB of texture for nothing)
  const silRes = Math.min(res, 2);
  const mk = (r = res) => { const c = document.createElement("canvas"); c.width = Math.ceil(w * r); c.height = Math.ceil(h * r); const x = c.getContext("2d"); x.scale(r, r); x.translate(-flatBB.x0 + pad, -flatBB.y0 + pad); x.lineCap = x.lineJoin = "round"; return x; };
  const path = (ctx, jitter = 0, seed = 0) => {
    ctx.beginPath();
    const r2 = rng(hashStr(d.id) + seed);
    for ( const ring of rings ) {
      const ph = [r2() * 6.28, r2() * 6.28];
      ring.forEach(([x, y], i) => {
        const j = jitter ? jitter * (Math.sin(i * 0.37 + ph[0]) * 0.7 + Math.sin(i * 0.91 + ph[1]) * 0.3) : 0;
        const nx = x + j, ny = y + j * 0.8;
        i ? ctx.lineTo(nx, ny) : ctx.moveTo(nx, ny);
      });
      ctx.closePath();
    }
  };
  const none = isNone(d.color), col = none ? INK : d.color, op = 1, L = look(d);
  const dotsFill = d.fill === "dots", DC = dotsFill ? dotsCfg(d) : null;

  // look
  const ctx = mk();
  if ( !none ) {   // a district without colour has no tint at all: only its ink, hatching and label
    path(ctx);
    ctx.globalAlpha = (dotsFill ? DC.tint : 0.5) * op; ctx.fillStyle = col; ctx.fill("evenodd"); ctx.globalAlpha = 1;
    // feathered inner glow
    ctx.save(); path(ctx); ctx.clip("evenodd");
    try { ctx.filter = `blur(${S * 0.12}px)`; } catch {}
    ctx.strokeStyle = col; ctx.globalAlpha = (dotsFill ? 0 : 0.85) * op; ctx.lineWidth = S * 0.34; path(ctx); ctx.stroke(); ctx.restore();
  }
  // fill treatment
  if ( d.fill === "hatch" ) {
    ctx.save(); path(ctx); ctx.clip("evenodd");
    ctx.strokeStyle = mix(col, INK, 0.45); ctx.globalAlpha = 0.34 * op; ctx.lineWidth = S * 0.022;
    const step = S * 0.15, W = flatBB.x1 - flatBB.x0 + pad * 2;
    for ( let o = -(h); o < W + h; o += step ) {
      ctx.beginPath(); ctx.moveTo(flatBB.x0 - pad + o + (rnd() - 0.5) * 2, flatBB.y0 - pad); ctx.lineTo(flatBB.x0 - pad + o - h + (rnd() - 0.5) * 2, flatBB.y1 + pad); ctx.stroke();
    }
    ctx.restore();
  } else if ( dotsFill ) {
    paintDots(ctx, { pathOn: (c) => path(c), bb: flatBB, S, color: col, none, cfg: DC, dark: mix(col, INK, 0.45) });
  } else if ( d.fill === "paper" ) {
    ctx.save(); path(ctx); ctx.clip("evenodd");
    ctx.globalAlpha = 0.55 * op; ctx.fillStyle = ctx.createPattern(noiseCanvas(), "repeat"); ctx.fillRect(flatBB.x0 - pad, flatBB.y0 - pad, w, h);
    ctx.restore();
  }
  // wobbly inked border: two jittered passes, slightly offset from the fill like the pin outline (skipped for "none")
  if ( d.border !== "none" ) {
    const ink = L.ink === "custom" ? (L.inkColor || INK) : L.ink === "match" ? (none ? INK : mix(col, INK, 0.55)) : INK;
    ctx.globalAlpha = 0.95 * L.inkOpacity; ctx.strokeStyle = ink;
    if ( d.border === "dashed" ) ctx.setLineDash([S * 0.2, S * 0.12]);
    ctx.lineWidth = S * 0.075 * L.inkWidth; path(ctx, S * 0.012, 1); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 0.55 * L.inkOpacity; ctx.lineWidth = S * 0.03 * L.inkWidth;
    if ( d.border === "dashed" ) ctx.setLineDash([S * 0.12, S * 0.2]);
    path(ctx, S * 0.02, 2); ctx.stroke();

  }

  // silhouette (for the highlight layer): soft white blob
  const sil = mk(silRes);
  try { sil.filter = `blur(${S * 0.05 * silRes / res}px)`; } catch {}     // canvas pixels: the same blur on the map as before
  sil.fillStyle = "#fff"; path(sil); sil.fill("evenodd");
  return { look: ctx.canvas, sil: sil.canvas, x: flatBB.x0 - pad, y: flatBB.y0 - pad, res, silRes, w, h };
}

// (for districts.mjs and its other parts)
export { toPath, strokePaths, boolean, finish, pointInRings, bboxOf, labelSpot, look, isNone, dotRes, bake };
