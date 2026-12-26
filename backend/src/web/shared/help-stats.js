// The numbers behind the dashboard of the tab "Hilfe" (Patch 97), from the list of requests.
// Pure functions, shared by the operator page and the backend tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HelpStats = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const DAY = 24 * 60 * 60_000;
  const WEEKS = 8;
  const PERIOD = 30;   // days for the figures
  const berlin = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });

  // Monday of the week in Berlin as "YYYY-MM-DD" (calendar days, so daylight saving doesn't matter)
  function monday(time) {
    const d = new Date(berlin.format(new Date(time)) + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
    return d.toISOString().slice(0, 10);
  }
  function median(list) {
    if (!list.length) return null;
    const s = [...list].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function stats(requests, now = Date.now()) {
    const at = (iso) => Date.parse(iso);
    const open = requests.filter((r) => r.status === 'open');
    const recent = requests.filter((r) => at(r.createdAt) > now - PERIOD * DAY);
    const answered = recent.filter((r) => r.answeredAt);
    const first = new Date(monday(now) + 'T00:00:00Z');
    const weeks = Array.from({ length: WEEKS }, (_, i) => {
      const d = new Date(first);
      d.setUTCDate(d.getUTCDate() - 7 * (WEEKS - 1 - i));
      return { week: d.toISOString().slice(0, 10), asked: 0, done: 0 };
    });
    const byWeek = new Map(weeks.map((w) => [w.week, w]));
    for (const r of requests) {
      const a = byWeek.get(monday(at(r.createdAt)));
      if (a) a.asked++;
      const d = r.status !== 'open' && r.doneAt ? byWeek.get(monday(at(r.doneAt))) : null;
      if (d) d.done++;
    }
    const topics = {};
    for (const r of recent) topics[r.topic] = (topics[r.topic] || 0) + 1;
    return {
      open: open.length,
      ideas: open.filter((r) => r.topic === 'idea').length,   // of them, violet on the ring (Patch 103)
      oldest: open.length ? now - Math.min(...open.map((r) => at(r.createdAt))) : null,   // ms
      asked: recent.length,
      solved: recent.filter((r) => r.status !== 'open').length,
      answerTime: median(answered.map((r) => at(r.answeredAt) - at(r.createdAt))),       // ms, first answer
      weeks,
      topics: Object.entries(topics).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    };
  }

  // "12 Min.", "5 Std.", "3 Tage"
  function duration(ms) {
    if (ms === null) return '–';
    const min = Math.max(1, Math.round(ms / 60_000));
    if (min < 90) return min + ' Min.';
    const hours = Math.round(min / 60);
    if (hours < 48) return hours + ' Std.';
    return Math.round(hours / 24) + ' Tage';
  }

  // Archive: every word has to be somewhere in the request
  function search(requests, { text = '', topic = '' } = {}) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return requests.filter((r) => (!topic || r.topic === topic)
      && words.every((w) => [r.text, r.answer, r.nickname, r.deviceId, r.circleName].some((v) => String(v || '').toLowerCase().includes(w))));
  }
  return { stats, duration, search, monday, PERIOD, WEEKS };
});
