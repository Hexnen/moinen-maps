// The director on the RECORDING CAMERA (moinens-obs-director's Kamera client; its dev/maps-phase2.md):   node dev/director-camera.test.mjs
//   DECIDE   core decide() in mode "camera": a soft shot plays as a take, busy-ness ignored, GM-only / invisible / a show -> none,
//            no camera -> none (never a marker); the other modes exactly as before
//   LEADER   core pickLeader(): the Kamera never leads (a GM with a hidden tab still does), alone -> nobody
//   LOOK     the broadcast look (bars always, shake <= 0.6, hold x 1.25)
//   BASE     api.director.baseView: the take-over's home is the base view, its end goes back to the base view asked AT THE END (the
//            real screen engine on a fake environment), a bad / missing base = the home as before
//   WIRING   director.mjs / source-stage.mjs / section.mjs / source-scene.mjs use the above, guarded by the OBS module being on
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const D = await import(pathToFileURL(path.join(root, "scripts/director/core.mjs")).href);
const L = await import(pathToFileURL(path.join(root, "scripts/director/screen.mjs")).href);
const C = await import(pathToFileURL(path.join(root, "scripts/destruction/cinematic-core.mjs")).href);
let n = 0;
const ok = (c, m) => { if ( !c ) { console.error(`FAIL ${m}`); process.exit(1); } n++; };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const src = (p) => fs.readFileSync(path.join(root, "scripts", p), "utf8");

/* ---------------------------------------------------------------- DECIDE */
{
  const shot = (o = {}) => ({ form: "take", who: "all", ...o });
  const cam = (o = {}) => ({ killed: false, mode: "camera", gm: false, visible: true, show: false, busy: false, k: 1, camera: true, softOn: false, ...o });
  const rows = [
    // [label, shot, ctx, expected]
    ["take -> take", shot(), cam(), "take"],
    ["soft (planned as a marker) -> take", shot({ form: "soft" }), cam(), "take"],
    ["busy ignored", shot(), cam({ busy: true }), "take"],
    ["busy + soft -> take", shot({ form: "soft" }), cam({ busy: true }), "take"],
    ["gm-only on a player client -> none", shot({ who: "gm" }), cam(), "none"],
    ["gm-only soft -> none", shot({ who: "gm", form: "soft" }), cam(), "none"],
    ["not visible -> none", shot(), cam({ visible: false }), "none"],
    ["not visible soft -> none", shot({ form: "soft" }), cam({ visible: false }), "none"],
    ["a show on screen -> none", shot(), cam({ show: true }), "none"],
    ["camera held by another module -> none (never a marker)", shot(), cam({ camera: false }), "none"],
    ["camera held, soft -> none", shot({ form: "soft" }), cam({ camera: false }), "none"],
    ["intensity ~0 -> none", shot(), cam({ k: 0.1 }), "none"],
    ["killed -> none", shot(), cam({ killed: true }), "none"],
    ["softOn true still never soft", shot({ form: "soft" }), cam({ softOn: true }), "take"]
  ];
  for ( const [label, s, c, want] of rows ) eq(D.decide(s, c), want, `DECIDE camera: ${label}`);
  // the other modes: exactly as before (the camera branch is reached only by mode "camera")
  const full = (o = {}) => ({ ...cam(), mode: "full", softOn: true, ...o });
  eq(D.decide(shot({ form: "soft" }), full()), "soft", "DECIDE full: soft stays soft");
  eq(D.decide(shot(), full({ busy: true })), "soft", "DECIDE full: busy -> soft");
  eq(D.decide(shot(), full({ camera: false })), "soft", "DECIDE full: no camera -> soft");
  eq(D.decide(shot(), full({ mode: "soft" })), "soft", "DECIDE soft mode");
  eq(D.decide(shot(), full({ mode: "soft", softOn: false })), "none", "DECIDE bar (soft, softOn false)");
  eq(D.decide(shot(), full({ mode: "off" })), "none", "DECIDE off");
  eq(D.decide(shot(), full()), "take", "DECIDE full take");
}

/* ---------------------------------------------------------------- LEADER */
{
  const gm = { id: "gm1", active: true, isGM: true, viewed: "s1" }, kam = { id: "kam", active: true, isGM: false, viewed: "s1", camera: true };
  const pl = { id: "p1", active: true, isGM: false, viewed: "s1" };
  const st = (o) => new Map(Object.entries(o));
  // the GM's tab hidden, the Kamera's visible: before, the visible Kamera won (research 1.4 minus 3); now the GM
  eq(D.pickLeader([gm, kam], { scene: "s1", states: st({ gm1: { vis: false, since: 10 }, kam: { vis: true, since: 5 } }) }), "gm1", "LEADER GM with a hidden tab over a visible Kamera");
  eq(D.pickLeader([{ ...gm }, { ...kam, camera: false }], { scene: "s1", states: st({ gm1: { vis: false, since: 10 }, kam: { vis: true, since: 5 } }) }), "kam", "LEADER (control: an ordinary player with a visible tab wins as before)");
  eq(D.pickLeader([kam], { scene: "s1" }), null, "LEADER the Kamera alone: nobody leads");
  eq(D.pickLeader([kam, pl], { scene: "s1", states: st({ kam: { vis: true, since: 1 }, p1: { vis: false, since: 9 } }) }), "p1", "LEADER no GM: a player stands in, never the Kamera");
  eq(D.pickLeader([gm, kam, pl], { scene: "s1" }), "gm1", "LEADER GM as before");
  eq(D.pickLeader([gm, pl], { scene: "s1" }), D.pickLeader([{ ...gm, camera: false }, { ...pl, camera: false }], { scene: "s1" }), "LEADER no camera field = camera false (unchanged)");
}

/* ---------------------------------------------------------------- LOOK */
{
  for ( const id of Object.keys(C.PRESETS) ) {
    const look = D.lookFor(C.resolve({ preset: id, over: {} }), 1, false), b = D.broadcastLook(look);
    ok(b.lbOn === true && b.fx === true && b.lbHeight > 0, `LOOK ${id}: bars always`);
    ok(b.shIntensity <= D.BROADCAST.shMax + 1e-9 && b.shIntensity === Math.min(look.shIntensity, 0.6), `LOOK ${id}: shake ${look.shIntensity} -> ${b.shIntensity}`);
    ok(C.effective(b, { noLetterbox: false }).letterbox, `LOOK ${id}: the letterbox plays`);
  }
  const none = D.broadcastLook({ ...C.DEFAULTS, lbOn: false, lbHeight: 0, shIntensity: 0.9 });
  ok(none.lbOn && none.lbHeight === D.BROADCAST.lbMin && none.shIntensity === 0.6, "LOOK a look without bars gets LB_MIN bars, shake capped");
  ok(D.BROADCAST.holdK === 1.25, "LOOK hold x 1.25");
}

/* ---------------------------------------------------------------- BASE */
{
  eq(D.viewOf({ x: 1, y: 2, scale: 0.5, junk: 1 }), { x: 1, y: 2, scale: 0.5 }, "BASE viewOf keeps x, y, scale");
  for ( const bad of [null, undefined, 5, "x", {}, { x: 1, y: 2 }, { x: 1, y: 2, scale: 0 }, { x: NaN, y: 2, scale: 1 }, { x: 1, y: 2, scale: -1 }] ) ok(D.viewOf(bad) === null, `BASE viewOf rejects ${JSON.stringify(bad)}`);
  const v = { x: 10, y: 20, scale: 1.2 };
  eq(D.baseReturn("done", v), v, "BASE done -> the base view");
  eq(D.baseReturn("cut", v), v, "BASE cut -> the base view");
  for ( const why of ["taken", "skip", "replaced", "show", "scene", "error"] ) ok(D.baseReturn(why, v) === null, `BASE ${why} -> no base (as before)`);
  ok(D.baseReturn("done", null) === null && D.baseReturn("done", { x: 1 }) === null, "BASE no / bad base -> the home view");

  // the real screen engine (screen.mjs createFx) on a fake environment: begin with home = base(t0), the planner moves on, the end goes
  // back to base(t1) - as director.mjs playTake / endTake drive it
  class El { constructor() { this.style = {}; this.children = []; this.parent = null; } appendChild(c) { c.parent = this; this.children.push(c); return c; } setAttribute() {} remove() { this.parent = null; } get offsetWidth() { return 1; } }
  function fakeEnv() {
    const page = new El(), ticks = new Set(), timers = []; let clock = 0, id = 0;
    const f = { pans: [] };
    const env = {
      doc: { createElement: () => new El() }, insert: (el) => page.appendChild(el),
      timer: (fn, ms) => { const t = { at: clock + ms, fn, id: ++id, off: false }; timers.push(t); return () => { t.off = true; }; },
      now: () => clock, stage: { position: { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; } } }, ticker: { add: (fn) => ticks.add(fn), remove: (fn) => ticks.delete(fn) },
      pan: (q) => { f.pans.push(q); return Promise.resolve(true); }, stopPan: () => {},
      view: () => ({ x: 1000, y: 800, scale: 1, vw: 1600, vh: 900 }), centre: () => ({ x: 1000, y: 800 }),
      canvasEl: new EventTarget(), win: new EventTarget(), display: () => ({ look: { speed: 1 } }), opts: () => ({ noLetterbox: true })
    };
    f.run = async (ms) => { const end = clock + ms; while ( clock < end ) { clock = Math.min(end, clock + 16); for ( const t of timers.filter((q) => !q.off && q.at <= clock).sort((a, b) => a.at - b.at || a.id - b.id) ) { t.off = true; t.fn(); } for ( const fn of [...ticks] ) fn(); await null; } };
    return Object.assign(f, { env });
  }
  const look = { ...D.broadcastLook(D.lookFor(C.resolve({ preset: "epic", over: {} }), 1, false)), camMode: "frame", camHold: 0, camOn: true, fx: true, camReturn: 300, lbOut: 100 };
  const opts = { noCamera: false, allow: ["camera"], noLetterbox: false };
  // 1) with a base: home = base at the start, the end goes to the base asked at the end
  {
    const f = fakeEnv(), S = L.createFx(() => f.env);
    let base = { x: 300, y: 300, scale: 0.8 };
    const baseFn = () => base;
    ok(S.begin({ r: look }, { owner: "director", guard: false, frame: false, home: D.viewOf(baseFn()), opts }), "BASE begin");
    eq(S.home, { x: 300, y: 300, scale: 0.8 }, "BASE the session's home is the base view, not the view before (1000, 800)");
    ok(S.debug().bars, "BASE the broadcast bars show even with the seat's letterbox opt-out");
    S.panTo({ x: 2000, y: 1500, scale: 1.6, duration: 200 });
    await f.run(500);
    base = { x: 2600, y: 400, scale: 0.9 };                                     // the planner changed its subject during the shot
    S.end({ backMs: 300, hold: 0, home: D.baseReturn("done", baseFn()) });
    await f.run(2500);
    eq(f.pans.at(-1) && { x: f.pans.at(-1).x, y: f.pans.at(-1).y, scale: f.pans.at(-1).scale }, base, "BASE the end goes to the base asked AT THE END");
    ok(!S.active, "BASE the session is gone after the end");
  }
  // 2) without a base (a player's client): the home is the view before, the end goes back there - exactly as before
  {
    const f = fakeEnv(), S = L.createFx(() => f.env);
    ok(S.begin({ r: look }, { owner: "director", guard: false, frame: false, home: null, opts: { noCamera: false, allow: ["camera"] } }), "BASE begin without base");
    eq(S.home, { x: 1000, y: 800, scale: 1 }, "BASE no base: home = the view before");
    S.panTo({ x: 2000, y: 1500, scale: 1.6, duration: 200 });
    await f.run(500);
    S.end({ backMs: 300, hold: 0, home: null });
    await f.run(2500);
    eq({ x: f.pans.at(-1).x, y: f.pans.at(-1).y, scale: f.pans.at(-1).scale }, { x: 1000, y: 800, scale: 1 }, "BASE no base: back to the view before");
  }
  // 3) a camera the player took stays where it is: the base does not pull it back
  {
    const f = fakeEnv(), S = L.createFx(() => f.env);
    S.begin({ r: look }, { owner: "director", guard: false, frame: false, home: { x: 300, y: 300, scale: 0.8 }, opts });
    S.panTo({ x: 2000, y: 1500, scale: 1.6, duration: 200 });
    await f.run(300);
    S.stopCamera("player");
    const before = f.pans.length;
    S.end({ backMs: 300, hold: 0, home: { x: 5, y: 5, scale: 1 } });
    await f.run(2000);
    ok(f.pans.length === before, "BASE a taken camera does not return to the base");
  }
}

/* ---------------------------------------------------------------- WIRING */
{
  const dir = src("director/director.mjs"), stage = src("director/source-stage.mjs"), sec = src("director/section.mjs"), scene = src("director/source-scene.mjs");
  ok(/if \( obsOn\(\) \) choices\.camera = D\("modeCamera"\)/.test(dir), "WIRING the camera choice only while moinens-obs-director is on");
  ok(/const obsOn = \(\) => !!game\.modules\?\.get\?\.\(OBS_ID\)\?\.active;/.test(dir) && /if \( !u \|\| !obsOn\(\) \) return false;/.test(dir), "WIRING isCamera false with the OBS module off");
  ok(/api\?\.isCamera\?\.\(u\)/.test(dir), "WIRING isCamera asks the OBS module's api (its enabled switch included)");
  ok(/if \( m === "camera" \) return isCamera\(\) \? "camera" : "full";/.test(dir) && /if \( isCamera\(\) \) return "camera";/.test(dir), "WIRING myMode: camera only on the Kamera (auto -> camera there)");
  ok(/camera: isCamera\(u\) \}\)\);/.test(dir), "WIRING leaderId gives pickLeader the camera flag per user");
  ok(/if \( myMode\(\) === "camera" \) return false;/.test(dir), "WIRING busy() is never true on the Kamera");
  ok(/home: base \?\? sg\?\.home \?\? null/.test(dir) && /const base = baseNow\(\);/.test(dir), "WIRING playTake starts from the base view");
  ok(/home: baseFn \? Dir\.baseReturn\(why, baseNow\(\)\) : null/.test(dir), "WIRING endTake asks the base view at the end");
  ok(/shot\.hold \* \(rec \? Dir\.BROADCAST\.holdK : 1\)/.test(dir), "WIRING the Kamera holds a take-over 1.25 x");
  ok(/noLetterbox: false/.test(dir) && /Dir\.broadcastLook\(l\)/.test(dir), "WIRING the broadcast look on the Kamera");
  ok(/ctx\.mode === "camera" && \(form === "soft" \|\| \(form === "take" && tooLate\)\)/.test(dir), "WIRING a downgrade to soft is none on the Kamera");
  ok(/capabilities: Object\.freeze\(\{ cameraMode: true, baseView: true, cameraLeader: true \}\)/.test(dir) && /baseView, isCamera,/.test(dir), "WIRING api: baseView, isCamera, capabilities");
  ok(/c === "auto" && isCamera\(\) \? "action" : followDefault/.test(stage) && /f === "action" \? "all" : f/.test(stage), "WIRING follow auto = action on the Kamera, the stage's own beats all");
  ok(/stageSettings\(\)\.on && playsTakes\(\)/.test(stage), "WIRING the combat stage runs on the Kamera too");
  ok(/D\.isCamera\(\) \? \[\["camera", T\("Dir\.set\.modeCamera"\)\]\] : \[\]/.test(sec), "WIRING the workspace offers camera only on the Kamera");
  ok(/m === "camera" \? "full" : m/.test(scene), "WIRING the scene arrival plays full on the Kamera");
  for ( const f of ["en", "pl"] ) ok(!!JSON.parse(fs.readFileSync(path.join(root, "lang", `${f}.json`), "utf8"))["MOINENMAPS.Dir.set.modeCamera"], `WIRING lang ${f} modeCamera`);
}

console.log(`director-camera: ${n} checks passed`);
