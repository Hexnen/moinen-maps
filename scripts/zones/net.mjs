import { MODULE_ID } from "../config.mjs";
import { PAGE, PREV_PAGE } from "../own-write.mjs";
import { listen, sendTo } from "../net/socket.mjs";

/**
 * The zones' socket messages (cleanup C6, MM-7 step 1): the board ("board") and the highlights and picks ("zones") send the same
 * envelope - { t, scene, b: this page load, ...msg } - and say "hello" the same way when a scene opens. Both through here.
 * The moinen-sync `bus` (S4: envelope, page, bus.hello) replaces this later.
 */

/** The emit of one message type: (msg, recipients = null) -> sent to everyone, or to those user ids only. */
export const emitter = (t) => (msg, recipients = null) => {
  try { sendTo({ t, scene: canvas.scene?.id ?? null, b: PAGE, ...msg }, recipients); } catch ( err ) { console.warn(`${MODULE_ID} | zones: socket`, err); }
};

/**
 * Listen for messages of type `t` from ready on, and say hello (with the page load this tab replaced: `pb`) on every scene opened
 * after that. At a page load Foundry draws the scene, canvasReady, BEFORE ready: a hello sent then is answered before this client
 * listens and the answers are lost - the first hello waits for the listener. `onCanvas`: more to do at every canvasReady.
 */
export function listenWithHello(t, onSocket, emit, onCanvas = null) {
  let listening = false;
  Hooks.once("ready", () => { listen(t, onSocket); listening = true; if ( globalThis.canvas?.ready && canvas.scene ) emit({ op: "hello", pb: PREV_PAGE }); });
  Hooks.on("canvasReady", () => { if ( listening && canvas.scene ) emit({ op: "hello", pb: PREV_PAGE }); onCanvas?.(); });
}
