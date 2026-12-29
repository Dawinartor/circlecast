// GET /api/projekt          Public project page: what CircleCast is, a demo, cases, wiring, firmware
// GET /api/projekt/{file}   Its scripts, fonts, 3D models and the print files (web/project)
// Everything comes from here, nothing from other sites: no visitor's address goes to a third
// party, and the CSP stays as strict as on the other pages. The print files are copies of case/,
// because only backend/ is deployed (a test compares them). The firmware itself: /api/firmware/{file}.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('@azure/functions');
const { htmlHeaders } = require('../lib/security');
const { projectPage, DIR } = require('../lib/project-page');

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.3mf': 'model/3mf',
};

// Loaded once at startup; the ETag makes a new version reach every browser with the next deploy
const FILES = new Map(fs.readdirSync(DIR).filter((f) => TYPES[path.extname(f)]).map((f) => {
  const body = fs.readFileSync(path.join(DIR, f));
  return [f, { body, etag: `"${crypto.createHash('sha256').update(body).digest('base64url').slice(0, 16)}"` }];
}));

app.http('project', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'projekt',
  handler: async () => {
    const page = projectPage();
    return { headers: htmlHeaders(page), body: page };
  },
});

app.http('project-files', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'projekt/{file}',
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
    if (request.headers.get('if-none-match') === entry.etag) return { status: 304, headers };
    return { headers, body: entry.body };
  },
});
