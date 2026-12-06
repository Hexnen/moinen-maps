/* MAPSWITCH (owner, 2026-11-16: «przełącznik napisów on off w zniszczeniach, pogodzie i żetonach (zakładki moinen maps) i suwaki
   wielkości»): the comic lettering's switch and size slider of each area, in that area's own tab of the Moinen Maps workspace - a dock
   panel "Comic lettering" added to the Destruction, Weather and Tokens sections (extendSection: their files are unchanged):
     Destruction   destruction lettering (damage, blasts, guns, debris) and, because fire is painted in this tab, fire lettering
     Weather       weather lettering (the storm's thunder)
     Tokens        token lettering (a carried token ploughing through others; with invincible-plus-ultra also its token reactions' words)
   The values are the TABLE's (world settings, sfx-size ON_SETTING / SIZE_SETTING): the workspace is the GM's, a change is written at
   once like every other control of these tabs, and every seat letters by it from its next word (a group switched off: the words up
   leave). The same values stand in the table window ("Comic sound effects on the map"), which a player can read.
   IMPACTSW (owner, 2026-12-06: «osobny włącznik impact frames dla zniszczeń bo teraz wchodzą razem z napisami»): the Destruction tab's
   panel also holds the switch of the blasts' impact frames (world sfxImpact), apart from the words: words off with frames on, or the
   other way round. */
import { extendSection, sectionById } from "../workspace/registry.mjs";
import { esc, T, optCheck, isEcho, writeControl, onWorldSetting } from "../workspace/ui.mjs";
import { SIZE_GROUPS, SIZE_SETTING, ON_SETTING, GROUP_TAB, choicesOf, posOf, codeAt } from "./sfx-size.mjs";
import { groupShown, setGroup, reactLinked, mode, impactOn, setImpact } from "./sfx.mjs";
import { open as openTable, stepText as pctText } from "./sfx-table-ui.mjs";

/** the panel's place in each tab's dock: after this panel (the thing it letters), or last */
const AFTER = { destruction: null, weather: "lightning", tokens: "combat" };
const groupsOf = (tab) => SIZE_GROUPS.filter((g) => GROUP_TAB[g] === tab);
/** the size slider of a group: its positions 1..n are the group's size codes (sfx-size SIZE_CHOICES: uneven steps, so a plain range over
    positions with the percent beside it, not a number field) */
const sizeRow = (g, code) => {
  const id = `mm-sfx-size-${g}`;
  return `<div class="mm-ws-opt mm-ws-range mm-sfx-size"><label for="${id}" data-tooltip="${esc(T("Sfx.tab.sizeHint"))}">${esc(T("Sfx.tab.size"))}</label>`
    + `<span class="mm-sfx-slide"><input type="range" id="${id}" name="size.${g}" min="1" max="${choicesOf(g).length}" step="1" value="${posOf(g, code)}">`
    + `<output for="${id}">${esc(pctText(code))}</output></span></div>`;
};

function html(tab) {
  const rows = groupsOf(tab).map((g) => {
    const p = groupShown(g), linked = g === "tokens" && reactLinked();
    return `<div class="mm-sfx-tab-group${p.on ? "" : " is-off"}" data-group="${g}">
      ${optCheck({ name: `on.${g}`, label: T(`Sfx.on.${g}`), checked: p.on, hint: T(`Sfx.on.${g}Hint`) + (linked ? ` ${T("Sfx.tab.linkedHint")}` : "") })}
      ${sizeRow(g, p.size)}
      ${linked ? `<p class="mm-ws-hint">${esc(T("Sfx.tab.linked"))}</p>` : ""}
    </div>`;
  }).join("");
  // (IMPACTSW: the blasts' impact frames, on their own switch - the Destruction tab only: it paints the blasts)
  const frames = tab === "destruction" ? `<div class="mm-sfx-tab-group mm-sfx-impact" data-group="impact">
      ${optCheck({ name: "impact", label: T("Sfx.impact"), checked: impactOn(), hint: T("Sfx.impactHint") })}
    </div>` : "";
  // (the table's "which sounds" set to Off silences every group: say so here, with the way to that choice)
  const off = `<p class="mm-ws-hint mm-sfx-tab-off" role="status"${mode() === "off" ? "" : " hidden"}><i class="fa-solid fa-triangle-exclamation" inert></i> <span>${esc(T("Sfx.tab.allOff"))}</span>
    <button type="button" class="mm-ws-btn" data-act="sfx-table"><i class="fa-solid fa-burst" inert></i> ${esc(T("Sfx.table.open"))}</button></p>`;
  return `<div class="mm-ws-form mm-sfx-tab">${rows}${frames}${off}</div>`;
}

/** what the world holds, written into the controls (never looking like an edit: ui.mjs writeControl) */
function sync(host) {
  for ( const el of host.querySelectorAll(".mm-sfx-tab-group") ) {
    const g = el.dataset.group; if ( !SIZE_GROUPS.includes(g) ) continue;      // (IMPACTSW: the frames' row - below)
    const p = groupShown(g);
    el.classList.toggle("is-off", !p.on);
    const c = el.querySelector(`[name="on.${g}"]`), r = el.querySelector(`[name="size.${g}"]`);
    if ( c ) writeControl(c, p.on);
    if ( r ) {
      if ( !r.contains(document.activeElement) ) { writeControl(r, posOf(g, p.size)); const o = r.parentElement?.querySelector("output"); if ( o ) o.textContent = pctText(p.size); }
      r.disabled = !p.on;
    }
  }
  const im = host.querySelector('[name="impact"]'); if ( im ) writeControl(im, impactOn());
  const off = host.querySelector(".mm-sfx-tab-off"); if ( off ) off.hidden = mode() !== "off";
}

function mount(host, tab) {
  host.innerHTML = html(tab);
  sync(host);
  const onChange = (ev) => {
    if ( isEcho() ) return;
    const c = ev.target.closest?.("[name]"); if ( !c || !host.contains(c) ) return;
    if ( c.name === "impact" ) { setImpact(c.checked); return; }
    const [what, g] = String(c.name).split(".");
    if ( !SIZE_GROUPS.includes(g) ) return;
    if ( what === "on" ) setGroup(g, { on: c.checked });
    else if ( what === "size" ) setGroup(g, { size: codeAt(g, c.value) });
  };
  // (the percent beside the slider follows it while it is dragged)
  const onInput = (ev) => {
    const c = ev.target; if ( c?.type !== "range" || !host.contains(c) ) return;
    const g = String(c.name).split(".")[1], o = c.parentElement?.querySelector("output");
    if ( SIZE_GROUPS.includes(g) && o ) o.textContent = pctText(codeAt(g, c.value));
  };
  const onClick = (ev) => { if ( ev.target.closest?.('[data-act="sfx-table"]') ) openTable(); };
  host.addEventListener("change", onChange);
  host.addEventListener("input", onInput);
  host.addEventListener("click", onClick);
  const off = onWorldSetting([...SIZE_GROUPS.flatMap((g) => [SIZE_SETTING[g], ON_SETTING[g]]), "sfxLetters", "sfxImpact"], () => sync(host));
  return () => { host.removeEventListener("change", onChange); host.removeEventListener("input", onInput); host.removeEventListener("click", onClick); off(); };
}

for ( const tab of ["destruction", "weather", "tokens"] ) {
  const s = sectionById(tab); if ( !s ) continue;                       // (a section left out - localStorage "mm-destruction" = "off")
  extendSection(tab, { panels: [{ id: "lettering", title: "MOINENMAPS.Sfx.tab.title", icon: "fa-solid fa-burst", open: true, mount: (host) => mount(host, tab) }] });
  // (beside the panel of what it letters, not under a long list: the thunder's under Lightning, the tokens' over the token list)
  const at = AFTER[tab] ? s.panels.findIndex((p) => p.id === AFTER[tab]) : -1;
  if ( at >= 0 ) { const mine = s.panels.pop(); s.panels.splice(at + 1, 0, mine); }
}
