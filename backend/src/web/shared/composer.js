// "Senden" (Patch 104): the round display is the stage and shows live
// what is being written or the photo to be moved; under it one line, at the bottom one bar with
// camera, text field and send button like in a messenger. No switch between text and picture.
// Nothing here knows the backend: the app and the pager's send page keep their own elements
// (text field, preview, photo editor, send button) and logic; the composer takes those elements
// into its layout.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const CSS = `
.ui2[data-place=send] main,.ui2[data-place=send] #app{display:flex;flex-direction:column}
.ui2[data-place=send] main{height:100vh;height:100dvh;min-height:540px;padding-bottom:calc(88px + env(safe-area-inset-bottom))}
.ui2.cc-alone[data-place=send] main{padding-bottom:calc(10px + env(safe-area-inset-bottom))}
.ui2[data-place=send] #app{flex:1;min-height:0}
.ui2 .cmp:not(.hidden){flex:1;display:flex;flex-direction:column;min-height:0}
.ui2 .cmp-to:not([hidden]){display:flex;align-items:center;gap:8px;color:var(--muted);font-size:15px}
.cmp-to button{min-width:0;min-height:44px;display:flex;align-items:center;gap:9px;padding:0 14px;border:1px solid var(--line);border-radius:99px;background:var(--card);color:var(--fg);font:600 15px system-ui,sans-serif;cursor:pointer}
.cmp-to i{flex:none;width:10px;height:10px;border-radius:50%;background:var(--c,var(--teal))}
.cmp-to i+i{margin-left:-4px}
.cmp-to span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cmp-to svg{flex:none;width:14px;height:14px;color:var(--muted)}
.ui2 .cmp-stage{flex:1;min-height:190px;display:grid;place-items:center;container-type:size}
.cmp-round{position:relative;width:230px;height:230px;width:min(100cqw - 24px,100cqh - 24px,304px);height:min(100cqw - 24px,100cqh - 24px,304px);border-radius:50%;background:#000;box-shadow:0 0 0 1px #3a3a37,0 0 0 9px #161615}
.cmp-round #previewBox{margin:0;position:absolute;inset:0}
.cmp-round #previewBox canvas{display:block;width:100%;height:100%}
.cmp-round #previewNote{display:none}
.cmp-round #imagePart{margin:0;position:absolute;inset:0}
.cmp-round .ie,.cmp-round .ie-work{display:contents}
.cmp-round .ie-preview,.cmp-round .ie-pick,.cmp-round .ie-msg{display:none!important}
.cmp-round .ie-stage{position:absolute;inset:0;width:100%;height:100%;border-radius:50%}
.cmp-ghost{position:absolute;inset:0;display:grid;place-items:center;padding:0 40px;text-align:center;color:var(--muted);font-size:15px;pointer-events:none}
.cmp-ghost[hidden],.cmp-x[hidden]{display:none}
.cmp-x{position:absolute;right:2px;top:2px;width:44px;height:44px;display:grid;place-items:center;padding:0;border:1px solid #3a3a37;border-radius:50%;background:var(--card);color:var(--fg);cursor:pointer}
.cmp-x svg{width:18px;height:18px}
.ui2 .cmp-note{display:block;min-height:40px;padding:2px 8px;text-align:center;font-size:14px;line-height:1.35;color:var(--muted)}
/* The lock of a secret message (Patch 134, vault-view.js) sits on the lower edge of the display */
.cmp-locked .cmp-round{width:min(100cqw - 24px,100cqh - 54px,304px);height:min(100cqw - 24px,100cqh - 54px,304px);margin-bottom:30px}
.cmp-lock{position:absolute;left:50%;bottom:-32px;width:72px;height:72px;margin-left:-36px;display:grid;place-items:center;padding:0;border:6px solid var(--bg);border-radius:50%;background:#1f1f1d;color:var(--amber);box-shadow:inset 0 0 0 2px #6b5228;cursor:pointer}
.cmp-lock[hidden],.cmp-setup[hidden]{display:none}
.cmp-lock svg{width:32px;height:32px}
.cmp-lock[aria-checked=true]{background:var(--amber);color:#0b0b0b;box-shadow:inset 0 0 0 2px var(--amber)}
.cmp-lock:disabled{color:var(--muted);box-shadow:inset 0 0 0 2px #45443f;cursor:default}
.cmp-setup{width:100%;min-height:64px;margin:0 0 10px;padding:8px 16px;display:flex;align-items:center;gap:14px;border:1px solid #33332f;border-radius:14px;background:var(--card);color:var(--fg);font:15px/1.4 system-ui,sans-serif;text-align:left;cursor:pointer}
.cmp-setup i{flex:none;width:7px;height:32px;margin-right:-10px;border-radius:4px;background:var(--c);box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
.cmp-setup span{flex:1;min-width:0;margin-left:10px;color:var(--muted)}
.cmp-setup span b{display:block;color:var(--fg)}
.cmp-setup em{font-style:normal;font-weight:600;color:var(--teal-fg)}
.cmp-secret .cmp-bar textarea,.cmp-secret .cmp-bar textarea:focus{border-color:var(--amber)}
.cmp-secret .cmp-bar #send:not(:disabled){background:var(--amber);color:#0b0b0b}
.ui2.cmp-typing .cmp-setup{display:none}
.cmp-note.warn{color:var(--amber)}
.cmp-note.bad{color:#ff8d88}
.ui2 .cmp .msg{margin:0 0 10px}
.ui2 .cmp-bar{display:flex;align-items:flex-end;gap:8px;padding-bottom:4px}
.cmp-bar .cmp-photo,.cmp-bar #send{flex:none;width:48px;height:48px;display:grid;place-items:center;padding:0;border:0;border-radius:50%;cursor:pointer}
.cmp-bar .cmp-photo{background:var(--card);color:var(--teal-fg)}
.cmp-bar .cmp-photo[hidden]{display:none}
.cmp-bar svg{width:24px;height:24px}
.cmp-bar #send{background:var(--teal);color:#06110d}
.cmp-bar #send:disabled{background:var(--card);color:var(--muted);opacity:1}
.cmp-bar #textPart{flex:1;min-width:0}
.cmp-bar textarea{display:block;height:48px;max-height:116px;padding:12px 48px 10px 18px;border-radius:24px;font:16px/1.5 "CircleCast Emoji",system-ui,sans-serif}
.cmp-bar textarea:focus{outline:none;border-color:var(--teal)}
.cmp-bar .emoji-toggle{bottom:5px}
.cmp-bar .emoji-pop{top:auto;bottom:calc(100% + 10px)}
.cmp-bar .ie-zoom{flex:1;min-width:0;height:48px;padding:0 16px;border:1px solid var(--line);border-radius:24px;background:var(--card);font-size:0}
.cmp-bar .ie-zoom::before{content:"–"}.cmp-bar .ie-zoom::after{content:"+"}
.cmp-bar .ie-zoom::before,.cmp-bar .ie-zoom::after{font:600 20px system-ui,sans-serif;color:var(--muted)}
.cmp-bar .ie-zoom[hidden]{display:none}
.ui2 .cmp .menu:not(.hidden){position:fixed;left:0;right:0;bottom:0;z-index:9;max-width:440px;max-height:86vh;margin:0 auto;overflow:auto;border-radius:20px 20px 0 0;border-width:1px 0 0;padding-bottom:env(safe-area-inset-bottom);box-shadow:0 0 0 200vmax rgba(0,0,0,.6)}
.ui2 .cmp .menu .top b{font-size:17px}
.ui2 .cmp .menu button.target{background:transparent}
.ui2 .cmp .menu .check{box-sizing:border-box;width:26px;height:26px;padding:4px;border:2px solid #5a5852;border-radius:50%;visibility:visible;stroke:transparent}
.ui2 .cmp .menu [aria-pressed=true] .check{border-color:var(--teal);background:var(--teal);stroke:#06110d}
.ui2 .cmp .menu .done{min-height:50px;border:0;background:var(--teal);color:#06110d;font-size:16px}
/* The keyboard is open: everything fits into what is left of the screen */
.ui2.cmp-typing .cc-bar{display:none}
.ui2.cmp-typing .cmp:not(.hidden){position:fixed;left:0;right:0;top:var(--vt,0);height:var(--vh,100%);z-index:4;max-width:440px;min-height:0;margin:0 auto;padding:8px 12px;background:var(--bg)}
.ui2.cmp-typing .cmp-stage{min-height:0}
.ui2.cmp-typing .cmp-note{min-height:22px}
@media (max-height:620px){.ui2[data-place=send] main{min-height:440px}.ui2 .cmp-stage{min-height:120px}}`;
  const PATHS = {
    photo: '<path d="M3.5 7.5h4L9.1 5h5.8l1.6 2.5h4V19h-17z"/><circle cx="12" cy="13" r="3.6"/>',
    send: '<path d="M4 4.5L21 12L4 19.5L7 12zM7 12h7"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
  };
  function icon(name) {
    const t = document.createElement('template');   // fixed markup from this file, never from outside
    t.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + PATHS[name] + '</svg>';
    return t.content.firstChild;
  }
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // The one line under the display. Pure, shared with the backend tests.
  // image/photo: a picture is chosen; busy: it is being cut; n, max: characters; unfit: why the
  // text can't be shown; block: why it can't be sent now; left: "Heute noch 2 Nachrichten"
  // secret: a line that stands there instead while the lock is closed
  function noteFor({ image, busy, error, n, max, unfit, block, left, secret }) {
    if (error) return { text: error, tone: 'bad' };
    if (!image && unfit) return { text: unfit, tone: 'bad' };
    if (!image && n > max) return { text: T('{0} von {1} Zeichen, bitte kürzen', n, max), tone: 'bad' };
    if (block) return { text: block, tone: 'warn' };
    if (secret && n <= max * 0.9) return { text: secret, tone: 'warn' };
    if (image) return { text: busy ? T('Wird zugeschnitten …') : T('Ziehen zum Verschieben'), tone: '' };
    if (n) return { text: T('{0} von {1} Zeichen', n, max), tone: n > max * 0.9 ? 'warn' : '' };
    return { text: left, tone: '' };
  }

  // section: the page's "Senden". Its elements by their IDs: targetMenu, textPart
  // (with text), imagePart, previewBox, send. editor: ImageEditor. picker: TargetPicker.
  // onKind('text' | 'image'): a photo was chosen or removed. onChange(): render again.
  // lock: the lock of the vault (vault-view.js), or none.
  function create({ section, editor, picker, onKind, onChange, lock = null }) {
    const $ = (id) => document.getElementById(id);
    const html = document.documentElement;
    document.head.append(el('style', null, CSS));
    section.classList.add('cmp');

    const to = el('div', 'cmp-to');
    const toButton = el('button');
    toButton.type = 'button';
    to.append(T('An'), toButton);
    toButton.addEventListener('click', () => { picker.openList(); onChange(); });
    const stage = el('div', 'cmp-stage');
    const round = el('div', 'cmp-round');
    const ghost = el('div', 'cmp-ghost', T('So sieht es dein Circle'));
    const remove = el('button', 'cmp-x');
    remove.type = 'button'; remove.setAttribute('aria-label', T('Foto entfernen')); remove.append(icon('x'));
    remove.addEventListener('click', () => { editor.clear(); onKind('text'); onChange(); });
    round.append(ghost, remove);
    stage.append(round);
    const note = el('div', 'cmp-note');
    note.setAttribute('role', 'status');
    const bar = el('div', 'cmp-bar');
    const photo = el('button', 'cmp-photo');
    photo.type = 'button'; photo.setAttribute('aria-label', T('Foto wählen')); photo.append(icon('photo'));
    photo.addEventListener('click', () => editor.choose());
    bar.append(photo);
    section.prepend(to, stage, note);
    section.append(bar);

    // A tap beside the open list closes it, like "Fertig"
    const closeList = () => { if (picker.open) { picker.close(); onChange(); } };
    document.addEventListener('pointerdown', (e) => {
      if (picker.open && !$('targetMenu').contains(e.target)) { e.preventDefault(); closeList(); }
    });
    document.addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
    document.addEventListener('pointerdown', (e) => { swallow = picker.open && !$('targetMenu').contains(e.target); }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeList(); });
    let swallow = false;   // the click that belongs to that tap must not press what is behind the list

    // ---------- The keyboard ----------
    const vv = root.visualViewport;
    let full = 0;      // height without the keyboard, at this width
    let width = 0;
    function measure() {
      if (!vv) return;
      if (width !== root.innerWidth) { width = root.innerWidth; full = 0; }
      full = Math.max(full, root.innerHeight, vv.height);
      // Zoomed in: the viewport is small without any keyboard
      const typing = document.activeElement === $('text') && vv.scale < 1.05 && full - vv.height > 120;
      html.classList.toggle('cmp-typing', typing);
      html.style.setProperty('--vt', vv.offsetTop + 'px');
      html.style.setProperty('--vh', vv.height + 'px');
    }
    if (vv) for (const t of ['resize', 'scroll']) vv.addEventListener(t, measure);
    $('text').addEventListener('focus', measure);
    $('text').addEventListener('blur', () => setTimeout(measure, 50));

    function grow() {
      const t = $('text');
      t.style.height = '48px';
      if (t.scrollHeight > 50) t.style.height = Math.min(116, t.scrollHeight + 2) + 'px';
    }

    round.insertBefore($('previewBox'), ghost);
    round.insertBefore($('imagePart'), ghost);
    bar.append($('textPart'), editor.zoomRow, $('send'));
    if (lock) { round.append(lock.button); note.after(lock.card); }
    measure();
    grow();

    // v: what noteFor() needs, and targets (or null), images (pictures possible), label of the button
    function update(v) {
      const t = v.targets;
      to.hidden = !t;
      if (t) {
        const ids = picker.chosen;
        const list = ids.length ? t.filter((x) => ids.includes(x.id)) : t.filter((x) => x.home);
        const names = list.length > 1 ? T('{0} Circles', list.length) : list[0] ? list[0].name : T('Circle wählen');
        toButton.replaceChildren(...list.slice(0, 5).map((x) => { const i = el('i'); if (x.color) i.style.setProperty('--c', x.color); return i; }), el('span', null, names), icon('down'));
        toButton.setAttribute('aria-label', T('An {0}, ändern', names));
      }
      const secret = lock ? lock.update({ canvas: $('preview'), text: $('text').value, image: v.image, n: v.n }) : null;
      section.classList.toggle('cmp-locked', !!(secret && secret.shown));
      section.classList.toggle('cmp-secret', !!(secret && secret.on));
      const line = noteFor({ ...v, left: secret && secret.hint ? v.left + ' · ' + secret.hint : v.left, secret: secret && secret.on ? secret.line : '' });
      if (note.textContent !== line.text) note.textContent = line.text;
      note.className = 'cmp-note' + (line.tone ? ' ' + line.tone : '');
      ghost.hidden = v.image || v.n > 0;
      remove.hidden = !v.image;
      photo.hidden = v.image || !v.images;
      const b = $('send');
      b.setAttribute('aria-label', b.textContent || v.label || T('Senden'));
      b.replaceChildren(icon('send'));
      grow();
    }
    return { update, photoButton: photo };
  }

  const api = { create, noteFor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.Composer = api;
})(typeof self !== 'undefined' ? self : globalThis);
