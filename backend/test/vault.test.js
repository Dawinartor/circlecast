// Patch 133: the vault (add-on "vault"): riddle packs, rules, sending, playing, delivery, operator
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const vault = require(src('lib/vault'));
const { PACKS, themes, riddlesOf } = require(src('lib/riddles'));
const { sendToken, sentTodayCount } = require(src('lib/rules'));
const { runDispatch } = require(src('lib/dispatcher'));
const { hashToken, newToken } = require(src('lib/auth'));
const { ACTIONS } = require(src('lib/circle-admin'));
const { OPERATOR_ACTIONS } = require(src('lib/operator'));
const { getCircle, resetCircle } = require(src('lib/circles'));
const { contentOf } = vault;
const { twinMessage } = require(src('lib/twin-message'));
const memberships = require(src('lib/memberships'));
const handlers = loadFunctions('functions/send.js', 'functions/vault.js', 'functions/device.js', 'functions/cleanup.js');

const T10 = Date.parse('2027-01-05T09:00:00Z');   // 10:00 Berlin
const TEXT = 'Ich ziehe im Sommer nach Porto!';
const SECRET = { theme: 'physics', variation: 2, order: [2, 1, 4, 3] };
let env;
let clock;
const post = (name, body, headers) => handlers.get(name)({ ...request({ body, headers }), url: 'https://cc.test/api/x', params: {} }, context());
const as = (id) => ({ device: id, token: sendToken(env.iot.devices.get(id).authentication.symmetricKey.primaryKey) });
const send = (id, over = {}) => post('send', { ...as(id), text: TEXT, secret: SECRET, ...over });
const row = () => env.t('Vaults').all()[0];
const playerOf = (seat) => JSON.parse(row().players)[seat].id;
const seatOf = (id) => JSON.parse(row().players).findIndex((p) => p.id === id);
const plug = (id, socket) => post('vault-plug', { ...as(id), circleId: 'c-v', id: row().rowKey, socket });
const right = (seat) => plug(playerOf(seat), SECRET.order[seat]);
const mine = async (id) => (await post('vault', as(id))).jsonBody.items[0];

beforeEach(async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T10 });
  clock = t.mock.timers;
  env = setup();
  memberships.clearCache();
  env.t('State').put({ partitionKey: 'state', rowKey: 'addons', vault: true });
  env.addCircle('c-v', { name: 'Vier', vaultAllowed: true, maxPerDay: 2, maxWaiting: 3, gap: 15 });
  for (const n of [1, 2, 3, 4]) env.addDevice(`pager-${n}`, { circleId: 'c-v', connected: true, firmware: 'v0.10.0' });
});
async function sent(id = 'pager-1', over) {
  const res = await send(id, over);
  assert.equal(res.status, 202, JSON.stringify(res.jsonBody));
  await runDispatch(context());
}

// ---------- Packs and rules ----------

test('riddle packs: 4 themes, 12 variations, a riddle for each of the 8 sockets, short and no two alike', () => {
  assert.deepEqual(themes().map((t) => t.name), ['Mathematik', 'Physik', 'Politik', 'Architektur']);
  const all = [];
  for (const p of PACKS) {
    assert.match(p.id, /^[a-z]+$/);
    assert.equal(p.variations.length, 12);
    for (const v of p.variations) {
      assert.equal(v.length, 8);
      for (const r of v) { assert.ok(r.q && r.a, p.id); assert.ok(r.q.length <= 110, r.q); all.push(r.q); }
    }
  }
  assert.equal(new Set(all).size, 384);
  assert.equal(riddlesOf('math', 1, 3).length, 3);
  for (const bad of [['chess', 1], ['math', 0], ['math', 13], ['math', '1']]) assert.equal(riddlesOf(...bad), null);
});

test('how many cables open and lose it, and who has how many fuses', () => {
  assert.deepEqual([2, 3, 4, 5, 6, 7, 8].map((n) => [vault.need(n), vault.fatal(n)]), [[2, 1], [2, 2], [3, 2], [4, 2], [4, 3], [5, 3], [6, 3]]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => vault.fusesFor(6, k)), [3, 3, 3, 1, 1, 1]);
  assert.deepEqual([0, 1, 2].map((k) => vault.fusesFor(3, k)), [1, 1, 1]);
});

test('noise keeps spaces, lines and length; a seat reads every n-th letter', () => {
  const text = 'Ab c\ndü!';
  const n = vault.noise(text, 'k', 2);
  assert.equal([...n].length, [...text].length);
  assert.deepEqual([n[2], n[4]], [' ', '\n']);
  assert.equal(n, vault.noise(text, 'k', 2), 'always the same');
  const half = [...vault.noise(text, 'k', 2, (s) => s === 0)];
  assert.deepEqual([half[0], half[3], half[6]], ['A', 'c', 'ü'], 'the first, third and fifth letter');
  assert.notEqual(vault.noise('aaaa', 'k', 2), 'aaaa');
});

test('cables: 2 to 8 devices that may write; Home Assistant has none', async () => {
  const c = await getCircle('c-v');
  const devices = (n, type = 'pager') => Array.from({ length: n }, (_, i) => ({ rowKey: `${type}-x${i}`, type, circleId: 'c-v', createdAt: `2026-01-0${i + 1}` }));
  assert.equal(vault.cables(c, devices(1), []), null);
  assert.equal(vault.cables(c, [...devices(1), ...devices(3, 'ha')], []), null);
  assert.equal(vault.cables(c, devices(9), []), null);
  for (let n = 2; n <= 8; n++) {
    const { seats } = vault.cables(c, devices(n), []);
    assert.equal(new Set(seats.map((s) => s.at)).size, n);
    assert.equal(new Set(seats.map((s) => s.color)).size, n);
  }
});

// ---------- Sending ----------

test('a secret message is queued as "Geheime Nachricht", its text only in Vaults', async () => {
  const res = await send('pager-1');
  assert.equal(res.status, 202);
  const msg = env.t('Messages').all()[0];
  assert.equal(msg.text, 'Geheime Nachricht');
  assert.equal(msg.vault, true);
  assert.equal(row().text, TEXT);
  assert.equal(row().state, 'waiting');
  assert.equal(JSON.stringify(res.jsonBody).includes(TEXT), false);
  assert.equal(res.jsonBody.status.sentToday, 0, 'has its own limit');
  assert.equal(res.jsonBody.status.vault.send.left, 1);
  assert.equal(res.jsonBody.status.vault.send.seats.length, 4);
  assert.deepEqual((await post('vault', as('pager-2'))).jsonBody, { missing: 0, items: [] }, 'nobody learns that one is waiting');
  const mod = await ACTIONS.overview({ circle: await getCircle('c-v', { fresh: true }), body: {}, query: new URLSearchParams(), context: context(), role: 'moderator' });
  assert.equal(JSON.stringify(mod.jsonBody).includes(TEXT), false, 'the moderator does not see it either');
});

test('limit per device and day, withdrawing gives it back', async () => {
  await send('pager-1'); await send('pager-1');
  const third = await send('pager-1');
  assert.equal(third.status, 429);
  assert.match(third.jsonBody.error, /Heute geht keine geheime/);
  assert.equal((await send('pager-1', { secret: undefined })).status, 202, 'a normal one still goes');
  await post('withdraw', { ...as('pager-1'), id: env.t('Messages').all().find((m) => m.vault).rowKey });
  assert.equal(await sentTodayCount('pager-1', { vault: true }), 1);
  assert.equal((await send('pager-1')).status, 202);
});

test('refused: add-on off, wrong order, wrong riddle, with a picture, several circles, alone', async () => {
  for (const order of [[1, 1, 2, 3], [1, 2, 3, 5], ['1', 2, 3, 4], undefined, 'zufall']) assert.equal((await send('pager-1', { secret: { ...SECRET, order } })).status, 400, String(order));
  assert.equal((await send('pager-1', { secret: { ...SECRET, order: [1, 2, 3] } })).status, 409, 'somebody came meanwhile');
  assert.equal((await send('pager-1', { secret: { ...SECRET, theme: 'chess' } })).status, 400);
  assert.equal((await send('pager-1', { secret: null })).status, 400);
  assert.equal(env.t('Messages').all().length, 0);
  env.t('Circles').put({ partitionKey: 'circle', rowKey: 'c-v', name: 'Vier' });
  require(src('lib/circles')).clearCache();
  assert.equal((await send('pager-1')).status, 403);
  assert.equal((await post('status', as('pager-1'))).jsonBody.vault, undefined);
});

test('random: every cable has another socket, and the sender does not learn which', async () => {
  await sent('pager-1', { secret: { ...SECRET, order: 'random' } });
  assert.deepEqual(JSON.parse(row().order).sort(), [1, 2, 3, 4]);
  const item = await mine('pager-1');
  assert.equal(item.own, true);
  assert.equal(JSON.stringify(item).includes('solution'), false);
});

// ---------- Playing ----------

test('arrival: noise on every pager, the cables beside it, no text anywhere', async () => {
  await sent();
  const m = env.iot.sentTo('pager-2').at(-1);
  assert.equal([...m.text].length, TEXT.length);
  assert.notEqual(m.text, TEXT);
  assert.equal(m.vault.state, 'open');
  assert.match(m.vault.seats, /^0:EF9F27:0,3:00B6E7:0,6:FF699C:0,9:EFEFEF:0$/);
  assert.ok(Buffer.byteLength(JSON.stringify({ properties: { desired: { lastMessage: twinMessage(m) } } })) <= 512, 'one IoT unit');
  const latest = (await handlers.get('device-latest')(request({ method: 'GET', headers: { authorization: `Bearer pager-2:${as('pager-2').token}` } }), context())).jsonBody.message;
  assert.equal(latest.text, m.text);
  assert.deepEqual(latest.vault, m.vault);
  assert.equal(JSON.stringify([env.iot.sent, env.t('State').all(), env.t('Messages').all()]).includes(TEXT), false);
  assert.equal((await post('status', as('pager-3'))).jsonBody.vault.missing, 1);
});

test('three of four right cables open it for all: every pager follows, then a new message with the text', async () => {
  await sent();
  const first = env.iot.sentTo('pager-4').at(-1);
  const one = await right(0);
  assert.equal(one.jsonBody.outcome, 'right');
  const second = env.iot.sentTo('pager-4').at(-1);
  assert.equal(second.id, first.id, 'the same message: no new arrival');
  assert.equal(second.vault.seats.split(',')[0], '0:EF9F27:1');
  assert.equal(second.text[0], TEXT[0]);
  assert.equal(env.iot.desired('pager-4').lastMessage.text, second.text, 'also for pagers that are off');
  clock.tick(60_000);
  await right(1);
  assert.equal((await mine(playerOf(3))).state, 'open');
  const last = await right(2);
  assert.equal(last.jsonBody.item.state, 'cracked');
  assert.equal(last.jsonBody.item.text, TEXT);
  assert.equal(last.jsonBody.item.seats[3].solution, 3, 'now everybody may know');
  const m = env.iot.sentTo('pager-4').at(-1);
  assert.notEqual(m.id, first.id);
  assert.equal(m.text, TEXT);
  assert.equal(m.vault.state, 'cracked');
  assert.equal(env.t('Messages').all()[0].text, TEXT, 'the history has it from now on');
  assert.equal((await right(3)).status, 409, 'over');
  assert.equal((await post('status', as('pager-3'))).jsonBody.vault.missing, 0);
});

test('a wrong socket costs a fuse and tells the direction, only to the player; nothing goes out', async () => {
  await sent();
  const before = env.iot.sent.length;
  const id = playerOf(0);   // its socket: 2
  const r = await plug(id, 4);
  assert.equal(r.jsonBody.outcome, 'wrong');
  assert.deepEqual(r.jsonBody.item.me.tried, [{ socket: 4, hint: 'left' }]);
  assert.equal(r.jsonBody.item.me.fuses, 1, 'the first of four has two');
  assert.equal(env.iot.sent.length, before);
  assert.equal((await plug(id, 4)).status, 409, 'the same one again costs nothing');
  assert.equal((await mine(id)).me.fuses, 1);
  assert.equal(JSON.stringify(await mine(playerOf(1))).includes('left'), false);
  assert.deepEqual((await plug(id, 1)).jsonBody.outcome, 'burnt');
  assert.equal(env.iot.sentTo(id).at(-1).vault.seats.split(',')[0], '0:EF9F27:2');
  assert.equal((await plug(id, 2)).status, 409, 'burnt');
});

test('two burnt cables of four lose it: the text is gone for good', async () => {
  await sent();
  const [a, b, c] = [0, 1, 2].map(playerOf);
  await plug(a, 4); await plug(a, 1);
  await plug(b, 2);
  const taken = await right(3);
  assert.equal(taken.jsonBody.outcome, 'right');
  const r = await plug(b, 4);
  assert.equal(r.jsonBody.item.state, 'lost');
  assert.equal(JSON.stringify(env.t('Vaults').all()).includes(TEXT), false);
  assert.equal(env.t('Messages').all()[0].text, 'Geheime Nachricht');
  assert.equal(env.iot.sentTo(c).at(-1).vault.state, 'lost');
  assert.equal(r.jsonBody.item.me.solution.socket, 1);
  assert.ok(r.jsonBody.item.me.solution.text);
});

test('taken sockets, wrong numbers, strangers and circles without the add-on', async () => {
  await sent();
  await right(0);
  assert.equal((await plug(playerOf(1), 2)).status, 409);
  for (const s of [0, 5, 1.5, '1', undefined]) assert.equal((await plug(playerOf(1), s)).status, 400, String(s));
  env.addDevice('pager-5', { circleId: 'c-v', connected: true });
  assert.equal((await plug('pager-5', 1)).status, 403, 'came later');
  assert.equal((await mine('pager-5')).me, null);
  env.addCircle('c-w', { name: 'Fremd' });
  env.addDevice('pager-9', { circleId: 'c-w', connected: true });
  assert.equal((await plug('pager-9', 1)).status, 404);
  assert.deepEqual((await post('vault', as('pager-9'))).jsonBody.items, []);
  assert.equal((await post('vault', { device: 'pager-1', token: 'x'.repeat(16) })).status, 401);
});

test('two cables at the same moment both count', async () => {
  await sent();
  const results = await Promise.all([right(0), right(1)]);
  assert.deepEqual(results.map((r) => r.jsonBody.outcome), ['right', 'right']);
  assert.equal((await mine('pager-1')).right, 2);
  assert.equal(env.iot.sentTo('pager-1').at(-1).vault.seats.match(/:1/g).length, 2);
});

test('a pager that shows something newer keeps it', async () => {
  await sent();
  clock.tick(20 * 60_000);
  await post('send', { ...as('pager-2'), text: 'Kaffee?' });
  await runDispatch(context());
  const before = env.iot.sent.length;
  await right(0);
  assert.equal(env.iot.sent.length, before);
  assert.equal(env.iot.desired('pager-1').lastMessage.text, 'Kaffee?');
  assert.equal((await mine('pager-1')).right, 1, 'the game goes on at the phone');
});

test('after 24 hours it is lost and leaves the list; the cleanup deletes it a day later', async () => {
  await sent();
  clock.tick(24 * 60 * 60_000 + 60_000);
  assert.equal((await right(0)).status, 409);
  await runDispatch(context());
  assert.equal(row().state, 'lost');
  assert.equal(JSON.stringify(row()).includes(TEXT), false);
  assert.equal(env.iot.sentTo('pager-1').at(-1).vault.state, 'lost');
  assert.deepEqual((await post('vault', as('pager-1'))).jsonBody.items, []);
  assert.equal(await vault.deleteOldVaults(), 0);
  clock.tick(24 * 60 * 60_000);
  assert.equal(await vault.deleteOldVaults(), 1);
  const msg = env.t('Messages').all()[0];
  assert.deepEqual(await contentOf(msg, 'c-v'), { text: 'Geheime Nachricht' });
});

test('app: notified that there is one and when it is over, never with the text before', async () => {
  const push = require(src('lib/push'));
  const got = [];
  const real = { configured: push.configured, send: push.send };
  push.configured = () => true;
  push.send = async (s, payload) => { got.push(payload); return 'ok'; };
  try {
    const token = newToken();
    env.t('Devices').put({ partitionKey: 'device', rowKey: 'pager-4', type: 'app', circleId: 'c-v', tokenHash: hashToken(token), push: '{"endpoint":"x"}', createdAt: new Date().toISOString() });
    await sent();
    assert.deepEqual([got[0].text, got[0].vault], ['Geheime Nachricht', { state: 'open' }]);
    for (const s of [0, 1, 2, 3].filter((x) => playerOf(x) !== 'pager-4').slice(0, 3)) await right(s);
    assert.equal(got.length, 2, 'nothing in between');
    assert.deepEqual([got[1].text, got[1].vault], [TEXT, { state: 'cracked' }]);
  } finally { Object.assign(push, real); }
});

test('riddles to choose from, with the solutions for the sender', async () => {
  const { riddles } = (await post('vault-riddles', { ...as('pager-1'), theme: 'math', variation: 12 })).jsonBody;
  assert.equal(riddles.length, 8);
  assert.ok(riddles.every((r) => r.q && r.a));
  assert.equal((await post('vault-riddles', { ...as('pager-1'), theme: 'math', variation: 13 })).status, 400);
});

// ---------- Operator ----------

test('the operator sets the limit per circle, 1 to 10, and nothing above the IoT limit', async () => {
  const update = (body) => OPERATOR_ACTIONS['circle-update']({ body: { circleId: 'c-v', ...body }, context: context() });
  assert.equal((await getCircle('c-v')).vaultPerDay, 2);
  assert.equal((await update({ vaultPerDay: 5 })).jsonBody.circle.vaultPerDay, 5);
  for (const bad of [0, 11, 'x']) assert.equal((await update({ vaultPerDay: bad })).status, 400);
  await resetCircle('c-v');
  assert.equal((await getCircle('c-v', { fresh: true })).vaultPerDay, 5, 'the operator\'s, stays after a reset');
  for (let i = 5; i <= 8; i++) env.addDevice(`pager-${i}`, { circleId: 'c-v' });
  assert.equal((await update({ vaultPerDay: 6 })).jsonBody.ok, true);
  const high = await update({ vaultPerDay: 10 });
  assert.equal(high.status, 409);   // 8 x 10 x 8 x 9 x 2 units
  assert.match(high.jsonBody.error, /8000/);
  const view = (await require(src('lib/operator')).view({ query: null, context: context() })).jsonBody.circles.find((c) => c.id === 'c-v');
  assert.deepEqual([view.vaultGranted, view.vaultPerDay, view.players], [true, 6, 8]);
});

test('resetting the circle deletes its vaults', async () => {
  await sent();
  await ACTIONS.reset({ circle: await getCircle('c-v', { fresh: true }), body: { scope: 'circle', confirm: 'ZURÜCKSETZEN' }, query: new URLSearchParams(), context: context(), role: 'moderator' });
  assert.equal(env.t('Vaults').all().length, 0);
});

// ---------- Without a cable, and operator pagers (Patch 144) ----------

test('who has no cable learns why: reads along, or may write only since then', async () => {
  env.addCircle('c-x', { name: 'Anderswo', vaultAllowed: true });
  env.addDevice('pager-r', { circleId: 'c-x', connected: true });
  env.addDevice('pager-op', { circleId: 'c-x', connected: true, operator: true });
  for (const id of ['pager-r', 'pager-op']) env.t('Memberships').put({ partitionKey: 'c-v', rowKey: id, role: 'listen' });
  memberships.clearCache();
  await sent();
  assert.equal(JSON.parse(row().players).length, 4, 'reading along gives no cable');
  assert.equal((await mine('pager-r')).why, 'reads');
  assert.equal((await mine('pager-op')).why, 'operator');
  assert.equal((await mine('pager-1')).why, undefined);
  env.addDevice('pager-5', { circleId: 'c-v', connected: true });
  assert.equal((await mine('pager-5')).why, 'late');
  await memberships.setAccess({ rowKey: 'pager-r', circleId: 'c-x', type: 'pager' }, { write: ['c-v'] });
  assert.equal((await mine('pager-r')).why, 'late');
  assert.equal((await plug('pager-r', 1)).status, 403);
});

test('an operator pager that sends a secret message into another circle gets a cable there', async () => {
  const key = newToken();
  env.addCircle('c-x', { name: 'Anderswo' });   // its home: no vault there, and it reads along nowhere
  env.addDevice('pager-op', { circleId: 'c-x', connected: true, operator: true, operatorKeyHash: hashToken(key) });
  const headers = { 'x-operator-key': key };
  const status = (await post('status', as('pager-op'), headers)).jsonBody;
  assert.equal(status.targets.find((t) => t.id === 'c-v').vault.seats.length, 5, 'the lock shows its cable too');
  assert.equal(status.vault.themes.length, 4);
  assert.equal(status.vault.missing, 0);

  const secret = { ...SECRET, order: [2, 1, 4, 3, 5] };
  const body = { ...as('pager-op'), text: TEXT, circles: ['c-v'], secret };
  assert.equal((await post('send', body)).status, 403, 'not without its key');
  const res = await post('send', body, headers);
  assert.equal(res.status, 202, JSON.stringify(res.jsonBody));
  await runDispatch(context());
  const seat = seatOf('pager-op');
  assert.ok(seat >= 0);
  const item = await mine('pager-op');
  assert.ok(item.own && item.me.seat === seat && item.circle.id === 'c-v');
  assert.equal((await post('status', as('pager-op'))).jsonBody.vault.missing, 1);
  assert.equal((await plug('pager-op', secret.order[seat])).jsonBody.outcome, 'right');

  // What others send there stays theirs
  clock.tick(60 * 60_000);
  await sent('pager-1');
  const rows = env.t('Vaults').all();
  assert.deepEqual(rows.map((r) => JSON.parse(r.players).length).sort(), [4, 5]);
  assert.equal((await post('vault', as('pager-op'))).jsonBody.items.length, 1);
});

test('with 8 players there is no room for the operator pager', () => {
  const devices = Array.from({ length: 8 }, (_, i) => ({ rowKey: 'p' + i, circleId: 'c-v' }));
  const op = { rowKey: 'op', circleId: 'c-x', operator: true };
  assert.equal(vault.cables({ id: 'c-v' }, [...devices, op], [], 'op'), null);
  assert.equal(vault.cables({ id: 'c-v' }, [...devices, op], [], 'p0').ids.length, 8);
  assert.equal(vault.cables({ id: 'c-v' }, [devices[0], op], [], 'op').ids.length, 2);
  assert.equal(vault.cables({ id: 'c-v' }, [devices[0], { ...op, operator: false }], [], 'op'), null, 'only operator pagers');
});
