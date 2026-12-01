import { MODULE_ID } from "../config.mjs";
import { api as moduleApi } from "../attrs.mjs";
import { sharedNow, serverUptime } from "../shared-clock.mjs";
import * as Cin from "../destruction/cinematic-core.mjs";
import * as Dir from "./core.mjs";
import { standInShot } from "./standin-core.mjs";
import { Screen, clientOpts, clientGet } from "./stage.mjs";
import * as Ov from "./overlay.mjs";
import { PAGE } from "../own-write.mjs";
import { syncLib } from "../sync-local.mjs";
import { T } from "../util/i18n.mjs";
import { onWorldSetting } from "../setting-cache.mjs";
import { listen, sendTo } from "../net/socket.mjs";

/**
 * THE DIRECTOR (runtime): events -> shots -> every client's screen.
 *
 *  - EVENTS come from the module's own features (sources.mjs), from other modules (api.director.emit / the hook below) and from the
 *    GM's bar ("cut to"). They go to the LEADER (the active GM; with no GM online the first active user), whose Queue (core.mjs) merges
 *    events close in time and place, ranks them, keeps cooldowns and the rest between take-overs, and plans SHOTS.
 *  - A SHOT record goes to every client over the module socket with its start on the SHARED clock (shared-clock.mjs), so all of them
 *    play it at the same moment; once sent nobody needs the leader any more (a GM who leaves mid-shot changes nothing).
 *  - Each client decides from what IT may see (core decide()): a player whose vision does not reach the place, or a shot of a hidden
 *    token / a GM-only thing, gets nothing; a busy player (dragging, measuring, panning) or one who chose "soft" gets the soft form.
 *  - A TAKE-OVER drives the shared screen engine (stage.mjs Screen, the old cinematic effects): bars, vignette, camera to the place,
 *    flash and shake on an impact, the caption, and the camera back to where the player had it. Esc or a click cuts it short (the camera
 *    returns); the wheel or a drag takes the camera (it stays where the player puts it).
 *  - The destruction show (cinematic.mjs) owns the screen while it plays: the director waits, and a shot on screen when it starts hands
 *    it its home view.
 * Hook "moinenMapsDirector" (kind, data): "event" (leader: an event entered the queue), "shot" (a client starts a shot: { shot, form }),
 * "end" ({ shot, form, why }), "skip", "state". Other modules may also CALL it: Hooks.callAll("moinenMapsDirector", "emit", event).
 * Kill switch: CONFIG.moinenMaps.noDirector = true (nothing is planned or played; the destruction show is not affected).
 * World switch "directorOn" (the GM: workspace section + bar), OFF by default (also in worlds that never touched it): while off nothing
 * is planned, sent or played (cut to included); only the GM's local test shot works. The destruction show never depends on it.
 */
export const HOOK = "moinenMapsDirector";
const SLACK = 450;                       // ms between planning a shot and its start (the socket has to reach everyone)
const CUE_AFTER = 2200;                  // ms a cued take-over stays on the result after its cue (a soft one a little longer)
const CUE_MAX = 4500;                    // ms after the camera arrived: a cue that has not landed by then lands anyway

/**
 * CUES: name -> (shot) => Promise (or a value) that resolves when THIS client reaches the shot's moment (e.g. "dice": the roll's 3D dice
 * have landed here). It may resolve with { impact: false } (no flash/shake: a miss). A source registers its cue on every client.
 */
const cues = new Map();
export function registerCue(name, fn) { if ( typeof name === "string" && typeof fn === "function" ) cues.set(name, fn); }

export const killed = () => !!globalThis.CONFIG?.moinenMaps?.noDirector;
const setting = (k) => { try { return clientGet(k); } catch { return undefined; } };   // (client settings through a cache: stage.mjs clientGet)
/** The GM's world switch (default off). */
export const isOn = () => setting("directorOn") === true;
/** GM: switch the director on / off for the world (on also drops an old "enabled: false" override so on means on). */
export async function setOn(on) {
  if ( !game.user.isGM ) return;
  if ( on ) { const b = Dir.sanitize(setting("director")); if ( b.over.enabled === false ) { delete b.over.enabled; await game.settings.set(MODULE_ID, "director", b); } }
  await game.settings.set(MODULE_ID, "directorOn", !!on);
}

/* ---------------------------------------------------------------- settings */

function registerSettings() {
  const D = (k) => `MOINENMAPS.Dir.set.${k}`;
  game.settings.register(MODULE_ID, "director", { scope: "world", config: false, type: Object, default: { v: 1, preset: "standard", over: {} }, onChange: () => { rCache = null; warmSoon(); tell("state"); } });
  game.settings.register(MODULE_ID, "directorOn", { scope: "world", config: false, type: Boolean, default: false, onChange: (v) => { if ( !v ) skipHere(null, "off"); else warmSoon(600); tell("state"); } });
  game.settings.register(MODULE_ID, "directorGm", { scope: "world", config: false, type: Object, default: { paused: false, k: 1 }, onChange: () => { warmSoon(); tell("state"); } });
  // ("camera": the recording client of moinens-obs-director; offered only while that module is on - it looks for this choice)
  const choices = { auto: D("modeAuto"), full: D("modeFull"), soft: D("modeSoft"), off: D("modeOff") };
  if ( obsOn() ) choices.camera = D("modeCamera");
  game.settings.register(MODULE_ID, "dirMode", {
    name: D("mode"), hint: D("modeHint"), scope: "client", config: true, type: String, default: "auto",
    choices, onChange: () => { warmSoon(); tell("state"); }
  });
  game.settings.register(MODULE_ID, "dirIntensity", {
    name: D("intensity"), hint: D("intensityHint"), scope: "client", config: true, type: Number, default: 1, range: { min: 0, max: 1, step: 0.05 }, onChange: () => { warmSoon(); tell("state"); }
  });
}

let rCache = null;
/** The director's resolved settings (world). */
export const R = () => (rCache ??= Dir.resolve(setting("director")));
export const gmState = () => ({ paused: false, k: 1, ...(setting("directorGm") ?? {}) });
/**
 * THE RECORDING CAMERA (moinens-obs-director, dev/maps-phase2.md): its shared marker, asked through that module's api (it also honours
 * its "enabled" switch). False when the module is off or absent: then nothing below changes anything.
 */
const OBS_ID = "moinens-obs-director";
const obsOn = () => !!game.modules?.get?.(OBS_ID)?.active;
export function isCamera(u = game.user) {
  if ( !u || !obsOn() ) return false;
  try { return !!game.modules.get(OBS_ID).api?.isCamera?.(u); } catch { return false; }
}
/** This client's mode: "full" | "soft" | "bar" (GM: only the bar's status line) | "off" | "camera" (the recording camera: take-overs only). */
export function myMode() {
  const m = setting("dirMode") ?? "auto";
  // ("camera" stands only on the recording client: anywhere else - or with the OBS module off - it is the full mode)
  if ( m === "camera" ) return isCamera() ? "camera" : "full";
  if ( m !== "auto" ) return m;
  if ( isCamera() ) return "camera";
  return game.user?.isGM ? "bar" : "full";
}
/** A mode that plays take-overs on this client (the full one, or the recording camera's). */
export const playsTakes = (m = myMode()) => m === "full" || m === "camera";
/** The look of the take-overs: a cinematic preset (shipped or the GM's own) resolved to values. */
function lookValues() {
  const users = Object.fromEntries(Object.entries(setting("cinUserPresets") ?? {}).map(([id, u]) => [id, u?.values ?? {}]));
  return Cin.resolve({ preset: R().look, over: {} }, users);
}

/** The look of a take-over on this client now (the combat stage's action camera plays with the same one): { look, reduced, k }. */
export function takeLook() {
  const reduced = !!clientOpts().reduced, k = Dir.intensity(Number(setting("dirIntensity")), Number(gmState().k));
  return { look: { ...lookHere(k, reduced), camMode: "frame", camHold: 0, camOn: true, fx: true }, reduced, k };
}
/** The take-over look on this client: the world's, or the broadcast look on the recording camera. */
function lookHere(k, reduced) {
  const l = Dir.lookFor(lookValues(), k, reduced);
  return myMode() === "camera" ? Dir.broadcastLook(l) : l;
}
export const zoomLocked = () => zoomHeld();

/* ---------------------------------------------------------------- the leader */

const queue = new Dir.Queue();
let pumpTimer = 0;
let showOn = false;                      // a destruction show owns the screen (moinenMapsCinematic start .. end)
const lastEvents = [];                   // the leader's last events (cut to: "the last event")

/**
 * THE LEADER (core pickLeader): on the players' scene (the active one), a visible tab, a GM, online the longest. Every client announces
 * its tab visibility and when it came online ("hi"; a new client asks the others with "hello"), so all of them pick the same one. When
 * the lead moves (a GM tabs away, goes to prepare another scene, a second GM), the old leader hands its queue over (pending events,
 * the cooldown / rest history, the last events for "cut to last"); a leader that just closed its tab cannot, the new one starts fresh.
 */
/**
 * Per TAB, not per user: the same user may have two pages open (two tabs, a second window). Each announces its own visibility under its
 * page id; a user counts as visible when any of its tabs is, and of the leader user's tabs only one acts (leadTab: a visible one,
 * then the one online longest) - the other sends its events to it like any other client. A tab closed without a word is dropped
 * after TAB_TTL while its user has more than one (those tabs announce themselves every TAB_BEAT).
 */
const tabs = new Map();                  // user id -> Map(page id -> { vis, since, at }) as each tab announced it
const TAB_TTL = 75000, TAB_BEAT = 25000;
function noteTab(uid, tab, vis, since) {
  let m = tabs.get(uid); if ( !m ) tabs.set(uid, m = new Map());
  m.set(typeof tab === "string" ? tab : "", { vis, since, at: Date.now() });
}
function liveTabs(uid) {
  const m = tabs.get(uid); if ( !m ) return [];
  const now = Date.now();
  if ( m.size > 1 ) for ( const [k, s] of [...m] ) if ( !(uid === game.user?.id && k === PAGE) && now - s.at > TAB_TTL ) m.delete(k);
  // this user's own tabs: alive = known to the moinen-sync page election (S1 pings them: a tab that crashed or froze goes in ~2-7 s, not
  // after TAB_TTL; stage 4). Its events would otherwise go to a dead leader tab for up to 75 s.
  if ( uid === game.user?.id && m.size > 1 ) {
    const alive = ownPages();
    if ( alive ) for ( const k of [...m.keys()] ) if ( k !== PAGE && !alive.has(k) ) m.delete(k);
  }
  return [...m].map(([tab, s]) => ({ tab, ...s }));
}
/** The ids of this user's live pages by the library's election (null: no election here, or it has not settled yet). */
function ownPages() {
  try {
    const pg = syncLib().page, el = pg.election;
    if ( !el || !el.decided ) return null;
    return new Set([pg.id, ...pg.peers().map((p) => p.id)]);
  } catch { return null; }
}
/** The users' states for the election: { vis: any tab visible, since: the earliest }. */
function userStates() {
  const out = new Map();
  for ( const uid of tabs.keys() ) {
    const l = liveTabs(uid); if ( !l.length ) continue;
    out.set(uid, { vis: l.some((s) => s.vis), since: Math.min(...l.map((s) => (Number.isFinite(s.since) ? s.since : Infinity))) });
  }
  return out;
}
/** Which of a user's tabs acts for it: a visible one first, then the one online longest, then the page id. */
function leadTab(uid) {
  const l = liveTabs(uid);
  const sn = (s) => (Number.isFinite(s.since) ? s.since : Infinity);
  l.sort((a, b) => (b.vis - a.vis) || (sn(a) - sn(b)) || (a.tab < b.tab ? -1 : a.tab > b.tab ? 1 : 0));
  return l[0]?.tab ?? null;
}
const me = { since: null, graceUntil: 0 };
let lastLeader = null, formerLeader = null;
// the handover this client waits for after the lead came to it: from the leader before it, ONE, within HANDOVER_MS - only that one
// is taken as the leader's own (a player who once stood in must not send "handovers" for the rest of the session that pass as a GM's)
let expectHandover = null;
const HANDOVER_MS = 10000;
const visNow = () => document.visibilityState !== "hidden";
export function leaderId() {
  // (`camera`: the recording camera never leads - every client reads the same marker of moinens-obs-director, so all agree)
  const users = (game.users?.contents ?? []).map((u) => ({ id: u.id, active: u.active, isGM: u.isGM, viewed: u.isSelf ? (canvas?.scene?.id ?? u.viewedScene ?? null) : (u.viewedScene ?? null), camera: isCamera(u) }));
  if ( game.user && me.since !== null ) noteTab(game.user.id, PAGE, visNow(), me.since);
  const scene = game.scenes?.active?.id ?? null, states = userStates();
  let id = Dir.pickLeader(users, { scene, states });
  // (a client that just came online leads only once it has heard the others, or when it is alone)
  if ( id === game.user?.id && performance.now() < me.graceUntil && users.some((u) => u.active && u.id !== id) ) {
    id = Dir.pickLeader(users.filter((u) => u.id !== game.user.id), { scene, states }) ?? id;
  }
  if ( id !== lastLeader ) {
    const was = lastLeader; lastLeader = id; formerLeader = was;
    expectHandover = was && id && id === game.user?.id ? { from: was, until: performance.now() + HANDOVER_MS } : null;
    onLeaderChange(was, id);
  }
  return id;
}
export const isLeader = () => !!game.user && leaderId() === game.user.id && (me.since === null || leadTab(game.user.id) === PAGE);
function announce(op = "hi") { if ( game.user ) sendTo({ t: "dir", op, vis: visNow(), since: me.since, tab: PAGE }); }
/** The lead moved: the old leader (this client) hands its queue to the new one. */
function onLeaderChange(was, now) {
  if ( !game.user || was !== game.user.id || !now || now === game.user.id ) return;
  // (a player standing in as leader never gets a GM-only event over the wire: a hidden token, a blind roll - as send() does for shots)
  const mine = game.users.get(now)?.isGM ? () => true : (e) => e?.who !== "gm";
  const q = { buckets: queue.buckets.flatMap((b) => b.events).filter(mine), history: queue.history.slice(-24), lastTake: queue.lastTake, busyUntil: queue.busyUntil, lastEvents: lastEvents.slice(-8).filter(mine) };
  clearTimeout(pumpTimer); pumpTimer = 0;
  queue.clear(); queue.history = []; queue.lastTake = null; queue.busyUntil = 0; lastEvents.length = 0;   // (the new leader has them now)
  try { sendTo({ t: "dir", op: "handover", q, to: now }, [now]); } catch ( err ) { console.warn(`${MODULE_ID} | director handover`, err); }
  Hooks.callAll(HOOK, "leader", { from: was, to: now });
}
/** The new leader takes the old one's queue (values checked: a player's client may send this too). */
function takeOver(q, sender) {
  if ( !q || typeof q !== "object" || !isLeader() ) return;
  // (the leader before me, once, just after the lead came here: its own events, lanes and all; any other non-GM sender: a player's)
  const expected = !!sender && expectHandover?.from === sender && performance.now() < expectHandover.until;
  if ( expectHandover?.from === sender ) expectHandover = null;
  // only the handover this client waits for (from the leader before it) or a GM's: any other (a player's macro) is dropped - its
  // busy time and history would hold the camera, its events would skip the player rate limit
  if ( !expected && !game.users.get(sender)?.isGM ) return;
  const now = sharedNow(), r = R(), gm = !!game.users.get(sender)?.isGM || expected;
  const okH = (h) => h && typeof h === "object" && Number.isFinite(h.x) && Number.isFinite(h.y) && Number.isFinite(h.end) && (h.form === "take" || h.form === "soft");
  if ( Array.isArray(q.history) ) {
    for ( const h of q.history.slice(-24) ) if ( okH(h) ) queue.history.push({ form: h.form, x: h.x, y: h.y, scene: typeof h.scene === "string" ? h.scene : null, end: Math.min(h.end, now + r.maxShot) });
    queue.history.sort((a, b) => a.end - b.end); while ( queue.history.length > 24 ) queue.history.shift();
  }
  if ( Number.isFinite(q.busyUntil) ) queue.busyUntil = Math.max(queue.busyUntil, Math.min(q.busyUntil, now + r.maxShot));
  const lt = q.lastTake;
  if ( lt && typeof lt === "object" && Number.isFinite(lt.end) && (!queue.lastTake || lt.end > queue.lastTake.end) ) {
    queue.lastTake = { x: Number(lt.x), y: Number(lt.y), end: Math.min(lt.end, now + r.maxShot), scene: typeof lt.scene === "string" ? lt.scene : null, lane: typeof lt.lane === "string" ? lt.lane : null, cued: !!lt.cued };
  }
  for ( const e of Array.isArray(q.lastEvents) ? q.lastEvents.slice(-8) : [] ) { const ev = Dir.normEvent(e, now); if ( ev ) lastEvents.push(gm ? ev : Dir.fromPlayer(ev)); }
  while ( lastEvents.length > 8 ) lastEvents.shift();
  for ( const e of Array.isArray(q.buckets) ? q.buckets.slice(0, 24) : [] ) {
    let ev = Dir.normEvent(e, now); if ( !ev ) continue;
    if ( !gm ) ev = Dir.fromPlayer(ev);
    const t0 = ev.t;
    enqueue(ev);
    if ( Number.isFinite(t0) && t0 <= now ) for ( const b of queue.buckets ) if ( b.events.includes(ev) && b.events.length === 1 ) b.t0 = t0;   // (it keeps its age: a stale one still goes stale)
  }
  schedulePump();
}
const grid = () => canvas?.dimensions?.size ?? canvas?.grid?.size ?? 100;

/**
 * Emit an event (any client, any module): { kind, weight 0..1, x, y | box {x0,y0,x1,y1} (scene px), tokens [ids], caption (string or
 * { key, data }), who ("all" | "gm"), force }. The leader queues it; another client sends it to the leader. Returns the normalised event.
 */
export function emit(e, { untrusted = false } = {}) {
  if ( killed() || !isOn() || !canvas?.scene ) return null;
  let ev = Dir.normEvent({ scene: canvas.scene.id, ...e }, sharedNow());
  if ( !ev ) return null;
  if ( untrusted && !game.user.isGM ) ev = Dir.fromPlayer(ev);          // (the API / the hook on a player's client: a request, not a command)
  if ( isLeader() ) enqueue(ev);
  else {
    const to = leaderId();
    // a GM-only event never goes to a player standing in as leader: a GM's forced cut (a hidden token) is planned here and sent to
    // the GMs only (send); anything else GM-only is not shown
    if ( to && ev.who === "gm" && !game.users.get(to)?.isGM ) { if ( game.user.isGM && ev.force ) planHere(ev); }
    else if ( to ) sendTo({ t: "dir", op: "event", ev, to }, [to]);   // (to the leader only)
  }
  return ev;
}
/** A GM's forced GM-only event while a player leads: one take-over planned on this client, played by the GMs only. */
function planHere(ev) {
  if ( killed() || !isOn() ) return;
  const now = sharedNow(), st = gmState();
  ev.t = now;
  lastEvents.push(ev); while ( lastEvents.length > 8 ) lastEvents.shift();
  const s = Dir.plan(ev, "take", R(), now + SLACK);
  s.k = Dir.clamp(Number(st.k ?? 1), 0, 1); s.by = game.user.id;
  send(s);
}
/** The public emit (api.director.emit, the "emit" hook): on a player's client the event is a request (core fromPlayer). */
export const apiEmit = (e) => emit(e, { untrusted: true });
function enqueue(ev) {
  if ( killed() || !isOn() || !ev ) return;
  const r = R();
  if ( !ev.force && (!r.enabled || !Dir.sourceOn(r, ev.kind)) ) return;
  if ( ev.who === "gm" && !game.users.some((u) => u.active && u.isGM) ) return;   // a GM-only thing with no GM online: nobody may watch it
  ev.t = sharedNow();                                      // (the leader's moment: the merge window counts from arrival)
  lastEvents.push(ev); while ( lastEvents.length > 8 ) lastEvents.shift();
  queue.push(ev, r, grid());
  Hooks.callAll(HOOK, "event", ev);
  if ( showOn && !ev.force ) { schedulePump(400); return; }
  schedulePump();
}
function schedulePump(ms = null) {
  clearTimeout(pumpTimer); pumpTimer = 0;
  if ( !queue.buckets.length ) return;
  const due = queue.due(R()), wait = ms ?? Math.max(0, due - sharedNow());
  pumpTimer = setTimeout(pump, Math.min(Math.max(16, wait), 1000));
}
function pump() {
  pumpTimer = 0;
  if ( !isLeader() || killed() || !isOn() ) { queue.clear(); return; }
  const now = sharedNow(), st = gmState();
  if ( showOn ) {                                          // the show owns the screen: forced cuts wait for it too; the rest goes stale
    queue.buckets = queue.buckets.filter((b) => now - b.t0 <= R().stale);
    schedulePump(400); return;
  }
  const shots = queue.pump(R(), { now: now + SLACK, paused: st.paused }, grid());
  for ( const s of shots ) { s.k = Dir.clamp(Number(st.k ?? 1), 0, 1); s.by = game.user.id; send(s); }
  if ( queue.buckets.length ) schedulePump(250);
}
function send(shot) {
  // a GM-only shot (a hidden token, a GM-only thing) never goes over the wire to a player: the server's custom socket honours
  // { recipients }, so it reaches only the other GMs online (none: it stays here)
  if ( shot.who === "gm" ) {
    const gms = game.users.filter((u) => u.active && u.isGM && u.id !== game.user.id).map((u) => u.id);
    if ( gms.length ) sendTo({ t: "dir", op: "shot", shot }, gms);
  } else sendTo({ t: "dir", op: "shot", shot });
  receive(shot);
}

/* ---------------------------------------------------------------- the socket */

/**
 * The module socket. The server adds the SENDER's user id: shots are taken only from a GM or from the leader (a player's macro cannot
 * play a shot on everyone's screen), "skip" only from a GM, and an event from a player is a request (core fromPlayer: no force, the
 * pause and the cooldowns apply), at most PLAYER_RATE of them per 10 s per player.
 */
const PLAYER_RATE = 8;
const rate = new Map();                  // player id -> [times]
function onSocket(msg, sender) {
  if ( !msg || msg.t !== "dir" ) return;
  const from = sender ? game.users?.get(sender) : null, gm = !!from?.isGM;
  if ( msg.op === "shot" ) {
    if ( gm ) receive(msg.shot);
    else if ( sender && sender === leaderId() ) { const s = fromStandIn(msg.shot, sender); if ( s ) receive(s); }   // (a player standing in as leader)
  }
  else if ( msg.op === "event" ) {
    if ( !isLeader() ) return;
    let ev = Dir.normEvent(msg.ev, sharedNow()); if ( !ev ) return;
    if ( !gm ) {
      const now = performance.now(), ts = (rate.get(sender) ?? []).filter((t) => now - t < 10000);
      if ( ts.length >= PLAYER_RATE ) return;
      ts.push(now); rate.set(sender, ts);
      ev = Dir.fromPlayer(ev);
    }
    enqueue(ev);
  }
  else if ( msg.op === "skip" ) { if ( gm ) skipHere(msg.id ?? null); }
  else if ( msg.op === "hi" || msg.op === "hello" ) {
    if ( sender ) noteTab(sender, msg.tab, msg.vis !== false, Number.isFinite(msg.since) ? msg.since : null);
    if ( msg.op === "hello" ) announce("hi");
    leaderId();
  }
  else if ( msg.op === "bye" ) { if ( sender && typeof msg.tab === "string" ) { tabs.get(sender)?.delete(msg.tab); leaderId(); tell("state"); } }
  else if ( msg.op === "handover" ) { if ( msg.to === game.user.id ) takeOver(msg.q, sender); }
}

/**
 * A shot from a PLAYER's client standing in as the leader (no GM on the players' scene): played only in the form a GM-less table needs
 * (standin-core: no GM-only, the GM's pause and intensity, ordinary timing, the director's own captions, lanes of this scene, the
 * queue's pace). A macro on that client cannot push forced take-overs with free captions to the others.
 */
const standInLog = new Map();            // sender id -> its recent shots here
function fromStandIn(shot, sender) {
  if ( !shot || typeof shot !== "object" ) return null;
  const lanes = new Set();
  for ( const c of game.combats ?? [] ) if ( c.started && (!c.scene || c.scene.id === canvas.scene?.id) ) lanes.add(`cbt-${c.id}`);
  if ( typeof shot.lane === "string" && shot.lane.startsWith("mv-") && canvas.scene?.tokens?.get(shot.lane.slice(3)) ) lanes.add(shot.lane);
  const log = standInLog.get(sender) ?? []; standInLog.set(sender, log);
  const st = gmState(), s = standInShot(shot, { now: sharedNow(), paused: !!st.paused, r: R(), lanes, log });
  if ( s ) s.k = Dir.clamp(Number(st.k ?? 1), 0, 1);
  return s;
}

/* ---------------------------------------------------------------- play handlers (sources that play their shots their own way) */

/**
 * A source may register a PLAY HANDLER and name it in its events (`play: { by: id, ... }`); every client then asks it, for those shots:
 *   check(shot, form) -> "none" | "soft" | null       only ever a downgrade: what THIS client may or need not see (e.g. "it is on my
 *                                                      screen already", "I moved it myself", "that token is not in my vision");
 *   drive(shot, api)  -> { stop(why) } | null         the camera of a take-over instead of the one framed move (api below);
 *   stay(shot) -> bool                                at its natural end the camera stays where the shot left it (no return);
 *   caption: false                                     no lower third on its take-overs (the source shows its own).
 */
const plays = new Map();
export function registerPlay(id, handler) { if ( typeof id === "string" && handler && typeof handler === "object" ) plays.set(id, handler); }
const playOf = (shot) => (shot?.play?.by ? plays.get(shot.play.by) ?? null : null);

/**
 * A STAGER (source-stage.mjs, the combat stage) may restyle a take-over on this client: stager(shot) -> null (not its shot) or a style
 * { check(form, playHandler) -> form (replaces the play handler's check), home (the view a cut returns to), barsLater (bars + vignette
 * wait for revealBars), drive(shot, api) -> controller | null (null: the play handler's drive / the framed move), stay, onHit() }.
 */
let stager = null;
export function registerStager(fn) { stager = typeof fn === "function" ? fn : null; }
/**
 * A VETO (source-stage.mjs: a fight a combat module frames itself): veto(shot) -> true = this shot does not play on this client at all
 * (no take-over, no marker, nothing on the GM's bar). Asked for every shot before anything else is decided.
 */
let veto = null;
export function registerVeto(fn) { veto = typeof fn === "function" ? fn : null; }
const vetoed = (shot) => { try { return !!veto?.(shot); } catch ( err ) { console.error(`${MODULE_ID} | director veto`, err); return false; } };
const styleOf = (shot) => { try { return stager?.(shot) ?? null; } catch ( err ) { console.error(`${MODULE_ID} | director stage`, err); return null; } };

/* ---------------------------------------------------------------- one client: playing shots */

let cur = null;                          // the take-over on screen here: { shot, form, timers, cap, onKey, onPtr, ... }
const softs = new Map();                 // soft shots on screen: id -> { mark, timer }
const seen = new Set();                  // shot ids played here (an echo or a duplicate never plays twice)
const waiting = new Map();               // shot id -> timer until its start
let last = null;                         // the last shot seen here (status)

function receive(shot) {
  if ( killed() || !isOn() || !Dir.validShot(shot) || seen.has(shot.id) || waiting.has(shot.id) ) return;
  if ( !canvas?.ready || shot.scene !== canvas.scene?.id ) return;
  const now = sharedNow();
  if ( now > Dir.shotEnd(shot) - 200 ) return;
  if ( shot.form === "take" && !shot.force ) { /* (nothing: the leader spaces the take-overs) */ }
  const t = setTimeout(() => { waiting.delete(shot.id); start(shot); }, Math.max(0, shot.t0 - now));
  waiting.set(shot.id, t);
}

/** What this client may see of a shot's place: its vision (token vision scenes), the tokens it names, the GM-only flag. */
export function canSee(shot) {
  if ( game.user.isGM ) return true;
  if ( shot.who === "gm" ) return false;
  for ( const id of shot.tokens ?? [] ) {
    const d = canvas.scene?.tokens?.get(id);
    if ( d?.hidden && !d.isOwner ) return false;
  }
  if ( shot.strict && seeTokens(shot) === "none" ) return false;
  const vis = canvas.visibility;
  if ( !vis?.tokenVision ) return true;                    // no token vision on this scene: the players see the whole map
  const b = shot.box, g = grid();
  const at = (x, y) => { try { return vis.testVisibility({ x, y }, { tolerance: g * 0.3 }); } catch { return false; } };
  // the FOCUS (where it happens) must be in this player's sight: a corner of the box in sight is not enough (a take-over into the dark
  // with "It comes crashing down" tells what happened and where). A source that plays its own way (a move: the follow stops where the
  // token leaves the player's sight; its handler checks the token itself) is still judged by its box.
  if ( at(shot.x, shot.y) ) return true;
  if ( !playOf(shot)?.check ) return false;
  const pts = [[(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], [b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]];
  return pts.some(([x, y]) => at(x, y));
}

/**
 * A strict shot's tokens as this client sees them (Token#visible: vision, detection, hidden): "all", "focus" (the first token is
 * visible, another is not: the soft form at the focus, so the framing never points at what this client cannot see) or "none".
 */
export function seeTokens(shot) {
  if ( game.user.isGM ) return "all";
  const ids = shot.tokens ?? [];
  if ( !ids.length ) return "all";
  const vis = (id) => { const d = canvas.scene?.tokens?.get(id), t = d?.object; return !!t && !!t.visible && !(d.hidden && !d.isOwner); };
  if ( !vis(ids[0]) ) return "none";
  return ids.every(vis) ? "all" : "focus";
}

/* the player at work: a button held on the board, the wheel a moment ago, the pan keys held */
const input = { down: 0, wheel: 0, downAt: 0 };
/** Other parts of the director that own the screen for a moment (the scene arrival): while any holds it, take-overs come soft. */
export const holds = new Set();
const PAN_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Numpad8", "Numpad2", "Numpad4", "Numpad6"]);
export function busy({ ignoreHolds = false } = {}) {
  if ( myMode() === "camera" ) return false;                                               // (the recording camera: nobody at the mouse)
  if ( !ignoreHolds && holds.size ) return true;
  if ( input.down > 0 && performance.now() - input.downAt < 15000 ) return true;          // (a lost pointerup never keeps a player "busy" for good)
  if ( performance.now() - input.wheel < 1200 ) return true;
  const keys = game.keyboard?.downKeys;
  if ( keys ) for ( const k of keys ) if ( PAN_KEYS.has(k) ) return true;
  if ( canvas?.controls?.ruler?.active ) return true;
  if ( document.querySelector(".sketch-reveal-overlay") ) return true;                     // (a sketch-reveal splash / transition covers the screen)
  return false;
}
/**
 * Another module holds this client's camera: LockView's pan lock (the camera cannot move: a take-over would play its bars and caption over
 * a view that stays put) or Hot Pan & Zoom! switched on (the GM drives every player's view: the director's return would undo it).
 * Then take-overs come soft here. `zoom`: LockView locks only the zoom (the camera may move, at the player's own zoom).
 */
export function cameraHeld() {
  const lv = globalThis.lockView?.locks;
  if ( lv?.applyLocks && lv.pan ) return true;
  if ( game.modules?.get("hot-pan")?.active ) { try { if ( game.settings.get("hot-pan", "isActive") ) return true; } catch { /* not registered */ } }
  return false;
}
const zoomHeld = () => { const lv = globalThis.lockView?.locks; return !!(lv?.applyLocks && lv.zoom); };
function wireInput() {
  const board = () => document.getElementById("board");
  window.addEventListener("pointerdown", (ev) => { if ( ev.target === board() ) { input.down++; input.downAt = performance.now(); } }, true);
  const up = () => { input.down = 0; };
  window.addEventListener("pointerup", up, true); window.addEventListener("pointercancel", up, true); window.addEventListener("blur", up);
  window.addEventListener("wheel", (ev) => { if ( ev.target === board() ) input.wheel = performance.now(); }, { capture: true, passive: true });
}

/** The context decide() needs, for this client now. */
function ctxOf(shot) {
  const mode = myMode(), opts = clientOpts();
  if ( mode === "camera" ) {
    // the recording camera: every visible shot as a take-over (core decide), no busy-ness, no covered screen (its interface is hidden),
    // its own camera switch (cinCamera) ignored - only another module holding the camera stops it
    return { killed: killed(), mode, gm: game.user.isGM, visible: canSee(shot), show: showOn || Screen.owner === "show", busy: false,
      k: Dir.intensity(Number(setting("dirIntensity")), shot.k), camera: !cameraHeld(), softOn: false };
  }
  return {
    killed: killed(), mode: mode === "bar" ? "soft" : mode, gm: game.user.isGM, visible: canSee(shot), show: showOn || Screen.owner === "show",
    // (busy: at work on the board; a strict shot of which this player sees only the focus; a window covering the whole free screen)
    busy: busy() || (!!shot.strict && seeTokens(shot) !== "all") || !!Ov.freeRect().covered,
    k: Dir.intensity(Number(setting("dirIntensity")), shot.k), camera: (!opts.noCamera || mode === "full") && !cameraHeld(), softOn: mode !== "bar" ? true : false
  };
}

function start(shot) {
  if ( killed() || !isOn() || !canvas?.ready || shot.scene !== canvas.scene?.id ) return;
  seen.add(shot.id); if ( seen.size > 200 ) seen.delete(seen.values().next().value);
  if ( vetoed(shot) ) return;
  const ctx = ctxOf(shot);
  let form = Dir.decide(shot, ctx);
  const ph = playOf(shot), sg = form === "take" ? styleOf(shot) : null;
  if ( sg?.check ) { try { form = sg.check(form, ph); } catch ( err ) { console.error(`${MODULE_ID} | director stage`, err); form = "none"; } }
  else if ( ph?.check && form !== "none" ) {
    try { const f = ph.check(shot, form); if ( f === "none" || (f === "soft" && form === "take") ) form = f; } catch ( err ) { console.error(`${MODULE_ID} | director play`, err); form = "none"; }
  }
  const late = sharedNow() - shot.t0, tooLate = late > shot.lead + shot.hold * 0.5;
  // (the recording camera never shows a marker: what a play handler / the stage / lateness would turn soft is not recorded at all)
  if ( ctx.mode === "camera" && (form === "soft" || (form === "take" && tooLate)) ) form = "none";
  last = { id: shot.id, kind: shot.kind, form, planned: shot.form, at: sharedNow(), caption: captionText(shot) };
  if ( myMode() === "bar" && !killed() ) watch(shot);                                            // (the GM's bar: what the table sees)
  if ( form === "none" ) { tell("state"); return; }
  if ( form === "take" && tooLate ) form = "soft";
  Hooks.callAll(HOOK, "shot", { shot, form });
  if ( form === "take" ) playTake(shot, ctx, Math.max(0, late), sg); else playSoft(shot, Math.max(0, late));
  tell("state");
}

/**
 * The caption text of a shot for this client: { kick, title, icon }. Token names only when this user may see them (`token` with its
 * public `name`, `target` with `tname`). `c` = another caption of the shot (a cued shot's `after`); its optional `kick` key replaces the
 * kind's name on the small line.
 */
export function captionText(shot, c = shot.caption) {
  const kind = Dir.KINDS[shot.kind] ? shot.kind : "custom";
  let kick = T(`Dir.kind.${kind}`);
  const icon = Dir.KINDS[kind].icon;
  let title = "";
  if ( typeof c === "string" ) title = c;
  else if ( c?.key ) {
    const data = { ...(c.data ?? {}) };
    if ( data.token !== undefined ) data.token = tokenName(data.token, data.name, data.msg);
    if ( data.target !== undefined ) data.target = tokenName(data.target, data.tname, data.msg);
    delete data.name; delete data.tname; delete data.msg;
    const key = `MOINENMAPS.${c.key}`;
    title = game.i18n.has(key) ? game.i18n.format(key, data) : "";
    const kk = c.kick ? `MOINENMAPS.${c.kick}` : null;
    if ( kk && game.i18n.has(kk) ) kick = game.i18n.format(kk, data);
  }
  if ( shot.n > 1 && !title ) title = game.i18n.format("MOINENMAPS.Dir.cap.many", { n: shot.n });
  return { kick, title, icon };
}
/**
 * A token's name as THIS player already reads it elsewhere - never more: their own token; a visible token whose name is shown on hover;
 * a party character (Foundry's players list names it); a combatant the combat tracker shows; the speaker of the roll's chat card
 * (`msg`, when this user sees that message). A hidden token is never named. Otherwise "Someone".
 */
export function tokenName(id, fallback, msg = null) {
  const d = canvas.scene?.tokens?.get(id), someone = T("Dir.someone");
  if ( !d ) return fallback || someone;
  if ( game.user.isGM || d.isOwner ) return d.name;
  if ( d.hidden ) return someone;
  const t = d.object, M = CONST.TOKEN_DISPLAY_MODES;
  if ( t?.visible && [M.ALWAYS, M.HOVER].includes(d.displayName) ) return d.name;
  const actor = d.actor;
  if ( actor && game.users.some((u) => u.character?.id === actor.id) ) return actor.name;
  for ( const c of game.combats ?? [] ) {
    if ( !c.started || (c.scene && c.scene.id !== canvas.scene?.id) ) continue;
    const cb = c.combatants.find((x) => x.tokenId === id);
    if ( cb && !cb.hidden && (cb.visible ?? true) && cb.name ) return cb.name;
  }
  const m = typeof msg === "string" ? game.messages?.get(msg) : null;
  if ( m && m.visible !== false && m.speaker?.token === id && m.alias ) return m.alias;
  return someone;
}

/* ---- the take-over */

/**
 * THE BASE VIEW (api.director.baseView(fn)): fn() -> { x, y, scale } (scene px, absolute zoom) | null, registered on ONE client (the
 * recording camera: moinens-obs-director's planner shot). A take-over here starts from it as its home and goes back to it at its end
 * (asked again then). null / nothing registered / a bad value: the player's own home view, as before. Returns the function before.
 */
let baseFn = null;
export function baseView(fn) { const was = baseFn; baseFn = typeof fn === "function" ? fn : null; return was; }
function baseNow() {
  if ( !baseFn ) return null;
  try { return Dir.viewOf(baseFn()); } catch ( err ) { console.warn(`${MODULE_ID} | director baseView`, err); return null; }
}

function playTake(shot, ctx, late = 0, sg = null) {
  endTake("replaced", { quiet: true });
  const dr = R(), opts = clientOpts(), reduced = !!opts.reduced, rec = ctx.mode === "camera";
  const look = { ...lookHere(ctx.k, reduced), camMode: "frame", camHold: 0, camOn: true, fx: true };
  const v = { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y, scale: canvas.stage.scale.x, vw: canvas.app.screen.width, vh: canvas.app.screen.height, grid: grid() };
  const lim = [CONFIG.Canvas?.minZoom ?? 0.1, CONFIG.Canvas?.maxZoom ?? 3];
  const home = sg?.home ?? Screen.home;                    // (a shot or the show before: its home view is the player's own)
  // (a base view registered here - the recording camera's planner shot, api.director.baseView - is where this take-over goes back to)
  const base = baseNow();
  const bopts = rec ? { noCamera: false, allow: ["camera"], noLetterbox: false } : { noCamera: false, allow: ["camera"] };
  if ( !Screen.begin({ r: look }, { owner: "director", guard: false, frame: false, home: base ?? sg?.home ?? null, barsLater: !!sg?.barsLater, opts: bopts }) ) return;
  const from = home ?? { x: v.x, y: v.y, scale: v.scale };
  // framed into the part of the screen nothing covers (the interface columns, open windows: a sheet, a roll dialog, a journal)
  const free = Ov.freeRect();
  const target = Dir.frameShot(shot, { ...v, ...from, rect: free.covered ? null : free }, dr, ctx.k, lim, reduced);
  if ( zoomHeld() ) target.scale = from.scale;                                                    // (LockView: the zoom is locked)
  // a soft marker of the same place on screen goes: the take-over says it now (no second caption of the same thing)
  const near = dr.mergeSq * grid();
  for ( const [sid, s] of [...softs] ) {
    const sx = s.shot.x, sy = s.shot.y, b = shot.box;
    if ( Math.hypot(sx - shot.x, sy - shot.y) <= near || (sx >= b.x0 && sx <= b.x1 && sy >= b.y0 && sy <= b.y1) ) endSoft(sid, "take");
  }
  const lead = Math.max(250, shot.lead - late);
  const c = cur = { shot, form: "take", timers: [], cap: null, t0: performance.now() - late, done: false };
  const at = (ms, fn) => c.timers.push(setTimeout(() => { if ( cur === c && !c.done ) { try { fn(); } catch ( err ) { console.error(`${MODULE_ID} | director`, err); endTake("error"); } } }, Math.max(0, ms - late)));
  const ph = playOf(shot);
  if ( sg?.drive || ph?.drive ) {
    // the source's own camera (e.g. following a token): it gets the framed target, the time it has to get there and the end
    try {
      const api = { target, from: { x: v.x, y: v.y, scale: v.scale }, home: from, lead, late, reduced, k: ctx.k, limits: lim, grid: grid(), r: dr,
        cameraOn: () => cur === c && !c.done && !c.taken && !c.press && Screen.owner === "director", end: (why = "done") => { if ( cur === c && !c.done ) endTake(why); }, at };
      c.drv = sg?.drive?.(shot, api) || ph?.drive?.(shot, api) || null;
    } catch ( err ) { console.error(`${MODULE_ID} | director drive`, err); c.drv = null; }
  }
  c.stay = sg ? !!sg.stay : !!ph?.stay?.(shot);
  if ( !c.drv ) Screen.panTo({ x: target.x, y: target.y, scale: target.scale, duration: reduced ? lead * 1.25 : lead });
  // a carried token / a path: the camera drifts along it during the hold (half the way: the frame already holds both ends)
  if ( !c.drv && shot.path?.length >= 4 && !reduced ) {
    const p = shot.path, ex = p[p.length - 2], ey = p[p.length - 1];
    at(shot.lead, () => Screen.panTo({ x: (target.x + ex) / 2, y: (target.y + ey) / 2, scale: target.scale, duration: Math.max(400, shot.hold * 0.8) }));
  }
  const hit = () => { if ( c.hit ) return; c.hit = true; sg?.onHit?.(); if ( shot.impact >= 0 && Screen.owner === "director" ) Screen.impact({ x: shot.x, y: shot.y, size: Math.max(shot.box.x1 - shot.box.x0, shot.box.y1 - shot.box.y0) }); };
  // a destruction stroke: the hit lands when THIS client's entry of it starts (its data comes after the save and the bake), and the
  // camera stays until the entry has played (at most EXTRA longer than planned); without one the hit lands as the camera arrives
  const entry = shot.cue ? null : entryState(shot.ref);
  if ( shot.ref && entry !== null ) {
    c.watch = setInterval(() => {
      if ( cur !== c || c.done ) return clearInterval(c.watch);
      const e = entryState(shot.ref);
      if ( e === "anim" && !c.hit ) { hit(); c.minEnd = performance.now() + Math.min(1400, shot.hold); }
      else if ( e === "settled" && !c.hit && performance.now() - c.t0 > shot.lead ) hit();      // (it played before this client got here)
    }, 60);
    c.timers.push(c.watch);
    at(shot.lead + 1500, () => hit());                                                           // (never without the hit)
  } else if ( shot.cue && cues.has(shot.cue) ) {
    // a cued shot (a roll: the dice landing on THIS client): the hit and the result caption wait for the cue, never before the camera
    // is there; then the camera stays CUE_AFTER on the result (also when that ends the shot earlier than planned)
    c.pending = true;
    const arrive = shot.impact >= 0 ? shot.impact : Math.round(shot.lead * 0.92);
    const land = (res) => {
      if ( cur !== c || c.done || !c.pending ) return;
      c.pending = false;
      const go = () => {
        if ( cur !== c || c.done ) return;
        if ( shot.impact >= 0 && res?.impact !== false ) { c.hit = false; hit(); }
        // (`quiet`: another module announces the result on this client - Invincible Plus Ultra's splash and card: the setup line stays)
        if ( dr.captions && shot.after && !res?.quiet ) { c.cap?.out(260); c.cap = Ov.caption({ ...captionText(shot, shot.after), lb: Screen.debug?.()?.bars ? look.lbHeight : 0, hint: T("Dir.cutHint") }); }
        c.minEnd = performance.now() + CUE_AFTER;
        c.timers.push(setTimeout(() => { if ( cur === c && !c.done && performance.now() - c.t0 < plannedEnd ) endTake("done"); }, CUE_AFTER));
      };
      const wait = c.t0 + arrive - performance.now();
      if ( wait > 0 ) c.timers.push(setTimeout(go, wait)); else go();
    };
    c.hit = true;                                                                                // (no hit on arrival: the cue lands it)
    Promise.resolve().then(() => cues.get(shot.cue)(shot)).then(land, () => land(null));
    at(shot.lead + CUE_MAX, () => land(null));                                                   // (never without the result)
  } else if ( shot.impact >= 0 ) at(shot.impact, hit);
  // the caption is made and placed (hit tests of the interface, in slices) as the camera sets off - a frame after the shot's start, not
  // in its task - still invisible, and slides in at 0.45 of the way: on a slow client too (placed only then, it came up to a second late)
  const t0cap = dr.captions && ph?.caption !== false ? captionText(shot) : null;
  if ( t0cap?.title ) {
    const lb = Screen.debug?.()?.bars ? look.lbHeight : 0;
    let setup = null, due = false;
    Ov.later(() => {
      if ( cur !== c || c.done || c.cap ) return;                                                // (the cue landed first: its result is up)
      setup = c.cap = Ov.caption({ ...t0cap, lb, hint: T("Dir.cutHint"), hold: true });
      if ( due ) setup.reveal();
    });
    at(Math.round(shot.lead * 0.45), () => { due = true; if ( setup && c.cap === setup ) setup.reveal(); });
  }
  // (a cue that has not landed by the planned end is waited for until CUE_MAX lands it anyway, and its result then still gets its
  // time on screen: slow dice must never end the shot on the setup caption with the result unseen)
  const EXTRA = 2200, plannedEnd = shot.lead + Math.round(shot.hold * (rec ? Dir.BROADCAST.holdK : 1)), cap = plannedEnd + EXTRA + (shot.cue ? CUE_AFTER : 0);
  const ending = () => {
    const now = performance.now();
    const wait = Math.max(c.minEnd ?? 0, shot.ref && entry !== null && !c.hit ? c.t0 + plannedEnd + 600 : 0, c.pending ? c.t0 + shot.lead + CUE_MAX + 100 : 0) - now;
    if ( wait > 30 && now - c.t0 < cap ) { c.timers.push(setTimeout(() => { if ( cur === c && !c.done ) ending(); }, Math.min(wait, 250))); return; }
    endTake("done");
  };
  at(plannedEnd, ending);
  // the player: Esc or a click on the map cuts the shot short (the camera returns); the wheel or another button takes the camera.
  // The player's input is never swallowed: a press on the map freezes the camera where it is (what they press on stays under the
  // pointer) and goes on to Foundry - a click (short, still) then cuts and returns, a drag (a token, a ruler, a pan) keeps the view.
  // Esc while typing is left alone; with a window / menu open it cuts the shot AND closes what Foundry closes; else it only cuts.
  c.onKey = (ev) => {
    if ( ev.key !== "Escape" || cur !== c ) return;
    if ( typing(ev) ) return;
    endTake("cut");
    if ( !escTaken() ) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  };
  c.onPtr = (ev) => {
    if ( cur !== c || ev.target !== document.getElementById("board") ) return;
    if ( ev.type === "wheel" || ev.button !== 0 ) { Screen.stopCamera("player"); c.taken = true; return; }
    c.press = { x: ev.clientX, y: ev.clientY, t: performance.now(), home: Screen.home };
    Screen.stopCamera("player");                                                                 // (frozen under the pointer)
  };
  c.onUp = (ev) => {
    const p = c.press; if ( cur !== c || !p || ev.button !== 0 ) return;
    c.press = null;
    const click = Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < 6 && performance.now() - p.t < 450;
    if ( !click ) { c.taken = true; endTake("taken"); return; }                                 // a drag: the view is the player's now
    endTake("cut");
    if ( p.home ) canvas.animatePan({ ...p.home, duration: 450 });                               // a click: back to the player's own view
  };
  window.addEventListener("keydown", c.onKey, true);
  window.addEventListener("pointerdown", c.onPtr, true);
  window.addEventListener("pointerup", c.onUp, true);
  window.addEventListener("wheel", c.onPtr, { capture: true, passive: true });
}
/** Esc in a text field (chat, a sheet's input): it belongs to the field. */
export const typing = (ev) => { const el = ev.target; return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName ?? "")) && el.type !== "checkbox" && el.type !== "radio"; };
/** Something Foundry's own Esc would close (core "dismiss": a drag under way, the menu, a context menu, a tour, open windows): then Esc
 *  goes on to it too. */
export function escTaken() {
  if ( globalThis.canvas?.currentMouseManager ) return true;   // (core's first case: Esc cancels the drag of a token / note in progress)
  if ( ui.menu?.rendered || ui.context?.element || foundry.nue?.Tour?.tourInProgress ) return true;
  if ( Object.values(ui.windows ?? {}).some((a) => a?.rendered) ) return true;
  for ( const a of foundry.applications?.instances?.values?.() ?? [] ) if ( a.hasFrame && a.rendered ) return true;
  return false;
}
/** The take-over ends here: "done" (its time), "cut" (Esc / a click: quick return), "taken" (the player dragged: no return), "skip" (the GM), "show", "replaced", "scene", "error". */
function endTake(why, { quiet = false } = {}) {
  const c = cur; if ( !c || c.done ) return;
  c.done = true; cur = null;
  try { c.drv?.stop?.(why); } catch ( err ) { console.error(`${MODULE_ID} | director drive`, err); }
  if ( c.stay && why === "done" && Screen.owner === "director" ) Screen.stopCamera("stay");   // (the camera stays where the shot left it)
  for ( const t of c.timers ) clearTimeout(t);
  if ( c.watch ) clearInterval(c.watch);
  window.removeEventListener("keydown", c.onKey, true);
  window.removeEventListener("pointerdown", c.onPtr, true);
  window.removeEventListener("pointerup", c.onUp, true);
  window.removeEventListener("wheel", c.onPtr, true);
  c.cap?.out(why === "cut" || why === "skip" || why === "taken" ? 250 : 420);
  if ( why !== "replaced" && why !== "show" && Screen.owner === "director" ) {
    if ( why === "scene" || why === "error" ) Screen.end({ immediate: true });
    // (with a base view registered: back to where it says NOW - the planner may have moved on during the shot; none: the home view)
    else Screen.end({ backMs: why === "done" ? c.shot.back : 450, hold: 0, home: baseFn ? Dir.baseReturn(why, baseNow()) : null });
  }
  if ( !quiet ) Hooks.callAll(HOOK, "end", { shot: c.shot, form: "take", why, taken: !!c.taken });
  tell("state");
}

/** A destruction stroke on this client's display: null (no display / unknown), "none" (not on screen yet), "anim" (its entry plays), "settled". */
function entryState(id) {
  if ( !id ) return null;
  const d = moduleApi.destruction?.display?.(); if ( !d?.order ) return null;
  const gs = d.order.filter((g) => g.objId === id);
  return !gs.length ? "none" : gs.some((g) => g.anim) ? "anim" : "settled";
}

/* ---- the soft form */

function playSoft(shot, late = 0) {
  if ( myMode() === "bar" ) return;                       // the GM's default: the bar's status line only
  const t = captionText(shot), dr = R();
  const label = t.title && shot.caption?.kick ? `${t.kick} · ${t.title}` : (t.title || t.kick);   // (a caption with its own kick: "Push · ...")
  const mark = Ov.marker({ x: shot.x, y: shot.y, text: dr.captions ? label : "", icon: t.icon, onClick: () => lookAt(shot) });
  const s = { shot, mark, timer: setTimeout(() => endSoft(shot.id, "done"), Math.max(400, shot.len - late)) };
  softs.set(shot.id, s);
  if ( shot.cue && cues.has(shot.cue) && shot.after ) {        // a cued soft shot: the label turns into the result when the cue lands
    let landed = false;
    const land = () => {
      if ( landed || softs.get(shot.id) !== s ) return;
      landed = true;
      if ( dr.captions ) { const a = captionText(shot, shot.after); mark.setText?.(a.title ? `${a.kick} · ${a.title}` : a.kick); }
      clearTimeout(s.timer); s.timer = setTimeout(() => endSoft(shot.id, "done"), CUE_AFTER + 600);
    };
    Promise.resolve().then(() => cues.get(shot.cue)(shot)).then(land, land);
    setTimeout(land, CUE_MAX);
  }
}
function endSoft(id, why) {
  const s = softs.get(id); if ( !s ) return;
  softs.delete(id); clearTimeout(s.timer);
  s.mark.out();
  Hooks.callAll(HOOK, "end", { shot: s.shot, form: "soft", why });
}
/** The player clicked a soft shot's arrow: the camera goes there (theirs: no return). */
function lookAt(shot) {
  endSoft(shot.id, "look");
  canvas.animatePan({ x: shot.x, y: shot.y, duration: 700 });
}

/**
 * The shots a client in "bar" mode (a GM: the bar's status line only) does not play itself but the table sees now: { id -> { shot,
 * form, timer } } until the shot's end (a combat-lane beat a little longer: the stage keeps the players' camera there after it). The bar
 * shows them and keeps skip ready for them.
 */
const watched = new Map();
const WATCH_AFTER = 4000;
function watch(shot) {
  const old = watched.get(shot.id); if ( old ) { clearTimeout(old.timer); clearTimeout(old.ends); }
  const left = Math.max(400, Dir.shotEnd(shot) - sharedNow()), extra = shot.form === "take" && shot.lane?.startsWith("cbt-") ? WATCH_AFTER : 0;
  const w = { shot, form: shot.form, ends: extra ? setTimeout(() => tell("state"), left + 20) : 0 };
  w.timer = setTimeout(() => { if ( watched.get(shot.id) === w ) { watched.delete(shot.id); tell("state"); } }, left + extra);
  watched.set(shot.id, w);
}

/**
 * The caption places of the take-overs to come, found ahead in idle time (overlay warmCaptions; nothing is shown): only on a client
 * that plays take-overs with captions. Again after a window resize, a change of the intensity or the look (the letterbox height).
 */
let warmT = 0;
function warmSoon(ms = 2500) {
  clearTimeout(warmT);
  warmT = setTimeout(() => {
    warmT = 0;
    if ( killed() || !isOn() || !canvas?.ready || !playsTakes() || !R().captions ) return;
    const k = Dir.intensity(Number(setting("dirIntensity")), Number(gmState().k));
    try { Ov.warmCaptions([0, lookHere(k, !!clientOpts().reduced).lbHeight]); } catch ( err ) { console.warn(`${MODULE_ID} | director warm`, err); }
  }, ms);
}

/* ---------------------------------------------------------------- GM controls (the bar) */

/** Skip: the take-over on screen ends everywhere (the camera returns), soft shots go, the queue is emptied. During a show: Reveal now. */
export async function skip() {
  if ( !game.user.isGM ) return false;
  if ( showOn || Screen.owner === "show" ) { await moduleApi.destruction?.cinematic?.skip?.(); return true; }
  const id = cur?.shot?.id ?? null;
  sendTo({ t: "dir", op: "skip", id });
  skipHere(id);
  return true;
}
/**
 * The GM's skip (or the director switched off: why "off") on this client: what plays or waits here ends, the camera returns. Hook "skip"
 * on every client (a skip): the combat stage then also sends home a camera that a beat which ended a moment ago left parked - a GM who
 * skips just after the beat's end means the same thing as one who skips during it.
 */
function skipHere(id, why = "skip") {
  if ( isLeader() ) { queue.clear(); queue.release(sharedNow()); }
  for ( const [sid, t] of waiting ) { clearTimeout(t); waiting.delete(sid); seen.add(sid); }
  if ( cur ) endTake("skip");
  for ( const sid of [...softs.keys()] ) endSoft(sid, "skip");
  for ( const [, w] of watched ) { clearTimeout(w.timer); clearTimeout(w.ends); }
  watched.clear();
  if ( why === "skip" ) Hooks.callAll(HOOK, "skip", { id });
}
export async function setPaused(paused) { if ( game.user.isGM ) await game.settings.set(MODULE_ID, "directorGm", { ...gmState(), paused: !!paused }); }
export async function setGmIntensity(k) { if ( game.user.isGM ) await game.settings.set(MODULE_ID, "directorGm", { ...gmState(), k: Dir.clamp(Number(k), 0, 1) }); }

/**
 * Cut to (GM): a forced take-over of a token ({ token: id }), a spot ({ x, y }) or "last" (the last event the director got). It plays
 * even when the director is paused and breaks the rest between take-overs; the players' vision still decides what they see.
 */
export function cutTo(target) {
  if ( !game.user.isGM || !canvas?.scene ) return null;
  let e = null;
  if ( target === "last" ) {
    // (the last event of THIS scene: one from a scene left since, or from a player viewing another, would plan a shot every client here drops)
    const here = canvas.scene.id;
    const ev = lastEvents.findLast((x) => !x?.scene || x.scene === here) ?? (lastShotEvent?.scene && lastShotEvent.scene !== here ? null : lastShotEvent);
    if ( !ev ) return null;
    // (what tied the old event to its source goes: its lane would supersede that source's newer events or replace the take-over
    // playing now, its cue would wait for a result that came long ago, its play handler would replay a move / roll that is over)
    const { lane, cue, after, play, ...rest } = ev;
    e = { ...rest, id: undefined, force: true, weight: 1, t: undefined, scene: here };
  } else if ( target?.token ) {
    const d = canvas.scene.tokens.get(target.token); if ( !d ) return null;
    const t = d.object, c = t?.center ?? { x: d.x + (d.width * grid()) / 2, y: d.y + (d.height * grid()) / 2 }, r = grid() * Math.max(d.width, d.height) * 1.5;
    e = { kind: "cut", weight: 1, x: c.x, y: c.y, box: Dir.pointBox(c.x, c.y, r), tokens: [d.id], caption: { key: "Dir.cap.cutToken", data: { token: d.id, name: publicName(d) } }, who: d.hidden ? "gm" : "all", force: true };
  } else if ( Number.isFinite(target?.x) && Number.isFinite(target?.y) ) {
    e = { kind: "cut", weight: 1, x: target.x, y: target.y, box: Dir.pointBox(target.x, target.y, grid() * 3), caption: target.caption ?? null, force: true };
  }
  return e ? emit(e) : null;
}
let lastShotEvent = null;
/** A token's name when every player may read it (the display mode shows it to all), else nothing: it never travels to the players. */
export function publicName(d) {
  const M = CONST.TOKEN_DISPLAY_MODES;
  return !d.hidden && [M.ALWAYS, M.HOVER].includes(d.displayName) ? d.name : "";
}

/** A test take-over on this client only (the settings panel's button): the look and timings at the view centre. */
export function preview() {
  if ( !canvas?.ready || killed() ) return false;
  const c = canvas.stage.pivot, g = grid();
  const ev = Dir.normEvent({ kind: "custom", weight: 1, x: c.x + g * 2, y: c.y + g, box: Dir.pointBox(c.x + g * 2, c.y + g, g * 2.5), caption: { key: "Dir.cap.test", data: {} }, scene: canvas.scene.id, force: true }, sharedNow());
  const shot = Dir.plan({ ...ev, kinds: ["custom"], n: 1 }, "take", R(), sharedNow(), 0);
  shot.impact = Math.round(shot.lead * 0.92); shot.k = gmState().k; shot.id = `test-${Math.round(performance.now())}`;
  const ctx = { ...ctxOf(shot), visible: true, busy: false, camera: true, mode: "full" };
  if ( Dir.decide(shot, ctx) !== "take" ) return false;
  seen.add(shot.id);
  playTake(shot, ctx, 0);
  return true;
}

/* ---------------------------------------------------------------- the destruction show and the scene */

function onShow(kind) {
  if ( kind === "start" ) {
    showOn = true;
    if ( cur ) endTake("show");                            // (the show's begin took this shot's home view)
    for ( const id of [...softs.keys()] ) endSoft(id, "show");
  } else if ( kind === "end" ) {
    showOn = false;
    if ( isLeader() ) { queue.release(sharedNow()); queue.lastTake = { x: NaN, y: NaN, end: sharedNow(), scene: canvas.scene?.id }; schedulePump(); }
  }
  tell("state");
}
function onTearDown() {
  for ( const [, t] of waiting ) clearTimeout(t);
  waiting.clear();
  for ( const [, w] of watched ) { clearTimeout(w.timer); clearTimeout(w.ends); }
  watched.clear();
  if ( cur ) endTake("scene");
  for ( const id of [...softs.keys()] ) endSoft(id, "scene");
  Ov.clearAll();
  // (the take-over of the old scene is over on every client that leaves it: the new scene's events must not wait for its planned end)
  queue.clear(); queue.release(sharedNow()); queue.lastTake = null; clearTimeout(pumpTimer); pumpTimer = 0;
  showOn = false;
}

const tell = (kind) => { try { Hooks.callAll(HOOK, kind, status()); } catch { /* listeners */ } };

/** What the director is doing on this client (the GM bar, the checks). */
export function status() {
  return {
    killed: killed(), on: isOn(), leader: leaderId(), isLeader: isLeader(), enabled: R().enabled, paused: gmState().paused, k: gmState().k, mode: myMode(), show: showOn,
    take: cur ? { id: cur.shot.id, kind: cur.shot.kind, taken: !!cur.taken } : null, soft: [...softs.keys()], waiting: [...waiting.keys()], last,
    watch: [...watched.values()].map((w) => ({ id: w.shot.id, kind: w.shot.kind, form: w.form, on: sharedNow() < Dir.shotEnd(w.shot) })),
    queued: queue.buckets.length, screen: Screen.owner, base: !!baseFn
  };
}

/* ---------------------------------------------------------------- wiring */

export const directorApi = {
  emit: apiEmit, cutTo, skip, preview, setOn, isOn, cameraHeld, tokenName, setPaused, setGmIntensity, status, settings: R, captionText, canSee, busy, leaderId, isLeader, killed, registerPlay, registerCue, registerStager, registerVeto, seeTokens,
  baseView, isCamera,
  /** What this version offers moinens-obs-director (dev/maps-phase2.md 5): the "camera" mode, the base view, the Kamera never leading. */
  capabilities: Object.freeze({ cameraMode: true, baseView: true, cameraLeader: true }),
  /** For the checks: the overlays, the queue. */
  _debug: () => ({ overlay: Ov.debug(), queue: { buckets: queue.buckets.length, busyUntil: queue.busyUntil, history: queue.history.slice(-6) }, cur: cur ? { id: cur.shot.id, timers: cur.timers.length } : null, screen: Screen.debug?.() ?? null }),
  _receive: receive
};
moduleApi.director = directorApi;

Hooks.once("init", registerSettings);
Hooks.once("ready", () => {
  listen("dir", onSocket);
  wireInput();
  Hooks.on("moinenMapsCinematic", onShow);
  Hooks.on("canvasTearDown", onTearDown);
  Hooks.on("canvasReady", () => warmSoon());
  window.addEventListener("resize", () => warmSoon(1500), { passive: true });
  Hooks.on(HOOK, (kind, data) => { if ( kind === "emit" && data && typeof data === "object" ) apiEmit(data); });
  Hooks.on("userConnected", (u, on) => { if ( !on ) tabs.delete(u.id); tell("state"); if ( isLeader() ) schedulePump(); });
  // (a tab of a user with another one open: it says when it goes, and keeps saying it is there - liveTabs drops a silent one)
  window.addEventListener("pagehide", () => { try { sendTo({ t: "dir", op: "bye", tab: PAGE }); } catch { /* closing */ } });
  setInterval(() => { if ( (tabs.get(game.user?.id)?.size ?? 0) > 1 ) announce("hi"); }, TAB_BEAT);
  // a page of this user came or went (S1): pick the leader again; a tab that now leads starts planning at once
  try { syncLib().page.onChange(() => { leaderId(); tell("state"); if ( isLeader() ) schedulePump(); }); } catch { /* node */ }
  // the leader election: this client's tab and its time online, the others' on request; re-checked when the scene a user views changes
  // (`since` is on the world-UPTIME scale (serverTime) like every other client's; without a reading this client counts as the newest
  // (Infinity, sent as null) until a fresh sync gives one - never Date.now(), an epoch value that would sort after every uptime)
  me.since = Dir.sinceOf(serverUptime()); me.graceUntil = performance.now() + 1500;
  if ( me.since === Infinity ) game.time?.sync?.().then(() => {
    const v = serverUptime();
    if ( v !== null && me.since === Infinity ) { me.since = v; announce("hi"); leaderId(); }
  }, () => { /* no reading: stays the newest */ });
  announce("hello");
  setTimeout(() => { if ( isLeader() ) schedulePump(); tell("state"); }, 1600);
  warmSoon(3000);
  document.addEventListener("visibilitychange", () => { announce("hi"); if ( isLeader() ) schedulePump(); });
  Hooks.on("renderSceneNavigation", () => leaderId());
  Hooks.on("updateScene", (sc, ch) => { if ( "active" in (ch ?? {}) ) leaderId(); });
  // Hot Pan & Zoom! switched on mid-shot: the GM's view is the players' now - the take-over lets go of the camera (no return)
  // (a world setting: its first switch-on in a world CREATES the Setting document - createSetting, not updateSetting)
  onWorldSetting(["isActive"], () => { if ( cameraHeld() && cur ) { Screen.stopCamera("hotpan"); cur.taken = true; endTake("taken"); } },
    { module: "hot-pan", hooks: ["createSetting", "updateSetting"] });
});
// (the shots planned by this leader stay "the last event" for cut to after the queue forgot them)
Hooks.on(HOOK, (kind, data) => { if ( kind === "shot" && data?.shot ) lastShotEvent = { kind: data.shot.kind, x: data.shot.x, y: data.shot.y, box: data.shot.box, tokens: data.shot.tokens, caption: data.shot.caption, who: data.shot.who, scene: data.shot.scene ?? null }; });
