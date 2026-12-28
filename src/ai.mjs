// The only door to the AI. Swap the body of ask() for an API call and nothing else changes.
// The model gets no tools, no files and no settings: text in, checked JSON out.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

export const MODEL = process.env.SECOND_LOOK_MODEL || 'sonnet';

export class AiError extends Error { name = 'AiError'; }

// Closing the app also closes an AI step that is still running.
const running = new Set();
process.on('exit', () => running.forEach(c => c.kill()));

export function ask({ system, prompt, schema }) {
  const args = ['-p', '--model', MODEL, '--output-format', 'json', '--tools', '', '--strict-mcp-config',
    '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
    '--system-prompt', system, '--json-schema', JSON.stringify(schema)];
  // NODE_OPTIONS is cleared so the pipeline's own read limits are not passed on to the claude program.
  const env = { ...process.env, NODE_OPTIONS: '' };
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: tmpdir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
    running.add(child);
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new AiError('The AI step took longer than 90 seconds.')); }, 90_000);
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (err += d));
    child.stdin.on('error', () => {});
    child.on('error', e => {
      clearTimeout(timer);
      reject(new AiError(e.code === 'ENOENT'
        ? 'The AI step needs Claude Code. Install it, sign in once with "claude", then try again.'
        : `The AI step could not start: ${e.message}`));
    });
    child.on('close', () => {
      running.delete(child);
      clearTimeout(timer);
      try {
        const reply = JSON.parse(out);
        if (reply.is_error || !reply.structured_output) throw new Error(reply.result || 'no structured answer');
        resolve(reply.structured_output);
      } catch (e) {
        reject(new AiError(`The AI step failed: ${(err || e.message).trim().slice(0, 200)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

// Ask, check with code, and give the model one chance to fix what the check found.
export async function askChecked({ system, prompt, schema, check }) {
  let problems = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const extra = problems.length ? `\n\nYour last answer was rejected by a code check. Fix this:\n- ${problems.join('\n- ')}` : '';
    const reply = await ask({ system, prompt: prompt + extra, schema });
    problems = check(reply);
    if (!problems.length) return { reply, problems };
    if (attempt === 1) return { reply, problems };
  }
}
