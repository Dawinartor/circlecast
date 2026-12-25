// GET /api/app/{file}  The CircleCast app (PWA, files in web/app):
//   start            the app itself (manifest start_url; the service worker scope is /api/app/)
//   app.js           its script (external, so the CSP needs no inline hash)
//   sw.js            service worker: offline start and notifications
//   app.webmanifest  makes it installable (home screen)
// Same origin as the API: no CORS. Shared files (layout, fonts, icons, emojis) come from /api/assets.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('@azure/functions');
const { htmlHeaders } = require('../lib/security');

const DIR = path.join(__dirname, '..', 'web', 'app');
const FILES = {
  start: { file: 'start.html', type: 'text/html; charset=utf-8' },
  'app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  'sw.js': { file: 'sw.js', type: 'text/javascript; charset=utf-8' },
  'app.webmanifest': { file: 'app.webmanifest', type: 'application/manifest+json' },
};

// Loaded once at startup; the ETag lets phones check for a new version cheaply
const LOADED = new Map(Object.entries(FILES).map(([name, f]) => {
  const body = fs.readFileSync(path.join(DIR, f.file), 'utf8');
  const etag = '"' + crypto.createHash('sha256').update(body).digest('base64url').slice(0, 16) + '"';
  return [name, { ...f, body, etag }];
}));

app.http('app', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'app/{file}',
  handler: async (request) => {
    const entry = LOADED.get(request.params.file);
    if (!entry) return { status: 404 };
    const headers = entry.type.startsWith('text/html')
      ? { ...htmlHeaders(entry.body, { blobImages: true }), 'Cache-Control': 'no-cache' }
      : { 'Content-Type': entry.type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
    headers.ETag = entry.etag;
    if (request.headers.get('if-none-match') === entry.etag) return { status: 304, headers };
    return { headers, body: entry.body };
  },
});
