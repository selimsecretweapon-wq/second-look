#!/usr/bin/env node
// Usage: node tools/show-account.mjs <account.json> [time zone]
import { readFile } from 'node:fs/promises';

const [path, zone] = process.argv.slice(2);
if (!path) {
  console.error('usage: node tools/show-account.mjs <account.json> [time zone]');
  process.exit(2);
}
const a = JSON.parse(await readFile(path, 'utf8'));
const tz = zone ?? a.time_zone;
const fmt = (timeZone) => {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  return (t) => {
    const p = Object.fromEntries(f.formatToParts(t * 1000).map((x) => [x.type, x.value]));
    return `${p.weekday} ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
  };
};
const gmt = fmt('UTC');
const local = fmt(tz);
console.log(`${a.name} (${a.id}), ${a.country}, ${tz}, ${a.trades.length} trades`);
for (const t of a.trades) {
  const r = t.recorded;
  console.log([
    t.contract_id, `GMT ${gmt(t.start_time)}`, `local ${local(t.start_time)}`, t.symbol_name,
    t.contract_type === 'CALL' ? 'Rise' : 'Fall', `${t.duration_seconds / 60}m`, `stake ${t.stake}`,
    `entry ${r.entry_price}`, `exit ${r.exit_price}`, r.status, `paid ${r.paid}`,
  ].join(' | '));
}
