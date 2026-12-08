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

## Addendum E — registered 1 Dec 2026 18:38 +07, before any of these numbers was computed
Reason: the owner asked which part of the bot's code should be adjusted so that it wins. The entry
rules were measured (F0) and 115 new rules failed. What has never been measured is what the code
does AFTER the entry (break-even, trailing, no time exit) and the confidence gate that the Balanced
profile switched on (minimum confidence 7). Both are tested on the bot's own replayed entries.
Not new entry rules; the entries, levels and costs are those of f0/*.jsonl.gz, unchanged.

Data: every filled order of the F0 replay. "Traded" = scalp #2 (EURUSD, GBPUSD, USDJPY), intraday #2
(the same + XAUUSD), swing (the three FX pairs). "Untuned" = the seven cloned pairs (f0/clones).
Each fill is re-simulated from its fill bar on the same 5-minute bid bars with the mechanics of
tools/replay/ta_replay.js (stop before target in a bar, fill-bar stop = loss, management from the
bar after it happens, same spread and commission). Check before reading any variant: variant M0
must reproduce the stored F0 outcome and R of every trade; mismatches are reported.
Splits by fill time: train 2018-2022, validation 2023-2024. Trades filled in 2025-2026 are not
read unless a variant passes, and that period is no longer a clean hold-out (F0 and addendum C).
t = day-clustered: sum of daily sums / sqrt(sum of squared daily sums), days = UTC fill dates.

### E1 — management after the entry (paired against the current rule on identical entries)
- M0 current: at +1R the stop goes to entry +0.1R; from +1.5R it trails 0.75R behind (0.25R steps).
- M1 fixed: no break-even, no trailing; stop or target only.
- M2 be-only: the +1R break-even step, no trailing.
- M3 trail-only: no break-even step; from +1.5R trail 0.75R behind.
- M4 no-tp: M0 without the target (the trailing stop ends the trade).
- M5 tp1: target at +1R, original stop, nothing else.
- M6 day-flat (scalp, intraday): M0, and flat at 16:50 New York on the day of the fill.
- M7 london-flat (scalp, intraday): M0, and flat at 11:00 New York on the day of the fill.
- M8 friday-flat: M0, and flat at 16:50 New York on Friday of the fill's week.
Time exits close at the bid close of the bar ending at that time (sells pay the spread).
22 comparisons: scalp and intraday M1-M8, swing M1-M5 and M8.
A change of management is supported only if ALL hold on the traded pairs: (1) train: mean of
d = R(variant) - R(M0) > 0 with t >= 2; (2) validation: mean d > 0 and its one-sided p passes
Benjamini-Hochberg q = 0.10 over the validation p-values of all 142 registered variants (115 + the
27 of this addendum; a variant failing step 1 enters with p = 1); (3) mean d > 0 on the untuned
pairs in both periods. "Supported" means "loses less or wins more than M0". It is called an edge
only if the variant's own mean R is > 0 with t >= 2 in train and > 0 with the same BH rule in
validation. Reported for every variant: trades, win rate, mean R, mean d, t, both groups.

### E2 — the confidence gate (what trades now that minimum confidence is 7)
TA confidence: scalp #2 = 6; intraday #2 = 6, +1 when the 1h EMAs agree, +1 when RVOL >= 1.2. The
live code then adds the companion step, which the replay never had: score = sum of weight x
sign(trend) over the companions present, rounded to 0.5; aligned = score x direction; >= +1 gives
confidence +1, <= -1 gives -1 and half size, <= -2 cancels the trade. With minimum confidence 7 a
scalp #2 trades only when aligned >= +1.
- E2a (no new data): intraday #2 by TA confidence 6 / 7 / 8. Informative if mean R(conf >= 7) -
  mean R(conf 6) > 0 with t >= 2 in train and > 0 with one-sided p < 0.05 in validation, and the
  same sign on the untuned pairs.
- E2b companion proxy, computed at each F0 signal from broker bars with the live weights and the
  live rounding: DXY = the ICE formula on EURUSD, USDJPY, GBPUSD, USDCAD, USDCHF (no USDSEK, 4.2%);
  peers from their own bars; SPY = US500 in New York cash hours only; NIKKEI = JP225 in Tokyo cash
  hours only; WTI = XTIUSD. US10Y and VIX do not exist in the data and are left out, as the live
  code does when a series is missing. Trend = (close > EMA20) + (EMA20 > EMA50) on the last closed
  15m (scalp) or 1h (intraday) bar. Buckets: boost (aligned >= +1), neutral, against (<= -1).
  Four tests, scalp and intraday each: (i) the gate is informative: mean R(boost) - mean R(rest)
  > 0, t >= 2 in train and one-sided p < 0.05 in validation; (ii) the rule that trades now is
  green: mean R of the trades that pass confidence >= 7 after the step (and are not cancelled) > 0
  with t >= 2 in train and > 0 in validation under the BH rule above.
  Untuned check for E2b: AUDUSD, NZDUSD, USDCAD, USDCHF with DXY alignment only (the crosses have
  no meaningful companion table). This is a proxy: a pass or a fail says how dollar / peer / equity
  trend alignment did, not exactly how the live gate with US10Y and VIX would have done.
- 5 comparisons (E2a, E2b x 4). Addendum total 27.

### E3 — code defects (no statistics)
Re-check of the defect list in notes/pipeline-map.md section 11 against the current code, plus any
new ones found while reading (e.g. rounding of the companion score). Reported as defects with the
expected direction of their effect, not as tested improvements.
- Result (1 Dec 2026 18:47 +07): M0 reproduced the stored outcome and R of all 17,931 fills (6,021
  traded, 11,910 untuned). None of the 27 comparisons passed its training-years condition, so the
  validation step decides nothing and the 2025-2026 fills were not read. Largest training t: swing
  no-tp d +0.055R, t 1.9 (validation -0.016R). Numbers: docs/strategy-research.md; scripts
  tools/replay/mgmt_ablation.js, mgmt_table.py, gate_check.py.
- Time correction (same day): the header first said 18:40 and the result line 19:25; neither was
  read from the clock. From the session log: addendum written 18:38:27, E1 run 18:39:38, E2 run
  18:41:05, result written 18:47 (all +07). The addendum was written before both runs.

## Addendum F — registered 1 Dec 2026 20:03 +07 (system clock), before any of these numbers was computed
Reason: the owner asked again for whatever raises the chance to win and the profit. Addendum E found
that the entries make about 0R before costs and that costs are 0.04-0.05R a trade. This addendum
looks only at levers with a mechanical reason, on the same saved F0 entries (train 2018-2022,
validation 2023-2024, fills from 2025 not read).
- F1 cost filter. cost_R = (spread + commission) / stop distance is known before the order goes
  out. If the entries have the same result before costs whatever the stop distance, the trades
  with a wide stop pay less and net more. Split each mode at the training-years median of cost_R
  on the traded pairs; the same threshold is used for validation and for the untuned pairs.
  Tests per mode (scalp, intraday, swing): (a) net mean R(low cost) - net mean R(high cost) > 0,
  day-clustered t >= 2 in train and one-sided p < 0.05 in validation, same sign on the untuned
  pairs; (b) the low-cost half is green: net mean R > 0, t >= 2 in train, > 0 in validation under
  Benjamini-Hochberg q = 0.10 over all 148 registered comparisons (142 + these 6). Reported too:
  mean R before costs in each half (is the entry result really independent of the stop size?).
- F2 swap on swing trades (arithmetic, no test). The replay charges no financing. The ledger shows
  what the account really pays or earns per night (USDJPY long +0.84 pip per lot, GBPUSD about
  -0.4 pip either side, XAUUSD long -$0.59 per ounce). For every F0 swing trade: the number of
  17:00 New York rollovers it was held through (Wednesday counts three), by instrument and side;
  then the swap per trade in R at today's rates. Reported with the plain R of each side. A side
  whose swap is negative is a known cost, not a statistical finding.
- F3 exit shape and win rate (prediction, no pass rule). Prediction written before the run: a
  nearer target raises the share of winning trades and leaves the mean R where it is or lower,
  because the entries have no edge. Variants on the E1 simulator: target 0.5R and 0.75R with the
  original stop and no break-even; target 0.5R with a stop twice as far (R = original stop).
  Reported: win rate and mean R, train and validation, traded and untuned.
- Result (1 Dec 2026 20:05 +07, system clock; registered 20:03:04, first run 20:03:31):
  F1 failed: no mode has a low-cost half that beats the high-cost half with t >= 2 in training
  (scalp +0.063R t 1.1, intraday +0.011R t 0.2, swing -0.012R), and no low-cost half is green.
  F2: swing trades are held through 7-10 swap nights (Wednesday tripled); at the ledger's rates
  that is +0.073R per USDJPY long and about -0.025R per GBPUSD trade; the other sides' rates are
  not in the ledger. F3: the win rate rose in every cell (to 64-85%); for scalp and intraday the
  mean R fell or stayed within noise and stayed negative in training. The prediction failed for
  swing with the wider stop: target 0.5R with the stop twice as far, traded pairs: +0.104R (t 2.0) in training and +0.084R in validation, 85% wins, every year
  2018-2024 positive; the seven untuned pairs: -0.030R in both periods. A grid run AFTER that
  (targets 0.33-1R x stops 1-3R, exploratory) shows the same on the traded pairs for every stop of
  2R or more and nothing on the untuned pairs or on intraday.

## Addendum G — registered 1 Dec 2026 20:05 +07 (system clock), before the 2025-2026 fills were read
One variant gets one run on the swing fills of 2025-01 .. 2026-11, which no addendum has read:
swing entries of the current rules, exit = target at 0.5R and stop at 2R (R = the rule's own stop
distance), no break-even, no trailing — the F3 variant, fixed before the grid was run. Traded
pairs EURUSD, GBPUSD, USDJPY; the seven untuned pairs are reported next to it.
- Why it is weak evidence whatever comes out: it was found after about 50 comparisons on these
  entries; the untuned pairs contradict it; the aggregate F0 result of the current swing rule for
  2018-2026 is already known (+29.9R over 549 fills, so about +8R over the 133 fills of 2025-2026),
  and this variant is correlated with it; 133 trades give a standard error of about 0.08R.
- It becomes a candidate for a DEMO forward test (a switchable exit for swing, never called an
  edge) only if BOTH hold: (1) mean R > 0 on the traded pairs in 2025-2026; (2) day-clustered
  t >= 2 on the traded pairs over 2018-2026 together. Otherwise it is dropped. Reported either
  way: n, win rate, mean R, t, the untuned pairs, each pair, each year.
- Result (1 Dec 2026 20:12 +07, system clock; registered 20:05, run 20:06): on the trade-by-trade
  re-simulation both conditions held (2025-2026: 133 trades, 84% wins, +0.093R, t 1.1; 2018-2026:
  +0.097R, day-clustered t 2.44, every year positive; untuned pairs -0.080R in 2025-2026).
  It was then run through the replay itself, which this addendum should have asked for first:
  one position at a time (ta_replay.js --exit swing=0.5:2, first written as --swing-exit near): 683 fills, 81% wins, +0.010R on the
  wider stop (t 0.5); several positions as the live loop allows (--max-open 4): 2,021 fills, 81%
  wins, +0.005R (t 0.5), against +0.019R (t 0.7) for the standard exit under the same stacking.
  The re-simulation had kept the entry times of the standard rule: the 335 entries the two share
  made +0.087R, the 348 entries that exist only with the near exit made -0.044R. The result came
  from which entries were kept, not from the exit. DROPPED: not a forward-test candidate.
- Method note: an exit variant has to be judged by a full replay, because the exit decides which
  later entries are taken. The paired re-simulation of addendum E has the same weakness; every
  variant failed there, so no decision rests on it.

## Addendum H — registered 2 Dec 2026 16:03 +07 (system clock), before any of these numbers was computed
Reason: the owner looked at two swing SELL LIMIT orders that had been waiting for 22 hours about 100
pips from the market and asked whether the bot just leaves them there when the direction has changed.
It does: a working order lives until it fills or its 24 hours run out; a round in which the rule no
longer proposes the trade cancels nothing. The owner's claim: an order that fills after its reason
has gone is a bad trade.
- H1 (description and test). Swing fills of the standard replay with stacking (runs/f/stack-swing-std,
  2018-2026 on EURUSD, GBPUSD, USDJPY; the file exists, its fills have not been looked at by age).
  A fill is "fresh" when it comes before the next round after the order was last issued (the rule
  still proposed it at the last look), "stale" otherwise. Reported: share of stale fills, mean R of
  each, by age (1-3, 4-11, 12-24 rounds), train 2018-2022 / validation 2023-2024 / 2025-2026 (the
  last one labelled: those years are not blind). The claim holds if stale < fresh with a
  day-clustered t <= -2 in training and the same sign in validation.
- H2 (the rule, full replay, --max-open 4). Variant: a round in which the rule ran and does not
  propose a trade of the working order's side cancels that order (rounds that did not run the rule
  — position cap, cooldown — cancel nothing). Swing on the three traded pairs and on the seven
  untuned pairs; scalp and intraday are run too and reported, but their STOP entries with a 2-hour
  life are a different question and are not changed by this addendum.
- Decision, fixed now. An order should exist only while its reason does, so the burden of proof is
  on KEEPING stale orders: the bot gets the cancel for swing and position unless the replay shows it
  costing money, i.e. unless the variant's mean R is below the standard rule's with a day-clustered
  t <= -2 on the traded pairs in training, or its total R is lower in both training and validation
  on both groups of pairs. Whatever comes out it is reported as what it is: fewer fills and less
  unattended exposure. It is called an improvement of the result only if the variant beats the
  standard rule with t >= 2 in training and the same sign in validation.
- Result (2 Dec 2026 16:12 +07, system clock; registered 16:03, H1 computed right after, replays written 16:04-16:09 by their file times):
  H1: 26% of the swing fills (451 of 1,733) came from an order the rule had stopped proposing; most
  of them within three rounds, only 15 in nine years after 12 rounds or more. Stale fills +0.004R,
  fresh +0.025R: difference -0.020R (t -0.3); training -0.047R (t -0.5), validation -0.023R
  (t -0.1), 2025-2026 +0.037R. The claim that a stale fill is a worse trade is not supported;
  the sign is the owner's, the size is noise.
  H2 (--cancel-stale swing --max-open 4): traded pairs 1,536 fills against 1,733, mean R +0.003
  against +0.019; by period the mean differs by -0.001 (t 0.0) in training and -0.069 (t -0.6) in
  validation, total R -6.9 and -21.9. Untuned pairs 3,139 fills against 3,573, mean -0.086 against
  -0.084, total R +6.5 and +8.8 (less lost). Neither stop condition holds (no t <= -2; the totals
  are lower on the traded pairs and higher on the untuned ones), so by the decision fixed above the
  bot gets the cancel for swing and position. It is not an improvement of the result: about 11%
  fewer fills at the same mean.
- Found while answering: the two orders in question were NOT stale. The rule proposed both again at
  every hourly round up to 16:00 on 2 Dec; the AI vetoed each re-issue as a duplicate of the order
  already working, so the order was never renewed. What was unattended was the night: the loop was
  off from about 23:00 to 15:34 and the orders stayed at the broker. The bot therefore also cancels
  its waiting entry orders once the loop has been off for five minutes (GOLD_CANCEL_ON_STOP).
- By-product: with stacking the standard swing rule made +0.056R (t 1.1) in training, -0.016R in
  validation and -0.036R in 2025-2026 on the traded pairs, and -0.084R (t -4.4) over 2018-2026 on
  the untuned pairs.

## Addendum I — registered 2 Dec 2026 17:09 +07 (system clock), before any of these numbers was computed
Reason: the owner asked for a risk profile and a strategy that suit an account of $50 and one of
$100, from research and a reading of the code, not from a guess.
What the code and the account say (read before this was written; no result of the rules involved):
- the lot size has a floor and a step of 0.01; a trade is skipped when its risk at the lot really
  sent exceeds 1.2 x the risk budget (GOLD_RISK_TOLERANCE), so on a small account the budget
  decides WHICH trades are taken, not how large they are;
- no minimum commission (ledger: $0.06 for 0.01 lot of EURUSD in and out), so the cost in R is the
  same at any size;
- the DEMO account has 1:1000 leverage: 0.01 lot of EURUSD ties up about $1.1; at 1:30 it would
  be $36, which a $50 account can hold once;
- the built-in "Micro account" profile is $10 risk a trade and a $30 daily stop "for accounts
  around $100", i.e. 10% and 30% of the account.
Question: with rules that have no measured edge, which settings let a $50 and a $100 account trade
at all and lose the least when the year goes badly? Not: which settings make it profitable.
Data: the current rules through the full replay 2018-2026, one position per mode and instrument
(--max-open 1): intraday on EURUSD, GBPUSD, USDJPY, XAUUSD; scalp and swing on the three FX pairs;
swing also with the exit shape 0.5:2. The money result of a trade at 0.01 lot = its R x its stop
distance x the value of 0.01 lot (costs are inside R and scale with size).
Simulation: an account of $50 or $100 opened on the first day of a month and run for 12 months,
for every start month. Always 0.01 lot. Trades in time order, taken unless the policy says no:
modes allowed; risk budget B (skip when the stop at 0.01 lot costs more than 1.2 B); at most N
positions open at once over all instruments; no new trade on a UTC day once that day has lost 3 B.
The account is "out" when it falls below 20% of its start (no further trades in that window).
Grid, fixed now: modes [intraday] / [intraday, scalp] / [intraday, swing] / [intraday, swing 0.5:2];
B = 1.5, 2.5, 4 dollars for $50 and 2, 3, 5, 10 dollars for $100; N = 1, 2. Instruments: all the
replay has; the budget decides (gold at 0.01 lot risks $30-40 a trade).
Reported per policy and split (windows wholly inside 2018-2022 = training, starting 2023-01 ..
2024-01 = validation, starting 2025 = shown, not blind): trades a week, mean risk per trade as a
share of the start, median and 10th / 90th percentile of the 12-month result, share of windows that
end below their start, that lose 30% or more at their worst point, 50% or more, and that go out.
Choice, fixed now: per account size, among the policies that trade at least once a week in the
training windows, the one with the smallest share of training windows losing 30% or more at the
worst point; ties by the smaller share ending below the start, then the higher median. The chosen
policy is then read on validation and on 2025. It becomes the built-in profile whatever the
numbers are, and the numbers go in its description: this picks the least bad way to run rules
without an edge on a small account, and says so.
- Change of aim (2 Dec 2026 17:11 +07, system clock, still before any number was computed; the
  first replay was stopped by the owner before it wrote anything): the owner said that risk is
  acceptable — "otherwise you do not get rich" — but that it must be clear. The choice rule above
  (smallest share of windows losing 30%) is withdrawn. Replaced by:
  - Sizing as the bot does it: lots = max(0.01, round(B x size factor / (stop x value per lot), 2)),
    the trade skipped when its risk at those lots exceeds 1.2 B. B is fixed in dollars for the
    whole window, as a profile applied once. The size factor (full, half) comes from the rule and
    is recorded by the replay.
  - Budgets: 5%, 10%, 20% and 40% of the start for each size ($2.5, 5, 10, 20 for $50; $5, 10, 20,
    40 for $100), plus the smallest that still trades ($1.5 for $50, $2 for $100). Modes and N as
    above. Daily stop 3 B.
  - Reported for every policy, as shares of the 12-month windows: ending at +100% or more
    (doubled), at +50% or more, below the start, at -50% or less, and out (below 20% of the
    start); the median, the mean, trades a week. The mean is the honest number: the rules have no
    edge, so more risk buys a wider spread of outcomes, not a higher average.
  - Choice, fixed now: per account size, among the policies that trade at least once a week and
    risk at most 20% of the start a trade, the one with the largest (share doubled - share out)
    in the training windows; ties by the higher median. It is read on validation and on 2025, and
    becomes the built-in profile with those shares in its description. The whole table goes in
    the document, so the owner can pick another level knowingly.
- Result of the registered choice (2 Dec 2026 17:17 +07, system clock; replays finished 17:14, table
  computed 17:15): the rule picks the LOWEST budget for both sizes, because in the training
  windows more risk never bought doubling, only going out. $50: intraday, budget $1.5 (3% of the
  start), one position: 1.4 trades a week, no window doubled, none out, median -13% (training),
  +28% (validation), -8% (2025). $100: intraday, budget $2 (2%), two positions: 3.3 trades a week,
  none doubled, none out, median -3% / +45% / +28%. At 5% a trade the $50 account went out in 53%
  of the training windows and doubled in 62% of the validation ones; at 10% it went out in 87% /
  38% / 67% and doubled in 2% / 54% / 17%; at 20% and more it went out in 92-98% of the training
  windows. The $100 account: 5% out 36% / 0% / 8%; 10% out 89% / 31% / 58%, doubled 4% / 69% / 8%.
- Second profile per size, added AFTER seeing that table (not blind, labelled so), because the
  owner asked for risk with clarity: the policy with the largest share of doubled windows over
  ALL windows 2018-2026, among budgets of 5% to 20% of the start; ties by the smaller share out.
  Its description carries both shares. The account floor used by the simulation (out below 20%
  of the start) becomes a setting of the bot, so that the end of such an account is a rule and
  not a surprise.
- Second profile, by the rule above (2 Dec 2026 17:26 +07, system clock): $50: intraday and swing, budget $5, one
  position: 26% of the 94 runs doubled, 59% went out, median -81%. $100: intraday, budget $10, one
  position: 28% doubled, 60% went out, median -81%. The registered choices over all 94 runs: $50
  none doubled, none out, half below the start (middle 80% -29% to +28%); $100 none doubled, none
  out, 29% below the start (-47% to +54%).
- Built: four built-in profiles (Port $50, Port $50 high risk, Port $100, Port $100 high risk); a
  profile may carry a strategy (modes, instruments) and an account floor; GOLD_MIN_BALANCE_USD;
  the loop's selection is saved across restarts (never whether it runs). Tool:
  tools/replay/small_accounts.py.

## Addendum J — registered 2 Dec 2026 17:56 +07 (system clock), before any of these numbers was computed
Reason: the owner said a waiting order should be closed when it has not filled within some minutes
or hours, because by then the thesis has changed and it would lose. Addendum H cancels an order the
rule no longer proposes; but an order the rule keeps proposing at the same level can still wait for
a day or more (the two orders of 1-2 Dec were proposed again every hour for 23 hours).
- Setup age: the time since the first round of an unbroken run of rounds in which the rule proposed
  the same side at the same level (within the 3 pips of the duplicate guard) for that mode and
  instrument. A round in which the rule proposes nothing, the other side or another level starts a
  new run. Rounds that did not run the rule leave the age as it is.
- Cap: once the age of a setup reaches the cap, its working order is cancelled and the setup is not
  sent again for as long as that run lasts. The broker expiry of an order is the earlier of the
  rule's own validity and the moment the cap is reached.
- J1 (description and test). Swing, full replay with stacking and stale orders cancelled
  (--max-open 4 --cancel-stale swing), no cap: fills by setup age (under 1 h, 1-3, 3-6, 6-12,
  12-24, over 24 h): count and mean R, traded and untuned pairs, training / validation / 2025-2026
  (shown, not blind). The owner's claim holds if fills of setups older than 6 hours are worse than
  younger ones with a day-clustered t <= -2 in training and the same sign in validation.
- J2 (the default). The owner wants a cap, so one goes in; its default is not chosen by which cap
  made most money (the rules have no edge and that would fit noise) but by where the fills are:
  the smallest of 1, 3, 6, 12, 24 hours by which at least 90% of the uncapped fills of the traded
  pairs in training had happened. That cap, the one below and the one above it are then run
  through the full replay on both groups of pairs. The chosen cap is moved one step up if the
  replay shows it costing money: mean R below the uncapped rule with t <= -2 on the traded pairs in
  training, or total R lower in both training and validation on both groups.
- Scalp and intraday orders already live 2 hours by the rule; position has no fills in the replay.
  Both keep the rule's validity; the setting exists per mode.
- Result (2 Dec 2026 18:05 +07, system clock; registered 17:56, uncapped replays written 17:58-17:59,
  capped ones 18:00-18:04 by their file times). J1: 71% of the swing fills of the traded pairs in
  training came within an hour of the setup's first proposal, 81% within 3 h, 85% within 6 h, 91%
  within 12 h, 95% within 24 h. Setups of 6 hours and more against younger ones: +0.061R (t 0.5)
  in training, -0.228R (t -1.3) in validation, +0.145R in 2025-2026; untuned +0.138R, -0.038R,
  -0.005R. The owner's claim is not supported. J2: the 90% rule gives 12 hours. Full replay, cap
  12 h against none: traded mean -0.009R (t -0.1) in training, total R -9.6 / +3.7; untuned total
  R -2.8 / +9.1. Neither stop condition holds, so 12 hours stays (6 h and 24 h run too: nothing
  beyond noise). Built: GOLD_MAX_WAIT_MIN_<MODE>, swing 720 by default.


## Addendum K — registered 3 Dec 2026 22:15 +07 (system clock), before any of these numbers was computed
Reason: the owner asked whether it is certain that intraday should trade at no other time than its
window, and to apply another window if it is really better. The window of intraday #2 (new entries
02:30-07:00 New York) was set on 10 Nov 2026 from 60 days of bars and kept on 13 months of broker
bars (docs/ta-tuning.md: to 08:00 ET +41 trades -4.5R, to 11:00 ET +148 trades -1.3R). It has never
been measured on the nine years, and never under this plan's rules. Scalp is in no profile and is
not tested; swing and position have no window.
- Data and replay: data/research-history (broker 5m bars 2018-2026), tools/replay/ta_replay.js
  --modes intraday --max-open 4 --intraday-window <from>-<to> (minutes of the New York day), the
  rule, costs and management unchanged. Traded = EURUSD, GBPUSD, USDJPY, XAUUSD. Untuned = the seven
  cloned pairs (AUDUSD, NZDUSD, USDCAD, USDCHF, EURGBP with the EURUSD rules; EURJPY, GBPJPY with
  the USDJPY rules). Each window is one full replay; nothing is re-simulated from saved trades.
- Windows: K0 150-420 (02:30-07:00, the current one); K1 150-480 (to 08:00, up to the news
  blackout); K2 150-660 (to 11:00, the London-New York overlap); K3 150-1010 (to 16:50, the whole
  New York day up to the rollover); K4 540-660 (09:00-11:00, New York alone); K5 150-300 (to 05:00,
  the London open alone). The news blackout 08:00-09:00 and the Friday cutoff stay as they are. The
  rule cannot fire before the Asian range is complete (07:10 UTC), so an earlier start changes
  nothing and is not a variant.
- Splits by fill time: train 2018-2022, validation 2023-2024. t = day-clustered (UTC fill dates).
- The quantity that decides: for K1-K4 the fills of that window's replay whose signal lies outside
  02:30-07:00 New York (the trades the window adds); for K5 the fills of K0 whose signal lies in
  05:00-07:00 New York (the trades it removes).
- A wider window (K1-K4) passes when its added trades have, on the traded instruments, mean R > 0
  with t >= 2.33 in training (one-sided 5% over five variants) and mean R > 0 with t >= 1.65 in
  validation; a mean R > 0 on the untuned pairs in both periods; and a total R of the whole replay
  above K0's in both periods on the traded instruments. If several pass, the narrowest passes.
- K5 passes when the trades it removes have mean R < 0 with t <= -2.33 in training and mean R < 0
  with t <= -1.65 in validation on the traded instruments, and mean R < 0 on the untuned pairs in
  both periods.
- 2025-2026 is spent (F0, addenda C and G). Its fills are read only for a window that has passed,
  once, labelled as no longer blind; the added (or removed) trades must have the passing sign there
  too before anything is changed in the bot.
- Reported whatever happens: for every window fills, total R, mean R and t, training and
  validation, traded and untuned; and for K3 the fills by New York hour of the signal (count, mean
  R), as a description, not a test.
- If nothing passes, the window stays 02:30-07:00 and nothing is changed in the bot.
- Result (3 Dec 2026 22:37 +07, system clock; registered 22:15, replays written 22:17-22:35 by
  their file times). None of the five windows passed; the window stays 02:30-07:00 and nothing was
  changed in the bot. K0 itself: traded 2,414 fills -0.031R (t -1.2) in training, 946 fills +0.051R
  (t 1.1) in validation; untuned -0.036R (t -1.7), -0.085R (t -2.6). The trades a wider window adds
  (traded, training / validation): K1 246 at -0.127R (t -1.6) / 90 at -0.042R; K2 1,000 at -0.033R
  (t -0.9) / 425 at -0.016R; K3 1,440 at -0.021R (t -0.6) / 601 at -0.013R; on the untuned pairs
  -0.05 to -0.12R with t about -2 in training. Whole replay against K0: K1 -31.3R / -3.8R, K2
  -35.6R / -7.4R, K3 -29.3R / -10.5R. K4 (New York alone): traded +0.001R (t 0.0) / +0.045R (t 1.0),
  untuned -0.095R (t -4.3) / -0.061R (t -1.7); total against K0 +77.1R / -9.6R. K5: the 05:00-07:00
  trades it would remove made -0.031R (t -0.6) / +0.026R (t 0.3), untuned +0.024R / -0.018R. No
  New York hour of K3 has |t| >= 2 with the same sign in both periods on the traded instruments.
  2025-2026 was not read. tools/replay/window_hours.py prints all of it.

## Addendum L — registered 8 Dec 2026 10:58 +07 (system clock)
Reason: the owner ran "Port $50 · high risk" on the server for a day, got no fill and asked for an
analysis of why, for the strategy to get fills, for research that really wins, and for the bot to
say why it does not trade. L1 was computed before this registration (a description, no pass rule);
L2 and L3 are registered here before any of their numbers was computed.
- L1 (description, computed 8 Dec 10:55 before registering). How often each Port profile fills,
  from the order files of addendum I (every order of the one-at-a-time replays, intraday and swing,
  2018-2026): fills a week, share of weekdays without a fill, longest gap. Two slot rules: as
  simulated in addendum I (only an open position holds a slot) and as the live bot does it (a
  waiting order holds it too, because the cap counts positions and waiting orders).
- L2 (the high-risk profiles under the live slot rule). Addendum I chose the modes of a profile on
  a simulation in which waiting orders took no slot. The same 94 one-year windows are run again
  with the live rule, same budget, daily stop of three budgets, floor at 20% of the start. For
  "Port $50 · high risk" ($5) and "Port $100 · high risk" ($10), one slot, four instruments, the
  profile takes the mode set, intraday or intraday + swing, with the larger share of doubled
  windows (the rule that chose them in addendum I); within 2 percentage points of each other, the
  one with more fills a week (the owner asked for fills). Reported, not adopted: two slots.
- L3 (a lever with a mechanical reason: cost per unit of risk). Commission and spread are a fixed
  number of pips; the lot follows the stop, so a stop twice as far halves the cost of a trade in R
  (intraday: about 0.04R at the rule's stop). Full replay, --modes intraday --max-open 4, traded
  (EURUSD, GBPUSD, USDJPY, XAUUSD) and the seven untuned pairs. Control: --exit intraday=1.9:1 (the
  rule's stop, target at 1.9 stops, its typical ratio). Variants with the same ratio:
  intraday=2.85:1.5 and intraday=3.8:2. A variant passes when its mean R is above the control's
  with t >= 2.24 in training (two variants) and t >= 1.65 in validation (difference of two means,
  day-clustered), above the control's on the untuned pairs in both periods, and above 0R itself in
  both periods on the traded instruments. Prediction: the cost falls by 0.013-0.02R a trade, which
  is not enough to lift -0.03R above zero. 2025-2026 is read only for a variant that passed.
- If L3 does not pass nothing changes in the rule. Whatever happens the bot gets a record of why
  it did not trade (a tally per day of what stopped each round), because that is a defect of the
  product and not a research question.
- Result (8 Dec 2026 11:10 +07, system clock; registered 10:58; L1 computed 10:55 before the
  registration; the L3 replays were written 11:00-11:09 by their file times). L1, live rule: Port
  $50 1.1 fills a week, 78% of weekdays without a fill; Port $50 high risk 3.4 a week, 37%, longest
  gap 31 days; Port $100 2.9 a week, 55%; Port $100 high risk 4.1 a week, 25%. Under the simulated
  rule Port $50 high risk had 3.7 a week and 33%: its waiting swing orders cost it about 7% of the
  intraday fills. At the $5 budget 97-99% of the FX intraday fills fit, 33% of the gold ones and
  11-24% of the swing ones. L2: the sim rule reproduces addendum I exactly (26% doubled, 59% out,
  -81%; 28%, 60%, -81%). Live rule, 94 windows: Port $50 high risk 26% doubled, 54% out, median
  -80%; Port $100 high risk 29%, 55%, -81%; Port $50 0% / 0% / 0% (-35% to +28%); Port $100 0% /
  0% / +15% (-42% to +54%). The registered choice keeps both high-risk profiles as they are
  (Port $50 high risk: intraday + swing 26% doubled against 23% for intraday alone; Port $100 high
  risk: intraday 29% against 22%). Two slots, reported: more fills (5.7 a week for Port $50 high
  risk) and worse odds (20% doubled, 70% out). L3: neither stop width passed. Control (target
  1.9x, stop 1x): traded -0.033R (t -1.3) / +0.046R (t 1.0), untuned -0.036R / -0.087R. Stop 1.5x:
  +0.001R a trade against the control in training (t 0.1), +0.002R in validation (t 0.0), untuned
  +0.005R / +0.007R. Stop 2x: -0.016R (t -0.6) / -0.007R (t -0.2) on the traded instruments,
  untuned +0.018R (t 1.0) / +0.045R (t 1.4). No variant is above 0R in training. The rule's stop
  and target stay. 2025-2026 was not read. Built whatever the outcome: the tally of why each round
  ended (domain/round-tally.ts, GET /gold/why), how often each Port profile trades in its
  description with the live-rule figures, and a no-order notice once a day per reason instead of
  one per round under the heading of a sent order.
- The server's own log of 7 Dec (read 8 Dec 2026 11:19 +07, system clock; exported by the owner, 05:00 UTC
  onwards) agrees with L1 and with the replay of that day on public prices: intraday 72 rounds in
  its window, 45 against the EMA200(1h) filter (15 on each FX pair), 27 without a closed break (18
  of them gold); swing 56 rounds, 29 over the budget, 20 setups dropped by the 12-hour cap, 5 AI
  vetoes, 2 below the minimum confidence; no order. It also showed 36 AI calls for trades the
  budget then refused, a Telegram warning for every notification (not configured there) and 51
  re-subscriptions of the price feed in the rollover hour; all three were fixed.

## Addendum M — registered 8 Dec 2026 11:57 +07 (system clock), before any of these numbers was computed
Reason: the owner asked for the bot to get fills more easily, "with a reason behind it and with
profit in the trading". On 7 Dec the intraday rule saw a break on all three FX pairs and refused
every one for the same reason: price on the wrong side of EMA200(1h) (45 of the 72 rounds in the
window). That filter is the largest single thing between the rule and a fill. It was kept on 13
months of bars (docs/ta-tuning.md) and has never been measured on the nine years.
- Variant M1: intradayEma200Filter off (--tune intradayEma200Filter=false), everything else as it
  is: full replay, --modes intraday --max-open 4, traded (EURUSD, GBPUSD, USDJPY, XAUUSD) and the
  seven untuned pairs. Baseline: the K0 replays of addendum K (the same command without --tune).
- The trades that decide: the fills of M1 that the baseline does not have (same symbol and signal
  time), i.e. the trades the filter refuses. Splits by fill time, train 2018-2022, validation
  2023-2024, t day-clustered.
- "Profitable" (the filter goes, as an improvement): those trades have mean R > 0 with t >= 2.0 in
  training and t >= 1.65 in validation on the traded instruments, and mean R > 0 on the untuned
  pairs in both periods.
- "More fills at no measured cost" (the filter goes as the owner's choice, said to be no edge):
  the total R of those trades is not below zero in training and in validation on the traded
  instruments, and their mean R on the untuned pairs is not below the untuned baseline's mean in
  either period.
- Otherwise the filter stays. Reported whatever happens: fills a week with and without it, and
  the mean R and total R of the refused trades in each split and group. 2025-2026 is read only if
  one of the two conditions holds, once, labelled as no longer blind, and the trades must not be
  below zero there for the change to be made.
- Result (8 Dec 2026 12:07 +07, system clock; registered 11:57, replays written 11:59 and 12:06 by
  their file times). The filter stays: neither condition holds. Without it the traded instruments
  fill 15.0 times a week instead of 9.6 in training (14.5 against 9.1 in validation). The trades
  it refuses: traded 1,632 at -0.027R (t -0.9, total -43.3R) in training and 666 at -0.086R (t
  -1.7, total -57.6R) in validation; untuned 2,917 at -0.017R (t -0.7) and 1,118 at -0.118R (t
  -3.1), against an untuned baseline of -0.036R and -0.085R. Whole replay without the filter:
  traded -0.030R / +0.004R (with it -0.031R / +0.051R). 2025-2026 was not read.
- What was done for more fills instead (not a test; the numbers are L's): two built-in profiles
  with two slots, "Port $50 · high risk · 2 at a time" and "Port $100 · high risk · 2 at a time",
  intraday only (by L2's tie rule for $50: 19% doubled against 20% with swing, and more fills; for
  $100 swing would make it fill less often, 4.1 a week against 6.7). Live rule: 5.9 fills a week
  and 25% of weekdays without one for $50, 6.7 and 19% for $100; 94 windows: 19% doubled, 69% at
  the floor, median -81%; 24%, 68%, -81%. More trades at worse odds than one at a time (26% / 54%
  and 29% / 55%), and said so in their descriptions.
