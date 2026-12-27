// Choosing and cropping a photo for the round display (Patch 93). Needs image-crop.js.
//   const editor = ImageEditor.create(box, { onChange });
//   editor.jpeg()   the finished picture { bytes, … } or null
//   editor.clear()
//   editor.choose()  opens the phone's photo picker; photo, busy, error: what is going on now
// The photo moves below a fixed square: one finger or the mouse, two fingers or the wheel to zoom,
// arrow keys, + and -. Below it the round preview in the display's 65,536 colours.
(function (root) {
  const C = root.ImageCrop;
  const CSS = `
.ie{display:flex;flex-direction:column;gap:12px}
.ie-work{display:flex;gap:20px;flex-wrap:wrap;align-items:center;justify-content:center}
.ie-stage{display:block;width:min(100%,360px);aspect-ratio:1;border-radius:12px;background:#000;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none}
.ie-stage:active{cursor:grabbing}
.ie-preview{width:140px;height:140px;border-radius:50%;background:#000;box-shadow:0 0 0 6px #000,0 0 0 7px #444;margin:7px}
.ie-zoom{display:flex;align-items:center;gap:12px}
.ie-zoom input{flex:1;min-width:0;height:44px;margin:0;padding:0;border:0;background:transparent;accent-color:#1d9e75}
.ie-pick{position:relative;display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border:1px solid currentColor;border-radius:8px;font-weight:600;cursor:pointer}
.ie-pick:focus-within{outline:2px solid #3fbf93;outline-offset:2px}
.ie-pick input{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}
.ie-msg{color:#ff8078;font-size:14px}
.ie [hidden]{display:none!important}`;

  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const picture = async (blob) => {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally { URL.revokeObjectURL(url); }
  };

  // Upright, also when the phone only noted the turn in the metadata, and at most 4096 pixels
  // (iPhones refuse bigger canvases)
  async function open(file) {
    const source = await picture(file).catch(() => createImageBitmap(file, { imageOrientation: 'from-image' }));
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    const k = Math.min(1, 4096 / Math.max(w, h));
    const c = el('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(source, 0, 0, c.width, c.height);
    return { source: c, w: c.width, h: c.height };
  }

  // onPhoto(): a photo was opened
  function create(box, { onChange = () => {}, onPhoto = () => {} } = {}) {
    if (!document.getElementById('ie-css')) { const s = el('style', null, CSS); s.id = 'ie-css'; document.head.append(s); }
    const wrap = el('div', 'ie');
    const work = el('div', 'ie-work');
    const stage = el('canvas', 'ie-stage');
    stage.tabIndex = 0;
    stage.setAttribute('role', 'application');
    stage.setAttribute('aria-label', T('Foto verschieben: ziehen oder Pfeiltasten. Zoomen: zwei Finger, Mausrad oder Plus und Minus.'));
    const preview = el('canvas', 'ie-preview');
    preview.width = preview.height = C.SIZE;
    preview.setAttribute('role', 'img');
    preview.setAttribute('aria-label', T('Vorschau auf dem Pager'));
    const zoom = el('input');
    zoom.type = 'range'; zoom.min = 0; zoom.max = 1000; zoom.value = 0;
    const zoomRow = el('label', 'ie-zoom', T('Zoom'));
    zoomRow.append(zoom);
    const pick = el('label', 'ie-pick');
    const pickText = el('span', null, T('Foto wählen'));
    const file = el('input');
    file.type = 'file'; file.accept = 'image/*';
    pick.append(pickText, file);
    const msg = el('div', 'ie-msg');
    msg.setAttribute('role', 'alert');
    work.append(stage, preview);
    wrap.append(work, zoomRow, pick, msg);
    box.replaceChildren(wrap);

    let photo = null;
    let view = null;
    let result = null;
    let run = 0;
    let timer = 0;
    const zmax = () => C.maxZoom(photo.w, photo.h);
    const seen = (on) => { work.hidden = zoomRow.hidden = !on; pickText.textContent = on ? T('Anderes Foto') : T('Foto wählen'); };
    seen(false);

    const g = stage.getContext('2d');
    function paint() {
      const n = stage.width;
      g.fillStyle = '#000'; g.fillRect(0, 0, n, n);
      if (!photo) return;
      const s = C.square(view, photo.w, photo.h);
      const k = n / s.side;
      g.drawImage(photo.source, -s.x * k, -s.y * k, photo.w * k, photo.h * k);
      g.beginPath(); g.rect(0, 0, n, n); g.arc(n / 2, n / 2, n / 2 - 2, 0, 2 * Math.PI);
      g.fillStyle = 'rgba(11,18,16,.66)'; g.fill('evenodd');
      g.beginPath(); g.arc(n / 2, n / 2, n / 2 - 2, 0, 2 * Math.PI);
      g.lineWidth = Math.max(2, n / 260); g.strokeStyle = '#3fbf93'; g.stroke();
    }
    new ResizeObserver(() => {
      const n = Math.round(stage.clientWidth * Math.min(2, devicePixelRatio || 1));
      if (n && (stage.width !== n || stage.height !== n)) { stage.width = stage.height = n; paint(); }
    }).observe(stage);

    function change(next) {
      view = next;
      result = null;   // the picture on screen is not the finished one until finish() is through
      onChange(null);
      zoom.disabled = zmax() <= 1;
      zoom.value = zoom.disabled ? 0 : Math.round(1000 * Math.log(view.zoom) / Math.log(zmax()));
      requestAnimationFrame(paint);
      clearTimeout(timer);
      timer = setTimeout(finish, 180);
    }
    async function finish() {
      const mine = ++run;
      try {
        const made = await C.toJpeg(photo.source, view, photo.w, photo.h);
        const img = await picture(new Blob([made.bytes], { type: 'image/jpeg' }));
        if (mine !== run) return;
        const p = preview.getContext('2d', { willReadFrequently: true });
        p.drawImage(img, 0, 0, C.SIZE, C.SIZE);
        const px = p.getImageData(0, 0, C.SIZE, C.SIZE);   // RGB565 like the display
        for (let i = 0; i < px.data.length; i += 4) {
          px.data[i] = (px.data[i] & 0xf8) | (px.data[i] >> 5);
          px.data[i + 1] = (px.data[i + 1] & 0xfc) | (px.data[i + 1] >> 6);
          px.data[i + 2] = (px.data[i + 2] & 0xf8) | (px.data[i + 2] >> 5);
        }
        p.putImageData(px, 0, 0);
        result = made;
        onChange(result);
      } catch (err) {
        if (mine === run) { msg.textContent = err.message || T('Das Bild ließ sich nicht erzeugen.'); onChange(null); }
      }
    }

    file.addEventListener('change', async () => {
      const f = file.files[0];
      file.value = '';
      if (!f) return;
      msg.textContent = '';
      try {
        photo = await open(f);
        seen(true);
        onPhoto();
        change(C.start(photo.w, photo.h));
      } catch { msg.textContent = T('Dieses Foto kann der Browser nicht öffnen.'); onChange(result); }
    });

    const fingers = new Map();
    const at = (e) => { const r = stage.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    stage.addEventListener('pointerdown', (e) => { if (e.button || !photo) return; stage.setPointerCapture(e.pointerId); fingers.set(e.pointerId, at(e)); });
    stage.addEventListener('pointermove', (e) => {
      if (!fingers.has(e.pointerId)) return;
      const old = [...fingers.values()].slice(0, 2);
      fingers.set(e.pointerId, at(e));
      const now = [...fingers.values()].slice(0, 2);
      const mid = (p) => ({ x: p.reduce((n, q) => n + q.x, 0) / p.length, y: p.reduce((n, q) => n + q.y, 0) / p.length });
      const a = mid(old);
      const b = mid(now);
      const side = C.square(view, photo.w, photo.h).side;
      let next = C.fit({ zoom: view.zoom, x: view.x - (b.x - a.x) * side, y: view.y - (b.y - a.y) * side }, photo.w, photo.h);
      if (now.length === 2) {
        const gap = (p) => Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
        if (gap(old) > 0.02) next = C.zoomAt(next, next.zoom * gap(now) / gap(old), b.x, b.y, photo.w, photo.h);
      }
      change(next);
    });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(t, (e) => fingers.delete(e.pointerId));
    stage.addEventListener('wheel', (e) => {
      if (!photo) return;
      e.preventDefault();
      const p = at(e);
      change(C.zoomAt(view, view.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), p.x, p.y, photo.w, photo.h));
    }, { passive: false });
    stage.addEventListener('keydown', (e) => {
      if (!photo) return;
      const step = C.square(view, photo.w, photo.h).side * 0.03;
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (d) change(C.fit({ zoom: view.zoom, x: view.x + d[0], y: view.y + d[1] }, photo.w, photo.h));
      else if (e.key === '+' || e.key === '-') change(C.zoomAt(view, view.zoom * (e.key === '+' ? 1.1 : 1 / 1.1), 0.5, 0.5, photo.w, photo.h));
      else return;
      e.preventDefault();
    });
    zoom.addEventListener('input', () => { if (photo) change(C.zoomAt(view, Math.exp(zoom.value / 1000 * Math.log(zmax())), 0.5, 0.5, photo.w, photo.h)); });

    return {
      jpeg: () => result,
      zoomRow,
      choose() { file.click(); },
      get photo() { return !!photo; },
      get busy() { return !!photo && !result; },
      get error() { return msg.textContent; },
      clear() { run++; clearTimeout(timer); photo = view = result = null; msg.textContent = ''; seen(false); onChange(null); },
    };
  }

  // For the request body
  function base64(bytes) {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  }

  root.ImageEditor = { create, base64 };
})(self);
