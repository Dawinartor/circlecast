// The vault on app and send page (Patch 134, backend: lib/vault.js): secret messages.
//   lock    on the lower edge of the display in "Senden": closes the message, then the line
//           "Selbst gesteckt / Rätsel: …" leads to the choice of cable order and riddles (part vault-setup)
//   list    the secret messages of the last 24 hours with their progress (part vault)
//   play    one of them: solve the riddle, plug the own cable, power on (part vault-play)
// The backend checks every plug and never sends the text, the order or a solution before the end.
// Pure helpers (letters, limits, plugs) are shared with the tests.
(function (root) {
  'use strict';
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const NOISE = 'XK7RQ4ZTWN9HVB3MJ5';
  const GREY = '#8f8c82';
  const ASH = '#5c5a52';
  const color = (c) => (/^#[0-9A-F]{6}$/i.test(c) ? c : '#EF9F27');   // goes into markup below

  // [{ ch, color }] of a message: the i-th letter that is no space belongs to the cable i % n
  function letters(item) {
    let i = 0;
    const n = item.seats.length;
    return [...item.text].map((ch) => {
      if (ch === ' ' || ch === '\n') return { ch, color: '' };
      const s = item.seats[i++ % n];
      return { ch, color: item.state === 'cracked' || (item.state === 'open' && s.state === 'right') ? color(s.color) : GREY };
    });
  }
  // The sockets (from 1) the own cable can still go into: free, not tried, and on the side the hints say
  function openSockets(item) {
    const n = item.seats.length;
    const taken = new Set(item.seats.map((s) => s.socket).filter(Boolean));
    let lo = 0; let hi = n + 1;
    for (const t of item.me ? item.me.tried : []) { if (t.hint === 'right') lo = Math.max(lo, t.socket); else hi = Math.min(hi, t.socket); }
    return Array.from({ length: n }, (_, i) => i + 1).filter((s) => !taken.has(s) && s > lo && s < hi);
  }
  // Where the own cable is: 'missing' | 'right' | 'burnt' | 'none' (item.why says the reason)
  const mine = (item) => (!item.me ? 'none' : item.seats[item.me.seat].state === 'open' ? 'missing' : item.seats[item.me.seat].state);
  // Why there is no own cable (lib/vault.js, itemFor): in the list, and under the board (Patch 144)
  const WHY = {
    reads: () => [T('Du liest nur mit'), T('Du liest hier nur mit. Ein Kabel bekommt, wer in diesem Circle auch schreiben darf.')],
    operator: () => [T('Du liest nur mit'), T('Du liest hier nur mit. Dein Betreiber-Pager bekommt ein Kabel, wenn du selbst eine geheime Nachricht sendest.')],
    late: () => [T('Vor deiner Zeit'), T('Als sie gesendet wurde, durftest du hier noch nicht schreiben. Deshalb hast du kein Kabel.')],
  };
  const why = (item) => (WHY[item.why] || WHY.late)();
  function leftText(until, now = Date.now()) {
    const min = Math.max(0, Math.ceil((Date.parse(until) - now) / 60_000));
    return min > 60 ? T('noch {0} Std.', Math.floor(min / 60)) : T('noch {0} Min.', min);
  }
  // What the list says about a message, with its tone: '' | wait | good | bad
  function statusOf(item) {
    if (item.state === 'cracked') return { text: T('Geknackt'), tone: 'good' };
    if (item.state === 'lost') return { text: T('Kurzschluss'), tone: 'bad' };
    const m = mine(item);
    if (m === 'missing') return { text: T('Dein Kabel fehlt'), tone: 'wait' };
    if (m === 'burnt') return { text: T('Durchgebrannt'), tone: 'bad' };
    return { text: m === 'right' ? T('Dein Kabel steckt') : why(item)[0], tone: '' };
  }
  const progress = (item) => T('{0} von {1} Kabeln richtig', item.right, item.seats.length);
  const ruleText = (item) => (item.need === item.seats.length ? T('Erst mit allen Kabeln öffnet sie sich.') : T('Ab {0} Kabeln öffnet sie sich für alle.', item.need));
  // What stands under the board
  function hintFor(item) {
    if (item.state === 'cracked') return { text: T('Geknackt! Jetzt können alle die Nachricht lesen.'), tone: 'good' };
    if (item.state === 'lost') return { text: T('Zu viele Kabel sind durchgebrannt. Diese Nachricht ist verloren.'), tone: 'bad' };
    const miss = item.need - item.right;
    const m = mine(item);
    const wait = miss === 1 ? T('Es fehlt noch ein Kabel.') : T('Es fehlen noch {0} Kabel.', miss);
    if (m === 'right') return { text: T('Strom fließt, dein Teil ist lesbar.') + ' ' + wait, tone: 'good' };
    if (m === 'burnt') return { text: T('Dein Kabel ist durchgebrannt. Jetzt müssen es die anderen schaffen.') + ' ' + wait, tone: 'bad' };
    if (m === 'none') return { text: why(item)[1], tone: '' };
    const last = item.me.tried.at(-1);
    if (last) return { text: last.hint === 'right' ? T('Buchse {0} war falsch. Dein Kabel gehört weiter nach rechts.', last.socket) : T('Buchse {0} war falsch. Dein Kabel gehört weiter nach links.', last.socket), tone: '' };
    return { text: T('Löse das Rätsel und zieh dein Kabel in die Buchse mit dieser Nummer.'), tone: '' };
  }
  function shuffled(n) {
    const a = Array.from({ length: n }, (_, i) => i + 1);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  const CSS = `
.vlt{font-size:16px}
.vlt p{margin:0}
.vlt .vmuted{color:var(--muted);font-size:15px;line-height:1.45}
.vlt-list{display:flex;flex-direction:column;gap:11px;margin-top:12px}
.vlt-item{padding:12px 14px;border:1px solid #33332f;border-radius:14px;background:var(--card)}
.vlt-item.wait{border-color:var(--amber)}
.vlt-item>div{display:flex;align-items:center;gap:14px}
.vlt-item svg{flex:none;width:62px;height:62px}
.vlt-item .vhead{display:flex;justify-content:space-between;gap:8px;font-size:14px;color:var(--muted)}
.vlt-item .vhead b{color:var(--fg)}.vlt-item .vhead span{flex:none}
.vlt .good,.vlt-item .vhead b.good{color:var(--teal-fg);background:none}.vlt .bad,.vlt-item .vhead b.bad{color:#ff8f78;background:none}.vlt-item .vhead b.wait{color:var(--amber)}
.vtext{font-family:"CircleCast Emoji","JetBrains Mono",ui-monospace,monospace;font-weight:600;white-space:pre-wrap;overflow-wrap:anywhere}
.vlt-item .vtext{margin-top:4px;font-size:14px;line-height:1.4}
.vlt-item small{display:block;margin-top:4px;font-size:13px;color:var(--muted)}
.vbtn{width:100%;min-height:50px;padding:0 16px;border:0;border-radius:12px;background:#177a5b;color:#fff;font:600 17px system-ui,sans-serif;cursor:pointer}
.vlt-item .vbtn{min-height:46px;margin-top:10px;font-size:16px}
.vlt-item .vlook{border:1px solid #45443f;background:transparent;color:var(--soft)}
.vlt-play .vmuted{text-align:center}
.vset .vmuted+.vmuted{margin-top:6px}
.vlt-home{display:block;margin:12px 0 0}
.vlt-home[hidden]{display:none!important}
.vlt-play{display:flex;flex-direction:column;align-items:center;gap:10px}
.vlt-play .vtext{min-height:56px;display:grid;place-content:center;text-align:center;font-size:21px;line-height:1.3}
.vriddle{width:100%;padding:10px 14px 12px;border-radius:12px;background:#1f1f1d;text-align:center;font-size:17px;line-height:1.4}
.vriddle b{display:block;margin-bottom:3px;font-size:14px;color:var(--amber)}
.vboard{position:relative;width:100%;max-width:400px}
.vboard svg{display:block;width:100%;touch-action:none;user-select:none;-webkit-user-select:none}
.vboard button{position:absolute;top:0;height:30%;padding:0;border:0;border-radius:12px;background:transparent;cursor:pointer}
.vboard.shake{animation:vlt-shake .25s linear 2}
.vflow{animation:vlt-flow .4s linear infinite}
.vfuses{display:flex;align-items:center;gap:8px;font-size:15px;color:var(--soft)}
.vfuses svg{width:38px;height:17px}
.vhint{min-height:46px;text-align:center;line-height:1.45;color:var(--soft)}
.vpower{background:var(--amber);color:#0b0b0b;font-weight:700}
.vpower{position:sticky;bottom:calc(12px + env(safe-area-inset-bottom))}
.vpower:disabled{background:#2c2c2a;color:var(--muted);cursor:default}
.vset h2{margin:0 0 10px}.vset h2+*{margin-top:0}
.vpick{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.vpick button{min-height:46px;padding:0 6px;border:1px solid #33332f;border-radius:10px;background:transparent;color:var(--soft);font:600 15px system-ui,sans-serif;cursor:pointer}
.vpick button[aria-pressed=true]{border-color:var(--teal);background:var(--teal-bg);color:var(--teal-fg)}
.vslots{display:grid;gap:5px;margin-top:12px}
.vslots button{height:84px;padding:7px 0 0;display:flex;flex-direction:column;align-items:center;justify-content:space-between;overflow:hidden;border:2px solid #33332f;border-radius:10px;background:#000;color:var(--soft);font:600 15px "JetBrains Mono",ui-monospace,monospace;cursor:pointer}
.vslots i{width:min(26px,80%);height:48px;display:grid;place-items:center;border-radius:6px 6px 0 0;background:var(--c,#33332f);color:var(--fg);font-style:normal;font-size:18px}
.vslots.swap button{border-color:var(--muted)}
.vslots button[aria-pressed=true]{border-color:var(--fg)}
.vsay{min-height:48px;display:flex;align-items:center;gap:12px;margin:8px 0 18px;font-size:15px;line-height:1.45;color:var(--soft)}
.vsay p{flex:1}
.vsay button{flex:none;min-height:44px;padding:0 16px;border:1px solid #45443f;border-radius:10px;background:var(--card);color:var(--teal-fg);font:600 15px system-ui,sans-serif;cursor:pointer}
.vset .vriddle{margin:10px 0 8px;text-align:left}
.vriddle small{display:block;margin-top:6px;font-size:14px;color:var(--muted)}
.vset .vbtn{margin-top:18px}
@keyframes vlt-flow{to{stroke-dashoffset:-48}}
@keyframes vlt-shake{25%{transform:translateX(-7px)}50%{transform:translateX(6px)}75%{transform:translateX(-4px)}}
@media (prefers-reduced-motion:reduce){.vboard.shake,.vflow{animation:none}}`;
  const LOCK = (closed) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 11V' + (closed ? '7.500a4 4 0 0 1 8 0V11' : '6.500a4 4 0 0 1 7.600-1.700') + '"/><rect x="5" y="11" width="14" height="10" rx="2.500"' + (closed ? ' fill="currentColor"' : '') + '/><path d="M12 15v2.500"' + (closed ? ' stroke="#EF9F27"' : '') + '/></svg>';

  // list, play, setup: the pages' cards (data-part vault, vault-play, vault-setup). home: the button goes
  // after this element of the tab "Pager". call(path, body) -> { ok, data }. go(place). say(text): a toast.
  // info(): { perDay, left, seats } for the circle that is chosen under "Senden", or null.
  // state(): the "vault" of the status ({ missing, themes }) or null. onMissing(n): the number changed.
  // changed(): the page renders "Senden" again. store: key in localStorage.
  function create({ list, play, setup, home, call, go, say, info, state, onMissing, changed, store }) {
    const doc = root.document;
    const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const button = (cls, text, onClick) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', onClick); return b; };
    const calm = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const buzz = (p) => { try { root.navigator.vibrate(p); } catch {} };
    doc.head.append(el('style', null, CSS));
    for (const c of [list, play, setup]) c.classList.add('vlt');

    let items = null;       // POST /api/vault, null: not asked yet
    let failed = false;
    let current = null;     // id of the message in play
    const spans = (item) => letters(item).map((l) => { const s = el('span', null, l.ch); if (l.color) s.style.color = l.color; return s; });
    const textBox = (item) => {
      const t = el('div', 'vtext');
      const inner = el('span'); inner.append(...spans(item));
      t.append(inner);
      t.setAttribute('role', 'img');
      t.setAttribute('aria-label', item.state === 'cracked' ? item.text : progress(item));
      return t;
    };

    // ---------- The list ----------
    async function load() {
      const { ok, data } = await call('vault', {}).catch(() => ({ ok: false }));
      failed = !ok;
      if (ok) take(data.items, data.missing);
      renderList();
      if (phase === 'idle' && !drag) renderPlay();
    }
    function take(next, missing) {
      items = next;
      if (missing !== undefined) onMissing(missing);
    }
    function round(item) {
      const at = (deg) => (120 + 100 * Math.cos(deg * Math.PI / 180)).toFixed(1) + ' ' + (120 + 100 * Math.sin(deg * Math.PI / 180)).toFixed(1);
      const cables = item.seats.map((s) => ({ at: Number(s.at), color: color(s.color), plug: s.state === 'burnt' ? 2 : s.state === 'right' ? 1 : 0 }));
      const lines = root.CircleLayout.vaultArcs(cables, { lost: item.state === 'lost', gap: 24, stub: 9 })
        .map((a) => '<path d="M' + at(a.from) + 'A100 100 0 0 1 ' + at(a.to) + '" stroke="' + a.color + '"/>').join('');
      return '<svg viewBox="0 0 240 240" aria-hidden="true"><circle cx="120" cy="120" r="112" fill="#000"/><g fill="none" stroke-width="17" stroke-linecap="round">' + lines + '</g><text x="120" y="146" text-anchor="middle" fill="#f1efe8" font-family="system-ui,sans-serif" font-size="76" font-weight="700">' + Number(item.right) + '</text></svg>';
    }
    function renderList() {
      const intro = el('p', 'vmuted', T('Geheime Nachrichten bleiben 24 Stunden hier.'));
      const box = el('div', 'vlt-list');
      if (!items) box.append(el('p', 'vmuted', failed ? T('Keine Verbindung.') : T('Wird geladen …')));
      else if (!items.length) box.append(el('p', 'vmuted', T('Gerade ist der Tresor leer. Eine geheime Nachricht schickst du unter „Senden“ mit dem Schloss.')));
      const several = items && new Set(items.map((x) => x.circleId)).size > 1;
      for (const item of items || []) {
        const st = statusOf(item);
        const wait = item.state === 'open' && mine(item) === 'missing';
        const card = el('article', 'vlt-item' + (wait ? ' wait' : ''));
        const row = el('div');
        row.innerHTML = round(item);   // numbers and checked colours only
        const right = el('div'); right.style.cssText = 'flex:1;min-width:0';
        const head = el('div', 'vhead');
        head.append(el('b', st.tone, st.text), el('span', null, leftText(item.until)));
        right.append(head, textBox(item));
        const notes = [several && item.circle ? item.circle.name : '', item.own ? T('Von dir') : ''].filter(Boolean).join(' · ');
        if (notes) right.append(el('small', null, notes));
        row.append(right);
        card.append(row);
        card.append(wait ? button('vbtn', T('Dein Kabel stecken'), () => open(item.id)) : button('vbtn vlook', T('Ansehen'), () => open(item.id)));
        box.append(card);
      }
      list.replaceChildren(intro, box);
    }

    // ---------- Playing ----------
    let place = null;        // socket the own cable is in, not powered yet
    let drag = null;         // { x, y } while it is under the finger
    let phase = 'idle';      // 'idle' | 'power' | 'spark'
    let error = '';
    const W = 350;
    let H = 372;
    function open(id) {
      if (current !== id) { place = null; error = ''; }
      current = id;
      go('vault-play');
      renderPlay();
    }
    const item = () => (items || []).find((x) => x.id === current) || null;

    function boardMarkup(it) {
      const n = it.seats.length;
      const step = W / n;
      const X = (i) => step * (i + 0.5);
      const hw = Math.min(21, step / 2 - 3);
      const free = new Set(openSockets(it));
      const over = it.state !== 'open';
      const my = it.me ? it.me.seat : -1;
      const playing = !over && mine(it) === 'missing';
      const sockets = it.seats.map((_, i) => {
        const cable = it.seats.find((s) => s.socket === i + 1);
        const dim = !cable && (over || (playing && !free.has(i + 1)));
        const line = cable ? color(cable.color) : dim ? '#33332f' : GREY;
        const x = X(i);
        return '<text x="' + x + '" y="28" text-anchor="middle" fill="' + (dim ? '#77746a' : '#f1efe8') + '" font-family="JetBrains Mono,monospace" font-size="15" font-weight="600">' + (i + 1) + '</text>'
          + '<rect x="' + (x - hw) + '" y="38" width="' + hw * 2 + '" height="50" rx="9" fill="#0b0b0b" stroke="' + line + '" stroke-width="2"/>'
          + '<path d="' + (dim ? 'M' + (x - 8) + ' 55l16 16M' + (x + 8) + ' 55l-16 16' : 'M' + (x - 7) + ' 56v12M' + (x + 7) + ' 56v12') + '" stroke="' + (dim ? '#33332f' : GREY) + '" stroke-width="4" stroke-linecap="round"/>';
      }).join('');
      const rest = [0, H < 300 ? 22 : 48, -8, 16, 0, -10, 12, -6];
      const cable = (s, i) => {
        const own = i === my;
        const burnt = s.state === 'burnt';
        const bottom = H - 34;
        let x = X(i) + (burnt ? 9 : 0);
        let y = burnt ? bottom - 38 : bottom - 76 - rest[i];
        if (s.socket) { x = X(s.socket - 1); y = 76; }
        else if (own && playing && place) { x = X(place - 1); y = 76; }
        else if (own && playing && drag) { x = drag.x; y = drag.y; }
        const b = X(i);
        const up = y + 14;
        const d = 'M' + b + ' ' + (bottom + 4) + ' C' + b + ' ' + (bottom - (bottom - up) * 0.45).toFixed(1) + ' ' + x + ' ' + (up + (bottom - up) * 0.45).toFixed(1) + ' ' + x + ' ' + up;
        const c = burnt ? ASH : color(s.color);
        const live = (own && phase === 'power') || (s.socket && it.state === 'cracked');
        const line = (stroke, w, more = '') => '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + w + '" stroke-linecap="round"' + more + '/>';
        return '<g opacity="' + (s.socket || burnt || own ? 1 : 0.38) + '">' + line('#000', 14) + line(c, own ? 10 : 8)
          + (live ? line('#fff', 3, ' stroke-opacity=".85" stroke-dasharray="8 16" class="vflow"') : '')
          + '<rect x="' + (x - 13) + '" y="' + (y - 14) + '" width="26" height="32" rx="6" fill="' + c + '" stroke="#000" stroke-width="2"/>'
          + '<path d="M' + (x - 5) + ' ' + (y - 5) + 'h10M' + (x - 5) + ' ' + (y + 1) + 'h10M' + (x - 5) + ' ' + (y + 7) + 'h10" stroke="#000" stroke-opacity=".45" stroke-width="2.500" stroke-linecap="round"/></g>';
      };
      const order = it.seats.map((s, i) => [s, i]).sort((a, b) => (a[1] === my) - (b[1] === my));
      let spark = '';
      if (phase === 'spark' && place) {
        const pts = Array.from({ length: 20 }, (_, i) => { const a = i * Math.PI / 10; const r = i % 2 ? 15 : 30 + (i % 4) * 6; return (X(place - 1) + r * Math.cos(a)).toFixed(1) + ' ' + (64 + r * Math.sin(a)).toFixed(1); });
        spark = '<path d="M' + pts.join('L') + 'Z" fill="#FFE08A" stroke="#FF7A5C" stroke-width="3" stroke-linejoin="round"/>';
      }
      return '<rect x=".5" y=".5" width="349" height="' + (H - 1) + '" rx="18" fill="#000" stroke="#3a3a37"/><rect x="1" y="1" width="348" height="100" rx="17" fill="#1f1f1d"/><rect x="8" y="' + (H - 38) + '" width="334" height="30" rx="12" fill="#1f1f1d"/>'
        + sockets + order.map(([s, i]) => cable(s, i)).join('') + spark
        + (my >= 0 ? '<text x="' + X(my) + '" y="' + (H - 13) + '" text-anchor="middle" fill="#f1efe8" font-family="system-ui,sans-serif" font-size="14" font-weight="700">' + T('Du') + '</text>' : '');
    }

    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('role', 'img');
    const board = el('div', 'vboard');
    const taps = el('div');
    board.append(svg, taps);
    const drawBoard = (it) => { svg.innerHTML = boardMarkup(it); };   // numbers and checked colours only
    const at = (e) => { const b = svg.getBoundingClientRect(); return { x: (e.clientX - b.left) * W / b.width, y: (e.clientY - b.top) * H / b.height }; };
    const canPlay = (it) => it && it.state === 'open' && mine(it) === 'missing' && phase === 'idle';
    // The plug follows the finger: from where it lies or out of the socket again
    board.addEventListener('pointerdown', (e) => {
      const it = item();
      if (!canPlay(it)) return;
      const p = at(e);
      const step = W / it.seats.length;
      const x = step * ((place ? place - 1 : it.me.seat) + 0.5);
      const near = place ? p.y < 120 && Math.abs(p.x - x) < step / 2 : p.y > 130 && Math.abs(p.x - x) < 52;
      if (!near) return;
      e.preventDefault();
      try { board.setPointerCapture(e.pointerId); } catch {}
      drag = { ...p, from: p, was: place, moved: false };
    });
    board.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const p = at(e);
      if (!drag.moved && Math.hypot(p.x - drag.from.x, p.y - drag.from.y) < 6) return;
      drag = { ...drag, moved: true, x: Math.max(16, Math.min(W - 16, p.x)), y: Math.max(60, Math.min(H - 72, p.y)) };
      place = null;
      drawBoard(item());
    });
    const drop = () => {
      if (!drag) return;
      const it = item();
      const { x, y, was, moved } = drag;
      drag = null;
      if (!moved) return;   // a tap: the button under it
      const socket = Math.max(1, Math.min(it.seats.length, Math.floor(x / (W / it.seats.length)) + 1));
      place = y < 130 && openSockets(it).includes(socket) ? socket : null;
      if (place && place !== was) buzz(15);
      dropped = Date.now();
      renderPlay();
    };
    let dropped = 0;   // the click after a drag is none
    board.addEventListener('pointerup', drop);
    board.addEventListener('pointercancel', drop);

    function fuses(it) {
      const left = it.me.fuses;
      const all = left + it.me.tried.length;
      const box = el('div', 'vfuses');
      box.innerHTML = Array.from({ length: all }, (_, i) => {
        const gone = i >= left;
        return '<svg viewBox="0 0 40 18" aria-hidden="true"><rect x="1" y="2" width="9" height="14" rx="2" fill="#a5a298"/><rect x="30" y="2" width="9" height="14" rx="2" fill="#a5a298"/><rect x="9" y="3.500" width="22" height="11" fill="' + (gone ? '#33332f' : '#0f3b2e') + '" stroke="#a5a298"/><path d="' + (gone ? 'M10 9h6l2-3M22 12l2-3h6' : 'M10 9q5-5 10 0t10 0') + '" fill="none" stroke="' + (gone ? '#77746a' : '#5fd3a8') + '" stroke-width="2.500"/></svg>';
      }).join('');
      box.append(el('span', null, !left ? T('Keine Sicherung mehr') : left === 1 ? (all > 1 ? T('Letzte Sicherung') : T('Nur 1 Sicherung')) : T('Noch {0} Sicherungen', left)));
      return box;
    }
    function renderPlay() {
      const it = item();
      if (!it) { play.replaceChildren(el('p', 'vmuted', items ? T('Diese Nachricht gibt es nicht mehr.') : T('Wird geladen …'))); return; }
      H = Math.max(240, Math.min(372, (root.innerHeight || 800) - 480));
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
      svg.setAttribute('aria-label', T('Kabelkasten') + ', ' + progress(it));
      const m = mine(it);
      const playing = it.state === 'open' && m === 'missing';
      if (place && !openSockets(it).includes(place) && phase === 'idle') place = null;   // somebody else was faster
      drawBoard(it);
      board.classList.toggle('shake', phase === 'spark');
      const n = it.seats.length;
      taps.replaceChildren(...(playing && phase === 'idle' ? openSockets(it).map((s) => {
        const b = button('', null, () => { if (Date.now() - dropped < 80) return; place = place === s ? null : s; error = ''; renderPlay(); });
        b.setAttribute('aria-label', T('Kabel in Buchse {0} stecken', s));
        b.setAttribute('aria-pressed', String(place === s));
        b.style.left = (s - 1) * 100 / n + '%'; b.style.width = 100 / n + '%';
        return b;
      }) : []));
      const box = el('div', 'vlt-play');
      box.append(textBox(it));
      if (it.me && it.me.riddle) {
        const r = el('div', 'vriddle');
        if (it.me.solution) r.append(el('b', null, T('Dein Kabel gehörte in Buchse {0}', it.me.solution.socket)), it.me.riddle, el('small', null, T('Lösung: {0}', it.me.solution.text)));
        else r.append(el('b', null, T('Dein Rätsel · {0}', T(it.theme))), it.me.riddle);
        box.append(r);
      }
      box.append(board);
      if (it.me && it.state === 'open' && m !== 'right') box.append(fuses(it));
      const h = phase === 'power' ? { text: T('Strom läuft …'), tone: '' } : phase === 'spark' ? { text: T('Kurzschluss!'), tone: 'bad' } : error ? { text: error, tone: 'bad' } : hintFor(it);
      const hint = el('p', 'vhint' + (h.tone ? ' ' + h.tone : ''), h.text);
      hint.setAttribute('role', 'status');
      box.append(hint);
      if (playing) {
        const b = button('vbtn vpower', place ? T('Strom an') : T('Erst eine Buchse wählen'), power);
        b.disabled = !place || phase !== 'idle';
        box.append(b);
      } else {
        box.append(el('p', 'vmuted', it.state === 'open' ? progress(it) + '. ' + ruleText(it) : ''), button('vbtn', T('Zum Tresor'), () => go('vault')));
      }
      play.replaceChildren(box);
      headline();
    }
    let headline = () => {};
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    async function power() {
      const it = item();
      if (!canPlay(it) || !place) return;
      phase = 'power'; error = '';
      renderPlay();
      let answer;
      try { [answer] = await Promise.all([call('vault/plug', { circleId: it.circleId, id: it.id, socket: place }), wait(calm() ? 200 : 1000)]); } catch { answer = { ok: false, data: null }; }
      const { ok, data } = answer;
      if (ok && data.outcome !== 'right') {
        phase = 'spark';
        renderPlay();
        buzz([60, 40, 120]);
        await wait(calm() ? 300 : 750);
      } else if (ok) buzz(35);
      phase = 'idle';
      place = null;
      if (data && data.item && items) items = items.map((x) => (x.id === it.id ? { ...x, ...data.item } : x));
      if (!ok) error = (data && data.error) || T('Keine Verbindung. Bitte gleich nochmal versuchen.');
      if (items) onMissing(items.filter((x) => x.state === 'open' && mine(x) === 'missing').length);
      renderPlay();
      renderList();
    }

    // ---------- On the tab "Pager" ----------
    const homeButton = button('vbtn vlt-home', '', async () => {
      if (!items || items.filter((x) => x.state === 'open' && mine(x) === 'missing').length !== (state() || {}).missing) await load();
      const waiting = (items || []).filter((x) => x.state === 'open' && mine(x) === 'missing');
      if (waiting.length === 1) { open(waiting[0].id); return; }
      go('vault');
    });
    homeButton.hidden = true;
    home.after(homeButton);

    // ---------- The lock ----------
    const saved = (() => { try { return JSON.parse(root.localStorage.getItem(store)) || {}; } catch { return {}; } })();
    const choice = { theme: String(saved.theme || ''), set: Number(saved.set) || 1, own: saved.own !== false };
    const keep = () => { try { root.localStorage.setItem(store, JSON.stringify(choice)); } catch {} };
    const themes = () => (state() && state().themes) || [];
    const theme = () => themes().find((t) => t.id === choice.theme) || themes()[0];
    let secret = false;
    let shut = 0;             // 0 open, 1 closed, in between while it moves
    let timer = null;
    let order = [];           // socket of every cable, as the backend wants it
    let look = null;          // socket whose riddle is shown
    let swap = false;
    let drawn = null;         // { canvas, text } of the last update, for the animation
    const available = () => { const i = info(); return i && i.seats ? i : null; };
    function ready() {
      const i = available();
      if (i && order.length !== i.seats.length) { order = shuffled(i.seats.length); look = null; swap = false; }
      return i;
    }
    const lockButton = button('cmp-lock', null, () => { if (!secret && !(available() || {}).left) return; toLock(!secret); });
    lockButton.setAttribute('role', 'switch');
    lockButton.setAttribute('aria-label', T('Geheim senden'));
    const card = button('cmp-setup', null, () => { renderSetup(); go('vault-setup'); });
    function toLock(on) {
      secret = on;
      clearInterval(timer);
      if (calm()) shut = on ? 1 : 0;
      else timer = setInterval(() => {
        shut = Math.max(0, Math.min(1, shut + (on ? 0.05 : -0.08)));
        paint();
        if (shut === (on ? 1 : 0)) { clearInterval(timer); if (on) buzz(35); changed(); }
      }, 35);
      changed();
    }
    // Over the preview: a line in amber goes round, the cables light up one by one, letters turn to noise
    function paint() {
      if (!drawn || !shut) return;   // open: the page draws the plain text
      const i = available();
      if (!i) return;
      const { canvas, text } = drawn;
      const part = (k) => { const v = Math.sin(k * 12.9898 + 1) * 43758.5453; return v - Math.floor(v); };
      let k = 0;
      const noisy = [...root.CircleLayout.normalize(text)].map((ch) => { if (ch === ' ' || ch === '\n') return ch; k++; return part(k) < shut * 1.01 ? NOISE[Math.floor(part(k + 60) * NOISE.length)] : ch; }).join('');
      root.CircleLayout.render(canvas, { text: noisy, kind: 'message' });
      const ctx = canvas.getContext('2d');
      ctx.save();
      // Goes round once from the top and leaves the start of every cable's part behind, as it arrives
      const done = Math.min(1, shut / 0.8);
      ctx.globalAlpha = Math.min(1, (1 - shut) / 0.2);
      if (shut < 1) root.CircleLayout.drawArc(ctx, { from: 270, to: 270 + 359.9 * done, color: '#EF9F27' });
      ctx.globalAlpha = 1;
      for (const a of root.CircleLayout.vaultArcs(i.seats.map((s) => ({ at: s.at, color: color(s.color), plug: 0 })))) {
        if (a.from - 270 <= 360 * done) root.CircleLayout.drawArc(ctx, a);
      }
      ctx.restore();
    }
    // Called by the composer with every change. Returns what its line says
    function update({ canvas, text, image }) {
      const i = image ? null : ready();
      if (!i && secret) { secret = false; shut = 0; clearInterval(timer); }
      if (i && secret && !i.left) { secret = false; shut = 0; }
      drawn = { canvas, text };
      lockButton.hidden = !i;
      lockButton.disabled = !!i && !secret && !i.left;
      lockButton.setAttribute('aria-checked', String(secret));
      lockButton.innerHTML = LOCK(secret);   // fixed markup from this file
      card.hidden = !secret;
      if (secret) {
        const bars = choice.own ? order.map((_, socket) => i.seats[order.indexOf(socket + 1)].color) : i.seats.map(() => '#33332f');
        const words = el('span');
        words.append(el('b', null, choice.own ? T('Selbst gesteckt') : T('Zufällig gesteckt')), T('Rätsel: {0}', theme() ? T(theme().name) : ''));
        card.replaceChildren(...bars.map((c) => { const b = el('i'); b.style.setProperty('--c', c); return b; }), words, el('em', null, T('Ändern')));
      }
      if (shut) paint();
      return {
        shown: !!i, on: secret,
        hint: !i ? '' : i.left ? T('geheim noch {0}', i.left) : T('heute keine geheime mehr'),
        line: T('Verschlossen: So kommt sie bei den anderen an'),
      };
    }

    // ---------- Cable order and riddles ----------
    const known = new Map();   // "theme/variation" -> riddles
    async function riddles() {
      const key = theme().id + '/' + choice.set;
      if (!known.has(key)) {
        const { ok, data } = await call('vault/riddles', { theme: theme().id, variation: choice.set }).catch(() => ({ ok: false }));
        if (!ok) return null;
        known.set(key, data.riddles);
      }
      return known.get(key);
    }
    async function renderSetup() {
      const i = ready();
      if (!i || !theme()) { setup.replaceChildren(el('p', 'vmuted', T('Keine Verbindung.'))); return; }
      if (choice.set > theme().variations) choice.set = 1;
      const cableAt = (socket) => i.seats[order.indexOf(socket)];
      const box = el('div', 'vset');
      const pick = (label, on, f) => { const b = button('', label, f); b.setAttribute('aria-pressed', String(on)); return b; };
      const mode = el('div', 'vpick');
      const setOwn = (v) => () => { choice.own = v; swap = false; keep(); renderSetup(); };
      mode.append(pick(T('Selbst stecken'), choice.own, setOwn(true)), pick(T('Zufällig'), !choice.own, setOwn(false)));
      const slots = el('div', 'vslots' + (swap ? ' swap' : ''));
      slots.style.gridTemplateColumns = 'repeat(' + i.seats.length + ',minmax(0,1fr))';
      i.seats.forEach((_, k) => {
        const socket = k + 1;
        const b = button('', String(socket), () => {
          if (swap && look !== socket) {
            const [a, c] = [order.indexOf(look), order.indexOf(socket)];
            [order[a], order[c]] = [order[c], order[a]];
            swap = false; look = socket;
          } else if (look === socket) { look = null; swap = false; } else look = socket;
          renderSetup();
        });
        b.setAttribute('aria-pressed', String(look === socket));
        b.setAttribute('aria-label', T('Buchse {0}', socket));
        const c = el('i', null, choice.own ? '' : '?');
        if (choice.own) c.style.setProperty('--c', cableAt(socket).color);
        b.append(c);
        slots.append(b);
      });
      const said = el('div', 'vsay');
      const text = el('p', null, !choice.own ? T('CircleCast lost aus, auch du kennst die Reihenfolge nicht.') : look === null ? T('Tippe eine Buchse an, um ihr Rätsel zu sehen oder zu tauschen.')
        : swap ? T('Tippe an, womit Buchse {0} tauschen soll.', look) : T('Buchse {0} ist gewählt, unten steht ihr Rätsel.', look));
      text.setAttribute('role', 'status');
      said.append(text);
      if (choice.own && look !== null) said.append(button('', swap ? T('Abbrechen') : T('Tauschen'), () => { swap = !swap; renderSetup(); }));
      const pickTheme = el('div', 'vpick');
      for (const t of themes()) {
        pickTheme.append(pick(T(t.name), theme() === t, () => {
          choice.set = theme() === t ? choice.set % t.variations + 1 : 1;
          choice.theme = t.id;
          keep(); renderSetup(); changed();
        }));
      }
      const socket = look || 1;
      const example = el('div', 'vriddle');
      example.append(el('b', null, T('Variation {0} von {1} · Buchse {2}', choice.set, theme().variations, socket)), T('Wird geladen …'));
      const n = i.seats.length;
      const half = Math.floor(n / 2);
      box.append(el('h2', null, T('Kabelreihenfolge')), mode, slots, said, el('h2', null, T('Rätsel')), pickTheme, example,
        el('p', 'vmuted', T('Thema nochmal antippen zeigt die nächste Variation.')),
        ...(I && I.lang && I.lang !== 'de' ? [el('p', 'vmuted', T('Die Rätsel gibt es bisher nur auf Deutsch.'))] : []),
        el('p', 'vmuted', half < 2 ? T('Jeder hat nur 1 Sicherung.') : T('Die ersten {0} haben {0} Sicherungen, alle danach nur 1.', half)),
        button('vbtn', T('Fertig'), () => { swap = false; go('send'); }));
      setup.replaceChildren(box);
      const set = await riddles();
      const r = set && set[socket - 1];
      if (!example.isConnected) return;   // something else was chosen meanwhile
      example.replaceChildren(example.firstChild, r ? r.q : T('Keine Verbindung.'), ...(r ? [el('small', null, T('Lösung: {0}', r.a))] : []));
    }

    return {
      lock: { button: lockButton, card, update },
      load, renderSetup, open,
      // The number at the button of "Pager", with every status
      home() {
        const n = (state() || {}).missing || 0;
        homeButton.hidden = !n;
        homeButton.textContent = n > 1 ? T('Dein Kabel stecken ({0})', n) : T('Dein Kabel stecken');
      },
      // The page puts headline and time into the bar of the part vault-play
      onHeadline(f) {
        headline = () => { const it = item(); if (it) f(it.state === 'cracked' ? T('Geknackt') : it.state === 'lost' ? T('Kurzschluss') : it.me ? T('Dein Kabel') : T('Geheime Nachricht'), it.state === 'open' ? leftText(it.until) : ''); };
        headline();
      },
      get secret() { return secret; },
      // For POST /api/send, and after it: the next message gets the next riddles in a new order
      payload: () => ({ theme: theme().id, variation: choice.set, order: choice.own ? order : 'random' }),
      sent() {
        choice.set = choice.set % theme().variations + 1;
        keep();
        order = []; look = null; swap = false; secret = false; shut = 0;
        clearInterval(timer);
      },
      refused() { order = []; },   // somebody came or went: the cables are dealt again
    };
  }

  const api = { create, letters, openSockets, mine, statusOf, leftText, hintFor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.VaultView = api;
})(typeof self !== 'undefined' ? self : globalThis);
