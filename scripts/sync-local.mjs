/**
 * SYNC: the module's ONE place that builds the vendored moinen-sync library (scripts/shared/sync/, never edited here: it is written by
 * Data/dev-shared/moinen-sync/sync.mjs). Stage 4 of the sync migration (2026-12-01, Data/dev-shared/sync-primitives.md §13). The C6 single
 * points are thin adapters over it:
 *   util/writer.mjs     S1 + S2  the writer = the active GM's ACTING page (one page of that GM, not every tab), catch-up when a page becomes it
 *   net/socket.mjs      S4       one bus on the module socket (envelope, own page dropped, replays dropped)
 *   own-write.mjs       S1 + S5  PAGE = the library's page id; tags / saveGate = docWrite.gate (echo by page tag)
 *   setting-cache.mjs   S9       settings.get / cached (dropped on any change, also a client write in another tab) / watch
 *   util/scope.mjs      S10      scope
 *
 * ALL PAGES OF A TABLE MUST RUN THE SAME VERSION of this module: the socket messages travel in the bus envelope now and the pages of one
 * user talk the library's page protocol. Reload every client after an update.
 *
 * Foundry vs node: in Foundry (game is foundry.Game) the library is built at init by main.mjs (syncLib()); the page election runs on the
 * carrier module's socket (the lowest id among the active modules that carry a copy: invincible-plus-ultra when it is on, else this one).
 * In the node checks (a plain fake `game`) the page is alone and always acts, there is no socket and no hooks, and every read goes to the
 * globals AT CALL TIME (the checks swap `game` between fake seats).
 */
import { sync, createPage, createModule } from "./shared/sync/index.mjs";
import { createScopes } from "./shared/sync/scope.mjs";

export const MOD = "moinen-maps";
const ROLES = Object.freeze(["activeGM"]);

/** Foundry proper: `game` is the client's Game instance (node checks build plain objects, some with Proxy stubs: no false positive). */
export function inFoundry() {
  const G = globalThis.foundry?.Game, g = globalThis.game;
  if ( typeof G !== "function" || !g || typeof g !== "object" ) return false;
  const proto = Object.getPrototypeOf(g);
  return proto !== Object.prototype && proto !== null && g.constructor === G && !!g.socket;
}

const rid = (n = 16) => {
  const id = globalThis.foundry?.utils?.randomID?.(n);
  if ( typeof id === "string" ) return id;
  let s = ""; while ( s.length < n ) s += Math.random().toString(36).slice(2);
  return s.slice(0, n);
};

/* ---------------------------------------------------------------- the page id (S1) and the page load it replaced */

const BOOT_KEY = "mm-zones-boot";
const navReload = () => { try { return globalThis.performance?.getEntriesByType?.("navigation")?.[0]?.type === "reload"; } catch { return false; } };
/**
 * PAGE: this page load's id: a random id at import, the library page's id once the library is built (init). A live binding: read it at use
 * (`import { PAGE }` sees the new value), never copy it into a constant at import.
 */
export let PAGE = rid();
/** The page load this TAB had before a reload (sessionStorage); null for a new tab and for a duplicated one (it copies sessionStorage). */
export let PREV_PAGE = null;
const prevStored = (() => { try { return globalThis.sessionStorage?.getItem(BOOT_KEY) ?? null; } catch { return null; } })();
const remember = () => { try { globalThis.sessionStorage?.setItem(BOOT_KEY, PAGE); } catch { /* blocked */ } };
PREV_PAGE = navReload() ? prevStored : null;
remember();

let lib = null, nodeActing = null, initSeen = false;
// (the library picks its copy among every module's copies, so it is built at init at the earliest: every esmodule is loaded by then)
globalThis.Hooks?.once?.("init", () => { initSeen = true; });
/** The library's handles for this module (built once: in Foundry at init by main.mjs, in node at first use). Throws before init. */
export function syncLib() {
  if ( lib ) return lib;
  if ( inFoundry() ) {
    if ( !initSeen ) throw new Error("moinen-maps: the sync library is built at init");
    lib = sync(MOD);
  }
  else {
    const io = nodeIO();
    const pg = createPage(io, { channel: null });
    // node checks: a test may make this page a non-acting sibling (_nodeActing(false)) to see what the other tab does
    const acting = () => (nodeActing === null ? true : nodeActing);
    Object.assign(pg, { acting: async () => acting(), actingNow: acting, confirm: async () => acting() });
    lib = createModule({ io, page: pg, ns: MOD, tickMs: 0 });
  }
  for ( const r of ROLES ) if ( !lib.role.has(r) ) lib.role.define(r, "activeGM");
  PAGE = lib.page.id;
  remember();
  return lib;
}
/** node checks only: null = alone and acting (default); false = this page is a non-acting sibling tab; true = acting. */
export function _nodeActing(v) { nodeActing = v === null || v === undefined ? null : !!v; try { lib?.role.refresh(); } catch { /* not built */ } }
/** node checks only: forget the built library (a check that swaps `game` for another seat builds it again). */
export function _resetSync() { lib = null; nodeActing = null; }

/** The io of a node check: the fake game's users, settings and CONFIG.queries at call time; no socket, no hooks. */
function nodeIO() {
  const g = () => globalThis.game;
  const split = (key) => { const s = String(key), i = s.indexOf("."); return [s.slice(0, i), s.slice(i + 1)]; };
  return {
    get userId() { return g()?.user?.id ?? g()?.userId ?? null; },
    now: () => Date.now(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t), randomID: rid,
    serverNow: () => Date.now(), mono: () => globalThis.performance?.now?.() ?? Date.now(), online: () => true, sceneId: () => globalThis.canvas?.scene?.id ?? null,
    deletion: () => { const FD = globalThis.foundry?.data?.operators?.ForcedDeletion; return typeof FD === "function" ? new FD() : null; },
    doc: (ref) => (ref && typeof ref.update === "function"
      ? { id: ref.uuid ?? ref.id ?? "doc", read: () => ref._source ?? ref, update: (c, o) => ref.update(c, o) } : null),
    users: () => { const u = g()?.users; try { return !u ? [] : u.contents ? [...u.contents] : typeof u.values === "function" ? [...u.values()] : typeof u[Symbol.iterator] === "function" ? [...u] : []; } catch { return []; } },
    user: (id) => { try { return g()?.users?.get?.(id) ?? null; } catch { return null; } },
    settings: {
      scope: (key) => { try { return g()?.settings?.settings?.get?.(key)?.scope ?? null; } catch { return null; } },
      get: (key) => g().settings.get(...split(key)),
      exists: () => true,
      set: (key, value, options) => g().settings.set(...split(key), value, options),
      onChange: null          // no change events in node: settings.cached reads live (never stale)
    },
    socket: null, hooks: null, session: null, trace: null,
    registerQuery: (name, fn) => { const C = (globalThis.CONFIG ??= {}); (C.queries ??= {})[name] = fn; },
    query: async () => { throw new Error("timeout"); }
  };
}

/* ---------------------------------------------------------------- S10 scope (globals read at call time: node checks swap Hooks) */

export const scopes = createScopes({
  io: {
    hooks: { on: (h, fn) => globalThis.Hooks.on(h, fn), off: (h, id) => globalThis.Hooks.off(h, id) },
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (t) => clearTimeout(t),
    sceneId: () => globalThis.canvas?.scene?.id ?? null, trace: null
  }
});
