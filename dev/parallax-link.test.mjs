// node dev/parallax-link.test.mjs — PXLINK: the map's elements for a depth parallax (scripts/parallax-link.mjs, read by
// moinens-map-parallax scripts/maps.mjs). REGISTRY: drape / stand / follow entries, their options, rev, a destroyed object leaving by
// itself, forget(). WIRING: every element the owner asked for (2026-12-06 "pins, zones, districts, ...") registers itself where it is
// made, with the kind and blend decided in moinens-map-parallax dev/maps-elements.md; the link is published as api.parallaxLink.
// FIRE: the fire's bed lives in the display's own `beds` container (a MULTIPLY drape), every art class gives it back on destroy.
// ZONES: a style wash with MULTIPLY layers (ink, brush) is split around them (themes.mjs washSplit): the fill and the layers before them
// under the root, the multiply layers in a MULTIPLY drape of their own (inside a drape a MULTIPLY multiplied nothing: the brush style's
// zone came out opaque black under the parallax, 2026-12-06), the same drawing order as one container.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (f) => fs.readFileSync(path.join(root, "scripts", f), "utf8");
let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };

class Obj {
  constructor() { this.ev = {}; this.destroyed = false; }
  once(k, fn) { (this.ev[k] ??= []).push(fn); }
  destroy() { this.destroyed = true; for (const f of this.ev.destroyed ?? []) f(); }
}
const L = await import("../scripts/parallax-link.mjs");
const link = L.parallaxLink;

// ---------------------------------------------------------------- REGISTRY
{
  ok(Object.isFrozen(link) && link.v === 1, "frozen v1");
  const r0 = link.rev();
  const a = new Obj(), b = new Obj(), c = new Obj();
  L.drape(a, { id: "roads", blend: "add", glow: 1, screen: true });
  const e = link.drapes().get(a);
  ok(e.id === "roads" && e.blend === "add" && e.glow === true && e.screen === true && e.bounds === null && e.rev === null, "drape options kept");
  ok(link.rev() > r0, "rev moves");
  L.stand(b, () => ({ x: 1, y: 2 }), "pin");
  ok(link.stands().get(b).at().x === 1 && link.stands().get(b).id === "pin", "stand: its point");
  L.follow(c, { id: "T1" });
  ok(link.follows().get(c).token === "T1", "follow: a token's id");
  L.follow(c, "T2");
  ok(link.follows().get(c).token === "T2" && link.follows().size === 1, "registered again: replaced, not doubled");
  L.follow(new Obj(), { document: { id: "T3" } });
  ok([...link.follows().values()].some((x) => x.token === "T3"), "follow: a placeable's document id");
  const r1 = link.rev();
  a.destroy();
  ok(!link.drapes().has(a) && link.rev() > r1, "destroyed: leaves by itself");
  L.forget(b);
  ok(!link.stands().has(b), "forget");
  const d = new Obj(); d.destroyed = true; L.drape(d);
  ok(!link.drapes().has(d), "a destroyed object is never added");
}

// ---------------------------------------------------------------- WIRING
const want = [
  ["main.mjs", /api\.parallaxLink = parallaxLink/],
  ["districts.mjs", /drape\(layer, \{ id: "districts" \}\)/],
  ["lights.mjs", /drape\(coreLayer, \{ id: "window-lights", blend: "add", glow: true \}\)/],
  ["roads/display.mjs", /drape\(this\.root, \{ id: "roads" \}\)/],
  ["roads/cars.mjs", /drape\(this\.root, \{ id: "cars", screen: true, blend: "add" \}\)/],
  ["water/display.mjs", /drape\(this\.root, \{ id: "water" \}\)/],
  ["water/reflect.mjs", /drape\(root, \{ id: "water-reflections" \}\)/],
  ["water/ripples.mjs", /drape\(root, \{ id: "water-ripples" \}\)/],
  ["water/submerge.mjs", /follow\(sprite, id\)[\s\S]*follow\(sp, t\.id\)/],
  ["fire/display.mjs", /drape\(this\.beds, \{ id: "fire-bed", screen: true, blend: "multiply" \}\)[\s\S]*drape\(this\.root, \{ id: "fire", screen: true, glow: true \}\)[\s\S]*drape\(this\.above, \{ id: "fire-smoke", screen: true \}\)[\s\S]*drape\(this\.front, \{ id: "fire-front", screen: true, glow: true \}\)/],
  ["weather/steam.mjs", /drape\(this\.root, \{ id: "steam", screen: true \}\)/],
  ["zones/display.mjs", /drape\(this\.root, \{ id: "zones", blend: "add" \}\)[\s\S]*drape\(this\.under, \{ id: "zones-under" \}\)[\s\S]*drape\(this\.washMul, \{ id: "zones-multiply", blend: "multiply" \}\)/],
  ["zones/unlit.mjs", /drape\(this, \{ id: "zones-unlit", screen: true, glow: true \}\)/],
  ["zones/board-layer.mjs", /follow\(L, c\.parent\.document\.id, "board-pill"\)/],
  ["zones/orbit-ambience.mjs", /drape\(G, \{ id: "orbit-sky", glow: true \}\)/],
  ["zones/orbit-clouds.mjs", /drape\(mesh, \{ id: "orbit-clouds" \}\)/],
  ["presets/accents.mjs", /drape\(root, \{ id: "preset-accents", screen: true, blend: "add", glow: true \}\)/],
  ...["blast", "lightning", "meteor-art", "rocket"].map((p) => [`presets/${p}.mjs`, new RegExp(`drape\\(root, \\{ id: "preset-${p}", screen: true, glow: true \\}\\)`)]),
  ["token-drop.mjs", /function sortNextTo[\s\S]*?follow\(obj, token\)/],
  ["tokens/fx.mjs", /function sortNextTo[\s\S]*?follow\(obj, token\)/],
  ["tokens/carry.mjs", /function sortNextTo[\s\S]*?follow\(obj, token\)/],
  ["pin.mjs", /stand\(note, \(\) => note\.document, "pin"\)[\s\S]*forget\(note\)/]
];
for (const [f, re] of want) ok(re.test(src(f)), `${f} registers (${re})`);
// every import of the link resolves to the file
for (const [f] of want.slice(1)) {
  const m = src(f).match(/from "(\.\/|(?:\.\.\/)+)parallax-link\.mjs"/);   // a relative path ("./" or "../"), never a bare name
  ok(m && fs.existsSync(path.join(root, "scripts", path.dirname(f), `${m[1]}parallax-link.mjs`)), `${f} imports the link`);
}

// ---------------------------------------------------------------- FIRE
{
  const art = src("fire/art.mjs"), burst = src("fire/burst-art.mjs"), disp = src("fire/display.mjs");
  ok(/\(beds \?\? this\)\.addChild\(this\.ground\)/.test(art) && /\(beds \?\? this\)\.addChild\(this\.ground\)/.test(burst), "the bed goes to `beds`");
  ok(/if \( !ownB \) this\.ground\.destroy\(\)/.test(art) && /if \( !ownB \) this\.ground\.destroy\(\)/.test(burst), "an art gives its bed back");
  ok(/beds: this\.beds, box: area\.box/.test(disp) && /new BurstArt\([^)]*beds: this\.beds/.test(disp), "the display hands its beds to FireArt and BurstArt");
  ok(/sortLayer: 256, sort: -1/.test(disp), "beds just under the flames (root: 256, sort 0)");
  ok(/if \( !this\.beds\.destroyed \) this\.beds\.destroy/.test(disp), "the display destroys its beds");
  // a bed outside its art draws only while the art is shown (the smoke's rule)
  ok(/m\._render = \(renderer\) => \{ if \( !this\.worldVisible \|\| !this\.parent \) return;/.test(art), "FireArt's bed follows its area's visibility");
}

// ---------------------------------------------------------------- ZONES
{
  globalThis.PIXI ??= { LINE_CAP: {}, LINE_JOIN: {} };
  const { THEMES, washSplit } = await import("../scripts/zones/themes.mjs");
  const lay = (blend) => ({ blend, zone() {} });
  const n = lay(null), m1 = lay("multiply"), m2 = lay("multiply"), a = lay("add"), n2 = lay(null);
  ok(washSplit(null) === null && washSplit(n) === null && washSplit([n, a]) === null, "washSplit: no multiply layer, no split");
  const s1 = washSplit([n, m1, m2, n2]);
  ok(s1 && s1.pre.length === 1 && s1.pre[0] === n && s1.mul.length === 2 && s1.mul[1] === m2 && s1.post.length === 1 && s1.post[0] === n2, "washSplit: before / multiply run / after, in order");
  ok(washSplit([m1, n, m2]) === null, "washSplit: multiply layers that are not one run stay together (no split)");
  ok(washSplit(m1)?.mul[0] === m1, "washSplit: a single layer");
  // every style whose wash has a MULTIPLY layer splits (else it would be laid inside the zones' drape: black / too dark)
  for ( const [k, T] of Object.entries(THEMES) ) {
    const L = [T.wash].flat().filter(Boolean);
    if ( L.some((l) => l.blend === "multiply") ) ok(!!washSplit(T.wash), `style ${k}: its multiply wash is split out`);
  }
  ok(Object.values(THEMES).filter((T) => washSplit(T.wash)).length >= 2, "ink and brush split their wash");
  const disp = src("zones/display.mjs");
  ok(/sortLayer: 258, sort, _lastSortedIndex: 0/.test(disp) && /\[\[this\.under, -2\], \[this\.washMul, -1\]\]/.test(disp), "under (-2) and the multiply wash (-1) just below the zones' root (258, 0)");
  ok(/canvas\.primary\.addChild\(this\.under, this\.washMul, this\.root\)/.test(disp), "all three in the primary group");
  ok(/this\.under\.addChildAt\(this\.fill, 0\)/.test(disp) && /this\.root\.addChildAt\(this\.fill, 0\)/.test(disp), "the fill goes under with a split wash and back to the root without one");
  ok(/set visible\(v\)[^\n]*#splitShow\(\)/.test(disp) && /for \( const c of \[this\.under, this\.washMul\] \) if \( !c\.destroyed \) c\.destroy/.test(disp), "the split parts follow the display's visibility and are destroyed with it");
}

// ---------------------------------------------------------------- LETR (world words stand at their ground point; token words follow the token)
{
  const R = await import("../scripts/letters-ride.mjs");
  const word = (opts, more = {}) => ({ space: "world", sprite: new Obj(), opts, alive: true, ...more });
  // a map effect word: the caller tells the effect it letters; the word stands THERE, not at its own (seat-moved) spot
  const h1 = R.letrGround(word({ at: { x: 500, y: 400 } }), 620, 330);
  ok(R.rideWord(h1) && link.stands().get(h1.sprite)?.id === "letr-word", "a map word stands");
  ok(JSON.stringify(link.stands().get(h1.sprite).at()) === JSON.stringify({ x: 620, y: 330 }), "...at the effect's point (letrGround)");
  ok(R.letrGround(null, 1, 2) === null && R.letrGround(h1, NaN, 2) === h1, "letrGround passes a missing handle through, ignores a bad point");
  // other callers: a fixed `at` point; a moving `at` (a function): the point it first showed at, kept for its life (no jump at a roof edge)
  const h2 = word({ at: { x: 10, y: 20 } }); R.rideWord(h2);
  ok(link.stands().get(h2.sprite).at().x === 10, "a fixed at: that point");
  const h3 = word({ at: () => ({ x: 99, y: 98 }) }, { lastP: { x: 70, y: 80 } }); R.rideWord(h3);
  const g3 = link.stands().get(h3.sprite).at(); h3.lastP = { x: 900, y: 900 };
  ok(g3.x === 70 && link.stands().get(h3.sprite).at().x === 70, "a travelling word: where it first showed, kept");
  // a token word follows its token (a Token, a TokenDocument or an id)
  const h4 = word({ at: { document: { documentName: "Token", id: "T9" } } }); R.rideWord(h4);
  ok(link.follows().get(h4.sprite)?.token === "T9" && !link.stands().has(h4.sprite), "a token word follows the token");
  ok(R.tokenIdOf("T1") === "T1" && R.tokenIdOf({ documentName: "Token", id: "T2" }) === "T2" && R.tokenIdOf({ x: 1, y: 2 }) === null, "token references as the engine reads them");
  // not: a screen word, a caller's own container, the A/B switch off
  ok(!R.rideWord({ space: "screen", box: {}, opts: { at: { x: 1, y: 1 } } }), "a screen word: nothing");
  const h5 = word({ at: { x: 1, y: 1 }, parent: { addChild() {} } });
  ok(!R.rideWord(h5) && !link.stands().has(h5.sprite), "a word in a caller's own container: nothing (the caller places it)");
  globalThis.CONFIG = { moinenMaps: { letrRide: false } };
  const h6 = word({ at: { x: 1, y: 1 } }); ok(!R.rideWord(h6), "CONFIG.moinenMaps.letrRide = false: nothing");
  delete globalThis.CONFIG;
  // the glow bloom (made a few frames later) joins at the same ground point
  const h7 = R.letrGround(word({ at: { x: 0, y: 0 } }), 50, 60); R.rideWord(h7);
  const bloom = new Obj(); h7.glow = { bloom };
  link.stands().get(h7.sprite).at(); await Promise.resolve(); await Promise.resolve();
  ok(link.stands().get(bloom)?.at().x === 50, "the glow bloom stands at the word's ground point");
  // gone with the word
  h1.sprite.destroy(); ok(!link.stands().has(h1.sprite), "a destroyed word leaves the link");
  // installed once on the engine's word-start hook (the one tools.mjs uses)
  const eng = { _ext: { start: [] } };
  ok(R.installLetrRide(eng) && !R.installLetrRide(eng) && eng._ext.start.filter((f) => f === R.rideWord).length === 1, "hooked once");
  ok(!R.installLetrRide({}), "an engine without the hook: nothing");
  const api = src("letters-api.mjs"), has = (f, t) => src(f).includes(t);
  ok(api.includes('import { installLetrRide } from "./letters-ride.mjs";') && api.includes('Hooks.once("ready", () => { letters().then((L) => installLetrRide(L))'), "WIRING letters-api hooks it at ready");
  ok(has("sfx/sfx.mjs", "h = letrGround(L.play(w.text, call.o), w.x, w.y);") && has("sfx/sfx-fire.mjs", "letrGround(h, q.x, q.y);"), "WIRING map words and fire lines tell their effect point");
  ok(has("letters-ride.mjs", 'from "./parallax-link.mjs"'), "letters-ride imports the link");
}

console.log(`parallax-link: ok (${checks} checks: registry, wiring of ${want.length} elements, the fire's bed, the zones' multiply wash, LETR words)`);
