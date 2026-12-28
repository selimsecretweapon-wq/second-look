import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHistory, reconcile, joinSeries, TicksError } from '../src/deriv.mjs';

const now = 1_800_000_000;
const msg = (times, prices) => ({ pip_size: 2, history: { times, prices } });
const code = (c) => ({ code: c });

test('prices keep the pip decimals', () => {
  const s = parseHistory(msg([100, 102], [417.9, 10]), { start: 100, end: 102, now: 200 });
  assert.deepEqual(s.prices, ['417.90', '10.00']);
});

test('response from the wrong window is rejected', () => {
  const today = msg([now - 10], [1]);
  const recent = { start: now - 5000, end: now - 4000, now };
  assert.throws(() => parseHistory(today, recent), code('outside_window'));
  const old = { start: now - 400 * 86400, end: now - 400 * 86400 + 100, now };
  assert.throws(() => parseHistory(today, old), code('too_old'));
});

test('a window cut short at the 365-day limit is rejected', () => {
  const start = now - 365 * 86400 - 600;
  assert.throws(() => parseHistory(msg([start + 700], [1]), { start, end: start + 1200, now }), code('too_old'));
});

test('a saved copy that disagrees with live prices is a mismatch', () => {
  const live = { pip: 2, times: [1, 2], prices: ['1.00', '2.00'] };
  const saved = { pip: 2, times: [1, 2], prices: ['1.00', '2.01'] };
  assert.throws(() => reconcile(live, null, saved), code('mismatch'));
  assert.equal(reconcile(live, null, { ...live }).checked_live, true);
});

test('saved copy is used only when live cannot answer, and is marked unchecked', () => {
  const saved = { pip: 2, times: [1], prices: ['1.00'] };
  const r = reconcile(null, new TicksError('unreachable'), saved);
  assert.deepEqual([r.source, r.checked_live], ['saved', false]);
  assert.throws(() => reconcile(null, new TicksError('outside_window'), saved), code('outside_window'));
});

test('joined halves stay ordered without duplicates', () => {
  const s = joinSeries({ pip: 2, times: [1, 2], prices: ['1.00', '2.00'] }, { pip: 2, times: [2, 3], prices: ['2.00', '3.00'] });
  assert.deepEqual(s.times, [1, 2, 3]);
});
