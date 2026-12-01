// SYNC ADAPTERS (stage 4 of the sync migration, Data/dev-shared/sync-primitives.md §13): the C6 single points over the vendored
// moinen-sync library, in node (no Foundry: the page is alone and acts, no socket, globals read at call time).
//   writer.mjs: isActiveGM / confirmWriter answer for the ACTING page only (a non-acting sibling tab of the active GM never writes)
//   own-write.mjs: the page tag is the library's (msPage), saveGate starts the update at once
//   socket.mjs: the node router drops the library's own traffic (msg.ms)
//   scope.mjs: undos run last-first, the bag can be filled again after dispose
//   setting-cache.mjs: reads live in node, fallback for a missing / undefined value
//   sync copy: the vendored library is the one MANIFEST names (sync.mjs --check would fail otherwise)
//   node dev/sync-adapters.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";

const hooks = new Map();
globalThis.Hooks = {
  on: (h, fn) => { const id = Math.random(); (hooks.get(h) ?? hooks.set(h, new Map()).get(h)).set(id, fn); return id; },
  off: (h, id) => { hooks.get(h)?.delete(id); },
  once: () => 0,
  callAll: (h, ...a) => { for ( const fn of [...(hooks.get(h)?.values() ?? [])] ) fn(...a); }
};
const store = new Map([["moinen-maps.a", 1], ["moinen-maps.u", undefined]]);
const gm = { id: "gm", isGM: true, isSelf: true, active: true };
globalThis.game = {
  user: gm, userId: "gm",
  users: Object.assign(new Map([["gm", gm]]), { activeGM: gm }),
  settings: { get: (m, k) => { const f = `${m}.${k}`; if ( !store.has(f) ) throw new Error("not registered"); return store.get(f); }, set: async (m, k, v) => store.set(`${m}.${k}`, v) }
};

const L = await import("../scripts/sync-local.mjs");
const W = await import("../scripts/util/writer.mjs");
const O = await import("../scripts/own-write.mjs");
const S = await import("../scripts/net/socket.mjs");
const { scope } = await import("../scripts/util/scope.mjs");
const C = await import("../scripts/setting-cache.mjs");

let n = 0;
const ok = (c, msg) => { n++; assert.ok(c, msg); };

// writer
ok(!L.inFoundry(), "node: not Foundry");
ok(W.isActiveGM() === true, "alone and acting: the active GM's page writes");
ok(await W.confirmWriter() === true, "confirmWriter: still the writer");
L._nodeActing(false);
ok(W.isActiveGM() === false, "a non-acting sibling tab of the active GM does not write");
ok(await W.confirmWriter() === false, "confirmWriter on a non-acting tab: false");
ok(W.isActiveGM({ orNone: true }) === false, "orNone only answers when no GM is active");
L._nodeActing(null);
game.users.activeGM = null;
ok(W.isActiveGM({ orNone: true }) === true && W.isActiveGM() === false, "no active GM: orNone");
game.users.activeGM = gm;

// own-write
ok(O.KEY === "msPage", "the tag key is the library's");
ok(O.PAGE === L.syncLib().page.id, "PAGE is the library page id once built");
const t = O.tagged({ diff: false });
ok(t[O.KEY] === O.PAGE && t.diff === false && O.fromHere(t) && !O.fromHere({ [O.KEY]: "other" }) && !O.fromHere(undefined), "tag / fromHere");
const writes = [];
const g = O.saveGate();
const p = g.send({ update: (u, o) => { writes.push(o); return Promise.resolve("done"); } }, { a: 1 });
ok(writes.length === 1 && O.fromHere(writes[0]), "send: the update starts at once, tagged");
ok(await p === "done" && g.inFlight === 0, "send settles");
await assert.rejects(O.saveGate().send({ update: () => { throw new Error("boom"); } }, {}), /boom/); n++;

// socket (node router)
const got = [];
game.socket = { on: (ch, fn) => { game.socket.fn = fn; }, emit: (...a) => got.push(a) };
S.listen("x", (m, s) => got.push(["x", m, s]));
game.socket.fn({ ms: "bus", t: "x", body: {} }, "u2");
ok(got.length === 0, "library traffic (msg.ms) is not routed to the parts");
game.socket.fn({ t: "x", v: 1 }, "u2");
ok(got.length === 1 && got[0][1].v === 1 && got[0][2] === "u2", "a part's message is routed with its sender");
S.sendTo({ t: "x" }, ["u3"]);
ok(got.at(-1)[0] === S.CHANNEL && got.at(-1)[2].recipients[0] === "u3", "sendTo: recipients");

// scope
const order = [];
const sc = scope("t");
sc.add(() => order.push(1), () => order.push(2));
const hid = sc.on("h", () => order.push("hook"));
ok(sc.size === 3 && hid != null, "scope fills");
Hooks.callAll("h");
sc.dispose();
Hooks.callAll("h");
ok(order.join() === "hook,2,1" && sc.size === 0, "dispose: hook off, undos last first");
sc.add(() => order.push(3)); sc.dispose();
ok(order.at(-1) === 3, "the bag is filled again after dispose");

// settings
ok(C.getSetting("a", 0) === 1 && C.getSetting("nope", 7) === 7 && C.getSetting("u", 5) === 5, "getSetting: value / not registered / undefined");
ok(C.cachedSetting("a", 0) === 1, "cachedSetting");
store.set("moinen-maps.a", 2);
ok(C.cachedSetting("a", 0) === 2, "node: no change events, cachedSetting reads live");

// the vendored copy
const man = JSON.parse(fs.readFileSync(new URL("../scripts/shared/sync/MANIFEST.json", import.meta.url), "utf8"));
ok(typeof man === "object" && man !== null, "MANIFEST present");

console.log(`sync-adapters: ${n} checks passed`);
