// What both pages share. All text from results goes in as text nodes, never as HTML.

export const $ = (id) => document.getElementById(id);

/* True on the online demo, which is only files: saved cases, no server and no AI (tools/build-site.mjs). */
export const DEMO = document.documentElement.hasAttribute('data-demo');
const address = (url) => (DEMO ? url.replace(/^\/api\/(\w+)\?id=([\w-]+)$/, 'data/$1/$2.json').replace(/^\/api\/(\w+)$/, 'data/$1.json') : url);

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

export function icon(path) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const line = document.createElementNS(ns, 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}

const TICK = 'M4 10.5l4 4 8-9';
const CROSS = 'M5 5l10 10M15 5L5 15';
export const VERDICTS = {
  client_right: { label: 'Client right', path: TICK },
  trade_correct: { label: 'Trade correct', path: 'M4 7.5h12M4 12.5h12' },
  cant_be_proven: { label: "Can't be proven", path: 'M7 7a3 3 0 1 1 4 3c-1 .5-1 1-1 2M10 15.5v.5' },
};
export const STANCES = {
  supported: { label: 'The prices back this', path: TICK },
  contradicted: { label: 'The prices say otherwise', path: CROSS },
  explained: { label: 'Here is why it looked that way', path: 'M10 9v7M10 4.5v.5' },
  not_covered: { label: "Prices can't show this", path: VERDICTS.cant_be_proven.path },
  out_of_scope: { label: 'Outside what we check', path: 'M4 10h12' },
};
export const MARKS = { right: { label: 'Right', path: TICK }, wrong: { label: 'Wrong', path: CROSS } };

export function verdictPill(verdict) {
  const code = verdict.code in VERDICTS ? verdict.code : 'cant_be_proven';
  return el('p', { class: `pill ${code}` }, icon(VERDICTS[code].path), verdict.label || VERDICTS[code].label);
}

export const isEnglish = (lang) => String(lang || 'en').toLowerCase().startsWith('en');
/* Attributes for text written in the client's language. */
export const theirs = (complaint) => ({ lang: complaint.lang, dir: complaint.dir || 'auto' });

/* ---- times and trades ---- */
function parts(t, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  return Object.fromEntries(fmt.formatToParts(new Date(t * 1000)).map((p) => [p.type, p.value]));
}
export const clock = (t) => { const p = parts(t, 'UTC'); return `${p.hour}:${p.minute}:${p.second}`; };
/* "22 December, 15:35". The year is added only when it is not the year of `now`. */
export function when(t, timeZone = 'UTC', now = null) {
  let p;
  try { p = parts(t, timeZone); } catch { p = parts(t, 'UTC'); }
  const year = now && String(new Date(now).getUTCFullYear()) !== p.year ? ` ${p.year}` : '';
  return `${p.day} ${p.month}${year}, ${p.hour}:${p.minute}`;
}
export const side = (trade) => (trade.contract_type === 'PUT' ? 'Fall' : 'Rise');
export function duration(seconds) {
  const [n, unit] = seconds % 3600 === 0 ? [seconds / 3600, 'hour'] : seconds % 60 === 0 ? [seconds / 60, 'minute'] : [seconds, 'second'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}
export function outcomeWords(trade) {
  const r = trade.recorded || {};
  if (r.status === 'won') return `Won, paid ${r.paid} ${trade.currency}`;
  if (r.status === 'lost') return 'Lost';
  return r.status ? `Marked ${r.status}` : '';
}
export const tradeLine = (trade, now) =>
  `${side(trade)} on ${trade.symbol_name}, ${duration(trade.duration_seconds)}, ${trade.stake} ${trade.currency}, ${when(trade.start_time, 'UTC', now)} GMT`;

/* The same, on the client's own clock, with GMT next to it. */
export const clientTradeLine = (trade, client, now) =>
  `${side(trade)} on ${trade.symbol_name}, ${duration(trade.duration_seconds)}, ${trade.stake} ${trade.currency}, ${when(trade.start_time, client.time_zone, now)} your time (${when(trade.start_time).split(', ')[1]} GMT)`;

/* "0.04 lower", in exact decimal steps. */
export function gap(from, to) {
  const places = Math.max(...[from, to].map((p) => (String(p).split('.')[1] || '').length));
  const steps = (p) => { const [a, b = ''] = String(p).split('.'); return BigInt(a + b.padEnd(places, '0')); };
  const d = steps(to) - steps(from);
  if (d === 0n) return 'the same price';
  const digits = String(d < 0n ? -d : d).padStart(places + 1, '0');
  return `${places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits} ${d > 0n ? 'higher' : 'lower'}`;
}

export const caseNo = (id) => {
  const [set, n] = String(id).split('-');
  const exam = { exam: 'First hidden exam', exam2: 'Second hidden exam' }[set];
  return exam ? `${exam}, case ${Number(n)}` : `Case ${Number(n)}`;
};

/* ---- server ---- */
/* The picture a saved result points to, or null. A live result has no file. */
export function pictureUrl(picture) {
  const id = pictureId(picture);
  return id && (DEMO ? `pictures/${id}.png` : `/api/picture?id=${id}`);
}
export const pictureId = (picture) => /^pictures\/((?:case|exam|exam2)-\d\d)\.png$/.exec(picture?.file || '')?.[1] || null;

export async function getJson(url, options) {
  let response, body;
  try {
    response = await fetch(address(url), options);
    body = await response.json();
  } catch {
    throw new Error(DEMO ? 'This could not be loaded. Check your connection and reload the page.' : 'The server could not be reached. Check that it is still running.');
  }
  if (!response.ok) throw Object.assign(new Error(body.error || 'Something went wrong.'), { status: response.status });
  return body;
}

/* ---- the case switcher in the top bar ---- */
export async function startSwitcher({ page, onCase }) {
  const select = $('case-select');
  const status = $('status');
  let list;
  try { list = await getJson('/api/cases'); }
  catch (error) { status.textContent = error.message; return; }
  if (!list.length) {
    status.textContent = 'There are no results yet. Run "npm run demo" in the project folder, then reload this page.';
    return;
  }
  // The isolation marks keep right-to-left words from reordering the English around them.
  const option = (c, i) => `${i + 1} of ${list.length}, ${c.lang_name}${c.picture ? ', with picture' : ''}${c.first_words ? `: \u2068${c.first_words}\u2069` : ''}`;
  select.replaceChildren(...list.map((c, i) => el('option', { value: c.id }, option(c, i))));

  let index = 0;
  let wanted = 0;
  const indexOf = (id) => Math.max(0, list.findIndex((c) => c.id === id));
  async function go(i, history_) {
    index = (i + list.length) % list.length;
    const { id } = list[index];
    const ticket = ++wanted;
    select.value = id;
    for (const link of document.querySelectorAll('.views-nav a')) link.href = `${link.dataset.page}?case=${id}`;
    if (history_) history.replaceState(null, '', `${page}?case=${id}`);
    try {
      const result = await getJson(`/api/case?id=${id}`);
      if (ticket !== wanted) return;
      status.hidden = true;
      $('view').hidden = false;
      onCase(result);
    } catch (error) {
      if (ticket !== wanted) return;
      $('view').hidden = true;
      status.hidden = false;
      status.textContent = error.message;
    }
  }
  select.addEventListener('change', () => go(indexOf(select.value), true));
  $('prev').addEventListener('click', () => go(index - 1, true));
  $('next').addEventListener('click', () => go(index + 1, true));
  document.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.target.closest?.('input, textarea, select, dialog, [contenteditable], .scroll')) return;
    e.preventDefault();
    go(index + step, true);
  });
  await go(indexOf(new URLSearchParams(location.search).get('case') || 'case-16'), false);
}
