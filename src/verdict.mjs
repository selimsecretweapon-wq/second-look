// Code decides. The AI's matching can only make a verdict more careful, never less.
const LABEL = { client_right: 'Client right', trade_correct: 'Trade correct', cant_be_proven: "Can't be proven" };
const UNSEEN = ['opened_late', 'wrong_direction', 'platform_problem'];
const CHECKABLE = ['result_wrong', 'price_was', 'payout_wrong'];

export function decide({ points, trade, found, matches = [] }) {
  const { replay, facts, blocked, readingsAgree } = found;
  const rec = trade.recorded;
  const say = (code, reason, amount_due = null) => ({ code, label: LABEL[code], reason, amount_due });

  if (blocked) return say('cant_be_proven', blocked);
  if (!readingsAgree) return say('cant_be_proven', "Deriv's terms and its glossary describe the entry price differently, and on this trade the difference changes the winner.");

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

  const unseen = points.filter(p => UNSEEN.includes(p.topic));
  if (unseen.length) {
    // A delay that changes nothing does not need proving.
    const harmless = unseen.every(p => p.topic === 'opened_late') && facts.delay_seconds !== undefined
      && (!replay.what_if || replay.what_if.outcome === replay.outcome);
    if (!harmless) {
      return say('cant_be_proven', replay.what_if
        ? `The result is right for the recorded start. An earlier start would have changed it, but published prices cannot show when the client pressed.`
        : 'The result is right for the trade as recorded, but what the client describes does not show up in published prices.');
    }
  }
  const stuck = points.filter(p => CHECKABLE.includes(p.topic) && matches.find(m => m.point === p.id)?.stance === 'not_covered');
  if (stuck.length) return say('cant_be_proven', 'The result matches the published prices, but part of what the client says has no evidence either way.');

  return say('trade_correct', replay.client_window
    ? `The result matches the published prices and rules. The prices the client quotes are real, but from ${replay.client_window.apart} ${replay.client_window.start < trade.start_time ? 'earlier' : 'later'}.`
    : 'The result matches the published prices and rules.');
}
