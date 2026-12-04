// Evaluation for GET /api/health, free of I/O so it can be checked on its own.
// Three states, like most health check systems: ok, degraded (runs, but something is off)
// and fail (down). The overall state is the worst single one.
const MIN = 60_000;
const HOUR = 60 * MIN;

// How old the last heartbeat of a timer may be
const LIMITS = {
  dispatch: { degraded: 3 * MIN, fail: 10 * MIN },        // runs every minute
  cleanup: { degraded: 26 * HOUR, fail: 50 * HOUR },      // runs daily at 06:30 Europe/Berlin
};

// The runbook switches dispatch off during quiet hours. After they end it gets this much time
// to start again before a missing heartbeat counts.
const RESUME_GRACE = 15 * MIN;

const RANK = { ok: 0, degraded: 1, fail: 2 };

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());

// last: time of the last heartbeat in ms or null; paused: the timer is switched off on purpose
function timerCheck(name, last, now = Date.now(), paused = false) {
  if (paused) return { status: 'ok', note: 'paused', last: iso(last) };
  if (last == null) return { status: 'degraded', note: 'no run yet', last: null };
  const age = now - last;
  const limit = LIMITS[name];
  const status = age > limit.fail ? 'fail' : age > limit.degraded ? 'degraded' : 'ok';
  return { status, last: iso(last), ageMinutes: Math.round(age / MIN) };
}

function overall(checks) {
  return Object.values(checks).reduce((worst, c) => (RANK[c.status] > RANK[worst] ? c.status : worst), 'ok');
}

module.exports = { timerCheck, overall, LIMITS, RESUME_GRACE };
