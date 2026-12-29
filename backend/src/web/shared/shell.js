// The frame of the app and the pager's send page (Patch 95): a bar with "Pager" and "Senden" at the
// bottom, everything else behind the gear as one short list ("Mehr"). Both pages keep their own
// cards; the shell only decides which one is on screen. Since Patch 117 there is no other look:
// every page has <html class="ui2" data-place="none"> from the start.
//   A page marks its settings cards with data-part="…"; "Mehr" lists them, a tap shows one alone.
//   A card with data-part="" never shows (its action is a line in the list).
// The moderator page uses it too (Patch 110), with its own three places in the bar.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  // The ring (Patch 134): the round button in the middle of the bar opens a ring with six places
  const CSS = `
.cc-shell{display:none}
html.ui2{color-scheme:dark;--bg:#0b0b0b;--fg:#f1efe8;--muted:#a5a298;--soft:#c8c5bc;--card:#1a1a19;--line:#2c2c2a;--teal-fg:#5fd3a8;--teal-bg:#0f3b2e;--err-bg:#3a1515;--idea-fg:#c7b0f7;--idea-bg:#2b2147}
.ui2 [data-part]{display:none!important}
.ui2 [data-part].on:not(.hidden):not([hidden]){display:block!important;margin-top:0}
.ui2 [data-part].on>h2:first-child{display:none}
.ui2 main{padding-bottom:calc(110px + env(safe-area-inset-bottom))}
.ui2 main>header{margin-bottom:14px}
.ui2[data-place=other] main>header,.ui2[data-place=other] .cc-bar,.ui2[data-place=none] .cc-bar,.ui2[data-place=none] .cc-gear{display:none!important}
.ui2.cc-alone .cc-bar,.ui2.cc-alone .cc-gear{display:none!important}
.ui2 .cc-gear{display:flex;position:relative;margin-left:auto;width:48px;height:48px;align-items:center;justify-content:center;border:0;background:transparent;color:var(--soft);cursor:pointer;padding:0}
.ui2 .cc-gear svg{width:25px;height:25px}
.cc-dot{position:absolute;top:8px;right:8px;width:10px;height:10px;border-radius:50%;background:var(--amber);border:2px solid var(--bg);box-sizing:content-box}
.ui2[data-place=other] .cc-sub{display:flex;align-items:center;gap:4px;margin:0 0 14px -12px}
.cc-sub button{width:48px;height:48px;display:flex;align-items:center;justify-content:center;padding:0;border:0;background:transparent;color:var(--soft);cursor:pointer}
.cc-sub button svg{width:25px;height:25px}
.cc-sub h1{font-size:21px;margin:0}
.ui2 .cc-bar{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:5;justify-content:center;background:#141413;border-top:1px solid var(--line);padding:8px 32px calc(10px + env(safe-area-inset-bottom))}
.cc-bar button{flex:1;max-width:190px;min-height:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:0;border:0;background:transparent;color:var(--muted);font:600 13px system-ui,sans-serif;cursor:pointer}
.cc-bar button span{width:64px;height:32px;display:flex;align-items:center;justify-content:center;border-radius:16px}
.cc-bar button svg{width:25px;height:25px}
.cc-bar button[aria-current=page]{color:var(--teal-fg)}
.cc-bar button[aria-current=page] span{background:var(--teal-bg)}
.ui2 .cc-menu{display:flex;flex-direction:column;gap:22px}
.cc-menu h2{margin:0 0 8px 4px;font-size:14px;font-weight:600;color:var(--muted)}
.cc-list{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
.cc-row{width:100%;min-height:54px;display:flex;align-items:center;gap:10px;padding:0 16px;border:0;border-radius:0;background:transparent;color:var(--fg);font:16px system-ui,sans-serif;text-align:left;cursor:pointer}
.cc-row+.cc-row{border-top:1px solid var(--line)}
.cc-row b{flex:1;font-weight:400}
.cc-row small{font-size:14px;color:var(--muted)}
.cc-row.note small{color:var(--amber);font-weight:600}
.cc-row.danger b{color:var(--err)}
.cc-row svg{width:18px;height:18px;color:var(--muted);flex:none}
.cc-row i{flex:none;width:52px;height:30px;padding:3px;border-radius:99px;background:#55534c;display:flex}
.cc-row i::after{content:"";width:24px;height:24px;border-radius:50%;background:#fff}
.cc-row[aria-checked=true] i{background:var(--teal);justify-content:flex-end}
.cc-row:disabled{opacity:.5}
.cc-offline{margin:0 0 14px;padding:10px 12px;border-radius:10px;border:1px solid var(--amber);font-size:14px}
.cc-offline[hidden]{display:none}
.ui2.cc-withbar[data-place=other] .cc-bar{display:flex!important}
.cc-sub .cc-note{margin-left:auto;font-size:14px;color:var(--muted)}
.cc-bar .cc-ring{position:relative;flex:none;width:76px;height:76px;min-height:0;margin:-28px 0 0;border:5px solid #141413;border-radius:50%;background:var(--teal-bg);color:var(--fg)}
.cc-bar .cc-ring[hidden]{display:none}
.cc-bar .cc-ring svg{width:46px;height:46px}
.cc-bar .cc-ring[aria-expanded=true] svg{width:28px;height:28px}
.cc-ring b{position:absolute;right:-6px;top:-6px;min-width:25px;height:25px;padding:0 5px;border-radius:13px;background:var(--amber);color:#0b0b0b;font:700 14px/25px system-ui,sans-serif;text-align:center}
.ui2.cc-hasring[data-place=send] main{padding-bottom:calc(112px + env(safe-area-inset-bottom))}
.ui2.cc-hasring.cmp-typing[data-place=send] main{padding-bottom:0}
.cc-ringmenu{position:fixed;inset:0;z-index:4;display:grid;place-items:center;padding-bottom:calc(86px + env(safe-area-inset-bottom));background:rgba(8,8,8,.97)}
.cc-ringmenu[hidden]{display:none}
.cc-ringmenu>div{position:relative;width:min(320px,82vw);aspect-ratio:1;animation:cc-grow .28s ease-out}
.cc-ringmenu>div>svg{position:absolute;inset:0;width:100%;height:100%}
.cc-ringmenu button{position:absolute;width:26.25%;height:26.25%;transform:translate(-50%,-50%);display:grid;place-items:center;padding:0;border:5px solid #0b0b0b;border-radius:50%;background:var(--amber);color:#0b0b0b;cursor:pointer}
.cc-ringmenu button svg{width:50%;height:50%}
.cc-ringmenu p{position:absolute;inset:0;display:grid;place-content:center;margin:0 23%;text-align:center;color:var(--soft);font-size:14px;line-height:1.4;pointer-events:none}
.cc-ringmenu p b{font-size:21px;color:var(--fg)}
@keyframes cc-grow{from{transform:rotate(-50deg) scale(.7)}}
@media (prefers-reduced-motion:reduce){.cc-ringmenu>div{animation:none}}`;
  const PATHS = {
    pager: '<circle cx="12" cy="12" r="9"/><path d="M8.5 10.5h7M10 14h4"/>',
    circle: '<circle cx="12" cy="13" r="8"/><circle cx="12" cy="5" r="2.4" fill="currentColor"/>',
    devices: '<circle cx="9" cy="10" r="6"/><path d="M16.5 8.500H21V21h-7v-3.500M17.5 18h.01"/>',
    send: '<path d="M20.5 3.5L10.5 13.5M20.5 3.5L14.2 20.5L10.5 13.5L3.5 9.8z"/>',
    gear: '<path d="M19 10L21.7 10.5L21.7 13.5L19 14L18.4 15.5L19.9 17.8L17.8 19.9L15.5 18.4L14 19L13.5 21.7L10.5 21.7L10 19L8.5 18.4L6.2 19.9L4.1 17.8L5.6 15.5L5 14L2.3 13.5L2.3 10.5L5 10L5.6 8.5L4.1 6.2L6.2 4.1L8.5 5.6L10 5L10.5 2.3L13.5 2.3L14 5L15.5 5.6L17.8 4.1L19.9 6.2L18.4 8.5z"/><circle cx="12" cy="12" r="3"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    vault: '<rect x="3" y="3.5" width="18" height="16" rx="2.500"/><circle cx="12" cy="11.500" r="3.600"/><path d="M12 7.900V6.700M12 16.300v-1.200M8.400 11.500H7.200M16.800 11.500h-1.200M6.500 19.500V21M17.500 19.500V21"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    next: '<path d="M9 5l7 7-7 7"/>',
  };
  function icon(name) {
    const t = document.createElement('template');   // fixed markup from this file, never from outside
    t.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PATHS[name] + '</svg>';
    return t.content.firstChild;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // settings: the element that holds the cards with data-part.
  // onGo(place): the page switches to a tab, 'more' or a part, then calls sync(place).
  // groups(): [{ title, rows: [{ part, label, value?, note?, danger?, onClick?, toggle?: { on, set } }] }]
  // tabs: [[place, label]] of the bar, each with an icon in PATHS. direct: a part opened from a tab
  // goes back to that tab, not to the list. titles: { part: title } of parts that are not in the list.
  // parents: { part: place } parts that are not in the list "Mehr" and where back leads from them (or a
  // function of where it was opened, Patch 131); 'tab':
  // to the tab it was opened from, with the bar still there.
  // ring(): the places of the ring [{ place, label, icon, note, badge }], an empty one means no button.
  function create({ settings, onGo, groups, tabs = [['pager', T('Pager')], ['send', T('Senden')]], direct = false, titles = {}, parents = {}, ring = null }) {
    const isTab = (p) => tabs.some(([name]) => name === p);
    const html = document.documentElement;
    const main = document.querySelector('main');
    const header = main.querySelector('header');
    document.head.append(el('style', null, CSS));

    const gear = el('button', 'cc-shell cc-gear');
    gear.setAttribute('aria-label', T('Mehr: Einstellungen'));
    gear.append(icon('gear'));
    gear.addEventListener('click', () => onGo('more'));
    header.append(gear);

    const sub = el('div', 'cc-shell cc-sub');
    const back = el('button');
    back.setAttribute('aria-label', T('Zurück'));
    back.append(icon('back'));
    const title = el('h1');
    const subNote = el('span', 'cc-note');
    sub.append(back, title, subNote);
    header.after(sub);

    const offline = el('div', 'cc-offline', T('Keine Verbindung. Du siehst den letzten Stand.'));
    offline.setAttribute('role', 'status');
    offline.hidden = true;
    sub.after(offline);

    const menu = el('div', 'cc-shell cc-menu');
    settings.prepend(menu);

    const bar = el('nav', 'cc-shell cc-bar');
    bar.setAttribute('aria-label', T('Ansicht'));
    for (const [name, label] of tabs) {
      const b = el('button');
      const s = el('span');
      s.append(icon(name));
      b.dataset.place = name;
      b.append(s, label);
      b.addEventListener('click', () => onGo(name));
      bar.append(b);
    }
    document.body.append(bar);

    // ---------- The ring ----------
    const SPOTS = [[72, 36.860], [168, 36.860], [216, 120], [168, 203.140], [72, 203.140], [24, 120]];   // like the logo
    const LOGO = '<svg viewBox="0 0 240 240" aria-hidden="true"><circle cx="120" cy="120" r="88" fill="none" stroke="#5fd3a8" stroke-width="12"/>'
      + SPOTS.map(([x, y], i) => '<circle cx="' + (120 + (x - 120) * 0.917) + '" cy="' + (120 + (y - 120) * 0.917) + '" r="' + (i ? 20 : 28) + '" fill="' + (i ? '#5fd3a8' : '#EF9F27') + '"/>').join('') + '</svg>';
    const ringButton = el('button', 'cc-ring');
    ringButton.hidden = true;
    const ringMenu = el('div', 'cc-shell cc-ringmenu');
    ringMenu.hidden = true;
    let ringOpen = false;
    if (ring) {
      bar.insertBefore(ringButton, bar.children[Math.ceil(tabs.length / 2)] || null);
      document.body.append(ringMenu);
      ringButton.addEventListener('click', () => toggleRing(!ringOpen));
      ringMenu.addEventListener('click', (e) => { if (e.target === ringMenu) toggleRing(false); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ringOpen) { toggleRing(false); ringButton.focus(); } });
    }
    function toggleRing(on) {
      ringOpen = on;
      renderRing();
      if (on) ringMenu.querySelector('button').focus({ preventScroll: true });
    }
    function renderRing() {
      if (!ring) return;
      const items = ring().slice(0, 6);
      if (!items.length) ringOpen = false;
      ringButton.hidden = !items.length;
      html.classList.toggle('cc-hasring', items.length > 0);
      const badge = items.reduce((n, x) => n + (x.badge || 0), 0);
      ringButton.setAttribute('aria-expanded', String(ringOpen));
      ringButton.setAttribute('aria-label', ringOpen ? T('Ringmenü schließen') : badge ? T('Ringmenü öffnen, {0} offen', badge) : T('Ringmenü öffnen'));
      ringButton.innerHTML = ringOpen ? '' : LOGO;   // fixed markup from this file
      if (ringOpen) ringButton.append(icon('close'));
      else if (badge) ringButton.append(el('b', null, String(badge)));
      ringMenu.hidden = !ringOpen;
      if (!ringOpen) return;
      const at = (i) => [((SPOTS[i][0] - 120) * 0.92 + 120) / 2.4, ((SPOTS[i][1] - 120) * 0.92 + 120) / 2.4];
      const box = el('div');
      box.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="36.800" fill="none" stroke="#1D9E75" stroke-width="2.500"/>'
        + SPOTS.map((_, i) => i).slice(items.length).map((i) => '<circle cx="' + at(i)[0] + '" cy="' + at(i)[1] + '" r="7.500" fill="#0b0b0b" stroke="#5c5a52" stroke-width=".7" stroke-dasharray="1.600 1.600"/>').join('') + '</svg>';
      items.forEach((x, i) => {
        const b = el('button');
        b.style.left = at(i)[0] + '%'; b.style.top = at(i)[1] + '%';
        b.setAttribute('aria-label', x.label + (x.note ? ', ' + x.note : ''));
        b.append(icon(x.icon));
        b.addEventListener('click', () => { toggleRing(false); onGo(x.place); });
        box.append(b);
      });
      const text = el('p');
      text.append(el('b', null, items[0].label), items[0].note || '');
      box.append(text);
      ringMenu.replaceChildren(box);
    }

    let place = null;
    let before = tabs[0][0];   // where the gear was tapped
    let origin = 'more';       // where the open part goes back to
    const labels = new Map();
    back.addEventListener('click', () => onGo(place === 'more' ? before : origin));

    function renderMenu() {
      menu.replaceChildren();
      labels.clear();
      for (const g of groups()) {
        const rows = g.rows.filter(Boolean);
        if (!rows.length) continue;
        const list = el('div', 'cc-list');
        for (const r of rows) {
          const b = el('button', 'cc-row' + (r.danger ? ' danger' : '') + (r.note ? ' note' : ''));
          b.append(el('b', null, r.label));
          if (r.part) labels.set(r.part, r.label);
          if (r.toggle) {
            b.setAttribute('role', 'switch');
            b.setAttribute('aria-checked', String(r.toggle.on));
            b.append(el('i'));
            b.addEventListener('click', async () => { b.disabled = true; await r.toggle.set(!r.toggle.on); renderMenu(); });
          } else {
            if (r.note || r.value) b.append(el('small', null, r.note || r.value));
            b.append(icon('next'));
            b.addEventListener('click', () => (r.onClick ? r.onClick() : onGo(r.part)));
          }
          list.append(b);
        }
        const box = el('section');
        box.append(el('h2', null, g.title), list);
        menu.append(box);
      }
    }

    // What is on screen now; null: a view without the bar (joining, removed)
    function sync(next) {
      const moved = next !== place;
      const parent = typeof parents[next] === 'function' ? parents[next](place) : parents[next];
      if (moved) origin = direct && isTab(place) ? place : 'more';
      if (isTab(next)) before = next;
      if (moved && parent) origin = parent === 'tab' ? before : parent;
      if (ringOpen) toggleRing(false);
      place = next;
      html.dataset.place = next === null ? 'none' : isTab(next) ? next : 'other';
      for (const b of bar.children) {
        if (b.dataset.place === next) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      }
      html.classList.toggle('cc-withbar', parent === 'tab');
      subNote.textContent = '';
      if (html.dataset.place === 'other') renderMenu();
      menu.style.display = next === 'more' ? '' : 'none';
      title.textContent = next === 'more' ? T('Mehr') : labels.get(next) || titles[next] || '';
      for (const p of settings.querySelectorAll('[data-part]')) p.classList.toggle('on', p.dataset.part === next);
      if (moved) root.scrollTo(0, 0);
    }

    const api = {
      // Only sending, no bar and no gear: a guest (send page)
      alone(on) { html.classList.toggle('cc-alone', on); },
      sync,
      get place() { return place; },
      // The number at the ring and what stands in it
      ring: renderRing,
      // Headline and the small text beside it, for a part whose name changes
      headline(text, note = '') { title.textContent = text; subNote.textContent = note; },
      refresh() { if (place === 'more') renderMenu(); },
      dot(on) {
        const d = gear.querySelector('.cc-dot');
        if (on && !d) gear.append(el('span', 'cc-dot'));
        if (!on && d) d.remove();
        gear.setAttribute('aria-label', on ? T('Mehr: Einstellungen, es gibt etwas Neues') : T('Mehr: Einstellungen'));
      },
      offline(on) { offline.hidden = !on; },
    };
    return api;
  }

  root.Shell = { create };
})(typeof self !== 'undefined' ? self : this);
