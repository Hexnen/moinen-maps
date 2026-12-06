// RIGHTGLOW (owner 2026-12-06, "map 3d": a bright band ~2 cm wide on the RIGHT edge while panning left, popping in and out at one
// position): the cloud layer's field / light grid (clouds.mjs tick) covers the view + margins, and every stage pass reads the light
// texture round each pixel. The godrays' ring of taps (RAYS_FRAG, 2.5 squares out) reached 1.5 squares past the grid's right margin
// (1 square): those texels are not drawn this frame (the texture only grows: an older frame's light or 0), so the shafts' contrast
// term lit a band along the right edge of the view or the map. gridMargins now holds every read.   node dev/weather-cloud-margins.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// (clouds.mjs pulls in the weather's modules: a PIXI whose every name is an empty class, enough for their module scope)
globalThis.PIXI ??= new Proxy({}, { get: (o, k) => (o[k] ??= class { toArray() { return [1, 0, 0, 0, 1, 0, 0, 0, 1]; } }) });
const { RAY_RING, gridMargins, SUN, H } = await import("../scripts/weather/clouds.mjs");
const { RAYS_FRAG, LIGHT_FRAG } = await import("../scripts/weather/clouds-glsl.mjs");

// RING: the radius is the shader's own (every tap of the ring, full and thinned, at the same radius)
const radii = [...RAYS_FRAG.matchAll(/L4\(p \+ ([\d.]+) \* vec2\(cos\(t\), sin\(t\)\)\)/g)].map((m) => +m[1]);
assert.ok(radii.length >= 3, "RING: the rays' ring of taps found in RAYS_FRAG");
for ( const r of radii ) assert.equal(r, RAY_RING, "RING: one radius");
// (the light pass's reads, LIGHT_FRAG: E, the sun march 4 x 0.35, the shadow S x H, the body and the godray loop L x H down)
assert.match(LIGHT_FRAG, /const float E = 0\.24;/, "LIGHT: the slope step this test models");
assert.match(LIGHT_FRAG, /float s = 0\.35 \* float\(k\);/, "LIGHT: the sun march this test models");

// READS: every field offset (squares) a stage pixel depends on, + 1 square for the bilinear reads. The body / shadow / shafts read the
// light texel under the pixel; that texel reads the field (LIGHT_FRAG): the slopes and the sun march round the body point lift x H down,
// the shadow S x H sunward, the godray loop from S x H sunward to lift x H down. The shafts' ring reads the light texture's godrays
// (its loop) RAY_RING round the pixel.
function godray(lift) { const out = []; for ( let j = 0; j <= 32; j++ ) { const h = H * j / 32; out.push([-SUN[0] * (H - h), lift * h - SUN[1] * (H - h)]); } return out; }
function reads(lift) {
  const out = [], sl = Math.hypot(SUN[0], SUN[1]), sn = [-SUN[0] / sl, -SUN[1] / sl], E = 0.24, L = lift * H;
  for ( const [dx, dy] of [[E, 0], [-E, 0], [0, E], [0, -E]] ) out.push(["light slope", dx, L + dy]);
  for ( let k = 1; k <= 4; k++ ) out.push(["light sun march", sn[0] * 0.35 * k, L + sn[1] * 0.35 * k]);
  out.push(["light shadow", -SUN[0] * H, -SUN[1] * H]);
  for ( const [dx, dy] of godray(lift) ) out.push(["light godray", dx, dy]);
  for ( let i = 0; i < 6; i++ ) {
    const t = i * 1.0472, rx = RAY_RING * Math.cos(t), ry = RAY_RING * Math.sin(t);
    for ( const [dx, dy] of godray(lift) ) out.push(["rays ring", rx + dx, ry + dy]);
  }
  return out;
}
for ( const lift of [0, 0.25, 0.5, 1] ) {
  const [mL, mT, mR, mB] = gridMargins(lift);
  for ( const [what, dx, dy] of reads(lift) ) {
    assert.ok(dx <= mR - 1 + 1e-9 && -dx <= mL - 1 + 1e-9, `READS lift ${lift}: ${what} dx ${dx.toFixed(2)} inside the margins [${mL}, ${mR}]`);
    assert.ok(dy <= mB - 1 + 1e-9 && -dy <= mT - 1 + 1e-9, `READS lift ${lift}: ${what} dy ${dy.toFixed(2)} inside the margins [${mT}, ${mB}]`);
  }
}
// OLD: the margins before RIGHTGLOW (right 1, below lift x H + 1.6) miss the ring's right and lower taps
{ const lift = 0.5, rd = reads(lift).filter(([w]) => w === "rays ring");
  assert.ok(rd.some(([, dx]) => dx > 1 - 1 + 1e-9), "OLD: the ring's right taps fell past the old right margin (the band)");
  assert.ok(rd.some(([, , dy]) => dy > lift * H + 1.6 - 1 + 1e-9), "OLD: and its lower taps past the old bottom margin"); }
// WIRING: tick() builds its grid from gridMargins (no margin of its own left)
const C = fs.readFileSync(path.join(root, "scripts/weather/clouds.mjs"), "utf8");
assert.match(C, /\[mL, mT, mR, mB\] = gridMargins\(lift\)/, "WIRING: tick reads gridMargins");
assert.match(C, /\+ mR, Y1 = /, "WIRING: the right margin is gridMargins'");
assert.doesNotMatch(C, /R\.width\) \/ g\) \+ 1,/, "WIRING: the old right margin (1 square) is gone");
console.log(`weather-cloud-margins: ok (ring ${RAY_RING} sq; margins at lift 0.5: ${gridMargins(0.5).map((v) => v.toFixed(2)).join(", ")})`);
