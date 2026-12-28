# The hidden exams

## First exam, 10 cases

A separate AI agent wrote ten cases with accounts and answer keys, in a folder outside this repository. It was given
[CASES.md](CASES.md) and the tools in `tools/`, and told not to open the code, the open cases or their key.

1. A fingerprint of its folder was committed in `answer-key/EXAM-SEAL.md` before the folder was opened.
2. The code was frozen: tag `code-freeze`.
3. The ten cases were copied in and run once. **AI 10 of 10, keyword rules 9 of 10.** The commit after the freeze
   holds that result, with no change in `src/`.
4. The pipeline then changed: pictures, tested explanations, the client's own clock. So the ten cases were run again with
   the new version: **AI 10 of 10, keyword rules 9 of 10.** The same, but they were no longer unseen.

Check the fingerprint yourself:

```
mkdir /tmp/exam && mkdir /tmp/exam/accounts /tmp/exam/cases
cp answer-key/exam-key.json /tmp/exam/ && cp cases/exam-*.json /tmp/exam/cases/
for c in $(grep -ho '"client": *"[a-z]*"' cases/exam-*.json | cut -d'"' -f4 | sort -u); do cp accounts/$c.json /tmp/exam/accounts/; done
cd /tmp/exam && find accounts cases exam-key.json -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256
```

## Second exam, 20 cases

The first exam was too easy to show what the AI is for. So another separate agent (Claude Sonnet) read how real traders
complain in public reviews, noted the patterns without copying words or names, and wrote 20 cases: missing details, slang,
relative time, two trades mixed up, second-hand claims, several complaints at once, five with a picture. It got
[CASES.md](CASES.md), [PICTURES.md](PICTURES.md) and the tools. It only wrote down which trade each complaint is about and what it
rests on. Code worked out the true answers (`tools/make-key.mjs`).

1. The fingerprint was committed in `answer-key/EXAM-SEAL.md`, and the code frozen: tag `code-freeze-2`.
2. The folder was opened, copied in and run once. **AI 20 of 20, keyword rules 8 of 20.** The next commit holds that result.
3. Nothing in `src/` has changed since. `web/` changed only so the same pages can also run as an online demo. `src/keywords.mjs` has not changed since the first exam.

**What went wrong with it.** The writer was not supposed to know about the keyword rules or our scores. When it finished, it
reported that the text of the project goal had been passed to it with its instructions. So it had seen that the rules
exist, that they scored 24 of 25, and one example complaint, now `case-16`. It says it did not aim at the rules or copy the example. That
cannot be checked, and it may have made the exam harder for the rules. We ran it anyway and say so here.

**What the score misses.** All 20 answers were read against the key. In `exam2-02` the verdict is right, but the AI missed
that the client's chart shows another market (Volatility 50, not 50 (1s)). The other 19 give the right reason or ask
the right question.

Every miss, in one line each, is in `answer-key/misses.json`, on the staff page and in `npm run demo`.

```
rm -rf /tmp/exam2 && mkdir -p /tmp/exam2/accounts /tmp/exam2/cases /tmp/exam2/pictures
cp answer-key/exam2-intents.json /tmp/exam2/intents.json && cp answer-key/exam2-key.json /tmp/exam2/key.json
cp cases/exam2-*.json /tmp/exam2/cases/ && cp pictures/exam2-*.png /tmp/exam2/pictures/
for c in $(grep -ho '"client": *"[a-z]*"' cases/exam2-*.json | cut -d'"' -f4 | sort -u); do cp accounts/$c.json /tmp/exam2/accounts/; done
cd /tmp/exam2 && find accounts cases pictures intents.json key.json -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256
```

## Six rougher complaints, outside the score

Written by the same AI that built the pipeline, and tried live before the first freeze. They are not saved cases, so this is a
note and not a result.

| Complaint, in short | Right move | AI | Keyword rules |
|---|---|---|---|
| German: "my last trade last night won, but shouldn't 20 plus the win be 57.78?" | trade correct | right | asked which trade |
| Chinese: two losses in a row, "on the second one I tapped sell and nothing happened" | can't be proven | right | asked which trade |
| Spanish: "two losses in a row, the second one ended higher" | trade correct | right | asked which trade |
| Hinglish: "last night's final trade, I closed at 2518 something" | trade correct | right | right |
| Turkish: a losing Rise, "but the price went up", and two trades fit | ask | right | right |
| English: "why did my gold trade lose", with no gold trade in the account | ask | right | right |
