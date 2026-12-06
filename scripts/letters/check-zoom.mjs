// LETR ZOOMFOLLOW (1.9.40): the table's switch `zoomFollow` - words on the MAP keep one size in the scene (small seen from far away,
// bigger zoomed in), screen words keep theirs; limits: never under FOLLOW.minPx CSS px, never over FOLLOW.maxVh of the view.
// Pure part: run(ok) from check.mjs (size.mjs followSize, prefs.mjs TABLE / resolveOpts). Engine part (fake browser of testenv.mjs,
// own process): `node check-zoom.mjs --engine [letters folder]`, prints "zoom-engine: N checks, F failed" (an engine before 1.9.40:
// the follow checks fail, the default-table checks pass).
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import process from "node:process";
import { setImmediate } from "node:timers";
import { spawnSync } from "node:child_process";

/* check.mjs section 17: the engine part in its own process (the fake browser replaces the globals) */
export async function runEngine(ok) {
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--engine"], { encoding: "utf8", timeout: 600000 });
  for ( const f of (r.stdout ?? "").split("\n").filter((l) => l.startsWith("FAIL")) ) console.log(f);
  ok(r.status === 0, `zoom engine: ${(r.stdout ?? "").trim().split("\n").at(-1)} ${r.stderr ? r.stderr.slice(0, 300) : ""}`);
}

const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

export async function run(ok) {
  const S = await import("./size.mjs");
  const P = await import("./prefs.mjs");
  const { sizeFor, FOLLOW, followRef } = S;
  const base = { space: "world", grid: 100, vw: 1600, vh: 900, sizeK: 1.1, aspect: 3, alive: 0 };
  const ref = followRef(base);
  ok(near(ref, 900 / (FOLLOW.refSq * 100)), `zoom: the reference zoom shows ${FOLLOW.refSq} grid squares in the view's height (${ref})`);
  const cases = [
    ["legible, magnitude 0.5", { magnitude: 0.5 }], ["legible, loud", { magnitude: 1.4, area: 300 }], ["legible, quiet", { magnitude: 0, sizeK: 0.6 }],
    ["screen fit (token words)", { fit: "screen", size: 42 }], ["world fit (map words)", { fit: "world", size: 60 }], ["token", { tokenSpan: 200 }]
  ];
  for ( const [name, o] of cases ) {
    const c = { ...base, ...o };
    const at = (live, b = ref) => sizeFor({ ...c, zoom: live, follow: { base: b, live } });
    /* 1. at the reference zoom the word is drawn as today (a world-fit word sized at the reference zoom too) */
    const today = sizeFor({ ...c, zoom: ref }), f = at(ref);
    ok(near(f.px, today.px) && near(f.size, today.size), `zoom ${name}: at the reference zoom the size is today's (${today.px.toFixed(2)} px = ${f.px.toFixed(2)})`);
    /* 2. one size in the scene between the limits: screen px follows the zoom */
    const pts = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5].map((k) => ({ k, r: at(ref * k) }));
    const lo = Math.min(today.px, FOLLOW.minPx), hi = Math.max(today.px, 900 * FOLLOW.maxVh);
    for ( const { k, r } of pts ) {
      const want = today.px * k, exp = Math.max(lo, Math.min(hi, want));
      ok(near(r.px, exp, 1e-9), `zoom ${name} x${k}: drawn ${r.px.toFixed(2)} px, wanted ${want.toFixed(2)} held to [${lo.toFixed(1)}, ${hi.toFixed(1)}]`);
      if ( want >= lo && want <= hi ) ok(near(r.size, f.size, 1e-9) && r.clamp === null, `zoom ${name} x${k}: inside the limits the scene size stays (${r.size.toFixed(3)} = ${f.size.toFixed(3)})`);
      else ok(r.clamp === (want < lo ? "floor" : "ceil"), `zoom ${name} x${k}: held at the ${want < lo ? "floor" : "ceiling"} (${r.clamp})`);
    }
    ok(pts.every((p, i) => i === 0 || p.r.px >= pts[i - 1].r.px - 1e-9), `zoom ${name}: drawn size never falls as the view zooms in`);
    ok(pts[0].r.px < today.px || today.px <= FOLLOW.minPx, `zoom ${name}: from far away the word is smaller than today's (${pts[0].r.px.toFixed(1)} < ${today.px.toFixed(1)})`);
  }
  /* 3. a world-fit word sized at the zoom of its call keeps that call's screen size as its size at the reference zoom */
  {
    const c = { ...base, fit: "world", size: 50 };
    const z0 = ref * 2.2, r = sizeFor({ ...c, zoom: z0, follow: { base: z0, live: z0 } }), today = sizeFor({ ...c, zoom: z0 });
    ok(near(r.px, Math.min(today.px * 2.2, Math.max(today.px, 900 * FOLLOW.maxVh))), `zoom: a word sized in scene units at x2.2 is drawn x2.2 its call's screen size (${today.px.toFixed(1)} -> ${r.px.toFixed(1)})`);
  }
  /* 4. untouched: screen words, fit exact, pixel lettering, no follow */
  {
    const sc = { ...base, space: "screen", magnitude: 0.8 };
    ok(JSON.stringify(sizeFor({ ...sc, follow: { base: 3, live: 3 } })) === JSON.stringify(sizeFor(sc)), "zoom: a screen word keeps its screen size");
    const ex = { ...base, fit: "exact", size: 40, zoom: 2 };
    ok(JSON.stringify(sizeFor({ ...ex, follow: { base: 2, live: 2 } })) === JSON.stringify(sizeFor(ex)), "zoom: fit exact (a scene size already: the roll splash's map block) is untouched");
    const px = { ...base, pixel: 3, zoom: 2, magnitude: 0.5 };
    ok(JSON.stringify(sizeFor({ ...px, follow: { base: 2, live: 2 } })) === JSON.stringify(sizeFor(px)), "zoom: pixel lettering (whole art pixels in the scene) is untouched");
    const w = { ...base, zoom: 0.3, magnitude: 0.5 };
    ok(JSON.stringify(sizeFor({ ...w, follow: null })) === JSON.stringify(sizeFor(w)), "zoom: without the switch the size model is the one before");
  }
  /* 5. the table's switch */
  ok(P.TABLE.zoomFollow?.type === "bool" && P.TABLE.zoomFollow.default === false && P.TABLE_OBJECT.includes("zoomFollow"), "zoom: zoomFollow is a table key (world, the GM's), default off (provisional ZOOMFOLLOW-1), kept in the table object");
  const off = P.resolveOpts({ space: "world" }, P.seatPrefs(P.TABLE_DEFAULTS));
  const on = P.resolveOpts({ space: "world" }, P.seatPrefs({ ...P.TABLE_DEFAULTS, zoomFollow: true }));
  ok(!("_zf" in off) && on._zf === true, "zoom: the switch reaches a word's options only when on (a default table's options are as before)");
  const { STRINGS } = await import("./strings.mjs");
  ok(["en", "pl"].every((l) => ["Name", "Hint"].every((x) => STRINGS[l][`LETR.Settings.zoomFollow.${x}`]) && STRINGS[l]["LETR.Settings.Short.zoomFollow"]), "zoom: the switch is named in English and Polish");
}

export async function engineChecks(dir) {
  let n = 0, failed = 0;
  const ok = (c, msg) => { n++; if ( !c ) { failed++; console.log("FAIL", msg); } else if ( process.env.LETR_VERBOSE ) console.log("ok  ", msg); };
  const U = (f) => pathToFileURL(path.join(dir, f)).href;
  globalThis.__letrRealST = (f) => setImmediate(f);
  const { setup } = await import(U("testenv.mjs"));
  const W0 = { x: 2000, y: 1500 };
  const seat = async (zoom) => {
    const E = await setup(); const L = E.engine;
    L.lookStyle("invincible");
    globalThis.innerWidth = 1600; globalThis.innerHeight = 900; globalThis.devicePixelRatio = 1;
    canvas.stage.scale.x = canvas.stage.scale.y = zoom;
    canvas.stage.toLocal ??= (p) => ({ x: (p.x - 800) / canvas.stage.scale.x + canvas.stage.pivot.x, y: (p.y - 450) / canvas.stage.scale.x + canvas.stage.pivot.y });
    return { E, L };
  };
  const ref = 900 / (6 * 100);   // the reference zoom of the fake scene (grid 100, a 900 px window)
  const px = (h) => h.size * h.plan.sizeK * canvas.stage.scale.x;
  const calls = [
    ["KA-BOOM!", { space: "world", at: W0, magnitude: 1, area: 200, seed: "z1", hold: 4000, keepInView: false }],
    ["KRAK!", { space: "world", at: W0, seed: "z2", hold: 4000, fit: "screen", size: 40, keepInView: false }],
    ["FWOOM", { space: "world", at: W0, seed: "z3", hold: 4000, fit: "world", size: 45, keepInView: false }]
  ];
  for ( const [t, o] of calls ) {
    /* 1. off (a default table): as before - a legible / screen-fit word keeps about its screen size when the seat zooms */
    {
      const { E, L } = await seat(ref);
      const h = L.play(t, o); await E.tick(300, 33);
      const p0 = px(h); canvas.stage.scale.x = canvas.stage.scale.y = ref / 4; await E.tick(200, 33);
      const p1 = px(h);
      if ( o.fit === "world" ) ok(near(p1, p0 / 4, 1e-6), `zoom-engine ${t} off: a scene-sized word scales with the map as before (${p0.toFixed(1)} -> ${p1.toFixed(1)})`);
      else ok(p1 > p0 * 0.5, `zoom-engine ${t} off: zoomed out x4 the word keeps most of its screen size as before (${p0.toFixed(1)} -> ${p1.toFixed(1)} px)`);
      L.stopAll(); E.restoreWarn?.();
    }
    /* 2. on: at the reference zoom the same size; zooming out mid-word makes it small (down to the floor), zooming in bigger (up to the cap) */
    {
      const { E, L } = await seat(ref);
      const hOff = L.play(t, { ...o, seed: o.seed }); await E.tick(300, 33); const pOff = px(hOff); L.stopAll(); await E.tick(800, 33);
      const h = L.play(t, { ...o, _zf: true }); await E.tick(300, 33);
      const p0 = px(h);
      ok(near(p0, pOff, 1e-6), `zoom-engine ${t} on: at the reference zoom the word is drawn as with the switch off (${pOff.toFixed(2)} = ${p0.toFixed(2)} px)`);
      const s0 = h.size;
      canvas.stage.scale.x = canvas.stage.scale.y = ref / 2; await E.tick(200, 33);
      const pHalf = px(h);
      ok(near(pHalf, Math.max(Math.min(p0, 10), p0 / 2), 1e-6), `zoom-engine ${t} on: zoomed out x2 mid-word it is half as big (${p0.toFixed(1)} -> ${pHalf.toFixed(1)} px)`);
      if ( p0 / 2 > 10 ) ok(near(h.size, s0, 1e-9), `zoom-engine ${t} on: its size in the scene stays (${s0.toFixed(2)} = ${h.size.toFixed(2)})`);
      canvas.stage.scale.x = canvas.stage.scale.y = ref / 40; await E.tick(200, 33);
      ok(near(px(h), Math.min(p0, 10), 1e-6), `zoom-engine ${t} on: zoomed far out it stays at the readable floor (${px(h).toFixed(2)} px)`);
      canvas.stage.scale.x = canvas.stage.scale.y = ref * 1.5; await E.tick(200, 33);
      ok(near(px(h), Math.min(p0 * 1.5, Math.max(p0, 180)), 1e-6), `zoom-engine ${t} on: zoomed in x1.5 it grows (${px(h).toFixed(1)} px)`);
      canvas.stage.scale.x = canvas.stage.scale.y = ref * 12; await E.tick(200, 33);
      ok(near(px(h), Math.max(p0, 180), 1e-6), `zoom-engine ${t} on: zoomed far in it stops at the cap (${px(h).toFixed(1)} px, 20 % of 900)`);
      ok(h.alive !== false, `zoom-engine ${t} on: the word kept playing through the zooms`);
      L.stopAll(); E.restoreWarn?.();
    }
    /* 3. a call made while zoomed out: on, the word starts small; a caller's zoomFollow: false keeps today's size */
    {
      const { E, L } = await seat(ref / 3);
      const hOff = L.play(t, o); await E.tick(300, 33); const pOff = px(hOff); L.stopAll(); await E.tick(800, 33);
      const h = L.play(t, { ...o, _zf: true }); await E.tick(300, 33); const pOn = px(h); L.stopAll(); await E.tick(800, 33);
      const hOut = L.play(t, { ...o, _zf: true, zoomFollow: false }); await E.tick(300, 33); const pOut = px(hOut);
      if ( o.fit === "world" ) ok(near(pOn, Math.max(Math.min(pOff, 10), pOff / 3), 1e-6), `zoom-engine ${t}: a scene-sized word called at a third of the reference zoom is a third of its call's size (${pOff.toFixed(1)} -> ${pOn.toFixed(1)})`);
      else ok(pOn < pOff * 0.8, `zoom-engine ${t}: called from far away it starts small (${pOff.toFixed(1)} -> ${pOn.toFixed(1)} px)`);
      ok(near(pOut, pOff, 1e-6), `zoom-engine ${t}: zoomFollow: false on a call keeps today's size (${pOut.toFixed(1)})`);
      /* sizeOf / measure tell the same size as the play */
      const z = L.sizeOf(t, { ...o, _zf: true });
      ok(near(z.size, h.size, 1e-6), `zoom-engine ${t}: L.sizeOf tells the size the word is drawn at (${z.size.toFixed(2)} = ${h.size.toFixed(2)})`);
      L.stopAll(); E.restoreWarn?.();
    }
  }
  /* 4. a screen word ignores the switch */
  {
    const { E, L } = await seat(ref);
    const h = L.play("KRAK!", { space: "screen", at: { x: 800, y: 300 }, seed: "zs", hold: 3000, _zf: true }); await E.tick(300, 33);
    const s0 = h.size; canvas.stage.scale.x = canvas.stage.scale.y = ref / 5; await E.tick(200, 33);
    ok(near(h.size, s0, 1e-9), `zoom-engine: a screen word keeps its size whatever the zoom (${s0.toFixed(2)})`);
    L.stopAll(); E.restoreWarn?.();
  }
  console.log(`zoom-engine: ${n} checks, ${failed} failed`);
  return failed;
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes("--engine") ) {
  const i = process.argv.indexOf("--engine"), other = process.argv[i + 1];
  const dir = other && !other.startsWith("--") ? path.resolve(other) : path.dirname(fileURLToPath(import.meta.url));
  const f = await engineChecks(dir);
  process.exit(f ? 1 : 0);
}
