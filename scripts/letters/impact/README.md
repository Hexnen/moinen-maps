# LETR impact frames (`L.impact`)

The few drawings of full force at the instant of a hit: the scene slammed to hard black and white or to its negative, the struck
figure as a flat silhouette on a black, white or colour field, burst stars, speed and focus lines, smears, the frame torn in two,
halftone, ink splashes, a chromatic split, a hold of the whole scene (hit-stop) and a shove of the frame. The lettering itself is
restrained; this is the brief, violent exception, and it lasts 2 to 24 ticks of the engine's 24-tick clock (83 ms to 1 s; 1.9.21
IMPACT4: the strongest blows are a one-second hand-drawn cut, since a roll is rare and its animation is watched for minutes).

Any effect uses it through one call. Nothing here knows about dice, tokens' tracks or map presets: callers say what kind of blow
it was, how strong, where and from where; the system picks the drawings.

```js
import { letters } from "<rel>/letters/index.mjs";          // or: const L = await MoinenLetters.engine();
const L = await letters(), I = L.impact;

I.play({ kind: "crit", magnitude: 1.7, subject: token, from: attackerToken, seed: `hit:${message.id}`, startAt });
```

Files: `plan.mjs` (pure: frame types, kinds, limits, the guard, the clock), `shapes.mjs` (pure, seeded geometry), `draw.mjs` (the ink
of each frame type on a 2D context), `index.mjs` (the player and the API), `gallery.mjs`, `check-impact.mjs`. The engine is touched in
three marked lines of `index.mjs` (`IMPACT hook 1/3..3/3`: the import, the attach after the engine is created, the registry entry) and
one section of `check.mjs` (8f).

## The call

`I.play(spec)` returns a handle at once: `{ id, plan, mode, alive, ready (Promise<boolean>: the first drawing is up), finished
(Promise<why>), stop() }`. `why` is `"done"`, `"stopped"`, `"replaced"` (a stronger impact took over), `"busy"` (a stronger or equal
one plays, or is scheduled, at an overlapping time: this one was not shown; impacts scheduled APART all play, 1.9.1), `"hidden"` (its token is not visible to this user), `"late"` (its shared time was already
over), `"off"` (switched off on this client).

| option | meaning |
|---|---|
| `kind` | `hit heavy crit blast slash landing ko shock word` (default `hit`); or let `I.pick(event)` choose |
| `magnitude` | 0..2 like the lettering's (0.5 = an ordinary blow). SIX strengths (1.8.2; the bounds 0.35 / 0.85 / 1.35 of the first build are still bounds): under 0.35 a graze, to 0.6 a scratch (both: a small star on the struck figure's rim, nothing done to the scene, the figure stays in sight), to 0.85 a solid hit (a jagged panel round the figure goes hard black and white), to 1.35 strong (full-field frames and a hit-stop), to 1.7 heavy, above that the whole set. Inside a strength the drawings still grow with the magnitude, so a series of blows builds. `I.steps` = the bounds |
| `subject` | what is struck: a Token / TokenDocument / token id; a point `{ x, y }` (`space: "world"` for scene coordinates, else screen px; `area` = its radius); a rectangle `{ x, y, w, h }`; an HTML element (a panel; a `<canvas>` or `<img>` also gives the silhouette); a LETR word's handle; nothing = the middle of the view |
| `dir` / `from` | where the blow travels: `dir` in degrees (0 right, 90 down), or `from` = the attacker (token or point): the direction is then worked out on each client's own screen. A `from` token this user cannot see gives NO direction there (it would tell where it stands; 1.8.2): the impact is radial on that client (`vision: "none"` overrides, as for `subject`). Without either the impact is radial |
| `seed` | any string or number all clients share: same seed, same drawings |
| `startAt` | this page's `performance.now()` time of the instant of the hit (the LETR convention; an effect's shared time converts to it). Every drawing change then falls on the same instant on every seat; a client that is late joins at the drawing that is up, one that is too late shows nothing. Without it the impact starts when its first drawing is painted (next frame) |
| `blowAt` | (1.9.1) the instant of the BLOW itself, same clock as `startAt`: the impact starts `plan.peakMs` earlier so its strongest drawing lands on that instant. With a lettered word: `blowAt: L.contactAt(wordHandle)` (the word's contact pose: a slam's squash, a drop's landing). `startAt` wins when both are given |
| `keep` | (1.9.1) something that must stay readable under the impact: a LETR word handle, an element, a rectangle `{ x, y, w, h }` (screen px, or scene units with `space: "world"`), or an array of them. A WORD (1.9.9 KEEPBOX) is not cut out: its own current picture is drawn ON the impact at its exact place, turn and size on this screen (followed every frame, standing still with the board during the hit-stop), and on every drawing that changes the scene it is knocked out of the drawing by a paper rim, a thin ink line and a short ink drop along the blow, all following the letters' own shape (an SVG morphology filter): the way a letterer puts the sound over the panel, readable on black, white and any scene, never a box. An element or rectangle still gets a hole in every drawing and in the scene's change (plus `keepPad`, default 6 px). A word on the `screen` layer is above the impact anyway |
| `inward` | (1.9.44) `true`: the waves of `ripple` run toward the subject instead of away (something lost) |
| `series` | (1.9.1) the blow's place in a series (0, 1, 2, ...): each later blow is drawn `I.series.step` (0.15) magnitude stronger, at most `I.series.max` (4) steps; the guard is unchanged |
| `over` | `"scene"` (default: over the map, under bars and windows, z 4) or `"ui"` (over every window, one under the lettering's `screen` layer, so a word on that layer stays on top); `z` or `parent` (an element) override |
| `above` | (1.9.46) `true`: the impact belongs to a show that lies over the map (an intro, a VS screen; with `parent`). The map is never read: none of its darks are drawn in, nothing of it is bent (`wind`, `recoil`, `jolt`, `ripple` show nothing: the caller bends its own show), a blast takes the whole view at any strength. A blow of the map never replaces it: one that overlaps is refused (`busy`) or, begun before, ends when this one starts |
| `detail` | (1.9.46) the longest side, in px, a figure's picture is worked out at: 224 (default) to `I.can.detail` (640); for a figure as tall as the view. `I.can` is missing in an older engine |
| `tone` / `colors` | accent pair: `hero fire blood volt toxic void dust`, or `colors: [accent, second]` (a power's own colours). Ink and paper are fixed. Since 1.9.22 (ENGPINK) no tone is pink: `void` is blue-violet #7258ff + cyan (was #b04cff) |
| `frames` | your own sequence instead of the kind's: `["shadow", { type: "slam", ticks: 2, punch: 1, stop: false }, "dots"]` (the limits still apply). 1.9.20: a step may carry `fig` (`"r" "i" "p" "k" "o"`, 1.9.21 also `"n" "d" "h"`, what the figures do in that drawing, see "The figures"), 1.9.21 `z` (the figures pop bigger at their place, at most 1.8; the area cap still applies) and `kick: -1` (that drawing's shove goes BACK against the blow, so a punch then a kick shakes the frame). A sequence without any `fig` gets one worked out from its peak: rims before it, own colours on it, then the negative, then posterised, rims after |
| `also` | (1.9.20) more tokens that take part as figures (the other tokens a crowd blow struck, a thrower): up to 8 figures in all with `subject` and `from`; each one only on a seat that may see it |
| `figures` | (1.9.20) `false`: no figure is drawn (the new ladders without the tokens taking part); `"rim"`: rims only, the art never changed. Can only lower |
| `hitstop`, `punch` | `false` turns the hold / the shove off for this call; `punch: 0.5` scales it |
| `paint` | (1.9.31 GPUPAINT) `"gpu"`: the drawings and figure layers are painted on graphics-card 2D canvases and sent to the card ahead without waiting (a `createImageBitmap` snapshot), never rastered or read back on the page's thread. Same plan, timing, guard and drawings; the pixels differ a little at shape edges (the card's anti-aliasing and filtering), see "GPUPAINT". Omitted (the default) = the software path of 1.9.30, byte for byte. A browser without `createImageBitmap` falls back to the software path |
| `vision` | `"none"`: show it even when the subject token is not visible to this user (and take a hidden `from` token's direction) |
| `reduced` | `true`: this caller's own reduced-motion setting. A caller can only LOWER: `true` reduces; `false` (or nothing) leaves the OS reduced-motion switch in charge (1.8.2; before, `false` overruled the OS). Only the client's own Motion setting `full` overrules the OS |
| `gentle` | `true`: the gentle variant for this call (a module's own "fewer effects" setting): no full-field frame, no hit-stop, everything inside a panel round the subject. Can only lower: `false` never raises a client that is set to `local` (1.8.2) |

Other calls: `I.prepare(spec)` paints everything ahead and returns `{ play({ startAt }) }` (use it when you know the blow is coming:
a roll being resolved, a projectile in flight); `I.plan(spec)` = the plan this client would show, without spending flash budget;
`I.pick(event)`; `I.show(type, spec)` holds ONE frame type up to 2 s (gallery, design); `I.gallery(opts)`; `I.stopAll()`;
`I.kinds`, `I.frames`, `I.tones`, `I.limits`, `I.steps`, `I.series`, `I.stats`, `I.busy`, `I.mode()`, `I.setMode("full" | "local" | "off")`.
1.9.23 IMPACT5: `I.seatMode()` = what THIS seat shows (`"full" | "local" | "static" | "off"`, its own photosensitive and motion settings
applied; `I.mode()` stays the table's setting), `I.warm(tokens?)` = work the tokens' art out ahead (none: the visible tokens, while idle),
`handle.trace` = the drawings this seat showed with their instants.
1.9.24 ENG24: every plan (`I.plan`, `handle.plan`, `prepare(...).plan`) carries `plan.tableMs` = the table's length of this impact (the
full plan's `ms` before this seat's safety): a reduced-motion seat (one still of at most 4 ticks) waits `tableMs`, not its own `ms`, to
stay in step with the table. `handle.trace` entries also carry `lag` (ms this seat ran behind the drawing's own instant).
`plan.peakMs` (1.9.1): ms from the impact's start to its strongest drawing.
1.9.30 LEADSTEP: `I.warm(list, { steps: true })` and `I.prepare(spec, { steps: true })` return steppers for a caller that warms in its
own idle moments and must give way to a show at once: `step(ms)` works on for about `ms` (one step at least) and returns true while
there is more, `done`, `cancel()` (nothing half done is kept; a stepped prepare played before it is done takes the drawings already
painted and paints the rest itself). Without `{ steps: true }` both are exactly as before.
1.9.39 IMPWARM: `I.warm(list)` (no `steps`) no longer works in the call: it puts the tokens at the head of the page's idle warm-up queue
and returns 0 (the ms spent in the call); the queue is worked off in steps of at most ~6 ms inside the page's idle periods (named tokens
first, then the visible tokens of the scene). `I.stats.warmed` counts emptied queues, `warmMs` / `warmStepMax` the time and the longest
step. A play whose figures are not warmed yet works their base out for at most 4 ms in the call; the rest is its first job.

Sizes (1.9.1): the star, the gentle panel and the cracks are sized from the subject as it is ON SCREEN (its picture's radius), with a
floor of 3 % of the view so a far-zoomed token still gets a legible mark; before, a small token far out got the view-sized floor.

A series planned ahead (1.9.1): call every blow at once, each with its own `startAt`/`blowAt`; they all play when their windows do not
overlap. Painting ahead is shared out over the display frames (at most two drawings or 6 ms per frame over every waiting impact) and a
token picture's figure (cut-out, tints) is worked out once and shared by every impact on it: five blows called at once used to give a
50-100 ms frame, now none over 18.5 ms (lane, 1600x900).

`I.pick(e)` -> `{ kind, magnitude }` from an event in the caller's terms: `{ type: "damage", share (0..1 of the track lost), crit,
fatal, cut, energy }`, `{ type: "roll", crit }`, `{ type: "blast" | "landing", area (grid squares) }`, `{ type: "word", magnitude }`.

## Frame types

| id | what | full field |
|---|---|---|
| `pop` | burst star (accent, paper core, ink line) with short ticks, where the blow lands | |
| `splat` | ink splash thrown along the blow, small star | |
| `lines` | speed lines along the blow, or focus lines to the subject when there is no direction | |
| `ink` | a jagged PANEL round the blow (at most 20 % of the view) where the scene goes hard black and white, ink lines inside it, a heavy keyline, a star (1.8.2: was the whole view, uncounted). Local, counted by the guard | |
| `slam` | the scene's black-and-white NEGATIVE, lines, an ink star | yes |
| `shadow` | black frame, the subject's picture inked on a paper silhouette, enlarged, on a two-colour star | yes |
| `glare` | paper frame, heavy ink lines, the subject as a black negative | yes |
| `swap` | accent-colour frame, halftone, the subject in ink with a paper line | yes |
| `window` | black frame with a torn star-shaped window on the scene's negative | yes |
| `smear` | the struck figure dragged back along the blow: one continuous swept streak in two colours with an ink keyline, torn by dry-brush gaps, the inked figure at its front (1.8.2: was three separate copies that read as bars) | |
| `tear` | a ragged paper band across the frame; one side of it is the scene's negative | yes |
| `rip` | the band alone, with a splash | |
| `dots` | halftone fan in the accent, star | |
| `shatter` | cracks running out, loose shards, a star; the scene goes hard black and white inside a panel round the blow (local, counted by the guard; 1.8.2: was the whole view) | |
| `chroma` | the scene's colour plates pulled apart along the blow | |
| `ring` | a thick broken shock band in the accent with ink and paper keylines, chunks thrown off its rim, ticks running outward, a halftone rim in the second colour (flattened for `landing`) | |
| `fade` | last drawing: the star's afterimage as a hollow outline, puffs of dust thrown along the blow, thin ticks, accent specks | |
| `rest` | nothing (a wait: the still drawing of reduced motion waits for the blow's instant with it) | |
| `fig` | (1.9.20) the figures held on the frame with the blow on them: two knock-back echoes (outlines of the struck figure along the blow, fainter further back), ink and accent flares out of the contact point, a small paper star; the scene untouched | |
| `cracks` | (1.9.20) `shatter`'s ink (cracks running out, shards, a star) WITHOUT the scene's change: a rung after a slam that must not spend a flash | |

A drawing may also carry `stop` (hit-stop: the canvas ticker is held, so tokens, weather and effects stand still under the frame) and
`punch` (the board element is shoved along the blow and settles in two steps). Both are undone at the next drawing, at the end, and
by a watchdog timer that fires even when the frame loop is dead (a hidden tab).

The subject: a token gives its live texture (no fetch, no read-back of the WebGL board); the frames that show it alone enlarge it so the
struck figure fills its share of the frame at any zoom. A point or a panel has no silhouette; those frames then draw a star in its place.
The picture is read once into a small software canvas (at most 256 px) and turned into the figure's own outline and an inked copy (dark
parts and edges in ink, the rest paper; the negative for the light frames). A ROUND portrait token (alpha = a disc) or a square one has
its background removed by the colour of the ring just inside its rim (a flood fill from there, following gradients), so the head and
shoulders stand out instead of an inked disc; a busy painting whose background cannot be told from the figure keeps its disc (1.8.2).
A picture that cannot be read (another origin) falls back to its alpha and a filter.

Every ink shape carries a keyline of the opposite value: speed and focus lines too (1.8.2), so they read on a dark busy map.

## The drawn cut (1.9.43 - 1.9.46 ANIME): every kind

The kinds are not comic drawings on the token. Each is one short cut over the whole
view, drawn on the graphics card. The critical is the full set: `wind` (up to 3 ticks: the board darkens and is pulled in) -> `crack` (black, a
white split) -> `flare` (white; the figures as ink, thick brush lines, long shadows) -> `hold` (black; one white brush stroke through the struck
one, standing still) -> `nega` (black on blue) -> `recoil` (the board itself bends away from the blow and settles). No stars, dots, splats, rings or
token recolouring. The strongest is 24 ticks. It ends on the clean scene.

**Blast and landing (1.9.45)**: no pair, the point is the lamp. `wind` -> `core` (black, a ball of light with rays; a landing: black round the one
who came down, the ground's strokes running in) -> `blaze` (the light everywhere, every figure inked with a long shadow thrown away from the point,
the map's own darks drawn out the same way) -> `nova` (step 5 alone: deep blue, the white ball) -> `recoil` (a wave runs out from the point). Step 1 is the
wave alone (followers of a volley). `reachOf(step, area on this screen)` (anime.mjs) = how far the light gets: past it the living map goes on, with no
edge; only step 5 always takes the view. Pass the figures round it as `also` (at most 8): they are what throws the shadows. The point may lie off the
view. A caller's `area` therefore matters: it is the size the eye reads.

**A weaker blow is the same cut with less of it**, never other ornaments: step 0 has no drawing (`jolt`: the picture gives a little), step 1 one
drawing and the recoil, step 2 crack, flare, hold, recoil in 8 ticks (one flash); from step 3 the holds and the bend grow, the negative comes at
the top (a knock-down always ends in it). How far the board bends follows the strength (`ampOf`). The kinds differ in what they do:
- `slash`: `cut`, one thin white line across a black view; then the two halves of the board slide apart along it and close again.
- `shock`: no brush stroke; the backlight alone, up to three drawings of it, the colour split wider than the shove.
- `stress` (1.9.44, a new kind) is no blow: `mind`, the view in the negative with brush waves round the token, which stands still in them; then
  `ripple`, the board in waves round it. Nothing is struck, nobody lunges. `inward: true` on the call: the waves run in, not out.
- `wave` = the same waves in ink on white (a caller's `frames`, for something won).
- `word`: a result that hits nobody: the cut without figures, round the word.

- **Any picture.** The figures are the tokens' own pictures turned to two tones (`cutout.mjs`), whatever is on them: a cut-out, a round
  portrait, a vehicle from above, rotated or several squares wide. Nothing is recognised and no file is needed: it works from what the seat sees.
- **Where it is.** `anime.mjs` (pure: what each drawing is made of), `anime-gl.mjs` (the card: four programs, an own canvas over `#board`, under
  the words and the interface), `cutout.mjs`. Plans, times, seeds, hidden attackers and safety are the engine's own, as for every kind.
- **Never waits.** The programs compile in the background after the scene opens (3-4 s) and are rehearsed small; nothing is read back from the
  card. Until then, with no WebGL2, or after a lost context the blow is painted by the 2D twins (`twinPlan`) at the same ticks. `I.card` tells:
  `none booting compiling ready lost off`; `I.stats.anime` has the times.
- **Flashes.** A white drawing directly after another full-view one carries the same light (`carry`) and is not a new flash; every other one is.
  At most two in any second. Gentle and local seats see calm types, reduced motion one still.
- **A series.** While an impact still shows, the next blow's tension is shortened (`trimWind`), never its contact. A second beat of one event
  is `jolt` (or `ripple`): the bend alone. A `recoil` left behind a drawing the guard refused becomes `jolt` too, so the board does not jump to grey.

## The figures (1.9.20 IMPACT3)

The tokens themselves take part. On every drawing of a kind's ladder (and of a caller's own `frames`) the struck `subject`, the attacker
(`from`) and any `also` tokens are drawn by the impact layer at their own place, size, turn and flip on this screen, from their own
art (the token's texture read once into a software canvas of at most 256 px, cached per picture and shared by every impact). What a
drawing does to them is its `fig`:

| fig | what the figure does |
|---|---|
| `r` rim | a lit rim on its TRUE outline (the art's alpha, not a disc or a box): an ink line outside, the accent inside it, both a little thicker on the side the blow comes from, boiling a little from tick to tick (seeded); the art untouched |
| `i` negative | the art's colour negative inside the rim (a warm face goes cyan, a dark coat white) |
| `p` posterised | the art cut to three flat tones: ink, the impact's accent, paper (by its own light and dark thirds; the cut-away portrait background inked) |
| `k` inked | the art inked hard black and white, like the `shadow` frame's figure, at its true place and size |
| `o` own colours | the art in its own colours with the rim: on the scene's negative or a black field the figure stands out as the one thing in colour |
| `n` hue negative (1.9.21) | the art's hues turned half a circle, EVERY PIXEL AT ITS OWN LUMINANCE: reads as the negative (a blue square goes orange, a green costume magenta) but changes no light |
| `h` hue cycle (1.9.21) | the hues turned by an angle the seed gives per drawing (each held tick a new colour), each pixel at its own luminance |
| `d` duotone (1.9.21) | the figure's darker half in the impact's accent A, its lighter half in accent B, each pixel at its own luminance |

The rim's accent is one of two tones chosen by the seed, never red under the guard; a red pixel in a figure's negative or posterised art
is drawn as `SAFE_RED`. Frames that already show the subject enlarged (`shadow`, `glare`, `swap`) leave the struck figure to themselves
and still draw the others. The ladders put the palette jumps on ONES under the hit-stop (each held tick a new palette) and release on
twos; a seed swaps the order of the negative and the posterised jump, so two blows of the same strength do not cut alike.

Safety of the figures (on top of the table below). **Since 1.9.23 (IMPACT5, the owner on the old limit for ordinary seats: «Poluzuj»)
the rule is:** on an ORDINARY seat the figures may change the brightness (a bright treatment `i p k`, or an enlargement that covers the
scene round a token) of at most `LIMITS.figAreaOpen` = 25 % of the view's short side squared (min(W, H)^2: 14 % of a 16:9 view) on every
drawing that is not itself a flash; each figure is counted at its LARGEST possible size (its cut-in cap below), so the decision depends
on the figures' art and roles only, never on the zoom or the screen. A PHOTOSENSITIVE seat (the gentle variant: Foundry's
photosensitive mode, `flashes` off, `motion: gentle`, `impact: local`, a caller's `gentle: true`) still draws the figures with their rims
only, nothing enlarged, no art changed; a REDUCED-MOTION seat one still drawing: both exactly as before. The scene's flash rationing (2
per impact, 2 per rolling second, saturated red 1 %) is unchanged for every seat.
(1.9.20-1.9.22: `LIMITS.figArea` = 2.5 % of the view at the size on THAT screen, under WCAG 2.3.1's small safe area of 2.78 %; a seat
zoomed closer then got the luminance-held twin while the far seat got the negative: two pictures of one blow. `figArea` stays exported
and is no longer applied.)

1.9.21 IMPACT4 (the owner: colour inversions ON the tokens, accents on their edges, more, more dynamic). In 1.9.20 a token of ordinary
size at the table's zoom (The Warehouse at 0.75: 262 px = 4.8 % of a 1600 x 900 view) was already over the cap and got rims only, and a
full-square token (a minion's blue square) showed nothing else. Now:
- **Luminance held, not light.** WCAG 2.3.1 measures a flash in relative luminance; `n`, `h`, `d` turn every pixel's colour and fit it
  back to that pixel's own luminance (`heldPixels`, `fitY`: within 0.004, measured on 20 000 pixels in check-figures; saturated red
  moved toward the grey of the same luminance). They move ink, not light, so they take no area and no flash slot, at any size.
- **Over the cap a bright treatment becomes its held twin** (`i` -> `n`, `p` / `k` -> `d`) plus a SLICE of the true bright art cut along
  the blow (an ink and paper cut line through the figure), as big as the area left allows (8 to 50 % of the figure). So a big token at
  a close zoom is turned, sliced and lit, never only rimmed.
- **Pops**: a drawing's `z` (1.25 / 1.55 on the ladders) draws the figures bigger at their place, stretched a little along the blow;
  a figure small on this screen pops more (at most 2.2 x). A pop covers the scene round the token, so it is counted against the same
  area cap (base x z^2); a figure that does not fit keeps its size. On a FLASH drawing (one of the two the guard rations) the figures
  take no area: that drawing is already a counted flash.
- **The enlarged frames show the token's own art**: `shadow` its negative, `glare` posterised, `swap` inked (a portrait: its cut-out
  figure; a full-square art: the whole art), instead of a flat silhouette.
- **A portrait's own figure gets its edge**: the cut-out inside a round or square portrait gets an ink line and the accent inside the
  token, so the struck person is lit, not only the token's disc.
- The gentle variant (photosensitive seat, `local`, `gentle: true`) and reduced motion still draw rims only, no pop, no held colour;
  `figures: "rim"` asks the same of one call.

Who is drawn: a token passes the same visibility rule as the impact's subject on this seat (a GM-hidden token is never drawn, its outline
neither, on a player's seat; a token out of the player's sight neither). A hidden attacker gives neither a direction nor a figure (as
before for the direction). What is drawn where differs per seat only as the seat's own pan and zoom; the plan (what each drawing does
to the figures, which rim tone) is a function of the call, the same on every seat.

Following the token (1.9.21 IMPACT4): in the full mode each figure of a drawing is painted on its own small canvas and moved every
display frame with its token (a CSS transform from the token mesh's world transform: the pose another effect gives it, a knock-back,
a fall; one frame old at most; frozen while the hit-stop holds the ticker); an element subject follows its box. The gentle panel keeps
its figures inside its clip, painted where the blow found them (1.9.20 behaviour). Before 1.9.21 the figure stayed where the blow found
it while the token's reaction moved.

### The cut-in (1.9.23 IMPACT5; removed in 1.9.27, see the next section)

The owner after IMPACT4: «bardziej jak sakuga mad ... Dynamiczniej». Measured before: after ~200 ms only token-sized changes were left,
and at a far zoom (a token of 20-30 px) the whole cut read as a few blinking pixels; a seat zoomed closer got another picture than the far
one (the 2.5 % area cap); splashes, rings and residue without the figures covered the struck token. Now:
- **The camera cuts in on the star for the whole impact.** The star is the struck figure; with no struck figure (a critical with no
  target) the attacker `from`; else the first figure `also` names. Every drawing carries `cu` (0..1) and `kb` (plan.mjs `cutIn`): the
  star is drawn enlarged AT ITS OWN PLACE to about 34 % of the view's short side (at least 1.3 x its token, never past `LIMITS.cutMax` =
  44 %), the other figures a little (up to `cutMaxOther` = 16 %). `cu` grows over the lead-in (to 35 %), stands full from the contact
  through the hold, and eases back over the release, so the last drawing still moves; the strength sets how far (steps 0-2: 50 / 60 /
  80 %). The contact's pop (`z`) adds on top inside the same cap. A token already larger than the cap on this screen is not enlarged.
- **It moves.** `kb`: a wind-up AGAINST the blow over the lead-in, a shove on the contact, a drift along the blow through the release (up
  to 22 % of the cut-in's size); the star is kept in the view (pulled in by at most half its size: a token off the screen stays off).
- **The ink is laid round the cut-in** (`frameEnv`): stars, rings, splashes, flares, panels and the knock-back echoes are sized and placed
  from the enlarged star, not from its token, at every zoom.
- **Every drawing of a ladder carries the figures** (a rim before the blow, the figure in its own colours after it, where a ladder named
  nothing): no splash or ring is drawn over a bare token any more.
- **The same picture on every seat**: the open area rule above counts each figure at its cut-in cap, so a close seat and a far seat give
  every figure the same treatment and both show the star at the same share of their view.
- **The rim stands off the figure's edge** (`rimFor`): the seeded accent stays unless it is close to the colour of the art's own edge
  (a yellow ring of a portrait), then the other accent, paper or ink, whichever stands off most.
- **No pink by the engine's choice** (ENGPINK): a token's negative (`i`), hue negative (`n`) and hue cycle (`h`) are turned out of the pink
  band (`unpinkRgb`: OKLCH hue 290..360 / 0..15 -> blue-violet 284 or red-orange 22, at its own lightness; the held ones fitted back to
  the pixel's luminance). A token's own colours (`o`) are its art and stay.
- **Nothing the first use costs falls inside the impact** (item 2): the art of every figure is worked out at the call (`warmFigs`),
  the visible tokens are worked out while the browser is idle after `canvasReady` (`I.warm()`), the player paints two drawings ahead,
  and a flash or hit-stop drawing shown in a frame that then ran long (> 50 ms) stays one more display frame (`stats.held`). Each
  handle keeps `h.trace`: `[{ i, type, fig, at (ms after the start), frame (ms of the display frame that presented it) }]`.
- **1.9.24 ENG24: a loaded or cold seat shows the same drawings** (CALLER5-E3/E4). Live on 1.9.23 (lane 5, GM throttled 4x, player 3x,
  cold pages): a critical on a 27 815-colour token showed 3-4 of 19 drawings on the GM and 7-9 on the player, different ones; the impact's
  frame callback ran up to 197 ms. Three causes, three fixes:
  1. The held twins (`n d h`), the posterised art, the slices' projections and the subject's inked figure were worked out in the frame
     that first needed them (10-35 ms each on a 256 px picture, 3-5 x that loaded). Now only the figures' base is done at the call
     (`warmBase`); `artJobs(env, plan)` walks the plan's drawings without drawing (the same seeded draws) and lists every other art as a
     job; the player works them off one per task between frames (MessageChannel), before they are due. A job not done in time is simply
     worked out where it is needed, as before: the picture is the same.
  2. A 2D canvas only records; the browser rasters it in the frame that first shows it (1-6 ms the view, 10-28 ms a figure layer).
     `paint()` now reads one pixel of each canvas it paints, so the raster happens where it is painted; after the jobs the player paints
     up to 5 drawings ahead between frames (one per 8 ms over every impact; for an impact that plays, starts within 250 ms, or is the next
     to start within 1.5 s: from the call on).
  3. The catch-up: a drawing this seat passed and never showed comes next (one per display frame) while it ended less than `LAG_MS`
     (10 ticks) ago; past that only key drawings (a flash, a hit-stop, the peak) are caught, within 2 x `LAG_MS`; plain ones between are
     skipped. The stall hold (one more frame for a key drawing) is not applied on a seat already running late. The watchdog gives a late
     seat whose frame loop is alive 2 x `LAG_MS` more, once. Checked by `check-seats.mjs` seats `slow100` (10 fps with 220 ms stalls)
     and `slow160` (6 fps): same endings as the GM, the GM's drawings in order, every flash and every opening drawing.
  4. The first impact of a page was cold (its frames about twice as long): once per page, while idle after `canvasReady`, every frame type
     is painted once on a 160 x 90 canvas and each backdrop filter is shown for one frame on a 1 px box (`rehearse`).
  Live after (lane 5, 2026-11-15, cold pages, recording at 60 fps, GM + player 1600x900): an ordinary roll 6 of 6, three criticals
  (two starring Mauler B) 19 of 19 on BOTH seats, the first roll's longest frame 26 ms (was 66). Under CPU throttle (GM 4x, player 3x)
  every flash drawing now shows on both seats (was 1 of 2 on each critical) and 5-13 of 19 drawings (was 3-9); one critical's drawings
  cost about 19 ms each on an unthrottled machine (the figure layers: ~42 scaled copies), so a 4x-throttled seat cannot paint 19 in a
  second and still leaves plain drawings out, differently per seat (bounded by `LAG_MS`).
The gentle variant and reduced motion get none of this (no `cu`, no `kb`, rims only), exactly as before.
Live (lane 5, 2026-11-15, GM 1600x900 + player 1366x768 at unequal zooms, 60 fps film clock): six impacts (hit, heavy, crit, crit
without target, knock-down, a crowd of 7 with one GM-hidden token never drawn on the player) showed every drawing on both seats at the
same instants within one frame; no frame over 20 ms; the call's warm-up took 0-31 ms before the start (0 when the idle warm-up had run).

### The flash frames' star is the token's (1.9.28 SAKUGASTAR)

The owner on 1.9.27's film: «gwiazda za duża» (the star is too big). 1.9.27 had kept the black frame's star (`shadow`) and the star
window (`window`) at the view's size, as part of the flash: round a 60 px token on a 1600 x 900 view the shadow's star reached about
680 px from the token (most of the screen), the window about 700 px. Now, when the subject is a token:
- `shadow`: the black field stays the flash (a full field, counted as before); the star is the token's collar, `flashStar(e)`: shape
  `FLASH_STAR` (16 spikes, inner 0.62, no long spike, jitter 0.2, stretch 1.2 along the blow, a core in the second tone at 0.74), its
  whole reach fitted inside `nearR` (90 px for that token, 3 token radii); two-tone focus lines start just past its tips (`lineIn`) and
  run off the screen, so the frame still bursts over the whole picture.
- `window`: the star-shaped window cut in the black is the token's collar too (`windowStar(e)`, no long spike, inside `nearR`, keyline
  in proportion), with two-tone focus lines outside it; the rest of the screen is the black flash.
- A subject that is no token (a point, an element) keeps 1.9.27's screen-sized star and window. Plans, flash classes, the guard,
  timings and seat equality are unchanged (check-figures 3c measures the star and the window on a recording context).

### On the token, not on the screen (1.9.27 SAKUGATOKEN; replaces the cut-in above; since 1.9.43 not the crit and strong ko, which are the drawn cut)

The owner on the impact frames at full strength (the 1.9.23-1.9.26 cut-in, called "sakuga mad" at the table): «robi efekty tokenowe na
cały ekran a powinno być tylko na tokenie. na cały ekran błysk i efekty ale nie naklejki» (it puts token effects over the whole screen,
they belong on the token; the flash and effects may take the screen, the stickers may not), «na żetonie i bliskich okolicach» (on the
token and its close surroundings), «raczej wolałbym morfowanie niż naklejki» then «naklejki spoko ale ze smakiem» (stickers are fine, with
taste; morphing preferred), «i token nie powinien się powiększać» (the token must not get bigger). Measured on 1.9.26 (a 60 px token, a
1600 x 900 view): the cut-in drew the struck token at about 300 px (5 x), the pop up to 2.2 x on top, `shadow` / `glare` / `swap` up to 8 x;
the stickers were sized from the view (`burstR` floor 13 % of the short side): the halftone ring reached about 400 px, the cracks a third
of the screen. Now:
- **The token keeps its size.** `LIMITS.figScale` = 1: `cutScale` returns it, `cutOffset` is [0, 0], `frameEnv` is the identity, no pop
  (`z`) and no knock-back offset (`kb`) moves or scales a figure; `shadow` / `glare` / `swap` draw the figure at its token's size (`figUp`;
  `blowUp` stays exported, unused); the smear's sweep copy no longer grows. `cu` / `kb` / `z` stay on the frames (read-only, unchanged
  plan): they now drive the morph.
- **Stickers stay on the token and its close surroundings.** `nearR(e)` = max(`LIMITS.nearK` (3) x the token's radius, `LIMITS.nearMin`
  (5 %) x the short side) round the struck token's centre (Infinity when the subject is no token: an element or a point keeps 1.9.26's
  sizes). Every drawing that pastes ink round a token is fitted inside it (`nearFit`: a shape of radius r reaching `reach` x r from its
  centre is shrunk until it fits): burst stars (`burstR` = min(the view's `flashR`, 0.6 x nearR)), splats, halftone rings, rings with
  their chunks and ticks, puffs, cracks and shards, focus lines round the token, flares, the knock-back echoes, the smear streak, the ink
  panel and the gentle panel (`local.r`). Strokes and dot pitch scale down with the shape so a small sticker is not a blob.
- **The screen keeps the flash and the effects.** Full-field frames (`slam`, `shadow`, `glare`, `swap`, `window`, `tear`),
  speed lines across the screen, the chromatic split, the tear and
  the frame punch are the screen's, unchanged. Flash rationing and every safety limit unchanged.
- **Morph instead of growth.** On a full seat, a figure drawn on a drawing with a contact pop (`z` > 1) or a held cut-in (`cu`) is bent
  INSIDE its own outline (`morphAmt`, `morphed`): its picture is cut in 12 bands across the blow, each shifted along it by a seeded,
  mostly sine profile (at most `LIMITS.morphMax` = 13 % of its size), then masked by the figure's own outline (destination-in), so the
  token warps and quivers in place and nothing leaves its silhouette. Hardest on the contact (morph 1 at z 1.55), a quiver on the hold
  (0.35 x cu), the struck figure (the star) fully, the others at 60 %. No morph on the gentle panel or reduced motion (rims only, one
  still, as before). Seeded from the drawing's seed: the same bend on every seat.
- **Same picture on every seat**: nearR is the token's own radius on that screen times a constant, so every sticker keeps its share of
  the token at every zoom; the figure-area rule still counts each figure at its `cutMax` size (zoom-independent; nothing is drawn there).
- Callers: the plus-ultra splash keeps its letters off the star's box; with an engine that tells `limits.figScale` that box is the
  token's own box (letter-plan `starBox(..., fig)`).
- Checks: check-figures section 3b (every sticker type x 4 token sizes x 6 steps x 3 strengths x 2 directions inside nearR plus the
  strokes; the same drawing for no token still reaches far; the screen effects still cross the screen; the enlarged frames at the token's
  size; the morph's rules, mask and centring), check-impact (the step's `flashR` / `burstR`).

## Kinds

`hit`, `heavy`, `crit`, `ko`, `slash`, `shock`, `stress`, `word` (the drawn cut, see above; their tones show only on the 2D twins and the calm
variants), `blast` and `landing` (the drawn cut from a point, below). Each has SIX strengths (`KINDS[kind].steps`; `tiers` is kept as a view of four of them); no two strengths of a kind
draw the same, and the strongest are longer and hold longer. `I.gallery()` plays them all.

Ticks / flash drawings / hit-stop ticks per step 0..5:

| kind | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| hit | 3/0/0 | 5/1/1 | 7/1/3 | 9/1/4 | 14/1/5 | 17/2/6 |
| heavy | 4/0/0 | 5/1/1 | 8/1/3 | 11/1/5 | 15/1/7 | 18/2/7 |
| crit | 6/1/2 | 8/1/3 | 10/2/5 | 17/2/7 | 19/2/8 | 24/2/8 |
| blast | 4/0/0 | 6/0/0 | 8/1/0 | 11/1/3 | 16/1/4 | 23/2/6 |
| slash | 3/0/0 | 5/1/1 | 7/1/3 | 9/1/4 | 14/2/6 | 18/2/7 |
| landing | 4/0/0 | 6/0/0 | 7/1/0 | 11/1/3 | 15/1/4 | 21/2/6 |
| ko | 6/2/2 | 7/2/3 | 9/2/4 | 15/2/7 | 19/2/8 | 24/2/8 |
| shock | 3/0/0 | 5/1/1 | 7/1/3 | 9/1/4 | 13/2/5 | 17/2/6 |
| stress | 4/0/0 | 5/1/1 | 6/1/2 | 9/1/2 | 13/1/4 | 16/1/5 |
| word | 3/0/0 | 5/1/1 | 7/1/3 | 8/1/3 | 10/1/4 | 13/1/5 |

History, true today only for a caller's own `frames` of the old types: 1.9.20 IMPACT3 rebuilt the ladders in
hand-drawn timing (the owner: more like sakuga MAD, colour inversions on the tokens, accents on their edges, more effects, more dynamic).
(1.9.21 IMPACT4; 1.9.20 had 9-12 ticks at steps 3-5 with a 4-tick hold. Still at most 2 flash drawings at every step: the longer cut adds
held palette drawings, pops, slices and own-art frames, not flashes. Step 3 stays at most 11 ticks so a rapid series ~0.48 s apart
still plays; steps 4-5 are the rare table show.) The strongest one-on-one blow (hit / heavy / crit / ko step 5) is the whole second:
lead lines, the enlarged negative on black (held), the slam with the figure in its own colours popped, then on ONES under the hit-stop
negative -> posterised -> hue -> negative -> duotone (popping 1.55 then 1.25), then on twos the colour split, cracks, halftone, the ring,
the figure back in its own colours, a splat, rims fading. A seed swaps the hue and duotone rungs and, from step 3, rotates the release
drawings, so two blows of the same strength differ.

What each step of those two does. 1.9.24 ENG24 (CALLER5-E2, the owner: a show for its full length,
also on the low rungs): steps 0 / 1 / 2 last 6 / 8 / 10 ticks (250 / 333 / 417 ms; were 2-4 / 4-6 / 5-7): a lead-in tick of speed lines
with the figures rimmed, the blow as before, then the figures held in their luminance-held twins (`n d h`), rings, halftone, a splash and
the settle. No flash drawing and no bright palette jump was added (the guard's count and the build of the strength are unchanged). Step 3
stays 10-11 ticks (a rapid series, blows 0.48 s apart, must still play); `word` is unchanged.
- steps 0-1 (graze, scratch): the scene untouched; the star at the figure's rim, the figure lit at its edge, at step 1 flipped to its
  negative for one tick, then held with its rim. 1.9.19 showed a star only.
- step 2 (solid): the panel goes black and white with the figure IN ITS OWN COLOURS on it, then the figure's negative, then posterised
  with a kick back (the frame shakes); a halftone fan, rims dying. 1.9.19: the panel, a star, the fan.
- step 3 (strong): a lead-in tick (lines, the figure rimmed or inked), the black frame with the inked figure held under the hit-stop, the
  scene's negative with the figure standing out in colour, the figure held as a negative (hit-stop), then posterised with cracks, a
  splash or a colour split on a kick back; rims fade. 1.9.19: the same frames without the figures, shorter, one shove.
- step 4 (heavy): as 3, plus two palette jumps on ones under the hit-stop (negative, posterised) with the frame shaking, a colour split,
  a ring or halftone, the posterised figure held.
- step 5 (the whole set): 12 ticks, 3 or 4 of them held; the critical's until 1.9.42: lines, the torn window with the figure in colour (held), the
  negative slam, the negative then posterised figure (held, shaking), the colour split, the figure back in its own colours, halftone,
  the ring, rims fading. Pinned as the most spectacular rung of all (`check-figures.mjs`).
Every ladder is designed with at most two flash drawings, so on a lone impact the guard never has to thin it (a series may still be
thinned by the rolling second, as before).

The ladder the owner named, as `I.pick` gives it (check-impact.mjs pins it: every rung different, each with more force than the last):

| event | pick | what it draws |
|---|---|---|
| a scratch (3 % of the track) | hit 0.31 | no drawing: the board gives a little |
| a solid hit (20 %) | hit 0.69 | the short cut: black split, backlight, brush stroke, the board bends (8 ticks) |
| a heavy hit (45 %) | heavy 1.24 | the same with the stroke held and a stronger bend (11 ticks) |
| a knock-down | ko 1.6 | the drawn cut, ending in a long negative |
| a critical | crit 1.73+ | the whole drawn cut: crack, flare, hold, negative, the board bending back |

## Safety (the limits enforced)

Full-screen flashes and inversions can harm photosensitive viewers. The engine's own preferences decide (namespace `moinen-letters`;
`L.prefs`), plus one client setting of this feature, `moinen-letters.impact` = `full | local | off` (`I.setMode`; since 1.8.2 a row
"Impact frames" in the engine's settings window, group Accessibility, for every player).

| limit | value | where |
|---|---|---|
| length of an impact | at most 24 ticks = 1 s (1.9.21; was 12 = 500 ms); one drawing at most 4 ticks | `planImpact` (also a caller's own `frames`) |
| hit-stop | at most 8 ticks = 333 ms per impact (1.9.21; was 4) | `planImpact` |
| the figures' colours (1.9.21; 1.9.23 IMPACT5 «Poluzuj») | ordinary seats: bright treatments (`i p k`) and enlarged figures share `figAreaOpen` (25 % of min(W, H)^2, each figure counted at its cut-in cap, so every seat decides alike) on non-flash drawings; the cut-in's star never larger than `cutMax` (44 % of the short side), the others `cutMaxOther` (16 %) (1.9.27 SAKUGATOKEN: nothing is enlarged any more, every figure at its token's size, `figScale` 1; the area is still counted at the cap; stickers within `nearR`); photosensitive (gentle) seats rims only, reduced-motion seats one still, both unchanged (1.9.20-1.9.22: `figArea` 2.5 % of the view on every seat); held treatments (`n d h`) keep every pixel's relative luminance within 0.01 (measured 0.004) and never give saturated red, so they need no area | `figTreat`, `heldPixels` |
| flash drawings, guard on (`photosafe`, the default) | a FLASH is a full-field frame OR any drawing that changes the scene's brightness behind it, even inside a panel (`ink`, `shatter`, the gentle variant's panels; `isFlash`). At most 2 per impact AND at most 2 in any rolling second on this client, counted in the SAME log as the words' flash frames; over the budget a full frame becomes its quiet twin (`slam` -> `ink`, `shadow`/`window` -> `pop`, `glare` -> `lines`, `swap` -> `dots`, `tear` -> `rip`) and a twin or panel that would still change the scene keeps its ink and leaves the scene alone. The slam is kept first. Two flashes a second is under the three of WCAG 2.3.1 (1.8.2: before, `ink` and `shatter` turned the WHOLE view black and white uncounted, and the guard's twin for `slam` was that whole-view `ink`) | `safety` |
| scene changed by a drawing that is not full-field | only inside a jagged panel of at most 20 % of the view round the blow (`localPanelR`, `backClip`) | `draw.mjs` |
| saturated red (R / (R+G+B) >= 0.7, stricter than WCAG's 0.8) | under the guard covers at most 1 % of ANY drawing (`LIMITS.redArea`): every red accent (a kind's, a `tone`, a caller's `colors`) is drawn as the deep crimson `SAFE_RED` (#b02840, 0.63); the guard off keeps the red. Measured in check-impact.mjs on every frame type x red tones x subjects (1.8.2: before, the knock-out's shadow frame threw red spikes over the black field: ADVI 18) | `draw.mjs` `guarded` |
| halftone | the `dots` drawing stays inside a disc of a quarter of the picture whatever the size of the subject (`dotsReach`); only the rationed `swap` frame may cover the frame with dots | `draw.mjs` |
| `flashes` off, `motion: gentle`, `impact: local`, or a caller's `gentle: true` | the GENTLE variant: no full-field frame, no inverted scene, no hit-stop; every drawing is clipped to a jagged panel round the subject of at most 20 % of the viewport; the shove is halved (`gentle`: none, and no chromatic split); its black-and-white panels are still counted by the guard | `safety`, `draw.mjs` |
| reduced motion (`motion: reduced`; `auto`/`gentle` with the OS switch, whatever the caller passes; a caller's `reduced: true`) | ONE small still drawing (the star, sized by the strength) for at most 4 ticks, standing at the INSTANT of the full plan's blow (its first star, panel or full frame; a `rest` before it): nothing moves, nothing is done to the scene, and a reduced seat shows the blow when a full seat does (1.8.2) | `safety`, `peakOf` |
| off | `enabled` off (the lettering's master switch) or `impact: off`: nothing is created | `modeFor` |
| frame shove | at most 2.2 % of the viewport, and never past the zoom that covers it | `punchAt` |
| chromatic split | plates at most 1.2 % of the viewport's short side apart | `index.mjs` |
| one at a time | an impact whose time window overlaps another's is shown only when it is stronger than every one it overlaps; it then CUTS them at its own start (a time on the shared clock: the cut one keeps the drawings that began at least a tick before, ending there); windows apart all play (1.9.1: before, a series called at once kept only its last, strongest blow). 1.9.9 KEEPBOX: decided on the windows of every call planned on this page (also one this seat shows late or cannot see), never on what happens to be alive: before, a seat that got a call a little later found the earlier blow over and showed both, while the other seat refused one (ADVX 6) | `play`, `cutAt` |
| the same pictures on every seat (1.9.9 KEEPBOX) | identical calls give identical drawings on seats with the same safety settings: (1) the guard runs for every planned call, also one shown late or not visible here, so both seats spend the budget alike; (2) a word's own flash accent inside an impact's second (1 s round its window) gives way and takes no slot (`prefs.filterPlan`, `tools.state.impactWins`): the GM's private damage numbers used to take slots the player did not have and the impacts after them were thinned differently (ADVX 6, C 16-19); a word too big to flash on one seat still takes its slot; (3) no drawing is skipped: one passed by less than 4 ticks that this page never showed comes first, for one display frame (a seat at 20 fps or one that dropped a frame used to lose one-tick stars). Proved by `check-seats.mjs`: seats at 60 / 144 / 30-with-stalls / 20 fps, other clocks and delays, the GM with private numbers, agree on every call; before the fix the same run differed on 11 of 16 calls | `play`, `nextDrawing`, `prefs.mjs` |
| a kept rect (`keep`) | an element or rectangle is cut out of every drawing AND of the scene's change, so a panel there is never flashed or inverted; a kept WORD is drawn on top with its rim instead (1.9.9) | `applyKeep`, `keepWords` |
| never outlasts itself | watchdog timer = the plan's length + 300 ms; scene change stops it | `play` |

The timing never differs between clients: a guarded or gentle client shows other drawings for the same ticks.
Verified on film (1.9.1, 2026-11-14): the five-blow ladder on a dark (darkness 0.9), a mid-grey (darkness 0) and a bright (white
veil 0.92) scene gave at most 3 whole-picture transitions (>= 25 % of the view by >= 0.1 relative luminance, darker side < 0.8) in any
second = 1.5 flashes, under WCAG's 3; reduced motion gave 1 transition in 12 s.
With the guard switched off by the user (`photosafe` off) the full sequences play: up to 3 full-field frames in about 250 ms and a
red field are then possible. That is the user's own choice on their own client; no caller option turns the guard off.

## Same instant on every seat

Give `seed` and `startAt`. The plan is a pure function of `(kind, magnitude, seed, dir, colours)`; drawing changes are counted in whole
ticks from `startAt`. What differs per client, by design: the guard's result, the subject's place on that client's screen (its own pan
and zoom), a `from` direction (worked out on that screen), and whether a hidden token's impact shows at all. There is no networking
here (and the lettering's `L.net` is GM only): the caller's own event carries kind, magnitude, seed and the shared time.

## Cost (measured)

Method: every drawing is painted once on a software 2D canvas (`paint`, timed in `I.stats.paintMs / paintMax`), the first one in the
frame the impact starts, each next one during the drawing before it (or all of them ahead with `I.prepare` / while waiting for
`startAt`); a drawing change is a style swap (`I.stats.showMax`); `I.stats.frameMax` is the longest animation-frame gap seen while an
impact was up. A picture is at most 2.2 million pixels (a 4K view is painted at about 1080p). The freed canvases are released at each
change; at the end nothing is left in the DOM.

Measured 2026-11-13 on the test machine (GTX 1080 class, 1600x900, one GM seat, a lit scene with tokens and weather, 60 Hz):

| what | number |
|---|---|
| animation-frame gap, idle scene | avg 16.6 ms, max 19.1 ms |
| the same while each of the 17 frame types is held | avg 16.0 to 16.7 ms, max 17.3 to 18.2 ms; no frame over 25 ms |
| the same through 18 whole impacts (9 kinds, weak and strongest) | max 17.2 to 18.4 ms; no frame over 25 ms |
| painting one drawing | 1.6 to 6.9 ms (average 2.5 ms; the dearest are `swap`, `smear`, `glare`, `shadow` with a token) |
| painting a whole impact (4 to 7 drawings, spread over its frames) | 4 to 20 ms in total |
| a drawing change | at most 0.2 ms |
| `I.prepare` of the strongest critical | 15.7 ms once, then 0 ms of painting while it plays |
| left behind | 0 elements, 0 canvases, `#board` style empty, ticker running |

Re-measured 2026-11-14 (1.9.1, lane 5, headless seat on the RTX 3070 Ti, 1600x900, film clock OFF, rAF gaps over 10 s, a five-blow
ladder scratch -> hit -> heavy -> knock-down -> critical called at once, zoom 0.5, rain on):

| what | number |
|---|---|
| idle scene | max 18 ms |
| the ladder, impacts only | p50 16.6, p99 18.1, max 18.5 ms; no frame over 25 ms (before the shared paint-ahead budget: one 50-103 ms frame when the five were called) |
| the ladder, words only | max 62 ms once (about 0.35 s before the first word: five words planned and painted together, the WORD side), then 33-35 ms at the knock-down and critical words |
| words and impacts | max 62 ms (the word frame above), 35 and 33 ms at the two loudest words; impacts add nothing measurable |
| one critical scheduled 1.5 s ahead | paint 22-23 ms in total, spread; no frame over 25 ms |

Re-measured 2026-11-15 (1.9.20 IMPACT3, lane 5, two seats GM + Test Gracz 1 on one chrome-headless-shell at 60 fps on the film
clock, 1600x900, The Warehouse at zoom 0.75, both modules, another agent's test suite running on the same machine): 20 impacts (the
hit ladder 0..5, heavy / slash / shock / landing / ko at 1.6, four plus-ultra criticals, a knock-down, a crowd, a critical with four
`also` figures, a hidden attacker, a map blast). Every animation frame in the window of every directly called impact, the critical
with five figures included, was 16.7 ms on both seats (no frame over one film tick). The plus-ultra criticals show one 100-117 ms
frame just BEFORE the impact call, in the splash's own work (the same frame was 133-467 ms on 1.9.19 in earlier takes), none inside
the impact. Both seats got the same drawings at the same instant (60 fps frame sheets: identical frame by frame; the hidden
attacker: the player's drawing radial, by design). Cost of the figures: one 256 px software copy per token picture, cached and shared;
at most 3 x 26 + 4 extra draw calls per drawing (check-figures).

Re-measured 2026-11-15 (1.9.21 IMPACT4, lane 5, GM + Test Gracz 1 on one chrome-headless-shell, 1600x900, The Warehouse at zoom 0.6,
both modules; the maps and plus-ultra suites running on the same machine). Free-running pages (film clock OFF, real frame times):
every animation frame inside every directly called impact (the hit ladder 0..5 on the full-square Soldier and on the round Omni-Man,
a critical on each, one second long at step 5) was at most 16.8 ms on both seats. The four plus-ultra criticals (screen / overlay
layer, with and without a target): 133-450 ms frames that END 3-16 ms BEFORE the impact call (the splash's own work; the call then
joins 190-390 ms late on the shared clock, so the first drawings of those criticals are skipped: a caller matter), and two 33 ms frames
right after the call once. On the film clock (60 fps, both seats): 27 impacts incl. a plus-ultra knock-down, a crowd, a direct critical
with four `also` figures, a hidden attacker and a map blast: identical drawings on both seats; the figures turned on the Soldier
(orange, black, magenta, olive, green) and followed the knock-down's fall. A photosensitive seat (Foundry's photosensitive mode)
drew every impact `local` while the GM drew `full`. Held colours: a token picture's held twins cost 1-10 ms per 256 px picture the first
time (a linear->sRGB table and a colour memo; cached per picture and shared); figure layers add one small canvas per figure per drawing.

### IMPWARM (1.9.39): the warm-ups never hold the page

Stall audit (2026-12-03/04, lane 8, world load with the CPU profiler and long animation frames): the impact's idle warm-up was the
longest stretch of LETR at load - 50-288 ms per idle callback on a cold load (a loaded page right after `ready`), 50-58 ms on warm
reloads, stack `warm` -> `warmFigs` -> `runSteps(warmFigsG)`: `figPixG` (the token picture read and its cut-out), `heldPixelsG` /
`unpinkRgb` / `oklchOf` (the held twin), `postPixelsG`. The generators of 1.9.30 existed, but the idle warm-up ran ONE TOKEN WHOLE per
callback (`runSteps`) and looked at the idle deadline only before it started; `I.warm(list)` ran whole in its caller's task; a play of
a token not warmed yet worked its base out whole in the call; and the struck figure's inked picture (`figureOf`) read the token picture
a second time and cut it out again. Now:
- one warm-up queue (the tokens a caller names first, then the scene's), worked off as ONE generator in steps of at most `IDLE_STEP`
  (6 ms) inside idle periods (1 ms when the callback came by its timeout), the same generators, so the same pictures and caches;
- the warm-up also makes the struck figure's inked picture (`figureOfG`), so a play of a warmed token works nothing out in the call;
- `figureOfG` takes `figPix`'s read and cut-out (the same bytes: the same size, draw and kind of canvas; `P.fm`), no second read;
- a play of a token nobody warmed: at most `CALL_STEP` (4 ms) of its base in the call, the rest as its first job (steps between
  frames), its art jobs listed when that is done; a drawing due before then works out what it needs, as before.
Checks: `check-impwarm.mjs` (run from `check-impact.mjs`, section 13): on the fake browser with a real-time clock, five 512 px tokens:
no idle callback over ~8 ms where one token's warm-up whole costs ~125 ms (the probe), a warmed play works 0 ms of base in the call
and needs no inked-figure job, `I.warm(list)` returns at once and its tokens are warmed in idle steps, a cold play bounded in the call
and still plays out, and the inked figure made from `figPix`'s read puts the same bytes on its canvases as one made from its own read.
Live numbers before / after: the engine change log (CHANGELOG.md, 1.9.39).

### LEADSTEP (1.9.30): the work in steps, the raster of a drawing in one

Live (talking-heads intros, cold first play, 165 Hz): a frame over budget about 930 ms before the show in most plays, LETR painting
one full-view drawing in one task (7.5-12.6 ms), and the warm-up pieces `I.warm` / `I.prepare` running whole (42-50 ms). Now:
- every pixel walk (the figure's cut-out and flood fill, the inked / posterised / turned / held / negative art, the rim's edge colour,
  the slice projections) is a generator that yields every 4096 pixels; the medians are an exact bucket selection (`kthG`: the same
  element a full sort gives, `check-leadstep.mjs`), so the plain functions run the same code (`runSteps`);
- a drawing is painted in steps: the painters' calls written down with the art they need (`deferCtx`), then played and rastered, then
  one figure layer per step; `f.cv` is set only when all is done; `paint(h, i)` still finishes a drawing at once when it is due;
- between frames `feed()` runs ~2.5 ms steps in the page's idle periods; the frame loop's own painting ahead gives ~1.5 ms a frame;
  `warmFor` pieces run in steps inside their idle callbacks (`stats.warmFor` still counts whole pieces; `warmForStepMax` the step);
- `I.stats.steps` / `I.stats.stepMax`: the steps and the longest.
What stays one step: the raster of ONE drawing (all its calls played, one read). A raster in the middle of a drawing changed its pixels in
Chrome wherever it fell (between a path's strokes, between a rotated figure's blits; a drawing rastered in strips under a clip and one
rastered on a worker's OffscreenCanvas also differed); of 171 drawings tried, only cuts between top-level pieces kept every pixel, and the
dearest piece (the black frame's 24 paper-ring blits of a cut-in figure scaled ~3.5x) is one piece of 5-7 ms. So a full-view drawing whose
raster alone is over a frame (the cut-in black frame: ~8-10 ms on the test machine) still costs that one task; what left it is the art and
the painters' work (the first step) and the figure layers. Pixel proof (live, lane 1, Omni-Man stand-in + a token + a point, intro / crit /
hit / blast / ko): the old engine (1.9.29), the new one plain and the new one stepped at 0.3 ms gave the same bytes for every drawing and
figure layer (FNV over the whole canvas: 15 calls, 171 drawings, 104 figure layers). A figure layer is still read back once when drawn
(`flushLayer`, a `getImageData` of one pixel): it waits for the GPU (~4 ms in a lead frame) but a snapshot instead (`createImageBitmap`)
changed the layers' pixels, so the read stays. Live result (cold first plays, Omni-Man, 7 intro variants, GM + player, 3 plays each):
frames over budget in the lead 23 -> 9 (player 7 -> 0, GM 16 -> 9), the double drops (~18 ms) gone; what is left on the GM seat is that
one raster + the layer read. Numbers in the talking-heads report `dev/intro-perf-lead-v14.md`.

### GPUPAINT (1.9.31): the drawings on the graphics card, opt-in (`paint: "gpu"`)

LEADSTEP left one task over a 165 Hz frame on the GM seat: the software raster of ONE full-view drawing (8-10 ms) plus a figure layer's
read-back (~4 ms of waiting on the GPU). Neither can be cut without changing pixels, so the owner accepted slightly different pixels
(2026-11-28) for the callers that ask. With `spec.paint === "gpu"` (and `createImageBitmap` present):
- `envOf` sets `env.gpu`; a drawing (not `rest`) is painted on a plain 2D context (`ctxLayer`, no `willReadFrequently`), so Chrome keeps it
  on the card;
- instead of `rasterNow` (a 1 px read) the drawing is kicked: `gpuKick(c)` takes a `createImageBitmap` snapshot and closes it when it
  comes; the page's thread only hands the recorded calls over and the card rasters them ahead of the show, nothing waits;
- figure layers are kicked instead of read (`flushLayer` is not called);
- an armed hand-over (`prepare` -> `play`) is reused only between the same paint modes; `I.stats.gpuKicks` counts the kicks.
Same plan, timing, guard, steps and drawings. Without the key everything is the 1.9.30 path byte for byte (maps, plus-ultra splashes and
pixel-vfx words do not ask, so they do not change). Checks: `check-leadstep.mjs --life` (the default path reads, the gpu path never reads
or asks `willReadFrequently`, kicks = drawings + layers, same plan sizes, the stepped gpu path, the fallback without `createImageBitmap`).

Measured live (lane 1, RTX 3070 Ti, Omni-Man stand-in, the talking-heads intro's three drawings for all 7 variants, GM seat):
- pixels: mean |diff| 0.12-0.36 per channel, 0.5-1.15 % of pixels differ by more than 8, 0.19-0.43 % by more than 32; the diff images
  show only anti-aliased shape edges (the star, the lines, the rim), the figure itself is the same; other kinds tried for the record
  (crit / hit / ko lines and slams) differ more at edges (mean up to 2.9, up to 9.7 % over 8), which is why it stays opt-in;
- the longest painting step on the page's thread: 8.6-13.2 ms -> 0.5-0.7 ms;
- cold first plays (7 variants x GM + player x 3, interleaved A/B): lead frames from LETR's painting (about -800..-1000 ms) 16 of 42
  plays -> 1 of 42, plays with no lead frame over 9 ms 22 -> 37 of 42; what is left is the talking-heads mount (~-300 ms), not LETR.
Numbers and media in the talking-heads report `dev/intro-perf-lead-v15.md`.

## Integration recipes

- **Dice-roll splash (critical).** `I.play({ kind: "crit", magnitude: 1.7, subject: splashPanelElement, over: "ui", seed: message.id,
  startAt: tSlam })` at the tick the result lands; the result word on the lettering's `screen` layer stays on top. A fumble needs none.
  Know the roll before the slam? `const p = I.prepare({...})` when the roll resolves, `p.play({ startAt })` at the slam.
- **Token Health / Resolve reactions.** `const { kind, magnitude } = I.pick({ type: "damage", share: lost / max, crit, fatal })`, then
  `I.play({ kind, magnitude, subject: token, from: attackerToken, seed: `${token.id}:${newValue}`, startAt: tHit })`. Resolve damage:
  `tone: "void"`. A blow that hits several tokens: ONE impact, on the worst hit (the others are refused as `"busy"` anyway). Do not add
  your own flash or shake on top.
- **Map destruction.** Blast instant: `I.play({ kind: "blast", ...I.pick({ type: "blast", area: radiusInSquares }), subject: { x, y },
  space: "world", area: radiusPx, seed: firing.id, startAt: performance.now() + (plan.t0 - sharedNow()) })`. Meteor / landing: `kind:
  "landing"`, `dir` = the fall's direction on the map (90 = straight down the screen). Fire and debris phases get none.
- **A word and its blow (1.9.1).** `const h = L.sfx("punch", { ..., startAt, flash: false }); I.play({ kind, magnitude, subject: token,
  from, seed, blowAt: L.contactAt(h), keep: h })`: the impact's strongest drawing lands on the word's contact, the word keeps its contact
  pose readable (`flash: false` drops the word's own white flash accent; the impact is the flash), and the word stays legible.
- **A lettered word.** `const h = L.sfx("boom", { ... }); I.play({ kind: "word", magnitude, subject: h, over: "ui", seed, startAt })`
  (after `await h.ready` when the word's picture should be the silhouette). A world-space word is itself inverted by a slam under it,
  like everything in the scene.
- **Pixel-art power VFX.** At the power's contact frame: `I.play({ kind, magnitude, subject: targetToken, from: casterToken, colors:
  [powerColour, second], seed: castId, startAt: tContact })`; kinds by the power's nature (`shock` energy, `slash` blades, `blast`
  areas, `landing` leaps).

Rules for every caller: one impact per event; never in a loop or on a timer; pass the token (visibility) and a shared `seed` +
`startAt`; check `h.mode` / `await h.finished` only when your own effect must know; test as a player, with the guard on (the default)
and with `motion: reduced`.

## Looking at it

- Live: `(await MoinenLetters.engine()).impact.gallery({ subject: token, dir: 20 })` (`part: "frames" | "kinds"`).
- Offline (no Foundry, one headless browser: take a light slot): `node dev/tools/impact-render.mjs --out <dir>` in moinen-maps
  (every frame type, then every kind at four strengths, one PNG per tick, strips, `film.webm`, `report.json`; `--mode local`,
  `--motion reduced`, `--photosafe 0`, `--bg dark|light|map`, `--spec file.json`).
- Offline with a kept word (1.9.9): `--keep "KA-THOOM!" --keepnum "-3" --keepsize 56` letters the word (and its number) over the figure
  under the impact layer, like a world word, and passes it to every item as `keep`; `report.json` then holds `keepRects`.
- Checks: `node scripts/letters/impact/check-impact.mjs` (also section 8f of `check.mjs`); `check-seats.mjs` (run from it) = several
  simulated seats fed the same calls must draw the same pictures; `check-figures.mjs` (run from it, 1.9.20) = the figure ladders, the
  guard on every new effect at every step and mode, the area cap, red, seats, hidden tokens, the settings, draw cost.
- Offline with the figures (1.9.20): `--art fig|round|square|light` (the struck token's art), `--tok <px>` (its size), `--figfrom 1`
  (the attacker takes part as a figure). 1.9.21: `--artdir <dir> --artfile <name> [--fromfile <name>] --tok2 <px>` real token pictures
  (served locally), `--move <px>` shoves the struck token along the blow during the impact (its figure must follow).
