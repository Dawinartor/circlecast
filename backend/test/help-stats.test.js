// Patch 97: the numbers of the help dashboard and the search in solved requests
const { src } = require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { stats, duration, search, monday, WEEKS } = require(src('web/shared/help-stats'));

const NOW = Date.parse('2026-12-26T11:00:00Z');   // a Saturday
const H = 60 * 60_000;
const ago = (h) => new Date(NOW - h * H).toISOString();
const r = (created, { answered, done, status, topic = 'pager', ...rest } = {}) => ({
  createdAt: ago(created), answeredAt: answered === undefined ? null : ago(answered), doneAt: done === undefined ? null : ago(done),
  status: status || (answered !== undefined ? 'answered' : done !== undefined ? 'closed' : 'open'), topic, text: 'Frage', answer: '', ...rest,
});

test('open, solved, answer time and the longest wait', () => {
  const s = stats([
    r(10, { answered: 8, done: 8 }),          // 2 h
    r(50, { answered: 40, done: 1 }),         // 10 h, answered again later: the first answer counts
    r(30, { answered: 24, done: 24 }),        // 6 h
    r(20, { done: 19 }),                      // closed without an answer: solved, no answer time
    r(5), r(72, { topic: 'app' }),
    r(24 * 40, { answered: 24 * 39, done: 24 * 39 }),   // outside the 30 days
  ], NOW);
  assert.deepEqual([s.open, s.asked, s.solved, s.answerTime / H, s.oldest / H], [2, 6, 4, 6, 72]);
  assert.deepEqual(s.topics, [['pager', 5], ['app', 1]]);
});

test('nothing there yet: no division by zero', () => {
  const s = stats([], NOW);
  assert.deepEqual([s.open, s.oldest, s.answerTime, s.weeks.length], [0, null, null, WEEKS]);
  assert.equal(duration(null), '–');
});

test('weeks start on Monday in Berlin; a reopened request is not solved', () => {
  assert.equal(monday(Date.parse('2026-12-20T22:59:00Z')), '2026-12-14', 'Sunday 23:59 in Berlin');
  assert.equal(monday(Date.parse('2026-12-20T23:01:00Z')), '2026-12-21', 'Monday 00:01 in Berlin');
  assert.equal(monday(Date.parse('2026-10-25T23:30:00Z')), '2026-10-26', 'after the clock change');
  const s = stats([r(24 * 8, { answered: 5, done: 5 }), r(3, { answered: 2, done: 2, status: 'open' })], NOW);
  assert.deepEqual(s.weeks.slice(-2), [{ week: '2026-12-14', asked: 1, done: 0 }, { week: '2026-12-21', asked: 1, done: 1 }]);
});

test('durations and search', () => {
  assert.deepEqual([duration(20_000), duration(12 * 60_000), duration(5 * H), duration(72 * H)], ['1 Min.', '12 Min.', '5 Std.', '3 Tage']);
  const list = [r(1, { text: 'Display dunkel', nickname: 'Küche' }), r(2, { text: 'Bild fehlt', topic: 'app', answer: 'Update laden' })];
  assert.equal(search(list, { text: 'küche DUNKEL' }).length, 1);
  assert.equal(search(list, { text: 'update' })[0].text, 'Bild fehlt');
  assert.equal(search(list, { text: 'display', topic: 'app' }).length, 0);
  assert.equal(search(list).length, 2);
});

test('open ideas are counted on their own (Patch 103)', () => {
  const s = stats([r(1, { topic: 'idea' }), r(2), r(3, { topic: 'idea', done: 1 })], NOW);
  assert.deepEqual([s.open, s.ideas], [2, 1]);
});
