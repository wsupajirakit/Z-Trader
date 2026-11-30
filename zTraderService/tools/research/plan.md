# Pre-registered test plan (written 29 Nov 2026, 15:00 +07, before any of these rules was run)

Everything below is fixed before the first run. Results may not change a rule, a parameter value, an
exit or the pass rule; a rule that fails stays failed. Sources: notes/*.md (evidence ids in brackets).

## Data, costs, splits
- Broker 5-minute bid bars 2018-01 .. 2026-11, 31 instruments; harness tools/research (129 tests pass).
- Costs: lib/costs.js (spread inside prices, x5 in the 16:55-18:05 New York rollover window,
  commission 0.006% for fx and metal, stop slippage 0.5 spread, financing per night). Stress: x2 spread.
- Train 2018-01-01 .. 2022-12-31 · validation 2023-01-01 .. 2024-12-31 · test 2025-01-01 .. 2026-11-27.
  The runner refuses the test period without --unlock-test; it is run once, for the rules that pass.
- R = multiple of the stop distance used. Win = trade closed with r > 0 after costs.

## Pass rule (applied per variant = strategy | params | exit, pooled over its primary instruments)
1. Train: mean R > 0, day-block bootstrap one-sided p < 0.05, and mean R > 0 on at least 60% of the
   primary instruments that have 20+ trades.
2. Validation: mean R > 0, Benjamini-Hochberg FDR q = 0.10 over the validation p-values of ALL
   variants in this plan (a variant that failed step 1 enters with p = 1), and mean R > 0 again with
   the spread doubled.
3. Test: every variant that passed 2 is run once on 2025-2026 and reported as it comes out. Recommended
   for the bot only if its test mean R > 0. No re-selection after the test.
Reported for every variant: trades, trades per week, win rate with Wilson 95% interval, mean R, t,
profit factor, max drawdown in R, hold-out instruments separately.
The owner's targets are reported next to expectancy, never instead of it: "fills often" = trades per
week; "wins > 60%" = Wilson lower bound; a variant with win rate > 60% and mean R <= 0 is a failure.

## Existing bot setups (F0) — already measured, no new tuning
Replay 2018-2026 (f0/*.txt): scalp #2 -0.044R (t -2.2), intraday #2 +0.002R, swing +0.05R (t 1.1),
position 0 fills; the same rules lose on 7 untuned pairs. Per instrument no cell has t >= 2 in both
train and validation (f0_table.py), and the regime splits on train (notes/f0-regime-train.md) change
sign between traded and untuned pairs. Per-instrument re-tuning of these setups is therefore NOT
tested: a parameter search on rules without an edge would only fit noise (costs-and-method M1, M2, M9).

## New rules (strategy modules in tools/research/strategies/)
USD sign: long USD = sell EURUSD, GBPUSD, AUDUSD, NZDUSD; buy USDJPY, USDCHF, USDCAD.
Session windows use local wall-clock time with daylight saving (lib/time). Entry = MKT at the open of
the bar after the decision bar; the decision bar is the first 5-minute bar closing at or after the
entry time. Unless stated, risk (1R) = 0.25 x daily ATR(14) of prior days; exits 'time' (stop 4R,
exit at the stated time) and 'sl1' (stop 1R, exit at the stated time).

### clockx — time-of-day flows (no signal, calendar only)
| param | entry -> exit | instruments and direction | evidence |
|---|---|---|---|
| eu-hours | 08:00 -> 16:00 London | EURUSD -, GBPUSD -, USDCHF + | own-currency depreciation [fx F-a1, F-a6] |
| tokyo-hours | 09:00 -> 15:00 Tokyo | USDJPY +; hold-out EURJPY +, GBPJPY + | [fx F-a1] |
| pre-tokyo | 18:10 NY -> 09:55 Tokyo | long USD, 7 pairs | USD into the Tokyo fix [fx F-a2] |
| post-tokyo | 09:55 Tokyo -> 02:00 NY | short USD, 7 pairs | [fx F-a2] |
| pre-ecb | 02:00 NY -> 14:15 Frankfurt | long USD, 7 pairs | [fx F-a2] |
| post-london | 16:00 London -> 16:55 NY | short USD, 7 pairs | [fx F-a2, F-a6] |
| gotobi | 03:00 -> 09:55 Tokyo, gotobi days | USDJPY + | [fx F-a3, F-a4] |
| gotobi-30 | 09:25 -> 09:55 Tokyo, gotobi days | USDJPY + | [fx F-a4] |
| gold-overnight | 15:00 London -> 10:30 London next day | XAUUSD +, hold-out XAGUSD + | [gold F1, F2] |
| gold-day | 10:30 -> 15:00 London | XAUUSD -, hold-out XAGUSD - | [gold F1, F2] |
| btc-hour | 21:00 -> 23:00 UTC, every day | BTCUSD +, hold-out ETHUSD + | [index F-CRY-2] |
| idx-overnight | 16:00 -> 09:30 New York | US500 +, USTEC +, US30 +, US2000 + | [index F-ON-1, F-ON-3] |
| idx-day | 09:30 -> 16:00 New York | same, long | baseline for the two above |
Gotobi day = Tokyo business day whose date is a multiple of 5, or the last business day before such a
date that falls on a weekend, or the last business day of the month (Japanese holidays not modelled).

### mefade — month-end London fix fade [fx F-c4]
Last London business day of the month: r = close of the 15:55 bar / open of the 15:50 bar - 1. If
|r| > 2 bp, at the close of the 16:00 bar trade against r, exit 16:20 London. risk 0.1 x ATR(14).
AUDUSD, EURGBP, EURJPY, EURUSD, GBPUSD, USDCAD, USDCHF, USDJPY.

### revasia — fade the day after an abnormal day, Asian session [fx F-f2]
FX day d-1 open-to-close return outside mean +- k SD of the 20 days before it: at 18:10 NY of day d
trade against it, exit 03:00 NY. k in {1.5, 2, 2.5}. Exits time, sl1, and 'tp05' (stop 2R, target 0.5R).
Primary EURUSD, USDJPY, USDCAD, AUDUSD, EURJPY; hold-out the other 12 FX pairs, XAUUSD, XAGUSD.

### wkgap — fade the weekend gap [fx F-f1]
Gap = first close at or after 18:10 NY Sunday vs the last close before the weekend. If |gap| > k x
ATR(14), trade against it at that bar; risk = max(|gap|, 0.1 ATR). k in {0.25, 0.5}; exit Monday 16:55
NY or Friday 16:55 NY. Exits 'time' (stop 3R) and 'fill' (stop 1.5R, target 1R = gap filled).
Primary the 7 USD pairs; hold-out XAUUSD and the 10 crosses.

### orb5 — 5-minute opening-range breakout on index CFDs [index F-ORB-1..3; F-IDX-5, F18 against]
First 5-minute bar of the cash session (US 09:30 NY; DE40 09:00 Frankfurt; UK100 08:00 London;
JP225 09:00 Tokyo; AUS200 10:00 Sydney; HK50 09:30 Hong Kong) must exist. Direction = sign(close -
open) of that bar; entry MKT at the next bar; stop at the far end of the first bar (risk = close - low
for longs, high - close for shorts, at least 0.05 ATR); exit at the session close (US 16:00, DE40 17:30,
UK100 16:30, JP225 15:00, AUS200 16:00, HK50 16:00 local). Exits 'eod' (target 10R), 'tp2', 'tp05'
(target 0.5R). gate none | rvol (first-bar tick volume > 1.5 x mean of the previous 14 first bars).
Primary US500, USTEC, US30, US2000; hold-out DE40, UK100, JP225, AUS200, HK50.

### imom — intraday momentum, last half hour [index F-MOM-1, F-MOM-2; regime F01]
US: r1 = price at 10:00 NY / previous session close (16:00 NY) - 1; at 15:30 NY trade sign(r1), exit
16:00 NY. DE40 (prev 17:30 -> 09:30, trade 17:00 -> 17:30 Frankfurt) and UK100 (16:30 -> 08:30, trade
16:00 -> 16:30 London) as hold-out. risk 0.1 x ATR(14). gate none | hivol (day volPct >= 0.67).

### idxrev — daily mean reversion on index CFDs [index F-MR-1, F-MR-2, F-MR-3]
Cash session so far at 5 minutes before the close (US 15:55 NY; DE40 17:25; UK100 16:25; AUS200 15:55;
HK50 15:55; JP225 14:55 local). Long only, entry at that time, risk = ATR(14):
ibs20: IBS < 0.2, exit next session same time · ibs10: IBS < 0.1, same · rsi2: RSI(2) of session
closes < 10 and close > SMA200 of session closes, exit after 5 sessions · down1: close below the
previous session close, exit next session. Exits 'time' (stop 3R) and 'tp05' (stop 2R, target 0.5R).
Primary US500, USTEC, US30, US2000; hold-out DE40, UK100, JP225, AUS200, HK50.

### tom — turn of the month [index F-CAL-1]
Long at 15:55 NY on the second-to-last US business day of the month, exit 15:55 NY on the third
business day of the next month. risk = ATR(14), exit 'time' (stop 3R). US500, US30, USTEC, US2000;
hold-out DE40, UK100.

### asiamr — Asian-session band fade (exploratory: claims in the wild only, the classic ">60% win" setup)
Decision bars closing 19:00 -> 02:00 NY. SMA20 and SD20 of 5-minute closes. close < SMA - k SD ->
buy; close > SMA + k SD -> sell; risk = k SD (about the distance back to the mean). Forced exit 03:00
NY. Exits 'tp1' (stop 1R, target 1R, 2 h), 'tp1s2' (stop 2R, target 1R, 2 h), 'tp05' (stop 1R,
target 0.5R, 2 h). k in {2, 2.5}; gate none | hivol (volPct >= 0.67) [regime F15].
Primary EURUSD, GBPUSD, USDJPY, AUDUSD, NZDUSD, USDCAD, USDCHF; hold-out the 10 crosses.

### rnd — round numbers [fx F-g1, F-g2]
Levels: 0.0100 (FX), 1.00 (JPY pairs), 10.0 (XAUUSD). On 5-minute closes 07:00-17:00 London, with
r = 3 x ATR(12 bars): fade — price within 0.25 r above a level -> buy LIMIT at the level (below ->
sell LIMIT), break — price within 0.25 r above -> sell STOP one spread below the level (mirror). Risk r,
pending 12 bars. Exits 'tp1' (stop 1R, target 1R) and 'tp05' (stop 1R, target 0.5R).
Primary the 7 USD pairs; hold-out XAUUSD.

### dtrend — daily channel breakout (position-mode replacement) [fx F-h1, F-h3; gold F9; F-e1a]
Close of FX day d-1 above (below) the highest (lowest) close of the L days before it: at 18:10 NY of
day d buy (sell); risk = 2 x ATR(14). L in {20, 55, 100}. Exits 'trail' (stop 1R, trail from +1R at
1.5R, step 0.25R, at most 40 days) and 'time20' (stop 1R, exit after 20 days). All 31 instruments
(primary = the 11 FX and metal instruments traded or tested so far; hold-out the rest).

## Regime questions answered by this plan
- Volatility gates are pre-registered only where evidence points to them (orb5 rvol, imom hivol,
  asiamr hivol). The day-feature CSV of each run is kept for reporting, not for new gates.
- Not testable with this data: order flow, the economic calendar beyond fixed rules, FOMC-day FX
  (no historical calendar in the data), stocks-in-play selection, real historical spreads.

Variant count: clockx 26, mefade 2, revasia 9, wkgap 8, orb5 6, imom 4, idxrev 8, tom 1, asiamr 12,
rnd 4, dtrend 6 = 86 variants.

## Addendum A — registered 29 Nov 2026 15:07 +07, after the train/validation results of the plan above
Cost-model mismatch found in my own rule text: exits at 16:55 New York fall inside the rollover
window of the cost model (16:55-18:05, both ends included), so they pay 5 x spread. Affected:
clockx post-london and the four wkgap holds. Re-registered with the exit at 16:50 New York, nothing
else changed (strategy module posthoc.js). Same pass rule; the Benjamini-Hochberg family is the 86
variants plus these 10. This is a correction found while reading results, so it is labelled
post hoc in every report, and it can be recommended only after the one test-period run.

## Addendum B — registered 29 Nov 2026 15:18 +07, before any of these rules was run
Evidence-based rules from the notes that the plan above left out. Same pass rule; the
Benjamini-Hochberg family is now 109 variants (86 + 10 of addendum A + 13 here).
- fomc [regime F09, Mueller-Tahbaz-Salehi-Vedolin J. Finance 2017]: scheduled FOMC statement days
  (second day of each scheduled meeting, federalreserve.gov calendars, 2018-2026; the 2020 unscheduled
  meetings and the cancelled March 2020 meeting excluded). Short USD from 16:00 NY the day before to
  16:00 NY on the statement day. Primary AUDUSD, NZDUSD (high-yield); hold-out the other 5 USD pairs.
  Exits time (stop 4R), sl1; risk 0.25 ATR.
- gotobi-post [fx F-a3 strategy 2]: gotobi days, if USDJPY rose from 03:00 to 09:00 Tokyo, sell
  09:55 -> 12:00 Tokyo. Exits time, sl1; risk 0.25 ATR.
- me-hedge [fx F-c3, Melvin & Prins]: last London business day of the month. Equity signal = month-
  to-date return (close before 16:00 London on the first business day -> close before 16:00 London on
  the second-last business day) of US500 minus the foreign index in local currency (EURUSD: DE40,
  GBPUSD: UK100, USDJPY: JP225, AUDUSD: AUS200). If it exceeds +2% sell USD, below -2% buy USD,
  15:00 -> 16:00 London. Exits time, sl1; risk 0.1 ATR. (Local-currency returns: a simplification.)
- tokyo10 [fx F-a4, Ito & Yamada]: USDJPY long 09:50 -> 09:55 Tokyo, short 09:55 -> 10:00 Tokyo,
  each on all business days and on gotobi days only (4 params). Exit time only; risk 0.1 ATR.
- revup [fx F-f2 table 4]: revasia k = 2 after UP abnormal days only. Exits time, sl1, tp05.

## Addendum C — registered 29 Nov 2026 16:43 +07, before the test period was opened for anything
No variant passed the plan, so by step 3 the test period is not run. The owner asked for one
labelled exception: the variant closest to passing gets the one test-period run. It is chosen on
train + validation only and fixed here: addb | fomc | time (short USD from 16:00 NY the business day
before each scheduled FOMC statement to 16:00 NY on the statement day, stop 4R as a catastrophe
stop, risk 0.25 ATR), primary AUDUSD + NZDUSD, hold-out the other 5 USD pairs. Why this one: train
+0.18R (n 78, p 0.068, both primaries positive), validation +0.37R (n 32), x2 spread +0.36R,
hold-out positive in both periods, and an outside source for the effect (JF 2017). It still FAILED
the plan (train p >= 0.05), and nothing below changes that verdict.
- Run: run.js --strategies addb --symbols the 7 USD pairs --unlock-test, account costs, and again
  with --spread-mult 2. Only the addb|fomc|time rows are read; the other addb rows of the same run
  are not opened and count for nothing.
- Test window: 2025-01-01 .. end of data (2026-11-27); 15 statement days, about 30 primary trades,
  so the result is weak evidence either way.
- It becomes a candidate for a DEMO forward test (a separate switchable mode, small size, never
  live money without the owner) only if ALL hold: (1) test mean R > 0 on the primaries at account
  costs; (2) test mean R > 0 with the spread doubled; (3) day-block bootstrap one-sided p < 0.05 on
  the primaries' daily series over 2018-01 .. 2026-11 (all three periods together). Otherwise it
  stays failed and is not added. Reported either way: n, win rate with Wilson interval, mean R, t,
  hold-out pairs, and per-year mean R.
- Time correction (same day): the clock times first written in the headers above (15:20, 16:05,
  16:40) were not read from the system clock. The times shown now come from the session log, and
  every plan and addendum was written before the runs it covers: plan 15:00, first plan run 15:05;
  addendum A 15:07, its run 15:08; addendum B 15:18:13, its run 15:18:27 (all +07).

## Addendum D — registered 30 Nov 2026 21:49 +07, before any of these rules was written or run
Reason: the owner asked for the formulas to be fixed with research after a DEMO losing streak.
The two monthly families with the strongest published record that this plan has not tested.
Monthly holds make the spread small in R; nightly financing is charged by the cost model.
- tsmom [Moskowitz, Ooi & Pedersen, JFE 2012; Hurst, Ooi & Pedersen 2017]: on the last business
  day of each month at 16:30 New York, for each instrument, r = price now / price at 16:30 New York
  on the last business day L months earlier - 1 (prices = close of the last 5-minute bar closed by
  that time). Long if r > 0, short if r < 0. Exit at 16:30 New York on the last business day of the
  next month. 1R = daily ATR(14) x sqrt(21); one exit: time, with a 3R catastrophe stop.
  L in {1, 3, 12} months. Primary: all 31 instruments (the papers use every asset class).
- xsmom [Menkhoff, Sarno, Schmeling & Schrimpf, JFE 2012, "Currency momentum strategies"]: the
  7 USD majors read as foreign currency against USD. Same dates, times, L, exit and risk as tsmom.
  Rank the 7 by r; buy the top 2 currencies and sell the bottom 2 against USD; the middle 3 are
  not traded. Primary: the 7 USD pairs.
- 6 variants. Same pass rule; the Benjamini-Hochberg family is now 115 (109 + 6).
- Test period: the runner has never run these rules on 2025-2026, but I know the general market
  path of 2025 (e.g. the gold rally), so the test is not blind in that sense. The parameters come
  from the papers and are not tuned. The test is run once, only for variants that pass.
- Not backtestable, decided on reasoning and stated as such: trades that the AI originates
  ("lead") have no replay evidence, and an LLM cannot be replayed on history it may have seen.
- Implementation correction (30 Nov 21:53 +07, after the first run): the runner holds one position
  per instrument, and the exit at 16:30 fell on the bar of the next entry, so every other month was
  skipped (EURUSD 29 trades in 59 months). The exit is now 16:20 New York, 10 minutes before the
  next decision, so every month trades and pays a full round trip. Same rule otherwise; the first
  run is reported too.
