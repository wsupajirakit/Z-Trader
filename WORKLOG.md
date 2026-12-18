# Z-Trader work log

A complete record of the work done on Z-Trader from the first commit (29 Oct 2026) to 4 Dec 2026, written for
the owner and for engineers who join later. It says what the system is, how to run it, what was researched and
what came out, every change made to the bot and why, the defects fixed, how to test, deploy and go live, the
operating rules, and what is still open.

All times are Bangkok time (+07) unless marked otherwise. New York time is written "NY" or "New York". R is a
multiple of the stop distance of a trade (a trade that hits its stop loses 1R). "t" is the t-statistic of a mean.

Sources: the git history of `main`; `zTraderService/docs/` (strategy-research.md, go-live.md, deploy.md,
api.md, ta-tuning.md, breakout-entry.md); `zTraderService/tools/research/plan.md`;
`zTraderService/src/risk-profiles/built-in-profiles.ts`; `zTraderService/README.md`; and the working notes kept
outside the repository. Where something comes only from those notes and could not be checked in the repository,
this document says so.

---

## Contents

1. [The short answer](#1-the-short-answer)
2. [What the system is](#2-what-the-system-is)
3. [Running it locally](#3-running-it-locally)
4. [Timeline](#4-timeline)
5. [Research method](#5-research-method)
6. [Every research round and its result](#6-every-research-round-and-its-result)
7. [Every change to the bot](#7-every-change-to-the-bot)
8. [The risk profiles](#8-the-risk-profiles)
9. [Settings added during this work](#9-settings-added-during-this-work)
10. [Defects fixed](#10-defects-fixed)
11. [The DEMO record and what ran when](#11-the-demo-record-and-what-ran-when)
12. [Tests](#12-tests)
13. [Deploying and going live](#13-deploying-and-going-live)
14. [Operating rules](#14-operating-rules)
15. [Open items and known limitations](#15-open-items-and-known-limitations)
16. [Where things are](#16-where-things-are)

---

## 1. The short answer

**Nothing done so far has raised the bot's expected profit.** That is the plain result of every research round
from 27 Nov to 3 Dec 2026:

- 115 trading rules from the published literature were registered before they were run and tested on nine years
  (2018-2026) of the broker's own 5-minute bars on 31 instruments. **None passed.**
- The bot's own rules have no measured edge either. Over 2018-2026: scalp -0.044R a trade (t -2.2, the one
  setup measured as losing), intraday about 0R, swing about +0.02 to +0.05R (not distinguishable from zero),
  position never filled. Before costs the entries make about 0R; commission and spread take 0.04-0.05R from
  every scalp and intraday trade.
- 148 registered comparisons of management, confidence gating, cost filters, exit shapes, order clean-up,
  waiting times and trading windows: **none passed** as an improvement of the result.
- Nearer targets raise the share of winning trades (to 64-87%) at the same or a lower mean result. "More green
  trades" is not "more profit".
- The only things with a known sign are costs: scalp switched off (the measured loser), the swap of a swing
  trade's side, and the commission rate (the owner's to negotiate with the broker).

What the work did achieve: the bot now does what its rules say (a long list of order-path defects fixed), it
leaves no order behind without a reason, it carries risk set-ups for $50 and $100 accounts with their odds
written on them, a profile now sets up the whole bot in one step, and the service can run unattended on a
server (self-renewing broker token, bounded archive, optional loop resume). None of that is an edge, and the
documents say so.

`docs/go-live.md` states the consequence: **the expected result of a real account is a slow loss to costs.**

---

## 2. What the system is

Z-Trader trades gold (XAUUSD) and three FX majors (EURUSD, GBPUSD, USDJPY) through the cTrader Open API. It
trades a cTrader **DEMO** account. LIVE needs two explicit switches (`CTRADER_ACCOUNT_MODE=LIVE` **and**
`CTRADER_ALLOW_LIVE=true`); with only the first the service refuses to boot.

One repository, `~/project/Z-Trader`, branch `main`, two applications side by side:

| Folder | What it is | Port |
|---|---|---|
| `zTraderService/` | **The core.** NestJS 12 + TypeScript (strict). Rule-based TA engine per mode (scalp, intraday, swing, position) with an optional AI layer (TA only / TA → AI confirm / TA + AI lead / AI only; Gemini or Claude) under code-enforced guards; a multi-instrument scheduler; risk limits and risk profiles; an archive of every analysis round with the configuration it ran under; an audit log; a React 19 trading-terminal dashboard (MUI + TanStack, live charts from cTrader or TradingView) with multi-user auth (viewer / operator / admin, and a fully simulated demo role). It owns the only connection to the broker and to MongoDB. | 6500 |
| `zTraderActor/` | **Optional, legacy.** Express + socket.io app that runs the older Sonic/Scalper strategy loop and a small operator UI. No users or broker credentials of its own: it verifies users through the service (`POST /api/v1/auth/verify`), reads market data from it and sends orders through the service's machine API. The service dashboard's Strategy page can start, stop and watch its loop through API-key routes on the Actor. | 3000 |

```
Browser ──session cookie + CSRF──▶ zTraderService :6500 ──protobuf over WSS──▶ cTrader Open API (DEMO)
                                     │   ▲                └──────────────────▶ MongoDB (users, sessions, audit,
                                     │   │ x-api-key                            orders, trade ledger, profiles)
                     x-api-key,      ▼   │                 optional: Gemini / Claude, Telegram, Yahoo Finance,
                     ACTOR_URL   zTraderActor :3000        RSS headlines, TradingView (chart only)
```

Key properties:

- **One instance only.** The trading loop, the broker socket, pending approvals and per-day counters live in
  the process. Two instances on one account double-trade.
- **Browsers use session cookies only; machines use `x-api-key`.** The key is never accepted by the dashboard
  API and a session cannot call machine routes.
- **On-disk state** (must survive restarts): `data/runtime-settings.json` (risk settings, the loop's selection
  of modes and instruments, profile marker), `data/day-state.json` (today's first-break signals, breakouts
  placed and scalp count), `data/ctrader-token.json` (the renewed broker token pair, mode 0600),
  `data/loop-state.json` (only used with `GOLD_RESUME_LOOP=true`), `order.log`, and `archive/<mode>/` (every
  analysis round as JSON, gzipped after a day).
- **Trading logic layout** (`zTraderService/src/gold/`): `domain/` (instruments, playbooks, session gate,
  working orders, exit shape, swap, time exit, rule defaults, trade schedule, ticks), `analysis/` (TA engine;
  every measured rule value is in `TA_TUNING` in `gold-ta.service.ts`), `ai/`, `records/`, and
  `gold-automate.service.ts` (scheduler, guards, sizing, order placement, position manager).
- **Versions**: service and web 1.1.0, Actor 2.1.0, Node.js 26 LTS (26.13.1 or later). The build label
  `v1.1.0 · <commit>` is shown on every screen and in the first log line.

The terminal UI (OpenTerminalUI layout as a design reference, MIT) is documented in `zTraderService/docs/ui.md`.
The record written with every round and order (`config_hash`, risk profile, limits, AI settings, guards,
sizing) is documented in `zTraderService/docs/round-records.md`.

---

## 3. Running it locally

The laptop is the development machine and, until a server takes over, the machine that runs the DEMO bot.

### Start checklist ("start 6500")

1. **MongoDB** on 127.0.0.1:27017. It is not under brew services:
   `(nohup mongod --config /opt/homebrew/etc/mongod.conf >/dev/null 2>&1 &)`.
2. **Service** on :6500, from `zTraderService`, detached so it outlives the terminal session, and without
   inheriting any Anthropic key from the shell:
   `(nohup env -u ANTHROPIC_API_KEY npm start >> /tmp/zt-service.log 2>&1 &)`.
3. **Actor** on :3000: `(cd zTraderActor && nohup env -u ANTHROPIC_API_KEY npm start >> /tmp/zt-actor.log 2>&1 &)`.
   The service finds it through `ACTOR_URL`.
4. **Keep the Mac awake** while the loop may run: `caffeinate -ims -w <service pid>`.
   `caffeinate -i` does **not** stop lid-close sleep (on 28 Nov the lid was closed on battery at 00:45 and the bot
   was offline until 09:11). When rounds are missing, check `pmset -g log` for sleep before blaming the rules.
5. **Check** `GET /gold/status` (API key): signed in to cTrader, **loop off**. Starting the service never starts
   the loop. To set what the loop will trade without starting it:
   `POST /gold/automate {"enabled": false, "modes": [...], "instruments": [...]}`.

A helper script, `~/project/Z-Trader/.local/zt-restart.sh` (git-ignored), does build + stop + start + caffeinate
and never touches the loop. It was moved out of `/tmp` on 3 Dec because a reboot empties `/tmp`; after a reboot
both the service and the Actor are down and must be started again.

Practical notes:

- The old node process can take about 30 seconds to exit after `kill -TERM`.
- Machine routes have no prefix (`POST /gold/automate`, `GET /gold/status`); only klines live under
  `/api/v1/klines`.
- When printing service log lines, mask home paths (the "Restored settings from ..." line contains one) and drop
  any line carrying the account id.
- Restarting mid-session is safe since 27 Nov: today's first-break signals, breakouts placed and scalp count are
  restored from `data/day-state.json`.
- After a restart, read the `swap for <KEY>` log lines (broker swap rates). On 3 Dec they matched the ledger:
  USDJPY long +0.82 / short -1.71, GBPUSD -0.40 / -0.41, EURUSD long -0.79 / short +0.12 pips a night. XAUUSD is
  reported in 0.01 "pips" and is ignored by the plausibility check.
- **Disk.** The disk filled on 27-29 Nov (mongod aborted, then the service crashed with ENOSPC). Growth on the
  bot's side: `zTraderService/archive/` (about 200 MB a day with the loop on, before housekeeping) and the mongod
  log under `/opt/homebrew/var/log/mongodb/`. If :6500 is down, check `df -h` and the tail of
  `/tmp/zt-service.log` first. The laptop is configured to keep its archive (rather than delete rounds after 30
  days), as `docs/deploy.md` recommends for a machine whose archive feeds the regression suite. **On 4 Dec the
  disk had only about 200 MB free**: see section 15.

### First-time set-up (from the README)

```sh
cd zTraderService
npm ci && npm --prefix web ci
cp .env.example .env            # MONGO_URI, API_KEY (openssl rand -hex 32), cTrader credentials
npm run build                   # API (dist/) + dashboard (web/dist/)
npm run user:create -- --username <name> --role admin --name "Admin"   # or BOOTSTRAP_ADMIN_* once
npm start                       # http://localhost:6500
```

Back up `.env` to `~/project/Z-Trader/.local/env-backup/` before editing it. `.local/` also holds git bundles of
the old source repositories, research outputs and logs; it is git-ignored.

### Verify in a copy, never in the live folder

`nest build` deletes `dist/` first, so **never build in `zTraderService` while the service runs**. Verify every
change in a temporary copy:

```sh
V=/tmp/zt-verify-<name>; S=~/project/Z-Trader/zTraderService
rsync -a --exclude node_modules --exclude /dist --exclude /archive --exclude /data --exclude '*.log' \
      --exclude .env --exclude /web/node_modules --exclude /web/dist $S/ $V/
ln -s $S/node_modules $V/node_modules; ln -s $S/web/node_modules $V/web/node_modules
(cd $V && npx nest build && npm run typecheck && npx eslint "src/**/*.ts" "test/e2e/**/*.mts" \
   && npm run test:instruments && npm run test:e2e && npm --prefix web test)
```

Use a subshell for the copy (never `cd` into it in the main shell, or it cannot be removed afterwards). Build the
real tree only right before a restart that the owner asked for.

---

## 4. Timeline

Every commit on `main`, oldest first. Two commits whose short hash is made of digits only are listed without
their hash (marked "n/a"); find them with `git log --oneline` by date and title.

| Date | Commit | What |
|---|---|---|
| 29 Oct | 7d7c84b | Initial commit: zTraderService and zTraderActor in one repository. |
| 30 Oct | fb84172 | Terminal dashboard (MUI + TanStack): Launchpad workspaces, live chart (cTrader or TradingView, SSE), bot operations, risk profiles (built-in + saved, apply with before/after confirmation), risk limits form, AI settings (ai_only mode, Gemini/Claude choice, strictness that only tightens), Strategy page for the Actor, users/audit/account pages. Rate limiter for cTrader history requests; loss-cooldown guard fails closed; every round and order records its configuration with a `config_hash`. |
| 30 Oct | n/a | Node.js 26 LTS, dependency patch updates, `npm audit` 0 vulnerabilities. |
| 31 Oct | 55c6f92 | Coolify: one deployment, one domain (root `docker-compose.yml`: service public, mongo and actor internal). |
| 31 Oct | 6e573f7 | Demo role: every screen and button, nothing real happens (simulated AI, no orders, no broker writes). |
| 3 Nov | 8a4b543 | Loop safety after a DEMO incident (the same GBPUSD BUY LIMIT re-sent every 5 minutes; scalp and intraday both sent EURUSD at one price, all filled): duplicate guard (same side, entry within 3 pips), fail closed when the broker cannot be read, `POST /orders/close-all`; session gate in `domain/session-gate.ts` with one "NO TRADING — <reason>" log line; trade ledger in MongoDB; live positions and quotes. |
| 10 Nov | 902a968 | Range breaks (scalp #2 / intraday #2) enter **with** the break (STOP past the closing bar) instead of a resting LIMIT at the edge; London only; gold scalp off; cTrader sign-in watchdog. Evidence: 53 DEMO orders, 0 wins. |
| 10 Nov | 8bd7b4c | Coolify fix: API key from the documented `SERVICE_PASSWORD_64_APIKEY` generator; explicit healthcheck. |
| 13 Nov | n/a | Trade only the first range break per instrument, mode, side and day; the AI may not veto breaks on level rules. |
| 13 Nov | 81ca2c9 | Range breaks keep their measured levels; AI doubt sizes them down (half / quarter) instead of vetoing. Fix: an unchanged CONFIRM was rejected by an R:R recomputed from rounded prices. |
| 27 Nov | 59b4344 | Entry rules retuned on 13 months of broker bars (sweep off, scalp #2 stop 4×ATR, intraday EMA filter halves instead of blocks, swing target not capped at the leg extreme, USDJPY Tokyo scalp window removed). `GET /api/v1/klines` takes `to`. |
| 27 Nov | 771cf19 | Today's breakout memory survives a restart (`day-state.json`). |
| 27 Nov | 9d005b3 | Build version on every screen; `POST /orders/close-positions` closes only the listed positions. |
| 27 Nov | bc23fe3 | Node 26.13.1, minor/patch updates (same majors), placeholder API key refused. |
| 28 Nov | 00bb0b0 | cTrader message numbers fixed: SL/TP amend, order cancel and trader request had been sent with the wrong payload types since the first commit (break-even and trailing never worked). |
| 29 Nov | 15acaec | Gzipped archive rounds readable under their plain name; large broker answers logged by size (a history download had written gigabytes to the log). |
| 29 Nov | cab4c9c | Nine-year research harness (`tools/research/`), 109 registered rules: none passed. |
| 29 Nov | 3b30f56 | The one test-period run (FOMC days, addendum C): failed. Scalp switched off on the DEMO loop. |
| 30 Nov | 6e439b4 | Stop-loss hits labelled SL, not MANUAL. Addendum D (monthly momentum): failed. |
| 1 Dec | 916e414 | Trade-window badge and 24-hour schedule on the dashboard; the quote strip keeps all four instruments. |
| 1 Dec | 22d3606 | Nine order-path defects fixed; scalp time exit (flat 16:50 NY). Addendum E (management, confidence gate): failed. |
| 1 Dec | e2df451 | Swap check for swing/position; exit shape per mode. Addenda F and G (cost, swap, exit levers): failed. |
| 2 Dec | 47e33e1 | Stale and unattended waiting orders cancelled. Addendum H. |
| 2 Dec | 7976eef | Profiles for $50 and $100 accounts, a profile may carry a strategy, account floor, the loop's selection survives a restart. Addendum I. |
| 2 Dec | 7ca6323 | Wait cap: a swing setup that has waited 12 hours is dropped. Addendum J. |
| 2 Dec | d66791b | The December rules are on by default; a blank setting means the default, not "off". |
| 2 Dec | 3a2dbcb | The cTrader token renews itself; archive housekeeping; `docs/go-live.md`. |
| 2 Dec | 79c3199 | A profile is the whole set-up (AI check on in every profile); machine profile routes; deselected orders cancelled; `GOLD_RESUME_LOOP`. |
| 3 Dec | b782793 | Addendum K: the intraday window measured on nine years; no other time of day passes. No behaviour change. |

Every push goes to two GitHub repositories with identical trees (section 14). On 4 Dec `main` was clean and in
step with its remote at b782793.

---

## 5. Research method

The owner repeatedly asked for rules that fill more often and win more. The method that grew out of that is now
the standard for any change to a rule or a setting:

1. **Data: the broker's own bars.** 5-minute bid bars, January 2018 to November 2026, 31 instruments (16 FX
   pairs, XAUUSD, XAGUSD, two oils, nine index CFDs, BTCUSD, ETHUSD), fetched through the running service with
   `tools/research/fetch_deep.py` into `zTraderService/data/research-history/` (git-ignored, about 350 MB).
   The earlier 13-month set (11 symbols) is in `data/replay-history/` (`tools/replay/fetch_history.py`).
   Hammering M1 history got `BLOCKED_PAYLOAD_TYPE` from the broker; every history request carries `to=`.
2. **Two tools.**
   - `tools/replay/ta_replay.js` replays **the bot's own TA engine as built** over the history, with the bot's
     sizing, management, costs and (since 1 Dec) its exit shapes, stale-order cancels, wait caps, windows and
     stacking (`--max-open 4` mirrors the live loop: several positions of one mode and the 3-pip duplicate
     guard). Regression check after touching it: scalp 2024 with `--scalp-flat off` must give 335 fills, +3.7R.
   - `tools/research/` is a plain-Node backtest harness for new rules: strategies only emit signals, the
     simulator fills them and runs the exits. Costs: spread inside prices (ask = bid + spread), spread ×5 in the
     16:55-18:05 NY rollover window, stop slippage half a spread, commission 0.006% for FX and metals,
     financing per night; stop before target in the same bar. Every strategy is tested for look-ahead on real
     bars. Statistics: day-block bootstrap, Benjamini-Hochberg false-discovery rate.
3. **Splits.** Training 2018-2022, validation 2023-2024, test 2025-2026. `run.js` refuses the test years without
   `--unlock-test`. **The test years are spent**: they were opened once on 29 Nov (addendum C), and later
   addenda (G, and the by-products of H and J) read 2025-2026 fills. Any further run on them must be registered
   as one run for one fixed variant and labelled as no longer blind.
4. **Pre-registration.** The rule, the data, the pass condition and what will be reported are written into the
   plan before anything is computed (`.local/research/hypotheses.md`, copied to
   `zTraderService/tools/research/plan.md`), with the time read from the system clock. A rule that fails stays
   failed; results may not change a rule, a parameter or the pass rule.
5. **Pass rule** for a new rule (per variant, pooled over its primary instruments): training mean R > 0 with
   bootstrap one-sided p < 0.05 and positive on at least 60% of instruments; validation mean R > 0 under
   Benjamini-Hochberg q = 0.10 over every registered variant, and still positive with the spread doubled; then
   one test-period run. Change requests to the bot's own rules get an addendum with their own registered
   condition, always checked on the traded instruments **and** on seven pairs the rules were never tuned on
   (`--clone`: AUDUSD, NZDUSD, USDCAD, USDCHF, EURGBP with the EURUSD rules; EURJPY, GBPJPY with the USDJPY
   rules).
6. **Judge by the full replay.** Never judge an exit or management variant by re-simulating saved trades one by
   one: the exit decides which later entries are taken. Addendum G looked like +0.097R with 84% wins and every
   year positive trade by trade; the full replay gave +0.005R (t 0.5).
7. **Report plainly.** The first lines of every answer say what raised expected profit and what did not. A bug
   fix or a risk control is never presented as profit. When the owner asks for more risk, give the odds
   (share doubled, share wiped out, median) and let the owner choose.
8. **Record.** Results go into the plan (with the clock time), into `docs/strategy-research.md`, and into the
   working notes.

Heavy jobs run one at a time under `nice`, keeping total CPU under 75%.

---

## 6. Every research round and its result

### 6.1 Before the nine-year research

**30 Oct - 10 Nov: entering with the break** (`docs/breakout-entry.md`). On DEMO 30 Oct - 9 Nov: 2,237
analysis rounds, 203 with a setup, 53 orders sent, 16 filled (5 distinct setups, the rest duplicates), **0 wins**
(EURUSD -$516, GBPUSD -$755). A resting LIMIT at the Asian-range edge fills exactly on the breakouts that fail.
A 60-day replay on free 5-minute data favoured a STOP past the breakout close in London (+0.15 to +0.35R) and
showed losses in the New York overlap. Changed on 10 Nov (902a968). A further 360 rounds (16%) had run "cTrader
not authorized": the cause of the sign-in watchdog.

**10-13 Nov: the AI on range breaks.** Three London sessions: 31 range-break signals, the AI (strict) vetoed 28,
2 orders went out. On real bars the first signals would have filled 8 times: 6 targets, 2 stops, +9.4R; the AI let
+1.8R through, mostly by applying a "target must not cross the next figure / prior-day level" rule that is not
part of the measured strategy. `tools/replay/ai_assist_replay.js` re-asked Gemini all 31 signals (240 calls); the
replay reproduced the live verdicts 29/31. With the new rules block and code (81ca2c9): 31/31 confirmed, all 11
first signals traded, both losers sized at a quarter; an injected CPI headline still vetoed. 242 rounds (20%)
were again "not authorized": the Mac was asleep 05:00-15:00.

**27 Nov: 13 months of broker bars** (`docs/ta-tuning.md`). The question was whether the rules were too strict
to fill. Answer: **no** — at full uptime the old rules made about 14 fills a week; the bot had simply been
offline for 8 of 10 London sessions (13-26 Nov). Only swing and position were too strict by construction (target
capped in front of the leg extreme, then R:R ≥ 2 demanded). Findings: the sweep setup lost 0.69R a trade (t -4.7);
the 5-minute break -0.08R; the 15-minute break about 0 (gold +0.38R, EURUSD +0.20R); swing about 0. The +0.3 to
+0.45R of the 60-day study **was not confirmed** (free data with narrower bars, inside the best four months).
Changes (59b4344): sweep off; scalp #2 stop 1.4 → 4×ATR(5m) (-0.09R → +0.05R on the traded pairs, -0.23R →
-0.13R on seven others); intraday 1h EMA filter halves size instead of blocking; swing target no longer capped;
USDJPY Tokyo scalp window removed. Also on 27 Nov: four DEMO positions were opened by `GET /api/v1/klines` calls
made without `to` (section 14).

### 6.2 The nine-year research (29 Nov onwards)

Plan registered 29 Nov 15:00. Numbers below are the full replay or the registered run as stated.

**F0 — the bot's current rules, 2018-02 to 2026-11** (`ta_replay.js`, one position at a time)

| Setup | Fills | A week | Per trade | t |
|---|---|---|---|---|
| scalp #2 (EURUSD, GBPUSD, USDJPY) | 2,974 | 6.5 | -0.044R | -2.2 |
| intraday #2 (+ XAUUSD) | 4,000 | 8.7 | +0.002R | 0.1 |
| swing | 549 | 1.2 | +0.05R | 1.1 |
| position | 0 of 2,690 orders | 0 | - | - |
| scalp #2 before 27 Nov (sweep on, 1.4 ATR stop) | 4,144 | 9.0 | -0.22R | -11.5 |
| seven untuned pairs: scalp / intraday / swing | 6,605 / 7,334 / 1,144 | | -0.08 / -0.05 / -0.07R | -5.9 / -3.6 / -2.0 |

With stacking as the live loop allows (`--max-open 4`, measured later): swing +0.019R (t 0.7) at 3.8 trades a
week; by period +0.056R (2018-22), -0.016R (2023-24), -0.036R (2025-26). Per-instrument tuning is not supported
(no instrument has t ≥ 2 in both training and validation); no regime filter held on the untuned pairs.

**The registered rounds**

| Round | Registered | Question | Result | Bot change |
|---|---|---|---|---|
| Plan (86 variants) | 29 Nov 15:00 | Time-of-day and fix flows, gotobi, month-end, Asian-session reversal, weekend gap, index ORB, intraday momentum, IBS/RSI(2), turn of month, Asian band fade, round numbers, daily channel. | None passed training + validation. Five passed training at account costs (six at broker average spreads); none validation. Index ORB +0.085R before spread, -0.032R after (7,110 trades). | None. |
| A (10, post hoc) | 29 Nov 15:07 | Exits at 16:55 NY paid the rollover spread: re-run with 16:50. | Post-London -0.020R (t -6.4); weekend gap failed. | None. |
| B (13) | 29 Nov 15:18 | Rules the plan left out: FOMC days, gotobi after the fix, month-end hedge flow, Tokyo fix, up-day reversal. Family now 109. | None passed. Closest: FOMC days, train +0.182R (p 0.068), validation +0.368R. | None. |
| C (1 run) | 29 Nov 16:43 | The single test-period run, for the closest rule (long AUDUSD/NZDUSD from 16:00 NY the day before an FOMC statement to 16:00 on the day). | **Failed all three conditions**: 2025-2026 30 trades, 27% wins, **-0.423R** (t -3.7); held-out USD pairs -0.348R; p over 2018-2026 0.156. | Not added. Scalp switched off on the DEMO loop the same day. |
| D (6) | 30 Nov 21:49 | Monthly time-series momentum (31 instruments) and currency cross-sectional momentum (7 USD majors), 1/3/12 months. Family 115. | All 6 failed training (best -0.007R); not significant even before financing. A first run skipped every other month (exit on the next entry's bar); corrected and re-run, still failed. | None. |
| E (27) | 1 Dec 18:38 | What the code does after the entry (8 management variants on the bot's 17,931 replayed entries) and the minimum-confidence-7 / companion gate. Family 142. | None of 27 passed training. Break-even changes the win rate, not the result (scalp 40% → 49% at the same -0.052R). TA confidence and companion alignment are uninformative. Before costs scalp -0.001R, intraday +0.017R (training); cost 0.05R a scalp, 0.04R an intraday trade, mostly commission. A same-day flat time for scalp costs nothing measurable. | Scalp time exit added (tidiness, not edge); nine defects fixed. |
| F (6 + 2 descriptive) | 1 Dec 20:03 | Levers with a mechanical reason: skip the costlier half of trades (F1), swap on swing trades (F2), nearer targets (F3). Family 148. | F1 failed: no cheaper half is green. F2: swing trades are held 7-10 swap nights; USDJPY long earns about +0.07R a trade, GBPUSD pays about 0.025R. F3: win rate rises to 64-85%, mean R the same or lower — except swing with target 0.5R / stop 2R, which looked positive. | Swap read at start-up and a swap check; exit shape per mode. |
| G (1 run) | 1 Dec 20:05 | The swing 0.5:2 exit, one run on 2025-2026. | Passed trade by trade (+0.093R, 84% wins) — then **the full replay: +0.010R (t 0.5) one at a time, +0.005R (t 0.5) with stacking**, against +0.019R for the standard exit. The profit came from which entries were kept. **Dropped as an edge.** | The 0.5:2 swing exit kept as a cosmetic option (more green trades, same mean), not as an edge. |
| H | 2 Dec 16:03 | Are fills from orders the rule no longer proposes worse? Does cancelling them cost? | 26% of swing fills came from such orders; not measurably worse (-0.020R, t -0.3). Cancelling: about 11% fewer fills at the same mean. By the pre-fixed decision the cancel goes in. The two orders that prompted this were not stale; the unattended part was 16 hours with the loop off. | Stale-order cancel; cancel on stop. |
| I | 2 Dec 17:09 (aim changed 17:11, before any number) | Risk profiles for $50 and $100 accounts; the owner accepts risk if it is clear. | At 0.01 lot the budget decides which trades are taken, not their size. 94 one-year runs: at 2-3% a trade none doubled and none went out; at 5% the $50 account went out in 53% of the 2018-22 runs; at 10% out 87% (2018-22); at 20%+ out 92-98%. More risk bought wipe-outs, not doubling. | Four Port profiles, account floor, persisted selection. |
| J | 2 Dec 17:56 | How long may a setup wait for its fill? | 71% of swing fills come within 1 hour of the setup's first proposal, 91% within 12 hours. Late fills were **not** worse (6 h+ vs younger: +0.061R training, -0.228R validation). Cap set at the 90% point, 12 h: 4% fewer fills, result unchanged within noise. | Wait cap, swing 720 minutes. |
| K | 3 Dec 22:15 | Should intraday trade outside 02:30-07:00 NY? | **None of five windows passed.** Every wider window adds trades at -0.02 to -0.13R each (untuned -0.05 to -0.12R, t about -2); New York alone is 0R on the traded instruments and -0.06 to -0.10R on the untuned; the 05:00-07:00 trades are not worse. Whole replay vs current window: to 08:00 -31.3R / -3.8R, to 11:00 -35.6R / -7.4R, to 16:50 -29.3R / -10.5R. | None. The window stays. |

**Details worth keeping**

- *FOMC by year* (R summed over two pairs): -0.9 in 2018, then +2.5, +5.1, +1.4, +6.1, +7.2, +4.5 in 2019-2024,
  then -4.4 in 2025 and -8.3 in 2026. A good training and validation record was not enough evidence.
- *Win rate against expectancy*: twelve variants won 60-81% of their trades; none had a measured edge. With a
  0.5R target and a 1R stop a rule must win about 67% plus costs just to break even.
- *Where the money goes* (training / validation, traded pairs): scalp net -0.052 / -0.082R, cost 0.050R, before
  costs -0.001 / -0.033R; intraday net -0.024 / +0.067R, cost 0.040R, before costs +0.017 / +0.107R; swing net
  +0.050 / +0.059R, cost 0.011R. At the Balanced size roughly $70-90 a week in costs on a weekly swing of about
  $600-700 either way: a green week is a little less likely than a coin flip.
- *What a nearer target costs, full replay with stacking, 2018-2026*: intraday rule 47% wins -0.008R; 0.5:1 67%
  -0.040R (t -3.7); 0.5:2 79% -0.033R (t -4.1). Swing rule 51% +0.019R; 0.5:2 81% +0.005R; 0.33:2 87% +0.005R.
  Intraday pays about 0.03R a trade for a near target; swing does not measurably.
- *Wait-cap totals* (traded, training / validation): none +47.0 / -27.7R; 24 h +41.3 / -22.0R; 12 h +37.4 /
  -24.0R; 6 h +35.0 / -17.9R. Orders sent fall from about 60,000 to 23,000 over nine years at 12 h.
- *Small accounts, one trade at 0.01 lot* (median replayed stop): intraday $2.20 EURUSD, $3.02 GBPUSD, $2.16
  USDJPY, $7.73 XAUUSD; swing $8-11; swing with the 0.5:2 exit $16-22. Costs alone are about $0.09 a trade,
  roughly 10-14% of such an account a year at one to three trades a week. The DEMO account has 1:1000 leverage
  (0.01 lot EURUSD ties up about $1.1; at 1:30 it would be $36).

Not in any replay: the AI's decisions, the companion step (only a proxy without US10Y and VIX), news blackouts
beyond fixed windows, holidays, historical tick spreads.

---

## 7. Every change to the bot

Grouped by topic, with the commit and date each went in. "Live since" refers to the laptop service (section 11).

### 7.1 Entries and the AI (10-27 Nov)

- **Range breaks enter with the break** (902a968, 10 Nov). Scalp #2: STOP 0.1×ATR past the first 5m close beyond
  the edge, valid 2 h; intraday #2: STOP 0.05×ATR(1h) past the last closed 15m bar, valid 2 h. Sent at market if
  price is already through, skipped if it ran more than 25% of the stop distance. Scalp window 02:00-05:00 NY
  (London only); new intraday entries 02:30-07:00 NY. RVOL ≥ 1.2 adds confidence instead of vetoing. Gold scalp
  off (`GOLD_MODES_XAUUSD=scalp,intraday` brings it back).
- **First break only** (13 Nov, commit "trade only the first range break"): a range break is a trade only on its first signal per instrument,
  mode and side per UTC day.
- **AI on range breaks** (81ca2c9, 13 Nov): `src/gold/ai/range-break-rules.ts` is appended to every system
  prompt; on a range break the code keeps the measured levels, cancels only for `major_news` / `data_error`, and
  turns any other doubt into half size (normal / strict) or quarter size (very strict / maximum).
- **The AI no longer originates trades.** "Lead" mode could open a trade the rules did not find (EURUSD, 27 Nov,
  -$217). The mode has been "assist" (confirm, tighten or veto a rule's trade only) since 27 Nov 15:56 UTC.
- **Retune of 27 Nov** (59b4344): see 6.1.
- **Day state survives a restart** (771cf19, 27 Nov).

### 7.2 Order handling (3 Nov - 2 Dec)

- **Duplicate guard** (8a4b543, 3 Nov): no new order when the same side and an entry within 3 pips is already
  pending or open (`domain/working-orders.ts`); fail closed when the broker cannot be read. Fixed on 1 Dec to see
  resting STOP orders (defect list, section 10).
- **One order at a time** (22d3606, 1 Dec): orders go out through a one-at-a-time queue, and the exposure caps
  are read again from the broker at that moment, counting an order sent in the last 5 seconds.
- **Broker answers handled by number** (22d3606): fills write their price; a refused order fails its record,
  sends a Telegram message, writes an activity line, and gives the scalp slot back.
- **Close only some positions** (9d005b3, 27 Nov): `POST /orders/close-positions {positionIds:[...]}`.
  `POST /orders/close-all` flattens everything, the bot's own trades included.

### 7.3 Time exit for scalp (22d3606, 1 Dec)

A scalp position is closed at 16:50 New York on the day it was opened (`GOLD_SCALP_FLAT_ET`, `off` to disable).
The ledger labels it TIME. Measured in addendum E as costing nothing (2024 replay: 341 trades, 22 closed for
time, +6.2R against +3.7R without it — noise). It ends the overnight and weekend holds (a 27 Nov USDJPY scalp had
stayed open until the Sunday reopen). Intraday, swing and position have no time exit. `ta_replay.js --scalp-flat`
mirrors it.

### 7.4 Swap check (e2df451, 1 Dec)

The broker's swap rates are read and logged at start-up (`domain/swap.ts`). A swing or position trade is skipped
when the swap of its side over a typical hold (7 nights swing, 20 position) costs more than
`GOLD_SWAP_MAX_COST_R` (0.1) of the rule's stop distance. At the ledger's rates no GBPUSD trade and no USDJPY long
is affected. It removes a known cost and cannot be replayed (no swap history). An unknown rate, or one of a size
no swap has, judges nothing.

### 7.5 Exit shapes (e2df451, 1 Dec)

`GOLD_EXIT_<MODE>` = `<target>:<stop>` in multiples of the rule's stop distance (`domain/exit-shape.ts`). The
lot follows the stop that is really sent, so the money at risk is unchanged; the order record, notification and
archive show the levels sent. At the owner's request, swing on the DEMO went out with 0.5:2 from 1 Dec (about 80%
of swing trades close green at the same mean); intraday kept the rule's exit because a near target costs it 0.03R
a trade. Since 2 Dec the profile sets the exit (Conservative, Balanced, Aggressive: swing 0.5:2; Port and Micro
profiles: the rule's own).

### 7.6 Orders that lose their reason (47e33e1, 7ca6323, 79c3199; 2 Dec)

- **Stale orders** (`GOLD_CANCEL_STALE`, default `swing,position`): a waiting swing or position order is
  cancelled in the round in which the rule looked and no longer proposes that trade, or proposes the other side.
  Nothing is cancelled when the rule could not look, or while the AI may place orders of its own.
- **Unattended orders** (`GOLD_CANCEL_ON_STOP`, default true): with the loop off for five minutes, every waiting
  entry order the bot placed is cancelled. Open positions keep their stop, target and management.
- **Deselected orders** (79c3199): a waiting order of a mode or instrument that a change of selection leaves
  behind is cancelled.
- **Wait cap** (`GOLD_MAX_WAIT_MIN_<MODE>`, swing 720 minutes, others 0 = the rule's own validity): setup age
  counts from the first round of an unbroken run proposing the same side at the same level (within 3 pips). At
  the cap the order is cancelled and the setup is not sent again until the rule proposes another level or side.
  The broker expiry is the earlier of the rule's validity and that moment, so it ends on time even if no round
  runs. Scalp and intraday orders already live 2 hours; position has no replayed fills.
- A cancelled order's record is marked CANCELLED with the reason.
- **Defaults without settings** (d66791b): all of the above is on by default; a key present but blank means the
  default. Switching a rule off takes saying so (`off`, `0`, `false`). Defaults live in
  `src/gold/domain/rule-defaults.ts`.

### 7.7 Account floor and small-account profiles (7976eef, 2 Dec)

- **Account floor** (`GOLD_MIN_BALANCE_USD`, "Account floor" on the risk form): below it the loop opens nothing
  new until the owner changes it. It is a brake, not an exit: it closes nothing.
- **Four Port profiles** for $50 and $100 accounts, each in a lasting and a high-risk version, with the replay's
  odds in their descriptions (section 8).
- **A profile may carry a strategy** (modes and instruments). Applying it never starts the loop and is refused
  while the loop runs (if it would change what the loop trades).
- **The loop's selection** of modes and instruments is saved with the settings and survives a restart. Whether
  the loop runs is never saved (unless `GOLD_RESUME_LOOP`, below).

### 7.8 A profile is the whole set-up (79c3199, 2 Dec)

- Choosing a profile sets everything in one step: limits and account floor, modes and instruments, the AI check,
  and every order rule (exit shape and wait cap per mode, swap check, scalp time exit, stale / unattended order
  clean-up). Nothing is left to `.env`; a profile overrides `.env` rule values.
- All built-ins are in one file written to be edited: `src/risk-profiles/built-in-profiles.ts`
  (`ai: AI_ASSIST | AI_ASSIST_STRICT | AI_OFF`, `rules: RULES_STANDARD | RULES_NEAR_SWING_TARGET`).
  `test/profile-bundles.test.js` checks that every profile is complete and applies.
- **The AI check is on in every profile**, at the owner's explicit request (2 Dec: the owner asked why the AI had
  been switched off in the Port profiles and asked for it on). Its effect has never been measured — the replay
  has no AI — and every check is a paid API call. It can only drop or tighten a trade the rules propose, so a
  Port profile takes at most the trades behind its figures. Without the Gemini key a profile applies with the AI
  off and says so. Do not switch AI off for research purity; state what is unmeasured instead.
- The Port profiles keep the exits their replay ran (the rule's own). Until 79c3199 they had inherited whatever
  the machine had (on the DEMO the near swing target, whose doubled stop costs $16-22 at 0.01 lot, more than any
  Port budget).
- The order rules can be read (`settings.rules`) and set through the settings body, one at a time or all by a
  profile; the profile marker shows a rule or the AI changed by hand ("modified").

### 7.9 Machine profile routes (79c3199, 2 Dec)

`GET /gold/risk-profiles` lists the profiles; `POST /gold/risk-profiles/apply {"id": "builtin:port100"}` applies
one exactly as the dashboard does (API key, audited; refused with 409 if it would change what a running loop
trades). With `POST /gold/automate` this sets a server up without opening the dashboard.

### 7.10 GOLD_RESUME_LOOP (79c3199, 2 Dec)

`GOLD_RESUME_LOOP=true` (default off; read from the environment only): a loop that was running when the service
stopped runs again when it comes back, and one that was stopped stays stopped (`data/loop-state.json`). It is
announced in the log (`Loop resumed after a restart`), the activity feed and on Telegram. **For a server only;
never set it on the laptop.** Before switching a server from DEMO to LIVE with it set, stop the loop first, or a
loop left running on DEMO starts by itself on the real account.

### 7.11 The cTrader token renews itself (3a2dbcb, 2 Dec)

The access token lasts about 30 days. It used to be a static environment value; when it ran out the sign-in
failed once a minute until someone exchanged the refresh token by hand (last done by hand on 30 Nov 2026).
`CtraderTokenService` (`src/ctrader/ctrader-token.service.ts`) is now the one source of the token and the only
code that renews it:

- **When**: (a) cTrader rejects the token at sign-in (`CH_ACCESS_TOKEN_INVALID`, `OA_AUTH_TOKEN_EXPIRED`);
  (b) a timer (one minute after start-up, then every six hours) renews a token whose known expiry is under five
  days away. The expiry is known only for a token the service renewed itself. At most one attempt in ten minutes.
- **Where**: the renewed pair is written to `data/ctrader-token.json` (mode 0600, git-ignored) **before** it is
  used. A renewal rotates the refresh token, so from then on **the pair in `.env` is dead**; the store wins over
  the environment. Exception: an `ACCESS_TOKEN` that differs from the one the environment held when the store was
  written is tried first (the way to hand over a new pair).
- **Reporting**: renewals and failures in the log and on Telegram, never with a token in the text.
- **Request shape**: POST with a form body, the shape of the manual renewal that worked on 30 Nov.
- **Status**: it has only met a stub. **The first real renewal is due about 30 Dec 2026.**
- **Mending a broken chain**: create a new pair in the cTrader Open API portal, set both `ACCESS_TOKEN` and
  `REFRESH_TOKEN`, restart. Never print the values.

### 7.12 Archive housekeeping (15acaec, 29 Nov; 3a2dbcb, 2 Dec)

Every analysis round is a JSON file of about 600 kB: about 200 MB a day with the loop on. Since 29 Nov rounds
can be gzipped in place and are still read under their plain name (orders link to that name). Since 2 Dec, two
minutes after start-up and once a day, in small batches: rounds older than `GOLD_ARCHIVE_GZIP_AFTER_DAYS` (1) are
gzipped, rounds older than `GOLD_ARCHIVE_KEEP_DAYS` (30; 0 = keep for ever) are deleted. Only files named
`<yyyymmdd>_<hhmmss>_<mode>.json[.gz]` directly in the mode folders are touched. One summary line per run. With
the defaults the volume settles at about 1.5-2 GB. Large broker answers (over 4 kB) are logged by size only.

### 7.13 Other changes

- Trade-window badge and 24-hour schedule per instrument and mode (916e414, 1 Dec), built from the same checks the
  loop runs, so it cannot disagree with the bot; the quote strip keeps all four instruments.
- Build version on every screen (9d005b3, 27 Nov).
- Default Bot-page selection after a restart since 1 Dec: swing, intraday and position on the four instruments
  (`GOLD_MODES`, `GOLD_INSTRUMENTS`); scalp is one tick away but off by default.
- Risk profile on the DEMO: Aggressive ($470 a trade) until 30 Nov; Balanced ($217 a trade, minimum confidence 7)
  from 30 Nov; Port profiles from 2 Dec (section 11).

---

## 8. The risk profiles

All in `zTraderService/src/risk-profiles/built-in-profiles.ts`. Amounts in % are resolved against the balance at
the moment of applying. Scalp is in no profile (the measured loser). Gold trades intraday only whatever a profile
says (its swing and position stops are too wide for the smallest lot). Every profile carries the AI check.

| Profile | Risk a trade | Daily stop | Positions (per instrument / total) | Min. confidence | Floor | Modes | Instruments | AI | Exits |
|---|---|---|---|---|---|---|---|---|---|
| Conservative | 0.5% | 2% | 2 / 3 | 8 | - | swing, position | EURUSD, GBPUSD, USDJPY | assist, strict | swing 0.5:2 |
| Balanced | 1% | 4% | 4 / 6 | 7 | - | intraday, swing, position | all four | assist | swing 0.5:2 |
| Aggressive | 2% | 6% | 6 / 10 | 6 | - | intraday, swing, position | all four | assist | swing 0.5:2 |
| Port $50 | $2 | $6 | 1 / 1 | 6 | $10 | intraday | EURUSD, GBPUSD, USDJPY | assist | rule's own |
| Port $50 · high risk | $6 | $18 | 1 / 1 | 6 | $10 | intraday, swing | all four | assist | rule's own |
| Port $50 · high risk · 3 at a time | $12 | $36 | 1 / 3 | 6 | $10 | intraday | all four | assist | rule's own |
| Port $50 · high risk · 3 at a time · $30 a trade | $30 | $90 | 1 / 3 | 6 | $10 | intraday | all four | assist | rule's own |
| Port $100 | $2 | $6 | 1 / 2 | 6 | $20 | intraday | EURUSD, GBPUSD, USDJPY | assist | rule's own |
| Port $100 · high risk | $10 | $30 | 1 / 1 | 6 | $20 | intraday | all four | assist | rule's own |
| Port $100 · high risk · 3 at a time | $20 | $60 | 1 / 3 | 6 | $20 | intraday | all four | assist | rule's own |
| Port $100 · high risk · 3 at a time · $50 a trade | $50 | $150 | 1 / 3 | 6 | $20 | intraday | all four | assist | rule's own |
| Strategy test · $50 | $12 | off | no cap / no cap | 6 | - | intraday | all four | assist | rule's own |
| Strategy test · $100 | $20 | off | no cap / no cap | 6 | - | intraday | all four | assist | rule's own |
| Strategy test · $150 | $30 | off | no cap / no cap | 6 | - | intraday | all four | assist | rule's own |
| Micro account | $10 (gold max lot 0.01) | $30 | 1 / 1 | 7 | - | intraday | XAUUSD | assist | rule's own |

Cooldown after a loss: Conservative 6 bars, Balanced 3, Aggressive 1, Port profiles 1, Strategy tests none, Micro 3.

**The Port profiles' odds** (94 one-year runs of the replay, 2018-2026, rules alone, no AI):

As first measured on 2 Dec (a calculation over trades replayed one instrument at a time, budgets
of $1.5 and $5 for $50):

| Profile | Trades a week | Doubled | Ended below start | Went out (hit the floor) | Median (middle 80%) |
|---|---|---|---|---|---|
| Port $50 | 1.1 | 0% | 50% | 0% | 0% (-29% to +28%) |
| Port $50 · high risk | 2.3 | 26% | 67% | 59% | -81% (-87% to +202%) |
| Port $100 | 2.9 | 0% | 29% | 0% | +15% (-47% to +54%) |
| Port $100 · high risk | 2.6 | 28% | 64% | 60% | -81% (-87% to +249%) |

As they are since 8 Dec (each account replayed whole, addenda N and O; fills a week while the
account trades):

| Profile | Fills a week | Weekdays without a fill | Doubled | Ended below start | Fell below the floor | Median (middle 80%) |
|---|---|---|---|---|---|---|
| Port $50 ($2) | 2.5 | 54% | 5% | 34% | 5% | +19% (-46% to +83%) |
| Port $50 · high risk ($6) | 3.1 | 47% | 24% | 48% | 43% | +12% (-89% to +202%) |
| Port $50 · high risk · 3 at a time (replayed at $6; it now risks $12, not replayed) | 7.5 | 21% | 23% | 74% | 72% | -85% (-96% to +350%) |
| Port $100 ($2) | 3.2 | 53% | 0% | 27% | 0% | +17% (-47% to +55%) |
| Port $100 · high risk ($10) | 4.4 | 24% | 22% | 63% | 56% | -81% (-86% to +164%) |
| Port $100 · high risk · 3 at a time (replayed at $10; it now risks $20, not replayed) | 8.1 | 18% | 21% | 72% | 71% | -83% (-93% to +319%) |

The lasting profiles were picked by the registered rule; the high-risk ones were added after seeing the table, at
the owner's request ("risk is fine, otherwise you do not get rich, but it must be clear"), and are labelled as
such. The mean over all runs is near zero for both high-risk profiles (+1% and +10%), carried by a few very large
years. Micro account is older than the research and has no replay of its own.

Apply without the dashboard: `POST /gold/risk-profiles/apply {"id": "builtin:<id>"}` with the API key. Ids:
`conservative`, `balanced`, `aggressive`, `port50`, `port50-high`, `port50-high3`, `port50-high3-30`, `port100`,
`port100-high`, `port100-high3`, `port100-high3-50`, `test50`, `test100`, `test150`, `micro`.

---

## 9. Settings added during this work

All are documented in `zTraderService/.env.example` and the service README. A blank value means the default. A
profile, once applied, overrides the rule settings.

| Setting | Default | Since | Effect |
|---|---|---|---|
| `GOLD_SCALP_FLAT_ET` | `16:50` | 1 Dec | Scalp positions flat at this New York time on their opening day; `off` disables. |
| `GOLD_EXIT_SCALP` / `_INTRADAY` / `_SWING` / `_POSITION` | rule's own | 1 Dec | Exit shape `<target>:<stop>` in multiples of the rule's stop. More winning trades, not more profit. |
| `GOLD_SWAP_MAX_COST_R` | `0.1` | 1 Dec | Swap check for swing/position; `0` off. |
| `GOLD_CANCEL_STALE` | `swing,position` | 2 Dec | Modes whose waiting order goes when the rule stops proposing it; `off` none. |
| `GOLD_CANCEL_ON_STOP` | `true` | 2 Dec | Waiting entry orders cancelled once the loop is off for 5 minutes (and those of a deselected mode or instrument). |
| `GOLD_MAX_WAIT_MIN_<MODE>` | swing `720`, others `0` | 2 Dec | Minutes a setup may wait for its fill. |
| `GOLD_MIN_BALANCE_USD` | `0` | 2 Dec | Account floor. |
| `GOLD_RESUME_LOOP` | `false` | 2 Dec | Server only: a running loop runs again after a restart. |
| `REFRESH_TOKEN` | unset | 2 Dec | Enables token renewal. Unset = sign-in stops when the token expires. |
| `CTRADER_TOKEN_FILE` | `ctrader-token.json` beside the settings file | 2 Dec | Token store location. |
| `GOLD_ARCHIVE_GZIP_AFTER_DAYS` | `1` | 2 Dec | Gzip rounds older than this; `0` never. |
| `GOLD_ARCHIVE_KEEP_DAYS` | `30` | 2 Dec | Delete rounds older than this; `0` keep for ever. |
| `GOLD_MODES`, `GOLD_INSTRUMENTS` | | (existing) | Default Bot-page selection after a restart. |
| `GOLD_MODES_XAUUSD` | `intraday` | 10 Nov | Modes allowed on gold. |

---

## 10. Defects fixed

| Date | Commit | Defect | Effect before the fix |
|---|---|---|---|
| 3 Nov | 8a4b543 | No duplicate guard; reconcile/cancel failures ignored | The same GBPUSD BUY LIMIT re-sent every 5 minutes; scalp and intraday both sent EURUSD at one price and all filled together. One signal could open the same position up to five times (most of the scalp losses of 3-6 Nov). |
| 10 Nov | 902a968 | cTrader socket could stay open for hours never signed in | 360 rounds (16%) ran "not authorized". Now: handshake timeout, 30 s authorization watchdog, retries with 5-60 s backoff, reconnect on token-invalidated/disconnect. |
| 10 Nov | 8bd7b4c | Coolify API-key generator undocumented and could be blank | Deploy "unhealthy" seconds after start (empty `API_KEY` stops the app). |
| 13 Nov | 81ca2c9 | An unchanged AI CONFIRM was rejected: R:R recomputed from rounded prices (1.79 < 1.8) | 9 of 31 replayed range breaks died in code; any playbook was affected. |
| 13 Nov | 81ca2c9 | First-break and one-per-side rules matched every "#2" | Swing #2 / position #2 (pullbacks) were treated as range breaks. |
| 27 Nov | 771cf19 | Breakout memory in RAM only | A restart during London could enter the same break twice. |
| 27 Nov | 59b4344 | `GET /api/v1/klines` without `to` subscribed the symbol to the legacy engine | Four DEMO positions opened by history requests. `to` now exists; see the operating rules. |
| 27 Nov | bc23fe3 | The old `.env.example` placeholder API key passed validation | Now refused. |
| 28 Nov | 00bb0b0 | Four cTrader payload-type numbers wrong since the first commit: SL/TP amend sent as 2107 instead of 2110; cancel as 2109 ("amend order") instead of 2108; trader request 2104/2105 instead of 2121/2122; two non-existent responses | **Break-even and trailing never worked**; the broker dropped the socket once a minute while a position was past +1R; the balance fallback never worked. Now a refusal fails the call; stop management starts from the stop the broker holds (no moving a trailed stop back after a restart). |
| 29 Nov | 15acaec | Broker answers logged in full | A history download wrote gigabytes into the log (part of the disk-full crashes of 27-29 Nov). |
| 30 Nov | 6e439b4 | `closeReason` checked order type 6 (STOP_LIMIT) for STOP_LOSS_TAKE_PROFIT, which is 4 | Every stop hit was booked MANUAL. 11 old rows relabelled SL; the 12 still MANUAL were closed by hand. |
| 1 Dec | 916e414 | After a restart the quote strip subscribed only the active instrument | "n/a" for the other three. |
| 1 Dec | 22d3606 | 1. Companion score rounded halves upward (`Math.round`) | A buy got its +1 confidence at a raw score of 0.75, a sell needed 1.25; with minimum confidence 7 this decided which scalps were taken. Halves now round away from zero. |
| 1 Dec | 22d3606 | 2. Duplicate guard read a resting STOP order at price 0 (`limitPrice ?? stopPrice` with an unset limit decoded as 0) | The guard never worked for breakout (STOP) entries; the AI saw them "@ 0". |
| 1 Dec | 22d3606 | 3. The mode's working order was cancelled before the duplicate and "not chasing" checks | A skipped round could leave no order working. |
| 1 Dec | 22d3606 | 4. A STOP sent at market was sized from the planned entry | Dollar risk up to 25% above budget. |
| 1 Dec | 22d3606 | 5. Execution types matched by name but arrive as numbers; order error events dropped | Fills never wrote their price; "replaced" read as rejected; real rejections and outright refusals left the record PROCESSING unseen. Now: failed record, Telegram, activity line, scalp slot returned (the day's first break stays used). |
| 1 Dec | 22d3606 | 6. `onSpot` stored `ask = ask \|\| bid` | A bid-only update recorded zero spread; the "already through the level" test for a buy used the bid. |
| 1 Dec | 22d3606 | 7. No time exit for scalp | Scalps sat through nights and weekends (see 7.3). |
| 1 Dec | 22d3606 | 8. Exposure caps read once before the analysis | Rounds of several instruments could take the same last free slot. |
| 1 Dec | 22d3606 | 9. AI proposal prices not rounded to the symbol's digits | (lead / AI-only modes, not in use). |
| 27 Nov | 59b4344 | Stop-width guard for AI proposals fixed at 3×ATR in every mode | Dropped an AI intraday proposal that used the playbook's own 1.5×ATR(1h) stop. Now scalp 6×ATR(5m), intraday 4.5×ATR(15m), swing and position 3×ATR. |
| 2 Dec | 47e33e1 | `ta_replay.js` long runs overflowed the argument limit when collecting trades | Fixed. |
| 2 Dec | d66791b | A present-but-blank setting read as "off" / "no cap" | A line copied from `.env.example` could switch a protective rule off. |

Not changed on purpose: the legacy SCALPER dynamic stop in `execution.service.ts` is only reachable through an
event name decoded events do not carry; it stays unreachable.

Each fix since 28 Nov has a test that fails without it (`test/ctrader-payload-types`, `working-orders`,
`breakout-entry`, `companion-score`, `ticks`, `time-exit`, `execution-events`, the ledger e2e test, and others).

---

## 11. The DEMO record and what ran when

**DEMO trade log, 3-30 Nov 2026** (59 closed positions on the account, 19 won, -$2,254):

| Source | Trades | Won | Net |
|---|---|---|---|
| Not the bot (August-September, opened by hand or another app) | 30 | 9 | -$462 |
| The Actor's Sonic engine | 5 | 3 | +$10 |
| The bot | 24 | 7 | -$1,803 (-0.37R a trade) |

Scalp 16 trades, -$1,317 (mostly 3-6 Nov, under the old resting-limit entries with stacked duplicates). Intraday
8 trades, 1 won, -$486; one loser was the AI-originated EURUSD trade (-$217). Losses per trade were $217-358 at
the Aggressive profile. 24 trades cannot tell a broken rule from bad luck; the nine-year replay says the rules
have no edge.

From 27 Nov 16:00 UTC to 1 Dec 11:00 UTC the rules gave 51 signals: 7 confirmed by the AI and sent, 19 vetoed
(17 USDJPY swing entries), 3 below the minimum confidence, 22 later breaks of a side already signalled — far too
few to measure the AI either way.

**What ran on the laptop** (from the working notes; times +07):

- 29 Nov: scalp switched off on the loop; 30 Nov: Aggressive → Balanced; 1 Dec: the owner started the loop with
  scalp selected again (the owner's choice).
- Until 2 Dec 17:56 the service ran a build of 1 Dec 09:26, so none of the 1-2 Dec changes were live until then.
- 2 Dec 17:56: restart on 7976eef (Port profiles, floor). 18:12: restart on d66791b (December rules on by
  default). About 19:02: restart on 79c3199; Port $100 · high risk applied through the machine route and the loop
  started **on the owner's explicit instruction**. 19:05: at the owner's request, restarted and Port $50 · high
  risk started (the Actor's Sonic engine was not started).
- 3 Dec: after a reboot the service and Actor were started with the loop off; the owner applied Port $50 · high
  risk and ran the loop for part of the day, then stopped it. 22:39: restart on b782793 (addendum K record, no
  behaviour change), **loop off**.

Not verified for this document: the current state of the service and the loop (the running service was not
called), and the exact Start/Stop times of 3 Dec, which differ between two entries of the notes.

---

## 12. Tests

```sh
cd zTraderService
npm test                  # build:api, then test:e2e + test:instruments + test:web
npm run test:e2e          # HTTP end-to-end against mongodb-memory-server; no broker, chat or paid API reachable
npm run test:instruments  # trading-logic suites against dist/ (includes test:tv, test:ratelimit, test:records)
npm --prefix web test     # dashboard (Vitest)
npm run test:research     # research harness (node --test tools/research/test/)
npm run typecheck && npm run lint
npm run test:regression   # replay against a baseline build; needs dist-baseline/ and a populated plain-JSON archive
```

**Remember:** `npm test` runs `build:api` first. Never run it in the live folder while the service runs; use the
temporary copy of section 3.

Suites added in this period (`zTraderService/test/`): `breakout-ta`, `breakout-entry`, `ai-range-break`,
`ctrader-watchdog` (stub broker), `session-gate`, `trade-schedule`, `working-orders`, `ctrader-payload-types`
(checks every message number against the `.proto` files and drives amend, cancel, close and the account request
against a stub broker), `companion-score`, `ticks`, `time-exit`, `execution-events`, `swap-rates`,
`exit-and-swap`, `stale-orders`, `small-accounts`, `wait-cap`, `profile-bundles` (every built-in complete and
applying; `.env` overridden; "modified" marker; no Gemini key → AI off with a note; `GOLD_RESUME_LOOP`),
`ctrader-token` (token endpoint replaced, never called: 0600 store, rotation, one attempt in ten minutes, store vs
environment, timer renewal, no token in any log or event), `archive-housekeeping`; e2e `ctrader-token.e2e`,
`demo-role.e2e`, the trade-ledger e2e. The research harness has its own tests written from the specification,
including look-ahead checks on real bars (163 at the 30 Nov commit).

Counts recorded on 1 Dec in the verification copy: unit 95+, e2e 150, web 99, all green. Every change since was
verified the same way before it was pushed (per the working notes; not re-run for this document).

Known state: about 125 `@typescript-eslint/no-unsafe-argument` warnings at the untyped protobuf boundary; no lint
errors.

---

## 13. Deploying and going live

### Deploy

- **Coolify** (root `docker-compose.yml`): one resource, three services — `service` (API + dashboard, the only
  public domain, port 6500), `mongo` (internal network only), `actor` (internal, driven from the Strategy page).
  Coolify generates the database passwords and the API key (`SERVICE_PASSWORD_64_*`; check they are filled in
  after the first load). Set by hand: `APP_ID`, `APP_SECRET`, `ACCESS_TOKEN`, **`REFRESH_TOKEN`**,
  `DEMO_ACCOUNT_ID`, the bootstrap admin (first deploy only), optional AI and Telegram keys. Turn on "Include
  Source Commit in Build". Named volumes `mongo-data`, `mongo-config`, `archive`, `data` must survive redeploys;
  once the token has been renewed, deleting `data` deletes the only working token. Never scale `service`.
- **Self-hosted compose**: `zTraderService/docker-compose.yml` with `.env.compose`, ports on 127.0.0.1,
  `--profile actor` for the Actor.
- Containers: `node:26.13.1-alpine`, non-root, read-only root filesystem, all capabilities dropped; MongoDB with
  auth on an internal network.
- Full guide: `zTraderService/docs/deploy.md`.

### The server and the shared token (important)

A real server has existed since 3 Dec 2026; the owner deployed it. Its address is not recorded here, and the
work recorded in this log had no access to it. Its first problem was "cTrader is not connected": the
`ACCESS_TOKEN` set on it was the one from before the 30 Nov manual renewal (expired), and no `REFRESH_TOKEN` was
set. (Check a pasted value against the local configuration by prefix and length in a script, never by printing.)

**The laptop and the server use the same cTrader application, the same DEMO account and, as set up, one token
pair.** Consequences:

- **Only one of them may run the loop.** Two installations on one account double-trade.
- **The first token renewal by either one kills the other's pair** (a renewal rotates both tokens). That renewal
  is due **about 30 Dec 2026** (the token set on 30 Nov), or earlier if either side is rejected at sign-in.
- The fix is to give the server its own token pair before then. Whether cTrader keeps two pairs of one
  application and one cTrader ID valid side by side has not been tested; check it before both run.

### Going live (`zTraderService/docs/go-live.md`)

1. **Expect a slow loss to costs.** Put in only money whose loss changes nothing, and write down the balance and
   the date at which you stop.
2. Most of what a real account depends on was written on 1-2 Dec and has unit and e2e tests against stubs, but
   **almost no live fills**. The token renewal has never met cTrader itself.
3. **One installation per account, its own token pair.** Data volume in backups (it then contains live
   credentials). A new data volume starts with code defaults sized for a large demo account ($1,500 a trade, 20
   positions per instrument, $4,000 daily stop, no floor): **apply a profile before the loop is ever started.**
   Every built-in needs `GEMINI_API_KEY` for its AI check (without it the AI is off and the apply says so).
   Something outside the server must watch `/health/ready` and `ctraderAuthorized` in `GET /gold/status`.
4. **A DEMO run of one to two weeks on the server** with the exact build, profile, modes and instruments: an order
   placed, filled and closed with the right label; a waiting order cancelled by the bot; a redeploy with a
   position open (the loop is off afterwards, or back with `GOLD_RESUME_LOOP=true` — decide which); the account
   floor; Telegram messages; daily archive housekeeping; optionally a token renewal drill (change one character
   of `ACCESS_TOKEN`, keep the right `REFRESH_TOKEN`, deploy, read the log).
5. **The switch**: stop the loop; `LIVE_ACCOUNT_ID` and a token pair granted for it (set both tokens if new);
   `CTRADER_ACCOUNT_MODE=LIVE` and `CTRADER_ALLOW_LIVE=true`; re-apply the profile against the real balance; set
   the account floor; check leverage, commission, minimum lot and swap with the broker; **press Start yourself.**
6. **How to stop**, in order of force: Stop on the Bot page or `POST /gold/automate {"enabled": false}` (waiting
   orders cancelled five minutes later; positions stay managed); `POST /orders/close-all` (everything on the
   account, so stop the loop first) or `POST /orders/close-positions`; the account floor; the daily stop; the
   cTrader app by hand, or revoke the application's access in cTrader ID.

---

## 14. Operating rules

These rules are the owner's and are not to be bent.

1. **The trading loop is started only by the owner** (Start on the Bot page). "start 6500", "restart" or "push"
   never means the loop. The one exception: the owner names the profile to start in so many words (for example
   "start mode 100 risk", or "push + start local" after naming the profile). Then apply that profile
   (`POST /gold/risk-profiles/apply`), start (`POST /gold/automate {"enabled": true}`), and say in the reply that
   the loop is on and how to stop it. The same applies to the Actor's Sonic engine. `GOLD_AUTOMATE_ENABLED` stays
   false and `GOLD_RESUME_LOOP` is never set on the laptop.
2. **A restart must be asked for in so many words.** Do not infer one (on 2 Dec "adjust it and push" was read as
   "make it live" and refused). Say what is waiting on a restart and let the owner give the word.
3. **Never call `GET /api/v1/klines` without `to=`.** Without it the request subscribes the symbol to the legacy
   SONIC strategy engine, which places market orders (four DEMO positions on 27 Nov).
4. **Never build in the live folder while the service runs** (`nest build` deletes `dist/`). Verify in a copy;
   build the real tree only right before a requested restart.
5. **Research before changing a rule**, by the method of section 5, judged by the full replay, on the traded and
   the untuned instruments. When the owner asks for more wins or profit: a new registered round on levers not
   tested yet, the plain result in the first lines, never a bug fix or risk control dressed up as profit.
6. **Dual push.** Every push goes to two GitHub repositories with identical trees: the base repository first, then
   the private mirror (cloned to a temporary directory, tree replaced with `git archive main`, `git write-tree`
   checked equal to `main^{tree}`, committed under the mirror's author, pushed, temporary directory deleted).
   Each side uses its own author identity with an empty email and its own credentials. Before each push: scan the
   staged files for personal names, hosts, absolute home paths and attribution lines; no tracked `.env`; no
   secret value; check the author of every commit being pushed. **No attribution lines on either side.**
   Unrelated work in the same files goes in its own commit. Commit and push only when asked.
7. **English only** in code, UI, every string the backend returns, and docs.
8. **Never print** the account id, tokens or any `.env` value; mask 7+ digit numbers and drop raw broker log
   lines; write `~` for home paths. Never repeat credentials pasted into a chat.
9. Heavy jobs one at a time under `nice`, total CPU under 75%.
10. Back up `.env` to `.local/env-backup/` before editing it.

---

## 15. Open items and known limitations

**Expected result**

- No rule has a measured edge; the expected result is a slow loss to costs. The next levers with a known sign are
  costs: commission (about $45 a week at Balanced sizes at $3 per 100k per side — the owner's to negotiate) and
  the real account's conditions. Ideas in `docs/ta-tuning.md` not yet built: an entry gated on volatility known
  before the open; the EURUSD time-of-day drift; intraday on gold alone (+0.38R on 70 trades in 13 months, which
  one instrument in eleven would also show by chance).
- The test years 2025-2026 are spent; further runs there are not blind.
- The AI check, now on in every profile, has never been measured, and the Port profiles' odds were computed
  without it. Its effect on those odds is unknown.
- The position setup has never filled in the replay.
- Micro account has no replay of its own.

**Time-critical**

- **Token renewal about 30 Dec 2026**: the first real run of the renewal code, which has only met a stub. If the
  laptop and the server still share one pair, whichever renews first breaks the other. Give the server its own
  pair, decide which machine runs the loop, and watch the log for `renewed` / `could not be renewed`.
- **Server status unknown.** It was deployed on 3 Dec with an expired token and no refresh token. Whether that
  was corrected has not been verified here.
- **Disk space on the laptop**: on 4 Dec about 200 MB were free. The disk has filled before (27-29 Nov) and taken
  MongoDB and the service down with ENOSPC. Free space before the loop runs again. Leftover verification copies
  under `/tmp/zt-verify-*` may exist (the harness blocked removing them once a shell had been inside).

**Code and operations**

- Single instance only; runtime loop state in memory (off after a restart unless `GOLD_RESUME_LOOP`).
- While the service is down nothing moves a stop, closes a scalp at 16:50 NY or cancels a waiting order; broker
  expiries still apply. Nothing reports that the service is down except an external monitor.
- No rule closes positions because the account has lost too much; the floor and daily stop only block new
  trades.
- Gzipped rounds are read only by the service; the regression suite and `scripts/` read plain `.json`.
- Broker payloads are untyped at the protobuf boundary (about 125 lint warnings).
- Actor sessions are in its own memory (not listed or revocable from the dashboard; a restart logs everyone out).
- Machine-API calls are audited without a user (`actor: null`, `detail.via = 'api-key'`).
- TradingView chart data uses an unofficial websocket protocol (chart only; the bot always analyses the cTrader
  feed).
- The account balance comes from Spotware's account API; `ProtoOATraderRes` does not decode for this account.
- The `klines` module still contains the legacy Sonic/Scalper engine. Do not run it on XAUUSD while the gold loop
  trades the same account.
- The Mac sleeps on lid close even under `caffeinate -i`; a server avoids this.
- Repository history: one early commit (8a4b543, 3 Nov) carries the mirror-side author identity in the base
  repository. Rewriting it needs a force-push and the owner's approval.

**Could not be verified for this document**

- The live state of the service, the loop and the profile now in force (the running service was not called).
- The server's configuration and whether it runs.
- Test counts after 1 Dec (no tests were run for this document).

---

## 16. Where things are

| What | Where |
|---|---|
| Research verdict, every addendum's result, defect list, re-run commands | `zTraderService/docs/strategy-research.md` |
| Pre-registered plan and addenda A-K with timestamps | `zTraderService/tools/research/plan.md` (private original and research notes with source URLs in `.local/research/`) |
| Research harness | `zTraderService/tools/research/` (`run.js`, `evaluate.js`, `fetch_deep.py`, `lib/`, `strategies/`, `test/`) |
| Replay of the bot's engine and analysis scripts | `zTraderService/tools/replay/` (`ta_replay.js`, `fetch_history.py`, `breakout_replay.py`, `ai_assist_replay.js`, `mgmt_ablation.js`, `mgmt_table.py`, `gate_check.py`, `cost_and_swap.py`, `small_accounts.py`, `wait_age.py`, `window_hours.py`) |
| Saved nine-year fills of the old rules; run outputs | `.local/research/f0/`, `.local/research/runs/` (git-ignored) |
| 13-month retune | `zTraderService/docs/ta-tuning.md` |
| Breakout entry and the AI on range breaks | `zTraderService/docs/breakout-entry.md` |
| Going live | `zTraderService/docs/go-live.md` |
| Deploy, token renewal, archive housekeeping | `zTraderService/docs/deploy.md` |
| HTTP and socket.io contract | `zTraderService/docs/api.md` |
| Round and order records | `zTraderService/docs/round-records.md` |
| Dashboard origins | `zTraderService/docs/ui.md` |
| Built-in profiles | `zTraderService/src/risk-profiles/built-in-profiles.ts` |
| Rule defaults | `zTraderService/src/gold/domain/rule-defaults.ts` |
| TA rule values | `TA_TUNING` in `zTraderService/src/gold/analysis/gold-ta.service.ts` |
| Token service | `zTraderService/src/ctrader/ctrader-token.service.ts` |
| Service README (architecture, security, configuration, tests, limitations) | `zTraderService/README.md` |
| Actor README | `zTraderActor/README.md` |
| Restart helper, env backups, bundles, logs | `.local/` (git-ignored) |

## 17. Update of 8 Dec 2026: a day without a trade

**What happened.** The owner deployed a server (3 Dec), ran "Port $50 · high risk" on it with the
loop on, and on 7 Dec it sent no order all day. The reading was that the bot was broken.

**What the analysis found** (addendum L of the plan; `zTraderService/docs/strategy-research.md`,
"A day without a trade"):

- Nothing was broken. In the nine-year replay that profile fills 3.4 times a week and has **no
  fill on 37% of weekdays**; the longest gap is 31 days. The profiles meant to last trade less:
  Port $50 1.1 a week (78% of weekdays without a fill), Port $100 2.9 a week (55%), Port $100 ·
  high risk 4.1 a week (25%).
- At a $5 budget a trade is taken only when its stop costs at most $6 at 0.01 lot: 97-99% of the
  FX intraday trades, one gold trade in three, one swing trade in six. So the profile is, in
  practice, intraday on three FX pairs inside a 4.5-hour window.
- 7 Dec replayed on public five-minute prices (an approximation): the range breaks inside the
  window were all on the side the EMA200(1h) filter refuses, and every swing proposal had a stop
  of $7.20-$11.03 at 0.01 lot, over the budget.
- The simulation behind the profiles (addendum I) had let a waiting order take no slot; the bot
  counts it. Redone with the bot's rule the odds barely move (Port $50 · high risk: 26% doubled,
  54% at the floor, median -80%) and the registered choice of modes stays. Two slots would fill
  more often (5.7 a week) at worse odds (20% doubled, 70% at the floor).

**The research round for "really winning"** (L3): a wider intraday stop at the same reward ratio,
because a stop twice as far halves the cost of a trade in R. Neither width passed: +0.001R a trade
at 1.5x and -0.016R at 2x against the control, and nothing above 0R in the training years. Nothing
has raised expected profit so far; that still stands.

**What was built** (no rule value changed):

- **The bot says why it did not trade.** `src/gold/domain/round-tally.ts` puts every way a round
  ends in a class and counts it per UTC day, mode and instrument. `GET /gold/why?day=` (API key),
  `GET /api/dashboard/why` and the "Why no trade" tab on the Trades page give the day in one
  sentence and the counts behind it, for 14 days (`round-tally.json` in the data directory).
- **A summary when the intraday window closes**, once a day: log, activity feed, and Telegram
  while the loop runs. The first round of a new UTC day logs the day before.
- **Telegram no longer says "Order Executed Successfully!" for a round without an order.** A
  no-trade or skipped round used to be sent every round under that heading, over a hundred
  messages on a day like 7 Dec. It now has a plain heading and each reason is said once a day per
  instrument and mode; an AI veto is still said every time.
- **Each Port profile's description says how often it trades**, with the figures of the bot's own
  slot rule.
- Tools: `tools/replay/slot_rule.py`, `tools/replay/stop_width.py`. Tests: `test/round-tally.test.js`.

**The server's own log** (exported by the owner the same morning) confirmed it round for round:
intraday 72 rounds inside its window, 45 against the EMA200(1h) filter and 27 without a closed
break; swing 56 rounds, 29 over the budget, 20 setups dropped by the 12-hour cap, 5 AI vetoes, 2
below the minimum confidence. It also showed three defects, fixed the same day:

- 36 AI calls a day for swing trades the budget then refused (13,000 tokens each, most of the
  quota of 50). A trade whose own stop does not fit the budget is now skipped before the AI is asked.
- Telegram is not set up on the server: nothing reached the owner, and the warning was logged for
  every notification (140 lines a day). It is logged once now. **The token and chat id still have
  to be set on the server.**
- The price subscription was torn down and set up again 51 times in the rollover hour
  (17:00-18:00 New York). The stale-feed watchdog now leaves that hour alone.

**"Make it fill more easily, with a reason and with profit"** (addendum M, the same day). The
filter that refused every break on 7 Dec, EMA200(1h), was measured on the nine years: without it
the intraday rule fills 15 times a week instead of 9.6, and the trades it adds lose (-0.027R a
trade in training, -0.086R in validation; untuned pairs -0.118R, t -3.1). The filter stays: more
fills that way are bought with money. What gives more fills without touching the rule is the
profile, so two were added with two trades at a time, each with its own odds.

**"Three at a time, and real research, no guessing"** (addendum N, the same afternoon). The owner
asked why the two-at-a-time profile trades intraday only and so seldom, and for three at a time.

- **The replay got an account mode** (`ta_replay.js --accounts`): a profile's instruments and
  modes replayed together under the loop's own guards in the loop's order (slots and floor before
  the rule runs, budget and lot after it). With every limit off it reproduces the standard replay
  order for order. The profile figures until then were a calculation over trades replayed one
  instrument at a time, and for the odds of the one-slot profiles that calculation was off.
- **Three at a time** (both profiles renamed, ids `builtin:port50-high3` / `builtin:port100-high3`):
  7.2 fills a week for $50 and 8.1 for $100, against 4.2 and 4.4 one at a time. 22% and 21% of
  the one-year windows doubled, 74% and 71% fell below the floor (one at a time: 16% / 54% and 22%
  / 56%). More trades reach the floor more often; they do not double more often.
- **Why not more**: the intraday rule fills 8.7 times a week on four instruments with no account
  in the way, a $5 budget takes one gold trade in three, and swing makes it fill less often (a
  waiting order holds a slot).
- **A defect found on the way**: a lot rounded up over the budget made the bot refuse a trade that
  fits one lot step smaller (3-11% of the FX intraday fills at $5). Fixed in `domain/lot-size.ts`;
  the trades it brings back are ordinary ones (+0.049R, t +0.6 in training).
- Every Port profile's description now carries the account replay's figures.
- Tools: `tools/replay/accounts/addendum-n.json`, `tools/replay/lot_step.py`,
  `tools/replay/late_entries.py`.

**"Far too little, raise it; but with a reason"** (addendum O, the same afternoon). The owner
watched a 0.01-lot trade make $0.67. A $50 account was replayed whole at every budget from $1.5 to
$10 a trade. No budget raises the average (the rules have no edge); what more risk buys is in the
table of `docs/strategy-research.md`: up to $2 a trade the account reached its floor in at most 5%
of the one-year windows, from $2.5 in 39-59%, from $8 in 73%, and the share of years that doubled
stops rising near 20% at $5-$6. Changed, each by a rule fixed before its replay: "Port $50" $1.5
to $2 a trade; "Port $50 · high risk" and "· 3 at a time" $5 to $6. Nothing above $6 is offered:
it does worse than $6 on both counts. The $100 profiles are unchanged (no budget from $3 to $8
beats them). Accounts: `tools/replay/accounts/addendum-o.json`.

**"Still far too little: double it, no test"** (the same afternoon, the owner's decision). Both
three-at-a-time profiles risk twice as much: "Port $50 · high risk · 3 at a time" $12 a trade and
a $36 daily stop, "Port $100 · high risk · 3 at a time" $20 and $60. Nothing was replayed for it,
and the descriptions say so and give the nearest replays ($50 at $10 a trade: 16% of the one-year
windows doubled, 81% fell below the floor; $100 at $10: 21%, 71%). The rule's entry, stop and
target do not move: the lot is the budget over the stop distance, so the lot doubles and the stop
and the target are each worth twice the dollars. To set an amount by hand: the Risk page, "Risk
per trade" and "Daily stop" (and "Max lot" per instrument, which caps the lot whatever the
budget), or `risk_per_trade` / `daily_max_loss` of the profile in
`zTraderService/src/risk-profiles/built-in-profiles.ts`, then restart and apply it again.

**A fourth step ("v4"), the same hour, the owner's decision.** Two new profiles, as three at a
time with two and a half times its amount: "Port $50 · high risk · 3 at a time · $30 a trade"
(`builtin:port50-high3-30`, daily stop $90) and "Port $100 · high risk · 3 at a time · $50 a trade"
(`builtin:port100-high3-50`, daily stop $150). Three slots, not four: a fourth slot was measured to
add next to nothing (addendum N). No replay; the descriptions say so. One stop takes 60% and 50%
of the account, and three at once more than it holds: on a real account of that size the broker's
margin limit decides before the stops do. Neither has a row in the odds table above.

**A guide to setting risk, in the dashboard** (the same evening). The owner asked where to change
the amounts by hand, then for that answer on the page: a question mark in the top bar opens "How to
set risk" (`web/src/features/help/`): the two ways to set it, each field of Settings → Risk limits
in a line, the lot of one EURUSD trade at $2, $6, $12 and $20, and four things to know (the 0.01-lot
floor that skips trades, half and quarter sizes, what can be lost at once, no edge). English or
Thai, switched in the dialog and remembered on the browser: the only bilingual text in the
dashboard, at the owner's request. Checked by its own three tests, the web typecheck and lint; the
large suites were not rerun (the owner: they cost too much CPU), and the dialog has not been looked
at in a browser yet.

The owner's first look at it found the Close button lying on top of the Thai button: it was placed
in the corner of the title by `position: absolute`, and the row ran under it. Close is now in the
title row after the language buttons with a gap, and all three are larger (36 px high). A test
fails if Close is taken out of the row again.

**Strategy tests (10 Dec 2026).** The owner wants to see whether the rules are good enough, each
trade on its own, whatever is still open or waiting: three new profiles, "Strategy test · $50",
"· $100" and "· $150" (`builtin:test50`, `test100`, `test150`). Each is "high risk · 3 at a time" of
its account ($12, $20 a trade; $150 takes $30) with the account's limits off: no cap on open or
waiting trades per instrument or in total, no daily stop, no floor, no pause after a loss. For it
"Open trades / instrument" takes 0 = no cap, as the total did already. Kept, because they are the
rule's and not the account's: one waiting order per instrument that a newer one replaces, no second
entry of a setup that is already working, hours and news blackouts, the first break of the day
only. Nothing was replayed for these;
the standard replay is this trading over nine years, and it found no edge. About 550 trades are
needed before a live result can tell +0.1R a trade from none. Only the tests of the changed parts
were run.

**Every trade can be traced back** (the owner: "the log must show afterwards why, what, how, and
what decided"). The bot already stored all of it on the order record when it sent an order; the
Trades page did not show it. Now each row of the trade log has a "Why" cell with the reason in one
line (score, rule, the AI's verdict, the reason), and a click opens "Why this trade": the rule that
fired and its score against the bar, the reason and what would have voided the setup, what was
sent, the rule's own proposal before the AI looked, the AI's answer (verdict, confidence, size,
reason, the risk and levels it named) or that it was not asked, how the lot was worked out, what
each guard read in that round (open trades, the day's result, the balance), the settings of that
round (profile, every risk limit, AI mode and model, build), and a link to the round's archive
file with the bars and indicators. `GET /api/dashboard/trades/:positionId/why`
(`src/trades/trade-why.ts`: nothing is computed, every field is what was stored). A position the
bot has no order for says so. Why a round opened no trade stays on the "Why no trade" tab.

**The "Why no trade" tab hung on another day and showed "Failed to fetch" when left open (10 Dec
2026, reported from the server).** The route is not the slow part: it answers from a tally in
memory. The web page was: a click on another day replaced the whole tab, the days included, with a
spinner until the network answered, with no limit on the wait; and one refresh that failed (the
tab is refreshed every 30 s, so a laptop waking up or a restart of the server is enough) replaced
the tab with the error until the next refresh. Now the row of days comes from today's answer and
never leaves the screen; the days that are over are read once in the background and kept, so a
click shows one without a request; only today is refreshed, 5 s after a failure instead of 30;
the request gives up after 10 s without an answer and is retried (`timeoutMs` of
`web/src/api/client.ts`); and a refresh that fails leaves the last answer in place under a line
that says so and from when (`RefreshFailed`), on the open-positions and trade-log tabs too. Not
found: why the connection to the server fails at all. That is between the browser and the server
and cannot be read from the laptop; this change makes the page ride it out, it does not remove it.

**Still open.** The server has to be redeployed to get this build; from then on the "Why no trade"
tab answers the question directly. The laptop cannot read the server's records (another API key).

**A loop must survive a push (11 Dec 2026).** The owner pressed Start on the server, pushed, and the
loop was off: Coolify redeploys on a push, and a restart leaves every loop off unless
`GOLD_RESUME_LOOP=true`. That switch existed for the gold loop only (`loop-state.json`); the Actor's
Sonic/Scalper loop kept its state in memory only. Now the Actor remembers too: `start()` and an
operator's `stop()` write `engine-state.json` (`RESUME_ENGINE`, `ENGINE_STATE_FILE`), a shutdown does
not (`close()` halts without writing, so a redeploy is not taken for a stop), and at start-up
`resumeEngine()` starts it again with the symbols and mode it had, or leaves it off when it was
stopped, never started, or the file cannot be read or is not valid. `docker-compose.yml` passes the
same `GOLD_RESUME_LOOP` to both and gives the Actor an `actor-data` volume (its root is read-only).
Tests: `zTraderActor/test/resume.test.js`. Server only: never set on the laptop (shared DEMO account).
The owner still has to set `GOLD_RESUME_LOOP=true` in Coolify and press Start once afterwards.

**Charts, positions and prices spinning for ever (11 Dec 2026, from the server).** After the
redeploy the chart and Open positions stayed on "Loading…", the ticks of all four pairs were 167 s old
and the log repeated "stale, re-subscribing" while cTrader said "connected". Reading of the code, not
seen in the server's log: the cTrader socket can stay open with nothing coming through it (no close,
no error), so our heartbeats go nowhere, every request waits for its timeout and re-subscribing on
a dead socket does nothing. Nothing checked for that. Now `ctrader.service.ts` notes the time of the
last message of any kind and, on a heartbeat tick, drops the socket when none came for 90 s
(`CTRADER_SILENCE_TIMEOUT_MS`), so the existing reconnect signs in again. Tests in
`test/ctrader-watchdog.test.js` (a silent socket is dropped; one that hears the broker is not).
Not known: whether the broker sends heartbeats on a quiet weekend socket; if it does not, a quiet
socket reconnects every 90 s (harmless, but visible in the log as "nothing came in").

## 18. Update of 14 Dec 2026: longer hours, measured and offered as a choice

**The request.** Research and extend the hours in which every instrument trades, without guessing;
then: keep the hours as they are, make the new ones an option, let more than one be picked, and have
the bot act sensibly where they overlap.

**What the research found** (addenda P and Q of the plan; `zTraderService/docs/strategy-research.md`,
"Other hours, each with a range of its own" and "Several sessions at once"):

- Addendum K had stretched the one window. This round gave every part of the day a range of its
  own, the way London trades the Asian range: eight blocks, each breaking the range of the six
  hours before it, on each of the four instruments and on the four together (40 cells), plus the
  seven untuned pairs. **None passed, and none passed the training years.** The hours stay.
- The least bad block is the New York open (range 03:00-09:00 New York, entries 09:10-12:00): 8.2
  fills a week at -0.002R, which is what London open makes (9.2 at -0.008R). The others cost
  0.02-0.07R a trade. Gold's spread in the Asia hours was never measured.
- Where two sessions overlap, four rules were replayed; none beat "London open keeps its hours".
- Several sessions at once cost what they cost alone, less about 1% of the fills (shared guards).
  London + New York open: 17.3 fills a week, -37R over 2018-2024 (London alone 9.2 a week, -26R).
  All eight sessions: 39 fills a week, -533R.

**What was built** (no rule value and no default changed):

- **Intraday sessions.** `src/gold/domain/intraday-sessions.ts` defines eight sessions (Asia open,
  Asia midday, Pre-London, London open, London midday, New York open, New York afternoon, New York
  close), each a range and its entry hours. `GOLD_INTRADAY_SESSIONS` (default `london`); the Bot
  page shows the list while intraday is ticked and the loop is stopped, with Bangkok and New York
  hours and each session's replayed figures; the Start request carries `sessions`; a saved profile
  may carry `strategy.sessions`; the status and the schedule dialog show what is selected.
- The loop reads the session open at the round's minute, hands its range to the rule, counts the
  first break per side per session, names the session in the reason, the AI's briefing and the
  trade record, and gates entries by the selected hours.
- The replay takes `--sessions` and `--overlap`; `tools/replay/day_map.py` and
  `tools/replay/session_mix.py` are the two analyses. The Actor passes `sessions` through.
- Tests: `test/intraday-sessions.test.js`, additions to `breakout-entry`, `breakout-ta`,
  `profile-bundles`, the terminal e2e file, the Actor's proxy test and the Bot page's web tests.

**Checks.** With London open alone the replay reproduces the file of 3 Dec order for order.

**Every trade says what it was, in the log and on the page (14 Dec 2026).** The owner asked for the
log to say, per trade, what opened, what closed, the stop and target, and the session. The ledger
(`src/trades/trades.service.ts`) now writes a journal line at the opening fill and one at the full
close (`src/trades/trade-journal.ts`), to the service log ("Trade journal: ...") and the activity
feed: side, lot, price, SL and TP with pips, the rule, the intraday session with its hours and
range; at the close what closed it, pips and R, net with gross, commission and swap, time held, and
a stop that was moved. Only live events are announced; history read back after a restart is not.
The position is linked to the bot's order by the id the order was sent with, so the link no longer
depends on which handler of the fill event runs first. The Trades page shows SL and TP columns and
the session beside the mode; the "Why this trade" dialog starts with "How it went" and names the
session. The build version moved from the bottom status bar, which clipped it, to the top bar.
Tests: `test/trade-journal.test.js`, `test/trade-why.test.js`, `test/e2e/trades-ledger.e2e.test.mts`,
`web/src/features/positions/TradeWhyDialog.test.tsx`, `web/src/app/versionEverywhere.test.tsx`.


## 19. Update of 15 Dec 2026: keeping open profit, and the trade review

**The request.** Trades reach +1R and more and then close at the lock with almost nothing. Let the
bot decide about stop and target with the AI's help, at given moments and not all the time (cost),
for open positions and for orders that wait for a fill; the purpose is to keep profit, not to let a
trade run unwatched until the profit is gone. Look back at every trade since 8 Dec: did the bot do
well, and what should improve? And gold "loses however it is traded". The day's work is written up
in `zTraderService/docs/backtests/2026-12-15-keeping-open-profit.md`.

**What the research found** (addendum R of the plan; `zTraderService/docs/strategy-research.md`,
"Keeping open profit, and orders that wait"):

- Five fixed rules for protecting open profit were replayed on 2018-2024 (a stop that follows half
  of the best open profit from +1R and from +0.5R, a tight trail near the target, closing a trade
  that has not shown +1R in six hours, closing intraday trades at 16:50 New York). **None passed.**
  Three made 25-37R less in the training years; the one that closed 65-68% of the trades in profit
  made less money in both periods.
- The profit that is given back is real: half of the fills show +1R and a third of those close at
  the lock; 12% of the fills show +0.6R to +1R and then lose a full R.
- A waiting swing order whose target the market reached first never filled afterwards, and fills in
  a later session were not worse: no new cancel rule.
- Gold at the London open made -0.065R and -0.068R a trade in the two periods (-50R in seven
  years), the only one of the four instruments negative in both. The bar set beforehand for
  removing it (t <= -2 in training) was not reached; it stays the owner's choice.
- The five live trades closed since 8 Dec all closed in profit (+3.55R on public bars). The lock
  and the trail saved two full losses and cost one target. Five trades carry no inference.

**What was built** (no rule value and no default instrument changed):

- **Trade review.** `src/gold/domain/trade-review.ts` names the moments and checks the answers;
  `GoldGeminiService.review()` asks; the position manager of `gold-automate.service.ts` now moves
  every stop first (`lockAndTrail`) and then asks at most one question a pass (`runReviews`).
  Moments of a position: +1R shown, half of the best open profit given back, 80% of the way to the
  target, 0.3R from an unmoved first stop, six hours without +1R, 16:30 New York, Friday afternoon,
  the rule proposing the other side. Moments of a waiting limit order: about to fill, a new
  session, the market at its target first. The answer may only take risk off (a closer stop, a
  close, a cancel). `GOLD_TRADE_REVIEW` = `off` | `advise` | `act` (default `act`, at the owner's
  request), `GOLD_TRADE_REVIEW_MAX_PER_DAY` (8), five reviews a trade; a review counts against the
  monthly AI cap, not the daily one. Dashboard: AI settings, "Trade review".
- Every review is stored on its order record (`reviews`); a close it asked for is labelled REVIEW
  in the trade log.
- **Unmeasured.** A language model has read the years the replay covers, so its answers cannot be
  replayed. The first measurement is registered in the plan: after 100 reviews that changed a
  trade, what happened against the untouched path.
- The replay takes `--manage` and `--cancel-target-first` and records the best and worst open
  result of every trade; `tools/replay/review_rules.py` and `tools/replay/gold_by_session.py` are
  the two analyses.
- Tests: `test/trade-review.test.js`, an addition to `test/e2e/trades-ledger.e2e.test.mts`,
  `web/src/features/ai/AiSettings.test.tsx`.

**Checks.** The replay regression (scalp 2024: 335 fills, +3.7R) and `--manage current` against the
saved replay of 3 Dec (4,406 orders, no line differs).

## 20. Update of 15 Dec 2026 (afternoon): what a trade review said, and gold

**What the owner asked.** (1) The "Why this trade" dialog of the gold sell closed that morning said
"Closed by: A trade review" and nothing else: which trigger fired, and what did the AI give as its
reason? "Put it in the log as well." (2) "Research for real why our gold still always loses, and
improve it."

**What a review said can now be read in three places** (nothing about trading changed):

- **The dialog.** `GET /api/dashboard/trades/:positionId/why` hands out `reviews`, every trade
  review stored on the order (`src/trades/trade-why.ts`, `tradeReviews`). "Why this trade" shows one
  block per review, "Trade review 1 of N": when it was asked, the trigger by name and in words with
  the figures of that moment, the price, the open result and the best one in R, the stop and target
  then, the AI's answer with its confidence, the AI's reason in its words, and what was done (done,
  nothing changed, advise only, or not done and why). A trade a review closed on a server from
  before this says where the reason is instead (activity feed, Telegram).
- **The journal.** The `CLOSED` line of a trade a review closed quotes it: `by a trade review (asked
  because <the trigger in words>; AI 7/10: <its reason>)`. The line is written the moment the
  broker reports the close, which is before the review record is stored, so the trade manager now
  writes the review's words on the order (`reviewClose`) together with the mark `reviewCloseAt`,
  before it sends the close.
- **The review's own line** in the service log and the activity feed carries the trigger in words
  and the AI's confidence: `trade review of position <id> (near_stop: the open result is ...):
  CLOSE (done) — AI 7/10: <reason>`.
- The trade log's status hint of such a trade says the same in short (`why.review` of a ledger row:
  the last review that changed the trade).
- Tests: `test/trade-why.test.js`, `test/trade-journal.test.js`, `test/trade-review.test.js`, a
  case in `test/e2e/trades-ledger.e2e.test.mts`, `web/src/features/positions/TradeWhyDialog.test.tsx`.

**Why gold loses (addendum S; the dated report is
`zTraderService/docs/backtests/2026-12-15-why-gold-loses.md`).** Registered before any number;
gold at both intraday sessions, full replays with `--max-open 4`.

- **The plain result.** Gold has no edge and pays its costs, like the pairs: -0.045R a trade over
  2018-2024 (1,546 trades), +0.091R in 2025-2026 (383 trades). Its trades end the way the pairs'
  trades end, and no part of the day drifts in the training years. What differs is the size of a
  loss: the median gold stop was $4.25 in 2018 and is $34.79 in 2026, and at 0.01 lot that is the
  money at risk, so a gold trade is one full $30 budget and half of the 2026 gold trades are over
  it. The rule's live record on gold is three trades.
- **Eight changes were replayed; seven failed** (five ways to manage the trade, the 20-day trend,
  the side by session). **The side of the 60-day trend** beat the rule by 70.9R in training
  (p 0.003) and 18.4R in validation, then made 3.3R less on 2025-2026, the last condition set for
  it. A fail: **no default of the bot changed.**
- **The follow-up check (S2)** held: 40, 90, 120 and 250 days are higher than the rule in both
  periods, and so are the three traded pairs with 60 days (+97.0R, +13.1R). By the rule fixed
  beforehand the filter was built as a setting that is off.
- **"Day trend" (off).** `GOLD_DAY_TREND` (`off`, or `XAUUSD=60`, several instruments
  comma-separated, 5-250 days); `day_trend` of the settings; Bot page, "Day trend", one row per
  instrument with Off / 40 / 60 / 90 / 120 days and what 60 days did in the replay. With it on, an
  intraday proposal against the side of the daily close's change is a round without a proposal
  (before the stale-order check and before the AI is asked), and so is a round in which the daily
  bars cannot be read; a trade the AI proposes on its own is held to it as well. The daily bars are
  read from the broker once a day and kept (`GoldBuilderService.dailyBars`). The round's trace
  carries what was read (`guards.day_trend`). Not part of a risk profile. The domain function
  (`src/gold/domain/day-trend.ts`) is the one the replay's `--day-trend` runs: with it the replay
  reproduces the research run of the whole history (1,222 orders, no line differs), and the
  regression check holds (scalp 2024: 335 fills, +3.7R).
- **Not done, and why.** Nothing changes the size of a gold loss at the smallest lot. The AI check,
  the trade review and the companion filter are not in the replay, so none of them was measured on
  gold.
- Tests: `test/day-trend.test.js` (the setting as text, the side of the trend, the guard of the
  round, the kept daily bars, the setting from the dashboard),
  `web/src/features/bot/DayTrend.test.tsx`.

**The analytics of the Trades page covered one instrument.** The owner's screenshot showed
"XAUUSD · last 30 days", two trades, a hold of "0m" and exits "other" / "n/a", while trades on the
pairs had closed in the same period.

- **Cause.** `GoldHistoryService.history` kept only the deals of the instrument selected in the
  header. The hold time was the close minus a field the broker does not send (`entryTimestamp` of
  the closing deal), so it was always about zero, and the 4h trend was read at the close instead of
  the entry. A close by a trade review or by the time exit was shown as "other".
- **Fix.** `GET /api/dashboard/history` returns every instrument the bot has a profile for
  (`instrument=all`, the dashboard's default; one key for one instrument), each row under its own
  instrument, with the sums per instrument (`by_instrument`) next to the totals. The time held runs
  from the position's opening deal to the close (`null` when it was opened before the period, shown
  as a dash), the 4h trend is read at the opening time, and `exit_kind` knows `REVIEW` and `TIME`.
  Closing deals on symbols without a profile are counted (`other_symbol_deals`) and said on the
  page. The page has an instrument picker (All and each instrument that has a trade), a "By
  instrument" block, a Symbol column, and the hold as "12h 58m". The rows are built by a pure
  function (`src/gold/records/history-rows.ts`). `GET /gold/history` (machines) keeps the selected
  instrument as its default and takes `instrument=all`.
- Tests: `test/trade-history.test.js`, `web/src/features/history/HistoryView.test.tsx`.

**Checked** (in a copy of the tree): `nest build`, `npm run typecheck`, eslint on the touched
files, the node tests of the touched parts (day-trend, trade-history, trade-why, trade-journal,
trade-review, breakout-entry, stale-orders, wait-cap, profile-bundles, intraday-sessions,
gold-guards), the dashboard and trade-ledger e2e files, and for the web `tsc -b`, eslint, and the
tests of the history, bot and positions features. **Not run:** the rest of the e2e suite, the full
web suite, `test:research`.

**After this update the loop is as it was**: nothing here starts or stops it, and no profile, mode,
instrument or default changed.

## 21. Update of 15 Dec 2026 (13:58): "Day trend" is on for gold by default

**Asked:** a default for the day-trend setting, for when no `GOLD_DAY_TREND` is set or its value is
not found, and the best value for it.

**This is the owner's choice, not a result.** The research verdict of section 20 stands: on gold the
filter beat the rule in training (+70.9R) and validation (+18.4R) and failed its last registered
condition (2025-2026: 3.3R less). What is left of gold with it makes about zero.

- **The default.** `RULE_DEFAULTS.day_trend` is `XAUUSD=60` (was `off`). No `GOLD_DAY_TREND`, a
  blank one, and one that cannot be read (said once in the log) all mean that default. Only `off`
  switches the rule off, in the environment or saved on the Bot page; what the Bot page saves comes
  before the environment. `GET /api/dashboard/settings` reports the default as `day_trend_default`,
  and the Bot page says it under the control.
- **Why 60 days.** The lookback fixed before the runs; the highest of the six in training and still
  higher in validation. Training and validation together: 60 days +89.3R, 120 days +88.6R, 90 days
  +84.3R, which cannot be told apart. Choosing 120 for its validation figure would be choosing on
  validation. No new replay was run.
- **The pairs are not in the default** (USDJPY was lower in validation, and nothing was registered
  to decide for them). They can be switched on per instrument on the Bot page.
- **What it does to a running bot.** After a deploy, a bot that has nothing saved for the setting
  starts leaving out intraday gold setups against the 60-day trend (about four in ten), and a round
  in which the daily bars cannot be read is not traded for gold. A bot on which Off was saved stays
  off. Scalp, swing and position trades and the other instruments are untouched.
- **The replay** applies the rule only with `--day-trend XAUUSD=60`: pass it to replay intraday gold
  as the bot now trades it; the earlier runs are repeated without it.
- Files: `src/gold/domain/rule-defaults.ts`, `src/gold/domain/day-trend.ts` (comment),
  `src/gold/gold-automate.service.ts` (`dayTrendRule`, `day_trend_default`),
  `web/src/features/bot/DayTrend.tsx`, `.env.example`, `README.md`, `docs/api.md`,
  `docs/strategy-research.md`, `docs/backtests/2026-12-15-why-gold-loses.md` (section "The
  default"), `tools/research/plan.md` (addendum S, "the default").
- Tests: `test/day-trend.test.js` (nothing set, blank, unreadable, `off`, the Bot page's choice
  before the environment), `test/e2e/dashboard.e2e.test.mts` (the default through the settings
  endpoint), `web/src/features/bot/DayTrend.test.tsx`.

**Checked** (in a copy of the tree): `nest build`, `npm run typecheck`, eslint on the service and
the e2e files (no error), `npm run test:instruments`, the e2e files that run rounds or read the
settings (dashboard, day-state, machine, terminal, trades-ledger), and for the web `tsc -b`, eslint,
prettier on the touched files and the tests of the bot feature. **Not run:** the rest of the e2e
suite, the full web suite, `test:research`, and no replay.

**After this update the loop is as it was**: nothing here starts or stops it. One default changed:
the day trend, as above.

## 22. Update of 15 Dec 2026 (15:12): the analytics fold

The owner's request: on a small window the table of the Trades page's "Analytics (30 days)" tab
showed four rows under the sums and the chart. A change of the page alone; nothing in the bot.

- **Two parts that fold one by one.** "Summary" (the sums and the chart) and "Trades" (the table),
  each under a bar that is clicked to fold or unfold it. What stays open takes the height of what
  was folded: the table alone fills the view; the summary alone gives the whole height to the chart.
  Next to each other the summary keeps to 45% of the view at most and the table has the rest.
- **What a folded part still says.** The folded summary's bar shows the total (trades, share in
  profit, net); the "Trades" bar always shows the number of trades. The choice of instrument sits in
  the summary's bar, so it works with the summary folded.
- **The chart has no fixed height any more** (it was 180 px): it is as high as the sums beside it,
  never under 240 x 180.
- **Every part scrolls on its own** (the view, the summary, the sums, the chart's cell, the table),
  so a view too small for a part scrolls instead of cutting it off.
- **Remembered** in the browser with the other terminal preferences (`analyticsSummary`,
  `analyticsTrades`); the folded table keeps the order it was sorted in. The "Trade history" panel
  of the Launchpad is the same view and folds the same way.
- Files: `web/src/components/Fold.tsx` (new), `web/src/features/history/HistoryView.tsx`,
  `web/src/shell/terminalStore.ts`. Tests: `web/src/features/history/HistoryView.test.tsx`.

**Checked**: the tests of the analytics view, of the app shell and of the chart (36), and in a copy
of the tree `tsc -b`, eslint and prettier for the web. **Not checked:** the page was not looked at
in a browser, so the heights are as written, not as seen. **Not run:** the rest of the web suite,
the service's tests, no replay.

**After this update the loop is as it was**: nothing here starts or stops it.

## 23. Update of 15 Dec 2026 (15:40): pages, date ranges, and panels that minimize

The owner's requests, one after the other while the work was going on: pages for the trade log,
the analytics and the open positions, with the pager above and under the table; the line of totals
of the trade log folding away on its own; a date filter with every figure following it; and on the
Bot page every panel of every tab minimizing (never closing) with the others taking its room.
Nothing here changes what the bot trades.

- **Pages (`DataTable`, `pagination`).** Open positions (the page and the Launchpad panel, not the
  compact copy in the context rail), "Trade log (all)" and the analytics table show 10, 25, 50 or 100
  rows a page, 25 unless chosen otherwise; the choice is one for all three and remembered
  (`tableRows`). The same pager is above and under the table: rows a page, "1–25 of 71", first,
  previous, next, last. Sorting goes back to the first page; another rows-a-page choice stays where
  the first row shown is.
- **The trade log loads on demand.** The server still sends 200 rows at a time. The pager counts
  every trade (`summary.open + summary.closed`), and the next 200 are asked for when a page reaches
  past the rows that are here. The "Load older trades" button is gone. A load that fails says so in
  a line with "Try again" and is not repeated by itself.
- **Totals fold on their own.** "Totals" at the left of the pager above folds the line "running ·
  closed · won · net" of the trade log away, and the "Open P&L" line of the open positions; each
  on its own, remembered.
- **Date range, trade log.** "Opened from … to …" (days of the viewer's clock, both ends counted) is
  applied by the server: `GET /api/dashboard/trades` takes `from` and `to` (ms), and the rows, the
  totals and so the number of pages are of that range. Without a range nothing changed.
- **Date range, analytics.** "Closed (UTC) from … to …" narrows the trades of the 30 days that were
  loaded, in the browser: the sums, the lines per instrument, the chart and the table follow, also
  together with one instrument. It cannot reach further back than the 30 days.
- **Bot page: panels that minimize.** Every panel of Trader, AI, Risk and System has a "minimize"
  button in its title bar. A minimized panel is not closed: it sits as a button in a bar above the
  panels of its tab, and one click there brings it back. What stays open takes the room: the open
  panels of a row share its width (one alone has all of it: with "Analysis rounds" minimized,
  "Execution control" is as wide as the page), a row with none open takes no height, and the two
  logs grow into the height the window has left (320 and 360 px are now their least). What is
  minimized is remembered (`minimized`); "Reset" on the Settings page brings everything back. The
  panels' contents scroll sideways when the panel is narrower than they are, instead of being cut.
- Files: `src/trades/trades.service.ts`, `src/trades/dto/trades.dto.ts`, `docs/api.md`; web:
  `components/DataTable.tsx`, `components/DateRange.tsx` (new), `components/PanelDeck.tsx` (new),
  `components/deckLayout.ts` (new), `components/Fold.tsx` (`FoldButton`), `lib/paging.ts` (new),
  `lib/dayRange.ts` (new), `shell/terminalStore.ts`,
  `features/positions/TradeLog.tsx`, `features/positions/PositionsTable.tsx`,
  `features/history/HistoryView.tsx`, `pages/BotPage.tsx`, `api/dashboard.ts`, `api/queryKeys.ts`,
  `data/queries.ts`.
- Tests: `test/e2e/trades-ledger.e2e.test.mts` (a range: rows and totals, with the page cursor),
  `test/e2e/terminal.e2e.test.mts` (the range through the endpoint; a range that is not a number is
  refused); web: `components/DataTable.test.tsx`, `components/PanelDeck.test.tsx`,
  `pages/BotPage.test.tsx`, `features/positions/PositionsTable.test.tsx`,
  `features/history/HistoryView.test.tsx`.

**Checked** (in a copy of the tree): `nest build`, `npm run typecheck`, eslint on the service and
the e2e files (no error, the 189 warnings there were before), the e2e files of the ledger and of the
terminal endpoints (31 tests), and for the web `tsc -b`, eslint with no warning allowed, and the
whole web suite (30 files, 163 tests: the shared table and the Bot page are used all over).
**Not checked:** none of it was looked at in a browser, so the widths and heights are as written,
not as seen. **Not run:** the rest of the e2e suite, `test:instruments`, `test:research`, no replay.

**After this update the loop is as it was**: nothing here starts or stops it.

## 24. Update of 15 Dec 2026 (17:05): what closed a trade, and a breadcrumb that leads back

Two requests of the owner, in this order: the "other" in the Exit column of the analytics says
nothing ("what does it tell, which reason?"), and every step of the breadcrumb under the top bar
should lead back to its page. Nothing here changes what the bot trades.

- **Why "other" said nothing.** The analytics compared the closing price with the stop and the
  target the order was *opened* with. A stop the bot moved afterwards (the lock at +1R, the trail,
  a trade review) and a market close by hand are at neither, so all of them fell into "other".
- **The Exit column now reads the trade ledger too.** The ledger keeps what the broker's closing
  order was (a stop order, a target order or a market close), written when the close happened.
  `GET /api/dashboard/history` hands those reasons to the rows (`TradesService.closeReasons`), and
  `exitKind` (`src/gold/records/history-rows.ts`) names:
  - `MANUAL`: a market close the bot did not ask for (the dashboard, the broker's app, "Close all");
  - for a stop order that filled away from the first stop, the nearest level on record: `LOCK` (entry
    +0.1R, the bot's own orders only), `TIGHTENED` (the stop the last applied `TIGHTEN` review left;
    shown as "REVIEW SL"), else `TRAIL` when it closed at +0.75R or better (the trail never sits
    nearer), else `MOVED` (shown as "MOVED SL": the records do not say what moved it);
  - `SL`, `TP`, `TIME`, `REVIEW` as before, the nearest level winning where two are within the
    tolerance.
  `other` is left for a trade the ledger has no closing order for (it closed while the service was
  not connected): nothing is guessed from the price alone. `GET /gold/history` (machines) has no
  ledger and answers as before.
- **Every label explains itself.** Pointing at a label of the Exit column says what it means
  (`web/src/features/history/exitKinds.ts`), "other" included.
- **Breadcrumb.** Every step before the last is a link: Home to the terminal, the menu entry to its
  page, and under the archive the mode of a round to the list of that mode's rounds
  (`/archive?mode=intraday`). The archive list narrowed to a mode shows the mode as its last step, so
  "Archive" there leads back to every round. The last step is the page itself and is not a link. The
  logic moved out of the top bar into `web/src/shell/breadcrumb.ts`; a path that only starts like a
  menu entry is no longer taken for it.
- Files: `src/gold/records/history-rows.ts`, `src/gold/records/gold-history.service.ts`,
  `src/trades/trades.service.ts`, `src/dashboard/dashboard.controller.ts`, `docs/api.md`; web:
  `api/types.ts`, `features/history/exitKinds.ts` (new), `features/history/HistoryView.tsx`,
  `shell/breadcrumb.ts` (new), `shell/TopBar.tsx`.
- Tests: `test/trade-history.test.js` (each kind, with and without the ledger, and through the rows),
  `test/e2e/trades-ledger.e2e.test.mts` (the reasons of a set of positions; none for a close read
  back from history); web: `features/history/HistoryView.test.tsx` (the labels and what they say),
  `shell/breadcrumb.test.ts`, `shell/TopBar.test.tsx` (from a round back to its mode, the archive,
  home).

**Checked** (in a copy of the tree): `nest build`, `npm run typecheck`, eslint on the service and
the e2e files (no error, the same 189 warnings), `test/trade-history.test.js` (5 tests), the e2e
files of the ledger and of the dashboard (28 tests), and for the web `tsc -b`, eslint with no
warning allowed, and the tests of `src/app`, `src/shell` and `src/features/history` (8 files, 46
tests). **Not checked:** not looked at in a browser, and the rows of the server are not at hand
here: which of its "other" rows turn into which label depends on what its ledger holds.
**Not run:** the rest of the e2e suite, the rest of `test:instruments`, the rest of the web suite,
`test:research`, no replay.

**After this update the loop is as it was**: nothing here starts or stops it.

## 25. Update of 15 Dec 2026 (20:26): the Settings page scrolls again

The owner's report, with a screenshot: on Settings (reached with the Risk button of the top bar) the
risk profiles are cut off at the bottom of the window, nothing scrolls and there is no scroll bar.

- **Why.** A panel is as tall as the box around it by default and clips what does not fit; that is
  right in a workspace cell, where the panel's own body scrolls. On this page the panels are told not
  to scroll (`scroll={false}`: the page body is meant to), and three of the four sat directly in that
  body, so each was held to the height of the window and cut off the rest: the lower half of every
  profile card with its Apply button, and every row of cards below the first. The body around them
  never grew, so it had nothing to scroll. It showed once the profiles outgrew one screen.
- **The fix.** The four panels of `web/src/pages/SettingsPage.tsx` take the height of what they hold
  (`height: auto`), and the page body scrolls. The same list on the Bot page (Risk tab) was not
  affected: there a row of panels is as high as what it holds, inside a body that scrolls.
- **Test.** `web/src/pages/SettingsPage.test.tsx`: on each of the four tabs the panel is not held to
  the frame and the scrolling box is the page body. It fails without the fix (`height: 100%`).

**Checked:** that test (1 file, 1 test), `tsc -b`, eslint with no warning allowed and prettier on the
two files. **Not checked:** not looked at in a browser. **Not run:** the rest of the web suite, the
production build of the web, anything of the service.

**After this update the loop is as it was**: nothing here starts or stops it.

---

## 26. Update of 16 Dec 2026 (16:49): a waiting order out of reach, and a date picker

**The owner's question**, with the open-positions table: a waiting EURUSD SELL LIMIT, six hours
old, 104.5 pips from the market (1.39 times its stop distance). Why was it not reviewed, is it too
far to fill, has its reason changed, how do others handle this, "research for real, no guessing".

**What the research found** (addendum T of the plan; `zTraderService/docs/strategy-research.md`,
"A waiting order far from the price"; the day's report is
`zTraderService/docs/backtests/2026-12-16-a-waiting-order-far-from-the-price.md`):

- Such an order almost never fills: of the swing limit setups of 2018-2024 seen a full stop
  distance or more from their entry at a whole hour, 3 of 491 filled later; none of 176 beyond 1.5.
- Six hours of waiting is the usual case (63% still wait then; about one setup in ten ever fills).
- A rule that drops such setups changes 3 to 5 fills in seven years and no total (full replays,
  `ta_replay.js --drop-far swing=<X>`, a research option): it does not pass.
- It had not been reviewed for being far because distance was not a moment of the trade review.

**What the owner then asked for:** waiting for the 12-hour cap is too long; an order without a
chance has to be taken off by the review, with a real reason. Built as the owner's choice, not as
a pass:

- **"Out of reach"**, a fourth moment for a waiting limit order (`out_of_reach`,
  `zTraderService/src/gold/domain/trade-review.ts`): the price is 1.0 stop distances or more from
  the entry, an hour or more after the setup was found. Swing only; nothing else was measured.
- **The record answers, not the AI.** Measured first at the pace the review looks (part 3 of the
  addendum, 5-minute closes): 560 of 2,092 setups reach that distance, 4 of them filled later and
  those lost 2.97R together. So the answer is CANCEL with those figures as the reason: no AI call,
  no wait for a free question, no room needed under the day's eight reviews. Under `advise` it is
  recorded only; under `off` nothing happens. A cancel the broker refuses is tried once more.
- **After the cancel** the setup is not sent again while the rule keeps proposing it, as after
  every review cancel. The activity log, Telegram and "Why this trade" name the record as the one
  that answered.
- **What it is not:** a gain. It ends a wait seven to nine hours before the cap would, on about 80
  orders a year.

**The date picker.** The owner asked for a proper date picker on Trades, "Why no trade", in place
of the row of day buttons. `zTraderService/web/src/components/DayPicker.tsx`: a date field with a
calendar (MUI X Date Pickers 9.18.0, the version of the charts package already in use, with
dayjs), an arrow to the day before and to the day after, and "Today". Only days with a record can
be picked; the others are greyed and the arrows step over them. The days stay UTC days by name:
nothing converts a clock. The picker is loaded with the Trades page only (its part of the bundle
goes from 20 kB to 188 kB, 58 kB compressed).

**Checked:** `test/trade-review.test.js` and `test/trade-why.test.js` on a build of a copy (65
tests), the service's typecheck, eslint on the three changed source files (no error);
`WhyNoTrade.test.tsx` and `TradeWhyDialog.test.tsx` (15 tests), the web's `tsc -b`, eslint with no
warning allowed and prettier on the changed web files, the production build of the web in the
copy, `npm ci --dry-run` against the new lock file; the replay tool without the new option
reproduced the saved swing replay order for order. **Not checked:** not looked at in a browser;
the new moment has met a stub of the broker only. **Not run:** the rest of the service's tests,
the end-to-end tests, the rest of the web suite, any replay beyond the three of addendum T,
2025-2026.

**After this update the loop is as it was**: nothing here starts or stops it. A deploy restarts the
service on the server; the loop is off after a restart unless the server is set to resume it.


---

## 27. Update of 16 Dec 2026 (17:42): the review is enabled or disabled and runs with or without the AI; cancelled waiting orders in the trade log; every panel folds

**What the owner asked for** that evening, in four messages: the review is enabled or disabled as a
choice of its own, and once enabled a second setting, "AI review mode", says whether it uses the
AI, without the AI by default, and nothing may break; the log says which review setting is in force
and whether the AI is used; a waiting order that was closed before it became a position shows in
the history with why; every card and group folds, on every page.

**The trade review: two settings** (the AI panel; `GOLD_TRADE_REVIEW`, `GOLD_TRADE_REVIEW_AI`):

- **Trade review: Disabled or Enabled.** Disabled is `off`: nothing is reviewed. Enabled keeps the
  choice of what an answer does, Act (applied, the default) or Advise (recorded, nothing changed).
- **AI review mode: Without AI (the default) or With AI.** Shown only while the review is enabled.
  - *Without AI* no AI call is made. Only the one moment a measured record can answer is reviewed:
    a waiting swing limit order out of reach (1.0 stop distances or more from the price, an hour
    or more after the setup was found), answered CANCEL by the record of addendum T (560 such
    setups, 4 filled later, those lost 2.97R together). Open positions are not reviewed, nor the
    three other moments of a waiting order: those need someone to read the chart.
  - *With AI* every moment is put to the AI with the bars, as before. "Out of reach" goes to the
    AI as well, with the record in the question; when the AI cannot be asked (no key, the day's or
    the month's cap) or gives nothing usable, the record answers that one moment. Every other
    moment waits for the AI.
- **What this changes on a bot that had the review on.** Until this update an enabled review asked
  the AI at every moment. With nothing set it now runs without the AI: reviews of open positions
  stop until "AI review mode" is set to With AI (or `GOLD_TRADE_REVIEW_AI=true`). The stop lock at
  +1R and every other rule that never asked the AI are untouched.
- **Unmeasured, the owner's choice**, like the review itself (addendum R): nothing here was
  replayed, and no number of a traded rule changed. The saved setting survives a restart with the
  other dashboard settings.

**The log says it.** At the start of the service and whenever a review setting is changed, one
line goes to the service log and the System log, for example
`trade review: enabled, act (answers are applied) · AI: not used (a waiting order out of reach is answered by the measured record; the moments only an AI can answer are not reviewed; no AI call)`.
Every review line ends with the mode and who answered: `· review mode act, AI asked`,
`AI not used (answered by the measured record)` or
`the AI gave no answer (answered by the measured record)`.

**Cancelled waiting orders in the trade log.** They were missing because the trade log lists the
ledger of positions, and an order cancelled before it filled never became one.

- The service: `GET /api/dashboard/trades?cancelled=1` adds the orders the bot cancelled itself
  (record `CANCELLED`, no position) to the list in time order, with their count in the summary;
  without the parameter the answer is what it was. `GET /api/dashboard/orders/:uuid/why` gives why
  the order was sent. The time of a cancel is kept from now on (`cancelledAt` on the order
  record); for an older record the last change of the record stands in.
- The page (Trades, "Trade log (all)"): the row reads "Cancelled · Review" when a review took it
  off and "Cancelled · not filled" for another rule of the bot (the wait cap, a stale setup, the
  loop switched off), with the waiting price, the time it waited and the reason in the bot's
  words; its dialog shows why it was sent and why it was cancelled, and that nothing was won or
  lost. The summary counts them ("N cancelled before filling").
- **Not listed:** an order a later round of the same setup replaced (its record keeps no cancel),
  and an order that ended at the broker without the bot (expired, or cancelled by hand).

**Folding.** Every panel has a button in its title bar that folds it down to that bar and back:
the four workspaces of the Terminal (the panels below move up), Chart, Strategy, Trades, News,
Settings, My account, Archive, the two Admin pages and the three panels of the context rail; a
folded panel hands its room to its neighbours where the page has any to give. Every group of the
AI panel folds as well. The Bot page keeps its Minimize, which docks a panel above the rows. What
is folded is remembered in the browser with the other preferences of the terminal.

**Files.** Service: `src/gold/domain/trade-review.ts`, `src/gold/domain/rule-defaults.ts`,
`src/gold/gold-automate.service.ts`, `src/gold/ai/gold-gemini.service.ts`,
`src/trades/trades.service.ts`, `src/trades/dto/trades.dto.ts`,
`src/dashboard/dashboard.controller.ts`, `src/orders/schemas/order.schema.ts`, `.env.example`.
Web: `features/ai/AiSettings.tsx`, `features/ai/aiOptions.ts`, `features/positions/TradeLog.tsx`,
`features/positions/TradeWhyDialog.tsx`, `features/positions/tradeWhyText.ts`,
`components/Panel.tsx`, `components/FoldGroup.tsx`, `workspace/Launchpad.tsx`,
`shell/terminalStore.ts` and the pages. Tests: `test/trade-review.test.js`,
`test/stale-orders.test.js`, `test/e2e/trades-ledger.e2e.test.mts`,
`test/e2e/terminal.e2e.test.mts`; `AiSettings.test.tsx`, `TradeLogCancelled.test.tsx`,
`TradeWhyDialog.test.tsx`, `Launchpad.test.tsx`, `PanelFold.test.tsx`.

**Checked**, on a build of a copy of this tree: the service's build and typecheck, eslint on the
source and the end-to-end tests (no error), prettier, `npm run test:instruments` (369 tests in its
node runs, none failed), `npm run test:e2e` (175 of 175); the web's `tsc -b`, eslint with no
warning allowed, the whole web suite (36 files, 210 tests) and the production build of the web.
Prettier on the web names one file this update did not touch (`features/help/riskGuide.ts`).
**Not checked:** not looked at in a browser: the folding, the new settings and the new rows are
checked through the page's elements only, so how they look is unseen; nothing was sent to the
real broker, the cancels met a stub. **Not run:** any replay (no number of a traded rule changed).

**After this update the loop is as it was**: nothing here starts or stops it. A deploy restarts the
service on the server; the loop is off after a restart unless the server is set to resume it.

## 28. Update of 17 Dec 2026 (02:18): reviewing a running position was researched; the owner's switches on the review and on waiting orders at the close of a window

**What the owner asked for** in the night of 16 to 17 Dec, in this order: what happens to an order
or a position that waits past the end of a trading window; that no AI call is spent outside the
windows unless something is open or waiting; that a running position is watched in case its
reason changes, without a careless review cutting a trade that would have run ("research this for
real"); that every such worry becomes an option the owner controls, each by itself; and, while
that was being built, that these options are settings inside the web app after sign-in and not
lines of the server's environment, placed where they belong.

**Answered from the code first.**
- The AI is called in two places only: the entry check inside a round, and the trade review. A
  round of scalp or intraday outside its window is skipped before data, TA and AI. Swing and
  position have no window. The review asks only when a position or a waiting limit order exists
  and one of its moments fires.
- The every-minute pass (stops, lock, trail, then the reviews) runs whatever the windows say.
- A window stops new orders only. A waiting order stays at the broker until its own expiry (an
  intraday stop order: two hours), so it can fill after the close. Nothing cancelled it then.
- Stop orders are never reviewed, with or without the AI. Recorded as "not planned" in `TODO.md`.

**The research (addendum U).** One fixed answer (close, tighten 0.25R behind the price, to half of
the open profit, to entry +0.1R) given every time at one moment of an open position, by the full
replay, against the same replay that leaves the trade alone: ten variants on intraday (London
open, four instruments) and ten on swing (three pairs), 2018-2024.
- **None of the twenty passes, and none is harmful** by the registered rules.
- A wrong call costs two to eight times what a right one gains. An answer other than "leave it"
  pays only when it is right in about 2 of 3 cases after half of the open profit has gone, 9 of 10
  near the first stop, a little over half at the first +1R.
- The rule proposing the other side fires in 1 of 100 trades, with the trade at -0.5R: too late
  to keep a profit and too rare to measure.
- Whether the AI is right that often is not known: the order records readable here hold 78 orders
  and no review.
- The replay tool got `--review <moment>=<answer>`; without it its output is byte for byte what
  it was. Analysis: `tools/replay/review_moments.py`. Report:
  `zTraderService/docs/backtests/2026-12-17-reviewing-a-running-position.md`; section "Reviewing a
  running position" of `docs/strategy-research.md`; plan, addendum U.

**The review's question quotes the record of its own moment.** For the four measured moments of
an open position the question now says how many trades come to that moment, what each fixed
answer did over the seven years and how often an answer has to be right; the instructions say
that none of the twenty beat leaving the trade alone. A change of the question only: what it does
to the AI's answers is not measured.

**The switches** (each by itself; every default is what the bot did before; none was measured).
They are settings of the web app: saved from the dashboard, kept in the settings file with the
others, not read from the environment, not in `.env.example`, not part of a risk profile.

| Where in the app | Switch | Default |
|---|---|---|
| AI panel, "Review moments" | each of the 8 moments of an open position (with the AI only) | all on |
| AI panel, "Review moments" | each of the 4 moments of a waiting order | all on |
| AI panel, "Review limits" | a review may tighten the stop / close the position | both |
| AI panel, "Review limits" | apply an AI answer from confidence | any |
| AI panel, "Review limits" | room a tightened stop keeps from the price | 0.25R |
| Execution control, "When a window closes" | keep or cancel the waiting orders of scalp / intraday | keep |

- The AI panel is on the Terminal (AI workspace), the Bot page and the Settings page; Execution
  control is on the Terminal (Trader and Ops workspaces) and the Bot page. The two review groups
  come right after "AI review mode" and fold like the others; "Review limits" is shown with the AI
  only, because it limits the AI's answers. Each moment carries what the replay said about it.
- An answer that is switched off is not offered to the AI (it is taken out of the answer schema
  and of the instructions) and is recorded without being applied if it comes all the same. With
  neither answer allowed, positions are not reviewed and no AI call is spent on them.
- An AI answer under the minimum confidence is recorded and reported, and nothing is changed. The
  measured record that answers an order out of reach has no confidence and is not held back.
- A stop the AI proposes nearer to the price than the room asked for is refused; the trade keeps
  the stop it has. 0.25R stays the least a review accepts.
- "When a window closes" set to Cancel: at the first look after the window of that mode has
  closed (within a minute), its waiting orders are cancelled and listed in the trade log with the
  reason; a news blackout is not the end of a window; positions are never touched. With several
  intraday sessions selected an order is kept while any of them is open.
- The lock at +1R and the trail from +1.5R are not reviews: none of this touches them.
- When a switch is not at its default, the review's line in the log ends with "limits: ...".

**Not measured, and said so in the app:** what these limits do to the result, and what cancelling
at the close of a window does (the replay keeps a waiting order until its expiry). Measuring the
second is an open item in `TODO.md` and waits for the owner's word.

**Files.** Service: `src/gold/domain/trade-review.ts`, `src/gold/domain/rule-defaults.ts`,
`src/gold/domain/session-gate.ts`, `src/gold/gold-automate.service.ts`,
`src/gold/ai/gold-gemini.service.ts`, `tools/replay/ta_replay.js`,
`tools/replay/review_moments.py`, `tools/research/plan.md`. Web: `features/ai/ReviewLimits.tsx`
(new), `features/ai/AiSettings.tsx`, `features/ai/aiOptions.ts`, `features/bot/WindowClose.tsx`
(new), `features/bot/ExecutionControl.tsx`, `api/types.ts`. Tests: `test/trade-review.test.js`,
`test/e2e/terminal.e2e.test.mts`; `ReviewLimits.test.tsx`, `WindowClose.test.tsx`,
`AiSettings.test.tsx`. Docs: `docs/api.md`, `docs/strategy-research.md`, the day's report,
`TODO.md` (new, at the root of the repository).

**Checked**, on a build of a copy of this tree (never in the live folder): the service's build and
typecheck; eslint on the source and the end-to-end tests (no error; the 190 warnings that were
there before); prettier on the changed files; `npm run test:instruments` (383 tests in its four
node runs, none failed; `test/trade-review.test.js` alone: 82, of which 16 are new); `npm run
test:e2e` (176 of 176, one new: the settings saved one by one and refused whole when one cannot be
read); the web's `tsc -b`, eslint with no warning allowed, the whole vitest suite (38 files, 223
tests; 14 new in `ReviewLimits.test.tsx` and `WindowClose.test.tsx`) and `vite build`. The web's
prettier flags one file this update did not touch (`features/help/riskGuide.ts`). The replay's
checks were run before the variants of addendum U were read (335 fills and +3.7R on scalp 2024;
byte for byte without `--review`); the replay tool was not changed after that.

**Not checked:** nothing was looked at in a browser (the layout of the new groups is tested by
what they contain and save, not by eye); no order was sent to a broker and no AI was asked (the
tests use stand-ins for both); the 2025-2026 bars were not read; the server's records and log
cannot be read from here. No local build of the live folder and no start, as the owner said.

**Pushed** on 17 Dec 2026 at 02:24, when the owner said so (this section was written before that,
unpushed): one commit, the same tree on both repositories. After this update the local loop is as
it was: nothing was started, stopped or restarted here. A push redeploys the server; what the
server did after it cannot be seen from here.

## 29. Update of 17 Dec 2026 (11:15): the trade log has figures, and a symbol filter that moves them with the days

**What the owner asked for:** on the Trade log (all) tab, win and loss, profit and loss, the win
rate and the other figures of a trade log, taken from the filters, with a symbol filter added next
to the days; in the place where the net result was shown, but better, more detailed and bigger, and
folding away as it did before. And: the figures change with the days and the symbol.

**What was built.**
- **The service.** `GET /api/dashboard/trades` takes `symbol=EURUSD,XAUUSD` beside `from` and
  `to`. The rows, `summary`, the cancelled orders and the new `stats` are all of the days and the
  symbols together, for every trade of them and not for one page (the first page of 200 is not what
  the figures are made of). `symbols` lists every instrument of the ledger whatever is picked, so
  the choices do not disappear when one is chosen. `stats` comes from `src/trades/ledger-stats.ts`,
  a plain function of the closed trades: wins, losses, breakeven, win rate, the money (net, gross,
  commission, swap), profit factor, average win and loss, payoff, net per trade, best and worst,
  how long a trade is held (mean and median), lots, the longest runs of wins and losses and the
  run the log ends on, the deepest dip of the running net, the running net after each close (at
  most 160 points) and the same split by symbol, side, mode and what closed the trade. A win is a net
  result above zero (the broker's own figure, fees inside); a breakeven ends a run. A cancelled
  order is no trade and is in none of the figures.
- **The page** (Trades, Trade log (all)). The line of totals is now a panel: the net result and the
  win rate at 34 px with a bar of won, even and lost, the running net as a line, fifteen figures
  with what each means on hover, and four splits with the share won as a bar. It still folds with
  the "Totals" button, and what is folded is remembered. A tall panel scrolls on its own and never
  pushes the table out. Next to the days there is a row of symbol buttons ("All symbols" and one
  for every instrument of the ledger, any number at once); every change goes to the server, and the
  panel says in words what it is of ("Opened from 2 Dec 2026 · XAUUSD"). While another pick loads
  the last figures stay on screen, dimmed. With nothing closed in a pick the panel says so in one
  line. The line on top (running, closed and won, cancelled before filling) is as it was.
- **An older server** that sends no `stats` or `symbols` gets the old line with the net result and
  no symbol buttons (it would ignore the pick).

**Files.** Service: `src/trades/ledger-stats.ts` (new), `src/trades/trades.service.ts`,
`src/trades/dto/trades.dto.ts`, `src/dashboard/dashboard.controller.ts`, `docs/api.md`. Web:
`features/positions/TradeStats.tsx` and `tradeStatsText.ts` (new), `TradeLog.tsx`, `api/types.ts`,
`api/dashboard.ts`, `api/queryKeys.ts`, `data/queries.ts`. Tests: `test/ledger-stats.test.js` (new, 9;
added to `test:instruments`), `test/e2e/trades-ledger.e2e.test.mts` (2 new: the pick narrows the
rows, the totals and the figures with the range; it holds for the cancelled orders too),
`TradeLogStats.test.tsx` (new, 12: the figures follow the days and the symbols, folding, an older
server, the edge cases).

**Checked**, on a build of a copy of the tree (never in the live folder): service build, typecheck,
eslint (no error), prettier on the changed files, `test:instruments` (392 tests in its node runs,
none failed), `test:e2e` (178 of 178); web `tsc -b`, eslint with no warning allowed, prettier on
the changed files (the one file it flags was not touched), the whole vitest suite (39 files, 234
tests) and `vite build`.

**Not checked:** the panel was not looked at in a browser: its layout (the tiles, the line, how a
narrow window wraps it) is tested by what it contains and does, not by eye. Not committed and not
pushed: the request did not say push. Nothing was started or restarted; the loop is as it was.

## 30. Update of 17 Dec 2026 (12:26): lost on the trade log's top line; a loop that was running is kept across the deploy that brings GOLD_RESUME_LOOP

**What the owner asked for:** the trade log's top line should say how many were lost as well; and
the owner set GOLD_RESUME_LOOP on the server so that a deploy does not stop the loop, yet after the
last deploy the loop was stopped: is that a bug?

**The top line** of the trade log's totals now reads "13 closed · 9 won · 4 lost (69% won)", won in
green and lost in red, with "· N even" when a trade broke even. A server without the figures keeps
the old line.

**The loop after a deploy: what the code did, and the gap.** With GOLD_RESUME_LOOP=true the service
resumes the loop at start-up when `loop-state.json` (in the data volume) says it was running. That
file was written only by a Start or a Stop pressed **while the setting was already in the running
container**. So a loop started before the setting reached the server left nothing behind: the
deploy that brought the setting, and every deploy after it, came up with the loop off, until Start
was pressed once more under the setting. The notes said "press Start once afterwards"; nothing on
the page said it. Whether that is what happened on the server cannot be seen from here (no access to
its log or its volume); it is the one way in the code that a deploy with the setting on leaves a
running loop off, apart from the setting not reaching the container.

**Fixed:**
- Every Start and Stop is written down whether the setting is on or not; the file is still read
  only with the setting on, so the laptop (where it is never set) never resumes anything. A loop
  running when the setting is added now keeps running across the deploy that brings it.
- The setting is read as on with quotes around "true" as well (a value typed as `"true"` in a deploy
  tool can keep its quotes), besides capitals and spaces. Anything else is off.
- At every start one line in the service log and the System log says what was decided and why: the
  setting is not "true" (and whether the loop was running before), on and resumed, on but stopped
  before, on but nothing saved yet (press Start once), on but the saved state cannot be read.
- `GET /gold/status` reports `resume_after_restart: { on, saved, saved_at }`, and the Bot page shows it
  under Execution control as "After a deploy or restart: runs again / stays off / off: GOLD_RESUME_LOOP
  is not "true" in this server's environment". That is how the owner can see the setting reached the
  server without its log.
- The Actor (Sonic/Scalper) had the same gap with `RESUME_ENGINE`: it now writes its state whenever
  `ENGINE_STATE_FILE` is given (the compose file gives it on the server; on the laptop nothing is
  written, as its `data/` is not ignored by git), and reads `"true"` with quotes too.

**What the next deploy does:** if the last Start on the server was pressed while the setting was
already in the container, the loop comes back; if not, it is off this one time, the Bot page says why,
and after one Start every later deploy keeps it running.

**Files.** Service: `src/gold/gold-automate.service.ts`, `README.md`, `docs/deploy.md`,
`docs/go-live.md`. Web: `features/bot/ResumeNote.tsx` (new), `features/bot/ExecutionControl.tsx`,
`features/positions/TradeStats.tsx`, `api/types.ts`. Actor: `src/config/env.js`. Tests:
`test/profile-bundles.test.js` (the resume tests rewritten: written without the setting, resumed after
the setting is added, quotes, the start-up line), `zTraderActor/test/resume.test.js`,
`ResumeNote.test.tsx` (new), `TradeLogStats.test.tsx`.

**Checked**, on a build of a copy of the tree: service build, typecheck, eslint (no error), prettier on
the changed file, `test:instruments` (395 tests in its node runs, none failed), `test:e2e` (178 of
178); web `tsc -b`, eslint, vitest (40 files, 239 tests), `vite build`; the Actor's `npm test` (99 of
99) and `npm run lint`. Not checked: the server itself (its environment, its volume, its log) and the
page in a browser. Not committed and not pushed: the request did not say push. Nothing was started.

## 31. Update of 17 Dec 2026 (13:26): is there another symbol worth trading? No (addenda V and W)

**What the owner asked for:** which other symbols have a chance of winning when traded; find out
for real, with research.

**The answer: none.** The bot's rules as they trade, on each of the 27 other instruments of the
broker history by itself (13 pairs, silver, two oil, nine indices, two crypto), under four rules
(intraday at the London, New York and Asia opens; swing), 108 full replays over 2018-2024.
- No cell passes the test fixed before the run (above zero with t >= 2.33 in 2018-2022 and with
  t >= 1.65 in 2023-2024). 24 cells are above zero in training, 23 in validation, 9 in both; 69 lose
  in both.
- Clear losers: silver (-0.27 to -0.36R a trade intraday), ETHUSD, UK100 under every rule, and the
  crosses AUDNZD, EURCHF, EURGBP.
- The nearest miss, the Nasdaq-100 (USTEC) under the swing rule: +0.20R a trade in 2018-2022 and
  +0.24R in 2023-2024, just short of the test. It got one run on 2025-2026, registered before it
  ran (addendum W): +0.10R a trade, +0.04R after the assumed financing, t 0.4. Not a lead; closed.
- Published evidence opened the same day points the same way: the intraday momentum in print is
  in US equity indices, and its replication loses its profit at about two cents a share of
  slippage.
- **Nothing was changed on the bot:** no instrument added, no rule value touched.

**The replay tool** (`tools/replay/ta_replay.js`) got what the search needed; without the new
options its output is byte for byte what it was:
- `--clone NAME=BASE:decimals:pip`: an instrument of another price scale borrows a profile's rules
  with its own price format, and without the base's round-number figures;
- a 15-minute, 30-minute or 4-hour series the history has no file for is built from the 5-minute or
  1-hour bars (4-hour bars start at 17:00 New York, as the broker's); `--built-series` forces it
  and `--check-built EURUSD` compares the built series with the broker's files;
- the spread and commission of an instrument outside the bot's own table come from
  `tools/research/lib/costs.js`; `--spread-x 2` multiplies every spread.
New: `tools/replay/symbol_search.py` (the table of cells and the registered test).

**Checked before any cell was read:** the regression (scalp 2024: 335 fills, +3.7R); the two
reference runs reproduced byte for byte; the built series against the broker's own on EURUSD and
gold (1 or 2 bars of up to 221,687 differ); EURUSD on built series gives 959 of 959 and 379 of 379
of the fills, each with the same result.

**Not done:** the spreads of the twenty new instruments are assumed and were not measured on the
account; whether the account offers each symbol, and at which lot step, was not looked up (the
service was not started); no rule was fitted to an instrument; scalp and the day-trend filter were
not run on the 27. The service's own code was not changed, so its tests were not run again.

**Files.** `tools/replay/ta_replay.js`, `tools/replay/symbol_search.py` (new),
`tools/research/plan.md` (addenda V and W with their results), `docs/strategy-research.md`,
`docs/backtests/2026-12-17-other-symbols.md` (new). Runs: `.local/research/runs/v/` (not in git).

**Not committed and not pushed:** the request did not say push. Nothing was started; the loop is
as it was.

## 32. Update of 17 Dec 2026 (15:29): "#3" in the trade log's symbol filter was EURJPY booked under the broker's id

**What the owner saw:** a button "#3" among the symbols of the trade log, and asked what bug that is.

**What it was.** The trade ledger lists every position of the account, also one the bot did not
open. A position of an instrument the bot has no profile for (the bot knows XAUUSD, EURUSD, GBPUSD
and USDJPY) was booked under the broker's id of the symbol, "#3", because nothing looked the name
up, and with five decimals whatever the instrument. In the ledger read here that is one trade:
symbol id 3, entry 174.867, opened 27 Nov 2026: EURJPY, not a trade of the gold loop. The row was
always there; the symbol filter added on 17 Dec put its odd name on a button.

**Fixed.**
- The service asks the broker for the name and the price decimals of such a symbol
  (`brokerSymbol()` in `gold-instrument.service.ts`: the symbol list it already reads, and the
  symbol's details) and, at its once-a-minute look, renames every row booked under an id
  (`nameUnnamed()` in `trades.service.ts`). Old rows are repaired the first time the service is
  signed in after this update. A symbol the broker does not name keeps its id and is asked about
  again at the next look.
- Until then, and for a symbol that cannot be named, the page reads "Unnamed #3" on the button, in
  the row, in the split by symbol and in the line that says what the figures are of, with what it
  is on hover.
- The lot size of such a row is still worked out as for a currency pair (100,000 units a lot):
  right for EURJPY, not checked for an index or a metal the bot has no profile for.

**Files.** `src/gold/gold-instrument.service.ts`, `src/trades/trades.service.ts`,
`web/src/features/positions/tradeStatsText.ts`, `TradeLog.tsx`, `TradeStats.tsx`. Tests:
`test/e2e/trades-ledger.e2e.test.mts` (booked under the id, renamed with the broker's decimals, the
broker asked once, a symbol without a name kept), `TradeLogStats.test.tsx` ("Unnamed #3").

**Checked**, on a build of a copy of the tree: build, typecheck, eslint and prettier on the changed
files, the ledger's end-to-end tests (16 of 16), `test:instruments` (395, none failed), the web's
positions tests (45 of 45) with `tsc -b` and eslint. Not run: the whole end-to-end and web suites
(a small change). Not checked: the rename against the real broker (the service was not started);
the page in a browser. Not committed and not pushed: the request did not say push.

## 33. Update of 18 Dec 2026 (11:55): "is the result real or luck?" is answered in the trade log

**What the owner asked for:** analyse the trading: is the result really good, or a fluke; for the
symbols picked (EURJPY, EURUSD, GBPUSD, USDJPY) from 12 Dec to today. The trades are on the server,
which cannot be read from here, so the owner exported the server's trade ledger (78 closed trades)
and pasted it; it is kept outside git (`.local/server-trades.json`).

**The answer: it cannot be told apart from luck, because the ten trades are one bet.**
- The filter holds 10 trades: 8 won, 2 lost, +$110.73. All ten were long the dollar (EURUSD and
  GBPUSD sold, USDJPY bought), opened on three days while EURUSD fell from 1.0766 to 1.0677.
- By day (+$73.11, -$0.64, +$38.26) a result this good comes up with no edge about 11% of the time.
  Trade by trade the same money would look like 1%: the trades of one day are not separate results.
- Gold, left out by the filter, made -$39.83 in the same days (four sells, one winner, three closed
  by a trade review). With gold: +$70.90 over 14 trades, 17% by day.
- What is real: no trade on the pairs ran to its full first stop (six closed at a stop moved into
  profit, two at the target). That is the lock and the trail doing their work in a market that kept
  going one way.
- The whole ledger: 78 trades, 33 won, -$3,166.36; the 61 trades before 8 Dec (up to 2 lots, not
  linked to a bot order) carry -$3,252.75 of it. The 17 trades linked to a bot order since 8 Dec:
  +$86.39, 16 of them long the dollar.
- In the nine-year replay the same rules make about zero a trade; 15% (intraday) and 28% (swing)
  of all 13-trade stretches have nine or more winners, and 48% end above zero.
- Report: `zTraderService/docs/backtests/2026-12-18-live-trades-luck-or-skill.md`.

**Built: "More than luck?" in the totals of the trade log**, so the log answers this itself for any
filter. The service adds to the figures:
- `luck { days, t, p, days_needed }`: a one-sided t-test of the net result of each opening day
  (UTC) against zero (Student's t, worked out in `src/trades/ledger-stats.ts` with no library). By
  day, as the research judges its replays: found necessary on these very trades.
- `one_bet { side, trades, share }`: the side of the dollar most of the trades take (selling EURUSD
  and buying USDJPY are both long the dollar; gold counts as a pair against the dollar).
The panel says it in words: a profit luck explains as well (how often, and how many trading days it
would take), a result luck rarely gives (with the warning that it is one filter among many), one
day ("one day is one result, however many trades it holds"), or no profit to explain; and, when
four or more trades are 80% or more on one side, that they are the same bet.

**Files.** `src/trades/ledger-stats.ts`, `web/src/features/positions/TradeStats.tsx`,
`tradeStatsText.ts`, `web/src/api/types.ts`, `docs/api.md`, the report. Tests:
`test/ledger-stats.test.js` (the t distribution against the printed tables, the test by day on the
owner's own ten trades, the side of the dollar), `TradeLogStats.test.tsx` (the wording of each case).

**Checked**, on a build of a copy of the tree: build, typecheck, eslint and prettier on the changed
files, `test/ledger-stats.test.js` (13 of 13), the ledger's end-to-end tests (16 of 16), the web's
positions tests (49 of 49) with `tsc -b` and eslint. Not run: the whole suites. Not checked: the
page in a browser; where prices went after each close (the bar history here ends on 27 Nov); the
order records (only the ledger was exported, so the analysis is in dollars and pips, not in R).
Not committed and not pushed.

**Also started that day, in a separate worktree by a separate agent** (the owner's two requests):
cTrader accounts chosen in the Settings page, and an export of the full data of the trade log's
filter. Tag `before-ctrader-accounts-2026-12-18` marks the state before it; nothing of it is in
this tree yet.

## 34. Update of 18 Dec 2026 (13:06): cTrader accounts in Settings, the trade log export, and read-only data keys

Built by a separate agent in a separate worktree (branch `feat/ctrader-accounts`, cut from the tag
`before-ctrader-accounts-2026-12-18`, which marks the state before it), then reviewed, rebased onto
main and checked again here.

**cTrader accounts saved in the app.** Asked: enter a real cTrader account on the Settings page,
switch back to the demo of the environment, or add another demo; one account at a time; the
environment stays as it is for now. Built: a "cTrader account" tab on the Settings page. The account
of the environment comes first; accounts saved by an admin follow, each with a label, DEMO or LIVE,
the account id, and optionally its own tokens (with none it signs in with the server's). Tokens are
stored encrypted (AES-256-GCM, key derived from API_KEY) and never leave the server. Selecting an
account is refused while the loop or the Actor's loop runs, or the account in use has a waiting
order or a bot position. A LIVE account needs the word LIVE typed. Every attempt is audited.
- **A change takes effect after a restart of the service**: it signs the service out at once, and the
  loop stays off until it is started. Chosen because about forty structures in memory belong to one
  account (the broker's symbol ids among them); one left over after a switch inside a running
  process could send an order for the wrong symbol.
- Ledger rows, order records, the saved loop state and the day's trade memory are kept per account.
  With nothing selected the service behaves as before: same keys, same token file, same logs.
- **Added here after review:** at start-up the selection is read again for about half a minute when
  the database does not answer, before the sign-in is blocked. Without it a database a few seconds
  late would have kept even the environment account signed out until a restart.
- Open for the owner: `CTRADER_ALLOW_LIVE` is not required for a LIVE account saved in the app (the
  gate is admin, typed LIVE, audit, restart); risk settings are shared by all accounts; replacing
  API_KEY makes saved tokens unreadable (they must be entered again).

**Export of the trade log.** Asked: export the full data of the selected filter. Built: an Export
button in the toolbar of Trade log (all): every trade of the selected days and symbols, not the page
on screen. Full data (JSON): the filter, the figures, and for each trade why it was opened, every
trade review, what closed it, the first stop and the result in R; the cancelled orders with why.
Spreadsheet (CSV): one row a trade. At most 5,000 trades, and the export says when it was cut. The
broker's raw payload, account ids and secret-looking settings are never exported (one function,
`exportSafe()`, decides).

**Read-only data keys and the pull tool.** Asked: a safe way for the local machine to read the
server's data for backtests, with a key designed for it. Built: data keys, made by an admin under
Settings, Data access keys. A key is shown once, stored as a SHA-256, expires (90 days by default)
and can be revoked. It reads `/api/research` only (the trade log export, the reasons and reviews of
orders, the cancelled orders, the "why no trade" tally, the round archive); on any other route it is
refused, and the refusal is logged without the key. HTTPS only behind a proxy, 60 requests a minute
per key, one audit row per use. `tools/research/pull_server.py` reads the server address and the
key from `.local/server-url` and `.local/data-key` (mode 600) and pulls the data into
`.local/server-data/<date>/` with a manifest.

**Checked** on the rebased tree, in a copy: build, typecheck, eslint (0 errors, the 190 warnings as
before), `test:instruments` (396 + 19 + 8 + 4, none failed), `test:e2e` (227 of 227), the pull tool
against a stub server (7 of 7), the account tests with the retry (24 unit, 26 e2e); web `tsc -b`,
eslint, vitest (43 files, 264 tests), `vite build`. **Not checked:** a real sign-in, token renewal
or restart with a saved account; the tool against the real server; the pages in a browser.

## 35. Update of 18 Dec 2026 (15:50): an account's own cTrader application; steps for every refusal; "Test connection"

Built by the same agent in the worktree, reviewed and checked again here before the push. Tag
`before-ctrader-app-per-account-2026-12-18` marks the state before it.

**An account's own cTrader application.** Asked: several accounts means another APP_ID too; the one
from the environment can be chosen and is not forced. Built: the account form asks which Open API
application the account signs in under: "From the server's environment (APP_ID …last 4)", the
default and offered only when APP_ID and APP_SECRET are set, or "Enter my own" (client id and client
secret, stored encrypted like the tokens). The list says which one each account uses. An account on
the server's application is unchanged and its record holds nothing about an application. Its own
application is used for the application sign-in and for every token renewal of that account. Tokens
belong to one application, so an own application needs its own tokens; the combinations that cannot
work are refused. The application of the account in use cannot be changed while it runs (select
another account and restart first). Also fixed: a refused save whose label held a token or a client
secret wrote that label to the audit log; it is now withheld.

**Steps for every refusal.** Asked: fix it, guard it, and tell the complete steps when a value is
changed. Every refusal of the cTrader accounts now says what is wrong and what to do, numbered, naming
the tabs and buttons (Settings, cTrader account, "Use this account" / "Change" / "Remove" / "Add
account"; Bot page Stop / Start; Trades, Open positions; restart in Coolify), and stays on screen.
Every change that worked says what is left; after "Use this account" the steps stay on the panel
until the service is restarted. The form checks what it can before anything is sent. A start at
which the service does not sign in says what to do on the panel and in the System log, and such an
account can be mended in place.

**"Test connection".** Asked: a button that tests a profile and a window that shows fail or success.
Each account row has "Test connection" (operator and admin). It signs in on a connection of its own,
to the cTrader endpoint of the account's mode only, never the bot's, and runs five timed steps:
connect, application, token, account, details. It changes nothing, sends no order and never renews a
token. The window shows success or failure, the steps with their times, the balance, currency,
leverage and broker, or the reason with what to do; the result can be copied. For the account the
service is signed in to, the test stops after the token step (a second sign-in to the same account
might end the bot's session). One test at a time per account, six a minute; audited without secrets.

**Checked** on the final tree, in a copy: build, typecheck, eslint (0 errors, the 190 warnings as
before), `test:instruments` (420 + 19 + 8 + 4, none failed), `test:e2e` (248 of 248); web `tsc -b`,
eslint, vitest (45 files, 298 tests), `vite build`. The test connection reaches only
`demo.ctraderapi.com` / `live.ctraderapi.com` outside the tests. **Not checked:** a real sign-in
with a second application, a real test connection, the windows in a browser.
