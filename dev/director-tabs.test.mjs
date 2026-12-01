// DIRTABS (2026-12-01): the director's per-tab book (scripts/director/tabs-core.mjs) on two simulated pages of ONE GM, each running the
// REAL vendored moinen-sync page election (scripts/shared/sync/election.mjs) on a virtual clock, with the harness's faults (lib/cdp.mjs
// freeze: timers and incoming messages wait, the socket stays open).
// Live fault it pins (harness suite maps, M5, report dev-shared/harness/out/maps-2026-12-01T01-29-21.json): after M2 (the writer page
// frozen) and M6 (the other page frozen) BOTH GM pages answered `isLeader` for 30 s+. Cause: the book DELETED a sibling tab the election
// dropped during a freeze; the sibling that dropped it then saw itself alone (leads) and stopped beating ("hi" only while it saw >1 tab),
// so the thawed page's entry of it aged out after TAB_TTL, it saw itself alone too, stopped beating, and both led until a page came or
// a visibility change.
//   UNIT  a sibling the election drops is left out, not forgotten: it counts again the moment the election lists it again; a listed
//         sibling never ages out; an unlisted one is forgotten after TAB_TTL; beatDue while the election knows a sibling.
//   SIM   the harness's M2 + M6 + the M5 wait on 400 seeds (start offsets, beat phases, freeze lengths, link delays): from 3 s after
//         each thaw on, exactly one page leads at every sample. PREV: the same simulation with the book of HEAD e0734eb (transcribed
//         below) ends with both pages leading on some seeds, so the simulation reproduces the live fault.
//   node dev/director-tabs.test.mjs   DIRTABS_VERBOSE=1: the failing seeds of PREV; DIRTABS_TRACE=<seed>: leaders, acting pages and
//   books per sample (PREV run first, then the new book); DIRTABS_ELTRACE=<seed>: the election's own trace
import assert from "node:assert/strict";
import { createTabBook, TAB_TTL, TAB_BEAT } from "../scripts/director/tabs-core.mjs";
import { PageElection } from "../scripts/shared/sync/election.mjs";

const VERBOSE = !!process.env.DIRTABS_VERBOSE;
let fails = 0;
const ok = (name, fn) => { try { fn(); console.log(`ok   ${name}`); } catch ( e ) { fails++; console.log(`FAIL ${name}\n     ${e.message}`); } };

/* ---------------------------------------------------------------- UNIT */
ok("UNIT a sibling dropped by the election is left out, then counted again when listed again", () => {
  let t = 0, alive = new Set(["A", "B"]);
  const b = createTabBook({ now: () => t, self: () => ({ uid: "gm", page: "B" }), alive: () => alive });
  b.note("gm", "A", true, 10); b.note("gm", "B", true, 20);
  assert.equal(b.leadTab("gm"), "A");
  alive = new Set(["B"]); t = 1000;
  assert.equal(b.leadTab("gm"), "B", "dropped by the election: left out");
  assert.equal(b.beatDue(), true, "the book still knows the sibling: beat");
  alive = new Set(["A", "B"]); t = 9000;
  assert.equal(b.leadTab("gm"), "A", "listed again: counts again without a new hi");
});
ok("UNIT a listed sibling never ages out; an unlisted one is forgotten after TAB_TTL", () => {
  let t = 0, alive = new Set(["A", "B"]);
  const b = createTabBook({ now: () => t, self: () => ({ uid: "gm", page: "B" }), alive: () => alive });
  b.note("gm", "A", true, 10); b.note("gm", "B", true, 20);
  t = TAB_TTL * 3; b.note("gm", "B", true, 20);
  assert.equal(b.leadTab("gm"), "A", "the election's pings are its heartbeat");
  alive = new Set(["B"]);
  assert.equal(b.leadTab("gm"), "B");
  assert.equal(b._tabs.get("gm").has("A"), false, "unlisted and older than TAB_TTL: forgotten");
});
ok("UNIT beatDue while the election knows a sibling, even with an empty book; not alone", () => {
  let alive = new Set(["B"]);
  const b = createTabBook({ now: () => 0, self: () => ({ uid: "gm", page: "B" }), alive: () => alive });
  b.note("gm", "B", true, 20);
  assert.equal(b.beatDue(), false);
  alive = new Set(["A", "B"]);
  assert.equal(b.beatDue(), true);
});
ok("UNIT other users: TTL as before (no election for them), own page never aged out", () => {
  let t = 0;
  const b = createTabBook({ now: () => t, self: () => ({ uid: "gm", page: "B" }), alive: () => null });
  b.note("p", "X", true, 1); b.note("p", "Y", true, 2);
  t = TAB_TTL + 1; b.note("p", "Y", true, 2);
  assert.deepEqual(b.live("p").map((s) => s.tab), ["Y"]);
  b.note("gm", "B", true, 5);
  t = 10 * TAB_TTL;
  assert.deepEqual(b.live("gm").map((s) => s.tab), ["B"]);
  const st = b.states();
  assert.equal(st.get("p").since, 2); assert.equal(st.get("gm").since, 5);
});

/* ---------------------------------------------------------------- PREV: the book of HEAD e0734eb (director.mjs noteTab / liveTabs /
   leadTab, and the beat `if ( tabs.get(me).size > 1 ) announce("hi")`), transcribed with the same interface */
function createPrevBook({ now, self, alive }) {
  const tabs = new Map();
  const note = (uid, tab, vis, since) => { let m = tabs.get(uid); if ( !m ) tabs.set(uid, m = new Map()); m.set(typeof tab === "string" ? tab : "", { vis, since, at: now() }); };
  function live(uid) {
    const m = tabs.get(uid); if ( !m ) return [];
    const t = now(), me = self();
    if ( m.size > 1 ) for ( const [k, s] of [...m] ) if ( !(uid === me?.uid && k === me?.page) && t - s.at > TAB_TTL ) m.delete(k);
    if ( uid === me?.uid && m.size > 1 ) {
      const a = alive();
      if ( a ) for ( const k of [...m.keys()] ) if ( k !== me.page && !a.has(k) ) m.delete(k);
    }
    return [...m].map(([tab, s]) => ({ tab, ...s }));
  }
  function leadTab(uid) {
    const l = live(uid); const sn = (s) => (Number.isFinite(s.since) ? s.since : Infinity);
    l.sort((a, b) => (b.vis - a.vis) || (sn(a) - sn(b)) || (a.tab < b.tab ? -1 : a.tab > b.tab ? 1 : 0));
    return l[0]?.tab ?? null;
  }
  return { note, drop: (u, k) => tabs.get(u)?.delete(k), dropUser: (u) => tabs.delete(u), live, leadTab, beatDue: () => (tabs.get(self()?.uid)?.size ?? 0) > 1, _tabs: tabs };
}

/* ---------------------------------------------------------------- SIM: virtual clock, two pages of one GM */
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

async function simulate(seed, makeBook) {
  const R = rng(seed * 7919 + 13);
  let t = 0, seq = 0;
  const timers = [];                    // { at, seq, page, fn, id, dead }
  const pages = {};
  let lastThawed = null, lastThawAt = -1, thawDrops = 0;   // (a thawed page that drops its live sibling at once: its ping timer ran before the queued pong)
  const delay = () => 2 + Math.floor(R() * 40);
  const at = (page, ms, fn) => { const x = { at: t + Math.max(0, ms), seq: ++seq, page, fn, dead: false }; timers.push(x); return x; };
  const clear = (x) => { if ( x ) x.dead = true; };
  // one link per pair of pages (FIFO): a message is a task on the receiving page at its arrival time
  const lastArr = new Map();
  const send = (from, to, deliver) => {
    const k = `${from}>${to}`, arr = Math.max(t + delay(), (lastArr.get(k) ?? 0) + 1);
    lastArr.set(k, arr);
    timers.push({ at: arr, seq: ++seq, page: to, fn: deliver, dead: false });
  };
  function makePage(name, bornAt, since) {
    const P = pages[name] = { name, frozen: false, crashed: false };
    const self = () => ({ uid: "gm", page: name });
    P.el = new PageElection({
      id: name, born: bornAt, user: "gm",
      emit: (m) => { for ( const o of Object.values(pages) ) if ( o !== P && !o.crashed ) send(name, o.name, () => o.el.receive(m, "gm")); },
      now: () => t, setTimer: (fn, ms) => at(name, ms, fn), clearTimer: clear,
      trace: { push: (e) => { if ( e.kind === "page.drop" && e.page === lastThawed && t - lastThawAt < 100 ) thawDrops++; if ( process.env.DIRTABS_ELTRACE === String(seed) ) console.log(`  ${Math.round(t)} ${JSON.stringify(e)}`); } },
      onChange: () => { P.leader(); if ( !makeBook.prev ) P.announce("hi"); }
    });
    P.book = makeBook({ now: () => t, self, alive: () => (P.el.decided ? new Set([name, ...P.el.list().map((p) => p.id)]) : null) });
    P.since = since;
    P.announce = (op) => { for ( const o of Object.values(pages) ) if ( o !== P && !o.crashed ) send(name, o.name, () => o.dir({ op, tab: name, vis: true, since })); };
    P.dir = (msg) => { P.book.note("gm", msg.tab, msg.vis, msg.since); if ( msg.op === "hello" ) P.announce("hi"); P.leader(); };
    P.leader = () => { P.book.note("gm", name, true, since); return P.book.leadTab("gm") === name; };
    const beat = () => { if ( P.book.beatDue() ) P.announce("hi"); at(name, TAB_BEAT, beat); };
    P.start = () => { P.el.start(); P.announce("hello"); at(name, Math.floor(R() * TAB_BEAT), beat); };
    return P;
  }
  // run the queue up to `until`; a frozen page's tasks wait (cdp freeze) and run in order after the thaw
  const flush = () => new Promise((r) => setImmediate(r));   // (the election is async: its awaits run between two tasks)
  async function runTo(until) {
    await flush();
    for ( ;; ) {
      let best = null;
      for ( const x of timers ) if ( !x.dead && !pages[x.page]?.frozen && !pages[x.page]?.crashed && (best === null || x.at < best.at || (x.at === best.at && x.seq < best.seq)) ) best = x;
      if ( !best || best.at > until ) break;
      best.dead = true;
      t = Math.max(t, best.at);
      best.fn();
      await flush();
      if ( timers.length > 4000 ) for ( let i = timers.length - 1; i >= 0; i-- ) if ( timers[i].dead ) timers.splice(i, 1);
    }
    t = Math.max(t, until);
  }
  const thaw = (P) => { P.frozen = false; lastThawed = P.name; lastThawAt = t; for ( const x of timers ) if ( !x.dead && x.page === P.name && x.at < t ) x.at = t; };
  const leaders = () => Object.values(pages).filter((p) => !p.crashed && p.leader()).map((p) => p.name);

  const A1 = makePage("A1", 0, 100), A2 = makePage("A2", 2500, 2600);
  const off = Math.floor(R() * 3000);
  at("A1", off, () => A1.start()); at("A2", off + 2500, () => A2.start());
  await runTo(off + 2500 + 6000 + 20000 * R());
  const trace = [], TRACE = process.env.DIRTABS_TRACE === String(seed);
  const bad = [];   // samples with not exactly one leader while no page is frozen, from 3 s after a thaw on
  let quietFrom = 0;
  const sample = async (until, step = 500) => { while ( t + step <= until ) { await runTo(t + step); const l = leaders(); if ( TRACE ) trace.push(`${Math.round(t)} lead=${l} acting=${[A1, A2].filter((p) => p.el.actingNow()).map((p) => p.name)} book1=${[...(A1.book._tabs?.get("gm")?.keys() ?? [])]} book2=${[...(A2.book._tabs?.get("gm")?.keys() ?? [])]} fz=${[A1, A2].filter((p) => p.frozen).map((p) => p.name)}`); if ( t >= quietFrom && !A1.frozen && !A2.frozen && l.length !== 1 ) bad.push({ t: Math.round(t), l }); } await runTo(until); };
  // M2: freeze the writer (the acting page); the other is asked (its fence pings) ~1-8 s in; freeze 8-9 s
  for ( const round of ["M2", "M6"] ) {
    const writer = [A1, A2].find((p) => p.el.actingNow()) ?? A1, other = writer === A1 ? A2 : A1;
    const frozen = round === "M2" ? writer : other, server = frozen === A1 ? A2 : A1;
    await sample(t + 3000 + 8000 * R());
    frozen.frozen = true;
    const len = 8000 + 1000 * R(), t0 = t;
    await sample(t0 + 1000 + 2000 * R());
    server.el.confirm();
    await sample(t0 + len);
    thaw(frozen); quietFrom = t + 3000;
    await sample(t + 6000 + 2000 * R());
  }
  await sample(t + 45000);   // the M5 wait (30 s) and more: the harness asks isLeader on both every 500 ms
  if ( TRACE ) console.log(trace.join("\n"));
  return { bad, final: leaders(), thawDrops };
}

createPrevBook.prev = true;   // (HEAD did not announce on the election's changes either)
let prevBadSeeds = 0, newBad = [], thawDropSeeds = 0;
for ( let seed = 1; seed <= 400; seed++ ) {
  const p = await simulate(seed, createPrevBook);
  if ( p.final.length !== 1 ) { prevBadSeeds++; if ( VERBOSE ) console.log(`  PREV seed ${seed}: at the end ${JSON.stringify(p.final)}; bad samples ${p.bad.length}; thawed page dropped its sibling at once: ${p.thawDrops}`); }
  const n = await simulate(seed, createTabBook);
  if ( n.thawDrops ) thawDropSeeds++;
  if ( n.bad.length ) newBad.push({ seed, n: n.bad.length, first: n.bad[0], final: n.final });
}
ok(`PREV the HEAD book ends with both pages leading on some seeds (${prevBadSeeds}/400): the simulation reproduces the live fault`, () => {
  assert.ok(prevBadSeeds > 0);
});
ok(`SIM M2 + M6 + the M5 wait, 400 seeds: exactly one page leads at every sample from 3 s after a thaw (${newBad.length} seeds bad)`, () => {
  assert.equal(newBad.length, 0, JSON.stringify(newBad.slice(0, 5)));
});

// (not a fault of the book, printed for the record: the library's thawed page runs its overdue ping timer before the queued pong and
//  declares its live sibling dead; the book must and does survive that churn too)
console.log(`info a thawed page dropped its live sibling at once (its ping timer before the queued pong) on ${thawDropSeeds}/400 seeds`);
console.log(fails ? `\n${fails} FAILED` : "\nDIRTABS all ok");
process.exit(fails ? 1 : 0);
