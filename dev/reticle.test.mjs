// The target ring lies outside the token's picture and is thin (token-drop.mjs reticleSize):   node dev/reticle.test.mjs
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
globalThis.Hooks = { on() {}, once() {}, call() {}, callAll() {} };
globalThis.foundry = { utils: {}, applications: { api: {} } }; globalThis.CONFIG = { Canvas: {} }; globalThis.game = {}; globalThis.canvas = {}; globalThis.Actor = class {};
globalThis.PIXI = { Container: class {}, Sprite: class {}, Graphics: class {}, Texture: {}, BLEND_MODES: {}, UPDATE_PRIORITY: {}, filters: {}, Point: class {} };
const { RETICLE, reticleSize } = await import(pathToFileURL(path.join(root, "scripts/token-drop.mjs")).href);
let n = 0;
const ok = (c, m) => { if ( !c ) { console.error(`FAIL ${m}`); process.exit(1); } n++; };
for ( const W of [23, 46, 100, 200, 400] ) {
  let last = 0;
  for ( let i = 0; i < 4; i++ ) {
    const { R, line, ink } = reticleSize(W, i), wave = 0.03 * R;                    // the ring is drawn by hand: it waves by up to 3 %
    ok(R - wave - ink / 2 > W * 0.5 && R * RETICLE.inner > W * 0.5, `${W} px, ring ${i}: nothing of it on the picture`);
    ok(line < ink && ink < W * 0.13, `${W} px, ring ${i}: thin, with a dark edge`);
    ok(!last || R - last > ink, `${W} px: the rings of two users do not touch`);
    last = R;
  }
}
console.log(`reticle: ${n} checks passed`); process.exit(0);
