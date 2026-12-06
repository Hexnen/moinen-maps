// SIZE025 (owner, 2026-12-06: «a te suwaki dla ognia i zniszczeń te w menu zniszczeń», after LETR 1.9.41 gave the lettering's Size 0.25
// and 0.5): the map's group size sliders reach 0.25 and 0.5 x today's size, beside 0.7, 1 and 1.4 (sfx-size SIZE_CODES).
//   CODES    the stored value is a size code; every value a world could hold before keeps its meaning (layout step and draw factor) -
//            checked against the base tree's sfx-size.mjs (git 7ab3fb6, before SIZE025) value by value: no migration is needed
//   SLIDER   slider positions <-> codes per group (Tokens keeps 0.7 / 1 / 1.4: plus-ultra's reactions have three sizes), the writes
//   DRAW     a small code is laid out as today's size and drawn that share of it (sfx-table drawSmall): exact share, no floor (0.25 is
//            half of 0.5 also under the legibility floor), its box inside the layout's clean box, on the same side of its subject
//   ORDER    on many seats (random views, panels, sizes, the subject anywhere) the drawn sizes keep 0.25 < 0.5 < step 1 < step 2 < step 3
//            (the seat layout of sfx-seat at its whole steps, then the draw factor)
//   STREAM   a gun's stream at a small code: that share of today's syllable, exact (fit "world": no floor)
//   WIRING   every place that draws a map word applies the draw factor (sources: seatCall, playScreen, streams, a fire's lines), the UI
//            shows positions and percent, texts in both languages
import { readSrc } from "./src-family.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as SZ from "../scripts/sfx/sfx-size.mjs";
import * as PF from "../scripts/sfx/sfx-prefs.mjs";
import * as RX from "../scripts/sfx/sfx-react.mjs";
import * as SEAT from "../scripts/sfx/sfx-seat.mjs";
import * as T from "../scripts/sfx/sfx-table.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; if ( process.env.SIZE025_VERBOSE ) console.log("  ok", m); };
const failed = [];
const group = async (id, fn) => { try { await fn(); } catch ( err ) { failed.push(`${id}: ${String(err?.message ?? err).split(/\r?\n/)[0]}`); } };
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e * Math.max(1, Math.abs(a), Math.abs(b));
let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

/* ---------------------------------------------------------------- CODES */
await group("CODES", async () => {
  // (the base tree's sfx-size.mjs: what every stored value meant before; it imports nothing, so a copy in a temp folder runs as it is)
  let base = null;
  try {
    const txt = execFileSync("git", ["show", "7ab3fb6:scripts/sfx/sfx-size.mjs"], { cwd: root, encoding: "utf8" });
    if ( !/SIZE_CODES/.test(txt) ) { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "size025-")), "sfx-size.mjs"); fs.writeFileSync(f, txt); base = await import(pathToFileURL(f).href); }
  } catch { base = null; }
  const OLD = [undefined, null, "", "x", 0, 1, 2, 3, "0", "1", "2", "3", 7, -1, 1.4, 2.6, true, false];
  for ( const g of SZ.SIZE_GROUPS ) for ( const on of [true, false, undefined] ) for ( const v of OLD ) {
    const step = base ? base.stepWith(on, v) : SZ.stepOf(on === false ? 0 : v);
    ok(SZ.stepWith(on, v, g) === step && SZ.drawWith(on, v, g) === 1, `${g} ${on} ${String(v)}: step ${step}, drawn at full share (as before)`);
    if ( base ) { const a = base.shownPair(on, v), b = SZ.shownPair(on, v, g); ok(a.on === b.on && a.size === b.size, `${g} ${on} ${String(v)}: shown the same`); }
  }
  ok(!!base || process.env.SIZE025_NOBASE, "the base tree's sfx-size.mjs was read (git 7ab3fb6, the last tree without SIZE025)");
  // (the new codes)
  for ( const g of ["destruction", "fire", "weather"] ) {
    for ( const c of [0.25, 0.5] ) ok(SZ.codeOf(c, g) === c && SZ.stepWith(true, c, g) === SZ.SIZE_DEFAULT && SZ.drawWith(true, c, g) === c && SZ.stepWith(false, c, g) === 0, `${g} ${c}: laid out as today's, drawn x${c}`);
    ok(SZ.codeOf(0.3, g) === 0.25 && SZ.codeOf(0.4, g) === 0.5 && SZ.codeOf(0.75, g) === 1 && SZ.codeOf(0.01, g) === 0.25, `${g}: odd values snap to the nearest code, a positive one never to none`);
    ok(PF.clean(SZ.SIZE_SETTING[g], 0.25) === 0.25 && PF.clean(SZ.SIZE_SETTING[g], 0.5) === 0.5 && PF.clean(SZ.SIZE_SETTING[g], 2) === 2, `${g}: the table keeps 0.25 / 0.5`);
  }
  ok(SZ.codeOf(0.25, "tokens") === 1 && SZ.codeOf(0.5, "tokens") === 1 && PF.clean(SZ.SIZE_SETTING.tokens, 0.5) === 1, "tokens: no small codes (0.5 reads as 70 %)");
  ok(SZ.SIZE_CODES.every((c, i, a) => !i || a[i - 1] < c) && SZ.SIZE_CODES.map(SZ.shareOf).every((k, i, a) => !i || a[i - 1] < k), "codes and their shares rise together");
  ok(SZ.shareOf(0.25) === 0.25 && SZ.shareOf(0.5) === 0.5 && SZ.shareOf(1) === SZ.STEP_K[1] && SZ.shareOf(2) === 1 && SZ.shareOf(3) === SZ.STEP_K[3], "shares 25 / 50 / 70 / 100 / 140 %");
  const t = PF.tableOf((k) => (k === SZ.SIZE_SETTING.fire ? 0.25 : k === SZ.SIZE_SETTING.weather ? 0.5 : PF.TABLE[k]?.def));
  ok(t.steps.fire === 2 && t.draw.fire === 0.25 && t.steps.weather === 2 && t.draw.weather === 0.5 && t.draw.destruction === 1 && t.steps.destruction === 2, "tableOf: steps + draw factors");
});

/* ---------------------------------------------------------------- SLIDER */
await group("SLIDER", async () => {
  for ( const g of SZ.SIZE_GROUPS ) {
    const l = SZ.choicesOf(g);
    l.forEach((c, i) => ok(SZ.posOf(g, c) === i + 1 && SZ.codeAt(g, i + 1) === c, `${g}: position ${i + 1} = ${c}`));
    ok(SZ.posOf(g, 0) === l.indexOf(2) + 1 && SZ.codeAt(g, 99) === l.at(-1) && SZ.codeAt(g, -3) === l[0], `${g}: out of range clamps, none shows today's`);
  }
  ok(SZ.choicesOf("fire").join() === "0.25,0.5,1,2,3" && SZ.choicesOf("destruction").join() === "0.25,0.5,1,2,3" && SZ.choicesOf("weather").join() === "0.25,0.5,1,2,3" && SZ.choicesOf("tokens").join() === "1,2,3", "the sliders");
  ok(JSON.stringify(SZ.pairWrites({ on: true, size: 2 }, { size: 0.5 }, "fire")) === '{"size":0.5}' && JSON.stringify(SZ.pairWrites({ on: true, size: 0.5 }, { size: 0.5 }, "fire")) === "{}", "a write of 0.5 once, then nothing");
  ok(JSON.stringify(SZ.pairWrites({ on: true, size: 0 }, { on: true }, "fire")) === '{"size":2}', "a stored 0 becomes today's size on the first write (as before)");
  ok(JSON.stringify(SZ.pairWrites({ on: true, size: 2 }, { size: 0.25 }, "tokens")) === '{"size":1}', "tokens: a small code writes 70 %");
  // (the reactions bridge: a map pair at 1..3 maps as before)
  for ( const [s, name] of [[1, "small"], [2, "normal"], [3, "large"]] ) ok(RX.toReact({ on: true, size: s }, { on: true, size: "normal" }).size === (name === "normal" ? undefined : name), `reactions: ${s} = ${name}`);
});

/* ---------------------------------------------------------------- DRAW */
await group("DRAW", async () => {
  for ( let i = 0; i < 400; i++ ) {
    const w = 80 + rnd() * 600, h = w * (0.2 + rnd() * 0.3), x0 = rnd() * 2000, y0 = rnd() * 1500, box = { x0, y0, x1: x0 + w, y1: y0 + h };
    const sw = 50 + rnd() * 400, sx = x0 + (rnd() * 2.4 - 0.7) * w, sy = y0 + (rnd() * 3 - 1) * h, sub = rnd() < 0.2 ? null : { x0: sx, y0: sy, x1: sx + sw, y1: sy + sw };
    const at = { x: (x0 + x1(box)) / 2 + (rnd() - 0.5) * w * 0.1, y: (y0 + box.y1) / 2 + (rnd() - 0.5) * h * 0.1 };
    const size0 = 20 + rnd() * 100;
    const r = {};
    for ( const k of [1, 0.5, 0.25] ) { const oo = { size: size0, at: { ...at } }; r[k] = { oo, s: T.drawSmall(oo, box, k, sub) }; }
    ok(r[1].oo.size === size0 && r[1].s.box === box && r[1].oo.at.x === at.x, "a full share leaves the word alone");
    for ( const k of [0.5, 0.25] ) {
      const { oo, s } = r[k];
      ok(near(oo.size, size0 * k) && s.k === k, `x${k}: exact share, no floor`);
      ok(s.box.x0 >= box.x0 - 1e-6 && s.box.x1 <= box.x1 + 1e-6 && s.box.y0 >= box.y0 - 1e-6 && s.box.y1 <= box.y1 + 1e-6, `x${k}: inside the clean box`);
      ok(near(s.box.x1 - s.box.x0, w * k, 1e-6) && near(s.box.y1 - s.box.y0, h * k, 1e-6), `x${k}: box scaled`);
      // (the place moves with the box: the anchor keeps its share of the box)
      ok(near((oo.at.x - s.box.x0) / (s.box.x1 - s.box.x0), (at.x - box.x0) / w, 1e-6) && near((oo.at.y - s.box.y0) / (s.box.y1 - s.box.y0), (at.y - box.y0) / h, 1e-6), `x${k}: the anchor moves with the box`);
      if ( sub ) { const a = SEAT.sideOfBox(box, sub), b = SEAT.sideOfBox(s.box, sub); ok(!a || (b && a.x === b.x && a.y === b.y), `x${k}: same side of its subject`); }
    }
    ok(near(r[0.25].oo.size * 2, r[0.5].oo.size), "0.25 is half of 0.5");
  }
  // (a rider keeps its way; a word without a size takes the share as its scale)
  const oo = { size: 50, at: { x: 1, y: 2 }, path: { points: [{ x: 1, y: 2 }, { x: 9, y: 9 }] } }, s = T.drawSmall(oo, { x0: 0, y0: 0, x1: 10, y1: 4 }, 0.5, null);
  ok(oo.size === 25 && oo.at.x === 1 && oo.at.y === 2 && s.box.x1 - s.box.x0 === 5, "a rider: smaller, on its way");
  const o2 = { at: { x: 0, y: 0 } }; T.drawSmall(o2, null, 0.25, null); ok(o2.scale === 0.25, "no size: scale");
});
function x1(b) { return b.x1; }

/* ---------------------------------------------------------------- ORDER */
await group("ORDER", async () => {
  const FLOOR = 23;
  let cramped = 0, under = 0;
  for ( let i = 0; i < 300; i++ ) {
    const W = 1000 + rnd() * 900, H = 600 + rnd() * 500, view = { x0: 0, y0: 0, x1: W, y1: H };
    const px2 = 25 + rnd() * 220, asp = 2.5 + rnd() * 4;
    const sx = rnd() * W, sy = rnd() * H, sr = 30 + rnd() * 120, sub = { x0: sx - sr, y0: sy - sr, x1: sx + sr, y1: sy + sr };
    const cx = sx, cy = sy - sr - px2 * 0.9, B = { x0: cx - px2 * asp / 2, y0: cy - px2 * 0.6, x1: cx + px2 * asp / 2, y1: cy + px2 * 0.6 };
    const panels = []; for ( let p = 0, np = Math.floor(rnd() * 5); p < np; p++ ) { const x = rnd() * W, y = rnd() * H; panels.push({ x0: x, y0: y, x1: x + 60 + rnd() * 400, y1: y + 40 + rnd() * 300 }); }
    const capOf = (step) => {
      const c = T.capLadder(px2, step, FLOOR);
      const it = { key: "m", prio: 0, main: true, box: B, u: px2, sub, sizes: c.sizes, min: c.min, full: c.full, small: c.small, probe: c.probe, floor: c.floor, nom: c.nom, step: c.step, box2: B, u2: px2, life: [0, 1] };
      const f = SEAT.seatLayout([it], { view, panels, pins: [], tokens: [], zoom: 1 }).get("m");
      return f && f.rule !== "off" ? f.cap : null;
    };
    const c1 = capOf(1), c2 = capOf(2), c3 = capOf(3);
    if ( !(c1 > 0 && c2 > 0 && c3 > 0) ) continue;
    const drawn = (code) => { const st = SZ.stepWith(true, code, "fire"), c = st === 1 ? c1 : st === 2 ? c2 : c3, oo = { size: c }; T.drawSmall(oo, null, SZ.drawWith(true, code, "fire"), null); return oo.size; };
    const d = SZ.choicesOf("fire").map(drawn);
    if ( c2 < px2 - 1e-6 ) cramped++;
    if ( d[0] < FLOOR ) under++;
    ok(d.every((v, j) => !j || v > d[j - 1] - 1e-9), `seat ${i}: 0.25 < 0.5 < 70 % < 100 % < 140 % as drawn (${d.map((v) => v.toFixed(1)).join(" ")})`);
    ok(d[0] < d[1] && d[1] < d[2], `seat ${i}: the new sizes are below step 1, apart (${d.slice(0, 3).map((v) => v.toFixed(1)).join(" ")})`);
    ok(near(d[0], c2 * 0.25) && near(d[1], c2 * 0.5), `seat ${i}: exactly their share of what step 2 draws here`);
  }
  ok(cramped > 10 && under > 10, `the sample has cramped seats (${cramped}) and quarter words under the legibility floor (${under})`);
});

/* ---------------------------------------------------------------- STREAM */
await group("STREAM", async () => {
  ok(JSON.stringify(SZ.streamSmall(40, 0.5)) === '{"size":20,"fit":"world"}' && JSON.stringify(SZ.streamSmall(40, 0.25)) === '{"size":10,"fit":"world"}', "a stream: the share of today's syllable, exact");
  ok(JSON.stringify(SZ.streamSmall(40, 1)) === "{}" && JSON.stringify(SZ.streamSmall(0, 0.5)) === "{}", "nothing at a full share or without today's size");
});

/* ---------------------------------------------------------------- WIRING */
await group("WIRING", async () => {
  const sfx = readSrc("sfx/sfx.mjs"), fire = readSrc("sfx/sfx-fire.mjs"), set = readSrc("sfx/sfx-settings.mjs"), tabs = readSrc("sfx/sfx-tabs.mjs"), ui = readSrc("sfx/sfx-table-ui.mjs"), css = fs.readFileSync(path.join(root, "styles", "maps.css"), "utf8");
  ok(/export const drawFor = \(g\) => SZ\.drawWith\(get\(SZ\.ON_SETTING\[g\], true\), get\(SZ\.SIZE_SETTING\[g\], SZ\.SIZE_DEFAULT\), g\);/.test(set) && /SZ\.stepWith\(get\(SZ\.ON_SETTING\[g\], true\), get\(SZ\.SIZE_SETTING\[g\], SZ\.SIZE_DEFAULT\), g\)/.test(set), "stepFor / drawFor read the group's code");
  ok(/const s = T\.drawSmall\(oo, f\.box, drawFor\(grpOf\(w\)\), w\.subject \?\? null\), cap = f\.cap \* s\.k;/.test(sfx) && /DIR\.knockFit\(s\.box, cap,/.test(sfx) && /box: s\.box, table: \{ size: o\.size, at \} \};/.test(sfx), "seatCall draws the share (box, knock, log)");
  ok(/s1 = T\.drawSmall\(o1, w\.box, drawFor\(grpOf\(w\)\)/.test(sfx), "a word without a seat layout too");
  ok(/const s = T\.drawSmall\(oo, f\.box, drawFor\(grp\), null\);/.test(sfx) && /screenUp\.push\(\{ box: s\.box, life \}\)/.test(sfx), "playScreen draws the share");
  ok(/const st = stepFor\(grp\), kd = drawFor\(grp\);/.test(sfx) && /SZ\.streamSmall\(/.test(sfx), "streams draw the share");
  ok(/const kd = drawFor\("fire"\), k0 = burnSize\(p, w\.live\) \* sc, ks = seatK\(k0\) \* ts \* kd, k = ks;/.test(fire) && /BURN\.floorScale\(k \/ kd,/.test(fire) && /f = o\?\.f \?\? kd/.test(fire), "a fire's lines draw the share, their rungs' floor stays today's");
  ok(/setGroup\(g, \{ size: codeAt\(g, c\.value\) \}\)/.test(tabs) && /max="\$\{choicesOf\(g\)\.length\}"/.test(tabs) && /value="\$\{posOf\(g, code\)\}"/.test(tabs) && /<output for=/.test(tabs), "the tab's slider: positions, percent beside it");
  ok(/max="\$\{sizeChoices\(SIZE_OF\[k\]\)\.length\}" step="1" value="\$\{posOf\(SIZE_OF\[k\], v\[k\]\)\}"/.test(ui) && /PF\.clean\(k, SIZE_OF\[k\] \? codeAt\(SIZE_OF\[k\], fd\[k\]\) : fd\[k\]\)/.test(ui), "the table window's slider: positions in, codes out");
  ok(/\.mm-sfx-tab \.mm-sfx-slide/.test(css), "the tab slider has its style");
  const lang = (l) => JSON.parse(fs.readFileSync(path.join(root, "lang", `${l}.json`), "utf8"));
  for ( const l of ["en", "pl"] ) {
    const J = lang(l), pct = J["MOINENMAPS.Sfx.size.pct"];
    ok(typeof pct === "string" && pct.includes("{n}") && pct.includes("%"), `${l}: percent label`);
    for ( const g of ["destruction", "fire", "weather"] ) ok(/25 ?%/.test(J[`MOINENMAPS.Sfx.size.${g}Hint`]) && /50 ?%/.test(J[`MOINENMAPS.Sfx.size.${g}Hint`]), `${l} ${g}: hint names 25 % and 50 %`);
    ok(!/25 ?%/.test(J["MOINENMAPS.Sfx.size.tokensHint"]), `${l} tokens: hint without the small sizes`);
  }
});

if ( failed.length ) { console.error(failed.join("\n")); console.error(`sfx-size025: ${failed.length} group(s) failed, ${n} checks passed`); process.exit(1); }
console.log(`sfx-size025: ${n} checks passed`);
