// Once (Patch 90): the first circle "inner" becomes a circle like any other. Operator action
// migrate-inner; without run it only counts. Safe to run again: afterwards nothing is left to do.
//   Circles   "inner" gets a row if it has none, with its name, its age, the queue settings from
//             before circles existed (State "queueSettings") and the app switch if the old app
//             setting APPS_ALLOWED=true was in force
//   Devices   rows without circleId get "inner"; the old flag allCircles (before Patch 72b)
//             becomes a row in Memberships
//   State     "queueSettings" and "lastSent" go, "migrated-inner" says it is done
const { table, getOrNull } = require('./clients');
const { ALL, ROLE, allMemberships, clearCache: clearMemberships } = require('./memberships');
const { FIRST_CIRCLE, FIRST_NAME, QUEUE_MODES, GAP_CHOICES, isMigrated, setMigrated } = require('./circles');

const gone = (err) => { if (err.statusCode !== 404) throw err; };

// Returns { done, run, devices, flags, queue, apps, circle, failed }: how many devices get a
// circle, how many flags are replaced, and whether queue settings, app switch and row are written.
async function migrateInner({ run = false, context } = {}) {
  const none = { devices: 0, flags: 0, queue: false, apps: false, circle: false, failed: 0 };
  if (await isMigrated()) return { done: true, run: false, ...none };

  const devices = await table('Devices');
  const state = await table('State');
  const circles = await table('Circles');
  const old = [];
  let oldest = null;
  for await (const d of devices.listEntities({ queryOptions: { filter: "PartitionKey eq 'device'" } })) {
    if (!d.circleId || d.allCircles !== undefined) old.push(d);
    if ((!d.circleId || d.circleId === FIRST_CIRCLE) && d.createdAt && (!oldest || d.createdAt < oldest)) oldest = d.createdAt;
  }
  const row = await getOrNull(circles, 'circle', FIRST_CIRCLE);
  const queue = await getOrNull(state, 'state', 'queueSettings');
  const lastSent = await getOrNull(state, 'state', 'lastSent');

  // Only what the row doesn't say itself
  const values = {};
  if (!row?.name) values.name = FIRST_NAME;
  if (!row?.createdAt) values.createdAt = oldest ?? new Date().toISOString();
  if (!QUEUE_MODES.includes(row?.queueMode) && QUEUE_MODES.includes(queue?.mode)) values.queueMode = queue.mode;
  if (!GAP_CHOICES.includes(row?.gap) && GAP_CHOICES.includes(queue?.gap)) values.gap = queue.gap;
  if (row?.appsAllowed !== true && process.env.APPS_ALLOWED === 'true') values.appsAllowed = true;

  const result = {
    devices: old.filter((d) => !d.circleId).length,
    flags: old.filter((d) => d.allCircles !== undefined).length,
    queue: 'queueMode' in values || 'gap' in values,
    apps: 'appsAllowed' in values,
    circle: !row,
    failed: 0,
  };
  if (!run) return { done: false, run: false, ...result };

  if (Object.keys(values).length) await circles.upsertEntity({ partitionKey: 'circle', rowKey: FIRST_CIRCLE, ...values }, 'Merge');

  const members = await allMemberships({ fresh: true });
  const memberships = await table('Memberships');
  for (const d of old) {
    if (d.allCircles === true && !members.some((r) => r.deviceId === d.rowKey && r.role === ROLE)) {
      await memberships.upsertEntity({ partitionKey: ALL, rowKey: d.rowKey, role: ROLE, createdAt: new Date().toISOString() }, 'Replace');
    }
    // Merge can't remove a property, so the whole row is written; ETag: only if unchanged since
    const { allCircles, etag, timestamp, ...rest } = d;
    try {
      await devices.updateEntity({ ...rest, circleId: d.circleId || FIRST_CIRCLE }, 'Replace', { etag });
    } catch (err) {
      if (err.statusCode === 404) continue;   // removed meanwhile
      if (err.statusCode !== 412) throw err;
      result.failed++;
    }
  }
  clearMemberships();

  if (!result.failed) {
    if (lastSent && !(await getOrNull(state, 'state', `lastSent-${FIRST_CIRCLE}`))) {
      await state.upsertEntity({ partitionKey: 'state', rowKey: `lastSent-${FIRST_CIRCLE}`, at: lastSent.at, from: lastSent.from ?? '', turns: lastSent.turns ?? '[]' }, 'Replace');
    }
    for (const rk of ['queueSettings', 'lastSent']) await state.deleteEntity('state', rk).catch(gone);
    await setMigrated();
  }
  context?.log?.(`Admin migrated the first circle: ${JSON.stringify(result)}`);
  return { done: !result.failed, run: true, ...result };
}

module.exports = { migrateInner };
