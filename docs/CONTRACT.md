# Data shapes shared by the modules

Prices are **strings with the symbol's decimals**. Times are **UTC epoch seconds**. A tick is `{ "t": 1797953708, "p": "371.85" }`.
Accounts, cases and keys are described in CASES.md.

## Result file, out/<case id>.json
```json
{
  "id": "case-01", "set": "open|exam|exam2", "received_at": "2026-12-28T09:12:00Z",
  "client": { "id": "mira", "name": "Mira", "country": "Belarus", "time_zone": "Europe/Minsk" },
  "status": "answered|question",
  "complaint": { "text": "...", "lang": "ru", "lang_name": "Russian", "dir": "ltr", "english": "..." },
  "points": [ { "id": "p1", "quote": "exact words", "meaning_en": "...", "topic": "...", "stated": [ { "clock": "15:35", "seconds": null, "price": "368.38" } ] } ],
  "found": { "contract_id": "SL-1001 or null", "candidates": ["SL-1001"], "searched": 30, "why": "one English sentence on why this trade" },
  "question": null,
  "trade": { "...": "one trade from the account, or null" },
  "scene": "plain|wrong_hour|late_exit|early_exit|late_entry|delay|tie|after_end|led_then_lost|underpaid|wrong_status|wrong_index",
  "headline": { "client": "short line in the client's language", "en": "at most 8 words" },
  "replay": { "...": "see below, or null" },
  "evidence": [ { "id": "E1", "kind": "...", "title": "...", "finding": "one plain English sentence, values filled in by code" } ],
  "matches": [ { "point": "p1", "evidence": ["E1"], "stance": "supported|contradicted|explained|not_covered|out_of_scope", "why": "..." } ],
  "verdict": { "code": "client_right|trade_correct|cant_be_proven", "label": "Client right", "reason": "...", "amount_due": "18.89 USD or null" },
  "answer": { "client": "...", "en": "..." },
  "staff_note": { "title": "...", "text": "...", "changes_result": false, "quotes": [ { "source": "Trading terms 2.2.3.1", "url": "https://...", "quote": "..." } ] },
  "ai": { "model": "sonnet", "source": "saved|claude|api", "steps": 4 },
  "follow_ups": { "SL-2004": { "...": "a full result, the one the client gets if they pick this trade" } }
}
```
With `status: "question"`: `question` is `{ "client": "...", "en": "...", "options": [ { "contract_id": "SL-2004", "trade": {...} } ] }`, options may be empty, and `trade`, `scene`, `headline`, `replay`, `verdict`, `answer`, `staff_note` are null, `evidence` and `matches` are []. `follow_ups` may be missing.

### replay
```json
{
  "start_time": 0, "end_time": 0, "ticks": [ {"t":0,"p":""} ], "source": "live|saved",
  "entry": {"t":0,"p":""}, "exit": {"t":0,"p":""}, "outcome": "won|lost", "contract_type": "CALL|PUT",
  "record": { "entry": {"t":0,"p":""}, "exit": {"t":0,"p":""}, "status": "lost", "paid": "0.00" },
  "client_window": { "offset_label": "UTC+3", "apart": "3 hours", "when": "earlier|later", "start": 0, "end": 0, "ticks": [], "quoted": [ {"t":0,"p":"","clock":"15:35"} ], "symbol_name": "Volatility 100 Index" },
  "what_if": { "start_time": 0, "end_time": 0, "delay_seconds": 6, "entry": {}, "exit": {}, "outcome": "won" },
  "quoted": { "t": 0, "p": "", "seconds_after_end": 4 },
  "ahead_seconds": 212
}
```
`ticks` runs from at least 30 s before the start to 30 s after the end. `client_window`, `what_if` and `quoted` are null when they do not apply. `client_window` is also used for `wrong_index`: same moment, another index, `apart` is null.

### Pictures, trades considered, explanations
- `complaint.picture`: null, or `{ "file": "pictures/case-17.png", "lines": ["Exit 70.4824"], "shows": "...", "unreadable": ["the entry price"] }`. `file` is null for an uploaded picture.
- `points[].from`: `words` or `picture`.
- `found.considered`: `[ { "contract_id": "SL-3017", "kept": false, "why": "..." } ]`. Code sets `kept`.
- `explanations`: `[ { "idea": "...", "kept": false, "why": "...", "evidence": ["E4"] } ]`. Each cites evidence other than the picture.

## Scores, out/score.json
```json
{ "totals": { "open": { "cases": 15, "ai": 0, "keywords": 0 }, "exam": { "cases": 10, "ai": 0, "keywords": 0 } },
  "cases": [ { "id": "case-01", "set": "open", "kind": "honest_mistake", "language": "ru",
    "expected": { "action": "answer", "contract_id": "SL-1001", "verdict": "trade_correct", "amount_due": null },
    "ai": { "action": "answer", "contract_id": "SL-1001", "verdict": "trade_correct", "amount_due": null, "right": true },
    "keywords": { "...": "same shape" } } ] }
```
`totals.exam` may be missing before the exam has been run.
