/**
 * SCOPE: one bag for what a panel, a menu or a pick sets up and must take down again (cleanup C6, MM-14): hooks, DOM listeners,
 * timers and any other undo. The shape the moinen-sync `scope` primitive (S10) replaces later.
 *   const sc = scope();
 *   sc.on(hook, fn)                  Hooks.on, undone with Hooks.off; -> the hook id
 *   sc.listen(el, type, fn, opts)    addEventListener, undone with removeEventListener (same capture flag)
 *   sc.timer(fn, ms) / sc.interval(fn, ms)   cleared on dispose; -> the id
 *   sc.add(...offs)                  any other undo functions
 *   sc.dispose(safe)                 runs the undos in the order they were added and empties the bag (it can be filled again);
 *                                    safe: an undo that throws does not stop the others (and the error is swallowed)
 * Foundry only through globalThis, at call time.
 */
export function scope() {
  let offs = [];
  const sc = {
    add(...fns) { offs.push(...fns); return sc; },
    on(hook, fn) { const id = globalThis.Hooks.on(hook, fn); offs.push(() => globalThis.Hooks.off(hook, id)); return id; },
    listen(el, type, fn, opts) { el.addEventListener(type, fn, opts); offs.push(() => el.removeEventListener(type, fn, opts)); return sc; },
    timer(fn, ms) { const t = setTimeout(fn, ms); offs.push(() => clearTimeout(t)); return t; },
    interval(fn, ms) { const t = setInterval(fn, ms); offs.push(() => clearInterval(t)); return t; },
    get size() { return offs.length; },
    dispose(safe = false) {
      for ( const off of offs ) { if ( safe ) { try { off(); } catch {} } else off(); }
      offs = [];
    }
  };
  return sc;
}
