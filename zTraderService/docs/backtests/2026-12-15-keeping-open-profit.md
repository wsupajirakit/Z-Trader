# Backtest of 15 Dec 2026: keeping open profit, waiting orders, gold

One day's work, written down so it can be checked and repeated: what was asked, which records were
used, which trades were looked at, what came out, and what happens next. The registered plan and
its results are addendum R of [`tools/research/plan.md`](../../tools/research/plan.md); the place
of this round among the others is in [`docs/strategy-research.md`](../strategy-research.md).

## The short answer

- **No fixed rule keeps more of the open profit.** Five ways to protect it were replayed on seven
  years of the bot's own trades. None beat the management the bot already has (lock at +1R, trail
  from +1.5R). Three of them made 25 to 37R less in the training years. The one that closed two
  trades in three in profit made less money in both periods.
- **The profit that is given back is real.** Half of the fills show +1R, and a third of those fall
  back and close at the lock. One fill in eight shows +0.6R to +1R and then loses a full R.
- **So the question is asked case by case.** A "trade review" was built: at a short list of moments
  the AI is asked once about an open position or a waiting order, and it may only take risk off.
  It is on by default and it is **unmeasured**: an AI's answers cannot be replayed on past years.
- **The last five closed trades were managed well, and five trades prove nothing.** All five closed
  in profit (+3.55R, +$30.98). The lock and the trail saved two full losses and cost one target.
- **Gold loses a little in the replay, not enough to remove it by rule.** At the London open it
  made -0.065R and -0.068R a trade in the two periods, the only one of the four instruments
  negative in both. The bar set beforehand for removing it was not reached, so it stays the owner's
  choice.

## What was asked (15 Dec 2026)

1. Trades reach +1R and more and then close at the lock with almost nothing. Can the bot decide
   about stop and target itself, with the AI's help, at given moments (triggers) and not all the
   time (cost)? For open positions and for orders that wait for a fill. The purpose is to keep
   profit, not to let a trade run unwatched until the profit is gone.
2. An order that waits across a session may have lost its reason, and nothing looks at it.
3. Look back at every trade on the screenshots, back to the EURUSD sell of 8 Dec: can it be shown
   that the bot did well, and what should improve?
4. "Gold loses however it is traded": what should change?

## What was done, in order

| Step | What | Where it is |
|---|---|---|
| 1 | The plan was written and registered before any number was computed (10:51 +07): the variants, the data, the pass rule, the gold decision rule | Addendum R in `tools/research/plan.md` |
| 2 | The replay got two options: `--manage <variant>` and `--cancel-target-first <modes>`, and now records the best and worst open result of every trade | `tools/replay/ta_replay.js` |
| 3 | Two checks before reading anything: the regression (scalp 2024: 335 fills, +3.7R) and `--manage current` against the saved replay of addendum K (4,406 orders, no line differs) | `.local/research/runs/r/k0-check.*` |
| 4 | Eight full replays, 2018-2024, one at a time: six ways to manage an intraday trade, and swing with and without the target-first cancel | `.local/research/runs/r/` |
| 5 | The analysis of those replays | `tools/replay/review_rules.py` |
| 6 | Gold described from two replays that were already saved (London open, New York open) | `tools/replay/gold_by_session.py` |
| 7 | The nine live trades followed on public 5-minute bars | `.local/research/runs/r/lookback/` |
| 8 | Published evidence on exits, waiting orders and AI trade management collected | `.local/research/notes/trade-management-evidence.md` |
| 9 | The trade review built and tested | "What was changed" below |

## The records used

| Record | What it is | Used for |
|---|---|---|
| Two screenshots of 15 Dec | Open positions (four positions, one waiting order) and the trade log (five closed trades of 8-15 Dec) | The nine trades of the look-back |
| Public 5-minute bars, 5-15 Dec | Yahoo chart data for EURUSD, GBPUSD, USDJPY, and gold futures less a fixed 20.9 (no public spot series was at hand) | The look-back only |
| Broker 5-minute bars, 2018-2026 | `data/research-history`, the history every replay uses. Only 2018-2024 was read: training 2018-2022, validation 2023-2024 | The eight replays |
| Saved replay "K0" | Intraday at the London open as the rule trades it (addendum K) | The check of step 3, and gold |
| Saved replay "A09" | Intraday at the New York open (addendum P) | Gold |

Not available: the server's own trade ledger and order records. The local database copy ends on 3
Dec, so the live trades were taken from the screenshots, and the stop a closed trade started with
was worked out from its target and the rule's reward ratio.

## The live trades that were looked at

Times are Bangkok (UTC+7). R is the distance from the entry to the first stop.

| # | Trade | Lot | Opened | Closed | Entry | First stop (1R) | Target | How it closed | Result |
|---|---|---|---|---|---|---|---|---|---|
| T1 | EURUSD sell | 0.01 | 8 Dec 15:45 | 8 Dec 21:13 | 1.08577 | 17.0 pips | 1.08279 | the lock, 1.08560 | +$0.11 |
| T2 | GBPUSD buy | 0.03 | 9 Dec 15:15 | 9 Dec 22:50 | 1.30274 | 20.6 pips | 1.30645 | trailed stop, 1.30432 | +$4.50 |
| T3 | GBPUSD sell | 0.02 | 10 Dec 16:04 | 10 Dec 21:35 | 1.30223 | 31.0 pips | 1.29671 | target | +$10.88 |
| T4 | GBPUSD sell | 0.10 | 14 Dec 14:45 | 14 Dec 20:53 | 1.29023 | 19.1 pips | 1.28680 | trailed stop, 1.28863 | +$15.22 |
| T5 | USDJPY buy | 0.03 | 14 Dec 14:45 | 15 Dec 05:20 | 161.656 | 24.0 pips | 162.084 | the lock, 161.671 | +$0.27 |
| T6 | EURUSD sell | 0.08 | 14 Dec 15:17 | open | 1.07662 | 24.0 pips | 1.07227 | stop locked at 1.07638 | |
| T7 | EURUSD sell | 0.08 | 14 Dec 21:49 | open | 1.07470 | 19.9 pips | 1.07090 | stop 1.07669 | |
| T8 | GBPUSD sell | 0.05 | 14 Dec 22:15 | open | 1.28647 | 28.0 pips | 1.28110 | stop locked at 1.28619 | |
| T9 | XAUUSD sell | 0.01 | 14 Dec 22:48 | open | 3672.75 | $30.55 | 3608.77 | stop 3703.30 | |

Waiting: GBPUSD sell limit 0.01 at 1.29865 (stop 1.30665, target 1.28045), placed 15 Dec 04:01,
148.7 pips from the market at the time of the screenshot.

## Results

### 1. The nine trades, followed on public bars

| # | Best open result | Worst | Result | With stop and target only, no management |
|---|---|---|---|---|
| T1 | +1.07R | -0.25R | +0.10R | stopped, -1.00R |
| T2 | +1.69R | -0.46R | +0.77R | stopped, -1.00R |
| T3 | +2.01R | -0.74R | +1.78R | target, +1.78R |
| T4 | +1.64R | -0.16R | +0.84R | target, +1.80R |
| T5 | +1.37R | -0.18R | +0.06R | still open, +0.54R |
| T6 | +1.16R | -0.48R | open, +1.02R | |
| T7 | +0.44R | -0.43R | open, +0.26R | |
| T8 | +0.94R | -0.28R | open, +0.76R | |
| T9 | +0.66R | -0.93R | open, -0.72R | |

- The five closed trades made +3.55R together. Without the lock and the trail the same five entries
  would have made about +2.1R: two full losses avoided (T1, T2), one target missed (T4).
- T1 and T5 are what the owner described: a trade that showed more than +1R and closed with a few
  cents. Under the present rule a trade that turns between +1R and +1.5R always ends that way.
- T5 closed at 17:20 New York, in the rollover hour, while the public price never came back to its
  lock. The wide spread of that hour is the likely cause; public bars cannot prove it.
- T9, the gold trade, came within 0.07R of its stop after showing +0.66R.
- These are nine trades. They describe; they decide nothing.

### 2. Five ways to protect open profit by rule (seven years, full replay)

Intraday at the London open, EURUSD, GBPUSD, USDJPY and XAUUSD, up to four trades at a time. About
2,414 fills in the training years and 945 in the validation years. A variant passes only if it is
better than the present rule in training with p < 0.05 and better in validation.

| Rule | Trades closed in profit | Sum, training / validation | Against the present rule | Passes |
|---|---|---|---|---|
| Present: +1R locks entry +0.1R, then a trail of 0.75R from +1.5R | 50% / 52% | -74.8R / +48.5R | | |
| Stop at entry + half of the best open profit, from +1R | 50% / 52% | -100.0R / +45.5R | -25.1R / -3.0R | no |
| The same, from +0.5R | 65% / 68% | -111.9R / +12.9R | -37.1R / -35.6R | no |
| Present, plus a tight trail (0.25R) once 80% of the way to the target | 50% / 52% | -66.0R / +43.6R | +8.8R (p 0.22) / -4.9R | no |
| Present, plus: closed if still on its first stop after six hours | 49% / 51% | -109.4R / +28.6R | -34.6R / -19.9R | no |
| Present, plus: closed at 16:50 New York the same day | 50% / 51% | -75.7R / +46.9R | -0.9R / -1.6R | no |

What became of a fill under the present rule, by the best open result it showed:

| Best open result | Share of fills | How it ended | Mean result |
|---|---|---|---|
| under +0.5R | 35% / 32% | first stop | -1.04R |
| +0.5R to +1R | 16% / 16% | first stop | -1.04R |
| +1R to +1.5R | 17% / 16% | the lock | +0.06R |
| +1.5R and more | 33% / 36% | target (55-61%) or trailed stop | +1.45R / +1.50R |

A rule that always acts at such a moment takes more from the trades that pull back and then run on
than it saves on the ones that turn. Published work says the same of stops in general: they change
the spread of outcomes and the drawdown, not the average, unless prices trend (Kaminski & Lo 2014;
Dai et al. 2021; Imkeller & Rogers 2014; sources in the notes file).

### 3. Orders that wait

Swing orders as the bot handles them today (cancelled when the rule stops proposing them, dropped
after 12 hours), EURUSD, GBPUSD, USDJPY: 818 fills in training, 316 in validation.

- **The market at the order's target first:** cancelling such an order changed not one fill in seven
  years. No order filled after its target had been reached; the existing rules had already taken it
  away.
- **Crossing a session:** 86-88% of the fills come in the session in which the setup was found. The
  rest made +0.097R (115 trades) and -0.010R (39 trades) a trade, not worse than the others.
- So no new cancel rule is supported. An order that waits into the next session is now one of the
  moments at which the trade review asks.

### 4. Gold

| XAUUSD intraday | Training 2018-2022 | Validation 2023-2024 |
|---|---|---|
| London open | -0.065R a trade (539 trades, t -1.3) | -0.068R (220 trades, t -0.9) |
| buys / sells | -0.189R (t -3.0) / +0.084R | -0.054R / -0.091R |
| New York open | -0.021R (553 trades) | -0.005R (238 trades) |
| buys / sells | +0.034R / -0.091R | +0.106R / -0.149R |

- London open: -50R over seven years, negative in five of them. The three pairs in the same replay:
  EURUSD -0.094R / +0.097R, GBPUSD -0.035R / +0.111R, USDJPY +0.113R / +0.037R.
- The rule fixed beforehand: gold leaves the default instruments only if it is negative with
  t <= -2 in training and negative in validation. It is negative in both, with t -1.3. Not removed.
- The losing side is the buy in one session and the sell in the other, so neither side is a rule.
- Gold costs what the pairs cost (0.041R a trade). Before costs it makes -0.025R at the London open.
- One mechanical point about size. The replay's median gold stop is $6.88 (nine in ten are under
  $11.64). The live trade has a stop of $30.55, and at the smallest lot (0.01) that is $30.55 of
  risk, whatever amount a trade the profile is set to.

## Can it be shown that the bot did well?

- **On these trades, yes, narrowly:** five of five in profit, +3.55R, and the management did what
  it is there for on four of them.
- **As evidence of an edge, no.** At the replay's 50% share of trades closed in profit, five in a
  row happens once in 32 tries. The seven-year replay of the same rule says about 0R a trade: -75R
  in the training years, +49R in the validation years.
- **The whole account** stands at 67 closed trades, 27 won, -$3,212.43, including trades the bot
  did not place and the trades of November.

## What was changed

**Trade review** (new, on by default, unmeasured).

| | |
|---|---|
| Asked about a position when | it shows +1R · it has given back half of its best open profit (from a best of +0.6R) · it is 80% of the way to its target · it is 0.3R from a first stop that has not moved · six hours without +1R (intraday; 72 hours for swing) · it is still open at 16:30 New York (intraday) · Friday from 16:00 New York · the rule has just proposed the other side |
| Asked about a waiting limit order when | the price is about to fill a setup that is at least an hour old · it has waited into the next session · the market has been to its target |
| What the AI may answer | hold · move the stop closer · close the position · keep or cancel the order. Never a wider stop, a moved target or a new trade |
| Checks on the answer | a new stop must protect more than the one held and stay 0.25R from the price; a stop the lock or the trail has already passed is never moved back |
| Limits | each moment once; five reviews a trade; eight a day (`GOLD_TRADE_REVIEW_MAX_PER_DAY`); one question at a time; not in the rollover hour or with the market shut |
| What it never delays | the lock at +1R and the trail run first, for every position, before any question is asked |
| Cost | one AI call a review. It counts against the monthly AI cap, not the daily one, so the entry checks keep their calls |
| Setting | `GOLD_TRADE_REVIEW` = `off`, `advise` (recorded and sent to Telegram, nothing changed) or `act` (default). Dashboard: AI settings, "Trade review" |
| Record | every review is stored on its order with the trigger, the price, the open and best result, the stop and target the trade had, the answer and whether it was applied. A close it asked for shows as REVIEW in the trade log |

Not changed: the lock, the trail, the scalp time exit, every rule for waiting orders, the default
instruments (gold included), every profile.

Verified in a separate build copy: build, type check, lint of the touched files, the new test file
(55 tests) and the existing tests that cover the same code (the position manager, waiting orders,
the wait cap, profiles, the trade journal, the AI prompts, the settings guards, the trade ledger,
the AI settings and positions screens). The full end-to-end suite, the full web suite and the full
`test:instruments` chain were not run.

## What happens next

1. **It trades only after a build and a restart of the service**, which the owner asks for. Nothing
   was committed, pushed, deployed or restarted on 15 Dec, and the trading loop was not touched.
2. **The first measurement is registered:** once 100 reviews have changed a trade, the result of
   what happened is compared with the path the trade would have taken untouched, computed from the
   bars and the stored levels. Until then no claim about its effect is made. `advise` gives the
   same record with nothing changed, for anyone who would rather watch first.
3. **Gold is a choice for the owner.** The replay supports leaving it out of the intraday
   instruments (it is the weakest of the four) and does not demand it. Whoever keeps it should
   check the amount a trade against the size of gold's stop at 0.01 lot.
4. **Not tested yet, and worth a registered round each:** cancelling waiting orders before
   scheduled news (the history has no calendar), and what the rollover hour does to a stop that
   sits a few pips from the price (the history has no spreads by the minute; the reviews made at
   16:30 New York will show it on live trades).

## Re-running

```
H=data/research-history
R=~/project/Z-Trader/.local/research/runs/r
I="--modes intraday --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --sessions london --max-open 4"
for m in current ratchet50 ratchet50-early near-target stall-6h day-flat; do
  node tools/replay/ta_replay.js $H $I --to 2024-12-31 --manage $m --quiet --out $R/traded-$m.jsonl
done
S="--modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --cancel-stale swing,position --max-wait swing=720 --to 2024-12-31"
node tools/replay/ta_replay.js $H $S --quiet --out $R/swing-live.jsonl
node tools/replay/ta_replay.js $H $S --cancel-target-first swing --quiet --out $R/swing-target-first.jsonl
python3 -I tools/replay/review_rules.py $R
python3 -I tools/replay/gold_by_session.py "London open=<K0 trades>" "New York open=<A09 trades>"
python3 -I $R/lookback/lookback.py          # the nine live trades, on the saved public bars
node --test test/trade-review.test.js       # after npm run build:api
```

## Limits

- The look-back uses public bars, not the broker's. EURUSD differed by up to about 4 pips in Asian
  hours; gold is a futures price with a fixed offset. A result within 0.1-0.2R of a stop or a target
  is uncertain.
- The replay has no AI in it: neither the entry check nor the trade review.
- Six comparisons were made in one round. None passed, so nothing rests on a chance result.
- The years 2025-2026 were not read: they were used up by an earlier round.
