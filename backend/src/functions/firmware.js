// GET /api/firmware/{file}  Firmware images for updates over the air (see lib/firmware.js).
// Anonymous on purpose: the firmware is open source anyway, and a pager only installs an
// image whose signature matches the public key in its own firmware.
const fs = require('node:fs/promises');
const { app } = require('@azure/functions');
const { firmwareFile } = require('../lib/firmware');

app.http('firmware', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'firmware/{file}',
  handler: async (request, context) => {
    const file = firmwareFile(request.params.file);
    if (!file) return { status: 404 };
    const body = await fs.readFile(file);
    context.log(`Firmware ${request.params.file} downloaded (${body.length} bytes)`);
    return {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
      body,
    };
  },
});
