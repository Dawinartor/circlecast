// "Heute in deinen Circles" (Patch 95): one line per circle this device may write into, with what
// it sent today, what still waits and what is left. The numbers come from POST /api/status.
// items() is pure, shared with the backend tests; render() draws it on the "Pager" tab.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Overview = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX_DOTS = 8;   // above that a bar

  // A waiting message from yesterday is shown as waiting, but took nothing from today's limit
  function line({ id, name, color, home, sentToday = 0, waiting = 0, waitingToday = waiting, maxPerDay }) {
    return {
      id: id ?? null, name: name || '', color: color || '#1D9E75', home: home !== false,
      sent: Math.max(0, sentToday - waitingToday), waiting, free: Math.max(0, maxPerDay - sentToday),
    };
  }
  function items(status) {
    if (!status || !status.rules) return [];
    if (status.targets && status.targets.length > 1) return status.targets.map(line);
    return [line({
      name: status.device && status.device.circle, sentToday: status.sentToday,
      waiting: status.waitingCount, waitingToday: status.waitingToday, maxPerDay: status.rules.maxPerDay,
    })];
  }
  const text = (i) => [i.sent + ' gesendet', i.waiting ? i.waiting + (i.waiting === 1 ? ' wartet' : ' warten') : '', i.free + ' frei'].filter(Boolean);

  function el(tag, cls, content) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (content != null) e.textContent = content;
    return e;
  }
  // onPick(item): a tap on the line goes to "Senden" with this circle chosen
  function render(box, list, onPick) {
    // Unchanged: keep the buttons, the display may be drawn every second
    const key = JSON.stringify(list);
    if (box.dataset.shown === key) return;
    box.dataset.shown = key;
    box.replaceChildren();
    if (!list.length) return;
    box.append(el('h2', 'ov-title', list.length > 1 ? 'Heute in deinen Circles' : 'Heute in deinem Circle'));
    const card = el('div', 'ov-card');
    for (const i of list) {
      const row = el('button', 'ov-row');
      row.style.setProperty('--c', i.color);
      const name = el('span', 'ov-name', i.name);
      const parts = text(i);
      const line = el('small');
      parts.forEach((p, n) => line.append(n ? ' · ' : '', el('span', / wart/.test(p) ? 'ov-wait' : '', p)));
      name.append(line);
      const total = i.sent + i.waiting + i.free;
      const marks = el('span', total > MAX_DOTS ? 'ov-bar' : 'ov-dots');
      marks.setAttribute('aria-hidden', 'true');
      for (const [cls, n] of [['sent', i.sent], ['wait', i.waiting], ['free', i.free]]) {
        if (total > MAX_DOTS) { if (n) { const b = el('i', cls); b.style.flexGrow = n; marks.append(b); } }
        else for (let k = 0; k < n; k++) marks.append(el('i', cls));
      }
      row.append(name, marks);
      row.addEventListener('click', () => onPick(i));
      card.append(row);
    }
    box.append(card);
  }
  return { items, text, render, MAX_DOTS };
});
