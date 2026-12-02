import { MODULE_ID } from "../config.mjs";
import * as Model from "./model.mjs";
import { META_FIELDS, CORE_VERSION } from "./core.mjs";
import * as Net from "../net/stream.mjs";
import * as Trace from "../net/trace.mjs";
import * as Policy from "./bake-policy.mjs";
import { perfLow } from "../perf-mode.mjs";
import { seedKnown } from "../water/publish.mjs";
import { groundKey } from "./source.mjs";
import * as Store from "./store.mjs";
import { setChanged, syncMap } from "../flag-diff.mjs";
import { isActiveGM } from "../util/writer.mjs";
import { ageOf } from "../shared-clock.mjs";
import { tagged } from "../own-write.mjs";
import { POST_BYTES, S, SHOW_PX, breaker, depStats, display, dry, editedHere, entryLog, freeAtlases, gen, hydrate, inflight, netAbort, netStart, now, objectsIn, onScreen, prioritise, rebake, recs, reshow, scheduleComposite, scheduleSettleRedraw, shownKey, shownRecs, status, tell } from "./destruction.mjs";
import { save } from "./edit-io.mjs";

/*
 * Split from destruction.mjs (cleanup C7, MM-22): the GM's publish of the baked strokes (encode, upload, manifest), the warm refresh of a
 * client already on the scene, the bake lanes and the idle Rebake. Its state is its own; destruction.mjs (the scene's state and the bake
 * run) re-exports its public names and resets it on teardown (stopPublish).
 */

/* ---------------------------------------------------------------- publishing the chunks (GM) */

/**
 * A moment after a bake is on screen (sooner for a small edit): the strokes the manifest does not name yet are encoded in the codec
 * worker (in parallel with the next bake), uploaded (only what the server lacks, a few at a time) and named in the manifest together
 * with the entries that played since. One run at a time; a run asked for meanwhile follows it.
 */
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
  const M = Store.manifestOf(S), scene = canvas.scene, bg = groundKey();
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
  const M = Store.manifestOf(S), scene = canvas.scene, bg = groundKey(), base = Store.baseKey(scene, S, bg);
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
  netStart();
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

let persistTimer = 0, persisting = null, persistAgain = false, publishBackoff = 0, publishRetryAt = 0;
/** (teardown) the publish's, the idle Rebake's and the warm refresh's timers and state */
function stopPublish() {
  for ( const t of [persistTimer, partialTimer, idleTimer, warmTimer, warmHold] ) clearTimeout(t);
  warmTimer = warmHold = 0; persisting = null; publishBackoff = 0; publishRetryAt = 0; persistTimer = 0; partialTimer = 0; persistAgain = false;
}

/**
 * PARTIAL PUBLISH (ultra soak, MEMORY + late join): while strokes keep coming faster than they bake, a pass never ends complete, the
 * manifest was never written and every record baked here kept its pixels (and its areas their atlases) until the fight stopped: ~2 MB a
 * stroke, and a player joining then baked all of it himself. A partial publish names the chunks of the strokes on screen now and keeps
 * the stored entries of the others; the manifest's key stays the stored one (it is not the whole state), so the full publish follows
 * as before once a pass completes. At most every PARTIAL_MS. `CONFIG.moinenMaps.noPartialPublish = true`: off (A/B).
 */
const PARTIAL_MS = 4000;
let partialTimer = 0;
function schedulePartial() {
  if ( partialTimer || globalThis.CONFIG?.moinenMaps?.noPartialPublish ) return;
  partialTimer = setTimeout(() => { partialTimer = 0; persist({ partial: true }); }, Math.max(PARTIAL_MS, publishRetryAt - Date.now()));
}

function schedulePersist(fresh = 0) {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => { persistTimer = 0; persist(); }, Math.max(fresh <= 2 ? 300 : 900, publishRetryAt - Date.now()));
}

async function persist({ partial = false } = {}) {
  if ( persisting ) { if ( !partial ) persistAgain = true; else schedulePartial(); return; }
  // one GM publishes: the one who painted here, or the active GM (two GMs never race on the files and the flag)
  if ( !S || !canvas.scene || !game.user.isGM || !(editedHere || isActiveGM()) ) return;
  persisting = persistOnce(partial).finally(() => { persisting = null; if ( persistAgain ) { persistAgain = false; schedulePersist(0); } });
  return persisting;
}

async function persistOnce(partialAsked = false) {
  const my = gen, scene = canvas.scene, bg = groundKey();
  const base = Store.baseKey(scene, S, bg), key = Store.makeKey(scene, S, bg);
  // not all on screen yet: the bake that completes it asks again (a partial publish - schedulePartial - names what is there)
  const partial = shownKey !== key;
  // (a complete pass's publish that a newer stroke overtook - the usual case in a long fight: the partial one names what is there)
  if ( partial && !partialAsked ) { if ( !status.rebake ) schedulePartial(); return; }
  // (a manifest of 0.4.1 with the same settings counts as the same: its entries stay, rewritten with the version they were baked at)
  const M = Store.manifestOf(S), dir = Net.chunkDir(scene.id), same = M?.dir === dir && Store.sameBase(M.base, base, Store.legacyBaseKey(scene, S, bg));
  // (partial: a stroke not on screen keeps its stored entry - only one of this folder and these settings: another's names other chunks)
  const keepOld = (id) => { if ( same && typeof M.c[id] === "string" ) c[id] = M.c[id]; };
  // (versions no longer decide who may publish: every entry carries the version it was baked with, and an entry is only replaced by a
  // record of the same stroke baked with a newer version, or by a changed stroke - never downgraded)
  seedKnown(scene);
  const c = {}, todo = [], FS = Store.sigsOf(S);
  for ( const [index, o] of S.objects.entries() ) {
    if ( o.k ) continue;
    const sig = FS[index].sig, r = recs.get(`${base}|${o.id}|${sig}`);
    // should not happen once complete (a later run publishes); partial: the stored entry stays as it is
    if ( !r ) { if ( !partial ) return; keepOld(o.id); continue; }
    // (partial: only what is on screen now - a record baked for a pass not shown yet waits)
    if ( partial && shownRecs.get(o.id) !== r ) { keepOld(o.id); continue; }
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
  if ( !todo.length && same && !stale.length && Object.keys(c).every((id) => M.c[id] === c[id]) && (M.key === key || partial) ) return;
  if ( !breaker.hit("publish", partial ? `partial:${key}:${todo.map((q) => q.o.id).join()}` : key) ) { pauseBaking("publish", "manifest keeps changing"); return; }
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
    if ( my !== gen || !S ) return;
    freeAtlases();                                   // (the areas of the strokes that have a chunk now let go of their atlases)
    // every chunk this pass encoded is the one its entry names (a Rebake all of what nothing changed): the manifest is not written again
    // (its `at` alone would reach every client as an echo; entries that played since still go out)
    if ( same && !stale.length && M.key === key && Object.keys(M.c).length === Object.keys(c).length && Object.keys(c).every((id) => M.c[id] === c[id]) && ![...entryLog.values()].some((e) => !e.t) ) {
      publishBackoff = 0; publishRetryAt = 0;
      Trace.event("publish-same", { n: todo.length });
      tell("status");
      return;
    }
    // (partial: the stored key stays - it names the state the manifest was complete for; the full publish writes the key of the moment)
    const baked = { v: 2, dir, base, key: partial ? (same ? M.key : "") : key, at: now(), c, path: null, metaRows: null };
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
    await scene.update(upd, tagged());
    if ( my !== gen || !S ) return;   // the scene changed meanwhile: this manifest is the old scene's, never the new one's
    S.baked = { ...baked, c };
    Store.baseMain(S, "entries");                    // (written here, outside flagUpdate)
    publishBackoff = 0; publishRetryAt = 0;
    Net.scheduleGc(scene.id);
    if ( !partial ) scheduleComposite(800);      // (soon: players whose shells lost their bands with this change take the new composite)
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
  const my = gen, scene = canvas.scene, base = Store.baseKey(scene, S, groundKey()), FS = Store.sigsOf(S), dir = Net.chunkDir(scene.id);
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
    if ( my === gen ) freeAtlases();
  } catch ( err ) { console.warn(`${MODULE_ID} | destruction: a Rebake pass could not be stored early (the publish does it)`, err); for ( const q of todo ) if ( q.r.id && !Net.known(dir).has(q.r.id) ) q.r.id = null; }
}

// (for destruction.mjs and its other parts)
export { warmRun, warmTimer, warmHold, warmSince, scheduleIdleRebake, pauseBaking, persistTimer, persisting, persistAgain, publishBackoff, publishRetryAt, stopPublish, schedulePartial, schedulePersist, flushRebaked };
