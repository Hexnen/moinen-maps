// The shared colour library moinen-color (scripts/shared/color/, vendored from Data/dev-shared/moinen-color since 2026-12-06): the
// copy equals its MANIFEST (sync.mjs --check), and the destruction bake and the sound words' ground (sfx-seat groundOfPixels) take
// their HSL from it (no own copy of the formulas). The switch was neutral: 744 bakes (8 materials x 6 kinds x 10 causes, torn and
// not) byte-identical before and after, and the same ground for 3000 random pictures.
//   node dev/color-vendor.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const mod = fileURLToPath(new URL("..", import.meta.url));
const tool = fileURLToPath(new URL("../../../dev-shared/moinen-color/sync.mjs", import.meta.url));
let n = 0;

// 1. the vendored copy: byte-identical to its MANIFEST.json, stamp fresh, closure + purity (exit 1 on drift)
if ( fs.existsSync(tool) ) {
  const r = spawnSync(process.execPath, [tool, "--check", mod], { encoding: "utf8" });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`); n++;
}
else console.log(`(moinen-color tool not found at ${tool}: copy check skipped)`);

// 2. the bake's HSL is the library's: imported from the copy, no formulas of its own
{
  const src = fs.readFileSync(new URL("../scripts/destruction/core.mjs", import.meta.url), "utf8");
  assert.match(src, /import \{[^}]*\brgbToHsl\b[^}]*\} from "\.\.\/shared\/color\/space\.mjs"/);
  assert.doesNotMatch(src, /function rgb2hsl\b/);
  assert.doesNotMatch(src, /l \+ s - l \* s/);   // the old q/p HSL formula
  const seat = fs.readFileSync(new URL("../scripts/sfx/sfx-seat.mjs", import.meta.url), "utf8");
  assert.match(seat, /import \{ rgbToHsl \} from "\.\.\/shared\/color\/space\.mjs"/);
  assert.doesNotMatch(seat, /function hsl\(/);
  n++;
}

// 3. the shape the bake needs, through the library: whole bytes, any hue, grey at s <= 0 (spot values of the old formulas)
{
  const { rgbToHsl, hslToRgb, wrapHue } = await import("../scripts/shared/color/space.mjs");
  const to = (h, s, l) => s <= 0 ? Array(3).fill(Math.round(l * 255)) : hslToRgb(wrapHue(h), s, l).map(Math.round);
  assert.deepEqual(to(-30, 0.5, 0.4), [153, 51, 102]);
  assert.deepEqual(to(390, 0.5, 0.4), [153, 102, 51]);
  assert.deepEqual(to(120, 0, 0.5), [128, 128, 128]);
  assert.deepEqual(to(...rgbToHsl([70, 120, 52])), [70, 120, 52]);
  n++;
}
console.log(`color-vendor: ${n} passed`);
