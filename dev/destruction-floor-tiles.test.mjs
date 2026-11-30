// node dev/destruction-floor-tiles.test.mjs
// FLOOR TILES under the damage (scripts/destruction/floor-tiles.mjs; owner 2026-11-29: damage on tiles, never on overhead ones).
// PURE: which tile documents are floor (elevation <= 0, shown, a still picture, on the viewed level), their draw order, the key.
// KEY: the ground key (source.mjs groundKey) = the background path alone without floor tiles (scenes without them keep every bake
// key), + the floor's signature with them; raised / hidden / video / other-level tiles and flags never change it; a move does.
// ORDER: applyFloorOrder puts a floor tile's mesh at 246 (under the damage 247), a raised one back at Foundry's TILES (500).
// DRAW: drawFloor hands each floor tile to the 2D context with its mesh's placement and the document's alpha.
// WIRING: every bake key in destruction.mjs is made from groundKey, the scene map samples the floor, map patches lay the floor.
import { srcOf } from "./src-family.mjs";
import fs from "node:fs";

let n = 0, fails = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } else if ( process.env.VERBOSE ) console.log(`ok   ${msg}`); };

// ---- a tiny Foundry
class Mat { constructor() { Object.assign(this, { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 }); } }
const meshOf = (doc, tex) => {
  const m = { sortLayer: 500, destroyed: false, texture: tex, anchor: { x: 0.5, y: 0.5 }, pivot: { x: 0, y: 0 }, rotation: 0, tint: 0xffffff,
    position: { x: doc.x, y: doc.y }, scale: { x: doc.width / tex.frame.width, y: doc.height / tex.frame.height } };
  m.transform = { localTransform: new Mat(), updateLocalTransform() { const t = this.localTransform; t.a = m.scale.x; t.d = m.scale.y; t.tx = m.position.x; t.ty = m.position.y; } };
  return m;
};
const imgTex = (w, h) => ({ valid: true, frame: { x: 0, y: 0, width: w, height: h }, baseTexture: { resolution: 1, resource: { source: { img: w } } } });
globalThis.HTMLVideoElement = class {};
globalThis.PIXI = { Texture: { EMPTY: {}, WHITE: {} } };
globalThis.foundry = { canvas: { groups: { PrimaryCanvasGroup: { SORT_LAYERS: { TILES: 500 } } } } };
const hooks = {};
globalThis.Hooks = { on: (h, f) => (hooks[h] ??= []).push(f) };
const tile = (id, o = {}) => {
  const d = { _id: id, x: 100, y: 100, width: 200, height: 100, rotation: 0, alpha: 1, elevation: 0, sort: 0, hidden: false, levels: new Set(),
    texture: { src: `t/${id}.webp`, anchorX: 0.5, anchorY: 0.5, scaleX: 1, scaleY: 1, tint: "#ffffff" }, flags: {}, ...o };
  d.object = { document: d, isPreview: false, mesh: meshOf(d, imgTex(400, 200)) };
  return d;
};
let docs = [];
globalThis.canvas = { level: { id: "L1" }, scene: { id: "S", get tiles() { return Object.assign([...docs], { size: docs.length }); } }, primary: { background: null } };

const F = await import("../scripts/destruction/floor-tiles.mjs");
const Src = await import("../scripts/destruction/source.mjs");

// ---- PURE
ok(F.isFloorDoc(tile("a")), "a tile at elevation 0 is floor");
ok(F.isFloorDoc(tile("a", { elevation: -5 })), "below 0 is floor");
ok(!F.isFloorDoc(tile("a", { elevation: 0.5 })), "raised (elevation > 0) is not floor");
ok(!F.isFloorDoc(tile("a", { elevation: 20 })), "an overhead roof is not floor");
ok(!F.isFloorDoc(tile("a", { hidden: true })), "a hidden tile is not floor (players do not see it)");
ok(!F.isFloorDoc(tile("a", { texture: { src: "x/water.webm" } })), "a video tile is not floor");
ok(!F.isFloorDoc(tile("a", { texture: { src: "" } })), "a tile without a picture is not floor");
ok(!F.isFloorDoc(tile("a", { alpha: 0 })), "an invisible tile is not floor");
ok(F.isFloorDoc(tile("a", { levels: new Set(["L1"]) }), "L1"), "a tile of the viewed level is floor");
ok(!F.isFloorDoc(tile("a", { levels: new Set(["L2"]) }), "L1"), "a tile of another level is not");
ok(F.isFloorDoc(tile("a", { levels: ["L1"] }), "L1"), "levels as an array");
const sorted = [tile("c", { sort: 2 }), tile("b", { sort: 1 }), tile("a", { sort: 1 }), tile("d", { elevation: -1, sort: 9 })].sort(F.floorOrder).map((d) => d._id);
ok(sorted.join() === "d,a,b,c", `draw order elevation, sort, id: ${sorted}`);

// ---- KEY
docs = [];
canvas.primary.background = null;
ok(Src.groundKey() === "", "no background, no floor: empty ground key (as before)");
const bgTex = { valid: true, orig: { width: 10, height: 10 }, frame: { x: 0, y: 0 }, baseTexture: { cacheId: "maps/bg.webp", resource: { source: {} } } };
canvas.primary.background = { texture: bgTex, visible: true, rotation: 0 };
canvas.level.background = { src: "maps/bg.webp" };
ok(Src.groundKey() === "maps/bg.webp", "no floor tiles: the ground key is the background path, unchanged");
docs = [tile("roof", { elevation: 20 }), tile("hid", { hidden: true }), tile("vid", { texture: { src: "a.mp4" } }), tile("up", { levels: new Set(["L2"]) })];
ok(Src.groundKey() === "maps/bg.webp", "raised / hidden / video / other-level tiles leave the key unchanged");
docs.push(tile("rug"));
const k1 = Src.groundKey();
ok(k1.startsWith("maps/bg.webp|floor:1:"), `a floor tile adds to the key: ${k1}`);
docs[4].flags = { "moinens-map-parallax": { tileOff: true } };
ok(Src.groundKey() === k1, "a tile's flags do not change the key");
docs[4].x += 10;
const k2 = Src.groundKey();
ok(k2 !== k1, "moving a floor tile changes the key");
docs[4].texture = { ...docs[4].texture, src: "t/other.webp" };
ok(Src.groundKey() !== k2, "a new picture changes the key");
docs[4].elevation = 10;
ok(Src.groundKey() === "maps/bg.webp", "raising the tile takes it out of the key");
docs[4].elevation = 0;
const two = [tile("p", { sort: 1 }), tile("q", { sort: 2 })];
docs = [...two]; const ka = Src.groundKey(); docs = [two[1], two[0]];
ok(Src.groundKey() === ka, "the key does not depend on the collection's order");

// ---- ORDER
const fl = tile("f"), up = tile("u", { elevation: 5 }), hid = tile("h", { hidden: true });
for ( const t of [fl, up, hid] ) F.applyFloorOrder(t.object);
ok(fl.object.mesh.sortLayer === F.FLOOR_LAYER && F.FLOOR_LAYER < 247 && F.FLOOR_LAYER > 245, `floor tile under the damage: ${fl.object.mesh.sortLayer}`);
ok(up.object.mesh.sortLayer === 500 && hid.object.mesh.sortLayer === 500, "raised and hidden tiles keep Foundry's TILES layer");
fl.elevation = 3; F.applyFloorOrder(fl.object);
ok(fl.object.mesh.sortLayer === 500, "a floor tile raised later goes back to TILES");
fl.elevation = 0; fl.object.isPreview = true; F.applyFloorOrder(fl.object);
ok(fl.object.mesh.sortLayer === 500, "a drag preview stays at TILES");

// ---- DRAW
docs = [tile("r1", { alpha: 0.5, sort: 2 }), tile("r0", { sort: 1 }), tile("roof", { elevation: 9 })];
const calls = [];
const ctx = { _a: 1, set globalAlpha(v) { this._a = v; }, get globalAlpha() { return this._a; }, save() {}, restore() {}, transform: (...m) => calls.push(["t", ...m]),
  drawImage: (...a) => calls.push(["d", ctx._a, ...a.slice(1)]) };
F.drawFloor(ctx);
const draws = calls.filter((c) => c[0] === "d");
ok(draws.length === 2, `two floor tiles drawn (the roof is not): ${draws.length}`);
ok(draws[0][1] === 1 && draws[1][1] === 0.5, "in draw order, each with its alpha");
const t0 = calls.find((c) => c[0] === "t");
ok(t0 && t0[1] === 0.5 && t0[4] === 0.5 && t0[5] === 100 && t0[6] === 100, `placed by the mesh's transform: ${t0}`);
ok(draws[0].slice(2).join() === "0,0,400,200,-200,-100,400,200", `whole frame round the anchor: ${draws[0].slice(2)}`);
const rect = F.floorRect({ mesh: docs[1].object.mesh, tex: docs[1].object.mesh.texture });
ok(rect.x0 === 0 && rect.x1 === 200 && rect.y0 === 50 && rect.y1 === 150, `scene rect of a floor tile ${JSON.stringify(rect)}`);
ok(F.floorOverlaps({ x0: 190, y0: 140, x1: 300, y1: 300 }) && !F.floorOverlaps({ x0: 200, y0: 0, x1: 300, y1: 40 }), "overlap test");

// ---- WIRING (source text)
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const D = srcOf("scripts/destruction/destruction.mjs"), S = read("../scripts/destruction/source.mjs");
const Disp = read("../scripts/destruction/display.mjs"), M = read("../scripts/destruction/masked-map.mjs");
ok(!/backgroundInfo\(\)\?\.path/.test(D) && (D.match(/groundKey\(\)/g) ?? []).length >= 9, "every bake key in destruction.mjs is made from groundKey()");
ok(/wireFloorTiles\(/.test(D), "destruction.mjs bakes again when the floor changes");
ok(/mapPixels\(S\.ap, \{ x0: 0, y0: 0, w: S\.aw, h: S\.ah \}, \{ floor: true \}\)/.test(S) && /\$\{groundKey\(\)\}/.test(S), "the scene map samples the floor and is keyed by it");
ok(/s\.ground = true/.test(Disp) && /floorSpritesIn\(/.test(M), "map patches lay the floor tiles over the map");
ok(/layer\(247\)/.test(Disp) && /layer\(249\)/.test(Disp), "the damage layers stay at 247 / 249");

console.log(`${fails ? "FAIL" : "ok"} floor tiles: ${n - fails}/${n}`);
process.exit(fails ? 1 : 0);
