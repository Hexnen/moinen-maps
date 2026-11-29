/**
 * FLOOR TILES under the damage (owner request 2026-11-29: "zniszczenia na tile'ach? chyba że są overhead to wtedy nie").
 *
 * A tile that lies on the map (its elevation at or below the damage layer's, 0) is part of the ground: the damage is drawn over it
 * and is made from it. Three things make that true:
 *  - ORDER: such a tile's mesh draws at FLOOR_LAYER (just under the damage layer, sortLayer 247) instead of Foundry's TILES (500), so
 *    craters, cracks, scorch, flood and debris lie on it, and a hole cuts it where it cuts the background (the hole shows the ground
 *    under the map, not the tile). Everything else the module paints on the ground above 247 (districts, their lights, cars, fire,
 *    letters on the ground) now lies on floor tiles too. Water (240) and roads (245) stay under them, as before.
 *  - SOURCE: the art the damage is cut from (source.mjs mapPixels / sceneMap) is the background with the floor tiles drawn over it,
 *    in Foundry's draw order, so shards and cracked plates on a tile are pieces of that tile.
 *  - PATCHES: wherever the damage lays "the plain map" back (a later stroke over older damage, an erase stroke, a collapse's tremor
 *    patch), it lays the floor tiles over the background too (masked-map.mjs layers, display.mjs mapSprite).
 * Raised tiles (elevation above 0: roofs, anything over the tokens' floor - parallax calls them "raised", tiles.mjs isRaised), hidden
 * tiles, video tiles and tiles of another level keep Foundry's own order (over the damage) and are never part of the source.
 *
 * The floor tiles' state is part of the ground key (groundKey in source.mjs, which every bake key holds), so a change of a floor tile
 * (moved, resized, new picture, raised, hidden) bakes the scene again; a raised tile is not in the key. Pure parts are exported for
 * dev/destruction-floor-tiles.test.mjs.
 */

/** The damage layer's elevation (display.mjs layer()): a tile at or below it is floor. */
export const FLOOR_ELEVATION = 0;
/** A floor tile's sortLayer: over the water (240) and the roads (245), under the damage (247). */
export const FLOOR_LAYER = 246;
const VIDEO = /\.(webm|mp4|m4v|ogv|ogg|mov|mkv)(\?.*)?$/i;

/**
 * Pure: is this tile document a floor tile on the level `levelId` (null: any)? `doc` = { elevation, hidden, alpha, texture: { src },
 * levels (Set or array) }. Video tiles are not (a moving picture cannot be baked).
 */
export function isFloorDoc(doc, levelId = null) {
  if ( !doc || doc.hidden ) return false;
  const el = Number(doc.elevation ?? 0);
  if ( !Number.isFinite(el) || el > FLOOR_ELEVATION ) return false;
  if ( !((Number(doc.alpha ?? 1)) > 0) ) return false;
  const src = doc.texture?.src;
  if ( !src || VIDEO.test(String(src)) ) return false;
  const lv = doc.levels, size = lv ? (lv.size ?? lv.length ?? 0) : 0;
  if ( levelId && size && !(lv.has ? lv.has(levelId) : lv.includes(levelId)) ) return false;
  return true;
}

/** Pure: Foundry's draw order of tiles on one layer (elevation, then sort, then id: stable on every client). */
export const floorOrder = (a, b) => (Number(a.elevation ?? 0) - Number(b.elevation ?? 0)) || (Number(a.sort ?? 0) - Number(b.sort ?? 0))
  || String(a._id ?? a.id ?? "").localeCompare(String(b._id ?? b.id ?? ""));

/** Pure: what of a floor tile the damage depends on (its place, size, turn, picture, alpha, order) - never its flags. */
export function floorSig(docs) {
  if ( !docs.length ) return "";
  const s = docs.map((d) => {
    const t = d.texture ?? {};
    return [d._id ?? d.id, t.src, d.x, d.y, d.width, d.height, d.rotation ?? 0, d.alpha ?? 1, d.elevation ?? 0, d.sort ?? 0,
      t.anchorX ?? 0.5, t.anchorY ?? 0.5, t.scaleX ?? 1, t.scaleY ?? 1, t.offsetX ?? 0, t.offsetY ?? 0, t.fit ?? "", t.rotation ?? 0].join(",");
  }).join(";");
  let h = 0x811c9dc5;
  for ( let i = 0; i < s.length; i++ ) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `|floor:${docs.length}:${(h >>> 0).toString(36)}`;
}

/* ---------------------------------------------------------------- Foundry */

const levelId = () => globalThis.canvas?.level?.id ?? null;

/** The scene's floor tile documents on the viewed level, in draw order. */
export function floorDocs() {
  const tiles = globalThis.canvas?.scene?.tiles;
  if ( !tiles?.size ) return [];
  const L = levelId(), out = [];
  for ( const d of tiles ) if ( isFloorDoc(d, L) ) out.push(d);
  return out.sort(floorOrder);
}

/** The part of the ground key that comes from floor tiles ("" without any: a scene without floor tiles keeps its keys). */
export const floorKey = () => floorSig(floorDocs());

/**
 * The floor tiles as drawn now: [{ doc, mesh, tex, src }] (only tiles whose picture is loaded and readable), in draw order.
 */
export function floorMeshes() {
  const out = [];
  for ( const d of floorDocs() ) {
    const mesh = d.object?.mesh, tex = mesh?.texture;
    if ( !mesh || mesh.destroyed || !tex?.valid || tex === PIXI.Texture.EMPTY || tex === PIXI.Texture.WHITE ) continue;
    const src = tex.baseTexture?.resource?.source;
    if ( !src || src instanceof HTMLVideoElement ) continue;
    out.push({ doc: d, mesh, tex, src });
  }
  return out;
}

/**
 * Draws the floor tiles into a 2D context whose transform already maps SCENE px to the canvas (source.mjs mapPixels), each with its
 * mesh's own placement (anchor, scale, mirror, turn) and the document's alpha. The tile's tint is not applied (provisional).
 */
export function drawFloor(ctx) {
  for ( const { doc, mesh, tex, src } of floorMeshes() ) {
    mesh.transform.updateLocalTransform();
    const m = mesh.transform.localTransform, fr = tex.frame, res = tex.baseTexture.resolution || 1, an = mesh.anchor;
    ctx.save();
    ctx.transform(m.a, m.b, m.c, m.d, m.tx, m.ty);
    ctx.globalAlpha = Math.max(0, Math.min(1, Number(doc.alpha ?? 1)));
    try { ctx.drawImage(src, fr.x * res, fr.y * res, fr.width * res, fr.height * res, -an.x * fr.width, -an.y * fr.height, fr.width, fr.height); }
    catch ( err ) { console.warn("moinen-maps | destruction: cannot read a floor tile", err); }
    ctx.restore();
  }
}

/** A floor tile's picture as the scene draws it (a sprite with its mesh's texture, placement and tint), for map patches. */
export function floorSprite(f) {
  const m = f.mesh, s = new PIXI.Sprite(f.tex);
  s.eventMode = "none";
  s.anchor.copyFrom(m.anchor); s.pivot.copyFrom(m.pivot); s.position.copyFrom(m.position); s.scale.copyFrom(m.scale); s.rotation = m.rotation;
  s.alpha = Math.max(0, Math.min(1, Number(f.doc.alpha ?? 1)));
  s.tint = m.tint ?? 0xffffff;
  return s;
}

/** The scene rect of a floor tile (its mesh's bounds in scene px, turned and mirrored), { x0, y0, x1, y1 }. */
export function floorRect(f) {
  const m = f.mesh, fr = f.tex.frame, an = m.anchor;
  m.transform.updateLocalTransform();
  const t = m.transform.localTransform;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for ( const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]] ) {
    const lx = (u - an.x) * fr.width, ly = (v - an.y) * fr.height, x = t.a * lx + t.c * ly + t.tx, y = t.b * lx + t.d * ly + t.ty;
    if ( x < x0 ) x0 = x; if ( x > x1 ) x1 = x; if ( y < y0 ) y0 = y; if ( y > y1 ) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

/**
 * PERF: the floor tiles with their scene rects, made once per change of the scene's tiles (floorRev) and shared by every map patch
 * (a Detonate lays many patches in one frame; 200 floor tiles cost ~2 ms per patch when each one walked them). While a floor tile's
 * picture is still loading the list is made again at most every 500 ms.
 */
let memo = null;
function floorList() {
  const now = performance.now();
  if ( memo && memo.rev === rev && memo.scene === globalThis.canvas?.scene?.id && (memo.full || now - memo.at < 500) ) return memo.list;
  const list = floorMeshes().map((f) => ({ f, r: floorRect(f) }));
  memo = { rev, scene: globalThis.canvas?.scene?.id, at: now, list, full: list.length === floorDocs().length };
  return list;
}
const meets = (r, box) => !(r.x1 <= box.x0 || r.x0 >= box.x1 || r.y1 <= box.y0 || r.y0 >= box.y1);

/** Floor tile sprites whose picture overlaps the scene box { x0, y0, x1, y1 } (in draw order). */
export function floorSpritesIn(box) {
  const out = [];
  for ( const { f, r } of floorList() ) if ( meets(r, box) ) out.push(floorSprite(f));
  return out;
}

/** Does any floor tile overlap the scene box? */
export function floorOverlaps(box) {
  for ( const { r } of floorList() ) if ( meets(r, box) ) return true;
  return false;
}

/** A floor tile's mesh draws under the damage, any other tile at Foundry's own TILES layer (refreshTile: Foundry sets TILES each time). */
export function applyFloorOrder(tile) {
  const mesh = tile?.mesh;
  if ( !mesh || mesh.destroyed ) return;
  const want = isFloorDoc(tile.document, levelId()) && !tile.isPreview ? FLOOR_LAYER : foundry.canvas.groups.PrimaryCanvasGroup.SORT_LAYERS.TILES;
  if ( mesh.sortLayer !== want ) mesh.sortLayer = want;
}

/** Counts every change of a tile on this scene (and every canvas): map patches lay their floor tiles again when it moved on. */
let rev = 0;
export const floorRev = () => rev;

/**
 * Wires the floor tiles: their order on every refresh, and `onChange()` when the floor's key changed (a floor tile created, deleted,
 * moved, raised, hidden ...). Once, at init.
 */
let wired = false, lastKey = null;
export function wireFloorTiles(onChange) {
  if ( wired ) return; wired = true;
  Hooks.on("refreshTile", applyFloorOrder);
  Hooks.on("canvasReady", () => { rev++; lastKey = floorKey(); for ( const t of canvas.tiles?.placeables ?? [] ) applyFloorOrder(t); });
  let timer = 0;
  const check = (doc) => {
    if ( doc?.parent?.id !== canvas.scene?.id ) return;
    rev++;
    clearTimeout(timer);
    // (several edits at once give one check; a new picture must be loaded first - the bake reads it - for at most 5 s)
    const t0 = Date.now();
    const go = () => {
      timer = 0;
      const k = floorKey(); if ( k === lastKey ) return;
      if ( floorMeshes().length < floorDocs().length && Date.now() - t0 < 5000 ) { timer = setTimeout(go, 100); return; }
      lastKey = k; onChange();
    };
    timer = setTimeout(go, 150);
  };
  for ( const h of ["createTile", "updateTile", "deleteTile"] ) Hooks.on(h, check);
}
