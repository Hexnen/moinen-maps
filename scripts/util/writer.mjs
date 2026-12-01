import { inFoundry, syncLib } from "../sync-local.mjs";

/**
 * WHO WRITES: the module's one "am I the writer" check (cleanup C6, MM-2; stage 4 of the sync migration, MM-2 step 2: a thin adapter over
 * moinen-sync S1 + S2, sync-local.mjs).
 * In Foundry the writer is the active GM's ACTING PAGE: the active GM user (Foundry's rule: highest role, then lowest id) and, of that
 * user's open pages (two tabs, a PC and a tablet), the one the library's page election picked. The other tabs of that GM do not write:
 * before stage 4 every tab of the active GM did (bughunt R3-62, R5-16, R4-58: double writes, a frozen tab overwriting the other's).
 * During the first ~1.5 s after a page load (the election's settle window) no page writes: the work is caught up by onBecomeWriter().
 *   orNone  what to answer when no GM is active (false: nobody writes; true: this client writes - zones, orbit, flood; the callers ask
 *           game.user.isGM first)
 *   match   node checks only (the C6 semantics they pin): "isSelf" (User#isSelf), "id" (activeGM.id === game.user.id), "user"
 *           (activeGM === game.user). In Foundry all three are the same user and the page decides.
 */
export function isActiveGM({ orNone = false, match = "isSelf" } = {}) {
  const g = globalThis.game, a = g?.users?.activeGM;
  if ( !a ) return orNone;
  if ( !inFoundry() ) {
    const me = match === "id" ? a.id === g.user?.id : match === "user" ? a === g.user : !!a.isSelf;
    return me && actingNow();
  }
  try { return syncLib().role.isMineNow("activeGM"); } catch { return false; }
}

/** This page is the acting page of its user (a page alone: yes, after the settle window). */
export function actingNow() { try { return syncLib().page.actingNow(); } catch { return false; } }

/**
 * FENCE before a write that must not happen twice (a player's request served, a document made): this page is still the writer, checked
 * NOW with a round trip to the user's other pages (library page.confirm, D20): a page that was frozen or cut off learns here that a
 * sibling took over. confirm() answers false in the round in which it drops a sibling that did not answer (a frozen one) although this
 * page still acts: asked again (at most 3 rounds) while this page is the writer, as plus-ultra's fence does (D42); otherwise a request
 * that came in while the OTHER tab was frozen would be left unserved (no catch-up runs: the writer did not change). -> Promise<boolean>
 */
export async function confirmWriter(opts) {
  for ( let round = 0; round < 3; round++ ) {
    if ( !isActiveGM(opts) ) return false;
    let ok; try { ok = await syncLib().page.confirm(); } catch { return false; }
    if ( ok ) return isActiveGM(opts);
  }
  return false;
}

/**
 * fn() on the page that BECOMES the writer (its own start-up after the settle window, the active GM leaving, the acting tab crashing or
 * closing): the work the old writer may have left undone (a request it never served, a run it never booked). fn must be idempotent.
 * Runs in the library's duty queue of the role. -> off()
 */
export function onBecomeWriter(fn) {
  try {
    const d = syncLib().role.duty("activeGM", { catchUp: async () => { try { await fn(); } catch ( e ) { console.warn("moinen-maps | writer catch-up", e); } } });
    return () => d.stop();
  } catch { return () => {}; }
}

/** fn({ userId, mine }) when the writer user or "this page writes" changed. -> off() */
export function onWriterChange(fn) {
  try { return syncLib().role.onChange("activeGM", fn); } catch { return () => {}; }
}
