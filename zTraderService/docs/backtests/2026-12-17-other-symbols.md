# Backtest of 17 Dec 2026: is there another symbol worth trading?

Written down so it can be checked and repeated: what was asked, which records were used, what was
replayed, what came out, and what follows. The registered plans and their results are addenda V
and W of [`tools/research/plan.md`](../../tools/research/plan.md); the place of this round among
the others is in [`docs/strategy-research.md`](../strategy-research.md).

## The short answer

- **No. None of the 27 other instruments has a measured chance of winning under the bot's rules.**
  108 full replays (27 instruments, four rules, 2018-2024): no cell passes the test that was fixed
  before the run. Two in three cells lose in both periods.
- **The nearest miss was the Nasdaq-100 (USTEC) under the swing rule**, and it did not hold. It
  made +0.20R a trade in 2018-2022 and +0.24R in 2023-2024, just short of the test. Run once on the
  years after (2025-2026), it made +0.04R a trade once the overnight financing is taken off:
  nothing. That is what the best of 108 usually turns out to be.
- **What clearly loses:** silver (-0.27 to -0.36R a trade intraday), ETHUSD, UK100, and the crosses
  AUDNZD, EURCHF and EURGBP. These are not near zero; they are worse than the instruments the bot
  trades now.
- **Nothing was changed on the bot.** No instrument was added and no rule value was touched.

## What was asked (17 Dec 2026)

The owner asked which other symbols have a chance of winning when traded, and to find out for
real, with research.

## What was known before

- 115 rules from the literature on 31 instruments: none passed, and none on indices, metals,
  energy or crypto.
- The bot's own rules on the four traded instruments (no edge) and on seven other pairs taken as a
  group (-0.05R intraday, -0.07R swing).
- Not done before: the bot's rules, as they trade, on each of the other 27 instruments by itself.
  Twenty of them had never met the bot's rules at all.

## What was done, in order

1. **Registered first** (13:01 Bangkok, before any number): the instruments, the four rules, how an
   instrument without a profile is replayed, the pass test and the three checks a candidate would
   then get.
2. **The replay tool got three additions**, none of which changes an earlier result:
   - the 15-minute and 30-minute series are built from the 5-minute bars, and the 4-hour series
     from the 1-hour bars (starting at 17:00 New York, as the broker's do), where the history has no
     file: the twenty new instruments have 5-minute, 1-hour and daily bars only;
   - the costs of every instrument come from the table the 115 rules used
     (`tools/research/lib/costs.js`): the assumed raw spread, 0.006% commission for pairs and
     metals, none for index, energy and crypto CFDs;
   - an instrument cloned from gold's profile carries its own decimals and pip, and the
     round-number adjustment of stops and targets is off for it (the bot has gold's $50 figures
     only; inventing figures for 16 markets would be tuning).
3. **Checks before any cell was read.**
   - The regression (scalp 2024): 335 fills, +3.7R, as before.
   - Without the new options the tool reproduces the two reference runs byte for byte (3,542 and
     17,967 lines).
   - The built series against the broker's own files on EURUSD: 2 bars of 221,687 differ at 15
     minutes, 1 of 110,854 at 30 minutes, 1 of 13,867 at 4 hours. EURUSD replayed on built series
     gives 959 of 959 fills under the intraday rule and 379 of 379 under swing, each with the same
     result.
4. **108 replays**, each instrument alone, 2018-2024 (2025-2026 not read):

   | Rule | What it is |
   |---|---|
   | london | the intraday rule as the bot trades it: the break of the Asian range, 02:30-07:00 New York |
   | new-york | the same rule on its New York open range, entries 09:10-12:00 New York |
   | asia | the same rule on its Asia open range |
   | swing | the swing rule as it trades: stale orders cancelled, 12-hour wait cap |

   Not run: scalp (the one setup measured as losing), the day-trend filter (built for gold), the
   other five session blocks (none passed on the traded instruments).
5. **The test, per cell**, on the R of its filled trades: a candidate needs a mean above zero with
   t >= 2.33 in 2018-2022 and a mean above zero with t >= 1.65 in 2023-2024. With no edge anywhere,
   108 cells give 0.05 such cells by chance.

## What came out

### No candidate

24 of 108 cells have a mean above zero in training and 23 in validation; 9 in both, none at the
thresholds. 69 lose in both periods, and one (HK50 under the Asia rule) never traded.

### The classes taken together (mean R a trade, 2018-2022 / 2023-2024)

| Rule | 13 pairs | silver | 2 oil | 9 indices | 2 crypto |
|---|---|---|---|---|---|
| london | -0.047 / -0.102 | -0.339 / -0.265 | -0.057 / -0.126 | -0.047 / -0.047 | -0.272 / -0.042 |
| new-york | -0.062 / -0.122 | -0.355 / -0.131 | -0.061 / -0.164 | -0.011 / -0.057 | -0.183 / -0.018 |
| asia | -0.094 / -0.123 | -0.343 / -0.165 | +0.023 / -0.063 | -0.112 / +0.047 | -0.340 / -0.156 |
| swing | -0.088 / -0.103 | -0.028 / -0.146 | +0.017 / +0.040 | -0.083 / -0.024 | +0.124 / -0.178 |

For comparison, the instruments the bot trades, same rules and years: EURUSD london -0.094 /
+0.097, GBPUSD -0.035 / +0.111, USDJPY +0.113 / +0.037, XAUUSD -0.065 / -0.068; swing EURUSD
+0.096 / -0.233, GBPUSD +0.070 / -0.111, USDJPY -0.023 / +0.187. The others are not better.

### Positive in both periods, short of the test (mean R and t, training / validation)

| Cell | 2018-2022 | 2023-2024 |
|---|---|---|
| USTEC swing | +0.201 (2.2) | +0.240 (1.9) |
| GBPAUD swing | +0.138 (1.7) | +0.056 (0.4) |
| US30 swing | +0.078 (0.8) | +0.048 (0.5) |
| DE40 london | +0.029 (0.6) | +0.063 (1.0) |
| USTEC asia | +0.045 (0.5) | +0.311 (2.0) |
| US500 asia | +0.031 (0.4) | +0.295 (1.7) |
| USTEC new-york | +0.034 (0.8) | +0.019 (0.3) |
| XTIUSD swing | +0.037 (0.4) | +0.002 (0.0) |
| XBRUSD asia | +0.001 (0.0) | +0.047 (0.2) |

If each period were a coin toss, about 27 of the 108 cells would be positive twice; 9 are. The
cells lean to the losing side, as the costs make them.

### What loses clearly (mean R a trade, t in brackets)

| Cell | 2018-2022 | 2023-2024 |
|---|---|---|
| XAGUSD london | -0.339 (-6.7) | -0.265 (-3.3) |
| XAGUSD new-york | -0.355 (-7.5) | -0.131 (-1.8) |
| ETHUSD london | -0.413 (-5.6) | -0.118 (-1.4) |
| AUDNZD new-york | -0.235 (-4.7) | -0.370 (-5.2) |
| UK100 swing | -0.298 (-4.3) | -0.441 (-4.8) |
| UK100 london | -0.140 (-3.3) | -0.231 (-3.9) |
| EURCHF new-york | -0.150 (-3.0) | -0.261 (-3.6) |
| EURGBP london | -0.059 (-1.4) | -0.195 (-3.1) |

These are markets that range more than they break (the two tightly linked crosses, the FTSE) or
whose assumed spread is large against the stop (silver, ether).

### The nearest miss, and its one further run (addendum W)

USTEC under the swing rule was 0.13 short of the training threshold. By the registered plan
nothing followed from it. One thing could still be learned without choosing anything further: the
years 2025-2026, which this search never read. That one run was registered (13:24, before it ran)
with its verdict fixed: a lead only with a mean above zero and t >= 1.65 on 2025-2026 after the
assumed financing, and above zero at twice the spread in all three periods.

| USTEC swing | Fills | Mean R | t | With assumed financing |
|---|---|---|---|---|
| 2018-2022 | 193 | +0.201 | 2.2 | +0.166 (1.8) |
| 2023-2024 | 102 | +0.240 | 1.9 | +0.179 (1.4) |
| **2025-2026** | 106 | +0.098 | 0.8 | **+0.044 (0.4)** |

- On 2025-2026 the longs, which carried 2023-2024, made +0.002R a trade (85 trades); 21 shorts
  made +0.483R. 2025 +13.7R, 2026 -3.4R.
- At twice the spread it stays above zero everywhere (+0.190, +0.234, +0.055R): the spread is not
  what decides this cell, its stop is 2% of the price.
- In 2018-2024 three years carried it (2020 +14.7R, 2022 +28.2R, 2024 +29.8R); the other four made
  -9.5R together.

**Verdict: not a lead; the cell is closed.** No other cell got such a run: eight more would have
handed chance four passes.

## What the published evidence says (opened 17 Dec 2026)

- The intraday momentum that has been published is in US equity indices. Gao, Han, Li and Zhou
  (*Journal of Financial Economics* 129, 2018) find on S&P 500 ETF data of 1993-2013 that the first
  half-hour return forecasts the last half-hour return
  ([RePEc](https://econpapers.repec.org/RePEc:eee:jfinec:v:129:y:2018:i:2:p:394-414)).
- The 5-minute opening range breakout on QQQ (Zarattini and Aziz, SSRN 4416622) reports $25,000
  growing to $192,806 with a commission and no slippage. An
  [independent replication](https://github.com/giovannibrusco/zarattini-2023-orb-qqq) matches it
  ("1,775 trades vs the paper's 1,795") and finds that "net PnL crosses zero at ~2.2¢/share" of
  slippage and that "2022 alone is 76% of the filtered PnL".
- This search points the same way: the US indices at the New York open are the least bad
  intraday cells (-0.011R in training), and still not above zero after costs.

## What follows

- The bot stays on its four instruments. Adding a symbol would add trades without adding an
  expectation, and some of the candidates one might reach for (silver, ether, the FTSE) are
  measured as worse.
- What decides the result is still the entry rule and the costs, not the list of instruments
  (115 rules, the seven untuned pairs, and now 27 instruments one by one).

## What was not done

- The spreads of the twenty new instruments are assumed, not measured on the account, and whether
  the account offers each symbol, at which lot step, was not checked (the service was not started).
- No rule was fitted to an instrument: that was ruled out before (it fits noise).
- Scalp, the day-trend filter and the other session blocks were not run on the 27.
- Financing is not in the replay; it was applied to the one swing cell that needed it.
- Nothing was traded, no order was sent, and the loop was not touched.

## Repeating it

```
H=data/research-history
# one cell: an instrument cloned from the profile whose rules it borrows
node tools/replay/ta_replay.js $H --symbols USTEC --clone USTEC=XAUUSD:1:1 --modes swing \
     --cancel-stale swing,position --max-wait swing=720 --max-open 4 --to 2024-12-31 \
     --out USTEC-swing.jsonl --quiet
node tools/replay/ta_replay.js $H --symbols AUDJPY --clone AUDJPY=USDJPY --modes intraday \
     --sessions london --max-open 4 --to 2024-12-31 --out AUDJPY-london.jsonl --quiet
# all 108 cells into one folder, then
python3 -I tools/replay/symbol_search.py <folder> --ref <folder-with-the-reference-runs>
# the built series against the broker's own files
node tools/replay/ta_replay.js $H --check-built EURUSD
```

The clone of each instrument: EURUSD for AUDUSD, NZDUSD, USDCAD, USDCHF, EURGBP, AUDNZD, EURAUD,
EURCHF, GBPAUD; USDJPY for EURJPY, GBPJPY, AUDJPY, CADJPY; XAUUSD with decimals and pip for the
rest (`XAGUSD`, `XTIUSD`, `XBRUSD` `:3:0.001`; `US500`, `AUS200` `:1:0.1`; `US2000`, `ETHUSD`
`:2:0.1`; `USTEC`, `US30`, `DE40`, `UK100`, `HK50` `:1:1`; `JP225` `:0:1`; `BTCUSD` `:2:1`).
