// Page logic. All text from results goes in as text nodes, never as HTML.
import { createReplay, el, gmt } from './replay.js';

const $ = (id) => document.getElementById(id);

const STANCES = {
  supported: ['The prices back this', 'M4 10l4 4 8-9'],
  contradicted: ['The prices say otherwise', 'M5 5l10 10M15 5L5 15'],
  explained: ['Here is why it looked that way', 'M10 9v6M10 5v.5'],
  not_covered: ["Prices can't show this", 'M7 7a3 3 0 1 1 4 3c-1 .5-1 1-1 2M10 15v.5'],
  out_of_scope: ['Outside what we check', 'M4 10h12'],
};
const VERDICTS = {
  client_right: ['Client right', 'M12 21l6 6 11-13'],
  trade_correct: ['Trade correct', 'M11 17h18M11 24h18'],
  cant_be_proven: ["Can't be proven", 'M15 15a5 5 0 1 1 7 5c-2 1-2 2-2 4M20 29v1'],
};

const cases = [];       // what is on screen, per tab
const originals = [];   // the sample results, to bring back after "Look again"
let current = 0;
let replay = null;

function icon(path, size, circle = false) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.append(node);
  };
  const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': circle ? 3 : 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  if (circle) add('circle', { cx: size / 2, cy: size / 2, r: size / 2 - 2, ...stroke });
  add('path', { d: path, ...stroke });
  return svg;
}

const dirOf = (text) => (/^[^A-Za-zЀ-ӿ]*[֐-ࣿ]/.test(text) ? 'rtl' : 'ltr');
const theirs = (complaint, text) => ({ lang: complaint.lang, dir: complaint.dir || dirOf(text) });
const isEnglish = (complaint) => String(complaint.lang).startsWith('en');

function duration(seconds) {
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? '' : 's'}`;
  return `${seconds} seconds`;
}
function tradeSentence(trade) {
  const side = trade.contract_type === 'PUT' ? 'Fall' : 'Rise';
  const day = new Date(trade.start_time * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `Invented trade ${trade.contract_id}: ${side} on ${trade.symbol_name} for ${duration(trade.duration_seconds)}, `
    + `${trade.currency} ${trade.stake} to win a payout of ${trade.currency} ${trade.payout}. `
    + `Opened ${day} at ${gmt(trade.start_time)} GMT. The record says ${trade.recorded.status}.`;
}

function selectPoint(id, scroll) {
  for (const q of document.querySelectorAll('.q')) q.setAttribute('aria-pressed', String(q.dataset.point === id));
  for (const row of document.querySelectorAll('.row')) {
    const on = row.dataset.point === id;
    row.classList.toggle('on', on);
    if (on && scroll) row.scrollIntoView({ block: 'nearest' });
  }
}

/* The complaint with each point's quote underlined. */
function quoted(result) {
  const { text } = result.complaint;
  const spans = (result.points || [])
    .map((p) => ({ id: p.id, at: p.quote ? text.indexOf(p.quote) : -1, length: p.quote?.length || 0 }))
    .filter((s) => s.at >= 0)
    .sort((a, b) => a.at - b.at);
  const parts = [];
  let used = 0;
  for (const s of spans) {
    if (s.at < used) continue;
    parts.push(text.slice(used, s.at));
    const q = el('span', { class: 'q', role: 'button', tabindex: 0, 'aria-pressed': 'false', 'data-point': s.id }, text.slice(s.at, s.at + s.length));
    q.addEventListener('click', () => selectPoint(s.id, true));
    q.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectPoint(s.id, true); }
    });
    parts.push(q);
    used = s.at + s.length;
  }
  parts.push(text.slice(used));
  return parts;
}

function renderComplaint(result) {
  const c = result.complaint;
  const nodes = [
    el('h2', { id: 'complaint-h' }, 'What the client wrote'),
    el('blockquote', { lang: c.lang, dir: c.dir }, quoted(result)),
  ];
  if (!isEnglish(c) && c.english) {
    const english = el('p', { class: 'english', lang: 'en', dir: 'ltr' }, c.english);
    const toggle = el('button', { class: 'linklike', type: 'button', 'aria-expanded': 'true' }, 'Hide English');
    toggle.addEventListener('click', () => {
      english.hidden = !english.hidden;
      toggle.textContent = english.hidden ? 'Show in English' : 'Hide English';
      toggle.setAttribute('aria-expanded', String(!english.hidden));
    });
    nodes.push(toggle, english);
  }
  nodes.push(el('p', { class: 'tradeline' }, tradeSentence(result.trade)));
  $('complaint').replaceChildren(...nodes);
}

function renderVerdict(result) {
  const v = result.verdict;
  const [fallback, path] = VERDICTS[v.code] || VERDICTS.cant_be_proven;
  const box = $('verdict');
  box.className = `verdict ${v.code}`;
  box.replaceChildren(icon(path, 40, true), el('div', {},
    el('h2', { id: 'verdict-h' }, v.label || fallback),
    el('p', {}, v.reason),
    v.amount_due ? el('p', { class: 'due' }, `Due to the client: ${result.trade.currency} ${String(v.amount_due).replace(/[^0-9.,]/g, '')}`) : null));
}

function renderAnswer(result) {
  const c = result.complaint;
  const nodes = [
    el('h2', { id: 'answer-h' }, 'Our answer to the client'),
    el('p', { class: 'said', ...theirs(c, result.answer.client) }, result.answer.client),
  ];
  if (!isEnglish(c) && result.answer.en) nodes.push(el('p', { class: 'said en', lang: 'en', dir: 'ltr' }, result.answer.en));
  $('answer').replaceChildren(...nodes);
}

function renderReplay(result) {
  replay?.destroy();
  replay = null;
  const host = $('replay');
  host.replaceChildren();
  if (result.replay?.ticks?.length && result.replay.entry && result.replay.exit) replay = createReplay(host, result);
  else host.append(el('p', { class: 'noreplay' }, `There is no replay for this one. ${result.verdict.reason}`));
}

function renderPoints(result) {
  const c = result.complaint;
  const evidence = new Map((result.evidence || []).map((e) => [e.id, e]));
  const shown = new Set(); // a finding is written out once, then referred to by name
  const findings = (list) => {
    const fresh = list.filter((e) => !shown.has(e.id));
    const seen = list.filter((e) => shown.has(e.id));
    fresh.forEach((e) => shown.add(e.id));
    const items = fresh.map((e) => el('li', {}, el('strong', {}, `${e.title}. `), e.finding));
    if (seen.length) items.push(el('li', {}, `See above: ${seen.map((e) => e.title).join(', ')}.`));
    return items;
  };
  const rows = (result.points || []).map((point) => {
    const match = (result.matches || []).find((m) => m.point === point.id);
    const stance = match?.stance in STANCES ? match.stance : 'not_covered';
    const found = (match?.evidence || []).map((id) => evidence.get(id)).filter(Boolean);
    const row = el('li', { class: 'row', 'data-point': point.id },
      el('div', {},
        el('blockquote', theirs(c, point.quote), point.quote),
        point.meaning_en && !isEnglish(c) ? el('p', { class: 'meaning' }, point.meaning_en) : null),
      el('div', {},
        el('p', { class: `stance ${stance}` }, icon(STANCES[stance][1], 20), STANCES[stance][0]),
        match?.why ? el('p', {}, match.why) : null,
        found.length ? el('ul', { class: 'found' }, findings(found)) : null));
    row.addEventListener('click', () => selectPoint(point.id, false));
    return row;
  });
  $('points').replaceChildren(
    el('h2', { id: 'points-h' }, 'What they said, and what the prices show'),
    el('ul', { class: 'rows' }, rows),
    el('details', { class: 'all' }, el('summary', {}, 'All evidence'),
      el('dl', {}, [...evidence.values()].flatMap((e) => [el('dt', {}, e.title), el('dd', {}, e.finding)]))));
}

function show(index) {
  current = index;
  const result = cases[index];
  [...$('tabs').children].forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(i === index));
    tab.tabIndex = i === index ? 0 : -1;
  });
  $('view').setAttribute('aria-labelledby', `tab-${result.id}`);
  $('view').hidden = false;
  renderComplaint(result);
  renderVerdict(result);
  renderAnswer(result);
  renderPoints(result);
  renderReplay(result);
  $('try-trade').textContent = tradeSentence(result.trade);
  $('try-reset').hidden = result === originals[index];
}

function firstWords(text) {
  const words = text.trim().split(/\s+/);
  let out = words.shift() || '';
  while (words.length && out.length + words[0].length < 30) out += ` ${words.shift()}`;
  return words.length ? `${out}…` : out;
}

function buildTabs() {
  const list = $('tabs');
  list.replaceChildren(...cases.map((r, i) => {
    const tab = el('button', { type: 'button', role: 'tab', id: `tab-${r.id}`, 'aria-controls': 'view' },
      el('span', { class: 'words', lang: r.complaint.lang, dir: r.complaint.dir }, firstWords(r.complaint.text)),
      el('span', { class: 'langname' }, r.complaint.lang_name));
    tab.addEventListener('click', () => choose(i));
    return tab;
  }));
  list.addEventListener('keydown', (e) => {
    const n = cases.length;
    const next = { ArrowRight: (current + 1) % n, ArrowLeft: (current + n - 1) % n, Home: 0, End: n - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    choose(next);
    list.children[next].focus();
  });
}

function choose(index) {
  if (index === current) return;
  $('try-text').value = '';
  if (!running) setTryStatus('');
  show(index);
  history.replaceState(null, '', `?case=${encodeURIComponent(cases[index].id)}`);
}

let running = false;
function setTryStatus(text, error = false) {
  $('try-status').textContent = text;
  $('try-status').classList.toggle('error', error);
}

$('try-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (running) return;
  const complaint = $('try-text').value.trim();
  if (!complaint) { setTryStatus('Write what went wrong first.', true); return; }
  const index = current;
  const button = e.target.querySelector('[type="submit"]');
  running = true;
  button.disabled = true;
  const began = Date.now();
  const progress = () => setTryStatus(
    `Reading your words and checking them against the prices. This takes about 15 to 30 seconds. ${Math.round((Date.now() - began) / 1000)} so far.`);
  progress();
  const timer = setInterval(progress, 1000);
  try {
    const response = await fetch('/api/look', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ case_id: cases[index].id, complaint }),
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error);
    cases[index] = body;
    clearInterval(timer);
    if (current === index) {
      show(index);
      setTryStatus('Done. The page now shows the answer to your words.');
      $('view').scrollIntoView();
    } else {
      setTryStatus('Done. Go back to that tab to see the answer.');
    }
  } catch (error) {
    setTryStatus(error instanceof TypeError || error instanceof SyntaxError
      ? 'The server could not be reached. Check that it is still running.'
      : error.message, true);
  } finally {
    clearInterval(timer);
    running = false;
    button.disabled = false;
  }
});

$('try-reset').addEventListener('click', () => {
  cases[current] = originals[current];
  setTryStatus('');
  show(current);
});

// Space plays and pauses, unless the focused control already uses it.
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || !replay) return;
  if (e.target.closest('button, input:not([type="range"]), textarea, summary, a, [role="button"], .scroll')) return;
  e.preventDefault();
  replay.toggle();
});

try {
  const response = await fetch('/api/cases');
  if (!response.ok) throw new Error('bad response');
  cases.push(...(await response.json()));
  originals.push(...cases);
  if (!cases.length) {
    $('status').textContent = 'There are no results yet. Run "npm run demo" in the project folder, then reload this page.';
  } else {
    $('status').hidden = true;
    buildTabs();
    const wanted = cases.findIndex((r) => r.id === new URLSearchParams(location.search).get('case'));
    show(Math.max(0, wanted));
  }
} catch (error) {
  console.error(error);
  $('status').textContent = 'The page could not load the results. Check that the server is running and reload.';
}
