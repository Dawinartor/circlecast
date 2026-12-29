// When a pager shows the growth rings ("Rückblick") by itself (Patch 131). Chosen on the send page, kept in
// Devices.rings:
//   { style, lang, plans: { week: { on, own, day, minute }, month: …, year: …, total: … } }
// style: "rings" or "wave", also for the phone; an app without a pager only has this one (Patch 132).
// own: false = right before the quiet hours on the usual day, true = day and minute of its own:
//   week: 0 = Monday to 6 = Sunday · month: 0 = last day, 1 = the first day after it ·
//   year: 0 = 31 December, 1 = 1 January · total: 0 = the day the counting began, 1 = 31 December
// The pager only gets rules it can follow without knowing any of this (twin "rings", firmware
// lib/rings_logic/rings_schedule.h): "w6@night" = every Sunday right before the quiet hours,
// "w4@1140" = every Friday at 19:00,
// "ml@night" = the last day of the month, "y12-31@night" = every 31 December, "off".
const { RULES } = require('./rules');
const { SPANS } = require('./rings');

const LANGS = ['de', 'en', 'tr'];
const STYLES = ['rings', 'wave'];
const DAYS = { week: 7, month: 2, year: 2, total: 2 };   // how many there are to choose from
const STEP = 15;                                         // minutes
const RUN_MINUTES = 2;                                   // 90 seconds
const DEFAULT = () => ({
  style: 'rings', lang: 'de',
  plans: Object.fromEntries(SPANS.map((s) => [s, { on: false, own: false, day: s === 'week' ? 6 : 0, minute: 19 * 60 }])),
});
const ERROR = 'Ungültige Auswahl für den Rückblick.';

// The setting of a device; anything unreadable counts as the default
function planOf(row) {
  let saved = null;
  try { saved = row?.rings ? JSON.parse(row.rings) : null; } catch { /* default */ }
  const plan = withChange(DEFAULT(), saved ?? {}, { stored: true }).plan ?? DEFAULT();
  // Until Patch 143 there was one switch above the four; where it was off, all of them are
  if (saved?.on === false) for (const s of SPANS) plan.plans[s].on = false;
  return plan;
}

// Whether they would be over before the quiet hours begin, and not start in them
function awake(minute) {
  const from = RULES.quietFrom * 60;
  const until = RULES.quietUntil * 60;
  if (from === until) return minute + RUN_MINUTES <= 24 * 60;
  const quiet = (m) => (from > until ? m >= from || m < until : m >= from && m < until);
  return !quiet(minute) && !quiet((minute + RUN_MINUTES - 1) % (24 * 60)) && minute + RUN_MINUTES <= 24 * 60;
}

// The setting with a change from the page, only what is in it: { plan } or { error }
// stored: read from the table; the quiet hours may have changed since
function withChange(plan, change, { stored = false } = {}) {
  const next = structuredClone(plan);
  if (change === null || typeof change !== 'object') return { error: ERROR };
  if (change.style !== undefined) {
    if (!STYLES.includes(change.style)) return { error: ERROR };
    next.style = change.style;
  }
  if (change.lang !== undefined) {
    if (!LANGS.includes(change.lang)) return { error: ERROR };
    next.lang = change.lang;
  }
  for (const [span, wanted] of Object.entries(change.plans ?? {})) {
    if (!SPANS.includes(span) || wanted === null || typeof wanted !== 'object') return { error: ERROR };
    const p = { ...next.plans[span], ...Object.fromEntries(['on', 'own', 'day', 'minute'].filter((k) => wanted[k] !== undefined).map((k) => [k, wanted[k]])) };
    if (typeof p.on !== 'boolean' || typeof p.own !== 'boolean') return { error: ERROR };
    if (!Number.isInteger(p.day) || p.day < 0 || p.day >= DAYS[span]) return { error: ERROR };
    if (!Number.isInteger(p.minute) || p.minute < 0 || p.minute >= 24 * 60 || p.minute % STEP) return { error: ERROR };
    if (!stored && p.own && !awake(p.minute)) return { error: 'Die Uhrzeit muss außerhalb der Nachtruhe liegen.' };
    next.plans[span] = p;
  }
  return { plan: next };
}

// What goes into the twin: { week, month, year, total }. since: first counted day of the circle
function rulesFor(plan, since) {
  // Every year on the day the counting began; a 29 February would only come every four years
  const start = (since ?? '').slice(5).replace('02-29', '02-28') || '12-31';
  const days = { week: ['w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6'], month: ['ml', 'm1'], year: ['y12-31', 'y01-01'], total: ['y' + start, 'y12-31'] };
  return Object.fromEntries(SPANS.map((s) => {
    const p = plan.plans[s];
    if (!p.on) return [s, 'off'];
    return [s, p.own ? `${days[s][p.day]}@${p.minute}` : `${s === 'week' ? 'w6' : days[s][0]}@night`];
  }));
}

// Firmware that can show them: v0.11.0 on, or a build from the source after v0.10
function ready(firmware) {
  const v = String(firmware ?? '').match(/^v?(\d+)\.(\d+)\.\d+(-\d+-g)?/);
  return Boolean(v) && (Number(v[1]) > 0 || Number(v[2]) >= 11 || (Number(v[2]) === 10 && Boolean(v[3])));
}

module.exports = { LANGS, STYLES, awake, planOf, withChange, rulesFor, ready };
