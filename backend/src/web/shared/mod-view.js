// What the moderator page (web/circle.html, Patch 110) says about the circle, from the answer of
// the action "overview". Pure, shared with the backend tests; the page only draws it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ModView = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // The words in the page's language (i18n.js); without it they stay German
  const I = typeof self !== 'undefined' ? self.I18n : null;
  const T = I ? I.t : (text, ...v) => text.replace(/\{(\d)\}/g, (all, i) => v[i] ?? all);
  const TZ = 'Europe/Berlin';
  const ANNOUNCE_MS = 3 * 60_000;   // how long an announcement stays (INSTANT_SECONDS in lib/delivery.js)
  const MAX_DOTS = 20;              // more don't fit around the display; the line says how many wait
  const MAX_CHANCE = 12;            // without a place the dots stand further apart

  const fmtTime = (iso) => new Date(iso).toLocaleTimeString(I ? I.locale : 'de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const dayKey = (d) => d.toLocaleDateString('de-DE', { timeZone: TZ });
  function when(iso, now = new Date()) {
    if (!iso) return '';
    const d = new Date(iso);
    const near = [[T('gestern'), -1], [T('heute'), 0], [T('morgen'), 1]].find(([, n]) => dayKey(d) === dayKey(new Date(now.getTime() + n * 86400_000)));
    return (near ? near[0] : d.toLocaleDateString(I ? I.locale : 'de-DE', { timeZone: TZ, day: 'numeric', month: 'numeric' })) + ' ' + fmtTime(iso);
  }

  // Nickname of a device of this circle (or one that writes along), else its ID
  function nameOf(data, deviceId) {
    const d = [...data.devices, ...(data.writers || [])].find((x) => x.deviceId === deviceId);
    return (d && d.nickname) || deviceId;
  }

  // What the pagers show now: { kind: 'announce' | 'message' | 'standby' | 'logo', message }
  function onDisplay(data, now = Date.now()) {
    const running = data.history.find((m) => m.instant && now - Date.parse(m.sentAt) < ANNOUNCE_MS);
    if (running) return { kind: 'announce', message: running };
    if (data.quietNow) return { kind: 'standby', message: null };
    // Channel messages only reach who subscribed, so they don't stand for the circle
    const m = data.history.find((x) => !x.instant && !x.channel);
    return m ? { kind: 'message', message: m } : { kind: 'logo', message: null };
  }

  const byChance = (data) => data.queueSettings.mode === 'random';
  function dots(data) {
    const chance = byChance(data);
    return data.queue.slice(0, chance ? MAX_CHANCE : MAX_DOTS).map((m, i) => ({ id: m.rowKey, place: chance ? null : i + 1, hollow: i > 0 || chance }));
  }

  // The line under the display
  function line(data) {
    const n = data.queue.length;
    const count = n === 0 ? '' : n === 1 ? T('1 Nachricht wartet') : T('{0} Nachrichten warten', n);
    const waiting = count && byChance(data) ? T('{0}, ausgelost', count) : count;
    if (data.quietNow) return T('Nachtruhe bis {0} Uhr{1}', data.rules.quietUntil, waiting ? ' · ' + waiting : '');
    if (waiting) return waiting;
    const free = !data.nextSlot || Date.parse(data.nextSlot) <= Date.now();
    return free ? T('Die nächste Nachricht erscheint sofort') : T('Nächster freier Platz {0}', when(data.nextSlot));
  }

  // When message i of the queue appears. Drawn by chance only the earliest time is known.
  function timeOf(data, i) {
    if (!byChance(data)) return when(data.queue[i].eta);
    return i === 0 ? T('nächste frühestens {0}', when(data.queue[0].eta)) : '';
  }

  // What needs the moderator: [{ text, deviceId? }], with deviceId the daily limit can be reset
  function attention(data) {
    const items = [];
    const status = data.health && data.health.status;
    if (status && status !== 'ok') items.push({ text: status === 'fail' ? T('CircleCast ist gestört, der Betreiber kümmert sich') : T('CircleCast läuft gerade nicht rund') });
    for (const d of data.devices) {
      const name = nameOf(data, d.deviceId);
      if (d.enabled === false) items.push({ text: T('{0} ist gesperrt, bitte dem Betreiber sagen', name) });
      if (d.sentToday >= data.rules.maxPerDay) items.push({ text: T('{0} hat das Tageslimit erreicht', name), deviceId: d.deviceId });
    }
    return items;
  }

  // "an 3 von 5 Geräten (2 warten wegen einer Durchsage bis 13:05)"; warn: not everyone has it
  function delivery(m, now = Date.now()) {
    if (m.delivered == null) return { text: '', warn: false };
    let text = m.recipients != null ? T('an {0} von {1} Geräten', m.delivered, m.recipients) : m.delivered === 1 ? T('an 1 Gerät') : T('an {0} Geräte', m.delivered);
    if (m.held) {
      text += !(Date.parse(m.heldUntil) > now) ? T(' ({0} später)', m.held)
        : m.held === 1 ? T(' (1 wartet wegen einer Durchsage bis {0})', fmtTime(m.heldUntil)) : T(' ({0} warten wegen einer Durchsage bis {1})', m.held, fmtTime(m.heldUntil));
    }
    if (m.dropped) text += T(' ({0} übersprungen)', m.dropped);
    return { text, warn: m.recipients != null && m.delivered + (m.held || 0) + (m.dropped || 0) < m.recipients };
  }

  return { when, nameOf, onDisplay, dots, line, timeOf, attention, delivery };
});
