// PAGE TAGS (cleanup MM-8 / MM-10, 2026-12-02): the scene writes that still went out without this page's tag (cinematic record,
// orbit sky flag, a firing settled, the districts' save) carry it; clearing the firings' fires stays untagged on purpose (the fire
// layer's save gate would take a tagged write for its own echo and keep the fires burning on the writing page); a token's floor flag
// left behind on a move is cleared by the PAGE that moved it (its preUpdateToken tags the move), not by every page of that user.
//   node dev/page-tag.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import { PAGE, KEY, tagged, fromHere } from "../scripts/own-write.mjs";

let n = 0;
const ok = (name, fn) => { try { fn(); n++; } catch ( e ) { console.error(`FAIL ${name}: ${e.message}`); process.exitCode = 1; } };
const src = (f) => fs.readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
/** every `<x>scene.update(` call in the file: its argument text up to the matching ")" */
function calls(s, re = /\bscene\.update\(/g) {
  const out = [];
  for ( const m of s.matchAll(re) ) {
    let d = 0, i = m.index + m[0].length - 1;
    for ( ; i < s.length; i++ ) { if ( s[i] === "(" ) d++; else if ( s[i] === ")" && --d === 0 ) break; }
    out.push(s.slice(m.index, i + 1));
  }
  return out;
}

ok("MM-8 cinematic: every write of the show record is tagged", () => {
  const c = calls(code(src("destruction/cinematic.mjs")));
  assert.equal(c.length, 5, `five writes (got ${c.length})`);
  for ( const x of c ) assert.match(x, /tagged\(/, x);
  assert.ok(c.some((x) => /tagged\(\{ \[SKIP_OPT\]: true \}\)/.test(x)), "the Reveal-now write keeps its skip option inside the tag");
});
ok("MM-8 orbit: the sky flag write is tagged", () => {
  const c = calls(code(src("zones/orbit.mjs"))).filter((x) => x.includes(".orbit`"));
  assert.equal(c.length, 1); assert.match(c[0], /tagged\(\)\)$/);
});
ok("MM-8 presets: settle tagged, clearFires NOT tagged", () => {
  const s = code(src("presets/write.mjs"));
  const settle = s.slice(s.indexOf("export async function settle"), s.indexOf("export async function clearFires"));
  const clear = s.slice(s.indexOf("export async function clearFires"), s.indexOf("/** Tests"));
  assert.match(calls(settle)[0], /tagged\(\)/);
  assert.equal(calls(clear).length, 1); assert.doesNotMatch(calls(clear)[0], /tagged/);
});
ok("MM-8 districts: the save is tagged", () => {
  const c = calls(code(src("districts.mjs")));
  assert.equal(c.length, 1); assert.match(c[0], /tagged\(\)/);
});

/* MM-10: the two hooks, cut out of zones.mjs and run against fake pages of ONE user */
const z = src("zones/zones.mjs");
const preSrc = z.match(/Hooks\.on\("preUpdateToken", (\(doc, changed, options\) => \{[\s\S]*?\n {2}\})\);/)?.[1];
const updSrc = z.match(/Hooks\.on\("updateToken", (\(doc, changed, o, userId\) => \{\n {4}const mine[\s\S]*?\n {2}\})\);/)?.[1];
ok("MM-10 hooks found", () => { assert.ok(preSrc, "preUpdateToken tag hook"); assert.ok(updSrc, "updateToken floor hook"); });
if ( preSrc && updSrc ) {
  const MODULE_ID = "moinen-maps";
  const mk = (page) => {
    const unset = [];
    const tag = (o = {}) => ({ ...o, [KEY]: page });
    const pre = new Function("MODULE_ID", "PAGE_KEY", "tagged", `return ${preSrc}`)(MODULE_ID, KEY, tag);
    const upd = new Function("MODULE_ID", "PAGE_KEY", "fromHere", "game", "Z", "floorOf", `return ${updSrc}`)(
      MODULE_ID, KEY, (o) => o?.[KEY] === page, { user: { id: "gm1" } }, {}, () => null);
    return { page, unset, pre, upd };
  };
  const doc = (u) => ({ object: {}, getFlag: (m, k) => (k === "floor" ? 2 : null), unsetFlag: () => u.push(1) });
  ok("MM-10 a move from page A: A clears the floor, A's sibling B (same user) does not", () => {
    const A = mk("pageA"), B = mk("pageB");
    const options = {}, changed = { x: 100 };
    A.pre(doc(A.unset), changed, options);
    assert.equal(options[KEY], "pageA", "the pre-hook tagged the move with the moving page");
    A.upd(doc(A.unset), changed, options, "gm1"); B.upd(doc(B.unset), changed, options, "gm1");
    assert.deepEqual([A.unset.length, B.unset.length], [1, 0]);
  });
  ok("MM-10 another user's move: nobody of this user clears", () => {
    const A = mk("pageA");
    A.upd(doc(A.unset), { y: 5 }, { [KEY]: "pageX" }, "player2");
    A.upd(doc(A.unset), { y: 5 }, {}, "player2");
    assert.equal(A.unset.length, 0);
  });
  ok("MM-10 an untagged move (sent without hooks): the old rule, by user", () => {
    const A = mk("pageA"), B = mk("pageB");
    A.upd(doc(A.unset), { x: 1 }, {}, "gm1"); B.upd(doc(B.unset), { x: 1 }, {}, "gm1");
    assert.deepEqual([A.unset.length, B.unset.length], [1, 1]);
  });
  ok("MM-10 no tag on a move without a floor, nor on a change that is no move", () => {
    const A = mk("pageA");
    const o1 = {}; A.pre({ getFlag: () => null }, { x: 1 }, o1); assert.ok(!(KEY in o1));
    const o2 = {}; A.pre(doc([]), { name: "n" }, o2); assert.ok(!(KEY in o2));
    const o3 = { [KEY]: "already" }; A.pre(doc([]), { x: 1 }, o3); assert.equal(o3[KEY], "already", "a tag set by the writer stays");
  });
}
ok("own-write tag is the page's", () => { assert.equal(tagged()[KEY], PAGE); assert.ok(fromHere(tagged())); });

console.log(process.exitCode ? "page-tag: FAILED" : `page-tag: ok (${n} checks: MM-8 scene writes tagged, clearFires untagged; MM-10 floor cleared by the moving page)`);
