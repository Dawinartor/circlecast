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

// The push services of the browsers. The backend POSTs to the subscription's endpoint, so only
// these hosts are accepted: otherwise anyone with an app token could make it call any address.
//   Chrome, Edge (Android), Opera, Samsung: fcm.googleapis.com
//   Firefox: *.push.services.mozilla.com    Safari, iOS: *.push.apple.com
//   Edge (Windows): *.notify.windows.com
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

function allowedEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { return false; }
  return url.protocol === 'https:' && !url.username && !url.password && (url.port === '' || url.port === '443')
    && PUSH_HOSTS.some((re) => re.test(url.hostname));
}

// Checks a subscription from the browser (PushSubscription.toJSON()). Returns it trimmed or null.
function cleanSubscription(sub) {
  if (!sub || typeof sub !== 'object') return null;
  const { endpoint, keys } = sub;
  if (typeof endpoint !== 'string' || !/^https:\/\/[^\s]{10,1000}$/.test(endpoint) || !allowedEndpoint(endpoint)) return null;
  if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') return null;
  if (keys.p256dh.length > 200 || keys.auth.length > 100) return null;
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

// Sends one notification. Returns "ok", "gone" (subscription no longer valid: delete it) or "error".
async function send(subscription, payload, { ttlSeconds = 12 * 3600, urgency = 'high' } = {}, context) {
  if (!configured()) return 'error';
  if (!allowedEndpoint(subscription?.endpoint)) return 'gone';   // saved before the allowlist: drop it
  try {
    await webpush.sendNotification(subscription, JSON.stringify(payload), { TTL: ttlSeconds, urgency });
    return 'ok';
  } catch (err) {
    if (err.statusCode === 404 || err.statusCode === 410) return 'gone';
    context?.warn?.(`Push failed (${err.statusCode ?? err.message})`);
    return 'error';
  }
}

module.exports = { configured, publicKey, allowedEndpoint, cleanSubscription, send };
