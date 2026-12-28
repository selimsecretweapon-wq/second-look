// Builds the online demo into dist/: plain files, no server, no AI. Usage: npm run site -- https://its.address
// It asks the real local server for every case, so the demo shows exactly what the local pages show.
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = `${ROOT}dist/`;
const SITE = process.argv[2]?.replace(/\/$/, '');
if (!/^https:\/\/[\w.-]+$/.test(SITE ?? '')) throw new Error('Give the address of the site, such as https://second-look.pages.dev');

const TITLE = 'Second Look: replay the trade a client complains about';
const ABOUT = 'A trader says "you cheated me". Second Look finds the trade, replays it on real published prices and shows both sides what happened. 48 saved cases, all invented.';

rmSync(DIST, { recursive: true, force: true });
for (const dir of ['data/case', 'data/account', 'pictures']) mkdirSync(DIST + dir, { recursive: true });
cpSync(`${ROOT}web`, DIST, { recursive: true, filter: f => !f.endsWith('.DS_Store') });
cpSync(`${ROOT}docs/preview.png`, `${DIST}preview.png`);
cpSync(`${ROOT}LICENSE`, `${DIST}LICENSE.txt`);

const server = spawn(process.execPath, [`${ROOT}src/server.mjs`], { env: { ...process.env, PORT: '4390' }, stdio: ['ignore', 'pipe', 'inherit'] });
try {
  const base = await new Promise((done, fail) => {
    server.stdout.on('data', d => { const m = /http:\S+/.exec(d); if (m) done(m[0]); });
    server.on('exit', () => fail(new Error('The local server did not start.')));
  });
  const get = async path => {
    const r = await fetch(base + path);
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  };
  const cases = await get('/api/cases');
  writeFileSync(`${DIST}data/cases.json`, cases);
  writeFileSync(`${DIST}data/score.json`, await get('/api/score'));
  const clients = new Set();
  let pictures = 0;
  for (const { id, picture } of JSON.parse(cases)) {
    const body = await get(`/api/case?id=${id}`);
    const result = JSON.parse(body);
    for (const o of result.question?.options ?? []) if (!result.follow_ups?.[o.contract_id]) throw new Error(`${id}: no saved answer for ${o.contract_id}`);
    writeFileSync(`${DIST}data/case/${id}.json`, body);
    clients.add(result.client.id);
    if (picture) { writeFileSync(`${DIST}pictures/${id}.png`, await get(`/api/picture?id=${id}`)); pictures++; }
  }
  for (const id of clients) writeFileSync(`${DIST}data/account/${id}.json`, await get(`/api/account?id=${id}`));
  console.log(`${JSON.parse(cases).length} cases, ${pictures} pictures, ${clients.size} accounts`);
} finally { server.kill(); }

const esc = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
for (const [page, path] of [['index.html', '/'], ['staff.html', '/staff']]) {
  const title = page === 'index.html' ? TITLE : 'Second Look: the evidence, for support staff';
  const meta = [['name', 'description', ABOUT], ['property', 'og:type', 'website'], ['property', 'og:site_name', 'Second Look'], ['property', 'og:title', title],
    ['property', 'og:description', ABOUT], ['property', 'og:url', SITE + path], ['property', 'og:image', `${SITE}/preview.png`], ['property', 'og:image:width', '1200'],
    ['property', 'og:image:height', '630'], ['property', 'og:image:alt', 'A replayed trade that finished on the winning side, with the record that said it lost'], ['name', 'twitter:card', 'summary_large_image']]
    .map(([k, n, v]) => `<meta ${k}="${n}" content="${esc(v)}">`).join('\n');
  let html = readFileSync(DIST + page, 'utf8');
  for (const [from, to] of [['<html lang="en">', '<html lang="en" data-demo>'], [/<title>.*<\/title>/, `<title>${title}</title>\n${meta}`]]) {
    if (html.split(from).length !== 2) throw new Error(`${page}: ${from} not found once`);
    html = html.replace(from, () => to);
  }
  writeFileSync(DIST + page, html);
}
writeFileSync(`${DIST}404.html`, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Second Look, page not found</title><link rel="stylesheet" href="/style.css"><body><main class="sheet"><h1>This page does not exist</h1><p><a href="/">Open Second Look</a></p></main></body></html>\n`);
writeFileSync(`${DIST}_headers`, `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Content-Security-Policy: default-src 'self'; img-src 'self' data:; frame-ancestors 'none'\n`);
