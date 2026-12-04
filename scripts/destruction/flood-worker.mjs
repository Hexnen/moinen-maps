/**
 * THE FLOOD WORKER (stall hunt 2026-12-04): a flooded hole's main-thread work - reading its area (flood-core areaOf), preparing it
 * (prepareFlood) and painting its loop's frames (paintFrames) - ran on the page's main thread in slices of a few ms; a scene with big
 * holes (ZZ-ultra) still lost 50-90 ms frames to it (several slices and holes in one frame). Here it runs off the main thread, with the
 * same pure code (flood-core.mjs), so the pixels are exactly the same. flood.mjs keeps an in-thread path (no module workers, or
 * CONFIG.moinenMaps.noFloodWorker) for A/B.
 *   { id, type: "prep", input }                    -> { id, prep } (prep kept here as `pid` = id for its paints; null: no water)
 *   { id, type: "paint", pid, prep?, frames, box, kit } -> { id, bufs } (prep: sent again when this worker no longer has it)
 *   { type: "forget", pid }
 */
import { areaOf, prepareFlood, paintFrames } from "./flood-core.mjs";

const KEEP = 96;
const preps = new Map();
const keep = (pid, p) => { preps.delete(pid); preps.set(pid, p); while ( preps.size > KEEP ) preps.delete(preps.keys().next().value); };
const bufsOf = (p) => [p.water, p.damp, p.depth, p.op, p.shade, p.fill, p.eng?.mask].filter(Boolean).map((a) => a.buffer);

self.onmessage = (ev) => {
  const m = ev.data;
  if ( m.type === "forget" ) { preps.delete(m.pid); return; }
  try {
    if ( m.type === "prep" ) {
      const prep = prepareFlood(areaOf(m.input));
      if ( !prep ) { self.postMessage({ id: m.id, prep: null }); return; }
      keep(m.pid, structuredClone(prep));
      self.postMessage({ id: m.id, prep }, bufsOf(prep));
    } else if ( m.type === "paint" ) {
      let p = preps.get(m.pid);
      if ( m.prep ) keep(m.pid, p = m.prep);
      if ( !p ) { self.postMessage({ id: m.id, error: "no prep" }); return; }
      const bufs = paintFrames(p, m.frames, m.box, m.kit);
      self.postMessage({ id: m.id, bufs }, bufs.map((b) => b.buffer));
    }
  } catch ( err ) { self.postMessage({ id: m.id, error: String(err?.message ?? err) }); }
};
