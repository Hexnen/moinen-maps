// node dev/destruction-depthlink.test.mjs
// api.destruction.depthLink v1 (destruction.mjs, display.mjs depthBounds / isEntering / entryStart): the READ-ONLY view a module
// that drapes the damage over a depth map reads (moinens-map-parallax dev/destruction.md). Checks: the contract's shape and its
// null answers without a display or state; bounds = the union of the cull rects (rect + 48 art px) of the shown areas, the ones
// fading out and the erasers, filtered by the asked view, in scene px through the art pixel size and the origin; entering / the
// latest entry start; nothing written (the readers change no field of the display).
const mk = () => { const C = class {}; return new Proxy(C, { get: (t, k) => (k in t ? t[k] : mk()) }); };
globalThis.PIXI = new Proxy({}, { get: (t, k) => (t[k] ??= mk()) });
globalThis.CONFIG = {};
globalThis.game = { settings: { get: () => null, register() {} }, modules: new Map(), i18n: { localize: (s) => s } };
const calls = [];
globalThis.Hooks = { on() {}, once() {}, callAll: (...a) => calls.push(a) };
// (utils.randomID a real function: own-write.mjs, imported by destruction.mjs since bughunt round 5, calls it at load)
globalThis.foundry = new Proxy({ utils: new Proxy({ randomID: () => "testpage" }, { get: (t, k) => (k in t ? t[k] : mk()) }) }, { get: (t, k) => (k in t ? t[k] : mk()) });
globalThis.window = globalThis; globalThis.document = { addEventListener() {} };

const { DestructionDisplay } = await import("../scripts/destruction/display.mjs");
const { destructionApi } = await import("../scripts/destruction/destruction.mjs");

let n = 0, fails = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } else if ( process.env.VERBOSE ) console.log(`ok   ${msg}`); };
const P = DestructionDisplay.prototype;

// ---- contract
const L = destructionApi.depthLink;
ok(L && L.v === 1 && Object.isFrozen(L), "depthLink v1, frozen");
ok(["layers", "bounds", "entering", "holes"].every((k) => typeof L[k] === "function"), "readers are functions");
ok(L.layers() === null && L.bounds() === null && L.entering() === false && L.holes() === null, "no display / no state: null answers");
ok(calls.length === 0, "reading fires no hook");

// ---- bounds
const area = (x0, y0, x1, y1, extra = {}) => ({ info: { rect: { x0, y0, x1, y1 } }, ...extra });
const D = { ap: 2, origin: { x: 100, y: 50 }, order: [area(10, 10, 20, 30), area(500, 500, 520, 510)], dying: [area(-30, 5, 0, 6)], erasers: new Map([["e", { erase: true, info: { rect: { x0: 40, y0: 0, x1: 60, y1: 4 } } }]]) };
const snap = JSON.stringify(D, (k, v) => (v instanceof Map ? [...v] : v));
const b = P.depthBounds.call(D);
// union in art px: x -30..520, y 0..510; +48 margin; scene = origin + art * ap
ok(b && b.x === 100 + (-30 - 48) * 2 && b.y === 50 + (0 - 48) * 2 && b.w === (550 + 96) * 2 && b.h === (510 + 96) * 2, `all areas ${JSON.stringify(b)}`);
// a view around the first area only (scene px): the far area is left out, the eraser and the fading one (in reach) stay
const view = { x: 100 + 0 * 2, y: 50 + 0 * 2, w: 80 * 2, h: 60 * 2 };
const bv = P.depthBounds.call(D, view);
ok(bv && bv.x === 100 + (-30 - 48) * 2 && bv.x + bv.w === 100 + (60 + 48) * 2 && bv.y + bv.h === 50 + (30 + 48) * 2, `view ${JSON.stringify(bv)}`);
// every cull rect meeting the view is inside the answer (nothing the filter could clip)
for ( const g of [...D.order, ...D.dying, ...D.erasers.values()] ) {
  const r = g.info.rect, c = { x: 100 + (r.x0 - 48) * 2, y: 50 + (r.y0 - 48) * 2, x1: 100 + (r.x1 + 48) * 2, y1: 50 + (r.y1 + 48) * 2 };
  const meets = !(c.x > view.x + view.w || c.y > view.y + view.h || c.x1 < view.x || c.y1 < view.y);
  if ( meets ) ok(c.x >= bv.x && c.y >= bv.y && c.x1 <= bv.x + bv.w && c.y1 <= bv.y + bv.h, `cull rect inside ${JSON.stringify(r)}`);
}
ok(P.depthBounds.call(D, { x: 1e5, y: 1e5, w: 10, h: 10 }) === null, "view far away: null");
ok(P.depthBounds.call({ ...D, order: [], dying: [], erasers: new Map() }) === null, "nothing shown: null");
ok(P.depthBounds.call({ ...D, order: [area(0, 0, 10, 10, { dead: true })], dying: [], erasers: new Map() }) === null, "dead areas do not count");
ok(JSON.stringify(D, (k, v) => (v instanceof Map ? [...v] : v)) === snap, "bounds writes nothing");

// ---- entering / start
const E = { order: [area(0, 0, 1, 1), area(0, 0, 1, 1, { anim: { start: 5000 } }), area(0, 0, 1, 1, { fade: { start: 7000 } })], pending: new Map([[{}, { opts: { start: 9000 } }]]), enterQueue: new Map() };
ok(P.isEntering.call(E) === true, "an area with an entry: entering");
ok(P.entryStart.call(E) === 9000, "latest start counts the pending entries");
ok(P.isEntering.call({ order: [area(0, 0, 1, 1)], pending: new Map(), enterQueue: new Map([[{}, { start: 1 }]]) }) === true, "a queued Detonate: entering");
ok(P.entryStart.call({ order: [], pending: null, enterQueue: new Map([[{}, { start: 1234 }]]) }) === 1234, "queued start");
ok(P.isEntering.call({ order: [area(0, 0, 1, 1)], pending: null, enterQueue: null }) === false, "nothing playing");
ok(P.entryStart.call({ order: [], pending: null, enterQueue: null }) === 0, "no start");

console.log(fails ? `destruction-depthlink: ${fails} of ${n} FAILED` : `destruction-depthlink: ok (${n} checks: contract, bounds, entering)`);
process.exit(fails ? 1 : 0);
