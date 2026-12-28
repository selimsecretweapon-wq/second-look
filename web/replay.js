// The replay: the trade as a race to a finish line, drawn on canvas. The entry price
// splits the stage into the side that wins and the side that loses. Every price and
// time comes from the result file; nothing here decides a verdict.

const FONT = 'Rubik, system-ui, sans-serif';

// Playback in seconds: fast through the middle, slow into the line, freeze, then the twist.
const FAST = 1.6, SLOW = 1.3, FREEZE = 0.4, TWIST = 1.2; // the whole story in 4.5 seconds
const STAMP_AT = FAST + SLOW, TWIST_AT = STAMP_AT + FREEZE, TOTAL = TWIST_AT + TWIST;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => { const x = clamp(k, 0, 1); return x * x * (3 - 2 * x); };
const pad2 = (n) => String(n).padStart(2, '0');
const hms = (t) => {
  const d = new Date(Math.floor(t) * 1000);
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
};
const lastAt = (ticks, t) => {
  let lo = 0, hi = ticks.length - 1, found = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ticks[mid].t <= t) { found = ticks[mid]; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
};
const spell = (s) => {
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return [m ? `${m} min` : '', r || !m ? `${r} s` : ''].filter(Boolean).join(' ');
};

let sheet = null;   // shared by every replay on the page; the CSP allows no <style> elements
const CSS = `
.rp{font-family:${FONT}}
.rp canvas{display:block;width:100%;touch-action:pan-y;background:var(--panel,#fff)}
.rp-bar{display:flex;align-items:center;gap:12px;margin-top:8px}
.rp-bar button{font:600 15px ${FONT};min-width:92px;min-height:40px;padding:0 16px;border:0;border-radius:6px;background:var(--ink,#16203A);color:#fff;cursor:pointer}
.rp-bar input{flex:1;min-width:0;height:28px;margin:0;background:transparent;-webkit-appearance:none;appearance:none;cursor:pointer}
.rp-bar input::-webkit-slider-runnable-track{height:3px;background:var(--line,#CBD3DF);border-radius:2px}
.rp-bar input::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5.5px;border-radius:50%;background:var(--ink,#16203A)}
.rp-bar input::-moz-range-track{height:3px;background:var(--line,#CBD3DF)}
.rp-bar input::-moz-range-thumb{width:14px;height:14px;border:0;border-radius:50%;background:var(--ink,#16203A)}
.rp-bar button:focus-visible,.rp-bar input:focus-visible{outline:3px solid var(--price,#2456C7);outline-offset:2px}
`;

function colours(node) {
  const css = getComputedStyle(node);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  return {
    ink: v('--ink', '#16203A'), quiet: v('--ink-2', '#56617A'), panel: v('--panel', '#ffffff'),
    win: v('--right', '#1B7A48'), lose: v('--finish', '#C4123F'), client: v('--client', '#7A3FB0'),
    pale: '#AAB2C2',
  };
}

/* Time to x: straight lines between knots, so the seconds that matter can be stretched. */
function scaleX(knots, width) {
  const fix = [];
  for (const [t, f] of knots) {
    const last = fix[fix.length - 1];
    if (!last || (t > last[0] && f > last[1])) fix.push([t, f]);
  }
  const at = (v, from, to) => {
    let i = 1;
    while (i < fix.length - 1 && v > fix[i][from]) i++;
    const a = fix[i - 1], b = fix[i];
    return a[to] + ((v - a[from]) / (b[from] - a[from])) * (b[to] - a[to]);
  };
  return { x: (t) => at(t, 0, 1) * width, t: (x) => at(x / width, 1, 0) };
}

/* Price to y. The entry sits between 30% and 70% of the height. A difference that
   matters is never drawn closer to the entry line than `gap` pixels. */
function scaleY(entry, prices, keys, top, height, gap, margin = 20) {
  const up = Math.max(0, ...prices.map((p) => p - entry));
  const down = Math.max(0, ...prices.map((p) => entry - p));
  const share = up + down > 0 ? up / (up + down) : 0.5;
  const zero = clamp(margin + (height - 2 * margin) * share, height * 0.3, height * 0.7);
  const above = zero - margin, below = height - margin - zero;
  const fit = (a, b) => Math.min(a > 0 ? above / a : Infinity, b > 0 ? below / b : Infinity);
  let k = fit(up, down);
  if (!Number.isFinite(k)) k = 1;
  const small = Math.min(...keys.map(Math.abs).filter((d) => d > 1e-9));
  let size = (d) => d * k;
  if (Number.isFinite(small) && small * k < gap) {
    let k2 = Math.min(up > small ? (above - gap) / (up - small) : Infinity, down > small ? (below - gap) / (down - small) : Infinity);
    if (!Number.isFinite(k2)) k2 = 0;
    size = (d) => (d <= small ? (d / small) * gap : gap + (d - small) * k2);
  }
  return (p) => {
    const d = p - entry;
    return top + zero - Math.sign(d) * size(Math.abs(d));
  };
}

/* Label placement on a coarse grid: each cell knows how costly it is to cover. */
function placer(width, height) {
  const C = 4, cols = Math.ceil(width / C), rows = Math.ceil(height / C);
  const cost = new Float32Array(cols * rows);
  const sum = new Float32Array((cols + 1) * (rows + 1));
  let dirty = true;
  const add = (x, y, w, h, weight) => {
    for (let j = Math.max(0, Math.floor(y / C)); j < Math.min(rows, Math.ceil((y + h) / C)); j++) {
      for (let i = Math.max(0, Math.floor(x / C)); i < Math.min(cols, Math.ceil((x + w) / C)); i++) cost[j * cols + i] += weight;
    }
    dirty = true;
  };
  const line = (x0, y0, x1, y1, weight = 4, thick = 6) => {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / C));
    for (let i = 0; i <= n; i++) add(lerp(x0, x1, i / n) - thick / 2, lerp(y0, y1, i / n) - thick / 2, thick, thick, weight);
  };
  function place(w, h, ax, ay, bounds = [0, 0, width, height]) {
    if (dirty) {
      for (let j = 0; j < rows; j++) {
        let run = 0;
        for (let i = 0; i < cols; i++) {
          run += cost[j * cols + i];
          sum[(j + 1) * (cols + 1) + i + 1] = sum[j * (cols + 1) + i + 1] + run;
        }
      }
      dirty = false;
    }
    const [bx0, by0, bx1, by1] = bounds;
    const x0 = Math.max(3, bx0), y0 = Math.max(2, by0);
    const x1 = Math.max(x0, Math.min(width - 3, bx1) - w), y1 = Math.max(y0, Math.min(height - 2, by1) - h);
    let best = null;
    const xs = [], ys = [];
    for (let x = x0; x < x1; x += C) xs.push(x);
    for (let y = y0; y < y1; y += C) ys.push(y);
    xs.push(x1); ys.push(y1);
    for (const y of ys) {
      for (const x of xs) {
        const i0 = Math.max(0, Math.floor((x - 2) / C)), j0 = Math.max(0, Math.floor((y - 2) / C));
        const i1 = Math.min(cols, Math.ceil((x + w + 2) / C)), j1 = Math.min(rows, Math.ceil((y + h + 2) / C));
        const n = cols + 1;
        const covered = sum[j1 * n + i1] - sum[j0 * n + i1] - sum[j1 * n + i0] + sum[j0 * n + i0];
        const score = covered + 0.6 * Math.hypot(x + w / 2 - ax, y + h / 2 - ay);
        if (!best || score < best.score) best = { x, y, w, h, score };
      }
    }
    add(best.x, best.y, w, h, 200);
    return best;
  }
  return { add, line, place };
}

/* Seconds a time zone is ahead of GMT at a moment. */
function ahead(timeZone, t) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date(t * 1000)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - t;
  } catch { return null; }
}

/* With a timeZone every time on the picture is the client's own clock, otherwise GMT. */
export function createReplay(host, result, { autoplay = true, timeZone = null } = {}) {
  const replay = result && result.replay;
  if (!replay || !replay.ticks || !replay.entry || !replay.exit) return { play() {}, pause() {}, destroy() {} };

  const trade = result.trade || {};
  const scene = result.scene || 'plain';
  const { ticks, entry, exit } = replay;
  const end = replay.end_time;
  const start = replay.start_time || trade.start_time || entry.t - 1;
  const duration = end - start;
  const shiftBy = timeZone ? ahead(timeZone, start) : null;
  const local = (t) => t + (shiftBy || 0);
  const gmt = (t) => hms(local(t));
  const ZONE = shiftBy === null ? 'GMT' : 'your time';
  const fall = (replay.contract_type || trade.contract_type) === 'PUT';
  const winning = (p, from) => (fall ? +p < +from : +p > +from);
  const outcome = replay.outcome || (winning(exit.p, entry.p) ? 'won' : 'lost');
  const WORD = outcome === 'won' ? 'WON' : 'LOST';
  const raw = replay.record || {};
  const rec = {
    entry: raw.entry || (trade.recorded && { t: trade.recorded.entry_time, p: trade.recorded.entry_price }),
    exit: raw.exit || (trade.recorded && { t: trade.recorded.exit_time, p: trade.recorded.exit_price }),
    status: raw.status || trade.recorded?.status, paid: raw.paid ?? trade.recorded?.paid,
  };
  const side = (scene === 'wrong_hour' || scene === 'wrong_index') ? replay.client_window : null;
  const what = scene === 'delay' ? replay.what_if : null;
  const quoted = scene === 'after_end' ? replay.quoted : null;
  const lateExit = (scene === 'late_exit' || scene === 'early_exit') && rec.exit;
  const lateEntry = scene === 'late_entry' && rec.entry;
  const zooms = Boolean(lateExit || lateEntry || scene === 'tie');
  const slowSpan = clamp(duration * 0.15, 8, 60);
  const lastTick = ticks[ticks.length - 1].t;
  const tailEnd = Math.max(end + 8, Math.min(lastTick, end + 30));

  // What the client's own window did, by the same reading of the ticks.
  let other = null;
  if (side && side.ticks?.length) {
    const first = side.ticks.find((k) => k.t > side.start) || side.ticks[0];
    const last = lastAt(side.ticks, side.end) || side.ticks[side.ticks.length - 1];
    other = { entry: first, exit: last, word: +last.p > +first.p ? 'Rose' : +last.p < +first.p ? 'Fell' : 'Flat' };
  }

  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  const root = document.createElement('div');
  root.className = 'rp';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', sentence());
  const bar = document.createElement('div');
  bar.className = 'rp-bar';
  const button = document.createElement('button');
  button.type = 'button';
  const scrub = document.createElement('input');
  Object.assign(scrub, { type: 'range', min: '0', max: '1000', step: '1', value: '1000' });
  scrub.setAttribute('aria-label', 'Move through the replay');
  bar.append(button, scrub);
  root.append(canvas, bar);
  host.append(root);

  const C = colours(root);
  const g = canvas.getContext('2d');
  let W = 0, H = 0, ratio = 1;
  let L = null;               // precomputed geometry for this size
  let s = TOTAL;              // seconds into playback; TOTAL is the finished picture
  let playing = false, raf = 0, stamp = 0, visible = false, started = false, hover = null;

  function sentence() {
    const out = `${fall ? 'Fall' : 'Rise'} trade. It started at ${entry.p} and ended at ${exit.p} at ${gmt(end)} ${ZONE}, so it ${outcome}.`;
    if (lateExit) return `${out} The record used ${rec.exit.p} from ${gmt(rec.exit.t)}, which is ${exitGap().text}, and says ${rec.status}.`;
    if (lateEntry) return `${out} The record started from ${rec.entry.p}, a later price, and says ${rec.status}.`;
    if (scene === 'wrong_status') return `${out} The record says ${rec.status}.`;
    if (scene === 'underpaid') return `${out} It should pay ${trade.payout} and ${rec.paid} was paid.`;
    if (scene === 'tie') return `${out} The price ended where it started, and a tie does not win.`;
    if (scene === 'led_then_lost') return `${out} It was ahead for ${spell(replay.ahead_seconds)} of ${spell(duration)}, but only the end counts.`;
    if (quoted) return `${out} The price ${quoted.p} that was seen came ${quoted.seconds_after_end} seconds after the end.`;
    if (what) return `${out} It opened ${what.delay_seconds} seconds after the button was pressed. Opened then, it would have ${what.outcome}, which cannot be proven.`;
    if (side && other) {
      const where = scene === 'wrong_hour' ? `${side.apart} ${side.when}` : `on ${side.symbol_name}`;
      return `${out} The chart being looked at was ${where}, where the price ${other.word === 'Rose' ? 'rose' : other.word === 'Fell' ? 'fell' : 'did not change'}.`;
    }
    return out;
  }

  function exitGap() {
    const late = rec.exit.t > end;
    const seconds = late ? rec.exit.t - end : Math.max(1, exit.t - rec.exit.t);
    return { late, seconds, text: `${seconds} s too ${late ? 'late' : 'early'}` };
  }

  /* ---------- geometry, computed once per size ---------- */

  function knots(z, narrow) {
    const F = what && W < 330 ? 0.58 : narrow ? 0.66 : 0.73;
    let t0 = start - Math.max(2, duration * 0.04);
    const base = [[t0, 0.025], [end, F], [tailEnd, 0.965]];
    if (what) {
      t0 = what.start_time - Math.max(2, duration * 0.04);
      const span = narrow ? 0.22 : 0.13;
      return [[t0, 0.025], [what.start_time, 0.09], [start, 0.09 + span], [what.end_time, F - span], [end, F], [tailEnd, 0.965]];
    }
    if (quoted) {
      const q = end + Math.max(6, quoted.seconds_after_end * 1.7);
      return [[t0, 0.025], [end, F - 0.08], [q, F + 0.14], [Math.max(tailEnd, q + 4), 0.965]];
    }
    if (z === 0 || !zooms) return base;
    if (lateExit) {
      // Full zoom: the finish sits just past the middle, seconds are wide apart.
      const gap = exitGap().seconds;
      const span = Math.max(14, gap * (exitGap().late ? 3.2 : 1.9));
      const F1 = exitGap().late ? 0.5 : narrow ? 0.62 : 0.66;
      return [[end - span * F1, 0], [end + span * (1 - F1), 1]];
    }
    if (lateEntry) {
      const zb = rec.entry.t + 3;
      return [[Math.min(t0, start - 1.5), 0.025], [start, 0.1], [zb, narrow ? 0.44 : 0.4], [end, narrow ? F - 0.02 : F + 0.04], [tailEnd, 0.965]];
    }
    return [[end - 18, 0], [end + 10, 1]]; // tie: close enough to see the two heights are one
  }

  const font = (size, weight = 500) => `${weight} ${size}px ${FONT}`;
  const measure = (text, size, weight) => { g.font = font(size, weight); return Math.ceil(g.measureText(text).width); };

  /* A text label: white box, one or more lines. */
  function label(P, lines, ax, ay, colour, { bounds, size, weight = 500 } = {}) {
    const w = Math.max(...lines.map((t) => measure(t, size, weight))) + 12;
    const box = P.place(w, lines.length * (size + 4) + 6, ax, ay, bounds);
    return { ...box, lines, colour, size, weight };
  }

  function wrap(text, narrow) {
    if (!narrow) return [text];
    const cut = text.includes('. ') ? text.indexOf('. ') + 1 : text.includes(', ') ? text.indexOf(', ') + 1 : -1;
    return cut > 0 ? [text.slice(0, cut), text.slice(cut + 1)] : [text];
  }

  function stampBox(P, word, sub, ax, ay, colour, { bounds, big, kind = 'real' }) {
    const size = kind === 'real' ? big : kind === 'record' ? (big > 30 ? 17 : 14) : (big > 30 ? 22 : 15);
    const small = big > 30 ? 15 : 13;
    const w = Math.max(measure(word, size, 700), sub ? measure(sub, small, 500) : 0) + (kind === 'record' ? 20 : big > 30 ? 28 : 16);
    const h = size + (sub ? small + 8 : 0) + 16;
    const box = P.place(w, h, ax, ay, bounds);
    return { ...box, word, sub, colour, size, small, kind };
  }

  /* One lane: its ticks, scales and step path. */
  function makeLane({ ticks: list, x, top, height, entryTick, exitTick, keys, prices, gap, from, to, margin }) {
    const near = list.filter((k) => k.t >= from && k.t <= to).map((k) => +k.p);
    const y = scaleY(+entryTick.p, near.concat(prices), keys, top, height, gap, margin);
    return { ticks: list, x: x.x, inverse: x.t, y, top, height, entry: entryTick, exit: exitTick };
  }

  /* On a phone the two moments of a delayed trade are named above the plot, not on it. */
  const keyHeight = () => (what && W < 560 ? 48 : 0);

  function singleLayout(z) {
    const narrow = W < 560;
    const tall = H - keyHeight();
    const big = narrow ? (W < 330 ? 24 : 28) : 40, size = narrow ? 13 : 15;
    const below = scene === 'led_then_lost' ? 62 : 24;
    const plot = tall - below;
    const xs = scaleX(knots(z, narrow), W);
    const keys = [+exit.p - +entry.p];
    const prices = [+entry.p, +exit.p];
    if (lateExit) { keys.push(+rec.exit.p - +entry.p); prices.push(+rec.exit.p); }
    if (lateEntry) { keys.push(+rec.entry.p - +entry.p); prices.push(+rec.entry.p); }
    if (what) {
      keys.push(+what.entry.p - +entry.p, +what.exit.p - +entry.p, +what.exit.p - +what.entry.p);
      prices.push(+what.entry.p, +what.exit.p);
    }
    if (quoted) { keys.push(+quoted.p - +entry.p); prices.push(+quoted.p); }
    const t0 = xs.t(0);
    const lane = makeLane({
      ticks, x: xs, top: 0, height: plot, entryTick: entry, exitTick: exit, keys, prices, margin: z && lateExit ? 56 : 20,
      gap: z && zooms ? 30 : 16, from: t0, to: z && zooms && !lateEntry ? xs.t(W) : quoted ? tailEnd : what ? end + 4 : tailEnd,
    });
    const out = { narrow, big, size, lane, lanes: [lane], plot, labels: {}, stamps: {} };

    const P = placer(W, tall);
    const zeroY = lane.y(+entry.p), fx = lane.x(end), bx = fx, by = lane.y(+exit.p);
    P.add(0, plot, W, tall - plot, 1000);
    P.add(fx - 8, 0, 16, plot, 120);
    P.add(bx - 15, by - 15, 30, 30, 300);
    P.line(0, zeroY, W, zeroY, 8);
    trace(P, lane, t0, keyHeight() ? tailEnd : end);

    // The big words, set into each zone.
    const winTop = !fall;
    const words = [['WIN', winTop], ['LOSE', !winTop]].map(([word, onTop]) => {
      const zone = onTop ? zeroY : plot - zeroY;
      const fs = Math.round(clamp(zone * 0.5, 24, narrow ? 46 : 84));
      const w = measure(word, fs, 800);
      const yy = onTop ? 10 : plot - fs * 0.78 - 10;
      P.add(10, yy, w, fs * 0.8, 3);
      return { word, x: 12, y: yy, size: fs, colour: word === 'WIN' ? C.win : C.lose };
    });
    out.words = words;

    const winZone = winTop ? [0, 0, W, zeroY - 3] : [0, zeroY + 3, W, plot];
    const loseZone = winTop ? [0, zeroY + 3, W, plot] : [0, 0, W, zeroY - 3];
    const zone = outcome === 'won' ? winZone : loseZone;
    const opposite = outcome === 'won' ? loseZone : winZone;
    const away = zone === winZone ? (winTop ? -1 : 1) : (winTop ? 1 : -1);
    const tone = outcome === 'won' ? C.win : C.lose;

    // Fixed points of interest are blocked before any text is placed.
    if (lateExit) P.add(lane.x(rec.exit.t) - 11, lane.y(+rec.exit.p) - 11, 22, 22, 300);
    if (lateEntry) P.add(lane.x(rec.entry.t) - 11, lane.y(+rec.entry.p) - 11, 22, 22, 300);
    if (what) {
      P.add(lane.x(what.start_time) - 4, 0, 8, plot, 40);
      P.add(lane.x(start) - 3, 0, 6, plot, 40);
    }
    if (quoted) P.add(lane.x(quoted.t) - 14, lane.y(+quoted.p) - 14, 28, 28, 300);
    P.add(lane.x(entry.t) - 8, lane.y(+entry.p) - 8, 16, 16, 300);

    out.stamps.real = stampBox(P, WORD, `Out ${exit.p}`, fx + (narrow ? 54 : 90), by + away * (narrow ? 58 : 76), tone, { bounds: zone, big });

    if (scene === 'wrong_status' && rec.status) {
      const r = out.stamps.real;
      out.stamps.record = stampBox(P, `Record says ${String(rec.status).toUpperCase()}`, null,
        narrow ? r.x + r.w / 2 - 20 : r.x - 100, narrow ? r.y + r.h + 22 : r.y + r.h / 2, C.quiet, { bounds: zone, big, kind: 'record' });
    }

    if (scene === 'underpaid') {
      const fs = narrow ? 13 : 15, w = narrow ? 164 : 250, row = fs + 22;
      const box = P.place(w, row * 2 + 14, lane.x(end) - w * 0.75, (opposite[1] + opposite[3]) / 2, opposite);
      out.money = {
        ...box, size: fs, row,
        bars: [[`Should pay ${trade.payout}`, w - 20, C.win], [`Paid ${rec.paid}`, (w - 20) * clamp(+rec.paid / +trade.payout, 0, 1), C.lose]],
      };
    }

    out.labels.end = label(P, [`End ${gmt(end)} ${ZONE}`], fx, away < 0 ? plot - 16 : 16, C.ink, { size, weight: 600, bounds: away < 0 ? [0, plot - 46, W, plot] : [0, 0, W, 46] });
    out.labels.entry = label(P, [`In ${entry.p}`], lane.x(entry.t) + (narrow ? 36 : 56), zeroY + (winning(exit.p, entry.p) === fall ? -18 : 18), C.ink, {
      size, weight: 600, bounds: [0, zeroY - 46, Math.max(130, lane.x(entry.t) + 140), zeroY + 46],
    });
    if (what && narrow) {
      // Between the two upright lines, on the side of the entry line the price had not reached yet.
      const from = lane.x(what.start_time) + 4, to = lane.x(start) - 4;
      const up = +what.entry.p <= +entry.p;
      const lines = measure(`In ${entry.p}`, size, 600) + 12 <= to - from ? [`In ${entry.p}`] : ['In', entry.p];
      out.labels.entry = label(P, lines, (from + to) / 2, zeroY + (up ? -28 : 28), C.ink, {
        size, weight: 600, bounds: up ? [from, zeroY - 52, to, zeroY - 4] : [from, zeroY + 4, to, zeroY + 52],
      });
      // Beside the finish line, where no price has been drawn.
      const x = fx + 10;
      out.labels.end = label(P, [`End ${gmt(end)}`, ZONE], W, away < 0 ? plot - 24 : 24, C.ink, {
        size, weight: 600, bounds: away < 0 ? [x, plot - 70, W, plot] : [x, 0, W, 70],
      });
    }

    if (lateExit && z) {
      const gapInfo = exitGap();
      const a = lane.x(gapInfo.late ? end : rec.exit.t), b = lane.x(gapInfo.late ? rec.exit.t : exit.t);
      const ry = lane.y(+rec.exit.p);
      const dir = ry > zeroY ? 1 : -1;
      const yy = clamp(ry + dir * 26, 14, plot - 14);
      out.bracket = { a: Math.min(a, b), b: Math.max(a, b), y: yy, from: ry };
      P.line(out.bracket.a, yy, out.bracket.b, yy, 100, 10);
      out.labels.gap = label(P, [gapInfo.text], gapInfo.late ? Math.max(a, b) + 60 : (a + b) / 2, gapInfo.late ? yy - dir * 12 : yy + dir * 20, C.ink,
        { size: size + 2, weight: 700, bounds: [0, yy - 36, W, yy + 36] });
    }
    if ((lateExit || lateEntry) && z && rec.status) {
      const at = lateExit ? rec.exit : rec.entry;
      out.stamps.record = stampBox(P, `Record says ${String(rec.status).toUpperCase()}`, null,
        lane.x(at.t) + (lateEntry ? 60 : lane.x(at.t) > W * 0.4 ? -120 : 120), lane.y(+at.p) + (lateEntry ? (lane.y(+at.p) > zeroY ? 60 : -60) : 0), C.quiet, { big, kind: 'record' });
    }
    if (lateEntry && z) {
      const late = rec.entry.t - entry.t;
      const ry = lane.y(+rec.entry.p);
      out.labels.gap = label(P, [`${late} s too late`], lane.x(rec.entry.t) + 60, ry, C.ink, { size: size + 2, weight: 700, bounds: [lane.x(rec.entry.t) + 12, ry - 30, lane.x(rec.entry.t) + 150, ry + 30] });
    }
    if (scene === 'tie') {
      out.labels.tie = label(P, wrap('Same price. A tie does not win.', narrow), fx - (narrow ? 90 : 160), zeroY + (zone[1] > zeroY ? 1 : -1) * 34, C.ink, { size: size + 2, weight: 700 });
    }
    if (what && !narrow) {
      const beside = (lines, t, y, colour) => {
        const x = lane.x(t) + 4;
        return label(P, lines, x + 60, y, colour, { size, weight: 700, bounds: [x, 0, x + Math.max(...lines.map((l) => measure(l, size, 700))) + 16, plot] });
      };
      out.labels.pressed = beside(['You say you pressed here'], what.start_time, away < 0 ? plot - 22 : 22, C.client);
      out.labels.opened = beside([`It opened ${what.delay_seconds} s later`], start, away < 0 ? plot - 58 : 58, C.ink);
    }
    if (quoted) {
      const up = lane.y(+quoted.p) < zeroY;
      out.labels.saw = label(P, wrap(`You saw this, ${quoted.seconds_after_end} s after the end`, narrow), lane.x(quoted.t) + 10, lane.y(+quoted.p) + (up ? -38 : 38), C.client, { size, weight: 700 });
    }
    if (scene === 'led_then_lost' && replay.ahead_seconds !== undefined) {
      out.ahead = `Ahead for ${spell(replay.ahead_seconds)} of ${spell(duration)}`;
    }

    // Two time labels along the bottom.
    const times = [];
    const first = what ? what.start_time : start;
    const marks = t0 > start ? [Math.round(xs.t(W * 0.1)), Math.round(xs.t(W * 0.9))] : [first, Math.round((first + end) / 2)];
    for (const t of marks) {
      const w = measure(gmt(t), 13, 400), tx = clamp(lane.x(t) - w / 2, 3, W - w - 3);
      if (!times.length || tx > times[0].x + times[0].w + 24) times.push({ x: tx, w, text: gmt(t) });
    }
    out.times = times;
    return out;
  }

  function laneLayout() {
    const narrow = W < 560;
    const big = narrow ? 24 : 34, size = narrow ? 13 : 15;
    const head = 40, gapY = 10;
    const plot = Math.floor((H - 2 * head - gapY) / 2);
    const F = narrow ? 0.7 : 0.76;
    const afterTop = Math.min(30, lastTick - end);
    const make = (offset) => {
      const t0 = start + offset, e = end + offset, len = duration;
      return scaleX([[t0 - Math.max(2, len * 0.04), 0.025], [e, F], [e + Math.max(8, afterTop), 0.965]], W);
    };
    const offset = side.start - start;
    const P = placer(W, H);
    const top = makeLane({
      ticks, x: make(0), top: head, height: plot, entryTick: entry, exitTick: exit,
      keys: [+exit.p - +entry.p], prices: [+entry.p, +exit.p], gap: 16, from: start - 8, to: end + 30,
    });
    const quotes = side.quoted || [];
    const bottom = makeLane({
      ticks: side.ticks, x: make(offset), top: 2 * head + plot + gapY, height: plot, entryTick: other.entry, exitTick: other.exit,
      keys: [+other.exit.p - +other.entry.p], prices: [+other.entry.p, +other.exit.p, ...quotes.map((q) => +q.p)],
      gap: 16, from: side.start - 8, to: side.end + 30,
    });
    const lanes = [top, bottom];
    const out = { narrow, big, size, lanes, lane: top, plot, labels: {}, stamps: {}, head, quotes };
    const fx = top.x(end);
    out.words = [];
    for (const lane of lanes) {
      const zeroY = lane.y(+lane.entry.p);
      P.add(0, lane.top - head, W, head, 1000);
      P.add(fx - 8, lane.top, 16, plot, 120);
      P.add(fx - 14, lane.y(+lane.exit.p) - 14, 28, 28, 300);
      P.add(lane.x(lane.entry.t) - 8, zeroY - 8, 16, 16, 200);
      P.line(0, zeroY, W, zeroY, 8);
      trace(P, lane, lane.inverse(0), lane === top ? end : side.end);
    }
    for (const q of quotes) P.add(bottom.x(q.t) - 11, bottom.y(+q.p) - 11, 22, 22, 300);

    const zeroY = top.y(+entry.p), winTop = !fall;
    for (const [word, onTop] of [['WIN', winTop], ['LOSE', !winTop]]) {
      const zone = onTop ? zeroY - top.top : top.top + plot - zeroY;
      const fs = Math.round(clamp(zone * 0.55, 20, narrow ? 34 : 56));
      const yy = onTop ? top.top + 8 : top.top + plot - fs * 0.78 - 8;
      P.add(10, yy, measure(word, fs, 800), fs * 0.8, 3);
      out.words.push({ word, x: 12, y: yy, size: fs, colour: word === 'WIN' ? C.win : C.lose });
    }
    const zoneOf = (lane, above) => {
      const z = lane.y(+lane.entry.p);
      return above ? [0, lane.top, W, z - 2] : [0, z + 2, W, lane.top + plot];
    };
    const realAbove = (outcome === 'won') === winTop;
    out.stamps.real = stampBox(P, WORD, `Out ${exit.p}`, fx + (narrow ? 52 : 90), top.y(+exit.p) + (realAbove ? -44 : 44), outcome === 'won' ? C.win : C.lose, { bounds: zoneOf(top, realAbove), big });
    const rose = other.word === 'Rose';
    out.stamps.other = stampBox(P, `This one ${other.word === 'Rose' ? 'rose' : other.word === 'Fell' ? 'fell' : 'stayed level'}`, null, fx + (narrow ? 52 : 90), bottom.y(+other.exit.p) + (rose ? -36 : 36), C.client, { bounds: [0, bottom.top, W, bottom.top + plot], big, kind: 'ghost' });
    out.labels.entry = label(P, [`In ${entry.p}`], top.x(entry.t) + (narrow ? 36 : 56), zeroY + (realAbove ? 18 : -18), C.ink, { size, weight: 600, bounds: [0, top.top, W, top.top + plot] });
    out.quoteLabels = quotes.map((q) => {
      const up = bottom.y(+q.p) < bottom.y(+other.entry.p);
      return label(P, [q.p], bottom.x(q.t), bottom.y(+q.p) + (up ? -24 : 24), C.client, { size, weight: 700, bounds: [0, bottom.top, W, bottom.top + plot] });
    });
    const where = scene === 'wrong_hour' ? `${side.apart} ${side.when}` : side.symbol_name;
    out.titles = [
      { y: 0, text: 'Your trade', sub: scene === 'wrong_hour' ? `${gmt(start)} ${ZONE}` : `${trade.symbol_name || ''}`, clock: start, colour: C.ink },
      { y: plot + head + gapY, text: `What you were looking at, ${where}`, sub: scene === 'wrong_hour' ? `${gmt(side.start)} ${ZONE}` : '', clock: side.start, colour: C.client },
    ];
    out.times = [];
    return out;
  }

  /* Marks the price line as busy, so labels keep off it. */
  function trace(P, lane, from, to) {
    let px = null, py = null;
    for (const k of lane.ticks) {
      if (k.t < from || k.t > to) continue;
      const x = lane.x(k.t), y = lane.y(+k.p);
      if (px !== null) { P.line(px, py, x, py, 3); P.line(x, py, x, y, 3); }
      px = x; py = y;
    }
    if (px !== null && px < lane.x(end)) P.line(px, py, lane.x(end), py, 3);
  }

  function layout() {
    if (side && other) return [laneLayout()];
    return zooms ? [singleLayout(0), singleLayout(1)] : [singleLayout(1)];
  }

  /* Geometry between the whole-race view and the stretched view. */
  function view(z) {
    if (L.length === 1) return L[0];
    if (z <= 0) return L[0];
    if (z >= 1) return L[1];
    const [a, b] = L;
    const mix = (p, q) => (p && q ? { ...q, x: lerp(p.x, q.x, z), y: lerp(p.y, q.y, z) } : q);
    const lane = { ...b.lane, inverse: a.lane.inverse, x: (t) => lerp(a.lane.x(t), b.lane.x(t), z), y: (p) => lerp(a.lane.y(p), b.lane.y(p), z) };
    const labels = {}, stamps = {};
    for (const key of Object.keys(b.labels)) labels[key] = mix(a.labels[key], b.labels[key]);
    for (const key of Object.keys(b.stamps)) stamps[key] = mix(a.stamps[key], b.stamps[key]);
    return { ...b, lane, lanes: [lane], labels, stamps, words: b.words.map((w, i) => mix(a.words[i], w)), times: z < 0.5 ? a.times : b.times };
  }

  /* ---------- drawing ---------- */

  function tradeTime(sec) {
    const from = L[0].lane.inverse(0);
    const slowFrom = Math.max(start, end - slowSpan);
    if (sec <= FAST) return lerp(from, slowFrom, sec / FAST);
    if (sec < STAMP_AT) return lerp(slowFrom, end, 1 - (1 - (sec - FAST) / SLOW) ** 1.8);
    return end;
  }

  function rect(x, y, w, h, r = 4) {
    g.beginPath();
    if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h);
  }
  function segment(x0, y0, x1, y1, colour, width, dash) {
    g.strokeStyle = colour; g.lineWidth = width; g.setLineDash(dash || []);
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.setLineDash([]);
  }
  function circle(x, y, r, fill, stroke, width = 2) {
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.stroke(); }
  }
  function write(text, x, y, colour, size, weight, align = 'left', base = 'top') {
    g.font = font(size, weight); g.fillStyle = colour; g.textAlign = align; g.textBaseline = base;
    g.fillText(text, x, y);
  }

  function drawLabel(l, alpha = 1) {
    if (!l || alpha <= 0) return;
    g.globalAlpha = alpha;
    g.fillStyle = C.panel; rect(l.x, l.y, l.w, l.h); g.fill();
    l.lines.forEach((t, i) => write(t, l.x + l.w / 2, l.y + 3 + i * (l.size + 4) + (l.size + 4) / 2, l.colour, l.size, l.weight, 'center', 'middle'));
    g.globalAlpha = 1;
  }

  function drawStamp(st, age) {
    if (!st || age <= 0) return;
    const k = clamp(age / 0.25, 0, 1);
    g.save();
    g.globalAlpha = k;
    g.translate(st.x + st.w / 2, st.y + st.h / 2);
    g.scale(lerp(1.35, 1, ease(k)), lerp(1.35, 1, ease(k)));
    if (st.kind === 'real') g.rotate(-0.045);
    const x = -st.w / 2, y = -st.h / 2;
    g.fillStyle = C.panel; rect(x, y, st.w, st.h, 6); g.fill();
    g.strokeStyle = st.colour; g.lineWidth = st.kind === 'real' ? 4 : 2;
    if (st.kind === 'ghost') g.setLineDash([6, 4]);
    rect(x, y, st.w, st.h, 6); g.stroke(); g.setLineDash([]);
    write(st.word, 0, y + 8 + st.size / 2, st.colour, st.size, 700, 'center', 'middle');
    if (st.sub) write(st.sub, 0, y + st.size + 14 + st.small / 2, C.ink, st.small, 600, 'center', 'middle');
    if (st.kind === 'record') segment(x + 5, y + st.h - 6, x + st.w - 5, y + 6, st.colour, 2);
    g.restore();
  }

  /* Step line from one trade time to another. */
  function path(lane, from, to, colour, width) {
    const before = lastAt(lane.ticks, from);
    g.beginPath();
    let y = null;
    if (before) { y = lane.y(+before.p); g.moveTo(lane.x(from), y); }
    for (const k of lane.ticks) {
      if (k.t <= from) continue;
      if (k.t > to) break;
      const x = lane.x(k.t), next = lane.y(+k.p);
      if (y === null) g.moveTo(x, next);
      else { g.lineTo(x, y); g.lineTo(x, next); }
      y = next;
    }
    if (y === null) return;
    const last = lane.ticks[lane.ticks.length - 1].t;
    g.lineTo(lane.x(Math.min(to, Math.max(last, end))), y);
    g.strokeStyle = colour; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash([]);
    g.stroke();
  }

  function flag(x, top, height) {
    const q = 6;
    g.fillStyle = '#fff'; g.fillRect(x - q, top, 2 * q, height);
    g.fillStyle = C.ink;
    for (let i = 0; i * q < height; i++) g.fillRect(x - q + (i % 2) * q, top + i * q, q, Math.min(q, height - i * q));
    g.strokeStyle = C.ink; g.lineWidth = 1; g.strokeRect(x - q, top - 1, 2 * q, height + 2);
  }

  function zones(lane) {
    const zeroY = lane.y(+lane.entry.p), bottom = lane.top + lane.height;
    const greenTop = !fall;
    g.globalAlpha = 0.12;
    g.fillStyle = greenTop ? C.win : C.lose; g.fillRect(0, lane.top, W, zeroY - lane.top);
    g.globalAlpha = greenTop ? 0.1 : 0.12;
    g.fillStyle = greenTop ? C.lose : C.win; g.fillRect(0, zeroY, W, bottom - zeroY);
    g.globalAlpha = 1;
  }

  /* One lane: zones, entry line, finish, price and ball. */
  function drawLane(v, lane, T, shift, after, theirs) {
    const zeroY = lane.y(+lane.entry.p), fx = lane.x(end + shift);
    zones(lane);
    if (!theirs) {
      g.globalAlpha = 0.2;
      for (const w of v.words) write(w.word, w.x, w.y - w.size * 0.1, w.colour, w.size, 800);
      g.globalAlpha = 1;
    }
    g.save();
    g.beginPath(); g.rect(0, lane.top, W, lane.height); g.clip();
    segment(0, zeroY, W, zeroY, theirs ? C.client : C.ink, 2);
    flag(fx, lane.top, lane.height);

    const now = T + shift;
    path(lane, lane.inverse(0), Math.min(now, lane.entry.t), C.pale, 1.5);
    if (now > lane.entry.t) path(lane, lane.entry.t, now, theirs ? C.client : C.ink, v.narrow ? 2.5 : 3);
    if (after > end) path(lane, end + shift, after + shift, C.pale, 2);
    if (now >= lane.entry.t) circle(lane.x(lane.entry.t), zeroY, 5, theirs ? C.client : C.ink, C.panel, 2);
    g.restore();

    const tick = T >= end ? lane.exit : lastAt(lane.ticks, now) || lane.ticks[0];
    const x = lane.x(now), y = lane.y(+tick.p);
    const tone = theirs ? C.client : now < lane.entry.t ? C.quiet : winning(tick.p, lane.entry.p) ? C.win : C.lose;
    return { x, y, tone, fx };
  }

  function ball(b) { circle(b.x, b.y, 9.5, b.tone, C.panel, 2.5); }

  function pulse(b, sec) {
    const k = (sec - STAMP_AT) / 0.7;
    if (k <= 0 || k >= 1) return;
    g.globalAlpha = 1 - k;
    circle(b.x, b.y, 10 + 30 * ease(k), null, b.tone, 3);
    g.globalAlpha = 1;
  }

  function draw() {
    if (!L) return;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, W, H);
    const key = keyHeight();
    if (key) {
      drawKey();
      g.translate(0, key); // everything else is the plot, below the key
    }
    const twist = clamp((s - TWIST_AT) / TWIST, 0, 1);
    const z = zooms ? ease(twist / 0.6) : 1;
    const v = view(z);
    const T = tradeTime(s);
    const done = s >= STAMP_AT;
    const age = s - STAMP_AT;
    // After the line: the prices that no longer count.
    const tailTo = v.lane.inverse(W);
    const after = done ? lerp(end, Math.min(tailEnd, tailTo), clamp((s - STAMP_AT - 0.15) / 1.1, 0, 1)) : end;
    const twisted = (from, span = 0.3) => clamp((twist - from) / span, 0, 1);

    if (v.lanes.length === 2) return drawLanes(v, T, after, done, age, twisted);

    const lane = v.lane;
    const b = drawLane(v, lane, T, 0, after, false);
    const zeroY = lane.y(+entry.p);

    if (lateEntry && z > 0) {
      const ry = lane.y(+rec.entry.p), rx = lane.x(rec.entry.t);
      g.globalAlpha = z;
      segment(0, ry, W, ry, C.quiet, 1.5, [7, 5]);
      g.fillStyle = C.panel; g.strokeStyle = C.ink; g.lineWidth = 2.5;
      g.fillRect(rx - 7, ry - 7, 14, 14); g.strokeRect(rx - 7, ry - 7, 14, 14);
      g.globalAlpha = 1;
    }

    if (what) {
      const wx = lane.x(what.start_time);
      if (T >= what.start_time) segment(wx, 0, wx, lane.height, C.client, 3);
      if (T >= start) segment(lane.x(start), 0, lane.x(start), lane.height, C.ink, 1.5);
    }

    ball(b);
    pulse(b, s);

    if (scene === 'led_then_lost') {
      const yy = lane.height + 6, stop = Math.min(T, end);
      g.fillStyle = '#E4E8EF'; g.fillRect(lane.x(entry.t), yy, lane.x(end) - lane.x(entry.t), 12);
      const inside = ticks.filter((k) => k.t >= entry.t && k.t <= stop);
      inside.forEach((k, i) => {
        const x0 = lane.x(k.t), x1 = lane.x(i + 1 < inside.length ? inside[i + 1].t : stop);
        g.fillStyle = winning(k.p, entry.p) ? C.win : C.lose;
        g.fillRect(x0, yy, x1 - x0 + 0.6, 12);
      });
      if (v.ahead) {
        g.globalAlpha = done ? 1 : 0;
        const half = measure(v.ahead, v.size + 1, 700) / 2 + 4;
        write(v.ahead, clamp((lane.x(entry.t) + lane.x(end)) / 2, half, W - half), yy + 26, C.ink, v.size + 1, 700, 'center', 'middle');
        g.globalAlpha = 1;
      }
    }

    if (lateExit && z > 0) {
      const rx = lane.x(rec.exit.t), ry = lane.y(+rec.exit.p);
      g.globalAlpha = z;
      g.strokeStyle = C.ink; g.lineWidth = 2.5;
      g.strokeRect(rx - 8, ry - 8, 16, 16);
      if (v.bracket && z >= 1) {
        const { a, b: bb, y } = v.bracket;
        segment(a, y, bb, y, C.ink, 2.5);
        segment(a, y - 7, a, y + 7, C.ink, 2.5);
        segment(bb, y - 7, bb, y + 7, C.ink, 2.5);
      }
      g.globalAlpha = 1;
    }

    if (quoted && after >= quoted.t) {
      const qx = lane.x(quoted.t), qy = lane.y(+quoted.p);
      circle(qx, qy, 4, C.client, null);
      circle(qx, qy, 11, null, C.client, 3);
    }

    const present = (t) => (T >= t ? 1 : 0);
    drawLabel(v.labels.entry, present(entry.t));
    drawLabel(v.labels.end);
    if (what) {
      drawLabel(v.labels.pressed, present(what.start_time));
      drawLabel(v.labels.opened, present(start));
    }
    if (done) drawStamp(v.stamps.real, age);
    drawLabel(v.labels.gap, twisted(0.6));
    if (v.stamps.record) drawStamp(v.stamps.record, (twist - (zooms ? 0.65 : 0.1)) * TWIST);
    drawLabel(v.labels.tie, twisted(0.4));
    if (v.stamps.ghost) drawStamp(v.stamps.ghost, (twist - 0.2) * TWIST);
    if (quoted) drawLabel(v.labels.saw, after >= quoted.t ? twisted(0.1) : 0);
    if (v.money) drawMoney(v.money, twisted(0.05, 0.25), twisted(0.2, 0.7));

    for (const t of v.times) write(t.text, t.x, H - key - 4, C.quiet, 13, 400, 'left', 'bottom');
    drawHover(v);
    return undefined;
  }

  function drawKey() {
    [[`You say you pressed, ${gmt(what.start_time)}`, C.client], [`It opened, ${what.delay_seconds} s later`, C.ink]].forEach(([text, colour], i) => {
      g.fillStyle = colour;
      g.fillRect(4, 3 + i * 21, 4, 15);
      write(text, 16, 11 + i * 21, colour, 14, 600, 'left', 'middle');
    });
  }

  function drawMoney(m, alpha, grow) {
    if (alpha <= 0) return;
    g.globalAlpha = alpha;
    g.fillStyle = C.panel; rect(m.x, m.y, m.w, m.h, 6); g.fill();
    m.bars.forEach(([text, length, colour], i) => {
      const y = m.y + 8 + i * m.row;
      write(text, m.x + 10, y, C.ink, m.size + 1, 700);
      g.fillStyle = colour;
      g.fillRect(m.x + 10, y + m.size + 6, length * ease(grow), 10);
    });
    // The part that was not paid.
    if (grow >= 1) {
      const [, full] = m.bars[0], [, got] = m.bars[1];
      g.strokeStyle = C.lose; g.lineWidth = 1.5; g.setLineDash([4, 3]);
      g.strokeRect(m.x + 10 + got + 2, m.y + 8 + m.row + m.size + 6.5, full - got - 2, 9);
      g.setLineDash([]);
    }
    g.globalAlpha = 1;
  }

  function clockFace(x, y, t, colour) {
    const d = new Date(local(t) * 1000);
    const h = (d.getUTCHours() % 12) + d.getUTCMinutes() / 60, m = d.getUTCMinutes();
    circle(x, y, 15, C.panel, colour, 2.5);
    const hand = (turn, len, width) => {
      const a = turn * Math.PI * 2 - Math.PI / 2;
      segment(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, colour, width);
    };
    g.lineCap = 'round';
    hand(h / 12, 7.5, 3);
    hand(m / 60, 11.5, 1.8);
  }

  function drawLanes(v, T, after, done, age, twisted) {
    const [top, bottom] = v.lanes;
    const offset = side.start - start;
    const a = drawLane(v, top, T, 0, after, false);
    const b = drawLane(v, bottom, T, offset, after, true);
    for (const title of v.titles) {
      const withClock = scene === 'wrong_hour';
      const x = withClock ? 44 : 6;
      if (withClock) clockFace(20, title.y + 20, title.clock, title.colour);
      const size = v.narrow ? 13 : 16;
      let text = title.text;
      while (measure(text, size, 700) > W - x - 4 && text.length > 12) text = `${text.slice(0, -4)}...`;
      write(text, x, title.y + (title.sub ? 5 : 12), title.colour, size, 700);
      if (title.sub) write(title.sub, x, title.y + size + 9, title.colour, v.narrow ? 13 : 14, 500);
    }
    for (const q of v.quotes) {
      if (T + offset < q.t && !done) continue;
      const qx = bottom.x(q.t), qy = bottom.y(+q.p);
      circle(qx, qy, 3.5, C.client, null);
      circle(qx, qy, 10, null, C.client, 2.5);
    }
    ball(a); ball(b);
    pulse(a, s); pulse(b, s);
    drawLabel(v.labels.entry, T >= entry.t ? 1 : 0);
    v.quoteLabels.forEach((l, i) => drawLabel(l, done || T + offset >= v.quotes[i].t ? 1 : 0));
    if (done) {
      drawStamp(v.stamps.real, age);
      drawStamp(v.stamps.other, age - 0.2);
    }
    // Lines that tie each quoted price to the lane it came from.
    const ring = twisted(0.1, 0.6);
    if (ring > 0 && ring < 1) {
      g.globalAlpha = 1 - ring;
      for (const q of v.quotes) circle(bottom.x(q.t), bottom.y(+q.p), 10 + 22 * ring, null, C.client, 2.5);
      g.globalAlpha = 1;
    }
    drawHover(v);
    return undefined;
  }

  function drawHover(v) {
    if (!hover || playing) return;
    const at = { x: hover.x, y: hover.y - keyHeight() };
    const lane = v.lanes.find((l) => at.y >= l.top && at.y <= l.top + l.height);
    if (!lane) return;
    const t = lane.inverse(at.x);
    const k = lastAt(lane.ticks, t);
    if (!k) return;
    const x = lane.x(Math.max(k.t, lane.inverse(0))), y = lane.y(+k.p);
    circle(x, y, 5, C.panel, C.ink, 2);
    const text = `${gmt(k.t)}  ${k.p}`;
    const w = measure(text, 13, 500) + 12;
    const bx = clamp(x - w / 2, 2, W - w - 2), by = clamp(y - 34, lane.top + 2, lane.top + lane.height - 24);
    g.fillStyle = C.ink; rect(bx, by, w, 22); g.fill();
    write(text, bx + 6, by + 11, '#fff', 13, 500, 'left', 'middle');
  }

  /* ---------- playback ---------- */

  function sync() {
    button.textContent = playing ? 'Pause' : s >= TOTAL && started ? 'Replay' : 'Play';
    scrub.value = String(Math.round((s / TOTAL) * 1000));
  }

  function frame(now) {
    raf = 0;
    if (!playing) return;
    s = Math.min(TOTAL, s + (stamp ? Math.min(0.1, (now - stamp) / 1000) : 0));
    stamp = now;
    if (s >= TOTAL) playing = false;
    draw();
    sync();
    run();
  }
  function run() {
    if (playing && visible && !document.hidden && !raf) raf = requestAnimationFrame(frame);
  }
  function halt() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0; stamp = 0;
  }
  function play() {
    if (s >= TOTAL) s = 0;
    playing = true; started = true; stamp = 0; hover = null;
    draw(); sync(); run();
  }
  function pause() {
    playing = false; halt(); draw(); sync();
  }

  button.addEventListener('click', () => (playing ? pause() : play()));
  scrub.addEventListener('input', () => {
    playing = false; started = true; halt();
    s = (Number(scrub.value) / 1000) * TOTAL;
    draw(); sync();
  });
  const point = (e) => { hover = { x: e.offsetX, y: e.offsetY }; if (!playing) draw(); };
  canvas.addEventListener('pointermove', point);
  canvas.addEventListener('pointerdown', point);
  canvas.addEventListener('pointerleave', () => { hover = null; if (!playing) draw(); });

  /* Width comes from the host. On a wide screen a host that is stretched taller than
     the default (a grid or flex column) is filled, up to 760px. */
  function resize() {
    const w = Math.round(root.clientWidth);
    if (!w) return;
    const narrow = w < 560;
    const base = side && other ? (narrow ? 500 : 540) : narrow ? (what ? 428 : 380) : 420;
    let h = base;
    if (!narrow) {
      // Measured with the canvas at its default, so our own height cannot feed back.
      canvas.style.height = `${base}px`;
      const box = getComputedStyle(host);
      const room = host.clientHeight - parseFloat(box.paddingTop) - parseFloat(box.paddingBottom);
      const rest = root.getBoundingClientRect().bottom - host.getBoundingClientRect().top - parseFloat(box.paddingTop) - base;
      h = clamp(Math.floor(room - rest), base, 760);
    }
    canvas.style.height = `${h}px`;
    const r = window.devicePixelRatio || 1;
    if (w === W && h === H && r === ratio && L) return;
    W = w; H = h; ratio = r;
    canvas.width = Math.round(W * ratio);
    canvas.height = Math.round(H * ratio);
    L = layout();
    draw();
  }

  const onHidden = () => { if (document.hidden) halt(); else run(); };
  document.addEventListener('visibilitychange', onHidden);
  const sizes = new ResizeObserver(() => resize());
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seen = new IntersectionObserver((entries) => {
    const item = entries[entries.length - 1];
    visible = item.isIntersecting;
    if (!visible) { halt(); return; }
    if (autoplay && !still && !started && item.intersectionRatio >= 0.5) play();
    else run();
  }, { threshold: [0, 0.5] });

  resize();
  sizes.observe(root);
  sizes.observe(host);
  seen.observe(canvas);
  sync();
  // Canvas text needs the font in memory before it can be measured.
  document.fonts?.load(`700 16px Rubik`).then(() => document.fonts.ready).then(() => { if (root.isConnected) { L = null; resize(); } }).catch(() => {});

  return {
    play,
    pause,
    destroy() {
      playing = false; halt();
      sizes.disconnect(); seen.disconnect();
      document.removeEventListener('visibilitychange', onHidden);
      root.remove();
    },
  };
}
