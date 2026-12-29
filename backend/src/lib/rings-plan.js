// When a pager shows the growth rings by itself (Patch 131). Chosen on the send page, kept in
// Devices.rings:
//   { on, lang, plans: { week: { on }, month: { on }, year: { on }, total: { on } } }
// The pager only gets rules it can follow without knowing any of this (twin "rings", firmware
// lib/rings_logic/rings_schedule.h): "w6@night" = every Sunday right before the quiet hours,
// "ml@night" = the last day of the month, "y12-31@night" = every 31 December, "off".
const { SPANS } = require('./rings');

const LANGS = ['de', 'en', 'tr'];
const DEFAULT = () => ({ on: false, lang: 'de', plans: Object.fromEntries(SPANS.map((s) => [s, { on: true }])) });
const ERROR = 'Ungültige Auswahl für die Jahresringe.';

// The setting of a device; anything unreadable counts as the default
function planOf(row) {
  let saved = null;
  try { saved = row?.rings ? JSON.parse(row.rings) : null; } catch { /* default */ }
  return withChange(DEFAULT(), saved ?? {}).plan ?? DEFAULT();
}

// The setting with a change from the page, only what is in it: { plan } or { error }
function withChange(plan, change) {
  const next = structuredClone(plan);
  if (change === null || typeof change !== 'object') return { error: ERROR };
  if (change.on !== undefined) {
    if (typeof change.on !== 'boolean') return { error: ERROR };
    next.on = change.on;
  }
  if (change.lang !== undefined) {
    if (!LANGS.includes(change.lang)) return { error: ERROR };
    next.lang = change.lang;
  }
  for (const [span, wanted] of Object.entries(change.plans ?? {})) {
    if (!SPANS.includes(span) || typeof wanted?.on !== 'boolean') return { error: ERROR };
    next.plans[span] = { on: wanted.on };
  }
  return { plan: next };
}

// What goes into the twin: { week, month, year, total }. since: first counted day of the circle
function rulesFor(plan, since) {
  // Every year on the day the counting began; a 29 February would only come every four years
  const start = (since ?? '').slice(5).replace('02-29', '02-28') || '12-31';
  const days = { week: 'w6', month: 'ml', year: 'y12-31', total: 'y' + start };
  return Object.fromEntries(SPANS.map((s) => [s, plan.on && plan.plans[s].on ? `${days[s]}@night` : 'off']));
}

// Firmware that can show them: v0.11.0 on, or a build from the source after v0.10
function ready(firmware) {
  const v = String(firmware ?? '').match(/^v?(\d+)\.(\d+)\.\d+(-\d+-g)?/);
  return Boolean(v) && (Number(v[1]) > 0 || Number(v[2]) >= 11 || (Number(v[2]) === 10 && Boolean(v[3])));
}

module.exports = { LANGS, planOf, withChange, rulesFor, ready };
