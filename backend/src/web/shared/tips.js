// The tips "Neu in CircleCast" (Patch 94): one short step per new function, shown once per device.
// This list is all a new tip needs; web/shared/tip-sheet.js shows it, lib/tips.js knows which ones
// are released and which a device has seen. Shared by the pages, the backend and the tests.
//
// A patch with something new for users adds its tip here (newest first). It stays a draft until the
// patch is accepted and the operator releases it (operator page, System), so no second deploy.
//   id     letters and digits only, never reused (it is stored with every device)
//   patch  the patch it came with
//   for    'app' and/or 'pager' (the pager's send page)
//   title, text   one thing, at most 26 / 110 characters
//   when   whether this device can use it now. If not, it waits: the tip for pictures comes on the
//          day the circle gets pictures. ctx: { images, targets, ui, help, push: 'off' | 'on' | 'none' }
//   demo   the animation in tip-sheet.js
// "Ausprobieren" runs the page's action with the same id (web/app/app.js, functions/page.js).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Tips = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const MAX_STEPS = 3;   // per visit; the others come next time

  const TIPS = [
    {
      id: 'orbits', patch: '105', for: ['app', 'pager'], demo: 'orbit',
      title: 'Deine Nachricht kreist',
      text: 'Jeder Circle hat seine Bahn. Die Zahl ist dein Platz, oben am Pfeil geht es ins Display.',
      when: (ctx) => ctx.ui === true,
    },
    {
      id: 'composer', patch: '104', for: ['app', 'pager'], demo: 'write',
      title: 'Senden wie im Chat',
      text: 'Unten schreiben oder die Kamera antippen. Oben siehst du sofort, was dein Circle sieht.',
      when: (ctx) => ctx.ui === true,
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
      when: (ctx) => ctx.ui === true,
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

  const byId = (id) => TIPS.find((t) => t.id === id) || null;
  // The tips of these IDs this device can use now, in the order of the list
  const usable = (ids, ctx) => TIPS.filter((t) => (ids || []).includes(t.id) && t.when(ctx));

  return { TIPS, MAX_STEPS, byId, usable };
});
