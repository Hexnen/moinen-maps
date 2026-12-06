/* LETR world words x a depth parallax (owner 2026-12-06: every moinen-maps element rides the parallax). A comic word drawn in world
   space stands at one spot of the map like a pin or a token: when a depth parallax (moinens-map-parallax) draws the map surface shifted
   (pan, zoom, the cursor's lean), the word must keep to its spot instead of sliding against the map. Decision: STAND, not drape -
   a word is a billboard standing up from the map (crisp, rigid, never bent over a roof edge or blurred by a filter), so each of its
   display objects is moved RIGIDLY through its pivot by the shift the map surface is drawn with at its ground point
   (api.parallaxLink.stand), exactly like the pins; a word that belongs to a token (`at` = a token) takes that token's own shift
   (api.parallaxLink.follow). The engine sets only the position / rotation / scale of its sprites and never their pivot, so nothing it
   computes (placement, keep-in-view, push, footprints, contact times) changes; without a parallax reader the entries are never read.

   Ground point of a word (where it "stands"):
     - a map effect word (sfx): the EFFECT's point, told by the caller with letrGround(h, x, y) right after L.play - the word stays with
       the thing it letters, whatever height the spot beside it has;
     - otherwise its `at` point when that is a fixed point, else the point it had when it first showed (a travelling word rides by
       the height where it began: no jump when its way crosses a roof edge).
   The self-lit word's additive bloom (engine glow) stands at the same ground point (it is drawn on the word's place).
   Hooked on the engine's word-start extension point (L._ext.start, the one tools.mjs uses for the announcement): every world word
   of every caller rides, the gun streams' syllables and plus-ultra's token words included. Off for A/B on this page:
   CONFIG.moinenMaps.letrRide = false (words that already started keep riding until they end). */
import { stand, follow } from "./parallax-link.mjs";

const GROUND = new WeakMap();
let installed = null;

/** The caller's ground point of word handle `h` (scene px): the effect it letters. Returns `h`. */
export function letrGround(h, x, y) {
  if ( h && typeof h === "object" && Number.isFinite(x) && Number.isFinite(y) ) GROUND.set(h, { x, y });
  return h;
}

/** A token reference as the engine reads `at` (a Token, a TokenDocument or a token id string), as its id; else null. */
export function tokenIdOf(a) {
  if ( !a ) return null;
  if ( typeof a === "string" ) return a;
  if ( a.documentName === "Token" ) return a.id ?? null;
  if ( a.document?.documentName === "Token" ) return a.document.id ?? a.id ?? null;
  return null;
}

const finite = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

/** Where word `h` stands on the map ({x, y} scene px, fixed for its life), or null. */
export function groundOf(h) {
  const g = GROUND.get(h);
  if ( finite(g) ) return { x: g.x, y: g.y };
  const a = h?.opts?.at;
  if ( typeof a !== "function" && finite(a) ) return { x: a.x, y: a.y };
  return finite(h?.lastP) ? { x: h.lastP.x, y: h.lastP.y } : null;
}

const enabled = () => globalThis.CONFIG?.moinenMaps?.letrRide !== false;

/** Register a started word (the engine's start hook; exported for the node check). */
export function rideWord(h) {
  if ( !h || h.space !== "world" || !h.sprite || h.sprite.destroyed || !enabled() ) return false;
  if ( h.opts?.parent && h.opts.parent.addChild ) return false;   // a caller's own container: the caller places it
  const sp = h.sprite, tok = tokenIdOf(h.opts?.at);
  if ( tok ) {
    follow(sp, tok, "letr-word");
    const tie = () => { const b = h.glow?.bloom; if ( b && !b.destroyed ) follow(b, tok, "letr-glow"); };
    tie(); if ( !h.glow?.bloom ) Promise.resolve().then(() => { if ( h.alive !== false ) waitGlow(h, tie); });
    return true;
  }
  const g = groundOf(h);
  if ( !g ) return false;
  let bloomDone = false;
  const at = () => {
    // (the bloom is made a few frames after the word shows, when the frame budget allows: it joins at the same ground point)
    if ( !bloomDone ) { const b = h.glow?.bloom; if ( b && !b.destroyed ) { bloomDone = true; queueMicrotask(() => { if ( !b.destroyed ) stand(b, () => g, "letr-glow"); }); } }
    return g;
  };
  stand(sp, at, "letr-word");
  return true;
}
/* a token word's bloom: looked for over the next frames (it has no per-frame `at` call to ride on) */
function waitGlow(h, tie, n = 0) {
  if ( h.glow?.bloom ) { tie(); return; }
  if ( n > 120 || h.alive === false || !h.glowWant ) return;
  requestAnimationFrame(() => waitGlow(h, tie, n + 1));
}

/** Hook every world word of engine `L` (once per engine). */
export function installLetrRide(L) {
  const list = L?._ext?.start;
  if ( !Array.isArray(list) || installed === L ) return false;
  installed = L;
  if ( !list.includes(rideWord) ) list.push(rideWord);
  return true;
}
