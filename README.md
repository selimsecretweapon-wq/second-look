# Second Look

A trader complains about a trade in messy words, in any language. Second Look turns that into exact
points, replays the trade on Deriv's published prices, and matches the evidence to each thing they said.

The answer is one of three: **client right**, **trade correct**, or **can't be proven**. The client gets a
few plain sentences in their own language and a replay they can press play on.

![The replay page](docs/screenshot.png)

## Open it

You need Node 22.13 or newer. Nothing to install.

```
npm start        # the replay page, with the three saved cases. No AI and no internet needed.
npm run demo     # runs all three complaints from start to finish and scores them. About 20 seconds.
npm test         # price and time maths, settlement, verdict rules
```

`npm run demo` and the "Try it in your own words" box need [Claude Code](https://claude.com/claude-code), signed in.

## The three cases

The trades are invented. The prices are real Deriv ticks from December 2026.

| | The client says | What the replay finds |
|---|---|---|
| A, Russian | "The chart shows it went up and you say I lost" | **Trade correct.** The prices they quote are real, but from three hours before the trade. Their chart was on UTC+3, the trade record on GMT. |
| B, English | "It was above my entry when the timer hit zero" | **Client right.** The record used a price from one second after the end. |
| C, Arabic | "The app froze and my trade opened late" | **Can't be proven.** An earlier start would have won, so it matters, but published prices don't show when a button was pressed. |

## Who does what

| Step | Done by |
|---|---|
| Read the complaint into exact points, each tied to the client's own words | AI |
| Fetch prices, find entry and exit, settle, find the client's timezone, replay "what if it had opened on time" | Code |
| Match evidence to each point | AI |
| Decide the verdict | Code. The AI can only push it towards "can't be proven". |
| Write the answer in the client's language | AI, without numbers |

**The AI cannot make up a number.** It writes `{{entry_price}}`, and code fills in the value. An answer with
a typed digit is rejected. A quote that isn't in the complaint word for word is rejected. If the AI fails the
check twice, the client gets the plain verdict sentence instead.

**The timezone is found, not guessed.** Code takes the prices the client quoted and looks for them at that
clock time in 40 timezones. It only counts when every quoted price fits and exactly one timezone does.

**The answer key is out of reach.** It was written by hand and committed before the pipeline existed (see
`git log`). The demo runs the pipeline in Node's permission sandbox without access to `answer-key/`. It tries
to open the key first and stops if it can. The `claude` program itself runs outside that sandbox, with every
tool switched off and in an empty working folder.

## What it does not do

- It checks published prices and published rules. It does not judge whether the price feed is fair.
- It never accuses anyone. When the record and the rules differ, it says so and asks for a review.
- Rise/Fall with a time length only. Tick-length trades, "Allow equals" and early sell-back are not covered.
- It starts from a trade record it is given. It does not log in to an account or look trades up.

Deriv describes the entry price in two slightly different ways. Second Look settles under both, and if they
give different winners it says "can't be proven". The sources are in [docs/RULES.md](docs/RULES.md).

## Swapping in an API key

All AI calls go through `ask()` in [src/ai.mjs](src/ai.mjs), which runs `claude -p`. Replace the body of that
one function to use an API. There are no keys in this repo.

## Credits

- Prices: Deriv's public WebSocket API. Not made by or for Deriv.
- Typeface: [Rubik](https://github.com/googlefonts/rubik), SIL Open Font License 1.1 (`web/fonts/OFL.txt`).
- No other third-party code. GitHub was searched for an existing trade-dispute replay and none turned up.
  [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache-2.0) was considered, but the
  slow-motion finish line needed its own drawing.

MIT licence.
