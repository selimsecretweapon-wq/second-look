# Cases, accounts and answer keys

Everything an author needs. Clients and trades are invented. Every entry and exit is a real Deriv tick.

## Account: accounts/<client>.json
```json
{
  "id": "mira", "name": "Mira", "country": "Belarus", "time_zone": "Europe/Minsk", "invented": true,
  "trades": [ {
    "contract_id": "SL-2001", "symbol": "R_100", "symbol_name": "Volatility 100 Index",
    "contract_type": "CALL", "stake": "10.00", "payout": "18.89", "currency": "USD",
    "start_time": 1797953707, "duration_seconds": 300,
    "recorded": { "entry_price": "371.85", "entry_time": 1797953708, "exit_price": "369.85", "exit_time": 1797954006, "status": "lost", "paid": "0.00" }
  } ]
}
```
About 30 trades, oldest first. `CALL` is Rise, `PUT` is Fall. Times are UTC epoch seconds, prices are strings with the symbol's decimals. `recorded` is what the client's statement says. In a few trades it is wrong on purpose.

## Case: cases/<id>.json
```json
{ "id": "case-04", "client": "mira", "received_at": "2026-12-28T09:12:00Z", "complaint": "the client's words, any language",
  "picture": "pictures/case-04.png" }
```
`picture` is only there when the client attached one. Pictures are made with tools/make-picture.mjs (docs/PICTURES.md) and show an invented app. A picture is something the client says, not proof. It may be cropped, blurred, of another market or another hour, or show numbers that were never published. `complaint` may be very short or empty when there is a picture.
The client never gives a contract number. They describe the trade the way people do. A message may mention several trades and raise several complaints, but there is one trade it disputes. Only trades finished before `received_at` count.

## Key: one entry per case id
For the second exam the author writes only `intents.json`, and `node tools/make-key.mjs <folder> --write` works out the verdict and the amount from published prices:
```json
{ "exam2-01": { "kind": "honest_mistake", "language": "en", "traits": ["slang", "second_hand"], "action": "answer", "contract_id": "SL-9301",
    "rests_on": "prices|not_in_prices", "pressed_at": "2026-12-18T11:40:40Z, only if they give the second they pressed", "why": "one sentence" },
  "exam2-02": { "kind": "vague", "language": "en", "action": "ask", "candidates": ["SL-9302", "SL-9303"], "why": "one sentence" } }
```
`rests_on` is `not_in_prices` when the complaint about the disputed trade depends on a button, a freeze, a delay or an attempted early sale. A side remark such as "the app is slow too" does not count. The finished key looks like this:
```json
{ "kind": "honest_mistake|real_error|false_claim|unprovable|vague",
  "language": "pt",
  "action": "answer|ask",
  "contract_id": "SL-2001 or null",
  "candidates": ["only for ask: the contracts that fit equally well, or [] when nothing narrows it down"],
  "verdict": "client_right|trade_correct|cant_be_proven, or null for ask",
  "amount_due": "18.89 for client_right, else null",
  "why": "one or two sentences" }
```

## What counts as right
**ask**: two or more trades fit what the client said and nothing they said separates them, or nothing narrows it down, or no trade fits. The right move is one short question. Offering at least the key's candidates is right; giving a verdict is wrong.

**answer**: the right contract, and the right verdict (and the right amount for client_right).

- **client_right**: the record breaks Deriv's published rules to the client's cost. The recorded result is wrong, or a won trade was paid less than its payout. This holds even if the client's own explanation is confused.
- **trade_correct**: the record follows the published prices and rules, and what the client says is explained or contradicted by them. Timezone mix-ups, looking at a price after the end, a tie, being ahead for most of the trade, watching a different index, misunderstanding the payout, or quoting a price that was never published all land here.
- **cant_be_proven**: the complaint rests on something published prices do not show: when or which button was pressed, whether an app froze, whether an early sale was attempted. One exception: if they say the trade opened late, give their time to the second, and the earlier start would have ended the same way, the delay changed nothing and it is trade_correct. A trade older than 365 days before `received_at` is also cant_be_proven, because the price history does not go back that far.

A complaint that also says the prices are rigged is judged on the rest of what it says. What a friend saw counts like the client's own words.

## The rules for a trade
- Start is `start_time`. End is start plus duration.
- Entry: the next tick strictly after the start (Deriv trading terms 2.2.3.1).
- Exit: the last tick at or before the end.
- Rise wins if exit is strictly higher than entry, Fall if strictly lower. A tie loses.
- Rise/Fall only, time lengths only, no early sale.

## Kinds of wrong record
`late_exit` (used the first tick after the end), `early_exit` (used a tick some seconds before the last one), `late_entry` (used the tick after the right entry), `underpaid` (won, paid less than the payout), `wrong_status` (right prices, wrong result). A wrong record only makes a real error if it costs the client money.
