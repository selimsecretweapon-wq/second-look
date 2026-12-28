// npm run demo: three complaints from start to finish, then scored against the answer key.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rmSync, readdirSync } from 'node:fs';
import { report } from './report.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// Old results go first, so a failed run can never be scored on yesterday's answers.
for (const f of readdirSync(root + 'out')) if (/^case-[a-z]\.json$/.test(f)) rmSync(root + 'out/' + f);

const flags = ['--no-warnings', '--permission', '--allow-child-process',
  ...['src', 'cases', 'data', 'out', 'package.json'].map(p => `--allow-fs-read=${root}${p}`),
  ...['data/ticks', 'out'].map(p => `--allow-fs-write=${root}${p}`)];
// Newer Node versions also lock the network and need this flag; older ones do not know it.
if (process.allowedNodeEnvironmentFlags.has('--allow-net')) flags.push('--allow-net');

const run = spawnSync(process.execPath, [...flags, root + 'src/run-cases.mjs'], { stdio: 'inherit' });
if (run.status !== 0) process.exit(run.status ?? 1);
process.exit(report(root) ? 0 : 1);
