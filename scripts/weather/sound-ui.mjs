/* WEATHER SOUNDS window ("Weather sounds" / "Dźwięki pogody"): the table's switch and each layer's default volume (rain, wind, thunder,
   and one for all), the GM's for the whole table (a slider writes when it is let go; every seat follows at once). A player opens the same
   window and reads the GM's settings (locked); each seat's own loudness is Foundry's Environment volume. Under it, what this seat plays
   NOW (read from the audio graph, not the settings) and whether Tabletop Audio SoundPads is there to play it. Opened from the weather
   bar (the sliders button beside the sound checkbox), the module's settings (menu "weatherSoundTable") and `api.weather.sound.open()`.
   Same visual family as the lettering's table window (mm-sfxt tokens), the storm's blue as its accent. */
import { esc } from "../util/html.mjs";
import * as SND from "./sound-model.mjs";
import { serviceState } from "../sound/soundpads-link.mjs";

const I = (k) => game.i18n.localize(`MOINENMAPS.Weather.snd.${k}`);
const F = (k, data) => game.i18n.format(`MOINENMAPS.Weather.snd.${k}`, data);
const pct = (v) => `${Math.round((Number(v) || 0) * 100)} %`;
const ICONS = { all: "fa-volume-high", rain: "fa-cloud-rain", wind: "fa-wind", thunder: "fa-cloud-bolt" };
// (sound.mjs imports this file; the reverse is a lazy import, so neither needs the other while loading)
const runtime = () => import("./sound.mjs");

let SoundWindow = null, Menu = null, win = null;
function windowClass() {
  if ( SoundWindow ) return SoundWindow;
  const { ApplicationV2 } = foundry.applications.api;
  SoundWindow = class WeatherSoundWindow extends ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "moinen-maps-weather-sound", tag: "div", classes: ["mm-sfxt", "mm-wxsnd"],
      window: { title: `MOINENMAPS.Weather.snd.title`, icon: "fa-solid fa-cloud-bolt" },
      position: { width: 520, height: "auto" }
    };
    async _renderHTML() {
      const R = await runtime(), P = R.prefs(), gm = !!game.user?.isGM, why = serviceState();
      const row = (k) => `<div class="mm-sfxt-row" data-snd-row="${k}"><label for="mm-wxsnd-${k}"><i class="fa-solid ${ICONS[k]}" aria-hidden="true"></i> ${esc(I(`g.${k}`))}</label>
          <div class="form-fields"><div class="mm-sfxt-slide"><input type="range" id="mm-wxsnd-${k}" data-snd-vol="${k}" min="${SND.VOL[0]}" max="${SND.VOL[1]}" step="0.05" value="${P[k]}"${gm ? "" : " disabled"}>
          <output data-snd-out="${k}">${pct(P[k])}</output></div></div>
          ${k === "all" ? "" : `<p class="hint"><span class="mm-wxsnd-meter" data-snd-meter="${k}"><span></span></span> <span data-snd-now="${k}"></span></p>`}</div>`;
      const root = document.createElement("div");
      root.className = `mm-sfxt-body${gm ? " is-gm" : " is-player"}${P.on ? "" : " is-off"}`;
      root.innerHTML = `
        <p class="mm-sfxt-banner"><i class="fa-solid ${gm ? "fa-users" : "fa-lock"}" aria-hidden="true"></i><span>${esc(I(gm ? "bannerGm" : "bannerPlayer"))}</span></p>
        ${why ? `<p class="mm-sfxt-banner mm-wxsnd-warn"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>${esc(I(`svc.${why}`))}</span></p>` : ""}
        <fieldset><legend>${esc(I("title"))}</legend>
          <div class="mm-sfxt-row"><label for="mm-wxsnd-on">${esc(I("on"))}</label><div class="form-fields"><input type="checkbox" id="mm-wxsnd-on" data-snd-on${P.on ? " checked" : ""}${gm ? "" : " disabled"}></div>
            <p class="hint">${esc(I("onHint"))}</p></div>
          ${["all", ...SND.GROUPS].map(row).join("")}
          <p class="hint mm-sfxt-foot">${esc(I("volHint"))}</p></fieldset>
        <section class="mm-sfxt-seat" aria-label="${esc(I("seat"))}"><h4>${esc(I("seat"))}</h4><ul>
          <li data-snd-seat></li></ul><p class="hint mm-sfxt-foot">${esc(I("seatHint"))}</p></section>`;
      return root;
    }
    _replaceHTML(result, content) { content.replaceChildren(result); }
    _onFirstRender() {
      // (root listeners once: the content is replaced on every render, the root is not)
      this.element.addEventListener("input", (ev) => {
        const k = ev.target?.dataset?.sndVol; if ( !k ) return;
        const o = this.element.querySelector(`[data-snd-out="${k}"]`); if ( o ) o.textContent = pct(ev.target.value);
      });
      this.element.addEventListener("change", async (ev) => {
        const t = ev.target, R = await runtime();
        if ( t?.dataset?.sndVol ) R.setPrefs({ [t.dataset.sndVol]: Number(t.value) });
        else if ( t?.matches?.("[data-snd-on]") ) R.setPrefs({ on: t.checked });
      });
    }
    _onRender() {
      win = this;
      clearInterval(this._meter);
      this._meter = setInterval(() => this.meter(), 250);
      this.meter();
    }
    /** What this seat plays now, per group: the audio graph's gains (the service's stats). */
    async meter() {
      if ( !this.rendered ) return;
      const R = await runtime(), s = R.status(), beds = s.mix?.beds ?? [], shots = s.mix?.shots ?? [];
      const group = (id) => SND.BEDS.find((b) => b.id === id)?.group;
      const level = { rain: 0, wind: 0, thunder: 0 };
      for ( const b of beds ) if ( b.playing ) level[group(b.id)] = Math.max(level[group(b.id)] ?? 0, b.gain);
      for ( const x of shots ) if ( x.playing ) level.thunder = Math.max(level.thunder, x.gain);
      for ( const k of SND.GROUPS ) {
        const m = this.element?.querySelector(`[data-snd-meter="${k}"] > span`); if ( m ) m.style.width = `${Math.min(100, Math.round(level[k] * 250))}%`;
        const n = this.element?.querySelector(`[data-snd-now="${k}"]`);
        if ( n ) n.textContent = k === "thunder" ? F("nowThunder", { n: shots.filter((x) => x.playing).length })
          : F("nowGain", { v: level[k].toFixed(3) });
      }
      const seat = this.element?.querySelector("[data-snd-seat]");
      if ( seat ) {
        const txt = s.service ? I(`svc.${s.service}`) : !s.on ? I("stOff") : !s.weather ? I("stNoWeather") : s.missing?.length ? F("stMissing", { list: s.missing.join(", ") })
          : game.audio?.locked ? I("stLocked") : I("stPlaying");
        if ( seat.textContent !== txt ) seat.textContent = txt;
      }
    }
    _onClose() { clearInterval(this._meter); if ( win === this ) win = null; }
  };
  return SoundWindow;
}

/** Open (or bring forward) the window. */
export function open() {
  if ( win?.rendered ) { win.bringToFront(); return win; }
  win = new (windowClass())(); win.render({ force: true });
  return win;
}
/** The table's settings changed on this seat (onChange): an open window shows them (never under a slider being dragged: change only). */
export function follow() { try { if ( win?.rendered ) win.render(); } catch {} }
/** The settings menu entry: its button opens the window (players too: they read the table's settings). */
export function menuClass() {
  if ( Menu ) return Menu;
  const { ApplicationV2 } = foundry.applications.api;
  return Menu = class WeatherSoundMenu extends ApplicationV2 { render() { open(); return this; } };
}
