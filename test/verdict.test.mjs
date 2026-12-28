import test from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../src/verdict.mjs';
import { templateProblems, inventedNumbers, isQuoteOf } from '../src/text.mjs';

const trade = { start_time: 100, payout: '18.89', currency: 'USD', recorded: { status: 'lost', paid: '0.00' } };
const found = (outcome, extra = {}) => ({
  replay: { outcome, entry: { p: '1.00' }, exit: { p: '2.00' }, what_if: null, client_window: null, ...extra.replay },
  facts: { ...extra.facts }, blocked: null, scene: 'plain',
});
const point = topic => [{ id: 'p1', topic }];
const code = args => decide({ trade, points: point('result_wrong'), ...args }).code;

test('record says lost, replay says won: client right, whatever else they said', () => {
  for (const t of ['result_wrong', 'fairness', 'opened_late']) assert.equal(code({ points: point(t), found: found('won') }), 'client_right');
  assert.equal(decide({ trade, points: point('result_wrong'), found: found('won') }).amount_due, '18.89 USD');
});
test('record and replay agree: trade correct, and calling the feed rigged does not change that', () => {
  assert.equal(code({ found: found('lost') }), 'trade_correct');
  assert.equal(code({ points: point('fairness'), found: found('lost') }), 'trade_correct');
});
test('a won trade that was paid too little is owed the difference', () => {
  const short = { ...trade, payout: '37.78', recorded: { status: 'won', paid: '20.00' } };
  assert.equal(decide({ trade: short, points: point('payout_wrong'), found: found('won') }).amount_due, '17.78 USD');
});
test('a side remark about the app does not make a checkable result unprovable', () => {
  assert.equal(code({ points: [{ id: 'p1', topic: 'platform_problem', matters: false }], found: found('lost') }), 'trade_correct');
  assert.equal(code({ points: [{ id: 'p1', topic: 'platform_problem', matters: true }], found: found('lost') }), 'cant_be_proven');
});
test("no usable prices: can't be proven", () => {
  assert.equal(code({ found: { replay: null, facts: {}, blocked: 'No prices.' } }), 'cant_be_proven');
});
test('a delay matters only if it would have changed the result', () => {
  const delay = outcome => found('lost', { replay: { what_if: { outcome } }, facts: { delay_in_seconds: '6' } });
  assert.equal(code({ points: point('opened_late'), found: delay('won') }), 'cant_be_proven');
  assert.equal(code({ points: point('opened_late'), found: delay('lost') }), 'trade_correct');
  assert.equal(code({ points: point('opened_late'), found: found('lost') }), 'cant_be_proven');
});
test('a record that favours the client against the replay is never called correct', () => {
  assert.equal(code({ trade: { ...trade, recorded: { status: 'won', paid: '18.89' } }, found: found('lost') }), 'cant_be_proven');
});
test('the AI can make a verdict more careful, never less', () => {
  const matches = [{ point: 'p1', stance: 'not_covered', evidence: [] }];
  assert.equal(code({ found: found('lost'), matches }), 'cant_be_proven');
  assert.equal(code({ found: found('lost'), matches: [{ point: 'p1', stance: 'supported', evidence: ['E1'] }] }), 'trade_correct');
});
test('the AI cannot type a number, invent a fact name or misquote', () => {
  assert.equal(templateProblems('Entry was {{entry_price}}.', { entry_price: '1' }).length, 0);
  assert.ok(templateProblems('Entry was 371.85.', {}).length);
  assert.ok(templateProblems('السعر ٣٧١', {}).length);
  assert.ok(templateProblems('{{made_up}}', { entry_price: '1' }).length);
  assert.deepEqual(inventedNumbers('at 09:06 it was 418.04', '418.04 at 9:06'), []);
  assert.deepEqual(inventedNumbers('it was 419', '418.04'), ['419']);
  assert.equal(isQuoteOf('u guys', 'and u  guys used'), true);
  assert.equal(isQuoteOf('you guys', 'and u guys used'), false);
});
