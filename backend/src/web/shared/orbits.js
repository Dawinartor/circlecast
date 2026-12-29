// The tab "Pager" (Patch 105): this device's waiting messages circle
// around the round display, one orbit per circle in its colour, so several queues don't mix.
// The dot with the number is an own message on its place, the small ones before it are the others';
// at the top it goes into the display. With every place the dots move on. When a message appears
// stays a surprise: only the place is shown, never a time. Without a place (the circle draws by
// chance) the orbit is dotted and the dot says "?". Below it one line per circle with the place or
// what is left today; a tap opens the text and "Zurückziehen", or goes to "Senden".
// The moderator page draws its whole queue on one orbit with showQueue() (Patch 110).
// items() and geometry() are pure, shared with the backend tests; the data is POST /api/status.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Orbits = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const SIZE = 372;
  const MID = SIZE / 2;
  const OUTER = 168;      // radius of the outermost orbit
  const TEAL = '#1D9E75';

  // One entry per circle this device may write into, the ones with something waiting first:
  // { id, name, color, home, free, mine: [{ id, place, text, image }] } (mine in the order they go out)
  function items(status) {
    if (!status || !status.rules) return [];
    const targets = status.targets && status.targets.length > 1 ? status.targets : null;
    const list = targets ? targets.map((t) => ({ id: t.id, name: t.name, color: t.color || TEAL, home: t.home === true, free: Math.max(0, t.maxPerDay - t.sentToday), mine: [] }))
      : [{ id: 'home', name: (status.device && status.device.circle) || T('Dein Circle'), color: TEAL, home: true, free: Math.max(0, status.remainingToday ?? 0), mine: [] }];
    const message = (m) => ({ id: m.id || '', place: m.position || null, text: m.vault ? T('Geheime Nachricht') : m.text || '', image: m.image === true });
    // Everything waiting in the home circle, copies of a send into several circles too
    const home = list.find((c) => c.home);
    const waiting = status.waitingList || (status.waiting ? [status.waiting] : []);
    if (home) home.mine = waiting.map(message);
    for (const m of (targets && status.copies) || []) {
      const c = list.find((x) => x.id === m.circleId);
      if (c && c !== home) c.mine.push(message(m));
    }
    for (const c of list) c.mine.sort((a, b) => (a.place ?? 1e9) - (b.place ?? 1e9));
    return [...list.filter((c) => c.mine.length), ...list.filter((c) => !c.mine.length)];
  }

  // Where everything sits, in units of SIZE. n: number of orbits
  function geometry(n) {
    const gap = n > 4 ? Math.min(17, 77 / (n - 1)) : 23;
    const display = n ? Math.max(70, 147 - (n - 1) * gap) : 150;
    return { gap, display, radius: (i) => display + (OUTER - 147) + i * gap, dot: Math.min(11.5, gap * 0.62) };
  }
  // Degrees between two places; the start is at the top, the last place never reaches it again
  const stepFor = (last) => Math.min(34, 310 / Math.max(1, last));

  const placeText = (m) => (!m.place ? T('per Los') : m.place === 1 ? T('als Nächste') : T('Platz {0}', m.place));
  function summary(list) {
    const n = list.filter((c) => c.mine.length).length;
    const m = list.reduce((sum, c) => sum + c.mine.length, 0);
    if (!n) return '';
    return n === 1 ? (m === 1 ? T('Deine Nachricht kreist') : T('Deine Nachrichten kreisen')) : T('Du kreist in {0} Circles', n);
  }

  const CSS = `
.orb-list,.orb-line,.orb svg{display:none}
.ui2 .orb{position:relative;width:min(100%,372px);aspect-ratio:1;margin:-6px auto 0}
.ui2 .orb svg{display:block;position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
.ui2 .orb .pager{position:absolute;inset:0;margin:auto;width:var(--d);height:var(--d);box-shadow:0 0 0 1px #3a3a37;transition:width .9s cubic-bezier(.3,.9,.3,1),height .9s cubic-bezier(.3,.9,.3,1)}
.orb g,.orb circle{transform-origin:${MID}px ${MID}px;transition:transform 1.1s cubic-bezier(.3,.9,.3,1),opacity .5s,stroke-dasharray 1.1s cubic-bezier(.3,.9,.3,1),r .9s,cy .9s}
.orb text{font:700 13px system-ui,sans-serif;fill:#0b0b0b;text-anchor:middle}
.ui2 .orb-list:empty{display:none}
.orb.tipmark{border-radius:50%}
.ui2 .orb+#pagerHint{margin-top:4px;min-height:0}
.ui2 .orb-line:not(:empty){display:block;margin:6px 0 12px;text-align:center;font-size:15px;color:var(--soft)}
.ui2 .orb-list{display:block;margin-top:14px;border:1px solid var(--line);border-radius:16px;background:var(--card);overflow:hidden}
.orb-row{width:100%;min-height:52px;display:flex;align-items:center;gap:11px;padding:6px 14px;border:0;border-radius:0;background:transparent;color:var(--muted);font:15px/1.3 system-ui,sans-serif;text-align:left;cursor:pointer}
.orb-list>div+div{border-top:1px solid var(--line)}
.orb-row i{flex:none;width:11px;height:11px;border-radius:50%;background:var(--c)}
.orb-row span{flex:1;min-width:0;overflow-wrap:anywhere}
.orb-row b{font-weight:400;font-size:14px}
.orb-row.on{color:var(--fg)}
.orb-row.on b{font-weight:700;font-size:16px;color:var(--c)}
.orb-more{display:flex;align-items:center;gap:10px;padding:0 6px 6px 36px}
.orb-more span{flex:1;min-width:0;color:var(--soft);font:14px/1.4 "CircleCast Emoji",system-ui,sans-serif;overflow-wrap:anywhere}
.orb-more small{display:block;color:var(--muted);font-size:13px}
.orb-more button{min-height:44px;padding:0 10px;border:0;background:transparent;color:#ff8d88;font:600 14px system-ui,sans-serif;cursor:pointer}
.orb-more button:disabled{opacity:.5}
@media (prefers-reduced-motion:reduce){.orb g,.orb circle,.ui2 .orb .pager{transition:none!important}}`;

  // canvas: the page's round display (web/shared/pager-display.js draws on it). hint: the line under
  // it. onPick(circle): a tap on a circle without anything waiting. onWithdraw({ id, circleId }):
  // takes one message back, then the page renders again.
  function create({ canvas, hint, onPick, onWithdraw }) {
    const doc = document;
    const NS = 'http://www.w3.org/2000/svg';
    const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const svg = (tag, attrs = {}) => { const e = doc.createElementNS(NS, tag); set(e, attrs); return e; };
    function set(e, attrs) { for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; }
    doc.head.append(el('style', null, CSS));
    const orb = el('div', 'orb');
    canvas.replaceWith(orb);
    const sky = svg('svg', { viewBox: '0 0 ' + SIZE + ' ' + SIZE, role: 'img' });
    const ramp = svg('path', { stroke: '#3a3a37', 'stroke-width': 2, 'stroke-dasharray': '2 6', 'stroke-linecap': 'round' });
    const layer = svg('g');
    const arrow = svg('path', { fill: 'none', stroke: '#f1efe8', 'stroke-width': 2.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    sky.append(ramp, layer, arrow);
    orb.append(canvas, sky);
    const line = el('p', 'orb-line');
    line.setAttribute('role', 'status');
    const rows = el('div', 'orb-list');
    hint.after(line, rows);

    const rings = new Map();   // circle id -> { group, track, trail, others: [], dots: Map }
    let first = true;          // what already waited when the page opened doesn't fly
    let opened = null;         // circle whose messages are shown in the list
    let shown = '';
    let listed = '';

    const turn = (g, deg) => { g.style.transform = 'rotate(' + deg + 'deg)'; };
    function makeDot(color) {
      const g = svg('g');              // turns around the display
      const fly = svg('g');            // out of the display onto the orbit and back
      const halo = svg('circle', { cx: MID, fill: color, opacity: 0.25 });
      const ball = svg('circle', { cx: MID, fill: color });
      const upright = svg('g');        // keeps the number upright
      const text = svg('text', { x: MID });
      upright.append(text);
      fly.append(halo, ball, upright);
      g.append(fly);
      return { g, fly, halo, ball, upright, text };
    }
    const taken = new Set();   // taken back: these only fade
    function drop(e, r, id) {   // delivered: over the start into the display
      if (!taken.delete(id)) {
        turn(e.g, 0);
        e.fly.style.transform = 'translateY(' + r + 'px)';
      }
      e.g.style.opacity = '0';
      setTimeout(() => e.g.remove(), 1200);
    }

    function draw(list, none = T('Nichts von dir wartet')) {
      const active = list.filter((c) => c.mine.length);
      const geo = geometry(active.length);
      orb.style.setProperty('--d', geo.display * 2 / SIZE * 100 + '%');
      set(ramp, { d: 'M' + MID + ' 4V' + (MID - geo.display - 15) });
      set(arrow, { d: 'M' + (MID - 7) + ' ' + (MID - geo.display - 12) + 'l7 8 7-8' });
      for (const e of [ramp, arrow]) e.style.opacity = active.length ? '' : '0';
      sky.setAttribute('aria-label', active.map((c) => c.name + ': ' + c.mine.map(placeText).join(', ')).join('. ') || none);

      for (const [id, ring] of rings) {
        if (active.some((c) => c.id === id)) continue;
        for (const [k, d] of ring.dots) drop(d, ring.r, k);
        ring.group.style.opacity = '0';
        setTimeout(() => ring.group.remove(), 1200);
        rings.delete(id);
      }
      active.forEach((c, i) => {
        const r = geo.radius(i);
        let ring = rings.get(c.id);
        if (!ring) {
          ring = { group: svg('g'), track: svg('circle', { cx: MID, cy: MID, fill: 'none', 'stroke-width': 2, 'stroke-opacity': 0.28 }), trail: svg('circle', { cx: MID, cy: MID, fill: 'none', 'stroke-width': 3, 'stroke-linecap': 'round', pathLength: 360, 'stroke-dasharray': '0 360' }), others: [], dots: new Map() };
          ring.group.append(ring.track, ring.trail);
          layer.append(ring.group);
          rings.set(c.id, ring);
        }
        ring.r = r;
        const last = Math.max(0, ...c.mine.map((m) => m.place || 0));
        const step = stepFor(last);
        set(ring.track, { r, stroke: c.color, 'stroke-dasharray': last ? 'none' : '3 9' });
        set(ring.trail, { r, stroke: c.color, 'stroke-dasharray': last * step + ' 360' });
        ring.trail.style.transform = 'rotate(' + (-90 - last * step) + 'deg)';
        ring.trail.style.opacity = last ? '1' : '0';

        // The others before the own ones; above twenty places the trail alone says enough
        const own = new Set(c.mine.map((m) => m.place));
        const places = last > 20 ? [] : Array.from({ length: last }, (_, k) => k + 1).filter((p) => !own.has(p));
        while (ring.others.length > places.length) ring.others.shift().remove();   // the front one went out
        while (ring.others.length < places.length) {
          const g = svg('g');
          g.append(svg('circle', { cx: MID, fill: '#0b0b0b', 'stroke-width': 2 }));
          turn(g, -places[ring.others.length] * step);
          ring.group.append(g);
          ring.others.push(g);
        }
        ring.others.forEach((g, k) => { turn(g, -places[k] * step); set(g.firstChild, { cy: MID - r, r: geo.dot / 2, stroke: c.color }); });

        const keys = c.mine.map((m, k) => m.id || 'm' + k);
        for (const [k, d] of ring.dots) if (!keys.includes(k)) { ring.dots.delete(k); drop(d, r, k); }
        c.mine.forEach((m, k) => {
          let d = ring.dots.get(keys[k]);
          const angle = m.place ? m.place * step : 180 - k * 30;
          if (!d) {
            d = makeDot(c.color);
            ring.dots.set(keys[k], d);
            if (!first) {
              d.fly.style.transform = 'translateY(' + r + 'px)';
              ring.group.append(d.g);
              d.g.getBoundingClientRect();   // start in the display, then fly
            }
          }
          ring.group.append(d.g);   // own dots on top
          set(d.halo, { cy: MID - r, r: geo.dot * 1.4 });
          set(d.ball, { cy: MID - r, r: geo.dot });
          set(d.text, { y: MID - r + 4.6 });
          d.text.textContent = m.place ? String(m.place) : '?';
          d.text.style.fontSize = geo.dot < 10 ? '10px' : '';
          set(d.ball, { fill: m.hollow ? '#0b0b0b' : c.color, stroke: m.hollow ? c.color : 'none', 'stroke-width': 2 });
          set(d.halo, { opacity: m.hollow ? 0 : 0.25 });
          d.text.style.fill = m.hollow ? '#f1efe8' : '';
          turn(d.g, -angle);
          d.fly.style.transform = 'translateY(0px)';
          d.upright.style.transformOrigin = MID + 'px ' + (MID - r) + 'px';
          turn(d.upright, angle);
        });
      });
      first = false;
    }

    function drawList(list) {
      const at = rows.contains(doc.activeElement) ? doc.activeElement.dataset.k : null;
      rows.replaceChildren(...list.map((c) => {
        const box = el('div');
        const b = el('button', 'orb-row' + (c.mine.length ? ' on' : ''));
        b.type = 'button'; b.dataset.k = c.id;
        b.style.setProperty('--c', c.color);
        const right = c.mine.length ? placeText(c.mine[0]) + (c.mine.length > 1 ? ' +' + (c.mine.length - 1) : '') : c.free ? T('heute noch {0}', c.free) : T('heute voll');
        b.append(el('i'), el('span', null, c.name), el('b', null, right));
        box.append(b);
        if (!c.mine.length) { b.addEventListener('click', () => onPick(c)); return box; }
        b.setAttribute('aria-expanded', String(opened === c.id));
        b.addEventListener('click', () => { opened = opened === c.id ? null : c.id; drawList(list); });
        if (opened !== c.id) return box;
        for (const m of c.mine) {
          const more = el('div', 'orb-more');
          const text = el('span', null, m.image ? T('Dein Bild') : T('„{0}“', m.text));
          if (c.mine.length > 1) text.append(el('small', null, placeText(m)));
          more.append(text);
          if (m.id) {
            const back = el('button', null, T('Zurückziehen'));
            back.type = 'button'; back.dataset.k = 'back-' + m.id;
            back.addEventListener('click', async () => {
              back.disabled = true;
              taken.add(m.id);
              await onWithdraw({ id: m.id, ...(c.id === 'home' ? {} : { circleId: c.id }) });
              taken.delete(m.id);   // still there: it didn't work
              listed = '';
              back.disabled = false;
            });
            more.append(back);
          }
          box.append(more);
        }
        return box;
      }));
      if (at) { const e = rows.querySelector('[data-k="' + at + '"]'); if (e) e.focus({ preventScroll: true }); }
    }

    return {
      element: orb,
      // The next new message flies, also if nothing was drawn before
      expect() { first = false; },
      // This message was deleted: its dot fades instead of flying into the display
      gone(id) { taken.add(id); },
      // One circle's whole queue (moderator page). queue: { name, color, line, messages: [{ id, place }] }
      showQueue({ name, color, line: text, messages }) {
        const list = [{ id: 'queue', name, color: color || TEAL, mine: messages }];
        const key = JSON.stringify([name, color, messages]);
        if (key !== shown) { shown = key; draw(list, T('Nichts wartet')); first = false; }
        if (line.textContent !== text) line.textContent = text;
      },
      render(status) {
        const list = items(status);
        const key = JSON.stringify(list.map((c) => [c.id, c.color, c.mine.map((m) => [m.id, m.place])]));
        if (key !== shown) { shown = key; draw(list); }
        const text = summary(list);
        if (line.textContent !== text) line.textContent = text;
        const rowsKey = JSON.stringify(list);
        if (rowsKey !== listed) { listed = rowsKey; drawList(list); }
      },
    };
  }

  return { items, geometry, stepFor, summary, placeText, create };
});
