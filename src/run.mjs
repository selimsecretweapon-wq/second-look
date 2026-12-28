// The one command. npm run demo [-- case-04]   all cases from saved answers, scored. With an id: that case in full.
//                  npm run live [-- --set open|exam|exam2]  asks the AI again and saves what it says.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { score, printTable, printCase } from './report.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const only = args.find(a => /^(case|exam|exam2)-\d\d$/.test(a));
mkdirSync(root + 'out', { recursive: true });

// The cases run in a process that cannot open the answer key. Node itself blocks it.
const flags = ['--no-warnings', '--permission', '--allow-child-process',
  ...['src', 'cases', 'accounts', 'pictures', 'saved', 'out', 'package.json', 'node_modules'].filter(p => existsSync(root + p)).map(p => `--allow-fs-read=${root}${p}`),
  ...['saved', 'out'].map(p => `--allow-fs-write=${root}${p}`)];
// Newer Node versions also lock the network and need this flag; older ones do not know it.
if (process.allowedNodeEnvironmentFlags.has('--allow-net')) flags.push('--allow-net');
const run = spawnSync(process.execPath, [...flags, root + 'src/run-cases.mjs', ...args], { stdio: 'inherit' });

const scores = score(root);
if (only) printCase(root, only, scores); else printTable(scores);
process.exit(run.status ?? 1);
