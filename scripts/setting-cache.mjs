const MODULE = "moinen-maps";   // (no import of config.mjs: node-tested modules use this without Foundry)

/**
 * SETTINGS, the module's one place to read and follow its settings (cleanup C6: the shape the moinen-sync `settings` primitive, S9,
 * replaces later: `settings.get` / `settings.cached` / `settings.watch`).
 *   getSetting(key, fallback)        one read; the fallback instead of an exception (a setting read before it is registered)
 *   cachedSetting(key, fallback)     a read kept for at most a second (hot paths), dropped at once on any setting change
 *   dropCachedSettings()             drop every kept read (a setting's own onChange runs BEFORE the hooks below)
 *   onSetting(keys, fn)              fn(key) when one of these CLIENT settings of the module changes; -> off()
 *   onWorldSetting(keys, fn, opts)   fn(key) when one of these WORLD settings is created / updated / deleted; -> off()
 * Foundry only through globalThis, at call time (the node tests swap `game` and `Hooks`).
 */

/** game.settings.get with a fallback instead of an exception. */
export function getSetting(key, fallback) {
  try { return globalThis.game.settings.get(MODULE, key); } catch { return fallback; }
}

/**
 * PERF: a setting read once per frame. game.settings.get builds a setting document each time (garbage on every frame and ~10 us); the
 * value is kept here, read again after a setting changes and at most once a second anyway (a change written by another tab of the same
 * browser arrives through that second). `keepFailed: false`: a read that failed (the fallback) is not kept - the next call reads again.
 */
const cache = new Map();
export const dropCachedSettings = () => cache.clear();
for ( const h of ["clientSettingChanged", "createSetting", "updateSetting", "deleteSetting"] ) globalThis.Hooks?.on?.(h, dropCachedSettings);

export function cachedSetting(key, fallback, { keepFailed = true } = {}) {
  const c = cache.get(key), t = performance.now();
  if ( c && t - c.at < 1000 ) return c.v;
  let v; try { v = globalThis.game.settings.get(MODULE, key); } catch { if ( !keepFailed ) return fallback; v = fallback; }
  if ( c ) { c.v = v; c.at = t; } else cache.set(key, { v, at: t });
  return v;
}

/**
 * Call `fn(key)` whenever one of these client settings of the module changes (key without the module prefix). Returns the unsubscribe.
 * @param {string[]} keys
 * @param {(key: string) => void} fn
 */
export function onSetting(keys, fn) {
  const prefix = `${MODULE}.`;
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
