import { scopes } from "../sync-local.mjs";

/**
 * SCOPE: one bag for what a panel, a menu or a pick sets up and must take down again (cleanup C6, MM-14; stage 4 of the sync migration: a
 * thin adapter over the moinen-sync `scope`, S10, sync-local.mjs): hooks, DOM listeners, timers and any other undo.
 *   const sc = scope();
 *   sc.on(hook, fn)                  Hooks.on, undone with Hooks.off; -> the hook id (a call that comes after dispose is dropped)
 *   sc.listen(el, type, fn, opts)    addEventListener, undone with removeEventListener (same capture flag); -> sc
 *   sc.timer(fn, ms) / sc.interval(fn, ms)   cleared on dispose
 *   sc.add(...offs)                  any other undo functions; -> sc
 *   sc.dispose(safe)                 runs the undos, last added first, and empties the bag: unlike the library's scope this bag can be
 *                                    filled again (a menu opened again, a panel rendered again). An undo that throws never stops the
 *                                    others (the library warns; `safe` is kept for the callers and changes nothing now)
 * Foundry only through globalThis, at call time.
 */
export function scope(name = "moinen-maps") {
  let inner = scopes.scope(name), size = 0;
  const sc = {
    add(...fns) { for ( const f of fns ) if ( typeof f === "function" ) { inner.add(f); size++; } return sc; },
    on(hook, fn) { size++; return inner.on(hook, fn); },
    listen(el, type, fn, opts) { if ( inner.listen(el, type, fn, opts) ) size++; return sc; },
    timer(fn, ms) { size++; return inner.timer(fn, ms); },
    interval(fn, ms) { size++; return inner.interval(fn, ms); },
    get size() { return size; },
    dispose() { const was = inner; inner = scopes.scope(name); size = 0; was.dispose(); }
  };
  return sc;
}
