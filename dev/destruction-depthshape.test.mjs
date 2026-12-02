// node dev/destruction-depthshape.test.mjs
// The dent's shape for a depth reader (scripts/destruction/depth-shape.mjs, display.mjs depthShape / depthReach, depthLink.shape):
// an area's dent is read from its atlas (its cover = the torn outline, the plates that stay at the surface, the heaved ones as the
// lip; chips and sunk plates follow the floor), only for the kinds that open the ground; the raster lays the dents in creation order
// (a later area wins, an erase clears, a plate counts only over a hole, an area without pixels falls back to its painted cells); the
// display leaves out what fades out and the areas whose entry starts later; the reach is how far an outline leaves its cells.
const mk = () => { const C = class {}; return new Proxy(C, { get: (t, k) => (k in t ? t[k] : mk()) }); };
globalThis.PIXI = new Proxy({}, { get: (t, k) => (t[k] ??= mk()) });
globalThis.CONFIG = {};
globalThis.game = { settings: { get: () => null, register() {} }, modules: new Map(), i18n: { localize: (s) => s } };
globalThis.Hooks = { on() {}, once() {}, callAll() {} };
globalThis.foundry = new Proxy({ utils: new Proxy({ randomID: () => "testpage" }, { get: (t, k) => (k in t ? t[k] : mk()) }) }, { get: (t, k) => (k in t ? t[k] : mk()) });
globalThis.window = globalThis; globalThis.document = { addEventListener() {} };

const { dentOf, rasterDent, DENT, RASTER, OPEN } = await import("../scripts/destruction/depth-shape.mjs");
const { DestructionDisplay } = await import("../scripts/destruction/display.mjs");
const { destructionApi } = await import("../scripts/destruction/destruction.mjs");
const { byteOf, TYPES } = await import("../scripts/destruction/model.mjs");

let n = 0, fails = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } else if ( process.env.VERBOSE ) console.log(`ok   ${msg}`); };
const T = (t) => TYPES.indexOf(t);

// ---- dentOf: an atlas 16 x 8 with a cover (a 4 x 4 disc-ish at atlas 0,0 -> art 10,20) and three pieces
const W = 16, buf = new Uint8Array(W * 8 * 4);
const paint = (ax, ay, a) => { buf[(ay * W + ax) * 4 + 3] = a; };
for ( let y = 0; y < 4; y++ ) for ( let x = 0; x < 4; x++ ) if ( !((x === 0 || x === 3) && (y === 0 || y === 3)) ) paint(x, y, 255);   // corners cut: a torn outline
for ( let y = 0; y < 2; y++ ) for ( let x = 0; x < 2; x++ ) { paint(5 + x, y, 255); paint(8 + x, y, 255); paint(11 + x, y, 255); }
paint(5, 1, 60);   // a soft edge pixel of a plate: not counted (alpha < 128)
const cover = { sx: 0, sy: 0, w: 4, h: 4, x: 10, y: 20 };
const pieces = [
  { sx: 5, sy: 0, w: 2, h: 2, x: 10, y: 20, chip: false, z0: 0 },     // a plate that stays (cracked)
  { sx: 8, sy: 0, w: 2, h: 2, x: 13, y: 22, chip: false, z0: 1.2 },   // a heaved plate, pushed out past the cover: the lip
  { sx: 11, sy: 0, w: 2, h: 2, x: 11, y: 21, chip: true, z0: 0.8 }    // a chip: follows the floor
];
const d = dentOf("blast", buf, W, cover, [...pieces, { sx: 11, sy: 0, w: 2, h: 2, x: 12, y: 20, chip: false, z0: -1.5 }]);   // (+ a sunk plate: floor)
ok(d && d.x === 10 && d.y === 20 && d.w === 5 && d.h === 4, `dent rect = cover + plates at rest ${JSON.stringify(d && { x: d.x, y: d.y, w: d.w, h: d.h })}`);
const at = (x, y) => d.px[(y - d.y) * d.w + x - d.x];
ok(at(10, 23) === 0 && at(12, 20) === DENT.COVER && at(10, 20) === DENT.PLATE, "the cover's torn corners are not in it (a plate may lie there)");
ok(at(11, 21) === (DENT.COVER | DENT.PLATE), "a staying plate over its cover");
ok(at(10, 21) === DENT.COVER, "a plate pixel under alpha 128 is not counted (soft edge)");
ok(at(14, 22) === (DENT.PLATE | DENT.LIP) && at(13, 22) === (DENT.COVER | DENT.PLATE | DENT.LIP), "the heaved plate: the lip, also past the cover");
ok(at(12, 21) === DENT.COVER && at(12, 20) === DENT.COVER, "a sunk plate and a chip leave the floor as it is");
for ( const t of TYPES ) ok(!!dentOf(t, buf, W, cover, pieces) === OPEN.includes(t), `only the ground-opening kinds: ${t}`);
ok(dentOf("blast", buf, W, null, pieces) === null, "no cover: no dent");

// ---- rasterDent
const obj = (x0, y0, w, h, level, t = 0) => ({ x0, y0, w, h, t, bytes: new Uint8Array(w * h).fill(level) });
const o3 = obj(5, 10, 1, 1, 3), o2 = obj(5, 10, 2, 2, 2, T("collapse"));
const R = { x0: 8, y0: 18, x1: 18, y1: 26 }, RW = 10;
const ras = rasterDent(R, [{ dent: d, type: "blast", obj: o3 }]);
const rv = (x, y) => ras[(y - R.y0) * RW + x - R.x0];
ok(rv(12, 20) === byteOf(3, T("blast")), "a cover pixel: the stroke's level and the area's kind");
ok(rv(10, 20) === 0 && rv(9, 19) === 0, "outside the torn outline: nothing (the brush cell there does not count)");
ok(rv(11, 21) === (byteOf(3, 0) | RASTER.PLATE), "plate over the hole");
ok(rv(14, 22) === RASTER.LIP, "the lip past the hole: a raised ridge only");
ok(rv(13, 22) === (byteOf(3, 0) | RASTER.PLATE | RASTER.LIP), "the lip over the hole");
ok(rv(10, 20) === 0, "a plate on a cut corner of the outline (inside the brush cell): no hole there");
// a lobe of the outline past the stroke's cells takes its level from the nearest cell (substrate.mjs levelAt)
ok(rv(10, 23) === 0 && rv(12, 23) === byteOf(3, 0), "level of a lobe");
// a later area wins where it lies (and clears an older plate), an erase clears, a kind that does not open the ground changes nothing
const d2 = { x: 11, y: 21, w: 2, h: 1, px: Uint8Array.from([DENT.COVER, DENT.COVER]) };
const er = { x: 13, y: 20, w: 2, h: 4, data: new Uint8Array(2 * 4 * 4).fill(255) };
const ras2 = rasterDent(R, [{ dent: d, type: "blast", obj: o3 }, { dent: d2, type: "collapse", obj: o2 }, { dent: d2, type: "scorch", obj: o3 }, { erase: er }]);
const rv2 = (x, y) => ras2[(y - R.y0) * RW + x - R.x0];
ok(rv2(11, 21) === byteOf(2, T("collapse")) && rv2(12, 21) === byteOf(2, T("collapse")), "a later area wins (its plate bits gone)");
ok(rv2(13, 22) === 0 && rv2(14, 22) === 0 && rv2(11, 22) === byteOf(3, 0), "an erase clears, the rest stays");
// no pixels: the painted cells (2 x 2 art px each)
const ras3 = rasterDent(R, [{ dent: null, type: "blast", obj: o3 }]);
ok(ras3[(20 - 18) * RW + 10 - 8] === byteOf(3, 0) && ras3[(21 - 18) * RW + 11 - 8] === byteOf(3, 0) && ras3[(21 - 18) * RW + 12 - 8] === 0, "no pixels: the painted cells");
ok(rasterDent({ x0: 0, y0: 0, x1: 0, y1: 5 }, [{ dent: d, type: "blast", obj: o3 }]).length === 0, "empty rect");

// ---- display.depthShape / depthReach
const P = DestructionDisplay.prototype;
const g1 = { dent: d, info: { type: "blast", rect: { x0: 10, y0: 20, x1: 15, y1: 24 } }, objIndex: 0 };
const g2 = { dent: d2, info: { type: "collapse", rect: { x0: 11, y0: 21, x1: 13, y1: 22 } }, objIndex: 2 };
const g3 = { dent: d2, info: { type: "flood", rect: { x0: 11, y0: 21, x1: 13, y1: 22 } }, objIndex: 3 };
const e = { erase: true, info: { rect: { x0: 13, y0: 20, x1: 15, y1: 24 } }, objIndex: 1, w: 2, h: 4, data: er.data };
const objects = [o3, { k: 1 }, o2, o2];
const D = { order: [g2, g1, g3], erasers: new Map([["e", e]]), pending: new Map([[g3, { opts: { start: performance.now() + 5000 } }]]), enterQueue: null, dying: [] };
const sh = P.depthShape.call(D, R, objects);
const sv = (x, y) => sh[(y - R.y0) * RW + x - R.x0];
ok(sv(11, 21) === byteOf(2, T("collapse")), "creation order (objIndex), not the order list's");
ok(sv(13, 22) === 0, "the erase stroke between them clears the older area");
ok(sv(12, 21) !== byteOf(2, T("flood")), "an area whose entry starts later is not in it yet");
D.pending = new Map([[g3, { opts: { start: performance.now() + 20 } }]]);
ok(P.depthShape.call(D, R, objects)[(21 - 18) * RW + 12 - 8] === byteOf(2, T("flood")), "one about to start is");
g1.dead = true;
ok(P.depthShape.call({ ...D, order: [g1] }, R, objects).every((v) => v === 0), "a dead area: nothing");
delete g1.dead;
// reach: the dent of g1 (art 10..15 x 20..24) past its cells (art 10..12 x 20..22): 3
ok(P.depthReach.call(D, objects) === 3, `reach ${P.depthReach.call(D, objects)}`);
D.order = [];
ok(P.depthReach.call(D, objects) === 3, "a removed area's reach still counts");

// ---- the link
const L = destructionApi.depthLink;
ok(typeof L.shape === "function" && L.shape({ x: 0, y: 0, w: 10, h: 10 }) === null, "shape(): no state, null");

console.log(`${n - fails}/${n} depth-shape checks`);
process.exit(fails ? 1 : 0);
