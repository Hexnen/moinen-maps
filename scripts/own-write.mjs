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
 * own echo, or read the scene. Pure (Foundry only through the scene passed in), node-tested in dev/own-write.test.mjs.
 */

const rid = () => {
  const id = globalThis.foundry?.utils?.randomID?.(16);
  return typeof id === "string" ? id : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;   // (a node stand-in: no string)
};

/** This page's id (new at every page load): the module's one page id (cleanup C6, MM-1 step 1; the moinen-sync `page.id`, S1, later). */
export const PAGE = rid();
/**
 * The id of the page load this TAB had before a reload (kept in sessionStorage; null for a new tab, and for a duplicated tab, which
 * copies sessionStorage: only a reload of this very tab replaced that page). The moinen-sync `page.prevId` (S1) later.
 */
export const PREV_PAGE = (() => {
  try {
    const KEY = "mm-zones-boot", prev = globalThis.sessionStorage?.getItem(KEY) ?? null;
    globalThis.sessionStorage?.setItem(KEY, PAGE);
    const nav = globalThis.performance?.getEntriesByType?.("navigation")?.[0]?.type;
    return nav === "reload" ? prev : null;
  } catch { return null; }
})();
/** The update option that carries it. */
export const KEY = "mmPage";

/** Update options with this page's tag. */
export const tagged = (options = {}) => ({ ...options, [KEY]: PAGE });
/** Did this page write the update whose options these are? */
export const fromHere = (options) => !!options && options[KEY] === PAGE;

/**
 * A layer's saves: `send(scene, upd, options)` writes (tagged) and counts it in flight; `echo(options)` at the layer's updateScene ->
 *   "keep": a save of this page is still on its way (or waits on its timer: `waiting()`): keep the local state; the scene is read once
 *           the last save is back (`reload` is called then, unless an own echo of that last save did it: "load" below);
 *   "own":  this page's own (last) echo and nothing was skipped meanwhile: the local state already shows it;
 *   "load": read the scene (another client's save, or the echo of this page's last save after another client's was kept back).
 * `reload()` is called after the last save settles (also a failed one) when an echo was kept back and not read since.
 */
export function saveGate({ reload = () => {}, waiting = () => false } = {}) {
  let inFlight = 0, stale = false, gen = 0;
  let api = null;
  const settle = (g) => {
    if ( g !== gen ) return;                      // (a save of a scene left meanwhile: it counts no more)
    inFlight = Math.max(0, inFlight - 1);
    api.idle();
  };
  return api = {
    get inFlight() { return inFlight; },
    get stale() { return stale; },
    async send(scene, upd, options = {}) {
      const g = gen; inFlight++;
      try { return await scene.update(upd, tagged(options)); }
      finally { settle(g); }
    },
    /** A write sent without `send` (its own promise): counted the same way. */
    track(promise) {
      const g = gen; inFlight++;
      return Promise.resolve(promise).finally(() => settle(g));
    },
    echo(options) {
      const own = fromHere(options);
      // (the hooks of an update run before its promise settles: on our own echo that save is still counted)
      const others = inFlight - (own ? 1 : 0);
      if ( others > 0 || waiting() ) { if ( !own ) stale = true; return "keep"; }
      if ( own && !stale ) return "own";
      stale = false;
      return "load";
    },
    /** A save that found nothing to write (or a timer cleared without one): read the scene now if an echo was kept back for it. */
    idle() {
      if ( inFlight || !stale || waiting() ) return false;
      stale = false;
      try { reload(); } catch ( err ) { console.warn("moinen-maps | reload after save", err); }
      return true;
    },
    /** A scene change: nothing in flight counts any more. */
    reset() { gen++; inFlight = 0; stale = false; }
  };
}
