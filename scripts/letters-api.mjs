/* LETR: hands the shared comic lettering engine (scripts/letters/) to macros and other modules:
     await game.modules.get("moinen-maps").api.letters()     -> the engine (see scripts/letters/README.md)
   The same engine instance is reachable as globalThis.MoinenLetters.engine() and from invincible-plus-ultra's api.letters(). */
import { api } from "./attrs.mjs";
import { letters } from "./letters/index.mjs";
import { installLetrRide } from "./letters-ride.mjs";

api.letters = letters;

// (2026-12-06: world words ride a depth parallax like the pins - letters-ride.mjs; hooked once the engine copy is chosen, at ready)
Hooks.once("ready", () => { letters().then((L) => installLetrRide(L)).catch(() => null); });
