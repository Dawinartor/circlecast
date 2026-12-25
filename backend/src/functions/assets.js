// GET /api/assets/{file}  Static files for the send page and the admin page:
// app icons and web manifest (copies of brand/web/*, because only backend/ is deployed)
// and the shared display layout script for the live preview, plus the preview font
// (JetBrains Mono, SIL Open Font License 1.1, subset to Latin-1), and the emoji pictures
// (copies of brand/emoji, see firmware/tools/make_emoji.py). Served from here instead of
// Google Fonts, so visitors' IP addresses don't go to a third party.
// pager-sw.js: the service worker of the pager's send page (notifications, Patch 92).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('@azure/functions');

const DIRS = ['icons', 'shared', 'emoji'].map((d) => path.join(__dirname, '..', 'web', d));
const TYPES = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
};

// Loaded once at startup; only these files can be requested. The ETag is a hash of the content:
// browsers ask again on every page load and get a short "304 Not Modified" while nothing changed,
// so a new emoji picture or script reaches every phone with the next deploy, not a week later.
const FILES = new Map(
  DIRS.flatMap((dir) => fs.readdirSync(dir)
    .filter((f) => TYPES[path.extname(f)])
    .map((f) => {
      const body = fs.readFileSync(path.join(dir, f));
      const etag = '"' + crypto.createHash('sha256').update(body).digest('base64url').slice(0, 16) + '"';
      return [f, { body, etag }];
    }))
);

app.http('assets', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'assets/{file}',
  handler: async (request) => {
    const file = request.params.file;
    const entry = FILES.get(file);
    if (!entry) return { status: 404 };
    const headers = {
      'Content-Type': TYPES[path.extname(file)],
      'Cache-Control': 'public, no-cache',   // keep a copy, but check it is still current
      ETag: entry.etag,
      'X-Content-Type-Options': 'nosniff',
    };
    // The send page's service worker (Patch 92) lives here but covers /api/s and /api/compose
    if (file === 'pager-sw.js') headers['Service-Worker-Allowed'] = '/api/';
    if (request.headers.get('if-none-match') === entry.etag) return { status: 304, headers };
    return { headers, body: entry.body };
  },
});
