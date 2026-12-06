// OUTLINESCALE (1.9.42): node checks that a small or far invincible word is a scaled-down copy of its INV_LINE.ref picture in every
// line it draws (the owner, 2026-12-06: «obrys napisów kiedy są daleko również musi się zmniejszać. bo teraz są bardzo czarne»): the
// rim under it, the keyline, the inner hairline, the duplicate block's edge, the smear, an open face's rim. Before 1.9.42 their pixel
// floors (rim 2.5 px, keyline 1 px, hairline 0.75 px) held at any size, so a 10 px word was mostly ink. Measured on a recording 2D
// context: every stroke's width over S at a small S equals the same stroke's width over ref at ref (same calls, same order); words at or
// over ref and the legacy styles keep their pixel floors; L.measure's rim share follows the same rule.
// Called from check.mjs; standalone: node check-outline.mjs [<letters folder of another engine>] (an engine before 1.9.42 fails).
import { pathToFileURL } from "node:url";
import process from "node:process";

export async function run(ok, { bank, fontsApi, dir = null, verbose = !!process.env.LETR_VERBOSE }) {
  const at = (f) => (dir ? new URL(f, dir).href : new URL(`./${f}`, import.meta.url).href);
  const D = await import(at("design.mjs")), P = await import(at("paint.mjs")), Sh = await import(at("shape.mjs"));
  const { makePlan, INV_FACES = ["anton"] } = D, { paintPicture, rimPx } = P, { settleCenter } = Sh;
  const say = (...a) => { if ( verbose ) console.log("  outline:", ...a); };
  const REF = D.INV_LINE?.ref ?? 80;   // (an engine without INV_LINE: judged against the 80 px picture, where its floors bind)
  const plan = (t, o = {}) => { const p = makePlan(t, o, fontsApi, []); settleCenter(p, bank); return p; };
  /* a recording context: every stroke's width (in device px: the current transform's scale applied) and colour */
  const recorder = () => {
    const strokes = []; let tf = [1, 0, 0, 1, 0, 0], st = { ss: "#000", lw: 1 }; const stack = [];
    const mul = (m) => { const [a, b, c, d, e, f] = tf, [A, B, C, D2, E, F] = m; tf = [a * A + c * B, b * A + d * B, a * C + c * D2, b * C + d * D2, a * E + c * F + e, b * E + d * F + f]; };
    const noop = () => {};
    const ctx = new Proxy({
      get strokeStyle() { return st.ss; }, set strokeStyle(v) { st.ss = typeof v === "string" ? v : "grad"; },
      get lineWidth() { return st.lw; }, set lineWidth(v) { st.lw = v; },
      save() { stack.push({ tf: tf.slice(), st: { ...st } }); }, restore() { const v = stack.pop(); if ( v ) { tf = v.tf; st = v.st; } },
      translate(x, y) { mul([1, 0, 0, 1, x, y]); }, scale(x, y) { mul([x, 0, 0, y, 0, 0]); }, rotate(r) { const c = Math.cos(r), s = Math.sin(r); mul([c, s, -s, c, 0, 0]); },
      setTransform() { tf = [1, 0, 0, 1, 0, 0]; }, resetTransform() { tf = [1, 0, 0, 1, 0, 0]; },
      stroke() { strokes.push({ ss: st.ss, lw: st.lw * Math.sqrt(Math.abs(tf[0] * tf[3] - tf[1] * tf[2])) }); },
      createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }), createPattern: () => "pat",
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }), measureText: () => ({ width: 1 })
    }, { get: (o, k) => (k in o ? o[k] : typeof k === "string" && /^[a-z]/.test(k) && !["fillStyle", "globalAlpha", "globalCompositeOperation", "lineJoin", "lineCap", "miterLimit", "filter", "font", "textAlign", "textBaseline", "imageSmoothingEnabled", "shadowColor", "shadowBlur"].includes(k) ? noop : o[k]),
      set: (o, k, v) => { if ( k in o ) o[k] = v; else o[k] = v; return true; } });
    return { strokes, make: (w, h) => ({ width: w, height: h, getContext: () => ctx }) };
  };
  const draw = (p, pic, S) => { const r = recorder(); const out = paintPicture(p, bank, pic, S, r.make); return { strokes: r.strokes, S: out.S }; };
  const same = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  const words = [["KA-WRAAMM!", "impact"], ["BOOM!", "boom"], ["FWOOSH", "whoosh"], ["SKRAKK!", "crack"], ["KRA-THOOOM!!", "boom"], ["-7", "impact"], ["THWAP", "impact"]];
  const small = [6, 9, 12, 18, 28, 48, 72];

  /* 1. every line of a small invincible picture = the ref picture's line x S / ref (rims ink / paper / none, both faces, smooth / stepped,
        hold and entrance pictures, on the map and on the screen) */
  {
    const bad = []; let n = 0, lines = 0;
    for ( const face of INV_FACES ) for ( const [t, mood] of words ) for ( const rim of ["ink", "paper", "none"] ) for ( const motion of ["smooth", "stepped"] ) {
      const p = plan(t, { mood, seed: `ol-${t}`, space: rim === "none" ? "screen" : "world", look: { style: "invincible", face, motion, rim } });
      const pics = [p.timeline.hold.find((q) => !q.shards) ?? p.timeline.hold[0], ...p.timeline.ent.slice(0, 2)].filter((q) => q && !q.shards && !q.impact).map((q) => ({ ...q, fx: [] }));
      for ( const pic of pics ) {
        const R = draw(p, pic, REF);
        for ( const S of small ) {
          n++;
          const r = draw(p, pic, S);
          if ( r.strokes.length !== R.strokes.length ) { bad.push(`${face} ${t} ${rim} ${motion} S${S}: ${r.strokes.length} strokes vs ${R.strokes.length} at ref`); continue; }
          lines += r.strokes.length;
          const k = r.strokes.findIndex((s, i) => s.ss !== R.strokes[i].ss || !same(s.lw / r.S, R.strokes[i].lw / R.S));
          if ( k >= 0 ) bad.push(`${face} ${t} ${rim} ${motion} S${S}: stroke ${k} (${r.strokes[k].ss}) ${(r.strokes[k].lw / r.S).toFixed(4)} cap vs ${(R.strokes[k].lw / R.S).toFixed(4)} at ref`);
        }
      }
    }
    ok(!bad.length && n > 100, `outline: a small invincible word's every line is its ${REF} px picture's scaled down (${n} pictures, ${lines} lines)${bad.length ? ": " + bad.slice(0, 4).join("; ") : ""}`);
    say(`${n} pictures, ${lines} lines`);
  }
  /* 2. the rim's share (L.measure's rim, picture extents) is the ref share under ref; over ref the pixel caps still hold */
  {
    const bad = [];
    for ( const face of INV_FACES ) for ( const rim of ["ink", "paper"] ) {
      const H = plan("KA-BOOM!", { mood: "boom", seed: "ol-m", space: "world", look: { style: "invincible", face, rim } }).hand;
      const want = rimPx(H, REF).outer / REF;
      for ( const S of small ) if ( !same(rimPx(H, S).outer / S, want) ) bad.push(`${face} ${rim} S${S}: rim ${(rimPx(H, S).outer / S).toFixed(4)} vs ${want.toFixed(4)}`);
      const big = rimPx(H, 400), spec = rim === "ink" ? { v: big.ink, max: 16 } : { v: big.paper, max: 12 };
      if ( !same(spec.v, spec.max) ) bad.push(`${face} ${rim} S400: band ${spec.v} not capped at ${spec.max}`);
    }
    ok(!bad.length, `outline: the rim's share of the cap is the ${REF} px picture's under ${REF} px; caps hold for big words${bad.length ? ": " + bad.slice(0, 4).join("; ") : ""}`);
  }
  /* 3. the legacy styles keep their pixel floors (the frozen look), and words at ref and over draw their own floors-and-caps widths */
  {
    const p = plan("KRAKA-BOOM!", { mood: "boom", seed: "ol-legacy", style: "comic" });
    const pic = { ...p.timeline.hold[0], fx: [] }, a = draw(p, pic, 12), b = draw(p, pic, REF);
    const scaled = a.strokes.length === b.strokes.length && a.strokes.every((s, i) => same(s.lw / a.S, b.strokes[i].lw / b.S));
    ok(!scaled && a.strokes.some((s) => s.lw >= 1 - 1e-9), `outline: the legacy (comic) hand keeps its pixel floors at 12 px (not a scaled copy)`);
    const q = plan("KA-BOOM!", { mood: "boom", seed: "ol-big", space: "world", look: { style: "invincible", rim: "ink" } });
    const r = draw(q, { ...q.timeline.hold[0], fx: [] }, 120), key = r.strokes.filter((s) => s.ss === q.hand.ink).map((s) => s.lw);
    ok(key.some((w) => same(w, 2 * Math.max(1, q.hand.inkW * 0.6 * r.S))), `outline: at 120 px the keyline is its own width (2 x max(1 px, inkW x 0.6 x S): no scaling over ref)`);
  }
}

if ( import.meta.url === pathToFileURL(process.argv[1]).href ) {
  const fs = await import("node:fs"), path = await import("node:path");
  const dir = process.argv[2] ? pathToFileURL(path.resolve(process.argv[2]) + "/").href : new URL("./", import.meta.url).href;
  const { FontBank } = await import(new URL("fontbank.mjs", dir).href), { FONTS } = await import(new URL("design.mjs", dir).href);
  const bank = new FontBank();
  for ( const [id, f] of Object.entries(FONTS) ) { const b = fs.readFileSync(new URL(f.file, dir)); bank.add(id, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }
  const fontsApi = { adv: (f, c) => bank.adv(f, c) };
  let pass = 0, fail = 0;
  const ok = (c, m) => { if ( c ) pass++; else { fail++; console.log("FAIL", m); } if ( process.env.LETR_VERBOSE && c ) console.log("ok  ", m); };
  await run(ok, { bank, fontsApi, dir });
  console.log(`check-outline: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
