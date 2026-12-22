/* LETR impact frames: the FIGURE of a token picture for the hand-drawn critical (ANIME, 1.9.43). Pure: RGBA in, a soft mask and an ink map
   out; no DOM, no Foundry, no other module, no file of its own. The effect never knows WHAT is on a token, so there is no treatment by kind,
   only a simple cut that holds for any art:
     - a picture with a transparent ground is its own figure;
     - on a round coin the RING is measured (the colour edge that runs round the centre) and dropped, and a FLAT ground inside it is let go
       by a flood from the rim; where that gives no clear figure (a painted ground) the round picture stays;
     - a coin whose art breaks out over its ring (a head, a fist) stays whole, ring and all: half a figure is worse than a coin.
   Runs in steps (generators: the page's idle moments), on a picture of at most SIDE px a side (a caller's `detail`: SIDE_MAX). */
export const SIDE = 224, SIDE_MAX = 640;   // SIDE_MAX (1.9.46): a picture shown as large as the view (a portrait) may ask for a finer one
const STEP = 4095, NA = 120, NR = 60;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

/* a box blur of radius r (running sums) */
function* boxG(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h), n = 2 * r + 1;
  for ( let y = 0; y < h; y++ ) {
    let s = 0; const o = y * w;
    for ( let k = -r; k <= r; k++ ) s += src[o + Math.max(0, Math.min(w - 1, k))];
    for ( let x = 0; x < w; x++ ) { tmp[o + x] = s / n; s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)]; }
    if ( (y & 63) === 63 ) yield;
  }
  for ( let x = 0; x < w; x++ ) {
    let s = 0;
    for ( let k = -r; k <= r; k++ ) s += tmp[Math.max(0, Math.min(h - 1, k)) * w + x];
    for ( let y = 0; y < h; y++ ) { out[y * w + x] = s / n; s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
    if ( (x & 63) === 63 ) yield;
  }
  return out;
}
/* the parts of a binary map smaller than `share` of its biggest part are dropped (in place) */
function* partsG(m, w, share) {
  const id = new Int32Array(m.length), size = [0], q = [];
  let ops = 0;
  for ( let s = 0; s < m.length; s++ ) {
    if ( !m[s] || id[s] ) continue;
    const k = size.length; size.push(0); id[s] = k; q.push(s);
    while ( q.length ) {
      if ( !(++ops & STEP) ) yield;
      const i = q.pop(), x = i % w; size[k]++;
      for ( const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w < m.length ? i + w : -1] ) if ( j >= 0 && m[j] && !id[j] ) { id[j] = k; q.push(j); }
    }
  }
  const big = Math.max(...size);
  for ( let i = 0; i < m.length; i++ ) if ( m[i] && size[id[i]] < big * share ) m[i] = 0;
}
/* a round coin? -> { R (its radius), r0 (the inside edge of its ring, or its own edge without one), ring, at(k, r) } | null */
function coinOf(d, w, h) {
  const cx = w / 2, cy = h / 2, M = Math.min(w, h) / 2, dirs = Array.from({ length: NA }, (_, k) => [Math.cos(k / NA * Math.PI * 2), Math.sin(k / NA * Math.PI * 2)]);
  const px = (k, r) => { const x = Math.floor(cx + dirs[k][0] * r), y = Math.floor(cy + dirs[k][1] * r); return x < 0 || y < 0 || x >= w || y >= h ? -1 : (y * w + x) * 4; };
  const solid = (k, r) => { const i = px(k, r); return i >= 0 && d[i + 3] > 128; };
  /* its own edge: the outermost opaque radius most directions share; and full inside (a cut-out figure leaves gaps) */
  const outs = dirs.map((_, k) => { let r = M * 1.41; while ( r > 0 && !solid(k, r) ) r -= 1; return r / M; });
  let R = 0, best = 0, full = 0;
  for ( let r = 0.55; r <= 1.01; r += 0.01 ) { const n = outs.filter((o) => Math.abs(o - r) < 0.025).length; if ( n > best ) { best = n; R = r * M; } }
  if ( best < NA * 0.5 ) return null;
  for ( let k = 0; k < NA; k++ ) for ( const q of [0.6, 0.75, 0.88] ) if ( solid(k, R * q) ) full++;
  if ( full < NA * 3 * 0.93 ) return null;
  const at = (k, r) => { const i = Math.max(0, px(k, r)); return [d[i], d[i + 1], d[i + 2]]; };
  const rAt = (j) => R * (0.62 + 0.36 * j / (NR - 1)), edge = [0];
  for ( let j = 1; j < NR - 1; j++ ) {
    const m = dirs.map((_, k) => { const p = at(k, rAt(j) - R * 0.02), q = at(k, rAt(j) + R * 0.02); return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]); }).sort((x, y) => x - y);
    edge.push(m[Math.floor(NA * 0.35)]);
  }
  edge.push(0);
  const top = Math.max(...edge);
  if ( top < 26 ) return { R, r0: R * 0.985, ring: false, at };
  let j = 1; while ( edge[j] < Math.max(24, top * 0.5) ) j++;   // the innermost clear edge (a ring has lines of its own further out)
  while ( edge[j + 1] > edge[j] ) j++;
  return { R, r0: rAt(j) - R * 0.02, ring: true, at };
}
/* -> { mask (0..255, soft edge), cut (the figure stands without its ground), kind: "alpha" | "coin" | "empty" } */
export function* cutFigureG(d, w, h) {
  const n = w * h, mask = new Uint8ClampedArray(n);
  let on = 0; for ( let i = 0; i < n; i++ ) if ( d[i * 4 + 3] > 40 ) on++;
  if ( !on ) return { mask, kind: "empty", cut: false };
  const C = coinOf(d, w, h); yield;
  if ( !C ) { for ( let i = 0; i < n; i++ ) mask[i] = d[i * 4 + 3]; return { mask, kind: "alpha", cut: on / n < 0.93 }; }
  const { R, r0 } = C, cx = w / 2, cy = h / 2, rad = (i) => Math.hypot((i % w) + 0.5 - cx, ((i / w) | 0) + 0.5 - cy);
  /* how much of the ring is painted over: what differs from the ring's usual colour at its radius, or stands out past the coin's edge */
  let over = 0, tried = 0, out = 0;
  for ( let j = 0; j < 8 && C.ring; j++ ) {
    const v = Array.from({ length: NA }, (_, k) => C.at(k, r0 + (R - r0) * (j + 1) / 9)), med = [0, 1, 2].map((c) => v.map((p) => p[c]).sort((a, b) => a - b)[NA >> 1]);
    for ( const p of v ) { tried++; if ( Math.abs(p[0] - med[0]) + Math.abs(p[1] - med[1]) + Math.abs(p[2] - med[2]) > 190 ) over++; }
  }
  for ( let i = 0; i < n; i += 3 ) if ( d[i * 4 + 3] > 128 && rad(i) > R * 1.05 ) out++;
  if ( over > tried * 0.07 || out * 3 > R * R * 0.012 ) { for ( let i = 0; i < n; i++ ) mask[i] = d[i * 4 + 3]; return { mask, kind: "whole", cut: false, over: over / tried }; }
  /* the ground is looked for in a softened picture: a dot screen or a paper grain does not hold the flood */
  const B = []; for ( let c = 0; c < 3; c++ ) { const v = new Float32Array(n); for ( let i = 0; i < n; i++ ) v[i] = d[i * 4 + c]; yield; B.push(yield* boxG(v, w, h, 2)); }
  const gap = (i, a, b, c) => Math.abs(B[0][i] - a) + Math.abs(B[1][i] - b) + Math.abs(B[2][i] - c);
  const m = new Uint8Array(n), bg = new Uint8Array(n), q = [];
  for ( let i = 0; i < n; i++ ) {
    if ( !(i & STEP) ) yield;
    if ( d[i * 4 + 3] <= 40 ) continue;
    const r = rad(i);
    if ( r <= r0 ) { m[i] = 1; if ( r > r0 * 0.88 ) q.push(i); }
  }
  /* the ground: from the colour most of the rim's upper part shares, through pixels near it and near their neighbour */
  const H = new Map(), key = (i) => (B[0][i] >> 5) * 64 + (B[1][i] >> 5) * 8 + (B[2][i] >> 5);
  for ( const i of q ) if ( i / w < cy + r0 * 0.3 ) { const k = key(i), a = H.get(k) ?? [0, 0, 0, 0]; a[0]++; for ( let c = 0; c < 3; c++ ) a[c + 1] += B[c][i]; H.set(k, a); }
  const g = [...H.values()].sort((a, b) => b[0] - a[0])[0] ?? [1, 0, 0, 0], far = (i) => gap(i, g[1] / g[0], g[2] / g[0], g[3] / g[0]);
  const st = q.filter((i) => far(i) < 110); for ( const i of st ) bg[i] = 1;
  let ops = 0;
  while ( st.length ) {
    if ( !(++ops & STEP) ) yield;
    const i = st.pop(), x = i % w;
    for ( const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w < n ? i + w : -1] ) {
      if ( j < 0 || bg[j] || !m[j] || rad(j) > r0 || far(j) > 170 ) continue;
      if ( gap(j, B[0][i], B[1][i], B[2][i]) < 26 ) { bg[j] = 1; st.push(j); }
    }
  }
  let gn = 0, flat = 0; const mean = [0, 0, 0];
  for ( let i = 0; i < n; i++ ) if ( bg[i] ) { gn++; for ( let c = 0; c < 3; c++ ) mean[c] += B[c][i]; }
  for ( let i = 0; i < n; i++ ) if ( bg[i] ) flat += gap(i, mean[0] / gn, mean[1] / gn, mean[2] / gn);
  const f = new Uint8Array(n); let inside = 0, fig = 0, mid = 0, midAll = 0;
  for ( let i = 0; i < n; i++ ) { f[i] = m[i] && !bg[i] ? 1 : 0; const r = rad(i); if ( r <= r0 ) { inside++; fig += f[i]; if ( r < r0 * 0.4 ) { midAll++; mid += f[i]; } } }
  const cut = flat < gn * 38 && fig > inside * 0.14 && fig < inside * 0.86 && mid > midAll * 0.6;   // a flat ground, a clear figure standing in the middle
  if ( cut ) yield* partsG(f, w, 0.15); else f.set(m);
  const s = yield* boxG(Float32Array.from(f), w, h, 1);
  for ( let i = 0; i < n; i++ ) mask[i] = 255 * clamp((s[i] - 0.5) * 2.2 + 0.5);
  return { mask, kind: "coin", cut, share: +(fig / inside).toFixed(3), flat: flat / gn, over: over / tried, r: r0, ring: C.ring };
}
/* the figure's light and dark for one-bit ink: its own contrast stretched (a dark painting and a pale one ink alike) and its lines
   sharpened, so that a threshold keeps the face. -> bytes, the middle tone at 107 */
export function* inkMapG(d, mask, w, h, flat = false) {
  const n = w * h, L = new Float32Array(n), hist = new Uint32Array(256); let c = 0;
  for ( let i = 0; i < n; i++ ) { L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; if ( mask[i] > 128 ) { hist[L[i] | 0]++; c++; } if ( !(i & STEP) ) yield; }
  const pc = (q) => { let s = 0; for ( let k = 0; k < 256; k++ ) { s += hist[k]; if ( s >= c * q ) return k; } return 255; };
  const lo = pc(0.04), hi = Math.max(lo + 24, pc(0.96)), mid0 = Math.min(hi - 8, Math.max(lo + 8, pc(0.55)));
  /* flat (1.9.46, the finer pictures): one plain tone over a third of a picture (a framed portrait's ground) would sit on the threshold
     itself and come out grey: it goes to the dark side */
  let even = 0; if ( flat ) for ( let k = Math.max(0, mid0 - 4); k <= mid0 + 4 && k < 256; k++ ) even += hist[k];
  const mid = even > c * 0.33 ? Math.min(hi - 4, mid0 + Math.max(8, (hi - lo) * 0.2)) : mid0;
  for ( let i = 0; i < n; i++ ) { const v = L[i]; L[i] = v <= mid ? 107 * clamp((v - lo) / (mid - lo)) : 107 + 148 * clamp((v - mid) / (hi - mid)); }
  yield;
  const b = yield* boxG(L, w, h, Math.max(3, Math.round(Math.min(w, h) * 0.045))), out = new Uint8ClampedArray(n);
  for ( let i = 0; i < n; i++ ) out[i] = L[i] + 0.75 * (L[i] - b[i]);
  return out;
}
