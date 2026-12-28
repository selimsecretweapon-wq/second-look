#!/usr/bin/env node
// Usage: node tools/make-key.mjs <folder> [--write]
// The folder holds accounts/, cases/, pictures/ and intents.json. The author only says which trade a complaint is
// about and whether it rests on something prices cannot show. This tool works out the true answer from published
// prices, with its own settlement (tools/lib.mjs), and writes <folder>/key.json.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { getTicks, closeDeriv, epoch, legs, wins, hms } from './lib.mjs';

const dir = resolve(process.argv[2] ?? '.');
const read = f => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'));
const KINDS = ['honest_mistake', 'real_error', 'false_claim', 'unprovable', 'vague'];
const cents = s => Math.round(Number(s) * 100);
const problems = [], key = {};

async function outcome(trade, start) {
  const end = start + trade.duration_seconds;
  const { ticks } = await getTicks({ symbol: trade.symbol, start, end: end + 10 });
  const at = legs(ticks, start, end);
  return { entry: ticks[at.i], exit: ticks[at.j], won: wins(trade.contract_type, ticks[at.i], ticks[at.j]) };
}

async function answer(id, it) {
  const bad = m => problems.push(`${id}: ${m}`);
  const c = read(`cases/${id}.json`), account = read(`accounts/${c.client}.json`), received = epoch(c.received_at);
  if (c.id !== id) bad('the id in the case file is different');
  if (c.complaint.length > 1500) bad('the complaint is longer than 1500 characters');
  if (!c.complaint && !c.picture) bad('no words and no picture');
  if (c.picture && !existsSync(`${dir}/${c.picture}`)) bad(`${c.picture} does not exist`);
  if (/SL-\d/.test(c.complaint)) bad('clients never give a contract number');
  if (!KINDS.includes(it.kind)) bad(`kind must be one of ${KINDS.join(', ')}`);
  const known = account.trades.filter(t => t.start_time + t.duration_seconds <= received);
  const base = { kind: it.kind, language: it.language, picture: Boolean(c.picture), traits: it.traits ?? [], action: it.action };
  if (it.action === 'ask') {
    const cand = it.candidates ?? [];
    if (cand.some(x => !known.some(t => t.contract_id === x))) bad('a candidate is not in the account before the complaint arrived');
    if (cand.length === 1 || cand.length > 4) bad('ask needs no candidates at all, or two to four');
    return { ...base, contract_id: null, candidates: cand, verdict: null, amount_due: null, why: it.why };
  }
  if (it.action !== 'answer') { bad('action must be answer or ask'); return null; }
  const t = known.find(x => x.contract_id === it.contract_id);
  if (!t) { bad('that trade is not in the account, or was not finished when the complaint arrived'); return null; }
  const done = (verdict, why, amount_due = null) => ({ ...base, contract_id: t.contract_id, verdict, amount_due, why: `${why} ${it.why ?? ''}`.trim() });
  if (received - t.start_time > 365 * 86400) return done('cant_be_proven', 'The trade is older than the 365 days of published prices.');
  const r = await outcome(t, t.start_time), short = (r.won ? cents(t.payout) : 0) - cents(t.recorded.paid);
  const facts = `In ${r.entry.p} at ${hms(r.entry.t)}, out ${r.exit.p} at ${hms(r.exit.t)} GMT, so it ${r.won ? 'won' : 'lost'}. The record says ${t.recorded.status}, paid ${t.recorded.paid}.`;
  if (short > 0) return done('client_right', facts, (short / 100).toFixed(2));
  if (short < 0) bad('the record pays the client more than the rules give; choose another trade');
  if (it.rests_on === 'not_in_prices') {
    if (it.pressed_at) {
      const p = epoch(it.pressed_at);
      if (p > t.start_time || t.start_time - p > 300) bad('pressed_at must be 0 to 300 seconds before the start');
      const w = await outcome(t, p);
      if (w.won === r.won) return done('trade_correct', `${facts} Opened at ${hms(p)} it would have ended the same way.`);
      return done('cant_be_proven', `${facts} Opened at ${hms(p)} it would have ${w.won ? 'won' : 'lost'}, and prices do not show when a button was pressed.`);
    }
    return done('cant_be_proven', `${facts} The complaint rests on something published prices do not show.`);
  }
  if (it.rests_on !== 'prices') bad('rests_on must be "prices" or "not_in_prices"');
  return done('trade_correct', facts);
}

try {
  const intents = read('intents.json');
  for (const f of readdirSync(`${dir}/cases`)) if (!(f.replace('.json', '') in intents)) problems.push(`${f} has no entry in intents.json`);
  for (const [id, it] of Object.entries(intents)) key[id] = await answer(id, it);
  for (const [id, k] of Object.entries(key)) if (k) console.log(`${id}  ${k.language}  ${k.kind}  ${k.picture ? 'picture  ' : ''}${k.action === 'ask' ? `ask [${k.candidates}]` : `${k.contract_id} ${k.verdict}${k.amount_due ? ` ${k.amount_due}` : ''}`}\n    ${k.why ?? ''}`);
  if (problems.length) { console.error(`\nFix these:\n- ${problems.join('\n- ')}`); process.exitCode = 1; }
  else if (process.argv.includes('--write')) { writeFileSync(`${dir}/key.json`, JSON.stringify(key, null, 2) + '\n'); console.log(`\nWrote ${dir}/key.json`); }
} finally { closeDeriv(); }
