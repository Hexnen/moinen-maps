// ORBITID: the id a move gives the moved token is the same on every client (two pages of the active GM answer one request: the
// server refuses the second copy with a taken id), well-formed, and differs per source token and per hop (up, then down again).
const stub = new Proxy(function () {}, { get: () => stub, apply: () => stub, construct: () => stub });
for ( const k of ["Hooks", "game", "canvas", "ui", "CONFIG", "foundry", "PIXI", "CONST"] ) globalThis[k] ??= stub;
const { moveId } = await import("../scripts/zones/orbit.mjs");
let bad = 0;
const ok = (c, m) => { if ( !c ) { bad++; console.error("FAIL", m); } };
const ids = new Set();
for ( let i = 0; i < 2000; i++ ) {
  const src = Math.random().toString(36).slice(2, 10).padEnd(16, "x");
  const a = moveId(src), b = moveId(src), c = moveId(a);
  ok(a === b, "deterministic");
  ok(/^[A-Za-z0-9]{16}$/.test(a), `form ${a}`);
  ok(a !== src && c !== a && c !== src, "a new id per hop");
  ids.add(a);
}
ok(ids.size === 2000, `distinct ids ${ids.size}`);
// R5: a duplicated / imported scene keeps its token ids - the same token id leaving two scenes gets two move ids
ok(moveId("tok1", "sceneA") === moveId("tok1", "sceneA") && moveId("tok1", "sceneA") !== moveId("tok1", "sceneB") && moveId("tok1", "sceneA") !== moveId("tok1"), "the scene it leaves is part of the id");
ok(/^[A-Za-z0-9]{16}$/.test(moveId("tok1", "sceneA")), "form with a scene");
console.log(bad ? `ORBITID FAIL (${bad})` : "ORBITID OK");
process.exitCode = bad ? 1 : 0;
