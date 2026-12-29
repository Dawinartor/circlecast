// The project page (web/project/index.html) with the current firmware release in it, read from
// backend/firmware/manifest.json (lib/firmware.js). "ready" needs the full image for new pagers
// ("full", since Patch 137 made by firmware/tools/release.py); a release without it only shows its
// version, and flashing is hidden.
const fs = require('node:fs');
const path = require('node:path');
const { loadManifest } = require('./firmware');

const DIR = path.join(__dirname, '..', 'web', 'project');
const TEMPLATE = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const CHIP = 'esp32c3';

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const germanDate = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : `vom ${date.toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' })}`;
};

function projectPage(manifest = loadManifest()) {
  const full = manifest?.builds?.[CHIP]?.full;
  const values = {
    state: full ? 'ready' : 'missing',
    version: manifest?.version ?? '',
    date: manifest ? germanDate(manifest.createdAt) : '',
    file: full?.file ?? '',
    size: full?.size ?? '',
    sha256: full?.sha256 ?? '',
  };
  return TEMPLATE.replace(/\{\{(\w+)\}\}/g, (all, name) => (name in values ? escapeHtml(values[name]) : all));
}

module.exports = { projectPage, DIR };
