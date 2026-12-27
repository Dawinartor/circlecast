// The language of the pages (Patch 121): German, English or Turkish. Loaded before every other
// script; lang.js and lang-mod.js bring the words. The German text is the key and stays readable in
// the code: I18n.t('Heute noch {0} Nachrichten', n). A text without a row stays German.
//   language   the device's (Patch 125), English if it is another one; a choice in this browser goes first.
//              Fixed while a page is open; choosing another one loads the page again.
//   t(text, …)     a text of the page, {0} {1} … filled in
//   said(text)     what the backend said (always German), also with numbers and names in it
//   answer(data)   the same for the "error" and "warning" of an answer; returns data
//   page()         the texts in the HTML: text, title, placeholder, aria-label, alt
//   display        true: the round display is this page's own (app), so its words are translated too.
//                  A pager's send page and the moderator page show what the pager shows: German.
//   locale         for dates and times
// Pages that don't load this file (operator page) and Home Assistant's copies stay German.
(function (root) {
  'use strict';
  const STORE = 'circlecast-language';
  const BACK = 'circlecast-language-chosen';
  const LANGUAGES = {
    de: { name: 'Deutsch', locale: 'de-DE' },
    en: { name: 'English', locale: 'en-GB' },
    tr: { name: 'Türkçe', locale: 'tr-TR' },
  };
  const COLUMN = { en: 1, tr: 2 };
  const has = (code) => Object.prototype.hasOwnProperty.call(LANGUAGES, code);

  // stored: this browser's choice or null; wanted: the device's language (navigator.language)
  function pick(stored, wanted) {
    if (has(stored)) return stored;
    const code = String(wanted || '').toLowerCase().split('-')[0];
    return has(code) ? code : 'en';
  }
  const fill = (text, values) => text.replace(/\{(\d)\}/g, (all, i) => (i < values.length ? String(values[i]) : all));
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // One language. rows: [German, English, Turkish]
  function create(lang) {
    const words = new Map();
    let patterns = [];   // the backend's texts with {0}: [{ test, order, text }], the longest first
    const col = COLUMN[lang];
    const t = (text, ...values) => fill(words.get(text) ?? text, values);
    function said(text) {
      if (!col || typeof text !== 'string') return text;
      if (words.has(text)) return words.get(text);
      for (const p of patterns) {
        const m = p.test.exec(text);
        if (!m) continue;
        const values = [];
        p.order.forEach((n, i) => { values[n] = said(m[i + 1]); });
        return fill(p.text, values);
      }
      // "TIC: Höchstens 50 Zeichen, …": one of several circles says no
      const at = text.indexOf(': ');
      return at > 0 ? text.slice(0, at + 2) + said(text.slice(at + 2)) : text;
    }
    return {
      lang, t, said,
      add(rows, { server = false } = {}) {
        if (!col) return;
        for (const row of rows) {
          words.set(row[0], row[col]);
          if (!server || !/\{\d\}/.test(row[0])) continue;
          const order = [...row[0].matchAll(/\{(\d)\}/g)].map((m) => Number(m[1]));
          patterns.push({ test: new RegExp('^' + row[0].split(/\{\d\}/).map(escape).join('([^]+?)') + '$'), order, text: row[col], size: row[0].length });
        }
        patterns = patterns.sort((a, b) => b.size - a.size);
      },
      answer(data) {
        for (const key of ['error', 'warning']) if (data && typeof data[key] === 'string') data[key] = said(data[key]);
        return data;
      },
    };
  }

  const api = { LANGUAGES, pick, create };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }

  let stored = null;
  try { stored = localStorage.getItem(STORE); } catch { /* private mode */ }
  const lang = pick(stored, navigator.language);
  const I = create(lang);
  document.documentElement.lang = lang;
  // For the service workers: a notification comes while no page is open
  try { if (root.caches) caches.open('circlecast-language').then((c) => c.put('/api/assets/language', new Response(lang))).catch(() => {}); } catch { /* not over http */ }

  let chosen = false;
  try { chosen = sessionStorage.getItem(BACK) === '1'; sessionStorage.removeItem(BACK); } catch { /* private mode */ }

  function choose(code) {
    if (!has(code) || code === lang) return;
    // Back to the device's own language: nothing to remember, the page follows the device again
    const own = code === pick(null, navigator.language);
    try { if (own) localStorage.removeItem(STORE); else localStorage.setItem(STORE, code); sessionStorage.setItem(BACK, '1'); } catch { return; }
    location.reload();
  }

  function page() {
    if (lang === 'de') return;
    const say = (text) => {
      const key = text.replace(/\s+/g, ' ').trim();
      const word = key && I.t(key);
      return key && word !== key ? text.match(/^\s*/)[0] + word + text.match(/\s*$/)[0] : text;
    };
    const walk = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeType === 3) {
        if (/^(STYLE|SCRIPT|TEXTAREA)$/.test(n.parentNode.nodeName)) continue;
        const next = say(n.data);
        if (next !== n.data) n.data = next;
      } else {
        for (const a of ['title', 'placeholder', 'aria-label', 'alt']) if (n.hasAttribute(a)) n.setAttribute(a, say(n.getAttribute(a)));
      }
    }
  }

  // The choice as a row of buttons, each language in its own words. small: a quiet line for
  // places without the gear (joining, a guest, the moderator's sign-in)
  const CSS = `
.lang-row{display:flex;gap:4px;padding:4px;border:1px solid var(--line);border-radius:14px;background:var(--card)}
.lang-row button{flex:1;min-height:48px;padding:0 6px;border:0;border-radius:10px;background:transparent;color:var(--fg);font:600 15px system-ui,sans-serif;cursor:pointer}
.lang-row button[aria-checked=true]{background:var(--teal-bg);color:#5fd3a8}
.lang-row.small{justify-content:center;gap:4px;margin:22px auto 0;padding:0;border:0;background:none}
.lang-row.small button{flex:none;min-height:44px;padding:0 12px;color:var(--muted);font-size:14px}
.lang-row.small button[aria-checked=true]{background:none;color:var(--fg)}
.lang-row button:focus-visible{outline:2px solid var(--fg)}`;
  let styled = false;
  function choice({ small = false } = {}) {
    if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s); }
    const box = document.createElement('div');
    box.className = 'lang-row' + (small ? ' small' : '');
    box.setAttribute('role', 'radiogroup');
    box.setAttribute('aria-label', I.t('Sprache'));
    for (const [code, { name }] of Object.entries(LANGUAGES)) {
      const b = document.createElement('button');
      b.type = 'button'; b.lang = code; b.textContent = name;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(code === lang));
      b.addEventListener('click', () => choose(code));
      box.append(b);
    }
    return box;
  }

  // chosen: the page was loaded again because of a new choice, so it goes back to the list "Mehr"
  root.I18n = { ...I, locale: LANGUAGES[lang].locale, name: LANGUAGES[lang].name, display: false, chosen, page, choice };
})(typeof self !== 'undefined' ? self : globalThis);
