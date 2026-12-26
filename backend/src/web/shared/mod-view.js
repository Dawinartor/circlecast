// What the moderator page (web/circle.html, Patch 110) says about the circle, from the answer of
// the action "overview". Pure, shared with the backend tests; the page only draws it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ModView = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TZ = 'Europe/Berlin';
  const ANNOUNCE_MS = 3 * 60_000;   // how long an announcement stays (INSTANT_SECONDS in lib/delivery.js)
  const MAX_DOTS = 20;              // more don't fit around the display; the line says how many wait
  const MAX_CHANCE = 12;            // without a place the dots stand further apart

  const fmtTime = (iso) => new Date(iso).toLocaleTimeString('de-DE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const dayKey = (d) => d.toLocaleDateString('de-DE', { timeZone: TZ });
  function when(iso, now = new Date()) {
    if (!iso) return '';
    const d = new Date(iso);
    const near = [['gestern', -1], ['heute', 0], ['morgen', 1]].find(([, n]) => dayKey(d) === dayKey(new Date(now.getTime() + n * 86400_000)));
    return (near ? near[0] : d.toLocaleDateString('de-DE', { timeZone: TZ, day: 'numeric', month: 'numeric' })) + ' ' + fmtTime(iso);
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
    const waiting = n === 0 ? '' : (n === 1 ? '1 Nachricht wartet' : n + ' Nachrichten warten') + (byChance(data) ? ', ausgelost' : '');
    if (data.quietNow) return 'Nachtruhe bis ' + data.rules.quietUntil + ' Uhr' + (waiting ? ' · ' + waiting : '');
    if (waiting) return waiting;
    const free = !data.nextSlot || Date.parse(data.nextSlot) <= Date.now();
    return free ? 'Die nächste Nachricht erscheint sofort' : 'Nächster freier Platz ' + when(data.nextSlot);
  }

  // When message i of the queue appears. Drawn by chance only the earliest time is known.
  function timeOf(data, i) {
    if (!byChance(data)) return when(data.queue[i].eta);
    return i === 0 ? 'nächste frühestens ' + when(data.queue[0].eta) : '';
  }

  // What needs the moderator: [{ text, deviceId? }], with deviceId the daily limit can be reset
  function attention(data) {
    const items = [];
    const status = data.health && data.health.status;
    if (status && status !== 'ok') items.push({ text: status === 'fail' ? 'CircleCast ist gestört, der Betreiber kümmert sich' : 'CircleCast läuft gerade nicht rund' });
    for (const d of data.devices) {
      const name = nameOf(data, d.deviceId);
      if (d.enabled === false) items.push({ text: name + ' ist gesperrt, bitte dem Betreiber sagen' });
      if (d.sentToday >= data.rules.maxPerDay) items.push({ text: name + ' hat das Tageslimit erreicht', deviceId: d.deviceId });
    }
    return items;
  }

  // "an 3 von 5 Geräten (2 warten wegen einer Durchsage bis 13:05)"; warn: not everyone has it
  function delivery(m, now = Date.now()) {
    if (m.delivered == null) return { text: '', warn: false };
    let text = m.recipients != null ? 'an ' + m.delivered + ' von ' + m.recipients + ' Geräten' : 'an ' + m.delivered + (m.delivered === 1 ? ' Gerät' : ' Geräte');
    if (m.held) {
      text += Date.parse(m.heldUntil) > now ? ' (' + m.held + (m.held === 1 ? ' wartet' : ' warten') + ' wegen einer Durchsage bis ' + fmtTime(m.heldUntil) + ')' : ' (' + m.held + ' später)';
    }
    if (m.dropped) text += ' (' + m.dropped + ' übersprungen)';
    return { text, warn: m.recipients != null && m.delivered + (m.held || 0) + (m.dropped || 0) < m.recipients };
  }

  return { when, nameOf, onDisplay, dots, line, timeOf, attention, delivery };
});
