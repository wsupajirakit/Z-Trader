# Backtest of 16 Dec 2026: a waiting order far from the price

Written down so it can be checked and repeated: what was asked, which records were used, which
orders were looked at, what came out, and what happens next. The registered plan and its results
are addendum T (with its part 3) of [`tools/research/plan.md`](../../tools/research/plan.md); the place of this round
among the others is in [`docs/strategy-research.md`](../strategy-research.md).

## The short answer

- **An order that far from the price almost never fills.** In seven years of the swing rule as it
  trades, a waiting limit order six to eight hours old with the market 1 to 1.5 stop distances
  away belonged to a setup that still filled in 4 of 498 such hours (under 1%). Counted by setup:
  3 of 491 setups seen at least one stop distance away filled later, and none of 176 seen 1.5 or
  more away.
- **Six hours of waiting is the usual case.** 63% of the swing limit setups are still waiting after
  six hours; about one in ten ever fills. The bot takes the order away by itself after 12 hours.
- **Cancelling far orders is not better than leaving them.** A rule that drops a setup more than
  1.0 (or 1.5) stop distances from the price changed 3 to 5 fills in seven years and no total
  (-2.1R / +2.0R against the live rule; neither passes).
- **It was not reviewed for being far because distance is not a review trigger.** A waiting order
  is reviewed when the market reached its target first, when the price is within a quarter of its
  stop distance of the entry, or when the session changes. This order met the third at 14:30
  Bangkok. Whether that review was asked can be read on the server only.
- **By the figures nothing needed changing; the owner then chose to have such an order taken off
  by the trade review, and that was built the same day.** A swing limit order the price has left a
  full stop distance or more behind, an hour or more after its setup was found, is now cancelled
  by the review without a question to the AI, with the measured record as its reason: of 560 such
  setups in seven years four filled later, and those lost 2.97R together. It ends the wait seven to
  nine hours before the 12-hour cap would. It is housekeeping, not a gain.

## What was asked (16 Dec 2026)

The owner sent the open-positions table at about 15:08 Bangkok: EURUSD SELL LIMIT 0.02 lot, entry
1.08397, stop 1.09150, target 1.06060, market 1.07352 ("104.5 to fill"), opened 16/12/2026
09:02:26. The questions: why was this one not reviewed, is it too far away to fill, has the thesis
changed, since when has it been open and is that long or normal; and research for real how people
handle it and which way is best, without guessing.

## What was done, in order

1. The code was read for what happens to a waiting order: `src/gold/domain/trade-review.ts`
   (triggers), `cancelStale`, `dropIfWaitedTooLong` and `reviewWaitingOrders` in
   `src/gold/gold-automate.service.ts`, the swing rule in `src/gold/analysis/gold-ta.service.ts`.
2. Outside sources were read (list below) before the variants were fixed.
3. Addendum T was registered at 15:16 (+07), before any number was computed.
4. `tools/replay/ta_replay.js` got a research option, `--drop-far <mode>=<X>`. Without it the tool
   reproduced the live swing replay of addendum R order for order (17,967 orders, `cmp`).
5. Three full replays (15:17-15:18): the live rule, X = 1.0, X = 1.5.
6. `tools/replay/far_orders.py` computed the description (T1) and the comparison (T2).
7. The owner read the result (about 16:35) and asked for an order without a chance to be taken off
   by the review, with a real reason, instead of waiting for the cap. Part 3 of the addendum was
   registered at 16:39: what is built, and one more measurement (T3) because the review looks every
   minute where T1 and T2 looked every hour. T3 was computed at 16:40 from the same files.
8. The moment "out of reach" was added to the trade review (`src/gold/domain/trade-review.ts`,
   `reviewWaitingOrders` in `src/gold/gold-automate.service.ts`), with tests
   (`test/trade-review.test.js`).

## The records used

- The broker's 5-minute bars, 2018-2024 (`data/research-history/<SYMBOL>_M5.json.gz`), EURUSD,
  GBPUSD and USDJPY: the three instruments that trade swing. 2025-2026 was not read.
- Full replays of the swing rule with the live loop's settings: `--modes swing --max-open 4
  --cancel-stale swing,position --max-wait swing=720 --to 2024-12-31`.
- The live order itself: the screenshot only. The server's order record, log and settings are not
  readable from the laptop, so its mode, its review and its expiry are derived from the code and
  marked as such.

## Which orders were looked at

Every swing LIMIT order of the replay: 17,967 order lines (the loop sends a waiting order again
every hour), which are 2,092 setups (same symbol, first proposal, side and entry): 1,445 in
training 2018-2022 and 647 in validation 2023-2024. 224 of them filled. Orders that enter with the
move (STOP orders, most of the 1,134 swing fills) do not wait far from the price and are not part
of the description; they are part of the full replays of T2.

## What came out

### 1. The order

| | |
|---|---|
| Mode | swing, by its shape and time: a LIMIT at a pullback level, sent 02:02:26 UTC, two minutes after an hourly round (a position round does not run before minute 10 of its hour) |
| Distance | 104.5 pips = 1.39 times its stop distance (75.3 pips) |
| Target | 233.7 pips = 3.1 times the stop distance; the rule's own target is 2.2 times, so a level was changed after the rule, which the AI check may do |
| Age at the screenshot | about 6 hours |
| Taken away by itself when | the rule, looking again every hour, proposes nothing or a BUY; or 12 hours after the setup's first proposal (also its expiry at the broker): about 21:00 Bangkok at the latest with the default settings |
| Review triggers met | target reached first: no · price within 18.8 pips of the entry: no · session changed (Asia to London, 14:30 Bangkok): yes |

That the order was still there after six hourly rounds means the rule still proposed a SELL in each
of them: an order whose rule has gone is cancelled at the next round. The rule's reason is the 4h
trend (EMA50 below EMA200), the daily regime on the same side and a pullback zone the market has
not reached. A round that sends the setup again replaces the order with a new one; this order kept
its time of 09:02, so the rounds after it sent nothing new: the re-send was declined after the rule
(the AI check or a guard). The reason of each of those rounds is on the Trades page, tab "Why no
trade"; it is not readable from here.

### 2. How often a waiting limit order fills, by distance and age

Share of waiting setup-hours whose setup fills later (training and validation together; the two
periods apart are in `runs/t/far-orders.txt` and agree within a few points):

| Hours since the first proposal | under 0.25 | 0.25-0.5 | 0.5-1 | 1-1.5 | 1.5 and more |
|---|---|---|---|---|---|
| 1-2 | 18% of 420 | 13% of 851 | 5% of 1,637 | 1% of 283 | 0% of 227 |
| 3-5 | 18% of 357 | 13% of 1,061 | 4% of 2,148 | 1% of 463 | 0% of 329 |
| 6-8 | 22% of 240 | 9% of 868 | 2% of 1,876 | 1% of 498 | 0% of 297 |
| 9-11 | 18% of 183 | 3% of 727 | 0% of 1,656 | 0% of 523 | 0% of 329 |

Distance is in the order's own stop distances. The owner's order: row 6-8, column 1-1.5 (3 of 344
in training, 1 of 154 in validation).

How long a setup waits: after 1 / 3 / 6 / 9 / 11 hours 86 / 76 / 63 / 56 / 53% are still waiting in
training (82 / 73 / 63 / 55 / 55% in validation); of the setups that fill, 30 / 48 / 70 / 84 / 96%
have filled by then (37 / 54 / 68 / 90 / 92%).

### 3. Are the fills that come from far away worse?

| Largest distance seen before the fill | Training | Validation |
|---|---|---|
| filled within the first hour | n 49, +0.211R (t 1.0) | n 22, -0.176R (t -0.7) |
| under 0.25 | n 23, +0.494R (t 1.7) | n 5, +0.319R |
| 0.25-0.5 | n 52, +0.135R (t 0.8) | n 14, +0.137R |
| 0.5-1 | n 40, -0.078R (t -0.4) | n 16, +0.095R |
| 1-1.5 | n 1 | n 2, both lost |

No class differs from zero. Three fills from beyond one stop distance in seven years say nothing.

### 4. The distance rule (full replays)

| Rule | Fills | Mean R (t) | Sum | Against the live rule |
|---|---|---|---|---|
| live, training | 818 | +0.046 (0.8) | +37.4R | |
| live, validation | 316 | -0.076 (-0.8) | -24.0R | |
| drop beyond 1.0, training | 817 | +0.043 (0.8) | +35.2R | -2.1R, 3 of 463 fill days differ, p 0.80 |
| drop beyond 1.0, validation | 314 | -0.070 (-0.8) | -22.0R | +2.0R, 2 of 176 differ, p 0.08 |
| drop beyond 1.5, training | 817 | +0.043 (0.8) | +35.2R | -2.1R, 1 day differs, p 0.84 |
| drop beyond 1.5, validation | 316 | -0.076 (-0.8) | -24.0R | 0.0R, none differs |

A variant had to be higher with p < 0.05 in training and higher in validation. Neither is.

### 5. What others do

- Lo, MacKinlay and Zhang, "Econometric models of limit-order executions", Journal of Financial
  Economics 65 (2002): execution times are "very sensitive to limit price" and "not sensitive to
  limit size"; hypothetical executions built from prices "are very poor proxies for actual
  limit-order executions". <https://web.mit.edu/~alo/www/Papers/limit10.html>
- Hollifield, Miller and Sandas, "Empirical Analysis of Limit Order Markets": the share filled and
  the speed fall with the distance from the quotes.
  <https://igier.unibocconi.eu/sites/default/files/media/attach/160502.pdf>
- Liu, "Monitoring and limit order submission risks", Journal of Financial Markets 12 (2009), and
  Parlour and Seppi, "Limit Order Markets: A Survey" (2008): a resting order runs two risks,
  non-execution when the market leaves and the free option when it fills after its value changed
  with nobody watching; the answer there is monitoring and cancelling. (Read from search
  summaries; the publisher's page of Liu refused the request and the full text did not load.)
  <https://www.sciencedirect.com/science/article/abs/pii/S1386418108000207>
- Practice, as far as it was found: platform examples cancel an unfilled entry after a number of
  bars (5, 12 and 15 in NinjaTrader and Sierra Chart threads), and written trading plans say to
  cancel when the setup no longer qualifies and not to chase. No source gave a measured rule on
  the distance from the price.

All of that is about stocks or about order handling in general; none of it is a measurement on
spot FX at these horizons, which is why the replay was run.

### 6. What a look every minute takes away (part 3)

The first 5-minute close, an hour or more after the first proposal and while the setup still
waits, at which the market is 1.0 stop distances or more from the entry:

| | Training | Validation | Together |
|---|---|---|---|
| Setups that reach it | 372 of 1,445 | 188 of 647 | 560 of 2,092 (27%) |
| Of those, filled later | 1 | 3 | 4 (0.7%) |
| Result of those fills | -1.02R | -1.02R, -1.02R, +0.08R | -2.97R |
| Median hours from the first proposal | 1.2 | 2.0 | |
| Median hours it would still have waited | 8.8 | 7.1 | |

At 1.5 stop distances for reference: 131 / 61 setups, 1 / 0 filled later (-1.02R). The decision
fixed before the run (fall back to 1.5 if the fills taken away summed to more than +5R in either
period) did not apply: they sum to -1.02R and -1.95R.

## What this means

The two things the literature asks of a resting order are already in the bot: somebody looks (the
rule, every hour, and the order goes when the rule no longer proposes it) and it does not rest for
ever (12 hours). A far order is the harmless case of the two risks: it does not fill. The case the
literature warns about is the opposite one, an order close to the price that fills after its
reason has gone, and that is what the hourly look and the review trigger "about to fill" are for.

## What was built

"Out of reach", a fourth moment of the trade review for a waiting limit order:

- **When.** The price is 1.0 stop distances or more from the entry, on the side the order waits
  on, and the setup was found an hour or more ago. Swing orders only: nothing else was measured.
- **Who answers.** The record above, not the AI: CANCEL, with the distance and the figures (560
  setups, 4 filled later, -2.97R) as the reason. No AI call, no wait for a free question, no room
  needed under the day's cap of reviews. This is the difference from the other three moments.
- **Since the evening of 16 Dec, a setting decides who answers.** The review is enabled or
  disabled (`GOLD_TRADE_REVIEW`), and enabled it runs with or without the AI
  (`GOLD_TRADE_REVIEW_AI`, "AI review mode" on the AI panel; without is the default, the owner's
  choice). Without the AI the record answers as above, and it is the only moment reviewed: the
  other moments have no record that could answer them. With the AI this moment is put to the AI
  with the record and the bars (cancel unless the chart shows the price turning back towards the
  entry); when the AI cannot be asked or gives nothing usable, the record answers. Which answers
  better was not measured.
- **What follows.** Under `GOLD_TRADE_REVIEW=act` (the default) the order is cancelled and the
  setup is not sent again while the rule keeps proposing it; under `advise` it is recorded and
  nothing changes; under `off` nothing happens. A cancel the broker refuses is tried once more.
- **Where it shows.** The activity log and Telegram ("trade review of the waiting SELL order at
  ...: CANCEL (done) ... the record: out of reach: ..."; the log line ends with the review mode and
  whether the AI answered), the order's cancel reason, and "Why this trade", where the review is
  headed "The answer of the record". Since the evening the cancelled order is also a row of the
  trade log ("Cancelled · Review", with the distance and the record as its reason): it never
  became a position, so the log had no row for it before.
- **What it is not.** A gain. By the full replays (part 4) cancelling such orders changes no
  total. It takes away about 80 waiting orders a year on the three pairs.

## What happens next

- The bot on the server gets this with its next deploy. Until then the order of 16 Dec goes at
  about 21:00 Bangkok by the wait cap if it has not filled, and before that if the rule stops
  proposing a SELL.
- To see whether the session-change review was asked: Bot page, System log, a line starting "trade
  review of the waiting SELL order at 1.08397", or a warning "trade review: today's 8 reviews are
  used up".
- Not measured, and the one place a far order has a cost: a profile with a cap on open trades,
  where a waiting order holds a slot (addendum L). That needs an account replay.

## Limits

Fills are simulated on 5-minute bars. Three pairs, seven years, one rule. The live order is one
order: it is the occasion of this round, not evidence. 2025-2026 was not read. The bot looks at
the close of the newest 1-minute bar, the record at 5-minute closes. The built moment was tested
against a stub of the broker, not against the broker.

## To repeat it

```
H=data/research-history
S="--modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --cancel-stale swing,position --max-wait swing=720 --to 2024-12-31"
node tools/replay/ta_replay.js $H $S --out <dir>/swing-live.jsonl --quiet
node tools/replay/ta_replay.js $H $S --drop-far swing=1.0 --out <dir>/swing-far-1.0.jsonl
node tools/replay/ta_replay.js $H $S --drop-far swing=1.5 --out <dir>/swing-far-1.5.jsonl
python3 -I tools/replay/far_orders.py <dir> $H
```
