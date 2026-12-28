// Code only. Every price, time and amount in Second Look comes from here.
import { getTicks, getManyTicks, TicksError } from './deriv.mjs';
import { settle, settleBoth } from './settle.mjs';

const PAD = 30;
const LONGEST_DELAY = 300;
// Offsets in real use around the world, in hours.
const OFFSETS = [-12, -11, -10, -9.5, -9, -8, -7, -6, -5, -4, -3.5, -3, -2.5, -2, -1, 0, 1, 2, 3, 3.5, 4, 4.5, 5, 5.5, 5.75, 6, 6.5, 7, 8, 8.75, 9, 9.5, 10, 10.5, 11, 12, 12.75, 13, 13.75, 14];

export const hms = t => new Date(t * 1000).toISOString().slice(11, 19);
const hm = t => hms(t).slice(0, 5);
const dayText = t => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const label = h => {
  const a = Math.abs(h), m = Math.round((a % 1) * 60);
  return `UTC${h < 0 ? '-' : '+'}${Math.floor(a)}${m ? ':' + String(m).padStart(2, '0') : ''}`;
};
const same = (a, b) => Number(a) === Number(b);

// A clock time the client gave, read in a given timezone, on whichever day lands nearest the trade.
function toEpoch(clock, seconds, offset, near) {
  const [h, m] = clock.split(':').map(Number);
  const base = Math.floor(near / 86400) * 86400 + h * 3600 + m * 60 + (seconds ?? 0) - offset * 3600;
  return [base, base - 86400, base + 86400].reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a));
}

// Which timezone makes ALL the prices the client quoted true at the minutes they gave?
async function findClock(quotes, trade) {
  const near = trade.start_time;
  const tries = OFFSETS.map(offset => {
    // Later quotes are placed next to the first one, so a pair never lands on two different days.
    const first = toEpoch(quotes[0].clock, quotes[0].seconds, offset, near);
    const at = quotes.map((q, i) => (i ? toEpoch(q.clock, q.seconds, offset, first) : first));
    return { offset, at, symbol: trade.symbol, start: Math.min(...at) - 60, end: Math.max(...at) + 119 };
  }).filter(t => t.end - t.start < 7200);
  const got = await getManyTicks(tries.map(({ symbol, start, end }) => ({ symbol, start, end })));
  const unread = got.filter(g => g instanceof Error).length;
  const hits = [];
  tries.forEach((t, i) => {
    if (got[i] instanceof Error) return;
    const quoted = quotes.map((q, k) => {
      const near60 = got[i].ticks.filter(x => x.t >= t.at[k] - 60 && x.t <= t.at[k] + 119 && same(x.p, q.price));
      const best = near60.sort((a, b) => Math.abs(a.t - t.at[k] - 5) - Math.abs(b.t - t.at[k] - 5))[0];
      return best && { ...best, clock: q.clock };
    });
    if (quoted.every(Boolean)) hits.push({ ...t, quoted });
  });
  return { hits, tried: tries.length - unread };
}

export async function gather(points, trade) {
  const { start_time: start, duration_seconds: dur, recorded: rec } = trade;
  const end = start + dur;
  const facts = {
    contract_id: trade.contract_id, symbol_name: trade.symbol_name, trade_date: dayText(start),
    direction: { CALL: 'Rise', PUT: 'Fall' }[trade.contract_type] ?? trade.contract_type,
    stake: `${trade.stake} ${trade.currency}`, payout: `${trade.payout} ${trade.currency}`, paid: `${rec.paid} ${trade.currency}`,
    duration_seconds: String(dur), start_time: `${hms(start)} GMT`, end_time: `${hms(end)} GMT`,
  };
  if (dur % 60 === 0) facts.duration_minutes = String(dur / 60);
  const evidence = [];
  const add = (kind, title, finding) => evidence.push({ id: `E${evidence.length + 1}`, kind, title, finding });

  // The moment they say they pressed, if they gave one to the second.
  const pressed = points.filter(p => p.topic === 'opened_late').flatMap(p => p.stated).find(s => s.clock && s.seconds !== null);
  let pressedAt = null;
  if (pressed) {
    const t = OFFSETS.map(o => toEpoch(pressed.clock, pressed.seconds, o, start)).reduce((a, b) => (Math.abs(b - start) < Math.abs(a - start) ? b : a));
    if (start - t >= 0 && start - t <= LONGEST_DELAY) pressedAt = t;
  }

  const from = Math.min(start - PAD, pressedAt === null ? Infinity : pressedAt - 10);
  let got, both;
  try {
    got = await getTicks({ symbol: trade.symbol, start: from, end: end + PAD });
    both = settleBoth({ ticks: got.ticks, start_time: start, duration_seconds: dur, contract_type: trade.contract_type });
  } catch (e) {
    if (!e.code) throw e;
    const why = {
      too_old: 'Published price history only goes back 365 days, and this trade is older.',
      unreachable: "Deriv's published prices could not be reached, and there is no saved copy for this trade.",
      mismatch: 'The saved prices and the live published prices for this trade do not match, so neither is used.',
      unsupported_contract: 'Only Rise/Fall trades with a time length are checked so far.',
      gap_at_start: 'There is a gap in the published prices where the trade starts.',
      gap_at_end: 'There is a gap in the published prices where the trade ends.',
    }[e.code] ?? 'The published prices for this trade could not be read.';
    add('limits', 'The replay could not be done', why);
    return { replay: null, evidence, facts, blocked: why };
  }

  const m = both.main;
  Object.assign(facts, {
    entry_price: m.entry?.p, entry_time: m.entry && `${hms(m.entry.t)} GMT`, exit_price: m.exit?.p, exit_time: m.exit && `${hms(m.exit.t)} GMT`,
  });
  const replay = { end_time: end, source: got.source, ticks: got.ticks, entry: m.entry ?? null, exit: m.exit ?? null, outcome: m.outcome, client_window: null, what_if: null };
  if (m.outcome === 'refund') {
    const why = "Fewer than two prices were published while the trade was open. Deriv's rules call for a refund, and a person should look at it.";
    add('settlement', 'The replay', why);
    return { replay, evidence, facts, blocked: why };
  }

  const way = Number(m.exit.p) > Number(m.entry.p) ? 'higher than' : Number(m.exit.p) < Number(m.entry.p) ? 'lower than' : 'equal to';
  add('settlement', 'The replay',
    `The trade ran from ${hms(start)} to ${hms(end)} GMT on ${dayText(start)}. The first price after the start was ${m.entry.p} at ${hms(m.entry.t)}. The last price at or before the end was ${m.exit.p} at ${hms(m.exit.t)}, ${way} the entry, so a ${facts.direction} trade ${m.outcome}.`);

  const diffs = [];
  if (!same(rec.entry_price, m.entry.p) || rec.entry_time !== m.entry.t) diffs.push(`its entry is ${rec.entry_price} at ${hms(rec.entry_time)}, the published one is ${m.entry.p} at ${hms(m.entry.t)}`);
  if (!same(rec.exit_price, m.exit.p) || rec.exit_time !== m.exit.t) {
    const late = rec.exit_time - end;
    Object.assign(facts, { recorded_exit_price: rec.exit_price, recorded_exit_time: `${hms(rec.exit_time)} GMT` });
    if (late > 0) facts.seconds_after_end = String(late);
    diffs.push(`its exit is ${rec.exit_price} at ${hms(rec.exit_time)}${late > 0 ? `, ${plural(late, 'second')} after the trade had ended` : ''}, the rule gives ${m.exit.p} at ${hms(m.exit.t)}`);
  }
  if (rec.status !== m.outcome) diffs.push(`it says ${rec.status}, the replay says ${m.outcome}`);
  add('record', 'The trade record against the replay', diffs.length ? `The record differs from the replay: ${diffs.join('; ')}.` : `The record and the replay agree on the entry, the exit and the result (${m.outcome}).`);

  if (m.outcome === 'won') add('payout', 'The payout', `A won trade on this contract pays ${facts.payout}. The record shows ${facts.paid} paid.`);

  // Prices quoted without a time: do they fit the trade itself?
  for (const q of points.flatMap(p => p.stated).filter(s => s.price && !s.clock)) {
    const what = same(q.price, m.exit.p) ? 'the last price at or before the end' : same(q.price, m.entry.p) ? 'the entry price' : null;
    if (what) add('quoted', `The price ${q.price}`, `The client's ${q.price} is exactly ${what}.`);
  }

  // Prices quoted with a time: whose clock is that?
  const quotes = points.flatMap(p => p.stated).filter(s => s.price && s.clock);
  const distinct = [...new Map(quotes.map(q => [q.clock + q.price, q])).values()];
  if (distinct.length) {
    const { hits, tried } = await findClock(distinct, trade);
    distinct.forEach((q, i) => { facts[`quoted_price_${i + 1}`] = q.price; facts[`quoted_clock_${i + 1}`] = q.clock; });
    const list = distinct.map(q => `${q.price} at ${q.clock}`).join(' and ');
    if (hits.length === 1 && (distinct.length > 1 || hits[0].offset === 0)) {
      const h = hits[0], first = Math.min(...h.at), nearTrade = Math.abs(first - start) <= 120;
      const tz = h.offset === 0 ? 'GMT' : label(h.offset);
      facts.client_clock = tz;
      h.quoted.forEach((x, i) => { facts[`quoted_gmt_${i + 1}`] = `${hms(x.t)} GMT`; });
      if (nearTrade) {
        add('client_clock', "The client's clock", `The quoted prices (${list}) are real, and they fall inside this trade when read as ${tz}.`);
      } else {
        const ws = first + (start % 60), away = Math.abs(start - ws);
        facts.hours_apart = String(+(away / 3600).toFixed(2));
        const apart = plural(+facts.hours_apart, 'hour');
        facts.looked_from = `${hms(ws)} GMT`;
        const win = await getTicks({ symbol: trade.symbol, start: ws - PAD, end: ws + dur + PAD });
        const there = settle({ ticks: win.ticks, start_time: ws, duration_seconds: dur, contract_type: trade.contract_type });
        replay.client_window = { offset_label: tz, offset_hours: h.offset, start: ws, end: ws + dur, ticks: win.ticks, quoted: h.quoted, apart };
        add('client_clock', 'Two different clocks',
          `The quoted prices (${list}) are real, but only on a clock set to ${tz}. Out of ${tried} timezones tried, no other fits both. That is ${hm(ws)} GMT, ${apart} ${ws < start ? 'before' : 'after'} this trade, which started at ${hm(start)} GMT. In that earlier stretch the price went from ${there.entry.p} to ${there.exit.p}.`.replace('earlier', ws < start ? 'earlier' : 'later'));
      }
    } else if (hits.length === 0) {
      add('client_clock', 'The quoted prices', `The quoted prices (${list}) were not published at those times in any of the ${tried} timezones tried.`);
    } else {
      add('client_clock', 'The quoted prices', `The quoted prices (${list}) fit ${plural(hits.length, 'timezone')}, which is not enough to say which clock the client was reading.`);
    }
  }

  if (pressedAt !== null) {
    const delay = start - pressedAt;
    Object.assign(facts, { pressed_time: `${hms(pressedAt)} GMT`, delay_seconds: String(delay) });
    if (delay > 0) {
      const win = await getTicks({ symbol: trade.symbol, start: pressedAt - 10, end: pressedAt + dur + PAD });
      const alt = settleBoth({ ticks: win.ticks, start_time: pressedAt, duration_seconds: dur, contract_type: trade.contract_type });
      const w = alt.main;
      replay.what_if = { start_time: pressedAt, end_time: pressedAt + dur, delay_seconds: delay, entry: w.entry, exit: w.exit, outcome: w.outcome };
      Object.assign(facts, { what_if_entry_price: w.entry.p, what_if_exit_price: w.exit.p });
      add('start_delay', 'If it had opened when they say they pressed',
        `The record starts the trade at ${hms(start)} GMT, ${plural(delay, 'second')} after the ${hms(pressedAt)} the client gives. Started at ${hms(pressedAt)}, the same trade would have gone from ${w.entry.p} to ${w.exit.p} and ${w.outcome}.`);
    } else add('start_delay', 'The start time', `The record starts the trade at ${hms(start)} GMT, the same second the client gives.`);
  }

  if (points.some(p => ['opened_late', 'wrong_direction', 'platform_problem'].includes(p.topic))) {
    add('limits', 'What published prices cannot show',
      `Published prices show what the market did. They do not show when a button was pressed, which button it was, or whether an app froze. The order log for contract ${trade.contract_id} would.`);
  }
  if (points.some(p => p.topic === 'fairness')) add('scope', 'What is not checked', 'Second Look checks published prices and published rules. It does not judge whether the price feed is fair.');
  add('readings', "Deriv's two wordings for the entry price", both.agree
    ? `Deriv's terms say the entry is the next price after the start; its glossary says at or after the start. Both give the same result here (${m.outcome}).`
    : `Deriv's terms say the entry is the next price after the start; its glossary says at or after the start. Here they give different results: ${both.main.outcome} and ${both.other.outcome}.`);

  return { replay, evidence, facts, blocked: null, readingsAgree: both.agree };
}
