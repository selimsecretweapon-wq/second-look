// The only door to the AI. Three ways through it, chosen by SECOND_LOOK_AI:
//   claude  runs the Claude Code program on this machine (what this project was built and scored with)
//   api     uses an Anthropic API key, with a hard spending limit (prepared, never used so far)
//   saved   no AI at all: the answers from the last recorded run (chosen by the runner, see tape.mjs)
// The model gets no tools and no files: text and at most one picture in, checked JSON out.
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { already, keyOf, mode, recall, remember } from './tape.mjs';

export const MODEL = process.env.SECOND_LOOK_MODEL || 'sonnet';
export class AiError extends Error { name = 'AiError'; }

const viaApi = () => process.env.SECOND_LOOK_AI === 'api';
export const source = () => (mode() === 'saved' ? 'saved' : viaApi() ? 'api' : 'claude');

export async function ask({ step, system, prompt, schema, picture = null }) {
  const key = keyOf([system, prompt, schema, ...(picture ? [createHash('sha256').update(picture.data).digest('hex')] : [])]);
  if (mode() === 'saved') {
    const hit = recall('ai', key);
    if (!hit) throw new AiError(`There is no saved answer for the "${step}" step. The question to the AI has changed since the last recorded run.`);
    return structuredClone(hit.reply);
  }
  const asked = already('ai', key);
  if (asked) return structuredClone(asked.reply);
  const reply = await (viaApi() ? (await import('./ai-api.mjs')).askApi : askClaude)({ system, prompt, schema, picture });
  remember('ai', key, { step, model: MODEL, reply });
  return structuredClone(reply);
}

// Closing the app also closes an AI step that is still running.
const running = new Set();
process.on('exit', () => running.forEach(c => c.kill()));

// A picture can only be sent as a message, which the claude program takes and answers as a stream of JSON lines.
const message = (prompt, picture) => JSON.stringify({ type: 'user', message: { role: 'user', content: [
  { type: 'image', source: { type: 'base64', media_type: picture.media_type, data: picture.data } }, { type: 'text', text: prompt }] } }) + '\n';

function askClaude({ system, prompt, schema, picture }) {
  const args = ['-p', '--model', MODEL, ...(picture ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['--output-format', 'json']), '--tools', '', '--strict-mcp-config',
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
        ? 'New complaints need the AI. Install Claude Code and sign in once with "claude", or see the README for using an API key. The sample cases work without it.'
        : `The AI step could not start: ${e.message}`));
    });
    child.on('close', () => {
      running.delete(child);
      clearTimeout(timer);
      try {
        const reply = picture ? out.trim().split('\n').map(l => JSON.parse(l)).find(x => x.type === 'result') : JSON.parse(out);
        if (!reply) throw new Error('no answer');
        if (reply.is_error || !reply.structured_output) throw new Error(reply.result || 'no structured answer');
        resolve(reply.structured_output);
      } catch (e) {
        reject(new AiError(`The AI step failed: ${(err || e.message).trim().slice(0, 200)}`));
      }
    });
    child.stdin.end(picture ? message(prompt, picture) : prompt);
  });
}

// Ask, check with code, and give the model one chance to fix what the check found.
export async function askChecked({ step, system, prompt, schema, check, picture = null }) {
  let problems = [];
  for (let attempt = 0; ; attempt++) {
    const extra = problems.length ? `\n\nYour last answer was sent back by a code check:\n- ${problems.join('\n- ')}` : '';
    const reply = await ask({ step, system, prompt: prompt + extra, schema, picture });
    problems = check(reply, attempt);
    if (!problems.length || attempt === 1) return { reply, problems };
  }
}
