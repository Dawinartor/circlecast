// Firmware release for updates over the air, made by firmware/tools/release.py:
//   backend/firmware/manifest.json   { version, createdAt, builds: { <chip>: { file, size, sha256, sig } } }
//   backend/firmware/<file>.bin      one signed app image per chip
//   builds.<chip>.full { file, size, sha256 }   bootloader, partition table and app in one image, for
//                                    a new pager over USB (project page, Patch 137); never sent to pagers
// Deployed together with the backend. Without a release the folder is missing and
// updates are simply not offered.
const fs = require('node:fs');
const path = require('node:path');

// FIRMWARE_DIR: another folder, only for the tests (they never touch the real release)
const DIR = process.env.FIRMWARE_DIR || path.join(__dirname, '..', '..', 'firmware');
const FILE_PATTERN = /^circlecast-[a-z0-9]+-[A-Za-z0-9._-]+\.bin$/;

// Read on every call: small file, and a deployment replaces it anyway
function loadManifest() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
    if (typeof manifest.version !== 'string' || typeof manifest.builds !== 'object') return null;
    return manifest;
  } catch {
    return null;
  }
}

// Path of a release file, or null if it isn't part of the current release
function firmwareFile(name) {
  const manifest = loadManifest();
  if (!manifest || !FILE_PATTERN.test(name)) return null;
  const known = Object.values(manifest.builds).some((b) => b && (b.file === name || b.full?.file === name));
  return known ? path.join(DIR, name) : null;
}

// What the pager needs in its desired property "ota" (see firmware/src/ota.h)
function otaFor(manifest, chip) {
  const build = manifest?.builds?.[chip];
  if (!build) return null;
  return {
    version: manifest.version,
    path: `/api/firmware/${build.file}`,
    size: build.size,
    sha256: build.sha256,
    sig: build.sig,
  };
}

// Firmware facts from a twin's reported properties. Pagers from before OTA only report
// "firmware" (their build date) and count as unknown.
function firmwareInfo(reported = {}) {
  const ota = reported.ota && typeof reported.ota === 'object' ? reported.ota : {};
  const known = typeof reported.channel === 'string';
  return {
    version: known && typeof reported.firmware === 'string' ? reported.firmware : null,
    chip: typeof reported.chip === 'string' ? reported.chip : null,
    channel: known ? reported.channel : null,   // "official", "dev" or null = unknown
    otaState: typeof ota.state === 'string' ? ota.state : null,
    otaTarget: typeof ota.target === 'string' ? ota.target : null,
    otaError: typeof ota.error === 'string' ? ota.error : null,
  };
}

module.exports = { loadManifest, firmwareFile, otaFor, firmwareInfo };
