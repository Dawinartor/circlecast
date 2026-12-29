// Growth rings ("Jahresringe", Patch 130): the counters of lib/rings-store.js as a picture. Every
// message is a stroke; when it appeared decides where it stands. Phone and pager draw the same
// data, so the places of the strokes are only worked out here.
//   week    a ring per day (Monday inside), once around = the hours without quiet hours
//   month   a ring per calendar week, once around = Monday to Sunday
//   year    a ring per month, once around = the days of the month
//   total   a ring per year, the last five, once around = the days of the year
// Shown is the running week, month or year. On its first day that would be empty, so then it is
// the one that just ended.
const { RULES } = require('./rules');
const { addDays, today, sum, readDays, readYears } = require('./rings-store');

const SPANS = ['week', 'month', 'year', 'total'];
const MAX_STROKES = 240;   // per ring; more than that is no longer readable on 240 pixels
const MAX_YEARS = 5;
const TURN = 65536;        // once around, 0 = top, clockwise

const utc = (day) => new Date(`${day}T00:00:00Z`);
const weekday = (day) => (utc(day).getUTCDay() + 6) % 7;   // 0 = Monday
const monday = (day) => addDays(day, -weekday(day));
function isoWeek(day) {
  const thursday = addDays(monday(day), 3);
  return Math.floor((utc(thursday) - utc(`${thursday.slice(0, 4)}-01-01`)) / 86_400_000 / 7) + 1;
}
const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / 86_400_000);
const lastOfMonth = (day) => addDays(`${addDays(`${day.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);

// The hours in which messages appear: { start, length }
function awake() {
  const length = (RULES.quietFrom - RULES.quietUntil + 24) % 24 || 24;
  return { start: length === 24 ? 0 : RULES.quietUntil, length };
}
// Always the same small shift for the same stroke, so rings look grown and not printed
function shift(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000 - 0.5;
}
// Where a day's messages stand within the day, 0 to 1. Outside the usual hours: at its end.
function within(day, hours) {
  const { start, length } = awake();
  const list = [];
  hours.forEach((n, hour) => {
    const slot = Math.min(length - 1, (hour - start + 24) % 24);
    for (let k = 0; k < n; k++) list.push((slot + (k + 0.5 + 0.6 * shift(`${day} ${hour} ${k}`)) / n) / length);
  });
  return list.sort((a, b) => a - b);
}

// First and last day of what is shown. previous: the one before the running one
function period(span, day, previous = false) {
  if (span === 'week') { const from = monday(previous ? addDays(monday(day), -1) : day); return { from, to: addDays(from, 6) }; }
  if (span === 'month') { const d = previous ? addDays(`${day.slice(0, 7)}-01`, -1) : day; return { from: `${d.slice(0, 7)}-01`, to: lastOfMonth(d) }; }
  const year = Number(day.slice(0, 4)) - (previous ? 1 : 0);
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

const range = (from, to) => Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));

// The rings of a span, inside first: { key, days, n?, turn(day, x) }. turn: 0 to 1, x: 0 to 1 within the day.
// bars: the days each point of the wave sums up.
function plan(span, { from, to }, years) {
  if (span === 'week') return range(from, to).map((d) => ({ key: d, days: [d], turn: (_, x) => x, bars: [[d]] }));
  if (span === 'month') {
    const weeks = new Map();
    for (const d of range(from, to)) { const m = monday(d); weeks.set(m, [...(weeks.get(m) ?? []), d]); }
    return [...weeks].map(([, days]) => ({ key: String(isoWeek(days[0])), days, turn: (d, x) => (weekday(d) + 0.1 + 0.8 * x) / 7, bars: days.map((d) => [d]) }));
  }
  if (span === 'year') {
    return Array.from({ length: 12 }, (_, i) => {
      const first = `${from.slice(0, 4)}-${String(i + 1).padStart(2, '0')}-01`;
      const days = range(first, lastOfMonth(first));
      return { key: first.slice(0, 7), days, turn: (d, x) => (Number(d.slice(8)) - 1 + x) / 31, bars: [days] };
    });
  }
  return years.map((y) => {
    const days = range(`${y}-01-01`, `${y}-12-31`);
    return { key: y, days, turn: (d, x) => (daysBetween(`${y}-01-01`, d) + x) / 366,
      bars: [1, 4, 7, 10].map((m) => days.filter((d) => Number(d.slice(5, 7)) >= m && Number(d.slice(5, 7)) < m + 3)) };
  });
}

// How many messages one stroke stands for: 1, 2, 5, 10, 20, …
function perStroke(most) {
  for (let ten = 1; ; ten *= 10) for (const f of [1, 2, 5]) if (most / (f * ten) <= MAX_STROKES) return f * ten;
}
// Every `per`-th place, at least one if there is any
function thin(places, per) {
  if (per === 1) return places;
  const count = Math.max(places.length ? 1 : 0, Math.round(places.length / per));
  return Array.from({ length: count }, (_, i) => places[Math.min(places.length - 1, Math.floor((i + 0.5) * places.length / count))]);
}
// Little-endian 16 bit numbers as base64: small, and easy to read on the pager
function pack(places) {
  const bytes = Buffer.alloc(places.length * 2);
  places.forEach((p, i) => bytes.writeUInt16LE(Math.min(TURN - 1, Math.max(0, Math.round(p * TURN))), i * 2));
  return bytes.toString('base64');
}

// { span, from, to, since, total, per, best, top, rings: [{ key, n, at }], wave: [{ n, ring }] }
// from, to: null for "total". best: index of the strongest ring, -1 without messages.
// circles: an ID, or a list of IDs added up (Patch 142).
// top: the hour that stands at the top (week). at: the strokes' places, packed.
async function ringsOf(circles, span, now = Date.now()) {
  const day = today(now);
  let shown = null;
  let years = [];
  let total = null;
  let read;
  if (span === 'total') {
    const sums = await readYears(circles);
    total = sum(Object.values(sums));
    const first = Math.min(Number(day.slice(0, 4)), ...Object.keys(sums).map(Number));
    for (let y = Math.max(first, Number(day.slice(0, 4)) - MAX_YEARS + 1); y <= Number(day.slice(0, 4)); y++) years.push(String(y));
    read = await readDays(circles, `${years[0]}-01-01`);
  } else {
    const running = period(span, day);
    const before = period(span, day, true);
    read = await readDays(circles, before.from);
    const hadBefore = [...read.days.keys()].some((d) => d <= before.to);
    shown = running.from === day && hadBefore ? before : running;
  }

  const wave = [];
  const rings = plan(span, shown ?? {}, years).map((ring, i) => {
    const counted = ring.days.filter((d) => read.days.has(d));
    for (const days of ring.bars) wave.push({ n: days.reduce((a, d) => a + (read.days.has(d) ? sum(read.days.get(d)) : 0), 0), ring: i });
    const places = counted.flatMap((d) => within(d, read.days.get(d)).map((x) => ring.turn(d, x)));
    return { key: ring.key, n: places.length, places };
  });
  const most = Math.max(0, ...rings.map((r) => r.n));
  const per = perStroke(most);
  return {
    span, from: shown?.from ?? null, to: shown?.to ?? null, since: read.since,
    total: total ?? rings.reduce((a, r) => a + r.n, 0),
    per, best: most ? rings.findIndex((r) => r.n === most) : -1, top: awake().start,
    rings: rings.map(({ key, n, places }) => ({ key, n, at: pack(thin(places, per)) })), wave,
  };
}

module.exports = { SPANS, MAX_STROKES, ringsOf, period, isoWeek };
