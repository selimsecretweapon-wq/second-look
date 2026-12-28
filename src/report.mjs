// Prints each case and scores it. This is the only file that opens the answer key.
import { readFileSync } from 'node:fs';
import { hms } from './evidence.mjs';

const STANCE = { supported: 'the prices back this', contradicted: 'the prices say otherwise', explained: 'here is why it looked that way', not_covered: "prices can't show this", out_of_scope: 'outside what we check' };
const iso = t => new Date(t * 1000).toISOString().replace('.000', '');
const wrap = (s, pad) => s.replace(/(.{1,96})(\s+|$)/g, (_, l) => `${pad}${l}\n`).trimEnd();

export function report(root) {
  const key = JSON.parse(readFileSync(root + 'answer-key/key.json', 'utf8'));
  let all = true;
  for (const id of Object.keys(key).filter(k => k.startsWith('case-'))) {
    const r = JSON.parse(readFileSync(`${root}out/${id}.json`, 'utf8')), k = key[id], t = r.trade, p = r.replay;
    console.log(`\n${'='.repeat(100)}\n${id}  (${r.complaint.lang_name})\n`);
    console.log(wrap(r.complaint.text, '  '));
    if (r.complaint.lang !== 'en') console.log(`\n  In English:\n${wrap(r.complaint.english, '  ')}`);
    console.log('\nCLAIM');
    for (const x of r.points) console.log(`  ${x.id}  ${x.meaning_en}  [${x.topic}]`);
    console.log(`\nTRADE  ${t.contract_id}, ${t.symbol_name}, ${t.contract_type === 'CALL' ? 'Rise' : 'Fall'}, ${t.duration_seconds} s, stake ${t.stake} ${t.currency} (invented)`);
    console.log(`  record   entry ${t.recorded.entry_price} at ${hms(t.recorded.entry_time)}   exit ${t.recorded.exit_price} at ${hms(t.recorded.exit_time)}   ${t.recorded.status}, paid ${t.recorded.paid}`);
    console.log(`  replay   entry ${p.entry.p} at ${hms(p.entry.t)}   exit ${p.exit.p} at ${hms(p.exit.t)}   ${p.outcome}   (${p.source} Deriv prices, GMT)`);
    console.log('\nEVIDENCE');
    for (const e of r.evidence) console.log(wrap(`${e.id}  ${e.finding}`, '  '));
    console.log('\nMATCHED');
    for (const m of r.matches) console.log(wrap(`${m.point} + ${m.evidence.join(', ') || 'nothing'}: ${STANCE[m.stance]}. ${m.why}`, '  '));
    console.log(`\nVERDICT  ${r.verdict.label}. ${r.verdict.reason}${r.verdict.amount_due ? ` Due: ${r.verdict.amount_due}.` : ''}`);
    console.log(`\nANSWER\n${wrap(r.answer.client, '  ')}`);
    if (r.complaint.lang !== 'en') console.log(`\n${wrap(r.answer.en, '  ')}`);

    const checks = {
      verdict: [r.verdict.code, k.verdict],
      language: [r.complaint.lang, k.language],
      entry: [`${p.entry.p} ${iso(p.entry.t)}`, `${k.replay.entry_price} ${k.replay.entry_time}`],
      exit: [`${p.exit.p} ${iso(p.exit.t)}`, `${k.replay.exit_price} ${k.replay.exit_time}`],
      result: [p.outcome, k.replay.outcome],
    };
    const f = k.must_find;
    if (f.client_clock) checks['client clock'] = [p.client_window?.offset_label, f.client_clock];
    if (f.amount_due) checks['amount due'] = [r.verdict.amount_due?.split(' ')[0], f.amount_due];
    if (f.delay_seconds) checks.delay = [String(p.what_if?.delay_seconds), f.delay_seconds];
    if (f.what_if_outcome) checks['if opened on time'] = [p.what_if?.outcome, f.what_if_outcome];
    const wrong = Object.entries(checks).filter(([, [a, b]]) => a !== b);
    all &&= !wrong.length;
    console.log(`\nANSWER KEY  ${wrong.length ? 'DOES NOT MATCH' : 'matches'} (${Object.keys(checks).join(', ')})`);
    for (const [n, [a, b]] of wrong) console.log(`  ${n}: got ${a}, key says ${b}`);
  }
  console.log(`\n${'='.repeat(100)}\n${all ? 'All cases match the answer key.' : 'At least one case does not match the answer key.'}`);
  return all;
}
