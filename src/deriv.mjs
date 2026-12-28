import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ENDPOINT = 'wss://api.derivws.com/trading/v1/options/ws/public';
const DATA_DIR = fileURLToPath(new URL('../data/ticks/', import.meta.url));
const TIMEOUT_MS = 8000;
const MAX_IN_FLIGHT = 10;
const CAP = 2000; // most ticks one call returns; the earliest are dropped beyond it
export const HISTORY_SECONDS = 365 * 86400;

export class TicksError extends Error {
  constructor(code, message = code) {
    super(message);
    this.name = 'TicksError';
    this.code = code;
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Validate one ticks_history response against the window that was asked for. */
export function parseHistory(msg, { start, end, now = nowSeconds() }) {
  if (msg?.error) {
    const code = msg.error.code === 'InvalidSymbol' ? 'bad_symbol' : 'unreachable';
    throw new TicksError(code, `${msg.error.code}: ${msg.error.message}`);
  }
  const { times, prices } = msg?.history ?? {};
  const pip = msg?.pip_size;
  if (!Array.isArray(times) || !Array.isArray(prices) || times.length !== prices.length
    || !Number.isInteger(pip) || pip < 0 || !times.every(Number.isInteger) || !prices.every(Number.isFinite)) {
    throw new TicksError('unreachable', 'malformed response from the price server');
  }
  // Past the 365-day limit the server returns today's ticks, or silently cuts the
  // start of a window that straddles it. Neither is an error on its side.
  const tooOld = start < now - HISTORY_SECONDS;
  if (times.some((t) => t < start || t > end)) {
    throw new TicksError(tooOld ? 'too_old' : 'outside_window', 'server returned ticks outside the requested window');
  }
  if (tooOld) throw new TicksError('too_old', 'window starts more than 365 days ago');
  return { pip, times, prices: prices.map((p) => p.toFixed(pip)) };
}

/** True when two {pip,times,prices} series are identical. */
export function sameSeries(a, b) {
  return a.pip === b.pip
    && a.times.length === b.times.length && a.prices.length === b.prices.length
    && a.times.every((t, i) => t === b.times[i])
    && a.prices.every((p, i) => p === b.prices[i]);
}

/** Decide what to return given the live series (or live error) and the saved copy. */
export function reconcile(live, liveError, saved) {
  if (liveError) {
    if (saved && (liveError.code === 'unreachable' || liveError.code === 'too_old')) {
      return { series: saved, source: 'saved', checked_live: false };
    }
    throw liveError;
  }
  if (saved && !sameSeries(live, saved)) {
    throw new TicksError('mismatch', 'live prices differ from the saved copy');
  }
  return { series: live, source: 'live', checked_live: true };
}

let socket = null; // promise of an open WebSocket
let current = null;
let nextId = 1;
const pending = new Map();
let active = 0;
const queue = [];

function dropSocket(ws, reason) {
  if (ws !== current) return;
  current = null;
  socket = null;
  for (const [id, p] of pending) {
    pending.delete(id);
    p.reject(new TicksError('unreachable', reason));
  }
  try { ws.close(); } catch { /* already closed */ }
}

function connect() {
  if (socket) return socket;
  socket = new Promise((resolve, reject) => {
    let ws;
    try {
      ws = new WebSocket(ENDPOINT);
    } catch (err) {
      socket = null;
      reject(new TicksError('unreachable', err.message));
      return;
    }
    current = ws;
    const timer = setTimeout(() => fail('connection timed out'), TIMEOUT_MS);
    const fail = (reason) => {
      clearTimeout(timer);
      dropSocket(ws, reason);
      reject(new TicksError('unreachable', reason));
    };
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(ws); });
    ws.addEventListener('error', () => fail('connection failed'));
    ws.addEventListener('close', () => fail('connection closed'));
    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      const p = pending.get(msg.req_id);
      if (!p) return;
      pending.delete(msg.req_id);
      p.resolve(msg);
    });
  });
  return socket;
}

async function request(body) {
  while (active >= MAX_IN_FLIGHT) await new Promise((r) => queue.push(r));
  active++;
  try {
    const ws = await connect();
    if (ws !== current) throw new TicksError('unreachable', 'connection closed');
    const req_id = nextId++;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(req_id);
        reject(new TicksError('unreachable', 'request timed out'));
        dropSocket(ws, 'request timed out');
      }, TIMEOUT_MS);
      pending.set(req_id, {
        resolve: (m) => { clearTimeout(timer); resolve(m); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      ws.send(JSON.stringify({ ...body, req_id }));
    });
  } finally {
    active--;
    queue.shift()?.();
  }
}

export function closeDeriv() {
  if (current) dropSocket(current, 'closed by caller');
}

async function fetchLive(symbol, start, end) {
  const msg = await request({ ticks_history: symbol, start, end, style: 'ticks', count: 5000 });
  const series = parseHistory(msg, { start, end });
  if (series.times.length < CAP || start >= end) return series;
  const mid = Math.floor((start + end) / 2);
  const [a, b] = await Promise.all([fetchLive(symbol, start, mid), fetchLive(symbol, mid + 1, end)]);
  return joinSeries(a, b);
}

/** Join two series in time order, dropping duplicated times. */
export function joinSeries(a, b) {
  if (a.pip !== b.pip) throw new TicksError('unreachable', 'pip size changed between responses');
  const byTime = new Map();
  for (const s of [a, b]) s.times.forEach((t, i) => byTime.set(t, s.prices[i]));
  const times = [...byTime.keys()].sort((x, y) => x - y);
  return { pip: a.pip, times, prices: times.map((t) => byTime.get(t)) };
}

async function readSaved(path, { symbol, start, end }) {
  try {
    const s = JSON.parse(await readFile(path, 'utf8'));
    const ok = s.symbol === symbol && s.start === start && s.end === end && Number.isInteger(s.pip)
      && Array.isArray(s.times) && Array.isArray(s.prices) && s.times.length === s.prices.length
      && s.times.length > 0 && s.times.every((t) => Number.isInteger(t) && t >= start && t <= end)
      && s.prices.every((p) => typeof p === 'string');
    return ok ? s : null;
  } catch {
    return null;
  }
}

export async function getTicks({ symbol, start, end }) {
  if (typeof symbol !== 'string' || !/^\w{2,30}$/.test(symbol)) throw new TicksError('bad_symbol');
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) {
    throw new TicksError('outside_window', 'invalid time window');
  }
  const path = `${DATA_DIR}${symbol}_${start}_${end}.json`;
  const saved = await readSaved(path, { symbol, start, end });

  let live = null;
  let liveError = null;
  try {
    live = await fetchLive(symbol, start, end);
  } catch (err) {
    if (!(err instanceof TicksError)) throw err;
    liveError = err;
  }

  const { series, source, checked_live } = reconcile(live, liveError, saved);
  if (series.times.length === 0) throw new TicksError('no_ticks', 'no ticks in this window');

  // A window that has not finished yet is incomplete, so it is never saved.
  if (source === 'live' && !saved && end < nowSeconds() - 5) {
    try {
      await mkdir(DATA_DIR, { recursive: true });
      await writeFile(path, JSON.stringify({ symbol, start, end, pip: series.pip, times: series.times, prices: series.prices }));
    } catch { /* the saved copy is optional */ }
  }

  const ticks = series.times.map((t, i) => ({ t, p: series.prices[i] }));
  return { symbol, start, end, ticks, source, checked_live };
}

export function getManyTicks(windows) {
  return Promise.all(windows.map((w) => getTicks(w).catch((err) => {
    if (err instanceof TicksError) return err;
    throw err;
  })));
}
