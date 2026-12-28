// One saved file per case: every AI answer and every price window that case used.
// Saved runs read it back, so all code still runs for real: only the AI and the network are replaced.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const DIR = new URL('../saved/', import.meta.url);
const store = new AsyncLocalStorage();
const file = id => new URL(`${id}.json`, DIR);

export const keyOf = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);

function load(id) {
  try { return JSON.parse(readFileSync(file(id), 'utf8')); } catch { return { ai: {}, prices: {} }; }
}

// mode: "saved" reads only. "record" calls the AI and the feed and writes a fresh file. "live" writes nothing.
export async function withTape(id, mode, work) {
  const old = mode === 'live' ? { ai: {}, prices: {} } : load(id);
  const tape = { mode, old, next: { ai: {}, prices: {} } };
  const result = await store.run(tape, work);
  if (mode === 'record') writeFileSync(file(id), JSON.stringify(tape.next, null, 0).replace(/("[\w:]+":\{"(?:step|symbol)")/g, '\n$1') + '\n');
  return result;
}

export const mode = () => store.getStore()?.mode ?? 'live';
export const recall = (kind, key) => store.getStore()?.old[kind][key];
// The same question twice in one run gets the same answer, so a saved run follows exactly the path of the live one.
export const already = (kind, key) => store.getStore()?.next[kind][key];
export const remember = (kind, key, value) => { const t = store.getStore(); if (t) t.next[kind][key] = value; };
