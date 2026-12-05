#!/usr/bin/env node
// Measures what one circle message costs in the IoT Hub free tier: as cloud-to-device message
// (C2D) or as twin update (desired property "lastMessage"). Sends test messages to ONE pager
// with the same functions dispatch uses (lib/delivery.js), so the numbers match production.
// Not the Azure CLI: "az iot hub device-twin update" reads the whole twin first (8 units).
//
//   cd backend
//   IOTHUB_HOST=<hub>.azure-devices.net node scripts/iot-cost-test.mjs <deviceId> c2d  [count]
//   IOTHUB_HOST=<hub>.azure-devices.net node scripts/iot-cost-test.mjs <deviceId> twin [count]
//   IOTHUB_HOST=<hub>.azure-devices.net node scripts/iot-cost-test.mjs <deviceId> restore
//
// count defaults to 10. Signs in like the Azure CLI (az login); your account needs the role
// "IoT Hub Data Contributor" on the hub. The first run saves the pager's real last message
// (one twin read, before the measured window); "restore" sends it again with a new ID, so the
// pager shows it instead of "Test 10/10" (C2D now and in the twin for the next restart).
// Plan (docs: monitoring/README.md, section "Cost of a circle message"):
//   1. c2d  with the pager on    2. twin with the pager off    3. twin with the pager on
//   10 minutes between the runs, then compare the metrics for each window.
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile, writeFile, rm } from 'node:fs/promises';

const [deviceId, mode = '', countArg] = process.argv.slice(2);
const count = Math.max(1, Math.min(50, Number(countArg) || 10));
const host = process.env.IOTHUB_HOST || '';
if (!deviceId || !['c2d', 'twin', 'restore'].includes(mode) || !host.endsWith('.azure-devices.net')) {
  console.error('Usage: IOTHUB_HOST=<hub>.azure-devices.net node scripts/iot-cost-test.mjs <deviceId> c2d|twin|restore [count]');
  process.exit(2);
}

const require = createRequire(import.meta.url);
const { registry } = require('../src/lib/clients');   // needs IOTHUB_HOST, read at require time
const { deliverTo, storeLastMessage } = require('../src/lib/delivery');

const context = { log: console.log, warn: console.warn, error: console.error };
const backupFile = join(tmpdir(), `circlecast-iot-cost-${deviceId}.json`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const utc = () => new Date().toISOString().slice(0, 19) + 'Z';

async function readBackup() {
  try { return JSON.parse(await readFile(backupFile, 'utf8')); } catch { return null; }
}

// Same shape as sendCircleMessage: { id, text, own }; the ID starts with the time, so the pager takes it as newest
const message = (text, own = false, suffix = 'test') => ({ id: `${Date.now()}-${suffix}`, text, own });

if (mode === 'restore') {
  const backup = await readBackup();
  if (!backup) {
    console.error(`Nothing to restore: no saved message in ${backupFile}`);
    process.exit(1);
  }
  if (backup.lastMessage?.text) {
    const m = message(backup.lastMessage.text, !!backup.lastMessage.own, 'restore');
    await deliverTo([deviceId], () => JSON.stringify(m), context);
    await storeLastMessage([deviceId], () => m, context);
    console.log(`Restored "${m.text}" on ${deviceId} (new ID ${m.id})`);
  } else {
    await storeLastMessage([deviceId], () => null, context);
    console.log(`${deviceId} had no last message, removed the test message from the twin`);
  }
  await rm(backupFile, { force: true });
  process.exit(0);
}

// Save the real last message once (the first run), before the measured window starts
if (!(await readBackup())) {
  const { responseBody: twin } = await registry.getTwin(deviceId);
  const lastMessage = twin.properties?.desired?.lastMessage ?? null;
  await writeFile(backupFile, JSON.stringify({ deviceId, lastMessage, savedAt: utc() }));
  console.log(`Saved the current last message of ${deviceId} to ${backupFile}`);
  console.log('Waiting 60 s, so that this twin read is outside the measured window ...');
  await sleep(60_000);
}

const start = utc();
console.log(`Start ${start}: ${count} × ${mode} to ${deviceId}`);
let ok = 0;
for (let i = 1; i <= count; i++) {
  const m = message(`Test ${i}/${count}`);
  if (mode === 'c2d') {
    const { delivered } = await deliverTo([deviceId], () => JSON.stringify(m), context);
    ok += delivered;
  } else {
    ok += await storeLastMessage([deviceId], () => m, context);
  }
  await sleep(2_000);
}
const end = utc();
console.log(`End   ${end}: ${ok}/${count} accepted by IoT Hub`);

const hub = host.split('.')[0];
const plus10 = new Date(Date.parse(end) + 10 * 60_000).toISOString().slice(0, 19) + 'Z';
console.log(`
Metrics need a few minutes. Then in the portal: IoT Hub → Metrics, granularity 1 minute,
time range ${start} – ${plus10}, or with the Azure CLI:

  HUB_ID=$(az iot hub show --name ${hub} --query id -o tsv)
  az monitor metrics list --resource "$HUB_ID" --interval PT1M --start-time ${start} --end-time ${plus10} \\
    --metrics dailyMessageQuotaUsed c2d.commands.egress.complete.success c2d.twin.update.success d2c.twin.read.success \\
    --aggregation Maximum Total -o table

When all runs are done: node scripts/iot-cost-test.mjs ${deviceId} restore`);
process.exit(0);
