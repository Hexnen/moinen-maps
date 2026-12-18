const MODULE = "moinen-maps";   // (no import of config.mjs: node-tested modules use this without Foundry)

/**
 * SETTINGS, the module's one place to read and follow its settings (cleanup C6; stage 4 of the sync migration: a thin adapter over the
 * moinen-sync `settings` primitive, S9, sync-local.mjs).
 *   getSetting(key, fallback)        one read; the fallback instead of an exception (a setting read before it is registered) and for an
 *                                    undefined value
 *   cachedSetting(key, fallback)     a read kept until the setting changes (hot paths): dropped on this tab's client write, any world write
 *                                    (create / update / delete, every client) and a client write in ANOTHER tab of this browser (the
 *                                    `storage` event; before stage 4 that one came through only after a 1 s expiry)
 *   dropCachedSettings()             drop every kept read (a setting's own onChange runs BEFORE the hooks that drop it)
 *   onSetting(keys, fn)              fn(key) when one of these CLIENT settings of the module changes, also from another tab; -> off()
 *   onWorldSetting(keys, fn, opts)   fn(key) when one of these WORLD settings is created / updated / deleted; -> off()
 * Node checks: no change events, so cachedSetting reads live; onSetting / onWorldSetting go through the global Hooks (read at call time:
 * the checks swap `game` and `Hooks`).
 */
import { inFoundry, syncLib } from "./sync-local.mjs";

const full = (key) => `${MODULE}.${key}`;

/** game.settings.get with a fallback instead of an exception. */
export function getSetting(key, fallback) {
  let S; try { S = syncLib(); } catch { try { return globalThis.game.settings.get(MODULE, key) ?? fallback; } catch { return fallback; } }   // (before init)
  return S.settings.get(full(key), fallback);
}

/**
 * PERF: a setting read once per frame. game.settings.get builds a setting document each time (garbage on every frame and ~10 us): the value
 * is kept until a change of the key drops it. `keepFailed` (C6) is gone: a read that failed (not registered yet) is never kept.
 */
export const dropCachedSettings = () => { try { syncLib().settings.clear(); } catch { /* not built */ } };

export function cachedSetting(key, fallback) {
  let S; try { S = syncLib(); } catch { return getSetting(key, fallback); }   // (before init: read live)
  return S.settings.cached(full(key), fallback);
}

/**
 * Call `fn(key)` whenever one of these client settings of the module changes (key without the module prefix). Returns the unsubscribe.
 * @param {string[]} keys
 * @param {(key: string) => void} fn
 */
export function onSetting(keys, fn) {
  const prefix = `${MODULE}.`;
  if ( inFoundry() ) return syncLib().settings.watch(keys.map(full), (key, value, info) => { if ( info.source !== "world" ) fn(key.slice(prefix.length)); });
  const id = Hooks.on("clientSettingChanged", (key) => {
    if ( !String(key).startsWith(prefix) ) return;
    const k = key.slice(prefix.length);
    if ( keys.includes(k) ) fn(k);
  });
  return () => Hooks.off("clientSettingChanged", id);
}

/**
 * The same for WORLD settings: Foundry fires no "clientSettingChanged" for them (they are Setting documents in the world database);
 * their create / update / delete hooks run on every connected client, the one that wrote the value included.
 * `module`: another module's settings (keys without its prefix); `hooks`: fewer of the three document hooks.
 * @param {string[]} keys
 * @param {(key: string) => void} fn
 */
export function onWorldSetting(keys, fn, { module = MODULE, hooks = ["createSetting", "updateSetting", "deleteSetting"] } = {}) {
  const prefix = `${module}.`;
  const on = (doc) => {
    const key = String(doc?.key ?? "");
    if ( key.startsWith(prefix) && keys.includes(key.slice(prefix.length)) ) fn(key.slice(prefix.length));
  };
  const ids = hooks.map((h) => [h, Hooks.on(h, on)]);
  return () => { for ( const [h, id] of ids ) Hooks.off(h, id); };
}

/**
 * READ-MODIFY-WRITE, one at a time per `key`: a world setting or a scene flag changes here only when the server answers, so a change
 * built while the one ahead is still on its way would write that one away (two quick clicks in a panel). -> run()'s promise
 */
const turns = new Map();
export function inTurn(key, run) {
  const p = (turns.get(key) ?? Promise.resolve()).then(run);
  turns.set(key, p.catch(() => {}));
  return p;
}
/** A world object setting edited: `fn(the value stored when its turn comes)` -> the next one (undefined or equal: no write). -> Promise<wrote> */
export function updateSetting(key, fn) {
  return inTurn(key, async () => {
    const cur = globalThis.game.settings.get(MODULE, key), next = fn(cur);
    if ( next === undefined || JSON.stringify(next) === JSON.stringify(cur) ) return false;
    await globalThis.game.settings.set(MODULE, key, next);
    return true;
  });
}
