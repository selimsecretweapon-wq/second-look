// The replay: a photo finish drawn on canvas. The end time is the finish line and
// what counts is the last price at or before it. Every price and time shown comes
// from the result file; nothing here decides a verdict.

const C = { ink: '#16203A', ink2: '#56617A', line: '#CBD3DF', price: '#2456C7', finish: '#C4123F', client: '#7A3FB0', right: '#1B7A48' };
const FONT = 'Rubik, system-ui, sans-serif';

// Playback in seconds: cruise, slow motion into the line, freeze, then what came after.
const CRUISE = 7.4, SLOW = 3.4, FREEZE = 0.8, AFTER = 0.6;
const TOTAL = CRUISE + SLOW + FREEZE + AFTER;
const SLOW_SPAN = 10; // trade seconds shown in slow motion

const pad = (n) => String(n).padStart(2, '0');
export function gmt(t, seconds = true) {
  const d = new Date(Math.floor(t) * 1000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? `:${pad(d.getUTCSeconds())}` : ''}`;
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (k) => { const x = clamp(k, 0, 1); return x * x * (3 - 2 * x); };
const lastAt = (ticks, t) => {
  let found = null;
  for (const tick of ticks) { if (tick.t > t) break; found = tick; }
  return found;
};

function niceStep(span, count) {
  const raw = span / count;
  const unit = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * unit).find((s) => s >= raw);
}

function prepare(canvas, height) {
  const width = canvas.clientWidth;
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.height = `${height}px`;
  }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  return { g, width };
}

/* Scales, grid and axes shared by both tracks. */
function frame(g, width, height, { t0, t1, prices, decimals, top = 30, clockShift = 0, spare = 0.16 }) {
  const bottom = 26;
  let lo = Math.min(...prices), hi = Math.max(...prices);
  if (hi === lo) { hi += 1; lo -= 1; }
  const room = (hi - lo) * spare;
  lo -= room; hi += room;
  g.font = `14px ${FONT}`;
  const right = Math.ceil(g.measureText(hi.toFixed(decimals)).width) + 10;
  const box = { x0: 6, x1: width - right, y0: top, y1: height - bottom, t0, t1, width, height, clockShift };
  box.x = (t) => box.x0 + ((t - t0) / (t1 - t0)) * (box.x1 - box.x0);
  box.y = (p) => box.y1 - ((p - lo) / (hi - lo)) * (box.y1 - box.y0);

  g.lineWidth = 1;
  g.strokeStyle = '#E3E8EF';
  g.fillStyle = C.ink2;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  const step = niceStep(hi - lo, Math.max(3, (box.y1 - box.y0) / 70));
  for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
    const y = Math.round(box.y(p)) + 0.5;
    g.beginPath(); g.moveTo(box.x0, y); g.lineTo(box.x1, y); g.stroke();
    g.fillText(p.toFixed(decimals), box.x1 + 6, y);
  }
  const gap = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
    .find((s) => ((box.x1 - box.x0) / (t1 - t0)) * s >= 84) || 3600;
  g.textBaseline = 'alphabetic';
  g.textAlign = 'center';
  for (let t = Math.ceil((t0 + clockShift) / gap) * gap - clockShift; t <= t1; t += gap) {
    const x = box.x(t);
    if (x < box.x0 + 30 || x > box.x1 - 30) continue;
    g.fillText(gmt(t + clockShift), x, height - 7);
    g.strokeStyle = C.line;
    g.beginPath(); g.moveTo(x, box.y1); g.lineTo(x, box.y1 + 4); g.stroke();
  }
  g.strokeStyle = C.line;
  g.beginPath(); g.moveTo(box.x0, box.y1 + 0.5); g.lineTo(box.x1, box.y1 + 0.5); g.stroke();
  return box;
}

/* Puts labels where they cover neither each other nor, when possible, the price line. */
function labeller(g, box) {
  const taken = [];
  const busy = []; // points the labels should keep off
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
    Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return {
    block(x, y, w, h) { taken.push({ x, y, w, h }); },
    ink(x0, y0, x1, y1) {
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 4));
      for (let i = 0; i <= n; i++) busy.push([lerp(x0, x1, i / n), lerp(y0, y1, i / n)]);
    },
    place(lines, ax, ay, colour, { prefer = 'right', leader = true, weight = 500 } = {}) {
      g.font = `${weight} 14px ${FONT}`;
      const w = Math.ceil(Math.max(...lines.map((s) => g.measureText(s).width))) + 10;
      const h = lines.length * 18 + 4;
      const xs = { right: [ax + 8, ax - w - 8, ax - w / 2], left: [ax - w - 8, ax + 8, ax - w / 2], start: [ax, ax - w, ax + 40] }[prefer];
      let best = null;
      for (let ring = 0; ring < 9; ring++) {
        for (const dy of [-h - 6 - ring * 20, 6 + ring * 20]) {
          xs.forEach((cx, i) => {
            const spot = { x: clamp(cx, 2, Math.max(2, box.x1 - w)), y: clamp(ay + dy, 2, box.y1 - h - 1), w, h };
            let score = ring * 3 + i;
            for (const other of taken) score += overlap(spot, other) * 100;
            for (const [px, py] of busy) if (px > spot.x && px < spot.x + w && py > spot.y && py < spot.y + h) score += 6;
            if (!best || score < best.score) best = { ...spot, score };
          });
        }
      }
      taken.push(best);
      const nx = clamp(ax, best.x, best.x + best.w), ny = clamp(ay, best.y, best.y + best.h);
      if (leader && Math.hypot(nx - ax, ny - ay) > 14) {
        g.strokeStyle = colour; g.lineWidth = 1; g.setLineDash([]);
        g.beginPath(); g.moveTo(ax, ay); g.lineTo(nx, ny); g.stroke();
      }
      g.fillStyle = 'rgba(255,255,255,.92)';
      g.fillRect(best.x, best.y, best.w, best.h);
      g.fillStyle = colour; g.textAlign = 'left'; g.textBaseline = 'middle';
      lines.forEach((s, i) => g.fillText(s, best.x + 5, best.y + 11 + i * 18));
    },
  };
}

function stepLine(g, box, ticks, from, to, colour, labels) {
  const inside = ticks.filter((k) => k.t >= from && k.t <= to);
  const before = lastAt(ticks, from);
  if (!inside.length && !before) return;
  g.strokeStyle = colour; g.lineWidth = 2; g.lineJoin = 'round'; g.setLineDash([]);
  g.beginPath();
  let px = null, py = null;
  const go = (x, y) => {
    if (px === null) g.moveTo(x, y);
    else { g.lineTo(x, py); g.lineTo(x, y); labels?.ink(px, py, x, py); labels?.ink(x, py, x, y); }
    px = x; py = y;
  };
  if (before && before.t < from) go(box.x(from), box.y(+before.p));
  for (const k of inside) go(box.x(k.t), box.y(+k.p));
  if (px !== null) {
    const x = box.x(Math.min(to, ticks[ticks.length - 1].t));
    if (x > px) { g.lineTo(x, py); labels?.ink(px, py, x, py); }
  }
  g.stroke();
}

function dots(g, box, ticks, from, to, colour) {
  const spacing = (box.x1 - box.x0) / Math.max(1, (box.t1 - box.t0) / 2);
  const r = clamp(spacing / 4, 1.4, 4);
  g.fillStyle = colour;
  for (const k of ticks) {
    if (k.t < from || k.t > to) continue;
    g.beginPath(); g.arc(box.x(k.t), box.y(+k.p), r, 0, 7); g.fill();
  }
}

function vline(g, x, y0, y1, colour, width = 1.5, dash = []) {
  g.strokeStyle = colour; g.lineWidth = width; g.setLineDash(dash);
  g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); g.setLineDash([]);
}
function hline(g, x0, x1, y, colour) {
  g.strokeStyle = colour; g.lineWidth = 1.5; g.setLineDash([6, 4]);
  g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); g.setLineDash([]);
}
function ring(g, x, y, colour, r = 8) {
  g.strokeStyle = colour; g.lineWidth = 2.5; g.setLineDash([]);
  g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
}

export function createReplay(host, result) {
  const { replay, trade } = result;
  const { ticks, entry, exit, end_time: end } = replay;
  const what = replay.what_if;
  const side = replay.client_window;
  const rec = trade.recorded || {};
  const lateRecord = rec.exit_time !== undefined && rec.exit_time !== null && rec.exit_time !== exit.t;
  const decimals = (entry.p.split('.')[1] || '').length;
  const winning = (price, from) => (trade.contract_type === 'PUT' ? price < from : price > from);

  const first = Math.min(ticks[0].t, what ? what.start_time - 5 : ticks[0].t);
  const full = [first, Math.max(ticks[ticks.length - 1].t + 1, end + 6)];
  const close = lateRecord
    ? [Math.min(end - 15, rec.exit_time - 4, exit.t - 4), Math.max(end + 5, rec.exit_time + 4)]
    : full;

  let at = TOTAL;          // seconds into the playback; TOTAL is the finished picture
  let playing = false;
  let raf = 0;
  let view = lateRecord ? 'close' : 'full';
  let hover = null;        // { track, x }
  let drawn = null;        // scales of the last drawing, for hover

  const playButton = el('button', { class: 'play', type: 'button' }, 'Play');
  const clock = el('span');
  const state = el('p', { class: 'state' });
  const scrub = el('input', { class: 'scrub', type: 'range', min: 0, max: 1000, step: 1, value: 1000, 'aria-label': 'Move through the replay' });
  const main = el('canvas', { role: 'img' });
  main.setAttribute('aria-label',
    `Price chart. Entry ${entry.p} at ${gmt(entry.t)} GMT. End ${gmt(end)} GMT. Exit ${exit.p} at ${gmt(exit.t)} GMT. The table below lists every price.`);
  const bar = el('div', { class: 'bar' }, playButton,
    el('p', { class: 'clock' }, clock, el('small', {}, 'GMT')), state);

  const viewButtons = [];
  if (lateRecord) {
    const views = el('div', { class: 'views', role: 'group', 'aria-label': 'Zoom' });
    for (const [key, name] of [['close', 'Finish close-up'], ['full', 'Whole trade']]) {
      const b = el('button', { type: 'button', 'aria-pressed': String(view === key) }, name);
      b.addEventListener('click', () => {
        view = key;
        for (const [other, k] of viewButtons) other.setAttribute('aria-pressed', String(k === key));
        draw();
      });
      viewButtons.push([b, key]);
      views.append(b);
    }
    bar.append(views);
  }
  host.append(bar, scrub, main);

  let sideCanvas = null, sideClocks = null;
  if (side) {
    const theirs = el('strong'), same = el('strong'), real = el('strong');
    sideClocks = { theirs, same, real };
    sideCanvas = el('canvas', { role: 'img' });
    sideCanvas.setAttribute('aria-label',
      `Where the client was looking: prices from ${gmt(side.start)} to ${gmt(side.end)} GMT, with the quoted prices ${side.quoted.map((q) => q.p).join(' and ')}.`);
    host.append(el('div', { class: 'sidetrack' },
      el('h3', {}, 'Where the client was looking'),
      el('div', { class: 'clocks' },
        el('div', { class: 'theirs' }, `Client's chart (${side.offset_label})`, theirs),
        el('div', {}, 'Same moment in GMT', same),
        el('div', {}, 'The trade, in GMT', real)),
      sideCanvas));
  }

  const notes = new Map([[entry.t, 'Entry'], [exit.t, 'Exit']]);
  if (lateRecord) notes.set(rec.exit_time, 'Used by the record');
  host.append(el('details', {}, el('summary', {}, 'See every price'),
    el('div', { class: 'scroll', tabindex: 0 }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, 'Time, GMT'), el('th', {}, 'Price'), el('th', {}, 'Note'))),
      el('tbody', {}, ticks.map((k) => el('tr', {},
        el('td', {}, gmt(k.t)), el('td', {}, k.p),
        el('td', {}, [notes.get(k.t), k.t > end ? 'After the end' : null].filter(Boolean).join(', ')))))))));

  /* Playback time (seconds) to trade time. */
  function tradeTime(s) {
    const [from, to] = full;
    const slowFrom = Math.max(from, end - SLOW_SPAN);
    if (s <= CRUISE) return lerp(from, slowFrom, s / CRUISE);
    if (s <= CRUISE + SLOW) return lerp(slowFrom, end, 1 - (1 - (s - CRUISE) / SLOW) ** 1.7);
    if (s <= CRUISE + SLOW + FREEZE) return end;
    return lerp(end, to, (s - CRUISE - SLOW - FREEZE) / AFTER);
  }

  function domain() {
    if (!lateRecord || view === 'full') return full;
    // While playing, the camera moves in on the line just before the slow motion.
    const k = at >= TOTAL ? 1 : smooth((at - (CRUISE - 2)) / 2);
    return [lerp(full[0], close[0], k), lerp(full[1], close[1], k)];
  }

  function drawMain(T) {
    const narrow = main.clientWidth < 560;
    const height = narrow ? 390 : clamp(window.innerHeight - 470, 360, 500);
    const { g, width } = prepare(main, height);
    const [t0, t1] = domain();
    const prices = ticks.filter((k) => k.t >= t0 - 2 && k.t <= t1).map((k) => +k.p);
    prices.push(+entry.p, +exit.p);
    if (what) prices.push(+what.entry.p, +what.exit.p);
    if (lateRecord) prices.push(+rec.exit_price);
    const box = frame(g, width, height, { t0, t1, prices, decimals, top: 34, spare: narrow ? 0.42 : 0.16 });
    const labels = labeller(g, box);
    const done = T >= end;
    const now = lastAt(ticks, Math.min(T, end));
    const inPlot = (t) => t >= t0 && t <= t1;

    g.save();
    g.beginPath(); g.rect(box.x0, 0, box.x1 - box.x0 + 1, box.y1); g.clip();

    // Tint between the price and the entry line, by whether the trade is winning now.
    if (now && now.t >= entry.t) {
      const win = winning(+now.p, +entry.p);
      const yE = box.y(+entry.p), stop = Math.min(T, end);
      const steps = ticks.filter((k) => k.t >= entry.t && k.t <= stop);
      g.fillStyle = win ? 'rgba(27,122,72,.17)' : 'rgba(86,97,122,.16)';
      // One path, so no seams show between the steps.
      g.beginPath();
      g.moveTo(box.x(entry.t), yE);
      steps.forEach((k, i) => {
        g.lineTo(box.x(k.t), box.y(+k.p));
        g.lineTo(box.x(i + 1 < steps.length ? steps[i + 1].t : stop), box.y(+k.p));
      });
      g.lineTo(box.x(stop), yE);
      g.fill();
    }

    const entryFrom = Math.max(box.x0, box.x(entry.t));
    if (T >= entry.t) {
      hline(g, entryFrom, box.x(end), box.y(+entry.p), C.ink);
      labels.ink(entryFrom, box.y(+entry.p), box.x(end), box.y(+entry.p));
    }

    stepLine(g, box, ticks, t0, Math.min(T, end), C.price, labels);
    dots(g, box, ticks, t0, Math.min(T, end), C.price);
    if (T > end) {
      // Prices after the finish line do not count, so they are drawn in grey.
      const after = [lastAt(ticks, end), ...ticks.filter((k) => k.t > end)].filter(Boolean);
      stepLine(g, box, after, end, T, '#8D97AB', labels);
      dots(g, box, ticks, end + 0.5, T, '#8D97AB');
    }

    const fx = box.x(end);
    vline(g, fx, box.y0 - 8, box.y1, C.finish, 3);
    labels.ink(fx, box.y0, fx, box.y1);
    if (what) {
      const wx = box.x(what.start_time), wend = box.x(what.end_time);
      if (T >= what.start_time) {
        vline(g, wx, box.y0, box.y1, C.client, 2);
        labels.ink(wx, box.y0, wx, box.y1);
        hline(g, box.x(what.entry.t), box.x(Math.min(Math.max(T, what.entry.t), what.end_time)), box.y(+what.entry.p), C.client);
        labels.ink(box.x(what.entry.t), box.y(+what.entry.p), box.x(Math.min(T, what.end_time)), box.y(+what.entry.p));
      }
      if (T >= what.end_time) {
        vline(g, wend, box.y0, box.y1, C.client, 2, [3, 4]);
        ring(g, box.x(what.exit.t), box.y(+what.exit.p), C.client, 6);
      }
    }
    g.restore();

    // Finish label sits in its own strip above the plot.
    g.font = `600 14px ${FONT}`;
    const endText = `End ${gmt(end)} GMT`;
    const ew = g.measureText(endText).width;
    const ex = clamp(fx - ew / 2, 2, width - ew - 2);
    g.fillStyle = C.finish; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(endText, ex, 12);
    labels.block(ex, 0, ew, 24);

    const xe = box.x(entry.t), ye = box.y(+entry.p);
    const xx = box.x(exit.t), yx = box.y(+exit.p);
    if (T >= entry.t && inPlot(entry.t)) {
      g.fillStyle = C.ink; g.beginPath(); g.arc(xe, ye, 5, 0, 7); g.fill();
      labels.block(xe - 6, ye - 6, 12, 12);
    }
    if (done) { ring(g, xx, yx, C.ink); labels.block(xx - 10, yx - 10, 20, 20); }
    let rx = 0, ry = 0;
    const showRecord = lateRecord && T >= rec.exit_time && inPlot(rec.exit_time);
    if (showRecord) {
      rx = box.x(rec.exit_time); ry = box.y(+rec.exit_price);
      g.fillStyle = '#fff'; g.strokeStyle = C.ink; g.lineWidth = 2;
      g.beginPath(); g.rect(rx - 6, ry - 6, 12, 12); g.fill(); g.stroke();
      labels.block(rx - 8, ry - 8, 16, 16);
    }

    // No label may cover the finish line.
    labels.block(box.x(end) - 3, box.y0, 6, box.y1 - box.y0);
    if (T >= entry.t) {
      labels.place([`Entry ${entry.p}`], Math.max(entryFrom, box.x0 + 4), ye, C.ink, { prefer: 'start' });
    }
    if (done) labels.place([`Exit ${exit.p} at ${gmt(exit.t)}`], xx, yx, C.ink, { prefer: 'left', weight: 600 });
    if (showRecord) {
      const off = rec.exit_time - end;
      const n = Math.abs(off);
      labels.place([`Record used ${rec.exit_price} at ${gmt(rec.exit_time)},`, `${n} second${n === 1 ? '' : 's'} ${off > 0 ? 'after' : 'before'} the end`],
        rx, ry, C.ink, { prefer: 'right' });
    }
    if (what && T >= what.start_time) {
      labels.place(['If it had opened', `at ${gmt(what.start_time)}`], box.x(what.start_time), box.y1 - 24, C.client, { prefer: 'right', leader: false });
      if (T >= what.entry.t) {
        labels.place([`Its entry ${what.entry.p}`], box.x(what.entry.t) + 30, box.y(+what.entry.p), C.client, { prefer: 'start', leader: false });
      }
      if (T >= what.end_time) {
        const word = what.outcome === 'won' ? 'Would have won' : what.outcome === 'lost' ? 'Would have lost' : 'Would have been refunded';
        labels.place([word, `Finish ${gmt(what.end_time)}`], box.x(what.end_time), box.y0 + 46, C.client, { prefer: 'left', weight: 600 });
      }
    }

    if (hover?.track === 'main') crosshair(g, box, ticks, hover.x, 0);
    return box;
  }

  function drawSide(T) {
    const narrow = sideCanvas.clientWidth < 560;
    const height = narrow ? 190 : 170;
    const { g, width } = prepare(sideCanvas, height);
    const shift = side.offset_hours * 3600;
    // Same clock reading as the main track, `offset` hours earlier in real time.
    const [a, b] = domain();
    const t0 = a - shift, t1 = b - shift, cut = T - shift;
    const list = side.ticks;
    const inView = list.filter((k) => k.t >= t0 - 2 && k.t <= t1).map((k) => +k.p);
    if (!inView.length) return null;
    const box = frame(g, width, height, { t0, t1, prices: inView.concat(side.quoted.map((q) => +q.p)), decimals, top: 8, clockShift: shift });
    const labels = labeller(g, box);
    g.save();
    g.beginPath(); g.rect(box.x0, 0, box.x1 - box.x0 + 1, box.y1); g.clip();
    stepLine(g, box, list, t0, cut, C.client, labels);
    dots(g, box, list, t0, cut, C.client);
    vline(g, box.x(side.end), 0, box.y1, C.ink2, 1.5, [4, 4]);
    g.restore();
    const shown = side.quoted.filter((q) => cut >= q.t && q.t >= t0 && q.t <= t1);
    for (const q of shown) {
      ring(g, box.x(q.t), box.y(+q.p), C.client, 7);
      labels.block(box.x(q.t) - 9, box.y(+q.p) - 9, 18, 18);
    }
    for (const q of shown) {
      labels.place([`${q.p} at ${q.clock}`, 'on their chart'], box.x(q.t), box.y(+q.p), C.client, { prefer: 'right', weight: 600 });
    }
    if (hover?.track === 'side') crosshair(g, box, list, hover.x, shift);
    return box;
  }

  function crosshair(g, box, list, x, shift) {
    const t = box.t0 + ((clamp(x, box.x0, box.x1) - box.x0) / (box.x1 - box.x0)) * (box.t1 - box.t0);
    const tick = lastAt(list, t + 0.5) || list[0];
    if (!tick || tick.t < box.t0) return;
    const px = box.x(tick.t), py = box.y(+tick.p);
    vline(g, px, box.y0, box.y1, C.ink2, 1);
    g.strokeStyle = C.ink2; g.lineWidth = 1;
    g.beginPath(); g.moveTo(box.x0, py); g.lineTo(box.x1, py); g.stroke();
    ring(g, px, py, C.ink, 5);
    g.font = `14px ${FONT}`;
    const lines = [`${tick.p} at ${gmt(tick.t)} GMT`];
    if (shift) lines.push(`${gmt(tick.t + shift)} on their chart`);
    const w = Math.max(...lines.map((s) => g.measureText(s).width)) + 14;
    const h = lines.length * 18 + 8;
    const bx = clamp(px + 10 + w > box.width ? px - w - 10 : px + 10, 2, box.width - w - 2);
    const by = clamp(py - h - 10, 2, box.y1 - h - 2);
    g.fillStyle = C.ink; g.fillRect(bx, by, w, h);
    g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'middle';
    lines.forEach((s, i) => g.fillText(s, bx + 7, by + 13 + i * 18));
  }

  function draw() {
    if (!main.clientWidth) return;
    const T = tradeTime(at);
    drawn = { main: drawMain(T), side: side ? drawSide(T) : null };

    const reading = at >= TOTAL ? end : Math.min(T, full[1]);
    clock.textContent = gmt(reading);
    if (sideClocks) {
      sideClocks.theirs.textContent = gmt(reading);
      sideClocks.same.textContent = gmt(reading - side.offset_hours * 3600);
      sideClocks.real.textContent = gmt(reading);
    }
    const now = lastAt(ticks, Math.min(T, end));
    let text = 'Not started yet', win = false;
    if (T >= end) {
      text = replay.outcome === 'won' ? 'Finished: won' : replay.outcome === 'lost' ? 'Finished: lost' : 'Finished: refunded';
      win = replay.outcome === 'won';
    } else if (now && now.t >= entry.t) {
      win = winning(+now.p, +entry.p);
      text = win ? 'Winning now' : 'Losing now';
    }
    state.textContent = text;
    state.classList.toggle('win', win);
    scrub.value = String(Math.round((at / TOTAL) * 1000));
    scrub.setAttribute('aria-valuetext', `${gmt(reading)} GMT`);
    playButton.textContent = playing ? 'Pause' : 'Play';
  }

  function stop() { playing = false; cancelAnimationFrame(raf); }

  function toggle() {
    if (playing) { stop(); draw(); return; }
    if (at >= TOTAL) at = 0;
    playing = true;
    let last = null;
    const step = (stamp) => {
      if (!playing) return;
      if (last !== null) at = Math.min(TOTAL, at + Math.min(0.1, (stamp - last) / 1000));
      last = stamp;
      if (at >= TOTAL) playing = false;
      draw();
      if (playing) raf = requestAnimationFrame(step);
    };
    draw();
    raf = requestAnimationFrame(step);
  }

  playButton.addEventListener('click', toggle);
  scrub.addEventListener('input', () => {
    stop();
    at = (Number(scrub.value) / 1000) * TOTAL;
    draw();
  });
  for (const [canvas, track] of [[main, 'main'], [sideCanvas, 'side']]) {
    if (!canvas) continue;
    const move = (e) => { hover = { track, x: e.clientX - canvas.getBoundingClientRect().left }; if (drawn) draw(); };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerdown', move);
    canvas.addEventListener('pointerleave', () => { hover = null; draw(); });
  }

  let lastWidth = 0, lastHeight = window.innerHeight;
  const observer = new ResizeObserver(() => {
    if (host.clientWidth !== lastWidth || window.innerHeight !== lastHeight) {
      lastWidth = host.clientWidth; lastHeight = window.innerHeight;
      draw();
    }
  });
  observer.observe(host);
  document.fonts.load(`500 14px Rubik`).then(draw, draw);
  draw();

  return { toggle, destroy() { stop(); observer.disconnect(); } };
}
