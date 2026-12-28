// Clocks and calendars. Everything is stored in UTC seconds; these only turn it into words and back.
export const hms = t => new Date(t * 1000).toISOString().slice(11, 19);
export const hm = t => hms(t).slice(0, 5);
export const dayText = t => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const minutesText = s => (s % 60 === 0 ? plural(s / 60, 'minute') : s > 60 ? `${plural(Math.floor(s / 60), 'minute')} ${plural(s % 60, 'second')}` : plural(s, 'second'));

// The date, time and UTC offset a clock on the client's wall shows at this moment.
export function local(t, timeZone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'long',
  }).formatToParts(new Date(t * 1000)).map(x => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) / 1000;
  return { date: `${p.year}-${p.month}-${p.day}`, clock: `${p.hour}:${p.minute}`, weekday: p.weekday, offset: (asUtc - t) / 3600 };
}

export const offsetLabel = h => {
  if (h === 0) return 'GMT';
  const a = Math.abs(h), m = Math.round((a % 1) * 60);
  return `UTC${h < 0 ? '-' : '+'}${Math.floor(a)}${m ? ':' + String(m).padStart(2, '0') : ''}`;
};

export const HISTORY_DAYS = 365;
export const tooOld = (t, now) => now - t > HISTORY_DAYS * 86400;
