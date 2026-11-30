/* The console debug handles in one place: game.modules.get("moinen-maps").api.debug (cleanup MM-19, 2026-11-30).
   Read-only snapshots and frame steppers for benches and live checks; the same exports stay in their own files. */
import { api } from "./attrs.mjs";
import { _tokenDrops, _stepAll } from "./token-drop.mjs";
import { _stepTokenFx, _rigOf } from "./tokens/fx.mjs";
import { _sources } from "./director/sources.mjs";
import { _lightsDbg } from "./lights.mjs";

api.debug = {
  tokenDrops: _tokenDrops,     // token-drop: counts of live drops, ghosts, popups, reticles, ticking
  stepTokenDrops: _stepAll,    // token-drop: run n ticks of `frames` frames
  stepTokenFx: _stepTokenFx,   // tokens/fx: run n ticks of `frames` frames
  rigOf: _rigOf,               // tokens/fx: a token's effect rig (or null)
  sources: _sources,           // director/sources: snap() of the id sets the sources watch
  lights: _lightsDbg           // lights: entries, target, ticking, halo
};
