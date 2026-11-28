// OWN WRITES (bughunt round 3): scripts/own-write.mjs - a page's tag on its scene writes and the save gate of fire / weather / roads /
// water / zones. Foundry runs the updateScene hooks of an update BEFORE its promise settles; the fake scene below lets the test fire
// the echo at that point and settle the save afterwards (or fail it).   node dev/own-write.test.mjs
import assert from "node:assert/strict";
import { PAGE, KEY, tagged, fromHere, saveGate } from "../scripts/own-write.mjs";

let n = 0;
const ok = (name, fn) => { fn(); n++; };
const okAsync = async (name, fn) => { await fn(); n++; };

/** A scene whose update() hands back a promise the test settles by hand; `writes` keeps each write's options. */
function fakeScene() {
  const writes = [];
  return {
    writes,
    update(upd, options) {
      let res, rej;
      const p = new Promise((a, b) => { res = a; rej = b; });
      writes.push({ upd, options, res, rej });
      return p;
    }
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const other = { [KEY]: "someone-else" };    // the same GM user on another tab: another page id

ok("tag", () => {
  const o = tagged({ diff: false });
  assert.equal(o[KEY], PAGE); assert.equal(o.diff, false);
  assert.ok(fromHere(o)); assert.ok(!fromHere(other)); assert.ok(!fromHere(undefined)); assert.ok(!fromHere({}));
});

await okAsync("own echo of the only save: own, no reload", async () => {
  let reloads = 0;
  const g = saveGate({ reload: () => reloads++ }), sc = fakeScene();
  const p = g.send(sc, { a: 1 });
  assert.equal(g.inFlight, 1);
  assert.ok(fromHere(sc.writes[0].options), "the write carries this page's tag");
  assert.equal(g.echo(sc.writes[0].options), "own");
  sc.writes[0].res("done"); assert.equal(await p, "done");
  assert.equal(g.inFlight, 0); assert.equal(reloads, 0);
});

await okAsync("another page's save while nothing is in flight: load", async () => {
  const g = saveGate();
  assert.equal(g.echo(other), "load");
  assert.equal(g.echo(undefined), "load");
});

await okAsync("an older own echo while a newer save is on its way: keep, then own", async () => {
  let reloads = 0;
  const g = saveGate({ reload: () => reloads++ }), sc = fakeScene();
  const p1 = g.send(sc, { v: 1 }), p2 = g.send(sc, { v: 2 });
  assert.equal(g.echo(sc.writes[0].options), "keep", "the first echo must not overwrite the second (newer) local edit");
  sc.writes[0].res(); await p1;
  assert.equal(g.echo(sc.writes[1].options), "own");
  sc.writes[1].res(); await p2;
  assert.equal(reloads, 0, "nothing foreign was kept back");
});

await okAsync("a second tab's save while ours is on its way: keep, then our echo loads", async () => {
  let reloads = 0;
  const g = saveGate({ reload: () => reloads++ }), sc = fakeScene();
  const p = g.send(sc, { v: 1 });
  assert.equal(g.echo(other), "keep");
  assert.ok(g.stale);
  assert.equal(g.echo(sc.writes[0].options), "load", "the other tab's change must be read in");
  assert.ok(!g.stale);
  sc.writes[0].res(); await p;
  assert.equal(reloads, 0, "already read at the echo");
});

await okAsync("a foreign save kept back and our save FAILS (no echo): reload when it settles", async () => {
  let reloads = 0;
  const g = saveGate({ reload: () => reloads++ }), sc = fakeScene();
  const p = g.send(sc, { v: 1 });
  assert.equal(g.echo(other), "keep");
  sc.writes[0].rej(new Error("refused"));
  await assert.rejects(p, /refused/);
  assert.equal(g.inFlight, 0); assert.equal(reloads, 1); assert.ok(!g.stale);
});

await okAsync("a save timer still waiting keeps the local state; idle() reads the scene once it is cleared", async () => {
  let reloads = 0, timer = true;
  const g = saveGate({ reload: () => reloads++, waiting: () => timer });
  assert.equal(g.echo(other), "keep");
  assert.equal(g.idle(), false, "the timer still waits");
  timer = false;
  assert.equal(g.idle(), true); assert.equal(reloads, 1);
  assert.equal(g.idle(), false, "only once");
});

await okAsync("track(): a write with its own promise counts as in flight", async () => {
  let reloads = 0, res;
  const g = saveGate({ reload: () => reloads++ });
  const p = g.track(new Promise((a) => { res = a; }));
  assert.equal(g.inFlight, 1);
  assert.equal(g.echo(other), "keep");
  res(); await p;
  assert.equal(g.inFlight, 0); assert.equal(reloads, 1);
});

await okAsync("reset(): a save of a scene left meanwhile settles without touching the new scene's count", async () => {
  let reloads = 0;
  const g = saveGate({ reload: () => reloads++ }), sc = fakeScene();
  const p = g.send(sc, { v: 1 });
  g.echo(other);                       // kept back on the old scene
  g.reset();
  assert.equal(g.inFlight, 0); assert.ok(!g.stale);
  const p2 = g.send(sc, { v: 2 });     // the new scene's save
  sc.writes[0].res(); await p; await tick();
  assert.equal(g.inFlight, 1, "the old save's settle must not count down the new one");
  assert.equal(reloads, 0);
  assert.equal(g.echo(sc.writes[1].options), "own");
  sc.writes[1].res(); await p2;
  assert.equal(g.inFlight, 0);
});

await okAsync("a reload that throws is caught", async () => {
  const g = saveGate({ reload: () => { throw new Error("boom"); } });
  const warn = console.warn; console.warn = () => {};
  try { g.echo(other); /* nothing in flight: load, not kept */ assert.equal(g.idle(), false); } finally { console.warn = warn; }
  const g2 = saveGate({ reload: () => { throw new Error("boom"); }, waiting: () => false }), sc = fakeScene();
  console.warn = () => {};
  try { const p = g2.send(sc, {}); g2.echo(other); sc.writes[0].res(); await p; } finally { console.warn = warn; }
  assert.equal(g2.inFlight, 0);
});

console.log(`own-write: ${n} checks passed`);
