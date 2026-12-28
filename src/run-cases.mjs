// Runs inside Node's permission sandbox (see demo.mjs). It cannot open the answer key, and proves it first.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { look } from './pipeline.mjs';
import { closeDeriv } from './deriv.mjs';

const root = new URL('../', import.meta.url);
try {
  readFileSync(new URL('answer-key/key.json', root));
  console.error('Stopped: the pipeline was able to read the answer key.');
  process.exit(1);
} catch (e) {
  if (e.code !== 'ERR_ACCESS_DENIED') throw e;
  console.log('Answer key: locked. The pipeline tried to open it and was refused.');
}

const files = readdirSync(new URL('cases/', root)).filter(f => /^case-[a-z]\.json$/.test(f)).sort();
const results = await Promise.allSettled(files.map(async f => {
  const c = JSON.parse(readFileSync(new URL(`cases/${f}`, root), 'utf8'));
  const r = await look(c, step => console.log(`  ${c.id}: ${step}`));
  writeFileSync(new URL(`out/${f}`, root), JSON.stringify(r, null, 1) + '\n');
}));
closeDeriv();
results.forEach((r, i) => { if (r.status === 'rejected') { console.error(`${files[i]} failed: ${r.reason.message}`); process.exitCode = 1; } });
