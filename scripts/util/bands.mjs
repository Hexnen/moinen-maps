/**
 * BANDED UPLOAD: a texture sent to the GPU in row bands, a few per frame, instead of one texImage2D that cannot be cut (a 16-64 MPx
 * picture: 50-80 ms of one frame). Shared by the destruction atlases (display.mjs SliceResource: rows out of a buffer) and the big
 * image textures of the page's upload queue (net/reveal.mjs: rows out of the image itself, the scene's map). The texture the GPU ends
 * with is the same one plain upload makes: the same storage, the same rows, the same unpack state, its mipmaps built once after the last
 * row (stall hunt 3, 2026-12-04: the map's first upload had landed in whichever pass bound it first - the tornado's first frame, the
 * damage's band cache, 58-82 ms).
 *
 * `send(gl, bt, gt, y0, y1)` sends rows y0..y1. The resource's upload() asks `upload()` first: pump's own bind (storage allocated empty,
 * nothing sent), or - any other bind while part-sent (a sprite drawing it) - the rest at once, so nothing is ever drawn half-uploaded;
 * false: the resource uploads as usual. `pump(renderer, bt, rows)` sends the next rows; true when the GPU copy is whole and current.
 */
export class Bands {
  constructor(send) { this.send = send; this.row = -1; this.pumping = false; this.alloc = false; this.startId = -1; }

  /** Part-sent now (a later bind sends the rest at once). */
  get busy() { return this.row >= 0; }

  upload(renderer, bt, gt) {
    if ( this.pumping ) {                                 // (pump's own bind: the bands are sent by pump)
      if ( this.alloc ) {
        // the storage is allocated HERE, inside the bind: PIXI updates the texture style right after upload(), which calls generateMipmap
        // on a texture that has no storage yet (GL INVALID_OPERATION on every first bind)
        this.alloc = false;
        gt.width = bt.realWidth; gt.height = bt.realHeight;
        renderer.gl.texImage2D(bt.target, 0, gt.internalFormat, gt.width, gt.height, 0, bt.format, gt.type, null);
      }
      return true;
    }
    if ( this.row >= 0 && this.row < bt.realHeight && this.startId === bt.dirtyId && gt.width === bt.realWidth && gt.height === bt.realHeight ) {
      this.band(renderer, bt, gt, this.row, bt.realHeight - 1); this.row = -1; return true;   // the rest, at once
    }
    this.row = -1;
    return false;
  }

  band(renderer, bt, gt, y0, y1) {
    this.send(renderer.gl, bt, gt, y0, y1);
    if ( y1 >= bt.realHeight - 1 && bt.mipmap === PIXI.MIPMAP_MODES.ON ) renderer.gl.generateMipmap(bt.target);
  }

  /** Sends up to `rows` more rows; true when the GPU copy is whole and current. */
  pump(renderer, bt, rows) {
    const R = renderer.texture, h = bt.realHeight;
    if ( this.row < 0 || this.startId !== bt.dirtyId ) {      // begin: the texture allocated empty
      // (the storage is allocated empty inside this bind - upload() - and the style update must not build mipmaps of nothing: the
      // mode is ON_MANUAL for this bind, the mipmaps are built once, after the last band)
      const mm = bt.mipmap; this.pumping = true; this.alloc = true;
      if ( mm === PIXI.MIPMAP_MODES.ON ) bt.mipmap = PIXI.MIPMAP_MODES.ON_MANUAL;
      try { R.bind(bt, 0); } finally { this.pumping = false; this.alloc = false; bt.mipmap = mm; }
      const gt = bt._glTextures[renderer.CONTEXT_UID]; if ( !gt ) return true;
      this.row = 0; this.startId = bt.dirtyId; gt.dirtyId = -1; return false;
    }
    this.pumping = true;
    try { R.bind(bt, 0); } finally { this.pumping = false; }
    const gt = bt._glTextures[renderer.CONTEXT_UID];
    const y0 = this.row, y1 = Math.min(h - 1, y0 + Math.max(1, rows) - 1);
    this.band(renderer, bt, gt, y0, y1);
    this.row = y1 + 1;
    if ( this.row >= h ) { this.row = -1; gt.dirtyId = bt.dirtyId; return true; }
    gt.dirtyId = -1; return false;
  }
}
