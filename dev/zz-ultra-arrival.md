# ZZ-ultra: the first entry (zz-arrival, 2026-11-28)

Owner's complaint: on the first entry onto ZZ-ultra, with every effect on, everything stutters badly.

Branch `zz-arrival` (worktree `C:/mmwt-zzarr`, base main 35f7a14, v0.7.12). Data: `dev/perf/zz-ultra-arrival/`.
The driver is `dev/zz-arrival.mjs` (see its header).

## How it was measured

- Lane 5 (port 30005, world `invincible`), ZZ-ultra as built by the ultra kit (4320x7680, destruction, fire/smoke, districts, zones,
  water, pins, tokens, 60 lights, weather at max with lens + storm + tornadoes, director). Every effect stayed on.
- Each run uses a fresh browser profile: an empty HTTP cache, IndexedDB and GPU program cache. Chrome runs headed on the real display
  (165 Hz, RTX 3070 Ti, ANGLE D3D11) at 1920x1080, one seat at a time, while I held the heavy slot.
- `switch`: log in on "Test pixel-vfx", wait 30 s so the login's own GPU backlog drains, then `Scene#view(ZZ-ultra)`. GM (127.0.0.51)
  and a real player login "Test Gracz 1" (127.0.0.52), two runs each.
- `login`: ZZ-ultra is the active scene and the page logs straight into it (the worst case: the first canvas of a cold page). GM and
  player, one run each.
- The recorder captures from the document's start: every rAF interval, LoAF scripts, long tasks, GL calls that block (with stacks),
  Foundry's canvas hooks and a CPU profile. The timeline is cut into windows relative to `canvasReady`. The worst frame column counts
  frames from `canvasReady` on. The frame that ends the load (Foundry's `Canvas#draw`) straddles 0 and shows in the "0-1 s" column.
  During that frame the screen still shows the previous scene or the loading screen.
- An 8 s settle made the first switch runs misleading: the GPU process was still busy with the login's links, so the 4320x7680 map
  upload waited 3-4 s on it. A trace showed this: renderer WaitForToken 3946 ms, and one GPU-main flush took 4424 ms. Probes of the
  plain upload (`upload-probe*.js`) took 60-190 ms. After that I used a 30 s settle.

## Before (main 35f7a14)

| run | load ms | 0-1 s max/fps | 1-2 s | 2-3 s | 3-5 s | 5-10 s | 10-15 s | 15-20 s | 20-30 s | frames >50 ms | worst |
|---|---|---|---|---|---|---|---|---|---|---|---|
| before-gm-switch-1 | 658 | 701.6/1 | 744.2/18 | 106.8/44 | 81.5/68.5 | 64.2/154.8 | 13.2/165 | 10.8/165.2 | 12.9/165.1 | 20 | 744.2 @299 |
| before-gm-switch-2 | 413 | 718.3/1 | 734.2/21 | 148/15 | 85.9/78.5 | 54.6/152.2 | 16.9/165 | 10.1/165.2 | 19.4/165.1 | 19 | 734.2 @573 |
| before-p1-switch-1 | 407 | 683.9/1 | 742.8/20 | 91.6/43 | 85.9/79 | 75.9/148.8 | 15.2/165 | 11.2/165.2 | 16.3/165 | 16 | 742.8 @546 |
| before-p1-switch-2 | 668 | 712/1 | 774.9/22 | 105.1/43 | 70/69.5 | 63.5/152.6 | 16.9/165 | 11.7/165.2 | 12.1/165.1 | 16 | 774.9 @300 |
| before-gm-login-1 | 6687 | 6618.9/1 | -/0 | -/0 | 4639.3/0.5 | 446.7/1.4 | 4304.5/24 | 67.5/144.8 | 13/164.9 | 30 | 4639.3 @283 |
| before-p1-login-1 | 475 | -/0 | -/0 | -/0 | -/0 | 6249.4/0.2 | 4787.4/1.4 | 4523.7/15.2 | 64.8/148 | 38 | 6249.4 @-114 |

(max frame ms / fps per window after canvasReady; "-" = no frame finished in that window)

### Causes found

A. **Shader links on the main thread at first use.** These were the big freezes.
   - Switch: Foundry's own light shaders (`PointSourceMesh`, "uniform int technique…") linked in the first frame drawn after the load:
     ~300 ms `getProgramParameter` plus ~255 ms `getUniformLocation`, giving a 700-770 ms frame.
   - Login: weather programs, made by the displays as soon as they drew. Each tornado program took 650-880 ms, CellCache 1.4 s, the
     lens programs 2.7 s and 1.2 s, the "vCell uTime" program 1.7 s. In all, 14 s of links on the main thread in the first 15 s.
     The weather's own pre-warm only started at canvasReady, after the displays had already compiled the programs themselves.
   - Even when a pre-warm had linked the twin, `gl-warm` threw it away and PIXI compiled the program again: 20-140 ms each on D3D11.
     When the twin was not done yet, that second compile was a full one.
   - Two warm-ups of one program each started their own link, so the GPU process linked big programs twice.
B. **moinen-maps CPU catch-up in seconds 1-5.** Destruction flood `prepareFlood`/`paintFlood` (~0.5 s per 3 s), rims
   (`addRim`/`inC`, cause-fx), chunk texture uploads (`destruction/display.mjs upload`), the water `_render`, `vnoise`. These are 60-150 ms
   frames, each built from several sliced jobs that land in the same frame.
C. **Other modules and Foundry** (outside this module): Foundry's `getTextureAlphaData` readPixels (75-95 ms), moinen-pixel-vfx
   `engine.js` (85-95 ms in the load frame), dice-so-nice `onFirstUse` (360-440 ms, login), sequencer, sketch-reveal and system
   document init at login.

## What changed (lossless: the same programs and the same picture; only when the work happens moves)

1. `scripts/gl-warm.mjs`
   - **Adoption.** A program linked in the background (KHR_parallel_shader_compile) is handed to PIXI's own
     `ShaderSystem.generateProgram`. Its create/compile/link calls are answered by the finished program, so PIXI reads attributes,
     uniforms and locations exactly as from its own link, and nothing is compiled a second time.
   - **One link per program.** All warm-ups share it.
   - **Waiting for the running link.** When PIXI needs a program whose link is still running, it waits for that link and adopts it
     instead of starting a fresh compile.
   - `warming(p)` / `warmingCount()` are exported. `CONFIG.moinenMaps.warmAdopt = false` turns adoption off for A/B.
2. `scripts/arrival.mjs` (new; registered in `main.mjs`, `api.arrival.status()`):
   - **Early links.** At `canvasInit` the incoming scene's programs start linking during the load. The weather (display, clouds,
     tornado, lens with the table's look, storm/strike, read from the scene's flag) and the fire (art, dust, burst, fireball) name theirs
     through `arrivalPrograms(fn)`. At canvasReady, and up to 4 times in the first 600 ms, the stage is walked: every mesh and filter
     program plus Foundry's light-source layers.
   - **The hold.** From canvasReady the stage's display render is skipped until those links are done. Layer render-texture passes that
     would draw with a still-linking program are skipped too. The cap is 6 s. Meanwhile the screen keeps the load's picture.
   - A progress line "Opening the scene" appears only if the hold lasts. `CONFIG.moinenMaps.arrivalHold = false` or localStorage
     `mm-arrival=off` turns the hold off; `arrivalWarm = false` turns off the early links.
3. `scripts/weather/weather.mjs`: the pre-warm list is now `programsOf(params)` and is also given to the arrival from the scene flag.
   `scripts/fire/fire.mjs`: the fire's provider.
4. `scripts/weather/cells.mjs`: CellCache no longer force-compiles its two programs while a background link of them runs.
5. `lang/en.json`, `lang/pl.json`: `MOINENMAPS.Prog.title.arrival` and `MOINENMAPS.Prog.st.arrival`.
6. `dev/gl-warm.test.mjs` check 7: adoption (no second link or compile, the GL program kept), PIXI waiting for a running link,
   two warm-ups sharing one link, a failing adoption falling back, and the A/B switch.

Tried and dropped: pre-uploading the stage's textures during the hold. Foundry keeps the stage hidden until its transition, so I could
not tell which textures the first frame draws. Uploading them all added +306 MB of VRAM (1764 vs 1458 MB) with no gain I could measure.

## After (final code)

| run | load ms | 0-1 s max/fps | 1-2 s | 2-3 s | 3-5 s | 5-10 s | 10-15 s | 15-20 s | 20-30 s | frames >50 ms | worst |
|---|---|---|---|---|---|---|---|---|---|---|---|
| final-gm-switch-1 | 628 | 700.1/17 | 201.7/15 | 87.6/37 | 78.2/65 | 12.1/165 | 14.1/164.8 | 8.7/165.2 | 15.3/164.8 | 23 | 201.7 @997 |
| final-gm-switch-2 | 657 | 691.6/13 | 158.2/16 | 105.5/82 | 58.9/92 | 11.6/165 | 12.8/165 | 12.8/164.8 | 14.5/164.9 | 15 | 164.7 @294 |
| final-p1-switch-1 | 637 | 704.4/15 | 138.9/25 | 61.2/70 | 88/79.5 | 11.1/165 | 17.2/164.6 | 13.3/165.2 | 17.4/165 | 13 | 207.5 @442 |
| final-p1-switch-2 | 652 | 720.9/6 | 272.1/23 | 60.9/68 | 112.5/62.5 | 42.5/163 | 16.3/164.8 | 11.1/165 | 12.7/165.1 | 20 | 272.1 @814 |
| final-gm-login-1 | 2275 | 2017.6/2 | 226.5/9 | 531.5/13 | 180.2/31.5 | 459.4/33.8 | 57.6/154.2 | 14.4/165 | 17.1/164.7 | 49 | 531.5 @1506 |
| final-p1-login-1 | 2302 | 1658.9/7 | 554.1/21 | 275.2/24 | 70.9/87.5 | 458.9/130.4 | 53.7/162.2 | 10.9/165.2 | 17.7/164.8 | 22 | 554.1 @1003 |

An intermediate batch, `after2-*` (the same code but with the texture pre-upload), gave the same picture. The first batch, `after-*`,
had the hold without the pass skip and without the shared link. In that batch a lens render-texture pass still froze one login frame
for 4.5 s, and that led to fixes 1 (wait for the running link, shared link) and 2 (pass skip).

Arrival status: on switch the hold releases "ready" after 775-840 ms, with 15-17 programs adopted and nothing left linking. On login
the hold reaches the 6 s cap with 3 programs still linking (the lens). 85-86 were adopted. Those 3 are waited for at first use rather
than compiled again.

### Before vs after, in short

- **Switch:** the worst frame after the scene shows went from 734-775 ms to 140-270 ms. Steady 165 fps now starts at about 5 s instead
  of about 10 s; the 5-10 s window went from ~150 fps to 163-165. Fewer than half of the seconds 1-5 are still uneven. The 1-2 s
  window is at 15-25 fps, the same as before in fps but without the ~0.75 s freeze. The 2-5 s windows run at 37-92 fps against
  15-79 before.
- **Login (fresh profile, worst case):** the frames after canvasReady went from 4.3-6.6 s freezes (14 s of links) to at most
  0.53-0.55 s. Steady by about 10-15 s instead of 15-20 s. The load itself went from 6.7 s to 2.3 s for the GM; for the player it was
  0.5 s before because the freezes fell after it. Most of the remaining long frames fall inside the hold, while nothing new is shown.
  The scene appears at about 6 s with one ~0.46 s first frame: the 3 lens programs plus graphics programs that are not reachable from
  the stage walk.
- **VRAM** after settle is unchanged: 1438-1459 MB against 1458 MB on base (`vram-base.json`).
- **Picture:** the stills at 10 s are the same on base and after (`shots/before-10000.jpg`, `shots/after-10000.jpg`, GM). They differ
  only in the moving weather and a randomly timed sound word. During the hold, the earlier stills show the load's picture as designed.

## What remains (not fixed here)

1. **The load frame itself, ~700 ms (switch).** It ends Foundry's `Canvas#draw`: the map upload (75 ms), moinen-pixel-vfx
   `engine.js` (95+35 ms), the tornado first render, zones `#icons`, `mapPixels`, Foundry's own work. It happens while the previous
   scene's transition picture is on screen and was the same before.
2. **moinen-maps destruction catch-up, seconds 1-5 (cause B).** Flood prepare/paint, rims (`addRim`/`inC`), chunk uploads and the
   water render give 60-270 ms frames. Each job is sliced, but several land in the same frame. Holding longer would only hide it,
   leaving the scene frozen for about 5 s on every switch, so I did not do that. A shared per-frame budget across these jobs is the next
   step.
3. **Login: 3 lens programs** are still linking after 6 s on a cold program cache. The GPU process is the limit. The scene shows at the
   cap and waits for them once (~0.46 s).
4. **Other modules:** dice-so-nice `onFirstUse` (~440 ms at login, inside the hold), moinen-pixel-vfx engine, sequencer
   `_getCleanData` (~80 ms), Foundry `getTextureAlphaData` readPixels (~75-95 ms).

## Verified vs not

- Verified by the tool: everything in the timeline tables above (cold, fresh profile, GM and a real player login on lane 5, GPU and
  slot held). `api.arrival.status()` per run, VRAM per run, the GM screenshots before and after, `node dev/run-all.mjs` (149/149, run
  before the last arrival/gl-warm edits), the re-run of the affected tests on the final code (gl-warm, gl-one-output, lens-look, rt-bind,
  weather-api, weather-storm, burst-model, presets-meteor, sfx-fxlm, zones-fire-inverse, flag-replace), and `dev/lang-audit.mjs`
  clean.
- Not verified: other GPUs and drivers, and DPR other than 1; a warm profile (expected to be cheaper: links come from the cache); a
  scene with no weather or fire, where the providers return nothing and the hold just waits for the stage walk's programs (a few
  hundred ms at most); the player's screenshots; a full run-all on the very final code (only the affected tests were re-run).
- The world: ZZ-ultra on lane 5 was rebuilt by the ultra kit before measuring, and the previous copy was replaced. The active scene was
  set back to The Warehouse. Lane 5 is down again, junctions are back on base, and the slot was given back.
