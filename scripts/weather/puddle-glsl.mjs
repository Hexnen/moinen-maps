/**
 * THE PUDDLE PASS (puddles.mjs): what a rain puddle shows ON its water, over the ground pass that drew the puddle itself (glsl.mjs).
 *
 *   REFLECTION  per ART CELL (cached like the ground, cells.mjs: a puddle's mirror is soft): the sky, or with moinens-map-parallax's
 *               depth (api.surface.gpu) what stands next to the water: the cell's mirror ray is marched up the screen by the mirror's
 *               REACH (uMir.x image squares per square of height: longer than a true mirror, a wet street's look; OWNER 2026-12-03
 *               "efektowniej") and outward along the map's lean, until it meets a surface that high: its map colour, darker toward
 *               a wall's foot, lit by the lamps near it; a point the viewer cannot see (Foundry's vision mask) is not reflected.
 *               WHERE: a puddle mirrors most (uRefl.x); wet flat ground mirrors a dimmer share (uMir.y, more toward a puddle: uMir.z);
 *               water pools at a wall's foot (a puddle's weight where the ray meets a wall within a tenth of its reach); a roof
 *               (with the depth) mirrors only its puddles' sky. The cell value is premultiplied: (colour x a, a).
 *   RIPPLES     per screen px: small rings, a drop now and then per lattice cell of 4 art cells (uRain: none once the rain stops);
 *               their slope shakes the reflection (a second read of the cells) and catches the sky. Gone when a cell is under ~3
 *               device px (sub-pixel rings would shimmer).
 *   GLINTS      per screen px: each light near the view (up to 8) mirrored in the wet: a long streak from its foot down past its
 *               image (its height x the reach, along the parallax lean), broken into flickering dashes, shaken by the ripples,
 *               stronger at night (Foundry's lighting then darkens whatever no light reaches).
 *   SWAY        per screen px (show pass): the mirror sways sideways in slow bands drifting down the screen (the wind on the water).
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
uniform vec4 uRefl;          // a puddle's reflection weight, sky share, buildings (1: march the parallax depth), light strength (night)
uniform vec2 uCloud;         // the mirrored clouds' drift (art cells / s)
uniform float uMirLen;       // the street mirror's length for the map's whole height (art cells; reflAt)
uniform vec4 uMir;           // the reach (image squares per square of height), wet ground's weight (dry, beside a puddle), strength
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
uniform sampler2D uLtWall;   // where each light can shine (bit k: light k; puddles.mjs LightReach)
uniform vec4 uLtWallR;       // its scene rect x, y, scene px per texel, 1 = bound
uniform vec4 uTkA[${MAX_TOKENS}];       // tokens: x, y (art cells), radius (art cells), height (art cells)
uniform vec4 uTkB[${MAX_TOKENS}];       // its average colour, -
uniform int uTkN;
out vec4 fragColor;
${GLSL_COMMON}
${SURF_GLSL}
vec2 scrOf(vec2 w) { return w * uStageT.xy + uStageT.zw; }
// can light k shine on art point c (no wall between)? c pulled into its reach (its polygon ends there), 4 texels blended
float reachOf(int k, vec2 c) {
  if ( uLtWallR.w < 0.5 ) return 1.0;
  vec2 A = uLtA[k].xy, d = c - A;
  float l = length(d), R = 0.9 * uLtA[k].z;
  vec2 t = (uOrg.xy + (l > R ? A + d * (R / l) : c) * uOrg.z - uLtWallR.xy) / uLtWallR.z - 0.5, f = fract(t);
  ivec2 i = ivec2(floor(t)), mx = textureSize(uLtWall, 0) - 1;
  float s = 0.0;
  for ( int j = 0; j < 4; j++ ) {
    ivec2 o = ivec2(j & 1, j >> 1);
    int v = int(texelFetch(uLtWall, clamp(i + o, ivec2(0), mx), 0).r * 255.0 + 0.5);
    s += float((v >> k) & 1) * (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y);
  }
  return s;
}
// where a thing of height 1 art px is mirrored (art cells from its foot): down the screen by the reach, the parallax lean turned back
vec2 mirrorAt(vec2 c) {
  vec2 m = vec2(0.0, uMir.x);
  if ( uSurf == 1 ) m -= sLean(scrOf(uOrg.xy + c * uOrg.z)) / uSZoom * uSH.w / uOrg.z;
  return m;
}

// the parallax's mirror, a STREET's not a true one: the ray runs uMirLen up the screen (+ the lean of the map's height) while its height
// climbs from tol over the water to the map's top as t^2 (a low wall's image is long too); hit 0..1 (0: the sky), tH = t at the face
vec3 reflAt(vec2 c, float h0, float tol, out float hit, out float tH) {
  hit = 0.0; tH = 1.0;
  vec2 w = uOrg.xy + c * uOrg.z, Lp = sLean(scrOf(w)) / uSZoom;   // (scene px per height unit: the lean)
  float span = uSH.z - h0 - tol;
  if ( span <= 0.002 ) return vec3(0.0);
  vec2 D = Lp * span - vec2(0.0, uMirLen * uOrg.z);
  if ( abs(sH(w - D * 0.04) - h0) > tol ) return vec3(0.0);       // (no floor: a ledge or a slope of the depth mirrors nothing)
  float a = 0.0, b = 0.0, t = 0.0;
  for ( int i = 1; i <= 14; i++ ) {
    b = float(i) / 14.0;
    if ( sH(w + D * b) >= h0 + tol + span * b * b ) { hit = 1.0; break; }
    a = b;
  }
  if ( hit == 0.0 ) return vec3(0.0);
  for ( int j = 0; j < 3; j++ ) { t = 0.5 * (a + b); if ( sH(w + D * t) >= h0 + tol + span * t * t ) b = t; else a = t; }
  vec2 q = w + D * b;
  float Hq = sH(q);
  if ( uHasVis == 1 && texture(uVision, (scrOf(q) + Lp * uSZoom * (Hq - uSH.x)) / uScreenSz).r < 0.5 ) { hit = 0.0; return vec3(0.0); }
  tH = b;
  hit = 1.0 - 0.3 * b;                                             // (a far image is fainter)
  float up = clamp((tol + span * b * b) / max(Hq - h0, 1e-3), 0.0, 1.0);   // (where on its face: 0 the foot, 1 the top)
  vec2 qc = (q - uOrg.xy) / uOrg.z, qa = (w + D * a - uOrg.xy) / uOrg.z;   // (qa: just before the face, where a lamp's light ends)
  vec3 col = infoS(qc).rgb * mix(0.32, 0.88, up);
  // a lamp near the wall lights its face: what a wet street mirrors at night
  for ( int k = 0; k < ${MAX_LIGHTS}; k++ ) {
    if ( k >= uLtN ) break;
    float d = length(qc - uLtA[k].xy) / max(uLtA[k].z, 1.0);
    if ( d < 1.0 ) col += uLtB[k].rgb * uLtA[k].w * uRefl.w * 0.8 * (1.0 - smoothstep(0.15, 1.0, d)) * reachOf(k, qa);
  }
  return col;
}

void puddleFields(vec2 c) {}
// one art cell: (reflection x a, a), a = how much the water there mirrors (header: WHERE)
vec4 cellPuddle(vec2 c) {
  if ( uWet <= 0.0005 || uPuddle > 1.9 || uHasInfo == 0 || c.x < 0.0 || c.y < 0.0 || c.x >= uArtSize.x || c.y >= uArtSize.y ) return vec4(0.0);
  vec4 inf = infoS(c);
  float W = min(uWet, 1.0), thr = puddleThr(uPuddle, W), fld = puddleField(c);
  float pw = uPuddle < 1.3 ? puddleEl(inf) * sst(fld - thr, 0.025) : 0.0;
  float flat_ = sst(0.09 - inf.a * 0.25, 0.02) * (1.0 - waterS(inf)) * W;
  if ( max(pw, flat_) <= 0.0 ) return vec4(0.0);
  float op = openS(c, true);
  if ( op <= 0.0 ) return vec4(0.0);
  float a = max(pw * uRefl.x, flat_ * mix(uMir.y, uMir.z, smoothstep(thr - 0.25, thr, fld)));
  // the sky: low clouds drifting over the water, lighter and darker
  vec3 col = uSky * uRefl.y * mix(0.7, 1.0, pw) * (0.62 + 0.6 * drift2(c, uCloud, uTime, 40.0, 70.0, uSeed + 520));
  if ( uSurf == 1 && uRefl.z > 0.5 ) {
    float h0 = sH(uOrg.xy + c * uOrg.z), tol = 0.12 * uSH.w * uOrg.w;   // (an eighth of a square of height)
    float hit, tH;                                                  // (from any floor: a roof's water mirrors what stands over it)
    vec3 m = reflAt(c, h0, tol, hit, tH);
    col = mix(col, m, hit);
    // (wet ground mirrors what stands over it more than the sky: a dark street holds the walls' image; water pools at a wall's foot,
    // and the puddles there grow: the same field, a lower threshold near the wall)
    float pool = max(1.0 - smoothstep(0.03, 0.12, tH), sst(fld - thr + 0.3 * (1.0 - smoothstep(0.0, 0.5, tH)), 0.025));
    a = max(a, flat_ * hit * max(mix(0.55, 0.2, tH), uRefl.x * 0.9 * pool));
  }
  a = min(0.95, a * uMir.w) * op;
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

// slow wind ripples on the water (art cells): the mirror sways sideways, in bands drifting down the screen
vec2 wobble(vec2 c, float aa) {
  float vis = 1.0 - smoothstep(0.22, 0.4, aa);
  if ( vis <= 0.0 ) return vec2(0.0);
  return vec2((vnoise(vec2(c.x * 0.3, c.y * 0.1 - uTime * 0.8), uSeed + 511) - 0.5) * 1.6 * vis, 0.0);
}

// per screen px: b = the cell value at c, r = at the ripple-shaken point, rp = ripples(c); (add, k)
vec4 puddleLook(vec2 c, vec4 b, vec4 r, vec3 rp) {
  float a = b.a;
  if ( a <= 1e-4 ) return vec4(0.0, 0.0, 0.0, 1.0);
  float pw = min(1.0, a / max(uRefl.x, 1e-3));                   // (1 in a puddle, less on wet ground)
  vec3 add = (r.a > 1e-4 ? r.rgb / r.a : b.rgb / a) * a;
  add += uSky * max(rp.z, -0.6) * 0.2 * pw;
  vec2 M = mirrorAt(c), dc = c + rp.xy * 0.9;
  // tokens: a soft silhouette from the foot to its mirrored head, laid over the water
  for ( int k = 0; k < ${MAX_TOKENS}; k++ ) {
    if ( k >= uTkN ) break;
    vec4 A = uTkA[k];
    vec2 h = M * A.w, d = dc - A.xy;
    float L = dot(h, h), t = L > 1e-4 ? clamp(dot(d, h) / L, 0.0, 1.0) : 0.0;
    float dist = length(d - h * t), rr = A.z * mix(0.55, 0.35, t);
    float o = (1.0 - smoothstep(rr * 0.5, rr, dist)) * (1.0 - 0.6 * t) * 0.65 * pw;
    if ( o > 0.0 ) { add = add * (1.0 - o) + uTkB[k].rgb * 0.7 * o; a = 1.0 - (1.0 - a) * (1.0 - o); }
  }
  // lights: a long streak from each light's foot down past its image, broken into flickering dashes; a faint sheen within its reach
  float sp = sqrt(pw);
  for ( int k = 0; k < ${MAX_LIGHTS}; k++ ) {
    if ( k >= uLtN ) break;
    vec4 A = uLtA[k], B = uLtB[k];
    vec2 m = M * B.w;
    float lm = length(m);
    vec2 ax = lm > 0.5 ? m / lm : vec2(0.0, 1.0), d = dc - A.xy;
    float t = dot(d, ax) / max(lm, 3.0) - 1.0, ac = dot(d, vec2(-ax.y, ax.x)), wd = 1.0 + 0.6 * clamp(t + 1.0, 0.0, 2.0);   // (t: 0 at its image)
    float g = exp(-ac * ac / (wd * wd) - t * t / (t < 0.0 ? 0.3 : 0.6)) * smoothstep(-1.0, -0.8, t);   // (from its foot down past the image)
    float near = 1.0 - smoothstep(0.5, 1.0, length(c - A.xy) / max(A.z, 1.0));
    if ( g > 0.004 ) g *= 0.45 + 0.9 * smoothstep(0.25, 0.75, vnoise(vec2(dc.x * 0.4, dc.y * 0.9 - uTime * 3.0), uSeed + 512));
    float e = 2.2 * g * sp + 0.1 * near * near * pw;
    if ( e > 0.001 ) add += B.rgb * A.w * uRefl.w * e * reachOf(k, dc);   // (a light behind a wall: no glint)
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
  vec4 r = bspline(uCells, c + rp.xy * 1.1 + wobble(c, max(fw.x, fw.y)) - uCellO, uCellSz);
  f = puddleLook(c, f, r, rp);`;
