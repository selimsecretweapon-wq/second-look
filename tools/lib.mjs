// Shared helpers for the account tools. The rules here are a second, independent
// implementation of docs/CASES.md, used to cross-check the one in src/.
import { getTicks, closeDeriv } from '../src/deriv.mjs';


export { getTicks, closeDeriv };

export const symbolName = (s) => {
  let m = /^R_(10|25|50|75|100)$/.exec(s);
  if (m) return `Volatility ${m[1]} Index`;
  m = /^1HZ(10|25|50|75|100)V$/.exec(s);
  if (m) return `Volatility ${m[1]} (1s) Index`;
  throw new Error(`unknown symbol ${s}`);
};

export const epoch = (iso) => {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || !/(Z|[+-]\d\d:?\d\d)$/.test(iso)) throw new Error(`bad ISO time (needs Z or offset): ${iso}`);
  return Math.floor(ms / 1000);
};
export const hms = (t) => new Date(t * 1000).toISOString().slice(11, 19);
export const stamp = (t) => new Date(t * 1000).toISOString().slice(0, 19) + 'Z';

/** Rise needs exit strictly above entry, Fall strictly below. A tie loses. */
export const wins = (type, entry, exit) =>
  type === 'CALL' ? Number(exit.p) > Number(entry.p) : Number(exit.p) < Number(entry.p);

/** Index of the first tick with time > t. */
export function firstAfter(ticks, t) {
  let lo = 0;
  let hi = ticks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ticks[mid].t > t) hi = mid; else lo = mid + 1;
  }
  return lo;
}

/** Indices of the entry (first tick after start) and exit (last tick at or before end). */
export function legs(ticks, start, end) {
  const i = firstAfter(ticks, start);
  const j = firstAfter(ticks, end) - 1;
  return i < ticks.length && j >= i ? { i, j } : null;
}
