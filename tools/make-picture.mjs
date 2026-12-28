#!/usr/bin/env node
// Usage: node tools/make-picture.mjs <spec.json> <out.png>
// Draws an invented "DemoTrader" screenshot. The spec format is in docs/PICTURES.md.
// Needs Google Chrome (set CHROME to use another path). No npm packages.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deflateSync, inflateSync, crc32 } from 'node:zlib';
import { getTicks, closeDeriv, epoch } from './lib.mjs';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const STRIP = 'Invented picture for testing. DemoTrader is not a real app.';
const FONT = 'Verdana, "DejaVu Sans", sans-serif';
const THEMES = {
  dark: { bg: '#14171f', panel: '#1d222d', text: '#e8ebf2', dim: '#8d96a8', grid: '#2b3240', line: '#7aa7ff', mark: '#ffc857', tag: '#323b4d' },
  light: { bg: '#f7f6f2', panel: '#ffffff', text: '#22242a', dim: '#6c7078', grid: '#dedcd5', line: '#3457c9', mark: '#a85b00', tag: '#ebe8df' },
};
const SIZE_LIMIT = 400 * 1024;

class SpecError extends Error {}
const bad = (m) => { throw new SpecError(m); };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (v, lo, hi, name) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) bad(`${name} must be a number from ${lo} to ${hi}.`);
  return v;
};
const keys = (o, allowed, name) => {
  if (!isObj(o)) bad(`${name} must be an object.`);
  for (const k of Object.keys(o)) if (!allowed.includes(k)) bad(`${name} has an unknown field "${k}". Allowed: ${allowed.join(', ')}.`);
};
const iso = (v, name) => {
  try { return epoch(v); } catch { return bad(`${name} must be an ISO time ending in Z or an offset, like 2026-12-18T11:35:00Z.`); }
};
const table = (v, cols, name) => {
  if (!Array.isArray(v) || !v.length || !v.every((r) => Array.isArray(r) && r.length === cols)) {
    bad(`${name} must be a list of rows with ${cols} values each.`);
  }
  return v.map((r) => r.map(String));
};

function checkSpec(s) {
  keys(s, ['style', 'theme', 'width', 'phone_clock', 'title', 'chart', 'rows', 'result', 'trades', 'damage'], 'The spec');
  if (!['chart', 'ticket', 'history'].includes(s.style)) bad('"style" is required and must be "chart", "ticket" or "history".');
  if (s.theme !== undefined && !THEMES[s.theme]) bad('"theme" must be "dark" or "light".');
  num(s.width ?? 390, 280, 900, '"width"');
  if (s.style === 'chart' && !isObj(s.chart)) bad('A chart picture needs a "chart" object.');
  if (s.style === 'ticket') table(s.rows, 2, '"rows"');
  if (s.style === 'history') table(s.trades, 4, '"trades"');
  if (s.style === 'chart' && s.rows !== undefined) table(s.rows, 2, '"rows"');
  const d = s.damage ?? {};
  keys(d, ['crop', 'blur', 'tilt', 'photo', 'glare', 'cover', 'low_res'], '"damage"');
  if (d.crop !== undefined) {
    if (!Array.isArray(d.crop) || d.crop.length !== 4) bad('"crop" must be [left, top, right, bottom] fractions.');
    d.crop.forEach((v) => num(v, 0, 0.9, 'Each "crop" value'));
    if (d.crop[0] + d.crop[2] > 0.9 || d.crop[1] + d.crop[3] > 0.9) bad('"crop" cuts away too much of the picture.');
  }
  if (d.blur !== undefined) num(d.blur, 0, 8, '"blur"');
  if (d.tilt !== undefined) num(d.tilt, -30, 30, '"tilt"');
  if (d.low_res !== undefined) num(d.low_res, 0.3, 1, '"low_res"');
  if (d.glare !== undefined) {
    keys(d.glare, ['x', 'y', 'r'], '"glare"');
    for (const k of ['x', 'y', 'r']) num(d.glare[k], 0, 1, `"glare.${k}"`);
  }
  if (d.cover !== undefined) {
    if (!Array.isArray(d.cover)) bad('"cover" must be a list of {x, y, w, h}.');
    for (const c of d.cover) {
      keys(c, ['x', 'y', 'w', 'h'], 'Each "cover"');
      for (const k of ['x', 'y', 'w', 'h']) num(c[k], 0, 1, `"cover.${k}"`);
    }
  }
}

// ---------- chart ----------

async function loadChart(c) {
  keys(c, ['symbol', 'from', 'to', 'time_zone', 'zone_label', 'axis_times', 'axis_prices', 'markers', 'last_price'], '"chart"');
  const from = iso(c.from, '"chart.from"');
  const to = iso(c.to, '"chart.to"');
  if (to - from < 10 || to - from > 86400) bad('"chart.to" must be 10 seconds to 24 hours after "chart.from".');
  const zone = c.time_zone ?? 'UTC';
  try { new Intl.DateTimeFormat('en-GB', { timeZone: zone }); } catch { bad(`"chart.time_zone" is not a known time zone: ${zone}`); }
  const markers = (c.markers ?? []).map((m) => {
    keys(m, ['at', 'label', 'show_price', 'show_time'], 'Each marker');
    const at = iso(m.at, 'A marker "at"');
    if (at < from || at > to) bad(`Marker time ${m.at} is outside the chart window.`);
    return { ...m, t: at };
  });
  let ticks;
  try {
    // A little extra before "from", so a marker at the very start still has a price.
    ({ ticks } = await getTicks({ symbol: c.symbol, start: from - 10, end: to }));
  } catch (err) {
    bad(`Could not get real prices for ${c.symbol}: ${err.message}`);
  } finally {
    closeDeriv();
  }
  for (const m of markers) {
    m.tick = ticks.findLast((k) => k.t <= m.t) ?? bad(`No price at or before ${m.at}.`);
  }
  return { ...c, from, to, zone, markers, ticks };
}

function chartSvg(c, width, th) {
  const fmt = (t, seconds) => new Intl.DateTimeFormat('en-GB', {
    timeZone: c.zone, hour: '2-digit', minute: '2-digit', ...(seconds && { second: '2-digit' }), hourCycle: 'h23',
  }).format(t * 1000);
  const places = (c.ticks[0].p.split('.')[1] ?? '').length;
  const values = c.ticks.map((k) => Number(k.p));
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const pad = (hi - lo || 1) * 0.18;
  lo -= pad;
  hi += pad;
  const textW = (s, size) => String(s).length * size * 0.64;
  const priceW = c.axis_prices !== false || c.last_price
    ? Math.ceil(textW(c.ticks[0].p, 10) + 14) : 10;
  const H = 320;
  const left = 8;
  const right = width - priceW;
  const top = 10;
  const bottom = H - (c.axis_times !== false ? 26 : 8);
  const x = (t) => left + ((Math.min(Math.max(t, c.from), c.to) - c.from) / (c.to - c.from)) * (right - left);
  const y = (p) => bottom - ((p - lo) / (hi - lo)) * (bottom - top);
  const f = (v) => v.toFixed(1);
  const out = [];
  const text = (tx, ty, s, size, fill, anchor = 'start') => out.push(
    `<text x="${f(tx)}" y="${f(ty)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`);
  const box = (bx, by, w, h, fill, stroke = 'none') => out.push(
    `<rect x="${f(bx)}" y="${f(by)}" width="${f(w)}" height="${f(h)}" rx="3" fill="${fill}" stroke="${stroke}"/>`);

  const lastY = c.last_price ? y(values.at(-1)) : null;
  for (let i = 0; i <= 4; i++) {
    const p = lo + ((hi - lo) * (i + 0.5)) / 5;
    out.push(`<path d="M${left} ${f(y(p))}H${right}" stroke="${th.grid}"/>`);
    if (c.axis_prices !== false && (lastY === null || Math.abs(y(p) - lastY) > 14)) {
      text(right + 6, y(p) + 3.5, p.toFixed(places), 10, th.dim);
    }
  }
  if (c.axis_times !== false) {
    const span = c.to - c.from;
    const most = Math.max(2, Math.floor((right - left) / 80));
    const step = [10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600].find((s) => span / s <= most) ?? 43200;
    const offset = Date.parse(`${new Date(c.from * 1000).toLocaleString('sv-SE', { timeZone: c.zone }).replace(' ', 'T')}Z`) / 1000 - c.from;
    for (let t = Math.ceil((c.from + offset) / step) * step - offset; t <= c.to; t += step) {
      out.push(`<path d="M${f(x(t))} ${top}V${bottom}" stroke="${th.grid}"/>`);
      const half = textW(fmt(t, step < 60), 10) / 2;
      text(Math.min(Math.max(x(t), left + half), right - half), H - 9, fmt(t, step < 60), 10, th.dim, 'middle');
    }
  }

  const inWindow = c.ticks.filter((k) => k.t >= c.from);
  const before = c.ticks.findLast((k) => k.t <= c.from);
  const series = before && inWindow[0]?.t !== c.from ? [{ t: c.from, p: before.p }, ...inWindow] : inWindow;
  let d = '';
  series.forEach((k, i) => { d += i ? `H${f(x(k.t))}V${f(y(k.p))}` : `M${f(x(k.t))} ${f(y(k.p))}`; });
  out.push(`<path d="${d}H${right}" fill="none" stroke="${th.line}" stroke-width="1.6"/>`);

  // Marker labels: pick the first spot that misses other labels, dots and, if possible, the line.
  const taken = c.markers.map((m) => ({ x: x(m.t) - 6, y: y(m.tick.p) - 6, w: 12, h: 12 }));
  const samples = [];
  series.forEach((k, i) => {
    const next = series[i + 1]?.t ?? c.to;
    for (let px = x(k.t); px <= x(next); px += 3) samples.push([px, y(k.p)]);
  });
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const labels = c.markers.map((m) => {
    const mx = x(m.t);
    const my = y(m.tick.p);
    const lines = [m.label ?? '', m.show_price ? m.tick.p : '', m.show_time ? fmt(m.t, true) : ''].filter(Boolean);
    if (!lines.length) return { mx, my };
    const w = Math.max(...lines.map((l) => textW(l, 11))) + 12;
    const h = lines.length * 14 + 6;
    let best = null;
    for (const gap of [14, 34, 58, 84, 112]) {
      for (const [bx, by] of [[mx - w / 2, my - gap - h], [mx - w / 2, my + gap], [mx + gap, my - h / 2], [mx - gap - w, my - h / 2]]) {
        const b = { x: Math.min(Math.max(bx, left), right - w), y: Math.min(Math.max(by, top), bottom - h), w, h };
        const cost = taken.reduce((s, o) => s + overlap(b, o), 0) * 100
          + samples.filter(([px, py]) => px >= b.x && px <= b.x + w && py >= b.y && py <= b.y + h).length * 20 + gap;
        if (!best || cost < best.cost) best = { ...b, cost };
      }
    }
    taken.push(best);
    return { mx, my, lines, box: best };
  });
  for (const l of labels) {
    out.push(`<path d="M${f(l.mx)} ${top}V${bottom}" stroke="${th.mark}" stroke-dasharray="3 4" opacity="0.7"/>`);
    if (l.box) out.push(`<path d="M${f(l.mx)} ${f(l.my)}L${f(l.box.x + l.box.w / 2)} ${f(l.box.y + l.box.h / 2)}" stroke="${th.mark}"/>`);
  }
  for (const l of labels) {
    out.push(`<circle cx="${f(l.mx)}" cy="${f(l.my)}" r="4" fill="${th.mark}" stroke="${th.bg}" stroke-width="1.5"/>`);
    if (!l.box) continue;
    box(l.box.x, l.box.y, l.box.w, l.box.h, th.panel, th.mark);
    l.lines.forEach((s, i) => text(l.box.x + l.box.w / 2, l.box.y + 14 + i * 14, s, 11, th.text, 'middle'));
  }
  if (c.last_price) {
    out.push(`<path d="M${left} ${f(lastY)}H${right}" stroke="${th.line}" stroke-dasharray="2 3" opacity="0.6"/>`);
    box(right + 2, lastY - 9, priceW - 4, 18, th.line);
    text(right + 6, lastY + 3.5, c.ticks.at(-1).p, 10, th.bg);
  }
  return `<svg width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" style="display:block">${out.join('')}</svg>`;
}

// ---------- screen ----------

/** The app screen with a fixed, known height, so damage can be placed by fractions. */
function screen(spec, chart, width, th) {
  const parts = [];
  let height = 0;
  const add = (h, html, style = '') => {
    height += h;
    parts.push(`<div style="height:${h}px;box-sizing:border-box;overflow:hidden;${style}">${html}</div>`);
  };
  const line = (cells, h, style = '') => add(h, cells.join(''), `display:flex;align-items:center;padding:0 14px;gap:8px;${style}`);
  const cell = (s, style = '') => `<span class="fit" style="white-space:pre;overflow:hidden;min-width:0;${style}">${esc(s)}</span>`;
  const pairs = (rows) => rows.forEach(([a, b]) => line(
    [cell(a, `color:${th.dim};flex:0 1 auto;max-width:55%`), cell(b, 'flex:1 1 0;text-align:right')], 38,
    `font-size:14px;border-bottom:1px solid ${th.grid}`));

  if (spec.phone_clock !== undefined) {
    line([cell(spec.phone_clock, 'flex:1'),
      `<span style="width:22px;height:10px;border:1px solid ${th.dim};border-radius:2px;padding:1px"><span style="display:block;width:65%;height:100%;background:${th.dim}"></span></span>`,
    ], 28, 'font-size:12px');
  }
  line([cell('DemoTrader', `font-size:11px;color:${th.dim};letter-spacing:1px`)], 26, `background:${th.panel}`);
  line([cell(spec.title ?? '', 'flex:1')], 36, `font-size:18px;font-weight:bold;background:${th.panel};border-bottom:1px solid ${th.grid}`);

  if (spec.style === 'chart') {
    if (chart.zone_label) line([cell(chart.zone_label, 'flex:1;text-align:right')], 24, `font-size:11px;color:${th.dim}`);
    add(320, chartSvg(chart, width, th));
    if (spec.rows) pairs(table(spec.rows, 2, '"rows"'));
  } else if (spec.style === 'ticket') {
    add(14, '');
    if (spec.result !== undefined) {
      line([cell(spec.result, 'flex:1;text-align:center')], 76,
        `font-size:40px;font-weight:bold;letter-spacing:2px;background:${th.tag};margin:0 14px;border-radius:10px`);
      add(14, '');
    }
    pairs(table(spec.rows, 2, '"rows"'));
  } else {
    for (const [name, stake, result, time] of table(spec.trades, 4, '"trades"')) {
      line([cell(name, 'flex:1'), cell(result, 'font-weight:bold;max-width:40%')], 30, 'font-size:14px;padding-top:6px');
      line([cell(stake, 'flex:1'), cell(time)], 26, `font-size:12px;color:${th.dim};padding-bottom:6px;border-bottom:1px solid ${th.grid}`);
    }
  }
  add(18, '');
  return { html: parts.join(''), height };
}

// ---------- damage ----------

function damaged(inner, width, height, d, th) {
  const [l, t, r, b] = d.crop ?? [0, 0, 0, 0];
  const w = Math.round(width * (1 - l - r));
  const h = Math.round(height * (1 - t - b));
  const over = [];
  if (d.glare) {
    const { x, y, r: gr } = d.glare;
    const R = Math.max(1, gr * width);
    over.push(`<div style="position:absolute;left:${x * width - R}px;top:${y * height - R}px;width:${2 * R}px;height:${2 * R}px;border-radius:50%;`
      + 'background:radial-gradient(closest-side,rgba(255,255,255,.95),rgba(255,255,255,.6) 40%,rgba(255,255,255,0))"></div>');
  }
  for (const c of d.cover ?? []) {
    // A finger: a soft skin-toned blob that hides everything under the given box.
    over.push(`<div style="position:absolute;left:${c.x * width - 3}px;top:${c.y * height - 3}px;width:${c.w * width + 6}px;height:${c.h * height + 6}px;`
      + 'border-radius:35%/45%;background:radial-gradient(ellipse at 40% 35%,#d9a989,#b57f62 70%,#96644b);box-shadow:0 0 5px 3px #a8755a"></div>');
  }
  let view = `<div style="width:${w}px;height:${h}px;overflow:hidden;position:relative;background:${th.bg}">`
    + `<div style="position:absolute;left:${-l * width}px;top:${-t * height}px;width:${width}px;height:${height}px;${d.blur ? `filter:blur(${d.blur}px)` : ''}">`
    + `${inner}${over.join('')}</div></div>`;

  const angle = (Math.abs(d.tilt ?? 0) * Math.PI) / 180;
  const boxW = w * Math.cos(angle) + h * Math.sin(angle);
  const boxH = w * Math.sin(angle) + h * Math.cos(angle);
  const margin = d.photo ? 34 : d.tilt ? 12 : 0;
  const stageW = Math.ceil(boxW + margin * 2);
  const stageH = Math.ceil(boxH + margin * 2);
  const outW = Math.max(stageW, 340);
  const transform = `${d.photo ? 'perspective(1100px) rotateY(9deg) rotateX(4deg) ' : ''}rotate(${d.tilt ?? 0}deg)`;
  const fill = 'position:absolute;inset:0;pointer-events:none';
  const effects = d.photo
    ? `<div style="${fill};background:repeating-linear-gradient(97deg,rgba(0,0,0,.09) 0 1px,transparent 1px 3px),repeating-linear-gradient(83deg,rgba(90,0,140,.05) 0 2px,transparent 2px 5px)"></div>`
      + `<div style="${fill};background:linear-gradient(115deg,rgba(255,240,210,.13),rgba(30,40,90,.16))"></div>`
    : '';
  view = `<div style="position:absolute;left:${(outW - w) / 2}px;top:${(stageH - h) / 2}px;width:${w}px;height:${h}px;transform:${transform};`
    + `${d.photo ? 'border:7px solid #07080a;margin:-7px;box-shadow:0 12px 30px #000' : ''}">${view}${effects}</div>`;
  const surround = d.photo ? 'radial-gradient(ellipse at 45% 40%,#3b3732,#121110)' : d.tilt ? '#2a2a2d' : th.bg;
  return {
    html: `<div style="width:${outW}px;height:${stageH}px;position:relative;overflow:hidden;background:${surround}">${view}</div>`,
    width: outW,
    height: stageH,
  };
}

const page = (body, th) => `<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;padding:0;background:#fff;overflow:hidden}body{font-family:${FONT};color:${th.text}}svg text{font-family:${FONT}}</style>
<body>${body}
<script>
for (const el of document.querySelectorAll('.fit')) {
  let size = parseFloat(getComputedStyle(el).fontSize);
  while (el.scrollWidth > el.clientWidth && size > 7) el.style.fontSize = (size -= 0.5) + 'px';
}
</script>`;

// ---------- PNG ----------

/** Read an 8-bit RGB or RGBA PNG from Chrome and keep the top-left w x h pixels as RGB. */
function cropPng(buf, w, h) {
  const idat = [];
  let width = 0;
  let channels = 0;
  for (let at = 8; at < buf.length;) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      channels = { 2: 3, 6: 4 }[data[9]];
      if (data.readUInt32BE(4) < h || width < w || data[8] !== 8 || !channels) throw new Error('unexpected screenshot format from Chrome');
    }
    if (type === 'IDAT') idat.push(data);
    at += len + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rgb = Buffer.alloc(w * h * 3);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const start = y * (stride + 1);
    const filter = raw[start];
    const row = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? row[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      if (filter === 1) row[i] += a;
      else if (filter === 2) row[i] += b;
      else if (filter === 3) row[i] += (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        row[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
    }
    for (let x = 0; x < w; x++) row.copy(rgb, (y * w + x) * 3, x * channels, x * channels + 3);
    prev = row;
  }
  return rgb;
}

/** Write only the pixels: no text, time or colour profile chunks. `bits` drops colour detail to save space. */
function encodePng(rgb, w, h, bits) {
  const mask = (0xff << bits) & 0xff;
  const half = bits ? 1 << (bits - 1) : 0;
  const px = bits ? Buffer.from(rgb.map((v) => (v & mask) | half)) : rgb;
  const stride = w * 3;
  const out = Buffer.alloc((stride + 1) * h);
  const tries = [0, 1, 2].map(() => Buffer.alloc(stride));
  for (let y = 0; y < h; y++) {
    const sums = [0, 0, 0];
    for (let i = 0; i < stride; i++) {
      const v = px[y * stride + i];
      tries[0][i] = v;
      tries[1][i] = v - (i >= 3 ? px[y * stride + i - 3] : 0);
      tries[2][i] = v - (y ? px[(y - 1) * stride + i] : 0);
      for (let f = 0; f < 3; f++) sums[f] += tries[f][i] < 128 ? tries[f][i] : 256 - tries[f][i];
    }
    const best = sums.indexOf(Math.min(...sums));
    out[y * (stride + 1)] = best;
    tries[best].copy(out, y * (stride + 1) + 1);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const b = Buffer.alloc(body.length + 8);
    b.writeUInt32BE(data.length, 0);
    body.copy(b, 4);
    b.writeUInt32BE(crc32(body), body.length + 4);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- Chrome ----------

/** Screenshot `html` and return the top-left width x height (CSS px) at the given scale. */
async function shoot(dir, name, html, width, height, scale) {
  const source = join(dir, `${name}.html`);
  const shot = join(dir, `${name}.png`);
  await writeFile(source, html);
  // Headless Chrome has a minimum window size, so draw in a roomy window and cut to size after.
  const child = spawn(CHROME, [
    '--headless=new', `--user-data-dir=${join(dir, `profile-${name}`)}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--hide-scrollbars',
    `--force-device-scale-factor=${scale}`, `--window-size=${Math.max(width, 600)},${height + 200}`,
    `--screenshot=${shot}`, pathToFileURL(source).href,
  ], { stdio: 'ignore', detached: true });
  let ended = false;
  const exit = new Promise((resolve, reject) => {
    child.on('error', (err) => { ended = true; reject(new Error(`Could not start Chrome at "${CHROME}": ${err.message}. Set CHROME to its path.`)); });
    child.on('exit', () => { ended = true; resolve(); });
  });
  const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };
  try {
    // Chrome sometimes stays open after writing the file, so stop it once the file stops growing.
    let size = -1;
    const watch = (async () => {
      for (let i = 0; i < 300 && !ended; i++) {
        await new Promise((r) => setTimeout(r, 200));
        const now = (await stat(shot).catch(() => null))?.size ?? -1;
        if (now > 0 && now === size) return;
        size = now;
      }
    })();
    await Promise.race([exit, watch]);
  } finally {
    if (child.pid) {
      if (!ended) child.kill('SIGTERM');
      await Promise.race([exit, new Promise((r) => setTimeout(r, 3000))]);
      killGroup(); // also ends any helper processes still in the group
      await exit;
    }
  }
  const png = await readFile(shot).catch(() => { throw new Error('Chrome did not produce a picture.'); });
  return cropPng(png, Math.round(width * scale), Math.round(height * scale));
}

async function main() {
  const [specPath, outPath] = process.argv.slice(2);
  if (!outPath) bad('Usage: node tools/make-picture.mjs <spec.json> <out.png>');
  let spec;
  try {
    spec = JSON.parse(await readFile(specPath, 'utf8'));
  } catch (err) {
    bad(err instanceof SyntaxError ? `The spec is not valid JSON: ${err.message}` : `Cannot read the spec file ${specPath}.`);
  }
  checkSpec(spec);
  const chart = spec.style === 'chart' ? await loadChart(spec.chart) : null;
  const th = THEMES[spec.theme ?? 'dark'];
  const width = Math.round(spec.width ?? 390);
  const d = spec.damage ?? {};
  const app = screen(spec, chart, width, th);

  const dir = await mkdtemp(join(tmpdir(), 'picture-'));
  try {
    let inner = app.html;
    if (d.low_res && d.low_res < 1) {
      // Draw small first, then stretch that bitmap back up.
      const small = 2 * d.low_res;
      const w = Math.round(width * small);
      const h = Math.round(app.height * small);
      const rgb = await shoot(dir, 'small', page(`<div style="width:${width}px;height:${app.height}px;background:${th.bg}">${app.html}</div>`, th),
        w / small, h / small, small);
      inner = `<img style="display:block;width:${width}px;height:${app.height}px" src="data:image/png;base64,${encodePng(rgb, w, h, 0).toString('base64')}">`;
    }
    const shown = damaged(inner, width, app.height, d, th);
    const STRIP_H = 40;
    const strip = `<div style="width:${shown.width}px;height:${STRIP_H}px;box-sizing:border-box;padding:0 10px;display:flex;align-items:center;justify-content:center;`
      + `text-align:center;background:#fff;color:#111;border-top:2px solid #111;font-size:11px;line-height:15px">${STRIP}</div>`;
    const height = shown.height + STRIP_H;
    const rgb = await shoot(dir, 'full', page(shown.html + strip, th), shown.width, height, 2);
    let png;
    for (const bits of [0, 2, 3, 4]) {
      png = encodePng(rgb, shown.width * 2, height * 2, bits);
      if (png.length <= SIZE_LIMIT) break;
    }
    await writeFile(outPath, png);
    console.log(`${outPath}: ${shown.width * 2}x${height * 2}, ${Math.round(png.length / 1024)} KB`);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

try {
  await main();
} catch (err) {
  console.error(err instanceof SpecError ? err.message : `FAILED: ${err.message}`);
  process.exitCode = 1;
}
