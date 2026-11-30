/**
 * SMOOTH VIEW: client settings that make zooming and animation smooth on fast displays (and 'Smooth water animation', read by
 * scripts/water/display.mjs).
 *
 * 1. SMOOTH WHEEL ZOOM. Foundry zooms by 5% per wheel notch, at once, from the wheel event (a fast spin or a trackpad sends several
 *    notches per frame; each is a full canvas.pan with its hooks). Here a notch only moves a TARGET; the view glides to it in log
 *    scale (time constant TAU_MS, from the ticker's real elapsed time) with ONE pan per frame, round the view centre as before.
 *    Anything else that changes the zoom meanwhile (animatePan, a pan to a pin, another module) wins: the glide stops.
 *
 * 2. FRAME PACING. Foundry caps the canvas at 60 fps (maxFPS, unless the performance mode is Maximum). PIXI's cap on a 165 Hz display
 *    draws on every 3rd vsync four times and on the 2nd once (18 / 18 / 18 / 18 / 12 ms): animations and a zoom judder although the
 *    fps counter says ~58. "Even" keeps about the cap but draws on every k-th vsync with k fixed (165 Hz / 60 -> every 3rd: 55 fps, all
 *    frames 18.2 ms apart); with no cap (performance mode Maximum) or a cap of 90+ it draws every vsync, so it never lowers an
 *    uncapped Foundry's frame rate; "Display" draws on every vsync (165 fps); "Foundry" leaves PIXI's cap as it is. The vsync period is read
 *    from the requestAnimationFrame timestamps themselves (trimmed mean of the last 31 intervals), held to the display's STABLE period
 *    (2026-11-09, frame-guard.mjs stickyVsync: the shortest recurring interval, kept while the frames' own work explains longer ones):
 *    under an overload the intervals stretch and their mean climbed to the overloaded frame time (27-30 ms on a 6.05 ms display), so k
 *    fell from 3 to 2 or 1 and the cadence went uneven, at times over the cap. A trimmed mean more than 8 % over the stable period is
 *    replaced by it; otherwise (no load) it is used as before. `CONFIG.moinenMaps.viewStable = false`: the old estimate (A/B).
 */
const MODULE_ID = "moinen-maps";   // (no import of config.mjs: the pacing rules are node-tested without Foundry)
import { stickyVsync, vsyncFloor, STICK } from "./frame-guard.mjs";

export const TAU_MS = 55;
const read = (k, d) => { try { return game.settings.get(MODULE_ID, k); } catch { return d; } };
// PERF: the frame gate asks for its mode on every requestAnimationFrame; game.settings.get builds a setting document each time (its
// data cleaning showed as 18-32 ms frames some seconds after a scene opened, and as garbage every vsync). Kept here, read again when
// a client setting changes (and at most once a second anyway).
const cache = new Map();
const get = (k, d) => {
  const c = cache.get(k), t = performance.now();
  if ( c && t - c.at < 1000 ) return c.v;
  const v = read(k, d); cache.set(k, { v, at: t }); return v;
};
globalThis.Hooks?.on?.("clientSettingChanged", () => cache.clear());

/* ------------------------------------------------------------------ frame pacing (pure parts are node-tested) */

/** Median of the vsync intervals seen (ms); null until there are enough. */
export function vsyncPeriod(intervals) {
  if ( intervals.length < 8 ) return null;
  // the mean of the middle half: as robust as a median against a missed vsync, steadier against timestamp jitter
  const s = [...intervals].sort((a, b) => a - b), m = s.slice(s.length >> 2, s.length - (s.length >> 2));
  return m.reduce((a, b) => a + b, 0) / m.length;
}

/** How many vsyncs per drawn frame: `cap` = Foundry's fps cap (0 = none), `period` = vsync ms. */
export function vsyncsPerFrame(mode, cap, period) {
  // no cap (Foundry's performance mode Maximum: what gives 165 fps on a 165 Hz display), a cap of 90+ or a cap at the display's rate:
  // every vsync - "Even" never lowers the frame rate of an uncapped or fast-capped Foundry
  if ( mode === "display" || !cap || !period || cap >= 90 ) return 1;
  // the whole number of vsyncs nearest to the cap's frame time (165 / 60 -> 3: 55 fps; 144 -> 2: 72; 120 -> 2: 60; 75 -> 1: 75; 60 -> 1)
  return Math.max(1, Math.round((1000 / cap) / period));
}

/** What a mode gives on a display: { hz, k, fps } (`cap` 0 = none). */
export function pacingFor(mode, cap, hz) {
  const k = mode === "foundry" ? null : vsyncsPerFrame(mode, cap, 1000 / hz);
  return { hz, cap, k, fps: k === null ? (cap ? Math.min(cap, hz) : hz) : +(hz / k).toFixed(1) };
}

/**
 * The gate: given the rAF timestamp, the last drawn one, the vsync period and k, draw now? Half a vsync of slack, so the jitter of
 * the timestamps never makes a frame wait one vsync more.
 */
export const due = (time, lastRun, period, k) => lastRun === null || time - lastRun >= k * period - period * 0.5;

/** The period the gate paces with: the trimmed mean `P0`, unless it is more than 8 % over the display's stable period `S`. */
export const gatePeriod = (P0, S) => (P0 && S && P0 > S * 1.08 ? S : P0);

/**
 * The display's STABLE period, re-read at most once a second from the last 120 rAF intervals and the drawn frames' work (ms: the
 * ticker's step and render); state { period, longAt, at, iv, busy } (one per gate; a pure function of what it is fed: node-tested).
 */
export const stableState = () => ({ period: null, longAt: null, at: -1e9, iv: [], busy: [] });
export function stablePeriod(st, time) {
  if ( time - st.at >= 1000 ) {
    st.at = time;
    const b = st.busy.length >= 8 ? [...st.busy].sort((x, y) => x - y)[st.busy.length >> 1] : null;
    stickyVsync(st, vsyncFloor(st.iv, STICK.min), b, time);
  }
  return st.period;
}

let cap = 60, ivs = [], lastRaf = null, lastRun = null, gated = null;
const stable = stableState();
const push = (a, v) => { a.push(v); if ( a.length > 120 ) a.shift(); };

/* Ticker listeners that throw: logged (each message once a minute) instead of freezing the canvas. */
const errSeen = new Map();
function tickerError(err) {
  const k = String(err?.stack ?? err).slice(0, 300), now = Date.now();
  if ( now - (errSeen.get(k) ?? 0) < 60000 ) return;
  errSeen.set(k, now); if ( errSeen.size > 50 ) errSeen.clear();
  console.error("moinen-maps | a canvas ticker listener threw (the canvas keeps running)", err);
}
/** Every listener of every PIXI ticker runs guarded: one that throws is reported and the rest of the frame (the render too) still runs. */
(function guardListeners() {
  // (Foundry's PIXI build does not export TickerListener: the shared ticker's head listener is one)
  const L = (globalThis.PIXI?.TickerListener ?? globalThis.PIXI?.Ticker?.shared?._head?.constructor)?.prototype;
  if ( !L || L._mmGuard ) return;
  const emit = L.emit;
  L._mmGuard = true;
  L.emit = function(deltaTime) {
    try { return emit.call(this, deltaTime); }
    catch ( err ) {
      tickerError(err);
      const next = this.next;
      if ( this.once ) this.destroy(true);
      if ( this._destroyed ) this.next = null;
      return next;
    }
  };
})();

/** Wrap the canvas ticker's requestAnimationFrame callback (once per ticker; Foundry makes a new app on a canvas re-draw only). */
function gate(ticker) {
  if ( !ticker || ticker._mmGate ) return;
  const orig = ticker._tick;
  ticker._mmGate = { orig };
  ticker._tick = (time) => {
    if ( lastRaf !== null ) { const d = time - lastRaf; if ( d > 2 && d < 60 ) { ivs.push(d); if ( ivs.length > 31 ) ivs.shift(); push(stable.iv, d); } }
    lastRaf = time;
    const mode = get("framePacing", "even"), P = periodNow(time);
    if ( mode !== "foundry" && P ) {
      const k = vsyncsPerFrame(mode, cap, P);
      if ( !due(time, lastRun, P, k) ) { ticker._requestId = requestAnimationFrame(ticker._tick); return; }
    }
    lastRun = time;
    const w0 = performance.now();
    try { orig(time); push(stable.busy, performance.now() - w0); }
    catch ( err ) {
      // PIXI asks for the next frame only after every listener ran: a throw would leave the canvas frozen until something
      // adds a listener. Report it and keep the loop going.
      tickerError(err);
      if ( ticker.started && ticker._requestId === null ) ticker._requestId = requestAnimationFrame(ticker._tick);
    }
  };
  gated = ticker;
}

/** The vsync period paced with now (the trimmed mean, held to the stable period; the old estimate alone with CONFIG viewStable false). */
function periodNow(time) {
  const P0 = vsyncPeriod(ivs);
  return globalThis.CONFIG?.moinenMaps?.viewStable === false ? P0 : gatePeriod(P0, stablePeriod(stable, time));
}

/** Foundry set the ticker's cap (performance mode / max fps): remember it, and take the pacing over unless the mode is "foundry". */
export function applyPacing() {
  const t = canvas?.app?.ticker; if ( !t ) return;
  const mode = get("framePacing", "even");
  cap = canvas.performance?.fps ?? (t.maxFPS || cap);
  gate(t);
  t.maxFPS = mode === "foundry" ? cap : 0;          // PIXI's own cap off: the gate decides
}

/** The pacing now: mode, Foundry's cap (0 = none), the measured display rate, k and the frame rate it gives (api.view.pacing()). */
export function pacingInfo() {
  const mode = get("framePacing", "even"), P = periodNow(performance.now()), hz = P ? Math.round(1000 / P) : null;
  return { mode, cap, period: P, gated: !!gated?._mmGate, ...(hz ? pacingFor(mode, cap, hz) : { hz: null, k: null, fps: null }) };
}
const describe = (i) => i.hz ? `${i.mode}: ${i.fps} fps on this display (${i.hz} Hz) with Foundry's cap ${i.cap || "none"}${i.k ? `, every ${i.k === 1 ? "refresh" : `${i.k}. refresh`}` : ""}` : `${i.mode} (display rate not measured yet)`;

/* ------------------------------------------------------------------ smooth wheel zoom */

const Z = { target: null, set: null, on: false, foreign: null };
const GLIDERS = ["ez-glide"];

function zoomStep() {
  const s = canvas.stage?.scale.x;
  if ( !canvas.ready || s === undefined || Z.target === null ) return zoomStop();
  // someone else moved the zoom (animatePan, a pan to a pin): theirs wins
  if ( Z.set !== null && Math.abs(Math.log(s / Z.set)) > 1e-4 ) return zoomStop();
  const c = Math.log(s), t = Z.target, dt = Math.min(canvas.app.ticker.deltaMS || 16, 100);
  let n = c + (t - c) * (1 - Math.exp(-dt / TAU_MS));
  if ( Math.abs(t - n) < 0.0015 ) n = t;
  canvas.pan({ scale: Math.exp(n) });
  Z.set = canvas.stage.scale.x;
  if ( n === t || Math.abs(Math.log(Z.set) - c) < 1e-6 ) zoomStop();    // reached (or held by the zoom limits)
}
function zoomStop() {
  Z.target = Z.set = null;
  if ( Z.on ) { canvas.app?.ticker?.remove(zoomStep); Z.on = false; }
}

/** The wheel handler: a notch moves the target; the ticker glides there. */
function onWheel(wrapped, event) {
  const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if ( !get("smoothZoom", true) || reduce || !canvas.app?.ticker ) return wrapped(event);
  const dz = event.delta < 0 ? 1.05 : 0.95;
  const s = canvas.stage.scale.x;
  const from = Z.target !== null && Z.set !== null && Math.abs(Math.log(s / Z.set)) < 1e-4 ? Math.exp(Z.target) : s;
  const want = canvas._constrainView({ scale: from * dz }).scale;
  Z.target = Math.log(want); Z.set = s;
  if ( !Z.on ) { canvas.app.ticker.add(zoomStep, null, PIXI.UPDATE_PRIORITY.HIGH); Z.on = true; }
}

export const zoomInfo = () => ({ ...Z, target: Z.target === null ? null : Math.exp(Z.target) });

/* ------------------------------------------------------------------ wiring */

export function registerSmoothView() {
  Hooks.once("init", () => {
    game.settings.register(MODULE_ID, "smoothZoom", { name: "MOINENMAPS.Setting.smoothZoom", hint: "MOINENMAPS.Setting.smoothZoomHint",
      scope: "client", config: true, type: Boolean, default: true, onChange: () => zoomStop() });
    game.settings.register(MODULE_ID, "framePacing", { name: "MOINENMAPS.Setting.framePacing", hint: "MOINENMAPS.Setting.framePacingHint",
      scope: "client", config: true, type: String, default: "even",
      choices: { even: "MOINENMAPS.Setting.framePacingEven", display: "MOINENMAPS.Setting.framePacingDisplay", foundry: "MOINENMAPS.Setting.framePacingFoundry" },
      // (Foundry calls onChange BEFORE the clientSettingChanged hook that clears the cache: without the delete the gate and
      // applyPacing read the PREVIOUS mode, and the ticker kept that mode's cap until the next canvas draw)
      onChange: () => { cache.delete("framePacing"); if ( canvas?.app ) { const t = canvas.app.ticker; t.maxFPS = cap; applyPacing(); } } });
    game.settings.register(MODULE_ID, "smoothWater", { name: "MOINENMAPS.Setting.smoothWater", hint: "MOINENMAPS.Setting.smoothWaterHint",
      scope: "client", config: true, type: Boolean, default: true });
    const C = foundry.canvas.Canvas, lw = game.modules.get("lib-wrapper")?.active ? globalThis.libWrapper : null;
    // a module that already glides the wheel zoom (EZGlide overrides the same handler) keeps it: two glides would fight
    if ( GLIDERS.some((id) => game.modules.get(id)?.active) ) Z.foreign = GLIDERS.find((id) => game.modules.get(id)?.active);
    else if ( lw ) lw.register(MODULE_ID, "foundry.canvas.Canvas.prototype._onMouseWheel", onWheel, "MIXED");
    else { const o = C.prototype._onMouseWheel; C.prototype._onMouseWheel = function(event) { return onWheel((e) => o.call(this, e), event); }; }
    // Foundry sets the cap again whenever the performance settings apply
    const pm = C.prototype._configurePerformanceMode;
    C.prototype._configurePerformanceMode = function(...a) { const r = pm.apply(this, a); applyPacing(); return r; };
  });
  Hooks.on("canvasInit", () => { zoomStop(); applyPacing(); });
  Hooks.on("canvasReady", () => {
    applyPacing();
    // once the display rate is known: what the pacing gives, in the console with the module's debug switch on (config.mjs is loaded
    // lazily: this file stays importable in node without Foundry's Hooks)
    setTimeout(() => { const i = pacingInfo(); if ( i.hz ) import("./config.mjs").then(({ dbg }) => dbg(`frame pacing ${describe(i)}`)); }, 2000);
  });
  // api.view.pacing() / api.view.zoom() (after main.mjs has set the api object at ready)
  Hooks.once("ready", () => setTimeout(() => { const m = game.modules.get(MODULE_ID); if ( m ) { m.api ??= {}; m.api.view = { pacing: pacingInfo, zoom: zoomInfo }; } }, 0));
  // the settings window shows what the pacing gives on this display under the setting's hint
  Hooks.on("renderSettingsConfig", (app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0] ?? app.element;
    const el = root?.querySelector?.(`[name="${MODULE_ID}.framePacing"]`)?.closest(".form-group"); if ( !el ) return;
    const i = pacingInfo(), p = document.createElement("p"); p.className = "hint"; p.style.fontWeight = "600";
    p.textContent = i.hz ? game.i18n.format("MOINENMAPS.Setting.framePacingNow", { mode: game.i18n.localize(`MOINENMAPS.Setting.framePacing${i.mode[0].toUpperCase()}${i.mode.slice(1)}`),
      fps: i.fps, hz: i.hz, cap: i.cap || game.i18n.localize("MOINENMAPS.Setting.framePacingNoCap") }) : "";
    if ( p.textContent ) el.append(p);
  });
  Hooks.on("canvasTearDown", () => zoomStop());
}
