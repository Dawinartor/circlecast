// Shows the tips "Neu in CircleCast" (Patch 94) as a sheet from the bottom, one step at a time:
// a small animation on the round display, one sentence, "Ausprobieren" or "Weiter".
// "Ausprobieren" goes there and leaves a small bar on screen; it leads back to the next tip, and
// after the last one to where it all began (Patch 99).
// Which tips: web/shared/tips.js. Used by the app, the pager's send page and, as a preview, the
// operator page. Brings its own CSS; the colours are the variables all three pages have.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  // The message on the drawn display, a bit smaller when the word is longer (Merhaba!)
  const hello = () => T('Hallo!');
  const helloFont = () => `600 ${hello().length > 6 ? 21 : 24}px "JetBrains Mono", ui-monospace, monospace`;
  const CSS = `
.tipsheet{position:fixed;inset:0;z-index:20;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.6);animation:tipfade .2s}
.tipsheet>div{width:100%;max-width:440px;max-height:100%;overflow:auto;background:var(--card);color:var(--fg);border:1px solid var(--line);border-bottom:0;border-radius:20px 20px 0 0;padding:14px 20px calc(20px + env(safe-area-inset-bottom));text-align:center;outline:none;animation:tipup .25s ease-out}
.tipsheet .tiptop{display:flex;align-items:center;justify-content:space-between;min-height:44px;font-size:13px;color:var(--muted)}
.tipsheet .tipskip{min-height:44px;padding:0 0 0 16px;border:0;background:transparent;color:var(--muted);font:600 14px system-ui,sans-serif;cursor:pointer}
.tipsheet canvas{display:block;width:176px;height:176px;margin:6px auto 18px;border-radius:50%;box-shadow:0 0 0 8px #161615,0 0 0 9px var(--line)}
.tipsheet h2{display:block;color:var(--fg);margin:0 0 6px;font-size:20px}
.tipsheet p{margin:0 auto;max-width:320px;min-height:4.4em;color:var(--soft);font-size:15px;line-height:1.45}
.tipsheet .tipdots{display:flex;justify-content:center;gap:7px;margin:6px 0 16px;height:8px}
.tipsheet .tipdots i{width:8px;height:8px;border-radius:50%;background:var(--line)}
.tipsheet .tipdots i.done{background:var(--teal)}
.tipsheet .tipdots i.on{background:var(--amber)}
.tipbar{position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:15;box-sizing:border-box;width:min(calc(100% - 24px),416px);display:flex;align-items:center;gap:10px;padding:8px 8px 8px 16px;border:1px solid var(--amber);border-radius:16px;background:var(--card);color:var(--fg);box-shadow:0 8px 28px rgba(0,0,0,.5);animation:tipfade .2s}
.tipbar span{flex:1;font-size:14px;color:var(--soft);white-space:nowrap}
.tipbar button{min-height:44px;border-radius:11px;font:600 15px system-ui,sans-serif;cursor:pointer}
.tipbar .tipon{padding:0 16px;border:0;background:var(--teal);color:#fff}
.tipbar .tipend{padding:0 8px;border:0;background:transparent;color:var(--muted);font-size:14px}
.ui2[data-place=pager] .tipbar,.ui2[data-place=send] .tipbar,.ui2[data-place=circle] .tipbar,.ui2[data-place=devices] .tipbar{bottom:calc(88px + env(safe-area-inset-bottom))}
.tiptry main{padding-bottom:calc(180px + env(safe-area-inset-bottom))!important}
.tipsheet .tipgo,.tipsheet .tipnext{display:block;width:100%;min-height:48px;border-radius:12px;font:600 16px system-ui,sans-serif;cursor:pointer}
.tipsheet .tipgo{border:0;background:var(--teal);color:#fff}
.tipsheet .tipnext{margin-top:10px;border:1px solid var(--line);background:transparent;color:var(--soft)}
.tipmark{border-radius:12px;animation:tipmark 1s ease-in-out 3}
.pager.tipmark{border-radius:50%}
@keyframes tipfade{from{opacity:0}}
@keyframes tipup{from{transform:translateY(40px);opacity:0}}
@keyframes tipmark{50%{box-shadow:0 0 0 4px var(--amber)}}
@media (prefers-reduced-motion:reduce){.tipsheet,.tipsheet>div{animation:none}.tipmark{animation:none;outline:3px solid var(--amber)}}`;
  const calm = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const ease = (x) => { const v = Math.min(1, Math.max(0, x)); return v * v * (3 - 2 * v); };
  const disc = (ctx, x, y, r, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
  const box = (ctx, x, y, w, h, r, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); };

  // ---------- The animations: 240 x 240 units, t = seconds since the step opened ----------
  const DEMOS = {
    // Rings and wave take turns
    ringwave(ctx, t) {
      const k = t % 6;
      const wave = ease((k - 2.4) / 0.6) * (1 - ease((k - 5.4) / 0.6));
      const bars = [5, 7, 4, 9, 6];
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineWidth = 7;
      bars.forEach((n, i) => {
        ctx.strokeStyle = i === 3 ? '#ef9f27' : i < 2 ? '#1d9e75' : '#5fd3a8';
        ctx.globalAlpha = 1 - wave;
        for (let j = 0; j < n; j++) {
          const a = ((j + 0.3 * Math.sin(j * 7 + i * 3)) / n + i * 0.07) * Math.PI * 2 - Math.PI / 2;
          const r = 44 + i * 15;
          ctx.beginPath(); ctx.moveTo(120 + (r - 4) * Math.cos(a), 120 + (r - 4) * Math.sin(a)); ctx.lineTo(120 + (r + 4) * Math.cos(a), 120 + (r + 4) * Math.sin(a)); ctx.stroke();
        }
      });
      const out = (x) => { const i = Math.floor(x * 5) % 5; const q = (1 - Math.cos((x * 5 % 1) * Math.PI)) / 2; return (bars[i] * (1 - q) + bars[(i + 1) % 5] * q - 3) / 6; };
      const at = (x) => { const a = x * Math.PI * 2 - Math.PI / 2; const r = 56 + 40 * out(x) * wave + 1.5 * Math.sin(5 * a + t * 1.4); return [120 + r * Math.cos(a), 120 + r * Math.sin(a)]; };
      ctx.globalAlpha = wave;
      ctx.beginPath(); for (let q = 0; q < 120; q++) ctx[q ? 'lineTo' : 'moveTo'](...at(q / 120)); ctx.closePath();
      ctx.fillStyle = 'rgba(29,158,117,.25)'; ctx.fill(); ctx.strokeStyle = '#5fd3a8'; ctx.lineWidth = 5; ctx.stroke();
      disc(ctx, ...at(0.6), 9, '#ef9f27');
      ctx.restore();
    },
    // The rings stand for a while, then the clock of the quiet hours takes over
    evening(ctx, t) {
      const k = t % 6;
      const night = ease((k - 3.8) / 0.6) * (1 - ease((k - 5.6) / 0.4));
      ctx.save();
      ctx.globalAlpha = 1 - night;
      const g = ctx.globalAlpha;
      ctx.lineCap = 'round'; ctx.lineWidth = 7;
      [5, 7, 4, 9, 6].forEach((n, i) => {
        ctx.strokeStyle = i === 3 ? '#ef9f27' : i < 2 ? '#1d9e75' : '#5fd3a8';
        ctx.globalAlpha = g * ease((k - 0.2 - i * 0.3) / 0.7);
        for (let j = 0; j < n; j++) {
          const a = ((j + 0.3 * Math.sin(j * 7 + i * 3)) / n + i * 0.07) * Math.PI * 2 - Math.PI / 2;
          const r = 62 + i * 11;
          ctx.beginPath(); ctx.moveTo(120 + (r - 3) * Math.cos(a), 120 + (r - 3) * Math.sin(a)); ctx.lineTo(120 + (r + 3) * Math.cos(a), 120 + (r + 3) * Math.sin(a)); ctx.stroke();
        }
      });
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.globalAlpha = 1 - night; ctx.font = '600 40px "JetBrains Mono", ui-monospace, monospace'; ctx.fillText('31', 120, 122);
      ctx.globalAlpha = night * 0.6; ctx.font = '600 46px "JetBrains Mono", ui-monospace, monospace'; ctx.fillText('22:00', 120, 122);
      ctx.restore();
    },
    // Strokes stand up ring by ring, one ring is amber
    rings(ctx, t) {
      ctx.lineCap = 'round';
      [5, 7, 4, 9, 6].forEach((n, i) => {
        const p = ease((t % 5 - 0.3 - i * 0.45) / 0.8);
        const r = 44 + i * 15;
        ctx.strokeStyle = i === 3 ? '#ef9f27' : i < 2 ? '#1d9e75' : '#5fd3a8';
        ctx.globalAlpha = 0.3 * p; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(120, 120, r, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = p; ctx.lineWidth = 7;
        for (let k = 0; k < n; k++) {
          const a = ((k + 0.3 * Math.sin(k * 7 + i * 3)) / n + i * 0.07) * Math.PI * 2 * (0.6 + 0.4 * p) - Math.PI / 2;
          ctx.beginPath(); ctx.moveTo(120 + (r - 4) * Math.cos(a), 120 + (r - 4) * Math.sin(a)); ctx.lineTo(120 + (r + 4) * Math.cos(a), 120 + (r + 4) * Math.sin(a)); ctx.stroke();
        }
      });
      ctx.globalAlpha = 1; ctx.lineCap = 'butt';
    },
    // The ring closes in amber, letters turn to noise
    secret(ctx, t) {
      const p = ease((t % 4 - 0.8) / 1.2);
      ctx.strokeStyle = '#2c2c2a'; ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(120, 112, 78, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#ef9f27'; ctx.beginPath(); ctx.arc(120, 112, 78, Math.PI / 2, Math.PI / 2 + Math.PI * 2 * p); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '600 28px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillText([...hello()].map((ch, i) => (p * 6 > i + 0.5 ? 'X7QK4ZT'[i % 7] : ch)).join(''), 120, 108);
      disc(ctx, 120, 190, 29, '#0b0b0b'); disc(ctx, 120, 190, 24, p > 0.95 ? '#ef9f27' : '#1f1f1d');
      const ink = p > 0.95 ? '#0b0b0b' : '#ef9f27';
      ctx.strokeStyle = ink; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.arc(120, 184, 6.5, Math.PI, p > 0.95 ? 0 : -0.7); ctx.stroke();
      box(ctx, 109, 185, 22, 16, 4, ink);
    },
    // A cable finds its socket, its letters become readable
    cables(ctx, t) {
      const p = ease((t % 4 - 0.6) / 1);
      const xs = [62, 101, 140, 179];
      for (const x of xs) box(ctx, x - 14, 40, 28, 34, 7, '#2c2c2a');
      ctx.lineCap = 'round'; ctx.lineWidth = 9;
      for (const [from, to, color, q] of [[62, 140, '#ff699c', 1], [140, 62, '#ef9f27', p]]) {
        const x = from + (to - from) * q; const y = 128 - 68 * q;
        ctx.strokeStyle = color; ctx.beginPath(); ctx.moveTo(from, 172); ctx.bezierCurveTo(from, 128, x, y + 40, x, y); ctx.stroke();
      }
      ctx.lineCap = 'butt'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '600 24px "JetBrains Mono", ui-monospace, monospace';
      [...hello()].forEach((ch, i, all) => {
        const mine = i % 2 === 0; const open = mine ? p > 0.95 : true;
        ctx.fillStyle = open ? (mine ? '#ef9f27' : '#ff699c') : '#8f8c82';
        ctx.fillText(open ? ch : 'X7QK4ZT'[i % 7], 120 + (i - (all.length - 1) / 2) * 16, 200);
      });
    },
    // A photo is moved until its motif sits in the middle
    picture(ctx, t) {
      const x = -70 * (1 - ease((t % 4 - 0.6) / 1.4));
      ctx.fillStyle = '#26425c'; ctx.fillRect(0, 0, 240, 240);
      disc(ctx, 120 + x, 96, 34, '#ef9f27');
      ctx.fillStyle = '#17614a'; ctx.beginPath(); ctx.moveTo(-80 + x, 240); ctx.lineTo(50 + x, 112); ctx.lineTo(170 + x, 240); ctx.fill();
      ctx.fillStyle = '#1d9e75'; ctx.beginPath(); ctx.moveTo(60 + x, 240); ctx.lineTo(190 + x, 128); ctx.lineTo(330 + x, 240); ctx.fill();
    },
    // "@" in the middle, the message goes out to the other circles
    circles(ctx, t) {
      const p = ease((t % 3 - 0.5) / 1.1);
      const others = [[120, 46, '#ef9f27'], [56, 164, '#5aa9e6'], [184, 164, '#1d9e75']];
      for (const [x, y, color] of others) {
        ctx.lineWidth = 5; ctx.strokeStyle = color; ctx.beginPath(); ctx.arc(x, y, 25, 0, Math.PI * 2); ctx.stroke();
        if (p > 0) disc(ctx, 120 + (x - 120) * p, 125 + (y - 125) * p, 9, color);
      }
      disc(ctx, 120, 125, 26, '#0b0b0b');
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 40px "JetBrains Mono", ui-monospace, monospace'; ctx.fillText('@', 120, 125);
    },
    // The same message on the pager and on the phone
    pager(ctx, t) {
      const lit = ease((t % 4 - 0.5) / 0.6);
      const lines = (x, y, w) => { ctx.globalAlpha = lit; box(ctx, x - w / 2, y - 9, w, 6, 3, '#fff'); box(ctx, x - w / 3, y + 4, w / 1.5, 6, 3, '#fff'); ctx.globalAlpha = 1; };
      ctx.lineWidth = 5; ctx.strokeStyle = '#1d9e75'; ctx.beginPath(); ctx.arc(76, 120, 38, 0, Math.PI * 2); ctx.stroke();
      lines(76, 120, 42);
      box(ctx, 136, 66, 62, 108, 11, '#9a978e'); box(ctx, 140, 71, 54, 98, 7, '#0b0b0b');
      ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(167, 120, 22, 0, Math.PI * 2); ctx.stroke();
      lines(167, 120, 26);
    },
    // The standby fades in: ring and clock
    night(ctx, t) {
      ctx.globalAlpha = ease((t % 5 - 0.6) / 0.8);
      ctx.strokeStyle = '#1d9e75'; ctx.lineWidth = 7; ctx.beginPath(); ctx.arc(120, 120, 84, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < 6; i++) { const a = (i * 60 - 120) * Math.PI / 180; disc(ctx, 120 + 84 * Math.cos(a), 120 + 84 * Math.sin(a), i ? 13 : 18, i ? '#1d9e75' : '#ef9f27'); }
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 38px "JetBrains Mono", ui-monospace, monospace'; ctx.fillText('22:15', 120, 121);
      ctx.globalAlpha = 1;
    },
    // A message moves on its orbit, place by place, and goes into the display
    orbit(ctx, t) {
      const p = t % 6, place = Math.max(0, 3 - Math.floor(p / 1.4));
      const at = 3 - Math.min(3, Math.floor(p / 1.4) + ease((p % 1.4 - 0.9) / 0.5));
      const spot = (n) => { const a = (-90 - n * 42) * Math.PI / 180; return [120 + 84 * Math.cos(a), 120 + 84 * Math.sin(a)]; };
      ctx.lineWidth = 3; ctx.strokeStyle = '#17473a'; ctx.beginPath(); ctx.arc(120, 120, 84, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#1d9e75'; ctx.beginPath(); ctx.arc(120, 120, 84, (-90 - at * 42) * Math.PI / 180, -Math.PI / 2); ctx.stroke();
      ctx.strokeStyle = '#9a978e'; ctx.beginPath(); ctx.arc(120, 120, 56, 0, Math.PI * 2); ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
      if (!place) { ctx.font = helloFont(); ctx.fillText(hello(), 120, 121); }
      for (const n of [1, 2]) if (at - n > 0.3) { const [x, y] = spot(at - n); disc(ctx, x, y, 8, '#1d9e75'); disc(ctx, x, y, 5, '#000'); }
      if (place) { const [x, y] = spot(at); disc(ctx, x, y, 15, '#1d9e75'); ctx.fillStyle = '#000'; ctx.font = '700 17px system-ui, sans-serif'; ctx.fillText(String(place), x, y + 1); }
    },
    // One message, three ways: into the queue, right now with the amber ring, later
    ways(ctx, t) {
      const at = Math.floor((t % 6) / 2);
      const color = ['#1d9e75', '#ef9f27', '#5aa9e6'][at];
      disc(ctx, 120, 98, 56, at === 1 ? color : '#33433e'); disc(ctx, 120, 98, at === 1 ? 51 : 53, '#000');
      ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = 6; ctx.strokeStyle = color; ctx.beginPath();
      if (at === 0) for (const y of [80, 98, 116]) { ctx.moveTo(100, y); ctx.lineTo(140, y); }
      if (at === 1) { ctx.moveTo(126, 72); ctx.lineTo(108, 102); ctx.lineTo(132, 98); ctx.lineTo(114, 126); }
      if (at === 2) { ctx.arc(120, 98, 25, 0, Math.PI * 2); ctx.moveTo(120, 83); ctx.lineTo(120, 98); ctx.lineTo(131, 105); }
      ctx.stroke(); ctx.lineCap = 'butt';
      for (let i = 0; i < 3; i++) box(ctx, 57 + i * 44, 172, 38, 20, 10, i === at ? color : '#2c2c2a');
    },
    // A list of devices, a new one joins it
    devices(ctx, t) {
      const p = ease((t % 4 - 1) / 0.5);
      for (let i = 0; i < 3; i++) {
        ctx.globalAlpha = i === 2 ? p : 1;
        const y = 56 + i * 46 + (i === 2 ? 14 * (1 - p) : 0);
        box(ctx, 52, y, 136, 38, 12, '#2c2c2a');
        ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(73, y + 19, 9, 0, Math.PI * 2); ctx.stroke();
        disc(ctx, 82, y + 28, 5, i === 1 ? '#77746c' : '#1d9e75');
        box(ctx, 98, y + 15, [66, 48, 58][i], 8, 4, i === 2 ? '#5fd3a8' : '#c8c5bc');
      }
      ctx.globalAlpha = 1;
    },
    // Someone outside looks in, the ring closes and a lock appears
    lock(ctx, t) {
      const p = ease((t % 4 - 1) / 0.7);
      for (const [x, y] of [[98, 100], [142, 104], [120, 146]]) disc(ctx, x, y, 9, '#5fd3a8');
      ctx.lineWidth = 6; ctx.strokeStyle = '#1d9e75'; ctx.beginPath(); ctx.arc(120, 120, 62, 0.25 * (1 - p), Math.PI * 2 - 0.55 * (1 - p)); ctx.stroke();
      ctx.globalAlpha = 1 - 0.75 * p; disc(ctx, 212 + 8 * p, 105, 12, '#ef9f27'); ctx.globalAlpha = p;
      ctx.lineWidth = 5; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(182, 111, 9, Math.PI, 0); ctx.stroke();
      box(ctx, 167, 111, 30, 24, 6, '#fff');
      ctx.globalAlpha = 1;
    },
    // Two circles, a device of the first one joins the second and is in both
    join(ctx, t) {
      const p = ease((t % 4 - 0.8) / 0.9);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#5aa9e6'; ctx.beginPath(); ctx.arc(88, 120, 52, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#1d9e75'; ctx.beginPath(); ctx.arc(152, 120, 52, 0, Math.PI * 2); ctx.stroke();
      disc(ctx, 66, 98, 8, '#5aa9e6'); disc(ctx, 176, 102, 8, '#1d9e75'); disc(ctx, 172, 142, 8, '#1d9e75');
      disc(ctx, 64 + 56 * p, 140 - 20 * p, 11, '#ef9f27');
    },
    // The gear turns, the list opens below it
    gear(ctx, t) {
      const p = t % 5;
      const turn = ease((p - 0.5) / 0.9) * Math.PI / 2;
      ctx.lineWidth = 8; ctx.strokeStyle = '#ef9f27'; ctx.beginPath(); ctx.arc(120, 62, 15, 0, Math.PI * 2); ctx.stroke();
      ctx.lineCap = 'round'; ctx.lineWidth = 7; ctx.beginPath();
      for (let i = 0; i < 8; i++) { const a = turn + i * Math.PI / 4; ctx.moveTo(120 + 19 * Math.cos(a), 62 + 19 * Math.sin(a)); ctx.lineTo(120 + 25 * Math.cos(a), 62 + 25 * Math.sin(a)); }
      ctx.stroke(); ctx.lineCap = 'butt';
      for (let i = 0; i < 3; i++) {
        ctx.globalAlpha = ease((p - 1 - i * 0.25) / 0.4);
        box(ctx, 62, 104 + i * 32, 116, 25, 8, '#2c2c2a'); box(ctx, 74, 113 + i * 32, [62, 48, 72][i], 7, 3, '#c8c5bc');
      }
      ctx.globalAlpha = 1;
    },
    // Letters typed in the field below appear on the display above
    write(ctx, t) {
      const text = hello().slice(0, Math.max(0, Math.floor((t % 5 - 0.5) / 2.1 * hello().length)));
      disc(ctx, 120, 90, 58, '#33433e'); disc(ctx, 120, 90, 55, '#000');
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
      ctx.font = helloFont(); ctx.fillText(text, 120, 91);
      box(ctx, 52, 166, 100, 32, 16, '#2c2c2a'); disc(ctx, 174, 182, 16, text === hello() ? '#1d9e75' : '#2c2c2a');
      ctx.textAlign = 'left'; ctx.fillStyle = '#fff'; ctx.font = '16px system-ui, sans-serif'; ctx.fillText(text, 66, 183);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(168, 175); ctx.lineTo(183, 182); ctx.lineTo(168, 189); ctx.fill();
    },
    // The same word in three languages, one after the other
    words(ctx, t) {
      const p = t % 6, at = Math.floor(p / 2);
      box(ctx, 38, 66, 164, 84, 24, '#1d9e75');
      ctx.fillStyle = '#1d9e75'; ctx.beginPath(); ctx.moveTo(78, 146); ctx.lineTo(78, 178); ctx.lineTo(112, 146); ctx.fill();
      ctx.globalAlpha = Math.min(ease((p % 2) / 0.35), ease((2 - p % 2) / 0.25));
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 28px "JetBrains Mono", ui-monospace, monospace'; ctx.fillText(['Hallo!', 'Hello!', 'Merhaba!'][at], 120, 109);
      ctx.globalAlpha = 1;
      for (let i = 0; i < 3; i++) disc(ctx, 132 + i * 22, 180, 6, i === at ? '#ef9f27' : '#33433e');
    },
    // A question, then the answer
    help(ctx, t) {
      const p = ease((t % 5 - 1.2) / 0.5);
      box(ctx, 44, 62, 112, 48, 16, '#2c2c2a');
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '600 30px "JetBrains Mono", ui-monospace, monospace'; ctx.fillText('?', 100, 87);
      ctx.globalAlpha = p;
      box(ctx, 78, 128 + 14 * (1 - p), 118, 50, 16, '#1d9e75');
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 6; ctx.lineCap = ctx.lineJoin = 'round';
      const y = 14 * (1 - p); ctx.beginPath(); ctx.moveTo(124, 153 + y); ctx.lineTo(133, 162 + y); ctx.lineTo(151, 144 + y); ctx.stroke();
      ctx.lineCap = 'butt'; ctx.globalAlpha = 1;
    },
    // A bulb that lights up in violet
    idea(ctx, t) {
      const p = ease((t % 4 - 0.8) / 0.5);
      ctx.lineCap = ctx.lineJoin = 'round'; ctx.lineWidth = 7;
      ctx.globalAlpha = p; ctx.strokeStyle = '#c7b0f7'; ctx.beginPath();
      for (let i = 0; i < 5; i++) { const a = (i * 45 - 180) * Math.PI / 180; ctx.moveTo(120 + 62 * Math.cos(a), 104 + 62 * Math.sin(a)); ctx.lineTo(120 + 78 * Math.cos(a), 104 + 78 * Math.sin(a)); }
      ctx.stroke();
      const bulb = () => { ctx.beginPath(); ctx.arc(120, 104, 42, 125 * Math.PI / 180, 55 * Math.PI / 180); ctx.lineTo(138, 156); ctx.lineTo(102, 156); ctx.closePath(); };
      bulb(); ctx.fillStyle = '#8f6fd6'; ctx.fill();
      ctx.globalAlpha = 1; ctx.strokeStyle = '#fff'; bulb(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(105, 172); ctx.lineTo(135, 172); ctx.moveTo(111, 187); ctx.lineTo(129, 187); ctx.stroke();
      ctx.lineCap = 'butt';
    },
    // The bar at the bottom: pager, send, and the gear
    bar(ctx, t) {
      const p = t % 6;
      const at = p < 2 ? 0 : p < 4 ? 1 : 2;
      box(ctx, 62, 30, 116, 180, 16, '#9a978e'); box(ctx, 68, 37, 104, 166, 11, '#0b0b0b');
      box(ctx, 68, 166, 104, 37, 8, '#1a1a19');
      const spot = [[94, 183], [146, 183], [154, 54]][at];
      box(ctx, spot[0] - 17, spot[1] - 11, 34, 22, 11, '#0f3b2e');
      ctx.lineWidth = 3;
      ctx.strokeStyle = at === 0 ? '#5fd3a8' : '#9a978e'; ctx.beginPath(); ctx.arc(94, 183, 7, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = at === 1 ? '#5fd3a8' : '#9a978e'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(139, 183); ctx.lineTo(153, 176); ctx.lineTo(148, 190); ctx.closePath(); ctx.stroke();
      ctx.strokeStyle = at === 2 ? '#5fd3a8' : '#9a978e'; ctx.setLineDash([4, 2.3]); ctx.beginPath(); ctx.arc(154, 54, 6, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      if (at === 0) { ctx.strokeStyle = '#1d9e75'; ctx.beginPath(); ctx.arc(120, 108, 30, 0, Math.PI * 2); ctx.stroke(); }
      if (at === 1) { box(ctx, 80, 82, 80, 40, 7, '#2c2c2a'); box(ctx, 80, 130, 80, 16, 7, '#1d9e75'); }
      if (at === 2) for (let i = 0; i < 4; i++) box(ctx, 80, 74 + i * 22, 80, 15, 5, '#2c2c2a');
    },
    // A notification slides into the phone
    push(ctx, t) {
      const p = ease((t % 4 - 0.5) / 0.5);
      box(ctx, 70, 34, 100, 172, 16, '#9a978e'); box(ctx, 76, 41, 88, 158, 11, '#171716');
      ctx.save(); ctx.beginPath(); ctx.roundRect(76, 41, 88, 158, 11); ctx.clip();
      const y = 6 + 48 * p;
      box(ctx, 81, y, 78, 34, 8, '#0f3b2e'); disc(ctx, 95, y + 17, 7, '#ef9f27');
      box(ctx, 108, y + 9, 42, 5, 2, '#fff'); box(ctx, 108, y + 20, 30, 5, 2, '#9a978e');
      ctx.restore();
    },
  };

  let styled = false;
  function style() {
    if (styled) return;
    styled = true;
    document.head.append(el('style', null, CSS));
  }

  // Draws a demo until stop() is called; without motion one picture of its end
  function play(canvas, name) {
    const ctx = canvas.getContext('2d');
    const s = canvas.width / 240;
    const start = performance.now();
    let frame = 0;
    const draw = (t) => {
      ctx.setTransform(s, 0, 0, s, 0, 0);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 240, 240);
      (DEMOS[name] || (() => {}))(ctx, t);
    };
    if (calm()) { draw(2.4); return () => {}; }
    const loop = (now) => { draw(Math.max(0, now - start) / 1000); frame = requestAnimationFrame(loop); };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }

  // Marks where to go on after "Ausprobieren"
  // target: an element, or several that belong to the tip (the first one is scrolled to)
  const unmark = () => { for (const t of document.querySelectorAll('.tipmark')) t.classList.remove('tipmark'); };
  function mark(target) {
    unmark();
    const all = (Array.isArray(target) ? target : [target]).filter(Boolean);
    if (!all.length) return;
    style();
    all[0].scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' });
    for (const t of all) {
      t.classList.add('tipmark');
      setTimeout(() => t.classList.remove('tipmark'), 3200);
    }
  }

  let current = null;   // the open sheet, or the bar while someone tries a tip
  // tips: entries of web/shared/tips.js. onSeen([ids]): these need not come again.
  // onTry(tip): "Ausprobieren"; does the page's action and returns the element to mark (without it,
  // a preview: the button only goes on). onBack(): the page goes back to where the tips began.
  // into: where the sheet goes; an open <dialog> would cover it anywhere else (Patch 107).
  function open(tips, { onSeen = () => {}, onTry = null, onBack = () => {}, into = document.body } = {}) {
    if (current || !tips.length) return false;
    style();
    const before = document.activeElement;
    const sheet = el('div', 'tipsheet');
    const card = el('div');
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-labelledby', 'tipTitle'); card.tabIndex = -1;
    const top = el('div', 'tiptop');
    const skip = el('button', 'tipskip', T('Überspringen'));
    const about = el('span');
    top.append(about, skip);
    const canvas = el('canvas'); canvas.width = canvas.height = 480; canvas.setAttribute('aria-hidden', 'true');
    const title = el('h2'); title.id = 'tipTitle';
    const text = el('p');
    const dots = el('div', 'tipdots'); dots.setAttribute('aria-hidden', 'true');
    const go = el('button', 'tipgo', T('Ausprobieren'));
    const next = el('button', 'tipnext');
    card.append(top, canvas, title, text, dots, go, next);
    sheet.append(card);
    let i = 0;
    const done = new Set();
    let stop = () => {};
    const step = () => {
      stop();
      const tip = tips[i];
      about.textContent = T(root.Tips.groupOf(tip).top);
      title.textContent = T(tip.title);
      text.textContent = T(tip.text);
      dots.replaceChildren(...(tips.length > 1 ? tips.map((_, n) => el('i', n === i ? 'on' : done.has(n) ? 'done' : '')) : []));
      next.textContent = i === tips.length - 1 ? T('Fertig') : T('Weiter');
      stop = play(canvas, tip.demo);
      card.focus();
    };
    const hide = () => {
      stop();
      sheet.remove();
      document.removeEventListener('keydown', keys);
    };
    const show = () => {
      document.addEventListener('keydown', keys);
      into.append(sheet);
      current = sheet;
      step();
    };
    const close = () => {
      hide();
      current = null;
      if (before && before.focus && before !== document.body) before.focus({ preventScroll: true });
    };
    const skipAll = () => { onSeen(tips.map((t) => t.id)); close(); };
    const keys = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); skipAll(); }
      if (ev.key !== 'Tab') return;
      // The focus stays in the sheet
      const list = [skip, go, next];
      const at = list.indexOf(document.activeElement);
      ev.preventDefault();
      list[(at + (ev.shiftKey ? (at < 0 ? 0 : -1) : 1) + list.length) % list.length].focus();
    };
    skip.addEventListener('click', skipAll);
    const last = () => i === tips.length - 1;
    const goOn = () => {
      onSeen([tips[i].id]);
      done.add(i);
      if (last()) close(); else { i += 1; step(); }
    };
    next.addEventListener('click', goOn);
    go.addEventListener('click', () => {
      if (!onTry) return goOn();
      const tip = tips[i];
      onSeen([tip.id]);
      done.add(i);
      hide();
      tryBar();
      mark(onTry(tip));
    });
    // On screen while someone tries the tip, whatever they open meanwhile
    function tryBar() {
      const bar = el('div', 'tipbar');
      bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', T('Tipps'));
      const on = el('button', 'tipon', last() ? T('Fertig') : T('Nächster Tipp'));
      const leave = (then) => {
        unmark();   // whoever is quick doesn't take the marks along
        bar.remove();
        document.documentElement.classList.remove('tiptry');
        current = null;
        onBack();
        then();
      };
      on.addEventListener('click', () => leave(() => { if (!last()) { i += 1; show(); } }));
      bar.append(el('span', null, T('{0} von {1}', i + 1, tips.length)));
      if (!last()) {
        const end = el('button', 'tipend', T('Überspringen'));
        end.addEventListener('click', () => leave(() => onSeen(tips.map((t) => t.id))));
        bar.append(end);
      }
      bar.append(on);
      document.documentElement.classList.add('tiptry');
      document.body.append(bar);
      current = bar;
    }
    show();
    return true;
  }

  // The tips of one page. actions: { <tip id>: () => element to mark }; context(): what tips.js asks
  // in "when"; save(ids): stores them with the device (POST /api/settings { tipsSeen }), answers
  // true if that worked. Until then this browser remembers them, so a tip doesn't come twice.
  // here(): where the page is now; back(place): goes there again.
  function create({ actions, context, save, storageKey, here, back }) {
    const all = root.Tips;
    let local = [];
    try { local = JSON.parse(localStorage.getItem(storageKey)) || []; } catch {}
    if (!Array.isArray(local)) local = [];
    const keep = () => { try { localStorage.setItem(storageKey, JSON.stringify(local)); } catch {} };
    const send = async (ids) => {
      const ok = await Promise.resolve(save(ids)).catch(() => false);
      if (ok) { local = local.filter((id) => !ids.includes(id)); keep(); }
    };
    const seen = (ids) => { local = [...new Set([...local, ...ids])]; keep(); send(ids); };
    const options = () => { const place = here(); return { onSeen: seen, onTry: (tip) => (actions[tip.id] ? actions[tip.id]() : null), onBack: () => back(place) }; };
    return {
      // status.tips = { open: [ids], all: [ids] } from POST /api/status
      async offer(tips) {
        if (!tips) return false;
        const missed = local.filter((id) => (tips.open || []).includes(id));
        const ctx = await context();
        const list = all.usable(tips.open, ctx).filter((t) => !missed.includes(t.id)).slice(0, all.MAX_STEPS);
        if (missed.length) send(missed);   // could not be saved last time
        return open(list, options());
      },
      // Settings, "Tipps ansehen": every released tip that works here
      async replay(tips) { return open(all.usable(tips && tips.all, await context()), options()); },
      async any(tips) { return all.usable(tips && tips.all, await context()).length > 0; },
    };
  }

  root.TipSheet = { create, open, get isOpen() { return !!current; } };
})(typeof self !== 'undefined' ? self : this);
