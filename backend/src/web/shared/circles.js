// "Deine Circles" and "Circle beitreten" (Patch 116) for the app and the pager's send page: a device
// in several circles. Fills the page's two cards; the PIN comes from the other circle's moderator.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const CSS = `
.ci-list{border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--card)}
.ci-row{display:flex;align-items:center;gap:12px;min-height:66px;padding:8px 4px 8px 16px}
.ci-row+.ci-row{border-top:1px solid var(--line)}
.ci-row i{flex:none;width:12px;height:12px;border-radius:50%;background:var(--muted)}
.ci-row div{flex:1;min-width:0;overflow-wrap:anywhere}
.ci-row b{display:block;font-size:16px}
.ci-row small{font-size:14px;color:var(--muted)}
.ci-row button{flex:none;width:98px;min-height:48px;padding:0;border:0;background:transparent;color:var(--err);font:600 15px system-ui,sans-serif;cursor:pointer}
.ci-row button:disabled{opacity:.5}
.ci-more{margin-top:16px}
.ui2 .ci-row button,.ui2 .ci-join p.bad,.ui2 .ci-said.bad{color:#ff8d88}
.ci-said{margin:14px 0 0;min-height:21px;text-align:center;font-size:14px;line-height:21px;color:var(--teal-fg)}
.ci-said.bad{background:none;color:var(--err)}
.ci-join label{display:block;margin:0 0 16px;text-align:center;font-size:16px;color:var(--soft)}
.ci-join input{display:block;width:100%;height:76px;margin:0 0 16px;padding:0 0 0 12px;border:1px solid var(--line);border-radius:18px;background:var(--bg);color:var(--fg);text-align:center;font:600 36px "JetBrains Mono",ui-monospace,monospace;letter-spacing:12px}
.ui2 .ci-join{padding-top:14px}
.ci-join p{margin:14px 0 0;min-height:42px;text-align:center;font-size:14px;line-height:21px;color:var(--muted)}
.ci-join p.bad{background:none;color:var(--err)}
.ci-ask{width:100%;max-width:440px;margin:auto auto 0;padding:26px 18px calc(22px + env(safe-area-inset-bottom));border:1px solid var(--line);border-bottom:0;border-radius:20px 20px 0 0;background:var(--card);color:var(--fg);text-align:center}
.ci-ask::backdrop{background:rgba(0,0,0,.6)}
.ci-ask h2{margin:14px 0 6px;font-size:22px;overflow-wrap:anywhere}
.ci-ask p{margin:0 auto 20px;max-width:310px;font-size:16px;color:var(--soft)}
.ci-ask>div{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ci-ask button{min-height:50px;border:1px solid var(--line);border-radius:14px;background:transparent;color:var(--fg);font:600 16px system-ui,sans-serif;cursor:pointer}
.ci-ask button.go{border:0;background:var(--teal);color:#fff}
.ci-ask button:disabled{opacity:.5}
.ui2 .ci-card.on{background:none!important;border:0!important;padding:0!important}`;
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const HOME = T('Dein eigener Circle bleibt, wie er ist.');
  const NO_NET = T('Keine Verbindung. Bitte gleich nochmal versuchen.');
  const colorOf = (c) => (/^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color : '#1D9E75');
  // What stands below a circle's name
  const roleOf = (c) => (c.home ? T('Dein Heimat-Circle') : c.write ? T('Lesen und schreiben') : T('Nur lesen'));

  // The logo's ring in the circle's colour
  function ring(color) {
    const dots = [[168, 36.86], [216, 120], [168, 203.14], [72, 203.14], [24, 120]];
    const t = document.createElement('template');   // fixed markup, the colour is checked above
    t.innerHTML = '<svg width="112" height="112" viewBox="-4 -4 248 248" aria-hidden="true"><circle cx="120" cy="120" r="96" fill="none" stroke="' + color + '" stroke-width="7"/><circle cx="72" cy="36.86" r="22" fill="#EF9F27"/>'
      + dots.map(([x, y]) => '<circle cx="' + x + '" cy="' + y + '" r="16" fill="' + color + '"/>').join('') + '</svg>';
    return t.content.firstChild;
  }

  // list, join: the two cards. call(path, body) -> { ok, data }. onChange(circles, joined): the
  // page keeps the new list; after joining it shows the first card. openJoin(): goes to the second card.
  function create({ list, join, call, onChange, openJoin }) {
    document.head.append(el('style', null, CSS));
    for (const c of [list, join]) c.classList.add('ci-card');

    // ---------- Deine Circles ----------
    const box = el('div', 'ci-list');
    const more = el('button', 'primary ci-more', T('Circle beitreten'));
    more.type = 'button';
    more.addEventListener('click', openJoin);
    const said = el('p', 'ci-said');   // keeps its room, so nothing jumps when it speaks
    said.setAttribute('role', 'status');
    let quiet = null;
    function tell(text, bad) {
      said.textContent = text; said.classList.toggle('bad', !!bad);
      clearTimeout(quiet);
      quiet = setTimeout(() => { said.textContent = ''; }, 8000);
    }
    list.append(box, more, said);
    let shown = '';     // what is on screen: the refresh every minute doesn't reset "Wirklich?"
    let current = [];

    function row(c) {
      const r = el('div', 'ci-row');
      const dot = el('i');
      dot.style.background = colorOf(c);
      const text = el('div');
      text.append(el('b', null, c.id === '*' ? T(c.name) : c.name), el('small', null, roleOf(c)));
      r.append(dot, text);
      if (!c.leave) return r;
      const b = el('button', null, T('Verlassen'));
      b.type = 'button';
      b.setAttribute('aria-label', T('{0} verlassen', c.name));
      let sure = false;
      const reset = () => { sure = false; b.textContent = T('Verlassen'); b.setAttribute('aria-label', T('{0} verlassen', c.name)); };
      b.addEventListener('blur', reset);
      b.addEventListener('click', async () => {
        if (!sure) { sure = true; b.textContent = T('Wirklich?'); b.setAttribute('aria-label', T('{0} wirklich verlassen?', c.name)); b.focus(); return; }
        b.disabled = true;
        const { ok, data } = await call('device/leave-circle', { circleId: c.id }).catch(() => ({ ok: false, data: { error: NO_NET } }));
        b.disabled = false;
        reset();
        tell(ok ? T('Du bist nicht mehr in „{0}“.', c.name) : (data && data.error) || T('Verlassen fehlgeschlagen.'), !ok);
        if (ok) onChange(data.circles, false);
      });
      r.append(b);
      return r;
    }

    // ---------- Circle beitreten ----------
    const form = el('form', 'ci-join');
    const label = el('label', null, T('PIN vom Moderator des anderen Circles'));
    const pin = el('input');
    pin.id = label.htmlFor = 'circlePin';
    pin.inputMode = 'numeric'; pin.autocomplete = 'one-time-code'; pin.placeholder = '000000';
    const next = el('button', 'primary', T('Weiter'));
    const note = el('p', null, HOME);
    note.setAttribute('role', 'status');
    form.append(label, pin, next, note);
    join.append(form);
    let busy = false;
    const say = (error) => { note.textContent = error || HOME; note.classList.toggle('bad', !!error); };
    const lock = () => { next.disabled = busy || pin.value.length !== 6; };
    pin.addEventListener('input', () => {
      const v = pin.value.replace(/\D/g, '').slice(0, 6);
      if (v !== pin.value) pin.value = v;
      say(''); lock();
    });
    lock();

    const ask = el('dialog', 'ci-ask');
    ask.setAttribute('aria-labelledby', 'circleAskName');
    ask.addEventListener('click', (e) => { if (e.target === ask) ask.close(); });
    document.body.append(ask);
    async function send(body) {
      busy = true; lock();
      const r = await call('device/join', { pin: pin.value, ...body }).catch(() => ({ ok: false, data: { error: NO_NET } }));
      busy = false; lock();
      if (!r.ok) say((r.data && r.data.error) || T('Beitreten fehlgeschlagen.'));
      return r;
    }
    // First look which circle it is, then join
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (next.disabled) return;
      pin.blur();
      const { ok, data } = await send();
      if (!ok) return;
      const name = el('h2', null, data.circle.name);
      name.id = 'circleAskName';
      const no = el('button', null, T('Abbrechen')), yes = el('button', 'go', T('Beitreten'));
      no.type = yes.type = 'button';
      no.addEventListener('click', () => ask.close());
      yes.addEventListener('click', async () => {
        yes.disabled = no.disabled = true;
        const done = await send({ confirm: true });
        ask.close();
        if (!done.ok) return;
        pin.value = ''; lock();
        tell(T('Du bist jetzt auch in „{0}“.', data.circle.name));
        onChange(done.data.circles, true);
      });
      const buttons = el('div');
      buttons.append(no, yes);
      ask.replaceChildren(ring(colorOf(data.circle)), name,
        el('p', null, T('{0} Der Moderator sieht den Namen deines Geräts.', data.write ? T('Du liest mit und kannst hineinschreiben.') : T('Du liest mit, schreiben kannst du dort nicht.'))), buttons);
      ask.showModal();
    });

    return {
      // circles: status.circles; canJoin: the add-on is on. Returns { list, join }: which cards count
      render(circles, canJoin) {
        current = circles || [];
        const any = current.length > 1 || (canJoin && current.length > 0);
        list.classList.toggle('hidden', !any);
        join.classList.toggle('hidden', !canJoin);
        more.classList.toggle('hidden', !canJoin);
        const key = JSON.stringify(current);
        if (key !== shown) { shown = key; box.replaceChildren(...current.map(row)); }
        return { list: any, join: !!canJoin };
      },
    };
  }

  const api = { create, roleOf, colorOf };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Circles = api;
})(typeof self !== 'undefined' ? self : this);
