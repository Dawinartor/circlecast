// Fetching a feed (Patch 77): only HTTPS, also after redirects (at most 3), 10 s, at most 1 MB,
// conditional with ETag / Last-Modified, so an unchanged feed costs almost nothing.
// Returns { status: "not-modified" } or { status: "ok", body, etag, lastModified }; throws an
// Error with a short English reason (logged without contents, shown as "Fehler" on the page).
const MAX_BYTES = 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

let fetchImpl = (...args) => fetch(...args);
// Tests put a fake in place of fetch
function setFetchForTests(fn) {
  if (process.env.NODE_ENV !== 'test') throw new Error('setFetchForTests only in tests');
  fetchImpl = fn ?? ((...args) => fetch(...args));
}

// Since Patch 78b moderators enter feed addresses: nothing local or private (also after redirects).
// Only the address as written; a public name that resolves to a private address still passes.
function privateHost(host) {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  const v4 = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (h.includes(':')) return h === '::1' || h === '::' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h) || h.startsWith('::ffff:');
  return false;
}

function httpsUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('invalid address'); }
  if (u.protocol !== 'https:') throw new Error('only https');
  if (privateHost(u.hostname)) throw new Error('local address');
  return u;
}

async function readLimited(res, maxBytes) {
  const length = Number(res.headers.get('content-length'));
  if (Number.isFinite(length) && length > maxBytes) throw new Error('too large');
  if (!res.body?.getReader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > maxBytes) throw new Error('too large');
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('too large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchFeed(url, { etag, lastModified } = {}, { timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES } = {}) {
  let u = httpsUrl(url);
  const headers = { 'User-Agent': 'CircleCast feed reader', Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' };
  if (etag) headers['If-None-Match'] = etag;
  if (lastModified) headers['If-Modified-Since'] = lastModified;
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; ; hop++) {
    let res;
    try {
      res = await fetchImpl(u.href, { headers, redirect: 'manual', signal });
    } catch (err) {
      throw new Error(err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timeout' : 'not reachable');
    }
    if (res.status >= 300 && res.status < 400 && res.status !== 304) {
      if (hop >= MAX_REDIRECTS) throw new Error('too many redirects');
      const location = res.headers.get('location');
      if (!location) throw new Error(`HTTP ${res.status} without location`);
      u = httpsUrl(new URL(location, u).href);   // a redirect to http:// is refused
      continue;
    }
    if (res.status === 304) return { status: 'not-modified' };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let body;
    try {
      body = await readLimited(res, maxBytes);
    } catch (err) {
      throw new Error(err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timeout' : err.message);
    }
    return { status: 'ok', body, etag: res.headers.get('etag') || '', lastModified: res.headers.get('last-modified') || '' };
  }
}

module.exports = {
  privateHost, fetchFeed, setFetchForTests, MAX_BYTES };
