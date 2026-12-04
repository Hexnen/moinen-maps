// gl-warm.mjs: the shader pre-warm is the shared library moinen-glwarm since 2026-12-03 (scripts/shared/glwarm/, vendored from
// Data/dev-shared/moinen-glwarm; its behaviour checks - no-rAF background tab, the link pool with no read while linking, GLSL 1 relink,
// skip/cancel, warmLink, no-KHR, adoption + wait-for-link + shared link, afterReadyIdle - moved there: test/test-pool.mjs).
// Here: the copy equals its MANIFEST (sync.mjs --check), and scripts/gl-warm.mjs is only the knobs + the library's own functions.
//   node dev/gl-warm.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const mod = fileURLToPath(new URL("..", import.meta.url));
const tool = fileURLToPath(new URL("../../../dev-shared/moinen-glwarm/sync.mjs", import.meta.url));
let n = 0;

// 1. the vendored copy: byte-identical to its MANIFEST.json, stamp fresh, closure + purity (exit 1 on drift)
{
  assert.ok(fs.existsSync(tool), `${tool} not found`);
  const r = spawnSync(process.execPath, [tool, "--check", mod], { encoding: "utf8" });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`); n++;
}

// 2. the adapter: the library's own functions (no copy of them here), the pool's knobs read CONFIG.moinenMaps at every use
{
  const A = await import("../scripts/gl-warm.mjs"), L = await import("../scripts/shared/glwarm/index.mjs"), { cfg } = await import("../scripts/shared/glwarm/config.mjs");
  for ( const k of ["warmPrograms", "warmLink", "warming", "warmingCount", "adoptStats", "afterReadyIdle"] ) assert.equal(A[k], L[k], k);
  assert.equal(cfg.links(), L.LINKS); assert.equal(L.LINKS, 12);      // (moinen-glwarm 1.3.0: links capped by default, config.mjs LINKS IN FLIGHT) assert.equal(cfg.adopt(), true);
  globalThis.CONFIG = { moinenMaps: { warmLinks: 6, warmAdopt: false } };
  assert.equal(cfg.links(), 6); assert.equal(cfg.adopt(), false);
  delete globalThis.CONFIG; n++;
  const src = fs.readFileSync(new URL("../scripts/gl-warm.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(src, /COMPLETION_STATUS_KHR|linkProgram|generateProgram/, "no warm-up code of its own"); n++;
}

console.log(`gl-warm: ${n} checks ok (vendored moinen-glwarm copy matches its MANIFEST; adapter = the library + CONFIG.moinenMaps knobs)`);
