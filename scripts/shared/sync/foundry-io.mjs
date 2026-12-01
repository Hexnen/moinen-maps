// The io adapter over Foundry v14 globals. The only file of the library (with index.mjs) that touches Foundry; test/sim.mjs
// builds the same shape for node. Call after Foundry's "init" started: game.socket and game.userId exist then (the socket
// connects before init, TH's old registerTabLeader relied on it), but game.users does NOT: client/game.mjs Game#initialize
// calls Hooks.callAll("init") and only later setupGame() -> initializeDocuments() creates the world collections [K v14 build
// 363, game.mjs:652 vs :730]. users()/user() therefore read game.users lazily (empty until "setup"; the sync pilot in TH
// found this live: sync() in init threw).
//
// io shape (every primitive takes it):
//   userId, now(), setTimer(fn, ms), clearTimer(t), randomID(n)
//   users() -> [User]          user-likes with id, role, isGM, active, viewedScene, hasPermission(p)
//   user(id) -> User | null
//   socket {emit(channel, msg, {recipients}?), on(channel, fn(msg, senderId))} | null
//   onConnect(fn)              socket.io "connect" (a REconnect: the first connect happened before init)
//   query(userId, name, data, {timeout}) -> Promise          User#query (F2)
//   registerQuery(name, fn)    CONFIG.queries[name] = fn
//   hooks {on(name, fn)}
//   session {get(k), set(k, v)} | null                       sessionStorage (per tab; copied by "duplicate tab", F13 [W])
//   broadcastChannel(name) -> {post(msg), on(fn), close()} | null   same browser only (F13 [W])
//   onPageHide(fn), onPageShow(fn(persisted)), ready(fn)
//   trace                      the page's event ring
// stage 1b (S5-S11):
//   online()                   the socket is connected (socket.io `connected`; a silent network cut shows late [W])
//   serverNow()                game.time.serverTime: server clock, not this computer's (F11 [K] time.mjs:80-83)
//   mono()                     performance.now(): local, never jumps
//   sceneId()                  the scene this page's canvas shows (canvas.scene, else game.scenes.viewed)
//   deletion()                 new ForcedDeletion() (F8 [K] common/data/operators.mjs)
//   doc(ref) -> {id, read(), update(changes, options)} | null    ref: a Document or a UUID (resolved at each call)
//   settings {scope(key), get(key), exists(key), set(key, value, options), onChange(fn(key, {source, options, userId}))}
//       key = "namespace.name". F9 [K] client-settings.mjs:291-300 (world: update the first Setting, else create; options
//       reach every client), setting.mjs:41-51 (create/updateSetting everywhere with userId); F10 [K] :312-329 (client:
//       localStorage, clientSettingChanged only in the writing tab) + the `storage` event in the other tabs [W].
export function foundryIO({ trace = null } = {}) {
  const g = globalThis;
  const game = g.game;
  if ( !game?.socket ) throw new Error("moinen-sync: Foundry is not initialised yet (call in init or later)");
  const store = (name) => {
    try {
      const s = g[name];
      if ( !s ) return null;
      return { get: (k) => s.getItem(k), set: (k, v) => s.setItem(k, v) };
    } catch { return null; }
  };
  return {
    userId: game.userId,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (t) => clearTimeout(t),
    randomID: (n = 16) => g.foundry.utils.randomID(n),
    serverNow: () => game.time?.serverTime ?? Date.now(),
    mono: () => (typeof g.performance?.now === "function" ? g.performance.now() : Date.now()),
    online: () => !!game.socket?.connected,
    sceneId: () => g.canvas?.scene?.id ?? game.scenes?.viewed?.id ?? null,
    deletion: () => new g.foundry.data.operators.ForcedDeletion(),
    doc: (ref) => {
      const get = () => (typeof ref === "string" ? g.fromUuidSync?.(ref) ?? null : ref ?? null);
      const d = get();
      if ( !d ) return null;
      return {
        id: d.uuid ?? d.id,
        read: () => get()?._source ?? null,
        update: (changes, options) => { const x = get(); return x ? x.update(changes, options) : Promise.reject(new Error("noDoc")); }
      };
    },
    settings: settingsIO(g, game),
    users: () => game.users?.contents ?? [],
    user: (id) => game.users?.get(id) ?? null,
    socket: {
      emit: (channel, msg, opts) => (opts ? game.socket.emit(channel, msg, opts) : game.socket.emit(channel, msg)),
      on: (channel, fn) => game.socket.on(channel, fn)
    },
    onConnect: (fn) => game.socket.on("connect", fn),
    query: async (userId, name, data, opts) => {
      const u = game.users?.get(userId);
      if ( !u ) throw new Error(`User [${userId}] is not active`);
      return u.query(name, data, opts);
    },
    registerQuery: (name, fn) => { g.CONFIG.queries[name] = fn; },
    hooks: { on: (name, fn) => g.Hooks.on(name, fn), off: (name, id) => g.Hooks.off(name, id) },
    session: store("sessionStorage"),
    broadcastChannel: (name) => {
      if ( typeof g.BroadcastChannel !== "function" ) return null;
      const ch = new g.BroadcastChannel(name);
      return { post: (m) => ch.postMessage(m), on: (fn) => ch.addEventListener("message", (e) => fn(e.data)), close: () => ch.close() };
    },
    onPageHide: (fn) => g.addEventListener?.("pagehide", (e) => fn(!!e.persisted)),
    onPageShow: (fn) => g.addEventListener?.("pageshow", (e) => fn(!!e.persisted)),
    ready: (fn) => { if ( game.ready ) fn(); else g.Hooks.once("ready", fn); },
    trace
  };
}

function settingsIO(g, game) {
  const split = (key) => { const i = String(key).indexOf("."); return [key.slice(0, i), key.slice(i + 1)]; };
  const conf = (key) => game.settings?.settings?.get(key) ?? null;
  const listeners = new Set();
  let wired = false;
  const fire = (key, info) => { for ( const fn of [...listeners] ) { try { fn(key, info); } catch ( e ) { console.warn("moinen-sync | settings listener", e); } } };
  const wire = () => {
    if ( wired ) return;
    wired = true;
    g.Hooks.on("clientSettingChanged", (key, value, options) => fire(key, { source: "client", options }));
    g.Hooks.on("createSetting", (doc, options, userId) => fire(doc.key, { source: "world", options, userId }));
    g.Hooks.on("deleteSetting", (doc, options, userId) => fire(doc.key, { source: "world", options, userId }));
    g.Hooks.on("updateSetting", (doc, changed, options, userId) => { if ( changed && "value" in changed ) fire(doc.key, { source: "world", options, userId }); });
    g.addEventListener?.("storage", (e) => { if ( e.key && (!e.storageArea || e.storageArea === g.localStorage) ) fire(e.key, { source: "storage" }); });
  };
  return {
    scope: (key) => conf(key)?.scope ?? null,
    get: (key) => game.settings.get(...split(key)),
    exists: (key) => {
      const c = conf(key);
      if ( !c ) return false;
      if ( c.scope === "client" ) return g.localStorage?.getItem(key) != null;
      return !!game.settings.storage.get("world")?.getSetting?.(key, c.scope === "user" ? game.userId : null);
    },
    set: (key, value, options) => game.settings.set(...split(key), value, options),
    onChange: (fn) => { wire(); listeners.add(fn); return () => listeners.delete(fn); }
  };
}
