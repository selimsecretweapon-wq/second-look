// Client view. The stage shows the latest turn of the conversation.
import { createReplay } from './replay.js';
import { $, el, getJson, startSwitcher, verdictPill, isEnglish, theirs, when, side, duration, outcomeWords, tradeLine } from './common.js';

const stacks = new Map();   // case id -> turns, the first one is the saved sample
const accounts = new Map(); // client id -> account
let caseId = null;
let replay = null;
let busy = false;

const turns = () => stacks.get(caseId);
const latest = () => turns().at(-1).result;

/* One option of a question, in plain words and the client's local time. */
function optionParts(trade, client, now) {
  return [
    el('strong', {}, `${when(trade.start_time, client.time_zone, now)} your time`),
    el('span', {}, `${side(trade)} on ${trade.symbol_name}, ${trade.stake} ${trade.currency}`),
    el('span', { class: 'quiet' }, outcomeWords(trade)),
  ];
}

function optionButtons(result, className) {
  return result.question.options.map(({ contract_id, trade }) => {
    const button = el('button', { type: 'button', class: className }, optionParts(trade, result.client, result.received_at));
    button.addEventListener('click', () => pick(result, contract_id, trade));
    return button;
  });
}

function pick(result, contractId, trade) {
  if (busy) return;
  const said = {
    text: `The ${side(trade)} trade on ${trade.symbol_name}, ${when(trade.start_time, result.client.time_zone, result.received_at)} my time`,
    lang: 'en', dir: 'ltr',
  };
  const ready = result.follow_ups?.[contractId];
  if (ready) addTurn(caseId, { result: { client: result.client, received_at: result.received_at, ...ready }, said });
  else look(result.complaint.text, said, contractId);
}

function ourBubble(result) {
  const c = result.complaint;
  const question = result.status === 'question';
  const reply = question ? result.question : result.answer;
  return el('div', { class: 'msg ours' },
    el('p', { class: 'who' }, 'Second Look'),
    el('div', { class: 'bubble' },
      el('p', theirs(c), reply.client),
      !isEnglish(c.lang) && reply.en ? el('p', { class: 'english', lang: 'en', dir: 'ltr' }, reply.en) : null),
    question && result.question.options.length ? el('div', { class: 'options' }, optionButtons(result, 'option')) : null,
    question && !result.question.options.length ? el('p', { class: 'quiet' }, 'Answer in the box below, in your own words.') : null);
}

function turnNode(turn, index) {
  const { result, said } = turn;
  const c = result.complaint;
  let theirBubble;
  if (said) {
    theirBubble = el('div', { class: 'bubble' }, el('p', { lang: said.lang, dir: said.dir }, said.text));
  } else {
    theirBubble = el('div', { class: 'bubble' },
      el('p', theirs(c), c.text),
      !isEnglish(c.lang) && c.english
        ? el('details', { class: 'inenglish', open: true }, el('summary', {}, 'In English'), el('p', { lang: 'en', dir: 'ltr' }, c.english))
        : null);
  }
  const node = el('div', { class: 'turn' },
    el('div', { class: 'msg theirs' },
      el('p', { class: 'who' }, index === 0 ? `${result.client.name}, ${result.client.country}` : result.client.name),
      theirBubble),
    ourBubble(result));
  if (index > 0) {
    const back = el('button', { type: 'button', class: 'linklike' },
      turns()[index - 1].result.status === 'question' ? 'Back to the question' : 'Back');
    back.addEventListener('click', () => {
      turns().length = index;
      renderAll();
    });
    node.append(back);
  }
  return node;
}

function renderStage() {
  const result = latest();
  const question = result.status === 'question';
  replay?.destroy();
  replay = null;
  const stage = $('stage');
  stage.replaceChildren();
  stage.className = 'stagebox';

  const c = result.complaint;
  $('head').hidden = question;
  $('head').replaceChildren(...(question ? [] : [
    el('div', { class: 'headline' },
      el('h2', { lang: 'en' }, result.headline.en),
      !isEnglish(c.lang) && result.headline.client ? el('p', theirs(c), result.headline.client) : null),
    verdictPill(result.verdict),
  ]));

  if (question) {
    stage.classList.add('asking');
    const options = result.question.options.slice(0, 4);
    stage.append(el('h2', {}, 'Which trade do you mean?'),
      options.length
        ? el('div', { class: 'previews' }, optionButtons({ ...result, question: { ...result.question, options } }, 'preview'))
        : el('p', { class: 'quiet' }, 'Tell us a little more in the box, such as the day, the time or the amount.'));
  } else if (result.replay?.ticks?.length) {
    replay = createReplay(stage, result, { autoplay: true });
  } else {
    stage.classList.add('asking');
    stage.append(el('p', {}, `There is no replay for this one. ${result.verdict.reason}`));
  }

  const trade = question ? null : result.trade;
  const extra = turns().length > 1;
  if (extra) sessionStorage.setItem('second-look-turn', JSON.stringify({ caseId, result }));
  $('tradeline').replaceChildren(
    ...(trade ? [el('span', {}, tradeLine(trade, result.received_at))] : []),
    el('a', { href: `staff.html?case=${caseId}${extra ? '&turn=1' : ''}` }, 'See the evidence'));
  $('reset').hidden = !extra;
}

function renderAll() {
  $('thread').replaceChildren(...turns().map(turnNode));
  $('thread').scrollTop = 0;
  renderStage();
}

function addTurn(id, turn) {
  stacks.get(id).push(turn);
  const { result } = turn;
  if (id !== caseId) return;
  const node = turnNode(turn, turns().length - 1);
  $('thread').append(node);
  renderStage();
  $('announce').textContent = result.status === 'question' ? result.question.en : `${result.headline.en}. ${result.answer.en}`;
  node.scrollIntoView({ block: 'nearest' });
  $('thread').scrollTop = node.offsetTop - $('thread').offsetTop;
}

async function renderHistory(client, now) {
  $('history').open = false;
  $('history-h').textContent = `What ${client.name} traded`;
  const body = $('history-body');
  body.replaceChildren();
  try {
    if (!accounts.has(client.id)) accounts.set(client.id, await getJson(`/api/account?id=${encodeURIComponent(client.id)}`));
  } catch (error) {
    body.replaceChildren(el('p', { class: 'quiet' }, error.message));
    return;
  }
  if (latest().client.id !== client.id) return;
  body.replaceChildren(
    el('p', { class: 'quiet' }, `Newest first, in ${client.name}'s local time.`),
    el('ul', { class: 'scroll', tabindex: 0 }, [...accounts.get(client.id).trades].reverse().map((t) =>
      el('li', {},
        el('strong', {}, when(t.start_time, client.time_zone, now)),
        el('span', {}, `${side(t)} on ${t.symbol_name}, ${duration(t.duration_seconds)}, ${t.stake} ${t.currency}. ${outcomeWords(t)}`)))));
}

function status(text, error = false) {
  $('send-status').textContent = text;
  $('send-status').classList.toggle('error', error);
}

/* Sends words to the live pipeline and adds the reply as a new turn. */
async function look(complaint, said, contractId) {
  if (busy) return false;
  busy = true;
  const id = caseId;
  const client = latest().client.id;
  $('send').disabled = true;
  const began = Date.now();
  const progress = () => status(`Finding the trade and checking it against the prices. This can take a minute or two. ${Math.round((Date.now() - began) / 1000)} seconds so far.`);
  progress();
  const timer = setInterval(progress, 1000);
  try {
    const result = await getJson('/api/look', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client, complaint, contract_id: contractId }),
    });
    clearInterval(timer);
    status('');
    addTurn(id, { result, said });
    return true;
  } catch (error) {
    clearInterval(timer);
    status(error.message, true);
    return false;
  } finally {
    clearInterval(timer);
    busy = false;
    $('send').disabled = false;
  }
}

$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('say').value.trim();
  if (!text) return status('Write what went wrong first.', true);
  const result = latest();
  // A reply to our question is read together with what was said before it.
  const joined = `${result.complaint.text}\n\n${text}`;
  const complaint = result.status === 'question' && joined.length <= 1500 ? joined : text;
  const rtl = /^[^A-Za-zÀ-ӿ]*[\u0590-\u08FF]/.test(text);
  if (await look(complaint, { text, dir: rtl ? 'rtl' : 'ltr' })) $('say').value = '';
});

$('reset').addEventListener('click', () => {
  turns().length = 1;
  status('');
  renderAll();
});

startSwitcher({
  page: 'index.html',
  onCase(result) {
    caseId = result.id;
    if (!stacks.has(caseId)) stacks.set(caseId, [{ result }]);
    $('say').value = '';
    if (!busy) status('');
    $('say-label').textContent = `Write as ${result.client.name}, in any language`;
    renderAll();
    renderHistory(result.client, result.received_at);
  },
});
