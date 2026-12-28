# Data shapes shared by the modules

Prices are **strings with the symbol's pip decimals** ("371.85"). Times are **UTC epoch seconds** (integers).
A tick is `{ "t": 1797953708, "p": "371.85" }`.

## src/deriv.mjs
- `getTicks({symbol, start, end})` -> `{symbol, start, end, ticks, source: "live" | "saved", checked_live: bool}`; throws `TicksError` with `.code` one of `too_old`, `outside_window`, `no_ticks`, `unreachable`, `mismatch`, `bad_symbol`.
- `getManyTicks([{symbol,start,end}, ...])` -> array of the same results or `TicksError` objects, one socket.
- `closeDeriv()`

## src/settle.mjs (pure, no I/O)
- `settle({ticks, start_time, duration_seconds, contract_type, reading})` -> `{entry: tick, exit: tick, end_time, outcome: "won"|"lost"|"refund"}`; reading is `"next_tick"` (default) or `"at_or_after"`.
- `settleBoth(args)` -> `{main, other, agree}`
- `SettleError` with `.code`: `unsupported_contract`, `gap_at_start`, `gap_at_end`, `no_ticks`, `bad_input`.

## Result file, out/<case>.json, also returned by POST /api/look
```json
{
  "id": "case-a", "generated_at": "2026-12-28T18:40:00Z",
  "complaint": { "text": "...", "lang": "ru", "lang_name": "Russian", "dir": "ltr", "english": "..." },
  "points": [ { "id": "p1", "quote": "exact words from the complaint", "meaning_en": "...", "topic": "result_wrong|price_was|opened_late|wrong_direction|payout_wrong|platform_problem|fairness|other",
                "stated": [ { "clock": "15:35", "seconds": null, "price": "368.38" } ] } ],
  "trade": { "...": "as in cases/*.json" },
  "replay": {
    "end_time": 1797954007, "source": "live", "ticks": [ {"t":0,"p":""} ],
    "entry": {"t":0,"p":""}, "exit": {"t":0,"p":""}, "outcome": "lost",
    "client_window": null,
    "what_if": null
  },
  "evidence": [ { "id": "E1", "kind": "settlement|record|payout|quoted|client_clock|start_delay|readings|limits|scope", "title": "...", "finding": "one plain English sentence with values filled in by code" } ],
  "matches": [ { "point": "p1", "evidence": ["E1"], "stance": "supported|contradicted|explained|not_covered|out_of_scope", "why": "..." } ],
  "verdict": { "code": "client_right|trade_correct|cant_be_proven", "label": "Client right", "reason": "...", "amount_due": "18.89 USD, or null" },
  "answer": { "client": "in the client's language", "en": "English" },
  "ai": { "model": "sonnet", "seconds": 9.1 }
}
```
- `replay.ticks` runs from 30 s before the start to 30 s after the end. `replay` is `null` when prices could not be read.
- `client_window` (the clock mix-up): `{ "offset_label": "UTC+3", "offset_hours": 3, "start": epoch, "end": epoch, "ticks": [...], "apart": "3 hours", "quoted": [ {"t","p","clock"} ] }`: the same length of time, where the client was really looking.
- `what_if` (start delay): `{ "start_time": epoch, "end_time": epoch, "delay_seconds": 6, "entry": tick, "exit": tick, "outcome": "won" }`.
