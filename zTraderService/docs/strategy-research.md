# Strategy research: nine years of broker bars (November 2026)

This page answers four questions with the broker's own history and with sources that were opened and
read. It records the method, the results and how to re-run every number.

1. Is there a rule that fills often, wins more than 60% of the time **and** makes money after costs?
2. Should the bot's rules be tuned per instrument?
3. Should more instruments be added?
4. Should the rules switch by market regime (scalp, day, swing)?

## Verdict

- **No rule passed.** 115 rules taken from the literature (109 on 29 Nov, 6 monthly momentum rules on
  30 Nov) were registered before they were run and tested on 31 instruments. None passed both the training years (2018-2022) and the validation
  years (2023-2024), at the costs this account pays or at the lowest average spreads the broker
  publishes. The test years (2025-2026) were opened once, for the closest rule only (FOMC days,
  addendum C of the plan), and it lost there: -0.42R per trade.
- **Rules with a win rate above 60% exist, but none of them has a measured edge.** Twelve variants won
  60-81% of their trades. Four of them were positive in both periods, at +0.002 to +0.05R per trade,
  which is indistinguishable from zero after 115 tests and negative on the instruments held out.
  The high win rate comes from the exit shape (target 0.5R, stop 1-2R), not from the entry.
- **The bot's current rules have no edge either.** Over 2018-2026 the scalp setup lost 0.044R per trade
  (t = -2.2, negative in 6 of 9 years). Intraday made 0.00R, swing +0.05R (t = 1.1), and the position
  setup never filled. The same rules lost on seven pairs they were never tuned on.
- **Per-instrument tuning is not supported.** No instrument has t >= 2 in both the training and the
  validation years for any current setup. Fitting parameters per instrument on rules without an edge
  only fits noise.
- **More instruments do not help.** None of the rules passed on indices, metals, energy or crypto,
  and their CFD costs are higher than those of the major FX pairs.
- **No regime filter was supported.** Prior-day range percentile, 5/60-day range ratio, efficiency
  ratio, NR7, a high-volatility gate and a relative-volume gate were tried. Every split that looked
  better on the traded pairs had the opposite sign, or no effect, on the other pairs.
- **Costs decide.** 35 of the 96 variants of the first plan were positive before the spread. The
  5-minute opening-range breakout on US index CFDs made +0.085R per trade without the spread and
  -0.032R with it (7,110 trades).

## What changed on the bot

- **29 Nov 2026: the scalp mode was switched off** on the DEMO loop, which now runs swing, intraday
  and position on XAUUSD, EURUSD, GBPUSD and USDJPY. Scalp is the only current setup measured as
  losing: -0.044R per trade over 2,974 trades (t = -2.2), about -14R a year. The cost is fewer fills:
  it gave 6.5 of the 16.4 trades a week in the replay.
- The selection is a runtime setting. After a restart the loop is off; switch it back on with the
  same three modes (`POST /gold/automate`, or the Bot page).
- No new rule was added: none passed, and the FOMC rule failed its test-period run.
- **30 Nov 2026: stop-loss hits were labelled MANUAL** in the trade log. Decoded broker events carry
  the order type as a number, and the check used 6 (STOP_LIMIT) for STOP_LOSS_TAKE_PROFIT, which is
  4 (`closeReason`, `src/trades/trades.service.ts`). Fixed, and 11 old rows relabelled SL. The 12
  rows still marked MANUAL were closed by hand.
- **The AI no longer opens trades on its own.** In "lead" mode it may originate a trade the rules did
  not find (EURUSD, 27 Nov, -$217). No replay covers such trades, and an LLM cannot be replayed on
  history it may have seen. The mode has been "assist" (the AI can only confirm or veto a rule's
  trade) since 27 Nov 15:56 UTC.
- **No rule value was changed on 30 Nov.** No setup and instrument of the current rules lost in both
  the training and the validation years with t <= -2 (the weakest, intraday #2 on EURUSD: -0.07R,
  t -1.7, then +0.10R), so nothing could be removed on evidence, and tuning would fit noise.

## The DEMO record, 3-30 Nov 2026

The trade log lists every position on the account: 59 closed, 19 won, -$2,254.

| Source | Trades | Won | Net |
|---|---|---|---|
| Not the bot (August-September, opened by hand or another app) | 30 | 9 | -$462 |
| The Actor's Sonic engine on DEMO | 5 | 3 | +$10 |
| The bot | 24 | 7 | -$1,803 (-0.37R per trade) |

- **Scalp: 16 trades, -$1,317.** Most of it on 3-6 Nov, under the old resting-limit entries, when one
  signal could open the same position up to five times. Fixed on 10 Nov; scalp is off since 29 Nov.
- **Intraday: 8 trades, 1 won, -$486.** Since the 27 Nov rules, all modes: 6 trades, 1 won, -$1,069.
  Four losers hit their stop (-1R), and one of them was the AI-originated EURUSD trade above.
- **Size:** the account runs the Aggressive profile, $470 risk per trade. Lot caps kept the losses
  at $217-358.
- **What 24 trades can show:** at the replay's 51% win rate, 1 win in 6 trades happens about once in
  ten runs of six. The sample cannot tell a broken rule from bad luck. The 9-year replay says the
  rules have no edge: intraday +0.002R per trade (t 0.1), swing +0.05R (t 1.0).

## Data and method

- **Data:** the broker's 5-minute bid bars, January 2018 to November 2026, for 31 instruments:
  - the 16 FX pairs: 7 majors and 9 crosses;
  - XAUUSD and XAGUSD;
  - XTIUSD and XBRUSD;
  - 9 index CFDs;
  - BTCUSD and ETHUSD.

  They are downloaded with `tools/research/fetch_deep.py` into `data/research-history/` (git-ignored,
  350 MB).
- **Harness:** `tools/research/` (plain Node.js, 150 tests).
  - A strategy only emits signals; the simulator fills them and runs the exits.
  - Ask = bid + spread. When the stop and the target fall in the same bar, the stop counts.
  - The spread is multiplied by 5 in the 16:55-18:05 New York rollover window.
  - Stop slippage is half a spread. Commission is 0.006% for FX and metals. Financing is charged
    per night.
  - Every strategy is tested for look-ahead on real bars, by cutting the bars after a signal and by
    replacing later prices.
- **Pre-registration:** [`tools/research/plan.md`](../tools/research/plan.md).
  - The rules, parameter grids, exits and the pass rule were written down before the first run.
  - A cost-model mismatch found later (exits at 16:55 New York paid the rollover spread) was
    re-registered as addendum A and labelled post hoc.
  - Rules the first plan had left out were registered as addendum B before they were run.
- **Pass rule**, per variant, pooled over its primary instruments:
  1. **Training years:** mean R > 0, a day-block bootstrap one-sided p < 0.05, and positive on at
     least 60% of the instruments.
  2. **Validation years:** mean R > 0, Benjamini-Hochberg false-discovery rate 10% over all 115
     variants, and still positive with the spread doubled.
  3. **Test years:** run once, only for the variants that passed.

  `tools/research/run.js` refuses the test years without `--unlock-test`.
- **Robustness checks:**
  - every rule rerun at the lowest average spreads that IC Markets and Pepperstone publish
    (`--costs broker-avg`);
  - an optimistic bound for same-bar stops and targets: under 1% of trades for every rule except
    the index ORB (6%), where it still loses 0.065R;
  - a run without the spread, used as a diagnostic only.

## Results

### The bot's current rules, 2018-02 to 2026-11 (`tools/replay/ta_replay.js`)

| Setup | Filled trades | Per week | Per trade | t |
|---|---|---|---|---|
| scalp #2 (EURUSD, GBPUSD, USDJPY) | 2,974 | 6.5 | -0.044R | -2.2 |
| intraday #2 (+ XAUUSD) | 4,000 | 8.7 | +0.002R | 0.1 |
| swing | 549 | 1.2 | +0.05R | 1.1 |
| position | 0 of 2,690 orders | 0 | - | - |
| scalp #2 before 27 Nov 2026 (sweep on, 1.4 ATR stop) | 4,144 | 9.0 | -0.22R | -11.5 |
| seven untuned pairs: scalp / intraday / swing | 6,605 / 7,334 / 1,144 | | -0.08 / -0.05 / -0.07R | -5.9 / -3.6 / -2.0 |

### 115 registered rules, training and validation years, primary instruments, account costs

| Rules | Variants | Trades | Best variant on training years | Training | Validation | Win rate |
|---|---|---|---|---|---|---|
| clockx: session and fix flows, gotobi, gold sessions, BTC hour, index overnight | 26 | up to 12,607 | gotobi, 1R stop | +0.078R (t 1.4) | -0.088R | 54% / 48% |
| addb: FOMC days, gotobi after the fix, month-end hedge flow | 6 | up to 270 | FOMC, time exit | +0.182R (t 2.0, p 0.068) | +0.368R | 62% / 72% |
| tokyo10: 5 minutes around the Tokyo fix | 4 | up to 1,801 | short after the fix, gotobi days | +0.013R (t 1.9) | +0.023R | 53% / 56% |
| revasia / revup: fade an abnormal day in the Asian session | 12 | up to 1,406 | k 2.5, target 0.5R | +0.052R (t 1.9) | +0.012R | 78% / 77% |
| wkgap: fade the weekend gap (with addendum A) | 16 | up to 202 | k 0.5, hold to Friday | +0.15R (t 1.0) | -0.06R | 54% / 56% |
| orb5: 5-minute opening range, index CFDs | 6 | up to 7,110 | relative-volume gate, flat at the close | +0.10R (t 0.4) | -0.74R | 23% / 7% |
| imom: last half hour, index CFDs | 4 | up to 6,645 | high-volatility days | -0.045R (t -3.6) | -0.030R | 46% / 45% |
| idxrev: IBS, RSI(2), down day, index CFDs | 8 | up to 2,352 | RSI(2), time exit | +0.014R (t 0.2) | +0.117R | 58% / 60% |
| tom: turn of the month, index CFDs | 1 | 320 | - | +0.034R (t 1.2) | -0.021R | 55% / 51% |
| mefade: month-end London fix | 2 | 576 | time exit | -0.046R (t -2.9) | -0.040R | 41% / 41% |
| asiamr: Asian-session band fade | 12 | up to 71,916 | k 2.5, high-volatility days | -0.067R (t -7.5) | -0.082R | 59% / 57% |
| rnd: round numbers | 4 | up to 15,721 | break, 1R target | -0.049R (t -4.4) | -0.064R | 51% / 50% |
| dtrend: daily channel breakout | 6 | up to 988 | 55 days, 20-day hold | -0.039R (t -0.6) | -0.143R | 38% / 41% |
| post-london with a 16:50 exit (addendum A) | 2 | 12,607 | time exit | -0.020R (t -6.4) | -0.011R | 46% / 49% |
| tsmom: monthly time-series momentum, all 31 instruments (addendum D) | 3 | up to 1,517 | 12 months | -0.013R (t -1.8) | -0.009R | 47% / 49% |
| xsmom: monthly currency momentum, 2 long / 2 short of 7 (addendum D) | 3 | up to 220 | 12 months | -0.007R (t -0.4) | -0.013R | 49% / 50% |

Five variants passed the training years at account costs and six at the broker's average spreads.
None passed validation. The closest:

- **FOMC days** (long AUDUSD and NZDUSD from 16:00 New York the day before a scheduled FOMC statement
  to 16:00 on the day). This matches the published finding below and was also positive on the five
  held-out USD pairs in both periods. It missed the training threshold (p = 0.068) and trades about
  16 times a year.
- **Short USDJPY 09:55 to 10:00 Tokyo on gotobi days.** Validation p = 0.014, which does not survive
  the correction for 109 tests.

### Monthly momentum (addendum D, 30 Nov)

Two families with the strongest published record that had not been tested. Both hold for a month, so
the spread is small next to the move. Train 2018-2022 / validation 2023-2024, account costs:

| Variant | Trades | Win rate | Mean R | t | p (train) |
|---|---|---|---|---|---|
| tsmom, 1 month | 1,517 / 656 | 45% / 46% | -0.023 / -0.026 | -3.6 / -2.8 | 0.95 |
| tsmom, 3 months | 1,470 / 656 | 46% / 46% | -0.020 / -0.024 | -3.0 / -2.6 | 0.91 |
| tsmom, 12 months | 1,248 / 656 | 47% / 49% | -0.013 / -0.009 | -1.8 / -0.9 | 0.82 |
| xsmom, 1 month | 220 / 96 | 45% / 47% | -0.027 / -0.050 | -1.7 / -2.0 | 0.98 |
| xsmom, 3 months | 212 / 96 | 45% / 48% | -0.032 / -0.032 | -2.0 / -1.3 | 0.99 |
| xsmom, 12 months | 180 / 96 | 49% / 50% | -0.007 / -0.013 | -0.4 / -0.5 | 0.69 |

- None passed the training years, so the test years were not run.
- **The financing model is not the reason.** It charges a flat 2% a year per night held (there is no
  swap history in the data), and real swaps include the interest-rate differential. Before
  financing, the best variant (12-month tsmom) is not significant either: t 0.6 in training and 1.3
  in validation. The 1- and 3-month variants lose before financing.
- **A first run skipped every other month.** The runner holds one position per instrument, and the
  exit landed on the next entry's bar (EURUSD: 29 trades in 59 months). The exit is now at 16:20 New
  York, 10 minutes before the next decision. That run failed too: best train -0.006R, p 0.62.
- R here is 3 x sqrt(21) x daily ATR (the catastrophe stop), so per-trade values are small.

### The one test-period run: FOMC days (addendum C)

The plan runs the test years only for rules that pass, and none did. At the owner's request, the
closest rule got the single test-period run. The rule, the run and the conditions were written into
the plan (addendum C) before the run. To become a DEMO forward-test candidate it needed all three:
the test mean R above 0 at account costs, above 0 with the spread doubled, and a one-sided p below
0.05 over 2018-2026.

| Period | Trades (AUDUSD + NZDUSD) | Win rate [Wilson 95%] | Mean R | t | Doubled spread | Five held-out USD pairs |
|---|---|---|---|---|---|---|
| Training, 2018-2022 | 78 | 62% [50-72%] | +0.182R | 2.0 | +0.176R | +0.118R (195) |
| Validation, 2023-2024 | 32 | 72% [55-84%] | +0.368R | 2.6 | +0.361R | +0.342R (80) |
| Test, 2025-01 to 2026-11 | 30 | 27% [14-44%] | -0.423R | -3.7 | -0.429R | -0.348R (75) |

- **It failed all three conditions.** The one-sided p was 0.995 on the test years and 0.156 over
  2018-2026, so it stays out of the bot.
- **By year** (R summed over the two pairs): -0.9 in 2018, then +2.5, +5.1, +1.4, +6.1, +7.2 and
  +4.5 in 2019-2024, but -4.4 in 2025 and -8.3 in 2026, when only 1 of 7 meetings was up.
- **What this shows and does not show.** The effect held for seven years after the paper came out
  (2017) and then reversed. With 15 meetings the test cannot tell a lasting change from a bad run.
  What it does show: a good training and validation record was not enough evidence to trade the rule.

### Win rate against expectancy (training / validation years)

| Variant | Win rate | Mean R | Trades (training) |
|---|---|---|---|
| idxrev RSI(2), target 0.5R | 81% / 78% | +0.010 / +0.002 | 148 |
| revasia k 2, target 0.5R | 77% / 76% | +0.042 / +0.022 | 462 |
| revasia k 1.5, target 0.5R | 74% / 73% | +0.019 / +0.019 | 1,018 |
| rnd break, target 0.5R | 67% / 66% | -0.057 / -0.071 | 11,461 |
| asiamr k 2, target 0.5R | 61% / 61% | -0.244 / -0.251 | 51,118 |

With the target at 0.5R and the stop at 1R, a rule must win about 67% of its trades plus the cost
just to break even. The revasia rows are the closest to the owner's targets, and they lost on the
instruments held out (-0.03 to -0.06R).

## Published evidence (sources opened and quoted)

- **Retail outcomes.**
  - ESMA (27 Mar 2018): "74-89% of retail accounts typically lose money on their investments" in CFDs.
  - FXCM, "over 12 million real trades" in 2009-2010: clients "were profitable on 59% of their trades"
    in EURUSD, yet "losses on EUR/USD were an average of 127 pips while profits were only an average
    of 65 pips".
- **Who wins every day, and how.** Virtu Financial's S-1 (2014): "only one losing trading day ... a
  total of 1,238 trading days", because "we generate revenue by earning small bid/ask spreads on
  large trading volumes". The account the bot trades pays that spread; it does not earn it.
- **FOMC days.** Mueller, Tahbaz-Salehi & Vedolin, J. Finance 2017, tick data 1994-2013: high-rate
  currencies earned "14.47 bps on announcement days compared to 1.73 bps on all other days".
  Returns "remain significant and highly profitable (with annualized Sharpe ratios of up to 0.8)
  even when transaction costs are taken into account by adjusting for bid-ask spreads".
- **The dollar around the fixes.** Krohn, Mueller & Whelan (J. Finance 2024): "the intraday
  appreciation and depreciation of the U.S. dollar amounts to around 2 basis points twice a day".
  In this data the legs are close to zero or negative after costs.
- **Gotobi.** Bessho, Sugimoto & Suzuki (arXiv 2301.13204): "the USD/JPY rate tends to rise toward
  9:55 every morning in the Gotobi days". Here it was positive in the training years and failed
  validation.
- **Decay after publication.** McLean & Pontiff (J. Finance 2016), 97 stock-return predictors:
  "Portfolio returns are 26% lower out-of-sample and 58% lower post-publication". This is evidence
  from equities, not FX.

Many more sources, with URLs and quotes, are in `.local/research/notes/` (kept out of git). Most of
them were collected by research agents and not re-checked one by one; only the seven above were
re-opened for this page.

## Limits

- Spreads other than EURUSD, GBPUSD, USDJPY and XAUUSD are the broker's published averages or
  assumptions, fixed in price units over 2018-2026. Crypto spreads in the early years are the least
  reliable.
- There is no historical tick spread, no economic calendar other than FOMC dates and fixed rules,
  and no order-flow data. Japanese and US public holidays are not modelled.
- Not tested: AI decisions, the companion veto, news blackouts, more than one position per rule and
  instrument, and anything slower than a 40-day hold.

## Re-running

```
# history (service on :6500 signed in; every request carries `to`)
python3 -I tools/research/fetch_deep.py data/research-history 2018-01-01 EURUSD,GBPUSD M5,H1,D1 2

# all registered rules, training + validation years, account costs and doubled spread
ST=clockx,mefade,revasia,wkgap,orb5,imom,idxrev,tom,asiamr,rnd,dtrend,posthoc,posthocgap,addb,tokyo10,revup
node tools/research/run.js --strategies $ST --symbols all --to 2024-12-31 --out final-tv-std
node tools/research/run.js --strategies $ST --symbols all --to 2024-12-31 --spread-mult 2 --out final-tv-std-x2
node tools/research/evaluate.js --run ~/project/Z-Trader/.local/research/runs/final-tv-std \
    --x2 ~/project/Z-Trader/.local/research/runs/final-tv-std-x2
# the same with --costs broker-avg; tests: node --test tools/research/test/

# the one test-period run (addendum C): FOMC days only; read only the addb|fomc|time rows
USD=EURUSD,GBPUSD,USDJPY,AUDUSD,NZDUSD,USDCAD,USDCHF
node tools/research/run.js --strategies addb --symbols $USD --unlock-test --out test-fomc
node tools/research/run.js --strategies addb --symbols $USD --unlock-test --spread-mult 2 --out test-fomc-x2
```

A new rule belongs in the bot only after it has been registered first, has passed the training and
validation years, and has passed its one test-period run.
