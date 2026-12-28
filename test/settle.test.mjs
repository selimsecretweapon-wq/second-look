import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settle, settleBoth } from '../src/settle.mjs';

const T = 1000;
const ticks = (...pairs) => pairs.map(([dt, p]) => ({ t: T + dt, p }));
// Real history always reaches back past the start. The odd price shows up at once if it is ever picked.
const before = [-1, '99.00'];
const run = (list, extra = {}) =>
  settle({ ticks: list, start_time: T, duration_seconds: 60, contract_type: 'CALL', ...extra });
const code = (c) => ({ code: c });

test('tick on the start second: the two readings pick different entries and winners', () => {
  const list = ticks([0, '10.00'], [2, '12.00'], [58, '11.00'], [62, '11.00']);
  const args = { ticks: list, start_time: T, duration_seconds: 60, contract_type: 'CALL' };
  const { main, other, agree } = settleBoth(args);
  assert.equal(main.entry.t, T + 2);
  assert.equal(main.outcome, 'lost');
  assert.equal(other.entry.t, T);
  assert.equal(other.outcome, 'won');
  assert.equal(agree, false);
});

test('tick on the end second counts, one second later does not', () => {
  const list = ticks(before, [1, '10.00'], [59, '9.00'], [60, '11.00'], [61, '8.00']);
  const r = run(list);
  assert.deepEqual([r.exit.t, r.exit.p, r.outcome], [T + 60, '11.00', 'won']);
});

test('end is counted from the start, not from the entry tick', () => {
  const r = run(ticks(before, [5, '10.00'], [59, '9.00'], [63, '11.00']));
  assert.equal(r.end_time, T + 60);
  assert.equal(r.exit.t, T + 59);
});

test('equal prices lose for CALL and PUT', () => {
  const list = ticks(before, [1, '10.00'], [60, '10.00'], [61, '10.00']);
  assert.equal(run(list).outcome, 'lost');
  assert.equal(run(list, { contract_type: 'PUT' }).outcome, 'lost');
});

test('"9.99" is lower than "10.00"', () => {
  const list = ticks(before, [1, '9.99'], [60, '10.00'], [61, '10.00']);
  assert.equal(run(list).outcome, 'won');
  assert.equal(run(list, { contract_type: 'PUT' }).outcome, 'lost');
});

test('fewer than 2 ticks between start and end is a refund', () => {
  assert.equal(run(ticks([0, '10.00'], [30, '11.00'], [61, '12.00'])).outcome, 'refund');
});

test('missing history is an error, never a refund or a result', () => {
  assert.throws(() => run(ticks(before, [11, '10.00'], [60, '11.00'], [61, '11.00'])), code('gap_at_start'));
  assert.throws(() => run(ticks(before, [1, '10.00'], [49, '11.00'], [61, '11.00'])), code('gap_at_end'));
  assert.throws(() => run(ticks(before, [1, '10.00'], [60, '11.00'])), code('gap_at_end'));
  assert.throws(() => run(ticks([30, '10.00'], [61, '11.00'])), code('gap_at_start'));
  // Cut one tick after the start: the entry looks fine but may be the wrong one.
  assert.throws(() => run(ticks([3, '10.00'], [60, '11.00'], [61, '11.00'])), code('gap_at_start'));
});

test('a gap of exactly 10 seconds is still accepted', () => {
  assert.equal(run(ticks(before, [10, '10.00'], [50, '11.00'], [61, '11.00'])).outcome, 'won');
});
