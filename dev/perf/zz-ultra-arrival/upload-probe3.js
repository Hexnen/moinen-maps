// Upload probe 3: does reading the map ImageBitmap on a 2D canvas BEFORE its GL upload make the upload slow?
const src = game.scenes.getName("ZZ-ultra").background.src;
const R = canvas.app.renderer, gl = R.gl, rows = [];
const px = new Uint8Array(4);
const fence = () => { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };
async function run(tag, pre) {
  const url = `${src}?probe3=${tag}`;
  const tex = await PIXI.Assets.load(url); const b = tex.baseTexture ?? tex, bmp = b.resource.source;
  let preMs = 0;
  if ( pre ) { const t = performance.now(); pre(bmp); preMs = +(performance.now() - t).toFixed(1); }
  fence();
  const t1 = performance.now(); R.texture.bind(b, 0); const bind = +(performance.now() - t1).toFixed(1); fence();
  R.texture.unbind(b); await PIXI.Assets.unload(url);
  return { tag, preMs, bind };
}
const draw2d = (w, h, wrf, q) => (bmp) => { const c = new OffscreenCanvas(w, h), ctx = c.getContext("2d", wrf ? { willReadFrequently: true } : {}); ctx.imageSmoothingEnabled = true; if ( q ) ctx.imageSmoothingQuality = q;
  ctx.drawImage(bmp, 0, 0, bmp.width, bmp.height, 0, 0, w, h); ctx.getImageData(0, 0, w, h); };
rows.push(await run("plain", null));
rows.push(await run("small-wrf-high", draw2d(1080, 1920, true, "high")));
rows.push(await run("plain2", null));
rows.push(await run("art-wrf-high", draw2d(2160, 3840, true, "high")));
rows.push(await run("small-gpu", draw2d(1080, 1920, false, "high")));
rows.push(await run("small-wrf-low", draw2d(1080, 1920, true, "low")));
return rows;
