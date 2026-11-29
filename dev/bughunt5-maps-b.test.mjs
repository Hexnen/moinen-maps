// Bughunt round 5, part B (zones / water / weather / director / presets) follow-ups.   node dev/bughunt5-maps-b.test.mjs
//   A. token-effects panel (workspace/tokens.mjs writeScene): a change back to the value the scene shows is written - this page's
//      previous write, or another GM's, may still be on its way (the "same as stored" skip let that one win)
//   B. director cut to "last": the old event's lane, cue (+ its result label) and play handler do not come along; the scene is here
//   C. rain puts fire out: the put-out is not an undo step (each of the active GM's pages runs the rule)
//   (water: dev/water-merge.test.mjs; presets purge re-check: dev/presets-runtime.test.mjs)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => fs.readFileSync(path.join(root, p), "utf8");
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
let fails = 0, n = 0;
const ok = (c, msg) => { n++; if ( !c ) { fails++; console.log(`FAIL ${msg}`); } };
const J = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* A. tokens panel writeScene, run as it is in the file (cut out between its markers) */
{
  const t = src("scripts/workspace/tokens.mjs");
  const a = t.indexOf("let pendingPatch"), b = t.indexOf("/** Store one per-token override");
  ok(a > 0 && b > a, "A writeScene found");
  const body = t.slice(a, b);
  const N = "flags.moinen-maps.tk";
  const stored = { enter: "A" };
  const scene = { writes: [], update(u) { this.writes.push(u); return new Promise((r) => setTimeout(() => { for ( const [k, v] of Object.entries(u) ) stored[k.slice(N.length + 1)] = v; r(this); }, 300)); } };
  const make = new Function("scene", "game", "cfg", "N", "MODULE_ID", `${body}; return writeScene;`);
  const writeScene = make(() => scene, { user: { isGM: true } }, () => ({ ...stored }), N, "moinen-maps");
  writeScene({ enter: "B" });
  await sleep(100);                                     // B on its way (300 ms), the scene still shows A
  writeScene({ enter: "A" });                           // the GM clicks back to A
  await sleep(700);
  ok(scene.writes.length === 2 && stored.enter === "A", `A a change back while this page's write is on its way: written, the GM's last choice stays (${J(scene.writes)} -> ${stored.enter})`);
  // another GM's write on its way (this page knows nothing of it): a change to the shown value is still written
  scene.writes.length = 0;
  writeScene({ enter: "A", intensity: 2 });
  await sleep(100);
  ok(scene.writes.length === 1 && J(scene.writes[0]) === J({ [`${N}.enter`]: "A", [`${N}.intensity`]: 2 }), `A a value the scene already shows is written all the same (another GM's write may land before it) (${J(scene.writes)})`);
  // a slider's many events: the last value per key, one write
  scene.writes.length = 0;
  for ( const v of [1, 2, 3, 4] ) writeScene({ speed: v });
  await sleep(120);
  ok(scene.writes.length === 1 && scene.writes[0][`${N}.speed`] === 4, "A a burst of changes: one write with the last value");
  ok(!/cur\[k\] === v|cfg\(\)/.test(code(body)), "A no 'same as stored' comparison left in writeScene");
}

/* B. director cut to "last" */
{
  const d = code(src("scripts/director/director.mjs"));
  const cut = d.slice(d.indexOf("export function cutTo("), d.indexOf("let lastShotEvent"));
  ok(/lastEvents\.findLast\(\(x\) => !x\?\.scene \|\| x\.scene === here\)/.test(cut), "B the last event of THIS scene");
  ok(/const \{ lane, cue, after, play, \.\.\.rest \} = ev;\s*e = \{ \.\.\.rest, id: undefined, force: true, weight: 1, t: undefined, scene: here \};/.test(cut),
    "B the old event's lane, cue, cue label and play handler are dropped; forced, weight 1, a new id and time, this scene");
  // the same, run: the copy of the event the cut emits
  const ev = { kind: "move", x: 1, y: 2, scene: "S1", lane: "mv-t1", cue: "roll", after: { key: "x" }, play: { by: "path" }, ref: "d1", id: "e1", t: 5 };
  const { lane, cue, after, play, ...rest } = ev; void lane; void cue; void after; void play;
  const e = { ...rest, id: undefined, force: true, weight: 1, t: undefined, scene: "S1" };
  ok(!("lane" in e) && !("cue" in e) && !("after" in e) && !("play" in e) && e.ref === "d1" && e.force && e.scene === "S1", "B the cut's event: none of the source ties");
}

/* C. rain puts fire out */
{
  const w = code(src("scripts/weather/weather.mjs"));
  ok(/F\.remove\(ids, \{ at, undoable: false \}\)/.test(w), "C the weather's put-out passes its timeline out time and is not an undo step");
  const f = code(src("scripts/fire/fire.mjs"));
  ok(/export function remove\(ids, \{ undoable = true, at = null \} = \{\}\)/.test(f) && /if \( undoable \) \{ undoStack\.push/.test(f) && /remove: \(id, opts\) => remove\(id, opts\)/.test(f),
    "C fire.remove takes { undoable, at } through the API and pushes an undo step only when undoable");
}

console.log(`${n - fails}/${n} bughunt-5 maps B checks passed`);
process.exit(fails ? 1 : 0);
