/**
 * THE PUDDLE PASS (puddles.mjs): what a rain puddle shows ON its water, over the ground pass that drew the puddle itself (glsl.mjs).
 *
 *   REFLECTION  per ART CELL (cached like the ground, cells.mjs: a puddle's mirror is soft): the sky, or with moinens-map-parallax's
 *               depth (api.surface.gpu) what stands next to the puddle: the cell's mirror ray is marched outward along the map's lean
 *               (a building leans away from the screen centre, its image in the water toward it) until it meets a surface that
 *               high: its map colour, darker at a wall's foot; a point the viewer cannot see (Foundry's vision mask) is not reflected.
 *               The cell value is premultiplied: (colour x a, a), a = the puddle x uRefl.x (one weight: the puddle is a / uRefl.x).
 *   RIPPLES     per screen px: small rings, a drop now and then per lattice cell of 4 art cells (uRain: none once the rain stops);
 *               their slope shakes the reflection (a second read of the cells) and catches the sky. Gone when a cell is under ~3
 *               device px (sub-pixel rings would shimmer).
 *   GLINTS      per screen px: each light near the view (up to 8) mirrored in the water: a soft streak where its image lies (the
 *               light's height mirrored along the view: the weather's oblique lift, or the parallax lean), shaken by the ripples,
 *               stronger at night (Foundry's lighting then darkens whatever no light reaches).
 *   TOKENS      per screen px: each visible token near the view (up to 6) as a soft mirrored silhouette in its own average colour.
 *
 * Without the parallax there is no height: the sky, the ripples, the lights and the tokens are reflected (the "flat" look).
 * BLEND: (add, k) like every weather pass (display.mjs blendMode; linear while the ground layer is filtered: uPm, ground-layer.mjs).
 */
import { GLSL_COMMON } from "./glsl.mjs";
import { SURF_GLSL } from "./surface-glsl.mjs";

/** Lights and tokens a frame passes (uniform arrays: no constant arrays in the program). */
export const MAX_LIGHTS = 8, MAX_TOKENS = 6;

export const PUDDLE_FRAG = `#version 300 es
precision highp float;
precision highp int;
in vec2 vCell;
uniform float uTime;
uniform float uAlpha;
uniform float uWet;          // the ground's wetness and puddle level (the ground pass's own values: the same puddles)
uniform float uPuddle;
uniform float uRain;         // ripple share of the lattice cells per drop cycle (0: no rain, no rings)
uniform vec4 uRefl;          // reflection weight, sky share, buildings (1: march the parallax depth), light strength (night)
uniform vec3 uSky;
uniform vec2 uView;          // lift, squash (the weather's oblique view)
uniform vec4 uOrg;           // scene rect x, y; scene px per art cell; art cells per grid square
uniform vec4 uStageT;        // scene px -> screen px: x scale, y scale, x offset, y offset
uniform int uSurf;           // 1: the parallax depth below is bound (SURF_GLSL)
uniform sampler2D uVision;   // Foundry's vision mask (r: seen), screen space
uniform int uHasVis;
uniform vec2 uScreenSz;      // screen px
uniform vec4 uLtA[${MAX_LIGHTS}];       // lights: x, y (art cells), reach (art cells), strength
uniform vec4 uLtB[${MAX_LIGHTS}];       // its colour, its height (art cells)
uniform int uLtN;
uniform vec4 uTkA[${MAX_TOKENS}];       // tokens: x, y (art cells), radius (art cells), height (art cells)
uniform vec4 uTkB[${MAX_TOKENS}];       // its average colour, -
uniform int uTkN;
out vec4 fragColor;
${GLSL_COMMON}
${SURF_GLSL}
vec2 scrOf(vec2 w) { return w * uStageT.xy + uStageT.zw; }
// where a thing of height 1 art px is mirrored, in art cells from its foot: the weather's oblique view (a thing stands up the screen,
// its image hangs down it) and, with the parallax, its lean turned back (toward the screen centre)
vec2 mirrorAt(vec2 c) {
  vec2 m = vec2(0.0, uView.x);
  if ( uSurf == 1 ) m -= sLean(scrOf(uOrg.xy + c * uOrg.z)) / uSZoom * uSH.w / uOrg.z;
  return m;
}

// the parallax's mirror: march the cell's mirror ray (up the screen in the weather's oblique view, outward along the map's lean)
// until it meets a surface that high; hit 0..1 (0: the sky)
vec3 reflAt(vec2 c, out float hit) {
  hit = 0.0;
  vec2 w = uOrg.xy + c * uOrg.z, Lp = sLean(scrOf(w)) / uSZoom;   // (scene px per height unit: the lean)
  vec2 L = Lp - vec2(0.0, uView.x * uOrg.z / max(uSH.w, 1e-6));  // (+ the oblique view's lift)
  float h0 = sH(w), span = uSH.z - h0;
  if ( span <= 0.002 || dot(L, L) * span * span < 4.0 ) return vec3(0.0);
  float a = h0, b = h0, t = 0.0;
  for ( int i = 1; i <= 10; i++ ) {
    t = float(i) * 0.1;
    b = h0 + span * t * t;                                         // (finer near the water: the walls beside it)
    if ( sH(w + L * (b - h0)) >= b ) { hit = 1.0; break; }
    a = b;
  }
  if ( hit == 0.0 ) return vec3(0.0);
  for ( int j = 0; j < 3; j++ ) { float m = 0.5 * (a + b); if ( sH(w + L * (m - h0)) >= m ) b = m; else a = m; }
  vec2 q = w + L * (b - h0);
  float Hq = sH(q);
  if ( uHasVis == 1 && texture(uVision, (scrOf(q) + Lp * uSZoom * (Hq - uSH.x)) / uScreenSz).r < 0.5 ) { hit = 0.0; return vec3(0.0); }
  hit = 1.0 - 0.45 * t;                                            // (a far image is fainter)
  float up = clamp((b - h0) / max(Hq - h0, 1e-3), 0.0, 1.0);       // (where on its face: 0 the foot, 1 the top)
  return infoS((q - uOrg.xy) / uOrg.z).rgb * mix(0.5, 0.95, up);
}

void puddleFields(vec2 c) {}
// one art cell: (reflection x a, a), a = the puddle there x uRefl.x
vec4 cellPuddle(vec2 c) {
  if ( uWet <= 0.0005 || uPuddle > 1.3 || uHasInfo == 0 || c.x < 0.0 || c.y < 0.0 || c.x >= uArtSize.x || c.y >= uArtSize.y ) return vec4(0.0);
  vec4 inf = infoS(c);
  float el = puddleEl(inf);
  if ( el <= 0.0 ) return vec4(0.0);
  float W = min(uWet, 1.2), pw = el * sst(puddleField(c) - puddleThr(uPuddle, W), 0.025);
  if ( pw > 0.0 ) pw *= openS(c, true);
  if ( pw <= 0.0 ) return vec4(0.0);
  vec3 col = uSky * uRefl.y;
  if ( uSurf == 1 && uRefl.z > 0.5 ) { float hit; vec3 m = reflAt(c, hit); col = mix(col, m, hit); }
  float a = pw * uRefl.x;
  return vec4(col * a, a);
}

// rain on the water: rings, one drop now and then per lattice cell (4 art cells; the 4 cells round the point: a ring never reaches
// past them); returns the rings' slope (xy) and their light (z: the sky from up the screen)
vec3 ripples(vec2 c, float aa) {
  float vis = 1.0 - smoothstep(0.22, 0.4, aa);
  if ( uRain <= 0.0 || vis <= 0.0 ) return vec3(0.0);
  vec2 i0 = floor(c * 0.25 - 0.5);
  vec3 o = vec3(0.0);
  for ( int k = 0; k < 4; k++ ) {
    vec2 id = i0 + vec2(float(k & 1), float(k >> 1));
    int ix = int(id.x), iy = int(id.y);
    float h = hu(ix, iy, uSeed + 501), P = 0.45 + 0.4 * h;
    float u = (uTime + h * 7.31) / P, cyc = floor(u), ts = fract(u) * P;
    int cy = int(mod(cyc, 4096.0));
    if ( ts >= 0.42 || hu(ix * 13 + cy, iy, uSeed + 502) >= uRain ) continue;
    vec2 ctr = (id + 0.5 + 0.3 * vec2(hu(ix, iy * 7 + cy, uSeed + 503) - 0.5, hu(ix, iy * 7 + cy, uSeed + 504) - 0.5)) * 4.0;
    vec2 d = c - ctr; d.y /= uView.y;
    float e = length(d), x = (e - (0.25 + ts * 4.0)) / 0.42;
    if ( abs(x) > 2.0 || e < 1e-3 ) continue;
    float env = 1.0 - ts / 0.42, s = -2.0 * x * exp(-x * x) * env * env;
    o.xy += d / e * s;
  }
  o.z = dot(o.xy, vec2(0.25, -0.97));
  return o * vis;
}

// per screen px: b = the cell value at c, r = at the ripple-shaken point, rp = ripples(c); (add, k)
vec4 puddleLook(vec2 c, vec4 b, vec4 r, vec3 rp) {
  float a = b.a;
  if ( a <= 1e-4 ) return vec4(0.0, 0.0, 0.0, 1.0);
  float pw = min(1.0, a / max(uRefl.x, 1e-3));
  vec3 add = (r.a > 1e-4 ? r.rgb / r.a : b.rgb / a) * a;
  add += uSky * max(rp.z, -0.6) * 0.16 * pw;
  vec2 M = mirrorAt(c), dc = c + rp.xy * 0.9;
  // tokens: a soft silhouette from the foot to its mirrored head, laid over the water
  for ( int k = 0; k < ${MAX_TOKENS}; k++ ) {
    if ( k >= uTkN ) break;
    vec4 A = uTkA[k];
    vec2 h = M * A.w, d = dc - A.xy;
    float L = dot(h, h), t = L > 1e-4 ? clamp(dot(d, h) / L, 0.0, 1.0) : 0.0;
    float dist = length(d - h * t), rr = A.z * mix(0.55, 0.35, t);
    float o = (1.0 - smoothstep(rr * 0.5, rr, dist)) * (1.0 - 0.6 * t) * 0.6 * pw;
    if ( o > 0.0 ) { add = add * (1.0 - o) + uTkB[k].rgb * 0.7 * o; a = 1.0 - (1.0 - a) * (1.0 - o); }
  }
  // lights: a streak where each light's image lies (along the mirror), and a faint sheen within its reach
  for ( int k = 0; k < ${MAX_LIGHTS}; k++ ) {
    if ( k >= uLtN ) break;
    vec4 A = uLtA[k], B = uLtB[k];
    vec2 m = M * B.w, d = dc - A.xy - m;
    float lm = length(m);
    vec2 ax = lm > 0.5 ? m / lm : vec2(0.0, 1.0);
    float al = dot(d, ax), ac = dot(d, vec2(-ax.y, ax.x)), ln = max(2.2, 0.45 * lm);
    float g = exp(-ac * ac / 1.6 - al * al / (ln * ln)), near = 1.0 - smoothstep(0.5, 1.0, length(c - A.xy) / max(A.z, 1.0));
    add += B.rgb * A.w * uRefl.w * (0.9 * g + 0.1 * near * near) * pw;
  }
  return vec4(add, 1.0 - a);
}

// ---- main (direct: one evaluation per screen px, no second read)
uniform float uPm;            // 1 while the ground layer is filtered (ground-layer.mjs; the show pass declares its own)
void main() {
  vec2 c = vCell, fw = fwidth(vCell);
  gW = max(1.3, max(fw.x, fw.y));
  vec4 b = cellPuddle(c);
  if ( b.a <= 1e-4 ) discard;
  vec4 f = puddleLook(c, b, b, ripples(c, max(fw.x, fw.y)));
  fragColor = vec4(f.rgb * uAlpha, uPm > 0.5 ? uAlpha * (1.0 - f.a) : 1.0 - uAlpha * (1.0 - f.a));
}`;

/** The show pass's per-px statements (cells.mjs showFrag `extra`, on `vec4 f` = the cached cell value at `vec2 c`). */
export const PUDDLE_SHOW = `if ( f.a <= 1e-4 ) discard;
  vec2 fw = fwidth(c);
  vec3 rp = ripples(c, max(fw.x, fw.y));
  vec4 r = rp.x != 0.0 || rp.y != 0.0 ? bspline(uCells, c + rp.xy * 1.1 - uCellO, uCellSz) : f;
  f = puddleLook(c, f, r, rp);`;
