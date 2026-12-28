// Runs inside Node's permission sandbox (see run.mjs). It cannot open the answer keys, and proves it first.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { look } from './pipeline.mjs';
import { keywordLook } from './keywords.mjs';
import { closeDeriv } from './deriv.mjs';
import { withTape } from './tape.mjs';

const root = new URL('../', import.meta.url);
const args = process.argv.slice(2);
const live = args.includes('--live');
const set = args.includes('--set') ? args[args.indexOf('--set') + 1] : 'all';
const ids = args.filter(a => /^(case|exam)-\d\d$/.test(a));

try {
  readFileSync(new URL('answer-key/key.json', root));
  console.error('Stopped: the pipeline was able to read the answer key.');
  process.exit(1);
} catch (e) {
  if (e.code !== 'ERR_ACCESS_DENIED') throw e;
  console.log('Answer keys: locked. The pipeline tried to open one and was refused.');
}

const read = f => JSON.parse(readFileSync(new URL(f, root), 'utf8'));
const cases = readdirSync(new URL('cases/', root)).filter(f => /^(case|exam)-\d\d\.json$/.test(f)).sort().map(f => read(`cases/${f}`))
  .filter(c => (ids.length ? ids.includes(c.id) : set === 'all' || (set === 'exam') === c.id.startsWith('exam')));
console.log(live ? `Asking the AI about ${cases.length} cases. This takes a minute or two.` : `Running ${cases.length} cases on saved AI answers and saved prices. No key, no Claude Code, no internet.`);

async function one(c) {
  const input = { id: c.id, set: c.id.startsWith('exam') ? 'exam' : 'open', client: read(`accounts/${c.client}.json`), received_at: c.received_at, complaint: c.complaint };
  await withTape(c.id, live ? 'record' : 'saved', async () => {
    const result = await look(input);
    // When the right move was a question, also work out what each answer to it leads to.
    if (result.status === 'question' && result.question.options.length) {
      result.follow_ups = {};
      for (const o of result.question.options) result.follow_ups[o.contract_id] = await look({ ...input, contract_id: o.contract_id });
    }
    writeFileSync(new URL(`out/${c.id}.json`, root), JSON.stringify(result) + '\n');
    writeFileSync(new URL(`out/${c.id}.keywords.json`, root), JSON.stringify(await keywordLook(input)) + '\n');
  });
}

const queue = [...cases];
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let c; (c = queue.shift());) {
    try { await one(c); if (live) console.log(`  ${c.id} done`); }
    catch (e) { console.error(`  ${c.id} failed: ${e.message}`); process.exitCode = 1; writeFileSync(new URL(`out/${c.id}.json`, root), JSON.stringify({ id: c.id, failed: e.message }) + '\n'); }
  }
}));
closeDeriv();
