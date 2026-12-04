/**
 * THE FLOOD WORKER (stall hunt 2026-12-04): node dev/flood-worker.test.mjs
 *  1. AREA: flood-core areaOf (the worker's read of a hole's area) gives exactly what flood.mjs readArea's own per-pixel loop gave on the
 *     main thread (the loop below is readArea's, verbatim, as it was at 10ccadd) - covers with deeper green, open pixels, levels from the
 *     object's bytes (r 0..2 search, edges, no bytes);
 *  2. PREP: the worker's "prep" answer = prepareFlood(areaOf(input)) in this thread, byte for byte (and null for a hole without water);
 *  3. PAINT: the worker's "paint" buffers = flood.mjs paintAll's whole-frame paintFlood (u 2) of each frame, byte for byte, with the prep
 *     kept in the worker and with the prep sent again (a worker that no longer has it answers "no prep").
 */
import assert from "node:assert/strict";
import * as FC from "../scripts/destruction/flood-core.mjs";
import { buildLut, overall } from "../scripts/water/paint.mjs";
import { CODES } from "../scripts/water/codes-table.mjs";

// the old main-thread read (flood.mjs readArea at 10ccadd), on the same inputs
function readAreaOld(I) {
  const { cov, base, cw, ch, cx, cy, K } = I, N = cw * ch, info = { x: I.ix, y: I.iy }, bw = I.bw, bh = I.bh, ob = I.ob, bytes = I.bytes;
  const cover = new Uint8Array(N), open = new Uint8Array(N), level = new Uint8Array(N);
  const lvAt = (ax, ay) => {
    if ( !bytes ) return 2;
    const mx = Math.floor(ax / K) - ob.x0, my = Math.floor(ay / K) - ob.y0;
    let best = 0;
    for ( let r = 0; r <= 2 && !best; r++ ) for ( let dy = -r; dy <= r; dy++ ) for ( let dx = -r; dx <= r; dx++ ) {
      const X = mx + dx, Y = my + dy; if ( X < 0 || Y < 0 || X >= ob.w || Y >= ob.h ) continue;
      best = Math.max(best, bytes[Y * ob.w + X] & 3);
    }
    return best || 2;
  };
  for ( let y = 0; y < ch; y++ ) for ( let x = 0; x < cw; x++ ) {
    const i = y * cw + x; if ( !cov[i * 4 + 3] ) continue;
    cover[i] = 1;
    const bx = cx + x - info.x, by = cy + y - info.y;
    if ( bx >= 0 && by >= 0 && bx < bw && by < bh && base[(by * bw + bx) * 4 + 3] ) open[i] = 1;
    const g = cov[i * 4 + 1], deeper = g < 255 ? Math.min(3, Math.round((255 - g) / 40)) : 0;
    level[i] = Math.max(lvAt(cx + x, cy + y), deeper);
  }
  return { cx, cy, cw, ch, cover, open, level, seed: I.seed, ratio: I.ratio };
}

let s = 12345;
const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9 >>> 0) / 2 ** 32);
function input({ cw = 260, ch = 190, cx = 410, cy = 233, bytes = true, empty = false, ratio = FC.SCALE } = {}) {
  const cov = new Uint8Array(cw * ch * 4);
  for ( let y = 0; y < ch; y++ ) for ( let x = 0; x < cw; x++ ) {
    const r = Math.hypot((x - cw / 2) / (cw / 2 - 3), (y - ch / 2) / (ch / 2 - 3)) + (FC.h2(x >> 3, y >> 3, 7) - 0.5) * 0.2;
    if ( empty || r >= 1 ) continue;
    const o = (y * cw + x) * 4; cov[o + 3] = 255; cov[o] = 255;
    cov[o + 1] = rnd() < 0.15 ? 255 - 40 * (1 + Math.floor(rnd() * 3)) + Math.floor(rnd() * 9) - 4 : 255;
  }
  const ix = cx - 7, iy = cy - 5, bw = cw + 20, bh = ch + 9, base = new Uint8Array(bw * bh * 4);
  for ( let i = 0; i < bw * bh; i++ ) base[i * 4 + 3] = FC.h2(i % bw >> 2, Math.floor(i / bw) >> 2, 3) < 0.6 ? 255 : 0;
  const K = 4, ob = { x0: Math.floor(cx / K) - 3, y0: Math.floor(cy / K) - 2, w: Math.ceil(cw / K) + 2, h: Math.ceil(ch / K) + 1 };
  const b = new Uint8Array(ob.w * ob.h); for ( let i = 0; i < b.length; i++ ) b[i] = rnd() < 0.3 ? 0 : 1 + Math.floor(rnd() * 3);
  return { cov, base, cw, ch, cx, cy, ix, iy, bw, bh, ob: bytes ? ob : null, bytes: bytes ? b : null, K, seed: 4242 % 99991, ratio };
}

// 1. AREA
for ( const o of [{}, { bytes: false }, { cw: 33, ch: 71, cx: 3, cy: 1 }, { ratio: 13 / 3 }] ) {
  const I = input(o);
  assert.deepEqual(FC.areaOf(I), readAreaOld(I), `areaOf = readArea's loop ${JSON.stringify(o)}`);
}
console.log("ok 1 area");

// the worker, in this thread: its module with a fake \`self\` (postMessage collects; a transfer list detaches nothing here)
const answers = [];
globalThis.self = { postMessage: (m) => answers.push(structuredClone(m)) };
await import("../scripts/destruction/flood-worker.mjs");
const ask = (m) => { answers.length = 0; self.onmessage({ data: structuredClone(m) }); assert.equal(answers.length, 1, "one answer"); return answers[0]; };

// 2. PREP
const I = input({ cw: 300, ch: 220 });
const here = FC.prepareFlood(FC.areaOf(I));
const got = ask({ id: 1, type: "prep", pid: 7, input: I });
assert.equal(got.id, 1);
assert.deepEqual(got.prep, here, "the worker's prepared hole = this thread's");
assert.equal(ask({ id: 2, type: "prep", pid: 8, input: input({ empty: true }) }).prep, null, "no water: null");
console.log("ok 2 prep");

// 3. PAINT
const colors = ["1c3558", "2b5480", "3f6c9a", "5291bd", "7cc4d4", "d6f3f2"], alpha = {};
const kit = FC.paintKit(buildLut(CODES, colors, alpha), colors, overall(alpha));
const box = { x0: 1, y0: 2, w: here.eng.w - 2, h: here.eng.h - 3 };
const frames = [0, 1, 2, 3].map(() => Uint8Array.from({ length: box.w * box.h }, () => Math.floor(rnd() * 256)));
const old = frames.map((f) => { const b = new Uint8Array(here.cw * here.ch * 4); FC.paintFlood(here, f, box, kit, 2, new Uint8ClampedArray(b.buffer)); return b; });
const p1 = ask({ id: 3, type: "paint", pid: 7, frames, box, kit: { lut: kit.lut, cols: kit.cols, master: kit.master } });
assert.equal(p1.bufs.length, 4);
p1.bufs.forEach((b, i) => assert.ok(Buffer.from(b).equals(Buffer.from(old[i])), `frame ${i}: the worker's pixels = paintAll's`));
assert.equal(ask({ id: 4, type: "paint", pid: 99, frames, box, kit }).error, "no prep", "an unknown prep is asked for");
const p2 = ask({ id: 5, type: "paint", pid: 99, prep: { ...here, _static: undefined }, frames, box, kit });
p2.bufs.forEach((b, i) => assert.ok(Buffer.from(b).equals(Buffer.from(old[i])), `frame ${i} (prep sent again)`));
self.onmessage({ data: { type: "forget", pid: 7 } });
assert.equal(ask({ id: 6, type: "paint", pid: 7, frames, box, kit }).error, "no prep", "forgotten");
console.log("ok 3 paint");
console.log("flood worker: all passed");
