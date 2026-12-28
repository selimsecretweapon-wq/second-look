#!/usr/bin/env node
// Usage: node tools/scan.mjs --symbol R_100 --type CALL --duration 300 --from ISO --to ISO --want <kind> [--limit 5] [--early-by 3]
// Kinds: late_exit_flip early_exit_flip late_entry_flip tie delay_flip:N delay_same:N
//        led_then_lost after_end_flip tick_on_start clock_shift:H
import { parseArgs } from 'node:util';
import { getTicks, closeDeriv, epoch, hms, stamp, wins, firstAfter, legs } from './lib.mjs';

const { values: o } = parseArgs({
  options: Object.fromEntries(['symbol', 'type', 'duration', 'from', 'to', 'want', 'limit', 'early-by']
    .map((k) => [k, { type: 'string' }])),
});
const KINDS = ['late_exit_flip', 'early_exit_flip', 'late_entry_flip', 'tie', 'delay_flip', 'delay_same',
  'led_then_lost', 'after_end_flip', 'tick_on_start', 'clock_shift'];
const [kind, arg] = (o.want ?? '').split(':');
const needsArg = ['delay_flip', 'delay_same', 'clock_shift'].includes(kind);
if (!o.symbol || !o.from || !o.to || !['CALL', 'PUT'].includes(o.type) || !(Number(o.duration) > 0)
  || !KINDS.includes(kind) || (needsArg && !(Number(arg) > 0))) {
  console.error(`usage: node tools/scan.mjs --symbol R_100 --type CALL|PUT --duration 300 --from ISO --to ISO --want <${KINDS.join('|')}> [--limit 5]`);
  process.exit(2);
}
const D = Number(o.duration);
const N = Number(arg);
const limit = Number(o.limit ?? 5);
const earlyBy = Number(o['early-by'] ?? 3);
const back = kind === 'clock_shift' ? N * 3600 : needsArg ? N : 0;
const now = Math.floor(Date.now() / 1000);
const from = epoch(o.from);
const to = Math.min(epoch(o.to), now - D - 15);
const CHUNK = 1800; // under 2000 ticks even for 1-second indices

const cache = new Map();
const chunk = (k) => {
  if (!cache.has(k)) {
    const p = getTicks({ symbol: o.symbol, start: k * CHUNK, end: Math.min((k + 1) * CHUNK - 1, now - 5) })
      .then((r) => r.ticks, (e) => { if (e.code === 'no_ticks') return []; throw e; });
    p.catch(() => {});
    cache.set(k, p);
  }
  return cache.get(k);
};
const range = async (a, b) => {
  const parts = [];
  for (let k = Math.floor(a / CHUNK); k <= Math.floor(b / CHUNK); k++) parts.push(chunk(k));
  return (await Promise.all(parts)).flat();
};

/** Result of a trade starting at s within ticks, or null when the data does not cover it. */
function run(ticks, s) {
  if (!ticks.length || ticks[0].t > s) return null;
  const at = legs(ticks, s, s + D);
  return at && { ...at, entry: ticks[at.i], exit: ticks[at.j], won: wins(o.type, ticks[at.i], ticks[at.j]) };
}
const show = (k) => (k ? `${hms(k.t)} ${k.p}` : '-');

function check(ticks, shifted, s) {
  const r = run(ticks, s);
  if (!r) return null;
  const { entry, exit, won } = r;
  const out = (extra) => ({ r, extra });
  switch (kind) {
    case 'late_exit_flip': {
      const k = ticks[firstAfter(ticks, s + D)];
      return won && k && !wins(o.type, entry, k) ? out(`first tick after end ${show(k)} (lost)`) : null;
    }
    case 'early_exit_flip': {
      const k = ticks[r.j - earlyBy];
      return won && k && k.t >= entry.t && !wins(o.type, entry, k) ? out(`${earlyBy} ticks early ${show(k)} (lost)`) : null;
    }
    case 'late_entry_flip': {
      const k = ticks[r.i + 1];
      return won && k && !wins(o.type, k, exit) ? out(`next entry ${show(k)} (lost)`) : null;
    }
    case 'tie':
      return Number(entry.p) === Number(exit.p) ? out('exit equals entry') : null;
    case 'delay_flip':
    case 'delay_same': {
      if (won) return null;
      const e = run(shifted, s - N);
      if (!e || e.won !== (kind === 'delay_flip')) return null;
      return out(`start ${N}s earlier: entry ${show(e.entry)}, exit ${show(e.exit)} (${e.won ? 'won' : 'lost'})`);
    }
    case 'led_then_lost': {
      if (won) return null;
      const path = ticks.slice(r.i + 1, r.j + 1);
      const ahead = path.filter((k) => wins(o.type, entry, k)).length / path.length;
      return ahead >= 0.75 ? out(`ahead ${Math.round(ahead * 100)}% of ticks`) : null;
    }
    case 'after_end_flip': {
      if (won) return null;
      const k = ticks.slice(r.j + 1, r.j + 20).find((x) => x.t >= s + D + 2 && x.t <= s + D + 10 && wins(o.type, entry, x));
      return k ? out(`after end ${show(k)} (winning side, +${k.t - s - D}s)`) : null;
    }
    case 'tick_on_start': {
      const k = ticks[r.i - 1];
      return k && k.t === s && wins(o.type, k, exit) !== won
        ? out(`tick on start ${show(k)} would give ${won ? 'lost' : 'won'}`) : null;
    }
    case 'clock_shift': {
      if (won) return null;
      const e = run(shifted, s - back);
      return e && e.won ? out(`${N}h earlier (${stamp(s - back)}): entry ${show(e.entry)}, exit ${show(e.exit)} (won)`) : null;
    }
  }
}

const began = Date.now();
let found = 0;
let s = from;
try {
  while (s <= to && found < limit && Date.now() - began < 18000) {
    const stop = Math.min(to, s + CHUNK * 4 - 1);
    const ticks = await range(s, stop + D + 30);
    const shifted = back ? await range(s - back - 30, stop - back + D + 30) : ticks;
    for (; s <= stop && found < limit; s++) {
      const hit = check(ticks, shifted, s);
      if (!hit) continue;
      const { r, extra } = hit;
      console.log(`start ${stamp(s)} | entry ${show(r.entry)} | exit ${show(r.exit)} | ${r.won ? 'won' : 'lost'} | ${extra}`);
      found++;
      s += Math.max(D, 60) - 1; // keep hits apart
    }
  }
  console.error(`${found} found; scanned starts ${stamp(from)} to ${stamp(Math.max(from, Math.min(s, to)))} in ${((Date.now() - began) / 1000).toFixed(1)}s`);
} catch (err) {
  console.error(`FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  closeDeriv();
}
