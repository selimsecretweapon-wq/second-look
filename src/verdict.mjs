// Code decides. The AI says what the client meant; it cannot choose the verdict.
const LABEL = { client_right: 'Client right', trade_correct: 'Trade correct', cant_be_proven: "Can't be proven" };
const UNSEEN = ['opened_late', 'wrong_direction', 'platform_problem'];
const CHECKABLE = ['result_wrong', 'price_was', 'ended_wrong_time', 'payout_wrong'];

const TRADE_CORRECT = {
  wrong_hour: r => `The result matches the published prices and rules. The prices the client quotes are real, but from ${r.client_window.apart} ${r.client_window.when}.`,
  wrong_index: r => `The result matches the published prices and rules. The prices the client quotes are real, but they belong to ${r.client_window.symbol_name}.`,
  tie: () => 'The trade ended on exactly the price it started from. By the rules a tie does not win.',
  after_end: r => `The result matches the published prices and rules. The price the client saw came ${r.quoted.seconds_after_end} seconds after the trade had ended.`,
  led_then_lost: () => 'The trade was ahead for most of its time, but the last price at the end decides, and by then it was behind.',
  delay: () => 'The result matches the published prices and rules. Starting when the client says they pressed would have ended the same way.',
};

export function decide({ points, trade, found, matches = [] }) {
  const { replay, facts, blocked, scene } = found;
  const rec = trade.recorded;
  const say = (code, reason, amount_due = null) => ({ code, label: LABEL[code], reason, amount_due });

  if (blocked) return say('cant_be_proven', blocked);

  const cents = s => Math.round(Number(s) * 100);
  const owed = replay.outcome === 'won' ? cents(trade.payout) - cents(rec.paid) : 0;
  if (owed > 0) {
    const due = `${(owed / 100).toFixed(2)} ${trade.currency}`;
    facts.amount_due = due;
    return say('client_right', rec.status === 'won'
      ? `The trade won and should have paid ${facts.payout}. The record shows ${facts.paid}.`
      : `By the published prices and rules this trade won: ${replay.entry.p} at the start, ${replay.exit.p} at the end. The record says ${rec.status}.`, due);
  }
  if (rec.status !== replay.outcome) return say('cant_be_proven', `The record says ${rec.status} but the replay says ${replay.outcome}. A person should look at this one.`);

  const unseen = points.filter(p => UNSEEN.includes(p.topic) && p.matters !== false);
  if (unseen.length) {
    // A delay that changes nothing does not need proving.
    const harmless = unseen.every(p => p.topic === 'opened_late') && facts.delay_in_seconds !== undefined
      && (!replay.what_if || replay.what_if.outcome === replay.outcome);
    if (!harmless) {
      return say('cant_be_proven', replay.what_if && replay.what_if.outcome !== replay.outcome
        ? 'The result is right for the recorded start. An earlier start would have changed it, but published prices cannot show when the client pressed.'
        : 'The result is right for the trade as recorded, but what the client describes does not show up in published prices.');
    }
  }
  // The AI found no evidence at all for something code should be able to check: say so instead of closing the case.
  const stuck = points.some(p => CHECKABLE.includes(p.topic) && p.matters !== false
    && matches.some(m => m.point === p.id && m.stance === 'not_covered' && !m.evidence.length));
  if (stuck) return say('cant_be_proven', 'The result matches the published prices, but part of what the client says has no evidence either way.');

  return say('trade_correct', TRADE_CORRECT[scene]?.(replay) ?? 'The result matches the published prices and rules.');
}
