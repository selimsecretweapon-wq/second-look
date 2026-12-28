// Local web server for the replay page. Listens on 127.0.0.1 only.
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = join(ROOT, 'web');
const CASES = join(ROOT, 'cases');
const RESULTS = resolve(ROOT, process.env.RESULTS_DIR || 'out');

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

async function allResults() {
  let names = [];
  try { names = await readdir(RESULTS); } catch { return []; }
  const results = [];
  for (const name of names.filter((n) => /^case-.*\.json$/.test(n))) {
    try { results.push(JSON.parse(await readFile(join(RESULTS, name), 'utf8'))); }
    catch (error) { console.error(`Skipped ${name}: ${error.message}`); }
  }
  return results.sort((a, b) => String(a.id).localeCompare(String(b.id)));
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

async function handleLook(req, res) {
  // The Host and content-type checks stop other web pages from starting a run on this machine.
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) {
    return fail(res, 403, 'This server only answers requests made on this computer.');
  }
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    return fail(res, 415, 'Send the request as JSON.');
  }
  let body;
  try { body = JSON.parse(await readBody(req)); }
  catch { return fail(res, 400, 'The request could not be read.'); }

  const id = body?.case_id;
  const complaint = typeof body?.complaint === 'string' ? body.complaint.trim() : '';
  if (typeof id !== 'string' || !/^case-[a-z]$/.test(id)) return fail(res, 400, 'Choose one of the sample trades.');
  if (!complaint) return fail(res, 400, 'Write what went wrong first.');
  if (complaint.length > 1500) return fail(res, 400, 'Keep it to 1500 characters or fewer.');
  if (busy) return fail(res, 429, 'Another check is still running. Try again in a few seconds.');

  busy = true;
  try {
    let trade;
    try { trade = JSON.parse(await readFile(join(CASES, `${id}.json`), 'utf8')).trade; }
    catch { return fail(res, 404, 'That sample trade does not exist.'); }
    const { look } = await import('./pipeline.mjs');
    json(res, 200, await look({ id, complaint, trade }));
  } catch (error) {
    console.error(error);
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
    const pathname = (req.url || '/').split('?')[0];
    if (pathname === '/api/look' && req.method === 'POST') return await handleLook(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return fail(res, 405, 'Method not allowed.');
    if (pathname === '/api/cases') return json(res, 200, await allResults());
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
