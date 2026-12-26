// The operator page's tab "Hilfe" (Patch 96): requests with their history on the left, the
// questions and answers on the right. Talks to POST /api/manage/help-* and faq-* (lib/help.js).
// Holds no secrets: the page hands in api(), which carries the function key.
(function (root) {
  'use strict';
  const TZ = 'Europe/Berlin';
  const CSS = `
.hd{display:flex;flex-wrap:wrap;gap:28px;align-items:flex-start}
.hd>section{min-width:0;display:flex;flex-direction:column;gap:12px}
.hd>.reqs{flex:3 1 480px}.hd>.faqs{flex:2 1 340px}
.hd-head{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.hd-head h2{margin:0;flex:1;font-size:18px}
.hd .hd-tab{background:transparent;border:1px solid var(--line2);color:var(--fg)}
.hd .hd-tab[aria-pressed=true]{background:var(--teal-bg);border-color:var(--teal);color:var(--teal-fg)}
.hd-req{padding:18px 20px;display:flex;flex-direction:column;gap:12px}
.hd-req.open{border-color:var(--amber)}
.hd-by{display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;color:var(--muted)}
.hd-by b{color:var(--fg)}
.hd-by time{margin-left:auto}
.hd-text{margin:0;font-size:16px;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere}
.hd-ans{margin:0;padding:12px 14px;border-radius:10px;background:var(--teal-bg);white-space:pre-line;overflow-wrap:anywhere;line-height:1.5}
.hd textarea{font:15px/1.45 system-ui,sans-serif;height:92px;resize:vertical}
.hd-req label{font-weight:600;font-size:13px}
.hd-log{list-style:none;margin:0;padding:0 0 0 6px}
.hd-log li{position:relative;padding:0 0 14px 22px;border-left:2px solid var(--line2)}
.hd-log li:last-child{border-color:transparent;padding-bottom:0}
.hd-log li::before{content:"";position:absolute;left:-7px;top:3px;width:12px;height:12px;border-radius:50%;background:var(--c,var(--line2));border:2px solid var(--card);box-sizing:border-box}
.hd-log p{margin:3px 0 0;color:var(--soft);white-space:pre-line;overflow-wrap:anywhere}
.hd-faq{display:flex;align-items:center;gap:8px;padding:8px 12px 8px 16px}
.hd-faq+.hd-faq{border-top:1px solid var(--line)}
.hd-faq span{flex:1;min-width:0;overflow-wrap:anywhere}
.hd-form{padding:16px;display:flex;flex-direction:column;gap:10px}
.hd-form input{width:100%}
.hd-none{padding:26px 20px;text-align:center;color:var(--soft)}`;
  const LOG = {
    asked: ['Gefragt', 'var(--amber)'], answered: ['Beantwortet', 'var(--teal)'], changed: ['Antwort geändert', 'var(--teal)'],
    note: ['Notiz', '#7da7d9'], closed: ['Erledigt', 'var(--teal)'], reopened: ['Wieder geöffnet', 'var(--amber)'], faq: ['Als FAQ übernommen', 'var(--teal)'],
  };
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  const time = (iso) => new Date(iso).toLocaleString('de-DE', { timeZone: TZ, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const button = (text, cls, onClick) => {
    const b = el('button', cls, text);
    b.addEventListener('click', async () => { b.disabled = true; try { await onClick(); } finally { b.disabled = false; } });
    return b;
  };

  // box: the tab's panel. api(path, body): the page's call. toast(text). onChange(): counts changed
  function create({ box, api, toast, onChange }) {
    document.head.append(el('style', null, CSS));
    let data = null;
    let tab = 'open';
    let form = null;                // the question being written: { id?, q, a, requestId? }
    const drafts = new Map();       // answers not sent yet survive a reload of the list
    const logs = new Map();         // opened histories: id -> list
    const root_ = el('div', 'hd');
    const reqs = el('section', 'reqs');
    const faqs = el('section', 'faqs');
    root_.append(reqs, faqs);
    box.append(root_);

    async function run(path, body, done) {
      let res, answer;
      try { ({ res, body: answer } = await api(path, body)); } catch (err) { if (err.message !== 'unauthorized') toast('Keine Verbindung'); return false; }
      if (!res.ok) { toast(answer.error || 'Fehlgeschlagen'); return false; }
      if (done) toast(done);
      return answer;
    }
    async function load() {
      const next = await run('help-list', {});
      if (!next) return;
      const same = data && JSON.stringify(next) === JSON.stringify(data);
      data = next;
      if (!same) render();
    }
    async function act(path, r, extra, done) {
      const ok = await run(path, { id: r.id, ...extra }, done);
      if (!ok) return false;
      if (logs.has(r.id)) await loadLog(r.id);
      await load();
      render();
      onChange();
      return true;
    }
    async function loadLog(id) {
      const answer = await run('help-history', { id });
      if (answer) logs.set(id, answer.history);
    }

    function history(r) {
      const list = el('ol', 'hd-log');
      for (const s of logs.get(r.id)) {
        const [name, color] = LOG[s.type] || [s.type, ''];
        const li = el('li');
        li.style.setProperty('--c', color);
        li.append(el('b', null, name), el('span', 'meta', ' · ' + time(s.at)));
        if (s.text) li.append(el('p', null, s.text));
        list.append(li);
      }
      const note = el('input');
      note.placeholder = 'Notiz nur für dich'; note.maxLength = 500; note.setAttribute('aria-label', 'Notiz nur für dich');
      const add = el('div', 'row');
      note.className = 'grow';
      add.append(note, button('Notieren', 'ghost', () => act('help-note', r, { text: note.value })));
      const wrap = el('div', 'stack');
      wrap.append(list, add);
      return wrap;
    }

    function card(r) {
      const open = r.status === 'open';
      const c = el('article', 'card hd-req' + (open ? ' open' : ''));
      const by = el('div', 'hd-by');
      by.append(el('b', null, r.nickname || r.deviceId), el('span', null, r.circleName), el('span', 'pill neutral', data.topics[r.topic] || r.topic), el('time', null, time(r.createdAt)));
      const facts = [r.nickname ? r.deviceId : '', r.deviceType === 'app' ? 'App' : 'Pager', r.phone, r.firmware && 'Firmware ' + r.firmware, r.connected === null ? '' : r.connected ? 'war online' : 'war offline'].filter(Boolean);
      c.append(by, el('p', 'hd-text', r.text), el('div', 'meta', facts.join(' · ')));
      if (r.answer) c.append(el('p', 'hd-ans', r.answer));

      const actions = el('div', 'row');
      const editing = open || drafts.has(r.id);
      if (editing) {
        const label = el('label', null, r.answer ? 'Neue Antwort (ersetzt die alte)' : 'Antwort');
        const text = el('textarea');
        text.id = 'answer-' + r.id; label.htmlFor = text.id; text.maxLength = 1000;
        text.placeholder = 'Erscheint in der App unter „Deine Anfragen“';
        text.value = drafts.get(r.id) || '';
        text.addEventListener('input', () => { if (text.value || !open) drafts.set(r.id, text.value); else drafts.delete(r.id); });
        c.append(label, text);
        actions.append(button('Antworten', 'amber', async () => {
          const draft = text.value;
          drafts.delete(r.id);
          if (!(await act('help-answer', r, { text: draft }, 'Beantwortet'))) drafts.set(r.id, draft);
        }));
      }
      if (open) actions.append(button('Ohne Antwort erledigen', 'ghost', () => act('help-close', r, {}, 'Erledigt')));
      else {
        if (!editing) actions.append(button(r.answer ? 'Antwort ändern' : 'Doch antworten', 'ghost', () => { drafts.set(r.id, r.answer); render(); }));
        actions.append(button('Wieder öffnen', 'ghost', () => act('help-reopen', r, {}, 'Wieder offen')));
      }
      if (r.answer) actions.append(button('Als FAQ übernehmen', 'ghost', () => { form = { q: r.text.split('\n')[0].slice(0, 120), a: r.answer, requestId: r.id }; renderFaq(); faqs.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }));
      actions.append(button(logs.has(r.id) ? 'Verlauf zu' : 'Verlauf', 'ghost', async () => { if (logs.has(r.id)) logs.delete(r.id); else await loadLog(r.id); render(); }));
      if (!open) actions.append(button('Löschen', 'ghost danger', async () => {
        if (confirm('Diese Anfrage mit ihrem ganzen Verlauf endgültig löschen?')) await act('help-delete', r, {}, 'Gelöscht');
      }));
      c.append(actions);
      if (logs.has(r.id)) c.append(history(r));
      return c;
    }

    function renderRequests() {
      const open = data.requests.filter((r) => r.status === 'open');
      const done = data.requests.filter((r) => r.status !== 'open');
      const head = el('div', 'hd-head');
      head.append(el('h2', null, 'Anfragen'));
      for (const [key, name] of [['open', 'Offen (' + open.length + ')'], ['done', 'Gelöst (' + done.length + ')']]) {
        const b = el('button', 'hd-tab', name);
        b.setAttribute('aria-pressed', String(tab === key));
        b.addEventListener('click', () => { tab = key; renderRequests(); });
        head.append(b);
      }
      const list = tab === 'open' ? [...open].reverse() : done;   // the oldest open one first
      reqs.replaceChildren(head, ...(list.length ? list.map(card) : [el('div', 'card hd-none', tab === 'open' ? 'Alles beantwortet. Gerade wartet niemand auf dich.' : 'Noch nichts gelöst.')]));
    }

    function renderFaq() {
      const head = el('div', 'hd-head');
      head.append(el('h2', null, 'Fragen und Antworten'), button('+ Frage', 'ghost', () => { form = { q: '', a: '' }; renderFaq(); }));
      const parts = [head];
      const saved = (answer) => { if (!answer) return; data.faq = answer.faq; renderFaq(); };
      if (form) {
        const f = el('div', 'card hd-form');
        const q = el('input'); q.maxLength = 120; q.placeholder = 'Frage'; q.setAttribute('aria-label', 'Frage'); q.value = form.q;
        const a = el('textarea'); a.maxLength = 800; a.placeholder = 'Antwort'; a.setAttribute('aria-label', 'Antwort'); a.value = form.a;
        q.addEventListener('input', () => { form.q = q.value; });
        a.addEventListener('input', () => { form.a = a.value; });
        const row = el('div', 'row');
        row.append(button('Speichern', '', async () => {
          const from = form.requestId;
          const answer = await run('faq-save', form, 'Gespeichert');
          if (!answer) return;
          form = null;
          if (from && logs.has(from)) { await loadLog(from); renderRequests(); }
          saved(answer);
        }), button('Abbrechen', 'ghost', () => { form = null; renderFaq(); }));
        if (form.id) row.append(button('Löschen', 'ghost danger', async () => {
          if (!confirm('Diese Frage löschen?')) return;
          const answer = await run('faq-delete', { id: form.id }, 'Gelöscht');
          if (answer) { form = null; saved(answer); }
        }));
        f.append(q, a, row);
        parts.push(f);
      }
      if (data.faq.length) {
        const list = el('div', 'card');
        data.faq.forEach((f, i) => {
          const row = el('div', 'hd-faq');
          const up = button('↑', 'ghost small', async () => saved(await run('faq-up', { id: f.id })));
          up.setAttribute('aria-label', 'Nach oben: ' + f.q); up.disabled = !i;
          if (!i) up.style.visibility = 'hidden';
          row.append(el('span', null, f.q), up, button('Bearbeiten', 'ghost small', () => { form = { id: f.id, q: f.q, a: f.a }; renderFaq(); }));
          list.append(row);
        });
        parts.push(list);
      } else if (!form) {
        const none = el('div', 'card hd-none stack');
        none.append(el('div', null, 'Noch keine Fragen.'), button('Mit 5 Vorschlägen starten', 'ghost', async () => saved(await run('faq-suggest', {}, 'Vorschläge übernommen'))));
        parts.push(none);
      }
      parts.push(el('div', 'meta', 'Änderungen sind spätestens nach einer Minute in der App und auf der Sende-Seite.'));
      faqs.replaceChildren(...parts);
    }
    function render() { renderRequests(); renderFaq(); }

    return { load };
  }
  root.HelpDesk = { create };
})(typeof self !== 'undefined' ? self : this);
