// Scores the results. The only file that opens the answer keys.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { hms, dayText } from './time.mjs';

const read = f => JSON.parse(readFileSync(f, 'utf8'));
const STANCE = { supported: 'the prices back this', contradicted: 'the prices say otherwise', explained: 'here is why it looked that way', not_covered: "prices can't show this", out_of_scope: 'outside what we check' };

const verdictOf = r => (r.failed ? { action: 'failed', contract_id: null, candidates: [], verdict: null, amount_due: null } : {
  action: r.status === 'question' ? 'ask' : 'answer', contract_id: r.found.contract_id, candidates: r.found.candidates,
  verdict: r.verdict?.code ?? null, amount_due: r.verdict?.amount_due?.split(' ')[0] ?? null,
});

function isRight(got, key) {
  if (got.action !== key.action) return false;
  if (key.action === 'ask') return (key.candidates ?? []).every(c => got.candidates.includes(c));
  return got.contract_id === (key.contract_id ?? null) && got.verdict === key.verdict
    && (key.verdict !== 'client_right' || Number(got.amount_due) === Number(key.amount_due));
}

export function score(root) {
  const cases = [], totals = {}, extra = f => (existsSync(`${root}answer-key/${f}`) ? read(`${root}answer-key/${f}`) : {});
  const misses = extra('misses.json'), first_runs = extra('first-runs.json');
  for (const [set, file] of [['open', 'key.json'], ['exam', 'exam-key.json'], ['exam2', 'exam2-key.json']]) {
    if (!existsSync(`${root}answer-key/${file}`)) continue;
    const key = read(`${root}answer-key/${file}`), t = (totals[set] = { cases: 0, ai: 0, keywords: 0 });
    for (const [id, k] of Object.entries(key)) {
      if (!/^(case|exam|exam2)-\d\d$/.test(id) || !existsSync(`${root}out/${id}.json`)) continue;
      const r = read(`${root}out/${id}.json`), ai = verdictOf(r), keywords = read(`${root}out/${id}.keywords.json`);
      ai.right = isRight(ai, k); keywords.right = isRight(keywords, k);
      const picture = Boolean(k.picture);
      const groups = [t, ...(set === 'exam2' ? [t[picture ? 'pictures' : 'words'] ??= { cases: 0, ai: 0, keywords: 0 }] : [])];
      for (const g of groups) { g.cases++; g.ai += ai.right; g.keywords += keywords.right; }
      cases.push({ id, set, picture, miss: { ai: (!ai.right && misses[id]?.ai) || null, keywords: (!keywords.right && misses[id]?.keywords) || null }, kind: k.kind, language: k.language, expected: { action: k.action, contract_id: k.contract_id ?? null, candidates: k.candidates ?? [], verdict: k.verdict ?? null, amount_due: k.amount_due ?? null }, ai, keywords });
    }
  }
  const scores = { totals, first_runs, cases };
  writeFileSync(`${root}out/score.json`, JSON.stringify(scores, null, 1) + '\n');
  return scores;
}

const short = x => (x.action === 'ask' ? 'asks which trade' : x.action === 'failed' ? 'failed' : `${(x.verdict ?? '').replaceAll('_', ' ')}`);

export function printTable({ totals, first_runs, cases }) {
  const row = (...c) => console.log(c.map((x, i) => String(x).padEnd([10, 5, 16, 18, 26, 26][i])).join(''));
  console.log(); row('case', 'lang', 'kind', 'right answer', 'AI', 'keyword rules');
  const mark = (x, e) => `${x.right ? 'right' : 'WRONG'}  ${x.right ? '' : x.verdict === e.verdict && x.action === e.action ? 'wrong trade' : short(x)}`;
  for (const c of cases) row(c.id, c.language, c.kind.replace('_', ' '), short(c.expected), mark(c.ai, c.expected), mark(c.keywords, c.expected));
  const line = (name, t) => t && console.log(`${name.padEnd(50)}AI ${`${t.ai} of ${t.cases}`.padEnd(12)}keyword rules ${t.keywords} of ${t.cases}`);
  console.log();
  line('Open cases, used while building', totals.open);
  line('First hidden exam, run now', totals.exam);
  line('First hidden exam, the one time it was opened', first_runs.exam);
  line('Second hidden exam, run now', totals.exam2);
  line('  the cases in words only', totals.exam2?.words);
  line('  the cases with a picture', totals.exam2?.pictures);
  line('Second hidden exam, the one time it was opened', first_runs.exam2);
  const missed = cases.flatMap(c => ['ai', 'keywords'].filter(k => !c[k].right).map(k => `  ${c.id.padEnd(10)}${(k === 'ai' ? 'AI' : 'keyword rules').padEnd(15)}${c.miss[k] ?? 'not explained yet'}`));
  if (missed.length) console.log(`\nEvery miss\n${missed.join('\n')}`);
  if (totals.exam2?.pictures) console.log('\nThe keyword rules cannot read pictures. They get the words only.');
  console.log('\nSee one case in full: npm run demo -- case-01      Open the pages: npm start');
}

const wrap = (s, pad = '  ') => s.replace(/(.{1,96})(\s+|$)/g, (_, l) => `${pad}${l}\n`).trimEnd();
export function printCase(root, id, { cases }) {
  const r = read(`${root}out/${id}.json`), c = cases.find(x => x.id === id);
  if (r.failed) return console.log(`${id} failed: ${r.failed}`);
  console.log(`\n${id}  ${r.client.name}, ${r.client.country} (${r.complaint.lang_name})\n${wrap(r.complaint.text)}`);
  if (r.complaint.lang !== 'en') console.log(`\n${wrap(r.complaint.english)}`);
  console.log('\nCLAIM'); for (const p of r.points) console.log(wrap(`${p.id}  ${p.meaning_en}  [${p.topic}${p.matters ? '' : ', side remark'}]`));
  if (r.complaint.picture) console.log(`\nPICTURE\n${wrap(r.complaint.picture.shows)}\n${wrap(`Could not be read: ${r.complaint.picture.unreadable.join(', ') || 'nothing'}`)}`);
  console.log(`\nFOUND  ${r.found.candidates.join(', ') || 'no trade'} out of ${r.found.searched}. ${r.found.why}`);
  if (r.status === 'question') console.log(`\nQUESTION\n${wrap(r.question.client)}\n${wrap(r.question.en)}`);
  else {
    const t = r.trade, p = r.replay;
    if (t) console.log(`\nTRADE  ${t.symbol_name}, ${t.contract_type === 'CALL' ? 'Rise' : 'Fall'}, ${t.duration_seconds} s, stake ${t.stake}, ${dayText(t.start_time)} ${hms(t.start_time)} GMT\n  record   ${t.recorded.entry_price} to ${t.recorded.exit_price}, ${t.recorded.status}, paid ${t.recorded.paid}`);
    if (p?.entry) console.log(`  replay   ${p.entry.p} to ${p.exit.p}, ${p.outcome}   (scene: ${r.scene})`);
    console.log('\nEVIDENCE'); for (const e of r.evidence) console.log(wrap(`${e.id}  ${e.finding}`));
    console.log('\nMATCHED'); for (const m of r.matches) console.log(wrap(`${m.point} + ${m.evidence.join(', ') || 'nothing'}: ${STANCE[m.stance]}. ${m.why}`));
    if (r.explanations?.length) { console.log('\nEXPLANATIONS TESTED'); for (const x of r.explanations) console.log(wrap(`${x.kept ? 'kept   ' : 'dropped'}  ${x.idea.replace(/\.$/, '')}: ${x.why}`)); }
    console.log(`\nVERDICT  ${r.verdict.label}. ${r.verdict.reason}${r.verdict.amount_due ? ` Due: ${r.verdict.amount_due}.` : ''}\n\nHEADLINE  ${r.headline.client}  /  ${r.headline.en}\n\nANSWER\n${wrap(r.answer.client)}`);
    if (r.complaint.lang !== 'en') console.log(wrap(r.answer.en));
  }
  if (c) console.log(`\nANSWER KEY  AI ${c.ai.right ? 'right' : 'WRONG'}, keyword rules ${c.keywords.right ? 'right' : 'WRONG'}`);
}
