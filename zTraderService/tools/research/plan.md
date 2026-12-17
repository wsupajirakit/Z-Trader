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

## Addendum N — registered 8 Dec 2026 13:58 +07 (system clock)
Reason: the owner asked why "Port $50 · high risk · 2 at a time" trades intraday only and so
seldom, then for three trades at a time, and for real research behind it, no guessing.
What had been seen before this registration (13:35-13:55, tools/replay/slot_rule.py on the saved
one-at-a-time replays of addendum I, i.e. the method of addendum L): fills a week and the
94-window odds of the $50 and $100 high-risk budgets with 1 to 4 slots (three slots: 6.7 a week,
22% doubled, 70% at the floor for $50; 7.9, 21%, 72% for $100), and that the bot's lot rounding
refuses 4-12% of the FX intraday fills at a $5 budget; with the step-down of N1 the same
simulation gave 7.2 a week, 21%, 72% and 8.0, 24%, 69%. The R of the trades the rounding refuses
had not been looked at, and no replay with an account's limits inside it existed.
- Why the simulation is not enough: it lays the slot cap and the budget over trades replayed one
  instrument at a time. The live loop checks its slots before it runs the rule, so a break that
  found the slots full is not used up and can be traded in a later round at another price; the
  simulation drops it. How much that matters was a guess.
- N0, the tool: ta_replay.js gets an account mode: the chosen instruments and modes replayed
  together, bar by bar, with the loop's own guards in the loop's order: exposures (open positions
  and waiting orders) per instrument and in total, the account floor and the daily stop of three
  budgets, all checked before the rule runs; the risk budget after the rule, with the bot's own
  lot function. Validation before any figure is read: with every limit off it must give the
  standard replay's trades one for one (intraday, four instruments, 2018-2026).
- N1, the lot (a defect; fixed unless the condition below fails): the bot rounds the lot to the
  nearest step and then refuses the trade when the rounded lot risks more than 1.2 x the budget,
  also when one step less fits ($5, 31-pip stop: 0.016 -> 0.02 lot = $6.20, refused; 0.01 lot =
  $3.10). Fix: one step down when rounding up alone breaks the budget. The trades this adds are
  measured on the standard one-at-a-time replays (intraday and swing, traded instruments) at the
  budgets of the built-in profiles ($1.5, $2, $5, $10): n, mean R, t (day-clustered), train
  2018-2022 and validation 2023-2024. The fix stays unless those trades, the four budgets pooled,
  lose with t <= -2.0 in training or in validation. It is not an edge and will not be called
  one: they are the same rule's trades at a stop width the rounding happened to exclude.
- N2, three at a time (the owner's choice, not a test): both two-at-a-time profiles become
  three-at-a-time whatever the figures. Reported from the account replay, with the old lot
  rounding and the new: 1 to 4 slots at $5 on $50 and at $10 on $100 (intraday, four
  instruments): fills a week with no account behind it, the share of weekdays without a fill,
  and the 94 one-year windows of addendum I (doubled, ended below the start, fell below the
  floor, median, middle 80%).
- N3, the figures in the descriptions: every Port profile is replayed in the account mode with
  the fixed lot, and its description gets those figures in place of the simulated ones. The
  simulated ones of addenda I and L stay in the record as registered (slot_rule.py --round-up
  reproduces them). The registered choice of modes of addendum L is not re-opened.
- 2025-2026: the 94 windows include them, as in addenda I and L (they describe a profile; nothing
  is tuned on them). N1's condition reads training and validation only.
- N4, added 8 Dec 2026 14:09 +07 (system clock), after the validation of N0 had passed (4,231 orders of the
  standard intraday replay reproduced one for one) and the first two accounts had been read ($50
  at $5 with the old rounding, one and two at a time), before any trade of an account run was
  looked at. Seen there: with one slot the account replay fills more often than the simulation
  (4.1 a week against 3.8) and its windows differ (17% doubled, 48% below the floor, against 23%
  and 59%). The mechanism that could explain it: a break that found the slots full is traded in a
  later round, which the rule on its own would have refused as a later break of the same side.
  Reported, no decision in this addendum: for every account of N2, the fills whose signal is not
  the standard replay's signal for that instrument, side and day ("late"), against the others:
  n, mean R, t (day-clustered), train and validation. Changing what the loop does with a break
  while its slots are full would be a change of the rule and needs its own registered test.
- Result (8 Dec 2026 14:21 +07, system clock; registered 13:58, N4 added 14:09; the account replay was
  written 14:19 and the swing replay and the N1 measurement 14:20 by their file times).
  N0: with every limit off the account mode gives the 4,231 orders of the standard intraday replay
  one for one (signal time, entry, stop, outcome, R). N1: the step-down stays. The trades it
  brings back, four budgets pooled: 245 at +0.049R (t +0.6) in training, 95 at +0.045R (t +0.3) in
  validation (all fills of the same replays: -0.011R and +0.063R); by budget $1.5: 10 and 3,
  $2: 32 and 13, $5: 137 at -0.089R (t -0.9) and 58 at -0.018R, $10: 66 and 21. They were 2.7-11.4%
  of an instrument's intraday fills at $5 and 4.0-10.3% of the swing fills at $10. Not an edge.
  N2, account replay, fixed lot, intraday on four instruments, 1 / 2 / 3 / 4 at a time. $50 at
  $5: 4.2 / 6.5 / 7.2 / 7.3 fills a week, 26% / 22% / 22% / 22% of weekdays without one; 94
  windows: doubled 16% / 18% / 22% / 23%, fell below the floor 54% / 71% / 74% / 71%, median -80%
  / -83% / -85% / -84%. $100 at $10: 4.4 / 7.1 / 8.1 / 8.3 a week, 24% / 18% / 18% / 18%;
  doubled 22% / 22% / 21% / 20%, floor 56% / 70% / 71% / 71%, median -81% / -83% / -83% / -84%.
  With the old rounding: $50 4.1 / 6.1 / 6.7 / 6.8 a week, doubled 17% / 16% / 24% / 23%, floor
  48% / 70% / 70% / 69%; $100 4.4 / 7.0 / 8.0 / 8.1, doubled 21% / 21% / 20% / 20%, floor 57% /
  68% / 72% / 72%. With swing and three slots: $50 7.0 a week (22%, 73%), $100 6.4 (23%, 69%).
  Both profiles are now three at a time (builtin:port50-high3, builtin:port100-high3).
  N3, the other profiles, fixed lot (old rounding in brackets): Port $50 1.2 a week, 77% of
  weekdays without a fill, none doubled, none below the floor, 57% below the start, -42% to +35%
  (1.2, 77%, 55%, -39% to +34%); Port $50 high risk 3.5 a week, 39%, 17% doubled, 44% below the
  floor, median -18% (3.4, 41%, 19%, 45%, -17%); Port $100 3.2 a week, 53%, none doubled, none
  below the floor, 27% below the start, -47% to +55% (3.0, 54%, 27%, -48% to +54%); Port $100
  high risk is the one-at-a-time row of N2. The descriptions carry these figures.
  N4, reported: late entries are 14-15% of the intraday fills with one slot, 6-7% with two, 1-2%
  with three. One slot, $50: on time -0.039R / +0.033R (training / validation), late -0.017R (t
  -0.2) / +0.067R (t +0.4); $100: on time -0.032R / +0.053R, late -0.072R (t -0.9) / +0.016R. In
  the intraday-only accounts no period has a t beyond -1.8 or +1.0. In the two accounts with
  swing added to three slots, where a waiting swing order holds its instrument, the late intraday
  entries did worse on few trades: $50 48 at -0.311R (t -2.1) in training and 12 at +0.079R in
  validation; $100 86 at -0.135R (t -1.1) and 24 at -0.673R (t -3.2). No built-in profile trades
  that combination. Nothing was changed for it.
  2025-2026 was read only inside the 94 windows, as registered.

## Addendum O — registered 8 Dec 2026 16:33 +07 (system clock), before any of these accounts was replayed
Reason: the owner watched a trade of 0.01 lot make $0.67 and asked whether the risk should be
raised: "not too risky, but more profit". Known from addendum N (account replay, fixed lot): $50
at $1.5 a trade on the three FX pairs never fell below its floor and never doubled (57% of the
windows below the start, -42% to +35%); $50 at $5 on four instruments fell below the floor in 54%
of the windows and doubled in 16%. Nothing between the two has been replayed.
- Not a test of the rule: the rules have no measured edge, and a larger budget makes wins and
  losses larger in proportion. What is measured is how fast the chance of reaching the floor
  rises with the budget, so that the answer is a figure and not a guess.
- Accounts (ta_replay.js --accounts tools/replay/accounts/addendum-o.json; intraday, one at a
  time, fixed lot, floor at 20% of the start, daily stop of three budgets): $50 at $1.5, $2,
  $2.5, $3, $4 and $5 a trade, each on the three FX pairs and on the four instruments; $100 at $3,
  $4, $5, $6 and $8 on the four instruments ($2 on FX with two slots and $10 are in addendum N).
- Reported for each: fills a week with no balance behind it, weekdays without a fill, and the 94
  one-year windows: doubled, below the start, fell below the floor, median, middle 80%.
- "Not too risky" is fixed here, before the figures: the account fell below its floor in at most
  10% of the 94 windows. The budget named to the owner is the largest one that meets it, per
  account size; if none above the present "meant to last" budget meets it, the answer is not to
  raise it. No profile is added or changed by this addendum unless the owner asks.
- 2025-2026: inside the 94 windows, as in addenda I, L and N.
- O2, added 8 Dec 2026 16:43 +07 (system clock), after the 17 accounts above had been read (run written
  16:41: $50 fell below its floor in 0% of the windows at $1.5, 5% at $2, 43-45% at $2.5, 36-39%
  at $3, 49-54% at $4, 54-55% at $5; doubled 0%, 5%, 6-7%, 7-10%, 11%, 16-17%) and the owner had
  answered "far too little, raise it more; without daring there is never much profit; but with a
  reason". Not yet replayed: anything above $5 on $50. Accounts, same set-up (intraday, four
  instruments, fixed lot): $50 at $6, $8 and $10 one at a time, and at $8 and $10 three at a
  time. Reported as above. What it is for: to say where a larger budget stops raising even the
  share of windows that doubled. Fixed before the figures: a budget is "not worth its risk" when
  its share of doubled windows is not above that of $5 (16% one at a time, 22% three at a time,
  addendum N) while more windows fell below the floor.
- O3, added 8 Dec 2026 16:46 +07 (system clock), after O2 had been read (run written 16:45: $50 on four
  instruments, one at a time, at $6 / $8 / $10: doubled 24% / 20% / 20%, fell below the floor 59%
  / 73% / 73%; three at a time at $8 / $10: doubled 20% / 16%, floor 78% / 81%). Reading: from $5
  up the share that doubled stays near 20% (16-24%, which 94 overlapping windows cannot tell
  apart) while the share below the floor climbs from 54-59% at $5-$6 to 73% from $8: $6 is the
  last budget before that step. The owner asked for the risk to be raised to what can be
  justified. Decision rules, fixed before these two profiles are replayed at $6:
  (a) "Port $50" goes from $1.5 to $2 a trade (daily stop $6): by O's own rule it is the largest
  budget with at most 10% of the windows below the floor (5%; fills 2.5 a week against 1.2).
  (b) "Port $50 · high risk" (intraday and swing, one at a time) and "Port $50 · high risk · 3 at
  a time" (intraday) are each replayed at $6 with their own set-up. Each goes from $5 to $6 (daily
  stop $18) if its share of doubled windows at $6 is not below its share at $5 (17% and 22%,
  addendum N) and its share below the floor is not more than 10 points above the one at $5 (44%
  and 74%); otherwise it stays at $5. Nothing above $6 is offered: O2 has no figure for it that
  is better than $6. The $100 profiles are not touched (the owner runs the $50 ones; $100 at $3
  to $8 is in O and shows no budget that beats the present ones on the same terms).
- Result (8 Dec 2026 16:50 +07, system clock; registered 16:33, O2 added 16:43, O3 16:46; the three runs
  were written 16:41, 16:45 and 16:48 by their file times). $50, intraday, one at a time, four
  instruments, at $1.5 / $2 / $2.5 / $3 / $4 / $5 / $6 / $8 / $10 a trade: fills a week 1.2 / 2.5
  / 3.3 / 3.7 / 4.1 / 4.2 / 4.3 / 4.4 / 4.4; doubled 0% / 5% / 7% / 10% / 11% / 16% / 24% / 20%
  / 20%; fell below the floor 0% / 5% / 45% / 39% / 54% / 54% / 59% / 73% / 73%; below the start
  57% / 34% / 72% / 60% / 68% / 65% / 62% / 76% / 76%; median -3% / +19% / -51% / -17% / -81% /
  -80% / -82% / -84% / -86%. On the three FX pairs alone the figures are the same up to $2 and
  within 5 points above. O's rule ("not too risky" = at most 10% of the windows below the floor):
  $2 is the largest budget that meets it. O2's flag ("not worth its risk"): three at a time, $8
  (20% doubled, 78% below the floor) and $10 (16%, 81%) are flagged against $5 (22%, 74%); one at
  a time no budget is flagged by the letter of the rule (24%, 20%, 20% against 16%), and the
  reading is that the doubled share stops rising at $6 while the floor share steps from 59% to
  73%. $100, four instruments, one at a time, at $3 / $4 / $5 / $6 / $8: doubled 0% / 2% / 3% / 9%
  / 14%, below the floor 9% / 11% / 13% / 29% / 56%, median -7% / -16% / -4% / +10% / -81%; $3
  meets O's rule and does not beat "Port $100" as it is (no window below the floor, median +17%),
  so the $100 profiles are unchanged. O3: "Port $50 · high risk" at $6: 3.1 fills a week, 47% of
  weekdays without one, 24% doubled, 43% below the floor, 48% below the start, median +12% (at
  $5: 3.5, 39%, 17%, 44%, 57%, -18%); "· 3 at a time" at $6: 7.5 a week, 21%, 23% doubled, 72%
  below the floor, median -85% (at $5: 7.2, 22%, 22%, 74%, -85%). Both meet rule (b). Done:
  "Port $50" $2 a trade and a $6 daily stop; both high-risk $50 profiles $6 and $18. The medians
  of +19% and +12% are not an edge: the rule's mean is about 0R, and a median sits wherever the
  split between the windows that reached the floor and those that did not happens to fall.
- After the result (8 Dec 2026 17:03 +07, system clock), the owner's decision, not a test and
  not registered as one: "still far too little: double it, no test". Both three-at-a-time profiles
  risk twice as much: builtin:port50-high3 $12 a trade with a $36 daily stop (was $6 and $18),
  builtin:port100-high3 $20 and $60 (was $10 and $30). No replay was run for these amounts, and
  the descriptions say so. O2 had flagged three at a time above $6 as not worth its risk ($8: 20%
  doubled, 78% below the floor; $10: 16%, 81%); the owner chose it knowing that. The rule's
  entry, stop and target are untouched: the lot is the budget over the stop distance.
- The same hour (17:06 +07, system clock), again the owner's decision and not a test: a fourth
  step, two and a half times the amount of three at a time. New profiles builtin:port50-high3-30
  ($30 a trade, daily stop $90) and builtin:port100-high3-50 ($50, $150); three slots, intraday,
  four instruments, the floors of $10 and $20. No replay; nothing above $10 a trade has been
  replayed for either account, and the descriptions say so.

## Addendum P — registered 14 Dec 2026 19:30 +07 (system clock), before any replay of it was run
Reason: the owner asked for the hours in which every instrument trades to be researched and extended
("no guessing, it must really be extendable, best practice and a good strategy"). Addendum K measured
the Asian-range rule (intraday #2) in wider New York windows on the four instruments pooled: none
passed, because a break of the Asian range at a later hour is a late trade of the London setup. Not
measured so far: each instrument on its own; a session trading the break of the range of the hours
before it, the way London trades the Asian range; and the spread at the hours that would be added.
The notes (fx-intraday-evidence.md, points 1 and (d)) found no published test of a session-open
range break in spot FX and proposed the placebo: the identical break logic anchored at other hours.
- P0, the spread by hour (a description, computed 19:20 +07, before this registration): the bot's own
  archived rounds, 30 Oct - 3 Dec 2026, 3,006 rounds with a quote under a minute old. Median spread
  by UTC hour: EURUSD 0.1 pip in every hour measured, GBPUSD 0.1-0.2, USDJPY 0.1-0.2, XAUUSD
  $0.07-0.10 (07:00-18:00 UTC only); the 22:00 UTC hour (the rollover) 5-6 pips on GBPUSD and
  USDJPY. Thin outside 07:00-21:00 UTC (EURUSD 3 rounds, XAUUSD none, GBPUSD and USDJPY 5-14 an
  hour). The replay charges 0.2 / 0.3 / 0.3 pip and $0.15, above every measured median outside the
  rollover. This is the DEMO feed; a live account's spread is not measured.
- P1, each instrument at later hours with the rule as it is (a description, not a test: per-instrument
  cuts of a rule without an edge fit noise, plan "Existing bot setups"): the fills of the K3 replay of
  3 Dec (.local/research/runs/k, window 02:30-16:50 New York) by instrument and by New York time of
  the signal: 02:30-07:00 (the window), 07:00-08:00, 09:00-11:00, 11:00-16:50. Count, mean R,
  day-clustered t, training and validation. It cannot change the bot.
- P2, the day map (the test). The rule intraday #2 unchanged, except the range it breaks and the
  hours it may enter in: eight blocks cover the New York day, each breaking the range of the six
  hours before its anchor and entering from ten minutes after the anchor (the rule's own wait for a
  complete range) for three hours:
    A00 range 18:00-00:00, entries 00:10-03:00 · A03 21:00-03:00, 03:10-06:00 ·
    A06 00:00-06:00, 06:10-09:00 · A09 03:00-09:00, 09:10-12:00 · A12 06:00-12:00, 12:10-15:00 ·
    A15 09:00-15:00, 15:10-16:50 (before the rollover) · A18 12:00-18:00, 18:10-21:00 ·
    A21 15:00-21:00, 21:10-24:00 (all New York time; the Tokyo open is 19:00 or 20:00, the London
    open 03:00, the US releases 08:30, the London close 11:00-12:00).
  Unchanged: the EMA200(1h) filter, the minimum range, the stop and the target from the range, the
  news blackouts and the Friday cutoff of each instrument, the management after the fill, the costs.
  One break per side per range (for the Asian range that is one per UTC day, as now).
  A03 is the control: it is close to the live rule and should come out close to K0.
- Replays: ta_replay.js --modes intraday --max-open 4 --tune intradayRangeClock=ny,
  intradayRangeEndMin=<anchor>,intradayRangeHours=6 --intraday-window <from>-<to>, once on the
  traded instruments (EURUSD, GBPUSD, USDJPY, XAUUSD) and once on the seven cloned pairs; each block
  is a full replay, nothing is re-simulated from saved trades. Before them the default settings must
  reproduce the K0 file of 3 Dec order for order (the change to the code is a setting, not a rule).
- Cells: block x instrument (32) and block pooled over the four instruments (8) = 40. Splits by fill
  time: training 2018-2022, validation 2023-2024. t is day-clustered (UTC fill dates), p from the
  normal distribution, one-sided.
- A cell passes by the plan's pass rule: (1) training mean R > 0 with p < 0.05; (2) validation mean
  R > 0 with Benjamini-Hochberg q = 0.10 over the validation p-values of all 40 cells (a cell that
  failed (1) enters with p = 1), and a validation mean R > 0 again with the spread doubled (the extra
  spread charged to every fill); (3) for EURUSD and GBPUSD the same block on the five pairs cloned
  from EURUSD, and for USDJPY on EURJPY and GBPJPY, has mean R > 0 in both periods. XAUUSD has no
  untuned pair (silver cannot be cloned without guessing its spread and round numbers): a gold cell
  that passes is reported as not confirmed outside the instrument. A gold cell in A18, A21 or A00
  is at a spread that was never measured and cannot be applied before it is.
- 2025-2026 is spent. Its fills are read only for a cell that passed, once, labelled as no longer
  blind, and the cell must keep mean R > 0 there before anything is put in the bot.
- What a pass changes: that instrument (or all four for a pooled block) also trades that block, with
  that block's range. If nothing passes, the hours stay as they are and nothing is changed in the
  bot; the report then says, per instrument, which block lost least and what a trade there cost, so
  that longer hours can be offered as the owner's choice with its price on it, not as a finding.
- Reported whatever happens: all 40 cells and the untuned groups (fills, fills a week, mean R, t,
  training and validation), the control against K0, and what size of edge nine years can show: with
  the SD of a trade near 1.2R, n fills reach p < 0.05 only for a mean above 1.65 x 1.2 / sqrt(n).

## Addendum Q — registered 14 Dec 2026 19:56 +07 (system clock), before any replay of it was run
Reason: with seven of the eight blocks of addendum P read (no cell passed training; A21 and the
untuned A18 were still to run), the owner asked for the hours to be a choice all the same: the hours
as they are stay available, the new ones are options, more than one may be picked, "and the system
must be smart enough when they overlap: analyse that case for real, or design whichever is best".
This is the owner's choice, not a finding. By addendum P the default does not change.
- The design, fixed before the replays. An intraday session is a range and the hours in which its
  first break may be entered (src/gold/domain/intraday-sessions.ts). London open is the rule as it
  trades (Asian range, 02:30-07:00 New York). The others are the blocks of addendum P under a name:
  Asia open (A18, 18:10-21:00), Asia midday (A21, 21:10-24:00), Pre-London (A00, 00:10-03:00),
  London midday (A06, 06:10-09:00), New York open (A09, 09:10-12:00), New York afternoon (A12,
  12:10-15:00), New York close (A15, 15:10-16:50). A03 is not offered: it is London open on another
  range. The loop trades the sessions selected (GOLD_INTRADAY_SESSIONS, rule intraday_sessions of a
  risk profile; default London open alone); the first break per side is counted per range.
- Where two selected sessions cover the same minute. That happens in two places: Pre-London and
  London open (02:30-03:00), London open and London midday (06:10-07:00). Four rules:
    classic  London open keeps its hours; the other session trades what is left of its own
    first    the session that opened first keeps the minute until its hours end
    last     the session that opened last takes over
    both     both ranges are looked at (the one that opened first before the other); a break taken
             on a side uses up that side in both ranges, so one move is never entered twice
  "classic" is the default for a reason that needs no data: London open then trades exactly what
  it trades alone, so its nine-year record and any comparison with the live account stay valid
  whatever else is ticked.
- Q1, the test of that rule: the three sessions Pre-London + London open + London midday replayed
  together under each rule (ta_replay.js --sessions pre-london,london,london-midday --overlap
  <rule> --modes intraday --max-open 4), the four traded instruments, full replays. Before them
  --sessions london must reproduce the K0 file order for order. Compared with "classic": the R of
  each UTC fill day under the rule minus under classic, over the days either has a fill; t = mean
  over its standard error, p one-sided from the normal distribution; training 2018-2022 and
  validation 2023-2024. Another rule replaces "classic" only if its daily result is higher with
  p < 0.05 in training and higher in validation, and then also not lower on the seven cloned pairs
  in both periods (replayed only in that case). Otherwise "classic" stays.
- Q2, several sessions at once (a description, no pass rule: it puts a price on the options). Full
  replays with the rule Q1 leaves, traded instruments and the seven cloned pairs:
    London open alone (must equal K0) · London open + New York open · London open + New York open +
    Asia open · all eight sessions.
  Reported per bundle and per session inside it: fills, fills a week, mean R, day-clustered t,
  training and validation; and beside each session its result alone from addendum P, to show
  whether sessions get in each other's way (the positions one mode may hold on an instrument, the
  cooldown after a loss, the one waiting order). 2025-2026 is not read.
- What changes in the bot whatever the numbers say: the setting and its place on the Bot page, with
  every session labelled by what addendum P and Q2 measured. Nothing in the default, no profile.

### Addendum P — results (14 Dec 2026 20:12 +07, system clock)
Runs in .local/research/runs/p (tool: tools/replay/day_map.py; its output: day-map.txt). The default
settings reproduced the K0 file of 3 Dec byte for byte before the blocks were replayed (4,406
orders). While the blocks were running the replay tool was edited for addendum Q, and the three
processes started after that could not load it (the untuned pairs of A18, both groups of A21): they
wrote no orders. They were run again after a rebuild; on that build the default settings gave the
K0 file again and the A18 traded block gave the same file as the first run, byte for byte.
- **P2: none of the 40 cells passed, and none passed training.** No block of the day, on any
  instrument or on the four together, has a training mean above zero at p < 0.05, so the validation
  step had nothing to test (every cell enters Benjamini-Hochberg with p = 1). The spread and
  untuned-pair conditions were not reached. 2025-2026 was not read.
  The four instruments together, training / validation mean R (fills a week), and the seven untuned:
    A00 00:10-03:00  -0.029 / -0.005 (6.1)   untuned -0.057 (t -2.1) / -0.097 (t -2.3)
    A03 03:10-06:00  -0.049 / +0.042 (8.3)   untuned -0.057 (t -2.5) / -0.097 (t -2.7)   the control
    A06 06:10-09:00  -0.085 (t -2.3) / -0.038 (4.6)   untuned -0.099 (t -3.4) / -0.102 (t -2.2)
    A09 09:10-12:00  +0.003 / -0.013 (8.0)   untuned -0.039 / -0.100 (t -3.0)
    A12 12:10-15:00  -0.065 / -0.092 (3.5)   untuned -0.046 / -0.057
    A15 15:10-16:50  -0.055 / -0.098 (1.7)   untuned -0.038 / -0.188 (t -2.7)
    A18 18:10-21:00  -0.054 / -0.073 (3.5)   untuned -0.087 (t -2.7) / -0.117 (t -2.4)
    A21 21:10-24:00  -0.058 / -0.057 (5.8)   untuned -0.077 (t -2.7) / -0.095 (t -2.2)
  The control behaves as expected: A03 is -0.049 / +0.042 at 8.3 fills a week, the rule as it
  trades (K0) -0.031 / +0.051 at 9.3.
  Single cells with a positive training mean, none near p < 0.05 except one: USDJPY A00 +0.104R
  (p 0.066) with validation -0.081R; USDJPY A03 +0.074R (p 0.098); EURUSD A15 +0.077R on 100 fills.
  The one cell with validation p < 0.05, USDJPY A06 (+0.207R, p 0.039), lost 0.153R in training.
- What nine years can show: the SD of a trade is 1.17R; a cell of one instrument (median 338
  training fills) reaches p < 0.05 only above +0.10R a trade, a block of four above +0.05R. An edge
  smaller than that would not be seen; nothing of that size is there.
- 2018-2024 in one figure per block, four instruments (a description): A00 6.2 fills a week at
  -0.022R, A03 8.3 at -0.023R, A06 4.5 at -0.072R (t -2.3), A09 8.2 at -0.002R, A12 3.6 at -0.073R
  (t -2.0), A15 1.7 at -0.067R, A18 3.7 at -0.060R, A21 5.9 at -0.058R (t -2.1); the rule as it
  trades 9.2 at -0.008R. On the seven untuned pairs every block is negative (-0.05 to -0.10R).
- Per instrument, the blocks outside London that lost least over 2018-2024 (a description; none is
  distinguishable from zero): EURUSD A09 -0.004R (740 fills), A15 +0.039R (141 fills); GBPUSD A09
  -0.007R, A00 -0.011R; USDJPY A00 +0.044R (t 0.8), A09 +0.021R, A21 +0.009R; XAUUSD A09 -0.016R,
  A00 -0.022R. The block that costs least to add on every instrument is A09, the New York open:
  about 8 more fills a week at about 0R each, which is what London open itself makes.
- P1 (description): the Asian range traded later in the day, by instrument. 07:00-08:00 is the
  worst hour on EURUSD (-0.093 / -0.422R) and GBPUSD (-0.242 / -0.733R, t -3.3 in validation).
  USDJPY 11:00-16:50 stands out in training (+0.331R, t 2.9, 123 fills) and not in validation
  (+0.083R, 43 fills); it is one cut of sixteen and was not registered as a test.
- P0 stands as registered. The spread measured on the DEMO feed is no reason against any hour
  except the rollover (17:00 New York, 5-6 pips); gold was never quoted in the archive outside
  07:00-18:00 UTC, so its cost in the Asia sessions is unmeasured.
- **Decision as registered: the hours stay; nothing changes in the default.** Longer hours are
  offered as the owner's choice (addendum Q), each session with the figures above on it.

### Addendum Q — results (14 Dec 2026 20:30 +07, system clock)
Runs in .local/research/runs/q (tool: tools/replay/session_mix.py). `--sessions london` gave the K0
file order for order (4,406 orders, apart from the session name on each line) before Q1 and again
as the first bundle of Q2.
- **Q1: no rule replaces "classic".** Pre-London + London open + London midday, traded four,
  training / validation: classic 17.6 fills a week, -0.049R (sum -226.8R) / +0.017R (+31.1R).
  Against classic by fill day: first +2.4R (p 0.461) / -8.9R; last +21.2R (p 0.154) / -8.0R; both
  +36.5R (p 0.085) / -2.9R. None is higher at p < 0.05 in training and none is higher in
  validation, so the cloned pairs were not replayed for it. "Classic" stays.
- **A correction to the registration.** It says London open under "classic" trades exactly what it
  trades alone. It keeps its hours and its range, and it does not trade the same list: next to
  Pre-London and London midday it had 2,353 training fills against 2,414 alone (919 against 946 in
  validation), at -0.036R / +0.030R against -0.031R / +0.051R. The positions one mode may hold on
  an instrument, the cooldown after a loss, the duplicate guard and the one waiting order are shared
  by the sessions. The two neighbours of London are the worst case; see Q2 for sessions apart.
- **Q2: sessions that do not touch hardly get in each other's way, and the sum is what the parts
  say.** Traded four, training / validation (fills a week), and the seven untuned pairs:
    London open alone            -0.031R (9.3) / +0.051R (9.1)    untuned -0.036R / -0.085R (t -2.6)
    London + New York open       -0.016R (17.2) / +0.020R (17.6)  untuned -0.036R (t -2.2) / -0.092R (t -3.7)
    Asia + London + New York     -0.023R (20.5) / +0.001R (21.5)  untuned -0.045R (t -3.0) / -0.098R (t -4.2)
  Inside London + New York open, London has 2,392 / 938 fills (alone 2,414 / 946) at the same mean,
  New York open 2,090 / 899 (alone 2,090 / 902) at +0.000R / -0.012R (alone +0.003R / -0.013R);
  together -73.5R / +36.7R against -68.0R / +36.6R for the two alone added up. With Asia open as
  well: -122.9R / +2.8R against -117.6R / +6.0R; Asia open loses about 1% of its fills.
  Over 2018-2024 in one figure: London alone 9.2 fills a week, -26R in seven years; London + New
  York open 17.3 a week, -37R; Asia + London + New York 20.8 a week, -120R; Pre-London + London +
  London midday 17.5 a week, -196R. No bundle is distinguishable from zero on the traded four except
  the last in training (t -2.3); on the untuned pairs every bundle loses.
  All eight sessions (finished 20:42, added 20:42 +07): 38.6 / 40.2 fills a week, -0.042R (t -2.6,
  sum -423.3R) / -0.026R (t -1.0, -109.4R); untuned -0.051R (t -3.8) / -0.096R (t -4.5). The
  sessions alone, added up: 11,057 / 4,605 fills, -435.0R / -105.1R; together 9% fewer fills at
  the same sum. Pre-London gives up most (1,085 training fills against 1,584 alone: the half hour
  it yields to London open, 02:30-03:00, is where most of its breaks come), London open 5%
  (2,283 against 2,414). 2018-2024: 39 fills a week, -533R.
- **What changed in the bot, as registered:** the sessions are a setting of the loop
  (GOLD_INTRADAY_SESSIONS, the Bot page, `strategy.sessions` of a profile), London open alone by
  default, each session labelled with its own figures; overlap rule "classic". No default and no
  profile was changed. 2025-2026 was not read.

## Addendum R — registered 15 Dec 2026 10:51 +07 (system clock), before any of these numbers was computed
Reason: the owner (15 Dec) showed the open positions and the trade log and asked three things. (1)
Trades reach +1R and more and then close at the lock (+0.1R): can the bot keep more of the open
profit, with the AI deciding about stop and target at given moments (triggers) and not all the time,
which would cost too much; is letting a trade run to its target too risky; what do real traders do.
(2) A waiting order that crosses a session may have lost its reason with nobody looking at it. (3)
"Gold loses however it is traded: what should change?" And: go back over every trade since 8 Dec
and show whether the bot did well and what to improve.
Known before this: management on saved entries (E), nearer targets (F3, G), stale orders (H), the
wait cap (J), the hours (K, P, Q). Not tested before: a stop that follows a share of the best open
profit, a tighter trail near the target, an exit for a trade that does not move, a waiting order
cancelled when the market reaches its target first, and the day flat for intraday by a full replay
(E had it on saved entries only).
- R0, the live trades of 8-15 Dec (a description; nine positions and one waiting order as on the
  owner's screenshots, the ledger of the server is not readable from here). Prices from public
  5-minute bars (not the broker's), so levels are good to about a pip. Per trade: the best and the
  worst open result in R, the result, how far from the target at the best point, and what each
  variant of R1 would have closed it at. Nine trades carry no inference; nothing is decided on them.
- R1, management by the full replay (ta_replay.js --manage <name>, --modes intraday --sessions
  london --max-open 4, the four traded instruments, 2018-2024; 2025-2026 is not read). Everything
  else as the rule trades. Variants, fixed now:
    current          +1R: stop to entry +0.1R; from +1.5R the stop trails 0.75R behind the best price
    ratchet50        from +1R the stop is at entry + 50% of the best open profit, never moved back
                     (replaces lock and trail)
    ratchet50-early  the same from +0.5R
    near-target      current, and once the best price has covered 80% of the way to the target the
                     stop trails 0.25R behind the best price
    stall-6h         current, and a position whose stop is still its first one six hours after the
                     fill (it never showed +1R) is closed at the close of that bar
    day-flat         current, and an intraday position is closed at 16:50 New York on the day it was
                     opened (the scalp time exit, applied to intraday)
  `--manage current` must reproduce the K0 file (london, 4,406 orders) order for order before any
  variant is read. Compared with current: the R of each UTC fill day under the variant minus under
  current, over the days either has a fill; t = mean over its standard error, p one-sided from the
  normal distribution; training 2018-2022 and validation 2023-2024. A variant passes only if its
  daily result is higher with p < 0.05 in training and higher in validation; a variant that passes
  is then replayed on the seven cloned pairs and with --sessions london,new-york-open, and must not
  be lower there in both periods. Reported for every variant: fills, share closed in profit, mean R
  with its day-clustered t, sum of R, and the difference with its p. Also reported from the current
  run (a description): of the fills that showed +1R, the share that ended at the lock, at a trailed
  stop and at the target, and the mean open profit given back.
- R2, a waiting order and its target (swing, as live: --cancel-stale swing,position --max-wait
  swing=720 --max-open 4, 2018-2024). `target-first`: a waiting limit order is cancelled at the
  first bar in which the market has reached the order's target before the order filled, and that
  setup is not sent again at that level. Pass rule as R1 against the live rule. Reported as well
  (descriptions): the share of the fills that came after the target had been reached and their mean
  R; and the fills by whether they came in the session of the first proposal or a later one
  (Asia 17:00-02:30, London 02:30-08:00, New York 08:00-17:00 New York time), share and mean R.
- R3, gold (a description from the saved full replays, K0 for London open and the A09 run of
  addendum P for New York open): XAUUSD intraday by period, by year and by side, mean R with t, and
  its cost in R. One decision fixed now: gold leaves the default instruments only if its intraday
  mean is negative with t <= -2 in training and negative in validation. Otherwise it stays the
  owner's choice and the answer is what nine years say; the live gold trades (one closed and one
  open in the records I can read) are too few to say anything.
- R4, the AI at a trigger: not a test, and it cannot be one. The model has read the years the
  replay covers, so replaying its answers would be look-ahead, and nine years of calls are not
  affordable. Fixed now: it is built because the owner asked for it and is labelled unmeasured. It
  is asked only when a trigger fires; it may only take risk off (tighten a stop, close a position,
  cancel a waiting order), never widen a stop or move a target away; every answer is recorded with
  the trigger and with the levels the position had, so that the untouched path can be computed from
  the bars afterwards. Its first measurement is registered here: once 100 reviews have changed a
  trade, the R of what happened minus the R of the untouched path, mean and t; until then no claim
  about its effect is made. Which triggers exist is decided by R1 and R2 only in one way: a
  mechanical variant that passes becomes a rule of its own (no AI needed); the moments of the
  variants that do not pass stay as triggers, because that is where the open profit is at stake.

### Addendum R — results (15 Dec 2026 11:26 +07, system clock)
Checks before any variant was read. The regression (scalp 2024, `--scalp-flat off`): 335 fills,
+3.7R, as before. `--manage current --sessions london` against the K0 file of addendum K
(`runs/k/traded-150-420.jsonl`): 4,406 orders, no line differs on its 13 fields (the new fields
mfe, mae and session aside). Outputs: `.local/research/runs/r/` (`run.sh`, one trade file per
variant, `review-rules.txt`, `gold-r3.txt`, `lookback/`). Analysis: `tools/replay/review_rules.py`
and, for R3, `tools/replay/gold_by_session.py`.
One correction to the analysis script after its first print and before anything was concluded: the
replay stops following a trade on the bar that closes it, so a trade closed at its target carried a
best open result below its target; the script now counts the best result of a target exit as at
least the target. It moves trades between the rows of the "what became of a fill" description only;
no registered comparison uses it.
- **R1: no variant passes.** Intraday, London open, four instruments, `--max-open 4`, full replays.
  Mean R per fill (t by day) and sum, training / validation, then the registered comparison by fill
  day against `current` (variant minus current, one-sided p for "the variant is better"):

  | Variant | Fills | Closed in profit | Mean R (t) | Sum | Against current: total (p) |
  |---|---|---|---|---|---|
  | current | 2,414 / 945 | 50% / 52% | -0.031 (-1.2) / +0.051 (+1.1) | -74.8R / +48.5R | |
  | ratchet50 | 2,414 / 946 | 50% / 52% | -0.041 (-1.7) / +0.048 (+1.1) | -100.0R / +45.5R | -25.1R (0.909) / -3.0R (0.600) |
  | ratchet50-early | 2,418 / 946 | 65% / 68% | -0.046 (-2.6) / +0.014 (+0.5) | -111.9R / +12.9R | -37.1R (0.804) / -35.6R (0.887) |
  | near-target | 2,414 / 945 | 50% / 52% | -0.027 (-1.1) / +0.046 (+1.0) | -66.0R / +43.6R | +8.8R (0.224) / -4.9R (0.751) |
  | stall-6h | 2,425 / 946 | 49% / 51% | -0.045 (-2.0) / +0.030 (+0.7) | -109.4R / +28.6R | -34.6R (0.886) / -19.9R (0.856) |
  | day-flat | 2,425 / 946 | 50% / 51% | -0.031 (-1.3) / +0.050 (+1.1) | -75.7R / +46.9R | -0.9R (0.516) / -1.6R (0.547) |

  None is higher in training at p < 0.05; none is higher in validation at all. The stop that follows
  half of the best open profit from +0.5R closes 65-68% of the trades in profit and makes 37R less
  in the training years and 36R less in validation: more green trades, less money, the result of
  addenda F and G once more. No variant went on to the cloned pairs or to a second session.
- **The current rule, by the best open result a fill showed** (a description; training, then
  validation):

  | Best open result | Share of fills | How it ended | Mean R | Given back from the best point |
  |---|---|---|---|---|
  | under +0.5R | 35% / 32% | first stop | -1.04 / -1.04 | 1.23R |
  | +0.5R to +1R | 16% / 16% | first stop | -1.04 / -1.04 | 1.78R / 1.77R |
  | +1R to +1.5R | 17% / 16% | the lock (entry +0.1R) | +0.06 / +0.06 | 1.15R / 1.16R |
  | +1.5R and more | 33% / 36% | target 55% / 61%, trailed stop 45% / 39% | +1.45 / +1.50 | 0.40R / 0.36R |

  50% / 52% of the fills show +1R. Of those, 33% / 30% close at the lock, 30% / 27% at a trailed
  stop and 37% / 43% at the target; together +0.99R / +1.07R a trade. The fills whose best was
  +0.6R to +1R are 12% of all fills in both periods (289 and 113) and lose 1.04R each: under the
  rule a trade that has not shown +1R can end nowhere but at its first stop. The open profit that is
  given back is real and it is large; R1 says that no fixed rule tried here takes it without losing
  more on the trades that go on.
- **R2: `target-first` does not pass, because it changes nothing.** Swing, live rules, three pairs:
  the live rule +0.046R (n 818, t +0.8) / -0.076R (n 316, t -0.8), sum +37.4R / -24.0R; with
  `target-first` the same fills to the last one (0 fill days differ, p 0.500 in both periods). 76
  waiting orders were cancelled by it in seven years. In the live-rule run 533 order records had
  their target reached while they waited and none of them filled afterwards (0 of 1,134 fills).
  A swing limit order whose target the market has reached is already dead under the live rules (the
  rule stops proposing it and the stale-order cancel of addendum H takes it away).
- **A fill in a later session is not worse** (a description). 86% / 88% of the swing fills come in
  the session in which the setup was first proposed (+0.037R, t +0.7 / -0.085R, t -0.9); the fills
  in a later session are 115 and 39 trades at +0.097R (t +0.8) / -0.010R (t -0.1). Nothing here
  says that an order that crosses a session should be cancelled by rule.
- **R3: gold stays the owner's choice; by the registered rule it does not leave.** XAUUSD intraday,
  London open (K0): -0.065R (n 539, t -1.3) in training, -0.068R (n 220, t -0.9) in validation,
  -50.0R over the seven years, negative in five of them (2018 -6.3R, 2019 -20.1R, 2020 +3.2R, 2021
  -4.2R, 2022 -7.8R, 2023 -16.4R, 2024 +1.5R). The rule needed t <= -2 in training: not met. It is
  the only one of the four instruments that is negative in both periods (EURUSD -0.094R, t -2.2 /
  +0.097R; GBPUSD -0.035R / +0.111R; USDJPY +0.113R, t +2.0 / +0.037R). By side: buys -0.189R
  (n 295, t -3.0) / -0.054R (n 141, t -0.5), sells +0.084R (n 244, t +1.1) / -0.091R (n 79, t -0.7).
  New York open (the A09 run of addendum P): -0.021R (n 553, t -0.4) / -0.005R (n 238, t -0.1);
  there the sells are the weaker side (-0.091R / -0.149R) and the buys +0.034R / +0.106R, so the
  sides do not agree between the two sessions and neither is a finding. Cost: 0.041R a trade at the
  London open and 0.034R at the New York open (spread 0.15 plus the commission on a median stop of
  $6.88 and $8.64); before costs gold makes -0.025R and +0.017R a trade. The live gold trades in
  the records readable here are one closed (27 Nov, a buy, -$248.03) and one open: no inference.
  What differs on the live trade is its size: a stop of $30.55 is 4.4 times the replay's median
  ($6.88; 90th percentile $11.64), and at the minimum lot of 0.01 it is $30.55 of risk, whatever
  the profile's amount per trade is meant to be.
- **R0: the trades of 8-15 Dec** (public 5-minute bars; EURUSD differed from the broker by up to
  about 4 pips in Asian hours; gold is the futures price less a fixed 20.9, fitted on two known
  prices, because no public spot series was at hand). Five closed, all in profit, +3.55R together;
  four open. Best open result / result: T1 EURUSD sell +1.07R / +0.10R (lock); T2 GBPUSD buy
  +1.69R / +0.77R (trail); T3 GBPUSD sell +2.01R / +1.78R (target); T4 GBPUSD sell +1.64R / +0.84R
  (trail); T5 USDJPY buy +1.37R / +0.06R (lock, closed 17:20 New York while the public price never
  came back to the lock: the rollover spread is the likely cause); open at the time of the
  screenshots: T6 EURUSD sell +1.02R (best +1.16R), T7 EURUSD sell +0.26R, T8 GBPUSD sell +0.76R
  (best +0.94R), T9 XAUUSD sell -0.72R (best +0.66R, worst -0.93R). With stop and target only and
  no management the same five would have been -1.00R, -1.00R, +1.78R, +1.80R and still open at
  +0.54R: the lock and the trail saved two full losses and cost one target. On these five the
  management did what it is there for; five trades prove nothing either way.
- **R4: built, unmeasured.** No mechanical variant passed, so by the registered rule every one of
  those moments stays a trigger. "Trade review" (`src/gold/domain/trade-review.ts`,
  `GOLD_TRADE_REVIEW` = off | advise | act, default act at the owner's request). Fixed while it was
  built, for the measurement to come: triggers of a position: 0.3R from an unmoved first stop;
  Friday from 16:00 New York; an intraday trade still open at 16:30 New York (Monday to Thursday);
  80% of the way to the target; half of the best open result given back, from a best of +0.6R, once
  per whole R of the best; +1R shown; six hours (intraday) or 72 hours (swing) without +1R; the
  rule proposing the other side on the instrument within the last ten minutes. Triggers of a
  waiting limit order: the market at its target first; the price within a quarter of the stop
  distance of the entry for a setup at least an hour old; a new session. Each trigger once, at most
  five reviews a trade, eight a UTC day by default, one question at a time; the lock and the trail
  run first and never wait for an answer. The answer may tighten a stop (more protective than the
  one held, at least 0.25R from the price), close the position or cancel the order; anything else
  is refused and recorded. A review counts against the month's AI call cap and not the day's.
  Every review is stored on the order record with the price, the open and best result, and the
  stop and target the trade had. The first measurement stays as registered: after 100 reviews that
  changed a trade, the R of what happened minus the R of the untouched path, mean and t.
- **Outside evidence** (collected by a research agent, sources opened unless marked; notes in
  `.local/research/notes/trade-management-evidence.md`): Kaminski & Lo (2014): under a random walk
  "the stopping premium is always negative", with enough momentum a stop can raise the return; Dai et
  al. (2021): trailing stops have "inferior mean returns to a mean-variance optimal benchmark" and
  lessen downside risk; Imkeller & Rogers: "little
  difference between using a fixed or rising lower stop"; a vendor's break-even study on 490
  futures trades: no arming level changed the result beyond noise, drawdown fell at every level;
  the Turtle rules name early profit-taking a common mistake of breakout systems. No source
  measured an LLM managing open trades against a mechanical rule; the look-ahead papers
  (Lopez-Lira, Tang & Zhu 2025; Sarkar & Vafa 2024) are the reason R4 cannot be replayed.
- **Decisions.** No rule value changes: the lock at +1R and the trail from +1.5R stay. No new
  cancel rule for waiting orders. Gold is not removed. The trade review is added, on by default,
  labelled unmeasured in the code, in the settings and in the dashboard.

## Addendum S — registered 15 Dec 2026 12:05 +07 (system clock), before any of these numbers was computed
Reason: the owner (15 Dec, after the gold sell of 14 Dec was closed by a trade review at -0.83R,
-$25.07): "research for real why our gold still always loses, and improve it". What they see is the
live record: that trade and a gold buy of 27 Nov (-$248.03 under another risk setting).
Known before this, so not blind: gold by session, side and year for 2018-2024 (R3: London open
-0.065R / -0.068R, New York open -0.021R / -0.005R; buys lose at the London open, sells at the New
York open); the rule on eight blocks of the day (P: none passed on gold); the fix-to-fix flows
(clockx gold-overnight and gold-day, registered 29 Nov); daily channel breakout and momentum on gold
(dtrend, tsmom); a wider stop (L); the EMA200(1h) filter (M); management on the four instruments
pooled at the London open (R1); the published evidence (notes/gold-evidence.md: an opening-range
breakout study with 225 pre-registered cells on nine futures including gold, none survived costs;
5-minute technical rules on gold "illusory" out of sample). Never read before: gold's trades by how
they end, gold by the trend of its daily closes, the management variants on gold alone, and gold by
side in 2025-2026.
- S0, descriptions (no pass rule; nothing is decided on them):
  a. How the rule's gold trades end next to the three pairs (saved full replays K0 and A09,
     2018-2024, by period): the share stopped on the first stop without having shown +0.5R, the
     share that showed +1R, the share closed at the target, the mean best open result, the median
     hours held, and the fills still open at 17:00 New York of their fill day with their mean R.
  b. Gold's own drift by part of the New York day in the broker's 5-minute bars, per year: the mean
     log return of Asia (18:05-02:30), the London morning (02:30-08:00) and New York (08:00-16:55),
     with t over days. Is the flow of the published work (F1-F3) in these bars, and in which years.
  c. The gold stop of the replay by year, in dollars and as a share of the price, next to the live
     trade's (the minimum lot is 0.01, so the stop in dollars is the money at risk).
  d. The live gold trades within reach: the local copy of the ledger and what the owner pasted.
  e. What the live bot does to a gold trade that the replay does not (read from the code, no
     statistics): the companion check, the AI check, the risk budget at the minimum lot, the trade
     review.
- S1, tests by the full replay: `ta_replay.js --modes intraday --symbols XAUUSD --sessions
  london,new-york-open --max-open 4`, everything else as the rule trades. Baseline G0 = no option.
  Before any variant is read, G0 run with `--sessions london` alone must give the gold orders of the
  K0 file order for order (the new options change nothing when they are absent), and the regression
  check of the replay must hold (scalp 2024, --scalp-flat off: 335 fills, +3.7R).
  a. `day-trend-20`, `day-trend-60` (new option `--day-trend XAUUSD=<n>`): a gold break is traded
     only on the side of the change of the broker's daily close over the last n finished daily bars
     (a bar is finished 24 hours after its open; no change known = not traded). A break against it
     is a round without a proposal. Reason: the one filter of this family the nine years supported
     is the side of the trend (EMA200(1h), addendum M), and gold is among the futures with
     time-series momentum (F9). 2018-2024; two comparisons.
  b. The five management variants of R1 on gold alone, both sessions (`--manage ratchet50 |
     ratchet50-early | near-target | stall-6h | day-flat`): R1 read them pooled over four
     instruments at the London open only. 2018-2024; five comparisons.
  c. `with-flow` (new option `--only-side XAUUSD.london=sell,XAUUSD.new-york-open=buy`): at the
     London open only sells, at the New York open only buys. NOT blind on 2018-2024: the sides are
     the ones R3 found less bad there. Its judge is therefore one run on 1 Jan 2025 - 27 Nov 2026
     (the spent years; one run for this one fixed variant, and not blind either: gold's rise in
     2025-2026 is known and favours buys, so a London open without buys is expected to do badly).
     The 2018-2024 figures by full replay are reported next to it. One comparison.
  Compared with G0 as in R1: the R of each UTC fill day under the variant minus under G0, over the
  days either has a fill; t = mean over its standard error; p one-sided from the normal distribution;
  training 2018-2022, validation 2023-2024. Pass (a, b): higher than G0 with p < 0.05 in training,
  higher in validation, and the variant's own mean R above zero in validation. Pass (c): higher than
  G0 with p < 0.05 on 2025-2026 and its own mean R above zero there. Eight comparisons: with no real
  effect anywhere, the chance that at least one passes training by luck is 34%, and the validation
  conditions cut that further; a pass is reported with this number. A variant of (a) or (b) that
  passes is then run once on 2025-2026 (labelled not blind) and must not be lower than G0 there.
  Reported for G0 and every variant: fills, the share closed in profit, mean R with its
  day-clustered t, the sum of R, and the difference with its p; for G0 also 2025 and 2026 by session
  and side, as a description of spent years.
- Decisions fixed now. A variant that passes all of its conditions is built into the bot for gold as
  a setting, on by default, with tests. If none passes, no rule of the bot changes on the strength of
  this addendum, gold stays the owner's choice as R3 left it, and the owner is told which choices
  there are with their measured sizes (gold off, gold in one session only), none of them called an
  improvement that was measured. More green trades is not more profit; a description is not a test.

### Addendum S — results of S0 and S1 (15 Dec 2026 12:14 +07, system clock)
Checks before any variant was read: the regression (scalp 2024, --scalp-flat off: 335 fills, +3.7R)
and `--sessions london` without the new options against the K0 file (960 gold orders, no line
differs). Replays in `.local/research/runs/s/` (run.sh, one .jsonl and one .txt per run,
gold-why.txt); analysis `tools/replay/gold_why.py`. Two notes on the registration: the daily file
the replay reads goes back to 1998, so "no change known" never happened; and in S0a the pairs are
shown at the London open only and gold's New York figures come from G0, because the saved A09 replay
predates the best-open-result field.
- **G0, the rule as it trades on gold.** Training -0.048R a trade (n 1,089, t -1.3, -52.7R): London
  open -0.070R, New York open -0.028R. Validation -0.037R (n 457, t -0.7, -16.8R): -0.068R and
  -0.008R. By year, both sessions: 2018 -17.7R, 2019 -25.5R, 2020 -3.2R, 2021 -8.2R, 2022 +1.8R,
  2023 -20.4R, 2024 +5.5R; the spent years (a description) 2025 +7.4R, 2026 +27.3R, together
  +0.091R a trade (n 383, t +1.4).
- **S1a, the side of the daily trend.** `day-trend-20`: +41.2R against G0 in training (p 0.046),
  -8.5R in validation: does not pass. `day-trend-60`: **+70.9R in training (845 days, t +2.80,
  p 0.003), +18.4R in validation (t +1.18, p 0.119)**; its own mean +0.028R (n 655) and +0.006R
  (n 278). It passes training and validation. Its registered run on 2025-2026: G0 +34.7R (n 383,
  +0.091R a trade), the variant +31.4R (n 247, +0.127R a trade), **-3.3R against G0** over 310 days
  (t -0.24, p 0.594): 2025 +8.2R, 2026 -11.5R; London open -14.9R, New York open +11.6R. The last
  condition was "not lower than G0 there": it is lower. **It does not pass all of its conditions.**
  By year it is above G0 in seven of the nine (not 2021, -0.4R, nor 2026).
- **S1b, management on gold alone.** Against G0 in training / validation: ratchet50 +5.6R (p 0.345)
  / -4.7R; ratchet50-early -11.2R / +3.0R (64% and 65% of its trades close in profit, at -0.058R
  and -0.030R a trade); near-target -10.0R / +3.0R; stall-6h 0.0R / +8.2R; day-flat +2.4R / -0.3R.
  **None passes.**
- **S1c, with-flow** (London open sells only, New York open buys only; not blind on 2018-2024, where
  it is +81.0R, p 0.001, and +22.0R, p 0.110, with its own mean +0.051R and +0.033R). Its judge,
  2025-2026: G0 +0.091R a trade (n 383), with-flow +0.209R (n 198, t +2.3), **+6.7R against G0**
  over 311 days (t +0.42, p 0.337). **Does not pass** (p < 0.05 was required). The sides it leaves
  out made -3.9R in those two years (187 trades), against -101R in 2018-2024: the pattern weakened.
- **S0a, how the trades end.** Gold ends like the pairs. London open, training / validation: stopped
  on the first stop without having shown +0.5R 36% / 34% (the pairs 30-37%); showed +1R 50% / 46%
  (48-56%); closed at the target 17% / 19% (16-26%); mean best open result +0.98R (+0.96R to
  +1.12R); held 5 hours (median). At the New York open gold is held 14 hours (median) and 61% / 60%
  of the fills are still open at 17:00 New York, those at +0.157R / +0.169R.
- **S0b, gold by part of the day** (mean log return a day, basis points). 2018-2022: Asia +0.19
  (t 0.2), London morning +0.02 (t 0.0), New York +0.29 (t 0.2): no drift in any part. 2023-2024:
  Asia +4.21 (t 2.8), London morning +1.03, New York +0.16. 2025-2026: Asia +3.90, London morning
  +2.48, New York -4.72 (t -1.1; the New York hours of 2026 sum to -36%). The flow of the published
  work is not in 2018-2022 and no period has a falling London morning: the loss of the buys at the
  London open is not a drift of the session.
- **S0c, the stop.** Median gold stop by year: $4.25 (2018), $4.37, $9.80, $8.10, $8.45, $7.77,
  $10.35 (2024), $17.68 (2025), $34.79 (2026, 90th percentile $53.72); 0.34% of the price in 2018,
  0.78% in 2026. At the minimum lot of 0.01 that is the money at risk.
- **S0d, the live record.** The local copy of the ledger has 20 gold trades (6 Aug - 27 Nov 2026):
  7 in profit, net -$707.35. Eighteen have no order record of the bot (lots up to 1.00; two buys of
  26 Aug lost $736.13 and $790.07). The bot's own: a sell of 30 Oct, +$9.60, and a buy of 27 Nov,
  -$248.03 (0.06 lot, stopped). On the server: the sell of 14 Dec, closed by a trade review at
  -0.83R, -$25.07. Three trades of the rule carry no inference.
- **S0e, what the live bot does to gold that the replay does not** (read from the code): the
  companion check (DXY, US 10-year, VIX, USDJPY: a veto at a score of -2 against the side, half size
  and one point less at -1); the AI check; the risk budget (gold cannot go below 0.01 lot, so at a
  $30 budget with the 1.2 tolerance a gold trade whose stop is over $36 is skipped, about half of
  the 2026 fills, and one that is taken risks its whole stop in dollars); the trade review. None of
  the four is measured.
- **Decision, as fixed beforehand.** Nothing passed all of its conditions: no rule of the bot
  changes on the strength of S1, and gold stays the owner's choice.

### Addendum S2 — registered 15 Dec 2026 12:15 +07 (system clock), after S1 was read and before any of these runs
Reason: `day-trend-60` passed training and validation and failed its last condition by 3.3R. Two
things tell whether it is a property of trading on the side of the daily trend or one lucky lookback
on one instrument. Neither can change the decision of S1; 2025-2026 is not read here.
- S2a, the lookback (gold, 2018-2024, as S1): `--day-trend XAUUSD=<n>` for n = 40, 90, 120 and 250,
  each against G0 by fill day. A description: the variant stays 60 whatever these say.
- S2b, other instruments (2018-2024, `--sessions london,new-york-open --max-open 4`): the three
  traded pairs (EURUSD, GBPUSD, USDJPY) with and without `--day-trend <pair>=60` on each, and the
  seven untuned pairs (AUDUSD, NZDUSD, USDCAD, USDCHF, EURGBP, EURJPY, GBPJPY, cloned as in addendum
  P) the same way. Against their own baseline by fill day, pooled and per instrument.
- What S2 decides, fixed now: only whether the filter is built as a setting that is **off by
  default** (a choice for the owner, labelled with these numbers and with the failed condition of
  S1). It is built if (i) at least three of the four other lookbacks are higher than G0 in both
  periods and (ii) the three traded pairs pooled are not lower than their baseline in both periods.
  The untuned pairs are reported and are not part of the condition. Otherwise the filter is
  reported and not built.

### Addendum S2 — results (15 Dec 2026 12:25 +07, system clock)
Runs in `.local/research/runs/s/` (run2.sh; day-trend-40/90/120/250, pairs-g0, pairs-trend-60,
untuned-g0, untuned-trend-60), the same analysis (`gold_why.py`, sections S2a and S2b).
- **S2a, the lookback on gold.** Against G0 in training / validation: 40 days +53.6R (p 0.017) /
  +5.4R; 60 days +70.9R (p 0.003) / +18.4R; 90 days +63.0R (p 0.007) / +21.3R (p 0.089); 120 days
  +55.2R (p 0.021) / +33.4R (p 0.016); 250 days +47.5R (p 0.045) / +13.0R. **All four other
  lookbacks are higher than G0 in both periods**; only 20 days is not (validation -8.5R). The
  variant's own mean stays near zero at every lookback (-0.041R to +0.062R in validation).
- **S2b, the three traded pairs** (60 days on each, both sessions): pooled +97.0R against their
  baseline in training (1,197 days, t +2.09, p 0.018) and +13.1R in validation (p 0.351); a trade
  makes +0.039R instead of -0.006R, and +0.084R instead of +0.037R. EURUSD +50.0R / +3.7R, GBPUSD
  +34.7R / +23.8R, USDJPY +12.2R / -14.4R. **Not lower in either period.**
- **The seven untuned pairs** (reported, not part of the condition): pooled +76.5R (p 0.195) and
  +106.0R (p 0.028), but a trade makes -0.048R instead of -0.036R and -0.106R instead of -0.092R.
  There the filter picks no better trades: it takes 44% of them away from a rule that loses, so
  less is lost. On gold and on the three traded pairs the mean of a trade rises as well.
- **Decision, as fixed beforehand.** Both conditions hold, so the filter is built as a setting,
  **off by default** (`GOLD_DAY_TREND`, e.g. `XAUUSD=60`): the owner's choice. What stands against
  switching it on is the last condition of S1 (2025-2026: 3.3R less than the rule on gold, with a
  higher mean and a third fewer trades); what stands for it is training, validation, four other
  lookbacks and the three pairs. It takes four trades in ten away and what is left makes about
  zero on gold: it removes a loss, it is not an edge. Nothing else of the bot changes.

### Addendum S — what was built (15 Dec 2026 12:44 +07, system clock)
- **The setting.** `GOLD_DAY_TREND` (`off` by default; `XAUUSD=60`, several instruments
  comma-separated, 5-250 days), `day_trend` of the settings, "Day trend" on the Bot page. It is the
  rule of S1a/S2 as registered: an intraday proposal is traded only on the side of the change of
  the daily close over that many finished daily bars; the other side, a change of zero, and a trend
  that is not known (too few bars, or the broker did not answer) are a round without a proposal.
  Not part of a risk profile; no profile, mode, instrument or default changed.
- **One function for the bot and the replay.** `src/gold/domain/day-trend.ts` (`dayTrendSide`) is
  what `ta_replay.js --day-trend` now calls; as in the bot it holds for intraday only. Checked
  before anything else was written down: the replay of gold's whole history with
  `--day-trend XAUUSD=60` against `day-trend-60-full.jsonl` of S1 (1,222 orders, the files are
  identical, and so is the printed report), and the regression (scalp 2024, `--scalp-flat off`:
  335 fills, +3.7R).
- **What the bot does that the replay does not.** The bot reads the daily bars from the broker and
  keeps them until the running bar ends (at most six hours); the replay reads the daily file. A
  round in which the broker gives no daily bars is not traded, which the replay never meets. The AI
  check runs after the filter in the bot and is not in the replay.
- **No new comparison was run for this.** The count of registered comparisons stays as it was after
  S2.

### Addendum S — the default (15 Dec 2026 13:58 +07, system clock)
- **Not a registered comparison and not a result.** After reading the results the owner asked for a
  default for the day-trend setting, and for the best value. The verdict of S1 stands: the filter
  failed its last condition (2025-2026: 3.3R less than the rule on gold) and by the plan no default
  changed. The default below is the owner's choice, recorded here so that nobody reads it later as
  a pass.
- **What changed.** `RULE_DEFAULTS.day_trend` is `XAUUSD=60` (was `off`). No `GOLD_DAY_TREND`, a
  blank one and one that cannot be read are that default; only `off` switches the rule off, and
  what the Bot page saves comes before the environment. The settings report it as
  `day_trend_default`.
- **Why 60 days, from the runs of S1 and S2 only (no new run).** The lookback fixed before S1; the
  highest of the six in training (+70.9R; 90 days +63.0R, 120 days +55.2R, 40 days +53.6R, 250 days
  +47.5R, 20 days +41.2R) and higher than the rule in validation (+18.4R). Training and validation
  together: 60 days +89.3R, 120 days +88.6R, 90 days +84.3R. Those three cannot be told apart, and
  taking 120 days for its validation figure (+33.4R) would be a choice made on validation. 60 days
  is the only lookback that had a run on 2025-2026.
- **The pairs are not in the default.** S2 read them as a check of the gold result (pooled not
  lower in either period: held); nothing was registered to decide for them, and USDJPY alone was
  lower in validation (-14.4R).
- **The replay.** `ta_replay.js` applies the rule only with `--day-trend`; from now on a replay of
  intraday gold "as the bot trades" needs `--day-trend XAUUSD=60`, and the earlier runs are
  repeated without it. The count of registered comparisons stays as it was after S2.

## Addendum T — registered 16 Dec 2026 15:16 +07 (system clock), before any of these numbers was computed
Reason: the owner (16 Dec, a screenshot of the open positions at about 15:08 Bangkok) showed a waiting
EURUSD SELL LIMIT, 0.02 lot, entry 1.08397, stop 1.09150, target 1.06060, sent 09:02:26 Bangkok
(02:02:26 UTC), with the market at 1.07352: 104.5 pips from the entry, which is 1.39 times the
order's stop distance of 75.3 pips, six hours after it was sent. The questions: why was it not
reviewed, is an order this far away hard to fill, has the thesis changed, since when has it been
open and is that long or normal; and "research for real how people do it, which way is best, no
guessing".
Known before this: an order the rule no longer proposes (H), how long a setup may wait (J: 12 h),
a waiting order whose target is reached first and the session of the fill (R2). Not measured
before: how far the market is from a waiting order.
Outside evidence read before the variants were fixed (16 Dec; nothing of the replay was computed):
Lo, MacKinlay and Zhang (2002, JFE 65) find execution times "very sensitive to limit price" and
not to size, and that hypothetical executions built from first-passage times "are very poor
proxies for actual limit-order executions" (stocks; here the fills are simulated on bars, as in
every replay of this plan). Hollifield, Miller and Sandas: the share filled and the speed fall with
the distance from the quotes. Liu (2009, JFM 12) and the survey of Parlour and Seppi (2008) name
the two risks of a resting order: non-execution (the market leaves) and the free option (it fills
after the news changed its value, when nobody was watching); the remedy there is monitoring and
cancelling. Practitioner sources found give a time limit in bars (5, 12, 15 in platform examples)
or "cancel when the setup no longer qualifies"; none gives a measured distance rule.
- T0, the order (a description from the code and the screenshot; the server's records are not
  readable from here): which mode it is, when the bot takes it away by itself, which review
  triggers exist for a waiting order and which of them its facts meet.
- T1, distance and the fill (a description; the saved replay of the swing rule as it trades live,
  .local/research/runs/r/swing-live.jsonl: EURUSD, GBPUSD, USDJPY, 2018-2024, --max-open 4
  --cancel-stale swing,position --max-wait swing=720, with the broker's 5-minute bars). A setup =
  the LIMIT orders of one symbol with the same first proposal (setupTs), side and entry. At every
  whole hour h = 1..11 after the first proposal at which the setup is still waiting, the distance
  d = how far the last 5-minute close is from the entry on the side the order waits on, in the
  order's stop distances. Reported by h (1-2, 3-5, 6-8, 9-11) and d (under 0.25, 0.25-0.5, 0.5-1,
  1-1.5, 1.5 and more): the number of setup-hours and the share of them whose setup fills later;
  training 2018-2022 and validation 2023-2024 apart and together. The owner's order is the cell
  h 6-8, d 1-1.5. And for the fills: mean R with a day-clustered t by the largest d seen at a
  whole hour before the fill (same classes; a fill before the first whole hour is "under 1 h").
- T2, a distance rule by the full replay (ta_replay.js --drop-far swing=<X>, otherwise as
  swing-live). At a round, a setup whose LIMIT entry is more than X stop distances (the rule's
  entry to the rule's stop) from the last close is dropped: its order is cancelled and it is not
  sent again for as long as the rule keeps proposing that setup (the mechanism of the wait cap).
  X fixed now: 1.0 and 1.5. Without the option the tool must reproduce swing-live.jsonl order for
  order before a variant is read. Compared with the live rule as in R1/R2: the R of each UTC fill
  day under the variant minus under the live rule, over the days either has a fill, t = mean over
  its standard error, p one-sided from the normal distribution. A variant passes only if its daily
  result is higher with p < 0.05 in training and higher in validation. Reported for each: orders
  dropped, fills, mean R with its day-clustered t, sum of R, the difference with its p.
  (Putting the order back when the market comes near again is not a variant: a limit order fills
  the same whether it rested or was re-sent in time, so it differs from the live rule only by the
  hour between two rounds.)
- Decisions fixed now. Nothing changes in the bot unless a T2 variant passes; a variant that
  passes is then replayed on the seven cloned pairs and must not be lower there in both periods
  before it becomes a setting. If none passes, the answer to "which way is best" is the list of
  what has been measured (H, J, R2, T) with its figures, and the order is left to the rules it
  already has. A "far from the price" trigger for the trade review is not a test and cannot be
  one (R4); whether to add it is the owner's choice and it stays unmeasured.
- Not read: 2025-2026.

### Addendum T — results (16 Dec 2026 15:20 +07, system clock)
Registered 15:16; the replays were written 15:17:12 (live rule), 15:17:38 (X = 1.0) and 15:18:00
(X = 1.5) by .local/research/runs/t/progress.log; analysis tools/replay/far_orders.py, output
runs/t/far-orders.txt. The tool without the option reproduced the swing-live file of addendum R
order for order (17,967 orders, cmp).
- T0, the order. A swing order: a LIMIT at a pullback level, sent 02:02:26 UTC, two minutes after
  an hourly swing round (rounds start 20 seconds after the hour; a position round does not run
  before minute 10 of its hour, 22 UTC by default). Its target is 3.1 times its stop distance, not
  the rule's 2.2: a level was changed after the rule, which the AI check may do in assist mode
  (entry, stop and target); the order record on the server says which. What takes it away without
  anyone: (1) every hourly round in which the rule proposes nothing or the other side (stale
  cancel, H); (2) the wait cap of 12 hours from the setup's first proposal, also set as the order's
  expiry at the broker (J), so about 14:00 UTC = 21:00 Bangkok at the latest if the server runs the
  defaults; (3) a trade review that answers CANCEL. Review triggers of a waiting order
  (domain/trade-review.ts): the market reached its target first (no: 1.06060 against 1.07352); the
  price within a quarter of the stop distance of the entry, at least an hour after the setup was
  found (no: 104.5 pips against 18.8); another session than the one it was set in (yes: set in the
  Asia block, London began 02:30 New York = 07:30 UTC = 14:30 Bangkok). Distance from the price is
  not a trigger. So one review was due from 14:30 Bangkok on. Whether it was asked is on the server
  only: a KEEP answer is an info line in the activity log and a line in the order's record, nothing
  on the open-positions table; it is not asked while the day's 8 reviews or the month's AI calls
  are used up, or while another question is out. Not verified from here.
- T1, distance and the fill (training / validation). LIMIT setups: 1,445 / 647, of which 165 (11%)
  / 59 (9%) filled. Still waiting after 6 hours: 63% / 63%; of the setups that fill, 70% / 68% have
  filled by then, 96% / 92% by 11 hours. Share of setup-hours whose setup fills later, by distance
  (both periods together), at hour 1-2 / 3-5 / 6-8 / 9-11: under 0.25 stop distances 18 / 18 / 22 /
  18%; 0.25-0.5: 13 / 13 / 9 / 3%; 0.5-1: 5 / 4 / 2 / 0%; 1-1.5: 1 / 1 / 1 / 0%; 1.5 and more: 0%
  at every hour (1,182 setup-hours, none). The owner's cell (hour 6-8, 1-1.5): 3 of 344 setup-hours
  in training and 1 of 154 in validation. By setup: of the setups seen at a whole hour 1.0 stop
  distances or more from the entry, 1 of 330 / 2 of 161 filled later; of those seen 1.5 or more
  away, 0 of 118 / 0 of 58. The fills by the largest distance seen before them: within the first
  hour +0.211R (n 49, t 1.0) / -0.176R (n 22); under 0.25: +0.494R (n 23, t 1.7) / +0.319R (n 5);
  0.25-0.5: +0.135R (n 52) / +0.137R (n 14); 0.5-1: -0.078R (n 40) / +0.095R (n 16); 1-1.5: one
  fill / two fills (both lost). No class differs from zero.
- T2, the distance rule. Live rule: 818 fills +0.046R (t 0.8), +37.4R / 316 fills -0.076R
  (t -0.8), -24.0R. X = 1.0: 275 waiting orders cancelled, 817 fills +35.2R / 314 fills -22.0R;
  against live -2.1R over 463 fill days (3 differ, p 0.80) / +2.0R over 176 (2 differ, p 0.08):
  does not pass. X = 1.5: 66 cancelled, 817 fills +35.2R / 316 fills -24.0R; -2.1R (1 day differs,
  p 0.84) / 0.0R (none differs): does not pass.
- Verdict, by the decisions fixed before the runs: nothing changes in the bot. An order this far
  from the price almost never fills in the hours it has left (about 1 setup-hour in 100; 3 setups
  of 491 in seven years), so it is neither a risk nor a chance worth a rule: cancelling it changes
  3 to 5 fills in seven years and no total. "Which way is best" for a waiting order, by what has
  been measured (H, J, R2, T): the one cancel with a reason of its own is the rule looking again
  every hour; a time cap, a target-first cancel, a session rule and a distance rule each leave the
  result where it was. 2025-2026 not read.
- Limits: fills are simulated on 5-minute bars (Lo, MacKinlay and Zhang: hypothetical fills are
  poor proxies of real ones, measured on stocks); three pairs, seven years; a waiting order's cost
  in a profile with a cap on open trades (it holds a slot, addendum L) is not part of this; the
  one live order is not evidence either way.

### Addendum T, part 3 — registered 16 Dec 2026 16:39 +07 (system clock), before any of these numbers was computed
Reason: the owner, on reading the results above (16 Dec, about 16:35): the order is only taken away
by the 12-hour cap, at about 21:00 Bangkok, and that is "too long: when it has no chance it has to
be part of the review, taken off with a real reason". By the decisions of T a "far from the price"
trigger was the owner's choice; the owner has now made it. It is built as a choice, not as a pass:
T2 stands (cancelling such orders changes no total).
- What is built. A fourth moment for a waiting LIMIT order in the trade review, "out of reach": the
  price is X stop distances or more from the entry on the side the order waits on, at least one
  hour after the setup was found. It is decided by the record below and not by a question to the
  AI: the answer is CANCEL with the measured figures as its reason, so it costs no AI call, does
  not wait for a free question and does not depend on the day's cap of reviews. It follows the
  review setting (off: nothing; advise: recorded, nothing changed; act: cancelled, and the setup
  is not sent again while the rule keeps proposing it, the mechanism every review cancel has).
  Swing only: no other mode was measured (an intraday order is a stop order and is never reviewed;
  a position order lives five days on wider stops, not measured). X = 1.0.
- T3, what a look every minute changes (a description; the files and bars of T1). T1 looked at
  whole hours and T2 at the hourly rounds; the review looks every minute. For each LIMIT setup: the
  first 5-minute close, at least one hour after the first proposal and while the setup still
  waits, at which the distance is X or more (X = 1.0, and 1.5 for reference). Reported, training /
  validation and together: the setups that reach it; how many of them fill later, with the R of
  each (these are the fills the built trigger would have taken away); the median hours from the
  first proposal to that moment and from that moment to the end of the setup (the waiting it
  saves). Not a full replay: the judge of the total stays T2.
- Decision fixed now. The trigger is built at X = 1.0 with the figures of T3 in its reason. One
  exception: if the fills it would have taken away sum to more than +5R in training or in
  validation (more than twice the difference T2 found), X becomes 1.5 and that is reported.
- Not read: 2025-2026.

### Addendum T, part 3 — results (16 Dec 2026 16:40 +07, system clock)
Registered 16:39; tools/replay/far_orders.py (its T3 part), output runs/t/far-orders.txt, written
16:40:09.
- T3 (training / validation). Setups that are, at a 5-minute close an hour or more after their
  first proposal, 1.0 stop distances or more from the entry: 372 of 1,445 / 188 of 647, together
  560 of 2,092 (27%). Of those, 1 / 3 fill later: -1.02R / -1.02R, -1.02R and +0.08R. Together 4 of
  560 (0.7%), and the four fills sum to -2.97R. The median setup reaches that distance 1.2 h / 2.0 h
  after its first proposal and waits another 8.8 h / 7.1 h after it. At 1.5 for reference: 131 / 61
  setups reach it, 1 / 0 fill later (-1.02R).
- By the decision fixed before the run: the fills taken away sum to -1.02R / -1.95R, not more than
  +5R, so X stays 1.0.
- What the trigger does, by this record: it takes away about 80 waiting swing orders a year on the
  three pairs (one setup in four), an hour or two after they were found and seven to nine hours
  before the wait cap would; four of them in seven years would have filled, three of those at a
  full loss. It is housekeeping with a measured reason, not a gain: T2 stands (no total changes).
- Built the same day as the owner's choice: `out_of_reach` in src/gold/domain/trade-review.ts
  (REVIEW_LIMITS.outOfReach = swing 1.0, from one hour), decided without a question in
  GoldAutomateService.reviewWaitingOrders; tests in test/trade-review.test.js.
- Changed the same evening (the owner's choice, nothing measured): who answers is a setting. The
  review is enabled or disabled (GOLD_TRADE_REVIEW), and enabled it runs with or without the AI
  (GOLD_TRADE_REVIEW_AI, false by default). Without the AI the record answers `out_of_reach` as
  above and no other moment is reviewed (the moments of addendum R have no record that could
  answer them). With the AI every moment is put to the AI with the bars, `out_of_reach` together
  with this record, and the record answers it when the AI cannot be asked or gives nothing usable.
  No registered comparison belongs to this: the AI's answers cannot be replayed (addendum R).
- Limits: as T (fills simulated on 5-minute bars, three pairs, seven years); the bot looks at the
  close of the newest 1-minute bar, the record at 5-minute closes; 2025-2026 not read.

## Addendum U — registered 17 Dec 2026 01:25 +07 (system clock), before any of these numbers was computed
Reason: the owner (17 Dec) wants a running position watched in case its reason changes: when the
market or the TA turns bad suddenly the stop is moved up, so that some of the open profit is kept
instead of none. And the worry that comes with it: a careless review tightens a stop on a trade
that would have run, and takes the profit it was meant to protect. "It has to be smart enough to
decide", it works only with the review enabled and "AI review mode" on, and "research this for
real".
Known before this: five mechanical ways of keeping open profit, none passed (R1: ratchet50,
ratchet50-early, near-target, stall-6h, day-flat). The AI's answers cannot be replayed (R4), and
their first measurement is registered there (after 100 reviews that changed a trade). Not tested
before: one answer given once at one of the review's own moments. In particular the moment the
owner describes, the rule itself proposing the other side (`opposite_signal`); half of the best
open profit given back (`gave_back`); 0.3R from an unmoved first stop (`near_stop`); and a single
tighter stop at the first +1R (`profit_1r`), where R1 tried a stop that keeps following.
- U1, a fixed answer at one moment, by the full replay (`ta_replay.js --review <moment>=<answer>`).
  The moments are found by the live code (`positionTrigger` of `dist/gold/domain/trade-review`)
  at every 5-minute close, with the bid close as the price and the best open result counted on
  closes, as the loop does on minute closes; the rule proposing the other side is a round's
  proposal of the same mode on the other side within the last ten minutes (live any mode's
  proposal on the instrument counts; the replay runs one mode at a time). One moment per look,
  each once, at most five a trade, none in the rollover hour: as live. Every moment that fires is
  used up as live; only the named one gets the answer, the others leave the trade alone. The lock
  at +1R and the trail from +1.5R run first and never move a stop back. Answers, fixed now:
    close   the position is closed at the close of that bar (a sell buys back at the ask)
    tight   the stop goes 0.25R behind the price, the nearest stop the review accepts, when that
            protects more than the stop held
    half    the stop goes to the entry plus half of the open profit, when the trade is in profit,
            the stop is at least 0.25R from the price and protects more than the one held
    lock    the stop goes to entry +0.1R (the lock of +1R, given early), when the price is at
            least 0.25R beyond it and it protects more than the one held
  Ten variants: `opposite_signal` with close, tight, half, lock; `gave_back` with close, tight,
  lock; `near_stop` with close; `profit_1r` with tight, half. Not run again: `near_target` (R1
  near-target), `stalled` with close (R1 stall-6h), `day_end` with close (R1 day-flat); `weekend`
  fires too rarely to say anything.
  Two panels, each judged by itself. Intraday as R1: --modes intraday --sessions london
  --max-open 4, the four traded instruments. Swing as R2: --modes swing --max-open 4
  --cancel-stale swing,position --max-wait swing=720, three pairs. 2018-2024; 2025-2026 is not
  read. Without `--review` the tool must reproduce `runs/r/traded-current.jsonl` and
  `runs/r/swing-live.jsonl` line for line before any variant is read. The day's cap of eight
  reviews is not modelled (the instruments are replayed one after the other): a variant answers
  at every moment, which is the most that answer can do.
  Compared with the untouched run as in R1: the R of each UTC fill day under the variant minus
  under the untouched run, over the days either has a fill; t = mean over its standard error, p
  one-sided from the normal distribution; training 2018-2022, validation 2023-2024. A variant
  **passes** only if its daily result is higher with p < 0.05 in training and higher in
  validation; an intraday variant that passes is then replayed on the seven cloned pairs and with
  --sessions london,new-york-open and must not be lower there in both periods. A variant is
  **harmful** if it is lower with p < 0.05 in training (one-sided, for "leaving the trade alone
  is better") and lower in validation. Twenty comparisons: one in twenty is past p < 0.05 in
  training by chance alone, which is what the validation years are for.
- U2, how right a reviewer has to be (a description from the same files; fills are paired one to
  one, which is not how a variant is judged). For every fill that is in both the untouched run
  and the variant (same instrument, side, fill time and entry) and at which the answer changed
  something: its R under the answer minus its R untouched. Reported per variant and period: the
  number of such fills, the share where the answer was better, the same and worse, the mean gain
  where it was better (G) and the mean loss where it was worse (L), the share of right calls at
  which acting breaks even, L / (G + L), and what a reviewer with perfect foresight (acting only
  where it was better) would add in R a year. Also how often each moment fires at all, per 100
  fills.
- U3, the reviews the bot has made (a count, no effect): the reviews of positions in the order
  records readable here, by trigger and answer, and how many changed a trade. The measurement of
  R4 stands as registered: nothing is computed about their effect before there are 100.
- Decisions fixed now. (1) A variant that passes is proposed to the owner as a rule for that
  moment (an answer by the record, as "out of reach" has one); this addendum switches nothing on.
  (2) For every moment measured here, the question the AI is put carries the record of that
  moment: how many trades, what each fixed answer did against leaving the trade alone, and the
  share of right calls an answer needs. For a harmful variant it also says that leaving the trade
  alone is the answer unless the closed bars show the turn, to be named with its levels. That is
  a change of the question only: its effect on the answers is not measured and is labelled so.
  (3) No answer is refused by a guard on the strength of an average alone: an average says what
  acting every time does, not what a reviewer that picks its cases does. (4) Whatever the numbers
  say, a position is reviewed only with the review enabled and "AI review mode" on, as the owner
  asked and as it is now.

### Addendum U — results (17 Dec 2026 01:56 +07, system clock)
Checks before any variant was read. The regression (scalp 2024, `--scalp-flat off`): 335 fills,
+3.7R, as before. Without `--review` the tool reproduces `runs/r/traded-current.jsonl` (3,542
lines) and `runs/r/swing-live.jsonl` (17,967 lines) byte for byte. Outputs:
`.local/research/runs/u/` (`run.sh`, `run-swing-parallel.sh`, one trade file per variant,
`review-moments.txt`, `moment-record.json`). Analysis: `tools/replay/review_moments.py`.
One departure from "one replay at a time": the look of the review makes a swing replay take 2 min
20 s, so the last seven swing replays ran four at a time (half of the cores; the one that was
running when the runner was stopped was run again from the start). The results do not depend on it.
- **U1: no answer passes, and none is harmful.** A fixed answer at one moment against the replay
  that leaves the trade alone, by fill day: total in training / validation, with the one-sided p
  for "the answer is better".

  | Moment = answer | Intraday, London open | Swing |
  |---|---|---|
  | opposite_signal = close | -3.8R (0.782) / -3.5R (0.841) | -0.8R (0.641) / +1.7R (0.084) |
  | opposite_signal = tight | -6.6R (0.908) / +0.6R (0.078) | +0.1R (0.159) / +0.7R (0.120) |
  | opposite_signal = half, = lock | no trade changed | no trade changed |
  | gave_back = close | -21.9R (0.750) / -32.1R (0.939) | -28.0R (0.833) / +29.5R (0.036) |
  | gave_back = tight | +4.7R (0.427) / -16.1R (0.829) | -24.2R (0.832) / +24.8R (0.024) |
  | gave_back = lock | +24.6R (0.007) / -4.5R (0.714) | -15.8R (0.840) / +11.3R (0.049) |
  | near_stop = close | -25.0R (0.854) / -30.9R (0.959) | +2.5R (0.455) / -6.4R (0.676) |
  | profit_1r = tight | -9.3R (0.678) / -8.0R (0.735) | -4.2R (0.600) / +5.9R (0.284) |
  | profit_1r = half | -1.2R (0.534) / -3.3R (0.635) | +14.2R (0.115) / +6.4R (0.201) |

  One of the twenty is past p < 0.05 in training (intraday, the lock given at `gave_back`), which
  is the number chance alone gives, and it is lower in validation: it does not pass. The three
  swing `gave_back` answers are lower in training and higher in validation: opposite signs, no
  finding. Closing an intraday trade 0.3R before its first stop is lower in both periods (-55.9R
  over the seven years) but not past p < 0.05 in training (p for "leaving it alone is better"
  0.146, then 0.041): not harmful by the registered rule, and nothing to recommend.
- **The rule proposing the other side comes too late to keep a profit.** It fires in 1 of 100
  trades (intraday 24 in seven years, swing 12), and by then the trade is losing: -0.51R open on
  average (intraday), -0.66R (swing). A stop at half of the open profit, or the lock, was never
  possible at that moment: there was no open profit. Closing there: -7.3R over seven years
  (intraday), +0.9R (swing): too few trades to say anything.
- **U2: how right a reviewer has to be** (2018-2024 together; the same fill with and without the
  answer, one to one; a description). "Right" is the share of the trades whose result the answer
  changed in which it was the better call; "needs" is the share at which acting breaks even.

  | Intraday | Trades in 100 | Open when asked | Changed | Right | A right call | A wrong call | Needs | Every time, 7 years |
  |---|---|---|---|---|---|---|---|---|
  | gave_back = close | 38 | +0.35R | 1,271 | 61% | +0.66R | -1.16R | 64% | -54.0R |
  | gave_back = tight | 38 | +0.35R | 1,202 | 67% | +0.55R | -1.13R | 68% | -11.5R |
  | gave_back = lock | 38 | +0.39R | 186 | 64% | +1.10R | -1.35R | 55% | +20.1R |
  | near_stop = close | 44 | -0.77R | 1,463 | 87% | +0.22R | -1.83R | 89% | -55.9R |
  | profit_1r = tight | 43 | +1.11R | 1,437 | 55% | +0.52R | -0.67R | 56% | -17.3R |
  | profit_1r = half | 43 | +1.10R | 1,375 | 64% | +0.42R | -0.75R | 64% | -4.5R |

  | Swing | Trades in 100 | Open when asked | Changed | Right | A right call | A wrong call | Needs | Every time, 7 years |
  |---|---|---|---|---|---|---|---|---|
  | gave_back = close | 45 | +0.41R | 509 | 63% | +0.73R | -1.16R | 61% | +1.5R |
  | gave_back = tight | 45 | +0.40R | 497 | 68% | +0.59R | -1.18R | 67% | +0.6R |
  | gave_back = lock | 46 | +0.40R | 144 | 54% | +1.10R | -1.39R | 56% | -4.6R |
  | near_stop = close | 54 | -0.74R | 595 | 87% | +0.26R | -1.71R | 87% | -3.9R |
  | profit_1r = tight | 46 | +1.04R | 515 | 58% | +0.53R | -0.73R | 58% | +1.6R |
  | profit_1r = half | 46 | +1.04R | 512 | 75% | +0.37R | -0.81R | 68% | +20.6R |

  At every moment the share of right calls of "act every time" sits at the share the answer needs:
  the market gives nothing away there. A wrong call costs two to eight times what a right one
  gains, because the wrong ones are the trades that went on to their target. So a reviewer adds
  only by being right more often than the "needs" column: about 2 in 3 when half of the open
  profit has gone, about 9 in 10 near the first stop, a little over half at the first +1R.
  The prize for getting it right is large (intraday, training / validation, R a year with perfect
  foresight): `gave_back` close +76 / +68, tight +51 / +46; `near_stop` close +41 / +40;
  `profit_1r` tight +45 / +42. Nothing here says the AI has that skill; that is the measurement of
  R4, still to come.
- **U3: 0 of 100.** The order records readable here hold 78 orders and no review; the server's
  records are not readable from here. Nothing can be said about the AI's own answers yet.
- **Decisions, as registered.** (1) Nothing passed: no rule is proposed, and no moment is
  answered by a record. (2) The question the AI is put carries the record of its moment
  (`MOMENT_RECORD` and `momentRecordLines()` in `src/gold/domain/trade-review.ts`, the figures of
  the two tables above): unmeasured in its effect on the answers. No variant was harmful, so no
  moment gets the line "leave the trade alone unless". (3) No answer is refused by a guard. (4) A
  position is reviewed only with the review enabled and "AI review mode" on, as before.

### Addendum U — what was built afterwards (17 Dec 2026 02:17 +07, system clock)
No number above changes. Decision (2) is in the code: the review's question about an open position
quotes the record of its own moment (`momentRecordLines()`; nothing for a moment that was not
measured or for a waiting order), and its instructions say that none of the twenty fixed answers
beat leaving the trade alone. Its effect on the answers is unmeasured.
The owner then asked for every worry about the review to be an option of its own, set in the web
app after sign-in and not in the server's environment. Built, each with the bot's earlier
behaviour as its default, none measured:
- the moments reviewed, one switch each: eight of an open position, four of a waiting order;
- what a review may do to an open position: tighten, close, both or neither (neither: positions
  are not reviewed); an answer that is off is not offered to the AI and not applied;
- the AI confidence from which an answer is applied (0 = any); the record of an order out of
  reach is not held back by it;
- the room a tightened stop keeps from the price, 0.25R to 3R;
- per mode that has windows (scalp, intraday): cancel the waiting orders at the close of the
  window, or keep them (the default).
The last one changes which orders can fill, and the replay does not model it: it keeps a waiting
order until its expiry. Measuring it needs an addendum of its own, registered before it is run
(`TODO.md`). The other four only narrow a review whose effect is itself unmeasured (R4).

## Addendum V — registered 17 Dec 2026 13:01 +07 (system clock), before any of these numbers was computed
Reason: the owner (17 Dec) asks which other symbols have a chance of winning when traded: "find
out for real, and research".
Known before this: 115 rules from the literature on 31 instruments, none passed, and none on
indices, metals, energy or crypto. The bot's own rules on the four traded instruments (no edge)
and on seven other pairs taken together (AUDUSD, NZDUSD, USDCAD, USDCHF, EURGBP, EURJPY, GBPJPY:
-0.05R intraday, -0.07R swing). Tuning a rule per instrument is ruled out (fits noise). Not done
before: the bot's rules as they trade, on each of the other 27 instruments of the broker history
by itself. Seven of them were only ever read as a group; the other twenty (AUDJPY, CADJPY, AUDNZD,
EURAUD, EURCHF, GBPAUD, XAGUSD, XTIUSD, XBRUSD, US500, USTEC, US30, US2000, DE40, UK100, JP225,
AUS200, HK50, BTCUSD, ETHUSD) never met the bot's rules at all.
- V1, the search. Each of the 27 instruments replayed alone (`ta_replay.js`, full replay, costs
  on, `--max-open 4`, `--to 2024-12-31`; 2025-2026 is not read) under four rules, none tuned:
    london     --modes intraday --sessions london         (the rule as the bot trades it)
    new-york   --modes intraday --sessions new-york-open
    asia       --modes intraday --sessions asia-open
    swing      --modes swing --cancel-stale swing,position --max-wait swing=720  (as it trades)
  108 cells. Not run: scalp (the one setup measured as losing), the day-trend filter (built for
  gold, addendum S), the other five session blocks (P: none passed on the traded instruments).
  How an instrument without a profile is replayed, fixed now:
    - the rules, sessions and series of a profile the bot has (`--clone`): EURUSD for AUDUSD,
      NZDUSD, USDCAD, USDCHF, EURGBP, AUDNZD, EURAUD, EURCHF, GBPAUD; USDJPY for EURJPY, GBPJPY,
      AUDJPY, CADJPY; XAUUSD for XAGUSD, XTIUSD, XBRUSD, the nine indices, BTCUSD and ETHUSD;
    - for the instruments cloned from XAUUSD the price format is their own: decimals as in their
      bars (XAGUSD, XTIUSD, XBRUSD 3; US2000, BTCUSD, ETHUSD 2; US500, USTEC, US30, DE40, UK100,
      AUS200, HK50 1; JP225 0) and a pip of the power of ten at or under 0.01% of the last close
      (the rule that gives the bot's own three pips): 0.001 for XAGUSD, XTIUSD, XBRUSD; 0.1 for
      US500, US2000, AUS200, ETHUSD; 1 for USTEC, US30, DE40, UK100, JP225, HK50, BTCUSD. The pip
      is used by the duplicate guard only (3 pips). The round-number adjustment of stops and
      targets is off for them (the bot has gold's $50 figures only; inventing figures for 16
      markets would be tuning). The pairs keep the format and figures of their base pair;
    - the 15m and 30m series are built from the 5m bars and the 4h series from the 1h bars where
      the history has no file (the twenty new instruments have 5m, 1h and 1d only);
    - costs from `tools/research/lib/costs.js`, as the 115 rules used: the assumed raw spread of
      each instrument, commission 0.006% a round trip for pairs and metals and none for index,
      energy and crypto CFDs. No financing in the replay.
  Checks before any cell is read: the regression (scalp 2024, `--scalp-flat off`: 335 fills,
  +3.7R); without the new options the tool reproduces `runs/u/intraday-none.jsonl` and
  `runs/u/swing-none.jsonl` byte for byte; the series built from 5m and 1h bars are compared with
  the broker's own files on EURUSD (bars that differ, counted), and EURUSD replayed on built
  series must give at least 99% of the fills of the run on the broker's files under london and
  under swing. If it does not, the cells of the twenty new instruments are reported as "on built
  series, not comparable" and no candidate is named among them.
  Judged per cell on the R of its filled trades, training 2018-2022 and validation 2023-2024: a
  cell is a **candidate** only with a mean above zero and t >= 2.33 in training, and a mean above
  zero and t >= 1.65 in validation. With no edge anywhere, 108 cells give 0.05 such cells by
  chance. Everything else is no candidate, whatever its sign; cells positive in both periods
  short of that are listed as such and nothing follows from them.
- V2, a candidate is then checked three ways, each fixed now, each run once:
    (a) at twice the spread (the spreads of the new instruments are assumed, not measured): the
        mean must stay above zero in both periods;
    (b) on 2025-01-01 to the end of the history, the same command: the mean must be above zero.
        Those years were opened before for other questions; for this instrument and rule they
        have not been read, and the run is labelled as one run on years that are no longer blind;
    (c) for a swing cell, the assumed financing of `costs.js` for the nights each trade was held,
        taken off its R: the mean must stay above zero in both periods.
  A candidate that passes all of them is a **lead**: reported to the owner as worth a profile on
  DEMO, with what is still unknown (the real spread, the lot step against the risk a trade, the
  symbol on the account). It is not called an edge. One that fails any of them is not a lead.
- V3, a description from the same files, no decision: every cell (fills, mean R, t, both
  periods); the classes taken together (pairs, metals, energy, indices, crypto) per rule; and the
  fills a week of each cell.
- Decisions fixed now. (1) This addendum switches nothing on and adds no instrument: an
  instrument reaches the bot only on the owner's word. (2) No rule value is changed for any
  instrument on the strength of this search. (3) If no cell is a candidate, the answer is that
  the search found no other symbol, and it is said that way.

### Addendum V — results (17 Dec 2026 13:24 +07, system clock)
Checks before any cell was read. The regression (scalp 2024, `--scalp-flat off`): 335 fills,
+3.7R. Without the new options the tool reproduces `runs/u/intraday-none.jsonl` (3,542 lines) and
`runs/u/swing-none.jsonl` (17,967 lines) byte for byte. The built series against the broker's own
files: EURUSD 15m 2 bars of 221,687 with other prices, 30m 1 of 110,854, 4h 1 of 13,867 (gold the
same); EURUSD replayed on built series gives 959 of 959 fills under london and 379 of 379 under
swing, each with the same R. Two cells (AUDJPY london, US500 swing) were run once before the rest
to try the runner; nothing was changed after them. A first start of all cells failed on the
runner's own arguments before any replay ran. 108 of 108 cells then ran (three at a time).
Outputs: `.local/research/runs/v/` (`run.sh`, one trade file a cell, `symbol-search.txt`,
`cells.json`). Analysis: `tools/replay/symbol_search.py`.
- **V1: no cell is a candidate.** 24 of 108 cells have a mean above zero in training and 23 in
  validation; 9 in both, none of them at the registered thresholds.
- The classes taken together, mean R a trade in training / validation:

  | Rule | pairs (13) | silver | oil (2) | indices (9) | crypto (2) |
  |---|---|---|---|---|---|
  | london | -0.047 / -0.102 | -0.339 / -0.265 | -0.057 / -0.126 | -0.047 / -0.047 | -0.272 / -0.042 |
  | new-york | -0.062 / -0.122 | -0.355 / -0.131 | -0.061 / -0.164 | -0.011 / -0.057 | -0.183 / -0.018 |
  | asia | -0.094 / -0.123 | -0.343 / -0.165 | +0.023 / -0.063 | -0.112 / +0.047 | -0.340 / -0.156 |
  | swing | -0.088 / -0.103 | -0.028 / -0.146 | +0.017 / +0.040 | -0.083 / -0.024 | +0.124 / -0.178 |

  Every class loses under every intraday rule except single cells; silver, the crosses AUDNZD,
  EURCHF and EURGBP, UK100 and ETHUSD lose with t below -3 in several cells.
- Positive in both periods, short of the test (training / validation, mean R and t):
  USTEC swing +0.201 (2.2) / +0.240 (1.9); GBPAUD swing +0.138 (1.7) / +0.056 (0.4); US30 swing
  +0.078 (0.8) / +0.048 (0.5); XTIUSD swing +0.037 (0.4) / +0.002 (0.0); DE40 london +0.029 (0.6) /
  +0.063 (1.0); USTEC new-york +0.034 (0.8) / +0.019 (0.3); USTEC asia +0.045 (0.5) / +0.311 (2.0);
  US500 asia +0.031 (0.4) / +0.295 (1.7); XBRUSD asia +0.001 (0.0) / +0.047 (0.2).
- The nearest miss is USTEC under the swing rule: 0.13 short of the training threshold. A
  description of it from the same file, not a test: longs +0.155R (n 127) / +0.291R (n 98), shorts
  +0.291R (n 66) / 4 trades; by year -1.0, -6.0, +14.7, +2.9, +28.2, -5.4, +29.8R: three years carry
  it. Held 4 days at the median, stop 2.0% of the price; with the assumed financing +0.166R (t 1.8) /
  +0.179R (t 1.4).
- V2 was not run: there is no candidate. V3 is the table of `symbol-search.txt`.
- **Decision (3) applies: the search found no other symbol.** Nothing is switched on, no
  instrument is added, no rule value changes.

## Addendum W — registered 17 Dec 2026 13:24 +07 (system clock), before the run it describes
Reason: V names no candidate, and by V nothing follows from its near miss. One thing can still be
learned about it without choosing anything further: USTEC under the swing rule has years that V
never read. This addendum is that one run, on a cell picked after V was read, and says so.
- W1, one run: `run.sh one USTEC swing` with `--from 2025-01-01` instead of `--to 2024-12-31`
  (the swing rule as it trades, the clone and the costs of V), to the end of the history
  (27 Nov 2026). Those years were opened before for other questions; for this cell they were not
  read. Reported: fills, mean R, t, by side, and the same with the assumed financing (7% a year
  long, 2% short, on the days held).
- W2, the same cell at twice the spread (`--spread-x 2`), 2018-2024 and 2025-2026.
- Verdict, fixed now: a **lead** only if, on 2025-2026 and with the assumed financing, the mean is
  above zero with t >= 1.65, and at twice the spread the mean is above zero in 2018-2022,
  2023-2024 and 2025-2026. Anything less closes the cell: it is then one more rule that looked
  good in the years it was found in. Under no edge a pass here happens about once in twenty.
- No other cell of V gets such a run: eight more runs would hand chance four passes.
- A lead is reported to the owner as worth a profile on DEMO, with what is unknown (whether the
  account offers the symbol, its real spread and lot step, the financing the broker charges). It
  switches nothing on.

### Addendum W — results (17 Dec 2026 13:25 +07, system clock)
One run of each, as registered. Outputs: `.local/research/runs/v/w-test/`, `w-spread2/`,
`w-test-spread2/`.
- **W1: USTEC under the swing rule on 2025-2026 is not a lead.** 106 fills, +10.4R, mean +0.098R,
  t 0.8; with the assumed financing +0.044R, t 0.4 (needed: above zero with t >= 1.65). Longs, the
  side that carried 2023-2024: 85 trades at +0.002R. Shorts: 21 trades at +0.483R (t 1.5). 2025
  +13.7R, 2026 -3.4R.
- W2, twice the spread: +0.190R (t 2.1) in 2018-2022, +0.234R (t 1.8) in 2023-2024, +0.055R (t 0.5)
  in 2025-2026. Above zero in all three, as that part asked; the spread is not what decides this
  cell (its stop is 2% of the price).
- **Verdict: the cell is closed.** In the years it was found in it made +0.20R and +0.24R a
  trade; in the years after, +0.04R with financing. That is the usual fate of the best of 108.
  No instrument is added and nothing is switched on.
