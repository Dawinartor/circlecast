// Patch 121: the pages in German, English and Turkish (web/shared/i18n.js, lang.js, lang-mod.js)
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { pick, create } = require(src('web/shared/i18n'));
const words = require(src('web/shared/lang'));
const mod = require(src('web/shared/lang-mod'));
const { TIPS, GROUPS } = require(src('web/shared/tips'));
const Layout = require(src('web/shared/circle-layout'));
const { hashToken } = require(src('lib/auth'));

const read = (f) => fs.readFileSync(src(f), 'utf8');
const ROWS = [...words.pages, ...words.server, ...mod.pages];
const KEYS = new Set(ROWS.map((r) => r[0]));
const slots = (text) => [...new Set(text.match(/\{\w\}/g) || [])].sort().join();
const speak = (lang) => { const I = create(lang); I.add(words.pages); I.add(words.server, { server: true }); return I; };

// The texts of T('…', …) in a script, and the ones in the HTML around it
const inScript = (js) => [...js.matchAll(/\b(?:T|D|say)\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\n/g, '\n').replace(/\\'/g, "'"));
function inHtml(html) {
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/g, '');
  const texts = [...body.matchAll(/>([^<>]+)</g)].map((m) => m[1]);
  const attributes = [...body.matchAll(/\s(?:title|placeholder|aria-label|alt)="([^"]*)"/g)].map((m) => m[1]);
  return [...texts, ...attributes].map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => /\p{L}{2}/u.test(t));
}
const SAME = new Set(['CircleCast', 'PIN', '2:05 PM', 'Do, 24. Dez.']);   // the date as the pager shows it

test('every row: three languages, once, the same {0} in each', () => {
  assert.equal(KEYS.size, ROWS.length, 'a German text has two rows');
  for (const r of ROWS) {
    assert.equal(r.length, 3, r[0]);
    assert.equal(slots(r[1]), slots(r[0]), r[0]);
    assert.equal(slots(r[2]), slots(r[0]), r[0]);
    if (r[0] !== 'tippen') assert.ok(r[1] && r[2], r[0]);   // English has the verb in front
  }
});

test('every text of the app, the send page and the shared files has a row', () => {
  const page = read('functions/page.js');
  const shared = ['circle-layout', 'circles', 'composer', 'help', 'image-crop', 'image-editor', 'orbits', 'pager-display', 'rings', 'rings-setup', 'send-choice', 'shell', 'target-picker', 'tip-sheet', 'vault-view'];
  const texts = [...inHtml(read('web/app/start.html')), ...inHtml(page.slice(page.indexOf('<!doctype'), page.indexOf('</html>'))),
    ...inScript(page), ...inScript(read('web/app/app.js')), ...shared.flatMap((f) => inScript(read(`web/shared/${f}.js`))),
    ...TIPS.flatMap((t) => [t.title, t.text]), ...GROUPS.map((g) => g.top)];
  assert.ok(texts.length > 300);
  assert.deepEqual([...new Set(texts)].filter((t) => t && !KEYS.has(t) && !SAME.has(t)), []);
});

test('every text of the moderator page has a row (Patch 122)', () => {
  const page = read('web/circle.html');
  const texts = [...inHtml(page), ...inScript(page), ...inScript(read('web/shared/mod-view.js')), ...Layout.CIRCLE_COLORS.map((c) => c.name),
    ...[...page.matchAll(/\{ key: '\w+', label: '([^']+)'/g)].map((m) => m[1])];
  assert.ok(texts.length > 300);
  assert.deepEqual([...new Set(texts)].filter((t) => t && !KEYS.has(t) && !SAME.has(t) && !t.startsWith('https://')), []);
  // The word to type is the one the page asks for, in every language; the backend gets the German one
  for (const word of ['ENTFERNEN', 'ZURÜCKSETZEN']) {
    const [typed, ask] = [word, `Zum Bestätigen ${word} eintippen`].map((k) => ROWS.find((r) => r[0] === k));
    for (const i of [1, 2]) assert.ok(ask[i].includes(typed[i]), ask[i]);
  }
  assert.match(page, /confirm: word \}/);
});

test('tips stay short in every language', () => {
  for (const t of TIPS) for (const [text, max] of [[t.title, 26], [t.text, 110]]) {
    for (const word of ROWS.find((r) => r[0] === text)) assert.ok(word.length <= max, word);
  }
});

test('what the backend says to devices, guests and moderators has a row', () => {
  const files = ['functions/send.js', 'functions/claim.js', 'functions/device.js', 'functions/device-circles.js', 'functions/help.js', 'functions/invite.js', 'functions/mod.js',
    'lib/rules.js', 'lib/images.js', 'lib/circles.js', 'lib/channels.js', 'lib/memberships.js', 'lib/vault.js', 'functions/vault.js', 'lib/vault-play.js', 'lib/circle-admin.js', 'lib/mod-token.js'];
  // Only the operator, Home Assistant or nobody gets to see these
  const others = [/Ungültiger Wert für „/, /^In andere Circles schreiben/, /^In seinem Heimat-Circle/, /ist privat\. Dazuholen/, /^Willkommensnachricht/, /^Geheime Nachrichten am Tag/, /^Nur für Home Assistant/, /^Verbindung zu CircleCast konnte/];
  const said = files.flatMap((f) => [...read(f).matchAll(/(?:error: |warning: |refuse\(\d+, )(?:'([^']+)'|`([^`]+)`)/g)].map((m) => m[1] || m[2]));
  assert.ok(said.length > 100);
  for (const text of new Set(said)) {
    let n = 0;
    const key = text.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, () => `{${n++}}`);
    if (!/\p{L}/u.test(key) || others.some((o) => o.test(key))) continue;
    assert.ok(KEYS.has(key) || speak('en').said(key) !== key, key);
  }
});

test('the choice of this browser, else the device\'s language, else English', () => {
  assert.equal(pick('tr', 'de-DE'), 'tr');
  assert.equal(pick(null, 'tr-TR'), 'tr');
  assert.equal(pick(null, 'de-AT'), 'de');
  assert.equal(pick(null, 'fr-FR'), 'en');
  assert.equal(pick('xx', ''), 'en');
  assert.equal(pick('constructor', undefined), 'en');
});

test('t fills in values, German stays as it is, an unknown text too', () => {
  assert.equal(speak('de').t('Heute noch {0} Nachrichten', 3), 'Heute noch 3 Nachrichten');
  assert.equal(speak('en').t('Heute noch {0} Nachrichten', 3), '3 messages left today');
  assert.equal(speak('tr').t('In {0} hast du heute schon {1} von {2}.', 'TIC', 2, 3), 'TIC: Bugün 3 hakkından 2 tanesini kullandın.');
  assert.equal(speak('en').t('An {0} senden', '{1} $& x'), 'Send to {1} $& x', 'a name is only a name');
  assert.equal(speak('en').t('Gibt es nicht'), 'Gibt es nicht');
});

test('said: the backend\'s sentences with their numbers and names', () => {
  const en = speak('en');
  assert.equal(en.said('Höchstens 50 Zeichen, das sind 61.'), 'At most 50 characters, this has 61.');
  assert.equal(en.said('Dieser Circle ist pausiert.'), 'This circle is paused.');
  assert.equal(en.said('Familie Ö. (a+b) ist pausiert.'), 'Familie Ö. (a+b) is paused.');
  assert.equal(en.said('Angelegt, aber aus: Höchstens 5 Kanäle gleichzeitig. Erst einen anderen auf 0 stellen.'), 'Created, but off: At most 5 channels at the same time. Set another one to 0 first.');
  assert.equal(en.said('TIC: Die Nachricht ist leer.'), 'TIC: The message is empty.');
  assert.equal(en.said('Etwas ganz anderes'), 'Etwas ganz anderes');
  assert.deepEqual(en.answer({ error: 'PIN nicht gefunden.', text: 'Senden' }), { error: 'PIN not found.', text: 'Senden' }, 'only error and warning');
  assert.equal(speak('de').said('PIN nicht gefunden.'), 'PIN nicht gefunden.');
  assert.equal(en.answer(null), null);
});

test('letters the pager does not know: a hint of its own, the text stays as written (Patch 123)', async () => {
  assert.equal(Layout.normalize('Işık, ğ ş İ çöü'), 'Işık, ğ ş İ çöü');
  assert.equal(Layout.normalize('u\u0308'), 'ü', 'typed as two characters');
  const hint = (text) => Layout.letterHint(Layout.unsupported(text));
  assert.match(hint('Doğum günün kutlu olsun, Işık!'), /einfache lateinische Buchstaben .*: ğ ş ı$/);
  assert.match(hint('Привет, как дела'), /: П р и в …$/, 'not the whole alphabet');
  assert.equal(hint('Größe, ça va, señor? ❤️'), null);
  assert.equal(hint('😀 →'), null, 'no letters: the words about emojis');
  const env = setup();
  const TOKEN = 'T'.repeat(43);
  env.addCircle('c-ooc', { name: 'Only One Coffee' });
  env.addDevice('app-abc123', { circleId: 'c-ooc', type: 'app', tokenHash: hashToken(TOKEN) });
  const send = loadFunctions('functions/send.js').get('send');
  const res = await send(request({ body: { text: 'Günaydın' }, headers: { authorization: `Bearer app-abc123:${TOKEN}` } }), context());
  assert.equal(res.status, 400);
  assert.equal(speak('tr').said(res.jsonBody.error), 'Pager yalnızca temel Latin harflerini tanır (A–Z, ç, ö, ü). Kullanılamaz: ı');
  assert.equal(env.t('Messages').all().length, 0);
});

test('without a language the shared files stay German (operator page, Home Assistant\'s copies)', () => {
  assert.equal(Layout.countdownText(5), 'noch 5 Tage');
  assert.equal(Layout.countdownText(1), 'noch 1 Tag');
  assert.doesNotMatch(read('web/operator.html'), /i18n\.js/);
});

test('both service workers know the words of a notification', () => {
  const [app, pager] = ['web/app/sw.js', 'web/shared/pager-sw.js'].map((f) => read(f).match(/const WORDS = \{[\s\S]*?\n\};/)[0]);
  assert.equal(app, pager);
  assert.ok(app.includes(`'${require(src('lib/images')).PUSH_TEXT}'`));
});
