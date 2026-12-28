# Second Look

**A trader says "you cheated me". Second Look finds the trade, replays it on Deriv's real published prices,
and shows both sides what happened.**

"It was above my entry when the timer hit zero!!" To answer that, support has to find the trade, sort out time zones
and compare ticks, and the client gets a paragraph they may not believe. Here the client gets a replay that makes sense
in about five seconds and a short answer in their own language. Staff get the evidence, point by point.

![A trade that won, but the record used a price from one second too late](docs/screenshot.png)

## Run it

Node 22.13 or newer. Nothing to install, no key, no account, no internet.

```
npm run demo     # all 25 cases from saved AI answers, scored, in a few seconds
npm start        # the client page and the staff page
```

## Results

| | AI | Keyword rules |
|---|---|---|
| 15 open cases, used while building | 15 | 15 |
| **10 hidden cases**, opened once after the code froze | **10** | **9** |

Right means the right trade out of about 30, the right verdict and the right amount, or a question when two
trades fit. Nothing was changed after the hidden run.

**What this says about the AI, honestly:** on the score, not much. Most of a verdict is price and time maths, which is
code in both columns, and the author of the keyword rules had seen the open complaints. The rules also only cover
the phrasings someone listed. On six rougher complaints, tried before the freeze and not part of the score, the AI got
six and the rules three ([details](docs/EXAM.md)). And rules cannot write the answer.

The languages are English, Russian, Arabic, Hindi, Spanish, Vietnamese, French and Portuguese.

## How it works

| Step | Who |
|---|---|
| Turn messy words into exact points and clues, each tied to a quote | AI |
| Find the trade in the history, or ask one short question | AI, and code checks that no other trade fits as well |
| Fetch prices, settle, test 40 time zones and 9 other indexes against the prices they quote | Code |
| Match the evidence to each point | AI |
| **Decide: client right, trade correct, or can't be proven** | **Code.** The AI's reading can only push it towards "can't be proven" |
| Write the answer in the client's language | AI, with blanks where code fills in every number |

- **The AI cannot make up a price.** A typed digit, or a quote that isn't in the complaint, is rejected.
- **The pipeline cannot read the answer key.** Node's permission sandbox blocks it, and each run proves that first.
- **Saved runs are real runs.** Only the AI's answers and the prices are read from disk (`saved/`). All other code runs.
- **Prices are never older than 365 days.** Asked for more, Deriv's feed returns today's prices without an error, so
  Second Look refuses instead.

The rules it applies, with quotes and links, are in [docs/RULES.md](docs/RULES.md).

## Limits

- It checks published prices and published rules. It does not judge whether the price feed is fair, and it never accuses anyone.
- Clients, trades and errors are invented. No real complaint has been through it yet.
- 25 cases is a small test, and both the cases and the system were written by AI models from the same family.
- Rise/Fall with a time length only. No early sale, tick trades or "Allow equals".
- When a client says they pressed earlier, only Deriv's order log can prove it. Second Look says so and stops there.

## Your own complaint

Write one in the box on the client page. This needs [Claude Code](https://claude.com/claude-code), signed in, and about 20 seconds.
`npm run live` asks the AI all 25 cases again.

An Anthropic API key can replace Claude Code. The path is written, with a hard spending limit, but **has never been run
against the real API**:

```
npm install @anthropic-ai/sdk
SECOND_LOOK_AI=api SECOND_LOOK_MAX_USD=2 npm start     # reads ANTHROPIC_API_KEY from your environment
```

## Which AI did what

- **Claude Sonnet** is the AI inside the product, called through Claude Code.
- **Claude Opus** (in Claude Code) designed it, wrote the pipeline, the verdict rules, the 15 open cases and their key.
- **Claude Sonnet** subagents wrote the replay, the pages, the account builder and the keyword rules. A separate one
  wrote the hidden exam without seeing the code. Two more played an annoyed trader and a tired CTO, and the pages were
  changed after what they said.
- **Selim** set the goal, the rules and the limits.

## Credits

Prices and rules from [Deriv](https://deriv.com)'s public API and pages. Not made by or for Deriv. Typeface
[Rubik](https://github.com/googlefonts/rubik) (SIL Open Font License, `web/fonts/OFL.txt`). No other third-party code. MIT licence.
