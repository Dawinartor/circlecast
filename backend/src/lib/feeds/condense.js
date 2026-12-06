// A feed entry into a pager message (Patch 77): only the title, without HTML and entities,
// filtered by keywords, prefixes and suffixes removed (plain strings, no regular expressions),
// characters the pager can't show removed, and shortened at a word with "…" until it fits the
// display with the channel's tag at the bottom (circle-layout.js, the same check as the pages).
// Returns the text or null (nothing left, or filtered out).
const CircleLayout = require('../../web/shared/circle-layout');
const { RULES } = require('../rules');

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', sbquo: '‚', euro: '€',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è' };

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return NAMED[e] ?? m;
  });
}

const SEPARATORS = /^[\s:|–—\-·•]+|[\s:|–—\-·•]+$/g;
const lower = (s) => s.toLocaleLowerCase('de-DE');

function stripAll(text, prefixes, suffixes) {
  let out = text;
  for (let changed = true; changed;) {
    changed = false;
    for (const p of prefixes) {
      if (p && lower(out).startsWith(lower(p))) { out = out.slice(p.length).replace(SEPARATORS, ''); changed = true; }
    }
    for (const s of suffixes) {
      if (s && lower(out).endsWith(lower(s))) { out = out.slice(0, out.length - s.length).replace(SEPARATORS, ''); changed = true; }
    }
  }
  return out;
}

const fits = (text, maxLength) => CircleLayout.length(text) <= maxLength && CircleLayout.fits(text, { announce: true });

// rules: { stripPrefixes, stripSuffixes, include, exclude } (arrays of strings)
function condense(title, rules = {}, { maxLength = RULES.maxLength } = {}) {
  // Tags, then entities, then tags that were escaped as entities (&lt;b&gt;)
  let text = decode(String(title ?? '').replace(/<[^>]*>/g, ' ')).replace(/<[^>]*>/g, ' ');
  text = CircleLayout.normalize(text.replace(/\s+/g, ' '));
  const hay = lower(text);
  const include = (rules.include ?? []).filter(Boolean);
  const exclude = (rules.exclude ?? []).filter(Boolean);
  if (include.length && !include.some((w) => hay.includes(lower(w)))) return null;
  if (exclude.some((w) => hay.includes(lower(w)))) return null;
  text = stripAll(text, rules.stripPrefixes ?? [], rules.stripSuffixes ?? []);
  // Characters without a glyph (and emojis only the admin may send) go
  const bad = new Set(CircleLayout.unsupported(text));
  text = CircleLayout.normalize([...text].filter((ch) => !bad.has(ch)).join('')).replace(SEPARATORS, '');
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  if (fits(text, maxLength)) return text;
  // Shorten at a word boundary, "…" at the end
  const words = text.split(' ');
  while (words.length > 1) {
    words.pop();
    const candidate = words.join(' ').replace(/[\s,;:.\-–—]+$/, '') + '…';
    if (fits(candidate, maxLength)) return candidate;
  }
  // One very long word: cut by characters
  const chars = [...text];
  while (chars.length > 1) {
    chars.pop();
    const candidate = chars.join('') + '…';
    if (fits(candidate, maxLength)) return candidate;
  }
  return null;
}

module.exports = { condense, decode };
