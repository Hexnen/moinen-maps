/**
 * OWN WRITES: which scene updates came from THIS page, and which of a layer's saves are still on their way.
 *
 * Foundry passes the id of the writing USER to `updateScene`, not of the writing client: one GM on two clients (a PC and a tablet,
 * two tabs) has the same id on both, so "userId === game.user.id" took the other tab's save for this page's own echo and never read
 * it (and this page's next save then wrote its stale copy over it). A page tags its writes with an id of its own in the update
 * options instead (Foundry v14 sends custom operation options to every client with the update) and knows its echo by that tag.
 *
 * A save in flight is not in `scene.flags` yet (the client copy changes only when the server answers), so reading the scene while
 * one of this page's saves is still on its way drops that save's change from the local state until its own echo: the echo of an
 * EARLIER save, or another client's save, must not be read then. `saveGate` counts a layer's saves in flight (and its save timer)
 * and tells the layer's updateScene handler what to do: keep the local state (read the scene once the last save is back), skip its
 * own echo, or read the scene. Node-tested in dev/own-write.test.mjs.
 */

import { PAGE, PREV_PAGE, syncLib } from "./sync-local.mjs";
import { OPTION_KEY } from "./shared/sync/page.mjs";

/**
 * This page's id: the module's one page id (cleanup C6, MM-1; stage 4: the moinen-sync page id, S1, once the library is built at init) and
 * the id of the page load this TAB had before a reload (null for a new or a duplicated tab). Live bindings from sync-local.mjs: read them
 * at use, never copy them into a constant at import.
 */
export { PAGE, PREV_PAGE };
/** The update option that carries the tag: the library's (`msPage`, page.mark): one tag for this module, the library and plus-ultra. */
export const KEY = OPTION_KEY;

/** Update options with this page's tag. */
export const tagged = (options = {}) => syncLib().page.mark(options);
/** Did this page write the update whose options these are? */
export const fromHere = (options) => { try { return syncLib().page.isOwn(options); } catch { return false; } };

/**
 * A layer's saves: `send(scene, upd, options)` writes (tagged) and counts it in flight; `echo(options)` at the layer's updateScene ->
 *   "keep": a save of this page is still on its way (or waits on its timer: `waiting()`): keep the local state; the scene is read once
 *           the last save is back (`reload` is called then, unless an own echo of that last save did it: "load" below);
 *   "own":  this page's own (last) echo and nothing was skipped meanwhile: the local state already shows it;
 *   "load": read the scene (another client's save, or the echo of this page's last save after another client's was kept back).
 * `reload()` is called after the last save settles (also a failed one) when an echo was kept back and not read since.
 */
export function saveGate({ reload = () => {}, waiting = () => false } = {}) {
  // stage 4: the moinen-sync docWrite.gate (S5), which grew out of this very function: the same send / track / echo / idle / reset; a
  // write the server refused also reads the scene again (the local state may hold a change that never landed), and onRemote(fn) names
  // every other page's write the gate sees (undo stacks)
  // (made at first use: the layers make their gate when their file loads, the library is built at init)
  let made = null;
  const remote = new Set();
  const gate = () => {
    if ( made ) return made;
    made = syncLib().docWrite.gate({ reload: () => { try { reload(); } catch ( err ) { console.warn("moinen-maps | reload after save", err); } }, waiting });
    made.onRemote((o) => { for ( const fn of [...remote] ) fn(o); });
    return made;
  };
  return {
    get inFlight() { return made ? made.inFlight : 0; },
    get stale() { return made ? made.stale : false; },
    send(scene, upd, options = {}) {
      // (the update starts NOW, as before: a caller reads its write at once; a throw becomes the save's rejection)
      let p; try { p = scene.update(upd, tagged(options)); } catch ( err ) { p = Promise.reject(err); }
      return gate().track(p);
    },
    /** A write sent without `send` (its own promise): counted the same way. */
    track: (promise) => gate().track(promise),
    echo: (options) => gate().echo(options),
    /** A save that found nothing to write (or a timer cleared without one): read the scene now if an echo was kept back for it. */
    idle: () => gate().idle(),
    /** A scene change: nothing in flight counts any more. */
    reset: () => gate().reset(),
    /** fn(options) on every other page's write this gate's echo() sees. -> off() */
    onRemote: (fn) => { remote.add(fn); return () => remote.delete(fn); }
  };
}
