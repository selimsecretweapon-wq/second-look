// The baseline without AI: keyword rules and regular expressions read the complaint.
// Finding the trade, the replay and the verdict use the same code as the AI path.
import { compare, rivals } from './find.mjs';
import { gather } from './evidence.mjs';
import { decide } from './verdict.mjs';
import { asciiDigits } from './text.mjs';
import { local, tooOld } from './time.mjs';

// Lower case, ASCII digits, no accents or Arabic marks. Word lists go through it too, so typing without accents still matches.
const norm = s => asciiDigits(s).toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f\u0610-\u061a\u064b-\u065f\u0670\u0640]/g, '').normalize('NFC')
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/：/g, ':');

// A "|" list as a regex source. Whole words, except Chinese; Arabic may carry a prefix. A trailing * allows any ending.
const words = list => `(?:${norm(list).split('|').map(w => {
  if (/\p{Script=Han}/u.test(w)) return w;
  const stem = w.replace(/\*$/, ''), before = /\p{Script=Arabic}/u.test(w) ? '(?<!\\p{L})[وفبل]?(?:ال|لل)?' : '(?<![\\p{L}\\p{M}])';
  return before + stem + (w.endsWith('*') ? '' : '(?![\\p{L}\\p{M}])');
}).join('|')})`;
const re = (list, flags = 'u') => new RegExp(words(list), flags);

// Direction: button names first, then looser words for up and down.
const BUTTON = {
  CALL: re('rise|sube|subida|al alza|sobe|subir|alta|hausse|monte|steigt|steigen|вверх|выше|повышение|صعود|ارتفاع|राइज|ऊपर|upar|tăng|naik|yükseliş|yukarı|看涨|买涨|涨'),
  PUT: re('fall|baja|bajada|a la baja|cae|queda|baisse|fällt|fallen|вниз|ниже|понижение|هبوط|نزول|फॉल|नीचे|neeche|niche|giảm|turun|düşüş|aşağı|看跌|买跌|跌'),
};
const LOOSE = { CALL: re('up|higher|buy|call option|arriba|cima|steigend|طلوع|उपर'), PUT: re('down|lower|sell|put option|abajo|baixo|fallend') };

const LOST = re('lost|loss|lose|losing|perdid*|perdi|perdió|perdeu|perdu*|verloren|verlust|проигр*|проиграл*|خسر*|خساره|हार*|हरा|haar|haara|thua|kalah|kaybet*|kaybettim|输|輸|亏');
const WON = re('says won|marked won|shows won|as won|ganada|ganado|ganha|gagnée|gewonnen|выигрыш|مكتوب رابح|जीत दिखा|báo thắng|menang tapi|kazandı yazıyor|显示赢');

const TOPIC_WORDS = {
  opened_late: 'late|delay*|lag|lagged|lagging|opened after|seconds later|tarde en abrir|abrió después|con retraso|retraso|atraso|atrasad*|abriu depois|retard|en retard|verspät*|verzöger*|задержк*|с опозданием|позже открыл*|открылась позже|تاخير|تاخرت|متاخر|ما فتحت الا بعد|देर से|सेकंड बाद|der se|baad khula|trễ|chậm|muộn|telat|terlambat|gecik*|geç açıldı|延迟|晚开|滞后',
  wrong_direction: "wrong button|wrong direction|i pressed rise|i pressed fall|never chose|didn't choose|botón equivocado|puso al revés|al revés|botão errado|ao contrário|jamais choisi|mauvais bouton|falsche richtung|falschen knopf|не ту кнопку|наоборот|я нажимал* вверх|عكس|زر غلط|غلط زر|गलत बटन|उल्टा|ulta|nhầm nút|ngược|salah tombol|terbalik|yanlış düğme|yanlış yön|tam tersi|按错|方向错|反了",
  platform_problem: "froze|frozen|freeze|crash*|hung|stuck|disconnect*|not load*|couldn't sell|could not close|se colgó|se congeló|se trabó|travou|congelou|planté|bloqué|abgestürzt|eingefroren|hängt|зависл*|завис|вылетел*|علق|علقت|معلق|هنق|अटक|हैंग|hang ho|bị đơ|treo|macet|nge-?lag|hang|dondu|takıldı|卡住|卡了|闪退|死机",
  payout_wrong: 'payout|paid me only|only paid|paid less|short paid|same amount back|me devolvieron|me pagaron|solo me|pagaram|só recebi|devolveram|payé que|auszahlung|ausgezahlt|выплат*|выплатили|вернули только|دفعتوا|رجعتوا بس|भुगतान|कम पैसे|trả có|hoàn lại có|chỉ nhận|dibayar|cuma dapat|ödeme|ödendi|赔付|只给',
  ended_wrong_time: 'closed early|ended early|closed late|ended late|closed before|after the time|cerró antes|cerró después|fechou antes|fechou depois|fermé avant|zu früh|zu spät|закрыли раньше|закрыли позже|قبل الوقت|بعد الوقت|समय से पहले|đóng sớm|đóng trễ|ditutup lebih|erken kapan*|geç kapan*|提前结束|提前平仓',
  fairness: 'rigged|scam*|fraud*|cheat*|manipul*|fake|estafa|trampa|robo|golpe|roubo|arnaque|truqué|betrug|abzocke|мошенн*|обман*|накрут*|احتيال|نصب|تلاعب|धोखा|ठगी|dhokha|lừa đảo|gian lận|penipuan|curang|dolandır*|hile|诈骗|作弊|操纵|黑平台',
};
const TOPICS = Object.entries(TOPIC_WORDS).map(([t, list]) => [t, re(list)]);

const TODAY = re("today|tonight|this morning|this afternoon|this evening|hoy|esta mañana|esta tarde|esta noche|hoje|aujourd'hui|ce matin|ce soir|heute|сегодня|اليوم|الليله|النهارده|आज|aaj|hôm nay|tối nay|sáng nay|chiều nay|hari ini|tadi|bugün|bu sabah|bu akşam|今天|今晚|今早");
const YESTERDAY = re("yesterday|last night|ayer|anoche|ontem|hier|gestern|вчера*|امبارح|امس|البارحه|مبارح|कल|kal|hôm qua|tối qua|kemarin|semalam|dün|昨天|昨晚");
const BEFORE_THAT = re('day before yesterday|anteayer|antier|anteontem|avant-hier|vorgestern|позавчера|اول امس|اول امبارح|परसों|parso|hôm kia|kemarin lusa|evvelsi gün|önceki gün|前天');
// Sunday first. Short forms that are also ordinary words are left out.
const WEEKDAYS = [
  'sunday|domingo|dimanche|sonntag|воскресенье|الاحد|रविवार|chủ nhật|hari minggu|pazar günü|星期日|星期天|周日', 'monday|lunes|segunda-feira|lundi|montag|понедельник|الاثنين|सोमवार|thứ hai|senin|pazartesi|星期一|周一',
  'tuesday|martes|terça|mardi|dienstag|вторник|الثلاثاء|मंगलवार|thứ ba|selasa|salı|星期二|周二', 'wednesday|miércoles|quarta-feira|mercredi|mittwoch|среду|الاربعاء|बुधवार|thứ tư|rabu|çarşamba|星期三|周三',
  'thursday|jueves|quinta-feira|jeudi|donnerstag|четверг|الخميس|गुरुवार|thứ năm|kamis|perşembe|星期四|周四', 'friday|viernes|sexta-feira|vendredi|freitag|пятницу|الجمعه|शुक्रवार|thứ sáu|jumat|cuma günü|星期五|周五',
  'saturday|sábado|samedi|samstag|суббот*|السبت|शनिवार|thứ bảy|sabtu|cumartesi|星期六|周六',
].map(l => re(l));
const MONTHS = [
  'january|jan|enero|janeiro|janvier|januar|января|يناير|जनवरी|januari|ocak', 'february|feb|febrero|fevereiro|février|februar|февраля|فبراير|फरवरी|februari|şubat',
  'march|marzo|março|mars|märz|марта|مارس|मार्च|maret|mart', 'april|apr|abril|avril|апреля|ابريل|अप्रैल|nisan', 'may|mayo|maio|mai|мая|مايو|मई|mei|mayıs',
  'june|jun|junio|junho|juin|juni|июня|يونيو|जून|haziran', 'july|jul|julio|julho|juillet|juli|июля|يوليو|जुलाई|temmuz', 'august|aug|agosto|août|августа|اغسطس|अगस्त|agustus|ağustos',
  'september|sept|sep|septiembre|setembro|septembre|сентября|سبتمبر|सितंबर|eylül', 'october|oct|octubre|outubro|octobre|oktober|октября|اكتوبر|अक्टूबर|ekim',
  'november|nov|noviembre|novembro|novembre|ноября|نوفمبر|नवंबर|kasım', 'december|dec|diciembre|dezembro|décembre|dezember|декабря|ديسمبر|दिसंबर|desember|aralık',
].map(words);

const PM = re('pm|p\\.m\\.|tonight|evening|night|afternoon|abend|tarde|noche|anoche|noite|soir|abends|nachmittags|вечера|вечером|дня|مساء|بالليل|العصر|शाम|रात|दोपहर|shaam|raat|dopahar|tối|chiều|malam|sore|akşam|gece|öğleden sonra|下午|晚上|昨晚|今晚');
const AM = re('(?<=\\d\\s?)am|a\\.m\\.|morning|mañana|manhã|matin|morgens|утра|утром|صباحا|الصبح|सुबह|subah|sáng|pagi|sabah|早上|上午');
const ABOUT = re('around|about|ish|like|sobre las|como a las|y pico|por volta|vers|environ|gegen|около|примерно|где-то|حوالي|تقريبا|लगभग|करीब|karib|khoảng|tầm|sekitar|kira-kira|gibi|civarı|sularında|大概|左右|多');
const HOUR_CUE = 'at|around|about|a las|a eso de las|às|à|vers|um|gegen|в|около|الساعه|lúc|jam|pukul|saat';
const HOUR_UNIT = "o'?clock|uhr|heures?|giờ|बजे|baje|点|點|час*|h";

const NUMBER_WORDS = Object.entries({
  1: 'one|un|una|um|uma|une|eine|одну|один|एक|ek|một|satu|bir|一', 2: 'two|dos|dois|deux|zwei|две|два|दो|hai|dua|iki|两|二', 3: 'three|tres|três|trois|drei|три|तीन|ba|tiga|üç|三',
  5: 'five|cinco|cinq|fünf|пять|пяти|خمس|पांच|पाँच|paanch|năm|lima|beş|五', 8: 'eight|ocho|oito|huit|acht|восемь|восьми|आठ|tám|delapan|sekiz|八', 10: 'ten|diez|dez|dix|zehn|десять|десяти|عشر|दस|das|mười|sepuluh|十', 15: 'fifteen|quince|quinze|fünfzehn|пятнадцать|पंद्रह|mười lăm|lima belas|on beş|十五',
}).map(([n, l]) => [n, words(l)]);
const MINUTES = words('minutes?|mins?|m|minutos?|minuten?|минут*|мин|دقيقه|دقايق|دقائق|मिनट|phút|phut|menit|dakika*|dk|分钟|分鐘|分');
const NUM = '(\\d+(?:\\.\\d+)?)';
const MONEY = words('usd|dollars?|bucks|dólares|dólar|dolares|долл*|бакс*|دولار|دولارات|डॉलर|dollar ka|đô|dola|dolar|美元|美金|刀|块');
const STAKE = [`\\$\\s?${NUM}`, `${NUM}\\s?\\$`, `${NUM}\\s?${MONEY}`, `${words('usd|stake|staked|bet|put|apuesta de|aposta de|mise de|ставка|مبلغ')}\\s*(?:of\\s+)?${NUM}`].map(s => new RegExp(s, 'u'));
const INDEX = new RegExp(`(?:vol(?:atility|atilidad|atilidade|atilität|atilite)?|volatil\\p{L}*|волатил\\p{L}*|فولاتيل\\p{L}*|وولاتيل\\p{L}*|वोलैटिलिटी|वोलेटिलिटी|波动率?|波動率?|index|indice|índice|indeks|индекс|مؤشر|\\bv(?=\\d)|\\br_|1hz)[^\\d\\n]{0,14}?(100|10|25|50|75)(?!\\d)(\\s*v?\\s*\\(?\\s*1\\s?(?:s\\b|sec\\b|сек|秒|ث)\\s*\\)?)?`, 'u');

const day = t => new Date(t * 1000).toISOString().slice(0, 10);
const pad = n => String(n).padStart(2, '0');
const clockText = m => { const x = Math.min(1439, Math.max(0, m)); return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`; };

// Words to clues and points, in the shape the AI step gives.
export function readWithKeywords(complaint, received, timeZone) {
  let text = norm(complaint).replace(/(\d),(\d{3}\.\d)/g, '$1$2').replace(/(\d),(\d{1,3})(?!\d)/g, '$1.$2');
  for (const [n, w] of NUMBER_WORDS) text = text.replace(new RegExp(`${w}(?=[\\s-]*(?:${MINUTES}|${PM.source}|${AM.source}))`, 'gu'), n);
  // Whatever has been understood is blanked out, so no number is read twice.
  let rest = text;
  const take = rx => {
    const m = rx.exec(rest);
    if (m) rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
    return m;
  };
  const clues = { index: [], direction: null, duration_seconds: null, stake: null, result: null, date_from: null, date_to: null, clock_from: null, clock_to: null };

  const ix = take(INDEX);
  if (ix) clues.index = ix[2] || ix[0].startsWith('1hz') || /(?<![\d.:])1s(?![\p{L}\d])/u.test(text) ? [`1HZ${ix[1]}V`] : [`R_${ix[1]}`, `1HZ${ix[1]}V`];
  while (take(INDEX)); // a repeated index name is not a price

  // Dates, on the client's calendar.
  const now = local(received, timeZone), today = Date.parse(`${now.date}T12:00:00Z`) / 1000;
  const setDay = t => { clues.date_from = clues.date_to = day(t); };
  const setDate = (d, m, y) => {
    let year = y ? +y : +now.date.slice(0, 4);
    if (!y && `${year}-${pad(m)}-${pad(d)}` > now.date) year--;
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) clues.date_from = clues.date_to = `${year}-${pad(m)}-${pad(d)}`;
  };
  const zh = take(/(?:(20\d\d)年)?(\d{1,2})月(\d{1,2})[日号]/u), vi = !zh && take(/(?:ngay )?(\d{1,2}) thang (\d{1,2})(?: nam (20\d\d))?/u);
  const numeric = !zh && !vi && take(/(?<![\d.])(\d{1,2})[/.](\d{1,2})[/.](20\d\d)(?!\d)|(?<![\d.])(\d{1,2})\/(\d{1,2})(?!\d)/u);
  if (zh) setDate(+zh[3], +zh[2], zh[1]);
  else if (vi) setDate(+vi[1], +vi[2], vi[3]);
  else if (numeric) setDate(+(numeric[1] ?? numeric[4]), +(numeric[2] ?? numeric[5]), numeric[3]);
  for (let i = 0; i < 12 && !clues.date_from; i++) {
    const m = take(new RegExp(`(?<![\\d.])(\\d{1,2})(?:st|nd|rd|th|er)?\\s*(?:de |of )?${MONTHS[i]}(?:,?\\s*(?:de )?(20\\d\\d))?`, 'u'))
      ?? take(new RegExp(`${MONTHS[i]}\\s*(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(?:,?\\s*(20\\d\\d))?`, 'u'));
    if (m) setDate(+m[1], i + 1, m[2]);
  }
  if (!clues.date_from) {
    const wd = WEEKDAYS.findIndex(r => r.test(text));
    if (BEFORE_THAT.test(text)) setDay(today - 2 * 86400);
    else if (YESTERDAY.test(text)) setDay(today - 86400);
    else if (TODAY.test(text)) setDay(today);
    else if (wd >= 0) setDay(today - (((new Date(today * 1000).getUTCDay() - wd + 7) % 7) || 7) * 86400);
  }

  // Clock times, in the order they are written. am/pm comes from words anywhere in the message.
  const pm = PM.test(text), am = AM.test(text), clocks = [];
  const to24 = (h, mark) => (mark === 'p' || (!mark && pm && !am)) && h < 12 && h > 0 ? h + 12 : mark === 'a' && h === 12 ? 0 : h;
  const CLOCKS = [
    /(?<![\d.:])([01]?\d|2[0-3])(?::|h(?=\d))([0-5]\d)(?::([0-5]\d))?(?:\s*([ap])\.?m\b\.?)?/u,
    /(?<![\d.:])([01]?\d|2[0-3])()()\s*([ap])\.?m(?![\p{L}])\.?/u,
    new RegExp(`(?<![\\d.:])([01]?\\d|2[0-3])()()()(?:\\s?${words(HOUR_UNIT)}|(?=\\s*(?:${PM.source})))`, 'u'),
    new RegExp(`${words(HOUR_CUE)}\\s*([01]?\\d|2[0-3])()()()(?![\\d.]|\\s*(?:${MINUTES}|${MONEY}|\\$))`, 'u'),
  ];
  for (const rx of CLOCKS) {
    for (let m; (m = take(rx));) clocks.push({ at: m.index, clock: `${pad(to24(+m[1], m[4]))}:${m[2] || '00'}`, seconds: m[3] ? +m[3] : null });
  }
  clocks.sort((a, b) => a.at - b.at);

  const len = take(new RegExp(`(?<![\\d.])(\\d{1,3})[\\s-]*${MINUTES}`, 'u'));
  if (len) clues.duration_seconds = +len[1] * 60;
  else if (/دقيقتين/.test(text)) clues.duration_seconds = 120;
  while (take(new RegExp(`(?<![\\d.])\\d+[\\s-]*(?:${MINUTES}|${words('seconds?|secs?|segundos?|секунд*|ثواني|ثانيه|सेकंड|giây|detik|saniye|秒')})`, 'u')));
  for (const rx of STAKE) {
    const m = take(rx);
    if (m) { clues.stake = m[1]; break; }
  }
  while (take(STAKE[2]));

  if (clocks.length) {
    const [h, m] = clocks[0].clock.split(':').map(Number), give = ABOUT.test(text) ? 30 : 0;
    clues.clock_from = clockText(h * 60 + m - give);
    clues.clock_to = clockText(h * 60 + m + give);
  } else {
    const night = /last night|anoche|tonight|今晚|昨晚|semalam/.test(text);
    const span = night ? [17, 24] : am && !pm ? [5, 12] : pm && !am ? [12, 24] : null;
    if (span) [clues.clock_from, clues.clock_to] = [clockText(span[0] * 60), clockText(span[1] * 60 - 1)];
  }

  // What is left: decimals, or numbers too big to be a stake or a time, are prices.
  const prices = [...rest.matchAll(/(?<![\d.])(\d+\.\d+|\d{3,})(?![\d%]|\.\d)/g)]
    .filter(m => !/^20[2-3]\d$/.test(m[1])).map(m => ({ at: m.index, price: m[1] }));
  // A price takes the unused time written shortly before it.
  const free = new Set(clocks);
  const stated = prices.map(p => {
    const c = [...free].filter(x => x.at < p.at && p.at - x.at < 45).pop();
    if (c) free.delete(c);
    return { clock: c?.clock ?? null, seconds: c?.seconds ?? null, price: p.price };
  });

  const found = TOPICS.filter(([, rx]) => rx.test(text)).map(([t]) => t);
  const first = dirs => Object.entries(dirs).map(([d, rx]) => [d, text.search(rx)]).filter(x => x[1] >= 0).sort((a, b) => a[1] - b[1])[0]?.[0];
  if (!found.includes('wrong_direction')) clues.direction = first(BUTTON) ?? first(LOOSE) ?? null;
  clues.result = LOST.test(text) ? 'lost' : WON.test(text) ? 'won' : null;

  const sentences = complaint.split(/(?<=[!?。！？؟\n])|(?<=\.)(?=\s)/u).filter(s => s.trim());
  const point = (topic, list = []) => ({
    topic, stated: list, matters: true, meaning_en: `They raise: ${topic.replaceAll('_', ' ')}.`,
    quote: (sentences.find(s => TOPICS.find(([t]) => t === topic)?.[1].test(norm(s))) ?? sentences[0] ?? complaint).trim(),
  });
  const points = found.map(t => point(t, t === 'opened_late' ? clocks.filter(c => c.seconds !== null).map(({ clock, seconds }) => ({ clock, seconds, price: null })) : []));
  if (stated.length) points.push(point('price_was', stated));
  if (clues.result || !points.length) points.push(point(clues.result ? 'result_wrong' : 'other'));
  points.forEach((p, i) => { p.id = `p${i + 1}`; });
  return { points, clues };
}

// Hits minus misses. Ask when nothing matches or the best is not alone.
function pick(account, clues, prices) {
  const scored = account.trades.map(t => compare(t, clues, prices, account.time_zone)).map(x => ({ ...x, score: x.hits.length - x.misses.length }));
  const top = Math.max(...scored.map(x => x.score));
  if (!(top > 0)) return { id: null, candidates: [] };
  const best = scored.filter(x => x.score === top).map(x => x.trade.contract_id);
  if (best.length === 1) best.push(...rivals(account, best[0], clues, prices).map(x => x.trade.contract_id));
  if (best.length === 1) return { id: best[0], candidates: best };
  return { id: null, candidates: best.length > 4 ? [] : best };
}

export async function keywordLook({ id, set, client: account, received_at, complaint }) {
  const out = (action, contract_id, candidates, verdict = null, amount_due = null) => ({ action, contract_id, candidates, verdict, amount_due });
  let chosen = null;
  try {
    const received = Math.floor(Date.parse(received_at) / 1000);
    const { points, clues } = readWithKeywords(String(complaint), received, account.time_zone);
    const { id: tradeId, candidates } = pick(account, clues, points.flatMap(p => p.stated).map(s => s.price).filter(Boolean));
    if (!tradeId) {
      // A day beyond the price history cannot be replayed, whichever trade it was.
      const old = clues.date_to && tooOld(Date.parse(`${clues.date_to}T23:59:59Z`) / 1000, received);
      return old ? out('answer', null, candidates, 'cant_be_proven') : out('ask', null, candidates);
    }
    chosen = tradeId;
    const trade = account.trades.find(t => t.contract_id === tradeId);
    const found = await gather({ points, trade, account, received });
    const verdict = decide({ points, trade, found, matches: [] });
    return out('answer', tradeId, candidates, verdict.code, verdict.amount_due?.split(' ')[0] ?? null);
  } catch (e) {
    console.error(`keywords ${set ?? ''} ${id}: ${e.message}`);
    return chosen ? out('answer', chosen, [chosen], 'cant_be_proven') : out('ask', null, []);
  }
}
