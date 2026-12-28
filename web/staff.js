// Staff view: what a support agent needs to decide, in the order they need it.
import { createReplay } from './replay.js';
import { $, el, icon, getJson, startSwitcher, verdictPill, isEnglish, theirs, when, clock, side, duration, outcomeWords, tradeLine, caseNo, pictureUrl, STANCES, VERDICTS, MARKS } from './common.js';

let replay = null;

const section = (title, ...content) => el('section', { class: 'sheet' }, el('h2', {}, title), content);
const table = (head, rows, className) => el('table', { class: className },
  head ? el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))) : null,
  el('tbody', {}, rows));
const scroller = (label, node) => el('div', { class: 'scroll', tabindex: 0, role: 'group', 'aria-label': label }, node);
const at = (p) => (p ? `${p.p} at ${clock(p.t)}` : 'none');

const keptFirst = (list) => [...list].sort((a, b) => Boolean(b.kept) - Boolean(a.kept));
const verdictOn = (kept) => el('strong', {}, kept ? 'Kept' : 'Dropped');

/* The reading and the choosing, which are the AI's part. */
function whatTheAiDid(result, account) {
  const f = result.found || {};
  const picture = result.complaint.picture;
  const trades = new Map((account?.trades || []).map((t) => [t.contract_id, t]));
  const points = (result.points || []).map((p) => el('li', {}, p.meaning_en, p.matters === false ? el('span', { class: 'quiet' }, ' (side remark)') : null));
  const considered = keptFirst(f.considered || []).map((c) => {
    const trade = trades.get(c.contract_id);
    return el('li', {}, `${c.contract_id}${trade ? `: ${tradeLine(trade, result.received_at)}` : ''}. `, verdictOn(c.kept), `. ${c.why || ''}`);
  });
  const tested = keptFirst(result.explanations || []).map((x) =>
    el('li', {}, `${String(x.idea).replace(/\.$/, '')}. `, verdictOn(x.kept), `. ${x.why || ''}`));
  return section('What the AI did',
    el('h3', {}, 'What it understood'),
    points.length ? el('ul', { class: 'plainlist' }, points) : null,
    picture?.shows ? el('p', {}, picture.shows) : null,
    picture?.unreadable?.length ? el('p', {}, `Could not read: ${picture.unreadable.join(', ')}.`) : null,
    el('h3', {}, 'Trades it considered'),
    considered.length ? el('ul', { class: 'plainlist' }, considered) : el('p', {}, f.why),
    tested.length ? [el('h3', {}, 'Explanations it tested'), el('ul', { class: 'plainlist' }, tested)] : null,
    el('p', { class: 'quiet by-code' }, 'Prices, times, payouts and the verdict come from code.'));
}

function found(result, account) {
  const f = result.found || {};
  const tz = result.client.time_zone;
  const candidates = new Set(f.candidates || []);
  const rows = (account?.trades || []).map((t) => {
    const mark = t.contract_id === f.contract_id ? 'Found' : candidates.has(t.contract_id) ? 'Candidate' : '';
    return el('tr', { class: mark ? `mark ${mark.toLowerCase()}` : null },
      el('td', {}, t.contract_id), el('td', {}, when(t.start_time, 'UTC', result.received_at)), el('td', {}, when(t.start_time, tz, result.received_at)),
      el('td', {}, `${side(t)} on ${t.symbol_name}, ${duration(t.duration_seconds)}`), el('td', {}, `${t.stake} ${t.currency}`), el('td', {}, outcomeWords(t)), el('td', {}, mark));
  });
  return section('How the trade was found',
    el('p', { class: 'quiet' }, `${f.searched} trades searched for ${result.client.name}, ${result.client.country} (${tz}).`
      + (f.contract_id ? ` Found ${f.contract_id}.` : candidates.size ? ` Candidates: ${[...candidates].join(', ')}.` : '')),
    rows.length
      ? el('details', {}, el('summary', {}, 'The whole account'),
        scroller('The whole account', table(['Contract', 'Start, GMT', "Start, client's time", 'Trade', 'Stake', 'Record says', 'Match'], rows, 'wide')))
      : null);
}

function recordAgainstReplay(result) {
  const { replay: r, trade } = result;
  if (!r?.entry || !trade) return null;
  const record = r.record || { entry: { t: trade.recorded.entry_time, p: trade.recorded.entry_price }, exit: { t: trade.recorded.exit_time, p: trade.recorded.exit_price }, status: trade.recorded.status, paid: trade.recorded.paid };
  const owed = r.outcome === 'won' ? trade.payout : '0.00';
  const rows = [
    ['Entry', at(record.entry), at(r.entry)],
    ['Exit', at(record.exit), at(r.exit)],
    ['Result', record.status, r.outcome],
    ['Paid', `${record.paid} ${trade.currency}`, `${owed} ${trade.currency}`],
  ].map(([name, a, b]) => el('tr', { class: a === b ? null : 'differs' },
    el('th', { scope: 'row' }, name), el('td', {}, a), el('td', {}, b), el('td', {}, a === b ? 'Same' : 'Different')));
  return section('Record against replay',
    el('p', { class: 'quiet' }, `${trade.contract_id}: ${tradeLine(trade, result.received_at)}. Times below are GMT.`),
    table(['', 'Record', 'Replay', 'Match'], rows, 'compare'));
}

function said(result) {
  const c = result.complaint;
  const url = pictureUrl(c.picture);
  const picture = url
    ? el('p', {}, el('a', { class: 'thumb', href: url, target: '_blank', rel: 'noopener' }, el('img', { src: url, alt: c.picture.shows || 'The picture the client sent' })))
    : null;
  if (!result.points?.length || !result.matches?.length) return picture ? section('What the client said', c.text ? el('p', theirs(c), c.text) : null, picture) : null;
  const evidence = new Map((result.evidence || []).map((e) => [e.id, e]));
  const shown = new Set(); // a finding is written out once, then named
  const rows = result.points.map((point) => {
    const match = result.matches.find((m) => m.point === point.id);
    const key = match?.stance in STANCES ? match.stance : 'not_covered';
    const list = (match?.evidence || []).map((id) => evidence.get(id)).filter(Boolean);
    const fresh = list.filter((e) => !shown.has(e.id));
    const seen = list.filter((e) => shown.has(e.id));
    fresh.forEach((e) => shown.add(e.id));
    return el('tr', {},
      el('td', {}, el('p', { class: 'quote', ...theirs(c) }, point.quote), !isEnglish(c.lang) ? el('p', { class: 'quiet' }, point.meaning_en) : null),
      el('td', {}, el('p', { class: `stance ${key}` }, icon(STANCES[key].path), STANCES[key].label), el('p', {}, match?.why)),
      el('td', {},
        fresh.length ? el('details', {}, el('summary', {}, fresh.map((e) => e.title).join(', ')),
          fresh.map((e) => el('p', { class: 'finding' }, el('strong', {}, `${e.title}. `), e.finding))) : null,
        seen.length ? el('p', { class: 'finding quiet' }, `See above: ${seen.map((e) => e.title).join(', ')}`) : null));
  });
  return section('What the client said', picture, table(['Their words', 'Stance and why', 'Evidence'], rows, 'stack said'));
}

function ruleNote(result) {
  const note = result.staff_note;
  if (!note) return null;
  return section('Note on the entry price rule',
    el('p', {}, note.text),
    (note.quotes || []).map((q) => el('figure', {},
      el('blockquote', {}, q.quote),
      el('figcaption', {}, /^https:\/\//.test(q.url)
        ? el('a', { href: q.url, target: '_blank', rel: 'noopener noreferrer' }, q.source) : q.source))),
    el('p', {}, note.changes_result ? 'It changes the result of this trade.' : 'It does not change the result of this trade.'));
}

function everyPrice(result) {
  const r = result.replay;
  if (!r?.ticks?.length) return null;
  const notes = new Map();
  const add = (t, word) => notes.set(t, [...(notes.get(t) || []), word]);
  if (r.entry) add(r.entry.t, 'Entry');
  if (r.exit) add(r.exit.t, 'Exit');
  if (r.record?.entry && r.record.entry.t !== r.entry?.t) add(r.record.entry.t, "Record's entry");
  if (r.record?.exit && r.record.exit.t !== r.exit?.t) add(r.record.exit.t, "Record's exit");
  const rows = r.ticks.map((k) => el('tr', { class: notes.has(k.t) ? 'mark' : null },
    el('td', {}, clock(k.t)), el('td', {}, k.p),
    el('td', {}, [...(notes.get(k.t) || []), k.t > r.end_time ? 'After the end' : null].filter(Boolean).join(', '))));
  return el('details', { class: 'sheet' }, el('summary', {}, 'Every price'),
    el('p', { class: 'quiet' }, r.source === 'saved' ? 'Saved copy of the published prices.' : 'Published prices.'),
    scroller('Every price', table(['Time, GMT', 'Price', 'Note'], rows)));
}

function rawFacts(result) {
  const facts = [['Model', result.ai?.model], ['AI answers', { saved: 'Saved answers', claude: 'Claude Code, live', api: 'API, live' }[result.ai?.source] || result.ai?.source],
    ['Contract', result.found?.contract_id || 'not settled'], ['Case', result.id], ['Received', result.received_at]];
  return el('details', { class: 'sheet' }, el('summary', {}, 'Raw facts'),
    el('dl', {}, facts.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])));
}

async function show(result, notice) {
  const account = await getJson(`/api/account?id=${encodeURIComponent(result.client.id)}`).catch(() => null);
  replay?.destroy();
  replay = null;
  const c = result.complaint;
  const question = result.status === 'question';
  const top = el('section', { class: 'sheet summary' },
    notice,
    question
      ? [el('h2', {}, 'No verdict yet: we asked which trade'),
        el('p', { lang: 'en' }, result.question.en),
        !isEnglish(c.lang) ? el('p', theirs(c), result.question.client) : null,
        result.question.options.length
          ? el('ul', {}, result.question.options.map(({ contract_id, trade }) => el('li', {}, `${contract_id}: ${tradeLine(trade, result.received_at)}. ${outcomeWords(trade)}`)))
          : null]
      : [el('h2', {}, result.verdict.amount_due ? `${result.verdict.amount_due} due to the client` : 'Nothing due to the client'), verdictPill(result.verdict),
        el('p', {}, result.verdict.reason)]);

  const host = el('div', { class: 'stagebox' });
  const hasReplay = !question && result.replay?.ticks?.length;
  const compared = question ? null : recordAgainstReplay(result);
  $('view').replaceChildren(...[
    top,
    compared,
    whatTheAiDid(result, account),
    hasReplay ? section('Replay', host) : null,
    said(result),
    found(result, account),
    question ? null : ruleNote(result),
    everyPrice(result),
    rawFacts(result),
  ].filter(Boolean));
  if (hasReplay) replay = createReplay(host, result, { autoplay: false });
  $('view').dataset.case = result.id;
  markRow(result.id);
}

/* ---- all cases ---- */
const languages = new Intl.DisplayNames(['en'], { type: 'language' });
const languageName = (code) => { try { return languages.of(code); } catch { return code; } };
const KINDS = { honest_mistake: 'Honest mistake', real_error: 'Real error', false_claim: 'False claim', unprovable: 'Unprovable', vague: 'Vague' };

function outcome(o) {
  if (!o) return 'No result';
  if (o.action === 'ask') return 'Asks which trade';
  return [VERDICTS[o.verdict]?.label || 'No verdict', o.contract_id, o.amount_due].filter(Boolean).join(', ');
}
function graded(o) {
  const mark = o?.right ? 'right' : 'wrong';
  return [el('p', { class: `grade ${mark}` }, icon(MARKS[mark].path), MARKS[mark].label), el('p', {}, outcome(o))];
}

function markRow(id) {
  for (const row of document.querySelectorAll('#all tr[data-case]')) row.classList.toggle('mark', row.dataset.case === id);
}

function totalsTable({ totals, first_runs: first = {} }) {
  const row = (name, t) => (t ? el('tr', {}, el('th', { scope: 'row' }, name), el('td', {}, String(t.cases)), el('td', {}, String(t.ai)), el('td', {}, String(t.keywords))) : null);
  const firstRun = (name, set) => {
    const a = first[set], b = totals[set];
    return a && (!b || ['cases', 'ai', 'keywords'].some((key) => a[key] !== b[key])) ? row(`${name}, first run`, a) : null;
  };
  return table(['', 'Cases', 'AI', 'Keyword rules'], [
    row('First hidden exam', totals.exam), firstRun('First hidden exam', 'exam'),
    row('Second hidden exam, words only', totals.exam2?.words), row('Second hidden exam, with pictures', totals.exam2?.pictures),
    row('Second hidden exam, all', totals.exam2), firstRun('Second hidden exam', 'exam2'),
    row('Cases used while building', totals.open),
  ], 'totals');
}

/* One line for every miss, in either column. */
function misses(score) {
  const rows = score.cases.flatMap((k) => [['ai', 'AI'], ['keywords', 'Keyword rules']]
    .filter(([key]) => !k[key]?.right)
    .map(([key, name]) => el('li', {}, el('a', { href: `staff.html?case=${k.id}` }, caseNo(k.id)), `, ${name}: `,
      k.miss?.[key] || `expected ${outcome(k.expected)}; got ${outcome(k[key])}`)));
  return [el('h3', {}, 'Every miss'), rows.length ? el('ul', { class: 'plainlist' }, rows) : el('p', {}, 'None.')];
}

async function scores() {
  const box = $('all');
  const title = el('h2', { id: 'all-h' }, 'All cases');
  let score;
  try { score = await getJson('/api/score'); }
  catch (error) {
    box.replaceChildren(title, el('p', {}, error.status === 404 ? 'No scores yet. They appear here once all cases have been run.' : error.message));
    return;
  }
  const detail = (set, heading) => {
    const rows = score.cases.filter((k) => k.set === set).map((k) => {
      const cell = (label, ...content) => el('td', { 'data-label': label }, content);
      return el('tr', { 'data-case': k.id },
        cell('Case', el('a', { href: `staff.html?case=${k.id}` }, caseNo(k.id))),
        cell('Language', languageName(k.language)), cell('Kind', KINDS[k.kind] || k.kind),
        cell('Expected', outcome(k.expected)), cell('AI', graded(k.ai)), cell('Keyword rules', graded(k.keywords)));
    });
    return rows.length
      ? el('details', { class: 'set' }, el('summary', {}, `${heading}, every case`), table(['Case', 'Language', 'Kind', 'Expected', 'AI', 'Keyword rules'], rows, 'stack scores'))
      : null;
  };
  box.replaceChildren(...[title,
    totalsTable(score),
    score.totals.exam || score.totals.exam2
      ? el('p', {}, 'Each hidden exam was written by a separate AI and first run after the code was frozen.')
      : el('p', {}, 'No hidden exam has been run yet.'),
    score.cases.some((k) => k.picture) || score.totals.exam2?.pictures ? el('p', {}, 'The keyword rules cannot read pictures.') : null,
    el('p', {}, 'Code does the price and time maths and gives the verdict in both columns.'),
    misses(score),
    detail('exam', 'First hidden exam'), detail('exam2', 'Second hidden exam'), detail('open', 'Cases used while building')].flat().filter(Boolean));
  if (location.hash === '#all') box.scrollIntoView();
  markRow($('view').dataset.case);
}

startSwitcher({
  page: 'staff.html',
  onCase(sample) {
    // The client view hands over the reply to a chosen trade or to typed words.
    let result = sample, notice = null;
    if (new URLSearchParams(location.search).has('turn')) {
      try {
        const kept = JSON.parse(sessionStorage.getItem('second-look-turn'));
        if (kept?.caseId === sample.id) {
          result = { client: sample.client, received_at: sample.received_at, ...kept.result };
          notice = el('p', { class: 'quiet' }, 'This is the reply from your conversation, not the saved sample. ', el('a', { href: `staff.html?case=${sample.id}` }, 'Show the sample'));
        }
      } catch { /* show the sample */ }
    }
    show(result, notice);
  },
});
scores();
