# Analysis of 18 Dec 2026: the trades of 12 to 17 Dec, skill or luck?

Not a backtest: the DEMO account's own closed trades, read from the server's trade ledger (an
export the owner made on 18 Dec: 78 closed trades, 17 Aug to 17 Dec 2026). Written down so the
reasoning can be read and checked.

## The short answer

- **It cannot be told apart from luck, and there is a plain reason: the ten trades are one bet.**
  The filter the owner picked (EURJPY, EURUSD, GBPUSD, USDJPY, opened from 12 Dec) holds 10
  trades: 8 won, 2 lost, **+$110.73**. Every one of the ten was long the dollar (EURUSD and GBPUSD
  sold, USDJPY bought), on three opening days, while the dollar rose: EURUSD went from 1.0766 to
  1.0677 over those days. One move, taken ten times.
- **Counted the way the research counts (by day), the chance of a result this good with no edge
  is about 11%.** Three days: +$73.11, -$0.64, +$38.26. Counted trade by trade the same money
  looks like 1 in 100, which is the mistake the day count guards against.
- **Leaving gold out is what makes it look this good.** In the same days gold made four trades,
  all sells, one winner: -$39.83. With gold the days made +$70.90 over 14 trades.
- **What is real in it:** no trade on the pairs ran to its full first stop. Six were closed at a
  stop that had been moved into profit, two at their target, one by a review at about zero, one
  scalp at a 3.8-pip stop. That is the management working as built (lock at +1R, trail from
  +1.5R) in a market that kept going the trades' way.
- **Against it:** the nine-year replay of the same rules makes about zero a trade, and stretches
  this good come up in it all the time (below). Five more days like these would be needed before
  the day count could say anything, and they would have to come from more than one move.

## The trades of the filter

Times are Bangkok. "Closed SL" with a profit means the stop had been moved into profit first.

| Opened | Symbol | Side | Lots | Mode | Closed | Pips | Net | Held |
|---|---|---|---|---|---|---|---|---|
| 14 Dec 14:45 | GBPUSD | SELL | 0.10 | intraday | SL | +16.0 | +$15.22 | 6.1 h |
| 14 Dec 14:45 | USDJPY | BUY | 0.03 | intraday | SL | +1.5 | +$0.27 | 14.6 h |
| 14 Dec 15:17 | EURUSD | SELL | 0.08 | intraday | TP | +43.6 | +$34.50 | 21.9 h |
| 14 Dec 15:35 | EURUSD | SELL | 0.03 | scalp | TP | +31.8 | +$9.34 | 7.3 h |
| 14 Dec 21:49 | EURUSD | SELL | 0.08 | intraday | SL | +6.0 | +$4.42 | 17.6 h |
| 14 Dec 22:15 | GBPUSD | SELL | 0.05 | intraday | SL | +19.8 | +$9.36 | 17.2 h |
| 15 Dec 16:20 | GBPUSD | SELL | 0.06 | intraday | review | -0.3 | -$0.64 | 6.0 h |
| 16 Dec 14:56 | USDJPY | BUY | 0.08 | scalp | SL | -3.8 | -$2.36 | 1.0 h |
| 16 Dec 15:15 | EURUSD | SELL | 0.13 | intraday | SL | +23.2 | +$29.32 | 4.5 h |
| 16 Dec 22:32 | EURUSD | SELL | 0.08 | intraday | SL | +14.3 | +$11.30 | 9.7 h |

No EURJPY trade falls in these days (the one in the ledger is from 27 Nov).

Gold in the same days, left out by the filter:

| Opened | Side | Closed | Net |
|---|---|---|---|
| 14 Dec 22:48 | SELL | review | -$25.07 |
| 16 Dec 15:46 | SELL | SL (moved into profit) | +$28.55 |
| 16 Dec 23:01 | SELL | review | -$25.48 |
| 17 Dec 21:24 | SELL | review | -$17.83 |

## The figures

| | Trades | Won | Net | Profit factor | Days | By day: t | Chance with no edge |
|---|---|---|---|---|---|---|---|
| The filter (four pairs, from 12 Dec) | 10 | 8 | +$110.73 | 37.9 | 3 | 1.73 | 11% |
| The same days with gold | 14 | 9 | +$70.90 | 1.99 | 4 | 1.11 | 17% |
| Every trade linked to a bot order (from 8 Dec) | 17 | 12 | +$86.39 | 2.21 | 7 | 1.37 | 11% |
| The whole ledger (from 17 Aug) | 78 | 33 | -$3,166.36 | 0.31 | 27 | -1.82 | no profit to explain |

- "Chance with no edge": a one-sided t-test of the net result of each opening day against zero.
  5% or less would be the usual line for "unlikely to be luck alone"; none of the rows is near it.
- A profit factor of 37.9 on ten trades is the two small losses (-$0.64 and -$2.36), not a
  property of the rule: one loss the size of the average win ($14.22) would bring it to 6.6, and
  one the size of the best win ($34.50) to 3.0.
- The 61 trades before 8 Dec are not linked to a bot order and were made at up to 2 lots; they
  carry -$3,252.75 of the whole.

## Why "ten trades" is fewer than ten

- **One side.** All ten are long the dollar. So are all four gold trades (a sale of gold is a
  purchase of dollars). Of the 17 trades the bot opened since 8 Dec, 16 are long the dollar.
- **One move.** EURUSD: first entry 1.07662 on 14 Dec, last close 1.06774 on 17 Dec. GBPUSD:
  1.29023 to 1.28270. A falling EURUSD and GBPUSD pay every one of these trades at once.
- **Three days.** Six of the ten were opened on 14 Dec within eight hours.
- A rule that sells breaks of the range wins while the market trends down and gives it back when
  the market turns or ranges. Nothing in these ten trades shows what it does then.

## What the replay says about a stretch like this

The same rules on nine years of the broker's bars make about zero a trade (-0.008R intraday,
+0.012R swing; win rate 50%). Among every stretch of 13 trades in a row there:

| | Intraday | Swing |
|---|---|---|
| nine or more winners | 15% | 28% |
| a total above zero | 48% | 48% |
| a total of +4R or more | 19% | 31% |

A winning stretch of this size is ordinary for a rule with no edge. To tell an edge of +0.3R a
trade from luck takes about 40 to 55 trades; +0.1R takes 330 to 480.

## The trade reviews

Four of the 17 bot trades were closed by a trade review: three gold sells at a loss (-$25.07,
-$25.48, -$17.83) and one GBPUSD at -$0.64. Each gold close came before the stop was reached.
Whether those closes saved money or cost it cannot be said from the ledger: it does not hold
where the price went afterwards. The research found that closing near the first stop pays only
when it is right about nine times in ten (addendum U). Four reviews are the first of the hundred
that measurement needs.

## What follows

- Nothing is to be changed on the strength of these days.
- The trade log now says this itself for any filter ("More than luck?", by day, and when the
  trades are one bet on the dollar).
- The stretch would start to mean something with more days, on both sides of the dollar, with
  gold counted in.

## What was not checked

- Where prices went after each close (the bar history on this machine ends on 27 Nov).
- The order records (why each trade was opened, the AI's answers, the first stops): only the
  ledger was exported, so results are in dollars and pips, not in R.
