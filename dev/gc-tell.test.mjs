// R5: a chunk the active GM's GC tombstoned is taken out of `known` on the OTHER GM clients too (another GM, the same GM's second tab):
// they are told over the socket; a message from a player, or about a folder this client never knew, changes nothing.
// Run: node dev/gc-tell.test.mjs
globalThis.Hooks = { on() {}, once() {}, off() {}, callAll() {}, call() {} };
globalThis.foundry = { utils: { getRoute: (p) => p } };
const users = new Map([["gm2", { isGM: true }], ["p1", { isGM: false }]]);
globalThis.game = { world: { id: "w" }, user: { isGM: true }, users: { activeGM: null, get: (id) => users.get(id) }, scenes: [], settings: { get: () => true } };
globalThis.CONFIG = {};
const S = await import("../scripts/net/stream.mjs");
let bad = 0, n = 0;
const ok = (c, m) => { n++; if ( !c ) { bad++; console.error("FAIL", m); } };
const dir = "worlds/w/moinen-maps/scene1";
S.known(dir).add("aaa"); S.known(dir).add("bbb");
S.onGcSocket({ t: "gcDead", dir, ids: ["aaa"] }, "p1");
ok(S.known(dir).has("aaa"), "a player's message changes nothing");
S.onGcSocket({ t: "gcDead", dir, ids: ["aaa", 5] }, "gm2");
ok(!S.known(dir).has("aaa") && S.known(dir).has("bbb"), "a GM's message takes the tombstoned id out, the rest stays");
S.onGcSocket({ t: "gcDead", dir: "worlds/w/other", ids: ["x"] }, "gm2");
ok(true, "a folder never known: no error");
S.onGcSocket({ t: "other", dir, ids: ["bbb"] }, "gm2");
ok(S.known(dir).has("bbb"), "another message kind is not taken");
console.log(bad ? `gc-tell FAIL (${bad})` : `gc-tell: ${n} checks ok`);
process.exitCode = bad ? 1 : 0;
