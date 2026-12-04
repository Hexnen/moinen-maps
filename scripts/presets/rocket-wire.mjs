import { HOOK, status } from "./runtime.mjs";
import { HOOK as UI_HOOK, armed } from "./store.mjs";
import { afterReadyIdle } from "../gl-warm.mjs";
import { afterArrival } from "../arrival.mjs";

/**
 * The ROCKET's wiring (rocket.mjs; dev/presets-design.md section 21): rocket.mjs is loaded on the first firing record this client takes
 * up that has a "rocket" accent (or a test fire of one: the panel's dry run, this client only); until then nothing of it runs (the
 * firings runtime calls its hook only on scenes with firing records). Listeners: the runtime's hook, the presets UI's (a pad armed)
 * and canvasTearDown, returning at once otherwise. The smoke program is linked in the background a few seconds after every scene is
 * ready, on every client, and when the GM arms a rocket pad (rocket warmUp): a player's rocket has no pre-roll to link it in, and a
 * link at the first rocket held the main thread 300-650 ms (stall audit 2026-12-03).
 */
let rocket = null;
const load = () => (rocket ??= import("./rocket.mjs"));
export const hasRocket = (rec) => (rec?.pending?.accent ?? []).some((a) => a?.kind === "rocket");

export function registerRocket() {
  Hooks.on(HOOK, (kind, data) => {
    if ( kind === "firing" ) {
      if ( !hasRocket(data?.rec) ) return;
      load().then((m) => { if ( data.test || status().known.includes(data.fid) ) m.take(data.rec); }).catch((err) => console.warn("moinen-maps | presets rocket", err));
    } else if ( kind === "gone" && rocket ) rocket.then((m) => m.drop(data.fid));
  });
  Hooks.on(UI_HOOK, (what) => {
    if ( what !== "bar" || !game.user?.isGM || !canvas?.ready ) return;
    let def = null; try { def = armed(); } catch { return; }
    if ( (def?.layers ?? []).some((l) => l?.l === "accent" && l.kind === "rocket") ) load().then((m) => m.warmUp()).catch(() => {});
  });
  afterReadyIdle(() => afterArrival().then(() => (canvas?.ready ? load().then((m) => m.warmUp()) : null)).catch(() => {}));   // (after the scene's arrival: arrival.mjs)
  Hooks.on("canvasTearDown", () => { if ( rocket ) rocket.then((m) => m.reset()); });
}
