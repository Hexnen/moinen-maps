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
  windA: { mode: 0, sets: [[110, 430, 1100, 7, 8, 0.55]] },
  windB: { mode: 0, sets: [[110, 430, 1100, 7, 9, 0.55]] }
};
/* the picture of a drawing: which field, which composition (1 crack, 2 flare, 3 hold, 4 nega), 0 = the live scene */
export const lookOf = (f, i) => f.type === "crack" ? { mode: 1, field: "crack" } : f.type === "flare" ? { mode: 2, field: i % 2 ? "flareB" : "flareA" }
  : f.type === "hold" ? { mode: 3, field: "hold" } : f.type === "nega" ? { mode: 4, field: "nega" } : { mode: 0, field: null };
export const ANIME = new Set(["wind", "crack", "flare", "hold", "nega", "recoil", "jolt"]);
export const isAnime = (plan) => plan.frames.some((f) => ANIME.has(f.type));

/* where drawing i stands in its phase: a phase = the run of the same type (wind, recoil), ms from its start and its whole length */
export function phaseOf(frames, i, tInFrame) {
  let a = 0, b = 0;
  for ( let j = i - 1; j >= 0 && frames[j].type === frames[i].type; j-- ) a += frames[j].ticks;
  for ( let j = i; j < frames.length && frames[j].type === frames[i].type; j++ ) b += frames[j].ticks;
  return { t: a * TICK + tInFrame, ms: (a + b) * TICK };
}
/* the camera and the bodies at an instant. S = { D: [x, y] (the blow's direction), k (px scale of the view and the figures), mag, RT, RA (the
   radii of the struck figure and the striker, px; 0 = none), gap (px between their edges) }
   -> { shove, zoom, pinch, ringR, ringA, ringW, stretch, sat, dim, ink, split, bend, turn, sT, sA } (sT / sA = how far the struck figure and
   the striker are moved along the blow; they keep their size) */
export function poseAt(type, ph, S, frameSeedI = 0) {
  const { D, k, RT, RA } = S, M = 0.72 + 0.28 * cl(S.mag / 1.6, 0, 1.25);
  const lunge = Math.min(RA * 0.5, Math.max(0, S.gap ?? 0));
  const u = { shove: [0, 0], zoom: 1, pinch: 0, ringR: -9999, ringA: 0, ringW: 120 * k, stretch: 0, sat: 1, dim: 0, ink: 0, split: 0, bend: 0, turn: 0, sT: 0, sA: 0 };
  const along = (v, side = 0) => [D[0] * v - D[1] * side, D[1] * v + D[0] * side];
  if ( type === "wind" ) {
    const q = cl(ph.t / ph.ms);
    const back = Math.sin(cl(q / 0.62) * Math.PI / 2), go = inC((q - 0.55) / 0.45);
    u.sA = mix(-0.34 * RA * back, lunge, go);
    u.pinch = (0.34 * inC(q) + 0.05 * io(q)) * M; u.dim = 0.5 * io(q * 1.2); u.sat = 1 - 0.75 * io(q); u.ink = cl((q - 0.35) / 0.65);
    return u;
  }
  if ( type === "recoil" || type === "jolt" ) {
    const r = ph.t, s = r / 1000, end = 1 - io((r - ph.ms + 170) / 170), w = outQ(r / 430);
    u.ringR = (150 + 1350 * w) * k; u.ringA = 92 * k * M * (1 - io(r / 400)); u.ringW = (90 + 170 * w) * k;
    u.stretch = 0.2 * M * Math.exp(-s * 14) * end; u.split = 13 * k * M * Math.exp(-s * 12) * end;
    if ( type === "recoil" ) u.sat = io((r + 30) / 170);
    const a = 34 * k * M * Math.exp(-s * 9.5) * end;
    u.shove = along(a * Math.cos(s * 2 * Math.PI * 11), a * 0.35 * Math.sin(s * 2 * Math.PI * 7.3));
    u.zoom = 1 + 0.06 * M * Math.exp(-s * 11) * end;
    u.sT = RT * 0.5 * M * (r < 60 ? mix(0.1, 1, outQ(r / 60)) : 1 - io((r - 60) / Math.max(120, Math.min(420, ph.ms - 80))));
    u.bend = 17 / 70 * RT * Math.exp(-s * 13) * Math.cos(s * 40) * end;
    u.sA = lunge * (1 - io((r - 40) / Math.max(120, Math.min(380, ph.ms - 60))));
    return u;
  }
  /* the drawings: each stands in its own place, as a hand would set them */
  const T = { crack: [0, 1], flare: frameSeedI % 2 ? [-16, 1.02] : [30, 1.05], hold: [9, 1.035], nega: [40, 1.06] }[type] ?? [0, 1];
  u.shove = along(T[0] * k * M); u.zoom = 1 + (T[1] - 1) * M; u.sA = lunge;
  u.sT = type === "crack" ? 0 : 0.1 * RT; u.turn = type === "crack" ? 0 : 0.1; u.bend = (type === "crack" ? 6 : 17) / 70 * RT;
  return u;
}
