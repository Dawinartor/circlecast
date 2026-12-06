const { src } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const push = require(src('lib/push'));

const sub = (endpoint) => ({ endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } });

test('only the browsers\' push services are accepted (Patch 71b)', () => {
  for (const ok of [
    'https://fcm.googleapis.com/fcm/send/abc123',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QGx1Y2xh',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ]) assert.ok(push.cleanSubscription(sub(ok)), ok);
  for (const bad of [
    'https://example.com/push/abc123',
    'https://fcm.googleapis.com.evil.com/x123456',
    'https://evil.com/?https://fcm.googleapis.com/',
    'http://fcm.googleapis.com/fcm/send/abc123',
    'https://user:pw@fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/fcm/send/abc',
    'https://169.254.169.254/metadata/abc',
  ]) assert.equal(push.cleanSubscription(sub(bad)), null, bad);
});

test('a malformed subscription is refused', () => {
  assert.equal(push.cleanSubscription(null), null);
  assert.equal(push.cleanSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc' }), null);
  assert.equal(push.cleanSubscription({ ...sub('https://fcm.googleapis.com/fcm/send/abc'), keys: { p256dh: 'x'.repeat(300), auth: 'a' } }), null);
});

test('send: a stored subscription to another host counts as gone', async () => {
  process.env.VAPID_PUBLIC_KEY = 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM';
  process.env.VAPID_PRIVATE_KEY = 'tUxbf-Mf2-uTdNyoIdFg1cXWUAAAAAAAAAAAAAAAAAA';
  process.env.VAPID_SUBJECT = 'mailto:test@example.com';
  assert.equal(await push.send(sub('https://example.com/push/abc123'), { type: 'message' }), 'gone');
});
