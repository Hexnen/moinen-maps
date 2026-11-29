/**
 * A SHARED WALL CLOCK for moments stored in scene flags (destruction entries, a Detonate): milliseconds since 1970 on the server's
 * clock, so a stored moment means the same after a reload, a world relaunch or a server restart.
 *
 * Why not `game.time.serverTime`: in v14 it is `Date.now() - <the moment the WORLD was launched>` on the server (dist/components/
 * activity.mjs), i.e. uptime. A moment saved as uptime lies hours in the future (or past) after the next launch, so an entry waited
 * hidden "until then" and the damage looked gone after a restart.
 *
 * The clock is this client's `Date.now()` corrected by `skew` (server minus client): coarse from the HTTP Date header of a cheap
 * request (1 s resolution, used only when the client is off by more than that), refined by the scene's `_stats.modifiedTime` whenever
 * an update arrives (the server stamps it with its own Date.now(); the sample is late by the one-way latency, so the largest
 * recent sample is the best estimate). Pure parts (`classify`, `refine`) are node-tested (dev/shared-clock.test.mjs).
 */

/**
 * `game.time.serverTime` as a number, or null while it is not a reading (before the first sync, or after a sync the server answered
 * with `{}`: Foundry then computes undefined + dt = NaN). It is the world's UPTIME (ms since the world was launched), NOT ms since
 * 1970: a caller that has no reading must never fall back to `Date.now()` (another scale - an epoch value beside uptime values
 * always sorts last and jumps a clock by decades) nor to `sharedNow()`.
 */
export function serverUptime(time = globalThis.game?.time) {
  let v;
  try { v = Number(time?.serverTime); } catch { return null; }
  return Number.isFinite(v) ? v : null;
}

/** A shared moment never lies more than this far ahead (ms); anything later is stale (a clock gone wrong) and counts as long past. */
export const FUTURE_SLACK = 5000;
/** Stored moments below this are LEGACY uptime values (`game.time.serverTime` before this fix): long past, shown settled. */
export const LEGACY_BELOW = 1e12;   // 2001-09-09

/**
 * How long ago a stored moment was, as the comparisons need it: `age = now - t` (negative: still ahead, at most FUTURE_SLACK).
 * A missing, legacy (uptime) or far-future moment is Infinity: settled, never waited for.
 */
export function ageOf(t, nowMs) {
  if ( !Number.isFinite(t) || t < LEGACY_BELOW ) return Infinity;
  const age = nowMs - t;
  return age < -FUTURE_SLACK ? Infinity : age;
}

/** One modifiedTime sample (server ms) received at client time `clientMs`: the new skew estimate (max of the recent ones). */
export function refine(samples, serverMs, clientMs, keep = 8) {
  if ( !Number.isFinite(serverMs) || serverMs < LEGACY_BELOW ) return samples.length ? Math.max(...samples) : null;
  samples.push(serverMs - clientMs);
  while ( samples.length > keep ) samples.shift();
  return Math.max(...samples);
}

/** A wall-clock step (Date.now moved against the page's monotonic clock) larger than this (ms) measures the skew again. */
export const STEP_MS = 1000;
/**
 * `Date.now() - performance.now()` was `base` and is `wall` now: whether the client's wall clock was STEPPED in between (a time sync
 * that steps, a VM resuming, a manual fix). A sleeping page whose monotonic clock paused reads the same: measuring again is right
 * for both, so no guess is made about which it was.
 */
export const stepped = (base, wall, limit = STEP_MS) => Number.isFinite(base) && Number.isFinite(wall) && Math.abs(wall - base) > limit;

let skew = 0, coarse = null, wired = false, held = false, wallBase = null;
/** Hold the skew as it is (dev/fire-rec.mjs: a recording runs Date.now on a virtual clock, which would read as a drifting client). */
export function holdClock(on) { held = !!on; wallBase = null; }
const samples = [];

/**
 * After a step every kept sample and the coarse estimate are off by the step (each new sample was thrown away against the stale
 * coarse one, so the skew stayed wrong until a reload): forget them and calibrate again. Slow drift (a slewing clock) moves the base.
 */
function checkStep() {
  if ( held || typeof performance === "undefined" ) return;
  const wall = Date.now() - performance.now();
  if ( stepped(wallBase, wall) ) {
    samples.length = 0; coarse = null;
    if ( wired ) calibrate({ reset: true });
  }
  wallBase = wall;
}

/** Now on the shared clock (ms since 1970, server time). The first call wires the calibration. */
export const sharedNow = () => { if ( !wired ) initSharedClock(); checkStep(); return Date.now() + skew; };
export const clockInfo = () => ({ skew, coarse, samples: [...samples] });

/** A modifiedTime stamped by the server just now (an update hook): refine the skew. Ignored when it disagrees with the coarse
 * estimate by more than the Date header's resolution plus a generous latency (an old stamp, a document not just written). */
export function sample(serverMs) {
  if ( !Number.isFinite(serverMs) || held ) return;
  checkStep();
  const s = serverMs - Date.now();
  if ( coarse !== null && Math.abs(s - coarse) > 3000 ) return;
  const v = refine(samples, serverMs, Date.now());
  if ( v !== null ) skew = v;
}

/** The coarse correction: the server's HTTP Date header (1 s resolution). Only a client off by more than ~1.5 s is corrected. */
export async function calibrate({ reset = false } = {}) {
  try {
    const t0 = Date.now();
    const r = await fetch(`${foundry.utils.getRoute("icons/svg/d20.svg")}?mm=${t0}`, { method: "HEAD", cache: "no-store" });
    const t1 = Date.now(), d = Date.parse(r.headers.get("date") ?? "");
    if ( !Number.isFinite(d) ) return;
    coarse = d + 500 - (t0 + t1) / 2;                 // the header truncates to the second: its middle
    // (`reset`: after a wall-clock step the old skew means nothing - a client that is now right within the header's resolution gets 0,
    // the scene's stamps refine it again)
    if ( !samples.length && (Math.abs(coarse) > 1500 + (t1 - t0) || reset) ) skew = Math.abs(coarse) > 1500 + (t1 - t0) ? Math.round(coarse) : 0;
  } catch ( err ) { /* offline / blocked: the client clock as it is */ }
}

/** Wire the refinement: every scene update carries a fresh server stamp. */
export function initSharedClock() {
  if ( wired ) return;
  wired = true;
  calibrate();
  Hooks.on("updateScene", (doc) => sample(doc?._stats?.modifiedTime));
}
