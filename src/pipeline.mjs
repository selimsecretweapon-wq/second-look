// complaint -> points and clues (AI) -> which trade (AI, checked by code) -> replay and evidence (code)
//           -> matches (AI) -> verdict (code) -> headline and answer (AI, numbers filled in by code)
import { MODEL, source } from './ai.mjs';
import { readComplaint } from './read.mjs';
import { findTrade, writeQuestion } from './find.mjs';
import { gather } from './evidence.mjs';
import { decide } from './verdict.mjs';
import { matchEvidence, writeAnswer } from './explain.mjs';
import { dayText, tooOld, HISTORY_DAYS } from './time.mjs';

const seconds = iso => Math.floor(Date.parse(iso) / 1000);

// client: the account with its trades. contract_id: set when the client has answered "which trade?".
export async function look({ id, set = 'open', client: account, received_at, complaint: text, contract_id = null }, onStep = () => {}) {
  const received = seconds(received_at);
  onStep('reading the complaint');
  const { complaint, points, clues } = await readComplaint(text, { received, time_zone: account.time_zone, country: account.country });

  let picked;
  if (contract_id) picked = { trades: [contract_id], why: 'The client picked this trade when asked.' };
  else {
    onStep('finding the trade');
    picked = await findTrade({ complaint, points, clues, account, received });
  }
  const byId = new Map(account.trades.map(t => [t.contract_id, t]));
  const { trades: _, invented: __, ...client } = account;
  const base = {
    id, set, received_at, client, status: 'answered', complaint, points,
    found: { contract_id: picked.trades.length === 1 ? picked.trades[0] : null, candidates: picked.trades, searched: account.trades.length, why: picked.why },
    question: null, trade: null, scene: null, headline: null, replay: null, evidence: [], matches: [], verdict: null, answer: null, staff_note: null,
    ai: { model: MODEL, source: source() },
  };

  let trade = picked.trades.length === 1 ? byId.get(picked.trades[0]) : null;
  let found;
  const saidDay = clues.date_to && seconds(`${clues.date_to}T23:59:59Z`);
  if (!trade && saidDay && tooOld(saidDay, received)) {
    // The day they name is out of reach, whichever trade it was. Asking would only waste their time.
    const why = `The client describes a trade from ${dayText(saidDay)}. Published price history goes back ${HISTORY_DAYS} days, so it can no longer be replayed.`;
    found = { replay: null, facts: { trade_date: dayText(saidDay), history_limit_in_days: String(HISTORY_DAYS) }, blocked: why, scene: 'plain', staff_note: null,
      evidence: [{ id: 'E1', kind: 'limits', title: 'The replay could not be done', finding: why }] };
  } else if (!trade) {
    onStep('asking which trade');
    const options = picked.trades.map(x => byId.get(x));
    const q = await writeQuestion({ complaint, options, account, why: picked.why });
    return { ...base, status: 'question', question: { ...q, options: options.map(t => ({ contract_id: t.contract_id, trade: t })) } };
  }

  onStep('replaying the trade on published prices');
  found ??= await gather({ points, trade, account, received });
  onStep('matching evidence to each point');
  const matches = await matchEvidence(points, found.evidence);
  const verdict = decide({ points, trade, found, matches });
  onStep('writing the answer');
  const { answer, headline } = await writeAnswer({ complaint, points, evidence: found.evidence, matches, verdict, facts: found.facts });
  return { ...base, trade, scene: found.scene, headline, replay: found.replay, evidence: found.evidence, matches, verdict, answer, staff_note: found.staff_note };
}
