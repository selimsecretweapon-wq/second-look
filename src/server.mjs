// Local web server for the replay page. Listens on 127.0.0.1 only.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web');
const ACCOUNTS = resolve(ROOT, process.env.ACCOUNTS_DIR || 'accounts');
const RESULTS = resolve(ROOT, process.env.RESULTS_DIR || 'out');
const PICTURES = resolve(ROOT, process.env.PICTURES_DIR || 'pictures');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  });
  res.end(body);
}
const json = (res, status, value) => send(res, status, JSON.stringify(value));
const fail = (res, status, error) => json(res, status, { error });

const RESULT_ID = /^(case|exam|exam2)-\d\d$/;
const ACCOUNT_ID = /^[a-z]{2,20}$/;

const SETS = ['open', 'exam', 'exam2'];
const setOf = (id) => (id.startsWith('case') ? 'open' : id.split('-')[0]);

/* The first bytes every picture of a type starts with. */
const MAGIC = {
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  'image/webp': (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

function goodPicture(p) {
  if (typeof p?.data !== 'string' || !Object.hasOwn(MAGIC, p.media_type)) return false;
  if (!p.data || p.data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(p.data)) return false;
  return MAGIC[p.media_type](Buffer.from(p.data.slice(0, 32), 'base64'));
}

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

function firstWords(text) {
  const words = String(text).trim().split(/\s+/);
  let out = words.shift() || '';
  while (words.length && out.length + words[0].length < 40) out += ` ${words.shift()}`;
  return out.length > 48 ? `${out.slice(0, 48)}…` : words.length ? `${out}…` : out;
}

/* The switcher needs only a line per case, the page asks for one case at a time. */
async function caseList() {
  let names = [];
  try { names = await readdir(RESULTS); } catch { return []; }
  const list = [];
  for (const name of names.filter((n) => n.endsWith('.json') && RESULT_ID.test(n.slice(0, -5)))) {
    const id = name.slice(0, -5);
    try {
      const result = await readJson(join(RESULTS, name));
      list.push({ id, set: setOf(id), lang_name: result.complaint.lang_name, first_words: firstWords(result.complaint.text), picture: result.complaint.picture ? true : undefined });
    } catch (error) { console.error(`Skipped ${name}: ${error.message}`); }
  }
  return list.sort((a, b) => SETS.indexOf(a.set) - SETS.indexOf(b.set) || a.id.localeCompare(b.id));
}

async function sendFile(res, file, missing) {
  try { json(res, 200, await readJson(file)); }
  catch (error) {
    if (error.code !== 'ENOENT') console.error(error.message);
    fail(res, 404, missing);
  }
}

function readBody(req, limit = 16_000) {
  return new Promise((done, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= limit) chunks.push(chunk);
    });
    req.on('end', () => (size > limit ? reject(new Error('too large')) : done(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

let busy = false;

const localHost = (req) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');

async function handleLook(req, res) {
  // The Host and content-type checks stop other web pages from starting a run on this machine.
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    return fail(res, 415, 'Send the request as JSON.');
  }
  let body;
  try { body = JSON.parse(await readBody(req, 6_000_000)); }
  catch (error) {
    return error.message === 'too large'
      ? fail(res, 413, 'That picture is too large. Try a smaller one.')
      : fail(res, 400, 'The request could not be read.');
  }

  const clientId = body?.client;
  const contractId = body?.contract_id ?? undefined;
  const complaint = typeof body?.complaint === 'string' ? body.complaint.trim() : '';
  if (typeof clientId !== 'string' || !ACCOUNT_ID.test(clientId)) return fail(res, 400, 'Choose one of the sample clients.');
  const sent = body.picture ?? null;
  const pictureOf = body.picture_of ?? null;
  if (sent !== null && !goodPicture(sent)) return fail(res, 400, 'That picture could not be read. Send a PNG, JPEG or WebP.');
  if (sent === null && pictureOf !== null && !(typeof pictureOf === 'string' && RESULT_ID.test(pictureOf))) {
    return fail(res, 400, 'That sample picture does not exist.');
  }
  if (!complaint && sent === null && pictureOf === null) return fail(res, 400, 'Write what went wrong first.');
  if (complaint.length > 1500) return fail(res, 400, 'Keep it to 1500 characters or fewer.');
  if (busy) return fail(res, 429, 'Another check is still running. Try again in a few seconds.');

  busy = true;
  try {
    // The picture stays in memory: it is never written to disk or logged.
    let picture = sent && { media_type: sent.media_type, data: sent.data, file: null };
    if (!picture && pictureOf) {
      try {
        const data = (await readFile(join(PICTURES, `${pictureOf}.png`))).toString('base64');
        picture = { media_type: 'image/png', data, file: `pictures/${pictureOf}.png` };
      } catch { return fail(res, 404, 'That sample picture does not exist.'); }
    }
    let client;
    try { client = await readJson(join(ACCOUNTS, `${clientId}.json`)); }
    catch { return fail(res, 404, 'That sample client does not exist.'); }
    if (contractId !== undefined && !client.trades.some((t) => t.contract_id === contractId)) {
      return fail(res, 400, 'That trade is not in this account.');
    }
    process.env.SECOND_LOOK_AI ??= 'claude';
    const { look } = await import('./pipeline.mjs');
    json(res, 200, await look({ id: 'live', set: 'open', client, received_at: new Date().toISOString(), complaint, contract_id: contractId, picture }));
  } catch (error) {
    console.error(sent || pictureOf ? `${error?.name}: ${error?.message}` : error);
    const known = ['AiError', 'TicksError'].includes(error?.name);
    fail(res, 500, known ? error.message : 'The check could not be finished. The terminal running the server shows why.');
  } finally {
    busy = false;
  }
}

async function serveStatic(res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch { return fail(res, 400, 'Bad address.'); }
  if (rel === '/') rel = '/index.html';
  const file = resolve(WEB, `.${rel}`);
  if (!file.startsWith(WEB + sep) || rel.includes('\0')) return fail(res, 404, 'Not found.');
  try { send(res, 200, await readFile(file), TYPES[extname(file)] || 'application/octet-stream'); }
  catch { fail(res, 404, 'Not found.'); }
}

const server = createServer(async (req, res) => {
  try {
    if (!localHost(req)) return fail(res, 403, 'This server only answers requests made on this computer.');
    const { pathname, searchParams } = new URL(req.url || '/', 'http://localhost');
    const id = searchParams.get('id') || '';
    if (pathname === '/api/look' && req.method === 'POST') return await handleLook(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method not allowed.');
    if (pathname === '/api/cases') return json(res, 200, await caseList());
    if (pathname === '/api/case') {
      if (!RESULT_ID.test(id)) return fail(res, 404, 'That case does not exist.');
      return await sendFile(res, join(RESULTS, `${id}.json`), 'That case does not exist.');
    }
    if (pathname === '/api/picture') {
      if (!RESULT_ID.test(id)) return fail(res, 404, 'That picture does not exist.');
      try { return send(res, 200, await readFile(join(PICTURES, `${id}.png`)), 'image/png'); }
      catch { return fail(res, 404, 'That picture does not exist.'); }
    }
    if (pathname === '/api/account') {
      if (!ACCOUNT_ID.test(id)) return fail(res, 404, 'That account does not exist.');
      return await sendFile(res, join(ACCOUNTS, `${id}.json`), 'That account does not exist.');
    }
    if (pathname === '/api/score') return await sendFile(res, join(RESULTS, 'score.json'), 'No scores yet.');
    await serveStatic(res, pathname);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) fail(res, 500, 'Something went wrong on the server.');
  }
});

const first = Number(process.env.PORT) || 4173;
let port = first;
server.on('error', (error) => {
  if (error.code === 'EADDRINUSE' && port < first + 10) server.listen(++port, '127.0.0.1');
  else { console.error(error.message); process.exit(1); }
});
server.on('listening', () => console.log(`Second Look is ready at http://127.0.0.1:${port}`));
server.listen(port, '127.0.0.1');

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.closeAllConnections();
    server.close();
    process.exit(0);
  });
}
