// MM-15: game.time.serverTime is the world's UPTIME, never mixed with Date.now() (epoch):   node dev/clock-scale.test.mjs
//   1. serverUptime: a finite reading, else null (no game.time, `{}` sync -> NaN, a throwing getter);
//   2. roads clockStep (cars.mjs `now`): same glide as before for good readings; a missing / NaN reading holds the offset (before:
//      `serverTime ?? Date.now()` let a NaN through and poisoned the offset for the session; an absent game.time fed epoch ms);
//   3. director sinceOf: a reading or Infinity (the newest), never an epoch value beside the others' uptime;
//   4. source guard: no `serverTime ?? Date.now()` / `serverTime) || Date.now()` mix left in the module's scripts (letters excluded:
//      LETR has its own clock, MM-15 step 2; the vendored moinen-sync copy scripts/shared/sync excluded too: changed only at its source,
//      Data/dev-shared/moinen-sync, its own serverNow fallback is an open point of sync-primitives.md §13).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
globalThis.Hooks ??= { on() {}, once() {}, callAll() {}, call() {} };
const C = await import(pathToFileURL(path.join(root, "scripts/shared-clock.mjs")).href);
const T = await import(pathToFileURL(path.join(root, "scripts/roads/traffic.mjs")).href);
const D = await import(pathToFileURL(path.join(root, "scripts/director/core.mjs")).href);
let n = 0;
const ok = (c, m) => { if ( !c ) { console.error(`FAIL ${m}`); process.exit(1); } n++; };

// ---- 1. serverUptime
ok(C.serverUptime({ serverTime: 6957084 }) === 6957084, "finite reading");
ok(C.serverUptime({ serverTime: 0 }) === 0, "0 is a reading (world just launched)");
ok(C.serverUptime({ serverTime: NaN }) === null, "NaN (sync answered {}) -> null");
ok(C.serverUptime({}) === null && C.serverUptime(null) === null && C.serverUptime(undefined) === null, "no game.time -> null");
ok(C.serverUptime({ get serverTime() { throw new Error("x"); } }) === null, "throwing getter -> null");
delete globalThis.game;
ok(C.serverUptime() === null, "no game at all -> null");
globalThis.game = { time: { serverTime: 1234 } };
ok(C.serverUptime() === 1234, "default reads game.time");
delete globalThis.game;

// ---- 2. clockStep: the old algorithm for good readings
function oldNow(st, server, pn, frame) {   // the pre-fix body of cars.mjs now(), with `server` = serverTime ?? Date.now()
  const target = server - pn;
  if ( st.off === null || Math.abs(target - st.off) > 1000 ) st.off = target;
  else if ( frame > st.at ) { const lim = (frame - st.at) * 0.05; st.off += Math.max(-lim, Math.min(lim, target - st.off)); }
  if ( frame > st.at ) st.at = frame;
  return (frame + st.off) / 1000;
}
{
  const a = { off: null, at: 0 }, b = { off: null, at: 0 };
  let up = 5_000_000, pn = 1000;
  for ( let i = 0; i < 400; i++ ) {
    pn += 16.7; up += 16.7 + (i % 50 === 0 ? 7 : 0) + (i === 200 ? 5000 : 0);   // small re-sync nudges, one jump > 1 s
    const frame = pn - 3;
    ok(T.clockStep(a, up, pn, frame) === oldNow(b, up, pn, frame), `same reading as before, frame ${i}`);
  }
}
{
  const st = { off: null, at: 0 };
  const t1 = T.clockStep(st, 5_000_000, 1000, 1000);
  ok(Math.abs(t1 - 5000) < 1e-9, "first reading: uptime seconds");
  const t2 = T.clockStep(st, NaN, 1100, 1100);
  ok(Number.isFinite(t2) && Math.abs(t2 - 5000.1) < 1e-9, "NaN reading: the offset holds, time keeps running");
  const t3 = T.clockStep(st, null, 1200, 1200);
  ok(Math.abs(t3 - 5000.2) < 1e-9, "null reading: holds");
  const t4 = T.clockStep(st, 5_000_300, 1300, 1300);
  ok(Math.abs(t4 - 5000.3) < 1e-9 && Number.isFinite(st.off), "a reading after the gap: back on the server's clock, never poisoned");
  // the old code: one NaN and the offset stayed NaN for the session (the cars vanished)
  const o = { off: null, at: 0 };
  oldNow(o, NaN, 1000, 1000); oldNow(o, 5_000_300, 1300, 1300);
  ok(Number.isNaN(o.off), "regression witness: the old body stayed NaN");
}
{
  const st = { off: null, at: 0 };
  const t0 = T.clockStep(st, null, 500, 500);
  ok(t0 === 0.5 && st.off === null, "no reading yet: the page's own clock, nothing stored");
  ok(Math.abs(T.clockStep(st, 7_200_000, 600, 600) - 7200) < 1e-9, "first reading taken at once (not glided from a guess)");
  // the old fallback fed Date.now() (epoch): the epoch index was ~1.4 million instead of the uptime's handful
  const e = Math.floor(T.clockStep({ off: null, at: 0 }, 7_200_000, 600, 600) / T.EPOCH);
  ok(e === 6, `epoch index from uptime (${e})`);
}

// ---- 3. sinceOf
ok(D.sinceOf(6957084) === 6957084 && D.sinceOf(0) === 0, "since: the reading");
ok(D.sinceOf(null) === Infinity && D.sinceOf(NaN) === Infinity && D.sinceOf(undefined) === Infinity, "since: none -> Infinity");
{
  // a client without a reading counts as the newest - the same order on every client, also after JSON (Infinity -> null)
  const users = [{ id: "a", active: true, isGM: true }, { id: "b", active: true, isGM: true }];
  const wire = (s) => JSON.parse(JSON.stringify({ since: s })).since;
  const asSeen = (s) => (Number.isFinite(s) ? s : null);
  const sA = D.sinceOf(null), sB = D.sinceOf(3_600_000);
  const here = new Map([["a", { vis: true, since: sA }], ["b", { vis: true, since: sB }]]);
  const there = new Map([["a", { vis: true, since: asSeen(wire(sA)) }], ["b", { vis: true, since: asSeen(wire(sB)) }]]);
  ok(D.pickLeader(users, { states: here }) === "b" && D.pickLeader(users, { states: there }) === "b", "both clients pick the one with a reading");
}

// ---- 4. no mixed fallback left
{
  const bad = [];
  const walk = (dir) => {
    for ( const e of fs.readdirSync(dir, { withFileTypes: true }) ) {
      const p = path.join(dir, e.name);
      if ( e.isDirectory() ) { if ( e.name !== "letters" && path.relative(root, p) !== path.join("scripts", "shared", "sync") ) walk(p); continue; }
      if ( !e.name.endsWith(".mjs") ) continue;
      const s = fs.readFileSync(p, "utf8");
      if ( /serverTime\)?\s*(\?\?|\|\|)\s*Date\.now\(\)/.test(s) ) bad.push(path.relative(root, p));
    }
  };
  walk(path.join(root, "scripts"));
  ok(!bad.length, `serverTime mixed with Date.now() in: ${bad.join(", ")}`);
}

console.log(`clock-scale: ${n} checks ok`);
