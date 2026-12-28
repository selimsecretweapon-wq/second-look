// Checks that keep the AI from inventing a number.

// Arabic-Indic and Persian digits read as 0-9, so "١٩:٢٨" and "19:28" compare equal.
export const asciiDigits = s => String(s)
  .replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660)
  .replace(/[\u06F0-\u06F9]/g, d => d.charCodeAt(0) - 0x6F0)
  .replace(/\u066B/g, '.');

// "368,38" and "368.38" are the same price; "9" and "09" and "10.00" and "10" the same number.
export const numbersIn = s => new Set((asciiDigits(s).match(/\d+(?:[.,]\d+)?/g) || []).map(n => String(Number(n.replace(',', '.')))));

export const inventedNumbers = (text, ...sources) => {
  const known = numbersIn(sources.join(' '));
  return [...numbersIn(text)].filter(n => !known.has(n));
};

const flat = s => asciiDigits(s).replace(/\s+/g, ' ').trim();
export const isQuoteOf = (quote, text) => flat(quote).length > 0 && flat(text).includes(flat(quote));

const ACCUSING = /fraud|scam|cheat|rigged|manipulat|photoshop|doctored|\bfaked?\b|\bsteal|\bstole|мошенн|обман|манипул|украл|احتيال|تلاعب|غش|سرق/i;
export const accuses = text => ACCUSING.test(text);

const RTL = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'sd', 'ug', 'yi', 'ckb']);
export const direction = lang => (RTL.has(lang.split('-')[0]) ? 'rtl' : 'ltr');

// Placeholders are filled by code. Isolates keep "15:35 GMT" in order inside right-to-left text.
export const fill = (template, facts, dir = 'ltr') =>
  template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (dir === 'rtl' ? `\u2068${facts[k]}\u2069` : facts[k]));

export function templateProblems(template, facts) {
  const problems = [];
  for (const [, k] of template.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) if (!(k in facts)) problems.push(`{{${k}}} does not exist. Use only the listed fact names.`);
  const rest = template.replace(/\{\{\s*\w+\s*\}\}/g, '');
  if (/\p{Nd}/u.test(rest)) problems.push('You typed a digit. Every price, time, amount and number must be a {{fact}} placeholder.');
  if (/[{}]/.test(rest)) problems.push('A placeholder is malformed.');
  if (accuses(rest)) problems.push('Do not accuse anyone. Describe only what the prices, the rules and the record show.');
  return problems;
}

// People round: 42665 is a fair way to say 42665.9815. A quote fits a price if it is that price, cut or rounded to the decimals they gave.
export function fitsPrice(quote, price) {
  if (Number(quote) === Number(price)) return true;
  const d = quote.split('.')[1]?.length ?? 0;
  if (d >= (price.split('.')[1]?.length ?? 0)) return false;
  const cut = d ? price.slice(0, price.indexOf('.') + 1 + d) : price.split('.')[0];
  return Number(cut) === Number(quote) || Number(price).toFixed(d) === Number(quote).toFixed(d);
}
