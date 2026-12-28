import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, rivals } from '../src/find.mjs';
import { tooOld, local } from '../src/time.mjs';
import { gather } from '../src/evidence.mjs';
import { fitsPrice } from '../src/text.mjs';
import { budget, mostItCanCost } from '../src/ai-api.mjs';

const t = (contract_id, iso, extra = {}) => ({ contract_id, symbol: 'R_75', contract_type: 'CALL', stake: '10.00', duration_seconds: 300,
  start_time: Date.parse(iso) / 1000, recorded: { entry_price: '1.10', exit_price: '1.00', status: 'lost' }, ...extra });
const none = { index: [], direction: null, duration_seconds: null, stake: null, result: null, date_from: null, date_to: null, clock_from: null, clock_to: null };
const account = { time_zone: 'Europe/Minsk', trades: [t('A', '2026-12-26T18:21:37Z'), t('B', '2026-12-26T18:45:23Z'), t('C', '2026-12-25T21:30:00Z', { contract_type: 'PUT' })] };

test('two trades that fit equally well are rivals, and a time tells them apart', () => {
  const clues = { ...none, direction: 'CALL', date_from: '2026-12-26', date_to: '2026-12-26' };
  assert.deepEqual(rivals(account, 'A', clues, []).map(r => r.trade.contract_id), ['B']);
  assert.deepEqual(rivals(account, 'A', { ...clues, clock_from: '21:20', clock_to: '21:20' }, []), []);
});
test('a day and a time may be meant in GMT or in the home time zone', () => {
  const c = account.trades[2]; // 25 December 21:30 GMT is 26 December 00:30 in Minsk
  for (const [d, h] of [['2026-12-25', '21:30'], ['2026-12-26', '00:30']]) {
    assert.deepEqual(compare(c, { ...none, date_from: d, date_to: d, clock_from: h, clock_to: h }, [], 'Europe/Minsk').misses, []);
  }
  assert.equal(local(c.start_time, 'Europe/Minsk').offset, 3);
});
test('a trade older than 365 days is refused before any price is asked for', async () => {
  const received = Date.parse('2026-12-28T11:00:00Z') / 1000;
  assert.equal(tooOld(received - 365 * 86400, received), false);
  assert.equal(tooOld(received - 365 * 86400 - 1, received), true);
  const r = await gather({ points: [], trade: { ...t('D', '2025-12-11T14:20:09Z'), symbol_name: 'x' }, account, received });
  assert.equal(r.blocked_code, 'too_old');
  assert.equal(r.replay, null);
});
test('the spending limit holds, also for calls side by side', () => {
  const b = budget(1);
  const done = b.reserve(0.6);
  assert.throws(() => b.reserve(0.6), /limit/);
  done(0.1);
  b.reserve(0.6);
  assert.throws(() => budget(NaN).reserve(0.01), /SECOND_LOOK_MAX_USD/);
  assert.ok(mostItCanCost('x'.repeat(1000)) > 0.06);
});
test('a rounded price still counts as the price, a different one does not', () => {
  for (const [q, p] of [['42665', '42665.9815'], ['42666', '42665.9815'], ['418.0', '418.04'], ['371.85', '371.85']]) assert.equal(fitsPrice(q, p), true, q);
  for (const [q, p] of [['42667', '42665.9815'], ['418.03', '418.04'], ['418.040', '418.05']]) assert.equal(fitsPrice(q, p), false, q);
});
