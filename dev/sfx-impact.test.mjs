// IMPACTSW (owner, 2026-12-06: «potrzeba też osobnego włącznika impact frames dla zniszczeń bo teraz wchodzą razem z napisami»): the
// impact frames of map blasts have their own table switch (world sfxImpact, on by default), apart from the words.
//   PURE     sfx-blast alone(): the frames come alone exactly when the switch is on and the destruction words are off (lettering off,
//            destruction off / size 0); sfx-prefs: a table key, on by default, in tableOf
//   MOMENT   framesOfMoment: the blast of a moment gathered with no word is the one its main word would have carried (sfx.mjs flushMoment:
//            planCluster's main seed, the cluster's place and radius, the shared moment, the way); no frame for a moment that is no
//            explosion; an echo of a moment just framed gets none; the same on two seats with other clock offsets
//   WIRING   sfx.mjs: the switch off gives no frame and the word keeps its flash (blastLead), the destruction group's events are gathered
//            for the frames alone and never reach the words' planning, a firing's frame alone with the lettering off, the hooks stay on
//            for it, a frame with no word is not measured, the switch off stops the frames up; the setting is the table's (world, GM,
//            live, on by default); the Destruction tab and the table window hold it; texts in both languages
import { srcOf, section } from "./src-family.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as BL from "../scripts/sfx/sfx-blast.mjs";
import * as C from "../scripts/sfx/sfx-core.mjs";
import * as PF from "../scripts/sfx/sfx-prefs.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; if ( process.env.IMPACT_VERBOSE ) console.log("  ok", m); };
const failed = [];
const group = async (id, fn) => { try { await fn(); } catch ( err ) { failed.push(`${id}: ${String(err?.message ?? err).split(/\r?\n/)[0]}`); } };

/* ---------------------------------------------------------------- PURE */
await group("PURE", () => {
  for ( const impact of [true, false] ) for ( const mode of ["all", "big", "off"] ) for ( const step of [0, 1, 2, 3] ) {
    const want = impact && (mode === "off" || step === 0);
    ok(BL.alone({ impact, mode, step }) === want, `alone(impact ${impact}, mode ${mode}, step ${step}) = ${want}`);
  }
  ok(PF.TABLE.sfxImpact?.def === true && PF.TABLE.sfxImpact.bool === true && PF.TABLE_KEYS.includes("sfxImpact"), "a table key, on by default");
  ok(PF.clean("sfxImpact", false) === false && PF.clean("sfxImpact", undefined) === true && PF.clean("sfxImpact", "x") === true, "clean: only false is off");
  const t = PF.tableOf((k) => (k === "sfxImpact" ? false : PF.TABLE[k].def));
  ok(t.impact === false && PF.tableOf((k) => PF.TABLE[k].def).impact === true, "tableOf carries the switch");
  ok(PF.defaultsFor("pl").sfxImpact === true, "the window's Defaults: on");
  ok(PF.mayWrite("sfxImpact", false) === false && PF.mayWrite("sfxImpact", true) === true, "a GM's only");
});

/* ---------------------------------------------------------------- MOMENT */
/** the blast flushMoment gives the same moment with its words (planCluster's main word -> blastOfMoment), per cluster; an echo of a
    cluster just lettered skipped as planMoment does (its reach there is the word's height or the cluster's span: here the span) */
function wordPath(due, G, sceneId, toShared) {
  const out = [], recent = [];
  for ( const g of C.cluster(due, G) ) {
    if ( !g.main.det && C.isEcho(g, recent, G) ) continue;
    recent.push({ x: g.x, y: g.y, reach: g.span, t: g.t, prio: C.VOICES[g.main.voice]?.prio ?? 0, voice: g.main.voice });
    const specs = C.planCluster(g, { grid: G, sec: 3, seed: sceneId, big: false, known: null });
    const mw = specs.find((w) => w.role === "main"); if ( !mw ) continue;
    const b = BL.blastOfMoment({ id: mw.seed, voice: g.main.voice, ...(g.members.length === 1 ? { x: g.main.x, y: g.main.y } : { x: g.x, y: g.y }),
      r: g.members.length === 1 ? g.main.r : Math.max(g.main.r, g.span * 0.75), t: toShared(mw.t), way: mw.way ?? null }, G);
    if ( b ) out.push(b);
  }
  return out;
}
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
await group("MOMENT", () => {
  const G = 100, VOICES = ["boom", "blast", "crash", "debris", "crack", "thud", "rumble", "cavein", "scrape"];
  let compared = 0, framed = 0;
  for ( let k = 0; k < 400; k++ ) {
    const t0 = 10000 + k * 5000, m = 1 + Math.floor(rnd() * 4), due = [];
    for ( let i = 0; i < m; i++ ) due.push({ key: `d|k${k}e${i}|${t0}`, voice: VOICES[Math.floor(rnd() * VOICES.length)], x: 1000 + rnd() * 900, y: 800 + rnd() * 700,
      r: 30 + rnd() * 320, t: t0 + rnd() * 120, ...(rnd() < 0.3 ? { way: { ux: rnd() - 0.5, uy: rnd() - 0.5 } } : {}) });
    const sh = (t) => t + 1_800_000_000_000;
    const want = wordPath(due, G, "scn", sh), got = BL.framesOfMoment(due, { grid: G, sceneId: "scn", toShared: sh, now: t0 }).frames;
    ok(got.length === want.length, `moment ${k}: as many frames as blasts its words carry (${got.length} / ${want.length})`);
    got.forEach((f, i) => { ok(JSON.stringify(f.b) === JSON.stringify(want[i]), `moment ${k}: the frame's blast is its word's (id, place, radius, strength, moment, way)`); compared++; });
    framed += got.length;
    // (another seat: its own performance clock, the same shared moments -> the same blast)
    const off = 3141, due2 = due.map((e) => ({ ...e, t: e.t + off })), sh2 = (t) => t - off + 1_800_000_000_000;
    const got2 = BL.framesOfMoment(due2, { grid: G, sceneId: "scn", toShared: sh2, now: t0 + off }).frames;
    ok(JSON.stringify(got2.map((f) => f.b)) === JSON.stringify(got.map((f) => f.b)), `moment ${k}: the same blasts on a seat with another clock`);
  }
  ok(framed > 100 && compared === framed, `the sample frames enough moments (${framed})`);
  // a moment with no explosion: no frame
  const quiet = [{ key: "q1", voice: "crash", x: 0, y: 0, r: 200, t: 0 }, { key: "q2", voice: "debris", x: 50, y: 0, r: 60, t: 10 }];
  ok(BL.framesOfMoment(quiet, { grid: G, now: 0 }).frames.length === 0, "no explosion, no frame");
  // a dab of the brush (under MIN_SQ) is no explosion
  ok(BL.framesOfMoment([{ key: "dab", voice: "blast", x: 0, y: 0, r: 20, t: 0 }], { grid: G, now: 0 }).frames.length === 0, "a dab: no frame");
  // an echo: the crater after its fireball, framed once
  const a = BL.framesOfMoment([{ key: "e1", voice: "boom", x: 500, y: 500, r: 250, t: 1000 }], { grid: G, now: 1000 });
  const b = BL.framesOfMoment([{ key: "e2", voice: "boom", x: 520, y: 510, r: 200, t: 1600 }], { grid: G, now: 1600, recent: a.recent });
  ok(a.frames.length === 1 && b.frames.length === 0, "an echo of a moment just framed gets no second frame");
  const c = BL.framesOfMoment([{ key: "e3", voice: "boom", x: 520, y: 510, r: 200, t: 9000 }], { grid: G, now: 9000, recent: b.recent });
  ok(c.frames.length === 1, "long after, the same place frames again");
});

/* ---------------------------------------------------------------- WIRING */
await group("WIRING", () => {
  const file = (f) => fs.readFileSync(path.join(root, f), "utf8");
  const s = srcOf("scripts/sfx/sfx.mjs"), set = file("scripts/sfx/sfx-settings.mjs"), tabs = file("scripts/sfx/sfx-tabs.mjs"), ui = file("scripts/sfx/sfx-table-ui.mjs");
  const lead = section("scripts/sfx/sfx.mjs", "function blastLead(", "const seatOpt");
  ok(/if \( !b \|\| !impactOn\(\) \|\| !L\?\.impact\?\.play \|\| L\.impact\.mode\?\.\(\) === "off" \) return null;/.test(lead) && lead.indexOf("impactOn()") < lead.indexOf("w.noFlash = true"),
    "the switch off: no frame and the word is not told to leave its flash (decided before the lead marks it)");
  const add = section("scripts/sfx/sfx.mjs", "export function add(e) {", "function queue(e)");
  ok(/if \( mode\(\) === "off" \|\| stepFor\(SZ\.groupOfVoice\(e\.voice\)\) === 0 \) \{\s*\n\s*if \( !framesAlone\(\) \|\| SZ\.groupOfVoice\(e\.voice\) !== BL\.FRAME_GROUP \) return;\s*\n\s*e = \{ \.\.\.e, frameOnly: true \};/.test(add),
    "a group whose words are off letters nothing; only the destruction group's events are gathered, for the frames alone");
  ok(/if \( !e\.frameOnly && \(C\.VOICES/.test(add), "an event gathered for a frame alone takes no stage from the storm (as before: no word)");
  const fl = section("scripts/sfx/sfx.mjs", "function flush() {", "function flushMoment(");
  ok(/const words = mode\(\) === "off" \? \[\] : due\.filter\(\(e\) => !e\.frameOnly\), frames = framesAlone\(\) \? due\.filter\(\(e\) => e\.frameOnly\) : \[\];/.test(fl)
    && /for \( const m of T\.moments\(words\) \) flushMoment\(m\);\s*\n\s*for \( const m of T\.moments\(frames\) \) framesMoment\(m\);/.test(fl), "the words' planning never sees a frame's events; the frames get their own pass");
  ok(/T\.warmMoment\(T\.moments\(pending\.filter\(\(e\) => !e\.frameOnly\)/.test(s), "the idle warm-up of the words skips them too");
  ok(/if \( mode\(\) === "off" \) \{ pageFrameLater\(p\); return; \}/.test(s) && /\(\) => pageBlast\(p, mw\)\);\s*\n\s*else pageFrameLater\(p\);/.test(s), "a firing's frame alone: with the lettering off, or its main word's group off");
  const pf = section("scripts/sfx/sfx.mjs", "function pageFrameLater(", "/** the frames of a moment's");
  ok(/BL\.AHEAD_MS/.test(pf) && /framesAlone\(\)/.test(pf) && /engine\(\);/.test(pf), "asked AHEAD_MS before its moment, the engine loaded, under the switches");
  ok(/function framesAlone\(\) \{ return BL\.alone\(\{ impact: impactOn\(\), mode: mode\(\), step: stepFor\("destruction"\) \}\); \}/.test(s), "one rule for 'alone', the pure one");
  ok(/sfxBus\.entry = noDestr && \(mode\(\) === "off" \|\| stepFor\("tokens"\) === 0\) && !frames \? null : onEntry;/.test(s) && /sfxBus\.detonate = noDestr && !frames \? null : onDetonate;/.test(s), "the destruction hooks stay on for the frames alone");
  ok(/if \( \(mode\(\) === "off" \|\| stepFor\("destruction"\) === 0\) && !framesAlone\(\) \) return;/.test(s), "a damage area enters: words or frames");
  ok(/if \( \(mode\(\) === "off" && !framesAlone\(\)\) \|\| !canvas\?\.ready \|\| !rec \) return;\s*\n\s*planPage\(rec\);\s*\n\s*if \( mode\(\) === "off" \|\| stepFor\("destruction"\) === 0 \) return;/.test(s), "a firing: its page for the frame, its muzzle words only with the words");
  const arm = section("scripts/sfx/sfx.mjs", "function armBlast(", "function reBlast(");
  ok(/if \( w\.text \) \{ try \{ blowAt = L\.contactAt\(/.test(arm) && /if \( !Number\.isFinite\(blowAt\) \) blowAt = w\.t \+ BL\.CONTACT_MS;/.test(arm), "a frame with no word: the blow CONTACT_MS after its moment");
  ok(/function impactChanged\(\) \{\s*\n\s*if \( !impactOn\(\) \) \{ for \( const h of impacts \) \{ try \{ h\.stop\(\); \} catch \{\} \} impacts\.clear\(\); \}\s*\n\s*refresh\(\);/.test(s), "switched off: the frames up stop");
  ok(/game\.settings\.register\(MODULE_ID, "sfxImpact", \{ name: T\("impact"\), hint: T\("impactHint"\), scope: "world", config: false, restricted: true, type: Boolean, default: true,\s*\n\s*onChange: live\(\(\) => impactChanged\(\)\) \}\);/.test(set),
    "the table's: world, a GM's, on by default, live");
  ok(/if \( key\.endsWith\("\.sfxImpact"\) \) \{ impactChanged\(\); UI\.follow\(\); return; \}/.test(set), "a reset (deleted document) is followed");
  ok(/tab === "destruction" \?/.test(tabs) && /name: "impact", label: T\("Sfx\.impact"\)/.test(tabs) && /if \( c\.name === "impact" \) \{ setImpact\(c\.checked\); return; \}/.test(tabs) && /"sfxLetters", "sfxImpact"\]/.test(tabs),
    "the Destruction tab's panel holds the switch, writes at once, follows the world");
  ok(/\["impact", \["sfxImpact"\]\]/.test(ui) && /else if \( BOOL\(k\) \) input = /.test(ui), "the table window shows it (a player reads it)");
  ok(!/sfxImpact[^\n]*scope: "client"/.test(set), "no client setting");
  const lang = (l) => JSON.parse(fs.readFileSync(path.join(root, "lang", `${l}.json`), "utf8"));
  const en = lang("en"), pl = lang("pl");
  for ( const k of ["impact", "impactHint", "table.group.impact", "table.short.sfxImpact", "table.hint.sfxImpact"] ) {
    const a = en[`MOINENMAPS.Sfx.${k}`], b = pl[`MOINENMAPS.Sfx.${k}`];
    ok(typeof a === "string" && a.length > 1 && typeof b === "string" && b.length > 1 && a !== b, `texts in both languages: ${k}`);
  }
  ok(pl["MOINENMAPS.Sfx.impact"] === "Klatki uderzenia" && en["MOINENMAPS.Sfx.impact"] === "Impact frames", "the switch's name");
});

if ( failed.length ) { console.error(failed.join("\n")); console.error(`sfx-impact: ${failed.length} group(s) failed, ${n} checks passed`); process.exit(1); }
console.log(`sfx-impact: ${n} checks passed`);
