// The setting "Jahresringe" behind the gear (Patch 131): when the pager shows the growth rings by
// itself. Saved on every tap with POST /api/rings, which only takes what changed.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const SPANS = ['week', 'month', 'year', 'total'];
  const CSS = `
.rst>*+*{margin-top:18px}
.rst h2{margin:0 0 8px 4px;font-size:14px;font-weight:600;color:var(--muted)}
.rst-list{border:1px solid var(--line);border-radius:14px;background:var(--card);overflow:hidden}
.rst-row{width:100%;min-height:64px;display:flex;align-items:center;gap:10px;padding:6px 16px;border:0;border-radius:0;background:transparent;color:var(--fg);font:16px/1.35 system-ui,sans-serif;text-align:left;cursor:pointer}
.rst-row+.rst-row{border-top:1px solid var(--line)}
.rst-row span{flex:1;min-width:0}
.rst-row small{display:block;font-size:14px;color:var(--muted)}
.rst-row>i{flex:none;width:52px;height:30px;padding:3px;border-radius:99px;background:#55534c;display:flex}
.rst-row>i::after{content:"";width:24px;height:24px;border-radius:50%;background:#fff}
.rst-row[aria-checked=true]>i{background:var(--teal);justify-content:flex-end}
.rst-row:disabled{cursor:default}
.rst-off{opacity:.4}
.rst p{margin:8px 4px 0;font-size:14px;line-height:1.4;color:var(--muted)}
.rst p:empty{display:none}
.rst p.bad{color:var(--err)}
.rst p.new{margin:0 0 18px;padding:12px 14px;border:1px solid var(--amber);border-radius:12px;color:var(--fg)}
.rst-peek{width:100%;min-height:50px;display:flex;align-items:center;justify-content:center;gap:10px;border:1px solid var(--teal);border-radius:12px;background:transparent;color:var(--teal-fg);font:600 16px system-ui,sans-serif;cursor:pointer}
.rst-peek svg{width:22px;height:22px}
.rst-peek:disabled{opacity:.5;cursor:default}`;
  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.600-6.500 10-6.500S22 12 22 12s-3.600 6.500-10 6.500S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';

  const spanName = (s) => ({ week: T('Woche'), month: T('Monat'), year: T('Jahr'), total: T('Gesamt') })[s];
  const planName = (s) => ({ week: T('Jede Woche'), month: T('Jeden Monat'), year: T('Jedes Jahr'), total: T('Gesamt, einmal im Jahr') })[s];
  const dayName = (month, day) => new Intl.DateTimeFormat((I && I.locale) || 'de-DE', { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(2028, month - 1, day)));
  // When it is, in words
  function whenText(span, setting) {
    const [, month, day] = (setting.since || '2028-12-31').split('-').map(Number);
    const on = { week: T('Sonntag'), month: T('Letzter Tag'), year: dayName(12, 31), total: dayName(month, day) }[span];
    return T('{0}, vor der Nachtruhe', on);
  }
  // For the list "Mehr" and the card under the rings: "Aus" or "Woche, Monat"
  function summary(setting) {
    const on = setting && setting.on ? SPANS.filter((s) => setting.plans[s].on) : [];
    return on.length === SPANS.length ? T('Alle') : on.map(spanName).join(', ') || T('Aus');
  }

  // get(): { on, lang, plans, since, ready, connected, quiet } or null. save(change), preview():
  // { ok, data }. onChange(): the page shows the setting elsewhere too
  function create({ box, get, save, preview, onChange = () => {} }) {
    const doc = document;
    const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    doc.head.append(el('style', null, CSS));
    box.classList.add('rst');
    let busy = false;
    let problem = '';
    let peeking = false;

    async function change(what) {
      busy = true; problem = '';
      let answer;
      try { answer = await save({ ...what, lang: I ? I.lang : 'de' }); } catch { answer = { ok: false }; }
      busy = false;
      if (!answer.ok) problem = (answer.data && answer.data.error) || T('Speichern fehlgeschlagen.');
      render();
      onChange();
    }
    async function peek() {
      peeking = true; problem = '';
      render();
      let answer;
      try { answer = await preview(); } catch { answer = { ok: false }; }
      if (!answer.ok) { peeking = false; problem = (answer.data && answer.data.error) || T('Vorschau fehlgeschlagen.'); render(); return; }
      setTimeout(() => { peeking = false; render(); }, ((answer.data.seconds || 15) + 3) * 1000);   // it loads them first
    }

    function row(name, note, on, flip, disabled) {
      const b = el('button', 'rst-row');
      b.type = 'button';
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-checked', String(on));
      b.disabled = disabled;
      const text = el('span', null, name);
      if (note) text.append(el('small', null, note));
      b.append(text, el('i'));
      b.addEventListener('click', () => { if (!busy) { b.setAttribute('aria-checked', String(!on)); flip(); } });
      return b;
    }
    function render() {
      const s = get();
      if (!s) { box.replaceChildren(); return; }
      const parts = [];
      if (s.ready === false) parts.push(el('p', 'new', T('Dein Pager braucht erst ein Update.')));
      const main = el('div', 'rst-list');
      main.append(row(T('Auf dem Pager zeigen'), T('Gilt nur für deinen Pager'), s.on, () => change({ on: !s.on }), false));
      parts.push(main);

      const when = el('section', s.on ? '' : 'rst-off');
      const list = el('div', 'rst-list');
      for (const span of SPANS) list.append(row(planName(span), whenText(span, s), s.plans[span].on, () => change({ plans: { [span]: { on: !s.plans[span].on } } }), !s.on));
      when.append(el('h2', null, T('Wann')), list,
        el('p', null, s.quiet ? T('Läuft 90 Sekunden. Fallen mehrere auf einen Abend, siehst du nur den größten Zeitraum.') : T('Die Nachtruhe ist aus, deshalb zeigt dein Pager die Ringe nicht von selbst.')));
      parts.push(when);

      const b = el('button', 'rst-peek');
      b.type = 'button';
      b.innerHTML = EYE;   // fixed markup from this file
      b.append(el('span', null, peeking ? T('Läuft jetzt auf deinem Pager') : T('Vorschau auf dem Pager')));
      b.disabled = peeking || s.ready === false || s.connected === false;
      b.addEventListener('click', peek);
      const foot = el('div');
      const note = el('p', 'bad', problem);
      note.setAttribute('role', 'status');
      foot.append(b, note, el('p', null, T('Gezählt wird nur, wann eine Nachricht erscheint. Kein Text, kein Name.')));
      parts.push(foot);
      // Keep the focus where it was, the rows are new
      const at = [...box.querySelectorAll('button')].indexOf(doc.activeElement);
      box.replaceChildren(...parts);
      if (at >= 0) (box.querySelectorAll('button')[at] || box).focus({ preventScroll: true });
    }
    // The words on the pager follow the language chosen here
    function sync() {
      const s = get();
      if (s && s.on && I && s.lang !== I.lang && !busy) change({});
    }
    return { render() { if (!busy) render(); }, sync, element: () => box.querySelector('.rst-list') };
  }

  const api = { create, summary, whenText, SPANS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RingsSetup = api;
})(typeof self !== 'undefined' ? self : globalThis);
