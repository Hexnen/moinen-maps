import { MODULE_ID } from "../config.mjs";
import { api as moduleApi } from "../attrs.mjs";
import * as Geo from "./geometry.mjs";
import { zonesText } from "./presets.mjs";
import * as Marks from "./marks.mjs";
import * as Places from "./places.mjs";
import { esc } from "../util/html.mjs";
import { del } from "../flag-diff.mjs";
import { M, Z, controlsForMe, tokenCenter, visibleToMe } from "./zones.mjs";
import { askLevel, byHud, levelHeld } from "./zones-move.mjs";

/*
 * Split from zones.mjs (cleanup C7, MM-23): token altitude and floors (the flags, their badges, the token HUD). zones.mjs re-exports its
 * public names and wires its hooks.
 */

/* ---------------------------------------------------------------- token altitude (Invincible: ground, elevated, Sky High, Orbit) */

export const ALTS = ["ground", "elevated", "sky", "orbit"];
const OFF_MAP = new Set(["sky", "orbit"]);
/** A token's altitude (its flag; "ground" when unset). */
export const altOf = (doc) => { const a = doc?.getFlag?.(MODULE_ID, "alt"); return ALTS.includes(a) ? a : "ground"; };
/** What the token's `alt` flag says, the values the HUD does not offer included (underground, another dimension, a chase: places.mjs). */
function rawAlt(doc) { const a = doc?.getFlag?.(MODULE_ID, "alt"); return Places.ALT_VALUES.includes(a) ? a : "ground"; }
export async function setAltitude(token, alt, { clearFloor = false } = {}) {
  const doc = token?.document ?? token;
  if ( !doc?.isOwner || !ALTS.includes(alt) ) return;
  const k = `flags.${MODULE_ID}`;
  // (the "in the air above a rooftop" note belongs to the altitude it was set for: setLevel. `clearFloor`: the floor goes in the SAME
  // update - two updates were two changes of level, each held and asked about by tactical play, and their answers undid each other)
  const floor = clearFloor && doc.getFlag?.(MODULE_ID, "floor") != null ? del(`${k}.floor`) : {};
  return doc.update({ ...del(`${k}.air`), ...floor, ...(alt === "ground" ? del(`${k}.alt`) : { [`${k}.alt`]: alt }) });
}

/**
 * What moving between two altitudes costs (book, Movement): ground <-> elevated a quick action (or as part of a move, no action of
 * its own); to or from Sky High or Orbit one full action - straight between any two levels (orbit to the ground is one full action).
 */
export function altCost(from, to) {
  if ( from === to ) return "here";
  return OFF_MAP.has(from) || OFF_MAP.has(to) ? "full" : "quick";
}
/** Life Support (or a spacesuit, which the GM judges): a power by that name keeps a character alive in orbit. */
export function hasLifeSupport(actor) {
  const n = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
  return !!actor?.items?.some((i) => ["lifesupport", "podtrzymywaniezycia"].some((w) => n(i.name).startsWith(w)));
}

/** A small tag on a token that is not on the ground (only where the zones show). */
function altBadge(t) {
  if ( !t || t.destroyed ) return;
  const alt = altOf(t.document), fl = floorOf(t), show = (alt !== "ground" || fl > 0) && !!Z && visibleToMe();
  if ( !show ) { if ( t._mmAlt ) { t._mmAlt.destroy({ children: true }); t._mmAlt = null; } return; }
  const roof = alt === "elevated" && Marks.floorsOf(M, zoneOfToken(t)) > 0;
  const text = fl > 0 && alt === "ground" ? `▦ ${game.i18n.format("MOINENMAPS.Zones.floorN", { n: fl })}`
    : roof ? `▲ ${game.i18n.localize("MOINENMAPS.Zones.roof")}` : `▲ ${game.i18n.localize(`MOINENMAPS.Zones.altShort.${alt}`)}`;
  if ( t._mmAlt?.destroyed ) t._mmAlt = null;
  if ( !t._mmAlt ) {
    const c = new PIXI.Container(); c.eventMode = "none";
    c.addChild(new PIXI.Graphics(), new PIXI.Text("", { fontFamily: "Signika, sans-serif", fontWeight: "700", fontSize: 13, fill: 0xf3e7c9 }));
    c.children[1].anchor.set(0.5); c.children[1].resolution = 3;
    t._mmAlt = t.addChild(c);
  }
  const [G, T] = t._mmAlt.children;
  T.text = text;
  const w = T.width + 12, col = alt === "ground" ? 0xf2c14e : alt === "elevated" ? 0x5cc8ff : alt === "sky" ? 0xc38bff : 0xe06666;
  G.clear().lineStyle({ width: 1.5, color: col }).beginFill(0x15110f, 0.85).drawRoundedRect(-w / 2, -10, w, 20, 9).endFill();
  const s = Math.max(0.6, Math.min(2, t.w / 100));
  t._mmAlt.scale.set(s);
  t._mmAlt.position.set(t.w / 2, -4 * s);
}
const altBadges = () => { for ( const t of canvas.tokens?.placeables ?? [] ) altBadge(t); };
const zoneOfToken = (t) => { const c = tokenCenter(t); return Geo.zoneAt(Z, c.x, c.y); };
/** The floor a token stands on (0: the ground floor or not in a building with floors). */
function floorOf(t) {
  const f = Math.round(Number(t?.document?.getFlag?.(MODULE_ID, "floor")) || 0);
  return f > 0 && Z && Marks.floorsOf(M, zoneOfToken(t)) >= f ? f : 0;
}
/** Put a token on a floor of its building: 0 the ground floor, 1..n a floor, n + 1 the rooftop (elevated). */
export async function setFloor(token, f) {
  const doc = token?.document ?? token;
  if ( !doc?.isOwner ) return;
  const t = doc.object, n = t ? Marks.floorsOf(M, zoneOfToken(t)) : 0;
  f = Math.max(0, Math.min(n + 1, Math.round(Number(f) || 0)));
  const k = `flags.${MODULE_ID}`;
  if ( f === 0 ) return doc.update({ ...del(`${k}.floor`), ...del(`${k}.alt`), ...del(`${k}.air`) });
  if ( f > n ) return doc.update({ ...del(`${k}.floor`), [`${k}.alt`]: "elevated", ...del(`${k}.air`) });
  return doc.update({ [`${k}.floor`]: f, ...del(`${k}.alt`), ...del(`${k}.air`) });
}

/** Token HUD: a button that cycles the altitude (not where the zones are off or not this user's; out of combat it stays). */
function onTokenHUD(hud, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const t = hud.object;
  if ( !root || !t?.document?.isOwner || !Z || !controlsForMe() ) return;
  const col = root.querySelector(".col.right") ?? root.querySelector(".right");
  if ( !col ) return;
  const icon = { ground: "fa-person", elevated: "fa-building-user", sky: "fa-cloud", orbit: "fa-earth-americas" };
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "control-icon mm-z-alt";
  const show = () => {
    const a = altOf(t.document), fl = floorOf(t);
    btn.innerHTML = `<i class="fa-solid ${fl && a === "ground" ? "fa-stairs" : icon[a]}"></i>`;
    const where = fl && a === "ground" ? game.i18n.format("MOINENMAPS.Zones.floorN", { n: fl }) : game.i18n.localize(`MOINENMAPS.Zones.alt.${a}`);
    btn.dataset.tooltip = game.i18n.format("MOINENMAPS.Zones.altHud", { a: where });
    btn.classList.toggle("active", a !== "ground" || fl > 0);
  };
  show();
  // a click opens the four levels, each with what getting there costs from here (book: Movement, vertical movement)
  btn.addEventListener("click", (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    const old = root.querySelector(".mm-z-altpick");
    if ( old ) { old.remove(); return; }
    const a = altOf(t.document), life = hasLifeSupport(t.actor), n = Marks.floorsOf(M, zoneOfToken(t)), fl = floorOf(t);
    const AL = (k, d) => (d ? game.i18n.format(`MOINENMAPS.Zones.${k}`, d) : game.i18n.localize(`MOINENMAPS.Zones.${k}`));
    const item = (key, ic, name, cost, on, warn = "") => `<button type="button" data-alt="${key}" class="${on ? "on" : ""}${warn ? " warn" : ""}"><i class="fa-solid ${ic}" inert></i>
        <span><b>${esc(name)}</b><small>${esc(cost)}${warn ? ` · ${esc(warn)}` : ""}</small></span></button>`;
    const off = (k) => item(k, icon[k], AL(`alt.${k}`), AL(`altCost.${altCost(a, k)}`), a === k, k === "orbit" && !life ? AL("altNoLife") : "");
    let html;
    if ( n > 0 && !OFF_MAP.has(a) ) {
      // inside a building with floors: the ground floor, every floor, the rooftop - each floor a vertical zone of movement
      const cur = a === "elevated" ? n + 1 : fl;
      const lvl = (i) => { const d = Math.abs(i - cur); return d ? AL("altCost.zones", { n: zonesText(d) }) : AL("altCost.here"); };
      const rows = [item("floor:0", "fa-door-open", AL("groundFloor"), lvl(0), cur === 0)];
      for ( let i = 1; i <= n; i++ ) rows.push(item(`floor:${i}`, "fa-stairs", AL("floorN", { n: i }), lvl(i), cur === i));
      rows.push(item(`floor:${n + 1}`, "fa-building-user", AL("roof"), lvl(n + 1), cur === n + 1));
      html = `${rows.reverse().join("")}<hr>${off("sky")}${off("orbit")}`;
    } else html = ALTS.map(off).join("");
    const pick = document.createElement("div");
    pick.className = "mm-z-altpick";
    pick.innerHTML = html;
    pick.addEventListener("click", (e) => byHud(t.document, async () => {
      const b = e.target.closest("[data-alt]"); if ( !b ) return;
      e.preventDefault(); e.stopPropagation();
      const k = b.dataset.alt;
      pick.remove();
      if ( k.startsWith("floor:") ) { await setFloor(t, Number(k.slice(6))); show(); return; }
      if ( k === "orbit" && !hasLifeSupport(t.actor) ) ui.notifications.warn(game.i18n.format("MOINENMAPS.Zones.altNoLifeWarn", { name: t.name }));
      // Orbit goes through the orbit module when it is on (a request that never sticks; the token really moves - its copy in orbit
      // carries no floor, so the floor is not cleared here: a separate write was a change of level of its own, held and asked twice)
      if ( k === "orbit" && moduleApi.orbit && game.settings.get(MODULE_ID, "orbit") !== false ) {
        // (it changes no flag here, so the hold of tactical play is asked by hand: tactical({ levels: true }))
        if ( levelHeld(t.document) ) { askLevel(t.document, { alt: "orbit", floor: null, air: null }, () => moduleApi.orbit.send(t), "hud"); return; }
        await moduleApi.orbit.send(t); show(); return;
      }
      await setAltitude(t, k, { clearFloor: true });
      show();
    }));
    btn.after(pick);
  });
  btn.addEventListener("contextmenu", (ev) => { ev.preventDefault(); ev.stopPropagation(); byHud(t.document, async () => { await setFloor(t, 0); show(); }); });      // (setFloor(0) is the ground: floor, alt and air go in one update)
  col.append(btn);
}

// (for zones.mjs and its other parts)
export { rawAlt, altBadge, altBadges, zoneOfToken, floorOf, onTokenHUD };
