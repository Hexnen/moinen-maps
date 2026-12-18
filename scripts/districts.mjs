/**
 * Districts: a decorative, hand-inked overlay for marking neighbourhoods and territories.
 *
 * Storage: one flag key per district, `flags.moinen-maps.districtsById.<id> = {id, name, color, border, fill, opacity, hover, revealed, rings, s}`
 * (districts-store.mjs; a scene from before has the array `districts` until its first save), so two GMs painting at once keep both.
 * Chosen over Drawing documents because a flag syncs atomically with the scene, keeps the whole set in one update, and lets
 * us render the ink/hatch/glow look ourselves (a Drawing can only draw a flat polygon). Rings are small flat integer arrays
 * (a brush stroke is unioned with Clipper, cleaned and Douglas-Peucker simplified); smoothing happens when baking.
 * Rendering: every district is baked once per change into two textures (look + silhouette) on a canvas 2D context, shown as
 * sprites in one container; hover and appear animations only tween sprite alpha/scale/filter on a shared ticker.
 */
import { MODULE_ID, sceneConfig, reducedMotion } from "./config.mjs";
import { swatchesHtml, wireSwatches, activeToolName } from "./tools.mjs";
import { PIN_COLORS } from "./config.mjs";
import { attrsOf, attrEditorHtml, wireAttrEditor, collectAttrs, cleanAttrs, writeAttrs, showCard, moveCard, hideCard, destroyCard, inkFor, fmt, pruneStore } from "./attrs.mjs";
import { dotsCfg, paintDots, dotsFieldsHtml, readDotsValues, wireDotsFields } from "./dots.mjs";
import { lightsSync, lightsCfg, lightFieldsHtml, readLightValues, wireLightFields, previewWhileOpen } from "./lights.mjs";
import { trackMarkers } from "./workspace/markers.mjs";
import { listOf, updateFor } from "./districts-store.mjs";
import { tagged } from "./own-write.mjs";
import { labelCfg, ensureFont, buildLabel, labelFieldsHtml, readLabelValues, wireFontPreview, fg, fgGroup, fitDialog, liveBarHtml, wireLiveBar, frameThrottle } from "./labels.mjs";
import { escapeHTML as esc } from "./util/html.mjs";
import { T } from "./util/i18n.mjs";
import { bake, bboxOf, dotRes, labelSpot, look, pointInRings, readForm } from "./districts-bake.mjs";
import { brushActive, cancelStroke, clearBrushDraft, drawCursor, endBrush, forgetPoint, lastPoint, onDown, onMove, onUp, opt, stroke, typing, worldPoint } from "./districts-paint.mjs";
import { drape } from "./parallax-link.mjs";
import { onTheatre } from "./util/theatre.mjs";

const SC = 10;                 // Clipper works on integers: world px * SC
const FLAG = "districts";
const PAINT = "mm-district", ERASE = "mm-district-erase";
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const CL = () => globalThis.ClipperLib;
const INK = "#15110f";

/* ------------------------------------------------------------------ geometry and baking: districts-bake.mjs */
/* ------------------------------------------------------------------ views */

const VIEWS = new Map();
const LOCAL_HIDDEN = new Set();   // GM-only, this client only: hide a district on the canvas without touching the scene
const canShow = (d) => (d.revealed || game.user.isGM) && !LOCAL_HIDDEN.has(d.id);
let layer = null, cursor = null, live = null;
let ticking = false;

function sharedTick(frames) {
  const dt = Math.min(frames / 60, 0.05);
  let busy = false;
  for ( const v of VIEWS.values() ) if ( v.tick(dt) ) busy = true;
  if ( !busy ) { canvas.app.ticker.remove(sharedTick); ticking = false; }
}
const RES_SETTLE_MS = 300;    // a halftone district re-bakes for a new zoom this long after the zoom stopped (checkRes)
const wake = () => { if ( !ticking && canvas.app?.ticker ) { canvas.app.ticker.add(sharedTick); ticking = true; } };

class DistrictView extends PIXI.Container {
  constructor(data, animate) {
    super();
    this.eventMode = "none";
    animate &&= !reducedMotion();
    this.hv = 0; this.target = 0; this.appear = animate ? 0 : 1;
    this.look = this.addChild(new PIXI.Sprite());
    this.hi = this.addChild(new PIXI.Sprite()); this.hi.alpha = 0;
    this.labelHost = this.addChild(new PIXI.Container()); this.labelHost.visible = false; this._lt = 0; this.labelW = 0; this.labelH = 0;
    this.attrHost = this.addChild(new PIXI.Container()); this.attrHost.visible = false; this.attrW = 0;
    this.filter = null; this.mapCont = null;
    this.set(data, animate);
    if ( animate ) wake();
  }

  set(data, animate) {
    this.data = data;
    this.sig = sig(data);
    this.dropMap();
    const b = bake(data);
    this.bakedRes = b.res; this.bakeDims = [b.w, b.h];
    for ( const [spr, cnv, res] of [[this.look, b.look, b.res], [this.hi, b.sil, b.silRes]] ) {
      spr.texture?.destroy(true);
      const tex = PIXI.Texture.from(cnv, { scaleMode: PIXI.SCALE_MODES.LINEAR });
      tex.baseTexture.mipmap = PIXI.MIPMAP_MODES.ON;
      spr.texture = tex; spr.position.set(b.x, b.y); spr.scale.set(1 / res);
    }
    this.bbox = bboxOf(data.rings); this.baseAlpha = game.user.isGM && !data.revealed ? 0.7 : 1;
    const spot = labelSpot(data.rings, this.bbox);
    this.spot = spot;
    this.refreshLabel();
    this.visible = canShow(data);
    this.asig = asig(data);
    this.origin = { x: spot.x, y: spot.y };
    if ( animate ) { this.appear = 0; wake(); }
    this.applyHover();
    this.applyZoom();
  }

  hoverCfg() {
    const sc = sceneConfig(canvas.scene), o = this.data.hover ?? {};
    let mode = o.mode && o.mode !== "inherit" ? o.mode : sc.hoverMode;
    if ( mode === "map" && !this.ensureMap() ) mode = "highlight";   // no usable background image: fall back
    return { mode, color: o.color || sc.hoverColor, strength: clamp(sc.hoverStrength, 0, 1) };
  }

  /** A halftone district re-bakes (debounced) when the zoom has moved far enough that its dots would blur or waste memory. */
  checkRes() {
    if ( this.data.fill !== "dots" || !this.bakeDims ) return;
    // sharper when zooming in; when zooming out the mipmapped texture already looks right, so it is only baked smaller once it
    // is 4x larger than needed (memory). Zooming back and forth no longer re-bakes (a hitch and a visible pop) at every step.
    const want = dotRes(this.bakeDims[0], this.bakeDims[1]);
    if ( want === this.bakedRes || (want < this.bakedRes && want > this.bakedRes / 4) ) { clearTimeout(this._rt); this._rt = 0; return; }
    // only once the zoom has stood still for RES_SETTLE_MS (the timer starts again with every pan: before, it fired 350 ms after the
    // first crossing even in the middle of a gliding zoom - a re-bake and two texture uploads inside the gesture)
    clearTimeout(this._rt);
    this._rt = setTimeout(() => { this._rt = 0; if ( !this.destroyed ) this.set(this.data, false); }, RES_SETTLE_MS);
  }

  /**
   * The baked look and silhouette are this view's own canvases: free them with their base textures. (A container destroyed with
   * { texture: true } frees a sprite's Texture but keeps its BaseTexture, which stays on the GPU and in PIXI's cache for good: every
   * scene change leaked every district's textures.) The map-hover crop shares the scene background's base: never destroyed here.
   */
  destroy(opts) {
    clearTimeout(this._rt);
    this.dropMap();
    for ( const spr of [this.look, this.hi] ) { if ( spr && !spr.destroyed && spr.texture && spr.texture !== PIXI.Texture.EMPTY ) spr.texture.destroy(true); }
    super.destroy({ children: true });     // labels and attribute texts (PIXI.Text) free their own canvases
  }

  dropMap() {
    if ( this.mapCont && !this.mapCont.destroyed ) { this.mapCont.mask = null; this.mapSprite?.texture?.destroy(false); this.mapCont.destroy({ children: true }); }
    this.mapCont = this.mapSprite = this.mapMask = this.mapFilter = null;
  }

  /** Lazily build the "saturate the map" layer: a crop of the scene background at exactly the district's footprint, masked by its cached shape. */
  ensureMap() {
    if ( this.mapCont ) return !this.mapCont.destroyed;
    const bg = canvas.primary?.background, tex = bg?.texture;
    if ( !tex?.valid || tex === PIXI.Texture.WHITE || !bg.visible || bg.rotation ) return false;
    const r = { x: this.hi.x, y: this.hi.y, w: this.hi.texture.width * this.hi.scale.x, h: this.hi.texture.height * this.hi.scale.y };
    const tw = tex.orig.width, th = tex.orig.height, sx = bg.scale.x || 1, sy = bg.scale.y || 1;
    // world -> background texture pixels (no rotation): local = (world - position) / scale + pivot, texture = local + anchor * size
    const toTexX = (wx) => (wx - bg.x) / sx + bg.pivot.x + bg.anchor.x * tw, toTexY = (wy) => (wy - bg.y) / sy + bg.pivot.y + bg.anchor.y * th;
    const tx = [toTexX(r.x), toTexX(r.x + r.w)], ty = [toTexY(r.y), toTexY(r.y + r.h)];
    const x0 = Math.max(0, Math.min(...tx)), y0 = Math.max(0, Math.min(...ty)), x1 = Math.min(tw, Math.max(...tx)), y1 = Math.min(th, Math.max(...ty));
    if ( x1 - x0 < 2 || y1 - y0 < 2 ) return false;
    const sub = new PIXI.Texture(tex.baseTexture, new PIXI.Rectangle(tex.frame.x + x0, tex.frame.y + y0, x1 - x0, y1 - y0));
    const spr = new PIXI.Sprite(sub);
    spr.position.set(bg.x + (x0 - bg.anchor.x * tw - bg.pivot.x) * sx, bg.y + (y0 - bg.anchor.y * th - bg.pivot.y) * sy);
    spr.scale.copyFrom(bg.scale);
    const mask = new PIXI.Sprite(this.hi.texture);
    mask.position.copyFrom(this.hi.position); mask.scale.copyFrom(this.hi.scale);
    const cont = new PIXI.Container(); cont.eventMode = "none"; cont.visible = false;
    cont.addChild(spr, mask); cont.mask = mask;
    this.mapFilter = new PIXI.ColorMatrixFilter(); spr.filters = [this.mapFilter];
    this.addChildAt(cont, this.getChildIndex(this.look)); // under the district look so the inked edge stays crisp on top
    Object.assign(this, { mapCont: cont, mapSprite: spr, mapMask: mask });
    return true;
  }

  setHover(on) { const t = on ? 1 : 0; if ( t !== this.target ) { this.target = t; wake(); } }

  /** (Re)build the label. Waits for the font so it is never baked with a fallback face; stale builds are dropped. */
  async refreshLabel() {
    const token = ++this._lt, data = this.data;
    if ( !data.name ) { this.labelHost.visible = false; this.labelH = 0; this.buildAttrs(); return; }
    const cfg = labelCfg(data);
    await ensureFont(cfg.family || CONFIG.defaultFontFamily, cfg.weight, cfg.italic);
    if ( token !== this._lt || this.destroyed ) return;
    for ( const c of this.labelHost.removeChildren() ) c.destroy({ children: true });
    const { node, width, height } = buildLabel(data.name, cfg, { d: this.spot.d, S: canvas.grid.size, tint: data.color });
    this.labelHost.addChild(node);
    this.labelHost.position.set(this.spot.x + cfg.offsetX * canvas.grid.size, this.spot.y + cfg.offsetY * canvas.grid.size);
    this.labelW = width; this.labelH = height; this.labelHost.visible = true;
    this.buildAttrs();
    this.applyZoom();
  }

  /** "Always" display: the attribute lines as one small inked text under the label, fitted to the district. Rebuilt only when attributes or settings change. */
  buildAttrs() {
    for ( const c of this.attrHost.removeChildren() ) c.destroy({ children: true });
    const data = this.data, attrs = sceneConfig(canvas.scene).attrDisplay === "always" ? attrsOf(data).filter((a) => a.name) : [];
    this.attrW = 0; this.attrHost.visible = false;
    if ( !attrs.length || this.destroyed ) return;
    const cfg = labelCfg(data), S = canvas.grid.size, { fill, stroke } = inkFor(data.color), BASE = 44;
    const text = new PIXI.Text(attrs.map((a) => `${a.name}: ${fmt(a.value)}`).join("\n"), new PIXI.TextStyle({
      fontFamily: `"${cfg.family || CONFIG.defaultFontFamily}", ${CONFIG.defaultFontFamily}, sans-serif`, fontWeight: "600", fontStyle: cfg.italic ? "italic" : "normal",
      fontSize: BASE, fill, stroke, strokeThickness: 7, lineJoin: "round", align: "center", lineHeight: BASE * 1.12
    }));
    text.anchor.set(0.5, 0); text.resolution = Math.max(2, window.devicePixelRatio || 1);
    const lineH = BASE * 1.12, s = Math.min(1, (S * 0.2) / lineH, (this.spot.d * 2.4) / Math.max(1, text.width));
    text.scale.set(s);
    const below = this.labelHost.visible ? this.labelH / 2 + S * 0.04 : -(lineH * s * attrs.length) / 2;
    this.attrHost.position.set(this.spot.x + cfg.offsetX * S, this.spot.y + cfg.offsetY * S + below);
    this.attrHost.addChild(text);
    this.attrW = text.width; this.attrHost.visible = true;
  }

  /** Zoom behaviour of the label: fade out when it would be tiny on screen. */
  applyZoom() {
    const z = canvas.stage.scale.x, px = this.labelW * z;
    this.labelHost.alpha = clamp((px - 36) / 40, 0, 1) * this.baseAlpha;
    this.attrHost.alpha = clamp((this.attrW * z - 28) / 28, 0, 1) * this.baseAlpha;
  }

  applyHover() {
    const { mode, color, strength } = this.hoverCfg(), h = this.hv;
    const op = look(this.data).opacity;
    const a = this.baseAlpha * this.appearEase() * op;
    this.look.alpha = a;
    if ( this.mapCont && !this.mapCont.destroyed ) {
      const on = mode === "map" && h > 0.001 && this.appear >= 1;
      this.mapCont.visible = on;
      if ( on ) {
        this.mapFilter.reset(); this.mapFilter.saturate(h * strength * 1.8, true); this.mapFilter.contrast(h * strength * 0.18, true);
        this.mapSprite.alpha = h;
      }
    }
    if ( mode === "saturate" && h > 0.001 ) {
      if ( !this.filter ) { this.filter = new PIXI.ColorMatrixFilter(); }
      this.filter.reset(); this.filter.saturate(h * strength * 1.6, true);
      this.look.filters = [this.filter]; this.look.alpha = Math.min(1, a * (1 + 0.45 * strength * h));
      this.hi.alpha = 0;
    } else {
      this.look.filters = null;
      if ( mode === "highlight" && h > 0.001 ) { this.hi.tint = Color.from(color); this.hi.alpha = h * strength * 0.65 * a; }
      else this.hi.alpha = 0;
    }
  }

  appearEase() { const t = this.appear; return t >= 1 ? 1 : clamp(t / 0.35, 0, 1); }

  tick(dt) {
    let busy = false;
    if ( this.appear < 1 ) {
      this.appear = Math.min(1, this.appear + dt / 0.75); busy = true;
      const k = this.appear, e = 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2; // easeOutBack
      this.scaleAround(0.92 + 0.08 * e);
    }
    if ( this.hv !== this.target ) {
      this.hv += (this.target - this.hv) * Math.min(1, dt / 0.07);
      if ( Math.abs(this.hv - this.target) < 0.01 ) this.hv = this.target;
      busy = true;
    }
    if ( busy || this.hv ) this.applyHover();
    return busy;
  }
  scaleAround(s) {
    // scale the whole container about the label spot so the fill appears to bloom outwards
    this.scale.set(s); this.pivot.set(this.origin.x, this.origin.y); this.position.set(this.origin.x, this.origin.y);
    if ( s === 1 ) { this.pivot.set(0, 0); this.position.set(0, 0); }
  }
}

const sig = (d) => JSON.stringify([d.name, d.color, d.border, d.fill, d.revealed, d.rings, d.hover, d.fill === "dots" ? dotsCfg(d) : 0, look(d).ink, look(d).inkColor, look(d).inkOpacity, look(d).inkWidth, labelCfg(d)]);
/** Attributes and their display mode only rebuild the small attribute text, never the baked district. */
const asig = (d) => JSON.stringify([sceneConfig(canvas.scene).attrDisplay, attrsOf(d), d.color]);
const view = (id) => VIEWS.get(id);

/* ---- live drafts: a transient patch laid over a stored district, never written to the scene ---- */
const DRAFT = new Map();   // districtId -> patch. Resolution order: draft > per-district > scene default > built-in
const effective = (d) => { const p = DRAFT.get(d.id); return p ? { ...d, ...p } : d; };
const pendingIds = new Set();
let draftRaf = 0, draftTimer = 0, lastDraftRun = 0;
function runDrafts() {
  draftRaf = draftTimer = 0; lastDraftRun = performance.now();
  for ( const id of pendingIds ) refreshDistrict(id );
  pendingIds.clear();
  lightsSync(VIEWS);
}
/** At most one rebake per ~70 ms and per frame, only for the districts that changed. */
function scheduleDrafts() {
  if ( draftRaf || draftTimer ) return;
  const wait = 70 - (performance.now() - lastDraftRun);
  if ( wait > 8 ) draftTimer = setTimeout(() => { draftTimer = 0; draftRaf = requestAnimationFrame(runDrafts); }, wait);
  else draftRaf = requestAnimationFrame(runDrafts);
}
export function setDraft(id, patch) { DRAFT.set(id, patch); pendingIds.add(id); scheduleDrafts(); }
export function clearDraft(id) { if ( DRAFT.delete(id) ) { pendingIds.add(id); scheduleDrafts(); } }
/** Something scene-wide changed (a Scene Config draft): re-evaluate every district; unchanged ones are skipped by signature. */
export function refreshAllDistricts() { for ( const id of VIEWS.keys() ) pendingIds.add(id); scheduleDrafts(); }

function updateView(v, d) {
  v.data = d;
  if ( v.sig !== sig(d) ) return v.set(d, false);
  const a = asig(d);
  if ( v.asig !== a ) { v.asig = a; v.buildAttrs(); v.applyZoom(); }
  v.visible = canShow(d); v.applyHover();
}
function refreshDistrict(id) {
  if ( !layer || layer.destroyed ) return;
  const raw = storedList().find((x) => x.id === id), v = VIEWS.get(id);
  if ( raw && v ) updateView(v, effective(raw));
}

function sync(animateNew = true) {
  if ( !layer || layer.destroyed ) return;
  const list = storedList();
  const ids = new Set();
  for ( const raw of list ) {
    const d = effective(raw);
    ids.add(d.id);
    let v = VIEWS.get(d.id);
    if ( !v ) { v = new DistrictView(d, animateNew); VIEWS.set(d.id, v); layer.addChild(v); }
    else updateView(v, d);
  }
  for ( const [id, v] of [...VIEWS] ) if ( !ids.has(id) ) { v.destroy({ children: true, texture: true }); VIEWS.delete(id); }
  // later districts paint on top
  list.forEach((d, i) => { const v = VIEWS.get(d.id); if ( v ) layer.setChildIndex(v, Math.min(i, layer.children.length - 1)); });
  lightsSync(VIEWS);
}

const LIVE = new Set();   // open editor dialogs, closed when the canvas goes away so no draft can outlive its scene
/** Pan only when the whole district is outside the visible canvas. */
export function panIfOffscreen(id) {
  const v = VIEWS.get(id); if ( !v ) return;
  const b = v.bbox, t = canvas.stage.worldTransform, p0 = t.apply({ x: b.x0, y: b.y0 }), p1 = t.apply({ x: b.x1, y: b.y1 }), r = canvas.app.view.getBoundingClientRect();
  if ( p1.x < 0 || p1.y < 0 || p0.x > r.width || p0.y > r.height ) panToDistrict(id);
}
/**
 * The list written last by this client and not yet confirmed by the server (null when none is in flight). Until the echo of a save
 * lands, the scene document still holds the previous list: a second stroke made meanwhile must build on the unsaved one (else it
 * overwrites the first stroke), and the map must show it (else the older echo flashes back for a moment).
 */
let pendingList = null;
const storedList = () => pendingList ?? listOf(canvas.scene?.flags?.[MODULE_ID]);
/** What each list handed out by readList() was when it was read: a save writes only what differs from it (districts-store.mjs). */
const bases = new WeakMap();
const readList = () => { const l = foundry.utils.deepClone(storedList()), b = foundry.utils.deepClone(l); bases.set(l, b); return l; };
const save = async (list) => {
  const scene = canvas.scene;
  // (the districts of a save still in flight: a district painted there and erased now is not in the scene yet, its deletion must go too)
  const mine = pendingList ? new Set(pendingList.map((d) => d.id)) : null;
  const upd = updateFor(scene.flags?.[MODULE_ID], list, bases.get(list) ?? null, `flags.${MODULE_ID}`, mine);
  pendingList = list; sync(true);
  try {
    // (tagged with this page, cleanup MM-8; pendingList above already does what a save gate would: it keeps this page's list shown while
    // the save is on its way and reads the scene once it is back; no echo test needed)
    const r = Object.keys(upd).length ? await scene.update(upd, tagged()) : null;
    bases.set(list, foundry.utils.deepClone(list));
    // (against the scene this save went to, as it stands now: the canvas may have moved to another scene meanwhile, and another GM's
    // districts saved in between are on it - pruning the viewed scene by this list would drop that scene's / that GM's GM-only attributes)
    if ( game.user.isGM ) pruneStore(listOf(scene.flags?.[MODULE_ID]), scene);
    return r;
  }
  finally { if ( pendingList === list ) { pendingList = null; if ( canvas.scene === scene ) sync(false); } }
};

/* ------------------------------------------------------------------ painting (the brush): districts-paint.mjs */
/* ------------------------------------------------------------------ hover & edit */

let hovered = null, previewed = null;
function topAt(x, y) {
  const list = storedList();
  for ( let i = list.length - 1; i >= 0; i-- ) {
    const d = list[i]; if ( !d.revealed && !game.user.isGM ) continue;
    const bb = bboxOf(d.rings);
    if ( x < bb.x0 || x > bb.x1 || y < bb.y0 || y > bb.y1 ) continue;
    if ( pointInRings(x, y, d.rings) ) return effective(d);
  }
  return null;
}
function hoverAt(ev) {
  let d = null;
  if ( !canvas.notes.hover && !canvas.tokens.hover && !brushActive() && VIEWS.size ) {
    const p = worldPoint(ev); d = topAt(p.x, p.y);
  }
  const id = d?.id ?? null;
  if ( id === hovered ) { if ( id ) moveCard(ev); return; }
  if ( hovered && hovered !== previewed ) view(hovered)?.setHover(false);
  hovered = id;
  if ( id ) { view(id)?.setHover(true); showCard(d, ev); } else hideCard();
  Hooks.callAll("moinenMapsDistrictHover", id);
}

function onDbl(ev) {
  if ( !game.user.isGM || brushActive() || canvas.notes.hover || canvas.tokens.hover ) return;
  const p = worldPoint(ev), d = topAt(p.x, p.y);
  if ( d ) openEditor(d.id);
}

export async function openEditor(id) {
  const d = readList().find((x) => x.id === id); if ( !d ) return;
  const L0 = look(d);
  const DialogV2 = foundry.applications.api.DialogV2;
  const sel = (name, val, opts) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${v}"${v === val ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  let dlgRef = null, reopen = false, done = false;   // `done` stops a queued preview frame from re-applying a draft after the dialog ended
  let stopNight = () => {};
  const patchOf = (r, cur) => ({ name: r.name.trim(), color: r.pick || cur.color || "none", border: r.border, fill: r.fill,
    opacity: clamp(Number(r.opacity), 0, 1), ink: r.ink, inkColor: r.inkColor, inkOpacity: clamp(Number(r.inkOpacity), 0, 1), inkWidth: clamp(Number(r.inkWidth), 0.2, 4),
    revealed: !!r.revealed,
    label: r.lb_on ? { on: true, ...readLabelValues(r, "lb_") } : { on: false },
    hover: { mode: r.hmode, color: r.hcolor || cur.hover?.color || "" },
    dots: r.fill === "dots" ? readDotsValues(r, "dt_") : cur.dots,
    lights: { ...(cur.lights ?? {}), on: ["on", "off"].includes(r.nl_on) ? r.nl_on : "inherit", own: !!r.nl_own, ...(r.nl_own ? readLightValues(r, "nl_") : {}) } });
  const LC = lightsCfg(d), sceneLightsOn = lightsCfg({ id: d.id }).on;
  // live: every edit lays a draft over this one district (rebaked at most once per frame); nothing is written until Apply
  const preview = frameThrottle(() => {
    const form = dlgRef?.element?.querySelector("form"); if ( done || !form || !dlgRef.element.isConnected ) return;
    setDraft(id, { ...patchOf(readForm(form), d), _attrs: cleanAttrs(collectAttrs(form)) });
  });
  let result = null;
  try {
  panIfOffscreen(id); previewHover(id);   // the edited district glows with its own hover effect; the camera moves only if it is off screen
  result = await DialogV2.wait({
    window: { title: T("District.edit"), icon: "fa-solid fa-draw-polygon" }, classes: ["moinen-maps-dialog"], position: { width: 460 },
    content: `${liveBarHtml()}${fg(T("Editor.label"), `<input type="text" name="name" value="${esc(d.name)}" autofocus>`)}
      ${fgGroup(T("Editor.color"), swatchesHtml(d.color, false, true))}
      ${fg(T("District.border"), sel("border", d.border, [["solid", T("District.solid")], ["dashed", T("District.dashed")], ["none", T("District.borderNone")]]))}
      ${fg(T("District.fill"), sel("fill", d.fill, [["soft", T("District.soft")], ["hatch", T("District.hatch")], ["paper", T("District.paper")], ["dots", T("District.dots")]]))}
      <details class="mm-fold mm-dotsfold"${d.fill === "dots" ? " open" : ""}><summary>${esc(T("Dots.section"))}</summary><div class="mm-fold-body">${dotsFieldsHtml("dt_", dotsCfg(d))}</div></details>
      ${fg(T("District.opacity"), `<range-picker name="opacity" value="${L0.opacity}" min="0" max="1" step="0.05"></range-picker>`)}
      ${fg(T("District.revealed"), `<input type="checkbox" name="revealed"${d.revealed ? " checked" : ""}>`, T("District.revealedHint"))}
      <details class="mm-fold" open><summary>${esc(T("Attr.title"))}</summary><div class="mm-fold-body">${attrEditorHtml(attrsOf(d))}</div></details>
      <details class="mm-fold"><summary>${esc(T("District.inkSection"))}</summary><div class="mm-fold-body">
        ${fg(T("District.ink"), `${sel("ink", L0.ink, [["ink", T("District.inkDark")], ["match", T("District.inkMatch")], ["custom", T("District.inkCustom")]])}<color-picker name="inkColor" value="${esc(L0.inkColor)}"></color-picker>`)}
        ${fg(T("District.inkOpacity"), `<range-picker name="inkOpacity" value="${L0.inkOpacity}" min="0" max="1" step="0.05"></range-picker>`)}
        ${fg(T("District.inkWidth"), `<range-picker name="inkWidth" value="${L0.inkWidth}" min="0.2" max="4" step="0.1"></range-picker>`)}
      </div></details>
      <details class="mm-fold"><summary>${esc(T("Hover.section"))}</summary><div class="mm-fold-body">
        ${fg(T("Hover.mode"), sel("hmode", d.hover?.mode ?? "inherit", [["inherit", T("Hover.inherit")], ["none", T("Hover.none")], ["saturate", T("Hover.saturate")], ["highlight", T("Hover.highlight")], ["map", T("Hover.map")]]))}
        ${fg(T("Hover.color"), `<color-picker name="hcolor" value="${esc(d.hover?.color || "#ffd36b")}"></color-picker>`, T("Hover.colorHint"))}
      </div></details>
      <details class="mm-fold"><summary>${esc(T("Label.section"))}</summary><div class="mm-fold-body">
        ${fg(T("Label.override"), `<input type="checkbox" name="lb_on"${d.label?.on ? " checked" : ""}>`, T("Label.overrideHint"))}
        ${labelFieldsHtml("lb_", labelCfg(d))}
      </div></details>
      <details class="mm-fold mm-nightfold"><summary>${esc(T("Night.section"))}</summary><div class="mm-fold-body">
        <p class="hint mm-night-note">${esc(T("Night.previewHint"))}</p>
        ${fg(T("Night.on"), sel("nl_on", ["on", "off"].includes(d.lights?.on) ? d.lights.on : "inherit", [["inherit", game.i18n.format("MOINENMAPS.Night.inherit", { state: T(sceneLightsOn ? "Night.stateOn" : "Night.stateOff") })], ["on", T("Night.stateOn")], ["off", T("Night.stateOff")]]))}
        ${fg(T("Night.own"), `<input type="checkbox" name="nl_own"${d.lights?.own ? " checked" : ""}>`, T("Night.ownHint"))}
        <div class="mm-sub" data-mm="night-look">${lightFieldsHtml("nl_", LC)}</div>
      </div></details>
      <input type="hidden" name="pick" value="${esc(d.color)}">`,
    render: (_e, dlg) => {
      const el = dlg.element; dlgRef = dlg; LIVE.add(dlg);
      wireLiveBar(el, () => { reopen = true; dlg.close(); });
      for ( const ev of ["input", "change", "click"] ) el.addEventListener(ev, preview);
      wireSwatches(el, el.querySelector('[name="pick"]'));
      wireFontPreview(el, "lb_"); wireAttrEditor(el); fitDialog(dlg);
      // the custom outline colour only matters when "custom" is chosen; the hover colour only for the highlight effect (or the scene default)
      const dep = (name, on) => { const x = el.querySelector(`[name="${name}"]`); if ( x ) { x.inert = !on; x.classList.toggle("is-off", !on); } };
      wireDotsFields(el, "dt_");
      const dotsFold = el.querySelector(".mm-dotsfold");
      const fillSel = el.querySelector('[name="fill"]');
      fillSel.addEventListener("change", () => { if ( fillSel.value === "dots" ) dotsFold.open = true; });
      const upd = () => { dotsFold.classList.toggle("is-off", fillSel.value !== "dots"); dotsFold.querySelector(".mm-fold-body").inert = fillSel.value !== "dots"; dep("inkColor", el.querySelector('[name="ink"]').value === "custom"); dep("hcolor", ["inherit", "highlight"].includes(el.querySelector('[name="hmode"]').value)); };
      el.addEventListener("change", upd); upd();
      // night lights: the look fields only count with "own look"; while the section is open the district shows its lights as at night
      wireLightFields(el, "nl_");
      const nightLook = el.querySelector('[data-mm="night-look"]'), ownBox = el.querySelector('[name="nl_own"]');
      const updNight = () => { nightLook.classList.toggle("is-off", !ownBox.checked); nightLook.inert = !ownBox.checked; };
      ownBox.addEventListener("change", updNight); updNight();
      stopNight = previewWhileOpen(el.querySelector(".mm-nightfold"), id);
    },
    buttons: [
      { action: "save", label: T("Apply"), icon: "fa-solid fa-check", default: true, callback: (_e, b) => ({ ...readForm(b.form), attrs: collectAttrs(b.form) }) },
      { action: "delete", label: T("District.delete"), icon: "fa-solid fa-trash", callback: () => "delete" }
    ],
    rejectClose: false
  });
  if ( result ) {
    const list = readList(), cur = list.find((x) => x.id === id);
    if ( cur ) {
      if ( result === "delete" ) list.splice(list.indexOf(cur), 1);
      else Object.assign(cur, patchOf(result, cur));
      const scene = canvas.scene;
      await save(list);   // a single update; the draft stays until it has landed, so the map does not flick back
      if ( result !== "delete" ) await writeAttrs(id, result.attrs, scene);
    }
  }
  } finally {
    done = true; if ( dlgRef ) LIVE.delete(dlgRef);
    previewHover(null); clearDraft(id);   // cancel, Escape, close or error: back to the stored look
    stopNight();
  }
  if ( reopen ) openEditor(id);
}

export async function clearDistricts() {
  const n = readList().length;
  if ( !n ) return ui.notifications.info(T("District.none"));
  const scene = canvas.scene;
  const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: T("Tool.districtClear") }, content: `<p>${esc(game.i18n.format("MOINENMAPS.District.clearConfirm", { n }))}</p>` });
  if ( ok && canvas.scene === scene ) await save([]);   // (only the scene it was asked about: not one the canvas moved to meanwhile)
}

/* ------------------------------------------------------------------ lifecycle */

export function registerDistrictSettings() {
  const S = game.settings;
  S.register(MODULE_ID, "districtSize", { scope: "client", config: false, type: Number, default: 0.7, onChange: () => { if ( lastPoint && brushActive() ) drawCursor(lastPoint); } });
  S.register(MODULE_ID, "districtColor", { scope: "client", config: false, type: String, default: PIN_COLORS[3] });
  S.register(MODULE_ID, "districtBorder", { scope: "client", config: false, type: String, default: "solid" });
  S.register(MODULE_ID, "districtFill", { scope: "client", config: false, type: String, default: "soft" });
  S.register(MODULE_ID, "districtDots", { scope: "client", config: false, type: Object, default: {} });
  S.register(MODULE_ID, "districtOpacity", { scope: "client", config: false, type: Number, default: 0.8 });
  S.register(MODULE_ID, "districtInk", { scope: "client", config: false, type: String, default: "ink" });
  S.register(MODULE_ID, "districtInkColor", { scope: "client", config: false, type: String, default: "#15110f" });
  S.register(MODULE_ID, "districtInkOpacity", { scope: "client", config: false, type: Number, default: 0.95 });
  S.register(MODULE_ID, "districtInkWidth", { scope: "client", config: false, type: Number, default: 1 });
  S.register(MODULE_ID, "districtMerge", { scope: "client", config: false, type: Boolean, default: true });
}

let listeners = null;
export function onCanvasReady() {
  teardown();
  if ( onTheatre() ) return;
  layer = new PIXI.Container(); layer.zIndex = 700; layer.eventMode = "none"; layer.sortableChildren = false;
  live = new PIXI.Graphics(); cursor = new PIXI.Graphics(); cursor.eventMode = "none"; cursor.zIndex = 900;
  // districts live in the primary group, between the scene background and tiles/drawings/tokens (sorted by elevation, sortLayer)
  Object.assign(layer, { elevation: 0, sortLayer: 250, sort: 0, _lastSortedIndex: 0 });
  canvas.primary.addChild(layer);
  drape(layer, { id: "districts" });   // (a depth parallax lays them on the map's surface: parallax-link.mjs)
  // cursor ring and live stroke are UI feedback, above everything
  const host = canvas.interface; host.sortableChildren = true;
  host.addChild(cursor); host.addChild(live); live.zIndex = 899;
  trackMarkers(cursor, { ring: true });
  sync(false);
  const view_ = canvas.app.view;
  listeners = {
    down: (e) => onDown(e), move: (e) => onMove(e), up: (e) => onUp(e), dbl: (e) => onDbl(e),
    fonts: () => { for ( const v of VIEWS.values() ) v.refreshLabel(); },
    leave: () => { cursor?.clear(); forgetPoint(); hideCard(); if ( hovered ) { view(hovered)?.setHover(false); hovered = null; Hooks.callAll("moinenMapsDistrictHover", null); } },
    cancel: () => cancelStroke(),
    key: (e) => {
      if ( e.key === "Escape" && stroke ) { cancelStroke(); e.preventDefault(); e.stopPropagation(); }
      else if ( brushActive() && !typing(e) && !e.ctrlKey && !e.metaKey && (e.key === "[" || e.key === "]") ) {
        e.preventDefault(); e.stopPropagation();
        const v = clamp(opt("districtSize") + (e.key === "]" ? 0.1 : -0.1), 0.2, 4);
        game.settings.set(MODULE_ID, "districtSize", Math.round(v * 10) / 10);
      }
    }
  };
  view_.addEventListener("pointerdown", listeners.down, true);
  view_.addEventListener("pointermove", listeners.move);
  window.addEventListener("pointerup", listeners.up);
  window.addEventListener("pointercancel", listeners.cancel);   // a lost gesture must not leave a stroke stuck to the cursor
  window.addEventListener("blur", listeners.cancel);
  view_.addEventListener("dblclick", listeners.dbl);
  view_.addEventListener("pointerleave", listeners.leave);
  window.addEventListener("keydown", listeners.key, true);
  document.fonts.addEventListener("loadingdone", listeners.fonts);
}

export function teardown() {
  if ( listeners ) {
    const v = canvas.app?.view;
    v?.removeEventListener("pointerdown", listeners.down, true); v?.removeEventListener("pointermove", listeners.move);
    v?.removeEventListener("dblclick", listeners.dbl); v?.removeEventListener("pointerleave", listeners.leave);
    document.fonts.removeEventListener("loadingdone", listeners.fonts);
    window.removeEventListener("pointerup", listeners.up); window.removeEventListener("keydown", listeners.key, true);
    window.removeEventListener("pointercancel", listeners.cancel); window.removeEventListener("blur", listeners.cancel);
    listeners = null;
  }
  for ( const v of VIEWS.values() ) if ( !v.destroyed ) v.destroy({ children: true, texture: true });
  for ( const dlg of [...LIVE] ) dlg.close();
  LIVE.clear(); DRAFT.clear(); pendingIds.clear(); clearBrushDraft(); pendingList = null;
  clearTimeout(draftTimer); if ( draftRaf ) cancelAnimationFrame(draftRaf); draftRaf = draftTimer = 0;
  VIEWS.clear(); destroyCard();
  if ( ticking ) { canvas.app?.ticker?.remove(sharedTick); ticking = false; }
  for ( const o of [layer, cursor, live] ) if ( o && !o.destroyed ) o.destroy({ children: true });
  layer = cursor = live = null; hovered = previewed = null; endBrush();
}

export function onUpdateSceneDistricts(scene, changed) {
  if ( scene.id !== canvas.scene?.id || onTheatre() ) return;
  if ( foundry.utils.hasProperty(changed, `flags.${MODULE_ID}`) ) { sync(true); for ( const v of VIEWS.values() ) v.applyHover(); Hooks.callAll("moinenMapsDistrictsChanged"); }
}

export function onCanvasPan() { for ( const v of VIEWS.values() ) { v.applyZoom(); v.checkRes(); } }

/* ------------------------------------------------------------------ API used by the districts panel */

/** The attribute store changed (GM only): refresh attribute text on the map and let the panel resync. */
export function onAttrStoreChanged() { sync(false); Hooks.callAll("moinenMapsDistrictsChanged"); }
export const listDistricts = () => readList();
export const saveDistricts = (list) => save(list);
export const isLocalHidden = (id) => LOCAL_HIDDEN.has(id);
export function setLocalHidden(id, on) {
  on ? LOCAL_HIDDEN.add(id) : LOCAL_HIDDEN.delete(id);
  const v = VIEWS.get(id); if ( v ) v.visible = canShow(v.data);
  lightsSync(VIEWS);
}
/** Mirror a panel row hover on the canvas, reusing the normal hover effect. */
export function previewHover(id) {
  if ( previewed && previewed !== id && previewed !== hovered ) VIEWS.get(previewed)?.setHover(false);
  previewed = id;
  if ( id ) VIEWS.get(id)?.setHover(true);
}
export function panToDistrict(id) {
  const v = VIEWS.get(id); if ( !v ) return;
  const b = v.bbox, w = b.x1 - b.x0, h = b.y1 - b.y0, r = canvas.dimensions.rect;
  const scale = clamp(Math.min(window.innerWidth * 0.45 / Math.max(w, 1), window.innerHeight * 0.55 / Math.max(h, 1)), 0.25, 2.5);
  void r;
  return canvas.animatePan({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, scale, duration: 450 });
}
/** Flash a district: hover on, then off again unless something still hovers it. */
export function pulseDistrict(id) {
  const v = VIEWS.get(id); if ( !v ) return;
  v.setHover(true);
  setTimeout(() => { if ( hovered !== id && previewed !== id ) v.setHover(false); }, 900);
}

export { readForm } from "./districts-bake.mjs";
export { previewBrush } from "./districts-paint.mjs";
// (for the parts split from this file: districts-bake.mjs, districts-paint.mjs)
export { CL, ERASE, INK, PAINT, SC, clamp, cursor, hoverAt, live, readList, save };
