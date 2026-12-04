import { withContrast, landSample } from "./fields.mjs";

/**
 * The weather's ground info worked out off the main thread (sources.mjs buildInfoOff): { id, px (rgba bytes, transferred), w, h, scale }
 * -> { id, px (transferred back, its alpha now the contrast), avg, samples }: the same functions as on the page (fields.mjs).
 */
self.onmessage = (e) => {
  const { id, px, w, h, scale } = e.data ?? {};
  try {
    const avg = withContrast(px, w, h);
    const samples = landSample(px, w, h, scale);
    self.postMessage({ id, px, avg, samples }, [px.buffer]);
  } catch ( err ) { self.postMessage({ id, error: String(err?.message ?? err) }); }
};
