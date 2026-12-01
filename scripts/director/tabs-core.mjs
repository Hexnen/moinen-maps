/**
 * The director's per-TAB book (pure, no Foundry globals; director.mjs wires it, dev/director-tabs.test.mjs runs it on simulated pages).
 *
 * The same user may have two pages open (two tabs, a second window). Each page announces its own visibility and time online under its
 * page id ("hi"); a user counts as visible when any of its tabs is, and of the leader user's tabs only one acts (leadTab: a visible one,
 * then the one online longest, then the page id).
 *
 * Liveness:
 *  - Another user's tabs: a tab closed without a word is dropped after TAB_TTL while that user has more than one (those tabs announce
 *    themselves every TAB_BEAT).
 *  - This user's own tabs: the moinen-sync page election (S1, D50) decides which sibling pages are alive (it pings them: a tab that
 *    crashed or froze goes in ~5-11 s, acting or not: moinen-sync 0.2.6 D91; until 0.2.5 a crashed NON-acting tab, e.g. this
 *    director's lead tab after a freeze/thaw moved the election's role, stayed listed 15-24 s: lane suite maps M5). A sibling the election does not list is LEFT OUT, never forgotten: a frozen page that thaws
 *    rejoins the election and is counted again at once (M5, 2026-12-01: deleting it here left the sibling leading alone, it stopped
 *    beating, the thawed page's copy of it aged out after TAB_TTL, and BOTH pages led for good). A sibling the election lists is never
 *    aged out (the election's pings are its heartbeat); one it does not list is forgotten after TAB_TTL.
 *  - A page beats while it has, or the election knows, a sibling (beatDue), so a book that lost an entry is filled again.
 *
 */
export const TAB_TTL = 75000, TAB_BEAT = 25000;

/**
 * @param {object} o
 * @param {() => number} o.now                      ms clock (Date.now)
 * @param {() => ({uid: string, page: string}|null)} o.self   this page's user id and page id (null: no user yet)
 * @param {() => (Set<string>|null)} o.alive        the ids of this user's live pages by the election, this page's own included
 *                                                  (null: no election here, or it has not decided yet)
 */

export function createTabBook({ now = () => Date.now(), self = () => null, alive = () => null } = {}) {
  const tabs = new Map();                  // user id -> Map(page id -> { vis, since, at }) as each tab announced it
  const sn = (s) => (Number.isFinite(s.since) ? s.since : Infinity);

  function note(uid, tab, vis, since) {
    let m = tabs.get(uid); if ( !m ) tabs.set(uid, m = new Map());
    m.set(typeof tab === "string" ? tab : "", { vis, since, at: now() });
  }
  /** A tab said bye. */
  function drop(uid, tab) { tabs.get(uid)?.delete(tab); }
  /** A user went offline: all its tabs. */
  function dropUser(uid) { tabs.delete(uid); }

  /** The live tabs of a user [{tab, vis, since, at}]. */
  function live(uid) {
    const m = tabs.get(uid); if ( !m ) return [];
    const t = now(), me = self();
    const own = !!me && uid === me.uid;
    const els = own ? alive() : null;
    if ( own && els ) {
      // the election decides: listed = alive (no TTL), not listed = left out now, forgotten after TAB_TTL
      for ( const [k, s] of [...m] ) if ( k !== me.page && !els.has(k) && t - s.at > TAB_TTL ) m.delete(k);
      return [...m].filter(([k]) => k === me.page || els.has(k)).map(([tab, s]) => ({ tab, ...s }));
    }
    if ( m.size > 1 ) for ( const [k, s] of [...m] ) if ( !(own && k === me.page) && t - s.at > TAB_TTL ) m.delete(k);
    return [...m].map(([tab, s]) => ({ tab, ...s }));
  }

  /** The users' states for the leader pick: { vis: any tab visible, since: the earliest }. */
  function states() {
    const out = new Map();
    for ( const uid of [...tabs.keys()] ) {
      const l = live(uid); if ( !l.length ) continue;
      out.set(uid, { vis: l.some((s) => s.vis), since: Math.min(...l.map(sn)) });
    }
    return out;
  }

  /** Which of a user's tabs acts for it: a visible one first, then the one online longest, then the page id. */
  function leadTab(uid) {
    const l = live(uid);
    l.sort((a, b) => (b.vis - a.vis) || (sn(a) - sn(b)) || (a.tab < b.tab ? -1 : a.tab > b.tab ? 1 : 0));
    return l[0]?.tab ?? null;
  }

  /** Should this page announce itself now (the TAB_BEAT)? While it has, or the election knows, a sibling page. */
  function beatDue() {
    const me = self(); if ( !me ) return false;
    if ( (tabs.get(me.uid)?.size ?? 0) > 1 ) return true;
    const els = alive();
    return !!els && [...els].some((k) => k !== me.page);
  }

  return { note, drop, dropUser, live, states, leadTab, beatDue, _tabs: tabs };
}
