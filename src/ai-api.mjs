// Prepared for later: the same AI step through an Anthropic API key. It has never been run against the real API.
//   npm install @anthropic-ai/sdk
//   SECOND_LOOK_AI=api ANTHROPIC_API_KEY=... SECOND_LOOK_MAX_USD=2 npm start
// The key is read from the environment by the SDK and is never written anywhere.
import { readFileSync, writeFileSync } from 'node:fs';
import { AiError } from './ai.mjs';

const MODEL = 'claude-sonnet-5-6';
const USD_PER_TOKEN = { input: 2 / 1e6, output: 10 / 1e6 }; // published price, checked December 2026
const MAX_TOKENS = 6000;
const LEDGER = new URL('../out/spend.json', import.meta.url);

// Counts what was spent and holds back the most a call could still cost, so calls running side by side cannot pass the limit.
export function budget(limit, spent = 0, onChange = () => {}) {
  let held = 0;
  return {
    get spent() { return spent; },
    reserve(most) {
      if (!(limit > 0)) throw new AiError('Set SECOND_LOOK_MAX_USD to the most you want to spend, for example 2.');
      if (spent + held + most > limit) throw new AiError(`Stopped before the next AI call: it could pass your limit of ${limit} USD (${spent.toFixed(2)} spent).`);
      held += most;
      return actual => { held -= most; spent += actual; onChange(spent); };
    },
  };
}

// A token is never shorter than one byte, so bytes are a safe upper bound for the input.
// A picture is billed by its size in pixels; 5,000 tokens is above the most one can cost.
const PICTURE_TOKENS = 5000;
export const mostItCanCost = (text, picture = null) => (picture ? PICTURE_TOKENS * USD_PER_TOKEN.input : 0) + Buffer.byteLength(text) * USD_PER_TOKEN.input + MAX_TOKENS * USD_PER_TOKEN.output;

let purse;
function openPurse() {
  let spent = 0;
  try { spent = JSON.parse(readFileSync(LEDGER, 'utf8')).usd; } catch { /* first use */ }
  return budget(Number(process.env.SECOND_LOOK_MAX_USD), spent, usd => writeFileSync(LEDGER, JSON.stringify({ usd }) + '\n'));
}

export async function askApi({ system, prompt, schema, picture = null }) {
  let Anthropic;
  try { ({ default: Anthropic } = await import('@anthropic-ai/sdk')); }
  catch { throw new AiError('The API path needs one package: npm install @anthropic-ai/sdk'); }
  purse ??= openPurse();
  const most = mostItCanCost(system + prompt + JSON.stringify(schema), picture);
  const settle = purse.reserve(most);
  let cost = most; // if anything goes wrong before the bill is known, assume the worst
  try {
    // No automatic retries: a retry is a second bill the limit would not see.
    const client = new Anthropic({ maxRetries: 0, timeout: 90_000 });
    const r = await client.messages.create({
      model: MODEL, max_tokens: MAX_TOKENS, system,
      output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      messages: [{ role: 'user', content: picture
        ? [{ type: 'image', source: { type: 'base64', media_type: picture.media_type, data: picture.data } }, { type: 'text', text: prompt }] : prompt }],
    });
    const u = r.usage;
    cost = (u.input_tokens + (u.cache_creation_input_tokens ?? 0) * 2 + (u.cache_read_input_tokens ?? 0)) * USD_PER_TOKEN.input + u.output_tokens * USD_PER_TOKEN.output;
    if (r.stop_reason !== 'end_turn') throw new AiError(`The AI stopped early (${r.stop_reason}).`);
    return JSON.parse(r.content.find(b => b.type === 'text').text);
  } catch (e) {
    throw e instanceof AiError ? e : new AiError(`The AI step failed: ${e.message.slice(0, 200)}`);
  } finally { settle(cost); }
}
