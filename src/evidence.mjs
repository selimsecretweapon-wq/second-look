// Code only. Every price, time and amount in Second Look comes from here.
import { getTicks, getManyTicks } from './deriv.mjs';
import { settle, settleBoth } from './settle.mjs';
import { fitsPrice } from './text.mjs';
import { hms, hm, dayText, plural, minutesText, local, offsetLabel, tooOld, HISTORY_DAYS } from './time.mjs';

const PAD = 30;
const LONGEST_DELAY = 300;
// Offsets in real use around the world, in hours.
const OFFSETS = [-12, -11, -10, -9.5, -9, -8, -7, -6, -5, -4, -3.5, -3, -2.5, -2, -1, 0, 1, 2, 3, 3.5, 4, 4.5, 5, 5.5, 5.75, 6, 6.5, 7, 8, 8.75, 9, 9.5, 10, 10.5, 11, 12, 12.75, 13, 13.75, 14];
const INDEXES = Object.fromEntries([10, 25, 50, 75, 100].flatMap(n => [[`R_${n}`, `Volatility ${n} Index`], [`1HZ${n}V`, `Volatility ${n} (1s) Index`]]));
const same = (a, b) => Number(a) === Number(b);

// Quoted from Deriv's own pages, read December 2026.
const QUOTES = [
  { source: 'Trading terms 2.2.3.1', url: 'https://deriv.com/terms-and-conditions/trading-terms', quote: 'the entry spot is defined as the next tick after our servers process the contract' },
  { source: 'Glossary, Entry spot', url: 'https://deriv.com/trading-terms-glossary', quote: 'It is the first tick at or after the start time of your trade contract.' },
];

// A clock time the client gave, read in a given timezone, on whichever day lands nearest the trade.
function toEpoch(clock, seconds, offset, near) {
  const [h, m] = clock.split(':').map(Number);
  const base = Math.floor(near / 86400) * 86400 + h * 3600 + m * 60 + (seconds ?? 0) - offset * 3600;
  return [base, base - 86400, base + 86400].reduce((a, b) => (Math.abs(b - near) < Math.abs(a - near) ? b : a));
}

const windowFor = (quotes, trade, offset, symbol) => {
  // Later quotes are placed next to the first one, so a pair never lands on two different days.
  const first = toEpoch(quotes[0].clock, quotes[0].seconds, offset, trade.start_time);
  const at = quotes.map((q, i) => (i ? toEpoch(q.clock, q.seconds, offset, first) : first));
  return { offset, symbol, at, start: Math.min(...at) - 60, end: Math.max(...at) + 119 };
};

// The windows in which ALL the prices the client quoted were published at the minutes they gave.
async function whereTrue(quotes, tries) {
  tries = tries.filter(t => t.end - t.start < 7200);
  const got = await getManyTicks(tries.map(({ symbol, start, end }) => ({ symbol, start, end })));
  const hits = [];
  tries.forEach((t, i) => {
    if (got[i] instanceof Error) return;
    const quoted = quotes.map((q, k) => {
      const near = got[i].ticks.filter(x => x.t >= t.at[k] - 60 && x.t <= t.at[k] + 119 && fitsPrice(q.price, x.p));
      const best = near.sort((a, b) => Math.abs(a.t - t.at[k] - 5) - Math.abs(b.t - t.at[k] - 5))[0];
      return best && { ...best, clock: q.clock };
    });
    if (quoted.every(Boolean)) hits.push({ ...t, quoted });
  });
  return { hits, tried: got.filter(g => !(g instanceof Error)).length };
}

export async function gather({ points, trade, account, received }) {
  const { start_time: start, duration_seconds: dur, recorded: rec } = trade;
  const end = start + dur, rise = trade.contract_type === 'CALL', side = rise ? 'Rise' : 'Fall';
  const home = local(start, account.time_zone);
  // Facts go into the answer, so they are on the client's own clock. Evidence is for staff and stays in GMT.
  const mine = t => hms(t + home.offset * 3600), day = t => dayText(t + home.offset * 3600);
  const facts = {
    contract_id: trade.contract_id, index_name: trade.symbol_name, trade_date: day(start), direction: side,
    stake: `${trade.stake} ${trade.currency}`, payout: `${trade.payout} ${trade.currency}`, paid: `${rec.paid} ${trade.currency}`,
    start_time: mine(start), end_time: mine(end),
  };
  if (dur % 60 === 0) facts.length_in_minutes = String(dur / 60);
  const evidence = [];
  const add = (kind, title, finding) => evidence.push({ id: `E${evidence.length + 1}`, kind, title, finding });
  const stop = (why, replay = null, code = 'blocked') => { add('limits', 'The replay could not be done', why); return { replay, evidence, facts, blocked: why, blocked_code: code, scene: 'plain', staff_note: null }; };

  // Asked for older prices, Deriv's feed returns today's without any error. So the question is never sent.
  if (tooOld(start, received)) {
    facts.history_limit_in_days = String(HISTORY_DAYS);
    return stop(`This trade is from ${dayText(start)}. Published price history goes back ${HISTORY_DAYS} days, so it can no longer be replayed.`, null, 'too_old');
  }

  // The moment they say they pressed, if they gave one to the second.
  const pressed = points.filter(p => p.topic === 'opened_late').flatMap(p => p.stated).find(s => s.clock && s.seconds !== null);
  let pressedAt = null;
  if (pressed) {
    const t = OFFSETS.map(o => toEpoch(pressed.clock, pressed.seconds, o, start)).reduce((a, b) => (Math.abs(b - start) < Math.abs(a - start) ? b : a));
    if (start - t >= 0 && start - t <= LONGEST_DELAY) pressedAt = t;
  }

  let got, both;
  try {
    got = await getTicks({ symbol: trade.symbol, start: Math.min(start - PAD, pressedAt === null ? Infinity : pressedAt - 10), end: end + PAD });
    both = settleBoth({ ticks: got.ticks, start_time: start, duration_seconds: dur, contract_type: trade.contract_type });
  } catch (e) {
    if (!e.code) throw e;
    return stop({
      too_old: `Published price history only goes back ${HISTORY_DAYS} days, and this trade is older.`,
      unreachable: "Deriv's published prices could not be reached, and there is no saved copy for this trade.",
      mismatch: 'The saved prices and the live published prices for this trade do not match, so neither is used.',
      unsupported_contract: 'Only Rise/Fall trades with a time length are checked so far.',
      gap_at_start: 'There is a gap in the published prices where the trade starts.',
      gap_at_end: 'There is a gap in the published prices where the trade ends.',
    }[e.code] ?? 'The published prices for this trade could not be read.');
  }

  // The trading terms are the binding text, so their reading decides.
  const m = both.main, g = both.other;
  const replay = {
    start_time: start, end_time: end, ticks: got.ticks, source: got.source, contract_type: trade.contract_type,
    entry: m.entry ?? null, exit: m.exit ?? null, outcome: m.outcome,
    record: { entry: { t: rec.entry_time, p: rec.entry_price }, exit: { t: rec.exit_time, p: rec.exit_price }, status: rec.status, paid: rec.paid },
    client_window: null, what_if: null, quoted: null, ahead_seconds: 0,
  };
  if (m.outcome === 'refund') return stop("Fewer than two prices were published while the trade was open. Deriv's rules call for a refund, and a person should look at it.", replay);
  Object.assign(facts, { entry_price: m.entry.p, entry_time: mine(m.entry.t), exit_price: m.exit.p, exit_time: mine(m.exit.t) });

  const move = Math.sign(Number(m.exit.p) - Number(m.entry.p));
  const tie = move === 0;
  add('settlement', 'The replay',
    `The trade ran from ${hms(start)} to ${hms(end)} GMT on ${dayText(start)}. The first price after the start was ${m.entry.p} at ${hms(m.entry.t)}. The last price at or before the end was ${m.exit.p} at ${hms(m.exit.t)}, ${move > 0 ? 'higher than' : move < 0 ? 'lower than' : 'exactly the same as'} the entry, so a ${side} trade ${m.outcome}.${tie ? ` A ${side} trade needs a price strictly ${rise ? 'higher' : 'lower'} than the entry. A tie does not win.` : ''}`);

  const wrongEntry = !same(rec.entry_price, m.entry.p) || rec.entry_time !== m.entry.t;
  const wrongExit = !same(rec.exit_price, m.exit.p) || rec.exit_time !== m.exit.t;
  const offEnd = rec.exit_time - end;
  const diffs = [];
  if (wrongEntry) {
    Object.assign(facts, { recorded_entry_price: rec.entry_price, recorded_entry_time: mine(rec.entry_time) });
    diffs.push(`its entry is ${rec.entry_price} at ${hms(rec.entry_time)}, the rule gives ${m.entry.p} at ${hms(m.entry.t)}`);
  }
  if (wrongExit) {
    Object.assign(facts, { recorded_exit_price: rec.exit_price, recorded_exit_time: mine(rec.exit_time) });
    if (offEnd > 0) facts.seconds_after_the_end = String(offEnd); else facts.seconds_before_the_end = String(-offEnd);
    diffs.push(`its exit is ${rec.exit_price} at ${hms(rec.exit_time)}, ${offEnd > 0 ? `${plural(offEnd, 'second')} after the trade had ended` : `${plural(m.exit.t - rec.exit_time, 'second')} before the last price`}, the rule gives ${m.exit.p} at ${hms(m.exit.t)}`);
  }
  if (rec.status !== m.outcome) diffs.push(`it says ${rec.status}, the replay says ${m.outcome}`);
  add('record', 'The trade record against the replay', diffs.length ? `The record differs from the replay: ${diffs.join('; ')}.` : `The record and the replay agree on the entry, the exit and the result (${m.outcome}).`);

  const underpaid = m.outcome === 'won' && Number(rec.paid) < Number(trade.payout);
  if (m.outcome === 'won') add('payout', 'The payout', `This contract pays ${facts.payout} in total if it wins, the ${facts.stake} stake included. The record shows ${facts.paid} paid.`);

  // How long the trade was ahead. Only the end counts, but this is what people remember.
  const inside = got.ticks.filter(x => x.t >= m.entry.t && x.t <= end);
  const ahead = inside.reduce((sum, x, i) => {
    const up = Math.sign(Number(x.p) - Number(m.entry.p));
    return sum + ((rise ? up > 0 : up < 0) ? (inside[i + 1]?.t ?? end) - x.t : 0);
  }, 0);
  replay.ahead_seconds = ahead;
  const ledThenLost = m.outcome === 'lost' && ahead / dur >= 0.6;
  if (m.outcome === 'lost') {
    facts.time_ahead = minutesText(ahead);
    add('path', 'Ahead and behind', `The trade was ahead for ${minutesText(ahead)} of its ${minutesText(dur)}. Only the last price at the end decides.`);
    // What someone watching could have seen: just before the end, and just after it.
    const good = x => (rise ? Number(x.p) > Number(m.entry.p) : Number(x.p) < Number(m.entry.p));
    const before = inside.findLast(good), after = got.ticks.find(x => x.t > end && good(x));
    if (before) facts.last_ahead_seconds_before_the_end = String(end - before.t);
    if (after) Object.assign(facts, { ahead_again_price: after.p, ahead_again_seconds_after_the_end: String(after.t - end) });
    add('around_end', 'Just before and just after the end', `${before ? `Before the end it was last ahead at ${hms(before.t)} GMT, ${plural(end - before.t, 'second')} before the end, at ${before.p}.` : 'It was never ahead while it was open.'} ${after
      ? `After the end the price got to the winning side at ${hms(after.t)} GMT, ${plural(after.t - end, 'second')} after the trade was over, at ${after.p}.` : `In the ${plural(got.ticks.at(-1).t - end, 'second')} after the end the price did not get to the winning side.`}`);
  }
  // People mix up trades made close together.
  const close = account.trades.filter(t => t !== trade && t.contract_id !== trade.contract_id && Math.abs(t.start_time - start) <= 3600)
    .sort((a, b) => Math.abs(a.start_time - start) - Math.abs(b.start_time - start)).slice(0, 2);
  if (close.length) add('neighbours', 'Trades close to this one', close.map(t => `${minutesText(Math.abs(t.start_time - start))} ${t.start_time < start ? 'earlier' : 'later'}: ${t.contract_type === 'CALL' ? 'Rise' : 'Fall'} on ${t.symbol_name}, recorded as ${t.recorded.status}.`).join(' '));

  // Prices quoted without a time.
  const loose = [...new Map(points.flatMap(p => p.stated).filter(s => s.price && !s.clock).map(s => [Number(s.price), s])).values()];
  for (const q of loose) {
    const is = p => fitsPrice(q.price, p);
    const known = is(m.exit.p) ? `the last price at or before the end, ${m.exit.p}` : is(m.entry.p) ? `the entry price, ${m.entry.p}`
      : is(rec.exit_price) ? `the exit price on the record, ${rec.exit_price}` : is(rec.entry_price) ? `the entry price on the record, ${rec.entry_price}` : null;
    if (known) { add('quoted', `The price ${q.price}`, `The client's ${q.price} matches ${known}.`); continue; }
    const seen = got.ticks.filter(x => is(x.p));
    const after = seen.find(x => x.t > end);
    const during = seen.findLast(x => x.t >= m.entry.t && x.t <= end);
    if (after && !(wrongExit && rec.exit_time === after.t)) {
      Object.assign(facts, { seen_price: after.p, seen_seconds_after_the_end: String(after.t - end) });
      // Seen both during and after: the one nearer to the end is the one they mean.
      if (!during || end - during.t > after.t - end) replay.quoted = { ...after, seconds_after_end: after.t - end };
      add('quoted', `The price ${q.price}`, `The client's ${q.price} was published at ${hms(after.t)} GMT, ${plural(after.t - end, 'second')} after the trade had ended.${during ? ` It was also the price at ${hms(during.t)}, ${plural(end - during.t, 'second')} before the end.` : ''}`);
    } else if (during) {
      Object.assign(facts, { seen_price: during.p, seen_seconds_before_the_end: String(end - during.t) });
      add('quoted', `The price ${q.price}`, `The client's ${q.price} was the price at ${hms(during.t)} GMT, ${plural(end - during.t, 'second')} before the end. It was not the last one.`);
    } else if (!seen.length) {
      const ps = got.ticks.map(x => Number(x.p)), d = m.entry.p.split('.')[1]?.length ?? 0;
      add('quoted', `The price ${q.price}`, `The client's ${q.price} was not published at any time from ${hms(got.ticks[0].t)} to ${hms(got.ticks.at(-1).t)} GMT. In that time the price stayed between ${Math.min(...ps).toFixed(d)} and ${Math.max(...ps).toFixed(d)}.`);
    }
  }

  // Prices quoted with a time: whose clock is that?
  const quotes = [...new Map(points.flatMap(p => p.stated).filter(s => s.price && s.clock).map(q => [q.clock + q.price, q])).values()];
  if (quotes.length) {
    const list = quotes.map(q => `${q.price} at ${q.clock}`).join(' and ');
    quotes.forEach((q, i) => { facts[`quoted_price_${i + 1}`] = q.price; facts[`quoted_clock_${i + 1}`] = q.clock; });
    const { hits, tried } = await whereTrue(quotes, OFFSETS.map(o => windowFor(quotes, trade, o, trade.symbol)));
    const likely = h => h.offset === 0 || h.offset === home.offset;
    // One price can match somewhere by chance. It only counts on GMT or on the client's own clock.
    const usable = hits.filter(h => quotes.length > 1 || likely(h));
    const inTrade = usable.find(h => Math.abs(Math.min(...h.at) - start) <= dur + 120);
    const h = inTrade ?? (usable.length === 1 ? usable[0] : usable.filter(likely).length === 1 ? usable.find(likely) : null);
    const lookedAt = async (hit, symbol) => {
      const first = Math.min(...hit.at), from = Math.abs(first - start) <= 120 ? start : first + (start % 60);
      const win = await getTicks({ symbol, start: from - PAD, end: from + dur + PAD });
      return { from, win, there: settle({ ticks: win.ticks, start_time: from, duration_seconds: dur, contract_type: trade.contract_type }) };
    };
    if (h && inTrade) {
      add('client_clock', "The client's clock", `The quoted prices (${list}) are real and belong to this trade, read on a clock set to ${offsetLabel(h.offset)}.`);
      const late = h.quoted.find(x => x.t > end);
      if (late) {
        replay.quoted = { t: late.t, p: late.p, seconds_after_end: late.t - end };
        Object.assign(facts, { seen_price: late.p, seen_seconds_after_the_end: String(late.t - end) });
        add('quoted', `The price ${late.p}`, `The client's ${late.p} was published at ${hms(late.t)} GMT, ${plural(late.t - end, 'second')} after the trade had ended.`);
      }
    } else if (h) {
      const { from, win, there } = await lookedAt(h, trade.symbol);
      const tz = offsetLabel(h.offset), when = from < start ? 'earlier' : 'later', apart = plural(+(Math.abs(start - from) / 3600).toFixed(2), 'hour');
      Object.assign(facts, { hours_apart: String(+(Math.abs(start - from) / 3600).toFixed(2)), looked_from: mine(from).slice(0, 5), ...(h.offset === home.offset ? {} : { chart_clock: tz }) });
      replay.client_window = { offset_label: tz, apart, when, start: from, end: from + dur, ticks: win.ticks, quoted: h.quoted, symbol_name: trade.symbol_name };
      const others = hits.length - 1;
      add('client_clock', 'Two different clocks',
        `The quoted prices (${list}) are real, but only on a clock set to ${tz}. Out of ${tried} timezones tried, ${others ? `${others} more would fit, but this is the client's own or GMT` : 'no other fits'}. That is ${hm(from)} GMT, ${apart} ${from < start ? 'before' : 'after'} this trade, which started at ${hm(start)} GMT. In that ${when} stretch the price went from ${there.entry.p} to ${there.exit.p}.`);
    } else {
      // Not this index at any hour. The same minutes on another index?
      const others = Object.keys(INDEXES).filter(s => s !== trade.symbol);
      const on = await whereTrue(quotes, others.flatMap(s => [...new Set([0, home.offset])].map(o => windowFor(quotes, trade, o, s))));
      const hit = on.hits.length === 1 ? on.hits[0] : null;
      if (hit) {
        const { from, win, there } = await lookedAt(hit, hit.symbol);
        facts.other_index = INDEXES[hit.symbol];
        replay.client_window = { offset_label: offsetLabel(hit.offset), apart: null, when: null, start: from, end: from + dur, ticks: win.ticks, quoted: hit.quoted, symbol_name: INDEXES[hit.symbol] };
        add('other_index', 'A different index', `The quoted prices (${list}) are real, but they belong to ${INDEXES[hit.symbol]}. This trade was on ${trade.symbol_name}. In the same minutes the other index went from ${there.entry.p} to ${there.exit.p}.`);
      } else if (!hits.length) {
        add('client_clock', 'The quoted prices', `The quoted prices (${list}) were not published at those times on ${trade.symbol_name}, in any of the ${tried} timezones tried, or on any other volatility index.`);
      } else {
        add('client_clock', 'The quoted prices', `The quoted prices (${list}) fit ${plural(hits.length, 'timezone')}, which is not enough to say which clock the client was reading.`);
      }
    }
  }

  if (pressedAt !== null) {
    const delay = start - pressedAt;
    Object.assign(facts, { pressed_time: mine(pressedAt), delay_in_seconds: String(delay) });
    if (delay > 0) {
      const win = await getTicks({ symbol: trade.symbol, start: pressedAt - 10, end: pressedAt + dur + PAD });
      const w = settle({ ticks: win.ticks, start_time: pressedAt, duration_seconds: dur, contract_type: trade.contract_type });
      replay.what_if = { start_time: pressedAt, end_time: pressedAt + dur, delay_seconds: delay, entry: w.entry, exit: w.exit, outcome: w.outcome };
      Object.assign(facts, { what_if_entry_price: w.entry.p, what_if_exit_price: w.exit.p });
      add('start_delay', 'If it had opened when they say they pressed',
        `The record starts the trade at ${hms(start)} GMT, ${plural(delay, 'second')} after the ${hms(pressedAt)} the client gives. Started at ${hms(pressedAt)}, the same trade would have gone from ${w.entry.p} to ${w.exit.p} and ${w.outcome === m.outcome ? `still ${w.outcome}` : w.outcome}.`);
    } else add('start_delay', 'The start time', `The record starts the trade at ${hms(start)} GMT, the same second the client gives.`);
  }

  if (points.some(p => ['opened_late', 'wrong_direction', 'platform_problem'].includes(p.topic))) {
    add('limits', 'What published prices cannot show',
      `Published prices show what the market did. They do not show when a button was pressed, which button it was, or whether an app froze. The order log for contract ${trade.contract_id} would.`);
  }
  if (points.some(p => p.topic === 'fairness')) add('scope', 'What is not checked', 'Second Look checks published prices and published rules. It does not judge whether the price feed is fair.');

  const costs = m.outcome === 'won' && (rec.status !== 'won' || underpaid);
  const scene = costs && !wrongEntry && !wrongExit && rec.status !== 'won' ? 'wrong_status'
    : costs && rec.status === 'won' ? 'underpaid'
    : costs && wrongExit ? (offEnd > 0 ? 'late_exit' : 'early_exit')
    : costs ? 'late_entry'
    : replay.what_if ? 'delay'
    : replay.client_window ? (replay.client_window.apart ? 'wrong_hour' : 'wrong_index')
    : tie ? 'tie'
    : replay.quoted ? 'after_end'
    : ledThenLost ? 'led_then_lost' : 'plain';

  const sameTick = g.entry.t === m.entry.t;
  const staff_note = {
    title: 'Two wordings for the entry price',
    text: `Deriv's trading terms and its glossary describe the entry price slightly differently. The trading terms are the binding text, so Second Look follows them. ${sameTick
      ? 'For this trade both wordings point to the same price.'
      : `For this trade the glossary would point to ${g.entry.p} at ${hms(g.entry.t)} and the terms to ${m.entry.p} at ${hms(m.entry.t)}. ${both.agree ? 'The result is the same either way.' : `Read by the glossary alone the trade would have ${g.outcome}. If the client brings it up, the terms are the text to point to, and it may be worth aligning the two pages.`}`}`,
    changes_result: !both.agree, quotes: QUOTES,
  };
  return { replay, evidence, facts, blocked: null, scene, staff_note };
}
