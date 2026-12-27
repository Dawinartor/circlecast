const { circleOf, getCircle } = require('./circles');
const { allMemberships, restingIn, ALL, MEMBER } = require('./memberships');

// The device's circles for "Deine Circles" (Patch 116), its home first: [{ id, name, tag, color, home,
// write, leave }]. leave: it can leave this one by itself. An operator's "every circle" is one entry.
// fresh: right after joining or leaving
async function circlesOf(sender, { fresh = false } = {}) {
  const home = await getCircle(circleOf(sender));
  const list = [{ id: home.id, name: home.name, tag: home.tag, color: home.color, home: true, write: true, leave: false }];
  const rows = (await allMemberships({ fresh })).filter((r) => r.deviceId === sender.rowKey && r.circleId !== home.id);
  const resting = await restingIn(sender, rows);   // private circles it does not hear (Patch 120)
  for (const r of rows) {
    if (resting.has(r.circleId)) continue;
    if (r.circleId === ALL) { list.push({ id: ALL, name: 'Alle Circles', tag: '', color: '', home: false, write: false, leave: false }); continue; }
    const c = await getCircle(r.circleId);
    if (c) list.push({ id: c.id, name: c.name, tag: c.tag, color: c.color, home: false, write: r.role === MEMBER, leave: true });
  }
  return [list[0], ...list.slice(1).sort((a, b) => a.name.localeCompare(b.name, 'de'))];
}

module.exports = { circlesOf };
