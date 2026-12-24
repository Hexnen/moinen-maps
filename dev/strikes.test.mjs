// The entry for other modules (scripts/destruction/strikes.mjs): node dev/strikes.test.mjs
import assert from "node:assert/strict";
globalThis.canvas ??= {}; globalThis.foundry ??= { utils: {} }; globalThis.Hooks ??= { on() {}, once() {} };
const { specOf, makeStrikes, ownerOf } = await import("../scripts/destruction/strikes.mjs"), Model = await import("../scripts/destruction/model.mjs");
const rect = { x: 0, y: 0, width: 1000, height: 1000 }, env = { grid: 100, rect, now: 5000 };
const one = specOf({ type: "blast", cause: "none", points: [[500, 500, 0, 0.1, 1]], dir: [3, 0], inMs: 400 }, "by-x", env);
assert.equal(one.at, 5400); assert.deepEqual(one.discs, [[500, 500, 10, 1]]); assert.deepEqual(one.a, [495, 500]); assert.ok(!one.path);
const many = specOf({ type: "blast", points: [[600, 500, 300, 0.1, 1], [500, 500, 100, 0.1, 9], [5000, 0, 0, 1, 1]], inMs: 100 }, "by-x", env);
assert.equal(many.at, 5200, "opens with its first point"); assert.deepEqual(many.path, [[500, 500, 0], [600, 500, 200]]); assert.equal(many.discs[0][3], 3); assert.equal(many.discs.length, 2, "outside the scene: none"); assert.equal(many.pr.directional, true, "point after point: only a stroke that follows its path opens so");
{ const env2 = { grid: 100, rect: { x: 0, y: 0, width: 1000, height: 1000 }, now: 0 }, P = (ms) => [[100, 100, 0, 0.1, 1], [300, 100, ms, 0.1, 1]], pr = (ms, look) => specOf({ type: "cracks", points: P(ms), pr: look }, "by-x", env2).pr; assert.deepEqual([pr(200), pr(0), pr(200, { directional: false, jag: 0.4 })], [{ directional: true }, { directional: false }, { jag: 0.4, directional: false }]); }
for (const bad of [null, {}, { type: "nope", points: [[1, 1, 0, 1, 1]] }, { type: "blast", points: [] }, { type: "blast", points: [[NaN, 1, 0, 1, 1]] }]) assert.equal(specOf(bad, "by-x", env), null);
assert.equal(ownerOf("a b"), null);
let saves = 0, n = 0, gm = true; const S = { mpx: 5, objects: [{ id: "gm1", x0: 0, y0: 0, w: 1, h: 1, t: 0, m: Model.rleEncode(new Uint8Array([3])) }] };
const A = makeStrikes({ ready: () => gm, state: () => S, rect: () => rect, grid: () => 100, now: () => 5000, id: () => `s${++n}`, save: async () => { saves++; },
  paint: (s) => { S.objects.push({ id: s.id, ps: s.ps, at: s.at, t: 0, x0: 10, y0: 10, w: 4, h: 4, m: Model.rleEncode(new Uint8Array(16).fill(2)) }); return s.id; },
  remove: (ids) => { const b = S.objects.length; S.objects = S.objects.filter((o) => !ids.includes(o.id)); return b - S.objects.length; } });
const m = { type: "blast", points: [[500, 500, 0, 0.1, 1]] };
assert.deepEqual(await A.strike([m, m, {}], { by: "x" }), ["s1", "s2"]); assert.equal(saves, 1, "one write for all");
assert.deepEqual(await A.strike(m, { by: "y" }), ["s3"]); assert.deepEqual(await A.strike(m, {}), []);
assert.equal(A.strikes("x").length, 2); assert.equal(A.strikes("x")[0].level, 2); assert.equal(A.strikes("x")[0].x, 60);
assert.equal(await A.withdraw(["gm1", "s3"], { by: "x" }), 0, "never another's"); assert.equal(await A.clearStrikes("x"), 2); assert.deepEqual(S.objects.map((o) => o.id), ["gm1", "s3"]);
gm = false; assert.deepEqual(await A.strike(m, { by: "x" }), []); assert.equal(await A.clearStrikes("y"), 0);
{ const { isLent } = await import("../scripts/destruction/strikes.mjs"); assert.ok(isLent({ ps: ownerOf("pixel-vfx") })); assert.ok(!isLent({ ps: "abcdefghijkl" }) && !isLent({}) && !isLent(null)); }
console.log("strikes: ok");
