// The tips "Neu in CircleCast" (Patch 94): one short step per new function, shown once per device.
// This list is all a new tip needs; web/shared/tip-sheet.js shows it, lib/tips.js knows which ones
// are released and which a device has seen. Shared by the pages, the backend and the tests.
//
// A patch with something new for users adds its tip here (newest first). It stays a draft until the
// patch is accepted and the operator releases it (operator page, System), so no second deploy.
//   id     letters and digits only, never reused (it is stored with every device)
//   patch  the patch it came with
//   for    'app' and/or 'pager' (the pager's send page), or 'mod' (the moderator page, Patch 112)
//   title, text   one thing, at most 26 / 110 characters, with a row in lang.js for the other languages
//   when   whether this device can use it now. If not, it waits: the tip for pictures comes on the
//          day the circle gets pictures. ctx: { images, targets, help, join, vault, secret, rings, ringsPager, push: 'off' | 'on' | 'none' }
//   demo   the animation in tip-sheet.js
// "Ausprobieren" runs the page's action with the same id (web/app/app.js, functions/page.js,
// web/circle.html).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Tips = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX_STEPS = 3;   // per visit; the others come next time

  const TIPS = [
    // The moderator page (Patch 110/111), in the order a visit shows them
    {
      id: 'modQueue', patch: '112', for: ['mod'], demo: 'orbit',
      title: 'Die ganze Warteschlange',
      text: 'Was wartet, kreist ums Display. Hinter den drei Punkten steht, was du damit tun kannst.',
      when: () => true,
    },
    {
      id: 'modSend', patch: '112', for: ['mod'], demo: 'ways',
      title: 'Drei Wege zu senden',
      text: 'Einreihen wie alle, sofort für 3 Minuten auf jedem Display oder für später vormerken.',
      when: () => true,
    },
    {
      id: 'modDevices', patch: '112', for: ['mod'], demo: 'devices',
      title: 'Alle Geräte deines Circles',
      text: 'Sieh, wer online ist, gib Geräten einen Namen und hol mit einer PIN neue dazu.',
      when: () => true,
    },
    {
      id: 'modGear', patch: '112', for: ['mod'], demo: 'gear',
      title: 'Alles Weitere im Zahnrad',
      text: 'Regeln, Verlauf, Countdown und mehr liegen oben rechts, falls du sie mal brauchst.',
      when: () => true,
    },
    {
      id: 'modJoin', patch: '115', for: ['mod'], demo: 'join',
      title: 'Andere Circles einladen',
      text: 'Unter „Gerät hinzufügen“ gibt es „Beitreten“: eine PIN für alle, die schon ein Gerät haben.',
      when: (ctx) => ctx.join === true,
    },
    {
      id: 'modPrivate', patch: '120', for: ['mod'], demo: 'lock',
      title: 'Ganz unter euch',
      text: '„Privater Circle“ im Zahnrad: Pager des Betreibers lesen dann nicht mehr mit.',
      when: () => true,
    },
    {
      id: 'rings', patch: '130', for: ['app', 'pager'], demo: 'rings',
      title: 'Jahresringe',
      text: 'Jede Nachricht wird ein Strich. Im Tab „Pager“ siehst du, welches Muster deine Circles bekommen.',
      when: (ctx) => ctx.rings === true,
    },
    {
      id: 'ringsNight', patch: '131', for: ['pager'], demo: 'evening',
      title: 'Eure Woche zum Abend',
      text: 'Sonntags zeigt dein Pager vor der Nachtruhe eure Ringe. Einschalten: Zahnrad → „Jahresringe“.',
      when: (ctx) => ctx.ringsPager === true,
    },
    {
      id: 'ringsStyle', patch: '132', for: ['pager'], demo: 'ringwave',
      title: 'Dein Stil, deine Zeit',
      text: 'Ringe oder Welle? Und wann? Stil, Tag und Uhrzeit wählst du hinter dem Zahnrad.',
      when: (ctx) => ctx.ringsPager === true,
    },
    {
      id: 'ringsLook', patch: '132', for: ['app'], demo: 'ringwave',
      title: 'Ringe oder Welle?',
      text: 'Deine Jahresringe gibt es in zwei Stilen. Deinen wählst du hinter dem Zahnrad.',
      when: (ctx) => ctx.rings === true,
    },
    {
      id: 'vault', patch: '134', for: ['app', 'pager'], demo: 'secret',
      title: 'Geheim senden',
      text: 'Tippe auf das Schloss am Display. Deine Nachricht kommt als Buchstabensalat an.',
      when: (ctx) => ctx.secret === true,
    },
    {
      id: 'vaultRing', patch: '134', for: ['app', 'pager'], demo: 'cables',
      title: 'Gemeinsam knacken',
      text: 'Hinter dem Ring liegt der Tresor. Löse dein Rätsel und steck dein Kabel in die richtige Buchse.',
      when: (ctx) => ctx.vault === true,
    },
    {
      id: 'language', patch: '121', for: ['app', 'pager'], demo: 'words',
      title: 'CircleCast spricht mit dir',
      text: 'Deutsch, English, Türkçe: Hinter dem Zahnrad wählst du deine Sprache.',
      when: () => true,
    },
    {
      id: 'joinCircle', patch: '116', for: ['app', 'pager'], demo: 'join',
      title: 'Noch ein Circle dazu',
      text: 'Mit einer PIN vom Moderator bist du auch in einem zweiten Circle. Dein eigener bleibt.',
      when: (ctx) => ctx.join === true,
    },
    {
      id: 'orbits', patch: '105', for: ['app', 'pager'], demo: 'orbit',
      title: 'Deine Nachricht kreist',
      text: 'Jeder Circle hat seine Bahn. Die Zahl ist dein Platz, oben am Pfeil geht es ins Display.',
      when: () => true,
    },
    {
      id: 'composer', patch: '104', for: ['app', 'pager'], demo: 'write',
      title: 'Senden wie im Chat',
      text: 'Unten schreiben oder die Kamera antippen. Oben siehst du sofort, was dein Circle sieht.',
      when: () => true,
    },
    {
      id: 'ideas', patch: '103', for: ['app', 'pager'], demo: 'idea',
      title: 'Hast du eine Idee?',
      text: 'Wähle „Verbesserungsvorschlag“ und schreib uns, was CircleCast besser machen kann.',
      when: (ctx) => ctx.help === true,
    },
    {
      id: 'nightPreview', patch: '98', for: ['app', 'pager'], demo: 'night',
      title: 'Nachtruhe zur Probe',
      text: 'Tippe auf das Auge und sieh 15 Sekunden lang, was nachts auf dem Display steht.',
      when: () => true,
    },
    {
      id: 'helpDesk', patch: '96', for: ['app', 'pager'], demo: 'help',
      title: 'Hilfe ist jetzt dabei',
      text: 'Die häufigsten Fragen sind schon beantwortet. Fehlt deine, schreib uns direkt von hier.',
      when: (ctx) => ctx.help === true,
    },
    {
      id: 'newLook', patch: '95', for: ['app', 'pager'], demo: 'bar',
      title: 'Alles an seinem Platz',
      text: 'Unten wechselst du zwischen Pager und Senden. Alles Weitere liegt hinter dem Zahnrad.',
      when: () => true,
    },
    {
      id: 'pagerView', patch: '92', for: ['pager'], demo: 'pager',
      title: 'Dein Pager auf dem Handy',
      text: 'Im Tab „Pager“ siehst du unterwegs, was dein Pager zu Hause gerade zeigt.',
      when: () => true,
    },
    {
      id: 'pagerPush', patch: '92', for: ['pager'], demo: 'push',
      title: 'Dein Handy sagt Bescheid',
      text: 'Schalte Mitteilungen ein, dann verpasst du auch unterwegs keine Nachricht.',
      when: (ctx) => ctx.push === 'off',
    },
    {
      id: 'pictures', patch: '93', for: ['app', 'pager'], demo: 'picture',
      title: 'Schick mal ein Bild',
      text: 'Foto auswählen, im Kreis zurechtschieben und absenden. Fertig.',
      when: (ctx) => ctx.images === true,
    },
    {
      id: 'severalCircles', patch: '91', for: ['app', 'pager'], demo: 'circles',
      title: 'Ein @ für andere Circles',
      text: 'Tippe @ als erstes Zeichen und wähle, welche Circles deine Nachricht bekommen.',
      when: (ctx) => ctx.targets > 1,
    },
  ];

  // Who a tip is for (Patch 113): the operator releases them in two lists, the sheet names it on top
  const GROUPS = [
    { key: 'send', name: 'Sender-Tipps', where: 'App und Sende-Seite', top: 'Neu in CircleCast' },
    { key: 'mod', name: 'Moderator-Tipps', where: 'Moderator-Seite', top: 'Neu für Moderatoren' },
  ];
  const groupOf = (tip) => GROUPS[tip.for.includes('mod') ? 1 : 0];

  const byId = (id) => TIPS.find((t) => t.id === id) || null;
  // The tips of these IDs this device can use now, in the order of the list
  const usable = (ids, ctx) => TIPS.filter((t) => (ids || []).includes(t.id) && t.when(ctx));

  return { TIPS, GROUPS, MAX_STEPS, groupOf, byId, usable };
});
