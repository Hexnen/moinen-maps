/**
 * WEATHER SOUNDS, the runtime: plays what sound-model.mjs computes through Tabletop Audio SoundPads' local mix service (soft link:
 * scripts/sound/soundpads-link.mjs; without SoundPads nothing here runs). Plan and API: Data/dev-shared/proposals/maps-soundpads-audio.md.
 *
 * EVERY SEAT THE SAME, NOTHING SENT: the beds' gains come from the WORLD weather (api.weather.state: the scene flag on the shared clock,
 * not this client's detail caps) and the thunder from the WORLD storm (api.weather.flashes), so every seat computes the same mix and the
 * same thunder at the same shared instant; only the loops' phases differ (local files started when each seat joined). Each seat's own
 * loudness is Foundry's Environment volume (core, per client); the table's switch and default volumes are one world setting (the GM's).
 *
 * COST: while the scene has no weather (or the switch is off) no timer runs; with weather one 4 Hz timer (a few multiplications and at
 * most six gain ramps on the audio thread) and a look at the storm's slots ahead.
 */
import { MODULE_ID } from "../config.mjs";
import { sharedNow } from "../shared-clock.mjs";
import { soundService, serviceState } from "../sound/soundpads-link.mjs";
import * as SND from "./sound-model.mjs";
import * as Wx from "./weather.mjs";
import * as UI from "./sound-ui.mjs";

const OWNER = `${MODULE_ID}.weather`;
/** How far ahead the thunder is scheduled, and how late a seat still joins a thunder already sounding (ms). */
const AHEAD = 3500, LATE = 4000;
/** Flashes are looked at from this far back (ms), so the voice limit sees every thunder still sounding (the longest file is ~14 s). */
const BACK = 16000;

let mix = null, svcOf = null, timer = 0, srcs = null, srcsFor = null, scheduled = new Map(), fadeFrom = 0;
const stats = { ticks: 0, thunders: 0, dropped: 0, missing: [], last: null };

/** The table's settings (cleaned). */
export function prefs() { try { return SND.cleanPrefs(game.settings.get(MODULE_ID, SND.PREFS_KEY)); } catch { return SND.cleanPrefs(null); } }
/**
 * Change the table's settings (GM): a patch of { on, all, rain, wind, thunder }; a player's write is refused. The writes of this page run
 * one after another and each merges its patch onto the setting AS STORED at its turn: two patches asked before the first write is back
 * (a slider let go right after the switch, a macro's set() calls without await) both land; built on the value read at the call, the
 * second wrote the first's key back to its old value (bughunt6 W1).
 */
let writing = Promise.resolve();
export function setPrefs(patch = {}) {
  if ( !game.user?.isGM ) { ui.notifications?.warn(game.i18n.localize("MOINENMAPS.Weather.snd.gmOnly")); return Promise.resolve(prefs()); }
  const run = async () => {
    // (a function patch is asked at its turn with the settings as stored then: a toggle clicked twice before the first write is back
    // goes off and on again - built from the value at the click, both clicks wrote "off"; bughunt6 W2)
    const cur = prefs(), next = SND.cleanPrefs({ ...cur, ...(typeof patch === "function" ? patch(cur) : patch) });
    if ( JSON.stringify(next) !== JSON.stringify(cur) ) await game.settings.set(MODULE_ID, SND.PREFS_KEY, next);
    return prefs();
  };
  const p = writing.then(run, run);
  writing = p.catch(() => {});
  return p;
}

/** The pad layers' local files (src + the pad's gain), resolved once per service: { "pad/layer": { src, gain } | null }. */
function sources(svc) {
  if ( srcsFor === svc && srcs ) return srcs;
  srcsFor = svc; srcs = { _loading: true };
  const out = {};
  Promise.all(SND.SOURCES.map(async (s) => { out[SND.srcKey(s)] = await svc.layer(s.pad, s.layer); })).then(() => {
    if ( srcsFor !== svc ) return;
    srcs = out;
    stats.missing = Object.entries(out).filter(([, v]) => !v).map(([k]) => k);
    if ( stats.missing.length ) console.warn(`${MODULE_ID} | weather sounds: no local copy of ${stats.missing.join(", ")} (Tabletop Audio SoundPads: tools/scrape_pads.mjs <pad> --download)`);
    // (the thunder files are loaded ahead: the first crack is then on time)
    mix?.preload(Object.values(out).filter(Boolean).map((v) => v.src));
    kick();
  });
  return srcs;
}

/** Is there anything for the sounds to follow on this seat now? */
function weatherHere() {
  const P = Wx.params0();
  return !!canvas?.scene && P.on && !(P.who === "gm" && !game.user.isGM) && (P.keys.length > 0 || !!P.base);
}

/** Start (or keep) the 4 Hz timer when there is something to play; stop everything when there is not. */
export function kick() {
  const svc = soundService();
  if ( svc !== svcOf ) { mix?.close(300); mix = null; svcOf = svc; scheduled.clear(); }
  const want = !!svc && prefs().on && weatherHere();
  if ( !want ) { stop(); return; }
  // (the thunder's limit is limitCues, the same on every seat; the mix's own limit, checked when a shot is scheduled, is a safety net)
  if ( !mix ) { mix = svc.mix(OWNER, { maxShots: SND.MAX_THUNDER * 2 }); fadeFrom = performance.now(); }
  if ( !timer ) { timer = setInterval(tick, SND.TICK_MS); tick(); }
}
/** Everything out (a fade), no timer. */
export function stop(fadeMs = SND.SWITCH_FADE) {
  if ( timer ) { clearInterval(timer); timer = 0; }
  if ( mix ) { mix.close(fadeMs); mix = null; }
  scheduled.clear();
}

function tick() {
  const svc = soundService();
  if ( !svc || svc !== svcOf || !mix || !prefs().on || !weatherHere() ) { kick(); return; }
  const S = sources(svc); if ( S._loading ) return;
  stats.ticks++;
  const now = sharedNow(), pr = prefs();
  // the beds: the gains at the NEXT read, ramped to over one tick (so the sound follows the weather's own ramp, never steps)
  const st = Wx.weatherApi.state(now + SND.TICK_MS);
  const fade = Math.min(1, (performance.now() - fadeFrom) / SND.SWITCH_FADE), k = fade * fade * (3 - 2 * fade);
  const g = SND.bedGains(st, pr), out = {};
  for ( const b of SND.BEDS ) {
    const f = S[`${b.pad}/${b.layer}`]; if ( !f ) continue;
    out[b.id] = f.gain * g[b.id] * k;
    mix.bed(b.id, f.src, { offset: b.off }).to(out[b.id], SND.TICK_MS + 40);
  }
  // the thunder: the world's flashes round now (+ this GM's local preview flashes), limited the same way on every seat
  let evs = [];
  try { evs = Wx.weatherApi.flashes(now - BACK, now + AHEAD); } catch { evs = []; }
  const extra = Wx.weatherApi.stormDisplay?.()?.extra ?? [];
  const sid = canvas.scene?.id ?? "";
  const cues = SND.limitCues([...evs, ...extra].map((ev) => SND.thunderCue(ev, sid, pr)));
  for ( const c of cues ) {
    const had = scheduled.get(c.key);
    if ( had ) {
      // a thunder already started may be cut by a later, stronger one (seen AHEAD ms before it): fade it out when that one comes
      if ( c.cut && had.cut !== c.cut && had.played ) { had.cut = c.cut; mix.cut?.(c.key, { delay: c.cut - now, fade: 300 }); }
      continue;
    }
    if ( c.at > now + AHEAD || c.at < now - LATE ) continue;
    const f = S[SND.srcKey(c.src)];
    scheduled.set(c.key, { at: c.at, cut: c.cut ?? null, played: !!f });
    if ( !f ) continue;
    const dur = ((c.cut ?? c.end) - c.at) / 1000;
    stats.thunders++;
    mix.shot(f.src, { delay: c.at - now, offset: c.offset, duration: dur, gain: f.gain * c.gain, fadeOut: c.cut ? 300 : 1500, prio: c.prio, key: c.key })
      .then((ok) => { if ( !ok ) stats.dropped++; });
  }
  for ( const [k, v] of scheduled ) if ( v.at < now - BACK - LATE ) scheduled.delete(k);
  stats.last = { t: now, beds: out, rain: st.fx?.rain?.v ?? 0, wind: st.fx?.wind?.v ?? 0 };
}

/** What this seat hears now: the plan (targets) and the audio graph's real gains (the service's stats). */
export function status() {
  return { service: serviceState(), on: prefs().on, prefs: prefs(), running: !!timer, weather: weatherHere(), ...stats, last: stats.last ? { ...stats.last } : null,
    mix: mix?.stats() ?? null, scheduled: scheduled.size };
}

export const soundApi = {
  /** The table's settings: { on, all, rain, wind, thunder } (volumes 0..2, 1 = as designed). */
  prefs,
  /** Change them (GM): a patch; returns the settings in force. */
  set: setPrefs,
  /** Switch every weather sound on / off (GM). */
  toggle: (on) => setPrefs(on === undefined || on === null ? (p) => ({ on: !p.on }) : { on: !!on }),
  /** Open the weather sounds window (players read the table's settings). */
  open: () => UI.open(),
  status,
  model: SND
};

export function registerWeatherSound() {
  Hooks.once("init", () => {
    // the TABLE's (GMALLMAPS rule): world, the GM's, out of Foundry's list; shown in the weather sounds window (menu below) and the bar
    game.settings.register(MODULE_ID, SND.PREFS_KEY, { name: "MOINENMAPS.Weather.snd.title", scope: "world", config: false, restricted: true,
      type: Object, default: { ...SND.PREFS_DEFAULT }, onChange: () => { kick(); UI.follow(); Wx.tell("sound"); } });
    game.settings.registerMenu(MODULE_ID, "weatherSoundTable", { name: "MOINENMAPS.Weather.snd.title", label: "MOINENMAPS.Weather.snd.open", hint: "MOINENMAPS.Weather.snd.menuHint",
      icon: "fa-solid fa-cloud-bolt", type: UI.menuClass(), restricted: false });
  });
  Hooks.on("canvasReady", () => { fadeFrom = performance.now(); kick(); });
  Hooks.on("canvasTearDown", () => stop(600));
  Hooks.on("moinenMapsWeather", (kind) => { if ( kind !== "state" ) kick(); });
  Hooks.on("tabletopAudioLocalReady", () => { kick(); Wx.tell("sound"); });
  // (the SoundPads owner switched its local mix off/on in its gear: stop or start now, the bar shows it at once)
  Hooks.on("tabletopAudioIntegrationsChanged", (keys) => { if ( keys?.includes?.("localApi") ) { kick(); Wx.tell("sound"); } });
  Hooks.once("ready", () => kick());
  // (api.weather.sound: the weather api object is the module api's own, so this is reached as game.modules.get(...).api.weather.sound)
  Wx.weatherApi.sound = soundApi;
}
