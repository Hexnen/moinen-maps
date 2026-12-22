// LETR IMPACT3 (1.9.20): the figures take part in the impact frames (their own art inverted / posterised / inked / in its own colours,
// a lit rim on their true outline, flares, knock-back echoes, the frame's shake and the held palette jumps). Checks: the ladders as
// designed (every rung escalates, every drawing inside the guard, the hit-stop on the figures), the safety limits of every new effect at
// every step (gentle and reduced seats get rims only, the figures' area cap, no saturated red from any art, no change of the scene),
// seat equality (plans with the figures' part are one pure function of the call; a hidden token never takes part), the table settings
// full / local / off, and the cost (a picture's art is worked out once, a bounded number of draw calls per drawing).
// Run from check-impact.mjs (`run`), or alone: node scripts/letters/impact/check-figures.mjs -> "impact figures: N checks, F failed".
import { isAnime } from "./anime.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { planImpact, safety, isFlash, peakOf, FRAMES, KINDS, KIND_IDS, LIMITS, TONES, FIG, FIG_BRIGHT, FIG_HELD, FIG_TWIN, isRed, TICK, INK } from "./plan.mjs";
import { paintFrame, paintFigLayers, figTreat, popOf, cutScale, cutOffset, frameEnv, starOf, nearR, morphAmt, morphStats, panelPoly, heldPixels, relY, invPixels, postPixels, origPixels, redSafePixels, rimColor, ENLARGED, unpinkRgb, artJobs, warmBase, FLASH_STAR } from "./draw.mjs";

const P0 = { enabled: true, motion: "full", flashes: true, photosafe: true, impact: "full" };
const MAGS = [0.2, 0.45, 0.7, 1.1, 1.5, 1.9];   // one per step

export async function run(ok) {
  /* 1. the tables */
  ok(FRAMES.fig && FRAMES.fig.back === null && !FRAMES.fig.full && FRAMES.cracks && FRAMES.cracks.back === null && !FRAMES.cracks.full, "figures: fig and cracks leave the scene alone (no flash class)");
  for ( const id of KIND_IDS ) {
    const K = KINDS[id];
    K.steps.forEach((st, i) => {
      for ( const s of st ) if ( s.fig !== undefined ) ok(Object.hasOwn(FIG, s.fig), `figures: ${id} step ${i} names an unknown figure treatment ${s.fig}`);
      /* designed inside the guard: a lone impact is never thinned (at most fullPerImpact flash drawings) */
      const fl = st.filter((s, k) => isFlash({ ...FRAMES[s.type], type: s.type }) && !(FRAMES[s.type].carries && FRAMES[st[k - 1]?.type]?.full)).length;   // ANIME: a white drawing after a full-view one goes on in its light (check-impact `opens`)
      ok(fl <= LIMITS.fullPerImpact, `figures: ${id} step ${i} lists ${fl} flash drawings (the guard would thin it)`);
    });
    if ( id === "word" ) continue;
    /* every rung lets the figures take part; from step 3 the hit-stop holds on the figures, their palette jumps (at least one negative /
       posterised drawing after the blow), the figure stands in its own colours on the scene's negative */
    K.steps.forEach((st, i) => ok(st.some((s) => s.fig), `figures: ${id} step ${i} leaves the figures out`));
    /* ANIME (1.9.43, the owner 2026-12-21 on these palette frames: ugly; «chodziło mi takie jak z anime», approved on a film): the critical
       and the strong knock-down are the hand-drawn cut: there the figures take part as silhouettes in every full-view drawing, the
       hit-stop holds on those drawings and the negative shows the figures cut out of it. The other kinds keep the rule below */
    const drawn = (st) => isAnime({ frames: st });
    for ( const i of [3, 4, 5] ) {
      const st = K.steps[i], pk = peakOf({ frames: st });
      if ( drawn(st) ) {
        /* 1.9.44: a shot has no slash to hold on (its light holds, three drawings), a blade holds on its line, stress in its waves; 1.9.45: a blast on its ball of light */
        ok(st.filter((s) => FRAMES[s.type].full).every((s) => s.stop && s.fig) && st.filter((s) => ["hold", "cut", "mind", "flare", "core", "blaze"].includes(s.type)).reduce((a, s) => a + s.ticks, 0) >= 2, `figures: ${id} step ${i}: the drawings do not hold on the figures`);
        const ng = st.findIndex((s) => s.type === "nega"); ok(ng < 0 ? !["crit", "ko"].includes(id) : ng > st.findIndex((s) => ["hold", "cut", "flare"].includes(s.type)), `figures: ${id} step ${i}: no negative after the still`);
        ok(["recoil", "ripple"].includes(st.at(-1).type) && st[0].type === "wind", `figures: ${id} step ${i}: no tension before or recoil after`);
        if ( ["hit", "heavy", "crit", "ko"].includes(id) ) ok(st.slice(pk.index + 1).some((s) => s.fig === "i" || s.fig === "p"), `figures: ${id} step ${i}: the twins have no palette jump after the blow`);
        continue;
      }
      ok(st.some((s) => s.type === "fig" && s.stop) || id === "slash" && i === 3 && st.some((s) => s.stop && s.fig), `figures: ${id} step ${i}: the hit-stop does not hold on the figures`);
      ok(st.slice(pk.index + 1).some((s) => s.fig === "i" || s.fig === "p"), `figures: ${id} step ${i}: no palette jump after the blow`);
      ok(st.some((s) => (s.type === "slam" || s.type === "tear" || s.type === "window") && s.fig === "o"), `figures: ${id} step ${i}: the figures do not stand in their own colours on the negative`);
    }
    if ( !drawn(K.steps[4]) ) for ( const i of [4, 5] ) ok(K.steps[i].some((s) => s.kick === -1) && K.steps[i].filter((s) => s.punch > 0).length >= 2, `figures: ${id} step ${i}: the frame does not shake (punch then kick back)`);
    /* the figures' part builds: palette drawings (i, p, k) never fewer at a stronger step */
    const jumps = K.steps.map((st) => st.filter((s) => FIG_BRIGHT.has(s.fig)).length);
    ok(jumps.every((v, i) => i === 0 || v >= jumps[i - 1]), `figures: ${id}: the figures' palette jumps do not build with the strength (${jumps})`);
    /* the strongest is plainly the most: the longest, the most palette jumps, a full hit-stop */
    const st5 = K.steps[5];
    /* IMPACT4 (the owner: one roll, a show the table watches for minutes): step 5 is a cut of at least 20 ticks with a hold of at least 4, the
       one-on-one blows (hit, heavy, crit, ko) the whole second (was: exactly 12 ticks, the old limit) */
    const len5 = st5.reduce((a, s) => a + s.ticks, 0);
    /* (a drawn kind: under the critical, check-impact) */
    ok(drawn(st5) && !["crit", "ko"].includes(id) ? len5 >= 16 && st5.filter((s) => s.stop).reduce((a, s) => a + s.ticks, 0) >= 4 : len5 >= 20 && len5 <= LIMITS.maxTicks && (!["hit", "heavy", "crit", "ko"].includes(id) || len5 === LIMITS.maxTicks) && st5.filter((s) => s.stop).reduce((a, s) => a + s.ticks, 0) >= 4, `figures: ${id} step 5 is not the longest held cut (${len5} ticks)`);
    /* step 3 stays short enough that a rapid series (blows ~0.48 s apart) still plays: at most 11 ticks */
    /* (ANIME: the hand-drawn cut is longer: 17 ticks; in a rapid series it still plays, its tension gives way: trimWind, check-seats) */
    ok(K.steps[3].reduce((a, s) => a + s.ticks, 0) <= (drawn(K.steps[3]) ? 17 : 11), `figures: ${id} step 3 is longer than 11 ticks`);
  }
  /* ANIME: "the most" is the time the view itself is a drawing or bent (was: how many effects are piled up; the drawn critical has fewer
     pictures, each of them the whole screen) */
  { const c5 = KINDS.crit.steps[5], spect = (st) => st.reduce((a, s) => a + s.ticks * (FRAMES[s.type].full ? 3 : ["recoil", "wind", "ripple"].includes(s.type) ? 1 : 0), 0);
    ok(KIND_IDS.every((id) => spect(KINDS[id].steps[5]) <= spect(c5)), "figures: the strongest critical is the most spectacular picture of all kinds"); }
  /* frames differ from hit to hit: the palette order and the rim's accent change with the seed (the same seed, the same everywhere) */
  { const seqs = new Set(), tones = new Set();
    for ( let i = 0; i < 24; i++ ) { const p = planImpact({ kind: "hit", magnitude: 1.5, seed: `hit:${i}` }); seqs.add(p.frames.map((f) => f.fig ?? "-").join("")); tones.add(p.rimTone); }
    ok(seqs.size >= 2 && tones.size === 2, `figures: the palette and the rim's accent vary from hit to hit (${seqs.size} orders, ${tones.size} accents)`);
    ok(JSON.stringify(planImpact({ kind: "crit", magnitude: 1.9, seed: "x" })) === JSON.stringify(planImpact({ kind: "crit", magnitude: 1.9, seed: "x" })), "figures: same call, same plan (figures included)"); }
  /* a caller's own sequence gets the figures' part by rule; a caller can only lower */
  { const p = planImpact({ frames: ["lines", { type: "window", ticks: 2, punch: 1 }, "chroma", { type: "lines", ticks: 2 }], seed: 4 });
    ok(p.frames.map((f) => f.fig).join() === "r,o,i,p" || p.frames.map((f) => f.fig).join() === "r,o,p,i", `figures: a caller's sequence gets rim, own colours, then the palette jumps (${p.frames.map((f) => f.fig)})`);
    const q = planImpact({ frames: [{ type: "pop", fig: "k" }, "fade"], seed: 4 });
    ok(q.frames[0].fig === "k" && !q.frames[1].fig, "figures: a caller's own fig per drawing is kept");
    ok(planImpact({ kind: "crit", magnitude: 2, figures: false }).frames.every((f) => !f.fig), "figures: figures: false = none");
    ok(planImpact({ kind: "crit", magnitude: 2, figures: "rim" }).frames.every((f) => !f.fig || f.fig === "r"), "figures: figures: 'rim' = rims only");
    ok(planImpact({ kind: "crit", magnitude: 2, figures: true }).frames.some((f) => f.fig === "i" || f.fig === "p"), "figures: figures: true raises nothing beyond the default"); }

  /* 2. safety of every new effect at every step */
  for ( const kind of KIND_IDS ) for ( const m of MAGS ) for ( const seed of [1, "b", "roll:77"] ) {
    const mk = () => planImpact({ kind, magnitude: m, seed, dir: 20 });
    const full = safety(mk(), P0, { flashLog: [], now: 0, t0: 0 });
    ok(full.frames.filter(isFlash).length <= LIMITS.fullPerImpact, `figures: ${kind} m=${m} flash drawings over the guard`);
    ok(full.frames.every((f) => f.type !== "fig" && f.type !== "cracks" || (!f.back && !f.full)), `figures: ${kind} m=${m} a figures' drawing changes the scene`);
    for ( const pr of [{ ...P0, impact: "local" }, { ...P0, flashes: false }, { ...P0, motion: "gentle" }] ) {
      const g = safety(mk(), pr, { flashLog: [], now: 0, t0: 0 });
      ok(g.frames.every((f) => !f.fig || f.fig === "r"), `figures: ${kind} m=${m} gentle (${JSON.stringify(pr).slice(0, 40)}): the figures' art changes brightness`);
      ok(g.frames.every((f) => !f.kick || f.punch > 0), `figures: ${kind} m=${m} gentle: a kick without a punch`);
    }
    const s = safety(mk(), { ...P0, motion: "reduced" }, { flashLog: [], now: 0, t0: 0 });
    ok(s.frames.every((f) => !f.fig || f.fig === "r") && s.frames.filter((f) => f.type !== "rest").length === 1, `figures: ${kind} m=${m} reduced motion: one still drawing, rims only`);
    const o = safety(mk(), { ...P0, impact: "off" }, {});
    ok(o.frames.length === 0, `figures: ${kind} m=${m} off draws figures`);
    /* the guard over a series (a second blow in the same second) still holds with the figures */
    const log = []; safety(mk(), P0, { flashLog: log, now: 1000, t0: 1000 }); const b = safety(mk(), P0, { flashLog: log, now: 1300, t0: 1300 });
    for ( const t of log ) ok(log.filter((x) => x >= t && x < t + LIMITS.windowMs).length <= LIMITS.fullPerSec, `figures: ${kind} m=${m} more than ${LIMITS.fullPerSec} flash drawings in a second`);
    ok(b.frames.every((f) => f.fig === undefined || Object.hasOwn(FIG, f.fig)), "figures: a thinned impact keeps valid figure treatments");
  }
  /* the area cap. IMPACT5 (1.9.23, the owner on the old 2.5 % limit for ordinary seats: «Poluzuj»): on an ordinary seat the figures may
     change the brightness of LIMITS.figAreaOpen of min(W, H)^2 per drawing, each counted at its largest (cut-in) size, so the decision does
     not depend on the zoom: the closer seat shows the same treatment as the far one (IMPACT3/4 pinned 2.5 % of the view at the size on that
     screen, which gave the closer seat the held twin). The calm seats keep rims only (pinned below, unchanged) */
  { const W = 1600, H = 900, u = 900, cap = LIMITS.figAreaOpen * Math.min(u * u, W * H), sil = (w) => ({ src: {}, sx: 0, sy: 0, sw: 64, sh: 64, w, h: w, rot: 0 });
    const env = (figs, o = {}) => ({ W, H, figs, local: null, ...o });
    const f = { type: "fig", fig: "i", seed: 1, cu: 1, kb: 0.5 };
    ok(LIMITS.figAreaOpen > LIMITS.figArea && LIMITS.figAreaOpen <= 0.25 && LIMITS.cutMax ** 2 <= LIMITS.figAreaOpen, "figures: the open cap is the owner's relaxed limit (at most a quarter), the star's cut-in always fits in it");
    const small = env([{ role: "target", cx: 800, cy: 450, sil: sil(100), area: 0.78 }]);
    ok(figTreat(small, f).each[0] === "i", "figures: a token of 100 px keeps its negative");
    const big = env([{ role: "target", cx: 800, cy: 450, sil: sil(320), area: 0.78 }]);
    { const tb = figTreat(big, f); ok(tb.each[0] === "i" && tb.slices[0] === 0 && tb.area <= cap + 1e-6, `figures: a token of 320 px (a close zoom) keeps its negative like the far seat (${tb.each[0]} ${tb.slices[0]})`); }
    { const seen = new Set(); for ( const w of [20, 40, 80, 160, 320, 390] ) { const t1 = figTreat(env([{ role: "target", cx: 800, cy: 450, sil: sil(w), area: 0.78 }]), f); seen.add(t1.each.join()); ok(t1.area <= cap + 1e-6, `figures: a struck token of ${w} px changes ${(t1.area / (W * H) * 100).toFixed(2)} % of the view (open cap)`); }
      ok(seen.size === 1, `figures: the struck token gets the same treatment at every zoom (${[...seen]})`); }
    const many = env([0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ role: i ? "also" : "target", cx: 200 * i, cy: 450, sil: sil(100), area: 0.95 })));
    const tm = figTreat(many, f);
    /* SAKUGATOKEN (1.9.27): the struck one is no longer drawn enlarged (zs 1: the token does not get bigger); the share is unchanged */
    ok(tm.each[0] === "i" && tm.each.includes("n") && tm.zs.every((z) => z === 1) && tm.area <= cap + 1e-6, `figures: eight tokens share the open cap, the struck one first, the rest get the held twin, none enlarged (${tm.each}, ${(tm.area / (W * H) * 100).toFixed(2)} %)`);
    ok(figTreat(many, { ...f, fig: "p" }).each.includes("d") && figTreat(many, { ...f, fig: "k" }).each.includes("d"), "figures: over the cap posterised and inked become the duotone");
    for ( const n of [1, 2, 3, 5, 8] ) { const seen = new Set(); for ( const w of [30, 60, 90, 130] ) { const tt = figTreat(env(Array.from({ length: n }, (_, i) => ({ role: i ? "also" : "target", cx: 100 * i, cy: 450, sil: sil(w), area: 0.9 }))), f);
      seen.add(tt.each.join() + "|" + tt.slices.join());
      ok(tt.area <= cap + 1e-6, `figures: ${n} figures of ${w} px: art changes over ${(tt.area / (W * H) * 100).toFixed(2)} % of the view (open cap ${(cap / (W * H) * 100).toFixed(1)} %)`); }
      ok(seen.size === 1, `figures: ${n} figures get the same treatments at every zoom (${[...seen].join(" / ")})`); }
    ok(figTreat({ ...small, local: { r: 100 } }, f).each.every((x) => x === "r") && figTreat({ ...small, local: { r: 100 } }, f).zs.every((z) => z === 1), "figures: the gentle panel draws rims only, nothing enlarged");
    ok(figTreat(small, { ...f, fig: "o" }).each[0] === "o" && figTreat(big, { ...f, fig: "o" }).each[0] === "o", "figures: their own colours are no change of their art (no cap)");
    ok(figTreat(small, { ...f, fig: undefined }) === null && figTreat(env([]), f) === null, "figures: no treatment or no figure = nothing");
    for ( const t of ENLARGED ) ok(figTreat(small, { ...f, type: t }) === null, `figures: ${t} shows the struck figure enlarged: no second copy at its place`);
    const two = env([{ role: "target", cx: 800, cy: 450, sil: sil(100), area: 0.78 }, { role: "from", cx: 300, cy: 450, sil: sil(100), area: 0.78 }]);
    ok(figTreat(two, { ...f, type: "shadow" }).list.length === 1 && figTreat(two, { ...f, type: "shadow" }).list[0].role === "from", "figures: on a black frame the attacker stands at its place beside the enlarged struck figure");
    /* SAKUGATOKEN (1.9.27; replaces IMPACT5's cut-in checks: the owner ruled «i token nie powinien się powiększać» and «na żetonie i bliskich
       okolicach»): no figure is enlarged or moved off its token, on any drawing, at any size, star or not, cu or no cu, with or without a pop */
    for ( const w of [12, 30, 60, 120, 250, 380, 500] ) {
      const g = { role: "target", cx: 800, cy: 450, sil: sil(w) }, e1 = env([g, { role: "from", cx: 300, cy: 450, sil: sil(w) }], { dir: 0 });
      for ( const ff of [f, { ...f, cu: 0 }, { ...f, z: 1.55 }, { ...f, cu: 1, kb: 1 }] ) {
        ok(cutScale(e1, g, ff) === 1 && cutScale(e1, e1.figs[1], ff) === 1 && cutOffset(e1, g, ff, 1).every((v) => v === 0) && frameEnv(e1, ff) === e1, `figures: a ${w} px star stays its token's size and place (cu ${ff.cu}, z ${ff.z ?? 1})`);
        const tr = figTreat(e1, ff); ok(!tr || (tr.zs.every((z) => z === 1) && tr.offs.every(([x, y]) => x === 0 && y === 0)), `figures: no figure of a ${w} px pair is enlarged or moved (cu ${ff.cu}, z ${ff.z ?? 1})`);
      }
    }
    { const g = { role: "from", cx: 20, cy: 450, sil: sil(40) }, e2 = env([g], { dir: Math.PI });
      ok(starOf(e2) === g && cutScale(e2, g, f) === 1 && cutOffset(e2, g, f, 1)[0] === 0, "figures: with no struck figure the attacker is the star, at its token's size and place"); }
  }
  /* no saturated red from any art: a cyan costume inverts to red, a red one stays red: both become the deep crimson */
  { const px = [[0, 255, 255, 255], [255, 0, 0, 255], [20, 230, 220, 255], [250, 60, 70, 255], [255, 255, 255, 255], [12, 12, 16, 255], [200, 30, 30, 0], [90, 200, 60, 255], [255, 120, 140, 255]];
    const d = new Uint8ClampedArray(px.flat()), n = px.length;
    const red = (o) => { let c = 0; for ( let i = 0; i < o.length; i += 4 ) if ( o[i + 3] > 0 && isRed(`rgb(${o[i]}, ${o[i + 1]}, ${o[i + 2]})`) ) c++; return c; };
    const inv = invPixels(d), org = origPixels(d), pst = postPixels(d, n, 1, new Uint8Array(n).fill(1).map((v, i) => (px[i][3] > 40 ? 1 : 0)), null, [255, 212, 0]);
    ok(red(inv) === 0 && red(org) === 0 && red(pst) === 0, `figures: no saturated red from the figures' art (inv ${red(inv)}, own ${red(org)}, post ${red(pst)})`);
    ok(inv[4] === 0 && inv[5] === 255 && inv[6] === 255 || isRed(`rgb(${inv[4]},${inv[5]},${inv[6]})`) === false, "figures: the negative of red is cyan");
    ok(inv[16] === 0 && inv[17] === 0 && inv[18] === 0 && inv[20] > 230, "figures: the negative swaps white and black");
    ok(inv[27] === 0 && org[27] === 0, "figures: transparent stays transparent");
    const tones = new Set(); for ( let i = 0; i < pst.length; i += 4 ) if ( pst[i + 3] ) tones.add(`${pst[i]},${pst[i + 1]},${pst[i + 2]}`);
    ok(tones.size === 3, `figures: posterised to three flat tones (${tones.size})`);
    const q = redSafePixels(new Uint8ClampedArray([255, 0, 0, 255, 120, 10, 10, 255])); ok(!isRed(`rgb(${q[0]},${q[1]},${q[2]})`) && !isRed(`rgb(${q[4]},${q[5]},${q[6]})`), "figures: red made safe keeps under the line");
    for ( const tone of Object.values(TONES).concat([{ a: "#ff0000", b: "#ee1111" }, { a: "#e3202a", b: "#ffd400" }]) ) for ( const rt of ["a", "b"] )
      ok(!isRed(rimColor({ tone, rimTone: rt, redOk: false })), `figures: the rim's accent is never saturated red under the guard (${tone.a}/${tone.b} ${rt})`);
  }

  /* 2b. IMPACT4: the held colours (hue negative n, hue cycle h, duotone d) keep EVERY pixel's relative luminance (WCAG 2.3.1 measures a flash
     in it: under a tenth is no transition; we hold it within 0.01) and never give saturated red, on any colour, for any turn */
  { let sd = 11; const rnd = () => ((sd = (Math.imul(sd, 1103515245) + 12345) >>> 0) >>> 13) & 255;
    const n = 20000, d = new Uint8ClampedArray(n * 4);
    const fixed = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255], [0, 255, 255], [255, 255, 0], [255, 0, 255], [128, 128, 128], [20, 230, 220], [250, 60, 70], [8, 8, 40], [250, 240, 230]];
    for ( let i = 0; i < n; i++ ) d.set(i < fixed.length ? [...fixed[i], 255] : [rnd(), rnd(), rnd(), i % 17 ? 255 : 20], i * 4);
    for ( const [m, o] of [["n", {}], ["d", {}], ["d", { a: [227, 32, 42], b: [255, 212, 0] }], ...[0.08, 0.25, 0.42, 0.58, 0.75, 0.92].map((t) => ["h", { turn: t }])] ) {
      const out = heldPixels(d, m, o);
      let worst = 0, red = 0, alpha = 0, changed = 0;
      for ( let i = 0; i < n; i++ ) { const j = i * 4;
        if ( d[j + 3] <= 40 ) { if ( out[j + 3] ) alpha++; continue; }
        worst = Math.max(worst, Math.abs(relY(out[j], out[j + 1], out[j + 2]) - relY(d[j], d[j + 1], d[j + 2])));
        if ( isRed(`rgb(${out[j]}, ${out[j + 1]}, ${out[j + 2]})`) ) red++;
        if ( Math.abs(out[j] - d[j]) + Math.abs(out[j + 1] - d[j + 1]) + Math.abs(out[j + 2] - d[j + 2]) > 60 ) changed++; }
      ok(worst < 0.01 && red === 0 && alpha === 0, `figures: held ${m} ${JSON.stringify(o)} changes a pixel's luminance by ${worst.toFixed(4)} (bound 0.01), ${red} saturated red, ${alpha} transparent made visible`);
      ok(changed > n * 0.5, `figures: held ${m} ${JSON.stringify(o)} visibly turns the colours (${changed} of ${n})`);
    }
    ok(FIG_HELD.has("n") && FIG_HELD.has("d") && FIG_HELD.has("h") && [...FIG_HELD].every((t) => !FIG_BRIGHT.has(t)) && Object.entries(FIG_TWIN).every(([a, b]) => FIG_BRIGHT.has(a) && FIG_HELD.has(b)), "figures: every bright treatment has a held twin");
  }
  /* 2b'. IMPACT5 (ENGPINK, the owner: «Nie chcę żeby najczęstsze napisy były różowe»): a colour the engine turns (negative, hue negative,
     hue cycle) is never in the pink band, on any colour, for any turn; the held ones still keep luminance (2b) */
  { const { isPink } = await import("../design.mjs");
    const hex = (o, j) => "#" + [o[j], o[j + 1], o[j + 2]].map((v) => v.toString(16).padStart(2, "0")).join("");
    let sd = 7; const rnd = () => ((sd = (Math.imul(sd, 1103515245) + 12345) >>> 0) >>> 13) & 255;
    const n = 30000, d = new Uint8ClampedArray(n * 4);
    for ( let i = 0; i < n; i++ ) d.set([rnd(), rnd(), rnd(), 255], i * 4);
    d.set([0, 200, 40, 255, 40, 255, 60, 255, 30, 160, 20, 255], 0);   // greens: their negative is magenta
    for ( const [m, out] of [["i", invPixels(d)], ["n", heldPixels(d, "n")], ...[0.08, 0.25, 0.42, 0.58, 0.75, 0.92].map((t) => [`h${t}`, heldPixels(d, "h", { turn: t })])] ) {
      let pink = 0; for ( let i = 0; i < n; i++ ) if ( isPink(hex(out, i * 4)) ) pink++;
      ok(pink === 0, `figures: the engine's ${m} turns ${pink} colours pink`);
    }
    ok(unpinkRgb(255, 55, 255) && !isPink(hex(unpinkRgb(255, 55, 255), 0)) && unpinkRgb(25, 168, 255) === null, "figures: a magenta is turned out of the pink band, a blue is left alone");
  }
  /* 2c. IMPACT4: the pops and the bright art stay inside the figures' area cap on every drawing that is not itself a flash, at every step,
     mode, figure size (a far zoom to a close one) and count; a flash drawing takes no area only when it IS a flash; gentle / reduced: rims,
     no pop */
  /* IMPACT5 (the owner: «Poluzuj»): the cap is LIMITS.figAreaOpen of min(W, H)^2 on ordinary seats (was figArea of the view) */
  { const W = 1600, H = 900, cap = LIMITS.figAreaOpen * 900 * 900, sil = (w) => ({ src: {}, sx: 0, sy: 0, sw: 64, sh: 64, w, h: w, rot: 0 });
    let draws = 0, popped = 0, held = 0;
    for ( const kind of KIND_IDS ) for ( const m of MAGS ) for ( const pr of [P0, { ...P0, impact: "local" }, { ...P0, flashes: false }, { ...P0, motion: "gentle" }, { ...P0, motion: "reduced" }] ) {
      const p = safety(planImpact({ kind, magnitude: m, seed: `c:${kind}:${m}`, dir: 30 }), pr, { flashLog: [], now: 0, t0: 0 });
      const gentle = p.mode !== "full";
      for ( const f of p.frames ) {
        if ( gentle ) ok(!f.z && (!f.fig || f.fig === "r"), `figures: ${kind} m=${m} ${p.mode}: a pop or an art change on a calm seat`);
        for ( const w of [30, 75, 150, 262, 440] ) for ( const cnt of [1, 3] ) {
          const figs = Array.from({ length: cnt }, (_, i) => ({ role: i ? (i === 1 ? "from" : "also") : "target", cx: 300 + 400 * i, cy: 450, sil: sil(w), area: 0.95 }));
          const tr = figTreat({ W, H, figs, local: gentle ? { r: 200 } : null }, f);
          if ( !tr ) continue;
          draws++;
          ok(tr.flash === (!gentle && isFlash(f)), `figures: ${kind} m=${m} ${f.type}: a drawing takes the flash exemption without being a flash`);
          if ( !tr.flash ) ok(tr.area <= cap + 1e-6, `figures: ${kind} m=${m} ${f.type} ${cnt} x ${w} px: the figures change ${(tr.area / (W * H) * 100).toFixed(2)} % of the view (open cap)`);
          if ( gentle ) ok(tr.each.every((t) => t === "r") && tr.zs.every((z) => z === 1), `figures: ${kind} m=${m} ${p.mode}: the gentle panel pops or turns a figure`);
          if ( tr.list.some((g) => morphAmt({ figs }, f, g) > 0) ) popped++;   // SAKUGATOKEN: the morph took the pop's drawings
          if ( tr.each.some((t) => FIG_HELD.has(t)) ) held++;
        }
      }
    }
    ok(popped > 50 && held > 50, `figures: the morphs and the held colours are used (${popped} morphed, ${held} held of ${draws} drawings)`);
    /* a small figure pops more, but at most 2.2 x; the others half as much */
    const ez = { W, H };
    ok(popOf(ez, { role: "target", sil: sil(40) }, 1.55) > popOf(ez, { role: "target", sil: sil(200) }, 1.55) && popOf(ez, { role: "target", sil: sil(10) }, 1.55) <= 2.2 && popOf(ez, { role: "from", sil: sil(200) }, 1.55) < 1.55, "figures: the pop grows for small figures (max 2.2 x), half as much for the others");
  }
  /* 2d. IMPACT4: the figures on their own canvases (the player moves them with their tokens): one per figure shown, sized for the pop */
  { const fake = (w, h) => { const c = { width: w, height: h }; c.getContext = () => new Proxy({}, { get: (t, k) => (k === "getImageData" ? (x, y, ww, hh) => ({ data: new Uint8ClampedArray(ww * hh * 4).fill(200) }) : k === "createImageData" ? (ww, hh) => ({ data: new Uint8ClampedArray(ww * hh * 4) }) : () => {}) }); return c; };
    const src = fake(64, 64), sl = (w) => ({ src, sx: 0, sy: 0, sw: 64, sh: 64, w, h: w, rot: 0 });
    const figs = [{ role: "target", cx: 800, cy: 450, sil: sl(90) }, { role: "from", cx: 400, cy: 450, sil: sl(90) }];
    const e = { W: 1600, H: 900, cx: 800, cy: 450, R: 45, dir: 0, mag: 1.6, step: 4, kind: "hit", tone: TONES.hero, rimTone: "a", sil: figs[0].sil, figs, local: null, redOk: false, makeCanvas: fake };
    const L = paintFigLayers(e, { type: "fig", seed: 3, fig: "i", z: 1.55 });
    ok(L.length === 2 && L.every((x) => x.canvas.width >= 90 && Math.abs(x.x + x.size / 2 - x.g.cx - x.dx) < 1e-6), `figures: one canvas per figure, centred on it (with its cut-in offset) (${L.length})`);
    ok(L[0].size >= 90 * 1.55, `figures: the struck figure's canvas holds its pop (${L[0].size})`);
    ok(paintFigLayers(e, { type: "shadow", seed: 3, fig: "i" }).every((x) => x.g.role !== "target"), "figures: an enlarged frame has no second struck figure on a layer");
    ok(paintFigLayers(e, { type: "fig", seed: 3 }).length === 0, "figures: no treatment, no layers");
  }

  /* 3. painting with figures on a recording context: every drawing type, every figure treatment, bounded draw calls, nothing left saved */
  { let made = 0;
    const mkCtx = (cv) => { const log = { draws: 0, depth: 0, pts: [] }; return new Proxy({ log, canvas: cv }, { get: (t, k) => {
      if ( k in t ) return t[k];
      if ( k === "drawImage" ) return () => { log.draws++; };
      if ( k === "save" ) return () => { log.depth++; };
      if ( k === "restore" ) return () => { log.depth--; };
      if ( k === "getImageData" ) return (x, y, w, h) => { const d = new Uint8ClampedArray(w * h * 4); for ( let i = 0; i < w * h; i++ ) { const xx = i % w, yy = (i / w) | 0; if ( Math.hypot(xx - w / 2, yy - h / 2) < w / 2 - 1 ) d.set([40 + xx, 200 - yy, 220, 255], i * 4); } return { data: d }; };
      if ( k === "createImageData" ) return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
      if ( k === "moveTo" || k === "lineTo" ) return (x, y) => log.pts.push(x, y);
      return () => {};
    }, set: (t, k, v) => ((t[k] = v), true) }); };
    const fake = (w, h) => { made++; const c = { width: w, height: h }; c.getContext = () => mkCtx(c); return c; };
    const src = fake(128, 128);
    const sil = (w, x) => ({ src, sx: 0, sy: 0, sw: 128, sh: 128, w, h: w, rot: 0.3 });
    const figs = [{ role: "target", cx: 900, cy: 450, sil: sil(110) }, { role: "from", cx: 500, cy: 400, sil: sil(90) }, { role: "also", cx: 1100, cy: 500, sil: sil(80) }];
    const env = (o = {}) => ({ W: 1600, H: 900, cx: 900, cy: 450, hx: 850, hy: 440, R: 55, dir: 0.2, mag: 1.6, step: 4, kind: "hit", tone: TONES.hero, rimTone: "a", sil: figs[0].sil, figs, local: null, redOk: false, makeCanvas: fake, ...o });
    let worst = 0;
    for ( const type of Object.keys(FRAMES) ) for ( const fig of [...Object.keys(FIG), undefined] ) for ( const o of [{}, { local: { r: 300 } }, { dir: null }] ) {
      const ctx = mkCtx(null), e = env(o), bare = mkCtx(null);
      ok(paintFrame(ctx, e, { type, seed: 9, fig, back: FRAMES[type].back, full: FRAMES[type].full }) === true && ctx.log.depth === 0, `figures: ${type} with fig ${fig} paints and restores`);
      ok(ctx.log.pts.every(Number.isFinite), `figures: ${type} with fig ${fig} draws a non-finite point`);
      paintFrame(bare, env({ ...o, figs: [] }), { type, seed: 9, back: FRAMES[type].back, full: FRAMES[type].full });
      worst = Math.max(worst, ctx.log.draws - bare.log.draws);
    }
    /* cost: per figure at most 2 rims x 12 copies + its art; the echoes and the enlarged silhouettes of the frames add a bounded few */
    ok(worst <= 3 * 26 + 4, `figures: the figures add at most ${3 * 26 + 4} picture draws to a drawing with three figures (${worst})`);
    /* a picture's art (negative, own colours, inked, posterised) is worked out once and shared by every impact and drawing on it */
    const src2 = fake(96, 96), figs2 = [{ role: "target", cx: 900, cy: 450, sil: { src: src2, sx: 0, sy: 0, sw: 96, sh: 96, w: 100, h: 100, rot: 0 } }];
    made = 0; paintFrame(mkCtx(null), env({ figs: figs2, sil: figs2[0].sil }), { type: "fig", seed: 3, fig: "p" }); const first = made;
    made = 0; paintFrame(mkCtx(null), env({ figs: figs2, sil: figs2[0].sil }), { type: "fig", seed: 4, fig: "i" }); paintFrame(mkCtx(null), env({ figs: figs2, sil: figs2[0].sil }), { type: "fig", seed: 5, fig: "p" });
    ok(first > 0 && made <= 2, `figures: the figures' art is reused across impacts (${first} canvases, then ${made})`);
    /* ENG24 (CALLER5-E3/E4): the arts a plan needs are listed ahead (artJobs) and, once those jobs ran, painting its drawings works no art
       out (live: a held twin of a 27 815-colour token cost 33 ms in the frame that showed it); the walk itself draws and makes nothing */
    for ( const o of [{ figLayers: true }, { local: { r: 300 } }] ) {
      const src3 = fake(120, 120), figs3 = [{ role: "target", cx: 900, cy: 450, sil: { src: src3, sx: 0, sy: 0, sw: 120, sh: 120, w: 100, h: 100, rot: 0 } }, { role: "from", cx: 500, cy: 420, sil: { src: fake(100, 100), sx: 0, sy: 0, sw: 100, sh: 100, w: 90, h: 90, rot: 0 } }];
      const e = env({ figs: figs3, sil: figs3[0].sil, ...o }), plan = planImpact({ kind: "crit", magnitude: 1.9, seed: "jobs" });
      warmBase(e);
      made = 0; const jobs = artJobs(e, plan), walkMade = made;
      /* (the walk makes the figures' flat outlines, a drawImage and a fill each, shared: nothing else; the gentle panel draws rims only) */
      ok(jobs.length >= (o.local ? 0 : 3) && walkMade <= 2 * figs3.length && e._jobs === undefined, `figures: artJobs lists the plan's arts without drawing (${jobs.length} jobs, ${walkMade} canvases) ${JSON.stringify(o)}`);
      for ( const j of jobs ) j();
      ok(artJobs(e, plan).length === 0, `figures: after its jobs a plan needs no more art ${JSON.stringify(o)}`);
      made = 0; let layers = 0; const m0 = morphStats.made;
      for ( const f of plan.frames ) { if ( e.figLayers ) layers += paintFigLayers(e, f, 1).length; else paintFrame(mkCtx(null), e, f); }
      /* SAKUGATOKEN: a morphed drawing composes its bent picture on a canvas of its own while it is painted (ahead of its frame): no art */
      const cutArt = plan.frames.filter((f) => f.fig && f.fig !== "r" && f.fig !== "p").length * 2, morphs = morphStats.made - m0;
      ok(o.local ? morphs === 0 : morphs > 0, `figures: the morph bends the figures on a full seat only (${morphs}) ${JSON.stringify(o)}`);
      ok(made - layers - morphs <= cutArt, `figures: painting after the jobs makes only its layers and cut-outs of arts already worked out (${made - layers} > ${cutArt}) ${JSON.stringify(o)}`);
    }
    /* CRITFREEZE: a figure layer is painted on the context the env hands for layers (ctxLayer: a plain 2D context, drawn by the graphics
       card), every layer and nothing else; the layers and their draws are the very same as on the read-back context */
    { const plan = planImpact({ kind: "crit", magnitude: 1.9, seed: "layers" });
      const go = (hook) => {
        const figsL = [{ role: "target", cx: 900, cy: 450, sil: { src: fake(120, 120), sx: 0, sy: 0, sw: 120, sh: 120, w: 100, h: 100, rot: 0 } }, { role: "from", cx: 500, cy: 420, sil: { src: fake(100, 100), sx: 0, sy: 0, sw: 100, sh: 100, w: 90, h: 90, rot: 0 } }];
        let asked = 0, read = 0; const xs = [], out = [];
        /* SAKUGATOKEN: a morph's own canvas (c.morph) is no layer */
        const e = env({ figs: figsL, sil: figsL[0].sil, figLayers: true, ctx2d: (c) => { read++; const x = mkCtx(c); if ( !hook && !c.morph ) xs.push(x); return x; }, ...(hook ? { ctxLayer: (c) => { asked++; const x = mkCtx(c); xs.push(x); return x; } } : {}) });
        warmBase(e); for ( const j of artJobs(e, plan) ) j();
        read = 0; xs.length = 0;
        for ( const f of plan.frames ) for ( const l of paintFigLayers(e, f, 1) ) out.push([Math.round(l.x), Math.round(l.y), l.size, l.canvas.width]);
        return { asked, read, out: JSON.stringify(out), n: out.length, draws: xs.reduce((a, x) => a + x.log.draws, 0) };
      };
      const a = go(true), b = go(false);
      ok(a.n >= 6 && a.asked === a.n, `figures: every figure layer is painted on the layer context (${a.asked} of ${a.n})`);
      ok(a.out === b.out && a.draws > 0 && a.draws === b.draws && b.asked === 0, `figures: the layers and their draws are the same on either context (${a.draws} / ${b.draws} draws)`);
      ok(/x = ctxLayer\(e, c\)/.test(await (await import("node:fs/promises")).readFile(new URL("./draw.mjs", import.meta.url), "utf8")), "figures: paintFigLayers asks the layer context"); }
  }

  /* 3b. SAKUGATOKEN (1.9.27, the owner on the impact frames at full strength: «robi efekty tokenowe na cały ekran a powinno być tylko na
     tokenie. na cały ekran błysk i efekty ale nie naklejki», «na żetonie i bliskich okolicach», «naklejki spoko ale ze smakiem», «raczej
     wolałbym morfowanie niż naklejki», «i token nie powinien się powiększać»). On a recording context that follows every path point, arc and
     ellipse: every drawing that pastes ink on a struck TOKEN keeps all of it inside nearR of the token's centre (plus its keylines), at every
     size of token, step, strength and direction; the same drawing for a subject that is no token still reaches far (the measure is not empty,
     and nothing changed there); the screen's own effects (speed lines, the colour split, the tear) still cross the screen. On 1.9.26 the
     sticker drawings of a 60 px token reached 2-7 x nearR (the halftone ring 400 px, the cracks a third of the screen). */
  { const pts = [];
    const mk = () => new Proxy({}, { get: (t, k) => {
      if ( k in t ) return t[k];
      if ( k === "moveTo" || k === "lineTo" ) return (x, y) => pts.push([x, y]);
      if ( k === "arc" ) return (x, y, r) => pts.push([x - r, y], [x + r, y], [x, y - r], [x, y + r]);
      if ( k === "ellipse" ) return (x, y, rx, ry) => pts.push([x - rx, y], [x + rx, y], [x, y - ry], [x, y + ry]);
      if ( k === "getImageData" ) return (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) });
      if ( k === "createImageData" ) return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
      return () => {};
    }, set: (t, k, v) => ((t[k] = v), true) });
    const fake = (w, h) => { const c = { width: w, height: h }; c.getContext = () => mk(); return c; };
    const src = fake(64, 64);
    const STICK = ["pop", "splat", "dots", "shatter", "cracks", "ring", "fade", "fig"];
    const reach = (e, f) => { pts.length = 0; paintFrame(mk(), e, f); return pts.reduce((a, [x, y]) => Math.max(a, Math.hypot(x - e.cx, y - e.cy)), 0); };
    let n = 0, worst = 0, before = 0;
    for ( const size of [24, 60, 110, 240] ) for ( const step of [0, 1, 2, 3, 4, 5] ) for ( const mag of [0.4, 1.2, 2] ) for ( const dir of [0.3, null] ) for ( const type of STICK ) {
      const R = size / 2, sl = { src, sx: 0, sy: 0, sw: 64, sh: 64, w: size, h: size, rot: 0 };
      const e = { W: 1600, H: 900, cx: 800, cy: 450, hx: 800 - Math.cos(dir ?? -1) * R * 0.85, hy: 450 - Math.sin(dir ?? -1) * R * 0.85, R, dir, mag, step, kind: "hit", tone: TONES.hero, rimTone: "a", sil: sl, figs: [{ role: "target", cx: 800, cy: 450, sil: sl }], local: null, redOk: false, makeCanvas: fake };
      const f = { type, seed: 11 + step, fig: "i", back: FRAMES[type].back, full: FRAMES[type].full };
      const r = reach(e, f), lim = nearR(e), slack = 900 * 0.016;   // keylines and ink strokes are drawn round the path
      n++; worst = Math.max(worst, r / lim);
      ok(r <= lim + slack, `figures: SAKUGATOKEN ${type} on a ${size} px token (step ${step}, m ${mag}, dir ${dir}) reaches ${r.toFixed(0)} px (surroundings ${lim.toFixed(0)} px)`);
      if ( size === 60 && step === 4 && mag === 1.2 && dir != null ) before = Math.max(before, reach({ ...e, sil: null, figs: [] }, f) / lim);
    }
    ok(n > 1000 && worst > 0.5, `figures: SAKUGATOKEN the stickers fill their surroundings, never more (${n} drawings, worst ${worst.toFixed(2)} x nearR)`);
    ok(before > 1.8, `figures: SAKUGATOKEN a subject that is no token still draws its stickers sized from the view (${before.toFixed(1)} x a 60 px token's surroundings)`);
    { const sl = { src, sx: 0, sy: 0, sw: 64, sh: 64, w: 60, h: 60, rot: 0 }, e = { W: 1600, H: 900, cx: 800, cy: 450, hx: 775, hy: 450, R: 30, dir: 0.3, mag: 1.4, step: 4, kind: "hit", tone: TONES.hero, rimTone: "a", sil: sl, figs: [{ role: "target", cx: 800, cy: 450, sil: sl }], local: null, redOk: false, makeCanvas: fake };
      for ( const type of ["lines", "chroma", "tear"] ) ok(reach(e, { type, seed: 5, back: FRAMES[type].back, full: FRAMES[type].full }) > 600, `figures: SAKUGATOKEN the screen keeps its effect ${type} (the flash and the effects)`);
      const p = panelPoly(e, { type: "ink", seed: 4 }); let pr = 0; for ( let i = 0; i < p.length; i += 2 ) pr = Math.max(pr, Math.hypot(p[i] - 800, p[i + 1] - 450));
      ok(pr <= nearR(e) + 1e-6, `figures: SAKUGATOKEN the black-and-white panel round a token is its surroundings (${pr.toFixed(0)} of ${nearR(e).toFixed(0)} px)`);
      ok(nearR({ ...e, sil: null }) === Infinity && nearR({ ...e, R: 5 }) === 900 * LIMITS.nearMin, "figures: SAKUGATOKEN no token, no bound; a far-zoom token keeps a legible surrounding");
      /* the full-field frames draw the struck figure at its token's own size (shadow, glare, swap: 1.9.26 blew it up to 8 x) */
      for ( const type of ENLARGED ) {
        const L = [];
        const c = new Proxy({}, { get: (t, k) => (k === "drawImage" ? (...a) => L.push(a) : k === "getImageData" ? (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }) : k === "createImageData" ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : () => {}), set: () => true });
        paintFrame(c, e, { type, seed: 3, back: FRAMES[type].back, full: FRAMES[type].full });
        const big = L.filter((a) => a.length === 5).reduce((m, a) => Math.max(m, Math.abs(a[3]), Math.abs(a[4])), 0);
        ok(big > 0 && big <= 60 + 1e-6, `figures: SAKUGATOKEN ${type} draws the struck figure at its token's size (${big.toFixed(1)} px of 60)`);
      }
    }
    /* 3c. SAKUGASTAR (1.9.28, the owner on 1.9.27's film: «gwiazda za duża»). The flash frames' star (the black frame's two-tone star, the
       star window cut in the black) round a struck TOKEN stays inside nearR at every token size, step, strength and direction (1.9.27 drew it
       at the view's size: 3-9 x nearR); the frame is still a full field (the black rect) and its focus lines still run off the screen; a
       subject that is no token keeps the screen-sized star. A recording context groups points per path and notes how each path is filled. */
    { const paths = []; let cur = null;
      const rec = () => { const st = { fillStyle: null, globalCompositeOperation: "source-over" }; return new Proxy(st, { get: (t, k) => {
        if ( k in t ) return t[k];
        if ( k === "beginPath" ) return () => { cur = { pts: [], fill: null, op: null }; paths.push(cur); };
        if ( k === "moveTo" || k === "lineTo" ) return (x, y) => cur && cur.pts.push([x, y]);
        if ( k === "fill" ) return () => { if ( cur ) { cur.fill = t.fillStyle; cur.op = t.globalCompositeOperation; } };
        if ( k === "fillRect" ) return (x, y, w, h) => paths.push({ pts: [[x, y], [x + w, y + h]], fill: t.fillStyle, op: t.globalCompositeOperation, rect: true });
        if ( k === "getImageData" ) return (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) });
        if ( k === "createImageData" ) return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
        return () => {};
      }, set: (t, k, v) => ((t[k] = v), true) }); };
      const far = (e, p) => p.pts.reduce((a, [x, y]) => Math.max(a, Math.hypot(x - e.cx, y - e.cy)), 0);
      let n = 0, worst = 0, minR = Infinity;
      for ( const size of [24, 60, 110, 240] ) for ( const step of [0, 2, 3, 5] ) for ( const mag of [0.4, 1.2, 2] ) for ( const dir of [0.3, null] ) for ( const tone of [TONES.hero, TONES.blood] ) {
        const R = size / 2, sl = { src, sx: 0, sy: 0, sw: 64, sh: 64, w: size, h: size, rot: 0 };
        const e = { W: 1600, H: 900, cx: 800, cy: 450, hx: 800 - Math.cos(dir ?? -1) * R * 0.85, hy: 450 - Math.sin(dir ?? -1) * R * 0.85, R, dir, mag, step, kind: "ko", tone, rimTone: "a", sil: sl, figs: [{ role: "target", cx: 800, cy: 450, sil: sl }], local: null, redOk: false, makeCanvas: fake };
        const lim = nearR(e), slack = 900 * 0.016;
        paths.length = 0; paintFrame(rec(), e, { type: "shadow", seed: 7 + step, back: FRAMES.shadow.back, full: true });
        const stars = paths.filter((p) => p.fill && p.fill !== INK && p.pts.length === FLASH_STAR.spikes * 2);   // the guard may turn the tones (crimson): find the star by its shape
        const sr = stars.length ? far(e, stars[0]) : Infinity, all = paths.reduce((a, p) => Math.max(a, far(e, p)), 0);
        n++; worst = Math.max(worst, sr / lim); minR = Math.min(minR, sr / R);
        ok(stars.length === 1 && sr <= lim + slack, `figures: SAKUGASTAR the black frame's star round a ${size} px token (step ${step}, m ${mag}, dir ${dir}) reaches ${sr.toFixed(0)} px (surroundings ${lim.toFixed(0)} px)`);
        ok(paths.some((p) => p.rect && p.fill === INK) && all > 900, `figures: SAKUGASTAR the black frame stays a full field with lines across the screen (${size} px, step ${step})`);
        paths.length = 0; paintFrame(rec(), e, { type: "window", seed: 7 + step, back: FRAMES.window.back, full: true });
        const holes = paths.filter((p) => p.op === "destination-out"), wr = holes.length ? far(e, holes[0]) : Infinity;
        ok(holes.length === 1 && wr <= lim + slack && paths.some((p) => p.rect && p.fill === INK) && paths.reduce((a, p) => Math.max(a, far(e, p)), 0) > 900, `figures: SAKUGASTAR the star window round a ${size} px token reaches ${wr.toFixed(0)} px (surroundings ${lim.toFixed(0)} px), the black field and lines take the screen`);
      }
      ok(worst > 0.7 && minR > 1.25, `figures: SAKUGASTAR the black frame's star fills the token's surroundings and stands out past the figure (worst ${worst.toFixed(2)} x nearR, at least ${minR.toFixed(2)} x the token's radius)`);
      { const e = { W: 1600, H: 900, cx: 800, cy: 450, hx: 780, hy: 450, R: 30, dir: 0.3, mag: 1.2, step: 4, kind: "ko", tone: TONES.hero, rimTone: "a", sil: null, figs: [], local: null, redOk: false, makeCanvas: fake };
        paths.length = 0; paintFrame(rec(), e, { type: "shadow", seed: 7, back: FRAMES.shadow.back, full: true });
        const s = paths.filter((p) => p.fill && p.fill !== INK && p.pts.length === 38);
        ok(s.length === 1 && far(e, s[0]) > 300, `figures: SAKUGASTAR a subject that is no token keeps the screen-sized star (${s.length ? far(e, s[0]).toFixed(0) : "none"} px)`);
      }
    }
    /* the morph: on the contact (z) and the hold (cu) of a full seat, never on the gentle panel; the struck figure more than the others;
       a bent picture is masked by the figure's own outline (the last thing done to it: destination-in with the outline) */
    { const sl = { src, sx: 0, sy: 0, sw: 64, sh: 64, w: 60, h: 60, rot: 0 }, g = { role: "target", cx: 800, cy: 450, sil: sl }, o2 = { role: "from", cx: 500, cy: 450, sil: sl }, e = { figs: [g, o2], local: null };
      ok(morphAmt(e, { z: 1.55 }, g) === 1 && morphAmt(e, { z: 1.25 }, g) > 0.4 && morphAmt(e, { z: 1.55 }, o2) < 1 && morphAmt(e, { cu: 1 }, g) > 0 && morphAmt(e, {}, g) === 0, "figures: SAKUGATOKEN the morph: hardest on the contact, a quiver on the hold, less on the others, none on a plain drawing");
      ok(morphAmt({ ...e, local: { r: 100 } }, { z: 1.55, cu: 1 }, g) === 0, "figures: SAKUGATOKEN no morph on the gentle panel");
      let morphedAll = 0, masked = false;
      for ( const kind of KIND_IDS ) for ( const m of MAGS ) {
        const p = safety(planImpact({ kind, magnitude: m, seed: `mo:${kind}:${m}`, dir: 30 }), P0, { flashLog: [], now: 0, t0: 0 });
        for ( const f of p.frames ) if ( f.fig && morphAmt(e, f, g) > 0 ) morphedAll++;
      }
      { const ops = [];
        const fk = (w, h) => { const c = { width: w, height: h }; c.getContext = () => new Proxy({ gco: "source-over" }, { get: (t, k) => (k === "drawImage" ? () => ops.push([!!c.morph, t.gco]) : k === "getImageData" ? (x, y, ww, hh) => ({ data: new Uint8ClampedArray(ww * hh * 4).fill(200) }) : k === "createImageData" ? (ww, hh) => ({ data: new Uint8ClampedArray(ww * hh * 4) }) : k in t ? t[k] : () => {}), set: (t, k, v) => { if ( k === "globalCompositeOperation" ) t.gco = v; else t[k] = v; return true; } }); return c; };
        const s2 = fk(64, 64), sl2 = { src: s2, sx: 0, sy: 0, sw: 64, sh: 64, w: 60, h: 60, rot: 0 };
        const ee = { W: 1600, H: 900, cx: 800, cy: 450, hx: 775, hy: 450, R: 30, dir: 0.3, mag: 1.4, step: 4, kind: "hit", tone: TONES.hero, rimTone: "a", sil: sl2, figs: [{ role: "target", cx: 800, cy: 450, sil: sl2 }], local: null, redOk: false, makeCanvas: fk };
        const L = paintFigLayers(ee, { type: "fig", seed: 7, fig: "i", z: 1.55 });
        const mops = ops.filter((o) => o[0]);
        masked = mops.length > 3 && mops.at(-1)[1] === "destination-in";
        ok(L.length === 1 && Math.abs(L[0].x + L[0].size / 2 - 800) < 1e-6 && L[0].dx === 0 && L[0].dy === 0, "figures: SAKUGATOKEN a morphed figure's layer stays centred on its token");
      }
      ok(morphedAll > 100 && masked, `figures: SAKUGATOKEN the ladders morph their figures (${morphedAll} drawings) and a bent picture is cut by its own outline last (${masked})`);
    }
  }

  /* 4. the player on a fake browser: which figures take part on a seat (its own process: it replaces globals) */
  if ( !process.env.LETR_FIG_LIFE ) {
    const { spawnSync } = await import("node:child_process");
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--life"], { encoding: "utf8", env: { ...process.env, LETR_FIG_LIFE: "1" }, timeout: 120000 });
    for ( const l of (r.stdout ?? "").split("\n").filter((x) => x.startsWith("FAIL")) ) console.log(l);
    ok(r.status === 0, `figures life: ${(r.stdout ?? "").trim().split("\n").at(-1)} ${r.stderr ? r.stderr.slice(0, 400) : ""}`);
  }
}

async function life(ok) {
  const { setup } = await import("../testenv.mjs");
  const E = await setup();
  globalThis.HTMLCanvasElement = document.createElement("canvas").constructor;
  const { createImpact } = await import("./index.mjs");
  const board = document.createElement("div");
  document.getElementById = (id) => (id === "board" ? board : null);
  document.createElementNS = (ns, t) => { const el = document.createElement(t); el.querySelectorAll = () => [{ setAttribute() {} }, { setAttribute() {} }]; return el; };
  let started = true;
  canvas.app = { ...(canvas.app ?? {}), ticker: { get started() { return started; }, stop() { started = false; }, start() { started = true; } }, view: { getBoundingClientRect: () => ({ left: 0, top: 0 }) } };
  canvas.stage.scale.x = 1;
  const P = { enabled: true, motion: "full", flashes: true, photosafe: true };
  const I = createImpact({ get prefs() { return P; } }, { state: { flashLog: [] } });
  const tok = (id, x, y, more = {}) => {
    const t = E.addToken(id, x, y, 0, more.doc ?? {});
    const src = document.createElement("canvas"); src.width = 128; src.height = 128;
    t.mesh = { width: 100, height: 100, rotation: 0, scale: { x: more.flip ? -1 : 1, y: 1 }, texture: { baseTexture: { resource: { source: src } }, frame: { x: 0, y: 0, width: 128, height: 128 } } };
    t.visible = more.visible ?? true; t.w = 100; t.h = 100;
    return t;
  };
  const tgt = tok("t1", 1900, 1400), att = tok("a1", 1500, 1400), hid = tok("h1", 2200, 1400, { visible: false }), gmHid = tok("g1", 2100, 1600, { doc: { hidden: true } }), flip = tok("f1", 1700, 1600, { flip: true });
  let h = I.play({ kind: "crit", magnitude: 1.9, seed: 1, subject: tgt, from: att, also: [hid, gmHid, flip, tgt] });
  ok(h.alive, "figures life: an impact with figures starts");
  const roles = h.env.figs.map((g) => g.role + ":" + (g.id ?? "")).join(",");
  ok(roles === "target:t1,from:a1,also:f1", `figures life: the struck token, the attacker and the visible also-tokens take part, each once; a token this seat cannot see does not (${roles})`);
  ok(h.env.figs.find((g) => g.id === "f1")?.flipX === true, "figures life: a mirrored token is drawn mirrored");
  const tc = h.env.figs[0];
  ok(Math.abs(tc.cx - 750) < 1e-6 && Math.abs(tc.cy - 400) < 1e-6 && tc.sil.w === 100, `figures life: the struck figure stands at its own place and size (${tc.cx},${tc.cy} ${tc.sil.w})`);
  h.stop();
  /* a hidden attacker: no direction and no figure (its outline would tell where it stands) */
  att.visible = false;
  h = I.play({ kind: "crit", magnitude: 1.9, seed: 2, subject: tgt, from: att });
  ok(h.alive && h.env.figs.length === 1 && h.env.dir == null, "figures life: a hidden attacker gives neither a direction nor a figure"); h.stop();
  att.visible = true;
  /* a GM seat sees a GM-hidden token; a player seat must not */
  game.user.isGM = true;
  h = I.play({ kind: "crit", magnitude: 1.9, seed: 3, subject: tgt, also: [gmHid] }); ok(h.env.figs.some((g) => g.id === "g1"), "figures life: the GM's seat draws a GM-hidden token it sees"); h.stop();
  game.user.isGM = false;
  h = I.play({ kind: "crit", magnitude: 1.9, seed: 3, subject: tgt, also: [gmHid] }); ok(!h.env.figs.some((g) => g.id === "g1"), "figures life: a player's seat never draws a hidden token"); h.stop();
  /* the plan is the same on both seats (only the figures each may see differ): GM and player planned alike */
  { game.user.isGM = true; const a = I.plan({ kind: "ko", magnitude: 1.6, seed: "s", subject: tgt, from: gmHid }); game.user.isGM = false; const b = I.plan({ kind: "ko", magnitude: 1.6, seed: "s", subject: tgt, from: gmHid });
    ok(JSON.stringify(a.frames) === JSON.stringify(b.frames), "figures life: the GM's and a player's plans are the same drawings with the same figures' part"); }
  /* figures: false = none at all; the settings */
  h = I.play({ kind: "crit", magnitude: 1.9, seed: 4, subject: tgt, from: att, figures: false }); ok(h.env.figs.length === 0 && h.plan.frames.every((f) => !f.fig), "figures life: figures: false"); h.stop();
  P.flashes = false; h = I.play({ kind: "crit", magnitude: 1.9, seed: 5, subject: tgt, from: att }); ok(h.mode === "local" && h.plan.frames.every((f) => !f.fig || f.fig === "r"), "figures life: a seat without flashes (photosensitive) gets rims only"); h.stop(); P.flashes = true;
  P.motion = "reduced"; h = I.play({ kind: "crit", magnitude: 1.9, seed: 6, subject: tgt, from: att }); ok(h.mode === "static" && h.plan.frames.every((f) => !f.fig || f.fig === "r"), "figures life: reduced motion: the still drawing with rims"); h.stop(); P.motion = "full";
  await I.setMode("off"); ok(I.play({ kind: "crit", magnitude: 1.9, subject: tgt }).off, "figures life: off = nothing"); await I.setMode("full");
  /* IMPACT4: the figures sit on their own canvases and follow their tokens (the mesh's world transform: a knock-back, a fall) */
  { canvas.app.view = { clientWidth: 1600, clientHeight: 900, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }) };
    for ( const t of [tgt, att] ) t.mesh.worldTransform = { a: 1, b: 0, c: 0, d: 1, tx: t.x, ty: t.y };
    await E.tick(1500);
    h = I.play({ kind: "hit", magnitude: 1.9, seed: 21, subject: tgt, from: att });
    let seen = 0, moved = false;
    for ( let t = 0; t < h.plan.ms + 100; t += 16 ) {
      tgt.mesh.worldTransform = { a: Math.cos(0.2), b: Math.sin(0.2), c: -Math.sin(0.2), d: Math.cos(0.2), tx: tgt.x + 40, ty: tgt.y + 10 };
      await E.tick(16);
      const f = h.plan.frames[h.idx];
      for ( const L0 of f?.figEls ?? [] ) { seen++; if ( L0.g.role === "target" && /translate\(40\.0px,10\.0px\) rotate\(0\.2000rad\)/.test(L0.el.style.transform) ) moved = true; }
    }
    ok(seen > 0, "figures life: the figures are drawn on their own canvases in the full mode");
    ok(moved, "figures life: the struck figure follows its token (moved 40,10 px and turned 0.2 rad with it)");
    ok(!h.alive && document.body.children.flatMap((r) => r.children ?? []).length === 0, "figures life: the figure canvases are gone after the impact");
    tgt.mesh.worldTransform = { a: 1, b: 0, c: 0, d: 1, tx: tgt.x, ty: tgt.y };
    P.flashes = false; h = I.play({ kind: "hit", magnitude: 1.9, seed: 22, subject: tgt, from: att });
    ok(h.env.figLayers === false, "figures life: the gentle panel paints its figures inside its own clip (no layers)"); h.stop(); P.flashes = true;
    await E.tick(1500); }
  /* runs and leaves nothing */
  await E.tick(1500);
  h = I.play({ kind: "crit", magnitude: 1.9, seed: 7, subject: tgt, from: att, also: [flip] });
  for ( let t = 0; t < h.plan.ms + 100; t += 16 ) await E.tick(16);
  ok(!h.alive && (await h.finished) === "done" && started && document.body.children.flatMap((r) => r.children ?? []).length === 0, "figures life: a critical with three figures plays out and leaves nothing");
  /* CRITFREEZE: a blow named ahead (I.warmFor: its instant not known yet) has its figures' arts worked out one piece per idle moment;
     nothing is shown, painted or counted; the play that follows queues no art job (without the naming it queues some) and plans the same */
  { await E.tick(1500);
    const kidsNow = () => document.body.children.flatMap((r) => r.children ?? []).length;
    /* (the fake page's pictures are empty: for this block every new canvas reads back a painted disc, so the figures have art to work out) */
    const mk0 = document.createElement;
    document.createElement = (t) => { const el = mk0.call(document, t);
      if ( t === "canvas" ) el.getContext("2d").createImageData = (w, h) => ({ data: new Uint8ClampedArray(Math.max(0, w * h * 4) | 0) });
      if ( t === "canvas" ) el.getContext("2d").getImageData = (x, y, w, h) => { const d = new Uint8ClampedArray(Math.max(0, w * h * 4) | 0);
        for ( let j = 0; j < h; j++ ) for ( let i = 0; i < w; i++ ) if ( Math.hypot(i - w / 2, j - h / 2) < Math.min(w, h) * 0.45 ) { const o = (j * w + i) * 4; d[o] = (i * 7 + j * 3) & 255; d[o + 1] = (i * 2 + j * 5) & 255; d[o + 2] = (i + j * 9) & 255; d[o + 3] = 255; }
        return { data: d }; };
      return el; };
    const c1 = tok("c1", 1900, 1000), c2 = tok("c2", 1500, 1000), w1 = tok("w1", 1900, 1000), w2 = tok("w2", 1500, 1000);
    /* (ANIME: since 1.9.45 no kind paints palette figures any more; a caller's own list of drawings still may, Talking Heads does) */ const old = [["lines", "k"], ["window", "o"], ["slam", "o"], ["fig", "i"], ["fig", "p"], ["fig", "h"], ["cracks", "n"], ["ring", "r"], ["fade", "r"]].map(([type, fig]) => ({ type, fig, stop: type === "fig" }));
    const cold = I.play({ kind: "landing", frames: old, magnitude: 1.9, seed: 8, subject: c1, from: c2 }); const coldJobs = cold.jobN, coldPlan = JSON.stringify(cold.plan.frames.map((f) => [f.type, f.fig, f.seed, f.at, f.ms])); cold.stop();
    await E.tick(600);
    const flashes0 = I.stats.played, done0 = I.stats.warmFor ?? 0;
    const n = I.warmFor({ kind: "landing", frames: old, magnitude: 1.9, seed: 8, subject: w1, from: w2 });
    ok(n >= 2 && kidsNow() === 0 && (I.stats.warmFor ?? 0) === done0, `figures life: warmFor queues its work and does none of it in the call (${n} pieces, ${kidsNow()} elements)`);
    let most = 0, last = I.stats.warmFor ?? 0;
    for ( let t = 0; t < 3000; t += 16 ) { await E.tick(16); const d = (I.stats.warmFor ?? 0) - last; last += d; if ( d > most ) most = d; }
    ok((I.stats.warmFor ?? 0) - done0 >= n && most === 1, `figures life: the named blow's art is worked out one piece per idle moment (${(I.stats.warmFor ?? 0) - done0} pieces, ${most} at most at once)`);
    ok(kidsNow() === 0 && I.stats.played === flashes0, "figures life: warmFor shows nothing and counts no impact");
    const hw = I.play({ kind: "landing", frames: old, magnitude: 1.9, seed: 8, subject: w1, from: w2 });
    ok(coldJobs >= 3 && hw.jobN === 0, `figures life: after warmFor the play queues no art job (${hw.jobN}; without it ${coldJobs})`);
    ok(JSON.stringify(hw.plan.frames.map((f) => [f.type, f.fig, f.seed, f.at, f.ms])) === coldPlan, "figures life: the play after warmFor plans the very same drawings");
    hw.stop(); await E.tick(600);
    await I.setMode("off"); ok(I.warmFor({ kind: "crit", magnitude: 1.9, seed: 9, subject: w1, from: w2 }) === 0, "figures life: warmFor with impact frames off = nothing"); await I.setMode("full");
    let threw = false; try { I.warmFor(); I.warmFor(null); I.warmFor({ subject: { destroyed: true } }); } catch { threw = true; }
    ok(!threw, "figures life: warmFor without a blow to name does not throw");
    await E.tick(1500);
    document.createElement = mk0; }
}

if ( process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href ) {
  let n = 0, failed = 0;
  const ok = (c, msg) => { n++; if ( !c ) { failed++; console.log("FAIL", msg); } };
  if ( process.argv.includes("--life") ) await life(ok); else await run(ok);
  console.log(`impact figures${process.argv.includes("--life") ? " life" : ""}: ${n} checks, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
