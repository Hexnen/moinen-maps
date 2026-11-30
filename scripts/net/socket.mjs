/**
 * SOCKET: the module's one listener on its socket channel (cleanup C6, MM-7 step 1). Every part that takes messages names its message
 * type here (`t`: "dir", "board", "zones", "gcDead"); one game.socket.on hands each message to the part of its type. A part starts
 * listening when it did before (its own ready hook): the channel listener is made with the first of them.
 * `sendTo(msg, recipients)` emits on the channel (to these user ids only, when given).
 * The shape the moinen-sync `bus` primitive (S4: bus.on / bus.emit / bus.hello) replaces later; the envelope ({ t, ...body }), the
 * page tag and the "hello" of a late page stay as they are until then (zones: socket-zones.mjs).
 * Foundry only through globalThis, at call time (LETR keeps its own listener: scripts/letters is changed only at its source by sync).
 */
export const CHANNEL = "module.moinen-maps";

const routes = new Map();
let wired = false;

/** One message off the channel to the part of its type (the parts check their type themselves too). */
export function route(msg, sender) {
  const fn = msg ? routes.get(msg.t) : null;
  if ( fn ) fn(msg, sender);
}

/** Take messages of type `t` from now on (one part per type). */
export function listen(t, fn) {
  routes.set(t, fn);
  if ( wired ) return;
  const s = globalThis.game?.socket;
  if ( !s ) return;
  s.on(CHANNEL, route); wired = true;
}

/** Emit on the module's channel; `recipients` (user ids): to those only. */
export function sendTo(msg, recipients = null) {
  globalThis.game?.socket?.emit(CHANNEL, msg, ...(recipients ? [{ recipients }] : []));
}
