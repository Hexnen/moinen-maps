/**
 * SHADER PRE-WARM (fire, weather, arrival, load warm-up, firing presets): since 2026-12-03 the shared library moinen-glwarm
 * (scripts/shared/glwarm/, vendored byte-identically from Data/dev-shared/moinen-glwarm: never edit it here, run its sync.mjs), the
 * same code this file held before (the link pool with adoption, afterReadyIdle). This file only points the pool's knobs at this
 * module's CONFIG and keeps the import path every caller uses:
 *   CONFIG.moinenMaps.warmLinks = n     caps the background links running at once (default: the library's LINKS, 12 - a burst of all
 *                                       of a scene's links held every other module's links in the GPU process 1.4 s on a fresh profile)
 *   CONFIG.moinenMaps.warmAdopt = false the throwaway twin + PIXI's own compile instead of adoption (A/B)
 */
import { configureWarm, LINKS } from "./shared/glwarm/index.mjs";

configureWarm({
  links: () => globalThis.CONFIG?.moinenMaps?.warmLinks ?? LINKS,
  adopt: () => globalThis.CONFIG?.moinenMaps?.warmAdopt !== false
});

export { warmPrograms, warmLink, warming, warmingCount, adoptStats, poolStats, afterReadyIdle } from "./shared/glwarm/index.mjs";
