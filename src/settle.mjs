export class SettleError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'SettleError';
    this.code = code;
  }
}

const MAX_GAP = 10;
const PRICE = /^\d+(\.\d+)?$/;

// Exact comparison of decimal strings; floats never touch a verdict.
function comparePrices(a, b) {
  if (![a, b].every((p) => typeof p === 'string' && PRICE.test(p))) {
    throw new SettleError('bad_input', `bad price: ${a}, ${b}`);
  }
  const [ai, af = ''] = a.split('.');
  const [bi, bf = ''] = b.split('.');
  const n = Math.max(af.length, bf.length);
  const x = BigInt(ai + af.padEnd(n, '0'));
  const y = BigInt(bi + bf.padEnd(n, '0'));
  return x > y ? 1 : x < y ? -1 : 0;
}

export function settle({ ticks, start_time, duration_seconds, contract_type, reading = 'next_tick' }) {
  if (contract_type !== 'CALL' && contract_type !== 'PUT') {
    throw new SettleError('unsupported_contract', `unsupported contract: ${contract_type}`);
  }
  if (!Number.isInteger(start_time)) throw new SettleError('bad_input', 'start_time must be an integer');
  if (!Number.isInteger(duration_seconds) || duration_seconds <= 0 || duration_seconds >= 86400) {
    throw new SettleError('bad_input', 'duration must be a whole number of seconds below one day');
  }
  if (reading !== 'next_tick' && reading !== 'at_or_after') {
    throw new SettleError('bad_input', `unknown reading: ${reading}`);
  }
  if (!Array.isArray(ticks)) throw new SettleError('bad_input', 'ticks must be an array');
  if (ticks.length === 0) throw new SettleError('no_ticks');
  ticks.forEach((tick, i) => {
    if (!Number.isInteger(tick?.t) || typeof tick.p !== 'string' || !PRICE.test(tick.p)) {
      throw new SettleError('bad_input', `bad tick at index ${i}`);
    }
    if (i > 0 && tick.t <= ticks[i - 1].t) throw new SettleError('bad_input', 'tick times must increase');
  });

  const end_time = start_time + duration_seconds;
  // Without a later tick we cannot know which tick was the last one at the end.
  if (ticks.at(-1).t <= end_time) throw new SettleError('gap_at_end', 'ticks do not reach past the end time');

  // Deriv cuts long-ago windows short without saying so. A price at or before the start proves none is missing.
  if (ticks[0].t > start_time) throw new SettleError('gap_at_start', 'ticks do not reach back to the start time');

  const inWindow = ticks.filter((k) => k.t > start_time && k.t <= end_time);
  const entry = ticks.find((k) => (reading === 'next_tick' ? k.t > start_time : k.t >= start_time));
  const exit = ticks.findLast((k) => k.t <= end_time);

  if (inWindow.length < 2) {
    const only = inWindow[0] ?? null;
    return { entry: only, exit: only, end_time, outcome: 'refund' };
  }

  if (entry.t - start_time > MAX_GAP) throw new SettleError('gap_at_start', 'no tick near the start time');
  if (end_time - exit.t > MAX_GAP) throw new SettleError('gap_at_end', 'no tick near the end time');

  const move = comparePrices(exit.p, entry.p);
  const won = contract_type === 'CALL' ? move > 0 : move < 0;
  return { entry, exit, end_time, outcome: won ? 'won' : 'lost' };
}

export function settleBoth(args) {
  const reading = args.reading ?? 'next_tick';
  const main = settle({ ...args, reading });
  const other = settle({ ...args, reading: reading === 'next_tick' ? 'at_or_after' : 'next_tick' });
  return { main, other, agree: main.outcome === other.outcome };
}
