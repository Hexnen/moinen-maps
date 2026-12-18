import { MODULE_ID } from "../config.mjs";
import * as Zones from "./zones.mjs";
import * as HL from "./highlight.mjs";
import { ZoneHighlightLayer } from "./highlight-layer.mjs";
import { pairKey } from "./marks.mjs";
import * as View from "./view.mjs";
import * as Room from "./room.mjs";
import { piecesHtml } from "./signs-core.mjs";
import { esc } from "../util/html.mjs";
import { t } from "../util/i18n.mjs";
import { emitter, listenWithHello } from "./net.mjs";
import { scope } from "../util/scope.mjs";
import { boardLabels, boardLabelsMoved, measureFree, measureFreeSoon, ours, quietly, reachable, reveal, safeArea, safeNow, sameFree, sayPicking, toClient } from "./label-layout.mjs";
import { dropFrom, onSocket } from "./interact-socket.mjs";

/**
 * Highlights and zone picking, wired (dev/zones-api.md 17-18): the public calls a combat module makes, the module socket that
 * carries a highlight or a pick request to the users it is meant for, and the pointer while a zone is being picked.
 *
 *  - api.highlight(spec) shows a set of zones and borders with colours and labels: on the calling client, and (a GM's call) on the
 *    clients of the users it names. A highlight goes over the socket ONLY to those users (the server honours `recipients`), so a
 *    player's browser never receives what is not meant for it. It belongs to the scene it was made on and is gone when that scene
 *    closes; a client that opens the scene later asks for what is meant for it.
 *  - api.pick(opts) lets this client's user - or, asked by a GM, another user - click one of the allowed zones; the call resolves
 *    with the chosen place, or with why none was chosen.
 *
 *  - The free part of the screen: other interface parts say which edges of the window their bars cover (api.uiInset), the rest
 *    is found by looking (what lies over the map's canvas). The pick's banner keeps clear of what is at the top, zones on offer
 *    that no click can reach (under a bar, off the screen) are counted at the edge they lie beyond and brought in on request
 *    (api.reveal).
 *
 * Highlights and picks are not stored anywhere: they are a show, not a state. Nothing here reads a rule.
 */

const STORE = new HL.HighlightStore();
/** What this client sent to others: id -> { h (the cleaned highlight), remote ("all" | [userId]) }. */
const SENT = new Map();
let layer = null, autoId = 0, PICK = null, pickSeq = 0, askSeq = 0;
/** Picks asked of other users: request id -> { user, resolve, timer }. */
const ASKED = new Map();

const L = (k, d) => t(`Zones.${k}`, d);
const me = () => game.user?.id ?? null;
const sceneId = () => canvas.scene?.id ?? null;
const gmIds = () => (game.users?.filter?.((u) => u.isGM) ?? []).map((u) => u.id);
const emit = emitter("zones");
const wire = (h) => ({ id: h.id, zones: h.zones, borders: h.borders, order: h.order });

/* ---------------------------------------------------------------- drawing */

const idOf = (key) => Zones.zonesApi.idOf(key);
function pairOfIds(a, b) { return Zones.zones()?.adj.get(a)?.has(b) ? pairKey(a, b) : null; }

/** What shows now: the highlights, with the zones a running pick offers laid over them where they carry no highlight of their own. */
function shown() {
  const out = STORE.compose(idOf, pairOfIds);
  if ( PICK ) for ( const [id, e] of PICK.allowed ) {
    const has = out.zones.get(id);
    // (an area shown under the pointer - board.mjs pickArea - stays on top of what is on offer)
    if ( has?.of?.startsWith("~area") ) continue;
    if ( !has || e.label ) {
      // (section 40: the signs go with the words they stand for - the label's with the label, the tip's with the tip)
      const signs = { ...(e.label ? e.signs?.label ? { label: e.signs.label } : {} : has?.signs?.label ? { label: has.signs.label } : {}), ...(e.tip ? e.signs?.tip ? { tip: e.signs.tip } : {} : has?.signs?.tip ? { tip: has.signs.tip } : {}) };
      out.zones.set(id, { zone: e.zone, id, color: e.color, style: "fill", label: e.label ?? has?.label ?? null, tip: e.tip ?? has?.tip ?? null, ...(Object.keys(signs).length ? { signs } : {}), of: "~pick" });
    }
  }
  return out;
}

/** Draw again (cheap when nothing changed: the layer keeps what it drew under one key). */
export function redraw() {
  const Z = Zones.zones();
  if ( !canvas?.ready && !layer ) return;
  if ( !layer ) {
    if ( !Z || (!STORE.size && !PICK) ) return;
    layer = new ZoneHighlightLayer();
  }
  const look = Zones.look();
  const marks = new Map();
  for ( const [pk, m] of Zones.marks()?.borders ?? [] ) if ( Number.isFinite(m.x) ) marks.set(pk, { x: m.x, y: m.y });
  layer.render(Z, Z ? shown() : { zones: new Map(), borders: new Map() }, {
    zoom: canvas.stage?.scale.x ?? 1, key: `${STORE.version}|${Zones.zonesApi.version()}|${PICK?.seq ?? 0}`,
    pick: PICK?.allowed ?? null, marks,
    // (a label keeps clear of the badges, icons and passage marks the zones show to this user, and of the tokens this user sees)
    // (section 41: and of the pills the board puts at tokens and on lines - a token's hit chance never lies under a zone's warning)
    blocks: () => ({ boxes: [...(look && Zones.visibleToMe() ? Zones.displayBoxes() : []), ...boardLabelBlocks(), ...uiBlocks()], tokens: tokenBoxes() }),
    zoneAt: (x, y) => Zones.zonesApi.zoneAt(x, y), grid: Zones.gridSize()
  });
}

/** The board's pills as boxes the highlights' labels keep clear of (as hard as a token: a label under a label cannot be read). */
function boardLabelBlocks() {
  try { return (boardLabels() ?? []).map((b) => ({ zone: null, kind: "label", x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 })); } catch { return []; }
}
/**
 * The panels other modules declared (uiAvoid boxes, uiInset bars) as boxes in scene pixels, kind "ui": a warning on a zone keeps
 * out from under them where it can (section 41). Nothing declared: nothing (a table without such modules looks as before).
 */
function uiBlocks() {
  if ( (!AVOIDS.size && !INSETS.size) || typeof canvas?.canvasCoordinatesFromClient !== "function" ) return [];
  const out = [], toScene = (b) => {
    const a = canvas.canvasCoordinatesFromClient({ x: b.x0, y: b.y0 }), c = canvas.canvasCoordinatesFromClient({ x: b.x1, y: b.y1 });
    if ( [a.x, a.y, c.x, c.y].every(Number.isFinite) ) out.push({ zone: null, kind: "ui", x0: a.x, y0: a.y, x1: c.x, y1: c.y });
  };
  try {
    for ( const b of uiAvoids() ) toScene(b);
    const i = uiInsets(), W = vw(), H = vh();
    if ( i && Number.isFinite(W) && Number.isFinite(H) ) {
      if ( i.top > 0 ) toScene({ x0: 0, y0: 0, x1: W, y1: i.top });
      if ( i.bottom > 0 ) toScene({ x0: 0, y0: H - i.bottom, x1: W, y1: H });
      if ( i.left > 0 ) toScene({ x0: 0, y0: 0, x1: i.left, y1: H });
      if ( i.right > 0 ) toScene({ x0: W - i.right, y0: 0, x1: W, y1: H });
    }
  } catch {}
  return out;
}
/** U125 (a): the same panels for the board's token labels (scene px; nothing declared: none) */
export const uiBlocksScene = () => uiBlocks().map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 }));
/** The tokens this user sees, as boxes in scene pixels, where they stand (their documents: not where an animation has them now). */
function tokenBoxes() {
  const g = Zones.gridSize(), out = [];
  for ( const t of canvas.tokens?.placeables ?? [] ) {
    const d = t.document;
    if ( !d || !(t.visible || t.controlled) ) continue;
    out.push({ x0: d.x, y0: d.y, x1: d.x + (d.width ?? 1) * g, y1: d.y + (d.height ?? 1) * g });
  }
  return out;
}
/**
 * A token came, went or moved: the labels take their spots again - once the change is known and once more when the move's animation
 * and the sight that follows it are over. Nothing while no label shows.
 */
let placeTimers = [];
function onTokens(doc, change = null) {
  if ( !layer?.items.length || doc?.parent !== canvas.scene ) return;
  if ( change && !["x", "y", "width", "height", "hidden"].some((k) => k in change) ) return;
  for ( const t of placeTimers ) clearTimeout(t);
  placeTimers = [60, 900].map((ms) => setTimeout(() => layer?.place(), ms));
}

/* ---------------------------------------------------------------- the free part of the screen */

/** What other interface parts declared: id -> spec ({ top, right, bottom, left }, each px | Element | selector | () => px; or a function giving that). */
const INSETS = new Map();
const vw = () => Number(globalThis.innerWidth), vh = () => Number(globalThis.innerHeight);
const hasDom = () => Number.isFinite(vw()) && Number.isFinite(vh()) && typeof globalThis.document?.elementFromPoint === "function" && typeof canvas?.clientCoordinatesFromCanvas === "function";
/** How far an element reaches in from a side of the window (0: not there, not shown). */
function reachOf(side, el) {
  if ( typeof el === "string" ) { try { el = document.querySelector(el); } catch { el = null; } }
  if ( typeof el?.getBoundingClientRect !== "function" ) return 0;
  const r = el.getBoundingClientRect();
  if ( !(r.width > 0 && r.height > 0) ) return 0;
  try { const cs = getComputedStyle(el); if ( cs.visibility === "hidden" || cs.display === "none" ) return 0; } catch {}
  return side === "top" ? r.bottom : side === "bottom" ? vh() - r.top : side === "left" ? r.right : vw() - r.left;
}
function resolveInset(spec) {
  let o = spec;
  if ( typeof o === "function" ) { try { o = o(); } catch { o = null; } }
  if ( !o || typeof o !== "object" ) return null;
  const out = {};
  for ( const s of View.SIDES ) {
    let v = o[s];
    if ( typeof v === "function" ) { try { v = v(); } catch { v = 0; } }
    out[s] = typeof v === "number" ? v : v ? reachOf(s, v) : 0;
  }
  return View.cleanInsets(out);
}
/**
 * Say which edges of the window an interface part covers, so the map's own interface keeps clear of it (the pick's banner, the
 * zones a pick has to bring into view):
 *   uiInset("my-module.dock", { bottom: 180 })                 px in from that side
 *   uiInset("my-module.dock", { bottom: "#my-dock" })          an element (or a selector): measured whenever it is asked, 0 while it is not shown
 *   uiInset("my-module.dock", () => ({ bottom: n }))           worked out whenever it is asked
 *   uiInset("my-module.dock", null)                            taken back
 * Per client, until reload. Returns the function that takes it back.
 */
export function uiInset(id, spec = null) {
  id = String(id ?? "");
  if ( !id ) return () => {};
  // (a running pick lays itself out again: its banner and its chips keep clear of what was just declared)
  const again = () => { const p = PICK; if ( p ) setTimeout(() => layoutPick(p), 0); };
  if ( spec == null || spec === false ) INSETS.delete(id); else INSETS.set(id, spec);
  again();
  return () => { if ( INSETS.get(id) === spec ) { INSETS.delete(id); again(); } };
}
/** The declared insets now, as one: { top, right, bottom, left } in px (`extra`: one more, counted with them). */
export const uiInsets = (extra = null) => View.sumInsets([...[...INSETS.values()].map(resolveInset), View.cleanInsets(extra)]);

/* ---------------------------------------------------------------- boxes the map's floating things keep clear of (section 41) */

/** What other interface parts asked the map to keep clear of: id -> what (an element, a selector, a box, a function, a list of them). */
const AVOIDS = new Map();
/** One "what" as client boxes (an element or a selector: where it is now, nothing while it is absent or not shown). */
function boxesOf(what, depth = 0) {
  if ( what == null || what === false || depth > 3 ) return [];
  if ( typeof what === "function" ) { let v; try { v = what(); } catch { v = null; } return boxesOf(v, depth + 1); }
  if ( Array.isArray(what) ) return what.flatMap((w) => boxesOf(w, depth + 1));
  if ( typeof what === "string" ) {
    let els = [];
    try { els = [...(document.querySelectorAll?.(what) ?? [])]; } catch { els = []; }
    return els.flatMap((e) => boxesOf(e, depth + 1));
  }
  if ( typeof what.getBoundingClientRect === "function" ) {
    if ( what.isConnected === false ) return [];
    try { const cs = getComputedStyle(what); if ( cs.visibility === "hidden" || cs.display === "none" ) return []; } catch {}
    const r = what.getBoundingClientRect();
    const b = Room.cleanBox({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
    return b ? [b] : [];
  }
  const b = Room.cleanBox(what);
  return b ? [b] : [];
}
/**
 * Ask the map's floating things - a menu at a thing (api.menu, the menus of api.onContext), the director's "My view" chip - to keep
 * clear of a part of the screen that is not a bar along an edge (a panel at the side, a banner at the bottom centre, a desk):
 *   uiAvoid("my-module.desk", "#my-desk")                 an element or a selector (every match): measured whenever it is asked
 *   uiAvoid("my-module.note", { x, y, width, height })     a box in client px (also { x0, y0, x1, y1 })
 *   uiAvoid("my-module.all", () => [el, box, ...])         worked out whenever it is asked
 *   uiAvoid("my-module.desk", null)                        taken back
 * Per client, until reload. Returns the function that takes it back. A box that leaves no room is given up as little as it can be:
 * the thing stands where it covers the least of the boxes.
 */
export function uiAvoid(id, what = null) {
  id = String(id ?? "");
  if ( !id ) return () => {};
  if ( what == null || what === false ) AVOIDS.delete(id); else AVOIDS.set(id, what);
  return () => { if ( AVOIDS.get(id) === what ) AVOIDS.delete(id); };
}
/** The boxes asked for, as they are now: [{ id, x0, y0, x1, y1 }] in client px (`extra`: more of them, for this call). */
export function uiAvoids(extra = null) {
  const out = [];
  for ( const [id, what] of AVOIDS ) for ( const b of boxesOf(what) ) out.push({ id, ...b });
  for ( const b of boxesOf(extra) ) out.push({ id: null, ...b });
  return out;
}

/* ---------------------------------------------------------------- the labels of the map, the free screen, safeArea, reveal: label-layout.mjs */
/* ---------------------------------------------------------------- highlights */

/**
 * Show a set of zones and borders (highlight.mjs has the shape):
 *   highlight({ id?, zones: [key | spot | { zone, color, style, label, tip }], borders: [key | [a, b] | { border, color, style, label, tip }],
 *               color, style, borderColor, borderStyle, users, order })
 * `users`: absent - this client only; "all"; "gm"; a user id or a list of them (a GM's call; a player's highlight stays on the
 * player's own client). The same `id` again replaces what it showed, for everyone it was shown to. Returns the id, or null when
 * the spec names nothing.
 */
export function highlight(spec) {
  const h = HL.cleanHighlight(spec, me());
  // (the same id with nothing left to show replaces the set too: what stood under it goes, here and where it was sent)
  if ( !h ) { const id = HL.idOf(spec); if ( id != null ) clearHighlights(id); return null; }
  if ( h.users && !game.user?.isGM ) h.users = null;
  // (the page load is part of a made-up id: the same user's second tab counts from 1 too, and its sets must not take this one's place)
  h.id ??= `${me() ?? "x"}.${HL.BOOT}.${++autoId}`;
  const aud = HL.audience(h.users, me(), gmIds());
  // the users it was shown to before and is not meant for now lose it
  const old = SENT.get(h.id);
  if ( old ) {
    const still = aud.remote === "all" ? null : new Set(aud.remote ?? []);
    const gone = old.remote === "all" ? (aud.remote === "all" ? [] : "all") : old.remote.filter((u) => still && !still.has(u));
    if ( gone === "all" ) emit({ op: "hl", del: [h.id] });
    else if ( gone.length ) emit({ op: "hl", del: [h.id] }, gone);
  }
  if ( aud.remote ) { SENT.set(h.id, { h, remote: aud.remote }); emit({ op: "hl", set: [wire(h)] }, aud.remote === "all" ? null : aud.remote); }
  else SENT.delete(h.id);
  if ( aud.local ) STORE.set(h, null); else STORE.remove({ id: h.id });
  redraw();
  return h.id;
}

/**
 * Take highlights away: clearHighlights(id), clearHighlights({ id }), clearHighlights({ prefix }) (every id that starts with it),
 * clearHighlights() (everything this client made), clearHighlights({ all: true }) (also what others showed here - on this client
 * only). What this client sent to other users goes from their screens too. Returns how many went from this client's screen.
 * Anything else (null, a number, { id: null }) names no set: nothing goes, 0.
 */
export function clearHighlights(o = {}) {
  const f = HL.clearFilter(o);
  if ( !f ) return 0;                                                   // what names no set (null, an id of nothing) takes nothing away
  const match = (id) => (f.id == null || id === f.id) && (f.prefix == null || id.startsWith(f.prefix));
  for ( const [id, s] of [...SENT] ) {
    if ( !match(id) ) continue;
    emit({ op: "hl", del: [id] }, s.remote === "all" ? null : s.remote);
    SENT.delete(id);
  }
  const gone = STORE.remove({ id: f.id ?? null, prefix: f.prefix ?? null, ...(f.all || f.id != null || f.prefix != null ? {} : { from: null }) });
  if ( gone.length ) redraw();
  return gone.length;
}

/** The highlights on this client's screen: [{ id, zones, borders, order, from (null: made here, else the user id of the GM who sent it) }]. */
export const highlights = () => STORE.list().map((h) => ({ id: h.id, zones: h.zones.map((e) => ({ ...e })), borders: h.borders.map((e) => ({ ...e })), order: h.order, from: h.from }));

/**
 * The zones a mover can reach, highlighted with their distance (api.reach counted for the profile): within one movement action
 * in the "move" colour, only with the stress option in the "stress" colour, its own zone outlined; farther zones are left out
 * unless `beyond: true` (grey, dashed). opts: { id = "reach", users, max, beyond, labels = true, order }. Returns the id (null:
 * nowhere to go).
 */
export function showReach(where, profile = {}, { id = "reach", users = null, max = Infinity, beyond = false, labels = true, order = 0 } = {}) {
  const rows = Zones.reach(where, profile, { max });
  const zones = [];
  for ( const r of rows ) {
    const w = r.cost?.within ?? (r.d === 0 ? "free" : "plain");
    if ( w === "no" && !beyond ) continue;
    zones.push({ zone: r.zone, color: w === "free" ? "here" : w === "plain" ? "move" : w === "stress" ? "stress" : "blocked", style: w === "free" ? "outline" : w === "no" ? "dashed" : "fill", label: labels && r.d > 0 ? String(r.d) : null });
  }
  return zones.length ? highlight({ id, zones, users, order }) : null;
}

/* ---------------------------------------------------------------- picking a zone */

/** Put a tip beside the pointer (client px), on the other side of it where it would leave the window. */
export function placeTip(el, at) {
  const r = el.getBoundingClientRect?.() ?? null, w = r?.width || 0, h = r?.height || 0, vw = Number(globalThis.innerWidth) || 1e9, vh = Number(globalThis.innerHeight) || 1e9;
  let x = at.x + 16, y = at.y + 18;
  if ( x + w > vw - 6 ) x = at.x - 12 - w;
  if ( y + h > vh - 6 ) y = at.y - 12 - h;
  el.style.left = `${Math.max(6, x)}px`; el.style.top = `${Math.max(6, y)}px`;
}

/**
 * Let a user pick a zone by clicking it. Resolves - never rejects - with
 *   { ok: true, zone (key), id, spot, place, x, y }                       the place picked and the scene point of the click
 *   { ok: false, reason: "cancelled" | "replaced" | "noZones" | "sceneChanged" | "timeout" | "userGone" | "notGM" | "noScene" }
 * opts: { zones: [key | spot | { zone | spot, label, tip, color }] (absent: any zone), title, hint, color, timeout (ms),
 *         user (a user or user id: ask that user - a GM's call; absent: this client's user),
 *         inset ({ top, right, bottom, left } px: covered edges of the window, on top of what uiInset declared),
 *         reveal (true: zones on offer no click can reach are counted at the edge they lie beyond and brought in on a click there,
 *                 and when none is in reach at the start the nearest comes into view; "fit": at the start the view moves so that all
 *                 of them are in reach; false: the view is left alone), edgePan (false: resting the pointer at such an edge does not slide the map) }
 * A spot string in `zones` ("z3:elevated", "z3:f2") is the place the answer carries; a bare key answers with the zone's ground
 * level. The zones on offer are shown in their colour with their label (a highlight already on a zone stays, unless the entry
 * brings a label of its own); the others are dimmed. A click on a zone on offer picks it; Escape, a right-click or the Cancel
 * button gives it up; a new pick replaces a running one. Right-drag still pans, the wheel still zooms.
 */
export function pick(opts = {}) {
  const user = opts?.user?.id ?? opts?.user ?? null;
  if ( user && user !== me() ) return askUser(user, opts);
  const P = HL.cleanPick(opts);
  if ( !P ) return Promise.resolve({ ok: false, reason: "noZones" });
  // (board.mjs: what a move or an area pick adds under the pointer - this client's own picks only)
  if ( opts?._ext && typeof opts._ext === "object" ) P.ext = opts._ext;
  return pickHere(P);
}
export const picking = () => !!PICK;
/** Give up the pick running on this client (`user`: the pick a GM asked of that user). True when there was one. */
export function cancelPick({ user = null } = {}) {
  const u = user?.id ?? user;
  if ( u && u !== me() ) {
    let any = false;
    for ( const [rid, a] of ASKED ) if ( a.user === u ) { any = true; emit({ op: "pickCancel", rid }, [u]); }
    return any;
  }
  if ( !PICK ) return false;
  endPick({ ok: false, reason: "cancelled" });
  return true;
}

/** The zones a pick offers, by their id now: id -> entry. */
function allowedOf(P) {
  const allowed = new Map();
  if ( P.zones ) for ( const e of P.zones ) { const id = idOf(e.zone); if ( id >= 0 ) allowed.set(id, e); }
  else for ( const z of Zones.zones()?.zones ?? [] ) { const key = Zones.zonesApi.keyOf(z.id); allowed.set(z.id, { zone: key, spot: key, label: null, tip: null, color: P.color }); }
  return allowed;
}

function pickHere(P) {
  if ( PICK ) endPick({ ok: false, reason: "replaced" });
  const Z = Zones.zones();
  if ( !Z || !canvas?.ready ) return Promise.resolve({ ok: false, reason: "noZones" });
  const allowed = allowedOf(P);
  if ( !allowed.size ) return Promise.resolve({ ok: false, reason: "noZones" });
  return new Promise((resolve) => {
    PICK = { P, allowed, resolve, seq: ++pickSeq, offs: scope(), hover: -1, down: null, rdown: null, raf: 0, at: null, banner: null, tip: null, rid: null, from: null, slid: -Infinity, wheel: -Infinity,
      // fxl2 (U211): where the user last aimed - the scene point under the pointer at its last own move (or at a refused press), and when
      aimW: null, aimT: -Infinity, aimWait: -Infinity,
      // the way to zones no click can reach: the free stretch found by looking, the zones hidden per side, their chips, the slide
      way: { free: null, safe: null, hidden: [], chips: new Map(), timer: 0, due: 0, push: null, first: true } };
    startPick();
    redraw();
    // (board.mjs: the pick runs - only now is anything said about it to others)
    try { P.ext?.start?.(); } catch ( err ) { console.warn(`${MODULE_ID} | zones: pick`, err); }
  });
}
/** End the pick running on this client when `test(ext)` says so (board.mjs: the mover of a move pick was deleted). True when it ended. */
export function endPickIf(test, result) {
  if ( !PICK ) return false;
  let hit = false;
  try { hit = !!test(PICK.P.ext ?? null); } catch { hit = false; }
  if ( hit ) endPick(result);
  return hit;
}

function endPick(result) {
  const p = PICK;
  if ( !p ) return;
  PICK = null;
  p.offs.dispose(true);
  cancelAnimationFrame(p.raf);
  clearTimeout(p.way.timer); if ( p.way.push ) cancelAnimationFrame(p.way.push.raf); p.way.push = null;
  for ( const c of p.way.chips.values() ) c.remove();
  p.way.chips.clear();
  p.banner?.remove(); p.tip?.remove();
  document.body.classList.remove("mm-z-picking", "mm-z-pick-ok", "mm-z-pick-no");
  sayPicking(false);
  layer?.setHover(-1);
  try { result = p.P.ext?.end?.(result) ?? result; } catch ( err ) { console.warn(`${MODULE_ID} | zones: pick`, err); }
  redraw();
  p.resolve(result);
}


const GAP = 8;
/** The interface part an element belongs to, as a box: the piece that sits directly on the page (a bar, a panel), else the element itself. */
function partBox(e) {
  let w = e;
  while ( w.parentElement && w.parentElement !== document.body && w.parentElement.id !== "interface" ) w = w.parentElement;
  const r = w.getBoundingClientRect();
  return r.height > vh() * 0.45 ? e.getBoundingClientRect() : r;
}
/** Does this element draw anything of its own (a fill, an image, a border, a picture, words)? */
function painted(e, cs) {
  if ( /^(img|svg|canvas|video)$/i.test(e.tagName ?? "") ) return true;
  const bg = cs.backgroundColor ?? "";
  if ( bg && bg !== "transparent" && !/,\s*0\)$/.test(bg) ) return true;
  if ( (cs.backgroundImage ?? "none") !== "none" ) return true;
  if ( parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0 ) return true;
  for ( const n of e.childNodes ?? [] ) if ( n.nodeType === 3 && n.nodeValue.trim() ) return true;
  return false;
}
/**
 * The boxes of what is drawn inside a stretch of the window but lets clicks through (pointer-events: none: a tracker bar on a
 * player's screen) - a look by points cannot find those. Whole-window overlays (weather, tints) are left out.
 */
function unseenBoxes(x0, y0, x1, y1, skip) {
  const out = [];
  if ( typeof getComputedStyle !== "function" || !document.body?.children ) return out;
  const view = canvas.app.view, tall = vh() * 0.45;
  let left = 3000;
  const walk = (e) => {
    for ( const c of e.children ?? [] ) {
      if ( --left < 0 ) return;
      if ( c === view || skip(c) ) continue;
      const cs = getComputedStyle(c);
      if ( cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0 ) continue;
      const r = c.getBoundingClientRect();
      const hit = r.width > 0 && r.height > 0 && r.right > x0 && r.left < x1 && r.bottom > y0 && r.top < y1;
      if ( hit && cs.pointerEvents === "none" && r.height < tall && painted(c, cs) ) out.push({ top: r.top, bottom: r.bottom });
      if ( hit || !(r.width > 0 && r.height > 0) ) walk(c);          // a part without a size of its own may still hold placed pieces
    }
  };
  walk(document.body);
  return out;
}
/**
 * Put the banner where nothing else is. uxd (U160, U140): at the BOTTOM of the window, centred on the free stretch, just above the
 * declared bottom bar (a dock and the panel armed on it) - where the eye and the hand are when a pick starts (the button that armed
 * it), one place for one action - and above whatever else lies in its column there (found by looking, as before: the armed panel
 * over the dock, a strip that lets clicks through; not the places a panel keeps for itself while empty). It stays in the lower half
 * (no room there: it stays where it was). It lets clicks through to the
 * map (only its Cancel button takes them) and fades while the pointer is under it: a zone under it is seen and picked.
 */
function placeBanner(p) {
  const el = p.banner;
  if ( !el || !hasDom() || typeof document.elementsFromPoint !== "function" || typeof el.getBoundingClientRect !== "function" ) return;
  const r = el.getBoundingClientRect(), w = r.width, h = r.height, view = canvas.app.view;
  if ( !(w > 0 && h > 0) ) return;
  const s = safeNow(p.P.inset, p.way.free), cx = s.w >= w + 2 * GAP ? s.x + s.w / 2 : vw() / 2;
  const x0 = Math.min(Math.max(cx - w / 2, GAP), Math.max(GAP, vw() - w - GAP));
  const start = vh() - uiInsets(p.P.inset).bottom - GAP - h, minY = vh() * 0.5;
  const skip = (e) => e === el || ours(e) || e.classList?.contains("mm-z-tip");
  const unseen = unseenBoxes(x0, minY - GAP, x0 + w, start + h + GAP, skip);
  let y = start;
  quietly(() => {
    for ( let n = 0; n < 8; n++ ) {
      const boxes = [...unseen];
      for ( let j = 0; j < 3; j++ ) for ( let i = 0; i < 7; i++ ) {
        const px = x0 + 2 + ((w - 4) * i) / 6, py = y - GAP + 1 + ((h + 2 * GAP - 2) * j) / 2;      // the gap around it is looked at too
        for ( const e of document.elementsFromPoint(px, py) ) {
          if ( e === view || e === document.body || e === document.documentElement ) break;
          if ( el.contains(e) || skip(e) ) continue;
          const b = partBox(e); boxes.push({ top: b.top, bottom: b.bottom });
          break;
        }
      }
      const next = View.clearYUp(y, h, boxes, GAP, minY);
      if ( next === y ) break;
      y = next;
    }
  });
  el.style.left = `${Math.round(x0 + w / 2)}px`; el.style.top = `${Math.round(y)}px`;
  p.bannerBox = { x0, y0: y, x1: x0 + w, y1: y + h };
}

const CHEVRON = { top: "fa-chevron-up", bottom: "fa-chevron-down", left: "fa-chevron-left", right: "fa-chevron-right" };
/** Count the zones on offer no click can reach, per side of the free stretch, and show a chip at each such side. */
function updateWay(p) {
  const w = p.way;
  clearTimeout(w.timer); w.timer = 0;
  if ( PICK !== p || !hasDom() ) return;
  const Z = Zones.zones();
  w.safe = safeNow(p.P.inset, w.free);
  w.hidden = [];
  // (any zone may be picked: there is always one in reach - nothing to lead to)
  if ( Z && p.P.zones && p.P.reveal !== false ) quietly(() => { for ( const id of p.allowed.keys() ) {
    const z = Z.zones[id];
    if ( !z || reachable(z) ) continue;
    // (its side: the edge of the free stretch its label lies beyond - under a window inside the stretch: the edge it is nearest to)
    const at = toClient(z.label);
    w.hidden.push({ id, at, side: View.sideOf(at, w.safe, true) });
  } });
  const count = { top: 0, right: 0, bottom: 0, left: 0 };
  for ( const hd of w.hidden ) count[hd.side]++;
  const s = w.safe, br = p.banner?.getBoundingClientRect?.() ?? null;
  for ( const side of View.SIDES ) {
    let chip = w.chips.get(side);
    if ( !count[side] ) { if ( chip ) { chip.remove(); w.chips.delete(side); } continue; }
    if ( !chip ) {
      chip = document.createElement("button");
      chip.type = "button"; chip.className = `mm-z-pickway mm-z-pickway-${side}`;
      chip.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); leadTo(p, side); });
      document.body.append(chip);
      w.chips.set(side, chip);
    }
    const text = L(`pick.way.${side}`, { n: count[side] });
    if ( chip.dataset.n !== String(count[side]) ) {
      chip.dataset.n = String(count[side]);
      chip.innerHTML = `<i class="fa-solid ${CHEVRON[side]}" inert></i><span>${esc(L("pick.more", { n: count[side] }))}</span>`;
      chip.setAttribute("aria-label", text); chip.dataset.tooltip = text; chip.dataset.tooltipDirection = side === "bottom" ? "UP" : side === "top" ? "DOWN" : side === "left" ? "RIGHT" : "LEFT";
    }
    // on its edge of the free stretch, as near the middle of the window as the stretch lets it; clear of the banner where that lies
    // on the same edge (uxd: the banner stands at the bottom - the bottom chip goes above it)
    const mid = (c, a, len) => Math.min(Math.max(c, a + Math.min(70, len / 2)), a + len - Math.min(70, len / 2));
    let x = mid(vw() / 2, s.x, s.w), y = mid(vh() / 2, s.y, s.h);
    const onBanner = !!br && br.width > 0 && br.right > x - 60 && br.left < x + 60, half = s.y + s.h / 2;
    if ( side === "top" ) y = Math.max(s.y, onBanner && br.top < half ? br.bottom : 0) + GAP;
    else if ( side === "bottom" ) y = Math.min(s.y + s.h, onBanner && br.bottom > half ? br.top : Infinity) - GAP;
    else if ( side === "left" ) x = s.x + GAP;
    else x = s.x + s.w - GAP;
    chip.style.left = `${Math.round(x)}px`; chip.style.top = `${Math.round(y)}px`;
  }
  // nothing on offer is in reach when the pick starts: the nearest comes into view (`reveal: "fit"`: all of them, as far as they fit)
  if ( w.first ) {
    w.first = false;
    if ( p.P.zones && p.P.reveal === "fit" ) reveal([...p.allowed.values()].map((e) => e.zone), { inset: p.P.inset, fit: true });
    // uxd (U142): a move pick whose zones lie partly out of reach - the camera frames the mover with the nearest of them (as many as
    // fit at the user's zoom; the director's frame: the user's camera switch, the hand rule, never a zoom change), so the zones on
    // offer show without a hunt for the "N more" chip. Nothing in reach at all and the camera did not move: the nearest, as before.
    else if ( w.hidden.length && pickFocus(p) ) framePick(p).then((r) => { if ( PICK === p && !r?.ok && r?.reason !== "replaced" && w.hidden.length === p.allowed.size ) leadTo(p, null); });
    else if ( w.hidden.length && w.hidden.length === p.allowed.size ) leadTo(p, null);
  }
}
/** The mover of a move pick (board.mjs pickMove: `ext.token`), as a token this client draws, or null. */
function pickFocus(p) {
  const id = p?.P?.ext?.token ?? null, d = id ? canvas.scene?.tokens?.get?.(id) : null;
  return d?.object && !d.object.destroyed ? d : null;
}
/** The zones a pick offers, nearest to its mover first (scene distance from the token's middle to the zone's label point): [key]. */
function nearestZones(p, d) {
  const Z = Zones.zones(), g = Zones.gridSize(), c = { x: d.x + ((d.width ?? 1) * g) / 2, y: d.y + ((d.height ?? 1) * g) / 2 };
  const out = [];
  for ( const [id, e] of p.allowed ) { const z = Z?.zones?.[id]; if ( z?.label ) out.push({ k: e.zone, d: Math.hypot(z.label.x - c.x, z.label.y - c.y) }); }
  return out.sort((a, b) => a.d - b.d).map((o) => o.k);
}
/**
 * What the director's `frame` adds while a move pick runs: a frame asked for the pick's mover with no zones of its own (a combat
 * module showing "its" unit when Move is armed) takes the pick's nearest zones along, so both frames ask for the same view and the
 * later one does not undo the earlier. null: nothing to add.
 */
export function pickFrame(focusId) {
  const p = PICK, d = p ? pickFocus(p) : null;
  if ( !d || d.id !== focusId || !p.P.zones || p.P.reveal === false || !p.way.hidden.length ) return null;
  return { zones: nearestZones(p, d), fit: "near" };
}
function framePick(p) {
  const d = pickFocus(p), frame = globalThis.game?.modules?.get?.(MODULE_ID)?.api?.zones?.frame;
  if ( !d || typeof frame !== "function" ) return Promise.resolve(null);
  return Promise.resolve(frame({ tokens: [d.id], zones: nearestZones(p, d), fit: "near", level: "turn", hand: true, why: "pick" })).catch(() => null)
    .then((r) => { if ( PICK === p ) scheduleWay(p, 0); return r; });
}
/** Look again a little later (a pan, a bar that opened): once per `ms`, however often it is asked (a sooner asking wins). */
function scheduleWay(p, ms = 150) {
  if ( PICK !== p || !hasDom() ) return;
  const due = Date.now() + ms;
  if ( p.way.timer && p.way.due <= due ) return;
  clearTimeout(p.way.timer);
  p.way.due = due;
  p.way.timer = setTimeout(() => { p.way.timer = 0; updateWay(p); }, ms);
}
/** Bring the nearest hidden zone of a side (null: of any side) into the free stretch. */
function leadTo(p, side) {
  const w = p.way, s = w.safe;
  if ( !s ) return;
  const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
  let best = null;
  for ( const hd of w.hidden ) {
    if ( side && hd.side !== side ) continue;
    const d = Math.hypot(hd.at.x - c.x, hd.at.y - c.y);
    if ( !best || d < best.d ) best = { hd, d };
  }
  const key = best ? Zones.zonesApi.keyOf(best.hd.id) : null;
  if ( key ) reveal(key, { inset: p.P.inset }).then(() => scheduleWay(p, 0));
}
/** The banner, the free stretch and the chips, laid out for the screen as it is now. */
function layoutPick(p, free = undefined) {
  if ( PICK !== p || !hasDom() ) return;
  // (the free stretch first: the banner is centred on it. `free`: a look spread over frames has just found it - not looked at again)
  p.way.free = free === undefined ? measureFree() : free;
  placeBanner(p);
  updateWay(p);
}
/**
 * The pointer rests at an edge of the free stretch beyond which zones on offer lie hidden: after a moment the map slides that
 * way, slowly at first, for as long as the pointer stays and something is still hidden there.
 */
const PUSH = { band: 44, dwell: 450, ramp: 400, speed: 620 };
/** fxn (D134): a press this soon after a slide the pointer did not make picks nothing (ms); a pan this soon after the wheel is the user's.
 *  fxl2 (U211): `again` - a click refused because the map slid away from the user's aim is taken at the same place only this long after the
 *  refusal (a second click meant after reading the tip, not the second half of a double click). */
const SLIDE = { settle: 300, wheel: 150, again: 450 };
/**
 * fxl2 (U211): the zone under the pointer is the one the user aimed at? After a slide the pointer did not make (the camera framing the
 * pick's mover once Move is armed, a reveal, another module's camera) the zone now under a still pointer is not the one the user saw
 * there: FF7 - a click aimed before the camera re-centred walked a hero into a burning zone. A press is taken when no such slide came
 * since the user last aimed (a pointer move, or a refused press `again` ms back), or when the zone under the scene point aimed at is the
 * zone under the pointer now (the slide did not change what is under it). Pure: `zoneAt(point) -> id`.
 * -> true: take the press
 */
export function aimHolds({ slid = -Infinity, aimT = -Infinity, aimW = null, now = 0, at = null, zoneAt = () => -1, wait = -Infinity } = {}) {
  if ( now < wait ) return false;                                   // just refused: the second half of a double click is not a new aim
  if ( !(slid > aimT) ) return true;                                // nothing slid since the user aimed
  if ( !aimW || !at ) return false;                                 // never aimed (the pointer rested since the pick began) and the map slid
  const was = zoneAt(aimW);
  return was >= 0 && was === zoneAt(at);
}
const pickNow = () => globalThis.performance?.now?.() ?? Date.now();
/** A slide the pointer makes (the edge slide, a right drag): the pick knows it as the user's own. */
let panning = false;
function ownPan(to) { panning = true; try { canvas.pan(to); } finally { panning = false; } }
/** A camera move is running (Foundry's animatePan, the director's own under the same name): the map is gliding under the pointer. */
function gliding() {
  try { return typeof globalThis.foundry?.canvas?.animation?.CanvasAnimation?.getAnimation?.("canvas.animatePan")?.duration === "number"; } catch { return false; }
}
function pushAt(p, at) {
  const w = p.way;
  let dir = null;
  if ( at && w.safe && p.P.edgePan !== false && w.hidden.length ) {
    const d = View.pushOf(at, w.safe, PUSH.band), has = (side) => w.hidden.some((hd) => hd.side === side);
    const x = d.x < 0 && has("left") ? -1 : d.x > 0 && has("right") ? 1 : 0, y = d.y < 0 && has("top") ? -1 : d.y > 0 && has("bottom") ? 1 : 0;
    if ( x || y ) dir = { x, y };
  }
  if ( !dir ) { if ( w.push ) { cancelAnimationFrame(w.push.raf); w.push = null; } return; }
  if ( w.push ) { w.push.x = dir.x; w.push.y = dir.y; return; }
  const now = () => globalThis.performance?.now?.() ?? Date.now();
  const st = w.push = { x: dir.x, y: dir.y, since: now(), last: now(), raf: 0 };
  const step = () => {
    if ( PICK !== p || w.push !== st || !canvas?.ready ) return;
    const t = now(), dt = Math.min(50, t - st.last), held = t - st.since - PUSH.dwell;
    st.last = t;
    if ( held > 0 ) {
      const k = Math.min(1, held / PUSH.ramp), px = (PUSH.speed * k * k * dt) / 1000, s = canvas.stage.scale.x;
      ownPan({ x: canvas.stage.pivot.x + (st.x * px) / s, y: canvas.stage.pivot.y + (st.y * px) / s });
      scheduleWay(p, 120);
      if ( !w.hidden.some((hd) => (st.x < 0 && hd.side === "left") || (st.x > 0 && hd.side === "right") || (st.y < 0 && hd.side === "top") || (st.y > 0 && hd.side === "bottom")) ) { w.push = null; return; }
    }
    st.raf = requestAnimationFrame(step);
  };
  st.raf = requestAnimationFrame(step);
}

/** uxd (U140): the banner lets clicks through; while the pointer is under it, it fades so the zone under it shows. */
function underBanner(p, at) {
  const el = p.banner, b = p.bannerBox;
  if ( !el?.classList ) return;
  el.classList.toggle("is-under", !!(at && b && at.x >= b.x0 - 4 && at.x <= b.x1 + 4 && at.y >= b.y0 - 4 && at.y <= b.y1 + 4));
}
/**
 * A right click on the map while a pick runs (D130). On a zone on offer that has another way (board.mjs pickMove `alt`): the pick
 * answers with `alt: true`. On a zone on offer with NO other way, in a pick that has other ways at all: the pick stays and the tip
 * says that a left click makes the move (before: the pick was given up, and a menu of another module opened over the map). Anywhere
 * else - and in a pick that knows no other ways (an area, a plain pick) - it gives the pick up, as Escape does.
 */
function rightClick(p, ev) {
  if ( PICK !== p || !canvas?.ready ) return;
  const pt = canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY }), id = Zones.zonesApi.zoneAt(pt.x, pt.y), e = p.allowed.get(id);
  const alt = p.P.ext?.alt;
  if ( e && alt?.(e) ) { const place = Zones.placeOf(e.spot) ?? Zones.placeOf(e.zone); endPick({ ok: true, zone: e.zone, id, spot: place?.spot ?? e.zone, place, x: pt.x, y: pt.y, alt: true }); return; }
  if ( e && typeof alt === "function" ) { oneWay(p, { x: ev.clientX, y: ev.clientY }); return; }
  endPick({ ok: false, reason: "cancelled" });
}
/** The tip at the pointer says, for a moment, that this zone has one way only (a left click makes it). */
function oneWay(p, at) {
  if ( !p.tip ) { p.tip = document.createElement("div"); p.tip.className = "mm-z-tip mm-z-pick-tip"; document.body.append(p.tip); }
  p.tip.classList.remove("no");
  p.tip.innerHTML = `<b>${esc(L("pick.oneWay"))}</b><small>${esc(L("pick.oneWayHint"))}</small>`;
  placeTip(p.tip, at);
  // (the next pointer move shows the zone's own tip again)
  p.hover = -2;
}
/** fxl2 (U211): the tip at the pointer says, for a moment, that the map moved under it and the click was not taken (the next pointer move
 *  shows the zone's own tip again). */
function slidAway(p, at) {
  if ( typeof globalThis.document?.createElement !== "function" ) return;
  if ( !p.tip ) { p.tip = document.createElement("div"); p.tip.className = "mm-z-tip mm-z-pick-tip"; document.body.append(p.tip); }
  p.tip.classList.add("no");
  p.tip.innerHTML = `<b>${esc(L("pick.slid"))}</b><small>${esc(L("pick.slidHint"))}</small>`;
  placeTip(p.tip, at);
  p.hover = -2;
}
/**
 * D130: while a pick runs, a right press on the map is the pick's ALONE - Foundry (the token HUD) and other modules listening on the
 * window (a power menu opened by a right click on the map) never see it. A drag still pans the map (done here, as Foundry would); a
 * click goes to rightClick. Listening on the window in the capture phase from the module's first moment, so it comes before any
 * listener another module adds later; nothing is done while no pick runs.
 */
let guard = null;
function onGuardDown(ev) {
  const p = PICK;
  if ( !p || ev.button !== 2 || !canvas?.ready || ev.target !== canvas.app?.view ) return;
  ev.stopImmediatePropagation?.(); ev.preventDefault?.();
  if ( guard ) guard.off();
  const g = guard = { x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY, drag: false, off: null };
  const move = (e) => {
    // (Foundry sends an emulated pointermove, no buttons held, after every canvas.pan: after this drag's own first step too)
    if ( guard !== g || e.isTrusted === false ) return;
    // bh4 (BH4-5): a release that never reached the page (Alt+Tab, the button let go over another window) - the right button is up: the
    // drag is over, the map does not follow a pointer with no button held
    if ( typeof e.buttons === "number" && !(e.buttons & 2) ) { g.off(); return; }
    if ( !g.drag && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 5 ) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    g.drag = true;
    const s = canvas.stage.scale.x;
    ownPan({ x: canvas.stage.pivot.x - dx / s, y: canvas.stage.pivot.y - dy / s });
    g.x = e.clientX; g.y = e.clientY;
  };
  const up = (e) => {
    if ( guard !== g || e.button !== 2 ) return;
    g.off();
    e.stopImmediatePropagation?.(); e.preventDefault?.();
    // (the context menu event that follows the button coming up is the pick's too)
    const ctx = (c) => { c.preventDefault?.(); c.stopImmediatePropagation?.(); };
    window.addEventListener("contextmenu", ctx, true);
    setTimeout(() => window.removeEventListener("contextmenu", ctx, true), 400);
    if ( !g.drag && PICK === p ) rightClick(p, e);
  };
  const lost = () => { if ( guard === g ) g.off(); };      // bh4 (BH4-5): the window lost the pointer or the focus: the drag is over
  g.off = () => { if ( guard === g ) guard = null; window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", lost, true); window.removeEventListener("blur", lost); };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", lost, true);
  window.addEventListener("blur", lost);
}
if ( typeof globalThis.window?.addEventListener === "function" ) globalThis.window.addEventListener("pointerdown", onGuardDown, true);

function startPick() {
  const p = PICK, view = canvas.app.view;
  // the banner: what is asked, how to answer, a way out
  // (`banner: false`: the caller's own bar says what is asked - an armed action on its dock)
  if ( p.P.banner !== false ) {
    const el = p.banner = document.createElement("div");
    el.className = "mm-z-pick";
    el.setAttribute("role", "status");
    el.innerHTML = `<i class="fa-solid fa-location-crosshairs" inert></i>
      <span class="mm-z-pick-text"><b>${esc(p.P.title ?? L("pick.title"))}</b><small>${esc(p.P.hint ?? L("pick.hint"))}</small></span>
      <button type="button" data-act="cancel">${esc(L("pick.cancel"))} <kbd>Esc</kbd></button>`;
    el.querySelector("button").addEventListener("click", () => endPick({ ok: false, reason: "cancelled" }));
    document.body.append(el);
  }
  document.body.classList.add("mm-z-picking");
  // perf4: said right after the class, before the first look at the screen, so a module that keys something on it (a panel that steps
  // back and lets the pointer through while this user picks) can write it in the same task (zones-api.md section 43)
  sayPicking(true);
  // where the banner has room, which zones no click can reach: now, once more when the other interface parts have answered the
  // pick (a panel that opened), whenever the view or the window changes, and when a look now and then finds the free stretch
  // changed (a panel that opened or closed later)
  if ( hasDom() ) {
    layoutPick(p);
    const again = setTimeout(() => layoutPick(p), 420);
    // (perf3: the look is spread over frames - measureFreeSoon; a stretch found changed is laid out at once, as before. uxd, U139:
    // with what that look found - not looked at again in one go - and a window of Foundry's that opens or closes, or the sidebar
    // folding, starts a look at once (and once more when its animation is over) instead of waiting for the next 1.5 s tick)
    let looking = null, more = false;
    const look = () => {
      if ( PICK !== p ) return;
      if ( looking ) { more = true; return; }
      const me = looking = { stop: null };
      me.stop = measureFreeSoon((f) => {
        if ( looking === me ) looking = null;
        if ( PICK !== p ) return;
        if ( f !== undefined && !sameFree(f, p.way.free) ) layoutPick(p, f);
        if ( more ) { more = false; look(); }
      });
    };
    const watch = setInterval(look, 1500);
    const kicks = new Set(), kick = () => { if ( PICK !== p ) return; for ( const ms of [60, 450] ) { const t = setTimeout(() => { kicks.delete(t); look(); }, ms); kicks.add(t); } };
    const KICKS = ["renderApplicationV2", "closeApplicationV2", "renderApplication", "closeApplication", "collapseSidebar", "changeSidebarTab"];
    const kickIds = KICKS.map((k) => [k, Hooks.on(k, kick)]);
    p.offs.add(() => { for ( const t of kicks ) clearTimeout(t); kicks.clear(); }, () => { for ( const [k, id] of kickIds ) Hooks.off(k, id); });
    const onPan = () => scheduleWay(p), onSize = () => layoutPick(p);
    Hooks.on("canvasPan", onPan);
    window.addEventListener("resize", onSize);
    p.offs.add(() => clearTimeout(again), () => clearInterval(watch), () => { looking?.stop?.(); looking = null; }, () => Hooks.off("canvasPan", onPan), () => window.removeEventListener("resize", onSize));
  }

  const world = (ev) => canvas.canvasCoordinatesFromClient({ x: ev.clientX, y: ev.clientY });
  const zoneAt = (pt) => Zones.zonesApi.zoneAt(pt.x, pt.y);
  const setHover = (id, at) => {
    const ok = p.allowed.has(id);
    document.body.classList.toggle("mm-z-pick-ok", ok);
    document.body.classList.toggle("mm-z-pick-no", !ok && id >= 0);
    const ext = p.P.ext;
    if ( id < 0 ) { if ( p.hover !== -1 ) { try { ext?.hover?.(null, null); } catch {} } p.hover = -1; layer?.setHover(-1); p.tip?.remove(); p.tip = null; return; }
    if ( !p.tip ) { p.tip = document.createElement("div"); p.tip.className = "mm-z-tip mm-z-pick-tip"; document.body.append(p.tip); p.hover = -2; }
    if ( id !== p.hover ) {
      p.hover = id; layer?.setHover(ok ? id : -1);
      // beside the cursor: the zone's name with what the caller said about it
      const e = ok ? p.allowed.get(id) : null, sh = e ? shown().zones.get(id) : null;
      const label = e?.label ?? sh?.label ?? null, tip = e?.tip ?? sh?.tip ?? null;
      const ls = e?.label ? e.signs?.label : sh?.signs?.label, ts = e?.tip ? e.signs?.tip : sh?.signs?.tip;
      p.tip.classList.toggle("no", !e);
      let more = "";
      try { ext?.hover?.(e, at); more = e ? ext?.tip?.(e) ?? "" : ""; } catch ( err ) { console.warn(`${MODULE_ID} | zones: pick`, err); }
      p.tip.innerHTML = e ? `<b>${esc(L("zone.title", { n: Zones.zoneName(id) }))}</b>${label ? ` · ${piecesHtml(ls, label)}` : ""}${tip ? `<small>${piecesHtml(ts, tip)}</small>` : ""}${more}` : esc(L("pick.notHere"));
    }
    else if ( ok && ext?.move ) { try { ext.move(p.allowed.get(id), at); } catch {} }
    placeTip(p.tip, at);
  };
  const onMove = (ev, own = true) => {
    // fxl2 (U211): a move of the pointer itself is an aim (a pointer event at the same place - the browser's own after a change under
    // it - is not); the slide's own call below is not one either
    if ( own && !(p.at && p.at.x === ev.clientX && p.at.y === ev.clientY) && canvas?.ready ) { p.aimW = world(ev); p.aimT = pickNow(); p.aimWait = -Infinity; }
    p.at = { x: ev.clientX, y: ev.clientY };
    if ( p.raf ) return;
    p.raf = requestAnimationFrame(() => { p.raf = 0; if ( PICK !== p || !p.at || !canvas.ready ) return; setHover(zoneAt(canvas.canvasCoordinatesFromClient(p.at)), p.at); pushAt(p, p.at); underBanner(p, p.at); });
  };
  const onLeave = () => { p.at = null; setHover(-1, { x: 0, y: 0 }); pushAt(p, null); underBanner(p, null); };
  // (the map slid under a pointer that did not move: what is under it now - fxn (D134): after ANY slide, so the zone the tip names
  // is the one under the pointer also while the camera glides for the pick. A slide the pointer did not make (the camera framing the
  // pick, a reveal, another module's camera; not the edge slide, a right drag or the wheel) is noted: a press during it or just
  // after it is not taken, the zone under the pointer was not the one the user aimed at)
  const onSlid = () => {
    if ( !panning && pickNow() - p.wheel > SLIDE.wheel ) p.slid = pickNow();
    if ( p.at && !p.raf ) onMove({ clientX: p.at.x, clientY: p.at.y }, false);
  };
  const onWheel = () => { p.wheel = pickNow(); };
  Hooks.on("canvasPan", onSlid);
  view.addEventListener("wheel", onWheel, { passive: true });
  p.offs.add(() => Hooks.off("canvasPan", onSlid), () => view.removeEventListener("wheel", onWheel));
  // a left press is the pick's (no token is selected or dragged under it); a right press still pans when dragged
  const onDown = (ev) => {
    if ( ev.button === 2 ) { p.rdown = { x: ev.clientX, y: ev.clientY }; return; }
    if ( ev.button !== 0 ) return;
    ev.stopImmediatePropagation(); ev.preventDefault();
    // fxn (D134): the map is still sliding (a camera move runs, or a slide has just been made) under the pointer - the press picks
    // nothing; the tip shows what is under the pointer now, a second click takes it
    p.down = gliding() || pickNow() - p.slid < SLIDE.settle ? null : { x: ev.clientX, y: ev.clientY, t: pickNow() };
    if ( !p.down ) slidAway(p, { x: ev.clientX, y: ev.clientY });       // fxl2 (U211): the tip says why nothing happened
  };
  const onUp = (ev) => {
    if ( ev.button === 2 ) {
      // (a right press the guard did not take - pickGuard: it always does on a page; this path stays for a press it never saw)
      const r = p.rdown; p.rdown = null;
      if ( r && Math.hypot(ev.clientX - r.x, ev.clientY - r.y) < 5 && ev.target === view ) rightClick(p, ev);
      return;
    }
    if ( ev.button !== 0 || !p.down ) return;
    const d = p.down; p.down = null;
    if ( Math.hypot(ev.clientX - d.x, ev.clientY - d.y) >= 6 ) return;
    if ( p.slid >= d.t || gliding() ) return;                         // fxn (D134): the map slid (or glides) between the press and the release
    const pt = world(ev), id = zoneAt(pt), e = p.allowed.get(id);
    if ( !e ) return;
    // fxl2 (U211): the map slid since the user aimed and another zone lies under the pointer now - not taken; the tip says so, and the
    // place clicked counts as aimed at for a click a moment later
    const now = pickNow();
    if ( !aimHolds({ slid: p.slid, aimT: p.aimT, aimW: p.aimW, now, at: pt, zoneAt, wait: p.aimWait }) ) {
      if ( now >= p.aimWait ) { p.aimW = pt; p.aimT = now; p.aimWait = now + SLIDE.again; }
      slidAway(p, { x: ev.clientX, y: ev.clientY });
      return;
    }
    const place = Zones.placeOf(e.spot) ?? Zones.placeOf(e.zone);
    endPick({ ok: true, zone: e.zone, id, spot: place?.spot ?? e.zone, place, x: pt.x, y: pt.y });
  };
  const onKey = (ev) => { if ( ev.key === "Escape" ) { ev.preventDefault(); ev.stopPropagation(); endPick({ ok: false, reason: "cancelled" }); } };
  const onCtx = (ev) => ev.preventDefault();
  // fxp (U184): the left press is taken on the WINDOW in the capture phase. PIXI listens for pointerdown on the canvas in the capture
  // phase itself, registered long before any pick: on the canvas the pick came second, so a token under the click was selected (Foundry
  // controls on the press) and the GM's desk jumped to that character. The window's capture phase runs before every listener on the canvas.
  const onDownW = (ev) => { if ( ev.target === view ) onDown(ev); };
  window.addEventListener("pointerdown", onDownW, true);
  view.addEventListener("pointermove", onMove, { passive: true });
  view.addEventListener("pointerleave", onLeave);
  view.addEventListener("contextmenu", onCtx);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("keydown", onKey, true);
  p.offs.add(
    () => window.removeEventListener("pointerdown", onDownW, true), () => view.removeEventListener("pointermove", onMove), () => view.removeEventListener("pointerleave", onLeave),
    () => view.removeEventListener("contextmenu", onCtx), () => window.removeEventListener("pointerup", onUp), () => window.removeEventListener("keydown", onKey, true)
  );
  if ( p.P.timeout ) { const t = setTimeout(() => { if ( PICK === p ) endPick({ ok: false, reason: "timeout" }); }, p.P.timeout); p.offs.add(() => clearTimeout(t)); }
}

/** A GM asks another user to pick: the request goes to that user alone, the answer comes back the same way. */
function askUser(user, opts) {
  if ( !game.user?.isGM ) return Promise.resolve({ ok: false, reason: "notGM" });
  const u = game.users?.get?.(user);
  if ( !u?.active ) return Promise.resolve({ ok: false, reason: "userGone" });
  if ( !HL.cleanPick(opts) ) return Promise.resolve({ ok: false, reason: "noZones" });
  const rid = `${me()}.${HL.BOOT}.${++askSeq}`, t = Number(opts.timeout);
  return new Promise((resolve) => {
    const a = { user, resolve, timer: 0 };
    // (the asked client runs the timeout too; this one a little later, in case the answer never comes)
    if ( Number.isFinite(t) && t > 0 ) a.timer = setTimeout(() => answer(rid, { ok: false, reason: "timeout" }), t + 3000);
    ASKED.set(rid, a);
    emit({ op: "pick", rid, pick: { zones: opts.zones ?? null, title: opts.title ?? null, hint: opts.hint ?? null, color: opts.color ?? null, timeout: opts.timeout ?? 0, banner: opts.banner ?? null, reveal: opts.reveal ?? null, edgePan: opts.edgePan ?? null, inset: View.cleanInsets(opts.inset) } }, [user]);
  });
}
function answer(rid, result) {
  const a = ASKED.get(rid);
  if ( !a ) return;
  ASKED.delete(rid);
  clearTimeout(a.timer);
  a.resolve(result);
}

/* ---------------------------------------------------------------- the socket: interact-socket.mjs */
/* ---------------------------------------------------------------- lifecycle */

function onTearDown() {
  if ( PICK ) endPick({ ok: false, reason: "sceneChanged" });
  // the picks this client asked of other users belonged to this scene: they are told to stop, a late answer is not taken
  for ( const [rid, a] of [...ASKED] ) { emit({ op: "pickCancel", rid }, [a.user]); answer(rid, { ok: false, reason: "sceneChanged" }); }
  // what this client showed to others belonged to this scene
  for ( const [id, s] of SENT ) emit({ op: "hl", del: [id] }, s.remote === "all" ? null : s.remote);
  SENT.clear();
  STORE.remove({});
  for ( const t of placeTimers ) clearTimeout(t);
  placeTimers = [];
  layer?.destroy(); layer = null;
}

export const interactApi = {
  /** Highlight zones and borders for chosen users; take highlights away; what is highlighted here; a mover's reach, highlighted. */
  highlight, clearHighlights, highlights, showReach,
  /** Let a user pick a zone by click (resolves with the place), give a pick up, whether one runs here. */
  pick, cancelPick, picking,
  /** Which edges of the window another interface part covers; the declared insets; the free part of the window; bring zones into it. */
  uiInset, uiInsets, safeArea, reveal,
  /** Parts of the screen the map's menus and its "My view" chip keep clear of (section 41). */
  uiAvoid, uiAvoids,
  HIGHLIGHT_COLORS: HL.COLORS, highlightLib: HL,
  /** (internal, for the director's frame: what a running move pick adds to a frame of its mover - section 38) */
  _pickFrame: pickFrame
};

export function registerInteract() {
  // (at a page load canvasReady comes BEFORE ready: the first hello waits for the listener, or the answers to it are lost - board.mjs)
  listenWithHello("zones", onSocket, emit, redraw);
  Hooks.on("canvasTearDown", onTearDown);
  // the zones were redrawn, their look or their marks changed: the highlights follow
  Hooks.on("moinenMapsZones", (kind) => {
    if ( kind === "section" || !(layer || STORE.size || PICK) ) return;
    // (the zones on offer are kept by id: the GM redrew the lines under a running pick)
    if ( PICK && (kind === "edited" || kind === "loaded") ) {
      PICK.allowed = allowedOf(PICK.P); PICK.seq = ++pickSeq;
      if ( !PICK.allowed.size ) { endPick({ ok: false, reason: "noZones" }); return; }
    }
    redraw();
  });
  // tokens hide what lies under them: the labels step aside
  Hooks.on("updateToken", (doc, change) => onTokens(doc, change));
  Hooks.on("createToken", (doc) => onTokens(doc));
  Hooks.on("deleteToken", (doc) => onTokens(doc));
  // (section 41: the panels stay where they are on the screen while the map slides under them - the labels look again once it stops)
  Hooks.on("canvasPan", () => { if ( AVOIDS.size || INSETS.size ) boardLabelsMoved(); });
  // a user who was asked to pick left; the GM who asked this user left (nobody to answer to); what a user showed here goes with them
  Hooks.on("userConnected", (user, connected) => {
    if ( connected ) return;
    for ( const [rid, a] of [...ASKED] ) if ( a.user === user.id ) answer(rid, { ok: false, reason: "userGone" });
    if ( PICK?.rid && PICK.from === user.id ) endPick({ ok: false, reason: "userGone" });
    if ( dropFrom(user.id) ) redraw();
  });
}

export { boardLabelsMoved, freeSlice, highlightLabelBoxes, offWindow, quietHits, reveal, safeArea, setBoardLabels } from "./label-layout.mjs";
// (for the parts split from this file: label-layout.mjs, interact-socket.mjs)
export { ASKED, PICK, SENT, STORE, answer, emit, endPick, hasDom, layer, me, pickHere, sceneId, vh, vw, wire };
