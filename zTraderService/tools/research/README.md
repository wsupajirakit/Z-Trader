# Research harness

To read what the live server recorded (the trade log with the reason of every trade, the cancelled orders,
the "why no trade" tally, the round archive) into `.local/server-data/<date>/`, use
`python3 -I tools/research/pull_server.py` with a read-only data key; its header has the set-up.

Scores many entry rules on the broker's own 5-minute bid bars (2018-01 to 2026-11, 31
instruments) without look-ahead and with honest costs. A strategy only emits signals; the
simulator fills them and runs the exit specification. Results are in R.

```
node tools/research/run.js --strategies clock --symbols EURUSD --from 2022-01-01 --to 2022-12-31 \
    --out ~/project/Z-Trader/.local/research/runs/smoke
node --test tools/research/test/
```

Run heavy jobs under `nice -n 10`, one at a time. Plain Node.js, CommonJS, no dependencies.

## Layout

| file | what |
|---|---|
| `lib/time.js` | zone offsets cached per UTC date, `localParts`, `fxDay`, `fxDayDow`, `isRollover` |
| `lib/data.js` | `loadBars`, `aggregate` (UTC buckets + `lastIdx`), `fxDays` |
| `lib/costs.js` | `COSTS` table (spread, commission, stop slippage, financing) and `costFor` |
| `lib/sim.js` | `simulate(bars, signal, exit, cost)` and the allocation-free `simulateInto` |
| `lib/features.js` | `buildDayFeatures` and intraday helpers `atrAt`, `erAt`, `rangeOf`, `sessionOpenIdx` |
| `lib/stats.js` | `summarize`, `wilson`, `dayBlockBootstrap`, `bhFdr`, `splitOf` |
| `run.js` | command line runner |
| `strategies/<id>.js` | strategy modules (`clock` = smoke test and session baseline) |
| `test/` | tests written from the specification |

Data: `data/research-history/<SYMBOL>_<TF>.json.gz` = `[[ts_ms, open, high, low, close, tick_volume], ...]`,
oldest first, `ts_ms` = bar OPEN time in UTC, bid prices. A plain `.json` is read only when there
is no `.json.gz`. Bars are missing while the market is closed: never assume rows are 5 minutes apart.

## Conventions

- **Time.** FX day = 17:00 to 17:00 New York, numbered by the New York date on which it ends
  (Sunday 17:00 to Monday 17:00 is Monday). Rollover window = 16:55 to 18:05 New York, both ends
  included. Splits by the UTC date of the signal bar: train to 2022-12-31, validation 2023-2024,
  test from 2025-01-01.
- **Signals.** `{ i, dir, kind: 'MKT'|'STOP'|'LIMIT', px, expireBars, risk, exitAtTs }`; `i` = last
  closed bar at the decision, the earliest fill is bar `i + 1`; `risk` = 1R in price.
- **Fills.** ask = bid + spread. MKT fills at the open of `i + 1` (skipped if that bar opens more than
  30 minutes after bar `i` closed). STOP: buy when `high + spread >= px` at `max(px, open + spread)`,
  sell when `low <= px` at `min(px, open)`, both plus/minus `stopSlip x spread`. LIMIT: buy when
  `low + spread <= px` at `px` (at `open + spread` if the bar opens beyond it), sell when `high >= px`.
  Pending orders live for `expireBars` bars after `i` and are cancelled at `exitAtTs`.
- **Exits, per bar.** Time exits (`timeBars`, `exitAtTs`) at the open first; then the stop (wins when
  stop and target share a bar; exit at `min(stop, open)` minus slippage, mirrored for shorts); then
  the target (exactly at tp; never in the fill bar of a STOP or LIMIT); then break-even and trailing
  react to the closed bar for the next one. Stop and target are measured from the reference price:
  `px` for STOP/LIMIT, the fill for MKT. Open trades at the end of the data are discarded.
- **Costs.** Spread inside the prices (x `rolloverMult`, default 5, for bars in the rollover window),
  commission x entry, financing = annual rate / 365 x entry per night crossed at 17:00 New York
  (fx and metal: Wednesday x3, no weekend nights; other classes one per calendar day).
- **R.** `r = (gross - cost) / (sl x risk)`: R is always the stop actually used (`time` exit of the
  clock strategy uses sl = 100, so its R values are a hundredth of the session return in ATRs).
- **Features.** Use only bars closed at or before the decision; day features of day d use days
  before d. Not available = NaN, never 0.

## Strategy modules

```js
module.exports = {
    id, family, title,
    grid: [params, ...],
    exits: [{ id, sl, tp, timeBars, be: { at, lock }, trail: { from, dist, step } }, ...],
    refExit: '<exit id>',          // the exit written by --trades
    symbols: null,                 // or ['EURUSD', ...]
    key(params),                   // optional: short file-safe name of a parameter set
    generate(ctx, params) -> [signal, ...],
};
```

`ctx = { symbol, bars, days, dayFeat, time, feat, cost, agg(minutes), dayOf }` (`dayOf` = Int32Array,
bar index -> row of `days`). One position at a time per variant and instrument: a signal while an
order or trade of the same variant is pending or open is counted as `busy`.

## Output (`~/project/Z-Trader/.local/research/runs/<out>/`)

- `summary.jsonl`: one row per (variant, symbol, split) and per (variant, symbol, year), additive:
  `signals, n, fills, expired, busy, skipped, unresolved, wins, sumR, sumR2, sumWinR, sumLossR,
  maxDD, weeks`. `n` = closed trades, `fills` = orders that filled (n plus trades still open when the
  data ended), `skipped` = MKT signals after a gap, `unresolved` = orders or trades without an
  outcome at the end of the data. Variant = `<strategy>|<param key>|<exit id>`.
- `daily/<variant>.json`: per split the pooled (summed over instruments) R per FX day, zeros
  included, rounded to float32 precision; `daily/_days.json` lists the FX days of each split.
- `trades-<strategy>.csv.gz` (with `--trades`): every trade of the reference exit with the day features.
- `run.json`: arguments, timing, files, warnings.

No output file grows past 20 MB (it continues in `.part2`, ...), and none past 1 MB while the disk
has less than 300 MB free (the run says so instead of writing).
