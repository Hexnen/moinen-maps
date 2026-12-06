/* SFXSIZE: how big the map's lettering is, a table setting per group (pure: no Foundry, no PIXI, no DOM; node-tested in
   dev/sfx-size.test.mjs). Owner, 2026-11-15: a size slider for the destruction lettering, today's size is 2, add 1 and 3, 0 is none;
   the same for weather and fire, they may be separate; everything is chosen by the GM for the table.
     destruction  damage areas entering, preset firings' pages (lead-in, main word, wave, debris), guns, ploughs, Detonate, the fire
                  layer's explosions and ground dust (they are blasts, not burning)
     fire         a fire catching, flaring up, going out, doused, and a burning fire's lasting sound; a page's catch and hisses
     weather      the rain storm's lightning (far rumble, mid thunder, a close strike)
   A step is 0 (no lettering of that group: nothing scheduled, nothing drawn), 1 (smaller), 2 (today's size, the default: the play
   options pass through untouched, the same object) or 3 (bigger). A map word (world space) is stepped from the size the engine draws
   it at today (sfx.mjs steppedWorld: L.sizeOf -> smallPx / bigPx -> drawn at that size, fit "world"), because the engine's clamp
   would hold a word at its ceiling whatever its natural size and it drops a caller's ceiling share: 1 = 0.7 x, never under the
   engine's legibility floor; 3 = 1.4 x, never over LOUD_K x the engine's ceiling for its loudest word. A screen word (an unlocated
   thunder) steps under that ceiling itself (no room above it). Streams (guns) and a burning fire's phrase step their explicit size
   (sizeAt / streamOpts) and stay under the engine's clamp. The placement measures the stepped word (sfx.mjs measure), so a bigger word
   still keeps off what it letters and in view. */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** the groups, in the order of the settings window (MAPSWITCH: "tokens" = what the map letters about tokens - a carried token
    ploughing through the others: its bite, grind and stop; it was part of destruction) */
export const SIZE_GROUPS = ["destruction", "fire", "weather", "tokens"];
/** the world setting of each group (scope world, the GM's: every seat letters the same) */
export const SIZE_SETTING = { destruction: "sfxSizeDestruction", fire: "sfxSizeFire", weather: "sfxSizeWeather", tokens: "sfxSizeTokens" };
/** MAPSWITCH (owner, 2026-11-16: a lettering switch on / off and a size slider in the Destruction, Weather and Tokens tabs): the
    on / off switch of each group, a world setting of the GM's like its size. A group switched off letters nothing, exactly as its
    size 0 does; the size it had is kept for when it is switched on again. */
export const ON_SETTING = { destruction: "sfxOnDestruction", fire: "sfxOnFire", weather: "sfxOnWeather", tokens: "sfxOnTokens" };
/** the tab (workspace section) each group's switch and slider stand in: fire is painted in the Destruction tab */
export const GROUP_TAB = { destruction: "destruction", fire: "destruction", weather: "weather", tokens: "tokens" };
/** today's size */
export const SIZE_DEFAULT = 2;
/** the size factor of each step (0: none). 1 = 0.7: clearly quieter (half the area) and still over the engine's legibility floor for
    the smallest ranked word (R1 4 % of the view height -> 2.8 %, the floor is 2.6 %); 3 = 1.4: clearly louder (about twice the area),
    the biggest words held by the engine's own ceiling (question SFXSIZE-1) */
export const STEP_K = [0, 0.7, 1, 1.4];

/** a LAYOUT step's value -> its step 0..3 (anything unreadable: today's size). The stored setting is a size CODE (codeOf, SIZE025); the
    layout and every size rule here work in these whole steps (layoutStep). */
export const stepOf = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && v !== null && v !== "" ? clamp(n, 0, 3) : SIZE_DEFAULT; };

/* SIZE025 (owner, 2026-12-06, after the lettering's own Size slider got 0.25 and 0.5 - LETR 1.9.41: «a te suwaki dla ognia i zniszczeń te
   w menu zniszczeń»): the group sliders reach 0.25 and 0.5 x today's size too, beside 0.7, 1 and 1.4. The STORED value of a group's size
   is a size CODE: 0 none, 1 = 0.7, 2 = today's, 3 = 1.4 as before (no stored value changes its meaning, so there is no migration: a
   world keeps every choice it had), and the two new codes are their own factors, 0.25 and 0.5. The codes sort in size order (0 < 0.25 <
   0.5 < 1 < 2 < 3), so "smaller / bigger than today" still reads as `< 2` / `> 2`.
   A small code is DRAWN, not planned (moinen-letters CRITFREEZE / SIZE025): the table picture and every seat lay the word out exactly as
   at today's size (layoutStep 2: the same places, sides and room as today), then the word is drawn at drawK x the size that layout gave
   it on this seat (sfx.mjs seatCall / playScreen, a stream's syllable unit, a fire line), shrunk toward its subject so its ink stays
   inside the clean box the layout found. No legibility floor under that factor (as LETR 1.9.41's Size: a floor would make 0.25 draw
   what 0.5 draws), and the order holds on every seat: step 1 draws at least 0.7 x what step 2 draws there (sfx-seat stepShares), 0.5
   and 0.25 exactly their share of it.
   The Tokens group keeps 0.7 / 1 / 1.4 only: its slider is held equal to invincible-plus-ultra's token reactions' size (sfx-react:
   "small" | "normal" | "large"), which has no smaller names. */
/** the size codes a stored group size may hold, in size order */
export const SIZE_CODES = [0, 0.25, 0.5, 1, 2, 3];
/** each code's share of today's size */
export const CODE_K = { 0: 0, 0.25: 0.25, 0.5: 0.5, 1: STEP_K[1], 2: STEP_K[2], 3: STEP_K[3] };
/** the codes a group's slider offers, in slider order (its positions 1..n) */
export const SIZE_CHOICES = { destruction: [0.25, 0.5, 1, 2, 3], fire: [0.25, 0.5, 1, 2, 3], weather: [0.25, 0.5, 1, 2, 3], tokens: [1, 2, 3] };
/** a group's slider codes (an unknown group: 1..3) */
export const choicesOf = (g) => SIZE_CHOICES[g] ?? [1, 2, 3];
/** a stored value -> its size code: 0, or the nearest of the group's codes (ties to the bigger; without a group every code); a positive
    value never reads as "none" (that is the switch's job, or a stored 0's); anything unreadable: today's size */
export function codeOf(v, g = null) {
  const n = Number(v);
  if ( v === null || v === undefined || v === "" || !Number.isFinite(n) ) return SIZE_DEFAULT;
  if ( n <= 0 ) return 0;
  const list = g ? choicesOf(g) : SIZE_CODES.slice(1);
  let best = list[0];
  for ( const c of list ) if ( Math.abs(c - n) <= Math.abs(best - n) + 1e-9 ) best = c;
  return best;
}
/** a code's whole layout step: a small code (0.25, 0.5) is laid out as today's size (2) and drawn smaller (drawK) */
export const layoutStep = (code) => (code > 0 && code < 1 ? SIZE_DEFAULT : stepOf(code));
/** a code's draw factor on top of its layout step: 0.25 / 0.5 for the small codes, else 1 */
export const drawK = (code) => (code > 0 && code < 1 ? code : 1);
/** a code's share of today's size (the label next to the slider, in percent) */
export const shareOf = (code) => CODE_K[code] ?? 1;
/** a code's slider position (1..n) in its group's slider, and the code at a position */
export const posOf = (g, code) => { const l = choicesOf(g), i = l.indexOf(codeOf(code, g)); return i >= 0 ? i + 1 : l.indexOf(SIZE_DEFAULT) + 1; };
export const codeAt = (g, pos) => { const l = choicesOf(g), i = Math.round(Number(pos)) - 1; return Number.isFinite(i) ? l[clamp(i, 0, l.length - 1)] : SIZE_DEFAULT; };

/** MAPSWITCH: the LAYOUT step a group letters at: 0 while it is switched off (or its stored size is 0, the older way to say "none"),
    else its size code's layout step. `on` anything but false = on (a world that never stored the switch). */
export const stepWith = (on, v, g = null) => (on === false ? 0 : layoutStep(codeOf(v, g)));
/** SIZE025: the draw factor a group's words take on top of their layout step (1, but 0.25 / 0.5 at the small codes) */
export const drawWith = (on, v, g = null) => (on === false ? 1 : drawK(codeOf(v, g)));
/** what a tab's controls show for a stored pair: the switch (off also for a stored size 0) and the size code (a stored 0 shows
    today's size: the size it gets when it is switched on) */
export const shownPair = (on, v, g = null) => { const s = codeOf(v, g); return { on: on !== false && s > 0, size: s > 0 ? s : SIZE_DEFAULT }; };
/** the writes that make a group's stored pair ({ on, size } as the world holds them) show `want` ({ on?, size? } of the tab's
    controls, size a code): only what differs. A stored size 0 (the older "none") becomes the shown size with the first write, so the
    switch alone says on or off from then on. `g` the group (its slider's codes; none: 1..3 as before). -> { on?: boolean, size?: code } */
export function pairWrites(stored, want, g = null) {
  const cur = shownPair(stored?.on, stored?.size, g), out = {};
  const on = want?.on === undefined ? cur.on : !!want.on;
  const size = want?.size === undefined ? cur.size : g ? (codeOf(want.size, g) || choicesOf(g)[0]) : Math.min(3, Math.max(1, stepOf(want.size)));
  if ( on !== (stored?.on !== false) ) out.on = on;
  if ( size !== codeOf(stored?.size, g) ) out.size = size;
  return out;
}

/** the voices of the fire layer's burning (sfx-core VOICES): the fire group; every other voice letters destruction */
export const FIRE_VOICES = new Set(["fire", "flare", "out", "douse"]);
/** the group of an event or a word by its voice */
export const groupOfVoice = (voice) => (FIRE_VOICES.has(voice) ? "fire" : "destruction");
/** the group of a page word (sfx-page / sfx-events roles): a page's fire catching and dying is fire; a story's own group wins
    (a storm's flash: weather) */
export const groupOfPageWord = (w, story = null) => story ?? (w?.role === "catch" || w?.role === "out" ? "fire" : "destruction");

/**
 * The play options of a word at a step: at 2 the SAME object (today's word, untouched); else a copy with its natural size scaled
 * (`scale`). A word at step 0 is never played (the caller drops it before it is scheduled and again when its moment comes); its options
 * come back untouched here. (No ceiling share: the `ceilK` stepped here before was never read by LETR - 1.9.18 warns about it.)
 */
export function sizeOpts(o, step) {
  const s = stepOf(step);
  if ( s === SIZE_DEFAULT || s === 0 || !o ) return o;
  const k = STEP_K[s];
  return { ...o, scale: (Number.isFinite(o.scale) && o.scale > 0 ? o.scale : 1) * k };
}
/** A gun's stream (the engine's L.stream) takes no `scale`: its syllable unit is the engine's natural size for the stream x STREAM_UNIT
    and each syllable's ceiling share STREAM_CEIL (engine.mjs stream(): `sizeFor(c).natural * 0.62`, `ceilK: o.ceilK ?? 0.55`; pinned by
    dev/sfx-size.test.mjs; the engine passes that share on as `ceilK`, which its size model is never given). At a step other than 2 the
    map passes the stepped unit as `size` (and no `ceilK` of its own: LETR 1.9.18 warns that it is not read). */
export const STREAM_UNIT = 0.62, STREAM_CEIL = 0.55;
/** the stream options of a step: `natural` = the engine's natural size of the stream (L.sizeOf(..., { fit: "world" }).natural) */
export function streamOpts(natural, step) {
  const s = stepOf(step);
  if ( s === SIZE_DEFAULT || s === 0 || !(natural > 0) ) return {};
  return { size: natural * STREAM_UNIT * STEP_K[s] };
}
/** SIZE025: a stream's options at a small size: `today` = its syllable unit as the engine draws it today (scene units, this seat's own
    size setting out), `k` the share (0.25 / 0.5); played exact (fit "world"), so no legibility floor holds it up. {} for anything else */
export const streamSmall = (today, k) => (today > 0 && k > 0 && k < 1 ? { size: today * k, fit: "world" } : {});
/** an explicit size (a stream's syllable unit, a burning fire's phrase size) at a step (the engine still clamps it) */
export const sizeAt = (size, step) => { const s = stepOf(step); return s === SIZE_DEFAULT ? size : size * (STEP_K[s] ?? 1); };
/** the magnitude whose ceiling a bigger ranked word may reach: the engine's loudest (its height ceiling stops growing at 1.5) */
export const LOUD_MAG = 2;
/**
 * A ranked story word's cap height on screen (CSS px, mood factor included) at a BIGGER step, from today's (`px`, as the engine draws
 * it at step 2): STEP_K times today's, held under `cap` = the engine's own ceiling for its loudest word of this text on this screen
 * (height 7 % + 8 % x 1.5 = 19 % of the view, width 65 % of the usable width, a crowd's share; the caller asks the engine, sfx.mjs
 * loudCap), never under today's. A ranked word has the whole ceiling (no share), so the engine's clamp would hold the
 * louder ranks at today's size; the map steps them itself and draws them unclamped at that size (live 2026-11-15: step 3's main word
 * stood no bigger than step 2's, and a screen thunder word ran off both sides).
 */
export function bigPx(px, step, cap, room = LOUD_K) {
  const s = stepOf(step);
  if ( s <= SIZE_DEFAULT || !(px > 0) ) return px;
  return Math.max(px, Math.min(px * STEP_K[s], cap > 0 ? cap * room : px));
}
/** A world word's cap height on screen (CSS px, mood factor included) at a SMALLER step, from today's (`px`): STEP_K times today's,
    never under the engine's legibility floor `floor` (or today's size, where today's already stands under it). The engine itself drops a
    caller's ceiling share (engine.mjs sizeCtx passes no ceilK to the size model), so a word held at its ceiling today would not shrink
    with a smaller natural size alone (live 2026-11-15: a big blast's main word at step 1 stood at 0.94 x today's) - the map steps it
    itself and draws it at that size. */
export function smallPx(px, step, floor) {
  const s = stepOf(step);
  if ( s >= SIZE_DEFAULT || s === 0 || !(px > 0) ) return px;
  return Math.max(px * STEP_K[s], Math.min(px, floor > 0 ? floor : 0));
}
/** the engine's legibility floor for a word (CSS px of cap height; size.mjs limits(), model = the engine's SIZE / L.sizeModel) */
export const floorPx = (vh, sizeK, M) => Math.min(M.floorMax, Math.max(M.floorMin, vh * M.floorVh)) * ((sizeK ?? 1) < 0.75 ? M.quietFloorK : 1);
/** a world word's cap height at any step from today's: smaller (smallPx), today's, or bigger (bigPx) */
export const steppedPx = (px, step, { floor = 0, cap = 0 } = {}) => {
  const s = stepOf(step);
  return s > SIZE_DEFAULT ? bigPx(px, s, cap) : s < SIZE_DEFAULT ? smallPx(px, s, floor) : px;
};
/** how far past the engine's loudest ceiling a word may go at step 3: a big blast's main word already stands at that ceiling (soft
    clamp, up to 1.15 x) today, so without room above it the loudest words could not step at all (live 2026-11-15). 1.3 x: at most
    about a quarter of the view height (19 % x 1.3) and 85 % of the usable width (65 % x 1.3) - loud, still not a wall over the scene
    (question SFXSIZE-1) */
export const LOUD_K = 1.3;
/** a ranked word's size on the screen (CSS px, fit "screen" = unclamped by the engine) at a step: scaled; at a bigger step held under
    the engine's own ceiling for its loudest word `capPx` (cap height incl. the mood factor `sizeK`), with no room above it - a screen
    word has no subject to stand off and no world to scroll, and a long thunder word already runs across the view (live 2026-11-15:
    at 1.3 x it ran off the side) - and never less than today's size */
export function screenSizeAt(size, step, capPx = 0, sizeK = 1) {
  const s = stepOf(step);
  if ( s === SIZE_DEFAULT ) return size;
  if ( s < SIZE_DEFAULT ) return size * (STEP_K[s] ?? 1);
  const k = sizeK > 0 ? sizeK : 1;
  return bigPx(size * k, s, capPx, 1) / k;
}
