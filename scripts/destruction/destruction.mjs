import { MODULE_ID } from "../config.mjs";
import { api as moduleApi } from "../attrs.mjs";
import * as Model from "./model.mjs";
import { readMeta, LIVE_PARAMS, META_FIELDS, CORE_VERSION, workOf } from "./core.mjs";
import * as Progress from "../progress.mjs";
import * as Pin from "./stroke-params.mjs";
import { runBake, runBakePool, disposeBaker } from "./bake.mjs";
import { unpackLook } from "./look-pack.mjs";
import * as Net from "../net/stream.mjs";
import * as Chunks from "../net/chunks.mjs";
import * as Trace from "../net/trace.mjs";
import * as Reveal from "../net/reveal.mjs";
import * as Policy from "./bake-policy.mjs";
import { perfLow } from "../perf-mode.mjs";
/** This client's loop breaker (bake-policy.mjs): the same strokes baked or published again and again stop it, with a reason. */
const breaker = new Policy.Breaker();
/** The last failed bake: { key, n, at } (its automatic retries back off). */
let bakeFail = null;
import { seedKnown } from "../water/publish.mjs";
import { sceneMap, backgroundInfo, forgetSceneMap } from "./source.mjs";
import * as Store from "./store.mjs";
import { setChanged, syncMap } from "../flag-diff.mjs";
import { DestructionDisplay } from "./display.mjs";
import * as Cause from "./cause-fx.mjs";
import * as Composite from "./composite.mjs";
import * as RimStore from "./rim-store.mjs";
import { cacheEnabled } from "./static-cache.mjs";
import * as Editor from "./editor.mjs";
import * as Carry from "../tokens/carry.mjs";
import * as Cine from "./cinematic.mjs";
import * as Cin from "./cinematic-core.mjs";
import * as Timed from "./timed-core.mjs";
import { makeTk, validTk, unflatPath } from "../tokens/carry-core.mjs";
import { frontPath } from "../tokens/plough-core.mjs";
import { sharedNow, ageOf } from "../shared-clock.mjs";
import { entryStart } from "./entry-join.mjs";

/**
 * The destruction of the open scene: loads the mask from the scene flag, bakes it (worker) or takes a cached or published bake,
 * shows it, plays the entry of what is new, and takes the GM's edits.
 *
 * One bake at a time: an edit during a bake marks the state dirty and the next bake starts when this one is on screen, so every
 * result shown is newer than the one before (no stale bake can replace a newer one) and no bake is thrown away. The worker keeps the
 * areas it baked, so a stroke only bakes the areas it touched; the display only adds and removes the areas whose hash changed.
 * The GM shows the raw bake at once; the PNG (for the IndexedDB cache and the players) is encoded in the worker a moment after the
 * last edit, uploaded and named in the scene flag together with the ENTRIES: which areas appeared and when (server time), so players
 * present play the same entry at the same moment and a reload or a late bake never replays an old one.
 * Public API: `game.modules.get("moinen-maps").api.destruction`. Hook fired: "moinenMapsDestruction" ("loaded" | "edited" |
 * "params" | "status" | "brush").
 */

let S = null, display = null, gen = 0, bakeTimer = 0, saveTimer = 0, persistTimer = 0;
let lastRecs = null;                // the strokes on screen (their hash is computed only when asked: 4 MB of FNV costs ~20 ms)
/*
 * STROKE RECORDS: what one stroke looks like (its sprites), from its chunk (memory, IndexedDB, the server) or baked here, keyed by
 * `<base>|<stroke id>|<signature>`: valid as long as the settings and the stroke itself are unchanged. The display gets a sheet
 * assembled from them, so the GM and every player show the same pixels whatever their source.
 */
const recs = new Map();
const plainRecs = new Map();         // `<base>|<stroke id>|<own signature>` -> its PLAIN look (baked from its own data alone: substrate.mjs)
const depOnly = new Set();           // strokes whose new record differs only by the strokes under them (substrate.mjs): silent swap
const depStats = { swaps: 0 };
let shownRecs = new Map();           // stroke id -> record on screen (its older look stays until the new one is here)
const staleRecs = new Map();         // stroke id -> its look from an older bake version (shown until its new record is in)
const waitingSince = new Map();      // player: record key -> { t: when its chunk was first missed, wait } (bake it here after Policy.awaitChunk)
let netAbort = null, persisting = null, persistAgain = false;
let reshow = null;                   // the latest pass's show(): records that got their pixels go on screen through it
let compositeShown = null;           // the settled composite the display draws its shells' bands from (composite.mjs)
let compositeTimer = 0, compositeTries = 0;
/** Strokes to bake on a scene load from which on the bake is spread over several workers and shown as it comes. */
/** Bytes of pixels one message to a worker carries at most when many go one after another (a copy of ~6 MB is ~5 ms on the page). */
const POST_BYTES = 6 << 20;
const BIG_BAKE = 6;
/** Shells filled (their chunks' areas built) per step at first; the steps then adapt to what one cost (fill()). */
const FILL_STEP = 2;
// freshly computed stroke signatures are kept in IndexedDB (a moment later, off the pass) so the next load of this state reads them
// (only the last state of a burst: strokes every second wrote every state's signatures, a JSON of the whole scene each)
let sigsPut = null;
Store.setSigsSink((key, out) => { const first = !sigsPut; sigsPut = { key, out }; if ( first ) setTimeout(() => { const p = sigsPut; sigsPut = null; Net.putMeta(p.key, p.out); }, 1500); });
/** Strokes put on screen per step of a scene load (a pause for the page between steps). */
const SHOW_BATCH = 12, SHOW_PX = 1.2e6;     // (SHOW_PX: pixels of new looks one background step puts on screen)
/** Strokes re-baked per idle pass in the background (a compatible older look being replaced). */
const IDLE_BATCH = 3;
let inflight = null, again = null, paramRev = 0, publishBackoff = 0, publishRetryAt = 0, editedHere = false, shownKey = "", shownMask = null, playedBlast = null, forceEntry = false, loaded = false, checkTimer = 0;
// another GM's stroke save arrived while this GM had a save pending and was not loaded: read the scene again once our save is back
let remoteSkipped = false;
// saves of this GM on their way to the server (save() / flushSave between scene.update and its answer): they count as pending too
let savesInFlight = 0;
let strokes = [];                    // edits since the last bake started: { box (art px), a, b (art px) }
const played = new Set();            // area hashes already shown on this client (they never enter again)
const entryLog = new Map();          // GM: area hash -> { t (server time), o, d } of entries played here, for the flag
const ENTRY_WINDOW = 8000;           // an entry older than this (server time) is shown settled
const status = { baking: false, waiting: false, progress: 0, error: "", warning: "", source: "", stats: null, hash: "", ms: 0, areas: [], perf: {} };

export const tell = (kind) => Hooks.callAll("moinenMapsDestruction", kind);
/**
 * The areas / mask on screen changed (a show, a cinematic show, everything faded out): for depthLink readers only. Its own hook, so
 * the listeners of "moinenMapsDestruction" (flood sync, the panels) see no new calls.
 */
let shownRev = 0;
const tellShown = () => { shownRev++; Hooks.callAll("moinenMapsDepthLink", "shown"); };
export const state = () => S;
export const getStatus = () => status;
const origin = () => { const r = Model.sceneRect(); return { x: r.x, y: r.y }; };
const fnv = (a, h = 2166136261) => { for ( let i = 0; i < a.length; i++ ) h = Math.imul(h ^ a[i], 16777619); return h >>> 0; };
// the shared wall clock (ms since 1970, server's clock): game.time.serverTime is the world's UPTIME in v14, so a moment stored with it
// lay hours ahead after a relaunch and every entry waited hidden for it (the damage looked gone). Legacy / far-future moments: settled
const now = () => sharedNow();

/* ---------------------------------------------------------------- lifecycle */

function onCanvasReady() {
  teardown();
  if ( !canvas.scene ) return;
  S = Store.attachPaths(Model.load(canvas.scene), canvas.scene);
  integrity(canvas.scene);
  // the active GM copies paths kept only in destructionPaths into their strokes' own keys, once (an old-code tab cannot lose them then)
  if ( S && game.user.isGM && game.users.activeGM?.isSelf && Store.pathsOnlyApart(canvas.scene) ) {
    save().catch((err) => console.warn(`${MODULE_ID} | destruction: could not copy the paths into the stroke keys`, err));
  }
  Editor.onCanvasReady();
  if ( S?.enabled && Model.hasPaint(S) ) { Reveal.expect("destruction"); rebake(); }
  selfCheck(10000);
  tell("loaded");
}

/**
 * Masks on the scene but nothing on screen a while after load: say why (console and the Damage panel) and bake here once more,
 * ignoring the cache and the published file.
 */
function selfCheck(ms, retried = false) {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(() => {
    checkTimer = 0;
    if ( !S || !S.enabled || !Model.hasPaint(S) || display?.groups.size ) return;
    if ( shownKey && status.stats?.areas === 0 ) return;   // only specks below the smallest area: nothing to show is right
    if ( status.baking || status.waiting || inflight ) return selfCheck(4000, retried);
    const why = status.error || (shownKey ? "the bake had no areas" : "no bake reached the screen");
    console.error(`${MODULE_ID} | destruction: masks present but nothing displayed (${why})`);
    status.error = game.i18n.format("MOINENMAPS.Destr.notShown", { why }); tell("status");
    if ( !retried ) { shownKey = ""; rebake({ awaitPublish: false, force: true }).then(() => selfCheck(6000, true)); }
  }, ms);
}

/**
 * Strokes that seem to have gone, said in the Damage panel and the console (never fixed silently): the published manifest names
 * strokes the scene no longer holds (while there is paint and damage is on, every publish brings the manifest up to date, so a
 * lasting mismatch means strokes were dropped), a browser tab running the module from before layout 3 wrote the scene, or a save
 * dropped strokes nobody undid (Store.SNAPSHOT keeps them).
 */
function integrity(scene) {
  const F = scene?.flags?.[MODULE_ID] ?? {}, f = F[Model.FLAG], warn = [];
  if ( Model.mixedLayout(f, F[Model.OBJS]) ) warn.push(game.i18n.localize("MOINENMAPS.Destr.mixedLayout"));
  const M = S && Store.manifestOf(S), ids = new Set((S?.objects ?? []).map((o) => o.id));
  const gone = M && S.enabled && Model.hasPaint(S) ? Object.keys(M.c).filter((id) => !ids.has(id)) : [];
  if ( gone.length ) warn.push(game.i18n.format("MOINENMAPS.Destr.strokesGone", { n: gone.length, total: Object.keys(M.c).length }));
  // the snapshot taken before a save dropped strokes nobody undid: said while any of those strokes is still missing
  const B3 = F[Store.SNAPSHOT], lost = Array.isArray(B3?.gone) ? B3.gone.filter((id) => !ids.has(id)) : [];
  if ( lost.length ) warn.push(game.i18n.format("MOINENMAPS.Destr.snapshotKept", { n: lost.length, when: new Date(B3.at).toLocaleString() }));
  if ( warn.length && (F[Store.BACKUP] || B3) ) warn.push(game.i18n.localize("MOINENMAPS.Destr.backupHint"));
  status.warning = warn.join(" ");
  if ( warn.length ) console.warn(`${MODULE_ID} | destruction: ${status.warning}`, { gone });
}

function teardown() {
  flushSave();
  gen++;
  Progress.end("destruction", false);
  for ( const t of [bakeTimer, saveTimer, persistTimer, checkTimer, idleTimer, rebakeTimer, rimsTimer, warmTimer, warmHold, darkTimer] ) clearTimeout(t);
  rimsTimer = warmTimer = warmHold = darkTimer = 0; persisting = null;
  rebakeQueue = []; status.rebake = null; status.olderLook = null;
  inflight = null; publishBackoff = 0; publishRetryAt = 0; editedHere = false; remoteSkipped = false;
  bakeTimer = saveTimer = persistTimer = 0;
  Editor.teardown();
  clearTimeout(compositeTimer); compositeTimer = 0; compositeTries = 0; lastDark = null; clearTimeout(settleTimer); settleTimer = 0; settleTries = 0;
  if ( display?.composite ) { display.composite.destroy(); display.composite = null; }
  compositeShown?.destroy(); compositeShown = null; reshow = null; lastShow = null; cinePlays.clear(); Cine.reset();
  for ( const t of timedTimers.values() ) clearTimeout(t); timedTimers.clear(); presetSeen.clear(); gunSeen.clear();
  display?.destroy(); display = null;
  S = null; shownKey = ""; shownMask = null; strokes = []; again = null; forceEntry = false;
  played.clear(); entryLog.clear(); playedBlast = null; loaded = false; lastRecs = null;
  netAbort?.abort(); netAbort = null; recs.clear(); plainRecs.clear(); shownRecs = new Map(); staleRecs.clear(); waitingSince.clear(); persistAgain = false;
  forgetSceneMap();
  disposeBaker();
  Object.assign(status, { baking: false, waiting: false, progress: 0, error: "", warning: "", source: "", stats: null, hash: "", areas: [] });
}

function onUpdateScene(scene, changed, _options, userId) {
  if ( scene.id !== canvas.scene?.id ) return;
  const f = changed.flags?.[MODULE_ID];
  // the main flag, a stroke (layout 3: one key per stroke) or a path changed (a deletion arrives under the key itself in v14)
  if ( !f || ![Model.FLAG, Model.OBJS, Store.PATHS].some((k) => k in f || `-=${k}` in f) ) return;
  // pending: a save on its timer, or one on its way to the server (scene.flags holds it only once the server answers). On our own
  // echo that save is still counted (the hooks run before scene.update resolves), so only ANOTHER save in flight keeps it pending.
  const own = userId === game.user.id, gm = game.user.isGM;
  const pending = gm && (!!saveTimer || savesInFlight > 0), ownPending = gm && (!!saveTimer || savesInFlight > 1);
  // our own save: already shown - unless another GM's save was skipped meanwhile (below): then this echo (our save is in the scene now,
  // next to that GM's strokes: flagUpdate keeps strokes it did not see) reads the scene again
  if ( own && (!remoteSkipped || ownPending) ) return;
  // another GM saved while this GM has strokes not saved yet: keep ours (our save follows and wins), never drop them; remember to
  // read the scene again once our save is back, or that GM's stroke stays missing here (and from what this GM publishes)
  if ( !own && pending ) { remoteSkipped = true; return; }
  const reload = remoteSkipped; remoteSkipped = false;
  // only the manifest (and the entries that go with it) changed, while everything is on screen here and nothing waits for a chunk:
  // take them over, no bake pass (an echo of another client's publish must never start one)
  const d = f[Model.FLAG], manifestOnly = d && typeof d === "object" && !(Model.OBJS in f) && !(Store.PATHS in f) && !(`-=${Model.OBJS}` in f) && !(`-=${Store.PATHS}` in f)
    && Object.keys(d).length > 0 && Object.keys(d).every((k) => k === "baked" || k === "entries");   // (a v14 deletion operator has no keys: not a manifest)
  if ( manifestOnly && !reload && S && shownKey && !status.waiting && !status.baking && !status.compat ) {
    const F = scene.flags?.[MODULE_ID]?.[Model.FLAG];
    S.baked = F?.baked ?? S.baked; S.entries = Array.isArray(F?.entries) ? F.entries : S.entries;
    Trace.event("remote-manifest", { base: S.baked?.base ?? null });
    tell("status");
    warmCheck(300);       // (a stroke whose chunk was republished under the same signature: the picture here follows)
    return;
  }
  Trace.event("remote-change", { keys: Object.keys(f), main: d && typeof d === "object" ? Object.keys(d) : null });
  const had = S ? new Set((S.objects ?? []).map((o) => o.id)) : null;
  S = Store.attachPaths(Model.load(scene), scene);
  // a carry the painting GM REDID (tk.rd: the redo's moment): it has no entry here (the stroke was entered before), so the carry plays on its own
  if ( had && S ) for ( const o of S.objects ?? [] ) if ( !had.has(o.id) && o.tk?.rd && Date.now() - o.tk.rd < 300000 && carryOf(o.id) && !Cin.hidden(o) ) Carry.play({ objId: o.id, tk: o.tk, start: performance.now(), k: 1, delay: 0, geo: carryGeo(), real: false });
  integrity(scene);
  if ( !S ) { gen++; display?.clear(); shownKey = ""; tell("loaded"); return; }
  display?.setLook(lookOf(S.params)); display?.setIdle(S.params.idle, S.params.fxWho);
  if ( S.enabled && Model.hasPaint(S) ) rebake(); else { gen++; display?.fadeAll(); shownKey = ""; }
  Editor.refreshOverlay();
  tell("loaded");
  cineRefresh();                                           // (a staged stroke played, undone or cleared elsewhere)
}

const lookOf = (P) => ({ entry: P.entry && P.anim, speed: P.entrySpeed, power: P.entryPower });
const union = (a, b) => !a ? b : !b ? a : { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
/** Mask box -> art box (a little wider: shards near the edge of a stroke move too). */
const artBox = (b) => b && { x0: b.x0 * Model.K - 3, y0: b.y0 * Model.K - 3, x1: (b.x1 + 1) * Model.K + 3, y1: (b.y1 + 1) * Model.K + 3 };
/** A brush path thinned to a point every 6+ art px and at most 96 points (the flag stays small; the bake and entry read this). */
function simplify(pts) {
  const out = [pts[0]];
  for ( let i = 1; i < pts.length; i++ ) { const q = out[out.length - 1]; if ( Math.hypot(pts[i][0] - q[0], pts[i][1] - q[1]) >= 6 || i === pts.length - 1 ) out.push(pts[i]); }
  if ( out.length <= 96 ) return out;
  const step = (out.length - 1) / 95;
  return Array.from({ length: 96 }, (_, i) => out[Math.round(i * step)]);
}
/** A stroke's stored brush path as [[x, y, ms], ...] (art px). */
const unflat = (p) => { const out = []; for ( let i = 0; p && i + 2 < p.length; i += 3 ) out.push([p[i], p[i + 1], p[i + 2]]); return out; };
const pathOfObj = (id) => { const o = id && S?.objects?.find((q) => q.id === id); return o?.p ? unflat(o.p) : null; };
/** Does this stroke follow its path? Its own setting (pinned scenes: the one it was painted with), else the scene's. */
const followsPath = (id) => { const o = id && S?.objects?.find((q) => q.id === id); return !!(o ? Pin.effP(o, S.params) : S.params).directional; };
/** The entry options a Detonate gives an area: its stroke's own path when it follows it, otherwise everything goes off at once. */
const entryOptsFor = (g) => { const on = followsPath(g.objId); return { simul: !on, path: on ? pathOfObj(g.objId) : null }; };
/** The stroke objects as the bake and the display take them (their level bytes decoded, their paths as pairs). */
// (PERF: one record per stroke object, kept while the object lives - a stroke never changes in place once loaded (attachPaths runs before
// any pass): every pass rebuilt every stroke's record and unflattened every path, O(all strokes) after each new stroke)
const objIn = new WeakMap();
const objectsIn = () => (S.objects ?? []).map((o) => {
  let r = objIn.get(o);
  if ( !r || r.p !== o.p ) { r = { rec: { id: o.id, k: o.k, t: o.t, c: o.c | 0, pr: o.pr, x0: o.x0, y0: o.y0, w: o.w, h: o.h, bytes: Model.objBytes(o),
    path: o.p ? unflat(o.p).map(([x, y]) => [x, y]) : null }, p: o.p }; objIn.set(o, r); }
  return r.rec;
});
const toArt = (p) => { const r = Model.sceneRect(); return [(p.x - r.x) / S.ap, (p.y - r.y) / S.ap]; };

/* ---------------------------------------------------------------- a token carried by a stroke (tokens/carry.mjs) */

let cineNow = null, lastShow = null;   // cineNow: the staged stroke whose show entry is being set up (its carry plays); lastShow: what the last showRecs was given (cineShow)
const cinePlays = new Map();           // stroke id -> { start, o, d, real, until }: a staged stroke that goes on screen with an entry (cinematic.mjs)
// TIMED strokes (a preset's, timed-core.mjs): off the screen until LEAD before their `at`, then entered with a start in the future
const timedTimers = new Map();         // stroke id -> the timer that shows it again at its moment
const presetSeen = new Set();          // ids of strokes a preset owns (ps) seen here: when one goes, its areas dissolve out (display.dropsOut)
const gunSeen = new Set();             // of those, a gun's walked pocks (a timed path of small discs): a faint night rim (display.gunPocks)
/** Is a stroke held off this client's screen because it is timed and its moment has not come yet? (A staged stroke's show times it.) */
const holdsTimed = (o) => !!o && !o.cin && Timed.phase(o, now(), { lead: Cin.LEAD })?.k === "hold";
/** Held off this client's screen: staged (cinematic.mjs) or timed. */
const held = (o) => Cine.holds(o) || holdsTimed(o);
/** A held timed stroke: the display is shown again when its moment comes (LEAD before its start). */
function armTimed(o) {
  if ( timedTimers.has(o.id) ) return;
  const ph = Timed.phase(o, now(), { lead: Cin.LEAD }); if ( ph?.k !== "hold" ) return;
  const scene = canvas.scene;
  timedTimers.set(o.id, setTimeout(() => { timedTimers.delete(o.id); if ( canvas.scene === scene ) cineShow(); }, Math.ceil(ph.wait) + 4));
}
let realCarry = null;                 // the stroke whose entry is being set up as a NEW one (painted or redone here): its token really moves
const carryOf = (id) => { const o = id && S?.objects?.find((q) => q.id === id); return o && !o.k && validTk(o.tk) ? o : null; };
const carryGeo = () => { const r = Model.sceneRect(); return { ap: S.ap, ox: r.x, oy: r.y }; };
/** What display.enter asks (display.carry): the carried stroke's path (its entry runs along it) and the start of a carry. */
const frontMemo = new WeakMap();      // tk -> { key, path }: the pile head's path (plough-core frontPath) of a stroke that ploughs tokens
const carryHooks = {
  pathOf: (id) => { const o = carryOf(id); return o ? unflatPath(o.tk.p) : null; },
  /** SUPERHERO: the entry's front runs along the head of the pile (the farthest pushed token), not the carrier; null (the carrier's path) when nobody is pushed. */
  frontOf: (id) => {
    const o = carryOf(id); if ( !o?.tk.hit?.length ) return null;
    const geo = carryGeo(), key = `${geo.ap}|${geo.ox}|${geo.oy}`, m = frontMemo.get(o.tk);
    if ( m?.key === key ) return m.path;
    const path = frontPath(o.tk, geo); frontMemo.set(o.tk, { key, path }); return path;
  },
  /** EFFECTS2 (the comic sound effects): a carry that ploughs tokens - its record and the geometry - or null. */
  ploughOf: (id) => { const o = carryOf(id); return o?.tk.hit?.length ? { tk: o.tk, geo: carryGeo() } : null; },
  enter: (g, start, k) => { const o = carryOf(g.objId); if ( o && (cineNow === o.id || !Cine.isPending(o.id)) ) Carry.play({ objId: o.id, tk: o.tk, start, k, delay: 40 * k, geo: carryGeo(), real: realCarry === o.id, live: () => !!display?.order?.some((q) => q.objId === o.id && q.anim) }); }
};

/* ---------------------------------------------------------------- baking */

function scheduleBake(ms = 120) {
  clearTimeout(bakeTimer);
  bakeTimer = setTimeout(() => { bakeTimer = 0; rebake(); }, ms);
}

/** `force`: bake here even when a cached or published bake exists (a check that the bake is deterministic). */
export async function rebake(opts = {}) {
  if ( !S ) return;
  clearTimeout(bakeTimer); bakeTimer = 0;
  if ( inflight ) { again = { ...(again ?? {}), ...opts }; return; }
  const tok = inflight = {}, g0 = gen; again = null;
  try { await bakeOnce(opts); }
  catch ( err ) { console.error(`${MODULE_ID} | destruction`, err); }
  finally {
    if ( inflight === tok ) inflight = null;   // a teardown meanwhile already let it go
    if ( gen === g0 ) Reveal.ready("destruction");   // whatever this pass managed (waiting, failed): never hold the reveal for more
    // the status never stays on "baking" after a pass ended (an early return, an error, a superseded state)
    if ( gen === g0 && status.baking && !inflight ) { status.baking = false; tell("status"); }
  }
  // the progress line: this run of passes is over when nothing follows it (a stroke painted meanwhile, a wait, a Rebake all go on)
  if ( gen === g0 && !again && !bakeTimer && !status.rebake && !inflight ) Progress.end("destruction");
  if ( again && S ) { const o = again; again = null; rebake(o); }
  else if ( S && gen === g0 ) warmCheck(100);          // (a pass that was on its way when the GM republished may have kept an older chunk)
}

async function bakeOnce({ awaitPublish = true, force = false, idle = false, all = false, redo = null } = {}) {
  const my = gen, scene = canvas.scene, T = { t0: performance.now() }, rev = paramRev;
  if ( !Model.hasPaint(S) || !S.enabled ) {
    display?.fadeAll(); shownKey = ""; shownMask = null;   // erased or cleared: the damage fades out, it does not vanish
    tellShown();
    loaded = true;   // the scene's state is known: what is painted from now on is new and enters
    Object.assign(status, { baking: false, waiting: false, progress: 0, areas: [] }); tell("status"); return;
  }
  // the strokes' signatures from the last load of this same state (IndexedDB): computing them cold held the page ~660 ms
  // (before anything is taken from the state: a change meanwhile simply runs this pass on the new state)
  // (else computed in the codec worker: off the page)
  if ( !Store.hasSigs(S) ) { await Store.warmSigs(S, Net.getMeta, (m) => Net.job(m)); if ( my !== gen || !S ) return; }
  const bg = backgroundInfo()?.path ?? "";
  const key = Store.makeKey(scene, S, bg);
  const taken = strokes.splice(0), mask = S.mask.slice();
  if ( key === shownKey && display && !force && !idle && !all && !redo?.length ) {
    // (back to what is on screen - a setting toggled back after a failed bake: nothing is wrong any more)
    if ( (status.error || bakeFail) && !status.paused ) { bakeFail = null; status.error = ""; tell("status"); }
    maybeBlast(); return;
  }
  // (the base has no bake version: a published stroke stays valid whatever the code's version is - bake-policy.mjs, version pinning)
  const tStart = performance.now();
  const S0 = S, base = Store.baseKey(scene, S, bg), legacy = Store.legacyBaseKey(scene, S, bg), objs = objectsIn();
  slow("pass:keys+objects", tStart);
  Trace.markOnce("damage:start");
  // the strokes to show, each with the key of the record that shows it
  // (the FULL signature: its own inputs + a digest of the older strokes under it, substrate.mjs; `own` alone tells a dependent re-bake)
  const want = [], FS = Store.sigsOf(S);
  const rkOf = (index) => `${base}|${S.objects[index].id}|${FS[index].sig}`;
  S.objects.forEach((o, index) => { if ( !o.k ) { const sig = FS[index].sig; want.push({ index, objId: o.id, sig, own: FS[index].own, deps: FS[index].deps, rk: rkOf(index) }); } });
  if ( force ) for ( const w of want ) recs.delete(w.rk);
  // Rebake (all or one stroke): these strokes are baked again with the current code; their pinned look stays on screen meanwhile
  const redoSet = new Set(redo ?? []);
  // PROGRESS (progress.mjs): what this pass does, in work units (core.mjs workOf: the bake's pixels; a chunk is a unit of its own);
  // a background pass (idle) says nothing - the look on screen stays until it is replaced
  const PJ = () => (idle ? null : Progress.job("destruction", { title: status.rebake ? "MOINENMAPS.Prog.title.rebake" : "MOINENMAPS.Prog.title.destruction" }));
  const unitsOf = (list) => list.reduce((a, w) => a + workOf(objs[w.index], Model.K), 0);
  for ( const w of want ) if ( redoSet.has(w.objId) ) recs.delete(w.rk);
  // (a Rebake bakes over the plain looks the CURRENT code gives the older strokes only - never over a look an older version baked, which
  // the stroke's own pass may replace in a later batch: the result must not depend on the order of the batches, plainOf)
  const plainFor = (j) => plainOf(j, base, FS, redoSet.size > 0);
  slow("pass:want", tStart);
  const src ={ mem: 0, chunk: 0, legacy: 0, baked: 0 };
  const firstLoad = !loaded;
  let first = firstLoad;
  /**
   * Everything we have on screen now (a stroke without its record yet keeps its older look, or waits). On a scene load the strokes go
   * in a few at a time, those nearest to the view first, with a pause for the page between (a big scene's whole set in one sync held
   * the page for a second); a call while one runs is folded into it.
   */
  let showing = null, showAgain = false, prepping = null;
  const showOnce = (list, allow = null) => {
    const t = performance.now();
    // after the scene's reveal (or without one) a stroke that comes in during the load fades in by itself (no pop, no entry)
    showRecs(list, objs, taken, mask, first, firstLoad && !Reveal.holding("destruction"), allow);
    first = false; loaded = true; shownMask = mask;
    tellShown();
    T.show = (T.show ?? 0) + performance.now() - t;
    slow("showOnce", t, { n: list.length, allow: allow?.size ?? null, ...showParts });
  };
  const show = reshow = () => {
    if ( my !== gen || S !== S0 ) return Promise.resolve();
    if ( !firstLoad && !redoSet.size ) {
      // (records whose pixels were let go after they went on screen get them back first, when an area of theirs is not on screen)
      const dry = needPixels(want);
      if ( !dry.length ) { showOnce(want); return Promise.resolve(); }
      return Promise.all(dry.map(hydrate)).then(() => { if ( my === gen && S === S0 ) showOnce(want); });
    }
    if ( showing ) { showAgain = true; return showing; }
    showing = (async () => {
      do {
        showAgain = false;
        // new strokes and new looks replacing an older one (stale while revalidate), nearest first, a batch per step; the others keep
        // what they show
        const best = (w) => recs.get(w.rk) ?? staleRecs.get(w.objId);
        // (the composite's shells all at once: its bands only match with every one of them in)
        const near = prioritise(want.filter((w) => best(w) && !best(w).shell && shownRecs.get(w.objId) !== best(w) && !held(S.objects[w.index])).map((w) => ({ ...w })), objs);
        const allow = new Set(want.filter((w) => best(w) && (best(w).shell || shownRecs.get(w.objId) === best(w))).map((w) => w.objId));
        // (a background Rebake swaps a few strokes per step: each sync stays short while the scene is in use)
        // (and at most SHOW_PX pixels of new looks per step: display.sync costs ~5-9 ms per Mpx of new pixels, so four big strokes at once
        // held the page 65-85 ms)
        const step = firstLoad ? SHOW_BATCH : 4, pxOf = (w) => (best(w)?.sprites ?? []).reduce((a, q) => a + (q.w * q.h || 0), 0);
        for ( let i = 0, n = 0; i < near.length || i === 0; i += n || step ) {
          n = 0;
          if ( firstLoad ) n = step;
          else for ( let px = 0; i + n < near.length && n < step && (n === 0 || px + pxOf(near[i + n]) <= SHOW_PX); n++ ) px += pxOf(near[i + n]);
          for ( const w of near.slice(i, i + n) ) allow.add(w.objId);
          const dry = needPixels(want);
          if ( dry.length ) { await Promise.all(dry.map(hydrate)); if ( my !== gen || S !== S0 ) return; }
          showOnce(want, allow);
          // every stroke in view is on screen (hidden): the reveal can come now; the strokes off screen follow unseen
          if ( !prepping && Reveal.holding("destruction") && want.every((w) => shownRecs.has(w.objId) || !inView(objs[w.index]) || held(S.objects[w.index])) ) prepping = prepareReveal(my);
          if ( i + n < near.length ) { await new Promise((r) => setTimeout(r, firstLoad ? 0 : 16)); if ( my !== gen || S !== S0 ) return; }
        }
      } while ( showAgain && my === gen && S === S0 );
    })().finally(() => { showing = null; });
    return showing;
  };
  const missing = () => want.filter((w) => !recs.has(w.rk));
  // a scene load: as soon as every stroke in view has its record, those go on screen (hidden) and the reveal is prepared; the rest
  // keeps coming and is added unseen (off screen) or with its own short fade
  let earlyDone = false;
  const early = () => {
    if ( earlyDone || !firstLoad || !Reveal.holding("destruction") ) return;
    if ( !want.every((w) => recs.has(w.rk) || staleRecs.has(w.objId) || shownRecs.has(w.objId) || !inView(objs[w.index]) || held(S.objects[w.index])) ) return;
    earlyDone = true; Trace.markOnce("damage:inView");
    show();
  };
  src.mem = want.length - missing().length;

  // 0. SETTLED COMPOSITE (composite.mjs): on a scene load, the strokes the GM's composite holds (the same signatures, the scene's
  // strokes being those plus newer ones on top) are shown from its tiles as shells; their own chunks come only when needed
  const M = force ? null : Store.manifestOf(S);
  if ( firstLoad && !force && !all ) {
    const t = performance.now(), got = await compositeLoad(scene, base, want, M);
    if ( my !== gen ) return;
    if ( got ) { src.composite = got; T.composite = performance.now() - t; early(); }
  }
  // anything but new strokes on top of the shells (an undo, a changed stroke, a setting): every shell gets its pixels first, so the
  // change is drawn from real areas (the composite has no picture of the scene without them)
  else if ( shellRecs().length && (force || all || [...shownRecs.values()].some((r) => r.shell && !want.some((w) => w.rk === r.rk))) ) {
    await hydrateShells("change");
    if ( my !== gen || S !== S0 ) return;
  }

  // 1. the GM's manifest: the chunks of strokes whose inputs are unchanged (IndexedDB first, then the server), shown as they land
  const failed = [];
  // a manifest of a NEWER bake version (a client with newer code published it) is used as it is: never baked again here for it,
  // never overwritten (bake-policy.mjs) - an older client re-baking and re-publishing it is how two tabs took turns for ever
  const rule = force ? "none" : Store.sameBase(M?.base, base, legacy) ? "same" : Policy.manifestRule(M?.base, base);
  status.newerManifest = rule === "newer";
  if ( rule === "newer" ) { Trace.event("manifest-newer", { manifest: M.base, mine: base }); }
  if ( M && (rule === "same" || rule === "newer") ) {
    const fetch = [];
    for ( const w of missing() ) { const e = Store.entryOf(M, w.objId); if ( e?.sig === w.sig && !redoSet.has(w.objId) ) fetch.push({ ...w, id: e.id, ver: e.ver }); }
    if ( fetch.length ) {
      const t = performance.now();
      status.waiting = true; status.loading = fetch.length; tell("status");
      const pj = PJ(), pr = pj?.run("chunk", fetch.length, { grain: Math.min(4, fetch.length) });
      let landed = 0;
      const said = () => pj?.stage("MOINENMAPS.Prog.st.load", { done: landed, total: fetch.length });
      said();
      netAbort ??= new AbortController();
      let timer = 0;
      // a few chunks landing together: one sync; while the scene's reveal is held back nothing is shown piece by piece (all of it goes
      // on screen at once below); if the reveal comes first (its budget ran out), what is here shows then and the rest as it lands
      const soon = () => { if ( !timer && !Reveal.holding("destruction") ) timer = setTimeout(() => { timer = 0; show(); }, 60); };
      Reveal.whenRevealed(() => { if ( status.loading > 0 ) soon(); });
      // many chunks (a cold browser, a slow line): the reveal does not wait for all of them (see the big bake below)
      if ( firstLoad && fetch.length >= 20 ) Reveal.progressive("destruction", 1500);
      await Promise.all(prioritise(fetch, objs).map(async (w) => {
        const got = await Net.getChunk(M.dir, w.id, { prio: w.prio, signal: netAbort?.signal });
        if ( got?.sprites && got.F === META_FIELDS ) { recs.set(w.rk, { rk: w.rk, objId: w.objId, own: w.own, id: w.id, ver: w.ver, dir: M.dir, sprites: got.sprites }); src.chunk++; status.loading--; soon(); early(); }
        else failed.push(w);
        landed++; pr?.add(1); said();
      }));
      pr?.end();
      clearTimeout(timer);
      T.fetch = performance.now() - t;
      if ( my !== gen ) return;
    }
  } else if ( M && Store.staleOk(M.base, base) ) {
    // STALE WHILE REVALIDATE: the manifest is of an older bake version (same settings, map and grid, a version whose pixels are still
    // a faithful picture of the same strokes): its chunks are shown at once as the strokes' "older look" and the new bake replaces
    // them stroke by stroke with a short cross-fade - never a scene without its damage while the new bake runs
    const old = [];
    for ( const w of missing() ) { const e = Store.entryOf(M, w.objId); if ( (e?.sig === w.sig || e?.sig === w.own) && !shownRecs.has(w.objId) && !staleRecs.has(w.objId) ) old.push({ ...w, id: e.id }); }
    if ( old.length ) {
      const t = performance.now();
      if ( firstLoad ) Reveal.progressive("destruction", 1500);   // the scene waits for the older look (not the water alone)
      const pj = PJ(), pr = pj?.run("chunk", old.length, { grain: Math.min(4, old.length) });
      let landed = 0;
      pj?.stage("MOINENMAPS.Prog.st.load", { done: 0, total: old.length });
      await Promise.all(prioritise(old, objs).map(async (w) => {
        const got = await Net.getChunk(M.dir, w.id, { prio: w.prio });
        if ( got?.sprites && got.F === META_FIELDS ) { staleRecs.set(w.objId, { rk: `${M.base}|${w.objId}|${w.sig}`, objId: w.objId, id: w.id, dir: M.dir, sprites: got.sprites, stale: true }); src.stale = (src.stale ?? 0) + 1; }
        landed++; pr?.add(1); pj?.stage("MOINENMAPS.Prog.st.load", { done: landed, total: old.length });
      }));
      pr?.end();
      T.stale = performance.now() - t;
      if ( my !== gen ) return;
      Trace.markOnce("damage:stale", { n: src.stale ?? 0, of: old.length });
      // the older look goes into the scene's one reveal right away; the new bake replaces it stroke by stroke afterwards
      if ( firstLoad && src.stale ) early();
    }
  } else if ( !force && S.baked?.path && S.baked.key === key ) {
    // the first format: one sheet for the whole scene, read once and cut into strokes (the GM's next publish replaces it)
    const t = performance.now();
    const dec = await Store.fetchLegacy(S.baked);
    if ( my !== gen ) return;
    try {
      const meta = dec && readMeta(dec.rgba, dec.w, dec.h, S.baked.metaRows);
      const parts = meta ? Chunks.splitSheet(dec.rgba, dec.w, meta, META_FIELDS) : null;
      if ( parts ) for ( const w of missing() ) { recs.set(w.rk, { rk: w.rk, objId: w.objId, own: w.own, id: null, sprites: parts.get(w.index) ?? [] }); src.legacy++; }
    } catch ( err ) { console.warn(`${MODULE_ID} | destruction: unusable published file`, err); }
    T.decode = performance.now() - t;
  }
  if ( S !== S0 ) return;   // a newer state arrived meanwhile: the next pass (queued) shows it, with what landed here kept

  // 2. strokes nobody has published (yet): a player waits for the GM's chunk, per stroke, and bakes only what is still missing after
  // Policy.awaitChunk; a chunk that was named but could not be had (gone, broken) is baked at once
  let toBake = missing();
  // a COMPATIBLE older bake version's look (bake-policy.mjs BAKE_VERSIONS: only details changed) stands as final: those strokes are
  // re-baked later - in the background when this tab is idle, on "Rebake all", or at once (client setting). Players never bake them.
  const compatOld = !!M && rule === "older" && !force && !all && Policy.compatible(Policy.verOf(M.base), Policy.verOf(base));
  const mode = rebakeMode();
  let deferred = new Set();
  if ( compatOld && (mode !== "now" || !game.user.isGM) ) {
    let later = toBake.filter((w) => staleRecs.has(w.objId) || shownRecs.get(w.objId)?.stale);
    // an idle pass takes the next few, oldest first (a stroke is baked over the strokes under it: those come before it)
    if ( idle && game.user.isGM ) { later.sort((a, b) => a.index - b.index); later = later.slice(IDLE_BATCH); }
    deferred = new Set(later.map((w) => w.objId));
    toBake = toBake.filter((w) => !deferred.has(w.objId));
  }
  status.compat = deferred.size ? { from: Policy.verOf(M.base), to: Policy.verOf(base), left: deferred.size, of: want.length, mode } : null;
  const broken = new Set(failed.map((w) => w.rk));
  // the GM's chunk is only expected when a GM is here AND the manifest is of this bake version (or there is none yet): a manifest
  // of another bake version means the GM's client runs other code - waiting would only delay the scene by the wait
  // (with the older look on screen meanwhile, waiting costs nothing: the GM's client publishes the new version for everyone)
  const sameVersion = !M || String(M.base).split(":")[0] === String(base).split(":")[0] || !!src.stale;
  if ( toBake.length && !force && awaitPublish && !game.user.isGM && game.users.activeGM && sameVersion ) {
    const t = Date.now();
    // (a client already on the scene waits longer than a scene load: the GM is baking what he just painted, bake-policy.mjs awaitChunk;
    // the wait is fixed by the pass that first missed the chunk - the pass that ends the wait is no longer a scene load)
    for ( const w of toBake ) if ( !waitingSince.has(w.rk) ) waitingSince.set(w.rk, { t, wait: Policy.awaitChunk(firstLoad) });
    const due = (w) => waitingSince.get(w.rk).t + waitingSince.get(w.rk).wait;
    const late = toBake.filter((w) => broken.has(w.rk) || t >= due(w));
    if ( late.length < toBake.length ) {
      const next = Math.min(...toBake.filter((w) => !late.includes(w)).map(due)) - t;
      clearTimeout(bakeTimer);
      bakeTimer = setTimeout(() => { bakeTimer = 0; rebake(); }, Math.max(50, next));
      if ( !late.length ) PJ()?.stage("MOINENMAPS.Prog.st.wait", null, { indeterminate: true });
    }
    toBake = late;
  }
  // (a stroke is baked over the PLAIN looks of the older strokes it reads, which the worker bakes from their data itself
  // (substrate.mjs): no stroke waits for another's record, any set of strokes bakes in any order and in parallel)
  if ( toBake.length ) {
    // why this client bakes on its own (a loop is then easy to see: console and api.destruction.net.trace().events)
    const why = taken.length ? "edit" : redoSet.size ? "rebake" : force ? "user" : rule === "none" ? "no-manifest" : rule === "older" ? "version-older" : rule === "other" ? "settings-changed" : failed.length ? "chunk-missing" : "signature-changed";
    Trace.event("bake", { why, n: toBake.length, of: want.length });
    if ( !taken.length ) console.warn(`${MODULE_ID} | destruction: baking ${toBake.length} of ${want.length} stroke(s) here (${why})`);
    if ( !taken.length && !force && bakeFail?.key === key ) {
      const wait = Math.min(8 * 60000, 15000 * 2 ** (bakeFail.n - 1)) - (Date.now() - bakeFail.at);
      if ( wait > 0 ) { Trace.event("bake-backoff", { wait }); clearTimeout(bakeTimer); bakeTimer = setTimeout(() => { bakeTimer = 0; rebake(); }, wait); return; }
    }
    if ( !taken.length && !force && !idle && !redoSet.size && !breaker.hit("bake", key) ) { pauseBaking("bake", why); return; }
    // (an idle pass in the background is not "baking" for the status: the compatible look is on screen and stays until it is replaced)
    Object.assign(status, { baking: !idle && !redoSet.size, progress: 0, error: "", bakeDone: 0, bakeTotal: toBake.length, bakeStart: Date.now() }); tell("status");
    if ( src.chunk || src.legacy || src.stale ) show();   // what just landed (or the older look), while the rest bakes
    // a long bake on a scene load: the reveal does not wait for all of it (it shows what is ready after its longer budget, the rest
    // fades in stroke by stroke as it is baked, nearest to the view first)
    // (a Rebake all of many strokes too: two waves on the lane pool, the plain looks they read baked once, with the current code)
    const bigBake = (firstLoad || redoSet.size) && toBake.length >= BIG_BAKE;
    PJ()?.stage("MOINENMAPS.Prog.st.prepare", null, { indeterminate: true });
    if ( bigBake ) Reveal.progressive("destruction", 1500);
    // the plain looks these strokes are baked over, from records whose pixels were let go: back from their chunks (memory, IndexedDB)
    // - a few ms each, where the worker would bake each again from its data
    {
      const dry = new Set();
      const shells = new Map();
      for ( const w of toBake ) for ( const j of w.deps ) {
        const o = S.objects[j]; const r = o && !o.k && Policy.finalIsPlain(FS[j].deps.length) ? recs.get(`${base}|${o.id}|${FS[j].sig}`) : null;   // (only a stroke that reads nothing lends its final look as its plain one)
        if ( r?.shell ) { if ( Policy.plainCurrent(r.ver, redoSet.size > 0, CORE_VERSION) ) shells.set(r, j); } else if ( r?.sprites.lean ) dry.add(r);
      }
      // (a shell stays a shell on screen - filled in place, all of them were built again in ONE sync: 1.5 s at the start of a Rebake
      // all on "map"): its chunk only lends its plain look, when it is one)
      const lend = [...shells].map(async ([r, j]) => {
        const got = r.id && r.dir ? await Net.getChunk(r.dir, r.id).catch(() => null) : null;
        if ( got?.F === META_FIELDS && got.sprites?.every((s) => s.img) && !overSubstrate(got.sprites) ) plainRecs.set(`${base}|${S0.objects[j].id}|${FS[j].own}`, got.sprites);
      });
      if ( dry.size || lend.length ) { await Promise.all([...[...dry].map(hydrate), ...lend]); if ( my !== gen ) return; }
    }
    try {
      const t = performance.now();
      const getMap = () => { const t1 = performance.now(); const m = sceneMap(S); T.map = (T.map ?? 0) + performance.now() - t1; return m; };
      // only these strokes: the others are left out (an erase stroke is skipped by the bake), so their indices stay as they are
      // the others are `skip`ped (an erase stroke stays one: it is part of what lies under a newer stroke; a skipped stroke still lends
      // its plain look, baked from its data in the worker, to the newer strokes that read it)
      // `under`: the PLAIN looks of the older strokes these read, where this client has them (else the worker bakes them from data)
      const inputOf = (list, plain = false) => {
        const need = new Set(list.map((w) => w.index)), under = {};
        if ( !plain ) for ( const w of list ) for ( const j of w.deps ) { if ( need.has(j) || objs[j].k || under[j] ) continue; const pl = plainFor(j); if ( pl ) under[j] = pl; }
        // PERF: only the strokes baked here and the strokes they read (w.deps: exactly what the bake reads, substrate.mjs) go into the
        // job; every other place is a hole (same indices). All strokes with their pixels were cloned into the worker on every stroke:
        // megabytes on a grown scene, on the page. The same bytes come out (dev/destruction-sparse-input.test.mjs).
        const objects = new Array(objs.length);
        if ( globalThis.CONFIG?.moinenMaps?.fullBakeInput ) objs.forEach((o, i) => { objects[i] = need.has(i) || o.k ? o : { ...o, skip: 1 }; });   // (dev knob: the old input)
        else {
          for ( const w of list ) for ( const j of w.deps ) if ( !need.has(j) && objects[j] === undefined ) objects[j] = objs[j].k ? objs[j] : { ...objs[j], skip: 1 };
          for ( const i of need ) objects[i] = objs[i];
        }
        return { objects, under, plain, mw: S.mw, mh: S.mh, K: Model.K, aw: S.aw, ah: S.ah, seed: S.seed, params: S.params };
      };
      const take = (list, res, plain = false) => {
        const t0 = performance.now();
        const parts = res.parts ? new Map([...res.parts, ...(res.packs ?? []).map(([i, pk]) => [i, unpackLook(pk)])]) : Chunks.splitSheet(res.sheet.data, res.sheet.w, res.meta, META_FIELDS);
        slow("take:split", t0, { n: list.length, plain });
        for ( const w of list ) {
          const sprites = parts.get(w.index) ?? [];
          if ( plain || (Policy.finalIsPlain(w.deps.length) && !overSubstrate(sprites)) ) plainRecs.set(`${base}|${w.objId}|${w.own}`, sprites);
          // a plain look is the stroke's final look when it reads nothing
          if ( plain && w.deps.length ) continue;
          recs.set(w.rk, { rk: w.rk, objId: w.objId, own: w.own, id: null, ver: CORE_VERSION, sprites, baked: true }); waitingSince.delete(w.rk);
        }
        status.stats = res.stats;
      };
      // (a Rebake all planned its strokes' work when it started: a pass only adds what it bakes beyond them)
      // (only strokes that read others: those are the second wave a Rebake planned)
      const pre = (list) => (redoSet.size ? unitsOf(list.filter((w) => redoSet.has(w.objId) && w.deps.length)) : 0);
      const pj = PJ();
      if ( !bigBake ) {
        const U = unitsOf(toBake), pr = pj?.run("bakeOne", U, { grain: U * 0.1, preplanned: pre(toBake) });
        pj?.stage("MOINENMAPS.Prog.st.bake", { n: toBake.length });
        let res;
        try { res = await runBake(inputOf(toBake), getMap, { onProgress: (p) => { if ( my === gen ) { status.progress = p; pr?.set(p * U); } } }); }   // (the panels follow on progress.mjs's own slow hook, never rebuilt per report)
        finally { pr?.end(); }
        if ( my !== gen ) return;
        take(toBake, res);
        // (a background rebake: taking the result and putting it on screen go in separate tasks, each well under a frame)
        if ( redoSet.size ) { await new Promise((r) => setTimeout(r, 0)); if ( my !== gen ) return; }
      } else {
        // several workers, the strokes nearest to the view first, each batch on screen as soon as it is baked. TWO WAVES (substrate.mjs):
        // 1. the plain looks (from their own data alone) of every stroke a stroke here reads, and of the strokes here that read nothing
        //    (that look is their final one); 2. the strokes that read others, over those plain looks. Nothing waits longer than that.
        // (a Rebake all: at most 4 lanes - each lane holds every plain look its jobs read, sent once)
        const lanes = redoSet.size ? Math.min(4, bakeLanes()) : bakeLanes();
        Trace.event("bake-lanes", { lanes, cores: navigator.hardwareConcurrency ?? 0 });
        const byIndex = new Map(want.map((w) => [w.index, w])), plainNeed = new Map();
        for ( const w of toBake ) {
          if ( !w.deps.length ) plainNeed.set(w.index, w);
          for ( const j of w.deps ) { const d = byIndex.get(j); if ( d && !plainFor(j) ) plainNeed.set(j, d); }
        }
        let timer = 0;
        const soon = () => { if ( !timer && !Reveal.holding("destruction") ) timer = setTimeout(() => { timer = 0; show(); }, 80); };
        Reveal.whenRevealed(() => soon());
        const waves = [[0, [...plainNeed.values()], true], [1, toBake.filter((w) => w.deps.length), false]];
        pj?.plan("bakeSub", Math.max(0, unitsOf(waves[1][1]) - pre(waves[1][1])), lanes);   // (the second wave planned now: the bar does not stand still when it starts)
        for ( const [wave, list, plain] of waves ) {
          const order = prioritise(list, objs);
          const size = Math.max(2, Math.ceil(order.length / (lanes * 4))), jobs = [], tw = performance.now();
          for ( let i = 0; i < order.length; i += size ) jobs.push(order.slice(i, i + size));
          // this wave's progress: each job's share by its work, as far as its worker has got
          const Uj = jobs.map(unitsOf), UW = Uj.reduce((a, b) => a + b, 0), jp = new Float64Array(jobs.length);
          // (the plain wave is never planned ahead - a Rebake planned its strokes over their substrates, the second wave)
          const par = Math.max(1, Math.min(jobs.length, lanes));
          const pr = pj?.run(plain ? "bakePlain" : "bakeSub", UW, { grain: UW / par * 0.15, preplanned: plain ? 0 : UW, par });
          let strokesDone = 0;
          const stageOf = () => pj?.stage(plain ? "MOINENMAPS.Prog.st.plain" : "MOINENMAPS.Prog.st.strokes", { done: strokesDone, total: list.length });
          stageOf();
          const jobProgress = (i, p) => { if ( my !== gen || !pr ) return; jp[i] = Math.max(jp[i], p); let u = 0; for ( let k = 0; k < jp.length; k++ ) u += jp[k] * Uj[k]; pr.set(u); };
          // results are taken on the page a slice at a time (~8 ms, then a pause): many lanes finishing together never make a long task
          const queue = [];
          let draining = null;
          const drain = () => draining ??= (async () => {
            while ( queue.length ) {
              const t0 = performance.now();
              while ( queue.length && performance.now() - t0 < 8 ) queue.shift()();
              if ( queue.length ) await new Promise((r) => setTimeout(r, 0));
            }
          })().finally(() => { draining = null; });
          // (a background Rebake: the plain looks its strokes read go to each lane ONCE, a look per message between frames (prime), and the
          // jobs only name them - copying them into every job held the page for up to 1.5 s per job)
          const tIn = performance.now();
          let inputs = jobs.map((jb) => ({ ...inputOf(jb, plain), split: META_FIELDS, pack: !globalThis.CONFIG?.moinenMaps?.noLookPack })), prime = null;
          slow("inputs", tIn, { jobs: jobs.length, plain });
          if ( redoSet.size && !plain ) {
            const sent = new Map();
            inputs = jobs.map((jb) => {
              const need = new Set(jb.map((w) => w.index)), underKeys = {};
              for ( const w of jb ) for ( const j of w.deps ) {
                if ( need.has(j) || objs[j].k || underKeys[j] ) continue;
                const pl = plainFor(j); if ( !pl ) continue;
                const k = `${S.objects[j].id}|${FS[j].own}`;
                underKeys[j] = k; if ( !sent.has(k) ) sent.set(k, pl);
              }
              return { ...inputOf(jb, plain), under: {}, underKeys, split: META_FIELDS, pack: !globalThis.CONFIG?.moinenMaps?.noLookPack };
            });
            prime = [...sent].map(([key, sprites]) => ({ key, sprites }));
            slow("inputs+prime", tIn, { looks: prime.length });
            Trace.event("rebake-prime", { looks: prime.length, mpx: Math.round(prime.reduce((a, p) => a + p.sprites.reduce((q, s) => q + s.w * s.h, 0), 0) / 1e5) / 10 });
          }
          await runBakePool(inputs, getMap, { n: lanes, prime, onProgress: jobProgress, onDone: (i, res) => {
            jobProgress(i, 1); strokesDone += jobs[i].length; stageOf();
            // (a stroke's sprites are made from their packed buffers one stroke a step - a whole job at once was 240 ms of one task)
            const made = new Map(res.parts ?? []);
            for ( const pair of res.packs ?? [] ) queue.push(() => { if ( my === gen ) made.set(pair[0], unpackLook(pair[1], true)); pair[1] = null; });      // (the packed buffers go as soon as their sprites are made)
            queue.push(() => {
              if ( my !== gen ) return;
              take(jobs[i], { ...res, parts: [...made], packs: null }, plain);
              const done = jobs[i].filter((w) => toBake.includes(w) && (!plain || !w.deps.length)).length;
              status.bakeDone += done; status.progress = status.bakeDone / status.bakeTotal;
              if ( redoSet.size && status.rebake ) status.rebake.live = status.bakeDone;   // (the Rebake all line counts within a pass)
              tell("status");
              if ( done ) { soon(); early(); }
            });
            drain();
          } });
          while ( queue.length || draining ) await (draining ?? drain());
          pr?.end();
          Trace.event("bake-wave", { wave, plain, n: order.length, jobs: jobs.length, ms: Math.round(performance.now() - tw) });
          if ( my !== gen ) break;
        }
        clearTimeout(timer);
        if ( my !== gen ) return;
      }
      src.baked = toBake.length;
      T.bake = performance.now() - t; status.ms = Math.round(T.bake);
    } catch ( err ) {
      if ( my !== gen ) return;
      console.error(`${MODULE_ID} | destruction bake`, err);
      // a failing bake is tried again on its own only after a growing pause (15 s doubling to 8 min), never back to back
      bakeFail = { key, n: (bakeFail?.key === key ? bakeFail.n : 0) + 1, at: Date.now() };
      Trace.event("bake-failed", { n: bakeFail.n, error: String(err?.message ?? err).slice(0, 160) });
      Object.assign(status, { baking: false, error: String(err?.message ?? err) }); tell("status");
      Progress.end("destruction", false);
      return;
    }
    // a setting changed while this baked (clicking through toggles): the bake for the final state follows, this one is not shown
    if ( (rev !== paramRev || S !== S0) && !force ) { strokes.unshift(...taken); Object.assign(status, { baking: false }); tell("status"); if ( !bakeTimer ) again ??= {}; return; }
  }

  // 3. on screen: everything we have (on a scene load, hidden until the reveal: every shard made, every texture uploaded)
  const pjShow = idle ? null : Progress.current("destruction"), prShow = pjShow?.run("show", 1);
  pjShow?.stage("MOINENMAPS.Prog.st.show");
  try {
    await show();
    if ( my !== gen ) return;
    if ( firstLoad && Reveal.holding("destruction") && display ) await (prepping ?? prepareReveal(my));
  } finally { prShow?.end(); }
  const complete = want.every((w) => recs.has(w.rk));
  // on screen in full - some strokes perhaps in a compatible older look that stands until its background re-bake
  const shownFull = complete || want.every((w) => recs.has(w.rk) || (deferred.has(w.objId) && (staleRecs.has(w.objId) || shownRecs.get(w.objId)?.stale)));
  if ( shownFull && !complete ) {
    shownKey = key;
    if ( game.user.isGM && mode === "background" ) scheduleIdleRebake(idle ? 250 : 4000);   // (the next few right after, while still idle)
    Trace.event("compat-shown", { from: status.compat?.from, left: deferred.size, mode });
  }
  if ( complete ) { shownKey = key; waitingSince.clear(); Trace.markOnce("damage:all", { groups: display?.groups.size ?? 0, uploads: display?.stats?.uploads ?? 0, ...src }); }
  // strokes pinned to an older look than the current code would draw for their kind (Damage panel: "Rebake all")
  status.olderLook = olderLooks(want);
  // the composite's shells that need their pixels anyway (flooded holes, a dark scene); the GM keeps the composite up to date
  // (after the scene's reveal: filled during the load, their building held the reveal back ~0.5 s)
  if ( src.composite ) Reveal.whenRevealed(() => setTimeout(() => { if ( my === gen ) shellNeeds(); }, 50));
  // (and, a little later, the pixels of what is in and around the view, so that an entry there rarely has to wait for them)
  Reveal.whenRevealed(() => setTimeout(() => { if ( my === gen ) prefetchNear(); }, 2500));
  // (the GM files the areas' rims beside the composite - rim-store.mjs - once they are all made)
  Reveal.whenRevealed(() => setTimeout(() => { if ( my === gen ) scheduleRims(1000); }, 6000));
  if ( complete && game.user.isGM ) scheduleComposite();
  // records no stroke uses any more (an older look, an undone stroke) are let go
  const live = new Set([...want.map((w) => w.rk), ...[...shownRecs.values()].map((r) => r.rk)]);
  for ( const k of recs.keys() ) if ( !live.has(k) ) recs.delete(k);
  { const keep = new Set(want.map((w) => `${base}|${w.objId}|${w.own}`)); for ( const k of plainRecs.keys() ) if ( !keep.has(k) ) plainRecs.delete(k); }
  T.total = performance.now() - T.t0;
  const source = Object.entries(src).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(", ") || "memory";
  Object.assign(status, { baking: false, waiting: !complete, loading: 0, progress: 1, source, hash: "", error: "", perf: Object.fromEntries(Object.entries(T).filter(([k]) => k !== "t0").map(([k, v]) => [k, Math.round(v * 10) / 10])) });
  tell("status");
  // (during a Rebake all the manifest is written once, at its end)
  if ( game.user.isGM && complete && !status.rebake ) schedulePersist(src.baked + src.legacy);
  maybeBlast(firstLoad);
  if ( !firstLoad && (src.chunk || src.baked || src.legacy) ) scheduleSettleRedraw();
}

/**
 * A scene load, before its reveal (the damage is on screen but hidden): every shard sprite made (the display otherwise makes a few
 * hundred per frame, so a big area's pieces would appear over several frames), every area's texture uploaded a slice at a time, and
 * the flooded holes' water in; then this layer is ready. Time slices of ~8 ms, so the page never stalls.
 */
async function prepareReveal(my) {
  const T = performance.now(), slice = () => new Promise((r) => setTimeout(r, 0));
  let t = performance.now();
  // only what is in view (an area off screen is not drawn: its shards are made and its texture uploaded later, unseen)
  const vw = display.view?.(), inView = (g) => { const r = g.info?.rect; return !vw || !r || !(r.x0 > vw.x1 || r.y0 > vw.y1 || r.x1 < vw.x0 || r.y1 < vw.y0); };
  const visible = display.order.filter(inView);
  Trace.markOnce("damage:visible", { groups: visible.length, of: display.order.length });
  for ( const g of visible ) {
    while ( g.made < g.pieces.length ) {
      if ( !display.materialize(g, 800) ) break;      // (nothing made: stale data - do not spin)
      if ( performance.now() - t > 8 ) { await slice(); if ( my !== gen || !display ) return; t = performance.now(); }
    }
  }
  Trace.markOnce("damage:made", { ms: Math.round(performance.now() - T) });
  await Reveal.upload(visible.flatMap((g) => display.texturesOf(g)));
  Trace.markOnce("damage:uploaded", { ms: Math.round(performance.now() - T) });
  // the flooded holes fill with their own water loop a moment after their area is in: wait for it while the reveal waits
  const until = performance.now() + 1500;
  while ( my === gen && Reveal.holding("destruction") && performance.now() < until ) {
    // (its holes are listed a moment after the areas are in: none listed yet while there are flood strokes is not "done")
    // (holes shown from the settled composite get their water a moment later, after their pixels: not waited for here)
    const holes = destructionApi.flood?.status?.()?.holes, floods = S?.objects?.some((o) => !o.k && Model.TYPES[o.t] === "flood") && !display.order.some((g) => g.shell && g.info.type === "flood");
    if ( !floods || !destructionApi.flood ) break;
    if ( holes?.length && holes.every((h) => h.state === "ready" || h.state === "none") ) break;
    await new Promise((r) => setTimeout(r, 30));
  }
  if ( my !== gen ) return;
  Trace.markOnce("damage:prepared", { ms: Math.round(performance.now() - T) });
  Reveal.ready("destruction");
}

/** Is a stroke (its box, with room for its debris) in the current view? */
function inView(o) {
  const r = Model.sceneRect(), mpx = S.ap * Model.K, st = canvas.stage, sc = st?.scale?.x || 1;
  if ( !st || !o ) return true;
  const hw = (canvas.app?.screen?.width ?? 1920) / 2 / sc, hh = (canvas.app?.screen?.height ?? 1080) / 2 / sc, m = 64 * S.ap;
  const x0 = r.x + o.x0 * mpx - m, y0 = r.y + o.y0 * mpx - m, x1 = r.x + (o.x0 + o.w) * mpx + m, y1 = r.y + (o.y0 + o.h) * mpx + m;
  return !(x0 > st.pivot.x + hw || x1 < st.pivot.x - hw || y0 > st.pivot.y + hh || y1 < st.pivot.y - hh);
}

/** Chunks to download, nearest first: the newest strokes (their entry is about to play), then by distance to the view. */
function prioritise(list, objs) {
  const r = Model.sceneRect(), mpx = S.ap * Model.K, c = canvas.stage?.pivot ?? { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const newest = objs.length - 3;
  for ( const w of list ) {
    const o = objs[w.index];
    const d = Math.hypot(r.x + (o.x0 + o.w / 2) * mpx - c.x, r.y + (o.y0 + o.h / 2) * mpx - c.y);
    w.prio = (w.index >= newest ? 0 : 1e7) + d;
  }
  return list.sort((a, b) => a.prio - b.prio);
}

/**
 * The display gets one sheet assembled from the strokes' records, in stroke order. A stroke whose record is not here yet keeps the
 * look it had on screen (a setting changed: the new look replaces it when it lands) or is left out for now (a new stroke).
 */
let showParts = null, tShow0 = 0;
function showRecs(want, objs, taken, mask, first, soft = false, allow = null) {
  tShow0 = performance.now();
  const list = [], next = new Map(), shells = [];
  depOnly.clear();
  const heldIds = [];
  for ( const w of want ) {
    // CINEMATIC: a staged stroke is baked and fetched like any other but not put on screen until its show (cinematic.mjs)
    const ob = S.objects[w.index];
    if ( ob?.ps ) presetSeen.add(ob.id);
    if ( ob?.ps && ob.path?.length > 1 && ob.discs?.length > 1 && ob.discs.every((c) => c[2] <= 0.22 * (canvas.grid?.size ?? 100)) ) gunSeen.add(ob.id);
    if ( Cine.holds(ob) ) { heldIds.push(w.objId); continue; }
    // TIMED (a preset's stroke): off the screen until LEAD before its start; then shown again (armTimed) and entered (playEntries)
    if ( holdsTimed(ob) ) { heldIds.push(w.objId); armTimed(ob); continue; }
    // (allow: the strokes that may take their new record - or their older look - in this step; the others keep what they show)
    const fresh = recs.get(w.rk);
    const r = (!allow || allow.has(w.objId) ? fresh ?? staleRecs.get(w.objId) : null) ?? shownRecs.get(w.objId);
    if ( fresh && r === fresh ) staleRecs.delete(w.objId);
    if ( !r ) continue;
    // (a record without its pixels whose areas are not on screen - its chunk could not be had again - is left out: never a blank sheet)
    if ( r.sprites.lean && !onScreen(r) ) continue;
    // a new look only because the strokes under it changed (its own inputs did not): swapped in one frame, no entry, no fade
    const prev = shownRecs.get(w.objId);
    if ( prev && prev !== r && prev.own && prev.own === w.own && !prev.stale ) depOnly.add(w.objId);
    list.push({ index: w.index, sprites: r.sprites, id: r.id ?? null, shell: !!r.shell });
    if ( r.shell ) for ( const a of r.shell ) shells.push({ ...a, index: w.index, obj: w.objId });
    next.set(w.objId, r);
  }
  shownRecs = next;
  lastShow = { want, objs, mask, ids: want.map((w) => w.objId).join(), held: heldIds.join() };
  display ??= new DestructionDisplay();
  if ( compositeShown && display.composite !== compositeShown ) { display.composite = compositeShown; display.needPixels = requestPixels; }
  display.afterFlatten ??= afterFlatten;
  display.carry ??= carryHooks;
  if ( !display.rimWrapped && display.rimSlice ) {                                  // (CINEMATIC: by day a rim shows nothing - cause-fx tickLights: from a darkness of 0.5 - so while a show is on screen the ~10 ms an area wait for its end instead of landing in the frame after each stroke goes on screen)
    display.rimWrapped = true;
    const rimSlice = display.rimSlice.bind(display);
    display.rimSlice = (budget, vw) => { if ( (canvas.environment?.darknessLevel ?? 0) < 0.45 && Cine.onScreen() ) return; rimSlice(budget, vw); };
  }
  display.entersNow ??= (id) => !!id && cinePlays.has(id);       // (CINEMATIC: a staged stroke's areas built to enter at once, not flattened first)
  display.onGone ??= () => tell("gone");
  display.gunPocks ??= (id) => gunSeen.has(id);         // (cause-fx tickLights: a gun's small pocks get a faint rim, not white-speckled lips)
  display.dropsOut ??= (id) => presetSeen.has(id);      // (a preset's stroke that goes - an undone firing - dissolves out pixel by pixel)        // (an area finished fading out: the flooded holes that were kept for its water are let go)
  display.pixelSource ??= pixelSource;
  display.setIdle(S.params.idle, S.params.fxWho); display.setLook(lookOf(S.params));
  // the areas already on screen need no pixels (the display keeps them by hash; a shell's pixels replace it)
  const tA = performance.now();
  const sheet = Chunks.assembleSheet(list, META_FIELDS, (h) => display.groups.has(h) && !display.groups.get(h).shell);
  const tS = performance.now();
  const { added, removed } = display.sync(sheet.data, sheet.w, sheet.h, sheet.meta, S.ap, origin(), objs, shells);
  const tE = performance.now();
  showParts = { pre: Math.round((tA - tShow0) * 10) / 10, asm: Math.round((tS - tA) * 10) / 10, sync: Math.round((tE - tS) * 10) / 10, sheetMpx: Math.round(sheet.w * sheet.h / 1e5) / 10 };
  // MEMORY: the display holds its own copy of every area's pixels now; a record that can be had again from its chunk lets go of its
  // own copy (a big scene's records were ~230 MB of RGBA kept twice). They come back (hydrate) when an area of theirs must be built
  // again, or the stroke is baked over.
  for ( const r of next.values() ) if ( !r.shell && !r.sprites.lean && r.id && r.dir && onScreen(r) ) dry(r);
  playEntries(added, removed, taken, mask, first);
  if ( soft ) { const t = performance.now(); for ( const g of added ) if ( !g.anim && !g.fade && !g.reused ) { g.fade = { start: t, dur: 300 }; display.applyFade(g, t); } }
  lastRecs = list;
  Reveal.attach("destruction", display.objs, display.fx, display.causeLights?.layer);   // (only while this layer is held back)
  if ( display.groups.size ) Trace.markOnce("damage:first", { groups: display.groups.size });
  status.areas = display.order.map((g) => ({ type: g.info.type, mat: Model.MATERIALS[g.info.mat + 1] ?? "earth", hash: g.info.hash, cause: g.info.cause ?? 0, obj: g.objId ?? null }));
}

/**
 * Which new areas enter, and how. A new area under the GM's stroke enters from the stroke's start (gashes along it); an area that
 * replaced an older one (a stroke grew it) only reveals the changed part and fades the rest over. On load, or for a player, the
 * entries come from the scene flag (server time): recent ones play, older ones are shown settled. Areas this client has shown before
 * never enter again.
 */
/** Was a record baked over a substrate (a part's cover row carries field 7 = 1, core.mjs)? Else it is the stroke's plain look too. */
const overSubstrate = (sprites) => sprites.some((s) => s.m[0] === 2 && s.m[7] === 1);
/**
 * Stroke j's plain look, when this client has it: kept from a plain bake, or its final record when that was not over a substrate.
 * `current` (a Rebake): only a look the current code baked - a record read back from a chunk of an older version is not one (the stroke
 * is baked plain again, in the first wave), so the same strokes always give the same chunks whichever batch a stroke falls in.
 * A stroke that reads others never lends its FINAL record (Policy.finalIsPlain): over a substrate it may be empty (cut off wholly inside
 * higher damage - no cover row to carry the over-a-substrate flag) or partly cut off, and that is not its plain look.
 */
function plainOf(j, base, FS, current = false) {
  const o = S?.objects?.[j]; if ( !o || o.k ) return null;
  const p = plainRecs.get(`${base}|${o.id}|${FS[j].own}`); if ( p ) return p.lean ? null : p;
  const r = recs.get(`${base}|${o.id}|${FS[j].sig}`);
  return r && Policy.finalIsPlain(FS[j].deps.length) && !r.shell && !r.sprites.lean && !overSubstrate(r.sprites) && Policy.plainCurrent(r.ver, current, CORE_VERSION) ? r.sprites : null;
}

/* ---------------------------------------------------------------- records without their pixels (memory) */

/** The base rows' area hashes of a record. */
const hashesOf = (r) => r.sprites.filter((s) => s.m[0] === 0).map((s) => ((s.m[12] & 0xffff) | ((s.m[13] & 0xffff) << 16)) >>> 0);
/** Is every area of a record on screen with its pixels (the display keeps them; a shell has none)? */
const onScreen = (r) => !!display && hashesOf(r).every((h) => { const g = display.groups.get(h); return !!g && !g.shell; });
/**
 * Let go of a record's pixels (its rows stay): `sprites.lean`. The decoded chunk in the stream's memory goes too (it is the same
 * object): what is kept is the chunk's compressed bytes (IndexedDB), decoded again when needed.
 */
function dry(r) {
  for ( const s of r.sprites ) s.img = null;
  r.sprites.lean = true;
  Net.forget(r.id);
}
/** Records that must have their pixels for the next sheet (an area of theirs is not on screen). */
function needPixels(want) {
  const out = new Set();
  for ( const w of want ) for ( const r of [recs.get(w.rk), staleRecs.get(w.objId), shownRecs.get(w.objId)] ) if ( r?.sprites.lean && !onScreen(r) ) out.add(r);
  return [...out];
}
/** A record's pixels back from its chunk (memory, IndexedDB, the server), in place. A chunk that cannot be had drops the record. */
async function hydrate(r) {
  if ( !r.sprites.lean && !r.shell ) return true;
  r.hydrating ??= (async () => {
    const got = r.id && r.dir ? await Net.getChunk(r.dir, r.id).catch(() => null) : null;
    // a shell (composite.mjs) takes the chunk's sprites as they are
    if ( r.shell && got?.F === META_FIELDS && got.sprites?.every((s) => s.img) ) { r.sprites = got.sprites; r.shell = null; return true; }
    const ok = !r.shell && got?.sprites?.length === r.sprites.length && got.sprites.every((s, k) => s.img && s.w === r.sprites[k].w && s.h === r.sprites[k].h);
    if ( ok ) { r.sprites.forEach((s, k) => { s.img = got.sprites[k].img; }); r.sprites.lean = false; }
    else {
      console.warn(`${MODULE_ID} | destruction: chunk ${r.id} could not be read again`);
      if ( recs.get(r.rk) === r ) recs.delete(r.rk);
      if ( staleRecs.get(r.objId) === r ) staleRecs.delete(r.objId);
    }
    if ( !ok ) Trace.event("hydrate-failed", { id: r.id });
    return ok;
  })().finally(() => { r.hydrating = null; });
  return r.hydrating;
}

/* ---------------------------------------------------------------- the settled composite (composite.mjs) */

/**
 * Scene load: the composite's strokes as shells. Only when the composite is of this bake (`base`), every stroke it holds is here with
 * the same signature, and the scene's other strokes are all newer (on top: drawn over its bands). -> the number of strokes, or 0.
 */
async function compositeLoad(scene, base, want, M) {
  if ( !Composite.enabled() || !cacheEnabled() ) return 0;
  const CM = Composite.manifestOf(scene);
  if ( !CM || !Store.sameBase(CM.base, base, Store.legacyBaseKey(scene, S, backgroundInfo()?.path ?? "")) ) return 0;
  // the composite IS the damage on this load: the scene's one reveal waits for it (a few files, read ahead since canvasInit)
  Reveal.progressive("destruction", 4000);
  const byId = new Map(want.map((w) => [w.objId, w]));
  let covered = [];
  // (U232: judged from the small index alone, before its tiles are fetched: a stale composite costs one tiny request, and the strokes'
  // own chunks are asked for at once instead of after ~1 MB of tiles that are thrown away)
  const stale = (ix) => {
    covered = [];
    for ( const [id, s] of Object.entries(ix.strokes ?? {}) ) {
      const w = byId.get(id);
      // (the same inputs AND the same chunk: a stroke re-baked by newer code under the same signature has other areas - version pinning)
      const e = M ? Store.entryOf(M, id) : null;
      if ( !w || w.sig !== s.sig || (s.cid && s.cid !== e?.id) ) { Trace.event("composite-stale", { stroke: id, why: !w ? "gone" : w.sig !== s.sig ? "signature" : "chunk" }); return true; }
      covered.push(w);
    }
    const last = Math.max(-1, ...covered.map((w) => w.index));
    if ( want.some((w) => w.index < last && !ix.strokes[w.objId]) ) { Trace.event("composite-stale", { why: "an older stroke is not in it" }); return true; }
    return false;
  };
  const c = await Composite.load(CM, stale);
  if ( !c ) return 0;
  const ix = c.index;
  compositeShown?.destroy(); compositeShown = c;
  for ( const w of covered ) {
    if ( recs.has(w.rk) ) continue;
    const e = M ? Store.entryOf(M, w.objId) : null;
    const areas = (ix.strokes[w.objId].hashes ?? []).map((h) => ix.areas[h]).filter(Boolean);
    recs.set(w.rk, { rk: w.rk, objId: w.objId, own: w.own, id: e?.sig === w.sig ? e.id : null, ver: e?.sig === w.sig ? e.ver : CORE_VERSION, dir: M?.dir ?? null, sprites: [], shell: areas });
  }
  Trace.event("composite", { strokes: covered.length, of: want.length, mpx: Math.round(c.px / 1e5) / 10 });
  return covered.length;
}

/** Profiling (tests): a step that held the page more than 20 ms goes into net.trace().events as slow. */
const slow = (name, t0, data = null) => { const ms = performance.now() - t0; if ( ms > 20 ) Trace.event("slow", { name, ms: Math.round(ms), ...(data ?? {}) }); };

/** The records shown or kept as shells. */
const shellRecs = () => [...new Set([...recs.values(), ...shownRecs.values(), ...staleRecs.values()])].filter((r) => r.shell);

/** Records' pixels back from their chunks, then on screen (the shells replaced by their areas in place). */
async function fill(list, why) {
  if ( !list.length ) return true;
  const my = gen, t = performance.now();
  // the chunks all come at once (one IndexedDB read, the pool decodes), but they go on screen a few strokes per frame: a shell
  // replaced by its areas builds them (~15 ms a stroke), and 98 at once held the page 1.5 s. A shell not yet filled keeps showing
  // the composite's bands meanwhile, so nothing changes on screen but the order.
  for ( const r of list ) if ( r.id && r.dir ) Net.getChunk(r.dir, r.id).catch(() => null);
  const oks = [];
  let step = FILL_STEP;
  for ( let i = 0; i < list.length; i += step ) {
    const part = list.slice(i, i + step);
    oks.push(...await Promise.all(part.map(hydrate)));
    if ( my !== gen ) return false;
    const t1 = performance.now();
    await reshow?.();
    if ( my !== gen ) return false;
    // (the next step as big as fits ~24 ms, from what this one cost)
    const per = (performance.now() - t1) / Math.max(1, part.length);
    step = Math.max(1, Math.min(8, Math.floor(24 / Math.max(1, per))));
    if ( i + part.length < list.length ) await new Promise((r) => setTimeout(r, 16));
    if ( my !== gen ) return false;
  }
  Trace.event("shells-filled", { why, n: list.length, failed: oks.filter((v) => !v).length, ms: Math.round(performance.now() - t) });
  if ( oks.some((v) => !v) ) { shownKey = ""; rebake({ awaitPublish: false }); }   // (a chunk that could not be had: fetched or baked again)
  return oks.every(Boolean);
}
/* ---------------------------------------------------------------- atlases let go after flatten (display.freeAtlas) */

/**
 * MEMORY: a flattened area of a stroke whose chunk can be had again lets go of its atlas' CPU copy, right after the sync that built
 * it (its map patch reads it first). Not a flooded hole (its water reads its atlas). `CONFIG.moinenMaps.keepAtlas = true`: kept.
 */
const atlasQueue = new Set();
let atlasTimer = 0;
function afterFlatten(g) {
  if ( g.info?.type === "flood" || globalThis.CONFIG?.moinenMaps?.keepAtlas ) return;
  atlasQueue.add(g);
  atlasTimer ||= setTimeout(() => {
    atlasTimer = 0;
    for ( const q of atlasQueue ) { const r = shownRecs.get(q.objId); if ( !q.dead && r?.id && r.dir ) { display?.prepCollapse?.(q); display?.freeAtlas(q); } }   // (a cave-in's pit grid and plate tones first, while its pixels are there: display.prepCollapse)
    atlasQueue.clear();
  }, 0);
}
/** A record's sprites of one area (by its base row's hash) as display.build laid them out: base, shards in order, cover, light. */
function areaSprites(r, hash) {
  const out = { base: null, pieces: [], cover: null, light: null };
  let on = false;
  for ( const s of r.sprites ) {
    if ( s.m[0] === 0 ) { on = (((s.m[12] & 0xffff) | ((s.m[13] & 0xffff) << 16)) >>> 0) === hash; if ( on ) out.base = s; continue; }
    if ( !on ) continue;
    if ( s.m[0] === 2 ) out.cover = s; else if ( s.m[0] === 3 ) out.light = s; else out.pieces.push(s);
  }
  return out.base ? [out.base, ...out.pieces, ...(out.cover ? [out.cover] : []), ...(out.light ? [out.light] : [])] : [];
}
/** Before every area enters again (Detonate, replay): the shells their pixels, the areas their atlases. */
async function pixelsForEntries() {
  if ( !display ) return;
  if ( display.shellCount ) await hydrateShells("entries");
  const free = [...display.groups.values()].filter((g) => g.atlasFree);
  const recsOf = new Map(free.map((g) => [g, shownRecs.get(g.objId)]));
  await Promise.all([...new Set(recsOf.values())].filter(Boolean).map(hydrate));
  let n = 0;
  for ( const g of free ) { const r = recsOf.get(g); if ( r && !r.sprites.lean && display?.restoreAtlas(g, areaSprites(r, g.hash)) ) n++; }
  Trace.event("atlases-restored", { n, of: free.length });
}

/**
 * The display's entries ask for the pixels of areas that have none (display.waitPixels): the shells among them are refilled (fill,
 * in steps: each replaced in place as its step lands), the freed atlases' records hydrated -> Map(group -> its sprites).
 */
async function pixelSource(groups, deliver = null) {
  const out = new Map(), recOf = (g) => shownRecs.get(g.objId), put = (g, px) => { out.set(g, px); deliver?.(g, px); };   // (deliver: each area as soon as it is there)
  const sg = groups.filter((g) => g.shell);
  if ( sg.length ) fillFast(sg, "entries");
  // PERF: a freed atlas comes back as a FINISHED buffer packed in the codec worker (Net.atlasesOf: one IndexedDB read for all, the
  // chunks decoded by the whole pool, nothing kept on the page but the atlas itself - the record's sprites are not filled in, so no
  // second copy of the pixels stays behind); the order of `groups` (on-screen, nearest first) is the order of the jobs. A chunk that
  // is not in IndexedDB, or whose areas do not match, takes the old way (hydrate the record, copy the sprites in display.restoreAtlas).
  // a shell whose record has its pixels since (a fill that landed while no pass showed it): shown again from its records, once per round
  // (the cache's asks do this in requestPixels; a hole asking through display.pixelAsks needs it too, or it waits for a swap nobody makes)
  const orphans = groups.filter((g) => g.shell && recOf(g) && !recOf(g).shell && performance.now() - lastOrphans >= 500);
  if ( orphans.length ) {
    lastOrphans = performance.now();
    Trace.event("shells-orphan", { n: orphans.length, from: "ask" });
    Promise.all([...new Set(orphans.map(recOf))].filter((r) => r.sprites.lean).map(hydrate)).then(() => reshow?.());
  }
  const free = groups.filter((g) => g.atlasFree), byRec = new Map(), slow = [];
  free.forEach((g, i) => {
    const r = recOf(g);
    if ( r?.id && r.dir && g.atlas ) { if ( !byRec.has(r) ) byRec.set(r, []); byRec.get(r).push({ g, i }); } else slow.push(g);
  });
  await Net.preread([...byRec.keys()].map((r) => r.id));
  await Promise.all([...byRec].map(async ([r, items]) => {
    const pack = items.map(({ g }) => ({ hash: g.hash, W: g.atlas.W, H: g.atlas.H, pos: g.atlas.pos, sizes: g.atlas.sizes }));
    const got = await Net.atlasesOf(r.dir, r.id, pack, { prio: items[0].i }).catch(() => null);
    items.forEach(({ g }, k) => { if ( got?.[k]?.data ) put(g, got[k].data); else slow.push(g); });
  }));
  await Promise.all(slow.map(async (g) => { const r = recOf(g); if ( r && (await hydrate(r)) && !r.sprites.lean ) put(g, areaSprites(r, g.hash)); }));
  return out;
}

/**
 * After a load, in the background: the areas in view (and half a view round it) that have no pixels get them ahead of an entry
 * (display.waitPixels waits 150 ms at most): their shells filled (fill: a few per step), the chunks of their freed atlases read into the
 * stream's memory. `CONFIG.moinenMaps.noPrefetch = true`: none.
 */
function prefetchNear() {
  Net.setWide(true);      // (from here on a stroke's chunk comes with its large bundle: few requests for the rest of the scene)
  if ( !display || !canvas.ready || globalThis.CONFIG?.moinenMaps?.noPrefetch ) return;
  const vw = display.view(), mx = (vw.x1 - vw.x0) * 0.5, my = (vw.y1 - vw.y0) * 0.5;
  const near = (r) => !(r.x0 > vw.x1 + mx || r.y0 > vw.y1 + my || r.x1 < vw.x0 - mx || r.y1 < vw.y0 - my);
  const groups = [...display.groups.values()].filter((g) => (g.shell || g.atlasFree) && g.info?.rect && near(g.info.rect));
  const sg = groups.filter((g) => g.shell), shells = [...new Set(sg.map((g) => shownRecs.get(g.objId)).filter((r) => r?.shell))];
  Trace.event("prefetch", { shells: shells.length, atlases: groups.filter((g) => g.atlasFree).length });
  // a dark scene lit from the composite's rims (rim-store.mjs) needs no stroke's pixels ahead: what IndexedDB holds is built, nothing is downloaded
  // for it (a cold player fetched ~27 MB of bundles here); a Detonate asks for what it needs
  if ( sg.length ) fillFast(sg, "prefetch", { noDownload: (canvas.environment?.darknessLevel ?? 0) > 0.05 && !!display.rimStore });
  // (the chunks' compressed bytes only - read out of IndexedDB in one go; the decode and the packing are done when an entry asks, in the
  // pool: decoded here they sat in the stream's memory, up to its cap, as a second copy of the atlases)
  Net.preread(groups.filter((g) => g.atlasFree).map((g) => shownRecs.get(g.objId)).filter((r) => r?.id && r.dir).map((r) => r.id)).catch(() => null);
}

/**
 * PERF (Detonate, prefetch): shells' areas built in the codec worker (chunks.mjs packShellAreas, via Net.shellsOf) instead of page-side
 * (hydrate: the whole chunk decoded and moved over, a sheet assembled, every area built in a sync - ~25 ms a stroke): the page gets each
 * area's atlas and layout finished, and its dark rim with it, and only makes the sprites (display.swapShell, a few per frame). The
 * shell's record stays a shell record (its sprites are not on the page). A record with a flooded hole, or whose chunk is not in IndexedDB,
 * takes the page-side way (fill). `CONFIG.moinenMaps.noShellJob = true`: always that.
 */
async function fillFast(groups, why, { noDownload = false } = {}) {
  const my = gen, byRec = new Map(), old = new Set();
  for ( const g of groups ) {
    if ( !g.shell || g.swapAsked || g.dead ) continue;
    const r = shownRecs.get(g.objId);
    if ( !r?.shell ) continue;
    if ( globalThis.CONFIG?.moinenMaps?.noShellJob || !r.id || !r.dir || r.shell.some((a) => a.type === "flood") ) { old.add(r); continue; }
    if ( !byRec.has(r) ) byRec.set(r, []);
    byRec.get(r).push(g);
  }
  if ( old.size && !noDownload ) fill([...old], why);
  if ( !byRec.size ) return;
  // (the rims - ~10 ms an area, the bulk of the job - are made in the same pass only in a dark scene, where they show; by day they are read
  // later, off the page, once the areas are in (lateRims): an entry waits for the area, not for a light nobody sees)
  const t = performance.now(), left = new Set(), sq = !!globalThis.CONFIG?.moinenMaps?.squareAtlas, dark = (canvas.environment?.darknessLevel ?? 0) > 0.05;
  await Net.preread([...byRec.keys()].map((r) => r.id));
  await Promise.all([...byRec].map(async ([r, gs]) => {
    for ( const g of gs ) g.swapAsked = true;
    const got = await Net.shellsOf(r.dir, r.id, gs.map((g) => ({ hash: g.hash, index: g.objIndex })),
      dark ? gs.filter((g) => !g.rim && !g.rimDone).map((g) => ({ hash: g.hash, cause: g.info.cause | 0, type: g.info.type })) : null, sq).catch(() => null);
    const by = new Map((got?.shells ?? []).map((s) => [s.hash, s])), rims = new Map((got?.rims ?? []).map((x) => [x.hash, x.rim]));
    for ( const g of gs ) {
      const x = by.get(g.hash);
      if ( my === gen && display && x?.data && g.shell && !g.dead ) {
        x.rim = dark ? (rims.has(g.hash) ? (rims.get(g.hash) ?? false) : null) : (g.rim ? null : false);
        x.late = !dark && !g.rim && !g.rimDone;
        if ( x.late ) lateRims(r, g.hash);
        display.queueSwap(g, x);
      }
      else { g.swapAsked = false; if ( my === gen && !g.dead ) left.add(r); }
    }
  }));
  Trace.event("shells-built", { why, strokes: byRec.size, left: left.size, ms: Math.round(performance.now() - t) });
  if ( left.size && my === gen && !noDownload ) fill([...left], why);      // (noDownload: only what IndexedDB holds is built, nothing is fetched)
}

/** Areas built in the worker by day, whose rims are still to be read (record -> hashes). */
const lateQ = new Map();
let lateTimer = 0;
function lateRims(r, hash) {
  if ( !lateQ.has(r) ) lateQ.set(r, new Set());
  lateQ.get(r).add(hash);
  lateTimer ||= setTimeout(drainLate, 1500);
}
/** The rims of areas built in the worker (lateRims): a stroke at a time, off the page, once the swaps are in; set on whatever group the hash is now. */
async function drainLate() {
  clearTimeout(lateTimer); lateTimer = 0;
  const my = gen;
  while ( lateQ.size && my === gen && display ) {
    if ( display.swapQ?.length || display.pending?.size ) { await new Promise((res) => setTimeout(res, 300)); continue; }
    const [r, hs] = lateQ.entries().next().value; lateQ.delete(r);
    const todo = [...hs].map((h) => display.groups.get(h)).filter((g) => g && !g.shell && !g.rim && !g.dead);
    if ( !todo.length || !r.id || !r.dir ) continue;
    const got = await Net.rimsOf(r.dir, r.id, todo.map((g) => ({ hash: g.hash, cause: g.info.cause | 0, type: g.info.type }))).catch(() => null);
    if ( my !== gen || !display ) return;
    for ( const x of got ?? [] ) { const g = display.groups.get(x.hash); if ( g && !g.shell && !g.rim && x.rim ) { Cause.setRim(display, g, x.rim); display.stats.rimJobs = (display.stats.rimJobs ?? 0) + 1; } }
    for ( const g of todo ) g.rimLate = false;
    await new Promise((res) => setTimeout(res, 20));
  }
  if ( !lateQ.size ) scheduleRims(2500);
}

/** Every shell gets its pixels (a change that is not a new stroke on top, Detonate, a dark scene). */
const hydrateShells = (why) => fill(shellRecs(), why);

/**
 * The cache asks for the pixels of shells it must draw itself (a band the composite does not have, drawing without the cache). Every ask
 * is kept until it is served: an ask made while a fill runs (the cache re-draws as each step lands and asks for the rest) is served by the
 * next round - before, it was dropped, and the cache waited for ever with a stale band (no composite publish, "cache-not-settled").
 */
let pixelAsk = null, lastOrphans = 0;
const ASK_DELAY = 700;
const asked = new Set();
function requestPixels(groups) {
  for ( const g of groups ) asked.add(g.hash);
  pixelAsk ??= (async () => {
    // (served a moment later, and only while the cache still waits: a stroke fading out for 260 ms - an undo - splits the bands for a
    // few frames and asked for every shell under it; once it is gone the composite's bands match again and nothing is needed)
    await new Promise((r) => setTimeout(r, ASK_DELAY));
    while ( asked.size ) {
      if ( !display?.cache?.waiting ) { asked.clear(); break; }
      const want = new Set(asked); asked.clear();
      const list = shellRecs().filter((r) => !r.hydrating && r.shell.some((a) => want.has(a.h)));
      if ( list.length ) {
        // (the cache's asks are served the fast way too: the areas are built in the worker; what could not be goes the page-side way)
        await fillFast([...want].map((h) => display?.groups.get(h)).filter((g) => g?.shell), "cache");
        continue;
      }
      // a shell whose stroke's record is no shell any more (filled, perhaps let go of its pixels since): that record gets its pixels and
      // the scene is shown again from its records - once per set of such shells (a set that stays is not tried in a loop)
      // (at most every 500 ms: while a pass is on its way the records are not all there yet; the cache asks again as it re-draws)
      const orphans = [...want].filter((h) => display?.groups.get(h)?.shell);
      if ( !orphans.length || performance.now() - lastOrphans < 500 ) break;
      lastOrphans = performance.now();
      const objs = new Set(orphans.map((h) => display.groups.get(h).objId));
      Trace.event("shells-orphan", { n: orphans.length });
      await Promise.all([...shownRecs.values()].filter((r) => objs.has(r.objId) && r.sprites.lean).map(hydrate));
      await reshow?.();
    }
  })().finally(() => { pixelAsk = null; });
}

/**
 * After a load from the composite: the shells that need their pixels anyway get them, in the background - a flooded hole (its water
 * reads its cover and base), a glowing cause light in a dark scene, every shell in a dark scene (the rim light).
 */
function shellNeeds() {
  const list = shellRecs(); if ( !list.length ) return;
  const dark = canvas.environment?.darknessLevel ?? 0;
  // a dark scene: the rims the composite's scene keeps (rim-store.mjs) go on the shells first - no chunk is fetched or decoded for them
  if ( dark > 0.05 && display && RimStore.enabled() && RimStore.manifestOf(canvas.scene) ) {
    if ( !display.rimP ) {
      const d0 = display;
      d0.rimP = RimStore.load(canvas.scene).then((st) => { d0.rimStore = st; }, () => null).then(() => { d0.rimLoaded = true; if ( display === d0 ) shellNeeds(); });
      return;
    }
    if ( !display.rimLoaded ) return;         // (asked: shellNeeds runs again when it is in)
    takeStoreRims();
  }
  // a dark scene's rim light needs an area's pixels: only the shells in view (and a margin) get them, the others as the view reaches
  // them (canvasPan below)
  const vw = dark >= 0.45 ? display?.view?.() : null, m = 160;
  const inView = (a) => !!vw && !(a.rect[0] > vw.x1 + m || a.rect[1] > vw.y1 + m || a.rect[2] < vw.x0 - m || a.rect[3] < vw.y0 - m);
  // PERF: a shell in view only for its dark rim is not filled (chunk decoded on the page, area built, atlas kept until the rim was read: ~1.7 MB
  // and ~25 ms a stroke, and every stroke in view at once): the rim is read from its chunk in the codec worker (rim-job.mjs) and set on the
  // shell (shellRims). A stroke with a flooded hole or a light, or one whose chunk is not in IndexedDB, is filled as before.
  // (an area whose rim is there - from the store, or known to have none - is not asked about again)
  const settledRim = (a) => { const g = display?.groups.get(a.h); return !!g && (!g.shell || !!g.rim || !!g.rimDone); };
  // (a glowing cause light is drawn live: its area needs its pixels - in a dark scene, and wherever the composite was made in the dark and drew it
  // live, see Composite.liveHashes. Such an area is built in the codec worker like a Detonate's (fillFast); a flooded hole takes the page-side fill)
  const lit = (a) => !!a.l && (dark > 0.05 || !!display?.composite?.liveHashes?.has(a.h));
  const need = list.filter((r) => r.shell.some((a) => a.type === "flood" || lit(a) || (inView(a) && !settledRim(a))));
  const rimOnly = [], full = [], litGroups = [], noJob = !!globalThis.CONFIG?.moinenMaps?.noShellJob;
  for ( const r of need ) {
    const flood = r.shell.some((a) => a.type === "flood");
    if ( !flood && !noJob && r.id && r.dir && r.shell.some(lit) ) {
      litGroups.push(...r.shell.filter(lit).map((a) => display?.groups.get(a.h)).filter((g) => g?.shell));
      if ( vw && !globalThis.CONFIG?.moinenMaps?.noRimJob && r.shell.some((a) => !lit(a) && inView(a) && !settledRim(a)) ) rimOnly.push(r);
      continue;
    }
    (vw && r.id && r.dir && !flood && !r.shell.some(lit) && !globalThis.CONFIG?.moinenMaps?.noRimJob ? rimOnly : full).push(r);
  }
  Trace.event("shell-needs", { dark: +dark.toFixed(2), of: list.length, need: need.length, rimOnly: rimOnly.length, full: full.length, noId: need.filter((r) => !r.id || !r.dir).length, view: !!vw });
  if ( rimOnly.length ) shellRims(rimOnly, inView).then((left) => { if ( left.length ) fill(left, "dark/view"); });
  if ( litGroups.length ) fillFast(litGroups, "lit");
  fill(full, dark >= 0.45 ? "dark/view" : "flood/light");
}
/** The dark rims of the shells of these records that are in view and have none yet, from their chunks (worker); -> the records that could not (fill them). */
async function shellRims(list, inView) {
  const left = [];
  await Net.preread(list.map((r) => r.id));
  await Promise.all(list.map(async (r) => {
    const todo = r.shell.filter((a) => inView(a)).map((a) => ({ a, g: display?.groups.get(a.h) })).filter(({ g }) => g?.shell && !g.rim && !g.rimDone && !g.rimAsked);
    if ( !todo.length ) return;
    for ( const { g } of todo ) g.rimAsked = true;
    const got = await Net.rimsOf(r.dir, r.id, todo.map(({ a }) => ({ hash: a.h, cause: a.cause | 0, type: a.type }))).catch(() => null);
    for ( const { g } of todo ) g.rimAsked = false;
    if ( !got ) { left.push(r); return; }
    for ( const x of got ) { const g = display?.groups.get(x.hash); if ( g?.shell && x.rim ) { Cause.setRim(display, g, x.rim); display.stats.rimJobs = (display.stats.rimJobs ?? 0) + 1; } else if ( g?.shell ) g.rimDone = true; }
  }));
  return left;
}
/** The stored rims (display.rimStore, rim-store.mjs load) onto the shells that have none; an area the store knows has no rim is marked done. Each is taken once. */
function takeStoreRims() {
  const st = display?.rimStore; if ( !st ) return 0;
  let n = 0;
  for ( const g of display.order ) {
    if ( !g.shell || g.rim || g.rimDone ) continue;
    const x = st.rims.get(g.hash);
    if ( x && x.cause === (g.info.cause | 0) && x.type === g.info.type ) { if ( Cause.setRim(display, g, x.rim) ) { st.rims.delete(g.hash); n++; } }
    else if ( st.none.has(g.hash) ) g.rimDone = true;
  }
  display.stats.rimStore = (display.stats.rimStore ?? 0) + n;
  return n;
}
/** GM: file the rims of what is on screen once the areas' rims are made (rim-store.mjs publish), tried again while they are not. */
let rimsTimer = 0, rimsTries = 0;
function scheduleRims(ms) {
  if ( !game.user.isGM || !RimStore.enabled() ) return;
  clearTimeout(rimsTimer);
  rimsTimer = setTimeout(async () => {
    rimsTimer = 0;
    if ( !display || !canvas.scene || !game.users.activeGM?.isSelf || inflight || persisting ) return;
    if ( (display.rimQueue?.length || display.swapQ?.length || lateQ.size) && rimsTries++ < 20 ) return scheduleRims(3000);
    rimsTries = 0;
    try { await RimStore.publish(display, { scene: canvas.scene, dir: Net.chunkDir(canvas.scene.id) }); }
    catch ( err ) { console.warn(`${MODULE_ID} | destruction: rims not filed`, err); }
  }, ms);
}
let darkTimer = 0;
// (the GM: the glowing cause lights are live units only in the dark, so the composite's bands differ by day and by night - a change of the scene's darkness
// across the lights' threshold publishes it again, a moment after the lights settled)
let lastDark = null;
const darkCheck = () => {
  clearTimeout(darkTimer);
  darkTimer = setTimeout(() => {
    const dk = canvas.environment?.darknessLevel ?? 0;
    if ( lastDark !== null && game.user.isGM && display && (lastDark > 0.05) !== (dk > 0.05) ) scheduleComposite(9000);
    lastDark = dk;
    if ( shellRecs().length && dk > 0.05 ) shellNeeds();
  }, 300);
};
Hooks.on("lightingRefresh", darkCheck);
Hooks.on("canvasPan", darkCheck);

/**
 * GM: publish the composite of what is on screen once it is settled (composite.mjs publish says when it is not: tried again a few
 * times). Only the active GM; after a publish of the strokes, and on a load whose composite is missing or out of date.
 */
function scheduleComposite(ms = 4000) {
  if ( !game.user.isGM || !Composite.enabled() ) return;
  clearTimeout(compositeTimer);
  compositeTimer = setTimeout(async () => {
    compositeTimer = 0;
    if ( !S || !display || !canvas.scene || !game.users.activeGM?.isSelf || inflight || persisting ) return scheduleComposite(3000);
    if ( Cine.blocksComposite() ) return;           // (the GM's preview shows staged strokes: a composite of it would show them to the players; it is booked again when they play)
    const scene = canvas.scene, bg = backgroundInfo()?.path ?? "", key = Store.makeKey(scene, S, bg);
    if ( shownKey !== key ) return;                 // not all on screen: the pass that completes it books a run
    const FS = Store.sigsOf(S), M = Store.manifestOf(S);
    // (a staged stroke the GM's display holds back is not in the composite - not even as an empty entry: a client that loads it would show that stroke empty for good)
    const strokes = S.objects.map((o, i) => { if ( o.k || held(o) ) return null; const e = M ? Store.entryOf(M, o.id) : null; return { id: o.id, sig: FS[i].sig, cid: e?.sig === FS[i].sig ? e.id : null }; }).filter(Boolean);
    // a composite can only be made of real areas: shells left (their bands waiting) get their pixels first, then the next try publishes
    if ( display.shellCount && display.cache?.waiting ) { Trace.event("composite-fill", { shells: display.shellCount }); await hydrateShells("publish"); return scheduleComposite(1500); }
    let why;
    try { why = await Composite.publish(display, { scene, dir: Net.chunkDir(scene.id), base: Store.baseKey(scene, S, bg), strokes }); }
    catch ( err ) { why = "error"; console.warn(`${MODULE_ID} | destruction: composite not published`, err); }
    if ( why === "published" || why === "same" ) { compositeTries = 0; scheduleRims(2500); return; }
    Trace.event("composite-wait", { why, tries: compositeTries });
    // tried again, less and less often (2 s doubling to 60 s), as long as this scene and state stay: never given up silently
    compositeTries++;
    if ( compositeTries === 30 ) console.warn(`${MODULE_ID} | destruction: the settled composite still not published (${why})`);
    scheduleComposite(why === "error" ? 30000 : Math.min(60000, 2000 * 2 ** Math.min(5, Math.floor(compositeTries / 5))));
  }, ms);
}

function playEntries(added, removed, taken, mask, first) {
  if ( !display ) return;
  const all = forceEntry; forceEntry = false;
  // the edits this bake covers: the GM's strokes, or (a player, a reload) the difference to what was on screen
  let edits = taken;
  if ( !edits.length && shownMask && shownMask.length === mask.length ) {
    const b = Model.diffBox(shownMask, mask, S.mw);
    if ( b ) { const ab = artBox(b); edits = [{ box: ab, a: [(ab.x0 + ab.x1) / 2, (ab.y0 + ab.y1) / 2], b: null }]; }
  }
  const flag = new Map((S.entries ?? []).map((e) => [e.h, e]));
  const sNow = now(), pNow = performance.now();
  display.entryOptsFor = entryOptsFor;
  const fresh = new Map(taken.filter((s) => s.id).map((s) => [s.id, s]));
  for ( const g of added ) {
    const h = g.hash;
    // the same stroke's older look (a setting changed) stays underneath until the new one is in (never a blank frame)
    const under = removed.filter((q) => q.objId && q.objId === g.objId);
    // CINEMATIC: a staged stroke goes on screen in its show, with the entry the show gives it (cinematic.mjs)
    const cp = cinePlays.get(g.objId);
    if ( cp ) { played.add(h); cineEnter(g, cp); continue; }
    if ( depOnly.has(g.objId) && under.length ) { played.add(h); display.swap(g, under, 0); depStats.swaps++; continue; }
    // shown here before (a look toggle switched back, an undo), or a new look of existing damage: no entry, a cross-fade
    if ( g.reused || (played.has(h) && !all) ) { played.add(h); display.swap(g, under); continue; }
    played.add(h);
    // TIMED (a preset's stroke): every client enters it at its own `at` on the shared clock, whatever the flag's entries say
    const tob = g.objId ? S.objects.find((q) => q.id === g.objId) : null;
    if ( tob && !tob.cin && Timed.isTimed(tob) ) { timedEnter(g, tob, under, first, sNow, pNow); continue; }
    const e = flag.get(h);
    const dirOn = followsPath(g.objId) || (!g.objId && !!S.params.directional);   // (this stroke's own setting, not the scene's current one)
    if ( e && (first || !game.user.isGM) ) {
      // from the flag: the same moment for everyone who is here; a late arrival still sees it whole, an old one stays settled
      // (MAPSEATS3, ADVM r2 item 3: a stroke the GM entered as he painted it carries his instant `s` - a seat that has it in time joins
      // the GM's entry mid-life, the same frame at the same moment; entry-join.mjs, question MAPSEATS3-1)
      const start = entryStart(e, sNow, pNow, ENTRY_WINDOW);
      if ( start === null ) { display.swap(g, under); continue; }
      display.enter(g, { start, o: dirOn ? e.o ?? null : null, dir: dirOn ? e.d ?? null : null, under, simul: !dirOn,
        path: dirOn ? pathOfObj(e.p) : null, spine: g.info.type === "gash" ? pathOfObj(g.objId) : null });
      continue;
    }
    if ( first && !taken.length && !all ) continue;   // what was already there when the scene opened
    // only a stroke painted just now enters; anything else (a setting changed, a new variation without Detonate) fades to its new look
    const s0 = all ? null : fresh.get(g.objId);
    if ( !s0 && !all ) { display.swap(g, under); continue; }
    // with "follows the stroke" off the entry is the plain radial one from the epicentre
    const o = s0 && dirOn ? s0.a ?? null : null;
    const d = dirOn && s0?.b ? [s0.b[0] - s0.a[0], s0.b[1] - s0.a[1]] : null;
    const path = s0 && dirOn ? s0.path : null;
    realCarry = Cine.isPending(g.objId) ? null : g.objId;      // (painted just now: a carried token really moves at the end; a staged stroke's carry waits for its show)
    try { display.enter(g, { start: pNow, o, dir: d, under, path, simul: !dirOn, spine: g.info.type === "gash" ? pathOfObj(g.objId) : null }); } finally { realCarry = null; }
    if ( game.user.isGM && !Cine.isPending(g.objId) ) entryLog.set(h, { h, s: Math.round(sNow), o: o && o.map((v) => Math.round(v)), d: d && d.map((v) => Math.round(v * 100) / 100), b: null, p: path ? s0.id : null });
  }
}

/**
 * One area of a timed stroke goes on screen: its entry starts at the stroke's `at` (in the future: the display keeps it invisible until
 * then), or now when it is late (up to Timed.LATE_MS); later than that it is shown settled (a soft fade, or as it lies on a scene load).
 */
function timedEnter(g, o, under, first, sNow, pNow) {
  const ph = Timed.phase(o, sNow, { lead: Cin.LEAD });
  if ( ph.k === "settled" ) { if ( !first || under.length ) display.swap(g, under); return; }
  const start = pNow + Math.max(0, ph.k === "hold" ? ph.wait + Cin.LEAD : ph.ahead);
  const dirOn = followsPath(g.objId), path = dirOn ? pathOfObj(g.objId) : null;
  display.enter(g, { start, o: path?.length ? [path[0][0], path[0][1]] : null, dir: null, under, simul: !dirOn, path, strict: true, spine: g.info.type === "gash" ? pathOfObj(g.objId) : null });
  // (no entry played - entries off, off screen: the area is there at once - it still comes at its moment, with a short fade)
  const t = performance.now();
  if ( !g.anim && !g.fade && !display.pending?.has(g) && start > t ) { g.fade = { start, dur: 300 }; display.applyFade(g, t); }
}

/** After a bake is on screen: a detonation that has not been seen here yet. */
function maybeBlast(first = false) {
  if ( !display || !S ) return;
  const b = S.blast;
  if ( !b?.id || b.id === playedBlast ) return;
  playedBlast = b.id;
  const late = ageOf(b.t, now());                  // Infinity: a legacy (uptime) or far-future moment, never played
  // (every area enters: the shells get their pixels first)
  if ( S.params.anim && late < (first ? 4000 : 15000) ) { const t = performance.now() - late; if ( !display.pixelSource && (display.shellCount || display.stats.atlasFreed) ) pixelsForEntries().then(() => display?.detonate(t)); else { display.askPixelsAhead?.(); display.detonate(t); } }   // the shared moment (in the future, or already running)
}

/* ---------------------------------------------------------------- publishing the chunks (GM) */

/**
 * A moment after a bake is on screen (sooner for a small edit): the strokes the manifest does not name yet are encoded in the codec
 * worker (in parallel with the next bake), uploaded (only what the server lacks, a few at a time) and named in the manifest together
 * with the entries that played since. One run at a time; a run asked for meanwhile follows it.
 */
/* ---------------------------------------------------------------- pinned older looks and Rebake all (bake-policy.mjs) */

/** The strokes on screen whose look is older than the current code's for their kind: { n, from, to, ids } or null. */
function olderLooks(want) {
  if ( !S ) return null;
  const ids = [];
  let from = Infinity;
  for ( const w of want ) {
    const r = recs.get(w.rk) ?? shownRecs.get(w.objId), o = S.objects[w.index];
    if ( !r || !o ) continue;
    const ver = Number.isFinite(r.ver) ? r.ver : CORE_VERSION;
    if ( Policy.olderLook(ver, Model.TYPES[o.t], !!(o.c || (!S.params.pin && S.params.cause)), CORE_VERSION) ) { ids.push(w.objId); from = Math.min(from, ver); }
  }
  return ids.length ? { n: ids.length, from, to: CORE_VERSION, ids } : null;
}

/*
 * REBAKE ALL (or one stroke): in the background, a couple of strokes at a time (the nearest to the view first, each followed by the
 * strokes that read it), one pass every 250 ms while nothing else bakes; each new look is swapped in silently; the manifest is written
 * once at the end. Pause / resume / cancel from the Damage panel. status.rebake: { total, done, paused } while it runs.
 */
// a pass is a big bake of up to REBAKE_BATCH strokes on the lane pool (two waves: the plain looks they read once, then the strokes);
// pause and cancel act between passes
const REBAKE_BATCH = 96, REBAKE_EVERY = 250;
let rebakeQueue = [], rebakeTimer = 0;
/** Plain looks nothing left in the Rebake queue reads are let go (they were kept for the whole session: 270 MB on "map"); the final looks stay. */
function trimPlain() {
  if ( !S || !plainRecs.size ) return;
  const FS = Store.sigsOf(S), base = Store.baseKey(canvas.scene, S, backgroundInfo()?.path ?? ""), at = new Map(S.objects.map((o, i) => [o.id, i]));
  const need = new Set();
  for ( const id of rebakeQueue ) for ( const j of FS[at.get(id)]?.deps ?? [] ) need.add(`${base}|${S.objects[j].id}|${FS[j].own}`);
  for ( const k of [...plainRecs.keys()] ) if ( !need.has(k) ) plainRecs.delete(k);
}
export function rebakeStrokes(ids = null) {
  if ( !S || !game.user.isGM ) return;
  const bg = backgroundInfo()?.path ?? "", base = Store.baseKey(canvas.scene, S, bg), FS = Store.sigsOf(S), objs = objectsIn();
  const list = ids ?? status.olderLook?.ids ?? [];
  if ( !list.length ) return;
  const wantIds = new Set(list), entries = [];
  // the strokes that read each stroke (their substrate changes with it), in one pass
  const readers = new Map();
  S.objects.forEach((q, j) => { if ( !q.k ) for ( const i of FS[j]?.deps ?? [] ) { if ( !readers.has(i) ) readers.set(i, []); readers.get(i).push(q.id); } });
  S.objects.forEach((o, index) => {
    if ( o.k || !wantIds.has(o.id) ) return;
    entries.push({ objId: o.id, index, dist: inView(objs[index]) ? 0 : 1, dependents: readers.get(index) ?? [] });
  });
  void base;
  rebakeQueue = Policy.rebakeOrder(entries);
  status.rebake = { total: rebakeQueue.length, done: 0, paused: false };
  // (the progress line plans the whole Rebake now: its passes add only the plain looks they bake beyond these strokes)
  { const at = new Map(S.objects.map((o, i) => [o.id, i])); Progress.job("destruction", { title: "MOINENMAPS.Prog.title.rebake" }).plan("bakeSub", rebakeQueue.reduce((a, id) => { const i = at.get(id); return a + (FS[i]?.deps?.length ? workOf(objs[i], Model.K) : 0); }, 0), Math.min(4, bakeLanes())); }
  Trace.event("rebake-start", { n: rebakeQueue.length });
  tell("status");
  pumpRebake(50);
}
function pumpRebake(ms = REBAKE_EVERY) {
  clearTimeout(rebakeTimer);
  rebakeTimer = setTimeout(async () => {
    rebakeTimer = 0;
    const R = status.rebake;
    if ( !S || !R || R.paused ) return;
    if ( !rebakeQueue.length ) { trimPlain(); status.rebake = null; Trace.event("rebake-done", { n: R.total }); tell("status"); schedulePersist(0); Progress.end("destruction"); return; }
    if ( inflight || document.visibilityState !== "visible" ) return pumpRebake(REBAKE_EVERY);
    const batch = rebakeQueue.splice(0, Number.isInteger(globalThis.CONFIG?.moinenMaps?.rebakeBatch) ? globalThis.CONFIG.moinenMaps.rebakeBatch : REBAKE_BATCH);
    await rebake({ awaitPublish: false, redo: batch });
    // a pass that failed (an error, a backoff) stops the Rebake all and says so: never "done" with strokes not baked
    if ( status.error || bakeFail ) { Trace.event("rebake-failed", { error: status.error, left: rebakeQueue.length + batch.length }); rebakeQueue = []; status.rebake = null; tell("status"); Progress.end("destruction", false); return; }
    if ( status.rebake ) { status.rebake.done += batch.length; status.rebake.live = 0; tell("status"); }
    trimPlain();
    await flushRebaked(batch);
    pumpRebake(REBAKE_EVERY);
  }, ms);
}
export function rebakePause(paused = true) { if ( status.rebake ) { status.rebake.paused = paused; Progress.current("destruction")?.stage(paused ? "MOINENMAPS.Prog.st.paused" : "", null, { indeterminate: paused }); tell("status"); if ( !paused ) pumpRebake(50); } }
export function rebakeCancel() { rebakeQueue = []; clearTimeout(rebakeTimer); if ( status.rebake ) { Trace.event("rebake-cancel", status.rebake); status.rebake = null; tell("status"); schedulePersist(0); Progress.end("destruction", false); } }

/* ---------------------------------------------------------------- the player's bands once a warm update has settled */

/*
 * The static cache draws a band when its members change and keeps it while they stay the same (static-cache.mjs). On a client already on
 * the scene the members came in over a few seconds - new strokes, swapped looks, entries that ended, hydrated shells - and a band drawn in
 * the middle of that kept what it saw then, until something else touched it: the picture here stayed short of the GM's by a block or a
 * stroke (shown.max 14-44, 0 requests, no warm event; one full redraw of the bands cured it every time). The GM's client draws its bands
 * afresh when it publishes the composite; a player never did. So: once a warm update's looks are all on screen and nothing moves any
 * more, the player draws its bands once more (one frame, ~0.1 s, the same pixels where they were right). Never on the GM, never on a scene
 * load. `CONFIG.moinenMaps.noSettleRedraw = true`: off (A/B).
 */
let settleTimer = 0, settleTries = 0;
function scheduleSettleRedraw(ms = 2500) {
  if ( game.user.isGM || globalThis.CONFIG?.moinenMaps?.noSettleRedraw ) return;
  clearTimeout(settleTimer);
  const my = gen;
  settleTimer = setTimeout(() => {
    settleTimer = 0;
    const C = display?.cache;
    if ( my !== gen || !S || !C ) return;
    // (not while anything is on its way: a pass, a wait for a chunk, an entry, a fade, a warm swap - the end of each asks again)
    const busy = inflight || status.baking || status.waiting || warmTimer || warmHold || display.dying.length || display.enterQueue?.size || display.pending?.size
      || [...display.groups.values()].some((g) => g.anim || g.fade || g.made < g.pieces.length);
    if ( busy && ++settleTries < 15 ) return scheduleSettleRedraw(2000);
    settleTries = 0;
    C.invalidate();
    Trace.event("settle-redraw", { groups: display.groups.size, bands: C.bands?.length ?? 0 });
  }, ms);
}

/* ---------------------------------------------------------------- warm refresh (a client on the scene while the GM republishes) */

/*
 * A Rebake all can give a stroke the SAME signature (its inputs, and the INPUTS of the strokes under it) and the same bake version but other
 * pixels, so the GM publishes a NEW chunk id under the entry. A client that is already on the scene took the new manifest over without
 * fetching anything (manifest-only echo) and kept showing the old chunk until its next reload. warmCheck compares the records here with the
 * manifest: a record whose entry names another chunk (same signature) is fetched - the nearest to the view first, a few at a time, at the
 * pace the stream's download queue allows - and goes on screen as a silent swap (a new look under the same inputs: no entry, no fade), a
 * few strokes per frame. Never baked here. After a long list (a Rebake all) it waits for the GM's bundles (the manifest is followed a few
 * seconds later by the bundle flag: one request for ~100 chunks) for at most WARM_HOLD.
 */
const WARM_PARALLEL = 4, WARM_MANY = 24, WARM_HOLD = 10000, WARM_RETRY = 30000;
const warmBad = new Map();           // chunk id -> when it could not be had (not asked again for WARM_RETRY)
let warmRun = 0, warmTimer = 0, warmHold = 0, warmSince = 0;
export function warmCheck(ms = 0) {
  clearTimeout(warmTimer); clearTimeout(warmHold); warmHold = 0;
  warmTimer = setTimeout(() => { warmTimer = 0; warmGo(false).catch((err) => console.warn(`${MODULE_ID} | destruction: warm refresh`, err)); }, ms);
}
/** The records whose stroke's manifest entry names another chunk now, nearest first: [{ r, e, rk, index, prio }]. */
function warmStale() {
  if ( !S || !S.enabled || !Store.hasSigs(S) || status.rebake ) return [];
  const M = Store.manifestOf(S), scene = canvas.scene, bg = backgroundInfo()?.path ?? "";
  const base = Store.baseKey(scene, S, bg);
  if ( !M || !Store.sameBase(M.base, base, Store.legacyBaseKey(scene, S, bg)) ) return [];
  const FS = Store.sigsOf(S), list = [], t = Date.now();
  S.objects.forEach((o, index) => {
    if ( o.k ) return;
    const rk = `${base}|${o.id}|${FS[index].sig}`, r = recs.get(rk), e = Store.entryOf(M, o.id);
    // (a record baked here that the verification found other than the GM's chunk: `r.mismatch` names the chunk it differs from)
    const changed = Policy.chunkChanged(r, e, FS[index].sig) || !!(r && e && r.mismatch && r.mismatch === e.id && e.sig === FS[index].sig);
    if ( changed && !(t - (warmBad.get(e.id) ?? -1e9) < WARM_RETRY) ) list.push({ r, e, rk, index });
  });
  return list.length ? prioritise(list, objectsIn()) : list;
}
/**
 * Player: the records baked HERE (the GM's chunk had not come within the wait) of strokes the manifest now names a chunk for under the same
 * signature. They were never compared with the GM's chunk, so a bake that came out other than his stayed on this screen for good (no fetch,
 * no warm event: "warm player stuck", 0 requests). [{ r, e, rk, index }].
 */
function warmLocal() {
  if ( game.user.isGM || !S || !S.enabled || !Store.hasSigs(S) || status.rebake || status.baking ) return [];
  const M = Store.manifestOf(S), scene = canvas.scene, bg = backgroundInfo()?.path ?? "", base = Store.baseKey(scene, S, bg);
  if ( !M || !Store.sameBase(M.base, base, Store.legacyBaseKey(scene, S, bg)) ) return [];
  const FS = Store.sigsOf(S), list = [];
  S.objects.forEach((o, index) => {
    if ( o.k ) return;
    const rk = `${base}|${o.id}|${FS[index].sig}`, r = recs.get(rk), e = Store.entryOf(M, o.id);
    if ( Policy.localUnverified(r, e, FS[index].sig) && r.checked !== e.id ) list.push({ r, e, rk, index });
  });
  return list;
}
/** Encode the local bakes (in the codec worker): those that came out as the GM's chunk adopt its id; the others are marked `mismatch` (warmStale then fetches the GM's chunk). */
async function warmVerify(local, M) {
  const my = gen, S0 = S;
  const out = await encodeBatched(local.map((w) => ({ key: w.rk, sprites: w.r.sprites })));
  if ( my !== gen || S !== S0 ) return;
  const byKey = new Map(out.map((o) => [o.key, o])); let swap = 0;
  for ( const w of local ) {
    if ( recs.get(w.rk) !== w.r ) continue;
    w.r.checked = w.e.id;
    if ( Policy.verifyVerdict(byKey.get(w.rk)?.id, w.e) === "same" ) { w.r.id = w.e.id; w.r.dir = M.dir; w.r.baked = false; w.r.ver = w.e.ver ?? w.r.ver; }
    else { w.r.mismatch = w.e.id; swap++; }
  }
  Trace.event("warm-verify", { n: local.length, swap });
}
async function warmGo(force) {
  const run = ++warmRun, local = warmLocal();
  if ( local.length ) {
    const my0 = gen, S1 = S;
    try { await warmVerify(local, Store.manifestOf(S)); } catch ( err ) { console.warn(`${MODULE_ID} | destruction: warm verify`, err); }
    if ( my0 !== gen || S !== S1 || run !== warmRun ) return;
  }
  const list = warmStale();
  if ( !list.length ) return;
  const my = gen, S0 = S, M = Store.manifestOf(S);
  if ( list.length > WARM_MANY && !force && !Net.bundlesFor(list.map((w) => w.e.id)).length && (!warmSince || Date.now() - warmSince < WARM_HOLD) ) {
    warmSince ||= Date.now();
    Trace.event("warm-hold", { n: list.length });
    warmHold = setTimeout(() => { warmHold = 0; warmGo(true).catch(() => {}); }, Math.max(100, WARM_HOLD - (Date.now() - warmSince)));
    return;
  }
  warmSince = 0;
  Trace.event("warm-refresh", { n: list.length, bundles: Net.bundlesFor(list.map((w) => w.e.id)).length });
  netAbort ??= new AbortController();
  const live = () => run === warmRun && my === gen && S === S0;
  let next = 0, landed = 0, pend = 0;
  // (the swapped areas are new groups: the flooded holes (flood.mjs sync, on this hook) move into them - else a hole whose area was swapped
  // after its last sync kept no water here until a reload: "warm player stuck", the picture short of the GM's by the water and its wet look)
  const flush = async () => { pend = 0; if ( my === gen && reshow ) { await reshow(); tell("status"); } await new Promise((r) => setTimeout(r, 16)); };
  const worker = async () => {
    while ( next < list.length && live() ) {
      const w = list[next++];
      if ( recs.get(w.rk) !== w.r ) continue;                       // replaced meanwhile
      const got = await Net.getChunk(M.dir, w.e.id, { prio: w.prio, signal: netAbort?.signal }).catch(() => null);
      if ( !live() ) return;
      if ( !(got?.sprites && got.F === META_FIELDS) ) { warmBad.set(w.e.id, Date.now()); continue; }
      if ( recs.get(w.rk) !== w.r ) continue;
      recs.set(w.rk, { rk: w.rk, objId: w.r.objId, own: w.r.own, id: w.e.id, ver: w.e.ver, dir: M.dir, sprites: got.sprites });
      landed++; pend += got.sprites.reduce((a, q) => a + (q.w * q.h || 0), 0);
      if ( pend >= SHOW_PX ) await flush();                         // (a sync costs ~5-9 ms per Mpx of new looks: never more than SHOW_PX at once)
    }
  };
  const tick = setInterval(() => { if ( pend && live() ) flush(); }, 120);
  try { await Promise.all(Array.from({ length: Math.min(WARM_PARALLEL, list.length) }, worker)); }
  finally { clearInterval(tick); }
  if ( my === gen && landed ) { await flush(); Trace.event("warm-done", { n: landed, of: list.length, swaps: depStats.swaps }); scheduleSettleRedraw(); }
  if ( my === gen && S === S0 && run === warmRun && next >= list.length ) warmCheck(500);     // (what could not be had waits WARM_RETRY; a manifest that changed meanwhile is read again)
}
Hooks.on("updateScene", (scene, changed) => {
  if ( scene.id !== canvas.scene?.id || !warmHold || !("chunkBundle" in (changed?.flags?.[MODULE_ID] ?? {})) ) return;
  setTimeout(() => { if ( !warmHold ) return; clearTimeout(warmHold); warmHold = 0; warmGo(true).catch(() => {}); }, 50);     // (the bundles are registered by their own hook first)
});

/* ---------------------------------------------------------------- how many workers a big bake uses */

/**
 * Lanes (workers) for a big bake: the client setting "Bake threads" (auto, or 1-8). Auto: the logical cores minus two (the page and
 * the GPU's process keep theirs), 2 to 8; only 2 in performance mode Low, while the tab is hidden, or on a battery running low and
 * not charging. Each lane is a separate thread (the page only takes the results, a slice per frame).
 */
let battery = null;
try { globalThis.navigator?.getBattery?.().then((b) => { battery = b; }).catch(() => {}); } catch { /* not offered */ }
export function bakeLanes() {
  let set = "auto";
  try { set = String(game.settings.get(MODULE_ID, "destrThreads") ?? "auto"); } catch { /* not registered yet */ }
  if ( set !== "auto" ) return Math.max(1, Math.min(8, Number(set) || 2));
  const cores = globalThis.navigator?.hardwareConcurrency ?? 4;
  let n = Math.max(2, Math.min(8, cores - 2));
  const saving = battery && !battery.charging && battery.level < 0.25;
  if ( perfLow() || document.visibilityState === "hidden" || saving ) n = 2;
  return n;
}

/* ---------------------------------------------------------------- re-baking a compatible older look (GM, in the background) */

/** "background" (default: when this tab is idle), "ask" (only on Rebake all), "now" (at load, as before). Client setting. */
export function rebakeMode() {
  try { const v = game.settings.get(MODULE_ID, "destrRebake"); return ["background", "ask", "now"].includes(v) ? v : "background"; } catch { return "background"; }
}
let lastInput = Date.now(), idleTimer = 0;
for ( const ev of ["pointerdown", "keydown", "wheel"] ) globalThis.addEventListener?.(ev, () => { lastInput = Date.now(); }, { passive: true, capture: true });
/** A few strokes at a time, only while nobody uses this tab (3 s without input, the tab visible, no other bake running). */
function scheduleIdleRebake(ms = 4000) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    idleTimer = 0;
    if ( !S || !status.compat || rebakeMode() !== "background" ) return;
    if ( Date.now() - lastInput < 3000 || document.visibilityState !== "visible" || inflight ) return scheduleIdleRebake(2000);
    Trace.event("bake-idle", { left: status.compat.left });
    rebake({ awaitPublish: false, idle: true });
  }, ms);
}

/** The breaker tripped: no more automatic bakes or publishes on this client until "Bake now" (api.destruction.bakeNow) or a reload. */
function pauseBaking(kind, why) {
  const msg = game.i18n.localize("MOINENMAPS.Destr.bakePaused");
  Object.assign(status, { baking: false, waiting: false, paused: true, error: msg });
  Trace.event("breaker", { kind, why, tripped: breaker.tripped });
  console.warn(`${MODULE_ID} | destruction: ${kind} of the same strokes again and again (${why}) - automatic baking paused on this client`, breaker.tripped);
  tell("status");
}

function schedulePersist(fresh = 0) {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => { persistTimer = 0; persist(); }, Math.max(fresh <= 2 ? 300 : 900, publishRetryAt - Date.now()));
}

async function persist() {
  if ( persisting ) { persistAgain = true; return; }
  // one GM publishes: the one who painted here, or the active GM (two GMs never race on the files and the flag)
  if ( !S || !canvas.scene || !game.user.isGM || !(editedHere || game.users.activeGM?.isSelf) ) return;
  persisting = persistOnce().finally(() => { persisting = null; if ( persistAgain ) { persistAgain = false; schedulePersist(0); } });
  return persisting;
}

async function persistOnce() {
  const my = gen, scene = canvas.scene, bg = backgroundInfo()?.path ?? "";
  const base = Store.baseKey(scene, S, bg), key = Store.makeKey(scene, S, bg);
  if ( shownKey !== key ) return;                   // not all on screen yet: the bake that completes it asks again
  // (a manifest of 0.4.1 with the same settings counts as the same: its entries stay, rewritten with the version they were baked at)
  const M = Store.manifestOf(S), dir = Net.chunkDir(scene.id), same = M?.dir === dir && Store.sameBase(M.base, base, Store.legacyBaseKey(scene, S, bg));
  // (versions no longer decide who may publish: every entry carries the version it was baked with, and an entry is only replaced by a
  // record of the same stroke baked with a newer version, or by a changed stroke - never downgraded)
  seedKnown(scene);
  const c = {}, todo = [], FS = Store.sigsOf(S);
  for ( const [index, o] of S.objects.entries() ) {
    if ( o.k ) continue;
    const sig = FS[index].sig, r = recs.get(`${base}|${o.id}|${sig}`);
    if ( !r ) return;                                // should not happen once complete; a later run publishes
    const e = same ? Store.entryOf(M, o.id) : null, pick = Policy.entryChoice(e, sig, r, (id) => Net.known(dir).has(id));
    if ( pick.keep ) {
      c[o.id] = Policy.entryString(sig, e.id, e.ver);
      // (a record baked here again - a Rebake all of the same look - is the stored chunk: it can let go of its pixels like a loaded one)
      if ( !r.id && !r.shell && !r.sprites.lean && e.id && Net.known(dir).has(e.id) && onScreen(r) ) { r.id = e.id; r.dir = dir; dry(r); }
    }
    else if ( pick.use ) c[o.id] = Policy.entryString(sig, pick.use.id, pick.use.ver ?? CORE_VERSION);
    else todo.push({ o, sig, r, same: pick.encode, e });
  }
  const stale = M ? Object.keys(M.c).filter((id) => !(id in c) && !todo.some((q) => q.o.id === id)) : [];
  if ( !todo.length && same && !stale.length && Object.keys(c).every((id) => M.c[id] === c[id]) && M.key === key ) return;
  if ( !breaker.hit("publish", key) ) { pauseBaking("publish", "manifest keeps changing"); return; }
  Trace.event("publish", { n: todo.length, of: Object.keys(c).length + todo.length, over: M?.base ?? null })
  try {
    if ( Date.now() < publishRetryAt ) { schedulePersist(0); return; }
    if ( todo.length ) {
      const t = performance.now();
      // (a record that let go of its pixels - a chunk of another folder, a copied scene - gets them back to be encoded here)
      const dryOnes = todo.filter((q) => q.r.sprites.lean || q.r.shell);
      if ( dryOnes.length && !(await Promise.all(dryOnes.map((q) => hydrate(q.r)))).every(Boolean) ) { schedulePersist(0); return; }
      const out = await encodeBatched(todo.map((q) => ({ key: q.o.id, sprites: q.r.sprites })));
      status.perf.encode = Math.round(performance.now() - t);
      const byKey = new Map(out.map((e) => [e.key, e]));
      for ( const q of todo ) {
        const e = byKey.get(q.o.id);
        q.r.id = e.id; q.r.dir = dir;
        // a bake that came out as the very bytes of the entry's chunk (the usual Rebake all of a stroke nothing changed under): the entry stays
        Net.keep(e.id, e.bytes, { F: META_FIELDS, sprites: q.r.sprites });
        c[q.o.id] = q.same && e.id === q.same ? Policy.entryString(q.sig, q.e.id, q.e.ver) : Policy.entryString(q.sig, e.id, q.r.ver ?? CORE_VERSION);
      }
      const t2 = performance.now();
      await Net.upload(dir, out.map((e) => ({ id: e.id, bytes: e.bytes })));   // (only what the server lacks: a chunk the entry names that is gone is put back too)
      status.perf.upload = Math.round(performance.now() - t2);
      // the records just published (a Rebake all's: ~250 MB of RGBA on "map" kept for the whole session) let go of their pixels like the
      // ones loaded from chunks (they come back with hydrate when an area has to be built again)
      for ( const q of todo ) if ( !q.r.shell && !q.r.sprites.lean && q.r.id && q.r.dir && onScreen(q.r) ) dry(q.r);
    }
    if ( my !== gen || !S ) return;
    await save();                                    // the strokes first, so the signatures mean the same to everyone
    // every chunk this pass encoded is the one its entry names (a Rebake all of what nothing changed): the manifest is not written again
    // (its `at` alone would reach every client as an echo; entries that played since still go out)
    if ( same && !stale.length && M.key === key && Object.keys(M.c).length === Object.keys(c).length && Object.keys(c).every((id) => M.c[id] === c[id]) && ![...entryLog.values()].some((e) => !e.t) ) {
      publishBackoff = 0; publishRetryAt = 0;
      Trace.event("publish-same", { n: todo.length });
      tell("status");
      return;
    }
    const baked = { v: 2, dir, base, key, at: now(), c, path: null, metaRows: null };
    // the entries that played since: everybody here plays them a moment after the upload, at the same server time
    const at = now() + 700, keep = new Set(display?.groups.keys() ?? []);
    for ( const e of entryLog.values() ) if ( !e.t ) e.t = at;
    for ( const [h, e] of entryLog ) if ( !keep.has(h) || ageOf(e.t, at) > 60000 ) entryLog.delete(h);
    S.entries = [...entryLog.values()];
    // the manifest key by key: a new stroke adds one entry, an undo deletes one (flag-diff.mjs)
    const BK = `flags.${MODULE_ID}.${Model.FLAG}.baked`, stored = scene.flags?.[MODULE_ID]?.[Model.FLAG]?.baked;
    const upd = { [`flags.${MODULE_ID}.${Model.FLAG}.entries`]: S.entries };
    setChanged(upd, BK, stored, baked, ["v", "dir", "base", "key", "at", "path", "metaRows"]);
    syncMap(upd, `${BK}.c`, stored?.c, c);
    await scene.update(upd);
    if ( my !== gen || !S ) return;   // the scene changed meanwhile: this manifest is the old scene's, never the new one's
    S.baked = { ...baked, c };
    publishBackoff = 0; publishRetryAt = 0;
    Net.scheduleGc(scene.id);
    scheduleComposite(800);      // (soon: players whose shells lost their bands with this change take the new composite)
    tell("status");
  } catch ( err ) {
    // try again later (15 s, 30 s, 1 min, ... 8 min); warn once
    if ( !publishBackoff ) ui.notifications.warn(game.i18n.localize("MOINENMAPS.Destr.publishFailed"));
    publishBackoff = Math.min(8 * 60000, publishBackoff ? publishBackoff * 2 : 15000);
    publishRetryAt = Date.now() + publishBackoff;
    console.warn(`${MODULE_ID} | could not publish the destruction (next try in ${publishBackoff / 1000} s)`, err);
    if ( my === gen ) schedulePersist(0);
  }
}

/**
 * Encode strokes in the codec worker: their pixels are COPIED into it, so they go in messages of a few MB with a pause between (~250 MB at
 * once on a Rebake all of "map" held the page 250-300 ms). `objs`: [{ key, sprites }] -> [{ key, id, bytes }].
 */
async function encodeBatched(objs) {
  const out = [];
  for ( let i = 0, bytes = 0, part = []; i < objs.length; i++ ) {
    part.push(objs[i]); bytes += objs[i].sprites.reduce((a, s) => a + s.img.byteLength, 0);
    if ( bytes < POST_BYTES && i < objs.length - 1 ) continue;
    out.push(...await Net.job({ kind: "objects", F: META_FIELDS, objs: part }));
    part = []; bytes = 0;
    if ( i < objs.length - 1 ) await new Promise((r) => setTimeout(r, 0));
  }
  return out;
}

/**
 * A pass of a Rebake all is done: its strokes' chunks are encoded and uploaded NOW (content addressed, the manifest still follows at the
 * end) and their records let go of their pixels - all 259 strokes of "map" were held until the end (~600 MB of heap on top of the
 * scene's, peak 1.3-1.5 GB). A record not drawn from its own pixels yet keeps them until the publish.
 */
async function flushRebaked(ids) {
  if ( !S || !game.user.isGM || !ids.length ) return;
  const my = gen, scene = canvas.scene, base = Store.baseKey(scene, S, backgroundInfo()?.path ?? ""), FS = Store.sigsOf(S), dir = Net.chunkDir(scene.id);
  const at = new Map(S.objects.map((o, i) => [o.id, i])), todo = [];
  for ( const id of ids ) {
    const i = at.get(id), r = i === undefined ? null : recs.get(`${base}|${id}|${FS[i].sig}`);
    if ( r && r.baked && !r.id && !r.shell && !r.sprites.lean && onScreen(r) ) todo.push({ id, r });
  }
  if ( !todo.length ) return;
  try {
    const out = await encodeBatched(todo.map((q) => ({ key: q.id, sprites: q.r.sprites })));
    if ( my !== gen || !S ) return;
    const byKey = new Map(out.map((e) => [e.key, e]));
    for ( const q of todo ) { const e = byKey.get(q.id); if ( e ) { q.r.id = e.id; q.r.dir = dir; Net.keep(e.id, e.bytes, null); } }
    await Net.upload(dir, out.map((e) => ({ id: e.id, bytes: e.bytes })));
    // (a record is only dried once its chunk is on the server: the publish finds it there)
    for ( const q of todo ) if ( my === gen && q.r.id && Net.known(dir).has(q.r.id) && !q.r.sprites.lean && onScreen(q.r) ) dry(q.r);
  } catch ( err ) { console.warn(`${MODULE_ID} | destruction: a Rebake pass could not be stored early (the publish does it)`, err); for ( const q of todo ) if ( q.r.id && !Net.known(dir).has(q.r.id) ) q.r.id = null; }
}

/* ---------------------------------------------------------------- editing (GM) */

export function ensureState() {
  if ( !S ) { S = Model.blank(); playedBlast = null; tell("loaded"); }
  return S;
}

/**
 * A stroke ended: `box` (mask pixels) and `stroke` { buf (levels on the whole mask grid), erase, type, a, b (scene points), path }.
 * It becomes a new stroke object at the top; nothing painted before it changes. Without `stroke.buf` (clear), only the bake follows.
 */
export function edited(box, stroke = null) {
  if ( !S ) return;
  S.rev = Model.nextRev();
  if ( box && stroke?.buf ) {
    const ab = artBox(box);
    const a = stroke.a ? toArt(stroke.a) : [(ab.x0 + ab.x1) / 2, (ab.y0 + ab.y1) / 2];
    // follows the stroke: the brush path is kept with the stroke (art px, ms since it began); the bake and the entry read it
    let path = null;
    // (a tear keeps it always: its brush path is the tear's spine)
    if ( (S.params.directional || Model.TYPES[stroke.type ?? 0] === "gash" || stroke.keepPath) && stroke.path?.length > 1 && !stroke.erase ) path = simplify(stroke.path.map(([x, y, t]) => { const [ax, ay] = toArt({ x, y }); return [Math.round(ax), Math.round(ay), Math.round(t)]; }));
    // (a preset's stroke (scripts/presets) brings its own id, its own look `pr` and keeps its path: none of these is set by the brush)
    const id = typeof stroke.id === "string" && Model.safeId(stroke.id) && !S.objects.some((o) => o.id === stroke.id) ? stroke.id : foundry.utils.randomID(10);
    const ob = Model.makeObject(stroke.buf, S.mw, box, { id, erase: !!stroke.erase, type: stroke.type ?? 0, path: path?.flat() ?? null, cause: stroke.cause || (S.params.pin ? S.params.cause : 0) || 0, pr: stroke.pr ? Pin.pinDiff({ ...Pin.PIN_DEFAULTS, ...stroke.pr }) : S.params.pin ? Pin.pinDiff(S.params) : null });
    // a token carried by the stroke: its record (tokens/carry-core.mjs; not part of the signature, so nothing re-bakes)
    const tk = stroke.carry && !stroke.erase ? carryRecord(stroke) : null;
    if ( tk ) ob.tk = tk;
    // a preset's stroke (scripts/presets): its entry start on the shared clock and its firing (timed-core.mjs; not part of the signature)
    const at = Timed.cleanAt(stroke.at), ps = Timed.cleanPs(stroke.ps);
    if ( at !== null && !ob.k ) ob.at = at;
    if ( ps && !ob.k ) ob.ps = ps;
    ob.s = Model.nextSeq(S);                         // its place in the order (layout 3 stores the strokes key by key)
    // CINEMATIC: with the mode on (and the stroke in its scope) the stroke is STAGED: baked now, on screen at the show (cinematic.mjs); nothing about its pixels changes
    if ( !ob.k && Cin.stagedNow(S.params.cinematic, { k: ob.k, tk: ob.tk, p: Cin.flatPath(stroke.path, toArt) }, Cine.killed()) ) {
      const b = stroke.a && stroke.b ? toArt(stroke.b) : null;
      ob.cin = Cin.stampOf(S.objects, now(), stroke.a ? a : null, b ? [b[0] - a[0], b[1] - a[1]] : null);
    }
    S.objects = [...(S.objects ?? []), ob];
    redoStack.length = 0;
    Model.compositeOver(S, ob);       // (the mask holds the strokes before it; the live stroke already drew itself there)
    strokes.push({ box: ab, a, b: stroke.b ? toArt(stroke.b) : null, path, id });
    if ( tk ) expectCarry(ob, !!ob.cin);
  }
  editedHere = true;
  scheduleBake(); scheduleSave();
  tell("edited");
}

/** The `tk` of a stroke that was dragged from a token: where the token starts and ends, the path in art px (thinned). */
function carryRecord(stroke) {
  const pts = stroke.path?.length > 1 ? simplify(stroke.path.map(([x, y, t]) => { const [ax, ay] = toArt({ x, y }); return [Math.round(ax), Math.round(ay), Math.round(t)]; })) : null;
  const { ends, superhero } = stroke.carry, snap = stroke.carry.snap && !stroke.carry.free, r = Model.sceneRect();      // ("ignore the grid" beats snapping)
  // a token an earlier stroke is still about to carry (its bake has not finished): it is grabbed (and ploughs, and is ploughed) where that stroke puts it
  const pp = Carry.predicted(stroke.carry.grab.id), grab = pp ? { ...stroke.carry.grab, x0: pp.x, y0: pp.y } : stroke.carry.grab;
  const snapFn = snap ? (x, y, w, h) => { const c = canvas.grid.getSnappedPoint({ x: x + w / 2, y: y + h / 2 }, { mode: CONST.GRID_SNAPPING_MODES.CENTER }); return [c.x - w / 2, c.y - h / 2]; } : null;
  const tk = makeTk({ grab, a: stroke.a, b: stroke.b ?? stroke.a, path: pts, ends, rect: r, snap: snapFn });
  // SUPERHERO: the tokens it ploughs through, computed once from the scene as it is now (tokens/plough-core.mjs; part of `tk`, so it changes no pixel and no chunk id)
  if ( tk && superhero && game.user.isGM ) {
    try { const hit = Carry.ploughOf(tk, { geo: carryGeo(), snap: snapFn ? { grid: canvas.grid.size, fn: snapFn } : null, rect: r }); if ( hit.length ) tk.hit = hit; }
    catch ( err ) { console.warn("moinen-maps | superhero: the plough failed (the token is carried alone)", err); }
  }
  return tk;
}

/** A stroke that carries a token should enter (and with it the carry); if its entry never does (nothing to show, a failed bake), the carry plays on its own. */
function expectCarry(ob, staged = false) {
  const id = ob.id, scene = canvas.scene;
  Carry.expect(id, ob.tk, staged);
  if ( staged ) return;                               // (a staged stroke's carry plays in its show, cinematic.mjs)
  setTimeout(() => { if ( canvas.scene === scene && S?.objects?.some((q) => q.id === id) && !Carry.started(id) ) Carry.play({ objId: id, tk: ob.tk, start: performance.now(), k: 1, delay: 0, geo: carryGeo(), real: true }); }, 12000);
}

/**
 * The cause of one stroke object (0: unspecified, it follows the scene default). Only that stroke bakes again (its hash holds its
 * cause); everything else stays exactly as it was. The new look fades over the old one.
 */
export function setObjectCause(id, cause) {
  if ( !S || !game.user.isGM ) return false;
  const i = (S.objects ?? []).findIndex((o) => o.id === id);
  if ( i < 0 || S.objects[i].k ) return false;
  const c = Model.causeOf(cause);
  if ( (S.objects[i].c | 0) === c ) return false;
  S.objects = S.objects.map((o, k) => k === i ? Model.withCause(o, c) : o);
  Model.composite(S);
  S.rev = Model.nextRev();
  editedHere = true;
  scheduleBake(60); scheduleSave();
  tell("edited");
  return true;
}

let lookNoticeShown = false;
export function setParams(patch) {
  if ( !game.user.isGM ) return;
  const before = S?.params ?? Model.PARAM_DEFAULTS;
  const next = Model.cleanParams({ ...before, ...patch });
  // nothing really changed (a control echoing the stored value): no state, no bake, no save, no hook
  const changed = Object.keys(patch).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(before[k]));
  if ( !changed.length ) return;
  if ( !S ) ensureState();
  S.params = next;
  // (once per session, when strokes already exist: a look setting reaches only the strokes painted from now on)
  if ( S.params.pin && !lookNoticeShown && S.objects?.length && changed.some((k) => k !== "cause" && Pin.PIN_SET.has(k)) ) { lookNoticeShown = true; ui.notifications?.info(game.i18n.localize("MOINENMAPS.Destr.lookNewOnlyNotice")); }
  // (a scene that pins: the look settings are the strokes' own, a change reaches the strokes painted from now on - nothing bakes)
  const live = changed.every((k) => LIVE_PARAMS.has(k) || (S.params.pin && Pin.PIN_SET.has(k)));
  display?.setIdle(S.params.idle, S.params.fxWho); display?.setLook(lookOf(S.params));
  if ( changed.includes("cinematic") ) { cineRefresh(); if ( game.user.isGM ) scheduleComposite(3000); }
  if ( !live ) { paramRev++; scheduleBake(250); }
  scheduleSave(); tell("params");
}

/**
 * "Apply to existing strokes": the Look settings as they are now become those of the given strokes (`ids`; null: every stroke, or the
 * ones in `scope`). Only a stroke whose settings really change is baked again - the one explicit way an old stroke takes a new setting.
 * Returns how many strokes changed.
 */
export function applyParams(ids = null) {
  if ( !S || !game.user.isGM ) return 0;
  if ( !S.params.pin ) Model.pinStrokes(S);
  const pr = Pin.pinDiff(S.params), cause = Model.causeOf(S.params.cause), want = ids ? new Set(ids) : null;
  let n = 0;
  S.objects = (S.objects ?? []).map((o) => {
    if ( o.k || (want && !want.has(o.id)) ) return o;
    if ( Pin.samePr(o.pr, pr) && (o.c | 0) === cause ) return o;
    n++; return Model.withPin(o, pr, cause);
  });
  if ( !n ) return 0;
  Model.composite(S);
  S.rev = Model.nextRev(); editedHere = true;
  paramRev++; scheduleBake(60); scheduleSave(); tell("edited"); tell("params");
  Trace.event("apply-params", { n });
  return n;
}

export function newVariation() {
  if ( !S ) return;
  S.seed = 1 + Math.floor(Math.random() * 99998);
  forceEntry = true; paramRev++;
  scheduleBake(50); scheduleSave(); tell("params");
}

export function setEnabled(on) {
  if ( !game.user.isGM || (S ? S.enabled : true) === !!on ) return;
  if ( !S ) ensureState();
  S.enabled = !!on;
  if ( on ) rebake(); else { gen++; display?.clear(); shownKey = ""; shownMask = null; tellShown(); }
  scheduleSave(); tell("params");
}

export function clearAll() {
  if ( !S ) return;
  redoStack.length = 0;
  for ( const o of S.objects ?? [] ) S.dropOk?.add(o.id);          // on purpose: the save may delete them all (no snapshot)
  S.objects = []; Model.composite(S);
  Cine.reset();
  Carry.cancelAll();
  edited(null);
  Editor.refreshOverlay();
}

/** Strokes taken back with undo, newest last ({ S, o }: the state they belong to). A new stroke, Clear all or another scene empties it. */
const redoStack = [];

/** Redo: the stroke the last undo took back comes again (as it was stored: same id, place and settings), and enters like a new one. */
export function redoLast() {
  while ( redoStack.length && redoStack.at(-1).S !== S ) redoStack.pop();
  if ( !S || !redoStack.length ) return false;
  let { o } = redoStack.pop();
  if ( S.objects.some((q) => q.id === o.id) ) return false;
  if ( o.tk ) o = { ...o, tk: { ...o.tk, rd: Date.now() } };       // (a redone carry: the mark that makes every other client play the carry too)
  // (after the strokes placed before it: with a preset's strokes painted since the undo it goes under them, as a reload would put it)
  const at = Timed.redoIndex(S.objects, o);
  if ( at === S.objects.length ) { S.objects = [...S.objects, o]; Model.compositeOver(S, o); }
  // (PERF: under later strokes only its own box changes - compositeBox redraws exactly that box in order, the same mask as a full
  // composite; a full one per redo made 40 redos ~9x slower than 40 undos)
  else { S.objects = [...S.objects.slice(0, at), o, ...S.objects.slice(at)]; Model.compositeBox(S, { x0: o.x0, y0: o.y0, x1: o.x0 + o.w - 1, y1: o.y0 + o.h - 1 }); }
  const box = { x0: o.x0, y0: o.y0, x1: o.x0 + o.w - 1, y1: o.y0 + o.h - 1 }, ab = artBox(box);
  if ( !o.k ) strokes.push({ box: ab, a: [(ab.x0 + ab.x1) / 2, (ab.y0 + ab.y1) / 2], b: null, path: null, id: o.id });
  S.rev = Model.nextRev(); editedHere = true;
  scheduleBake(); scheduleSave(); tell("edited");
  Editor.refreshOverlay(box);
  if ( carryOf(o.id) && !Cine.isPending(o.id) ) Carry.play({ objId: o.id, tk: o.tk, start: performance.now(), k: 1, delay: 0, geo: carryGeo(), real: true });   // (redone: the token is carried again; a staged stroke waits for its show)
  else if ( carryOf(o.id) ) Carry.expect(o.id, o.tk, true);
  return true;
}

/** Undo: the last stroke object goes; everything painted before it stays exactly as it was. */
export function undoLast() {
  if ( !S?.objects?.length ) return false;
  // (a preset's strokes are the preset's: its own undo takes the whole firing back - scripts/presets; the brush's undo skips them)
  const i = Timed.lastUndoable(S.objects);
  if ( i < 0 ) return false;
  const gone = S.objects[i];
  S.dropOk?.add(gone.id);                                           // on purpose (several undos within one save pause: each one)
  redoStack.push({ S, o: gone });                                   // (Ctrl+Shift+Z / Ctrl+Y: redoLast; a new stroke empties it)
  if ( redoStack.length > 100 ) redoStack.shift();
  S.objects = i === S.objects.length - 1 ? S.objects.slice(0, -1) : S.objects.filter((_, k) => k !== i);
  if ( gone.tk ) Carry.undo(gone.tk, gone.id);                       // (a carried token goes back to where it was grabbed)
  Model.compositeBox(S, { x0: gone.x0, y0: gone.y0, x1: gone.x0 + gone.w - 1, y1: gone.y0 + gone.h - 1 });     // (only its box changes)
  edited(null);
  Editor.refreshOverlay({ x0: gone.x0, y0: gone.y0, x1: gone.x0 + gone.w - 1, y1: gone.y0 + gone.h - 1 });
  return true;
}

/**
 * Take strokes away by id (GM; a preset's undo): they go from the state and the next save; on every client their areas fade out (a
 * preset's stroke dissolves pixel by pixel, display.dropsOut), what lies under them stays as it was. A carried token goes back. -> how many.
 */
export function removeStrokes(ids) {
  if ( !S || !game.user.isGM ) return 0;
  const want = new Set(Array.isArray(ids) ? ids : [ids]);
  const gone = (S.objects ?? []).filter((o) => want.has(o.id));
  if ( !gone.length ) return 0;
  for ( const o of gone ) {
    S.dropOk?.add(o.id);                                            // on purpose: the save deletes them (no snapshot)
    if ( o.tk ) Carry.undo(o.tk, o.id);
    clearTimeout(timedTimers.get(o.id)); timedTimers.delete(o.id);
  }
  S.objects = S.objects.filter((o) => !want.has(o.id));
  for ( const o of gone ) Model.compositeBox(S, { x0: o.x0, y0: o.y0, x1: o.x0 + o.w - 1, y1: o.y0 + o.h - 1 });
  edited(null);
  Editor.refreshOverlay();
  return gone.length;
}

/**
 * Paint one stroke from code (GM; scripts/presets): `discs` [[x, y, r, level?], ...] (scene px) and/or `mask` (a full-grid byte mask
 * of the scene's state, levels as the brush writes them), `type`, `level` (the discs' default), `cause`, `path` [[x, y, ms], ...]
 * (scene px; kept: the entry runs along it), `pr` its own look, `at` its entry start on the shared clock, `ps` its firing, `id` its
 * own id, `a` / `b` its start / end (scene px). The save follows as for a brush stroke (saveNow to write it at once). -> its id, or null.
 */
export function paintStroke({ discs = null, mask = null, type = "blast", level = 2, cause = 0, path = null, pr = null, at = null, ps = null, id = null, a = null, b = null } = {}) {
  if ( !game.user.isGM || !canvas.scene ) return null;
  const s = ensureState();
  const t = typeof type === "string" ? Math.max(0, Model.TYPES.indexOf(type)) : (type | 0) & 7;
  const buf = { mask: new Uint8Array(s.mw * s.mh), mw: s.mw, mh: s.mh, mpx: s.mpx };
  let box = null;
  const grow = (q) => { if ( q ) box = box ? { x0: Math.min(box.x0, q.x0), y0: Math.min(box.y0, q.y0), x1: Math.max(box.x1, q.x1), y1: Math.max(box.y1, q.y1) } : q; };
  if ( mask instanceof Uint8Array && mask.length === buf.mask.length ) {
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for ( let i = 0; i < mask.length; i++ ) if ( mask[i] & 3 ) { buf.mask[i] = mask[i]; const x = i % s.mw, y = (i - x) / s.mw; if ( x < x0 ) x0 = x; if ( x > x1 ) x1 = x; if ( y < y0 ) y0 = y; if ( y > y1 ) y1 = y; }
    if ( x1 >= 0 ) grow({ x0, y0, x1, y1 });
  }
  for ( const d of Array.isArray(discs) ? discs : [] ) {
    const [x, y, r, lv] = d ?? [];
    if ( ![x, y, r].every(Number.isFinite) || r <= 0 ) continue;
    grow(Model.stamp(buf, x, y, r, { mode: "raise", level: Math.max(1, Math.min(3, Math.round(Number.isFinite(lv) ? lv : level))), type: t }));
  }
  if ( !box ) return null;
  const pts = Array.isArray(path) ? path.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [p[0], p[1], Number.isFinite(p[2]) ? p[2] : 0]) : [];
  const pt = (p) => (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? { x: p[0], y: p[1] } : p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null);
  const A = pt(a) ?? (pts.length ? { x: pts[0][0], y: pts[0][1] } : null), B = pt(b) ?? (pts.length > 1 ? { x: pts.at(-1)[0], y: pts.at(-1)[1] } : null);
  const n = S.objects.length;
  edited(box, { id, buf: buf.mask, erase: false, type: t, cause: Model.causeOf(cause), a: A, b: B, path: pts.length > 1 ? pts : null, keepPath: pts.length > 1,
    pr: pr && typeof pr === "object" ? pr : undefined, at, ps });
  Editor.refreshOverlay();
  return S.objects.length > n ? S.objects.at(-1).id : null;
}

/** Everyone sees every piece break again, at the same moment. */
export async function detonate() {
  if ( !S || !game.user.isGM ) return;
  S.blast = { id: foundry.utils.randomID(), t: now() + 350, box: null };
  await save();
  maybeBlast();
}

let saveFor = null;                  // the scene a pending save belongs to
function scheduleSave(ms = 700) {
  clearTimeout(saveTimer);
  saveFor = canvas.scene;
  saveTimer = setTimeout(() => { saveTimer = 0; save(); }, ms);
}

/** A save still pending (a scene switch within the pause, the page going away): written now, to the scene it belongs to. */
function flushSave() {
  if ( !saveTimer || !S || !game.user.isGM || !saveFor ) return;
  clearTimeout(saveTimer); saveTimer = 0;
  const scene = saveFor, upd = Store.flagUpdate(S, scene);
  saveFor = null;
  if ( !Object.keys(upd).length ) return;
  savesInFlight++;
  const St = S;
  scene.update(upd).then(() => Store.committed(St, upd), (err) => console.warn(`${MODULE_ID} | destruction: could not save`, err)).finally(() => { savesInFlight = Math.max(0, savesInFlight - 1); });
}

export async function save(extra = null) {
  if ( !S || !game.user.isGM || !canvas.scene ) return;
  clearTimeout(saveTimer); saveTimer = 0;
  // (`extra`: other keys written in the SAME update - a preset firing writes its fire strokes, its record and its damage at once)
  const St = S, mine = Store.flagUpdate(S, canvas.scene), upd = extra ? { ...mine, ...extra } : mine;
  if ( !Object.keys(upd).length ) return;                            // nothing changed: no write
  savesInFlight++;
  try { await canvas.scene.update(upd); Store.committed(St, mine); } finally { savesInFlight = Math.max(0, savesInFlight - 1); }
  if ( Store.snapshotIn(upd) ) integrity(canvas.scene);               // a drop nobody asked for: say it (the snapshot is in the scene)
}

/* ---------------------------------------------------------------- API */

/**
 * Bring back strokes kept in the scene: `from` "v3" (the snapshot taken before a save dropped strokes nobody undid), "v2" (the copy
 * of the layout-2 array, written once with the scene's first layout-3 save) or "auto" (the snapshot when there is one). "merge"
 * (default): every kept stroke the scene lacks comes back after the strokes there are (nothing current is touched); "replace": the
 * scene's strokes become exactly the kept ones (strokes painted since are dropped - use only on purpose). Returns how many came back.
 */
export async function restoreBackup({ mode = "merge", from = "auto" } = {}) {
  if ( !game.user.isGM || !canvas.scene ) return 0;
  const s = ensureState(), back = Store.backupObjects(canvas.scene, s, from);
  if ( !back?.length ) { ui.notifications.warn(game.i18n.localize("MOINENMAPS.Destr.noBackup")); return 0; }
  const replace = mode === "replace";
  const have = new Set((replace ? [] : s.objects).map((o) => o.id));
  const add = back.filter((o) => !have.has(o.id));
  if ( replace ) for ( const o of s.objects ) s.dropOk?.add(o.id);
  else { let next = Model.nextSeq(s); for ( const o of add ) o.s = next++; }     // after the strokes there are, in their own order
  s.objects = replace ? add : [...s.objects, ...add];
  Model.composite(s); s.rev = Model.nextRev();
  editedHere = true;
  await save();
  integrity(canvas.scene);
  rebake(); Editor.refreshOverlay(); tell("edited");
  return add.length;
}

/** What a scene keeps (see restoreBackup): { v2: { at, n, ids }, v3: { at, n, gone } } (null where there is none). */
function backups(scene = canvas.scene) {
  const F = scene?.flags?.[MODULE_ID] ?? {}, B2 = F[Store.BACKUP], B3 = F[Store.SNAPSHOT];
  return { v2: B2 ? { at: B2.at, n: B2.n, ids: (B2.o ?? []).map((o) => o?.id) } : null, v3: B3 ? { at: B3.at, n: B3.n, gone: B3.gone ?? [] } : null };
}

/* ---------------------------------------------------------------- CINEMATIC: putting a staged stroke on screen (cinematic.mjs decides when) */

/** One area of a staged stroke enters: the entry the stroke would have had live (its origin and heading kept in `cin`), starting at `p.start` (performance.now ms, usually in the future). */
function cineEnter(g, p) {
  const dirOn = followsPath(g.objId);
  cineNow = g.objId; realCarry = p.real ? g.objId : null;
  try { display.enter(g, { start: p.start, o: dirOn ? p.o ?? null : null, dir: dirOn ? p.d ?? null : null, under: [], simul: !dirOn, path: dirOn ? pathOfObj(g.objId) : null, spine: g.info.type === "gash" ? pathOfObj(g.objId) : null }); display.settleIdle(g); }
  finally { cineNow = null; realCarry = null; }
}
/** Pass 2 of the same sheet: what the last pass was given, shown again (a stroke that was held is shown now, one that is held now is taken off). */
function cineShow() {
  if ( !lastShow || !S || !display ) return;
  const go = () => {
    if ( !S || !lastShow || !display ) return;
    showRecs(lastShow.want, lastShow.objs, [], shownMask ?? lastShow.mask, false, true);
    tellShown();
    const t = performance.now();
    for ( const [id, p] of cinePlays ) if ( display.order.some((g) => g.objId === id) || p.until < t ) cinePlays.delete(id);
    scheduleComposite(4000);
  };
  const dry = needPixels(lastShow.want);
  if ( dry.length ) Promise.all(dry.map(hydrate)).then(go); else go();
}
/** Stroke `id` goes on screen with the entry `play` ({ start, o, d, real }); one already on screen (the GM's preview) plays it again. -> is it on screen. */
function cineReveal(id, play) {
  if ( !display || !S ) return false;
  const have = display.order.filter((g) => g.objId === id);
  if ( have.length ) { for ( const g of have ) cineEnter(g, play); return true; }
  cinePlays.set(id, { ...play, until: performance.now() + 20000 });
  cineShow();
  return display.order.some((g) => g.objId === id);
}
/** What is held changed (preview, mode, a stroke played elsewhere, kill switch): the display follows, if the strokes are the same as at the last pass. */
function cineRefresh() {
  if ( !lastShow || !S || !display ) return;
  const ids = S.objects.filter((o) => !o.k).map((o) => o.id).join();
  if ( ids !== lastShow.ids ) return;                         // (another pass is on its way and shows them)
  const hs = S.objects.filter((o) => !o.k && held(o)).map((o) => o.id).join();
  if ( hs !== lastShow.held ) cineShow();
}

/**
 * READ-ONLY view for a module that drapes the damage over a depth map (moinens-map-parallax, its dev/destruction.md). Versioned:
 * the display's inside may change, these answers keep their meaning. Nothing here changes what moinen-maps does.
 * - layers(): { objs, fx } the damage layer (sortLayer 247) and the entries' effects layer (249), or null;
 * - bounds(view?): scene px rect holding everything `objs` draws (of the areas meeting the scene px rect `view`), or null;
 * - entering(): an entry is playing or waiting to (its effects are in `fx`);
 * - holes(): the mask on screen { mask (bytes as model.mjs), mw, mh, mpx, ox, oy (scene px of cell 0), rev, start (performance.now
 *   ms of the latest entry start, 0: none) }, or null. Changes are told by Hooks "moinenMapsDepthLink" ("shown").
 */
const depthLink = Object.freeze({
  v: 1,
  layers: () => (display && !display.objs?.destroyed ? { objs: display.objs, fx: display.fx } : null),
  bounds: (view = null) => display?.depthBounds(view) ?? null,
  entering: () => !!display?.isEntering(),
  holes: () => {
    if ( !S || !shownMask || shownMask.length !== S.mw * S.mh ) return null;
    const o = origin();
    return { mask: shownMask, mw: S.mw, mh: S.mh, mpx: S.mpx, ox: o.x, oy: o.y, rev: shownRev, start: display?.entryStart() ?? 0 };
  }
});

export const destructionApi = {
  depthLink,
  cinematic: Cine._api,
  /** The scene's cinematic block, changed by a partial ({ mode, preview, preset, over }); a live setting: nothing is baked. */
  setCinematic: (patch) => setParams({ cinematic: { ...Cin.sanitize(S?.params?.cinematic), ...patch } }),
  /** Substrates (substrate.mjs): how many strokes were swapped in silently because older damage under them changed. */
  substrate: () => ({ ...depStats }),
  backup: () => backups(),
  restoreBackup,
  /** Switch the GM's tool: "paint" | "erase" | null. */
  activate: (m = "paint") => Editor.setMode(m),
  deactivate: () => Editor.setMode(null),
  mode: () => Editor.getMode(),
  brush: () => Editor.brush(),
  setBrush: async ({ size, level, type, cause } = {}) => {
    if ( size !== undefined ) await game.settings.set(MODULE_ID, "destrBrush", size);
    if ( level !== undefined ) await game.settings.set(MODULE_ID, "destrLevel", level);
    if ( type !== undefined ) await game.settings.set(MODULE_ID, "destrType", typeof type === "string" ? Model.TYPES.indexOf(type) : type);
    if ( cause !== undefined ) await game.settings.set(MODULE_ID, "destrCause", Model.causeOf(cause));
  },
  /** Paint a disc from a macro (scene coordinates, radius in scene pixels); `cause` a name or index (0 / omitted: the scene default). */
  paint(x, y, radius, { level = 3, type = "blast", erase = false, cause = 0 } = {}) {
    if ( !game.user.isGM ) return false;
    const s = ensureState();
    const t = typeof type === "string" ? Math.max(0, Model.TYPES.indexOf(type)) : type;
    const buf = { mask: new Uint8Array(s.mw * s.mh), mw: s.mw, mh: s.mh, mpx: s.mpx };
    const box = Model.stamp(buf, x, y, radius, { mode: "raise", level: erase ? 1 : level, type: t });
    if ( box ) { edited(box, { buf: buf.mask, erase, type: t, cause: Model.causeOf(cause), a: { x, y }, b: null }); Editor.refreshOverlay(); }
    return !!box;
  },
  /** The cause of a painted stroke (by its id; see state().o); only that stroke bakes again. */
  setCause: (id, cause) => setObjectCause(id, cause),
  /** Pin the current Look settings on strokes (ids; null: all): the one way existing strokes take a new setting. */
  applyParams: (ids = null) => applyParams(ids),
  /** Undo / redo the last stroke (the editor's Ctrl+Z, Ctrl+Shift+Z / Ctrl+Y). */
  undo: () => undoLast(), redo: () => redoLast(),
  /** Presets (scripts/presets, timed-core.mjs): paint a stroke from code (its entry at `at` on the shared clock, `ps` its firing), take strokes away with a fade, write now. */
  paintStroke: (spec) => paintStroke(spec), removeStrokes: (ids) => removeStrokes(ids), saveNow: (extra = null) => save(extra),
  setParams, newVariation, setEnabled, clear: clearAll, detonate, save,
  /** Bake again; `{ force: true }` ignores the cache and the published file (determinism check). */
  rebake: ({ force = false } = {}) => rebake({ awaitPublish: false, force }),
  /** Rebake all: the strokes in an older look baked again with the current code, in the background (rebakeStrokes); `ids`: some only. */
  rebakeAll: (ids = null) => { Trace.event("rebake-all"); return rebakeStrokes(ids); },
  rebakePause: (p = true) => rebakePause(p), rebakeCancel: () => rebakeCancel(),
  /** "Bake now": after the loop breaker paused this client (status.paused), bake and publish again. */
  bakeNow: () => { breaker.reset(); bakeFail = null; Object.assign(status, { paused: false, error: "" }); shownKey = ""; Trace.event("bake-now"); return rebake({ awaitPublish: false }); },
  state: () => S ? Model.encode(S) : null,
  // (records that let go of their pixels count by their chunk id - a hash of the same pixels and rows)
  status: (o) => { if ( lastRecs && !status.hash && !o?.fast && !status.baking && !status.rebake ) status.hash = lastRecs.some((r) => r.sprites.lean || r.shell) ? `c${Chunks.hashStr(lastRecs.map((r) => r.sprites.lean || r.shell ? r.id : Chunks.recordsHash([r])).join(","))}` : Chunks.recordsHash(lastRecs); return { ...status, key: shownKey, baked: S?.baked ?? null, inflight }; },
  /** Streaming counters (requests, bytes, IndexedDB hits, uploads) and the chunk store's GC, for tests. */
  /** (bench) the pixels the records hold, in Mpx of RGBA (x4 bytes): by map, and the stream's memory. */
  memory: () => {
    const px = (list) => { const seen = new Set(); let n = 0; for ( const sp of list ) for ( const s of sp ) { if ( !s.img || seen.has(s.img) ) continue; seen.add(s.img); n += s.w * s.h; } return Math.round(n / 1e5) / 10; };
    return { recs: px([...recs.values()].map((r) => r.sprites)), plain: px([...plainRecs.values()]), shown: px([...shownRecs.values()].map((r) => r.sprites)), stale: px([...staleRecs.values()].map((r) => r.sprites)), counts: [recs.size, plainRecs.size, shownRecs.size, staleRecs.size], net: Net.debug() };
  },
  net: { reveal: () => ({ ...Reveal.stats }), trace: Trace.report, film: Trace.showFilm, stats: () => ({ ...Net.stats }), reset: Net.resetStats, debug: Net.debug, gc: (opts) => canvas.scene && Net.collectGarbage(canvas.scene.id, opts) },
  /** Every area enters again, locally. */
  // (the display asks for the pixels it lacks itself: an entry waits up to 150 ms for them - display.waitPixels)
  replay: () => (display?.pixelSource ? Promise.resolve((display.askPixelsAhead?.(), display.detonate(performance.now()))) : pixelsForEntries().then(() => display?.detonate(performance.now()))),
  display: () => display,
  /** Tests: every area shown as a shell and the record behind it (composite.mjs; the composite harness). */
  shells: () => [...(display?.groups.values() ?? [])].filter((g) => g.shell).map((g) => { const r = shownRecs.get(g.objId);
    return { hash: g.hash, obj: g.objId, inRecs: [...recs.values()].filter((q) => q.objId === g.objId).map((q) => (q === r ? "=" : "") + (q.shell ? "shell" : q.sprites.lean ? "lean" : "px")).join(","), rec: r ? { has: Array.isArray(r.shell) ? r.shell.some((a) => a.h === g.hash) : null, hs: Array.isArray(r.shell) ? r.shell.map((a) => a.h).slice(0, 3) : null, shell: !!r.shell, lean: !!r.sprites?.lean, hydrating: !!r.hydrating, id: r.id ?? null, n: r.sprites?.length ?? 0 } : null }; }),
  TYPES: Model.TYPES, MATERIALS: Model.MATERIALS, CAUSES: Model.CAUSES
};

/** The Damage panel's buttons (section.mjs). */
export const bakeNow = () => destructionApi.bakeNow();
export const rebakeAll = (ids = null) => destructionApi.rebakeAll(ids);

export function registerDestruction() {
  moduleApi.destruction = destructionApi;
  Carry.registerCarry();
  Editor.bindHost({ state: () => S, ensureState, edited, undo: undoLast, redo: redoLast });
  Cine.bind({ state: () => S, display: () => display, save, now, tell, reveal: cineReveal, refresh: cineRefresh,
    moved: () => { if ( S ) S.rev = Model.nextRev(); editedHere = true; },
    geo: () => { const r = Model.sceneRect(); return { ap: S.ap, K: Model.K, ox: r.x, oy: r.y }; } });
  Cine.register();
  Hooks.once("init", () => Editor.registerEditorSettings(() => tell("brush")));
  Hooks.once("init", () => game.settings.register(MODULE_ID, "destrRebake", {
    name: "MOINENMAPS.Destr.rebakeSetting", hint: "MOINENMAPS.Destr.rebakeSettingHint", scope: "client", config: true, type: String, default: "background",
    choices: { background: "MOINENMAPS.Destr.rebake.background", ask: "MOINENMAPS.Destr.rebake.ask", now: "MOINENMAPS.Destr.rebake.now" }
  }));
  Hooks.once("init", () => game.settings.register(MODULE_ID, "destrThreads", {
    name: "MOINENMAPS.Destr.threadsSetting", hint: "MOINENMAPS.Destr.threadsSettingHint", scope: "client", config: true, type: String, default: "auto",
    choices: Object.fromEntries([["auto", "MOINENMAPS.Destr.threadsAuto"], ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [String(n), String(n)])])
  }));
  Hooks.on("canvasReady", onCanvasReady);
  Hooks.on("canvasTearDown", teardown);
  Hooks.on("updateScene", onUpdateScene);
  Hooks.once("ready", () => { const m = game.modules.get(MODULE_ID); if ( m ) { m.api ??= moduleApi; m.api.destruction ??= destructionApi; } Store.dropOldCache(); Composite.D.flood = destructionApi.flood ?? null; });
  Composite.registerSetting();
  window.addEventListener("beforeunload", () => { flushSave(); disposeBaker(); });
  document.addEventListener("visibilitychange", () => { if ( document.visibilityState === "hidden" ) flushSave(); });
}
