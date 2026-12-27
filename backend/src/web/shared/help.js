// "Fragen und Antworten" and "Deine Anfragen" (Patch 96) for the app and the pager's send page.
// Fills the page's two cards from POST /api/help. Texts only ever as text, never as HTML.
(function (root) {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const CSS = `
.hp-list{border:1px solid var(--line);border-radius:14px;overflow:hidden;background:var(--card)}
.hp-list details+details{border-top:1px solid var(--line)}
.hp-list summary{list-style:none;display:flex;align-items:center;gap:12px;min-height:56px;padding:12px 16px;font-size:16px;font-weight:600;line-height:1.35;cursor:pointer}
.hp-list summary::-webkit-details-marker{display:none}
.hp-list summary::after{content:"+";margin-left:auto;font-size:22px;font-weight:400;color:var(--muted)}
.hp-list details[open] summary::after{content:"–"}
.hp-list p{margin:0;padding:0 16px 16px;color:var(--soft);font-size:15px;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere}
.hp-more{margin:20px 0 10px;text-align:center;color:var(--soft);font-size:15px}
.hp-topics{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px;padding:0;border:0}
.hp-topics legend,.hp-label{display:block;padding:0;margin:0 0 8px;font-size:15px;font-weight:600}
.hp-topics label{position:relative;display:flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:99px;font-size:14px;color:var(--soft);cursor:pointer}
.hp-topics input{position:absolute;inset:0;opacity:0;margin:0;cursor:pointer}
.hp-topics label:has(input:checked){border-color:var(--teal);background:var(--teal-bg);color:var(--teal-fg);font-weight:600}
.hp-topics label:has(input:focus-visible){outline:2px solid var(--fg)}
.hp-topics label.idea{border-color:var(--idea,#8f6fd6);color:var(--idea-fg,#c7b0f7)}
.hp-topics label.idea svg{width:18px;height:18px;margin:0 7px 0 -3px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.hp-topics label.idea:has(input:checked){border-color:var(--idea,#8f6fd6);background:var(--idea-bg,#2b2147);color:var(--idea-fg,#c7b0f7)}
.hp-item.idea{border-color:var(--idea,#8f6fd6)}
.hp-item.idea header span:first-child{color:var(--idea-fg,#c7b0f7)}
.hp-ask textarea{height:120px;font:16px/1.45 system-ui,sans-serif}
.hp-ask small{display:block;margin:8px 0 12px;font-size:13px;line-height:1.45;color:var(--muted)}
.hp-own h3{margin:24px 0 10px;font-size:16px}
.hp-item{border:1px solid var(--line);border-radius:14px;background:var(--card);padding:14px 16px;font-size:15px;line-height:1.5;overflow-wrap:anywhere;white-space:pre-line}
.hp-item+.hp-item{margin-top:10px}
.hp-item header{display:flex;justify-content:space-between;margin:0 0 8px;font-size:13px;color:var(--muted)}
.hp-item header b{color:var(--amber)}
.hp-item div{margin-top:12px;padding-top:12px;border-top:1px solid var(--line);color:var(--soft)}
.hp-item div b{display:block;color:var(--fg)}
.ui2 .hp-card.on{background:none!important;border:0!important;padding:0!important}`;
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  // The topic "idea" (Patch 103) is no problem but a wish: violet, with a bulb and its own words
  const WORDS = {
    '': { label: T('Was klappt nicht?'), hint: T('Beschreib es kurz'), done: T('Danke, deine Anfrage ist da. Die Antwort findest du hier.') },
    idea: { label: T('Was können wir besser machen?'), hint: T('Beschreib deine Idee kurz'), done: T('Danke für deine Idee! Die Antwort findest du hier.') },
  };
  function bulb() {
    const NS = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    p.setAttribute('d', 'M9.5 21h5M9 18h6M8.5 14.5a6 6 0 1 1 7 0c-.4.4-.5 1-.5 1.5H9c0-.5-.1-1.1-.5-1.5z');
    s.append(p);
    return s;
  }
  const day = (iso) => new Date(iso).toLocaleDateString(I ? I.locale : 'de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' });

  // faq, own: the two cards. call(body): POST /api/help -> { ok, data }. openOwn(): goes to the second card
  function create({ faq, own, call, openOwn }) {
    document.head.append(el('style', null, CSS));
    for (const c of [faq, own]) c.classList.add('hp-card');
    const faqBox = el('div');
    const more = el('p', 'hp-more', T('Nichts dabei?'));
    const toAsk = el('button', 'primary', T('Frage stellen'));
    toAsk.addEventListener('click', openOwn);
    faq.append(faqBox, more, toAsk);

    const form = el('div', 'hp-ask');
    const topics = el('fieldset', 'hp-topics');
    topics.append(el('legend', null, T('Worum geht es?')));
    const label = el('label', 'hp-label', WORDS[''].label);
    const text = el('textarea');
    text.id = 'helpText'; label.htmlFor = 'helpText'; text.maxLength = 500; text.placeholder = WORDS[''].hint;
    const send = el('button', 'primary', T('Absenden'));
    const msg = el('div', 'msg hidden');
    msg.setAttribute('role', 'status');
    form.append(topics, label, text, el('small', null, T('Geht an CircleCast, nicht an deinen Circle. Geräte-ID, Circle, Firmware, Online-Status und die Art deines Handys gehen mit. Die Anfrage bleibt gespeichert, auch wenn sie gelöst ist.')), send, msg);
    const list = el('div', 'hp-own');
    own.append(form, list);

    const words = (topic) => WORDS[topic] || WORDS[''];
    function choice() {   // the words of the chosen topic
      const i = topics.querySelector('input:checked');
      label.textContent = words(i && i.value).label;
      text.placeholder = words(i && i.value).hint;
    }
    let wanted = '';   // topic to choose once the topics are there
    function choose(topic) {
      wanted = topic;
      const i = [...topics.querySelectorAll('input')].find((x) => x.value === topic);
      if (i) { i.checked = true; wanted = ''; choice(); }
    }
    let known = '';
    function fill(data) {
      const now = JSON.stringify(data);
      if (now === known) return;   // an opened answer stays open
      known = now;
      const box = el('div', 'hp-list');
      for (const f of data.faq) {
        const d = el('details');
        d.append(el('summary', null, f.q), el('p', null, f.a));
        box.append(d);
      }
      faqBox.replaceChildren(...(data.faq.length ? [box] : [el('p', 'hp-more', T('Hier stehen bald die häufigsten Fragen.'))]));
      if (!topics.querySelector('input')) {
        for (const [key, name] of Object.entries(data.topics)) {
          const l = el('label');
          const i = el('input');
          i.type = 'radio'; i.name = 'helpTopic'; i.value = key;
          i.addEventListener('change', choice);
          if (key === 'idea') { l.className = 'idea'; l.append(bulb()); }
          l.append(i, T(name));
          topics.append(l);
        }
        if (wanted) choose(wanted);
      }
      list.replaceChildren(...(data.requests.length ? [el('h3', null, T('Bisher'))] : []), ...data.requests.map((r) => {
        const item = el('article', 'hp-item' + (r.topic === 'idea' ? ' idea' : ''));
        const head = el('header');
        const done = r.status !== 'open';
        head.append(el('span', null, day(r.createdAt) + ' · ' + T(data.topics[r.topic] || '')), el(done ? 'b' : 'span', null, r.status === 'answered' ? T('Beantwortet') : done ? T('Erledigt') : T('Offen')));
        item.append(head, r.text);
        if (r.answer) { const a = el('div'); a.append(el('b', null, T('Antwort von CircleCast')), r.answer); item.append(a); }
        return item;
      }));
    }
    const say = (t, ok) => { msg.textContent = t; msg.className = 'msg ' + (ok ? 'ok' : 'bad'); };
    send.addEventListener('click', async () => {
      const topic = topics.querySelector('input:checked');
      if (!topic) return say('Bitte ein Thema wählen.', false);
      send.disabled = true;
      try {
        const { ok, data } = await call({ ask: { topic: topic.value, text: text.value } });
        if (ok) { text.value = ''; topic.checked = false; choice(); fill(data); }
        say(ok ? words(topic.value).done : (data && data.error) || T('Absenden fehlgeschlagen.'), ok);
      } catch { say('Keine Verbindung. Dein Text bleibt stehen.', false); }
      send.disabled = false;
    });
    return {
      choose,
      async load() { try { const { ok, data } = await call({}); if (ok) fill(data); } catch { /* the offline line says it */ } },
      async seen() { try { return (await call({ seen: true })).ok; } catch { return false; } },
    };
  }
  root.Help = { create };
})(typeof self !== 'undefined' ? self : this);
