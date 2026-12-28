// Client view. The stage shows the latest turn of the conversation.
import { createReplay } from './replay.js';
import { $, DEMO, el, getJson, startSwitcher, verdictPill, isEnglish, theirs, when, side, duration, outcomeWords, clientTradeLine, gap, pictureUrl, pictureId } from './common.js';

const stacks = new Map();   // case id -> turns, the first one is the saved sample
const accounts = new Map(); // client id -> account
let caseId = null;
let replay = null;
let busy = false;
let attached = null;        // { url, media_type, data } waiting to be sent
let choosing = 0;

const turns = () => stacks.get(caseId);
const latest = () => turns().at(-1).result;

/* One option of a question, in plain words and the client's local time. */
function optionParts(trade, client, now) {
  return [
    el('strong', {}, `${when(trade.start_time, client.time_zone, now)} your time`),
    el('span', {}, `${side(trade)} on ${trade.symbol_name}, ${trade.stake} ${trade.currency}`),
    el('span', { class: 'quiet' }, `${outcomeWords(trade)}. In ${trade.recorded.entry_price}, out ${trade.recorded.exit_price}`),
  ];
}

function optionButtons(result) {
  return result.question.options.map(({ contract_id, trade }) => {
    const button = el('button', { type: 'button', class: 'preview' }, optionParts(trade, result.client, result.received_at));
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
  const { send } = turns().at(-1);
  if (ready) addTurn(caseId, { result: { client: result.client, received_at: result.received_at, ...ready }, said, send });
  else look(result.complaint.text, said, contractId, send);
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
    question && result.question.options.length ? el('p', { class: 'quiet' }, DEMO ? 'Pick one.' : 'Pick one, or answer in your own words.') : null,
    question && !result.question.options.length && !DEMO ? el('p', { class: 'quiet' }, 'Answer in the box below, in your own words.') : null);
}

/* What the prices did, and what happens to the money, in one line each. */
function plainFacts(result) {
  const { replay: r, trade, verdict } = result;
  const facts = [];
  if (r?.what_if && result.scene === 'delay') {
    facts.push(`Opened when you say you pressed, it would have ${r.what_if.outcome}. It opened ${r.what_if.delay_seconds} s later and ${r.outcome}.`);
  } else if (r?.entry && r?.exit) {
    facts.push(`${side(trade)}: in at ${r.entry.p}, out at ${r.exit.p}, ${gap(r.entry.p, r.exit.p)}, so it ${r.outcome}.`);
  }
  const next = verdict.code === 'client_right' ? [`${verdict.amount_due} is due to you.`, ' Next, staff correct the record with this evidence.']
    : verdict.code === 'trade_correct' ? ['Nothing is due.', DEMO ? '' : ' Did we miss something? Write again and we look again.']
      : result.scene === 'delay' ? ['This needs a person.', ` Only the order log of ${trade.contract_id} shows when you pressed. Staff can open it.`]
        : ['This needs a person.', ' Staff get your words and everything found here.'];
  return [facts.length ? el('p', {}, facts) : null, el('p', {}, el('strong', {}, next[0]), next[1])];
}

/* The picture inside the client's own bubble. It opens larger on a click. */
function thumbNode(url, picture) {
  if (!url) return null;
  const alt = picture?.shows || 'The picture you sent';
  const button = el('button', { type: 'button', class: 'thumb' }, el('img', { src: url, alt }));
  button.addEventListener('click', () => {
    $('zoom-img').src = url;
    $('zoom-img').alt = alt;
    $('zoom').showModal();
  });
  const missed = picture?.unreadable || [];
  return [button, missed.length ? el('p', { class: 'unread', lang: 'en', dir: 'ltr' }, `We could not read: ${missed.join(', ')}.`) : null];
}

function turnNode(turn, index) {
  const { result, said } = turn;
  const c = result.complaint;
  let theirBubble;
  if (said) {
    theirBubble = el('div', { class: 'bubble' },
      said.text ? el('p', { lang: said.lang, dir: said.dir }, said.text) : null,
      thumbNode(said.thumb, c.picture));
  } else {
    theirBubble = el('div', { class: 'bubble' },
      c.text ? el('p', theirs(c), c.text) : null,
      thumbNode(pictureUrl(c.picture), c.picture),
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
    verdictPill(result.verdict.code === 'client_right' ? { ...result.verdict, label: 'You are right' } : result.verdict),
    el('div', { class: 'facts' }, plainFacts(result)),
  ]));

  if (question) {
    stage.classList.add('asking');
    const options = result.question.options.slice(0, 4);
    stage.append(el('h2', {}, 'Which trade do you mean?'),
      options.length
        ? el('div', { class: 'previews' }, optionButtons({ ...result, question: { ...result.question, options } }))
        : el('p', { class: 'quiet' }, `Tell us a little more${DEMO ? '' : ' in the box'}, such as the day, the time or the amount.`));
  } else if (result.replay?.ticks?.length) {
    replay = createReplay(stage, result, { autoplay: true, timeZone: result.client.time_zone });
  } else {
    stage.classList.add('asking');
    stage.append(el('p', {}, `There is no replay for this one. ${result.verdict.reason}`));
  }

  const trade = question ? null : result.trade;
  const extra = turns().length > 1;
  if (extra) sessionStorage.setItem('second-look-turn', JSON.stringify({ caseId, result }));
  $('tradeline').replaceChildren(
    ...(trade ? [el('span', {}, clientTradeLine(trade, result.client, result.received_at))] : []),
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
async function look(complaint, said, contractId, send) {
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
      body: JSON.stringify({ client, complaint, contract_id: contractId, ...send }),
    });
    clearInterval(timer);
    status('');
    addTurn(id, { result, said, send });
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

function attach(picture) {
  attached = picture;
  choosing++;
  if (picture) $('picture-preview').src = picture.url;
  else $('picture-preview').removeAttribute('src');
  $('picture-preview').hidden = $('picture-remove').hidden = $('picture-note').hidden = !picture;
  $('picture-file').value = '';
}

/* Redrawn here before it is sent: at most 1400 px, and without location data. */
async function redraw(file) {
  const image = await createImageBitmap(file);
  const k = Math.min(1, 1400 / Math.max(image.width, image.height));
  const canvas = el('canvas', { width: Math.max(1, Math.round(image.width * k)), height: Math.max(1, Math.round(image.height * k)) });
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const url = canvas.toDataURL('image/jpeg', 0.9);
  return { url, media_type: 'image/jpeg', data: url.slice(url.indexOf(',') + 1) };
}

$('add-picture').addEventListener('click', () => $('picture-file').click());
$('picture-remove').addEventListener('click', () => { attach(null); $('add-picture').focus(); });
$('picture-file').addEventListener('change', async () => {
  const file = $('picture-file').files[0];
  if (!file) return;
  const ticket = ++choosing;
  try {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('type');
    const picture = await redraw(file);
    if (ticket !== choosing) return;
    attach(picture);
    status('');
  } catch {
    if (ticket !== choosing) return;
    attach(null);
    status('That picture could not be read. Choose a PNG, JPEG or WebP.', true);
  }
});
$('zoom').addEventListener('click', (e) => { if (e.target === $('zoom')) $('zoom').close(); });

$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('say').value.trim();
  const picture = attached;
  if (!text && !picture) return status('Write what went wrong first.', true);
  const result = latest();
  const question = result.status === 'question';
  // A reply to our question is read together with what was said before it, picture included.
  const joined = [result.complaint.text, text].filter(Boolean).join('\n\n');
  const complaint = question && joined.length <= 1500 ? joined : text;
  const send = picture ? { picture: { media_type: picture.media_type, data: picture.data } } : question ? turns().at(-1).send : undefined;
  const rtl = /^[^A-Za-zÀ-ӿ]*[\u0590-\u08FF]/.test(text);
  if (await look(complaint, { text, dir: rtl ? 'rtl' : 'ltr', thumb: picture?.url }, undefined, send)) {
    $('say').value = '';
    if (attached === picture) attach(null);
  }
});

$('reset').addEventListener('click', () => {
  turns().length = 1;
  status('');
  renderAll();
});

if (DEMO) {
  $('composer').hidden = true;
  $('composer').after(el('p', { class: 'composer' }, 'Your own complaints work when you run it locally. ',
    el('a', { href: 'https://github.com/selimsecretweapon-wq/second-look#your-own-complaint' }, 'How to run it')));
}

startSwitcher({
  page: 'index.html',
  onCase(result) {
    caseId = result.id;
    const sample = pictureId(result.complaint.picture);
    if (!stacks.has(caseId)) stacks.set(caseId, [{ result, send: sample ? { picture_of: sample } : undefined }]);
    $('say').value = '';
    attach(null);
    if (!busy) status('');
    $('say-label').textContent = `Write as ${result.client.name}, in any language`;
    renderAll();
    renderHistory(result.client, result.received_at);
  },
});
