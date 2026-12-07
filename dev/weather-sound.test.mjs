// Weather sounds, the pure part (scripts/weather/sound-model.mjs; the runtime sound.mjs plays it through Tabletop Audio SoundPads):
//   node dev/weather-sound.test.mjs
//   A. the table's settings: cleaned, clamped, defaults; every weather effect has a sound decision (FX_SOUND)
//   B. the beds: silent when off / no weather; rain level 1 / 2 / 3 = light / medium / heavy loop alone; equal-power crossfades (no dip);
//      louder with the level; presence below 1 fades in; the volumes scale; wind + gale in the overdrive only
//   C. THE TRANSITION: a change "over N s" on the weather's timeline: the beds move only inside [start, start + N] (smoothly: no step
//      larger than a small share per tick) and arrive exactly at its end - the sound follows the weather's own change time
//   D. thunder: the crack of a close strike lands ON its flash (the file's onset), a mid / far thunder on thunderAt = the lettered
//      thunder word's instant (sfx-events flashWord); deterministic (two seats, any order); farther = later
//   E. the voice limit: never more than MAX_THUNDER at once, a close strike outranks far ones, and the same decision from any window
//      that holds every thunder still sounding (two seats ticking at other moments agree)
//   F. the files: every pad layer named exists in SoundPads' pad descriptors and (when the audio is on this machine) its local copy
import * as SND from "../scripts/weather/sound-model.mjs";
import * as M from "../scripts/weather/model.mjs";
import * as SM from "../scripts/weather/storm-model.mjs";
import { flashWord, thunderAt } from "../scripts/sfx/sfx-events.mjs";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

let fails = 0, n = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } };
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const fx = (o) => ({ fx: Object.fromEntries(Object.entries(o).map(([e, v]) => [e, M.strength(v)])), wind: { dir: 0, str: 0.5, gust: 0.5 } });

/* A */
{
  const d = SND.cleanPrefs(null);
  ok(JSON.stringify(d) === JSON.stringify({ ...SND.PREFS_DEFAULT }), "defaults");
  const c = SND.cleanPrefs({ on: "yes", all: 9, rain: -1, wind: "0.5", thunder: 1.234 });
  ok(c.on === false && c.all === 2 && c.rain === 0 && c.wind === 0.5 && c.thunder === 1.23, "cleaned + clamped");
  ok(SND.cleanPrefs({ on: false }).on === false && SND.cleanPrefs({}).on === true, "switch");
  ok(M.EFFECTS.every((e) => e in SND.FX_SOUND), "every weather effect has a sound decision");
  ok(SND.FX_SOUND.snow === null && SND.FX_SOUND.clouds === null && SND.FX_SOUND.dust === null, "silent weathers");
}

/* B */
{
  const z = SND.bedGains(fx({ rain: 3, wind: 2 }), { on: false });
  ok(Object.values(z).every((v) => v === 0), "off: silent");
  ok(Object.values(SND.bedGains(null)).every((v) => v === 0), "no weather: silent");
  ok(Object.values(SND.bedGains(fx({ snow: 3, clouds: 2 }))).every((v) => v === 0), "snow / clouds: silent");
  const g1 = SND.bedGains(fx({ rain: 1 })), g2 = SND.bedGains(fx({ rain: 2 })), g3 = SND.bedGains(fx({ rain: 3 }));
  ok(g1.rainL > 0 && near(g1.rainM, 0, 1e-12) && g1.rainH === 0, "rain 1 = light loop alone");
  ok(near(g2.rainL, 0, 1e-12) && g2.rainM > 0 && near(g2.rainH, 0, 1e-12), "rain 2 = medium alone");
  ok(near(g3.rainM, 0, 1e-12) && g3.rainH > 0, "rain 3 = heavy alone");
  ok(g1.rainL < g2.rainM && g2.rainM < g3.rainH, "louder with the level");
  let prevPow = 0, minPow = Infinity;
  for ( let v = 1; v <= 3.35; v += 0.01 ) {
    const g = SND.bedGains(fx({ rain: v })), pow = Math.hypot(g.rainL, g.rainM, g.rainH);
    if ( v > 1.001 ) ok(pow >= prevPow - 1e-9, `rain loudness never falls (v ${v.toFixed(2)})`);
    prevPow = pow; minPow = Math.min(minPow, pow);
  }
  const w = SND.crossfade(0.37, 3); ok(near(w[0] ** 2 + w[1] ** 2 + w[2] ** 2, 1), "equal power");
  const h = SND.bedGains(fx({ rain: 0.5 })), f = SND.bedGains(fx({ rain: 1 }));
  ok(near(h.rainL, f.rainL * 0.5), "presence fades the light rain in");
  const q = SND.bedGains(fx({ rain: 2 }), { rain: 0.5, all: 0.5 });
  ok(near(q.rainM, g2.rainM * 0.25), "volumes multiply");
  ok(SND.bedGains(fx({ wind: 2 })).gale === 0 && SND.bedGains(fx({ wind: 3.35 })).gale > 0, "gale only in the overdrive");
  const s1 = SND.bedGains(fx({ wind: 1 })), s3 = SND.bedGains(fx({ wind: 3 }));
  ok(s1.windL > s1.windS && s3.windS > s3.windL, "light wind -> strong wind");
}

/* C */
{
  const T0 = 1.8e12, DUR = 20000;
  const P = M.cleanParams({ v: 2, on: true, keys: [{ t: T0 - 60000, dur: 0, preset: "rain", level: 1, fx: { rain: 1 } }] });
  const later = M.withKey(P, { preset: "storm", level: 3 }, T0, { dur: DUR, lead: 0 });
  const Q = M.cleanParams({ ...P, keys: later.keys, base: later.base });
  const at = (t) => SND.bedGains(M.resolve(Q, t));
  const a0 = at(T0 - 1000), a1 = at(T0), aEnd = at(T0 + DUR), aAfter = at(T0 + DUR + 5000);
  ok(JSON.stringify(a0) === JSON.stringify(a1), "nothing moves before the change starts");
  ok(aEnd.rainH > 0 && near(aEnd.rainL, 0, 1e-9) && JSON.stringify(aEnd) === JSON.stringify(aAfter), "arrived exactly at start + over");
  let maxStep = 0, moved = 0;
  for ( let t = T0; t < T0 + DUR; t += SND.TICK_MS ) {
    const x = at(t), y = at(t + SND.TICK_MS);
    for ( const k of Object.keys(x) ) { const d = Math.abs(x[k] - y[k]); maxStep = Math.max(maxStep, d); if ( d > 1e-6 ) moved++; }
  }
  ok(maxStep < 0.06, `smooth per tick (largest step ${maxStep.toFixed(4)})`);
  ok(moved > 60, "moves through the whole transition");
  const mid = at(T0 + DUR / 2);
  ok(mid.rainM > 0 && mid.windL + mid.windS > 0, "halfway: medium rain and the wind coming in");
  // a quicker change ends sooner: same states, other time
  const fast = M.withKey(P, { preset: "storm", level: 3 }, T0, { dur: 5000, lead: 0 });
  const F = M.cleanParams({ ...P, keys: fast.keys, base: fast.base });
  ok(JSON.stringify(SND.bedGains(M.resolve(F, T0 + 5000))) === JSON.stringify(aEnd), "over 5 s arrives at 5 s");
}

/* D */
{
  const S = SM.withChange(null, { on: true, rate: 30, near: 0.6 }, 1000), seed = 77;
  const evs = SM.flashes(S, seed, 2000, 2000 + 600000, () => 1);
  ok(evs.length > 50, `flashes to test (${evs.length})`);
  const kinds = new Set(evs.map((e) => e.kind));
  ok(kinds.has("close") && kinds.has("mid") && kinds.has("far"), "all three kinds");
  let bad = 0, word = 0, order = 0;
  for ( const ev of evs ) {
    const c = SND.thunderCue(ev, "scn"), c2 = SND.thunderCue({ ...ev }, "scn");
    if ( JSON.stringify(c) !== JSON.stringify(c2) ) bad++;
    // the onset lands on the heard instant: at + PREROLL = heard (file position offset + PREROLL = onset)
    if ( !(near(c.at + SND.PREROLL * 1000, c.heard, 1) && c.heard === thunderAt(ev, "scn")) ) bad++;
    if ( ev.kind === "close" && c.heard !== ev.t ) bad++;
    if ( ev.kind !== "close" ) { const w = flashWord(ev, { x: 0, y: 0 }, { x0: -10, y0: -10, x1: 10, y1: 10 }, "scn"); if ( w.t !== c.heard ) word++; }
    if ( c.heard < ev.t ) order++;
  }
  ok(bad === 0, `deterministic, onset on the heard instant, close on its flash (${bad} bad)`);
  ok(word === 0, `mid / far thunder on the lettered word's instant (${word} off)`);
  ok(order === 0, "never before its flash");
  const lag = (k) => { const l = evs.filter((e) => e.kind === k).map((e) => SND.thunderCue(e, "scn").heard - e.t); return l.reduce((a, b) => a + b, 0) / l.length; };
  ok(lag("far") > lag("mid") && lag("mid") > lag("close"), "farther = later");
  ok(SND.thunderCue(evs[0], "scn", { on: false }) === null && SND.thunderCue(evs[0], "scn", { thunder: 0 }) === null, "off / volume 0: no thunder");
  const loud = evs.filter((e) => e.kind === "close").map((e) => SND.thunderCue(e, "scn").gain), soft = evs.filter((e) => e.kind === "far").map((e) => SND.thunderCue(e, "scn").gain);
  ok(Math.min(...loud) > Math.max(...soft) * 0.8, "a close crack louder than a far roll");
}

/* E */
{
  const S = SM.withChange(null, { on: true, rate: 30, near: 0.5 }, 1000), seed = 5;
  const all = SM.flashes(S, seed, 2000, 2000 + 900000, () => 1).map((e) => SND.thunderCue(e, "s"));
  const kept = SND.limitCues(all);
  let over = 0;
  for ( const c of kept ) { const live = kept.filter((k) => k.at <= c.at && (k.cut ?? k.end) > c.at); if ( live.length > SND.MAX_THUNDER ) over++; }
  ok(over === 0, "never more than MAX_THUNDER at once");
  ok(kept.length < all.length, `some dropped at rate 30 (${all.length - kept.length})`);
  const closeAll = all.filter((c) => c.kind === "close").length, closeKept = kept.filter((c) => c.kind === "close").length;
  const farAll = all.filter((c) => c.kind === "far").length, farKept = kept.filter((c) => c.kind === "far").length;
  ok(closeKept / closeAll > farKept / farAll, "close strikes outrank far rolls");
  // two seats tick at other moments: each keeps the cues of its window [now - 16 s, now + 3.5 s]; a cue's fate is the same
  const fate = new Map();
  let differ = 0;
  for ( const step of [250, 333] ) {
    for ( let now = 30000; now < 800000; now += step ) {
      const win = all.filter((c) => c.at >= now - 16000 - 4000 && c.at <= now + 3500);
      for ( const c of SND.limitCues(win) ) {
        if ( c.at < now - 4000 || c.at > now + 3500 ) continue;
        const f = `${c.key}|${c.cut ?? "-"}`;
        if ( !fate.has(c.key) ) fate.set(c.key, new Set());
        fate.get(c.key).add(step + ":" + (c.cut ?? "-"));
      }
    }
  }
  for ( const [, s] of fate ) { const v = new Set([...s].map((x) => x.split(":")[1])); if ( v.size > 1 ) differ++; }
  // (a cut decided by a later cue is known only once that cue is in the window: compare the KEEP decision, not the cut)
  const keptBy = (step) => { const out = new Set(); for ( let now = 30000; now < 800000; now += step ) { const win = all.filter((c) => c.at >= now - 20000 && c.at <= now + 3500); for ( const c of SND.limitCues(win) ) if ( c.at >= now - 4000 && c.at <= now + 3500 ) out.add(c.key); } return out; };
  const k1 = keptBy(250), k2 = keptBy(333), ref = new Set(kept.filter((c) => c.at > 30000 + 20000 && c.at < 790000).map((c) => c.key));
  let mism = 0; for ( const k of ref ) if ( !k1.has(k) || !k2.has(k) ) mism++;
  for ( const k of k1 ) if ( !k2.has(k) ) mism++;
  ok(mism === 0, `two seats ticking at other moments keep the same thunders (${mism} differ)`);
}

/* F */
{
  const root = ["moinens-soundpad", "tabletop-audio-soundpads"].map((id) => path.resolve("..", id)).find((d) => existsSync(d)) ?? path.resolve("..", "moinens-soundpad"), data = path.resolve("..", "..", "tabletop-audio");
  if ( !existsSync(root) ) console.log("(SoundPads not next to this module: files not checked)");
  else {
    let miss = 0, nofile = 0, checked = 0;
    for ( const s of SND.SOURCES ) {
      const f = path.join(root, "packs", "pads", `${s.pad}.json`);
      const pad = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null, l = pad?.layers?.find((x) => x.id === s.layer);
      if ( !l?.local ) { miss++; console.log(`  no layer ${s.pad}/${s.layer}`); continue; }
      if ( existsSync(data) ) { checked++; if ( !existsSync(path.resolve("..", "..", l.local)) ) { nofile++; console.log(`  no local file ${l.local}`); } }
    }
    ok(miss === 0, "every named pad layer exists");
    ok(nofile === 0, `local copies present (${checked} checked)`);
    const kinds = (id) => readFileSync(path.join(root, "packs", "pads", `${SND.BEDS.find((b) => b.id === id).pad}.json`), "utf8");
    ok(/"bg_3"[^}]*Light Rain/.test(kinds("rainL")) && /"bg_5"[^}]*Strong Rain/.test(kinds("rainH")), "beds point at the right layers");
  }
}

console.log(fails ? `${fails} of ${n} checks failed` : `${n} checks passed`);
process.exit(fails ? 1 : 0);
