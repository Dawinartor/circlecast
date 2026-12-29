// The setting "Jahresringe" behind the gear: the style, and when the pager shows the growth rings by
// itself (Patch 131/132). An app without a pager only has the style. Saved on every tap with
// POST /api/rings, which only takes what changed; the sheet for a day and time saves when it closes,
// so choosing a time costs one IoT Hub message and not one per tap.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const SPANS = ['week', 'month', 'year', 'total'];
  const STEP = 15;
  const CSS = `
.rst>*+*{margin-top:18px}
.rst h2{margin:0 0 8px 4px;font-size:14px;font-weight:600;color:var(--muted)}
.rst-list{border:1px solid var(--line);border-radius:14px;background:var(--card);overflow:hidden}
.rst-row{width:100%;min-height:64px;display:flex;align-items:center;gap:10px;padding:6px 16px;border:0;border-radius:0;background:transparent;color:var(--fg);font:16px/1.35 system-ui,sans-serif;text-align:left;cursor:pointer}
.rst-list>*+*{border-top:1px solid var(--line)}
.rst-row span{flex:1;min-width:0}
.rst-row small{display:block;font-size:14px;color:var(--muted)}
.rst-when{display:flex;align-items:stretch}
.rst-when .rst-row:first-child{flex:1;min-width:0;padding-right:4px}
.rst-when .rst-row:last-child{flex:none;width:auto;padding-left:8px}
.rst-when small{display:flex;align-items:center;gap:6px;color:var(--teal-fg)}
.rst-when small svg{flex:none;width:14px;height:14px}
.rst-row>i{flex:none;width:52px;height:30px;padding:3px;border-radius:99px;background:#55534c;display:flex}
.rst-row>i::after{content:"";width:24px;height:24px;border-radius:50%;background:#fff}
.rst-row[aria-checked=true]>i{background:var(--teal);justify-content:flex-end}
.rst-row:disabled{cursor:default}
.rst-off{opacity:.4}
.rst p{margin:8px 4px 0;font-size:14px;line-height:1.4;color:var(--muted)}
.rst p:empty{display:none}
.rst p.bad{color:var(--err)}
.rst p.new{margin:0 0 18px;padding:12px 14px;border:1px solid var(--amber);border-radius:12px;color:var(--fg)}
.rst-looks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.rst-looks button{display:flex;flex-direction:column;align-items:center;gap:9px;padding:12px 0 10px;border:2px solid var(--line);border-radius:14px;background:var(--card);color:var(--fg);font:600 15px system-ui,sans-serif;cursor:pointer}
.rst-looks button[aria-checked=true],.rst-choice[aria-checked=true],.rst-days button[aria-pressed=true]{border-color:var(--teal);background:var(--teal-bg)}
.rst-looks canvas{width:90px;height:90px}
.rst-peek{width:100%;min-height:50px;display:flex;align-items:center;justify-content:center;gap:10px;border:1px solid var(--teal);border-radius:12px;background:transparent;color:var(--teal-fg);font:600 16px system-ui,sans-serif;cursor:pointer}
.rst-peek svg{width:22px;height:22px}
.rst-peek:disabled{opacity:.5;cursor:default}
.rst-sheet{position:fixed;inset:0;z-index:20;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.6)}
.rst-sheet>div{box-sizing:border-box;width:100%;max-width:440px;max-height:100%;overflow:auto;padding:20px 18px calc(20px + env(safe-area-inset-bottom));border:1px solid var(--line);border-bottom:0;border-radius:20px 20px 0 0;background:var(--card);color:var(--fg)}
.rst-sheet h2{display:block;margin:0 0 12px;font-size:19px;color:var(--fg)}
.rst-sheet h3{margin:18px 0 8px;font-size:14px;font-weight:600;color:var(--muted)}
.rst-choice{width:100%;min-height:64px;display:flex;align-items:center;gap:12px;margin:0;padding:8px 14px;border:2px solid var(--line);border-radius:14px;background:transparent;color:var(--fg);font:600 16px/1.35 system-ui,sans-serif;text-align:left;cursor:pointer}
.rst-choice+.rst-choice{margin-top:8px}
.rst-choice:disabled{opacity:.45;cursor:default}
.rst-choice>i{flex:none;box-sizing:border-box;width:22px;height:22px;border:2px solid var(--muted);border-radius:50%}
.rst-choice[aria-checked=true]>i{border:7px solid var(--teal-fg)}
.rst-choice small{display:block;font-size:14px;font-weight:400;color:var(--soft)}
.rst-days{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}
.rst-days.week{grid-template-columns:repeat(7,minmax(0,1fr))}
.rst-days button{min-width:0;min-height:46px;padding:0;border:1px solid var(--line);border-radius:11px;background:transparent;color:var(--fg);font:600 14px system-ui,sans-serif;cursor:pointer}
.rst-clock{display:flex;align-items:center;justify-content:space-between;padding:6px;border-radius:14px;background:var(--bg)}
.rst-clock button{width:52px;height:48px;border:0;border-radius:11px;background:var(--line);color:var(--fg);font:600 24px system-ui,sans-serif;cursor:pointer}
.rst-clock button:disabled{opacity:.4;cursor:default}
.rst-clock b{font:600 26px "JetBrains Mono",ui-monospace,monospace}
.rst-done{width:100%;min-height:50px;margin-top:18px;border:0;border-radius:12px;background:var(--teal);color:#06110d;font:700 16px system-ui,sans-serif;cursor:pointer}`;
  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.900" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.600-6.500 10-6.500S22 12 22 12s-3.600 6.500-10 6.500S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const PEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4.500L16.500 4l3.500 3.500L8.500 19z"/></svg>';

  const spanName = (s) => ({ week: T('Woche'), month: T('Monat'), year: T('Jahr'), total: T('Gesamt') })[s];
  const planName = (s) => ({ week: T('Jede Woche'), month: T('Jeden Monat'), year: T('Jedes Jahr'), total: T('Gesamt, einmal im Jahr') })[s];
  const styleName = (s) => (s === 'wave' ? T('Welle') : T('Ringe'));
  const say = (date, options) => new Intl.DateTimeFormat((I && I.locale) || 'de-DE', { timeZone: 'UTC', ...options }).format(date);
  const dayName = (month, day) => say(new Date(Date.UTC(2028, month - 1, day)), { day: 'numeric', month: 'long' });
  const weekday = (i, width) => say(new Date(Date.UTC(2024, 0, 1 + i)), { weekday: width });   // 1 January 2024 was a Monday
  const clock = (minute) => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
  // The days to choose from; the first one (Sunday for the week) is the usual one
  function daysOf(span, since, width = 'long') {
    const [, month, day] = (since || '2028-12-31').split('-').map(Number);
    return {
      week: Array.from({ length: 7 }, (_, i) => weekday(i, width)),
      month: [T('Letzter Tag'), T('Erster Tag danach')],
      year: [dayName(12, 31), dayName(1, 1)],
      total: [dayName(month, day), dayName(12, 31)],
    }[span];
  }
  const usual = (span) => (span === 'week' ? 6 : 0);
  // When it is, in words
  function whenText(span, setting) {
    const p = setting.plans[span];
    const days = daysOf(span, setting.since);
    return p.own ? T('{0}, {1} Uhr', days[p.day], clock(p.minute)) : T('{0}, vor der Nachtruhe', days[usual(span)]);
  }
  // The quiet hours: { from, until }, hours, the same = none
  const isQuiet = ({ from, until }, minute) => {
    const h = minute / 60;
    return from === until ? false : from > until ? h >= from || h < until : h >= from && h < until;
  };
  // The next free time in this direction, or null
  function step(quiet, minute, by) {
    for (let m = minute + by; m >= 0 && m < 24 * 60; m += by) if (!isQuiet(quiet, m)) return m;
    return null;
  }
  // For the list "Mehr" and the card under the rings: "Aus" or "Woche, Monat"; in the app the style
  function summary(setting) {
    if (setting && !setting.plans) return styleName(setting.style);
    const on = setting && setting.on ? SPANS.filter((s) => setting.plans[s].on) : [];
    return on.length === SPANS.length ? T('Alle') : on.map(spanName).join(', ') || T('Aus');
  }

  // get(): { on, style, lang, plans, since, ready, connected, quiet: { from, until } }, an app only
  // { style }, or null. save(change), preview(): { ok, data }. onChange(): the page shows it elsewhere too.
  // draw: RingsView.draw for the two little pictures.
  function create({ box, get, save, preview, onChange = () => {}, draw = null }) {
    const doc = document;
    const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const button = (cls, text) => { const b = el('button', cls, text); b.type = 'button'; return b; };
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

    // ---------- The two styles, with a week that shows them well ----------
    const pictures = {};
    let frame = 0;
    const SAMPLE = {
      span: 'week', total: 38, best: 3, wave: [4, 6, 3, 9, 5, 7, 4].map((n, ring) => ({ n, ring })),
      rings: [4, 6, 3, 9, 5, 7, 4].map((n, i) => ({ places: Array.from({ length: n }, (_, k) => (k + 0.45 + 0.3 * Math.sin(k * 7 + i * 3)) / n) })),
    };
    function paint(t) {
      for (const [style, canvas] of Object.entries(pictures)) draw(canvas, SAMPLE, { style, t });
    }
    function animate() {
      const visible = pictures.rings && pictures.rings.offsetParent;
      if (visible) paint((performance.now() / 1000) % 12);
      frame = visible ? requestAnimationFrame(animate) : 0;
    }
    function looks(s) {
      const part = el('section');
      const row = el('div', 'rst-looks');
      row.setAttribute('role', 'radiogroup');
      row.setAttribute('aria-label', T('Stil'));
      for (const style of ['rings', 'wave']) {
        const b = button('');
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(s.style === style));
        if (!pictures[style]) { pictures[style] = el('canvas'); pictures[style].width = pictures[style].height = 270; }
        b.append(pictures[style], styleName(style));
        b.addEventListener('click', () => { if (!busy && s.style !== style) change({ style }); });
        row.append(b);
      }
      part.append(el('h2', null, T('Stil')), row);
      return part;
    }

    // ---------- Switches ----------
    function toggle(name, note, on, flip, disabled, label) {
      const b = button('rst-row');
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-checked', String(on));
      b.disabled = disabled;
      if (label) b.setAttribute('aria-label', label);
      if (name) {
        const text = el('span', null, name);
        if (note) text.append(el('small', null, note));
        b.append(text);
      }
      b.append(el('i'));
      b.addEventListener('click', () => { if (!busy) { b.setAttribute('aria-checked', String(!on)); flip(); } });
      return b;
    }
    function render() {
      const s = get();
      if (!s) { box.replaceChildren(); return; }
      const parts = [];
      if (s.ready === false) parts.push(el('p', 'new', T('Dein Pager braucht erst ein Update.')));
      if (s.plans) {
        const main = el('div', 'rst-list');
        main.append(toggle(T('Auf dem Pager zeigen'), T('Gilt nur für deinen Pager'), s.on, () => change({ on: !s.on }), false));
        parts.push(main);
      }
      if (draw) parts.push(looks(s));

      const foot = el('div');
      if (s.plans) {
        const when = el('section', s.on ? '' : 'rst-off');
        const list = el('div', 'rst-list');
        for (const span of SPANS) {
          const row = el('div', 'rst-when');
          const open = button('rst-row');
          open.disabled = !s.on;
          const note = el('small', null, whenText(span, s));
          note.insertAdjacentHTML('beforeend', PEN);   // fixed markup from this file
          const text = el('span', null, planName(span));
          text.append(note);
          open.append(text);
          open.addEventListener('click', () => sheet(span, open));
          row.append(open, toggle('', '', s.plans[span].on, () => change({ plans: { [span]: { on: !s.plans[span].on } } }), !s.on, planName(span)));
          list.append(row);
        }
        when.append(el('h2', null, T('Wann')), list,
          el('p', null, s.quiet.from !== s.quiet.until ? T('Läuft 90 Sekunden. Fallen mehrere auf einen Tag, siehst du nur den größten Zeitraum.') : T('Die Nachtruhe ist aus. Mit einer eigenen Zeit zeigt dein Pager die Ringe trotzdem.')));
        parts.push(when);

        const b = button('rst-peek');
        b.innerHTML = EYE;   // fixed markup from this file
        b.append(el('span', null, peeking ? T('Läuft jetzt auf deinem Pager') : T('Vorschau auf dem Pager')));
        b.disabled = peeking || s.ready === false || s.connected === false;
        b.addEventListener('click', peek);
        foot.append(b);
      }
      const note = el('p', 'bad', problem);
      note.setAttribute('role', 'status');
      foot.append(note, el('p', null, T('Gezählt wird nur, wann eine Nachricht erscheint. Kein Text, kein Name.')));
      parts.push(foot);
      // Keep the focus where it was, the rows are new
      const at = [...box.querySelectorAll('button')].indexOf(doc.activeElement);
      box.replaceChildren(...parts);
      if (at >= 0) (box.querySelectorAll('button')[at] || box).focus({ preventScroll: true });
      if (!draw) return;
      if (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches) paint(5);
      else if (!frame) { paint(5); frame = requestAnimationFrame(animate); }
    }

    // ---------- Day and time of one span ----------
    function sheet(span, from) {
      const s = get();
      const first = s.plans[span];
      const p = { own: first.own, day: first.day, minute: first.minute };
      const noNight = s.quiet.from === s.quiet.until;
      if (isQuiet(s.quiet, p.minute)) p.minute = step(s.quiet, p.minute, -STEP) ?? step(s.quiet, p.minute, STEP) ?? p.minute;
      const back = el('div', 'rst-sheet');
      const card = el('div');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.setAttribute('aria-label', planName(span));
      back.append(card);
      function close(keep) {
        doc.removeEventListener('keydown', key);
        back.remove();
        const again = [...box.querySelectorAll('.rst-when .rst-row:first-child')][SPANS.indexOf(span)];
        (from.isConnected ? from : again || box).focus({ preventScroll: true });
        if (keep && (p.own !== first.own || (p.own && (p.day !== first.day || p.minute !== first.minute)))) change({ plans: { [span]: p } });
      }
      function key(e) {
        if (e.key === 'Escape') close(false);
        if (e.key !== 'Tab') return;               // stays in the sheet
        const all = [...card.querySelectorAll('button:not(:disabled)')];
        const i = all.indexOf(doc.activeElement);
        if (e.shiftKey ? i <= 0 : i === all.length - 1) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus(); }
      }
      function fill() {
        const at = [...card.querySelectorAll('button')].indexOf(doc.activeElement);
        card.replaceChildren(el('h2', null, planName(span)));
        const group = el('div');
        group.setAttribute('role', 'radiogroup');
        group.setAttribute('aria-label', T('Zeitpunkt'));
        const night = noNight ? T('Nachtruhe ist ausgeschaltet')
          : T('{0}, {1} bis {2} Uhr', daysOf(span, s.since)[usual(span)], clock((s.quiet.from || 24) * 60 - 2) + ':30', clock(s.quiet.from * 60));
        for (const [own, name, text] of [[false, T('Vor der Nachtruhe'), night], [true, T('Eigene Zeit'), T('Tag und Uhrzeit selbst wählen')]]) {
          const b = button('rst-choice');
          b.setAttribute('role', 'radio');
          b.setAttribute('aria-checked', String(p.own === own));
          b.disabled = !own && noNight && p.own;
          const words = el('span', null, name);
          words.append(el('small', null, text));
          b.append(el('i'), words);
          b.addEventListener('click', () => { p.own = own; fill(); });
          group.append(b);
        }
        card.append(group);
        if (p.own) {
          const days = el('div', 'rst-days ' + span);
          daysOf(span, s.since, 'short').forEach((name, i) => {
            const b = button('', name);
            if (span === 'week') b.setAttribute('aria-label', weekday(i, 'long'));
            b.setAttribute('aria-pressed', String(p.day === i));
            b.addEventListener('click', () => { p.day = i; fill(); });
            days.append(b);
          });
          const time = el('div', 'rst-clock');
          const now = el('b', null, clock(p.minute));
          now.setAttribute('role', 'status');
          const move = (by, sign, label) => {
            const b = button('', sign);
            const to = step(s.quiet, p.minute, by);
            b.setAttribute('aria-label', label);
            b.disabled = to === null;
            b.addEventListener('click', () => { p.minute = to; fill(); });
            return b;
          };
          time.append(move(-STEP, '−', T('15 Minuten früher')), now, move(STEP, '+', T('15 Minuten später')));
          card.append(el('h3', null, T('Tag')), days, el('h3', null, T('Uhrzeit')), time);
        }
        const done = button('rst-done', T('Fertig'));
        done.addEventListener('click', () => close(true));
        card.append(done);
        const all = card.querySelectorAll('button');
        (all[at] || all[p.own ? 1 : 0]).focus({ preventScroll: true });
      }
      back.addEventListener('click', (e) => { if (e.target === back) close(true); });
      doc.addEventListener('keydown', key);
      doc.body.append(back);
      fill();
    }

    // The words on the pager follow the language chosen here
    function sync() {
      const s = get();
      if (s && s.on && I && s.lang !== I.lang && !busy) change({});
    }
    return {
      render() { if (!busy) render(); },
      sync,
      get list() { return box.querySelector('.rst-list'); },
      get looks() { return box.querySelector('.rst-looks'); },
    };
  }

  const api = { create, summary, whenText, isQuiet, step, daysOf, SPANS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RingsSetup = api;
})(typeof self !== 'undefined' ? self : globalThis);
