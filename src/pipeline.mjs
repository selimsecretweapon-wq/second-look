// complaint -> points (AI) -> replay and evidence (code) -> matches (AI) -> verdict (code) -> answer (AI)
import { MODEL } from './ai.mjs';
import { readComplaint } from './read.mjs';
import { gather } from './evidence.mjs';
import { decide } from './verdict.mjs';
import { matchEvidence, writeAnswer } from './explain.mjs';

export async function look({ id, complaint: text, trade }, onStep = () => {}) {
  const began = Date.now();
  onStep('reading the complaint');
  const { complaint, points } = await readComplaint(text);
  onStep('replaying the trade on published prices');
  const found = await gather(points, trade);
  onStep('matching evidence to each point');
  const matches = await matchEvidence(points, found.evidence);
  const verdict = decide({ points, trade, found, matches });
  onStep('writing the answer');
  const answer = await writeAnswer({ complaint, points, evidence: found.evidence, matches, verdict, facts: found.facts });
  return {
    id, generated_at: new Date().toISOString(), complaint, points, trade,
    replay: found.replay, evidence: found.evidence, matches, verdict, answer,
    ai: { model: MODEL, seconds: +((Date.now() - began) / 1000).toFixed(1) },
  };
}
