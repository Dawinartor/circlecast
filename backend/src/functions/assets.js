// GET /api/assets/{file}  Static files for the send page and the admin page:
// app icons and web manifest (copies of brand/web/*, because only backend/ is deployed)
// and the shared display layout script for the live preview, plus the preview font
// (JetBrains Mono, SIL Open Font License 1.1, subset to Latin-1), and the five emoji pictures
// (copies of brand/emoji, see firmware/tools/make_emoji.py). Served from here instead of
// Google Fonts, so visitors' IP addresses don't go to a third party.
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

// Loaded once at startup; only these files can be requested
const FILES = new Map(
  DIRS.flatMap((dir) => fs.readdirSync(dir)
    .filter((f) => TYPES[path.extname(f)])
    .map((f) => [f, fs.readFileSync(path.join(dir, f))]))
);

app.http('assets', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'assets/{file}',
  handler: async (request) => {
    const file = request.params.file;
    if (!FILES.has(file)) return { status: 404 };
    return {
      headers: {
        'Content-Type': TYPES[path.extname(file)],
        'Cache-Control': 'public, max-age=604800',
        'X-Content-Type-Options': 'nosniff',
      },
      body: FILES.get(file),
    };
  },
});
