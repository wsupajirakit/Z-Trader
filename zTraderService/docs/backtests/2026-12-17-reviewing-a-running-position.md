# Backtest of 17 Dec 2026: reviewing a running position

Written down so it can be checked and repeated: what was asked, which records were used, what was
replayed, what came out, and what was built afterwards. The registered plan and its results are
addendum U of [`tools/research/plan.md`](../../tools/research/plan.md); the place of this round
among the others is in [`docs/strategy-research.md`](../strategy-research.md).

## The short answer

- **No fixed answer at a review moment beats leaving the trade alone, and none is shown to be
  harmful.** Twenty full replays over 2018-2024: one answer (close, tighten, lock) given every
  time at one moment of an open position, on the intraday trades and on the swing trades. None
  passes its test in the training years and holds in the validation years.
- **The worry is right, and it has a number.** A wrong call costs two to eight times what a right
  one gains, because the wrong calls are the trades that went on to their target. An answer other
  than "leave it" pays only when it is right in about 2 of 3 cases after half of the open profit
  has gone, about 9 of 10 near the first stop, and a little over half at the first +1R.
- **The moment the owner described comes too late to keep a profit.** The rule proposing the other
  side fires in 1 of 100 trades, and by then the trade is losing (-0.51R open on average on
  intraday, -0.66R on swing). There is no open profit left to protect at that moment.
- **Whether the AI is right that often is not known.** Its answers cannot be replayed. The order
  records readable here hold 78 orders and no review at all, so the count registered for that
  measurement stands at 0 of 100.
- **What was built is control, not profit.** The question put to the AI now quotes the record of
  its own moment, and the owner has switches for every part of the review and for waiting orders
  at the close of a window. Every default is what the bot did before. None of it was measured.

## What was asked (17 Dec 2026)

The owner asked that a running position be watched in case its reason changes: when the market or
the TA turns bad suddenly, the stop is moved up so that some of the open profit is kept instead of
none. And named the risk in the same message: a review that decides badly tightens a stop on a
trade that would have run, and takes the profit it was meant to protect. It has to be smart enough
to decide; it works only with the review enabled and "AI review mode" on; "research this for
real". Later the same night: make every such worry an option the owner controls, each by itself,
set in the web app after sign-in and not in the server's environment.

## What was known before

- Five mechanical ways to keep open profit were replayed on 15 Dec (addendum R): none passed.
- The AI's answers cannot be replayed. Their first measurement is registered there: after 100
  reviews that changed a trade.
- Not tested before: one answer given once at one of the review's own moments.

## What was done, in order

1. **Registered first** (17 Dec, 01:25 Bangkok, before any number): the moments, the four fixed
   answers, the two panels, the pass rule, the harmful rule and what each outcome would lead to.
2. **The replay tool got one option**, `--review <moment>=<answer>`. The moments are found by the
   bot's own code (`positionTrigger`) at every 5-minute close, each once, at most five a trade,
   none in the rollover hour, after the lock at +1R and the trail from +1.5R, which never move a
   stop back. The answers:
   - `close`: the position is closed at the close of that bar;
   - `tight`: the stop goes 0.25R behind the price, the nearest stop a review accepts;
   - `half`: the stop goes to the entry plus half of the open profit;
   - `lock`: the stop goes to entry +0.1R, the lock of +1R given early.
3. **Checks before any variant was read.** The regression (scalp 2024, `--scalp-flat off`): 335
   fills, +3.7R, as before. Without the new option the tool reproduces the two reference runs of
   addendum R byte for byte (3,542 and 17,967 lines).
4. **Twenty replays**, 2018-2024 (2025-2026 not read). Ten variants on each of two panels:
   - intraday as it trades: London open, EURUSD, GBPUSD, USDJPY, XAUUSD, four open at a time;
   - swing as it trades: EURUSD, GBPUSD, USDJPY, stale orders cancelled, 12-hour wait cap.
5. **Compared by fill day** with the same replay that leaves the trade alone. A variant passes
   only if it is higher with p < 0.05 in 2018-2022 and higher in 2023-2024; it is harmful if it is
   lower with p < 0.05 in training and lower in validation.

One departure from the plan's "one replay at a time": the review's look makes a swing replay take
2 min 20 s, so the last seven swing replays ran four at a time. The results do not depend on it.

## What came out

### A fixed answer at one moment (training / validation, one-sided p for "the answer is better")

| Moment = answer | Intraday, London open | Swing |
|---|---|---|
| other side proposed = close | -3.8R (0.782) / -3.5R (0.841) | -0.8R (0.641) / +1.7R (0.084) |
| other side proposed = tight | -6.6R (0.908) / +0.6R (0.078) | +0.1R (0.159) / +0.7R (0.120) |
| other side proposed = half, = lock | no trade changed | no trade changed |
| gave back half = close | -21.9R (0.750) / -32.1R (0.939) | -28.0R (0.833) / +29.5R (0.036) |
| gave back half = tight | +4.7R (0.427) / -16.1R (0.829) | -24.2R (0.832) / +24.8R (0.024) |
| gave back half = lock | +24.6R (0.007) / -4.5R (0.714) | -15.8R (0.840) / +11.3R (0.049) |
| near the stop = close | -25.0R (0.854) / -30.9R (0.959) | +2.5R (0.455) / -6.4R (0.676) |
| +1R shown = tight | -9.3R (0.678) / -8.0R (0.735) | -4.2R (0.600) / +5.9R (0.284) |
| +1R shown = half | -1.2R (0.534) / -3.3R (0.635) | +14.2R (0.115) / +6.4R (0.201) |

One of the twenty is past p < 0.05 in training (intraday, the lock given when half was given
back). One in twenty is what chance alone gives, and it is lower in validation: it does not pass.
The three swing answers at "gave back half" are lower in training and higher in validation:
opposite signs, no finding. Closing an intraday trade 0.3R before its first stop is lower in both
periods (-55.9R over the seven years) but not past p < 0.05 in training: not harmful by the
registered rule, and nothing to recommend.

### How right a reviewer has to be (2018-2024 together, the same fill with and without the answer)

"Right" is the share of the trades the answer changed in which it was the better call. "Needs" is
the share at which acting breaks even: the loss of a wrong call over the gain of a right one plus
that loss.

| Intraday | Trades in 100 | Open when asked | Changed | Right | A right call | A wrong call | Needs | Every time, 7 years |
|---|---|---|---|---|---|---|---|---|
| gave back half = close | 38 | +0.35R | 1,271 | 61% | +0.66R | -1.16R | 64% | -54.0R |
| gave back half = tight | 38 | +0.35R | 1,202 | 67% | +0.55R | -1.13R | 68% | -11.5R |
| gave back half = lock | 38 | +0.39R | 186 | 64% | +1.10R | -1.35R | 55% | +20.1R |
| near the stop = close | 44 | -0.77R | 1,463 | 87% | +0.22R | -1.83R | 89% | -55.9R |
| +1R shown = tight | 43 | +1.11R | 1,437 | 55% | +0.52R | -0.67R | 56% | -17.3R |
| +1R shown = half | 43 | +1.10R | 1,375 | 64% | +0.42R | -0.75R | 64% | -4.5R |

| Swing | Trades in 100 | Open when asked | Changed | Right | A right call | A wrong call | Needs | Every time, 7 years |
|---|---|---|---|---|---|---|---|---|
| gave back half = close | 45 | +0.41R | 509 | 63% | +0.73R | -1.16R | 61% | +1.5R |
| gave back half = tight | 45 | +0.40R | 497 | 68% | +0.59R | -1.18R | 67% | +0.6R |
| gave back half = lock | 46 | +0.40R | 144 | 54% | +1.10R | -1.39R | 56% | -4.6R |
| near the stop = close | 54 | -0.74R | 595 | 87% | +0.26R | -1.71R | 87% | -3.9R |
| +1R shown = tight | 46 | +1.04R | 515 | 58% | +0.53R | -0.73R | 58% | +1.6R |
| +1R shown = half | 46 | +1.04R | 512 | 75% | +0.37R | -0.81R | 68% | +20.6R |

At every moment the share of right calls of "act every time" sits at the share the answer needs:
the market gives nothing away there. The prize for being right is large (intraday, with perfect
foresight, R a year in training / validation: gave back half, close +76 / +68, tight +51 / +46;
near the stop, close +41 / +40; +1R shown, tight +45 / +42). Nothing here says the AI has that
skill.

### The rule proposing the other side

It fires in 1 of 100 trades (24 intraday trades in seven years, 12 swing). The trade is losing by
then: -0.51R open on average (intraday), -0.66R (swing). A stop at half of the open profit, or
the lock, was never possible there. Closing every time: -7.3R over seven years (intraday), +0.9R
(swing). Too few trades to say anything.

### The reviews the bot has made

The order records readable here hold 78 orders and no review. The server's records cannot be read
from here. Nothing can be said about the AI's own answers yet.

## What was decided, as registered

1. Nothing passed: no rule is proposed, and no moment of a position is answered by a record.
2. The question the AI is put carries the record of its own moment: how many trades come to it,
   what each fixed answer did, and how often an answer has to be right. This changes the question
   only. Its effect on the AI's answers is not measured.
3. No answer is refused by a guard on the strength of an average. An average says what acting
   every time does, not what a reviewer that picks its cases does.
4. A position is reviewed only with the review enabled and "AI review mode" on, as before.

## What was built afterwards, at the owner's request

Switches, each by itself, set in the web app after sign-in (not read from the server's
environment, not part of a risk profile). Every default is what the bot did before.

| Where | Switch | Default |
|---|---|---|
| AI panel, "Review moments" | each of the 8 moments of an open position (with the AI only) | all on |
| AI panel, "Review moments" | each of the 4 moments of a waiting order | all on |
| AI panel, "Review limits" | a review may tighten the stop / close the position | both |
| AI panel, "Review limits" | apply an AI answer from confidence (0 = any) | any |
| AI panel, "Review limits" | room a tightened stop keeps from the price | 0.25R |
| Execution control, "When a window closes" | keep or cancel the waiting orders of scalp / intraday | keep |

- An answer that is switched off is not offered to the AI, and is recorded without being applied
  if it is given all the same. With neither answer allowed, positions are not reviewed and no AI
  call is spent on them.
- An AI answer under the minimum confidence is recorded and reported, and nothing is changed. The
  measured record that answers an order out of reach has no confidence and is not held back.
- The lock at +1R and the trail from +1.5R are not reviews: none of these switches touches them.
- "When a window closes": a window stops new orders only, and an order already waiting lives on
  at the broker until its expiry (an intraday stop order: two hours), so it can fill after the
  close. Set to cancel, the waiting orders of that mode go within a minute of the close and are
  listed in the trade log with that reason. Positions are never touched.

**None of these switches was measured.** In particular the replay keeps waiting orders at the
close of a window, so what cancelling them does to the result is not known; measuring it is an
open item in `TODO.md`.

## What was not done

- 2025-2026 was not read.
- The AI's answers were not measured: there are no stored reviews to measure.
- The day's cap of eight reviews is not modelled in the replay: a variant answers at every moment,
  which is the most that answer can do.
- The moments "near the target", "stalled" and "day end" were not run again (addendum R tried
  them as rules); "before the weekend" fires too rarely to say anything.
- Nothing was viewed in a browser, no order was sent to a broker, and the loop was not touched.

## Repeating it

```
H=data/research-history
# the untouched runs
node tools/replay/ta_replay.js $H --modes intraday --sessions london --max-open 4 \
     --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --to 2024-12-31 --out intraday-none.jsonl --quiet
node tools/replay/ta_replay.js $H --modes swing --max-open 4 --cancel-stale swing,position \
     --max-wait swing=720 --symbols EURUSD,GBPUSD,USDJPY --to 2024-12-31 --out swing-none.jsonl --quiet
# one variant: the same line with, for example, --review gave_back=close
python3 -I tools/replay/review_moments.py <the folder with the trade files>
```
