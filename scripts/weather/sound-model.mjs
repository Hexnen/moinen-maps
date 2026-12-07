/**
 * WEATHER SOUNDS, the pure part (no Foundry, no audio: node-tested in dev/weather-sound.test.mjs; played by weather/sound.mjs through
 * Tabletop Audio SoundPads' local mix service, api.local; plan: Data/dev-shared/proposals/maps-soundpads-audio.md).
 *
 * WHAT IS HEARD is a pure function of the WORLD weather (model.mjs resolve: the scene flag + the shared clock, no client caps), the
 * storm's flashes (storm-model.mjs, also pure) and the table's sound settings (a world setting, the GM's): every seat computes the
 * same mix by itself, nothing is sent. A change "over N s" is a key that ramps every strength along its smoothstep; the beds' gains
 * are read from that ramp four times a second, so the sound blends exactly over the weather's own transition time.
 *
 * NOT EVERY WEATHER SOUNDS (FX_SOUND): rain and wind have beds (the storm = rain + wind + the lightning's thunder); snow, dust and
 * clouds are silent by design; sand and embers are left for later (a sandstorm's wind, an ember crackle).
 *
 * THE FILES are pad layers of Tabletop Audio SoundPads, named by { pad, layer } and found in the pad descriptors at run time (their
 * LOCAL copy: the CDN cannot be streamed). `gain` there is the pad's own default (it evens out the files' loudness); a bed's gain here
 * multiplies it. Onsets were measured offline on the local files (2026-12-07: RMS in 50 ms windows, first window within 12 dB of the
 * loudest) so a close strike's crack can be put ON its flash.
 */
import { thunderAt } from "../sfx/sfx-events.mjs";

/** The table's settings key (world, GM writes; players read). */
export const PREFS_KEY = "weatherSound";
/** The layer groups the GM sets a default volume for (the window's sliders); `all` scales every group. */
export const GROUPS = ["rain", "wind", "thunder"];
export const PREFS_DEFAULT = Object.freeze({ on: true, all: 1, rain: 1, wind: 1, thunder: 1 });
/** A volume slider's range (a multiplier of the profile's own level; 1 = as designed). */
export const VOL = [0, 2];

/** Which weather effect has a sound, and which kind (null: silent by design; "later": a fitting sound exists, not wired yet). */
export const FX_SOUND = Object.freeze({ rain: "bed", wind: "bed", snow: null, sand: "later", dust: null, embers: "later", clouds: null });

/** The beds (looping layers): group, the pad layer, a start offset into the loop (s) so beds of one storm do not breathe together. */
export const BEDS = Object.freeze([
  { id: "rainL", group: "rain", pad: "darkforest", layer: "bg_3", off: 3.1 },     // Light Rain   16 s
  { id: "rainM", group: "rain", pad: "darkforest", layer: "bg_4", off: 7.7 },     // Medium Rain  16 s
  { id: "rainH", group: "rain", pad: "darkforest", layer: "bg_5", off: 1.3 },     // Strong Rain   8 s
  { id: "windL", group: "wind", pad: "darkforest", layer: "bg_1", off: 11.2 },    // Light Wind   30 s
  { id: "windS", group: "wind", pad: "darkforest", layer: "bg_2", off: 19.5 },    // Strong Wind  33 s
  { id: "gale",  group: "wind", pad: "age_of_sail", layer: "bg_7", off: 5.0 }     // Wind Strong (a gale) 16 s: the overdrive only
]);

/**
 * The thunder files per flash kind: the pad layer, `on` its onset (s), `len` how long it is worth hearing (s, cut with a fade), `k` its
 * level against the pad's gain. close = a crack over the scene, mid = a nearer rumble from a side, far = a distant roll.
 */
export const THUNDER = Object.freeze({
  close: [
    { pad: "darkforest", layer: "bg_7", on: 0.35, len: 14, k: 1 },              // Close Thunder        19 s
    { pad: "weirder_things", layer: "bg_21", on: 0.45, len: 8.5, k: 1.1 },      // Thunder Clap          9 s
    { pad: "castle_raven", layer: "bg_35", on: 0.25, len: 6.5, k: 1.3 },        // Thunder Outside      10 s
    { pad: "wuxia", layer: "bg_23", on: 0.8, len: 8.5, k: 1.2 }                 // Thunder: Valley      10 s
  ],
  mid: [
    { pad: "castle_raven", layer: "bg_35", on: 0.25, len: 6.5, k: 0.75 },
    { pad: "wuxia", layer: "bg_23", on: 0.8, len: 8.5, k: 0.7 },
    { pad: "darkforest", layer: "bg_7", on: 0.35, len: 12, k: 0.55 }
  ],
  far: [
    { pad: "darkforest", layer: "bg_6", on: 3.1, len: 14, k: 0.6 },             // Dist. Thunder 31 s (a slow roll that starts at 3.1 s)
    { pad: "vampire", layer: "bg_25", on: 0.25, len: 5, k: 0.9 }                // Thunder Clap 8 s, a quiet file
  ]
});
/** Every pad layer the weather may play (to resolve and preload). */
export const SOURCES = (() => {
  const m = new Map();
  for ( const b of BEDS ) m.set(`${b.pad}/${b.layer}`, { pad: b.pad, layer: b.layer });
  for ( const list of Object.values(THUNDER) ) for ( const t of list ) m.set(`${t.pad}/${t.layer}`, { pad: t.pad, layer: t.layer });
  return [...m.values()];
})();
export const srcKey = (s) => `${s.pad}/${s.layer}`;

/** At most this many thunders at once; a close strike outranks a mid one, a mid one a far one. */
export const MAX_THUNDER = 3;
export const PRIO = { close: 3, mid: 2, far: 1 };
/** How often the beds are read (ms); each read ramps to the gain at the read after it. */
export const TICK_MS = 250;
/** The master switch and a scene change fade over this (ms). */
export const SWITCH_FADE = 1200;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ss = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

/** The stored settings, cleaned (anything missing is the default). */
export function cleanPrefs(v) {
  const o = v && typeof v === "object" ? v : {};
  const out = { on: o.on === undefined ? PREFS_DEFAULT.on : o.on === true };
  for ( const k of ["all", ...GROUPS] ) out[k] = Math.round(clamp(num(o[k], PREFS_DEFAULT[k]), VOL[0], VOL[1]) * 100) / 100;
  return out;
}

/**
 * Equal-power weights of nodes at 0, 1, 2 ... for a position x (the neighbours share by cos / sin, so the sum of squares stays 1 and a
 * crossfade never dips): -> array of `n` weights.
 */
export function crossfade(x, n) {
  const w = new Array(n).fill(0), c = clamp(x, 0, n - 1), i = Math.min(n - 2, Math.floor(c)), f = c - i;
  if ( n === 1 ) { w[0] = 1; return w; }
  w[i] = Math.cos(f * Math.PI / 2); w[i + 1] = Math.sin(f * Math.PI / 2);
  return w;
}

/**
 * THE BEDS' GAINS for a resolved world state `st` (model.mjs resolve: fx { eff: { v, p, s } }, wind { str }) and the cleaned settings:
 * { bedId: gain multiplier } (times the pad's own gain at play time). Rain: three loops crossfaded along its level (light at 1, medium
 * at 2, heavy at 3), louder with the level, a little more in the overdrive; faded in with its presence (0 < v < 1). Wind: light and
 * strong crossfaded the same way, a gale joining in the overdrive; the scene wind's strength adds a quarter.
 */
export function bedGains(st, prefs = PREFS_DEFAULT) {
  const P = cleanPrefs(prefs), out = {};
  for ( const b of BEDS ) out[b.id] = 0;
  if ( !P.on || !st ) return out;
  const r = st.fx?.rain;
  if ( r && r.p > 0 ) {
    const x = clamp(r.s, 0, 2.35), L = r.p * (0.6 + 0.4 * Math.min(x, 2) / 2) * (1 + 0.3 * Math.max(0, x - 2) / 0.35);
    const w = crossfade(x, 3), g = L * P.rain * P.all;
    out.rainL = w[0] * g; out.rainM = w[1] * g; out.rainH = w[2] * g;
  }
  const wd = st.fx?.wind;
  if ( wd && wd.p > 0 ) {
    const x = clamp(wd.s, 0, 2.35), str = clamp(num(st.wind?.str, 0.5), 0, 1);
    const L = wd.p * (0.55 + 0.45 * Math.min(x, 2) / 2) * (0.8 + 0.25 * str), w = crossfade(Math.min(x, 2) / 2, 2), g = L * P.wind * P.all;
    out.windL = w[0] * g; out.windS = w[1] * g; out.gale = ss((x - 1.6) / 0.75) * 0.6 * g;
  }
  return out;
}

/** A small hash of a flash's own seed (storm-model ev.seed) for picking a file: 0..1. */
const pick01 = (seed, salt) => { let h = (Math.imul((seed >>> 0) ^ salt, 0x9e3779b1) >>> 0); h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; };

/**
 * A FLASH'S THUNDER (storm-model flashOf / makeFlash `ev`; `sceneId` the hash seed the lettering uses): -> { key, at (shared ms the
 * file starts), kind, src { pad, layer }, offset (s into the file), duration (s), gain (multiplier of the pad's gain), prio, end } or null.
 * The sound's onset lands on thunderAt (sfx-events: the same instant the thunder WORD letters): a close strike's crack on its flash, a mid
 * or far one 0.5-2 s after (farther = later; the table's instant, not a seat's camera: every seat hears it at once).
 */
export function thunderCue(ev, sceneId = "", prefs = PREFS_DEFAULT) {
  const P = cleanPrefs(prefs);
  if ( !ev || !P.on || !THUNDER[ev.kind] ) return null;
  const list = THUNDER[ev.kind], f = list[Math.floor(pick01(ev.seed ?? ev.k, 0x7d1) * list.length) % list.length];
  const I = clamp(num(ev.I, 0.7), 0, 1.3);
  const lv = ev.kind === "close" ? 0.85 + 0.1 * clamp(num(ev.lv, 2), 1, 3) : 1;
  const shape = ev.kind === "close" ? 0.6 + 0.4 * Math.min(1, I) : ev.kind === "mid" ? 0.55 + 0.45 * Math.min(1, I / 0.7) : 0.5 + 0.5 * Math.min(1, I / 0.4);
  const gain = f.k * shape * lv * P.thunder * P.all;
  if ( gain <= 0.001 ) return null;
  // (the file is skipped into up to PREROLL s before its onset and starts that much before the heard instant: the onset lands ON
  // thunderAt, the attack is not clipped)
  const heard = thunderAt(ev, sceneId), pre = Math.min(f.on, PREROLL), offset = f.on - pre, at = heard - Math.round(pre * 1000);
  return { key: `${ev.kind}|${ev.k}|${ev.t}`, at, heard, kind: ev.kind, src: { pad: f.pad, layer: f.layer }, offset, duration: f.len - offset, gain, prio: PRIO[ev.kind] ?? 0,
    end: at + Math.round((f.len - offset) * 1000), preview: !!ev.preview };
}
/** How far before its onset a thunder file starts (s). */
export const PREROLL = 0.06;

/**
 * THE VOICE LIMIT, the same on every seat (a function of the cues alone, in time order): a cue that would be the (MAX+1)th sounding
 * at its start is dropped when every sounding one has its priority or more; else the lowest, oldest sounding one is cut at that start
 * (`cut` = the shared ms it fades out). -> the kept cues (copies), in time order.
 */
export function limitCues(cues, max = MAX_THUNDER) {
  const list = [...cues].filter(Boolean).sort((a, b) => a.at - b.at || b.prio - a.prio || (a.key < b.key ? -1 : 1)), kept = [];
  for ( const c0 of list ) {
    const c = { ...c0 };
    const live = kept.filter((k) => (k.cut ?? k.end) > c.at);
    if ( live.length >= max ) {
      const low = live.reduce((a, k) => (k.prio < a.prio || (k.prio === a.prio && k.at < a.at) ? k : a));
      if ( c.prio <= low.prio ) continue;
      low.cut = c.at;
    }
    kept.push(c);
  }
  return kept;
}
