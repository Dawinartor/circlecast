// The pager's screen for the project page: logo, waves, then the message, as in
// firmware/src/logo.cpp. The message itself is drawn by circle-layout.js.
(function () {
  const TEAL = '#1D9E75', AMBER = '#EF9F27';
  const ANGLES = [-120, -60, 0, 60, 120, 180];
  const SWAP_MS = 300, FADE_MS = 400;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dotAt = (i) => [120 + 96 * Math.cos(rad(ANGLES[i])), 120 + 96 * Math.sin(rad(ANGLES[i]))];

  function screen(canvas) {
    const ctx = canvas.getContext('2d');
    const scale = canvas.width / 240;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, 240, 240);
    disc(ctx, 120, 120, 120, '#000');
    return ctx;
  }

  function disc(ctx, x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
  }

  function wave(ctx, i, r, alpha) {
    const [x, y] = dotAt(i), middle = rad(ANGLES[i] + 180);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, r, middle - 0.52, middle + 0.52);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // swap: 0..1, the amber dot moves from previous to sender
  function logo(ctx, sender, previous, { swap = 1, alpha = 1, waves = false, pulse = 0 } = {}) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = TEAL;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(120, 120, 95.5, 0, 2 * Math.PI);
    ctx.stroke();
    ANGLES.forEach((_, i) => {
      const [x, y] = dotAt(i);
      if (i === sender) disc(ctx, x, y, 16 + 6 * swap + pulse, AMBER);
      else if (i === previous) disc(ctx, x, y, 22 - 6 * swap, swap < 0.5 ? AMBER : TEAL);
      else disc(ctx, x, y, 16, TEAL);
    });
    ctx.globalAlpha = 1;
    if (waves) { wave(ctx, sender, 34, alpha); wave(ctx, sender, 53, alpha); }
  }

  // One pager on a canvas
  function pager(canvas) {
    let sender = 0, previous = 0, start = 0, playing = false, wavesMs = 3000;
    let message = null;   // { text, own }, null = the logo
    const draw = () => {
      if (message) window.CircleLayout.render(canvas, { text: message.text, kind: message.own ? 'own' : 'message' });
      else logo(screen(canvas), sender, sender, { waves: true });
    };
    return {
      get playing() { return playing; },
      show(text, own = false) { message = { text, own }; playing = false; draw(); },
      play(text, own = false, ms = 3000) {
        message = { text, own };
        previous = sender;
        do sender = Math.floor(Math.random() * 6); while (sender === previous);
        wavesMs = ms;
        start = performance.now();
        playing = true;
      },
      redraw() { if (!playing) draw(); },   // fonts or emojis arrived
      tick(now) {
        if (!playing) return;
        const t = now - start;
        if (t < SWAP_MS) logo(screen(canvas), sender, previous, { swap: Math.max(0, t / SWAP_MS) });
        else if (t < SWAP_MS + wavesMs) {
          const w = t - SWAP_MS, ctx = screen(canvas);
          logo(ctx, sender, sender, { pulse: 2 * Math.sin(w * 0.008) });
          for (const shift of [0, 0.5]) {
            const p = (w / 1200 + shift) % 1;
            wave(ctx, sender, 28 + 36 * p, 1 - p);
          }
        } else if (t < SWAP_MS + wavesMs + FADE_MS) logo(screen(canvas), sender, sender, { alpha: 1 - (t - SWAP_MS - wavesMs) / FADE_MS });
        else { playing = false; draw(); }
      },
    };
  }

  window.CirclePager = { pager, ANGLES };
})();
