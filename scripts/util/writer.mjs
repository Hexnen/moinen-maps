/**
 * WHO WRITES: the module's one "am I the active GM" check (cleanup C6, MM-2 step 1). Each caller keeps the answer it gave before:
 *   orNone  what to answer when no GM is active (false: nobody writes; true: this GM client writes - zones, orbit, flood)
 *   match   how "me" is told: "isSelf" (User#isSelf), "id" (activeGM.id === game.user.id), "user" (activeGM === game.user, the object)
 * This is the one place the moinen-sync `role` primitive (S2: `role.isMine("activeGM")`, a page-aware writer) replaces later; that
 * change of semantics (no GM -> nobody; one tab of the GM) is the migration's, not this file's.
 * Foundry only through globalThis, at call time (the node tests swap `game`).
 */
export function isActiveGM({ orNone = false, match = "isSelf" } = {}) {
  const g = globalThis.game, a = g?.users?.activeGM;
  if ( !a ) return orNone;
  if ( match === "id" ) return a.id === g.user?.id;
  if ( match === "user" ) return a === g.user;
  return !!a.isSelf;
}
