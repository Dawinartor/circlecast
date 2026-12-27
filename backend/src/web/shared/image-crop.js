// Crops a photo to the CircleCast picture format: 240 x 240 pixels, baseline JPEG, at most 30 KB.
// The photo is moved and zoomed below a fixed square (its circle is what the pager shows); it
// always fills the whole square. Everything happens in the browser: the original never leaves the
// phone, and the new JPEG has none of its metadata (place, camera).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImageCrop = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const SIZE = 240;
  const MAX_BYTES = 30 * 1024;
  const START_ZOOM = 1.25;    // faces get tiny at the full width of a photo
  const MIN_SOURCE = 120;     // never enlarge fewer than 120 source pixels to the display
  const QUALITY = [0.92, 0.88, 0.84, 0.8, 0.75, 0.7, 0.62, 0.54, 0.46, 0.38, 0.3];

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const maxZoom = (w, h) => Math.max(1, Math.min(8, Math.min(w, h) / MIN_SOURCE));

  // View = { zoom, x, y }: zoom 1 = the short side fills the square; x, y = middle of the crop in
  // source pixels. fit() keeps the photo over the whole square.
  function fit(view, w, h) {
    const zoom = clamp(view.zoom, 1, maxZoom(w, h));
    const half = Math.min(w, h) / zoom / 2;
    return { zoom, x: clamp(view.x, half, w - half), y: clamp(view.y, half, h - half) };
  }
  const start = (w, h) => fit({ zoom: START_ZOOM, x: w / 2, y: h / 2 }, w, h);
  // The square cut out of the source, in source pixels
  function square(view, w, h) {
    const side = Math.min(w, h) / view.zoom;
    return { x: view.x - side / 2, y: view.y - side / 2, side };
  }
  // Zoom around a point of the square (px, py from 0 to 1), so what is under the fingers stays there
  function zoomAt(view, zoom, px, py, w, h) {
    const a = square(view, w, h);
    const next = clamp(zoom, 1, maxZoom(w, h));
    const side = Math.min(w, h) / next;
    return fit({ zoom: next, x: a.x + px * a.side - (px - 0.5) * side, y: a.y + py * a.side - (py - 0.5) * side }, w, h);
  }

  // Reads the JPEG markers: { width, height, progressive, metadata } or null
  function readJpeg(bytes) {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let i = 2;
    let metadata = false;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const m = bytes[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) {
        return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8], progressive: m !== 0xc0 && m !== 0xc1, metadata };
      }
      // Exif in APP1 with a place or a camera; an Exif block with only size and colour is harmless,
      // but nothing here needs one
      if (m === 0xe1) metadata = true;
      i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
    }
    return null;
  }
  // Drops APP1 (Exif, XMP) and comments, which some browsers write into their JPEGs
  function stripMetadata(bytes) {
    const keep = [bytes.subarray(0, 2)];
    let i = 2;
    while (i + 4 <= bytes.length && bytes[i] === 0xff && bytes[i + 1] !== 0xda) {
      const len = 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
      if (bytes[i + 1] !== 0xe1 && bytes[i + 1] !== 0xfe) keep.push(bytes.subarray(i, i + len));
      i += len;
    }
    keep.push(bytes.subarray(i));
    const out = new Uint8Array(keep.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of keep) { out.set(p, at); at += p.length; }
    return out;
  }

  // Draws the crop at 240 x 240, halving step by step (one big step makes jagged edges)
  function draw(source, view, w, h) {
    const cut = square(view, w, h);
    const canvas = (n) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };
    let size = SIZE;
    while (size * 2 <= cut.side && size < 1920) size *= 2;
    let c = canvas(size);
    let g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, size, size);   // see-through pictures get the display's black
    g.imageSmoothingQuality = 'high';
    g.drawImage(source, cut.x, cut.y, cut.side, cut.side, 0, 0, size, size);
    while (size > SIZE) {
      size /= 2;
      const n = canvas(size);
      g = n.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(c, 0, 0, size, size);
      c = n;
    }
    return c;
  }

  // -> { bytes, quality, width, height, progressive }, throws if it can't be done
  async function toJpeg(source, view, w, h) {
    const canvas = draw(source, view, w, h);
    for (const quality of QUALITY) {
      const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
      if (!blob || blob.type !== 'image/jpeg') throw new Error(T('Dieser Browser kann kein JPEG erzeugen.'));
      const bytes = stripMetadata(new Uint8Array(await blob.arrayBuffer()));
      if (bytes.length <= MAX_BYTES) return { bytes, quality, ...readJpeg(bytes) };
    }
    throw new Error(T('Das Bild wird nicht klein genug.'));
  }

  return { SIZE, MAX_BYTES, maxZoom, fit, start, square, zoomAt, readJpeg, stripMetadata, toJpeg };
});
