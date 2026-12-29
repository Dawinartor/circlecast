// "Jahresringe" (growth rings, Patch 130): how many messages appeared in the circle, as rings.
// The button above the round display in the tab "Pager" opens the view: week, month, year, all.
// The places of the strokes come from the server (GET /api/device/rings, lib/rings.js), so the
// phone and the pager show the same pattern. Two styles: "rings", and "wave" (one closed line).
// read(), geometry() and wave() are pure and tested in the backend; the firmware has the same numbers.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.RingsView = factory(root);
})(typeof self !== 'undefined' ? self : globalThis, function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const locale = () => (I && I.locale) || 'de-DE';
  const TAU = Math.PI * 2;
  const AMBER = '#EF9F27';
  const SPANS = ['week', 'month', 'year', 'total'];

  // ---------- The picture, in 240 units like the pager's display ----------
  // The packed places of one ring as turns, 0 to 1
  function read(at) {
    const raw = atob(at || '');
    const out = [];
    for (let i = 0; i + 1 < raw.length; i += 2) out.push((raw.charCodeAt(i) + raw.charCodeAt(i + 1) * 256) / 65536);
    return out;
  }
  // Ring i of n: { r: radius, h: half a stroke, w: its width when there is room }
  function geometry(span, n, i) {
    if (span === 'week') return { r: 60 + i * 9, h: 3.8, w: 6 };
    if (span === 'year') return { r: 60 + i * 4.8, h: 1.6, w: 1.3 };
    const step = 58 / n;
    return { r: 56 + step * (i + 0.5), h: Math.min(14, step * 0.34), w: span === 'month' ? 3 : 1.7 };
  }
  const widthFor = (g, strokes) => Math.min(g.w, (TAU * g.r) / (strokes * 1.6 || 1));
  const shade = (k) => 'rgb(' + [[0x1d, 0x9b], [0x9e, 0xec], [0x75, 0xcb]].map(([a, b]) => Math.round(a + (b - a) * k)).join(',') + ')';
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const ease = (v) => 1 - Math.pow(1 - clamp(v), 3);
  // How far the wave swings out at this turn, 0 to 1
  function wave(bars, turn) {
    const max = Math.max(...bars);
    const low = Math.min(...bars) * 0.7;
    if (!(max > low)) return 0;
    const x = turn * bars.length;
    const i = Math.floor(x) % bars.length;
    const k = (1 - Math.cos((x % 1) * Math.PI)) / 2;
    return (bars[i] * (1 - k) + bars[(i + 1) % bars.length] * k - low) / (max - low);
  }

  const point = (r, turn) => [120 + r * Math.cos((turn - 0.25) * TAU), 120 + r * Math.sin((turn - 0.25) * TAU)];
  function drawRings(ctx, data, t, pick) {
    const n = data.rings.length;
    data.rings.forEach((ring, i) => {
      const g = geometry(data.span, n, i);
      const places = ring.places || (ring.places = read(ring.at));
      const grown = ease(t - (i * 3) / n);
      const dim = pick >= 0 && pick !== i ? 0.25 : 1;
      const scale = 0.82 + 0.18 * grown;
      ctx.save();
      ctx.translate(120, 120); ctx.scale(scale, scale); ctx.translate(-120, -120);
      ctx.strokeStyle = i === data.best ? AMBER : shade(n > 1 ? i / (n - 1) : 0.5);
      ctx.globalAlpha = 0.28 * grown * dim;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(120, 120, g.r, 0, TAU); ctx.stroke();
      ctx.globalAlpha = grown * dim;
      ctx.lineWidth = widthFor(g, places.length);
      ctx.beginPath();
      for (const p of places) { ctx.moveTo(...point(g.r - g.h, p)); ctx.lineTo(...point(g.r + g.h, p)); }
      ctx.stroke();
      ctx.restore();
    });
  }
  function drawWave(ctx, data, t, pick) {
    const bars = data.wave.map((b) => b.n);
    const g = ease(t / 3.2);
    const wobble = (turn, by) => by * Math.sin(5 * (turn - 0.25) * TAU + t * 1.4);
    const line = (amp, by) => {
      ctx.beginPath();
      for (let k = 0; k < 180; k++) ctx[k ? 'lineTo' : 'moveTo'](...point(66 + amp * wave(bars, k / 180) * g + wobble(k / 180, by), k / 180));
      ctx.closePath();
    };
    for (const [amp, by, fill, alpha, stroke, width] of [[42, 1.2, '29,158,117', 0.22, '#5FD3A8', 3], [28, 1.6, '29,158,117', 0.22, '#1D9E75', 2], [14, 2, '0,0,0', 1, '#1D9E75', 1.5]]) {
      line(amp, by);
      ctx.fillStyle = 'rgba(' + fill + ',' + alpha + ')'; ctx.fill();
      ctx.globalAlpha = pick >= 0 ? 0.5 : 1;
      ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const dot = (i, color) => {
      const turn = i / bars.length;
      ctx.globalAlpha = g; ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(...point(66 + 42 * wave(bars, turn) * g + wobble(turn, 1.2), turn), 5.5, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    };
    const peak = bars.indexOf(Math.max(...bars));
    dot(peak, AMBER);
    if (pick >= 0) {
      const mine = data.wave.map((b, i) => (b.ring === pick ? i : -1)).filter((i) => i >= 0);
      const top = mine.reduce((a, i) => (bars[i] > bars[a] ? i : a), mine[0]);
      if (top !== peak) dot(top, '#ffffff');
    }
  }
  // t: seconds since it began to grow. words: [big, small] in the middle
  function draw(canvas, data, { style = 'rings', t = 5, pick = -1, words = ['', ''] } = {}) {
    const ctx = canvas.getContext('2d');
    ctx.setTransform(canvas.width / 240, 0, 0, canvas.width / 240, 0, 0);
    ctx.clearRect(0, 0, 240, 240);
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#3a3a37'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(120, 120, 119.4, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (data) {
      if (style === 'wave' && data.total) drawWave(ctx, data, t, pick); else drawRings(ctx, data, t, pick);
    }
    const [big, small] = words;
    ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
    ctx.font = '600 ' + (big.length > 5 ? 22 : big.length > 4 ? 27 : big.length > 3 ? 32 : 38) + 'px "JetBrains Mono",ui-monospace,monospace';
    ctx.fillText(big, 120, small ? 124 : 130);
    ctx.fillStyle = '#c8c5bc';
    ctx.font = '600 12px "JetBrains Mono",ui-monospace,monospace';
    ctx.fillText(small, 120, 145);
  }

  // ---------- Words ----------
  const date = (day) => new Date(day + 'T12:00:00Z');
  const say = (day, options) => new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', ...options }).format(date(day));
  const count = (n) => n.toLocaleString(locale());
  // What a ring is called: short under the slider and in the middle, long in the card
  function ringName(data, i, long = false) {
    const { key } = data.rings[i];
    if (data.span === 'week') return say(key, { weekday: long ? 'long' : 'short' });
    if (data.span === 'month') return T('KW {0}', key);
    if (data.span === 'year') return say(key + '-01', { month: long ? 'long' : 'short' });
    return key;
  }
  function periodName(data) {
    if (data.span === 'week') return new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', day: 'numeric', month: 'long' }).formatRange(date(data.from), date(data.to));
    if (data.span === 'month') return say(data.from, { month: 'long', year: 'numeric' });
    if (data.span === 'year') return data.from.slice(0, 4);
    return data.since ? T('Seit {0}', say(data.since, { day: 'numeric', month: 'long', year: 'numeric' })) : T('Seit Beginn');
  }
  const tabName = (span) => ({ week: T('Woche'), month: T('Monat'), year: T('Jahr'), total: T('Gesamt') })[span];
  const bestName = (span) => ({ week: T('Stärkster Tag'), month: T('Stärkste Woche'), year: T('Stärkster Monat'), total: T('Stärkstes Jahr') })[span];
  function explain(data, style) {
    if (!data.total) return T('Noch keine Nachrichten. Die erste zeichnet den ersten Strich.');
    if (style === 'wave') return T('Wo die Welle ausschlägt, war viel los. Der Punkt in Amber ist die Spitze.');
    const text = {
      week: T('Jeder Ring ist ein Tag, innen Montag. Jeder Strich ist eine Nachricht, oben ist {0} Uhr.', data.top),
      month: T('Jeder Ring ist eine Woche, innen die erste. Jeder Strich ist eine Nachricht, oben ist Montag.'),
      year: T('Jeder Ring ist ein Monat, innen Januar. Jeder Strich ist eine Nachricht, oben ist der Erste.'),
      total: T('Jeder Ring ist ein Jahr, innen das erste. Jeder Strich ist eine Nachricht, oben ist der 1. Januar.'),
    };
    const many = {
      week: T('Jeder Ring ist ein Tag, innen Montag. Oben ist {0} Uhr.', data.top),
      month: T('Jeder Ring ist eine Woche, innen die erste. Oben ist Montag.'),
      year: T('Jeder Ring ist ein Monat, innen Januar. Oben ist der Erste.'),
      total: T('Jeder Ring ist ein Jahr, innen das erste. Oben ist der 1. Januar.'),
    };
    return data.per > 1 ? many[data.span] + ' ' + T('Ein Strich steht hier für {0} Nachrichten.', data.per) : text[data.span];
  }

  const CSS = `
.rng-open{display:flex;align-items:center;gap:9px;width:auto;min-height:44px;margin:0 auto 14px;padding:0 14px 0 12px;border:1px solid var(--teal);border-radius:99px;background:var(--teal-bg);color:var(--fg);font:600 15px system-ui,sans-serif;cursor:pointer}
.rng-open[hidden]{display:none}
.rng-open svg{width:22px;height:22px}
.rng-open svg+svg,.rng-open span+svg{width:16px;height:16px}
.rng-tabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;padding:3px;border-radius:14px;background:var(--card)}
.rng-tabs button{min-width:0;min-height:44px;margin:0;padding:0;border:0;border-radius:11px;background:transparent;color:var(--soft);font:600 15px system-ui,sans-serif;cursor:pointer}
.rng-tabs button[aria-pressed=true]{background:var(--teal);color:#06110d}
.rng-when{display:block;min-height:22px;margin:12px 0 10px;text-align:center;font-size:16px}
.rng-from{display:block;margin:-6px 0 10px;text-align:center;font-size:14px;color:var(--muted)}
.rng-from:empty{display:none}
.rng canvas{display:block;width:min(100%,336px);aspect-ratio:1;margin:0 auto}
.rng-how{min-height:40px;margin:10px 0 4px;text-align:center;font-size:14px;line-height:1.4;color:var(--soft);text-wrap:balance}
.rng-slide{position:relative;height:44px;margin:0 8px}
.rng-slide i{position:absolute;border-radius:50%;transform:translateX(-50%)}
.rng-slide .rail{left:10px;right:10px;top:21px;height:2px;border-radius:1px;background:var(--line);transform:none}
.rng-slide .knob{top:11px;width:22px;height:22px;background:var(--fg);box-shadow:0 0 0 5px var(--bg)}
.rng-slide input{position:absolute;inset:0;width:100%;height:44px;margin:0;padding:0;opacity:0;cursor:grab;touch-action:pan-y}
.rng-slide input:focus-visible+.knob{outline:2px solid var(--teal-fg);outline-offset:3px}
.rng-ends{display:flex;justify-content:space-between;margin:0 8px;font-size:14px;color:var(--muted)}
.rng-card{margin-top:14px;border:1px solid var(--line);border-radius:14px;background:var(--card);overflow:hidden}
.rng-card>*{width:100%;min-height:50px;display:flex;align-items:center;gap:10px;padding:0 14px;border:0;border-radius:0;background:transparent;color:var(--fg);font:15px system-ui,sans-serif;text-align:left}
.rng-card>[hidden]{display:none}
.rng-card>button{cursor:pointer}
.rng-card>button svg{width:18px;height:18px;color:var(--muted)}
.rng-card small{font-size:14px;color:var(--muted)}
.rng-card>:not([hidden])+*{border-top:1px solid var(--line)}
.rng-card i{flex:none;width:11px;height:11px;border-radius:50%;background:var(--amber)}
.rng-card span{flex:1}
.rng-card b{font-weight:600;color:var(--amber)}
.rng-slide[hidden],.rng-ends[hidden],.rng-card[hidden]{display:none}`;
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="2.500" stroke="#5fd3a8"/><circle cx="12" cy="12" r="6.200" stroke="#ef9f27"/><circle cx="12" cy="12" r="10" stroke="#5fd3a8"/></svg>';
  const NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';

  // pager: { text(), open() } for the row "Auf dem Pager" (Patch 131), only on a pager's page.
  // box: the empty element of the view. above: the round display, the button goes over it.
  // on(): whether the add-on is on. style(): 'rings' or 'wave'. get(span): { ok, data }. open(): shows the view.
  function create({ box, above, on, style = () => 'rings', get, open, pager = null }) {
    const doc = document;
    const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    doc.head.append(el('style', null, CSS));
    const button = el('button', 'rng-open');
    button.type = 'button';
    button.hidden = true;
    button.innerHTML = ICON;   // fixed markup from this file
    button.append(el('span', null, T('Jahresringe')));
    button.insertAdjacentHTML('beforeend', NEXT);
    button.addEventListener('click', () => open());
    above.before(button);

    box.classList.add('rng');
    const tabs = el('div', 'rng-tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', T('Zeitraum'));
    for (const s of SPANS) {
      const b = el('button', null, tabName(s));
      b.type = 'button';
      b.dataset.span = s;
      b.addEventListener('click', () => { if (span !== s) { span = s; pick = -1; start(); load(); } });
      tabs.append(b);
    }
    const when = el('b', 'rng-when');
    const together = el('small', 'rng-from');   // more than one circle (Patch 142)
    const canvas = el('canvas');
    canvas.width = canvas.height = Math.round(336 * Math.min(3, root.devicePixelRatio || 1));
    canvas.setAttribute('role', 'img');
    const how = el('p', 'rng-how');
    how.setAttribute('role', 'status');
    const slide = el('div', 'rng-slide');
    const input = el('input');
    input.type = 'range'; input.min = 0; input.step = 1;
    const knob = el('i', 'knob');
    const ends = el('div', 'rng-ends');
    const last = el('span');
    ends.append(el('span', null, T('Alle')), last);
    input.addEventListener('input', () => { pick = Number(input.value) - 1; words(); paint(); });
    const card = el('div', 'rng-card');
    const best = el('div');
    const bestLabel = el('span');
    const bestText = el('b');
    best.append(el('i'), bestLabel, bestText);
    card.append(best);
    const onPager = el('button');
    const onPagerText = el('small');
    if (pager) {
      onPager.type = 'button';
      onPager.append(el('span', null, T('Auf dem Pager')), onPagerText);
      onPager.insertAdjacentHTML('beforeend', NEXT);
      onPager.addEventListener('click', () => pager.open());
      card.append(onPager);
    }
    box.append(tabs, when, together, canvas, how, slide, ends, card);

    let span = 'week';
    let pick = -1;             // the ring under the slider, -1: all
    const loaded = {};         // span -> answer
    let problem = '';
    let began = 0;
    let frame = 0;
    const still = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const centre = (d) => (pick >= 0 ? [count(d.rings[pick].n), ringName(d, pick)] : [count(d.total), d.total === 1 ? T('Nachricht') : T('Nachrichten')]);
    function paint(t = 5) {
      const d = loaded[span];
      draw(canvas, d, { style: style(), t, pick, words: d ? centre(d) : ['', ''] });
    }
    function animate() {
      const t = (performance.now() - began) / 1000;
      paint(Math.min(t, 5));
      frame = t < 5 && box.offsetParent ? requestAnimationFrame(animate) : 0;
    }
    function start() {
      cancelAnimationFrame(frame);
      words();
      if (still() || !loaded[span]) { paint(); return; }
      began = performance.now();
      animate();
    }
    // Everything but the picture
    function words() {
      const d = loaded[span];
      for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.span === span));
      when.textContent = d ? periodName(d) : '';
      together.textContent = d && d.circles > 1 ? T('Deine {0} Circles zusammen', d.circles) : '';
      how.textContent = d ? explain(d, style()) : problem;
      const any = !!(d && d.total);
      slide.hidden = ends.hidden = !any || d.rings.length < 2;
      best.hidden = !any;
      card.hidden = !any && !pager;
      if (pager) onPagerText.textContent = pager.text();
      canvas.setAttribute('aria-label', d ? periodName(d) + ', ' + centre(d).join(' ') : '');
      if (!any) return;
      const n = d.rings.length;
      const at = (i) => 'calc(10px + (100% - 20px) * ' + (i / n).toFixed(4) + ')';
      input.max = n; input.value = pick + 1;
      input.setAttribute('aria-label', T('{0} durchgehen', tabName(span)));
      input.setAttribute('aria-valuetext', pick < 0 ? T('Alle') : ringName(d, pick, true) + ', ' + d.rings[pick].n);
      const marks = Array.from({ length: n + 1 }, (_, i) => {
        const m = el('i');
        const top = i === d.best + 1;
        Object.assign(m.style, { left: at(i), top: top ? '17px' : '19px', width: top ? '10px' : '6px', height: top ? '10px' : '6px', background: top ? AMBER : '#77746c' });
        return m;
      });
      knob.style.left = at(pick + 1);
      // The input stays in place, so dragging goes on
      for (const m of [...slide.children]) if (m !== input && m !== knob) m.remove();
      if (!input.parentNode) slide.append(input, knob);
      slide.prepend(el('i', 'rail'), ...marks);
      last.textContent = ringName(d, n - 1);
      bestLabel.textContent = bestName(span);
      bestText.textContent = ringName(d, d.best, true) + ', ' + count(d.rings[d.best].n);
    }
    async function load() {
      const asked = span;
      const had = JSON.stringify(loaded[asked]?.rings.map((r) => r.at));
      let answer;
      try { answer = await get(asked); } catch { answer = { ok: false }; }
      if (answer.ok) loaded[asked] = answer.data;
      else problem = (answer.data && answer.data.error) || T('Keine Verbindung.');
      if (asked !== span) return;
      if (!answer.ok) { words(); return; }
      if (had !== JSON.stringify(answer.data.rings.map((r) => r.at))) start(); else words();
    }

    return {
      button,
      canvas,
      card,
      // With every status: the button only while the add-on is on
      home() { button.hidden = !on(); },
      // Whenever the view comes on screen
      show() { pick = -1; start(); load(); },
      refresh() { words(); paint(); },
    };
  }

  return { create, read, geometry, widthFor, wave, draw, explain, ringName, periodName, SPANS };
});
