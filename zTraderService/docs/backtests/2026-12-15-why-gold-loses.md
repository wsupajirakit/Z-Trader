# Backtest of 15 Dec 2026 (afternoon): why gold loses, and what would change it

Written down so it can be checked and repeated: what was asked, which records were used, which
trades were looked at, what came out, and what happens next. The registered plan and its results
are addendum S of [`tools/research/plan.md`](../../tools/research/plan.md); the place of this round
among the others is in [`docs/strategy-research.md`](../strategy-research.md).

## The short answer

- **Under the bot's rule gold does not lose more than the pairs: it has no edge and pays its
  costs.** Over 2018-2024 a gold trade made -0.045R (1,546 trades, -69.5R in seven years), and a
  trade costs 0.03 to 0.04R in spread and commission. In 2025-2026 the same rule made +0.091R a
  trade on gold (+34.7R, 383 trades). "Always loses" is not what nine years show.
- **Gold's trades end the way the pairs' trades end.** The same share is stopped at once, the same
  share shows +1R, the same share reaches the target. Nothing in the rule is broken for gold alone.
- **What is different is the size of a gold loss.** The median gold stop was $4.25 in 2018 and is
  $34.79 in 2026. The smallest lot is 0.01, so a gold trade risks its whole stop in dollars: about
  the full $30 of the profile every time, never less, and about half of the 2026 gold trades are
  skipped because their stop is over the budget.
- **The live record is three trades of the rule.** +$9.60, -$248.03 (27 Nov, another risk setting)
  and -$25.07 (14 Dec, closed by a trade review at -0.83R). The other 18 gold trades in the ledger
  (-$707 together with those) were not sent by the bot's rule.
- **Eight changes were tested on gold. Seven failed.** Five ways to manage the trade, the 20-day
  trend, and choosing the side by session.
- **One passed two of its three conditions: trading gold only on the side of its 60-day trend.**
  It beat the rule by 70.9R in the training years (p 0.003) and by 18.4R in validation, and turned
  gold from -0.045R a trade into about zero. Then it failed the last condition set beforehand: on
  2025-2026 it made 3.3R less than the rule as it trades (fewer trades, higher mean). By the rule
  fixed before the run, **the bot's defaults do not change.**
- **The follow-up check supported it, so it was built as a setting that is off.** Four other
  lookbacks (40, 90, 120 and 250 days) were higher than the rule in both periods, and so were the
  three traded pairs with 60 days. By the rule fixed before that check, the filter is in the bot as
  `GOLD_DAY_TREND` (Bot page, "Day trend"), **off by default**: the owner's choice.
- **Later the same day the owner made that choice: it is the default for gold, at 60 days.** That
  is a decision of the owner, not a pass: the fail above stands. Section "The default" below says
  why 60 days and what switches it off.

## What was asked (15 Dec 2026)

"Research for real why our gold still always loses, and improve it." The owner had just seen the
gold sell of 14 Dec closed by a trade review with a loss of $25.07.

## What was done, in order

| Step | What | Where it is |
|---|---|---|
| 1 | What earlier rounds and the published work already say about gold was read first, so that nothing was tested twice | `docs/strategy-research.md`, `.local/research/notes/gold-evidence.md` |
| 2 | The plan was registered before any number was computed (12:05 +07): the descriptions, the eight comparisons, the pass rule, and what would be done in each case | Addendum S in `tools/research/plan.md` |
| 3 | The replay got two research options: `--day-trend SYMBOL=<days>` and `--only-side SYMBOL.session=buy\|sell` | `tools/replay/ta_replay.js` |
| 4 | Two checks before reading anything: the regression (scalp 2024: 335 fills, +3.7R) and gold at the London open without the new options against the saved replay (960 orders, no line differs) | `.local/research/runs/s/` |
| 5 | Twelve full replays of gold, one at a time: the rule as it trades, two trend lookbacks, five ways to manage, the side by session, and the whole history for the baseline and the two variants that needed 2025-2026 | `.local/research/runs/s/` |
| 6 | The analysis | `tools/replay/gold_why.py` |
| 7 | The follow-up check, registered after step 6 was read (S2): four more lookbacks on gold and the same filter on ten other pairs | `.local/research/runs/s/` |
| 8 | The filter was built into the bot as a setting that is off (`GOLD_DAY_TREND`), and the replay was pointed at the bot's own function: it reproduces the run of step 5 on the whole history, 1,222 orders, no line differs | `src/gold/domain/day-trend.ts`, `test/day-trend.test.js` |

## The records used

| Record | What it is | Used for |
|---|---|---|
| Broker 5-minute bars, 2018 to 27 Nov 2026 | `data/research-history`, the history every replay uses. Training 2018-2022, validation 2023-2024. 2025-2026 are the spent years: read as a description of the rule as it trades, and for the two variants registered on them | The replays, and gold's drift by part of the day |
| Broker daily bars of gold, 1998-2026 | `data/research-history/XAUUSD_D1.json` | The daily trend |
| Saved replay "K0" | Intraday at the London open as the rule trades it (addendum K) | The check of step 4 |
| Saved replay of addendum R | The four instruments at the London open with the best open result of every trade | How the trades end |
| The local copy of the trade ledger | 20 gold trades, 6 Aug to 27 Nov 2026 | The live record |
| What the owner pasted | The "Why this trade" dialog of the gold sell of 14 Dec | The live record |
| `.local/research/notes/gold-evidence.md` | Published work on gold's short-term patterns, read in November | What was already known |

## Which trades were looked at

Gold only (XAUUSD), the intraday rule (the first 15-minute close outside a range, entered with the
break), in the two sessions the bot can trade it in: the London open (the Asian range, entries
02:30-07:00 New York) and the New York open (the 03:00-09:00 New York range, entries 09:10-12:00).
Up to four positions at a time, as the live loop allows. Costs as the replay charges them: the
spread of the feed and the commission of the account. No AI and no companion check: the replay
measures the rule alone.

## What came out

### 1. The rule as it trades on gold

| | Trades | Closed in profit | A trade | Sum |
|---|---|---|---|---|
| Training 2018-2022 | 1,089 | 49% | -0.048R (t -1.3) | -52.7R |
| London open | 536 | 50% | -0.070R | -37.5R |
| New York open | 553 | 48% | -0.028R | -15.2R |
| Validation 2023-2024 | 457 | 49% | -0.037R (t -0.7) | -16.8R |
| London open | 220 | 46% | -0.068R | -14.9R |
| New York open | 237 | 51% | -0.008R | -1.9R |
| 2025-2026 (spent years, a description) | 383 | 53% | +0.091R (t +1.4) | +34.7R |

By year: 2018 -17.7R, 2019 -25.5R, 2020 -3.2R, 2021 -8.2R, 2022 +1.8R, 2023 -20.4R, 2024 +5.5R,
2025 +7.4R, 2026 +27.3R. None of the t values reaches 2: the loss of 2018-2024 is the size of the
costs (0.034R to 0.041R a trade) and the gain of 2025-2026 is not proof of anything either.

### 2. How the trades end (London open, training / validation)

| | Stopped at once (never +0.5R) | Showed +1R | Closed at the target | Best open result (mean) |
|---|---|---|---|---|
| XAUUSD | 36% / 34% | 50% / 46% | 17% / 19% | +0.98R / +0.98R |
| EURUSD | 34% / 31% | 48% / 53% | 18% / 25% | +0.96R / +1.07R |
| GBPUSD | 37% / 31% | 48% / 54% | 20% / 26% | +0.97R / +1.06R |
| USDJPY | 30% / 34% | 56% / 52% | 18% / 16% | +1.12R / +1.06R |

Gold is inside the range of the three pairs on every line. At the New York open a gold trade is held
14 hours (median) and six in ten are still open at 17:00 New York: such a trade usually stays
through the night, as the one of 14 Dec did.

### 3. Does gold drift at a time of day?

Mean move of gold a day in each part of the New York day (basis points):

| | Asia 18:05-02:30 | London morning 02:30-08:00 | New York 08:00-16:55 |
|---|---|---|---|
| 2018-2022 | +0.19 (t 0.2) | +0.02 (t 0.0) | +0.29 (t 0.2) |
| 2023-2024 | +4.21 (t 2.8) | +1.03 (t 0.7) | +0.16 (t 0.1) |
| 2025-2026 | +3.90 (t 1.0) | +2.48 (t 0.9) | -4.72 (t -1.1) |

No drift in 2018-2022. From 2023 the rise came in the Asian hours, and in 2026 the New York hours
sum to -36%. No period has a falling London morning, so the loss of the buys at the London open
(R3) is not a drift of the session.

### 4. The size of a gold stop

| | 2018 | 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026 |
|---|---|---|---|---|---|---|---|---|---|
| Median stop | $4.25 | $4.37 | $9.80 | $8.10 | $8.45 | $7.77 | $10.35 | $17.68 | $34.79 |
| Share of the price | 0.34% | 0.32% | 0.55% | 0.45% | 0.47% | 0.40% | 0.43% | 0.51% | 0.78% |

At 0.01 lot the stop in dollars is the money at risk. With a $30 budget and the tolerance of 1.2 a
gold trade whose stop is over $36 is skipped: about half of the 2026 trades (90th percentile
$53.72). One that is taken risks $25 to $36. A pair's lot is cut to fit the budget; gold's cannot
be.

### 5. The eight comparisons

Each against the rule as it trades, by the result of every fill day (the variant minus the rule).
p is one-sided.

| Variant | Training 2018-2022 | Validation 2023-2024 | Verdict |
|---|---|---|---|
| Side of the 20-day trend | +41.2R (p 0.046) | -8.5R | fails |
| **Side of the 60-day trend** | **+70.9R (t +2.8, p 0.003)** | **+18.4R (p 0.119)** | passes both; fails on 2025-2026 (below) |
| Stop at half the best open profit from +1R | +5.6R (p 0.345) | -4.7R | fails |
| The same from +0.5R (65% of trades close green) | -11.2R | +3.0R | fails |
| Tight trail near the target | -10.0R | +3.0R | fails |
| Close after six hours without +1R | 0.0R | +8.2R (p 0.276) | fails |
| Flat at 16:50 New York | +2.4R (p 0.459) | -0.3R | fails |
| London open sells only + New York open buys only | +81.0R (p 0.001, not blind) | +22.0R (p 0.110, not blind) | judged on 2025-2026: +6.7R (p 0.337), fails |

With eight comparisons and no real effect anywhere, the chance that at least one passes training by
luck is 34%. The 60-day trend's p of 0.003 is still under 0.05 after multiplying by eight.

**The 60-day trend, its three periods:**

| | The rule as it trades | Side of the 60-day trend | Difference |
|---|---|---|---|
| Training | -0.048R (n 1,089), -52.7R | +0.028R (n 655), +18.2R | +70.9R |
| Validation | -0.037R (n 457), -16.8R | +0.006R (n 278), +1.7R | +18.4R |
| 2025-2026 | +0.091R (n 383), +34.7R | +0.127R (n 247), +31.4R | **-3.3R** (p 0.594) |

Training and validation are the runs that end on 31 Dec 2024; 2025-2026 is from the runs of the
whole history (there 2023-2024 has one trade more, n 458 and -15.0R, because a trade open at the
end of 2024 is carried to its real end).

By year it is above the rule in seven of nine (2021 -0.4R, 2026 -11.5R). It takes four gold trades
in ten away. What is left makes about zero in the two periods it was judged on: the filter removes
a loss, it does not make gold a winner. Its last condition, set before the run, was "not lower than
the rule on 2025-2026". It is 3.3R lower. That is a fail, by a small margin, and it is reported as a
fail.

### 6. The follow-up check (S2)

Registered at 12:15 +07, after the table above was read and before any of these runs. The question:
is 60 days a lucky number, and is gold a lucky instrument? The conditions: at least three of the
four other lookbacks higher than the rule in both periods, and the three traded pairs together not
lower in either. If both hold the filter is built as a setting that is off; if not, nothing is
built.

**Other lookbacks on gold**, against the rule as it trades:

| Lookback | Training 2018-2022 | Validation 2023-2024 | A trade in validation |
|---|---|---|---|
| 20 days (from S1) | +41.2R (p 0.046) | -8.5R | -0.087R (n 291) |
| 40 days | +53.6R (p 0.017) | +5.4R | -0.041R (n 274) |
| 60 days (from S1) | +70.9R (p 0.003) | +18.4R (p 0.119) | +0.006R (n 278) |
| 90 days | +63.0R (p 0.007) | +21.3R (p 0.089) | +0.016R (n 279) |
| 120 days | +55.2R (p 0.021) | +33.4R (p 0.016) | +0.062R (n 267) |
| 250 days | +47.5R (p 0.045) | +13.0R | -0.014R (n 276) |

All four other lookbacks are higher than the rule in both periods. 60 days is not a lucky number;
the trade that is left still makes about zero at every lookback.

**The same filter (60 days) on other instruments**, against each one's own rule without it:

| | Training | Validation | A trade, without → with |
|---|---|---|---|
| EURUSD | +50.0R | +3.7R (p 0.418) | +0.043R → +0.098R in validation |
| GBPUSD | +34.7R | +23.8R (p 0.082) | +0.043R → +0.167R |
| USDJPY | +12.2R | -14.4R | +0.023R → -0.020R |
| **The three traded pairs together** | **+97.0R (t +2.09, p 0.018)** | **+13.1R (p 0.351)** | -0.006R → +0.039R, then +0.037R → +0.084R |
| The seven untuned pairs together (reported only) | +76.5R (p 0.195) | +106.0R (p 0.028) | -0.036R → -0.048R, then -0.092R → -0.106R |

The three traded pairs are not lower in either period, so both conditions hold. On the seven
untuned pairs the total rises only because 44% of the trades of a losing rule are not taken: the
trade that is left is no better there. On gold and on the three traded pairs it is better as well.

**What this adds up to.** For switching it on: training, validation, four other lookbacks and the
three pairs all point the same way. Against it: its one run on 2025-2026, 3.3R below the rule on
gold, which was the last condition registered for it and which it failed. And in either case what
is left of gold makes about zero, not a profit.

## What this means

- The honest answer to "why does gold lose" is the same as for every instrument in this research:
  the entries are worth about nothing before costs, and the costs are paid on every trade. Gold is
  not the exception, and it is not broken.
- What makes gold feel worse is money, not R: at today's volatility one gold trade is one full
  budget, win or lose, and there is no smaller size.
- Three trades of the rule on the live account say nothing about it either way.

## What happens next

- **The bot's defaults did not change.** Gold trades as it did yesterday. The research found no
  change that passed every condition set for it, and none was made on a hunch.
- **One setting was added, off:** "Day trend" on the Bot page (`GOLD_DAY_TREND`, for example
  `XAUUSD=60`; `POST /gold/settings {"day_trend":"XAUUSD=60"}`). With it on for an instrument, an
  intraday break is traded only on the side the daily close has moved over that many days; the
  other side, and a round in which the daily bars cannot be read, is a round without a trade. It is
  the same function the replay ran (`src/gold/domain/day-trend.ts`): the replay with it reproduces
  the research run of the whole history line for line (1,222 orders). Whether to switch it on is
  the owner's choice, with the two paragraphs above as the case for and against.
- **Since 13:58 +07 of the same day the setting is on for gold by default** (next section).
- **Nothing was done about the size of a gold loss**, because nothing can be at the smallest lot:
  a gold trade is one full budget. The choice there is the owner's as well: trade gold at that
  size, or leave gold out of the instruments of a small account.
- **Not measured:** the AI check and the trade review on gold (the replay has neither), and the
  companion filter (dollar index, yields, VIX), which the replay cannot rebuild.

## The default (15 Dec 2026, 13:58 +07)

After reading the above the owner asked for a default, and for the best value. What changed:

- **The built-in value of `GOLD_DAY_TREND` is `XAUUSD=60`.** With no such line in the environment,
  a blank one, or one the bot cannot read (said once in the log), intraday gold is traded only on
  the side of its 60-day trend. Only `off` switches the rule off: written in the environment, or
  chosen on the Bot page, whose saved value comes before the environment. The settings report the
  default as `day_trend_default`.
- **Why 60 days.** It was the lookback fixed before the runs. Of the six lookbacks it is the
  highest in training, the period a value is chosen on, and it is still higher than the rule in
  validation:

  | Lookback | Training | Validation | Together |
  |---|---|---|---|
  | 40 days | +53.6R | +5.4R | +59.0R |
  | **60 days** | **+70.9R** | **+18.4R** | **+89.3R** |
  | 90 days | +63.0R | +21.3R | +84.3R |
  | 120 days | +55.2R | +33.4R | +88.6R |
  | 250 days | +47.5R | +13.0R | +60.5R |

  60, 90 and 120 days cannot be told apart: a few R over seven years. Taking 120 days for its
  validation figure would be choosing with the answer in view, the thing validation is there to
  prevent. 60 days is also the only one with a run on 2025-2026.
- **The pairs are not in the default.** EURUSD (+50.0R, +3.7R) and GBPUSD (+34.7R, +23.8R) were
  higher in both periods and USDJPY (+12.2R, -14.4R) was not; the check on the pairs was registered
  to test the gold result, not to decide anything for them. They can be switched on per instrument
  on the Bot page.
- **What to expect.** About four intraday gold trades in ten are no longer taken. In the two periods
  it was judged on, what is left made about zero (+0.028R and +0.006R a trade) where the rule
  without it lost (-0.048R and -0.037R). In 2025-2026 it made 3.3R less than the rule without it.
  It is a way to lose less on gold, not a way to win on it, and it changes nothing about the size
  of one gold loss at the smallest lot.
- **No replay was run for this.** The figures are those of sections 5 and 6. The replay has the rule
  only when `--day-trend XAUUSD=60` is given; the commands below repeat the research as it was run.

## To repeat it

```
H=data/research-history
B="--modes intraday --max-open 4 --sessions london,new-york-open"
G="$B --symbols XAUUSD"
node tools/replay/ta_replay.js $H $G --to 2024-12-31 --out /tmp/s/g0.jsonl --quiet
for n in 20 40 60 90 120 250; do node tools/replay/ta_replay.js $H $G --to 2024-12-31 --day-trend XAUUSD=$n --out /tmp/s/day-trend-$n.jsonl --quiet; done
for m in ratchet50 ratchet50-early near-target stall-6h day-flat; do node tools/replay/ta_replay.js $H $G --to 2024-12-31 --manage $m --out /tmp/s/manage-$m.jsonl --quiet; done
# the whole history: the rule as it trades, and the two variants registered on 2025-2026
node tools/replay/ta_replay.js $H $G --out /tmp/s/g0-full.jsonl --quiet
node tools/replay/ta_replay.js $H $G --day-trend XAUUSD=60 --out /tmp/s/day-trend-60-full.jsonl --quiet
node tools/replay/ta_replay.js $H $G --only-side XAUUSD.london=sell,XAUUSD.new-york-open=buy --out /tmp/s/with-flow-full.jsonl --quiet
# S2: the three traded pairs, and the seven untuned pairs on a traded pair's settings
P=EURUSD,GBPUSD,USDJPY
node tools/replay/ta_replay.js $H $B --to 2024-12-31 --symbols $P --out /tmp/s/pairs-g0.jsonl --quiet
node tools/replay/ta_replay.js $H $B --to 2024-12-31 --symbols $P --day-trend EURUSD=60,GBPUSD=60,USDJPY=60 --out /tmp/s/pairs-trend-60.jsonl --quiet
U=AUDUSD,NZDUSD,USDCAD,USDCHF,EURGBP,EURJPY,GBPJPY
CL=AUDUSD=EURUSD,NZDUSD=EURUSD,USDCAD=EURUSD,USDCHF=EURUSD,EURGBP=EURUSD,EURJPY=USDJPY,GBPJPY=USDJPY
node tools/replay/ta_replay.js $H $B --to 2024-12-31 --symbols $U --clone $CL --out /tmp/s/untuned-g0.jsonl --quiet
node tools/replay/ta_replay.js $H $B --to 2024-12-31 --symbols $U --clone $CL --day-trend AUDUSD=60,NZDUSD=60,USDCAD=60,USDCHF=60,EURGBP=60,EURJPY=60,GBPJPY=60 --out /tmp/s/untuned-trend-60.jsonl --quiet
python3 -I tools/replay/gold_why.py /tmp/s <the London-open replay of the four instruments> $H/XAUUSD_M5.json.gz
```

`--day-trend` is the bot's own rule (`GOLD_DAY_TREND`), so the replay with it is what the bot does
when the setting is on; `--only-side` and `--manage` are research options with no setting behind
them. The regression check after touching the replay: scalp 2024 with `--scalp-flat off` gives 335
fills and +3.7R.
