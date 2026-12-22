/* LETR impact frames: the hand-drawn critical (ANIME, 1.9.43), its pure part: what every drawing's picture is made of at any instant.
   No DOM, no Foundry, no WebGL: the same plan, seed and instant give the same numbers on every seat. anime-gl.mjs draws them.

   One cut (the owner's approved film, 2026-12-21): TENSION (`wind`: the picture is drawn in to the point of the blow, it dims, the striker
   draws back and goes) -> the contact as full-view black-and-white DRAWINGS (`crack`: black, one crack of light; `flare` x2: the blow is a
   lamp, both figures throw their shadows; `hold`: a white slash through both, STILL) -> `nega`: the negative -> RECOIL (`recoil`: the wave
   leaves the point, the frame rings and settles, the colour comes back). No stars, no halftone, no splashes, no rings, no coloured rims.
   A drawing over the flash budget becomes `jolt`: the shove and the distortion alone, the scene's light untouched. */
import { TICK } from "./plan.mjs";

const cl = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), mix = (a, b, k) => a + (b - a) * k;
const outQ = (k) => 1 - (1 - cl(k)) ** 4, inC = (k) => cl(k) ** 3, io = (k) => { k = cl(k); return k * k * (3 - 2 * k); };

/* the drawings whose ink is laid down once per blow: [strokes: count, first radius, last radius, width, id, density] x2 (px of a 900 px high
   view round a figure of 140 px; anime-gl scales them) */
export const FIELDS = {
  crack: { mode: 1, sets: [] },
  flareA: { mode: 2, draw: 0, sets: [[34, 300, 760, 34, 2, 0.62], [120, 240, 800, 7, 3, 0.5]] },
  flareB: { mode: 2, draw: 1, sets: [[34, 300, 760, 34, 12, 0.62], [120, 240, 800, 7, 13, 0.5]] },
  hold: { mode: 3, sets: [[64, 210, 620, 9, 5, 0.42]] },
  nega: { mode: 4, sets: [[26, 230, 620, 52, 21, 0.72], [96, 200, 720, 8, 22, 0.55]] },
  cut: { mode: 6, sets: [] },
  mindA: { mode: 5, draw: 0, sets: [] },
  mindB: { mode: 5, draw: 1, sets: [] },
  coreA: { mode: 7, sets: [] },
  blazeA: { mode: 8, draw: 0, sets: [[40, 300, 660, 30, 32, 0.6], [150, 250, 760, 6, 33, 0.5]] },
  blazeB: { mode: 8, draw: 1, sets: [[40, 300, 660, 30, 42, 0.6], [150, 250, 760, 6, 43, 0.5]] },
  thumpD: { mode: 8, draw: 0, sets: [[52, 96, 300, 20, 52, 0.7], [170, 90, 420, 5, 53, 0.55]] },
  thumpA: { mode: 8, draw: 0, sets: [[46, 110, 420, 26, 62, 0.72], [160, 100, 520, 6, 63, 0.55]] },
  thumpB: { mode: 8, draw: 1, sets: [[46, 110, 420, 26, 72, 0.72], [160, 100, 520, 6, 73, 0.55]] },
  windA: { mode: 0, sets: [[110, 430, 1100, 7, 8, 0.55]] },
  windB: { mode: 0, sets: [[110, 430, 1100, 7, 9, 0.55]] }
};
/* the picture of a drawing: which field, which composition (1 crack, 2 flare, 3 hold, 4 nega), 0 = the live scene; bare = no thrown shadows */
export const lookOf = (f, i, kind) => f.type === "core" ? { mode: 5, field: kind === "landing" ? "thumpD" : "coreA" }
  : f.type === "blaze" ? { mode: 6, field: (kind === "landing" ? "thump" : "blaze") + (i % 2 ? "B" : "A") } : f.type === "nova" ? { mode: 7, field: "nega" } : f.type === "crack" ? { mode: 1, field: "crack" } : f.type === "flare" ? { mode: 2, field: i % 2 ? "flareB" : "flareA" }
  : f.type === "cut" ? { mode: 3, field: "cut", bare: true } : f.type === "mind" ? { mode: 4, field: i % 2 ? "mindB" : "mindA", bare: true } : f.type === "wave" ? { mode: 2, field: i % 2 ? "mindB" : "mindA", bare: true }
  : f.type === "hold" ? { mode: 3, field: "hold" } : f.type === "nega" ? { mode: 4, field: "nega" } : { mode: 0, field: null };
export const ANIME = new Set(["wind", "crack", "flare", "hold", "nega", "recoil", "jolt", "cut", "mind", "wave", "ripple", "core", "blaze", "nova"]);
/* 1.9.45: how far a blast's drawings reach (px on this screen) from its radius there: the size is read from the picture itself. A grenade's
   light ends a few radii out and the table goes on round it; a bomb's fills an ordinary view; the meteor's always does. Past it the scene stays
   live. R = the blast's radius px, W, H the view -> px */
const REACH = [3.4, 3.6, 5, 7.2, 9, 12];
export const areaKind = (kind) => kind === "blast" || kind === "landing";
export function reachOf(step, R, W, H) { const d = Math.hypot(W, H), r = Math.max(R || 0, 0.02 * Math.min(W, H)) * REACH[step]; return step >= 5 ? Math.max(r, d) : Math.min(r, d * 1.4); }
export const isAnime = (plan) => plan.frames.some((f) => ANIME.has(f.type));

/* where drawing i stands in its phase: a phase = the run of the same type (wind, recoil), ms from its start and its whole length */
export function phaseOf(frames, i, tInFrame) {
  let a = 0, b = 0;
  for ( let j = i - 1; j >= 0 && frames[j].type === frames[i].type; j-- ) a += frames[j].ticks;
  for ( let j = i; j < frames.length && frames[j].type === frames[i].type; j++ ) b += frames[j].ticks;
  return { t: a * TICK + tInFrame, ms: (a + b) * TICK };
}
/* how far everything moves and bends, by strength (0..2): the critical's range (1.1 and up) as approved; below it falls off fast, a graze is a
   third of a blow */
export const ampOf = (mag) => (mag >= 1.1 ? 0.72 + 0.28 * cl(mag / 1.6, 0, 1.25) : 0.2 + 0.7125 * Math.pow(cl(mag, 0, 1.1) / 1.1, 1.3));
/* what a kind does with the same recoil: a shot splits the colours and shoves little, a blade slips the picture along its line */
const WAY = { shock: { shove: 0.55, split: 2.1, stretch: 0.6, slip: 0 }, slash: { shove: 0.5, split: 0.7, stretch: 0.3, slip: 1 }, blast: { shove: 0.9, split: 0.8, stretch: 0, slip: 0, wave: 1.2, wide: 1.3 }, landing: { shove: 1.1, split: 0.5, stretch: 0, slip: 0, wave: 1.15, wide: 1.2 } }, PLAIN = { shove: 1, split: 1, stretch: 1, slip: 0 };
/* the camera and the bodies at an instant. S = { D: [x, y] (the blow's direction), k (px scale of the view and the figures), mag, RT, RA (the
   radii of the struck figure and the striker, px; 0 = none), gap (px between their edges) }
   -> { shove, zoom, pinch, ringR, ringA, ringW, stretch, sat, dim, ink, split, bend, turn, sT, sA } (sT / sA = how far the struck figure and
   the striker are moved along the blow; they keep their size) */
export function poseAt(type, ph, S, frameSeedI = 0) {
  const { D, k, RT, RA } = S, M = ampOf(S.mag), way = WAY[S.kind] ?? PLAIN, still = S.kind === "stress" || S.kind === "word" || areaKind(S.kind), big = S.big ?? 1, push = S.calmShove ? 0 : 1;   // big: the share of the view a blast takes (what moves the whole view goes by it)
  const lunge = still ? 0 : Math.min(RA * 0.5, Math.max(0, S.gap ?? 0));
  const u = { shove: [0, 0], zoom: 1, pinch: 0, ringR: -9999, ringA: 0, ringW: 120 * k, stretch: 0, sat: 1, dim: 0, ink: 0, split: 0, bend: 0, turn: 0, sT: 0, sA: 0, slip: 0, rip: [0, 1, 0, 1] };
  const along = (v, side = 0) => [D[0] * v - D[1] * side, D[1] * v + D[0] * side];
  if ( type === "wind" ) {
    const q = cl(ph.t / ph.ms);
    const back = Math.sin(cl(q / 0.62) * Math.PI / 2), go = inC((q - 0.55) / 0.45);
    u.sA = still ? 0 : mix(-0.34 * RA * back, lunge, go);
    u.pinch = (0.34 * inC(q) + 0.05 * io(q)) * M; u.dim = 0.5 * Math.min(1, M) * io(q * 1.2); u.sat = 1 - 0.75 * io(q); u.ink = cl((q - 0.35) / 0.65);
    return u;
  }
  if ( type === "ripple" ) {   // the figure stands still, the picture goes in waves round it and calms down
    const q = cl(ph.t / ph.ms), a = (1 - io(q)) * Math.min(1, ph.t / 40 + 0.35);
    u.rip = [(S.kind === "stress" ? 38 : 30) * k * Math.max(M, 0.5) * a, mix(26, 40, q), (S.inward ? -1 : 1) * ph.t / 1000 * 2 * Math.PI * 5.5, 620]; u.split = 9 * k * M * a; u.zoom = 1 + 0.03 * M * a;
    if ( S.kind === "stress" ) { u.sat = 0.25 + 0.75 * io(q * 1.1); u.dim = 0.3 * Math.min(1, M) * a; }
    return u;
  }
  if ( type === "recoil" || type === "jolt" ) {
    const r = ph.t, s = r / 1000, fade = Math.min(170, ph.ms * 0.7), end = 1 - io((r - ph.ms + fade) / fade), w = outQ(r / Math.min(430, ph.ms));   // a short recoil is over in its own time, never cut off
    u.ringR = (150 + 1350 * w) * k; u.ringA = 92 * (way.wave ?? 1) * k * M * (1 - io(r / Math.min(400, ph.ms))); u.ringW = (90 + 170 * w) * k * (way.wide ?? 1);
    if ( way.wide ) {   // a wave from a point: it takes the whole recoil to cross the view and crosses everybody standing there, so it bends them and never folds them
      const q = cl(ph.t / ph.ms), v = Math.pow(q, 0.72); u.ringR = (130 + 1120 * v) * k; u.ringW = (115 + 170 * v) * k;
      u.ringA = Math.min(128 * way.wave * k * M * (1 - io((q - 0.35) / 0.65)), 0.56 * u.ringW);
    }
    u.stretch = 0.2 * way.stretch * M * Math.exp(-s * 14) * end; u.split = 13 * way.split * k * M * Math.exp(-s * 12) * end;
    if ( type === "recoil" ) u.sat = io((r + 30) / 170);
    if ( way.slip ) u.slip = 30 * k * M * Math.exp(-s * 9) * end;
    const a = 34 * way.shove * push * big * k * M * Math.exp(-s * 9.5) * end;
    u.shove = along(a * Math.cos(s * 2 * Math.PI * 11), a * 0.35 * Math.sin(s * 2 * Math.PI * 7.3));
    u.zoom = 1 + 0.06 * M * big * Math.exp(-s * 11) * end;
    const out = Math.min(60, ph.ms * 0.3), back = (from, most) => 1 - io((r - from) / Math.max(1, Math.min(most, ph.ms - from - 8)));
    u.sT = still ? 0 : RT * 0.5 * M * (r < out ? mix(0.1, 1, outQ(r / out)) : back(out, 420));
    u.bend = still ? 0 : 17 / 70 * RT * Math.min(1, M * 1.1) * Math.exp(-s * 13) * Math.cos(s * 40) * end;
    u.sA = lunge * back(Math.min(40, ph.ms * 0.2), 380);
    return u;
  }
  /* the drawings: each stands in its own place, as a hand would set them */
  const T = { crack: [0, 1], flare: frameSeedI % 2 ? [-16, 1.02] : [30, 1.05], hold: [9, 1.035], nega: [40, 1.06], cut: [0, 1.03], mind: [0, frameSeedI % 2 ? 1.05 : 1.02], wave: [0, 1.03], core: [0, 1], blaze: [frameSeedI % 2 ? -10 : 14, frameSeedI % 2 ? 1.02 : 1.05], nova: [0, 1.07] }[type] ?? [0, 1];
  u.shove = along(T[0] * k * M * (areaKind(S.kind) ? push * big : 1)); u.zoom = 1 + (T[1] - 1) * M; u.sA = lunge;
  if ( type === "cut" ) { u.slip = 16 * k * M; u.sT = 0.06 * RT; return u; }
  if ( still ) return u;
  u.sT = type === "crack" ? 0 : 0.1 * RT; u.turn = type === "crack" ? 0 : 0.1; u.bend = (type === "crack" ? 6 : 17) / 70 * RT;
  return u;
}
