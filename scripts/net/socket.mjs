import { inFoundry, syncLib } from "../sync-local.mjs";

/**
 * SOCKET: the module's one way onto its socket channel (cleanup C6, MM-7; stage 4 of the sync migration, MM-7 step 2: a thin adapter over
 * the moinen-sync bus, S4). Every part that takes messages names its message type (`t`: "dir", "board", "zones", "gcDead") and gets each
 * message as before: `fn(msg, senderId)` with `msg` = { t, ...body } as it was sent, the sender's user id from the server.
 * In Foundry the message travels in the bus envelope ({ ms: "bus", t, page, boot, n, body }): this page's own messages are dropped by
 * PAGE (never by user id: a sibling tab of the same user is somebody else), a message addressed to user ids reaches all their pages, and
 * Foundry's replay of the events that came in before "ready" is dropped by its number. Old pages (C6 envelope) are not understood: every
 * client of a table runs the same version (reload after an update).
 * Node checks (no Foundry): the raw C6 router on game.socket, read at call time (the checks fake the socket and call the parts' handlers).
 * LETR keeps its own listener (scripts/letters is changed only at its source by sync).
 */
export const CHANNEL = "module.moinen-maps";

const routes = new Map();
const busOffs = new Map();        // t -> off() of its bus handler (Foundry)
let wired = false;

/** One raw message off the channel to the part of its type (node checks; the parts check their type themselves too). */
export function route(msg, sender) {
  if ( !msg || typeof msg !== "object" || msg.ms ) return;        // (the library's own traffic: page election, rpc records, bus)
  const fn = routes.get(msg.t);
  if ( fn ) fn(msg, sender);
}

/** Take messages of type `t` from now on (one part per type). */
export function listen(t, fn) {
  if ( inFoundry() ) {
    busOffs.get(t)?.();
    busOffs.set(t, syncLib().bus.on(t, (body, ctx) => fn(body && typeof body === "object" ? { ...body, t } : { t }, ctx.sender)));
    return;
  }
  routes.set(t, fn);
  if ( wired ) return;
  const s = globalThis.game?.socket;
  if ( !s ) return;
  s.on(CHANNEL, route); wired = true;
}

/** Emit on the module's channel; `recipients` (user ids): to those users' pages only. */
export function sendTo(msg, recipients = null) {
  if ( inFoundry() ) {
    if ( !msg || typeof msg.t !== "string" ) return;
    syncLib().bus.emit(msg.t, msg, { to: Array.isArray(recipients) ? recipients : "all" });
    return;
  }
  globalThis.game?.socket?.emit(CHANNEL, msg, ...(recipients ? [{ recipients }] : []));
}
