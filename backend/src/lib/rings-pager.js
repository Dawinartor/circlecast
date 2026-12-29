// The growth rings as a pager gets them (Patch 131): ready to draw, with the words in the middle in
// the language of the person. Its fonts know Latin-1 only, no ş, ğ or ı, so Turkish says
// "bu hafta" and "bu sene" and names months by number. Big words have at most 8 letters, small ones 11.
const { isoWeek } = require('./rings');

const LOCALE = { de: 'de-DE', en: 'en-GB', tr: 'tr-TR' };
const WORDS = {
  de: { week: ['eure Woche'], month: ['euer Monat'], year: ['euer Jahr'], all: 'Gesamt', since: (y) => `seit ${y}`, many: 'Nachrichten', one: 'Nachricht', best: 'am meisten', kw: (n) => `KW ${n}` },
  en: { week: ['your week'], month: ['your month'], year: ['your year'], all: 'All', since: (y) => `since ${y}`, many: 'messages', one: 'message', best: 'busiest', kw: (n) => `Week ${n}` },
  // [the running one, the one that just ended]
  tr: { week: ['bu hafta', 'geçen hafta'], month: ['bu ay', 'geçen ay'], year: ['bu sene', 'geçen sene'], all: 'Toplam', since: (y, last) => (y === last ? y : `${y}-${last}`), many: 'mesaj', one: 'mesaj', best: 'en çok', kw: (n) => `${n}. hf.` },
};

const say = (day, lang, options) => new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', ...options }).format(new Date(`${day}T12:00:00Z`));
const monthName = (day, lang) => (lang === 'tr' ? `${Number(day.slice(5, 7))}.${day.slice(0, 4)}` : say(day, lang, { month: 'short' }).slice(0, 3));

function ringName(data, i, lang) {
  const { key } = data.rings[i];
  if (data.span === 'week') return say(key, lang, { weekday: 'short' });
  if (data.span === 'month') return WORDS[lang].kw(key);
  if (data.span === 'year') return monthName(`${key}-01`, lang);
  return key;
}

// [[which time], [how many], [the strongest]], each [big, small]
function wordsFor(data, lang, today) {
  const w = WORDS[lang];
  const small = (span) => w[span][data.to < today ? w[span].length - 1 : 0];
  const title = {
    week: () => [w.kw(isoWeek(data.from)), small('week')],
    month: () => [monthName(data.from, lang), small('month')],
    year: () => [data.from.slice(0, 4), small('year')],
    total: () => [w.all, w.since((data.since ?? data.rings[0].key).slice(0, 4), data.rings.at(-1).key)],
  }[data.span]();
  const count = [data.total.toLocaleString(LOCALE[lang]), data.total === 1 ? w.one : w.many];
  return [title, count, data.best < 0 ? count : [ringName(data, data.best, lang), w.best]];
}

function forPager(data, { style = 'rings', lang, today }) {
  return {
    style, total: data.total, best: data.best,
    words: wordsFor(data, lang, today),
    rings: data.rings.map((r) => r.at),
    bars: data.wave.map((b) => b.n),
  };
}

module.exports = { WORDS, forPager };
