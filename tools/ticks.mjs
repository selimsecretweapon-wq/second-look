#!/usr/bin/env node
// Usage: node tools/ticks.mjs <symbol> <from ISO> <to ISO>   (times printed in GMT)
import { getTicks, closeDeriv, epoch, hms } from './lib.mjs';

const [symbol, from, to] = process.argv.slice(2);
if (!to) {
  console.error('usage: node tools/ticks.mjs <symbol> <from ISO> <to ISO>');
  process.exit(2);
}
try {
  const { ticks } = await getTicks({ symbol, start: epoch(from), end: epoch(to) });
  for (let i = 0; i < ticks.length; i += 6) {
    console.log(ticks.slice(i, i + 6).map((k) => `${hms(k.t)} ${k.p}`).join('   '));
  }
} catch (err) {
  console.error(`FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  closeDeriv();
}
