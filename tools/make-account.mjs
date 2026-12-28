#!/usr/bin/env node
// Usage: node tools/make-account.mjs <plan.json> <account-out.json> <truth-out.json>
import { readFile, writeFile } from 'node:fs/promises';
import { getTicks, closeDeriv, symbolName, epoch, stamp, wins, firstAfter, legs } from './lib.mjs';

const YEAR = 365 * 86400;
const GAP = 15; // seconds kept free between two trades
const now = Math.floor(Date.now() / 1000);

const cents = (s) => {
  if (!/^\d+(\.\d{1,2})?$/.test(String(s))) throw new Error(`bad amount ${s}`);
  return Math.round(Number(s) * 100);
};
const money = (c) => (c / 100).toFixed(2);

function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function place(plan) {
  const rand = mulberry32(plan.seed ?? 1);
  const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = (a) => a[int(0, a.length - 1)];
  const trades = (plan.trades ?? []).map((t) => ({ ...t, listed: true, startT: epoch(t.start) }));
  const clash = (s, d) => trades.some((x) => s < x.startT + x.duration_seconds + GAP && x.startT < s + d + GAP);
  trades.forEach((a, i) => trades.slice(i + 1).forEach((b) => {
    if (a.startT < b.startT + b.duration_seconds && b.startT < a.startT + a.duration_seconds) {
      console.error(`warning: listed trades ${a.start} and ${b.start} overlap`);
    }
  }));

  const count = plan.count ?? 30;
  if (trades.length >= count) return trades;
  const from = epoch(plan.from);
  const to = Math.min(epoch(plan.to), now - 60);
  if (from < now - YEAR + 3600) throw new Error('plan.from is older than 365 days');
  const [h0, h1] = plan.active_hours_utc ?? [0, 24];
  const days = [];
  for (let d = Math.floor(from / 86400) * 86400; d < to; d += 86400) days.push(d);
  if (!days.length) throw new Error('empty from/to range');
  let active = days.filter(() => rand() < 0.6);
  if (!active.length) active = days;

  for (let tries = 0; trades.length < count; tries++) {
    if (tries > 5000) throw new Error('cannot fit that many trades in from/to and active hours');
    if (tries === 200) active = days; // too crowded: allow every day
    const day = pick(active);
    let s = day + int(h0 * 3600, h1 * 3600 - 1);
    const symbol = pick(plan.symbols);
    let stake = pick(plan.stakes);
    let duration = pick(plan.durations);
    for (let n = int(1, 5); n > 0 && trades.length < count; n--) {
      if (s < from || s + duration > to || s >= day + h1 * 3600 || clash(s, duration)) break;
      trades.push({
        start: stamp(s), startT: s, symbol: rand() < 0.8 ? symbol : pick(plan.symbols),
        type: rand() < 0.5 ? 'CALL' : 'PUT', duration_seconds: duration, stake, error: null,
      });
      s += duration + int(GAP + 5, 600);
      if (rand() < 0.3) stake = pick(plan.stakes);
      if (rand() < 0.3) duration = pick(plan.durations);
    }
  }
  return trades;
}

function assignIds(trades, first) {
  trades.sort((a, b) => a.startT - b.startT);
  const fixed = new Set(trades.map((t) => t.contract_id).filter(Boolean));
  if (fixed.size !== trades.filter((t) => t.contract_id).length) throw new Error('duplicate contract_id in plan');
  let n = first ?? 2001;
  for (const t of trades) {
    if (t.contract_id) continue;
    while (fixed.has(`SL-${n}`)) n++;
    t.contract_id = `SL-${n++}`;
  }
}

async function build(t) {
  const where = `${t.contract_id} ${t.symbol} ${t.start}`;
  symbolName(t.symbol);
  if (t.type !== 'CALL' && t.type !== 'PUT') throw new Error(`${where}: type must be CALL or PUT`);
  if (!Number.isInteger(t.duration_seconds) || t.duration_seconds <= 0) throw new Error(`${where}: bad duration_seconds`);
  const stake = cents(t.stake);
  const payout = t.payout != null ? cents(t.payout) : Math.round((stake * 1889) / 1000);
  const start = t.startT;
  const end = start + t.duration_seconds;
  const base = {
    contract_id: t.contract_id, symbol: t.symbol, symbol_name: symbolName(t.symbol), contract_type: t.type,
    stake: money(stake), payout: money(payout), currency: 'USD', start_time: start, duration_seconds: t.duration_seconds,
  };
  const record = (entry, exit, status, paid) => ({
    entry_price: entry.p, entry_time: entry.t, exit_price: exit.p, exit_time: exit.t, status, paid: money(paid),
  });

  if (start < now - YEAR) {
    const g = t.given;
    if (!g) throw new Error(`${where}: older than 365 days, needs "given" prices`);
    if (t.error) throw new Error(`${where}: an error kind makes no sense without a feed`);
    const time = (v) => (typeof v === 'string' ? epoch(v) : v);
    const entry = { t: time(g.entry_time), p: String(g.entry_price) };
    const exit = { t: time(g.exit_time), p: String(g.exit_price) };
    if (!Number.isInteger(entry.t) || !Number.isInteger(exit.t) || Number.isNaN(Number(entry.p) + Number(exit.p))) {
      throw new Error(`${where}: incomplete "given"`);
    }
    const won = wins(t.type, entry, exit);
    return {
      trade: { ...base, prices_invented: true, recorded: record(entry, exit, won ? 'won' : 'lost', won ? payout : 0) },
      truth: { entry: null, exit: null, outcome: null, error: null, costs_client: false, tick_on_start_second: false },
    };
  }

  if (t.given) throw new Error(`${where}: "given" is only for trades older than 365 days`);
  if (end + 10 > now) throw new Error(`${where}: trade has not finished long enough ago`);
  const { ticks } = await getTicks({ symbol: t.symbol, start, end: end + 10 });
  const at = legs(ticks, start, end);
  if (!at) throw new Error(`${where}: no entry/exit ticks`);
  const entry = ticks[at.i];
  const exit = ticks[at.j];
  const won = wins(t.type, entry, exit);
  const due = won ? payout : 0;

  let rEntry = entry;
  let rExit = exit;
  if (t.error === 'late_exit') rExit = ticks[firstAfter(ticks, end)];
  else if (t.error === 'early_exit') rExit = ticks[at.j - (t.early_by_ticks ?? 3)];
  else if (t.error === 'late_entry') rEntry = ticks[at.i + 1];
  else if (t.error && t.error !== 'underpaid' && t.error !== 'wrong_status') throw new Error(`${where}: unknown error ${t.error}`);
  if (!rEntry || !rExit || rExit.t < rEntry.t) throw new Error(`${where}: cannot build ${t.error}`);

  let rWon = wins(t.type, rEntry, rExit);
  if (t.error === 'wrong_status') rWon = !rWon;
  let paid = rWon ? payout : 0;
  if (t.error === 'underpaid') {
    if (!won) throw new Error(`${where}: underpaid needs a trade that really won`);
    if (t.paid == null || cents(t.paid) >= payout) throw new Error(`${where}: underpaid needs "paid" below the payout`);
    paid = cents(t.paid);
  }
  if (['late_exit', 'early_exit', 'late_entry'].includes(t.error) && rWon === won && !t.allow_harmless) {
    throw new Error(`${where}: ${t.error} does not change the result (${won ? 'won' : 'lost'}); add "allow_harmless": true to permit it`);
  }
  return {
    trade: { ...base, recorded: record(rEntry, rExit, rWon ? 'won' : 'lost', paid) },
    truth: {
      entry: { t: entry.t, p: entry.p }, exit: { t: exit.t, p: exit.p }, outcome: won ? 'won' : 'lost',
      error: t.error ?? null, costs_client: paid < due, tick_on_start_second: ticks[0].t === start,
    },
  };
}

const [planPath, accountOut, truthOut] = process.argv.slice(2);
if (!truthOut) {
  console.error('usage: node tools/make-account.mjs <plan.json> <account-out.json> <truth-out.json>');
  process.exit(2);
}
try {
  const plan = JSON.parse(await readFile(planPath, 'utf8'));
  const trades = place(plan);
  assignIds(trades, plan.first_contract);
  const built = await Promise.all(trades.map(build)); // src/deriv.mjs caps requests in flight at 10
  const account = {
    id: plan.id, name: plan.name, country: plan.country, time_zone: plan.time_zone, invented: true,
    trades: built.map((b) => b.trade),
  };
  const truth = Object.fromEntries(built.map((b) => [b.trade.contract_id, b.truth]));
  await writeFile(accountOut, JSON.stringify(account, null, 2) + '\n');
  await writeFile(truthOut, JSON.stringify(truth, null, 2) + '\n');
  console.log(`${account.id}: ${account.trades.length} trades -> ${accountOut}`);
} catch (err) {
  console.error(`FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  closeDeriv();
}
