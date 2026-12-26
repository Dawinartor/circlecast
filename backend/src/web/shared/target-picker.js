// The "@" choice on screen (Patch 89, shared with the app since Patch 92): chips before the text,
// the list of circles while it is open, and the cards of the waiting copies of a send into
// several circles. The rules (what "Alle anderen" means, limits, texts) are in send-choice.js.
// Used by the pager's send page (functions/page.js) and the app (web/app/app.js); both bring the
// CSS for .chips/.chip/.menu and the cards.
(function (root) {
  'use strict';
  const C = root.SendChoice;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // chips, menu: the two containers. onChange(): something changed, render again.
  // onDone(): the list was closed with "Fertig" (the page puts the focus back into the text).
  function create({ chips, menu, onChange, onDone }) {
    let chosen = [];   // circle IDs; [] = home circle only, as before
    let open = false;

    // targets: from the status ([] or null: this device writes only into its home circle).
    // image: a picture is being sent; there is no "@" to type, so a button opens the list.
    // always (new look, Patch 95): "An <own circle>  + Circle" is there from the start, no "@" needed.
    function render(targets, { image = false, always = false } = {}) {
      const t = targets && targets.length > 1 ? targets : null;
      if (!t) { chosen = []; open = false; }
      chosen = t ? chosen.filter((id) => t.some((x) => x.id === id)) : [];
      chips.replaceChildren();
      if (t && always) {
        chips.append(el('span', 'chip-to', 'An'));
        const home = t.find((x) => x.home);
        if (!chosen.length && home) {
          const own = el('span', 'chip own', C.label(home));
          if (home.color) own.style.setProperty('--c', home.color);
          chips.append(own);
        }
      }
      for (const id of chosen) {
        const target = t.find((x) => x.id === id);
        const chip = el('button', 'chip', C.label(target));
        if (target.color) chip.style.setProperty('--c', target.color);
        chip.title = target.name + ' entfernen';
        chip.append(el('span', null, '×'));
        chip.addEventListener('click', () => { chosen = chosen.filter((x) => x !== id); onChange(); });
        chips.append(chip);
      }
      const withButton = chosen.length || (t && (image || always));
      if (withButton && !open) {
        const add = el('button', 'chip add', '+ Circle');
        add.addEventListener('click', () => { open = true; onChange(); });
        chips.append(add);
      }
      chips.classList.toggle('hidden', !withButton);
      menu.classList.toggle('hidden', !(t && open));
      if (!(t && open)) return;
      // One line per circle with what is left today (Patch 91); the shortcuts only from three circles on
      const option = (cls, pick, parts, pressed) => {
        const b = el('button', cls);
        b.append(...parts);
        b.setAttribute('aria-pressed', String(pressed));
        b.addEventListener('click', () => { chosen = always ? C.chooseHome(chosen, pick, t) : C.choose(chosen, pick, t); onChange(); });
        return b;
      };
      const top = el('div', 'top');
      top.append(el('b', null, 'An welche Circles?'));
      if (t.length > 2) {
        const short = C.shortcut(chosen, t);
        top.append(option('opt', 'others', ['Alle anderen'], short === 'others'), option('opt', 'all', ['Alle'], short === 'all'));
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
        const row = option('target', x.id, [el('span', 'swatch'), name, check], chosen.includes(x.id) || (always && !chosen.length && x.home));
        if (x.color) row.style.setProperty('--c', x.color);
        menu.append(row);
      }
      const foot = el('div', 'foot');
      const done = el('button', 'done', chosen.length || always ? 'Fertig' : 'Ohne Auswahl: nur an deinen Circle');
      done.addEventListener('click', () => { open = false; onChange(); if (onDone) onDone(); });
      foot.append(done);
      menu.append(foot);
    }

    return {
      render,
      get chosen() { return chosen; },
      get open() { return open; },
      openList() { open = true; },
      // One circle from the list on the tab "Pager"; its own circle is the choice without any chip
      pick(id, targets) { chosen = (targets || []).some((x) => x.id === id && !x.home) ? [id] : []; open = false; },
      close() { open = false; },
      reset() { chosen = []; open = false; },
    };
  }

  // One card per send into several circles: the place in each circle, "Zurückziehen" takes back
  // every copy still waiting. withdraw(sendId) does the call and renders again.
  function renderCopies(container, copies, withdraw) {
    for (const g of C.groups(copies || [])) {
      const card = el('div', 'card mine');
      const head = el('div', 'head');
      const title = el('b', 'line');
      title.append(el('span', 'dot'), g.copies.length === 1 ? 'Wartet in ' + C.label(g.copies[0]) : 'Wartet in ' + g.copies.length + ' Circles');
      const back = el('button', 'place', 'Zurückziehen');
      back.addEventListener('click', async () => {
        if (!confirm('Alle noch wartenden Kopien dieser Nachricht zurückziehen?')) return;
        back.disabled = true;
        await withdraw(g.sendId);
      });
      head.append(title, back);
      card.append(head, el('span', 'quote', g.copies[0].image ? 'Dein Bild' : '„' + g.text + '“'), el('div', 'copy-tags', C.statusLine(g.copies, g.sendId)));
      container.append(card);
    }
  }

  root.TargetPicker = { create, renderCopies };
})(typeof self !== 'undefined' ? self : this);
