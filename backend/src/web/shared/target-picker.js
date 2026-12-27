// The "@" choice on screen (Patch 89, shared with the app since Patch 92): the list of
// circles while it is open. The rules (what "Alle anderen" means, limits, texts) are in send-choice.js.
// Used by the pager's send page (functions/page.js) and the app (web/app/app.js); both bring the
// CSS for .menu; the button that opens it is in composer.js.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const C = root.SendChoice;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // menu: the container of the list. onChange(): something changed, render again.
  function create({ menu, onChange }) {
    let chosen = [];   // circle IDs; [] = home circle only, as before
    let open = false;

    // targets: from the status ([] or null: this device writes only into its home circle).
    function render(targets) {
      const t = targets && targets.length > 1 ? targets : null;
      if (!t) { chosen = []; open = false; }
      chosen = t ? chosen.filter((id) => t.some((x) => x.id === id)) : [];
      menu.classList.toggle('hidden', !(t && open));
      if (!(t && open)) return;
      // One line per circle with what is left today (Patch 91); the shortcuts only from three circles on
      const option = (cls, pick, parts, pressed) => {
        const b = el('button', cls);
        b.append(...parts);
        b.setAttribute('aria-pressed', String(pressed));
        b.addEventListener('click', () => { chosen = C.chooseHome(chosen, pick, t); onChange(); });
        return b;
      };
      const top = el('div', 'top');
      top.append(el('b', null, T('An welche Circles?')));
      if (t.length > 2) {
        const short = C.shortcut(chosen, t);
        top.append(option('opt', 'others', [T('Alle anderen')], short === 'others'), option('opt', 'all', [T('Alle')], short === 'all'));
      }
      menu.replaceChildren(top);
      for (const x of t) {
        const name = el('span', 'name', x.name);
        name.append(el('small', null, C.note(x)));
        const check = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        check.setAttribute('viewBox', '0 0 24 24'); check.setAttribute('class', 'check'); check.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M5 12.5l4.5 4.5L19 7.5');
        check.append(path);
        const row = option('target', x.id, [el('span', 'swatch'), name, check], chosen.includes(x.id) || (!chosen.length && x.home));
        if (x.color) row.style.setProperty('--c', x.color);
        menu.append(row);
      }
      const foot = el('div', 'foot');
      const done = el('button', 'done', T('Fertig'));
      done.addEventListener('click', () => { open = false; onChange(); });
      foot.append(done);
      menu.append(foot);
    }

    return {
      render,
      get chosen() { return chosen; },
      get open() { return open; },
      openList() { open = true; },
      // One circle from the list on the tab "Pager"; its own circle is the empty choice
      pick(id, targets) { chosen = (targets || []).some((x) => x.id === id && !x.home) ? [id] : []; open = false; },
      close() { open = false; },
      reset() { chosen = []; open = false; },
    };
  }

  root.TargetPicker = { create };
})(typeof self !== 'undefined' ? self : this);
