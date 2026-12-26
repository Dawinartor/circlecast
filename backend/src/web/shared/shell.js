// The new look of the app and the pager's send page (Patch 95, add-on "ui", per circle): a bar with
// "Pager" and "Senden" at the bottom, everything else behind the gear as one short list ("Mehr").
// Both pages keep their own cards; the shell only decides which one is on screen. While the add-on
// is off nothing changes: every rule below hangs on the class "ui2" of <html>.
//   A page marks its settings cards with data-part="…"; "Mehr" lists them, a tap shows one alone.
//   A card with data-part="" never shows in the new look (its action is a line in the list).
(function (root) {
  'use strict';
  const CSS = `
.cc-shell{display:none}
.chip-to{color:var(--muted);font-size:14px;align-self:center}
html.ui2{color-scheme:dark;--bg:#0b0b0b;--fg:#f1efe8;--muted:#a5a298;--soft:#c8c5bc;--card:#1a1a19;--line:#2c2c2a;--teal-fg:#5fd3a8;--teal-bg:#0f3b2e;--err-bg:#3a1515;--idea-fg:#c7b0f7;--idea-bg:#2b2147}
.ui2 .old-ui,.ui2 [data-part]{display:none!important}
.ui2 [data-part].on:not(.hidden):not([hidden]){display:block!important;margin-top:0}
.ui2 [data-part].on>h2:first-child{display:none}
.ui2 [data-part] .fold{pointer-events:none}
.ui2 [data-part] .fold svg,.ui2 [data-part] .fold strong{display:none}
.ui2 [data-part] .fold+*{display:block!important}
.ui2 .chips{align-items:center}
.ui2 .chip{min-height:36px}
.ui2 .chip.own{padding:4px 12px}
.ui2 .chip.add{min-height:44px;padding:4px 14px;color:var(--fg)}
.ui2 main{padding-bottom:calc(110px + env(safe-area-inset-bottom))}
.ui2 main>header{margin-bottom:14px}
.ui2 .pager{width:min(66vw,260px);height:min(66vw,260px);margin-top:18px}
.ui2[data-place=other] main>header,.ui2[data-place=other] .cc-bar,.ui2[data-place=none] .cc-bar,.ui2[data-place=none] .cc-gear{display:none!important}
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
.cc-list,.ov-card{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
.cc-row{width:100%;min-height:54px;display:flex;align-items:center;gap:10px;padding:0 16px;border:0;border-radius:0;background:transparent;color:var(--fg);font:16px system-ui,sans-serif;text-align:left;cursor:pointer}
.cc-row+.cc-row,.ov-row+.ov-row{border-top:1px solid var(--line)}
.cc-row b{flex:1;font-weight:400}
.cc-row small{font-size:14px;color:var(--muted)}
.cc-row.note small{color:var(--amber);font-weight:600}
.cc-row.danger b{color:var(--err)}
.cc-row svg{width:18px;height:18px;color:var(--muted);flex:none}
.cc-row i{flex:none;width:52px;height:30px;padding:3px;border-radius:99px;background:#55534c;display:flex}
.cc-row i::after{content:"";width:24px;height:24px;border-radius:50%;background:#fff}
.cc-row[aria-checked=true] i{background:var(--teal);justify-content:flex-end}
.cc-row:disabled{opacity:.5}
.ui2 .cc-circles{display:block;margin-top:34px}
.ov-title{margin:0 0 8px 4px;font-size:14px;font-weight:600;color:var(--muted)}
.ov-row{width:100%;min-height:64px;display:flex;align-items:center;gap:12px;padding:10px 16px;border:0;border-radius:0;background:transparent;color:var(--fg);text-align:left;cursor:pointer;font:600 16px system-ui,sans-serif}
.ov-name{flex:1;min-width:0;overflow-wrap:anywhere}
.ov-name small{display:block;margin-top:3px;font-size:13px;font-weight:400;color:var(--muted)}
.ov-wait{color:var(--amber)}
.ov-dots{display:flex;gap:6px}
.ov-dots i{width:12px;height:12px;border-radius:50%;background:#3a3a36}
.ov-bar{display:flex;gap:2px;width:96px;height:10px;border-radius:5px;overflow:hidden}
.ov-bar i{background:#3a3a36}
.ov-dots .sent,.ov-bar .sent{background:var(--c)}
.ov-dots .wait{background:transparent;border:3px solid var(--amber)}
.ov-bar .wait{background:var(--amber)}
.cc-offline{margin:0 0 14px;padding:10px 12px;border-radius:10px;border:1px solid var(--amber);font-size:14px}
.cc-offline[hidden]{display:none}`;
  const PATHS = {
    pager: '<circle cx="12" cy="12" r="9"/><path d="M8.5 10.5h7M10 14h4"/>',
    send: '<path d="M20.5 3.5L10.5 13.5M20.5 3.5L14.2 20.5L10.5 13.5L3.5 9.8z"/>',
    gear: '<path d="M19 10L21.7 10.5L21.7 13.5L19 14L18.4 15.5L19.9 17.8L17.8 19.9L15.5 18.4L14 19L13.5 21.7L10.5 21.7L10 19L8.5 18.4L6.2 19.9L4.1 17.8L5.6 15.5L5 14L2.3 13.5L2.3 10.5L5 10L5.6 8.5L4.1 6.2L6.2 4.1L8.5 5.6L10 5L10.5 2.3L13.5 2.3L14 5L15.5 5.6L17.8 4.1L19.9 6.2L18.4 8.5z"/><circle cx="12" cy="12" r="3"/>',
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

  // settings: the element that holds the cards with data-part. circlesAfter: the overview goes behind it.
  // onGo(place): the page switches to 'pager', 'send', 'more' or a part, then calls sync(place).
  // groups(): [{ title, rows: [{ part, label, value?, note?, danger?, onClick?, toggle?: { on, set } }] }]
  function create({ settings, circlesAfter, onGo, groups }) {
    const html = document.documentElement;
    const main = document.querySelector('main');
    const header = main.querySelector('header');
    document.head.append(el('style', null, CSS));

    const gear = el('button', 'cc-shell cc-gear');
    gear.setAttribute('aria-label', 'Mehr: Einstellungen');
    gear.append(icon('gear'));
    gear.addEventListener('click', () => onGo('more'));
    header.append(gear);

    const sub = el('div', 'cc-shell cc-sub');
    const back = el('button');
    back.setAttribute('aria-label', 'Zurück');
    back.append(icon('back'));
    const title = el('h1');
    sub.append(back, title);
    header.after(sub);

    const offline = el('div', 'cc-offline', 'Keine Verbindung. Du siehst den letzten Stand.');
    offline.setAttribute('role', 'status');
    offline.hidden = true;
    sub.after(offline);

    const menu = el('div', 'cc-shell cc-menu');
    settings.prepend(menu);
    const circles = el('div', 'cc-shell cc-circles');
    circlesAfter.after(circles);

    const bar = el('nav', 'cc-shell cc-bar');
    bar.setAttribute('aria-label', 'Ansicht');
    for (const [name, label] of [['pager', 'Pager'], ['send', 'Senden']]) {
      const b = el('button');
      const s = el('span');
      s.append(icon(name));
      b.dataset.place = name;
      b.append(s, label);
      b.addEventListener('click', () => onGo(name));
      bar.append(b);
    }
    document.body.append(bar);

    let place = null;
    let before = 'pager';   // where the gear was tapped
    const labels = new Map();
    back.addEventListener('click', () => onGo(place === 'more' ? before : 'more'));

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

    // What is on screen now; null: a view without the bar (joining, removed, a guest)
    function sync(next) {
      const moved = next !== place;
      if (next === 'pager' || next === 'send') before = next;
      place = next;
      html.dataset.place = next === null ? 'none' : ['pager', 'send'].includes(next) ? next : 'other';
      if (!api.on) return;
      for (const b of bar.children) {
        if (b.dataset.place === next) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      }
      if (html.dataset.place === 'other') renderMenu();
      menu.style.display = next === 'more' ? '' : 'none';
      title.textContent = next === 'more' ? 'Mehr' : labels.get(next) || '';
      for (const p of settings.querySelectorAll('[data-part]')) p.classList.toggle('on', p.dataset.part === next);
      if (moved) root.scrollTo(0, 0);
    }

    const api = {
      on: html.classList.contains('ui2'),
      // Turns the look on or off (status.addons.ui). Returns true if that changed something.
      enable(on) {
        if (on === api.on) return false;
        api.on = on;
        html.classList.toggle('ui2', on);
        return true;
      },
      sync,
      get place() { return place; },
      refresh() { if (api.on && place === 'more') renderMenu(); },
      dot(on) {
        const d = gear.querySelector('.cc-dot');
        if (on && !d) gear.append(el('span', 'cc-dot'));
        if (!on && d) d.remove();
        gear.setAttribute('aria-label', on ? 'Mehr: Einstellungen, es gibt etwas Neues' : 'Mehr: Einstellungen');
      },
      circles(status, onPick) { root.Overview.render(circles, api.on ? root.Overview.items(status) : [], onPick); },
      offline(on) { offline.hidden = !on; },
    };
    return api;
  }

  root.Shell = { create };
})(typeof self !== 'undefined' ? self : this);
