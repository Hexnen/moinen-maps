/**
 * THE SOFT LINK to Moinen's SoundPad (module `moinens-soundpad`; before its 1.0.0 `tabletop-audio-soundpads`, still found as a
 * fallback): its local playback service `api.local` (version 1: layer / mix, see that module's scripts/local-mix.mjs). Both
 * modules work alone; the map's sounds (weather now, destruction later: Data/dev-shared/proposals/maps-soundpads-audio.md) exist
 * only while SoundPad is active and its service is up. No static import of the other module: it is read from `game.modules` each
 * time (it appears at its "ready", after an await), so a world without it costs one property read. The hook names it fires
 * (tabletopAudioLocalReady, tabletopAudioIntegrationsChanged) are the same under both ids.
 */
export const SOUNDPADS_ID = "moinens-soundpad";
export const SOUNDPADS_LEGACY_ID = "tabletop-audio-soundpads";
/**
 * The SoundPad module to talk to: the new id when it is active and the old one is not (with both active the new one stays
 * passive), else the old id when active, else whichever is installed (inactive), else undefined (missing).
 */
export function soundpadsModule() {
  const mods = globalThis.game?.modules;
  const cur = mods?.get?.(SOUNDPADS_ID), old = mods?.get?.(SOUNDPADS_LEGACY_ID);
  if ( cur?.active && !old?.active ) return cur;
  if ( old?.active ) return old;
  return cur ?? old;
}
/** The lowest service version this build talks to. */
export const SERVICE_V = 1;

/** The service, or null (SoundPads not installed / not active / an older build without `api.local` / not ready yet). */
export function soundService() {
  const m = soundpadsModule();
  const s = m?.active ? m.api?.local : null;
  return s && Number(s.v) >= SERVICE_V && typeof s.mix === "function" ? s : null;
}
/**
 * Why there is no service: "missing" (not installed) | "inactive" | "off" (the SoundPads owner switched the service off in its
 * gear: api.localOff) | "old" (no api.local: a build before the local mix) | "loading" | null (up).
 */
export function serviceState() {
  const m = soundpadsModule();
  if ( !m ) return "missing";
  if ( !m.active ) return "inactive";
  if ( soundService() ) return null;
  if ( m.api?.localOff === true ) return "off";
  return m.api ? "old" : "loading";
}
