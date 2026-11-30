import * as HL from "./highlight.mjs";
import { ASKED, PICK, SENT, STORE, answer, emit, endPick, me, pickHere, redraw, sceneId, wire } from "./interact.mjs";

/*
 * Split from interact.mjs (cleanup C7, MM-25): the zones socket messages (highlights, hello, pick requests and answers): the one place
 * a message bus (S4) replaces. interact.mjs registers onSocket (net/socket.mjs listenWithHello).
 */

/* ---------------------------------------------------------------- the socket */

/** The server adds the sender's user id. Highlights and pick requests are taken from GMs only; an answer only from the user asked. */
function onSocket(msg, sender) {
  if ( !msg || msg.t !== "zones" ) return;
  const from = sender ? game.users?.get?.(sender) : null, gm = !!from?.isGM;
  if ( msg.op === "hl" ) {
    if ( !gm || msg.scene !== sceneId() ) return;
    let any = false;
    for ( const id of Array.isArray(msg.del) ? msg.del : [] ) { const h = STORE.get(String(id)); if ( h && h.from != null ) { STORE.remove({ id: h.id }); any = true; } }
    for ( const raw of Array.isArray(msg.set) ? msg.set : [] ) {
      const h = HL.cleanHighlight(raw, me());
      if ( !h?.id ) continue;
      h.users = null; h.boot = msg.b ?? null;
      STORE.set(h, sender); any = true;
    }
    if ( any ) redraw();
  }
  // a client opened this scene: it gets again what was meant for it
  else if ( msg.op === "hello" ) {
    // (its client has just opened the scene: what an earlier page load of it showed here, it no longer knows - a reload)
    // (a hello that names the page it replaced (`pb`) drops only that page's: the same user's other tab keeps its own)
    if ( sender && ("pb" in msg ? dropFrom(sender, undefined, msg.pb ?? null) : dropFrom(sender, msg.b ?? null)) ) redraw();
    if ( !sender || msg.scene !== sceneId() || !SENT.size ) return;
    const set = [...SENT.values()].filter((s) => s.remote === "all" || s.remote.includes(sender)).map((s) => wire(s.h));
    if ( set.length ) emit({ op: "hl", set }, [sender]);
  }
  else if ( msg.op === "pick" ) {
    if ( !gm || typeof msg.rid !== "string" ) return;
    const reply = (result) => emit({ op: "picked", rid: msg.rid, result }, [sender]);
    const P = msg.scene === sceneId() ? HL.cleanPick(msg.pick) : null;
    if ( !P ) { reply({ ok: false, reason: msg.scene === sceneId() ? "noZones" : "noScene" }); return; }
    const before = PICK;
    pickHere(P).then((r) => { if ( PICK?.rid === msg.rid ) PICK.rid = null; reply(r); });
    if ( PICK && PICK !== before ) { PICK.rid = msg.rid; PICK.from = sender; }
  }
  else if ( msg.op === "pickCancel" ) { if ( gm && PICK && PICK.rid === msg.rid ) endPick({ ok: false, reason: "cancelled" }); }
  else if ( msg.op === "picked" ) {
    const a = ASKED.get(msg.rid);
    if ( !a || a.user !== sender ) return;
    answer(msg.rid, msg.result && typeof msg.result === "object" ? msg.result : { ok: false, reason: "cancelled" });
    // (every tab of the user asked runs the pick: the ones that did not answer end it too)
    emit({ op: "pickCancel", rid: msg.rid }, [sender]);
  }
}

/** Take away the highlights a user's client showed here (it reloaded or left: it can no longer take them away itself). `keep`:
 *  the page load whose highlights stay (the one that has just said hello); `only`: just that page load's (a hello's `pb`; null: none).
 *  True when something went. */
function dropFrom(uid, keep = undefined, only = undefined) {
  if ( only === null ) return false;
  let any = false;
  for ( const h of STORE.list() ) if ( h.from === uid && (only !== undefined ? h.boot === only : (keep === undefined || h.boot !== keep)) ) { STORE.remove({ id: h.id }); any = true; }
  return any;
}

// (for interact.mjs and its other parts)
export { onSocket, dropFrom };
