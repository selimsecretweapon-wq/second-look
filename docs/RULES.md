# The rules Second Look applies

Read from Deriv's own pages on 2026-12-28, before any verdict code was written.

| Rule | Deriv's wording | Source |
|---|---|---|
| Entry spot (decides) | "For Digital Options, Multipliers, and Accumulator Options, the entry spot is defined as the next tick after our servers process the contract." | [Trading terms 2.2.3.1](https://deriv.com/terms-and-conditions/trading-terms) |
| Entry spot (glossary, shown to staff as a note) | "It is the first tick at or after the start time of your trade contract." | [Glossary](https://deriv.com/trading-terms-glossary) |
| Exit spot | "The exit spot is the latest tick at or before the end time." | [SmartTrader](https://smarttrader.deriv.com/en/explanation), [Glossary](https://deriv.com/trading-terms-glossary) |
| End time | The selected number of minutes after the **start time**, not after the entry tick. | [SmartTrader](https://smarttrader.deriv.com/en/explanation) |
| Rise | "Win payout if Volatility 100 Index is strictly higher than entry spot at 5 minutes after contract start time." | Live `proposal` response, CALL |
| Fall | Same, "strictly lower". | Live `proposal` response, PUT |
| Refund | Rise/Fall is refunded if there are fewer than 2 ticks between start and end. | [SmartTrader](https://dsmarttrader.deriv.com/) |

## Where the two entry wordings differ

They pick different ticks only when a price lands on the exact start second. The trading terms are the
binding text, so they decide. When the glossary would pick another tick, staff see a note with both quotes
and links. It never changes a verdict.

## What the tick history does, tested

- No login: `wss://api.derivws.com/trading/v1/options/ws/public`, `ticks_history`.
- History goes back 365 days. **Ask for anything older and it returns today's prices with no error.**
  A trade older than that is refused before any price is asked for, and every response is also checked against
  the window that was asked for.
- A window that crosses the 365-day limit is cut at the limit, also with no error. A trade is only settled
  when there is a price at or before its start and one after its end.
- At most 2,000 ticks per call, and when there are more it keeps the latest ones.

## Not covered

Tick-length contracts, "Allow equals", forward starts, early sell-back, contracts of a day or more, and
every type other than Rise/Fall. These come back as **can't be proven**, never as a guess.
