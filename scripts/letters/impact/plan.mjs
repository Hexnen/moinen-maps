/* LETR impact frames, the pure part: what an impact IS (a few drawings on the engine's 24-tick clock), how one is chosen from the
   kind of blow, its strength and a seed, and what this client is allowed to see of it (photosensitivity, reduced motion).
   No DOM, no Foundry: the same call with the same seed gives the same plan on every client; only `safety()` differs per client. */
import { rng, hash } from "../rng.mjs";

export const TICK = 1000 / 24;
export const INK = "#0b0b10", PAPER = "#fffdf2";

/* ---------- the limits (stated in impact/README.md "Safety") ---------- */
export const LIMITS = {
  /* IMPACT4 (1.9.21, the owner: «jeden rzut i animacja na kilka minut»: an impact is a rare show the whole table watches): the strongest
     rungs are a short hand-animated cut of up to a second. Not a photosensitivity limit (those are the flash, area and red rows below,
     unchanged): a longer cut holds drawings and moves ink, it adds no flash */
  maxTicks: 24,          // an impact never lasts longer than this (1000 ms; 1.9.20: 12 = 500 ms), whatever a caller lists
  maxFrameTicks: 4,      // one drawing stays at most this long
  maxStopTicks: 8,       // hit-stop (the scene held still) per impact, in ticks (333 ms; 1.9.20: 4)
  fullPerImpact: 2,      // photosafe: FLASH drawings per impact (full-field frames AND drawings that change the scene's brightness)
  fullPerSec: 2,         // photosafe: flash drawings per rolling second on this client, counted in the SAME log as the words' flash frames
  windowMs: 1000,
  localArea: 0.2,        // the gentle variant (and a local change of the scene) stays inside a panel of at most this share of the viewport
  figArea: 0.025,        // IMPACT3: the figures' own art may change brightness (negative, posterised, inked) only while all of them together
                         // cover at most this share of the view (WCAG 2.3.1's small safe area is 21 824 px of 1024 x 768 = 2.78 %).
                         // IMPACT5 (1.9.23): no longer the rule on any seat (the gentle and still seats show rims only; ordinary seats: figAreaOpen)
  /* IMPACT5 (1.9.23, the owner on the 2.5 % limit for ordinary seats: «Poluzuj»): on an ORDINARY seat the figures (enlarged into a cut-in,
     their art negative / posterised / inked) may change the brightness of at most this share of the short side SQUARED (min(W, H)^2, never
     more than this share of the view) per drawing, counted at their largest possible size so every seat decides alike at any zoom. The
     scene's flash rationing (fullPerImpact, fullPerSec, redArea) is unchanged for everyone; photosensitive (gentle) seats keep the rims
     only and reduced-motion seats one still drawing, exactly as before */
  figAreaOpen: 0.25,
  cutMax: 0.44,          // IMPACT5: the cut-in's star figure is never drawn larger than this share of the view's short side (others: cutMaxOther)
  cutMaxOther: 0.16,
  /* SAKUGATOKEN (1.9.27, the owner: what belongs to a token stays on the token and its close surroundings, the whole screen carries only the
     flash and the effects, and the token does not get bigger): the scale every figure is drawn at, on every drawing and every seat. cutMax /
     cutMaxOther are since then only the size a figure is COUNTED at for the brightness share above (zoom-independent, so every seat still
     decides alike); nothing is drawn at them */
  figScale: 1,
  /* SAKUGATOKEN (1.9.27, the same rulings, «na żetonie i bliskich okolicach», «naklejki spoko ale ze smakiem»): the ink pasted on for a
     struck TOKEN (stars, splashes, rings and what they throw, halftone, puffs, cracks, flares, echoes, the local black-and-white panel) stays
     inside a disc round the token's centre of nearK x its radius (one token width beyond its edge), at least nearMin of the view's short side
     at a far zoom so it still reads. The full-field frames, the speed and focus lines, the tear, the colour split and the frame punch are the
     screen's (the flash and the effects) and keep their reach. A subject that is no token (a word, a point of the map) is not bound */
  nearK: 3,
  nearMin: 0.05,
  /* SAKUGATOKEN («raczej wolałbym morfowanie niż naklejki»): the figure itself deforms on the drawings of the contact and the hold (`z`,
     `cu`): its picture ripples INSIDE its own outline along the blow (rows shifted by at most morphMax of its width), so it never gets
     bigger and the token under it never shows */
  morphMax: 0.13,
  redArea: 0.01,         // photosafe: saturated red covers at most this share of any drawing (WCAG 2.3.1 "red flash")
  punchMax: 0.022,       // the frame punch moves the scene by at most this share of the viewport (and never past its own zoom margin)
  chromaMax: 0.012,      // chromatic split: plate offset as a share of the viewport's short side
  galleryTicks: 48       // I.show(): a single frame held for looking at, at most this long (2 s)
};

/* ---------- colour pairs (accent, second accent); ink and paper are fixed ---------- */
export const TONES = {
  hero:  { a: "#ffd400", b: "#19a8ff" },   // the comic's yellow and blue
  fire:  { a: "#ff7a1a", b: "#ffd400" },
  blood: { a: "#e3202a", b: "#ffd400" },
  volt:  { a: "#19c3ff", b: "#fff36b" },
  toxic: { a: "#8fe01f", b: "#ffd400" },
  void:  { a: "#7258ff", b: "#19c3ff" },   // ENGPINK 1.9.22: blue-violet (was #b04cff, in the pink band; the lettering violet)
  dust:  { a: "#e9c98a", b: "#ffffff" }
};
/* saturated red (WCAG 2.3.1 counts R / (R + G + B) >= 0.8 as saturated red; the guard is stricter: 0.7, plus the bright reds of the
   first build). Under the guard such a colour is drawn as SAFE_RED, a deep crimson under the line (0.63), so blood stays blood. */
const RED = /^#(e|f)[0-9a-f][0-4][0-9a-f][0-4][0-9a-f]$/i;
export const SAFE_RED = "#b02840";
function rgbOf(c) {
  const s = String(c ?? "").trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if ( m ) return [...m[1]].map((h) => parseInt(h + h, 16));
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if ( m ) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s);
  if ( m ) return [m[1], m[2], m[3]].map(Number);
  return null;
}
export function isRed(c) {
  if ( RED.test(String(c ?? "")) ) return true;
  const v = rgbOf(c);
  if ( !v ) return false;
  const sum = v[0] + v[1] + v[2];
  return sum > 0 && v[0] / sum >= 0.7;
}
export const safeColor = (c) => (isRed(c) ? SAFE_RED : c);

/* ---------- frame types ----------
   full  = the drawing changes most of the picture's brightness (a flash frame for the guard)
   cls   = what it does to the picture: "dark" | "light" | "inv" (the scene inverted) | "scene" (the scene stays, ink over it)
   safe  = the frame shown instead when a full frame is not allowed
   back  = what happens to the scene behind the ink: null | "bw" | "bwinv" | "chroma" | "split" (one side inverted)
   local = the scene's change stays inside a jagged panel round the subject (at most LIMITS.localArea of the view)
   A drawing whose `back` changes the scene's brightness (bw, bwinv, split) is a FLASH for the guard, local or not (isFlash).
   The ink of each type is drawn by draw.mjs (same names). */
export const FRAMES = {
  pop:     { full: false, cls: "scene", back: null,     pl: "Błysk-gwiazda w miejscu ciosu", en: "Burst star at the point of the blow" },
  splat:   { full: false, cls: "scene", back: null,     pl: "Rozbryzg tuszu", en: "Ink splash" },
  lines:   { full: false, cls: "scene", back: null,     pl: "Linie pędu / skupienia", en: "Speed / focus lines" },
  ink:     { full: false, cls: "scene", back: "bw",     local: true, pl: "Kadr czarno-biały wokół ciosu", en: "A black-and-white panel round the blow" },
  slam:    { full: true,  cls: "inv",   back: "bwinv",  safe: "ink",   pl: "Negatyw czarno-biały", en: "Inverted black-and-white slam" },
  shadow:  { full: true,  cls: "dark",  back: null,     safe: "pop",   pl: "Czarny kadr, jasna sylwetka", en: "Black frame, light silhouette" },
  glare:   { full: true,  cls: "light", back: null,     safe: "lines", pl: "Biały kadr, czarna sylwetka", en: "White frame, black silhouette" },
  swap:    { full: true,  cls: "light", back: null,     safe: "dots",  pl: "Kadr w kolorze, sylwetka w tuszu", en: "Colour frame, ink silhouette" },
  window:  { full: true,  cls: "dark",  back: "bwinv",  safe: "pop",   pl: "Czarny kadr z wyrwą na scenę", en: "Black frame with a torn window on the scene" },
  smear:   { full: false, cls: "scene", back: null,     pl: "Smuga sylwetki", en: "Smear of the silhouette" },
  tear:    { full: true,  cls: "inv",   back: "split",  safe: "rip",   pl: "Rozdarcie kadru", en: "The frame torn in two" },
  rip:     { full: false, cls: "scene", back: null,     pl: "Cięcie przez kadr", en: "A cut across the frame" },
  dots:    { full: false, cls: "scene", back: null,     pl: "Raster i gwiazda", en: "Halftone and star" },
  shatter: { full: false, cls: "scene", back: "bw",     local: true, pl: "Pęknięcia i odłamki", en: "Cracks and shards" },
  chroma:  { full: false, cls: "scene", back: "chroma", pl: "Rozszczepienie barw", en: "Chromatic split" },
  ring:    { full: false, cls: "scene", back: null,     pl: "Pierścień uderzenia", en: "Shock ring" },
  /* IMPACT3 (1.9.20): the figures themselves in the impact frame (their own art inverted / posterised / inked / in its own colours,
     a rim of light on their true outline, flares thrown off the contact, the struck one's knock-back echoes); the scene untouched */
  fig:     { full: false, cls: "scene", back: null,     pl: "Postacie w klatce uderzenia", en: "The figures in the impact frame" },
  cracks:  { full: false, cls: "scene", back: null,     pl: "Pęknięcia (bez zmiany sceny)", en: "Cracks (the scene untouched)" },
  fade:    { full: false, cls: "scene", back: null,     pl: "Ślad (ostatnia klatka)", en: "Residue (last drawing)" },
  rest:    { full: false, cls: "scene", back: null,     pl: "Pauza (nic)", en: "A beat of nothing" },
  /* ANIME (1.9.43): the hand-drawn critical (anime.mjs, anime-gl.mjs: brush ink, silhouettes and a real distortion, on a WebGL canvas).
     twin = the 2D drawing a seat shows instead when its graphics card cannot (or not yet), on the same ticks; calm = the drawing of the
     gentle variant (photosensitive, gentle, local seats). carry = the drawing goes on in the light the one before it brought (white after
     white): no new flash, and it falls together with the drawing that opened it when the guard refuses that one */
  wind:    { full: false, cls: "scene", back: null,     twin: "lines",  calm: "lines", pl: "Napięcie (obraz wciągany w punkt ciosu)", en: "Tension (the picture drawn in to the blow)" },
  crack:   { full: true,  cls: "dark",  back: null,     safe: "jolt", twin: "shadow", calm: "ink",  pl: "Czerń i pęknięcie światła", en: "Black, one crack of light" },
  flare:   { full: true,  cls: "light", back: null,     safe: "jolt", twin: "glare",  calm: "fig",  carries: true, pl: "Pod światło, rzucone cienie", en: "Backlit, thrown shadows" },
  hold:    { full: true,  cls: "light", back: null,     safe: "jolt", twin: "glare",  calm: "fig",  carries: true, pl: "Bezruch, biała smuga", en: "Stillness, a white slash" },
  nega:    { full: true,  cls: "inv",   back: null,     safe: "jolt", twin: "slam",   calm: "dots", pl: "Błękitny negatyw", en: "Blue negative" },
  /* 1.9.44: the rest of the family. cut = a blade's drawing (one thin white line through the view, the two sides slipped along it); mind = the
     negative with brush waves round the figure instead of a blow's streaks (stress); wave = the same waves in ink on white (a challenge
     overcome); ripple = the live scene in waves round the figure, which stands still in them */
  cut:     { full: true,  cls: "dark",  back: null,     safe: "jolt", twin: "shadow", calm: "rip",  carries: true, pl: "Czerń rozcięta jedną linią", en: "Black, cut by one line" },
  mind:    { full: true,  cls: "inv",   back: null,     safe: "ripple", twin: "slam", calm: "dots", carries: "same", pl: "Negatyw z falami", en: "Negative in waves" },
  wave:    { full: true,  cls: "light", back: null,     safe: "ripple", twin: "glare", calm: "ring", carries: "same", pl: "Fale tuszu na bieli", en: "Ink waves on white" },
  ripple:  { full: false, cls: "scene", back: null,     twin: "ring",  calm: "ring",  pl: "Fale na obrazie", en: "The picture in waves" },
  /* 1.9.45: the blast and the landing. No pair in them: the point itself is the lamp. core = black, the ball of light and its rays; blaze = the
     light over everything, every figure and the map's own darks thrown away from the point; nova = the same in the negative. They reach as
     far as the blast does (anime.mjs reachOf): past that the live scene stays */
  core:    { full: true,  cls: "dark",  back: null,     safe: "jolt", twin: "shadow", calm: "lines", pl: "Czerń i kula światła", en: "Black, a ball of light" },
  blaze:   { full: true,  cls: "light", back: null,     safe: "jolt", twin: "glare",  calm: "lines", carries: true, pl: "Światło wybuchu, cienie na zewnątrz", en: "The blast's light, shadows thrown outward" },
  nova:    { full: true,  cls: "inv",   back: null,     safe: "jolt", twin: "slam",   calm: "ring", pl: "Błękitny negatyw wybuchu", en: "The blast's blue negative" },
  recoil:  { full: false, cls: "scene", back: null,     twin: "ring",  calm: "ring",  pl: "Odrzut (fala, drżenie kadru)", en: "Recoil (the wave, the frame rings)" },
  jolt:    { full: false, cls: "scene", back: null,     twin: "fig",   calm: "fig",   pl: "Szarpnięcie bez błysku", en: "A jolt without a flash" }
};
export const FRAME_IDS = Object.keys(FRAMES);
/* a drawing the guard counts: a full-field frame, or any drawing that changes the scene's brightness behind it (even in a panel) */
export const isFlash = (f) => !!f && ((!!f.full && !f.carry) || f.back === "bw" || f.back === "bwinv" || f.back === "split");
/* which flash drawing is kept first when the guard allows fewer (and which drawing is an impact's peak) */
const KEEP = { crack: 7, core: 7, nova: 5.5, nega: 5.5, mind: 5.5, slam: 6, shadow: 5, tear: 5, window: 4, swap: 3, glare: 2, ink: 1.5, shatter: 1 };
const PEAK = { ...KEEP, flare: 3, blaze: 3, hold: 2, cut: 2, wave: 3, ripple: 0.4, wind: 0.1, recoil: 0.3, jolt: 0.45, pop: 0.8, chroma: 0.6, dots: 0.5, splat: 0.5, smear: 0.5, rip: 0.5, ring: 0.4, fig: 0.45, cracks: 0.45, lines: 0.1, fade: 0, rest: -1 };

/* ---------- IMPACT3 (1.9.20): the figures take part ----------
   Each drawing may carry `fig`, what happens to the FIGURES (the struck token, the attacker a `from` names, the tokens `also` names) at
   their own place, size and turn on the screen, drawn from their own art: never a box round them, never enlarged.
     r = rim: a rim of light on the figure's true outline (lit on the side the blow comes from) and an ink line round it; the art untouched
     i = the art's colour negative, with the rim
     p = the art posterised to three flat tones (ink, the accent, paper), with the rim
     k = the art inked hard black and white, with the rim
     o = the art in its own colours, with the rim (over a negative or black-and-white scene the figure stands out in colour)
   i / p / k change the brightness of the figure's own area only. Together they stay under LIMITS.figArea of the view on every drawing
   (draw.mjs figTreat: over it a seat draws the rim only); the gentle variant and reduced motion get the rim only (safety). */
export const FIG = { r: "rim", i: "inv", p: "post", k: "ink", o: "orig", n: "hueneg", d: "duo", h: "hue" };
export const FIG_BRIGHT = new Set(["i", "p", "k"]);
/* IMPACT4 (1.9.21): treatments that change the COLOUR of a figure's art but hold every pixel's relative luminance (WCAG 2.3.1 measures a
   flash in relative luminance: a change of under a tenth is none), so they need no share of the figures' area and read on a token of any
   size at any zoom: the art "moves ink, not luminance".
     n = hue negative: every colour turned to its opposite hue at its own luminance (a blue square goes orange, white stays white)
     d = duotone: the art in the impact's two accents by its own light and dark, each pixel at its own luminance
     h = hue cycle: every colour turned by a seeded angle (another per drawing), at its own luminance
   A bright treatment over the area cap becomes its held twin (i -> n, p / k -> d) instead of a bare rim, plus a slice of the true one cut
   along the blow with the area that is left (draw.mjs figTreat). */
export const FIG_HELD = new Set(["n", "d", "h"]);
export const FIG_TWIN = { i: "n", p: "d", k: "d" };

/* ---------- kinds of impact: SIX strengths each (step 0..5, stepOf). A step = [type, ticks, flags, fig]: s = hit-stop, p = frame punch,
   q = half a punch, b = a kick BACK against the blow (the frame recoils: with the punch before it the frame shakes); fig = what the
   figures do in that drawing (FIG above). The ladder the owner asked for (a scratch, a solid hit, a heavy hit, a knock-down, a critical
   must each look different and escalate): steps 0-1 never change the scene and keep the struck figure in sight (a small star at its rim,
   the figure itself flipped to its negative for a tick), step 2 turns a panel round it hard black and white with the figure in its own
   colours on it, steps 3-5 are the full-field frames.
   IMPACT3 (1.9.20, the owner after watching them in play: «bardziej jak sakuga MAD ... odwrócenia kolorów na tokenach, akcent na ich
   krawędziach, więcej efektów, dynamiczniej»): every rung from 3 up is cut like a hand-animated impact: a lead-in tick (speed lines, the
   figures inked), the contact (a black frame with the figure, then the scene's negative with the figures standing out in their own
   colours), the hit-stop HELD on the figures while their palette jumps (negative, posterised) on ones with the frame shaking (punch,
   kick back), then the release on twos (colour split, halftone, ring, residue) with the rims dying out. Each ladder is designed inside
   the guard: at most two flash drawings per impact, so nothing the table sees is thinned at random. ---------- */
const S = (type, ticks = 1, flags = "", fig = "") => {
  const s = { type, ticks, stop: flags.includes("s"), punch: flags.includes("p") ? 1 : flags.includes("q") ? 0.5 : flags.includes("b") ? 0.7 : 0 };
  if ( flags.includes("b") ) s.kick = -1;
  if ( fig && FIG[fig] ) s.fig = fig;
  /* IMPACT4: Z / z = the figures POP (drawn bigger at their own place, stretched along the blow): the contact of a hand-drawn impact */
  if ( flags.includes("Z") ) s.z = 1.55; else if ( flags.includes("z") ) s.z = 1.25;
  return s;
};
/* ANIME (1.9.44, the owner: «działaj ze wszystkimi etapami»): every kind that belongs to a roll or a token is now cut from the critical's own
   drawings (blast and landing since 1.9.45, theirs: core, blaze, nova). WEAKER = fewer drawings and less distortion (anime.mjs ampOf), never
   another ornament:
     0  a graze: the picture gives a little, no drawing (3 ticks)
     1  an ordinary blow: ONE drawing and the recoil (5 ticks, 208 ms): it comes often and must not tire
     2  a strong one: the short critical: black, light, the slash, recoil (7-8 ticks)
     3  heavy: with the tension before it and a longer hold (9-11 ticks: a rapid series, 0.48 s apart, must still play)
     4-5 the critical's shape, still shorter than the critical of that strength
   A kind differs by WHICH drawings: hit / heavy the slash; shock (a shot, energy) needles of light and the split colours, no slash; slash one
   thin line and the picture slipped along it; ko ends in the negative; stress is no blow: the negative and waves, nothing struck; word (a
   result that hits nobody) light from behind the word. */
/* ENG24 (1.9.24, CALLER5-E2 = IMPCALL2-E1, the owner: an impact is a show for its full length, also on the low rungs): steps 0 / 1 / 2 last
   6 / 8 / 10 ticks (were 2-4 / 4-6 / 5-7): speed lines lead in, the blow, then the figures held in their twins, rings, halftone and the
   settle; no flash drawing and no bright palette jump added (the guard's count and the build of the strength stay as they were). Step 3
   stays at 10-11 ticks (a rapid series, blows 0.48 s apart, must still play: see the open question in the report).
   IMPACT4 (1.9.21) ladders: steps 0-2 as short as before (the scene untouched in 0-1; a token's palette flips and the figure pops), steps 3-5
   cut like a hand-animated impact of 13 / 16-18 / 21-24 ticks: anticipation (speed lines, the figures inked, their hue flipped), the contact
   (the black frame with the struck figure ENLARGED in its own colour negative; the scene's negative with the figures popped in their own
   colours: the two flash drawings), the hold (hit-stop up to 8 ticks) with the figures shaking and their palette jumping on ones (negative,
   posterised, hue cycle, duotone: the bright ones where the area allows, else their luminance-held twins), the release on twos (colour split,
   cracks, halftone, rings: ink only), the settle (the figure back in its own colours, rims dying). Every ladder lists at most two flash
   drawings, so the guard never thins a lone impact. */
export const KINDS = {
  hit: { tone: "hero", pl: "Cios", en: "Hit", steps: [
    [S("jolt", 3, "p", "r")],
    [S("hold", 1, "s", "i"), S("recoil", 4, "", "o")],
    [S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 1, "s", "i"), S("recoil", 4, "", "o")],
    [S("wind", 1), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 2, "s", "i"), S("recoil", 4, "", "o")],
    [S("wind", 2), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 3, "s", "i"), S("recoil", 4, "", "o"), S("recoil", 3, "", "r")],
    [S("wind", 3), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 3, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "r")] ] },
  heavy: { tone: "fire", pl: "Ciężki cios", en: "Heavy blow", steps: [
    [S("jolt", 4, "p", "r")],
    [S("hold", 1, "s", "i"), S("recoil", 4, "", "o")],
    [S("wind", 1), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 1, "s", "i"), S("recoil", 4, "", "o")],
    [S("wind", 1), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 3, "s", "i"), S("recoil", 4, "", "o"), S("recoil", 1, "", "r")],
    [S("wind", 1), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("hold", 4, "s", "i"), S("recoil", 4, "", "o"), S("recoil", 3, "", "r")],
    [S("wind", 3), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("hold", 3, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "r")] ] },
  /* ANIME (1.9.43, the owner 2026-12-21 on the old frames: ugly, «chodziło mi takie jak z anime», approved on a film): tension, full-view
     brush drawings with both silhouettes, a held breath, the negative, the recoil. The strength adds drawings and time, never a flash:
     two on every rung with the negative (the black opens the white ones, the negative closes them). The tension is at most 3 ticks: a blow
     that cuts another starts by its own lead, and callers name a blow about 220 ms ahead (check-seats: every seat keeps the same drawings) */
  crit: { tone: "hero", pl: "Trafienie krytyczne", en: "Critical", steps: [
    [S("wind", 1), S("crack", 1, "s", "o"), S("hold", 1, "sp", "i"), S("recoil", 3, "", "o")],
    [S("wind", 2), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 1, "s", "i"), S("recoil", 3, "", "o")],
    [S("wind", 2), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 2, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 3, "", "o")],
    [S("wind", 3), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "s", "k"), S("hold", 3, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 3, "", "r")],
    [S("wind", 3), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("hold", 4, "s", "i"), S("nega", 1, "sp", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "r")],
    [S("wind", 3), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("hold", 4, "s", "i"), S("nega", 1, "sp", "o"), S("recoil", 4, "b", "o"), S("recoil", 4, "", "n"), S("recoil", 3, "", "p"), S("recoil", 2, "", "r")] ] },
  /* 1.9.45: step 0-1 = the wave alone (a follower in a volley, a wave with no fireball); 2 a grenade: two drawings, no held scene; 3 a shell; 4 a
     bomb; 5 the meteor, the only one with the negative. The wave is the longest part: the crater and the fire are seen through it */
  blast: { tone: "fire", pl: "Wybuch", en: "Blast", steps: [
    [S("jolt", 4, "p", "r")],
    [S("jolt", 4, "p", "r"), S("jolt", 2, "", "r")],
    [S("core", 1, "", "o"), S("blaze", 1, "p", "k"), S("recoil", 4, "", "o"), S("recoil", 2, "", "o")],
    [S("wind", 1), S("core", 1, "s", "o"), S("blaze", 2, "sp", "k"), S("recoil", 4, "", "o"), S("recoil", 3, "", "o")],
    [S("wind", 2), S("core", 1, "s", "o"), S("blaze", 1, "sp", "k"), S("blaze", 2, "s", "k"), S("recoil", 4, "", "o"), S("recoil", 4, "", "o"), S("recoil", 2, "", "o")],
    [S("wind", 3), S("core", 1, "s", "o"), S("blaze", 1, "sp", "k"), S("blaze", 3, "s", "k"), S("nova", 1, "sp", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "o"), S("recoil", 2, "", "o")] ] },
  slash: { tone: "blood", pl: "Cięcie", en: "Slash", steps: [
    [S("jolt", 3, "p", "r")],
    [S("cut", 1, "s", "i"), S("recoil", 4, "", "o")],
    [S("crack", 1, "s", "o"), S("cut", 2, "s", "i"), S("recoil", 4, "", "o")],
    [S("wind", 1), S("crack", 1, "s", "o"), S("cut", 3, "s", "i"), S("recoil", 4, "", "o")],
    [S("wind", 2), S("crack", 1, "s", "o"), S("cut", 4, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 2, "", "r")],
    [S("wind", 3), S("crack", 2, "s", "o"), S("cut", 4, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "r")] ] },
  /* a weight coming down: no ball of light, the strokes leave the ground under it */
  landing: { tone: "dust", pl: "Lądowanie / uderzenie z góry", en: "Landing / strike from above", steps: [
    [S("jolt", 4, "p", "r")],
    [S("jolt", 4, "p", "r"), S("jolt", 2, "", "r")],
    [S("blaze", 1, "p", "k"), S("recoil", 4, "", "o"), S("recoil", 2, "", "o")],
    [S("wind", 1), S("core", 1, "s", "o"), S("blaze", 2, "sp", "k"), S("recoil", 4, "", "o"), S("recoil", 3, "", "o")],
    [S("wind", 2), S("core", 1, "s", "o"), S("blaze", 1, "sp", "k"), S("blaze", 2, "s", "k"), S("recoil", 4, "", "o"), S("recoil", 4, "", "o"), S("recoil", 1, "", "o")],
    [S("wind", 3), S("core", 1, "s", "o"), S("blaze", 1, "sp", "k"), S("blaze", 3, "s", "k"), S("nova", 1, "sp", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "o")] ] },
  ko: { tone: "blood", pl: "Powalenie", en: "Knock-out", steps: [
    [S("crack", 1, "s", "o"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o")],
    [S("crack", 1, "s", "o"), S("hold", 1, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o")],
    [S("wind", 1), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 1, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o")],
    /* ANIME: going down is the critical's cut with a longer negative (its last picture before the fall) */
    [S("wind", 2), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 3, "s", "i"), S("nega", 2, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 2, "", "r")],
    [S("wind", 3), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 4, "s", "i"), S("nega", 2, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "r")],
    [S("wind", 3), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 4, "s", "i"), S("nega", 2, "sb", "o"), S("recoil", 4, "b", "o"), S("recoil", 4, "", "n"), S("recoil", 3, "", "p"), S("recoil", 2, "", "r")] ] },
  shock: { tone: "volt", pl: "Wyładowanie / energia", en: "Shock / energy", steps: [
    [S("jolt", 3, "p", "r")],
    [S("crack", 1, "s", "o"), S("recoil", 4, "", "o")],
    [S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("recoil", 4, "", "o")],
    [S("wind", 1), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("flare", 1, "s", "k"), S("recoil", 4, "", "o")],
    [S("wind", 2), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("flare", 1, "s", "k"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 2, "", "r")],
    [S("wind", 3), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("hold", 2, "s", "i"), S("nega", 1, "sb", "o"), S("recoil", 4, "", "o"), S("recoil", 4, "", "r")] ] },
  /* no blow: the figure stands still, the world goes in waves round it; the strength adds the negative and time */
  stress: { tone: "void", pl: "Stres", en: "Stress", steps: [
    [S("ripple", 4, "", "o")],
    [S("mind", 1, "s", "o"), S("ripple", 4, "", "o")],
    [S("mind", 2, "s", "o"), S("ripple", 4, "", "o")],
    [S("wind", 1), S("mind", 2, "s", "o"), S("ripple", 4, "", "o"), S("ripple", 2, "", "o")],
    [S("wind", 2), S("mind", 2, "s", "o"), S("mind", 2, "s", "o"), S("ripple", 4, "", "o"), S("ripple", 3, "", "o")],
    [S("wind", 3), S("mind", 3, "s", "o"), S("mind", 2, "s", "o"), S("ripple", 4, "", "o"), S("ripple", 4, "", "o")] ] },
  word: { tone: "hero", pl: "Pod napisem", en: "Behind a word", steps: [
    [S("jolt", 3, "p", "r")],
    [S("hold", 1, "s", "i"), S("recoil", 4, "", "o")],
    [S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("recoil", 4, "", "o")],
    [S("wind", 1), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("recoil", 4, "", "o")],
    [S("wind", 2), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("hold", 2, "s", "i"), S("recoil", 4, "", "o")],
    [S("wind", 2), S("crack", 1, "s", "o"), S("flare", 1, "sp", "k"), S("flare", 1, "sb", "k"), S("hold", 2, "s", "i"), S("recoil", 4, "", "o"), S("recoil", 2, "", "r")] ] }
};
/* the four strengths of the first build (contract v10: callers aimed at their bounds 0.35 / 0.85 / 1.35): kept as a view of the six */
for ( const K of Object.values(KINDS) ) Object.defineProperty(K, "tiers", { enumerable: false, get: () => [K.steps[0], K.steps[2], K.steps[3], K.steps[4]] });
export const KIND_IDS = Object.keys(KINDS);

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/* strength 0..2 (0.5 = an ordinary blow, like the lettering's magnitude) -> step 0..5. The bounds of the first build stay bounds
   (under 0.85 never a full-field frame, from 1.35 the whole set): 0.35 a scratch, 0.6 a solid hit, 0.85 strong, 1.35 heavy, 1.7 the most */
export const STEP_AT = [0.35, 0.6, 0.85, 1.35, 1.7];
export const stepOf = (m) => { let i = 0; while ( i < STEP_AT.length && m >= STEP_AT[i] ) i++; return i; };
/* the old four tiers (plan.tier, for callers that read it); ENGVIEW: their bounds as a table too (L.impact.tiers) */
export const TIER_AT = [0.35, 0.85, 1.35];
export const tierOf = (m) => (m < 0.35 ? 0 : m < 0.85 ? 1 : m < 1.35 ? 2 : 3);

/* an event in a caller's own terms -> { kind, magnitude } (callers may also name both themselves)
   e = { type: "damage" | "roll" | "blast" | "landing" | "word", share (0..1 of the track lost), crit, fatal, cut, energy, area (in grid squares) } */
export function pick(e = {}) {
  const share = clamp(Number(e.share) || 0, 0, 1);
  if ( e.type === "blast" ) return { kind: "blast", magnitude: clamp(0.3 + (Number(e.area) || 1) * 0.28, 0, 2) };
  if ( e.type === "landing" ) return { kind: "landing", magnitude: clamp(0.4 + (Number(e.area) || 1) * 0.3, 0, 2) };
  if ( e.type === "word" ) return { kind: "word", magnitude: clamp(Number(e.magnitude) || 0.6, 0, 2) };
  if ( e.type === "roll" ) return { kind: e.crit ? "crit" : "hit", magnitude: e.crit ? 1.6 : clamp(Number(e.magnitude) || 0.5, 0, 2) };
  if ( e.fatal ) return { kind: "ko", magnitude: clamp(1.2 + share, 0, 2) };
  const kind = e.crit ? "crit" : e.energy ? "shock" : e.cut ? "slash" : share >= 0.34 ? "heavy" : "hit";
  return { kind, magnitude: clamp(0.25 + share * 2.2 + (e.crit ? 0.6 : 0), 0, 2) };
}

/* FIN-ENGINE (FXIT-E1 c): a blow's place in a series (0 = the first, up to SERIES_MAX) raises its strength by SERIES_STEP per place, so
   every caller builds a series alike (a third blow on the same figure is drawn harder than the first) */
export const SERIES_STEP = 0.15, SERIES_MAX = 4;
export const seriesBoost = (n) => SERIES_STEP * clamp(Math.floor(Number(n) || 0), 0, SERIES_MAX);
/* ---------- the plan ---------- */
/* spec = { kind, magnitude, series (0..4), seed, dir (degrees the blow travels: 0 right, 90 down; null = no direction), tone | colors: [a, b],
            frames: [type | { type, ticks, stop, punch }] (a caller's own sequence instead of the kind's), hitstop, punch }
   -> { kind, tier, step, magnitude, seed, dir (radians | null), tone: { a, b }, frames: [{ type, ticks, stop, punch, seed, full, cls, back, local }], ticks, ms } */
export function planImpact(spec = {}) {
  const kind = Object.hasOwn(KINDS, spec.kind) ? spec.kind : "hit";
  const magnitude = clamp((Number.isFinite(spec.magnitude) ? spec.magnitude : 0.5) + seriesBoost(spec.series), 0, 2);
  const tier = tierOf(magnitude), step = stepOf(magnitude);
  const seed = spec.seed == null ? 1 : (typeof spec.seed === "number" ? spec.seed >>> 0 : hash(spec.seed));
  const R = rng(seed);
  const K = KINDS[kind];
  let steps;
  if ( Array.isArray(spec.frames) && spec.frames.length ) {
    steps = spec.frames.map((f) => (typeof f === "string" ? S(f) : { type: f?.type, ticks: f?.ticks ?? 1, stop: !!f?.stop, punch: f?.punch === true ? 1 : Number(f?.punch) || 0,
      ...(f?.kick < 0 ? { kick: -1 } : {}), ...(typeof f?.fig === "string" && FIG[f.fig] ? { fig: f.fig } : {}), ...(Number(f?.z) > 1 ? { z: Math.min(1.8, Number(f.z)) } : {}) }))
      .filter((f) => Object.hasOwn(FRAMES, f.type));
    /* IMPACT3: a caller's own sequence without any `fig` gets the figures' part by the same rule as the kinds: the rim before the blow,
       the figure in its own colours on the blow, then its negative, posterised, and the rim dying out (callers may set `fig` per drawing) */
    if ( steps.length && !steps.some((f) => f.fig) ) autoFigs(steps);
  } else steps = K.steps[step].map((s) => ({ ...s }));
  if ( !steps.length ) steps = [S("pop")];
  /* IMPACT3: the figures' palette differs from blow to blow (seeded, the same on every seat): every other seed jumps posterised first,
     negative second */
  const seedN = spec.seed == null ? 1 : (typeof spec.seed === "number" ? spec.seed >>> 0 : hash(spec.seed));
  if ( (seedN >>> 5) & 1 ) for ( const s of steps ) if ( s.fig === "i" ) s.fig = "p"; else if ( s.fig === "p" ) s.fig = "i";
  /* IMPACT4: more from blow to blow (seeded, every seat alike): the held palettes swap (hue cycle <-> duotone), and on the long cuts (a kind's
     steps 3-5) the release after the hold is played in another order */
  if ( (seedN >>> 6) & 1 ) for ( const s of steps ) if ( s.fig === "h" ) s.fig = "d"; else if ( s.fig === "d" ) s.fig = "h";
  if ( !spec.frames && step >= 3 && (seedN >>> 9) & 1 && !steps.some((s) => FRAMES[s.type].twin) ) {
    const last = steps.reduce((a, s, i) => (s.stop ? i : a), -1), rel = steps.slice(last + 1, steps.length - 2);
    if ( last >= 0 && rel.length >= 2 ) steps.splice(last + 1, rel.length, ...rel.slice(1), rel[0]);
  }
  /* IMPACT5 (item 9): every drawing of a kind's ladder carries the figures (a splash, a ring, a residue without them covered the struck
     token on the seats where they were drawn big): the rim before the blow, the figure in its own colours after it */
  if ( !spec.frames && kind !== "word" ) {
    let pk = steps.findIndex((s) => (PEAK[s.type] ?? 0) >= 0.8); if ( pk < 0 ) pk = 0;
    steps.forEach((s, i) => { if ( !s.fig && s.type !== "rest" ) s.fig = i < pk ? "r" : "o"; });
  }
  /* a caller can only lower the figures' part: figures: false = none, "rim" = the rims only */
  if ( spec.figures === false ) for ( const s of steps ) delete s.fig;
  else if ( spec.figures === "rim" ) for ( const s of steps ) if ( s.fig ) { s.fig = "r"; delete s.z; }
  /* the limits: each drawing, the hit-stop, the whole impact */
  let total = 0, stops = 0;
  const frames = [];
  const cap = spec.demo ? LIMITS.galleryTicks : LIMITS.maxFrameTicks, capAll = spec.demo ? LIMITS.galleryTicks : LIMITS.maxTicks;   // demo: I.show() only
  for ( const s of steps ) {
    let ticks = clamp(Math.round(Number(s.ticks) || 1), 1, cap);
    if ( total + ticks > capAll ) ticks = capAll - total;
    if ( ticks < 1 ) break;
    let stop = !!s.stop && spec.hitstop !== false;
    if ( stop ) { if ( stops + ticks > LIMITS.maxStopTicks ) stop = false; else stops += ticks; }
    const def = FRAMES[s.type];
    const punch = spec.punch === false ? 0 : clamp((s.punch || 0) * (Number.isFinite(spec.punch) ? spec.punch : 1), 0, 1.5);
    const fr = { type: s.type, ticks, stop, punch, seed: R.seed(), full: def.full, cls: def.cls, back: def.back, local: !!def.local };
    if ( def.carries && frames.at(-1)?.full && (def.carries !== "same" || frames.at(-1).type === s.type) ) fr.carry = true;   // only right after another full-view drawing; on its own it is a flash like any other
    if ( s.fig ) fr.fig = s.fig;
    if ( s.fig && s.z > 1 ) fr.z = s.z;
    if ( s.kick < 0 && punch > 0 ) fr.kick = -1;
    if ( step <= 2 && (kind === "blast" || kind === "landing") && fr.full ) fr.twin = fr.carry ? "lines" : "ink";   // a small blast's 2D twin stays a panel round it too
    frames.push(fr);
    total += ticks;
  }
  if ( spec.figures !== "rim" ) cutIn(frames, step);
  const t = Array.isArray(spec.colors) && spec.colors.length ? { a: String(spec.colors[0]), b: String(spec.colors[1] ?? spec.colors[0]) } : (TONES[spec.tone] ?? TONES[K.tone]);
  const dir = Number.isFinite(spec.dir) ? (spec.dir * Math.PI) / 180 : null;
  const plan = { kind, tier, step, magnitude, seed, dir, tone: { a: t.a, b: t.b }, frames, ticks: total, ms: total * TICK, mode: "full",
    /* IMPACT3: which accent lights the figures' rims (seeded: the same on every seat) */
    rimTone: (seed >>> 7) & 1 ? "b" : "a" };
  /* FIN-ENGINE: when the blow itself shows, ms after the impact's start (the lead-ins before it: lines, a black frame); a caller that knows
     the instant of the blow passes it as `blowAt` and the impact starts peakMs earlier */
  plan.peakMs = peakOf(plan).tick * TICK;
  return plan;
}
/* ANIME: a blow whose tension would start while an earlier impact still shows gives up that much of it: its instant stays, its lead-in is
   shorter (or gone). A rapid series' critical would otherwise be refused for its longer lead. `over` = ms the start is too early by ->
   the ms cut off the front (whole ticks), 0 = it does not fit (nothing changed) */
export function trimWind(plan, over) {
  const f = plan.frames[0], n = Math.ceil(over / TICK - 1e-6);
  if ( !(over > 0) || f?.type !== "wind" || n > f.ticks ) return 0;
  if ( n === f.ticks ) plan.frames.shift(); else f.ticks -= n;
  plan.ticks -= n; plan.ms = plan.ticks * TICK; plan.peakMs = peakOf(plan).tick * TICK;
  return n * TICK;
}
/* the drawing of a plan that IS the blow: the first one with the weight of a hit (a star, a panel, a full-field frame) after the
   lead-ins (lines, a colour split); without one, the strongest. -> its index and the tick it starts at */
export function peakOf(plan) {
  let best = 0, a = 0, bestAt = 0;
  for ( let i = 0; i < plan.frames.length; i++ ) {
    const v = PEAK[plan.frames[i].type] ?? 0;
    if ( v >= 0.8 ) return { index: i, tick: a };
    if ( v > (PEAK[plan.frames[best].type] ?? 0) ) { best = i; bestAt = a; }
    a += plan.frames[i].ticks;
  }
  return { index: best, tick: bestAt };
}

/* ---------- IMPACT5 (1.9.23): the cut-in ----------
   The owner (IMPACT3, again after IMPACT4): «bardziej jak sakuga MAD ... dynamiczniej». In a sakuga impact the camera cuts IN on the
   fighters and stays on them for the whole cut; before, after ~200 ms only token-sized changes were left (at a far zoom: a few pixels).
   Every drawing now carries `cu` (0..1: how far the cut-in has gone; the star figure, the struck token or else the attacker, is drawn up
   to LIMITS.cutMax of the view's short side at its own place) and `kb` (-0.2..1: where it is along the blow: a wind-up against it before the
   contact, a shove on it, a drift on through the release). The cut-in grows over the lead-in, stands full from the contact through the
   hold, and eases back over the release, so the last drawing is still moving. The strength sets how far it goes (CU_TOP by step). */
const CU_TOP = [0.5, 0.6, 0.8, 1, 1, 1];
function cutIn(frames, step) {
  if ( !frames.length ) return;
  const top = CU_TOP[step] ?? 1, pk = peakOf({ frames }).index;
  const hold = Math.max(pk, frames.reduce((a, f, i) => (f.stop ? i : a), -1));
  const at = []; let a = 0; for ( const f of frames ) { at.push(a); a += f.ticks; }
  const relA = at[hold] + frames[hold].ticks, relN = frames.length - hold;
  frames.forEach((f, i) => {
    if ( f.type === "rest" ) return;
    let cu, kb;
    if ( i < pk ) { cu = top * 0.35 * (i + 1) / pk; kb = -0.2 * (i + 1) / pk; }
    else if ( i <= hold ) { cu = top; kb = 0.08; }
    else { cu = top * (1 - (i - hold) / relN); kb = 0.08 + 0.92 * Math.min(1, (at[i] + f.ticks - relA) / Math.max(1, a - relA)); }
    f.cu = +cu.toFixed(3); f.kb = +kb.toFixed(3);
  });
}
/* IMPACT3: the figures' part for a caller's own sequence (steps = [{ type, ticks, ... }], changed in place) */
function autoFigs(steps) {
  let pk = steps.findIndex((s) => (PEAK[s.type] ?? 0) >= 0.8);
  if ( pk < 0 ) { pk = 0; steps.forEach((s, i) => { if ( (PEAK[s.type] ?? 0) > (PEAK[steps[pk].type] ?? 0) ) pk = i; }); }
  const after = ["i", "p"];
  steps.forEach((s, i) => { if ( s.type === "rest" ) return; s.fig = i < pk ? "r" : i === pk ? "o" : after[i - pk - 1] ?? "r"; });
}
/* ---------- what this client may see ----------
   prefs = the engine's preferences (prefs.mjs: enabled, motion, flashes, photosafe) + impact ("full" | "local" | "off")
   env   = { osReduced, callerReduced, callerGentle, flashLog (the engine's shared log of flash times, ms), now, t0 }
   Modes: "off" (nothing), "static" (reduced motion: ONE small drawing, no movement), "local" (the gentle variant: no full-field
   frame, everything inside a panel of at most LIMITS.localArea of the viewport, no hit-stop), "full".
   A caller can only LOWER: `reduced: true` reduces, `gentle: true` gives the gentle variant; `reduced: false` does not overrule the
   OS switch (only this client's own Motion setting "full" does). The timing never changes (same ticks on every client, and a still
   drawing stands at the instant of the full plan's peak); only what is drawn does. Returns the plan (changed in place). */
export function modeFor(prefs = {}, env = {}) {
  if ( prefs.enabled === false || prefs.impact === "off" ) return "off";
  const reduced = prefs.motion === "reduced" || env.callerReduced === true || (prefs.motion !== "full" && !!env.osReduced);
  if ( reduced ) return "static";
  if ( prefs.flashes === false || prefs.motion === "gentle" || prefs.impact === "local" || env.callerGentle === true ) return "local";
  return "full";
}
const setType = (f, t) => { const d = FRAMES[t]; f.was ??= f.type; f.type = t; delete f.carry; f.full = d.full; f.cls = d.cls; f.back = d.back; f.local = !!d.local; };
/* ANIME: the plan as a seat without the graphics-card drawings shows it: the same ticks, each drawing its 2D twin. After safety(): the
   twins keep the count the guard gave (a white after a white stays one flash) */
export function twinPlan(plan) {
  for ( const f of plan.frames ) { const d = FRAMES[f.type]; if ( !d.twin ) continue; const carry = !!f.carry; setType(f, f.twin ?? d.twin); if ( carry ) f.carry = true; }
  return plan;
}
const toSafe = (f) => { const t = FRAMES[f.type].safe; if ( t ) setType(f, t); };
/* a flash drawing over the budget: a full frame becomes its quiet twin; a twin (or a panel) that still changes the scene keeps its ink
   and leaves the scene alone */
const quiet = (f) => { if ( f.full ) toSafe(f); if ( isFlash(f) ) { f.was ??= f.type; f.back = null; f.quieted = true; } };
export function safety(plan, prefs = {}, env = {}) {
  const mode = modeFor(prefs, env);
  plan.mode = mode;
  if ( mode === "off" ) { plan.frames = []; plan.ticks = 0; plan.ms = 0; return plan; }
  if ( mode === "static" ) {
    /* one quiet drawing (at most 4 ticks), standing at the instant of the full plan's peak: no movement, no change of the scene */
    const pk = peakOf(plan);
    const ticks = Math.min(LIMITS.maxFrameTicks, Math.max(2, plan.ticks - pk.tick));
    const lead = Math.max(0, Math.min(pk.tick, LIMITS.maxTicks - ticks));
    const seed = plan.frames[pk.index]?.seed ?? plan.seed;
    const rim = plan.frames.some((f) => f.fig);   // IMPACT3: the still drawing keeps the figures' rim (no change of their art)
    plan.frames = [];
    if ( lead > 0 ) plan.frames.push({ type: "rest", ticks: lead, stop: false, punch: 0, seed, full: false, cls: "scene", back: null, local: false });
    plan.frames.push({ type: "pop", ticks, stop: false, punch: 0, seed, full: false, cls: "scene", back: null, local: false, still: true, ...(rim ? { fig: "r" } : {}) });
    plan.ticks = lead + ticks; plan.ms = plan.ticks * TICK;
    return plan;
  }
  /* ENGTABLE (1.9.16): the guard is always on; a `photosafe: false` (no setting carries one any more) changes nothing */
  if ( mode === "local" ) {
    const gentle = prefs.motion === "gentle";
    /* IMPACT3: the gentle variant (also a photosensitive seat): the figures keep their rim only, their art never changes brightness */
    for ( const f of plan.frames ) { if ( FRAMES[f.type].calm ) setType(f, FRAMES[f.type].calm); if ( f.full ) toSafe(f); f.stop = false; if ( gentle ) f.punch = 0; else f.punch *= 0.5; if ( f.back === "chroma" && gentle ) f.back = null; if ( f.fig ) f.fig = "r"; delete f.z; delete f.cu; delete f.kb; if ( !f.punch ) delete f.kick; }
  }
  /* the guard: flash drawings (full-field frames AND drawings that change the scene's brightness, even inside a panel) are rationed,
     per impact and per rolling second (shared with the words' flash frames) */
  const log = env.flashLog ?? [], now = env.now ?? 0, t0 = env.t0 ?? now;
  for ( let i = log.length - 1; i >= 0; i-- ) if ( log[i] < now - LIMITS.windowMs * 2 ) log.splice(i, 1);
  const flash = [];
  let t = 0;
  for ( const f of plan.frames ) { if ( isFlash(f) ) flash.push({ f, at: t0 + t * TICK }); t += f.ticks; }
  flash.sort((x, y) => (KEEP[y.f.type] ?? 0) - (KEEP[x.f.type] ?? 0));
  let kept = 0;
  const mine = [];
  for ( const x of flash ) {
    const near = log.filter((v) => Math.abs(v - x.at) < LIMITS.windowMs).length + mine.filter((v) => Math.abs(v - x.at) < LIMITS.windowMs).length;
    if ( kept >= LIMITS.fullPerImpact || near >= LIMITS.fullPerSec ) { quiet(x.f); continue; }
    kept++; mine.push(x.at);
  }
  /* ANIME: a drawing that carries another's light on goes with it when the guard refused that one */
  { let open = true; for ( const f of plan.frames ) { if ( f.carry ) { if ( !open ) toSafe(f); } else if ( isFlash(f) ) open = true; else if ( f.was && FRAMES[f.was].full ) open = false; } }
  /* 1.9.44: a recoil after a refused drawing goes on as that jolt (one movement, the colours never left), it does not start over in grey */
  for ( let i = 1; i < plan.frames.length; i++ ) if ( plan.frames[i].type === "recoil" && plan.frames[i - 1].type === "jolt" ) setType(plan.frames[i], "jolt");
  if ( !env.preview ) log.push(...mine);
  /* KEEPBOX: `at` = the shared instants this impact took in the log (the player gives back those of a blow cut short before they show) */
  plan.guard = { kept, dropped: flash.length - kept, at: mine };
  return plan;
}

/* ---------- the clock ---------- */
/* which drawing is up `t` ms after the start: its index, or -1 when the impact is over (or has not begun) */
export function frameAt(plan, t) {
  if ( !(t >= 0) ) return -1;
  const k = t / TICK;   // counted in whole ticks: no drift between clients
  let a = 0;
  for ( let i = 0; i < plan.frames.length; i++ ) { a += plan.frames[i].ticks; if ( k < a ) return i; }
  return -1;
}
/* the frame punch of drawing i: a kick along the blow that dies over the drawing's own ticks (stepped, one value per tick).
   -> { x, y (shares of the viewport), s (zoom) }; never beyond LIMITS.punchMax, and the zoom always covers the shift */
export function punchAt(plan, i, tickInFrame = 0) {
  const f = plan.frames[i];
  if ( !f || !(f.punch > 0) ) return null;
  /* IMPACT3: a drawing with kick -1 recoils AGAINST the blow (after a punch along it the frame shakes) */
  const k = clamp(f.punch, 0, 1.5) / 1.5 * (0.45 + 0.55 * plan.magnitude / 2) * (tickInFrame === 0 ? 1 : tickInFrame === 1 ? -0.45 : 0.2) * (f.kick < 0 ? -1 : 1);
  const amp = LIMITS.punchMax * k;
  const a = plan.dir ?? ((f.seed % 360) * Math.PI) / 180;
  return { x: Math.cos(a) * amp, y: Math.sin(a) * amp, s: 1 + Math.abs(amp) * 2.4 };
}
/* the gentle variant's panel: the radius (px) of a disc of LIMITS.localArea of the viewport */
export const localRadius = (W, H) => Math.sqrt((LIMITS.localArea * W * H) / Math.PI);
