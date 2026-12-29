// Patch 137: the public project page and the firmware for new pagers
const { setup, context, request, loadFunctions, src } = require('./helpers');
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const OUT = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'cc-project-'));
process.env.FIRMWARE_DIR = OUT;   // read when lib/firmware.js is loaded, never the real release
const handlers = loadFunctions('functions/project.js', 'functions/firmware.js');
const { otaFor, loadManifest } = require(src('lib/firmware'));
const REPO = path.join(__dirname, '..', '..');
const WEB = src('web/project');
const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');

const FULL = { file: 'circlecast-esp32c3-v1.2.3-full.bin', size: 4, sha256: 'f'.repeat(64) };
const release = (full) => fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({
  version: 'v1.2.3', createdAt: '2026-12-31T23:30:00+00:00',
  builds: { esp32c3: { file: 'circlecast-esp32c3-v1.2.3.bin', size: 3, sha256: 'a'.repeat(64), sig: 'c2ln', ...(full ? { full } : {}) } },
}));
const page = async () => handlers.get('project')(request({}), context());
const file = async (name, headers = {}) => handlers.get('project-files')({ params: { file: name }, headers: new Headers(headers) }, context());
const firmware = async (name) => handlers.get('firmware')({ params: { file: name } }, context());

before(() => {
  fs.writeFileSync(path.join(OUT, FULL.file), 'full');
  fs.writeFileSync(path.join(OUT, 'circlecast-esp32c3-v1.2.3.bin'), 'app');
});
beforeEach(() => { setup(); release(FULL); });
after(() => { delete process.env.FIRMWARE_DIR; fs.rmSync(OUT, { recursive: true, force: true }); });

test('the page shows the current release and follows a new one without a restart', async () => {
  const { body, headers } = await page();
  assert.match(body, /data-state="ready" data-file="circlecast-esp32c3-v1\.2\.3-full\.bin" data-size="4" data-sha256="f{64}"/);
  assert.match(body, /<strong>v1\.2\.3<\/strong> <span>vom 1\. Januar 2027<\/span>/);   // Berlin time
  assert.match(body, /write-flash 0x0 circlecast-esp32c3-v1\.2\.3-full\.bin/);
  assert.doesNotMatch(body, /\{\{/);
  assert.match(headers['Content-Security-Policy'], /default-src 'none'/);
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ version: '<v2>', createdAt: 'x', builds: {} }));
  assert.match((await page()).body, /<strong>&#60;v2&#62;<\/strong> <span><\/span>/);
});

test('without the full image, or without a release, flashing is hidden', async () => {
  release(null);
  assert.match((await page()).body, /data-state="missing" data-file=""/);
  assert.match((await page()).body, /<strong>v1\.2\.3<\/strong>/);
  fs.rmSync(path.join(OUT, 'manifest.json'));
  assert.match((await page()).body, /data-state="missing"/);
});

test('/api/firmware serves the full image; pagers are still offered only the signed app image', async () => {
  assert.equal(String((await firmware(FULL.file)).body), 'full');
  assert.equal(String((await firmware('circlecast-esp32c3-v1.2.3.bin')).body), 'app');
  assert.equal((await firmware('circlecast-esp32c3-v1.2.2-full.bin')).status, 404);
  const ota = otaFor(loadManifest(), 'esp32c3');
  assert.equal(ota.path, '/api/firmware/circlecast-esp32c3-v1.2.3.bin');
  assert.deepEqual(Object.keys(ota), ['version', 'path', 'size', 'sha256', 'sig']);
});

test('everything the page needs is there and comes from this app', async () => {
  const { body } = await page();
  const css = read('page.css');
  const scripts = ['page.js', 'flash.js'].map(read).join('\n');
  const wanted = new Set([...`${body}${css}${scripts}`.matchAll(/\/api\/projekt\/([\w.-]+)/g)].map((m) => m[1]));
  assert.ok(wanted.size >= 10);
  for (const name of wanted) assert.equal((await file(name)).status, undefined, name);
  for (const [, name] of `${body}${css}`.matchAll(/\/api\/assets\/([\w.-]+)/g)) {
    assert.ok(['shared', 'icons'].some((d) => fs.existsSync(src(`web/${d}/${name}`))), name);
  }
  assert.doesNotMatch(body, /<script>|<style|\son\w+=|(src|<link[^>]*href)="https?:/);
  assert.doesNotMatch(css, /https?:/);
  for (const [, id] of body.matchAll(/href="#([\w-]+)"/g)) assert.match(body, new RegExp(`id="${id}"`), id);
  assert.equal((await file('index.html')).status, 404);
  assert.equal((await file('../page.js')).status, 404);
  const { headers } = await file('page.css');
  assert.equal((await file('page.css', { 'if-none-match': headers.ETag })).status, 304);
});

test('every print file on the page is the one in case/', async () => {
  const { body } = await page();
  const offered = [...body.matchAll(/\/api\/projekt\/([\w.-]+\.3mf)/g)].map((m) => m[1]).sort();
  assert.deepEqual(offered, fs.readdirSync(WEB).filter((f) => f.endsWith('.3mf')).sort());
  for (const name of offered) assert.ok(fs.readFileSync(path.join(REPO, 'case', name)).equals((await file(name)).body), name);
});

test('the wiring on the page is the one in the firmware', () => {
  const pins = fs.readFileSync(path.join(REPO, 'firmware/src/pins.h'), 'utf8');
  const gpio = (name) => Number(pins.match(new RegExp(`PIN_${name}\\s*=\\s*(\\d+)`))[1]);
  const script = read('page.js');
  for (const [wire, name] of [['SCL', 'SCLK'], ['SDA', 'MOSI'], ['RES', 'RST'], ['DC', 'DC'], ['CS', 'CS'], ['BLK', 'BL']]) {
    assert.ok(script.includes(`['${wire}', 'GPIO ${gpio(name)}',`), wire);
    assert.ok(read('index.html').includes(`${wire} an GPIO ${gpio(name)}`), wire);
  }
});

test('release.py puts bootloader, partition table and app at their addresses', (t) => {
  try { execFileSync('python3', ['--version']); } catch { return t.skip('no python3'); }
  const build = path.join(OUT, 'build');
  fs.mkdirSync(build);
  const app = Buffer.concat([Buffer.from([0xE9]), crypto.randomBytes(999)]);
  const boot = Buffer.concat([Buffer.from([0xE9]), crypto.randomBytes(499)]);
  const table = Buffer.alloc(3072, 0xFF);
  const entry = (i, kind, subtype, offset) => { table.writeUInt16LE(0x50AA, i * 32); table[i * 32 + 2] = kind; table[i * 32 + 3] = subtype; table.writeUInt32LE(offset, i * 32 + 4); };
  entry(0, 1, 2, 0x9000);
  entry(1, 1, 0, 0xE000);
  entry(2, 0, 0x10, 0x10000);
  entry(3, 0, 0x11, 0x1F0000);
  for (const [name, data] of [['bootloader', boot], ['partitions', table], ['firmware', app]]) fs.writeFileSync(path.join(build, `${name}.bin`), data);
  const image = execFileSync('python3', ['-B', '-c',
    'import sys, pathlib; sys.path.insert(0, sys.argv[1]); import release; sys.stdout.buffer.write(release.full_image(pathlib.Path(sys.argv[2])))',
    path.join(REPO, 'firmware/tools'), build]);
  assert.equal(image.length, 0x10000 + app.length);
  assert.ok(image.subarray(0, boot.length).equals(boot));
  assert.ok(image.subarray(0x8000, 0x8000 + table.length).equals(table));
  assert.ok(image.subarray(0x9000, 0x10000).every((b) => b === 0xFF));   // settings and otadata: empty
  assert.ok(image.subarray(0x10000).equals(app));
});
