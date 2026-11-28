// Upload probe (async body for zz-arrival.mjs admin): the map image's GL upload cost by the ImageBitmap options and unpack flags.
const src = canvas.scene.name === "ZZ-ultra" ? canvas.scene.background.src : game.scenes.getName("ZZ-ultra").background.src;
const out = { src };
const bt = PIXI.Assets.cache.has(src) ? PIXI.Assets.get(src) : null;
const blob = await (await fetch(src)).blob();
out.bytes = blob.size;
const cv = document.createElement("canvas"); const gl = cv.getContext("webgl2");
const px = new Uint8Array(4);
function up(img, pma, cs, label) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, pma); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, cs ? gl.BROWSER_DEFAULT_WEBGL : gl.NONE);
  const t0 = performance.now(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); const t1 = performance.now();
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const t2 = performance.now();
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteTexture(t);
  return { label, pma, cs, tex: +(t1 - t0).toFixed(1), done: +(t2 - t0).toFixed(1), px: [...px] };
}
const rows = [];
for ( const opt of [{}, { premultiplyAlpha: "premultiply" }, { premultiplyAlpha: "none" }, { colorSpaceConversion: "none" }, { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" }, { premultiplyAlpha: "none", colorSpaceConversion: "none" }] ) {
  const t0 = performance.now(); const bmp = await createImageBitmap(blob, opt); const dec = +(performance.now() - t0).toFixed(1);
  for ( const [pma, cs] of [[true, true], [false, true], [true, false], [false, false]] ) rows.push({ opt: JSON.stringify(opt), dec, ...up(bmp, pma, cs) });
  bmp.close();
}
// an <img>, decoded first
{ const url = URL.createObjectURL(blob); const im = new Image(); im.src = url; const t0 = performance.now(); await im.decode(); const dec = +(performance.now() - t0).toFixed(1);
  for ( const [pma, cs] of [[true, true], [false, true], [false, false]] ) rows.push({ opt: "img", dec, ...up(im, pma, cs) }); URL.revokeObjectURL(url); }
out.rows = rows;
// what PIXI made of it (if this page has it)
const b = bt?.baseTexture ?? bt;
if ( b ) out.pixi = { alphaMode: b.alphaMode, res: b.resource?.constructor?.name, resAlpha: b.resource?.alphaMode, src: b.resource?.source?.constructor?.name, fmt: b.format, type: b.type, mip: b.mipmap };
out.pixiDefaults = { prefer: PIXI.settings?.PREFER_ENV, ...(() => { try { const L = PIXI.loadTextures?.config; return { preferWorkers: L?.preferWorkers, preferCreateImageBitmap: L?.preferCreateImageBitmap, crossOrigin: L?.crossOrigin }; } catch { return {}; } })() };
gl.getExtension("WEBGL_lose_context")?.loseContext();
return out;
