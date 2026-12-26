// The dashboard on top of the tab "Hilfe" (Patch 97): the round display with what is open, three
// figures, the last weeks and the topics. Numbers: web/shared/help-stats.js.
// The ring is CircleCast's own: teal fills up with what is solved, every open request is an amber
// dot on it, an open idea a violet one. With nothing open the sender dot goes round.
(function (root) {
  'use strict';
  const ASKED = '#C47F17';   // amber, one step darker than the page's: both bars equally heavy
  const DONE = '#1D9E75';
  const IDEA = '#8F6FD6';
  const CSS = `
.dash{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:14px}
.dash .card{padding:18px 20px;min-width:0}
.dash h3{margin:0 0 2px;font-size:14px;font-weight:600}
.dash-ring{grid-column:span 4;grid-row:span 2;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center}
.dash-ring svg{width:100%;max-width:230px;height:auto}
.dash-ring p{margin:0;color:var(--soft)}
.dash-tile{grid-column:span 4}
.dash-tiles{grid-column:span 8;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.dash-tiles b{display:block;margin-top:6px;font-size:28px;line-height:1.2}
.dash-weeks{grid-column:span 5;position:relative}
.dash-topics{grid-column:span 3}
.dash-legend{display:flex;gap:14px;font-size:13px;color:var(--soft);margin-bottom:10px}
.dash-legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}
.dash-plot{display:flex;height:112px;border-bottom:1px solid var(--line2)}
.dash-plot button{flex:1;min-width:0;min-height:0;height:100%;display:flex;align-items:flex-end;justify-content:center;gap:2px;padding:0;border:0;border-radius:6px 6px 0 0;background:transparent}
.dash-plot button:hover,.dash-plot button:focus-visible{background:var(--line)}
.dash-plot i{width:min(10px,36%);border-radius:4px 4px 0 0}
.dash-axis{display:flex;margin-top:6px;font-size:11px;color:var(--muted)}
.dash-axis span{flex:1;text-align:center;white-space:nowrap}
.dash-tip{position:absolute;z-index:2;transform:translate(-50%,-100%);padding:8px 10px;border-radius:8px;background:var(--bg);border:1px solid var(--line2);font-size:13px;white-space:nowrap;pointer-events:none}
.dash details{margin-top:10px;font-size:13px;color:var(--muted)}
.dash summary{cursor:pointer}
.dash details td,.dash details th{padding:5px 8px}
.dash-topic{display:block;margin-top:10px;font-size:13px;color:var(--soft)}
.dash-topic span{display:flex;justify-content:space-between}
.dash-topic i{display:block;height:8px;margin-top:4px;border-radius:0 4px 4px 0;background:${DONE}}
.dash .spin{transform-origin:120px 120px;animation:dashspin 9s linear infinite}
@keyframes dashspin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.dash .spin{animation:none}}
@media (max-width:900px){.dash-ring,.dash-tiles,.dash-weeks,.dash-topics{grid-column:1/-1;grid-row:auto}}
@media (max-width:520px){.dash-tiles{gap:8px}.dash-tiles .card{padding:12px}.dash-tiles b{font-size:21px}}`;
  const NS = 'http://www.w3.org/2000/svg';
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svg(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  }
  const point = (deg, r) => { const a = (deg - 90) * Math.PI / 180; return [120 + r * Math.cos(a), 120 + r * Math.sin(a)]; };

  function ring(s) {
    const card = el('div', 'card dash-ring');
    const share = s.asked ? s.solved / s.asked : 1;
    const g = svg('svg', { viewBox: '0 0 240 240', role: 'img', 'aria-label': s.open + ' offen' + (s.ideas ? ', davon ' + s.ideas + (s.ideas === 1 ? ' Idee' : ' Ideen') : '') + ', ' + s.solved + ' von ' + s.asked + ' in ' + root.HelpStats.PERIOD + ' Tagen gelöst' });
    g.append(svg('circle', { cx: 120, cy: 120, r: 116, fill: '#000' }), svg('circle', { cx: 120, cy: 120, r: 92, fill: 'none', stroke: '#1f3a31', 'stroke-width': 9 }));
    const length = 2 * Math.PI * 92;
    if (share) g.append(svg('circle', { cx: 120, cy: 120, r: 92, fill: 'none', stroke: DONE, 'stroke-width': 9, 'stroke-dasharray': length * share + ' ' + length, transform: 'rotate(-90 120 120)' }));
    if (s.open) {
      const n = Math.min(s.open, 12);
      const ideas = Math.round(s.ideas * n / s.open);
      for (let i = 0; i < n; i++) {
        const [x, y] = point(360 / n * i - 30, 92);
        g.append(svg('circle', { cx: x, cy: y, r: 12, fill: i < n - ideas ? '#EF9F27' : IDEA, stroke: '#000', 'stroke-width': 4 }));
      }
    } else {
      const [x, y] = point(-30, 92);
      const dot = svg('g', { class: 'spin' });
      dot.append(svg('circle', { cx: x, cy: y, r: 13, fill: '#EF9F27', stroke: '#000', 'stroke-width': 4 }));
      g.append(dot);
    }
    const big = { x: 120, 'text-anchor': 'middle', fill: '#fff', 'font-family': 'system-ui, sans-serif' };
    if (s.open) g.append(svg('text', { ...big, y: 130, 'font-size': 62, 'font-weight': 700 }, String(s.open)), svg('text', { ...big, y: 157, 'font-size': 18 }, 'offen'));
    else g.append(svg('path', { d: 'M96 112l17 17 32-34', fill: 'none', stroke: DONE, 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }), svg('text', { ...big, y: 162, 'font-size': 18, 'font-weight': 600 }, 'Alles klar'));
    card.append(g, el('p', null, s.asked ? Math.round(share * 100) + ' % der letzten ' + root.HelpStats.PERIOD + ' Tage gelöst' : 'In den letzten ' + root.HelpStats.PERIOD + ' Tagen kam nichts'));
    return card;
  }

  function tile(label, value, meta) {
    const c = el('div', 'card');
    c.append(el('div', 'meta', label), el('b', null, value), el('div', 'meta', meta));
    return c;
  }

  const dm = (week) => week.slice(8) + '.' + week.slice(5, 7) + '.';
  function weeks(s) {
    const card = el('div', 'card dash-weeks');
    const legend = el('div', 'dash-legend');
    for (const [name, color] of [['Gefragt', ASKED], ['Gelöst', DONE]]) { const l = el('span'); const k = el('i'); k.style.background = color; l.append(k, name); legend.append(l); }
    const plot = el('div', 'dash-plot');
    const axis = el('div', 'dash-axis');
    const tip = el('div', 'dash-tip hidden');
    const max = Math.max(1, ...s.weeks.flatMap((w) => [w.asked, w.done]));
    const table = el('table');
    const head = el('tr');
    head.append(...['Woche ab', 'Gefragt', 'Gelöst'].map((t) => el('th', null, t)));
    table.append(head);
    s.weeks.forEach((w, i) => {
      const text = 'Woche ab ' + dm(w.week) + ': ' + w.asked + ' gefragt, ' + w.done + ' gelöst';
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-label', text);
      for (const [n, color] of [[w.asked, ASKED], [w.done, DONE]]) {
        const bar = el('i');
        bar.style.background = color;
        bar.style.height = n ? Math.max(4, n / max * 104) + 'px' : '0';
        b.append(bar);
      }
      const showTip = () => { tip.textContent = text; tip.classList.remove('hidden'); tip.style.left = Math.min(Math.max(b.offsetLeft + b.offsetWidth / 2, 125), Math.max(125, card.clientWidth - 125)) + 'px'; tip.style.top = plot.offsetTop + 6 + 'px'; };
      const hide = () => tip.classList.add('hidden');
      b.addEventListener('mouseenter', showTip); b.addEventListener('focus', showTip); b.addEventListener('click', showTip);
      b.addEventListener('mouseleave', hide); b.addEventListener('blur', hide);
      plot.append(b);
      axis.append(el('span', null, (s.weeks.length - 1 - i) % 2 ? '' : dm(w.week)));
      const row = el('tr');
      row.append(el('td', null, dm(w.week)), el('td', null, String(w.asked)), el('td', null, String(w.done)));
      table.append(row);
    });
    const more = el('details');
    more.append(el('summary', null, 'Als Tabelle'), table);
    card.append(el('h3', null, 'Pro Woche'), legend, plot, axis, tip, more);
    return card;
  }

  function topics(s, names) {
    const card = el('div', 'card dash-topics');
    card.append(el('h3', null, 'Themen'), el('div', 'meta', 'letzte ' + root.HelpStats.PERIOD + ' Tage'));
    if (!s.topics.length) card.append(el('div', 'dash-topic', 'Noch keine'));
    const max = Math.max(1, ...s.topics.map((t) => t[1]));
    for (const [key, n] of s.topics) {
      const t = el('div', 'dash-topic');
      const line = el('span');
      line.append(names[key] || key, el('b', null, String(n)));
      const bar = el('i');
      bar.style.width = n / max * 100 + '%';
      if (key === 'idea') bar.style.background = IDEA;
      t.append(line, bar);
      card.append(t);
    }
    return card;
  }

  let styled = false;
  function render(box, requests, names) {
    if (!styled) { styled = true; document.head.append(el('style', null, CSS)); }
    const S = root.HelpStats;
    const s = S.stats(requests);
    const dash = el('div', 'dash');
    const tiles = el('div', 'dash-tiles');
    tiles.append(
      tile('Gelöst', String(s.solved), 'von ' + s.asked + ' in ' + S.PERIOD + ' Tagen'),
      tile('Antwortzeit', S.duration(s.answerTime), 'typisch bis zur ersten Antwort'),
      tile('Wartet am längsten', S.duration(s.oldest), s.open ? 'seit der Frage' : 'niemand wartet'),
    );
    dash.append(ring(s), tiles, weeks(s), topics(s, names));
    box.replaceChildren(dash);
  }
  root.HelpDash = { render };
})(typeof self !== 'undefined' ? self : this);
