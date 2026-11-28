// Upload probe 2 (async body for zz-arrival.mjs admin): the map image through PIXI's own loader (worker ImageBitmap) and uploaded by
// PIXI's renderer, against a main-thread ImageBitmap uploaded the same way.
const src = game.scenes.getName("ZZ-ultra").background.src;
const R = canvas.app.renderer, gl = R.gl, out = { src, rows: [] };
const px = new Uint8Array(4);
const fence = () => { const t0 = performance.now(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return +(performance.now() - t0).toFixed(1); };
async function viaPixi(tag) {
  const url = `${src}?probe=${tag}`;
  const t0 = performance.now(); const tex = await PIXI.Assets.load(url); const load = +(performance.now() - t0).toFixed(1);
  const b = tex.baseTexture ?? tex;
  const info = { alphaMode: b.alphaMode, res: b.resource?.constructor?.name, resAlpha: b.resource?.alphaMode, srcT: b.resource?.source?.constructor?.name, mip: b.mipmap, w: b.width, h: b.height };
  fence();
  const t1 = performance.now(); R.texture.bind(b, 0); const bind = +(performance.now() - t1).toFixed(1); const f = fence();
  R.texture.unbind(b); await PIXI.Assets.unload(url);
  return { tag, load, bind, fence: f, ...info };
}
async function viaBitmap(tag, opt) {
  const blob = await (await fetch(`${src}?probe=${tag}`)).blob();
  const t0 = performance.now(); const bmp = await createImageBitmap(blob, opt); const dec = +(performance.now() - t0).toFixed(1);
  const b = new PIXI.BaseTexture(new PIXI.ImageBitmapResource(bmp, { alphaMode: opt.premultiplyAlpha === "premultiply" ? PIXI.ALPHA_MODES.PMA : PIXI.ALPHA_MODES.UNPACK }));
  fence();
  const t1 = performance.now(); R.texture.bind(b, 0); const bind = +(performance.now() - t1).toFixed(1); const f = fence();
  R.texture.unbind(b); b.destroy(); bmp.close();
  return { tag, dec, bind, fence: f, opt: JSON.stringify(opt), alphaMode: b.alphaMode };
}
out.rows.push(await viaPixi("a"));
out.rows.push(await viaBitmap("b", {}));
out.rows.push(await viaBitmap("c", { premultiplyAlpha: "premultiply" }));
out.rows.push(await viaBitmap("d", { premultiplyAlpha: "none" }));
out.rows.push(await viaPixi("e"));
return out;
