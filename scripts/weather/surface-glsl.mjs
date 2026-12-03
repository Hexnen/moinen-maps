/**
 * The SURFACE variants of the rain and particle programs (surface-ride.mjs): the plain sources (glsl.mjs RAIN_*, fx-glsl.mjs PART_*)
 * with code put in after anchor lines (SWAPS: [anchor, added]; a missing anchor throws, so a renamed line cannot silently leave a
 * variant that does not ride). The plain programs carry none of it: without the parallax they are exactly what they were.
 *
 * Per instance (vertex): ONE depth fetch for the surface under it (sH), the forward lean of its points (sDrawn: the map's march
 * read backwards). Per fragment: SURF_TAPS depth fetches along the view ray above it (sHidden). No constant arrays (weather-link.test:
 * ANGLE turns each into an indexable temporary).
 */
import { RAIN_VERT, RAIN_FRAG } from "./glsl.mjs";
import { PART_VERT, PART_FRAG } from "./fx-glsl.mjs";

/** Heights of the ray taps between the thing and the map's highest point (share of that span). */
export const SURF_TAPS = [0.08, 0.3, 0.65];

export const SURF_GLSL = `
uniform sampler2D uSDepth;   // the map's depth (moinens-map-parallax api.surface.gpu): height = mix(lo, 1, byte)
uniform vec4 uSMap;          // the scene px rect it covers: x, y, 1 / w, 1 / h
uniform vec4 uSLean;         // screen centre x, y (screen px), k x zoom, the lean cap (screen px)
uniform vec4 uSH;            // the ground, the code's bottom (lo), the highest height, height units per art px
uniform float uSZoom;        // screen px per scene px
// the surface's height at scene point w (off the map: the ground)
float sH(vec2 w) {
  vec2 uv = (w - uSMap.xy) * uSMap.zw;
  if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) return uSH.x;
  return mix(uSH.y, 1.0, textureLod(uSDepth, uv, 0.0).r);
}
// the map's lean at screen point s (screen px per height unit), capped
vec2 sLean(vec2 s) { vec2 L = uSLean.z * (s - uSLean.xy); float m = length(L); return m > uSLean.w ? L * (uSLean.w / max(m, 1e-6)) : L; }
// where a thing whose flat place is screen point P and whose height is h is drawn: s = P + L(s) (h - ground) solved for s (the map's
// march read backwards: the background shows the surface point of P exactly there)
vec2 sDrawn(vec2 P, float h) {
  float dh = h - uSH.x;
  vec2 r = P - uSLean.xy;
  float den = 1.0 - uSLean.z * dh;
  vec2 s = uSLean.xy + r / max(den, 0.05);
  if ( den <= 0.05 || uSLean.z * length(s - uSLean.xy) > uSLean.w ) s = P + r * (uSLean.w * dh / max(length(r), 1e-6));
  return s;
}
// is a thing drawn at screen point s (scene point w as drawn) at height h behind a higher surface? Its view ray is tested at
// ${SURF_TAPS.length} heights between h and the map's highest point (the map's march cut short: a thin occluder between taps can be missed)
bool sTap(vec2 w, vec2 L, float h, float f) { float hq = mix(h, uSH.z, f); return sH(w - L * (hq - uSH.x)) >= hq; }
bool sHidden(vec2 s, vec2 w, float h) {
  if ( h >= uSH.z - 0.002 ) return false;
  vec2 L = sLean(s) / uSZoom;
  return ${SURF_TAPS.map((f) => `sTap(w, L, h, ${f.toFixed(3)})`).join(" || ")};
}
`;
/** Vertex only: art point a (from the scene origin) -> the art point it is drawn at when it stands at height h (no stage rotation). */
const SURF_VERT = `
vec2 sShift(vec2 a, float h) {
  vec2 w = uOrigin.xy + a * uOrigin.z;
  vec2 s = (translationMatrix * vec3(w, 1.0)).xy;
  return a + (sDrawn(s, h) - s) / (uSZoom * uOrigin.z);
}
`;
/** Fragment only: what the ray test needs there. */
const SURF_FRAG = `
uniform vec4 uOrigin;
uniform vec2 uScreen;
`;

/** [anchor (a whole line or lines of the plain source), code put in right after it] per program source. */
export const SWAPS = {
  rainVert: [
    ["flat out vec4 vDc;           // crown: the rim droplets' heights 0-3\n", `${SURF_GLSL}${SURF_VERT}flat out vec2 vSurf;         // the streak's height (units) at its tail and its head\n`],
    ["    vec2 p0 = g - W * (Df - t0) - vec2(0.0, uView.x * z0 * (1.0 - t0 / Df));\n",
      `    // (the surface where it lands; tail and head lean for their own heights above it)
    float hg = sH(uOrigin.xy + g * uOrigin.z), H1 = hg + z0 * (1.0 - t1 / Df) * uSH.w, H0 = hg + z0 * (1.0 - t0 / Df) * uSH.w;
    p0 = sShift(p0, H0); p1 = sShift(p1, H1);
    vSurf = vec2(H0, H1);\n`]
  ],
  rainFrag: [
    ["out vec4 fragColor;\n", `${SURF_FRAG}${SURF_GLSL}flat in vec2 vSurf;\n`],
    ["    float t, d = segT(p, vSeg.xy, vSeg.zw, t);\n",
      "    if ( sHidden(vScr * uScreen, uOrigin.xy + p * uOrigin.z, mix(vSurf.x, vSurf.y, clamp(t, 0.0, 1.0))) ) discard;\n"]
  ],
  partVert: [
    ["flat out float vFade;\n", `${SURF_GLSL}${SURF_VERT}flat out vec3 vSurf;         // the drawn shift (art px) and the height (units)\n`],
    ["  float M_ = 1.2 * uPx + 0.2;\n", "  vec2 sP = vec2(0.0); float sZ = 0.0;     // the point on the map under the particle (art px), its height above it (art px)\n"],
    // per kind: where it stands on the map and how high above it
    ["    float rr = layer == 2 ? 3.1 : 1.2, ys = layer == 0 && z < 26.0 ? Yg : Y;   // (the shadow only while it shows: low flakes)\n", "    sP = g; sZ = z;\n"],
    ["    vFade = min(1.0, tau / 0.15) * min(1.0, (0.9 - tau) / 0.2);\n", "    sP = p1; sZ = 1.0;\n"],
    ["    vFade = min(1.0, tau / 0.06) * min(1.0, (life - tau) / 0.06);\n", "    sP = X; sZ = 1.0 + hop;\n"],
    ["    vec2 P = g - vec2(0.0, lift * (z + bz));\n", "    sP = g; sZ = z + bz;\n"],
    ["    vec2 P0 = S + uWindDir * a, P1 = S + uWindDir * b;\n", "    sP = s + uWindDir * (0.5 * (a + b)); sZ = 10.0 + 14.0 * h[4];\n"],
    ["    vA = vec4(P, Xg); vB = vec4(floor(h[7] * 5.99), flip, h[5] > 0.8 ? 2.0 : h[5] > 0.35 ? 1.0 : 0.0, spin);\n", "    sP = Xg; sZ = 2.0 + bob + 8.0 * h[5];\n"],
    ["    vA = vec4(P, Pp); vB = vec4(Xg, cI, big + low + 4.0 * floor(dp * 15.99));   // flags + 4 x depth (0..15)\n", "    sP = Xg; sZ = z * par;\n"],
    ["  vec2 a = mix(lo, hi, aCorner);\n  vArt = a;\n",
      `  // (one rigid shift per particle: the lean of its height over the surface under it, at its quad's centre)
  float sHt = sH(uOrigin.xy + sP * uOrigin.z) + sZ * uSH.w;
  vec2 sC = 0.5 * (lo + hi), sS = sShift(sC, sHt) - sC;
  vSurf = vec3(sS, sHt);
  a += sS;\n`]
  ],
  partFrag: [
    ["out vec4 fragColor;\n", `${SURF_FRAG}${SURF_GLSL}flat in vec3 vSurf;\n`],
    ["  if ( uHasDepth == 1 && step(uDepthElev, (254.5 / 255.0) - texture(uDepth, vScr).b) < 0.5 ) discard;\n",
      "  if ( sHidden(vScr * uScreen, uOrigin.xy + (vArt + vSurf.xy) * uOrigin.z, vSurf.z) ) discard;\n"]
  ]
};

/** `src` with every swap of `list` applied (each anchor exactly once). */
export function swapIn(src, list, name) {
  let s = src;
  for ( const [anchor, add] of list ) {
    const i = s.indexOf(anchor);
    if ( i < 0 || s.indexOf(anchor, i + 1) >= 0 ) throw new Error(`moinen-maps | weather surface variant ${name}: anchor ${i < 0 ? "missing" : "not unique"}: ${anchor.trim().slice(0, 60)}`);
    s = s.slice(0, i + anchor.length) + add + s.slice(i + anchor.length);
  }
  return s;
}

/** The variant sources: { rain: [vert, frag], part: [vert, frag] }. */
export function surfaceSources() {
  return {
    rain: [swapIn(RAIN_VERT, SWAPS.rainVert, "rain vert"), swapIn(RAIN_FRAG, SWAPS.rainFrag, "rain frag")],
    part: [swapIn(PART_VERT, SWAPS.partVert, "part vert"), swapIn(PART_FRAG, SWAPS.partFrag, "part frag")]
  };
}
