# Second Look

**[Open the demo](https://second-look-e3e.pages.dev)**: 48 saved cases, nothing to install.

**A trader says "you cheated me". Second Look finds the trade, replays it on Deriv's real published prices,
and shows both sides what happened.**

"It was above my entry when the timer hit zero!!" To answer that, support has to find the trade, sort out time zones
and compare ticks, and the client gets a paragraph they may not believe. Here the client gets a replay that makes sense
in about five seconds and a short answer in their own language. Staff get the evidence, point by point.

![A trade that won, but the record used a price from one second too late](docs/screenshot.png)

## Run it

Node 22.13 or newer. Nothing to install, no key, no account, no internet.

```
git clone https://github.com/selimsecretweapon-wq/second-look && cd second-look
npm run demo     # all 48 cases from saved AI answers, scored, in a few seconds
npm start        # the client page and the staff page
```

## What would break without the AI?

We ran plain keyword rules on the same complaints. They use the same price maths and the same verdict code; only the
reading is different. On 20 new complaints written the way people really complain, the AI got 20 right and the rules 8.

- **Clients who are owed money get missed.** In 3 of the 6 cases where the client was right, the rules did not see it:
  113.90 USD in all. One client was told the trade was correct, because the rules checked the wrong trade.
- **Clients get asked what they already said.** 9 times the rules asked which trade, when the message or the picture settled it.
- **Claims that prices can't prove get a flat "correct".** Twice the rules missed "I tapped sell and nothing happened".
- **Pictures and answers disappear.** Rules cannot read a screenshot, or write a reply in the client's language.

What would not break: the replay, the settlement and the verdict. Those are code.

## Results

| | AI | Keyword rules |
|---|---|---|
| **Second hidden exam, 20 cases** | **20** | **8** |
| of those, words only (15) | 15 | 7 |
| of those, with a picture (5) | 5 | 1 |
| **First hidden exam, 10 cases** | **10** | **9** |
| Open cases, used while building (18) | 18 | 16 |

Right means the right trade out of about 30, the right verdict and the right amount, or a question when two trades fit.
Each hidden exam was sealed, then run once after the code froze. The first was run again when pictures were added, with
the same score. The keyword rules have not changed since the first exam. `npm run demo` prints every miss with its reason.

The complaints are in English, Russian, Arabic, Hindi, Spanish, Vietnamese, French, Portuguese, Turkish, Indonesian and
Swahili, some of them mixed.

**Read these scores with care:**
- The first exam was too easy: tidy complaints that rules can read. The second was made harder on purpose.
- The writer of the second exam was meant to know nothing about the keyword rules. By our mistake it saw that they exist
  and how they scored on the first exam. It says it did not aim at them. We cannot prove that ([details](docs/EXAM.md)).
- Right is not perfect. In `exam2-02` the client sent a chart of a different market. The AI got the trade and the verdict
  right, but never told them it was the wrong chart. The score does not catch that. We did not fix it after the exam.

## Pictures

A client can attach a screenshot. The AI reads the market, times and prices from it, and says what it could not read. Those
are claims to check, never proof, and Second Look does not judge whether a picture is real. Here the client's price
is real, but from 2 seconds after the end:

![A client's chart, and the replay showing that the price in it came 2 seconds after the end](docs/picture-case.png)

The staff page shows the AI's work in plain lines:

![What the AI understood, which trades it considered, which explanations it tested and dropped](docs/ai-work.png)

## How it works

| Step | Who |
|---|---|
| Turn messy words and pictures into exact points and clues, each tied to a quote | AI |
| Find the trade in the history, or ask one short question | AI, and code checks that no other trade fits as well |
| Fetch prices, settle, test 40 time zones and 9 other indexes against the prices they quote | Code |
| Match the evidence to each point, test possible explanations and drop the ones it does not support | AI |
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
- 48 cases is a small test, and both the cases and the system were written by AI models from the same family.
- One disputed trade per message. Other complaints in it, such as a slow withdrawal, are not looked into.
- Rise/Fall with a time length only. No early sale, tick trades or "Allow equals".
- When a client says they pressed earlier, only Deriv's order log can prove it. Second Look says so and stops there.

## Your own complaint

The online demo has saved cases only. On your own computer, run `npm start` and write one in the box on the client page.
This needs [Claude Code](https://claude.com/claude-code), signed in, and about 20 seconds.
`npm run live` asks the AI all 48 cases again.

An Anthropic API key can replace Claude Code. The path is written, with a hard spending limit, but **has never been run
against the real API**:

```
npm install @anthropic-ai/sdk
SECOND_LOOK_AI=api SECOND_LOOK_MAX_USD=2 npm start     # reads ANTHROPIC_API_KEY from your environment
```

## Which AI did what

- **Claude Sonnet** is the AI inside the product, called through Claude Code.
- **Claude Opus** (in Claude Code) designed it, wrote the pipeline, the verdict rules, the 18 open cases and their key.
- **Claude Sonnet** subagents wrote the replay, the pages, the account builder and the keyword rules. A separate one
  wrote each hidden exam without seeing the code. Others made the picture tool and the picture view. Two more played an annoyed trader and a tired CTO, and the pages were
  changed after what they said.
- **Selim** set the goal, the rules and the limits.

## Credits

Prices and rules from [Deriv](https://deriv.com)'s public API and pages. Not made by or for Deriv. Typeface
[Rubik](https://github.com/googlefonts/rubik) (SIL Open Font License, `web/fonts/OFL.txt`). No other third-party code.

## Licence

All rights reserved. Hackathon reviewers may clone it, run it and evaluate it. See [LICENSE](LICENSE).
