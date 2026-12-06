/**
 * CARRY A TOKEN WITH A DESTRUCTION STROKE (runtime). The pure parts (pick, click / drag, the path -> position clock, the pose, the `tk`
 * record) are in carry-core.mjs; the format of `tk` and the gesture are described there.
 *
 * Playback (every client, from display.enter's hook): the token's DISPLAY position follows the stroke's path in step with the entry's
 * front (the same clock: entry start + the front's delay, the path's own times), leaning and stretched as it is flung, with a puff at
 * lift-off and landing and a little dust behind it. Only the visuals move: the mesh (and with it the dynamic ring) and the token
 * container (bars, nameplate), the way token-drop.mjs's Drop does (the base transform Foundry set is captured part by part when Foundry's
 * refresh flags say it reset that part; the pose is re-applied in the `refreshToken` hook in the same frame; restored at the end by
 * Foundry's own refresh routines). The offset is always "where the carry wants the token" minus "where Foundry has it", so a document
 * that moves meanwhile (the hand-over at the end) never pops.
 *
 * The end: "moves for real" (default): the GM client that painted the stroke (and only it, only for a stroke that has just been painted
 * or redone; replays are visual only) updates the token document to tk.x1, tk.y1 when the path ends; every client keeps the token on the
 * path end until its document is there, then glides the little that is left. "returns": the token glides back to where it really is.
 * One ticker listener, only while a carry runs; nothing is allocated per frame.
 *
 * SUPERHERO (the "plough"): a carry stroke may also hold `tk.hit`, the tokens the carried one ploughs through (plough-core.mjs computes it once,
 * when the stroke is committed; every client plays the record). Each pushed token is one more Carry of the same class (so it shares the
 * pose, the dust, the hand-over and the z-order treatment of the carried one) whose timeline is its recorded centre path, starting at the
 * moment of contact; it has no real move of its own: the carried token's Carry moves every document in ONE batched update.
 */
import { reducedMotion, dbg, MODULE_ID } from "../config.mjs";
import { perfMode } from "../perf-mode.mjs";
import { restoreExact, tokenBusy, claimToken, releaseToken } from "../token-drop.mjs";
import { Emitter, artPx } from "./pixels.mjs";
import { tokenFxOn } from "./settings.mjs";
import * as C from "./carry-core.mjs";
import * as X from "./plough-core.mjs";
import * as Fx from "./carry-fx.mjs";
import * as Front from "./carry-front.mjs";
import { follow } from "../parallax-link.mjs";

/** moinen-pixel-vfx's official "visual transform" API (>= 0.2.0: api.visual.version), or null (older / absent: the heuristic carry-fx stays in charge). */
const VFX_ID = "moinen-pixel-vfx", VIS_SRC = "moinen-maps-carry";
export function vfxVisual() {
  try { const m = game.modules.get(VFX_ID); const v = m?.active ? m.api?.visual : null; return v && v.version >= 1 ? v : null; } catch { return null; }
}
/** The base hover height (flight / levitation passive, canvas px) a token floats at right now, without anything the carry adds. 0 without the API. */
const hoverOf = (token, V = vfxVisual()) => { try { return V ? Math.max(0, V.baseHeight(token) || 0) : 0; } catch { return 0; } };
const extMax = () => 4 * (canvas.grid?.size || 100);       // (carry-core extOf: a bigger "displacement" is a mesh Foundry has not placed yet)
const FRONT_GRACE_MS = 300;    // the token stays in front at least this long after its carry ends, and until the stroke's entry has ended (Front.release)

const ACTIVE = new Map();      // Token -> Carry
const SEEN = new Map();        // stroke id -> the entry start already played (a stroke has several areas: one carry)
const DUST = [0xd8ccb4, 0xb8a990, 0x8f816c, 0xc9bca2];
const OFF_ = { x: 0, y: 0, w: 1, done: false }, ZERO_ = Object.freeze({ x: 0, y: 0 });
const D_ = { x: 0, y: 0, ux: 0, uy: 0, sp: 0 }, P_ = { sx: 1, sy: 1, rot: 0, lift: 0, k: 0 };   // scratch (one carry steps at a time)
/** Committed real carries that have not moved their documents yet (commit order): a stroke drawn meanwhile sees the tokens where they are going to be. */
const PENDING = new Map();     // stroke id -> { tk, at }
const PENDING_MS = 90000;
const pendingList = () => { const now = performance.now(); for ( const [k, v] of PENDING ) if ( now - v.at > PENDING_MS ) PENDING.delete(k); return [...PENDING.values()]; };
/**
 * A real carry was committed (the GM, at the pointer-up): it is pending until its documents move, it is undone or the scene goes.
 * `staged` (cinematic mode): the stroke waits for its show, which can be long after: its pending carry does not expire (cancel / undo / the move end it).
 */
export function expect(objId, tk, staged = false) { if ( tk && !tk.e ) PENDING.set(objId, { tk, at: staged ? Infinity : performance.now() }); }
/** Where a token is going to be (top-left) once the pending carries have moved it, or null. */
export const predicted = (id) => X.pendingPosition(pendingList(), id);
const stats = { played: 0, moved: 0, visual: 0, skipped: 0, unmoved: 0, pushed: 0 };
let ticking = false;

let others = [], othersAt = 0;
/** The passive effects of the tokens that ride go with them (carry-fx.mjs): after every other listener of the frame (this one runs late), once the offsets are fresh. */
function followFx() {
  if ( vfxVisual() ) return;                                    // the official API carries the passives (Carry.declare): the heuristic is only the fallback
  const riders = [];
  for ( const c of ACTIVE.values() ) if ( c.visual && !c.dead && c.base ) { const d = c.doc; riders.push({ id: d.id, cx: d.x + c.W / 2, cy: d.y + c.H / 2, r: Math.max(c.W, c.H), ox: c.off.x, oy: c.off.y, lift: c.lift ?? 0 }); }
  if ( !riders.length ) return;
  if ( !others.length || (othersAt++ % 15) === 0 ) {
    others = []; for ( const t of canvas.tokens?.placeables ?? [] ) { const d = t.document; if ( d && !t.destroyed ) others.push({ id: d.id, cx: d.x + t.w / 2, cy: d.y + t.h / 2, r: Math.max(t.w, t.h) }); }
  }
  const ids = new Set(riders.map((r) => r.id));
  Fx.follow(riders.map((r) => ({ ...r, x: r.cx, y: r.cy })), others.filter((o) => !ids.has(o.id)).map((o) => ({ ...o, x: o.cx, y: o.cy })));
}
/**
 * EARLY pass (before moinen-pixel-vfx's own tickers): with the official API the sprites read the declared transform in THEIR tick, so it has to be declared before it: the offset of this
 * frame is computed here (the late tick below reuses the same `now`, so the mesh and the sprites agree to the pixel). Without this the sprites would trail the mesh by one frame.
 */
function early() {
  const now = performance.now();
  for ( const c of ACTIVE.values() ) if ( c.V && c.visual && !c.dead && c.base ) { c.fnow = now; try { if ( c.step(now) ) { c.lift = P_.lift; c.declare(); } } catch ( err ) { dbg("carry early", err); } }
    else if ( c.visual && !c.dead ) { try { c.nudge(); } catch ( err ) { dbg("carry nudge", err); } }
}
function tick(frames) {
  const dt = Math.min(frames / 60, 0.05), now = performance.now();
  for ( const c of ACTIVE.values() ) c.update(dt, c.fnow ?? now);          // (a carry that ends deletes itself: safe while iterating a Map)
  try { followFx(); } catch ( err ) { dbg("carry fx", err); }
  for ( const c of ACTIVE.values() ) c.fnow = null;
  if ( !ACTIVE.size ) { canvas.app?.ticker?.remove(tick); canvas.app?.ticker?.remove(early); ticking = false; }
}
function startTicker() { if ( !ticking && canvas.app?.ticker ) { canvas.app.ticker.add(early, undefined, 100); canvas.app.ticker.add(tick, undefined, -10); ticking = true; } }       // (late: after the effects' own listeners, before the render at -25)

function sortNextTo(obj, token, step) {
  const m = token.mesh;
  Object.assign(obj, { elevation: m?.elevation ?? token.document.elevation ?? 0, sortLayer: m?.sortLayer ?? 700, sort: (m?.sort ?? 0) + step, _lastSortedIndex: 0 });
  canvas.primary.addChild(obj);
  follow(obj, token);   // (rides with its token under a depth parallax: parallax-link.mjs)
}

/** A deterministic phase (0..2pi) from an id: the same wobble on every client. */
function phaseOf(id) { let h = 2166136261; for ( let i = 0; i < id.length; i++ ) h = Math.imul(h ^ id.charCodeAt(i), 16777619); return ((h >>> 0) % 6283) / 1000; }

/** Is this token being dragged by a user right now? (Foundry's own drag: we do not fight it.) */
const dragged = (token) => { try { return !!token?.isDragged; } catch { return false; } };

/** May the pushed token's document be moved to its recorded end? It is there, still where the plough found it, not locked and not being dragged. */
function pushable(scene, h) {
  const d = scene.tokens.get(h.id);
  if ( !d || d.locked ) return false;
  if ( Math.abs(d.x - h.x0) > 2 || Math.abs(d.y - h.y0) > 2 ) return false;
  return !dragged(d.object);
}

class Carry {
  /** `o`: { objId, tk, tl, t0 (when the path's clock starts, performance.now ms), real, visual, live (is the stroke's entry still running? the front is held till it is not) } */
  constructor(token, o) {
    Object.assign(this, o);
    this.token = token; this.doc = token.document; this.dead = false; this.moved = false;
    const { width, height } = this.doc.getSize();
    this.W = width; this.H = height; this.S = height;
    const n = o.tl.n;
    // a carried token starts at the grab point's token centre; a pushed one at its recorded first point (the contact), its timeline is absolute
    this.C0x = this.hit ? o.tl.X[0] : this.tk.x0 + width / 2; this.C0y = this.hit ? o.tl.Y[0] : this.tk.y0 + height / 2;
    // where the document is going to be (the recorded final, snapped or not; a pushed token's own): the hand-over waits for the token to be THERE
    const fin = this.hit ?? this.tk;
    this.tx = fin.x1 + width / 2; this.ty = fin.y1 + height / 2;
    this.st = { waitFrom: 0, arrivedAt: 0 };
    // the landing warp (carry-core warpWeight): the ride is bent so that it ends exactly on the recorded final (a returning token never goes there)
    this.wx = this.tk.e ? 0 : this.tx - (this.C0x + o.tl.dx); this.wy = this.tk.e ? 0 : this.ty - (this.C0y + o.tl.dy);
    this.D = o.D ?? o.tl.D;                                 // the CARRIER's run (the hand-over clock of everyone)
    this.tOff = this.hit ? o.tl.tt[0] : 0;                  // the moment this body's own run begins
    this.Dl = o.tl.tt[n - 1] - this.tOff;                   // ... and how long it lasts
    this.ph = this.hit ? phaseOf(this.doc.id) : 0;          // a pushed token's jitter (the same on every client)
    this.pushed = [];                                       // the Carries of the tokens this one ploughs
    this.base = null; this.off = { x: 0, y: 0 };
    this.mode = this.tk.e ? "return" : "real";
    if ( this.mode === "return" ) this.real = false;                          // (a returning token never moves for real)
    if ( this.hit ) this.real = false;                        // (only the carried token's Carry moves documents)
    this.lastEl = -1e9; this.lastDust = 0; this.started = false; this.landed = false;
    this.root = null; this.em = null;
    this.tag = `carry:${this.objId}`;
    Front.hold(this.doc.id, this.tag, this.hit ? C.RANK_PUSHED : C.RANK_CARRIER);   // above every layer of the destruction (and the editor's overlay) for the whole carry; the carrier above the tokens it pushes, those above all others
    if ( this.visual ) {
      // (the fallback below: what the vfx module's motion tick displaces the mesh by, read BEFORE anything here puts the mesh back to Foundry's natural place)
      this.ext = { x: 0, y: 0 }; this.wrote = null;
      if ( token.mesh && !token.mesh.destroyed ) C.extOf(token.mesh.position, token.center, this.ext, extMax());
      Hooks.callAll("moinenMapsTokenFxBusy", token);        // an idle pose of tokens/fx.mjs lets go first (restoreExact)
      claimToken(token);
      // a hovering token: its mesh stands raised by the vfx module's own tick. Take the base from Foundry's natural place (restoreExact) and add the live hover back in apply(),
      // so the base never contains the hover once and lacks it the next time (that was the jump)
      this.V = vfxVisual();
      const hovering = !!this.V && hoverOf(token, this.V) > 0;
      if ( hovering ) restoreExact(token);
      this.capture();
      // WITHOUT the API (moinen-pixel-vfx without api.visual, the fallback): the vfx module's own motion tick writes the mesh every frame at the document's centre plus its
      // displacement (the hover of a flight / levitation passive, -22 px for a jet pack). That displacement is measured (C.extOf) and carried on top of the ride, every frame:
      // the base is Foundry's natural place (the displacement taken out of what was captured), so the hover is never in the base once and missing from it the next time.
      // (the captured mesh may hold the displacement or not, whatever reset it meanwhile: the base is the captured place minus its own displacement, i.e. the natural place)
      if ( this.V ) { this.ext.x = 0; this.ext.y = 0; }
      else if ( this.base ) { const q = C.extOf({ x: this.base.px, y: this.base.py }, token.center, { x: 0, y: 0 }, extMax()); this.base.px -= q.x; this.base.py -= q.y; }
      if ( hovering ) { this.step(performance.now()); this.apply(); }       // (the mesh is at Foundry's natural place right now: pose it with the hover back in THIS frame, before the render)
      this.root = new PIXI.Container(); this.root.eventMode = "none"; sortNextTo(this.root, token, 2);
      this.em = new Emitter(this.root);
    }
    Front.release(this.doc.id, "grab");                     // (the editor held it from the press)
    ACTIVE.set(token, this);
    startTicker();
  }

  capture(parts = { pos: true, scale: true, rot: true }) {
    const t = this.token, m = t.mesh;
    if ( !m || m.destroyed ) return;
    const b = this.base ??= { px: 0, py: 0, cx: 0, cy: 0, sx: 1, sy: 1, rot: 0 };
    if ( parts.pos ) { b.px = m.position.x; b.py = m.position.y; b.cx = t.position.x; b.cy = t.position.y; }
    if ( parts.scale ) { b.sx = m.scale.x; b.sy = m.scale.y; }
    if ( parts.rot ) b.rot = m.rotation;
  }

  /** Foundry has just refreshed the token: its mesh and container hold their own values again (the hand-over at the end). */
  refreshed(flags) {
    if ( this.dead || !this.visual ) return;
    const f = flags ?? {}, all = !this.base || !flags || f.refreshTransform || f.refresh || f.redraw;
    this.capture({ pos: all || f.refreshPosition, scale: all || f.refreshMesh || f.refreshSize, rot: all || f.refreshRotation });
    this.step(performance.now());
    this.apply();
    this.nudge();                                           // (the fallback: the vfx tick that follows in this frame may write exactly what apply() just did; the late pass writes the mesh again anyway)
  }

  update(dt, now) {
    const t = this.token;
    if ( this.dead ) return;
    if ( t.destroyed || !t.mesh || t.mesh.destroyed || !canvas.tokens?.get(this.doc.id) ) return this.end(false);
    if ( this.visual ) this.measure();
    if ( !this.step(now) ) return this.end(true);
    if ( this.visual ) { this.apply(); this.emit(dt, now); this.em.update(dt); }
  }

  /**
   * The fallback's per-frame reading of the vfx module's displacement (this runs late in the frame, after its motion tick): the mesh is not where this
   * carry left it, so somebody rewrote it this frame from the document's centre (the vfx motion table does that every frame while it holds the token):
   * the displacement is what it put on top of that centre. Left alone (no motion holds the token, or it let go): none. With the API nothing writes the mesh.
   */
  measure() {
    if ( this.V ) return;
    const p = this.token.mesh?.position; if ( !p ) return;
    if ( !this.wrote ) { if ( C.rewritten(p, this.token.center) ) C.extOf(p, this.token.center, this.ext, extMax()); return; }    // (the first frame: keep what the constructor read unless the mesh is displaced now)
    if ( C.rewritten(p, this.wrote) ) C.extOf(p, this.token.center, this.ext, extMax());
    else { this.ext.x = 0; this.ext.y = 0; }
  }

  /**
   * The fallback, EARLY in the frame (before Foundry's refreshes and the vfx motion tick): the mesh is nudged by C.NUDGE px off where this carry left it, so the late
   * measure() tells "rewritten this frame" from "left alone" even when the motion table happens to write exactly the value this carry wrote (a ride at rest: the
   * same place). Never seen: the late pass writes the mesh again before the render.
   */
  nudge() {
    if ( this.V || !this.wrote ) return;
    const m = this.token.mesh; if ( !m || m.destroyed ) return;
    m.position.x = this.wrote.x + C.NUDGE; this.wrote.x = m.position.x;
  }

  /** The offset and the pose at `now`. False when the carry is over. */
  step(now) {
    const el = now - this.t0, tl = this.tl, D = this.D, le = el - this.tOff;
    this.lastEl = le;                                       // (this body's own clock: 0 at its lift-off / contact)
    // the real move: when the path ends, once, by the GM that painted it
    if ( this.real && !this.moved && el >= D + 40 ) this.move();
    if ( !this.visual ) return el < D + 400;
    const b = this.base; if ( !b ) return true;
    C.displacementAt(tl, el, D_);                           // (a pushed token's timeline is on the carrier's clock: it holds before the contact)
    const ww = C.warpWeight(el, D); D_.x += ww * this.wx; D_.y += ww * this.wy;
    C.poseAt(le, this.Dl, D_, this.S, P_);
    if ( this.hit && P_.k ) { P_.rot = P_.rot * 1.35 + 0.05 * D_.sp * Math.sin(le * 0.04 + this.ph); P_.sx *= 1 + 0.03 * D_.sp * Math.sin(le * 0.05 + this.ph * 2); }   // knocked: leans harder, shivers
    C.blendLanding(this.land ??= {}, le, this.Dl, P_);         // (the touch-down continues the flight's last pose: no snap upright at the path's end)
    // the token is where the front is (the displacement), plus what lies between where it was grabbed and where it really is (blended in
    // over the lift-off, glided out at the end); the displayed position is base + offset. The hand-over is judged against the RECORDED final
    // (tx, ty: snapped, resolved off the path end), a document that is already there holds the token on the ride, and nothing outlasts a timeout
    // (carry-core offsetAt)
    const O = OFF_;
    C.offsetAt(this.st, { now, el, D, mode: this.mode, bx: b.px, by: b.py, tx: this.tx, ty: this.ty, c0x: this.C0x, c0y: this.C0y, dx: D_.x, dy: D_.y }, O);
    if ( O.done ) return false;
    const w = O;
    this.off.x = O.x; this.off.y = O.y;
    if ( w.w < 1 ) { const s = Math.max(0, 1 - (1 - w.w) * 3); P_.sx = 1 + (P_.sx - 1) * s; P_.sy = 1 + (P_.sy - 1) * s; P_.rot *= s; P_.lift *= s; }
    return true;
  }

  apply() {
    const t = this.token, m = t.mesh, b = this.base, p = P_, o = this.off;
    if ( !b || !m || m.destroyed ) return;
    // the squash is along the screen's axes: a rotated mesh squashes uniformly
    const rotated = Math.abs(b.rot) > 0.001, u = Math.sqrt(p.sx * p.sy), sx = rotated ? u : p.sx, sy = rotated ? u : p.sy;
    const ry = -this.H / 2 * sy, c = Math.cos(p.rot), s = Math.sin(p.rot);
    const hover = hoverOf(t, this.V), e = this.ext ?? ZERO_;
    m.position.set(b.px - ry * s + o.x + e.x, C.liftedY(b.py + this.H / 2 + ry * c + o.y, p.lift, hover) + e.y);
    (this.wrote ??= { x: 0, y: 0 }).x = m.position.x; this.wrote.y = m.position.y;
    m.scale.set(b.sx * sx, b.sy * sy);
    m.rotation = b.rot + p.rot;
    t.position.set(b.cx + o.x, b.cy + o.y + p.lift);
    this.lift = p.lift;
    this.declare(hover);
  }

  /** Tell moinen-pixel-vfx how the token is shown (offset, pose lift; the mesh is ours): its attached sprites, adaptive bodies, afterimages and shadows follow, the ground shadow stays down. */
  declare(hover) {
    const V = this.V; if ( !V ) return;
    try { V.set(this.token, { dx: this.off.x, dy: this.off.y, lift: -(this.lift ?? 0), owned: true, source: VIS_SRC }); } catch ( err ) { dbg("carry visual", err); }
    this.declared = true;
  }

  /** Puffs at lift-off and landing, dust behind it while it flies (not in performance mode Low, not for a token this client cannot see). */
  emit(dt, now) {
    const el = this.lastEl, em = this.em, t = this.token;
    if ( perfMode() === "low" || !t.visible ) return;
    const ap = em.ap, gx = this.C0x + D_.x, gy = this.C0y + D_.y + this.H * 0.42, W = this.W;
    if ( !this.started && el >= 0 ) { this.started = true; this.puff(gx, gy, this.hit ? 10 : 8, W, ap); }      // (a pushed token: the impact)
    if ( el >= 0 && el < this.Dl && now - this.lastDust > 38 ) {
      this.lastDust = now;
      for ( let i = 0; i < 2; i++ ) em.add(gx + (Math.random() - 0.5) * W * 0.3, gy + (Math.random() - 0.5) * W * 0.08, -D_.ux * ap * (6 + 10 * Math.random()) + (Math.random() - 0.5) * ap * 8, -D_.uy * ap * 6 - ap * (2 + 6 * Math.random()),
        { life: 0.35 + 0.3 * Math.random(), drag: 3, g: -ap * 3, color: DUST[(Math.random() * 4) | 0], size: Math.random() < 0.3 ? 2 : 1 });
    }
    if ( !this.landed && el >= this.Dl ) { this.landed = true; this.puff(gx, gy, 12, W, ap); }
  }

  puff(gx, gy, n, W, ap) {
    for ( let i = 0; i < n; i++ ) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5, sp = ap * (10 + 14 * Math.random());
      this.em.add(gx + Math.cos(a) * W * 0.25, gy + Math.sin(a) * W * 0.08, Math.cos(a) * sp, Math.sin(a) * sp * 0.35 - ap * 5,
        { life: 0.4 + 0.3 * Math.random(), drag: 3, g: -ap * 3, color: DUST[i & 3], size: Math.random() < 0.3 ? 2 : 1 });
    }
  }

  /**
   * The token documents at the path's end (the painting GM only): the carried token and every token it ploughed, in ONE batched update.
   * A pushed token that is gone, that someone moved meanwhile or that a user is dragging right now stays where it is.
   */
  move() {
    this.moved = true;
    const doc = this.doc, scene = doc?.parent;
    if ( !game.user.isGM || !scene?.tokens?.has(doc.id) ) return;
    const ups = [{ _id: doc.id, x: this.tk.x1, y: this.tk.y1 }];
    for ( const h of this.hits ?? [] ) { if ( pushable(scene, h) ) ups.push({ _id: h.id, x: h.x1, y: h.y1 }); else stats.skipped++; }
    stats.moved++;
    Promise.resolve(scene.updateEmbeddedDocuments("Token", ups, displaceOpts(ups))).catch((err) => { stats.unmoved++; console.warn("moinen-maps | carry: the token did not move", err); }).finally(() => PENDING.delete(this.objId));
  }

  /** `commit`: the carry ran its course (or the scene went away): a pending real move is made first. */
  end(commit = true) {
    if ( this.dead ) return;
    this.dead = true;
    if ( commit && this.real && !this.moved ) this.move();
    ACTIVE.delete(this.token);
    Front.release(this.doc.id, this.tag, FRONT_GRACE_MS, this.live);
    if ( this.visual ) {
      releaseToken(this.token);
      this.em?.clear();
      if ( this.root && !this.root.destroyed ) this.root.destroy({ children: true });
      if ( this.declared ) { try { this.V.clear(this.token, VIS_SRC); } catch { /* ignore */ } this.declared = false; }
      restoreExact(this.token);
      // the hover is not ours to drop: Foundry's natural place lacks it, the vfx tick adds it next frame; do it now so the hand-over does not blink one frame at ground level
      const h = hoverOf(this.token, this.V); if ( h > 0 && this.token.mesh && !this.token.mesh.destroyed ) this.token.mesh.position.y -= h;
      // (the fallback: the same with the measured displacement; the vfx tick writes it itself from the next frame on)
      const e = this.ext; if ( !this.V && e && (e.x || e.y) && this.token.mesh && !this.token.mesh.destroyed ) { this.token.mesh.position.x += e.x; this.token.mesh.position.y += e.y; }
    }
    if ( !ACTIVE.size && ticking ) { canvas.app?.ticker?.remove(tick); canvas.app?.ticker?.remove(early); ticking = false; }
  }
}

/* ================================================================== the API for destruction.mjs */

/**
 * A stroke with a carried token enters (display.enter, every client, every area of the stroke: the first call per stroke and start
 * counts). `geo` { ap, ox, oy } the art grid; `k` the entry clock's factor; `delay` the front's delay (ms); `real`: this client painted
 * the stroke just now (or redid it): the token document really moves at the end.
 */
export function play({ objId, tk, start, k = 1, delay = 40, geo, real = false, live = null }) {
  if ( !C.validTk(tk) || !canvas?.ready ) return false;
  const seen = SEEN.get(objId);
  if ( seen !== undefined && Math.abs(seen - start) < 1500 ) return false;
  SEEN.set(objId, start);
  if ( SEEN.size > 200 ) SEEN.delete(SEEN.keys().next().value);
  const token = canvas.tokens?.get(tk.id);
  const tl = C.buildTimeline(tk, { ...geo, k });
  if ( !token || !tl ) { stats.skipped++; return false; }
  ACTIVE.get(token)?.end(true);                                        // two strokes on one token: the first lands where it was going
  const visual = canShow(token);
  stats.played++; if ( visual ) stats.visual++;
  const lead = new Carry(token, { objId, tk, tl, t0: start + delay, real: !!real && game.user.isGM, visual, live });
  // SUPERHERO: the tokens it ploughs ride ahead of it (each is a Carry of its own; the lead moves all the documents)
  const hits = X.hitsOf(tk);
  if ( hits.length ) {
    lead.hits = hits;
    for ( const h of hits ) {
      const pt = canvas.tokens?.get(h.id), htl = X.buildHitTimeline(h, { k });
      if ( !pt || !htl || pt === token || !canShow(pt) || dragged(pt) ) continue;
      ACTIVE.get(pt)?.end(true);
      lead.pushed.push(new Carry(pt, { objId, tk, tl: htl, t0: start + delay, real: false, visual: true, hit: h, D: tl.D, live }));
      stats.pushed++;
    }
  }
  return true;
}

/** May this client pose the token's mesh (the effects are on, no other effect holds it)? */
const canShow = (token) => tokenFxOn() && !reducedMotion() && !tokenBusy(token) && !!token.mesh && !token.mesh.destroyed;

/** The stroke is gone (undo, clear): its carries stop where they are (no real move). */
export function cancel(objId) {
  for ( const c of [...ACTIVE.values()] ) if ( c.objId === objId ) c.end(false);
  SEEN.delete(objId); PENDING.delete(objId);
}
/** Has a carry of this stroke been started on this client? */
export const started = (objId) => SEEN.has(objId);
export function cancelAll() { for ( const c of [...ACTIVE.values()] ) c.end(false); SEEN.clear(); PENDING.clear(); }

/**
 * The update options of a carry / plough / undo move: each token's move is a DISPLACEMENT (Foundry v14 reads the movement action only
 * from options.movement[id].waypoints - an `action` key in the change itself is dropped, and the move counted as the token's own walk
 * in its movement history and costs).
 */
function displaceOpts(ups) {
  return { animate: false, diff: false, movement: Object.fromEntries(ups.map((u) => [u._id, { waypoints: [{ x: u.x, y: u.y, action: "displace" }] }])) };
}

/**
 * Undo of a stroke (GM): the carry stops and every token that is still where the stroke took it (the carried one and the ploughed ones)
 * goes back to its start, in one batched update. A token the GM moved meanwhile, or that is gone, stays.
 */
export function undo(tk, objId) {
  cancel(objId);
  if ( !game.user.isGM || !C.validTk(tk) || tk.e ) return false;
  const scene = canvas.scene; if ( !scene ) return false;
  const ups = [], at = (d, x, y) => Math.abs(d.x - x) <= 2 && Math.abs(d.y - y) <= 2;
  const doc = scene.tokens.get(tk.id);
  if ( doc && at(doc, tk.x1, tk.y1) ) ups.push({ _id: doc.id, x: tk.x0, y: tk.y0 });
  for ( const h of X.hitsOf(tk) ) { const d = scene.tokens.get(h.id); if ( d && !d.locked && at(d, h.x1, h.y1) && !dragged(d.object) ) ups.push({ _id: d.id, x: h.x0, y: h.y0 }); }
  if ( !ups.length ) return false;
  scene.updateEmbeddedDocuments("Token", ups, displaceOpts(ups)).catch((err) => console.warn("moinen-maps | carry: undo", err));
  return true;
}

/* ================================================================== the plough's input (the painting GM, once, when the stroke is committed) */

/** Is the token a disc for the plough (gridless ellipse, hex) or a square (the grid cell, a rectangle)? */
function isRound(doc) {
  const g = doc.parent?.grid ?? canvas.grid;
  if ( g?.isGridless ) return doc.shape === CONST.TOKEN_SHAPES?.ELLIPSE_1 || doc.shape === CONST.TOKEN_SHAPES?.ELLIPSE_2;
  return !!g?.isHexagonal;
}
const FLY_STATUSES = new Set(["fly", "flying", "hover", "levitate", "levitating"]);
/** The token's effective height in grid cells (document elevation + the vfx hover/flight height + a flying status): the plough only meets tokens in its own height band. */
export function heightOfDoc(doc) {
  try {
    const sc = doc.parent ?? canvas.scene, g = sc?.grid ?? canvas.grid, perCell = Number(g?.distance) || 1, cellPx = Number(g?.size) || 100;
    const V = vfxVisual(), hoverPx = V && doc.object ? Math.max(0, V.baseHeight(doc.object) || 0) : 0;
    const flying = [...(doc.statuses ?? doc.actor?.statuses ?? [])].some((s) => FLY_STATUSES.has(String(s).toLowerCase()));
    return X.heightCells({ elevation: doc.elevation, perCell, hoverPx, cellPx, flying });
  } catch { return 0; }
}
const rowOf = (doc) => { const { width, height } = doc.getSize(), p = predicted(doc.id); return { id: doc.id, x: p?.x ?? doc.x, y: p?.y ?? doc.y, w: width, h: height, round: isRound(doc), z: heightOfDoc(doc) }; };
/** "Superhero ignores height" (client setting, off by default): the plough then also meets hovering / flying tokens, which keep their own height all the way (never a pop). */
const ignoresHeight = () => { try { return !!game.settings.get(MODULE_ID, "superIgnoreHeight"); } catch { return false; } };

/**
 * `tk.hit` for a carry record: the tokens of the scene as they are now, minus the locked ones and the ones hidden from the players (a
 * hidden token that flew would give itself away), against the carried token's path. `snap` { grid, fn } | null, `rect` the scene rect.
 * Returns the array (empty when nothing is in the way).
 */
export function ploughOf(tk, { geo, snap = null, rect = null }) {
  const doc = canvas.scene?.tokens?.get(tk.id); if ( !doc || !canvas.tokens?.placeables ) return [];
  const others = [];
  for ( const t of canvas.tokens.placeables ) {
    const d = t.document; if ( !d || t.destroyed || d.id === tk.id || d.locked || d.hidden ) continue;
    others.push(rowOf(d));
  }
  return X.ploughRecord({ tk, geo, carrier: rowOf(doc), others, rect, ignoreHeight: ignoresHeight(), snap: snap ? { grid: snap.grid ?? canvas.grid.size, fn: snap.fn, gx: 0, gy: 0 } : null });
}

/** Foundry refreshed a token. */
export function onRefreshToken(token, flags) { Front.onRefresh(token); ACTIVE.get(token)?.refreshed(flags); }

export function registerCarry() {
  Hooks.on("refreshToken", onRefreshToken);
  Hooks.on("canvasTearDown", () => { for ( const c of [...ACTIVE.values()] ) c.end(true); SEEN.clear(); PENDING.clear(); Front.clear(); });
  Hooks.on("deleteToken", (doc) => { for ( const [t, c] of [...ACTIVE] ) if ( t.document === doc ) c.end(false); });
}

/** Is a carry playing now (a token's mesh moves every frame without a refresh: the fire's depth sort follows it while this holds)? */
export const carrying = () => ACTIVE.size > 0;
export const _carryStats = () => ({ ...stats, active: ACTIVE.size, ticking });
export const _carryState = () => [...ACTIVE.values()].map((c) => ({ id: c.doc.id, objId: c.objId, el: Math.round(c.lastEl), off: { ...c.off }, base: c.base ? { x: c.base.px, y: c.base.py } : null, moved: c.moved, real: c.real, visual: c.visual, mode: c.mode, D: Math.round(c.D), hit: !!c.hit, pushed: c.pushed.length }));
