// GET /api/assets/{file}  App icons and the web manifest for the send page and the admin page,
// so a page saved to the home screen shows the CircleCast icon instead of a letter.
// Copies of brand/web/*, because only backend/ is deployed.
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('@azure/functions');

const DIR = path.join(__dirname, '..', 'web', 'icons');
const TYPES = { '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// Loaded once at startup; only these files can be requested
const FILES = new Map(
  fs.readdirSync(DIR)
    .filter((f) => TYPES[path.extname(f)])
    .map((f) => [f, fs.readFileSync(path.join(DIR, f))])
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
      },
      body: FILES.get(file),
    };
  },
});
