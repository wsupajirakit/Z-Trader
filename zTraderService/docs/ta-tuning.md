# TA rule values: what the broker's own history says (November 2026)

> Extended on 29 November 2026 to nine years (2018-2026), 31 instruments and 109 pre-registered
> rules from the literature: see [strategy-research.md](strategy-research.md). None of them passed.

The question was whether the entry rules are too strict to trade. This page records the answer, the
measurement behind every rule value that changed on 27 November 2026, and how to re-run it.

## Verdict

- **The rules were not what kept orders from filling.** At full uptime the old rules place about 14
  filled trades a week (scalp 8.3, intraday 6.1, swing 0.2). In the ten London sessions from 13 to 26 November the bot
  was online for two; that is why almost nothing traded.
- **Only swing and position were too strict, and by construction.** They cut the target in front of
  the leg's own high/low and then demand R:R ≥ 2 (2.5). With the entry at the 38–50% retracement and
  the stop beyond 78.6%, the leg's extreme is about 1.2R away, so the rule rejected half of all
  swing rounds and 95% of position rounds: 31 swing trades and 0 position trades in three years.
- **More trades do not mean more profit here.** Over 13 months and 11 instruments the Asian-range
  break has no reliable edge after costs. The 5-minute version loses; the 15-minute version is about
  break-even, positive on gold and EURUSD. Every loosening that was measured added trades at zero or
  negative expectancy.
- **The +0.3…+0.45R of the 60-day study ([breakout-entry.md](breakout-entry.md)) did not hold up.**
  That study used free 5-minute data whose bars are about a third narrower than the broker's, and it
  sat inside the best four months of the 13.

## What changed

| Rule (`TA_TUNING` in `src/gold/analysis/gold-ta.service.ts`) | Before | Now | Why |
|---|---|---|---|
| `scalpSweep` — trade the liquidity sweep (scalp #1) | on | **off** | 112 trades lost 0.69R each (t = −4.7), on every pair and in both parts of the sample; on seven other pairs about 200 sweep trades lost about 0.7R each. Its stop is ~1×ATR(5m), so costs alone are ~0.3R a trade. |
| `scalpBreakSlAtr` — stop of the 5m range break (scalp #2) | 1.4×ATR(5m) | **4×ATR(5m)** | The same entries: −0.08R → +0.05R per trade on the traded pairs, −0.23R → −0.13R on seven other pairs. Spread and commission were ~0.15R of every trade with the tight stop. |
| `intradayTrendFilter` — 1h EMA20/EMA50 must agree with the 15m break (intraday #2) | required | **not required; half size when it disagrees** | 321 trades at +0.11R became 409 at +0.10R; on seven other pairs the added trades made +0.11R each. The filter removed a quarter of the trades and no losses. The EMA200(1h) filter stays: without it the added trades lost 0.13R each on the other pairs. |
| `swingCapAtLeg` — cut the swing target in front of the leg extreme | on | **off** | Removes the contradiction above: 22 → 189 swing trades in three years on the FX pairs. Their measured result is +0.03R per trade (t = 0.3): the mode trades again, but it has no measured edge. |

Also changed with these:

- USDJPY scalp trades the London open only; the Tokyo window existed for the sweep setup.
- The AI stop-width guard follows the playbook: at most 6×ATR(5m) for scalp, 4.5×ATR(15m) for
  intraday, 3×ATR for swing and position (was 3× everywhere, which dropped an AI intraday proposal
  that used the playbook's own 1.5×ATR(1h) stop).
- The swing fallback stop (1×ATR(1d) when the structural stop is too tight) is kept off round
  numbers like every other stop.
- Playbook texts sent to the AI: the sweep is described as context and not as a setup, the scalp
  stop is 4×ATR, and the "+0.45R in the 60-day replay" claims are replaced by the 13-month figures.

## Results

Replay of the real TA engine, costs included. R = multiples of the initial risk; t = mean ÷ standard
error. Scalp and intraday: 5-minute broker bars, 20 Oct 2025 – 27 Nov 2026 (first 30 days are
warm-up). Swing and position: 1-hour broker bars, Dec 2023 – Nov 2026.

### Traded instruments (EURUSD, GBPUSD, USDJPY; XAUUSD for intraday)

| Setup | Rules | Filled trades | Per week | Total | Per trade | t |
|---|---|---|---|---|---|---|
| scalp #1 sweep | before | 112 | 2.1 | −77.1R | −0.69R | −4.7 |
| scalp #2 break | before (stop 1.4×ATR) | 328 | 6.2 | −29.4R | −0.09R | −1.4 |
| scalp #2 break | now (stop 4×ATR, no sweep) | 319 | 6.1 | +16.0R | +0.05R | 0.8 |
| intraday #2 break | before | 321 | 6.1 | +36.0R | +0.11R | 1.6 |
| intraday #2 break | now | 409 | 7.8 | +41.8R | +0.10R | 1.7 |
| swing (FX) | before | 22 | 0.15 | −1.1R | −0.05R | −0.2 |
| swing (FX) | now | 189 | 1.3 | +5.1R | +0.03R | 0.3 |
| position | before and now | 0 | 0 | — | — | — |

Per instrument, intraday #2 with the new rules: XAUUSD +0.38R (70 trades), EURUSD +0.20R (119),
GBPUSD +0.02R (129), USDJPY −0.11R (91). Scalp #2 with the new rules: EURUSD +0.16R, GBPUSD −0.01R,
USDJPY +0.01R.

First nine months against the last four (split at 1 Aug 2026): scalp #2 now −0.04R / +0.21R,
intraday #2 now +0.05R / +0.21R. The good months are the recent ones, which is also when the 60-day
study was run.

### Seven pairs the rules were never tuned on

AUDUSD, NZDUSD, USDCAD, USDCHF, EURGBP with the EURUSD rules; EURJPY, GBPJPY with the USDJPY rules.
A real edge should show here too.

| Setup | Rules | Filled trades | Per trade | t |
|---|---|---|---|---|
| scalp #1 + #2 | before | 1,016 | −0.33R | −8.8 |
| scalp #2 | stop 1.4×ATR | 814 | −0.23R | −5.8 |
| scalp #2 | stop 4×ATR (now) | 762 | −0.13R | −3.4 |
| intraday #2 | 1h EMA filter on (before) | 645 | −0.10R | −2.2 |
| intraday #2 | filter off (now) | 795 | −0.06R | −1.4 |
| intraday #2 | EMA200 filter off as well | 1,187 | −0.08R | −2.4 |

Each change moves the result the same way as on the traded pairs, which is why it was made. None of
them makes the setup profitable here. On all 11 instruments together the new rules give intraday #2
1,204 trades at 0.00R and scalp #2 1,081 trades at −0.08R.

### Measured and not adopted

| Change | Result |
|---|---|
| scalp #2: breaking close up to 1.5 / 3×ATR past the edge (now 0.75) | +20–30% trades, same result per trade |
| scalp #2: no 15m trend filter | +23% trades, same or worse per trade |
| scalp #2: stop 2 / 3 / 5 / 6×ATR | −0.08R / +0.03R / +0.08R / +0.02R — a plateau from 3 to 5; 4 is its middle |
| scalp #2: minimum R:R 2 / 3 | −0.09R / −0.13R |
| scalp window to 07:00 ET · NY 08:00–11:00 ET only | +41% trades, no gain · −0.04R |
| gold scalp #2 at 1.4 / 3 / 4×ATR | −0.01R / +0.07R / −0.03R (83 trades): stays off |
| intraday: EMA200 filter off · both filters off | +0.11R (357 trades) · +0.07R (619), zero in the first nine months |
| intraday window to 08:00 / 11:00 ET | +41 trades −4.5R · +148 trades −1.3R |
| intraday: Asian range at most 3 / 4 / 6×ATR(1h), at least 1.5×ATR | +0.03R / +0.10R / +0.12R / +0.12R: no gain |
| intraday stop 0.75–1.0 / 1.5–2.0×ATR(1h) (now 1.0–1.5) | +0.04R / +0.08R |
| intraday target 1 / 2 / 3× the range (now 1.5) | +0.10R / +0.09R / +0.11R |
| gold intraday window to 11:00 ET | 61 → 108 trades, total unchanged |
| swing: no EMA200(1d) regime filter · R:R 1.5 / 3 · stop limit 1.2 / 2.5×ATR(1d) · no reversal bar | −0.00…+0.08R, none different from zero |
| swing: keep the cap, R:R 1.2 | 123 trades, +0.06R |
| position: target through the leg | 9 trades in three years, −0.18R |

## How sure is this

- The standard error of a mean result is about 1.2R ÷ √n: ±0.14R (95%) at 300 trades. Telling
  +0.1R from zero takes 600–1,200 trades. Nothing on this page except the sweep result and the
  cross-pair scalp result is significant on its own.
- About 60 variants were measured. The four changes were chosen because a rule contradicted itself
  (swing), a cost argument predicted the direction (scalp stop, sweep), or the filter had no support
  (1h EMA), and each was then checked on pairs that played no part in choosing it. The best cell of
  each table was not taken.
- The replay reproduces the bot's real orders: the EURUSD scalp of 26 Nov (same entry, stop and
  target, stopped out) and the EURUSD intraday of 11 Nov (target hit).

Costs in the replay: the DEMO feed's spread plus the commission in the trade ledger (13.17 USD per
round trip on 2 lots of EURUSD = 0.006% of the price, about 0.66 pip). A 5-pip scalp stop therefore
pays 0.15R per trade before the market moves; a 15-pip stop pays 0.05R.

Not in the replay: the companion veto and its ±1 confidence (the companion series are not
replayed), the AI, the news blackouts' real calendar (the fixed windows are applied), slippage on
STOP orders, and more than one open position per mode and instrument.

## What published research says

Collected on 27 November 2026; only sources that were opened are listed.

- No credible study of the Asian-range / London-open breakout in spot FX or gold was found. Web
  figures (40–65% wins) come from blogs and sellers of trading robots.
- Opening-range breakouts in futures pay only on high-volatility days, which are not known at entry
  ([Lundström](https://www.diva-portal.org/smash/get/diva2:732318/FULLTEXT02.pdf)); a 5-minute ORB in
  US equities has a 41% hit rate and depends on relative volume
  ([Zarattini et al.](https://alexandria.unisg.ch/server/api/core/bitstreams/3c2989c4-688d-4d78-8a71-f02690990d51/content)).
- Intraday technical rules on four USD pairs gave no out-of-sample excess return after costs
  ([Neely & Weller](https://warwick.ac.uk/fac/soc/wbs/subjects/finance/research/wpaperseries/wp99-14.pdf)).
- Tight stops underperform because of trading costs unless returns are strongly serially correlated;
  a stop adds value only with momentum
  ([Kaminski & Lo](https://www.smallake.kr/wp-content/uploads/2017/02/When_Do_Stop-Loss_Rules_Stop_Losses.pdf)).
- Take-profit orders cluster at round numbers and stop-loss orders just beyond them; trends tend to
  reverse at round numbers and accelerate after crossing them
  ([Osler, NY Fed SR 125](https://www.newyorkfed.org/medialibrary/media/research/staff_reports/sr125.pdf),
  [Osler 2000](https://www.newyorkfed.org/medialibrary/media/research/epr/00v06n2/0007osle.pdf)).
- Activity and volatility peak in the opening hours of Tokyo, London and New York
  ([Ito & Hashimoto](https://www.nber.org/system/files/working_papers/w12413/w12413.pdf)); gold's
  volatility rises from 12:00 to 14:00 GMT
  ([PLOS ONE 2017](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0174232)).
- Currencies tend to weaken in their own trading session and recover in the other one; after costs
  this paid on EURUSD only, in pre-2008 data
  ([Breedon & Ranaldo](https://www.snb.ch/public/asset/en/www-snb-ch/publications/research/working-papers/2011/working_paper_2011_04/publications0_en/working_paper_2011_04.n.pdf)).
- A backtest chosen from many trials overstates its Sharpe ratio; hold-out samples are inadequate
  for small samples
  ([Bailey & López de Prado](https://www.davidhbailey.com/dhbpapers/deflated-sharpe.pdf),
  [Bailey et al.](https://www.davidhbailey.com/dhbpapers/backtest-prob.pdf)).

No evidence was found for moving-average filters on intraday breakouts, for a fixed minimum R:R as
a quality test, for narrow-range (NR4/NR7) filters, or for retest entries.

## Re-running it

```
# 1. broker history through the running service (signed in to cTrader, API_KEY in .env)
python3 -I tools/replay/fetch_history.py data/replay-history 12
python3 -I tools/replay/fetch_history.py data/replay-history 12 AUDUSD,EURJPY M5,M15,M30,H1

# 2. the engine as built
npm run build:api
node tools/replay/ta_replay.js data/replay-history --modes scalp,intraday
node tools/replay/ta_replay.js data/replay-history --modes swing,position --base 1h

# 3. one rule changed, before touching the code
node tools/replay/ta_replay.js data/replay-history --modes scalp --tune scalpBreakSlAtr=1.4,scalpSweep=true
node tools/replay/ta_replay.js data/replay-history --modes intraday --intraday-window 150-660
node tools/replay/ta_replay.js data/replay-history --modes intraday \
     --clone AUDUSD=EURUSD,EURJPY=USDJPY --symbols AUDUSD,EURJPY
```

`GET /api/v1/klines` takes `to=<epoch ms>` so the downloader can page back; the broker answers at
most ~14,000 bars per request. `data/` is not in git: the history is 84 MB for 11 symbols.

**Always pass `to` when asking that endpoint for history.** Without it the request also subscribes
the symbol to the legacy strategy engine (`STRATEGY_MODE`, SONIC by default), which then places
market orders on the account. That happened during this work on 27 November 2026: four DEMO
positions were opened by requests made before the parameter existed. The downloader sets `to` on
every request.

A change to a rule value belongs here only with its replay line on the traded instruments **and**
on pairs that were not used to choose it.

## Not built: ideas the evidence points to

- An entry gated on volatility known before the open (the one condition under which opening-range
  breakouts pay in the literature).
- The time-of-day drift on EURUSD (weak in the European session, strong in the US session).
- Intraday #2 on gold alone, which carries the only result above t = 2 (+0.38R, 70 trades). One
  instrument out of eleven at that level is also what chance would give.
- More instruments are not a way to more profit with these rules: the seven other pairs lose.
