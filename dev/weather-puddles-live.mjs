// PUDDLES live (lane GM page, fronted):   const P = await import("/modules/moinen-maps/dev/weather-puddles-live.mjs")
// Reflections, rain rings and light glints on the rain's puddles (scripts/weather/puddles.mjs) on the real renderer:
//   await P.begin()                          keep the scene's weather flag, darkness, DPR, the puddle mode, the parallax client switch
//   await P.rain(level, { dark, z, c, dpr, wet })   rain at a level now (ground already wet), view at c / zoom z, DPR, darkness
//   await P.dry({ wet })                     the rain stops, the ground stays wet (the puddles dry by the scene's own rate)
//   await P.mode("off" | "simple" | "full")  this client's puddle setting;   await P.parallax(on)  the parallax on this client
//   await P.light(x, y, { bright, dim, color })   a test light (an AmbientLight on this scene; end() deletes it)
//   await P.film(name, ms, { move })         a 60 fps webm on the virtual clock (weather-rec.mjs rec) into the lane's mm-rec;
//                                            move = { light, from: [x, y], to: [x, y] }: the light slides along while it films
//   await P.cost({ n })                      GPU per pass (puddle show / direct, its cell pass, the ground) + the pass's CPU per frame
//   await P.leak({ rounds })                 switch to another scene and back `rounds` times: textures, layer children, listeners
//   await P.end()
const W = () => game.modules.get("moinen-maps").api.weather;
const PX = "moinens-map-parallax";
const tick_ = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
const wait = async (ms) => { const end = performance.now() + ms; while ( performance.now() < end ) await tick_(); };
let saved = null;
const lights = [];

export async function begin() {
  const f = canvas.scene.getFlag("moinen-maps", "weather");
  saved = { scene: canvas.scene.id, flag: f ? structuredClone(f) : null, dark: canvas.scene.environment?.darknessLevel ?? 0, dpr: canvas.app.renderer.resolution,
    mode: game.settings.get("moinen-maps", "weatherPuddles"), pxOff: game.modules.get(PX)?.active ? game.settings.get(PX, "clientOff") : null };
  const M = (CONFIG.moinenMaps ??= {}); M.weatherGuard = false;
  return saved;
}
export async function rain(level = 3, { dark = null, z = null, c = null, dpr = null, wet = 1 } = {}) {
  const H = await import("./perf-harness.mjs"), R = await import("./weather-rec.mjs");
  if ( dpr && canvas.app.renderer.resolution !== dpr ) await H.setDPR(dpr);
  if ( dark !== null && (canvas.scene.environment?.darknessLevel ?? 0) !== dark ) await R.dark(dark);
  if ( z ) { const r = canvas.dimensions.sceneRect, cc = c ?? [r.x + r.width / 2, r.y + r.height / 2]; canvas.pan({ x: cc[0], y: cc[1], scale: z }); }
  await R.set("rain", level, { wet, lens: false });
  await wait(800);
  return W().status().puddles;
}
export async function dry({ wet = 1 } = {}) {
  const R = await import("./weather-rec.mjs");
  await R.set("clear", 1, { wet, lens: false });
  await wait(800);
  return W().status().puddles;
}
export async function mode(m) { await game.settings.set("moinen-maps", "weatherPuddles", m); await wait(600); return W().status().puddles; }
export async function parallax(on) {
  if ( !game.modules.get(PX)?.active ) return null;
  await game.settings.set(PX, "clientOff", !on); await wait(2500);
  return game.modules.get(PX).api.status().parallax;
}
/** A light; bright / dim in grid squares (Foundry stores them in the scene's distance units: x grid.distance). */
export async function light(x, y, { bright = 1.5, dim = 4, color = "#ffb060", alpha = 0.6 } = {}) {
  const u = canvas.scene.grid.distance;
  const [d] = await canvas.scene.createEmbeddedDocuments("AmbientLight", [{ x, y, config: { bright: bright * u, dim: dim * u, color, alpha } }]);
  lights.push(d.id); await wait(500);
  return d;
}
/** Move a light locally (no write): its source follows at once. */
function place(doc, x, y) { doc.updateSource({ x, y }); doc.object?.initializeLightSource?.(); doc.object?.renderFlags?.set?.({ refreshPosition: true }); }
export async function film(name, ms = 5000, { move = null } = {}) {
  const R = await import("./weather-rec.mjs"), during = [];
  if ( move ) {
    const n = Math.round(ms / 33);
    for ( let i = 0; i <= n; i++ ) {
      const f = i / n, x = move.from[0] + (move.to[0] - move.from[0]) * f, y = move.from[1] + (move.to[1] - move.from[1]) * f;
      during.push([i * 33, () => place(move.light, x, y)]);
    }
  }
  try { return await R.rec(name, ms, { during }); }
  finally { if ( move ) place(move.light, move.from[0], move.from[1]); }
}
export async function cost({ n = 120 } = {}) {
  const C = await import("./weather-cost.mjs"), p = await C.passes({ n }), out = {};
  for ( const [k, v] of Object.entries(p) ) if ( k.startsWith("puddle") || k.startsWith("ground") || k === "cpu.weather" ) out[k] = v;
  const d = W().display()?.puddles;
  out.puddleCpu = d?.stats?.cpuMs ?? null; out.cells = d?.cells?.stats ? { ...d.cells.stats } : null; out.mode = d?.stats?.mode; out.surf = d?.stats?.surf;
  out.dpr = canvas.app.renderer.resolution; out.zoom = +canvas.stage.scale.x.toFixed(3); out.screen = [canvas.app.renderer.screen.width, canvas.app.renderer.screen.height];
  return out;
}
/** Scene switches: what is left over after each round (managed textures, the ground layer's children, surface listeners). */
export async function leak({ rounds = 3, other = null } = {}) {
  const home = canvas.scene, to = other ? game.scenes.get(other) : game.scenes.find((s) => s.id !== home.id && s.name.startsWith("ZZ"));
  const tex = () => canvas.app.renderer.texture.managedTextures.filter(Boolean).length;
  const layer = () => W().status().groundLayer?.children ?? 0;
  const out = [{ at: "start", tex: tex(), layer: layer(), puddles: !!W().display()?.puddles }];
  let old = W().display()?.puddles;
  for ( let i = 0; i < rounds; i++ ) {
    await to.view(); await wait(4000);
    await home.view(); await wait(5000);
    const p = W().display()?.puddles;
    out.push({ at: `round ${i + 1}`, tex: tex(), layer: layer(), oldDestroyed: !!old?.mesh?.destroyed && !old?.cells, newPass: !!p && p !== old });
    old = p;
  }
  return out;
}
export async function end() {
  const H = await import("./perf-harness.mjs"), R = await import("./weather-rec.mjs");
  if ( lights.length ) { await canvas.scene.deleteEmbeddedDocuments("AmbientLight", lights.filter((id) => canvas.scene.lights.get(id))); lights.length = 0; }
  if ( saved ) {
    if ( saved.flag ) await canvas.scene.update({ "flags.moinen-maps.weather": saved.flag });
    else await canvas.scene.unsetFlag("moinen-maps", "weather");
    if ( canvas.app.renderer.resolution !== saved.dpr ) await H.setDPR(saved.dpr);
    if ( (canvas.scene.environment?.darknessLevel ?? 0) !== saved.dark ) await R.dark(saved.dark);
    await game.settings.set("moinen-maps", "weatherPuddles", saved.mode);
    if ( saved.pxOff !== null ) await game.settings.set(PX, "clientOff", saved.pxOff);
  }
  const M = CONFIG.moinenMaps ?? {}; delete M.weatherGuard;
  saved = null;
}
