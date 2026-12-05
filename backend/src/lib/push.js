// Web Push for the CircleCast app (PWA). Needs the app settings VAPID_PUBLIC_KEY,
// VAPID_PRIVATE_KEY and VAPID_SUBJECT ("mailto:…"); create the keys once with
// "npx web-push generate-vapid-keys". Without them the app still works, it just gets no
// notifications and fetches the newest message when opened.
// The push services (Google, Apple, Mozilla) only see an encrypted payload.
const webpush = require('web-push');

let ready = null;   // null = not checked yet

function configured() {
  if (ready === null) {
    const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, VAPID_SUBJECT: subject } = process.env;
    ready = !!(pub && priv && subject);
    if (ready) webpush.setVapidDetails(subject, pub, priv);
  }
  return ready;
}

const publicKey = () => (configured() ? process.env.VAPID_PUBLIC_KEY : null);

// Checks a subscription from the browser (PushSubscription.toJSON()). Returns it trimmed or null.
function cleanSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const { endpoint, keys } = sub;
  if (typeof endpoint !== 'string' || !/^https:\/\/[^\s]{10,1000}$/.test(endpoint)) return null;
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
  if (keys.p256dh.length > 200 || keys.auth.length > 100) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// Sends one notification. Returns "ok", "gone" (subscription no longer valid: delete it) or "error".
async function send(subscription, payload, { ttlSeconds = 12 * 3600, urgency = 'high' } = {}, context) {
  if (!configured()) return 'error';
  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload), { TTL: ttlSeconds, urgency });
    return 'ok';
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) return 'gone';
    context?.warn?.(`Push failed (${err.statusCode ?? err.message})`);
    return 'error';
  }
}

module.exports = { configured, publicKey, cleanSubscription, send };
