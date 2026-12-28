# The hidden exam

A separate AI agent wrote ten cases with accounts and answer keys, in a folder outside this repository. It was given
[CASES.md](CASES.md) and the tools in `tools/`, and told not to open the code, the open cases or their key.

1. A fingerprint of its folder was committed in `answer-key/EXAM-SEAL.md` before the folder was opened.
2. The code was frozen: tag `code-freeze`.
3. The ten cases were copied in and run once. **AI 10 of 10, keyword rules 9 of 10.** The commit after the freeze
   holds that result, with no change in `src/`.
4. Later changes are to the pages and the texts. If the pipeline ever changes, this page has to show both scores.

Check the fingerprint yourself:

```
mkdir /tmp/exam && mkdir /tmp/exam/accounts /tmp/exam/cases
cp answer-key/exam-key.json /tmp/exam/ && cp cases/exam-*.json /tmp/exam/cases/
for c in $(grep -ho '"client": *"[a-z]*"' cases/exam-*.json | cut -d'"' -f4 | sort -u); do cp accounts/$c.json /tmp/exam/accounts/; done
cd /tmp/exam && find accounts cases exam-key.json -type f | LC_ALL=C sort | xargs shasum -a 256 | shasum -a 256
```

## Six rougher complaints, outside the score

Written by the same AI that built the pipeline, and tried live before the freeze. They are not saved cases, so this is a
note and not a result.

| Complaint, in short | Right move | AI | Keyword rules |
|---|---|---|---|
| German: "my last trade last night won, but shouldn't 20 plus the win be 57.78?" | trade correct | right | asked which trade |
| Chinese: two losses in a row, "on the second one I tapped sell and nothing happened" | can't be proven | right | asked which trade |
| Spanish: "two losses in a row, the second one ended higher" | trade correct | right | asked which trade |
| Hinglish: "last night's final trade, I closed at 2518 something" | trade correct | right | right |
| Turkish: a losing Rise, "but the price went up", and two trades fit | ask | right | right |
| English: "why did my gold trade lose", with no gold trade in the account | ask | right | right |
