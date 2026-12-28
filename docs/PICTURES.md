# Test pictures

`node tools/make-picture.mjs spec.json out.png` draws an invented screenshot from a made up app, DemoTrader. A strip saying so is always added. Only making pictures needs Google Chrome (set `CHROME` if it is elsewhere).

- `style` (required): `chart`, `ticket` or `history`.
- `theme` (`dark` or `light`), `width` (CSS px, 390), `phone_clock`, `title`.
- `chart`: `symbol`, `from`, `to` (ISO with Z or offset), `time_zone` (IANA), `zone_label` (text or null), `axis_times`, `axis_prices`, `last_price`, and `markers`: `[{at, label, show_price, show_time}]`. Prices are real published ticks.
- `rows`: `[[label, value]]` for a ticket (or under a chart). `result`: the big word on a ticket.
- `trades`: `[[name, stake, result, time]]` for a history.
- `damage`: `crop` [left, top, right, bottom] fractions cut off, `blur` px, `tilt` degrees, `photo` true, `glare` {x, y, r}, `cover` [{x, y, w, h}], `low_res` 0.3 to 1. Positions are fractions of the whole screen before cropping (`r` of its width).

Text in `title`, `rows`, `result` and `trades` is drawn exactly as given. Chart times are converted from the ISO times.

A chart that does not say which clock it uses:

```json
{ "style": "chart", "theme": "dark", "phone_clock": "12:47", "title": "Vol 100 (1s)",
  "chart": { "symbol": "1HZ100V", "from": "2026-12-18T11:35:00Z", "to": "2026-12-18T11:45:00Z",
    "time_zone": "Europe/Istanbul", "zone_label": null, "axis_times": true, "axis_prices": true,
    "markers": [{ "at": "2026-12-18T11:39:12Z", "label": "Entry", "show_price": true }],
    "last_price": true } }
```

A blurry, cropped ticket:

```json
{ "style": "ticket", "theme": "light", "title": "Rise Vol 75",
  "result": "LOST", "rows": [["Stake", "10.00 USD"], ["Payout", "0.00 USD"], ["Closed", "18:21"]],
  "damage": { "crop": [0, 0, 0.12, 0.2], "blur": 1.2 } }
```
