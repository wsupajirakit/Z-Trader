# Dashboard UI — where it comes from and what is ours

The dashboard in `web/` is a trading terminal for the Z Trader bot. This page lists what was borrowed,
where from, and under which licence, and what was built for this project. Short answer: the **look and the
screen layout** follow OpenTerminalUI. **All code, and every backend and trading feature, was written for
Z Trader.**

## 1. Borrowed

### Layout and visual design: OpenTerminalUI (MIT)

[OpenTerminalUI](https://github.com/Hitheshkaranth/OpenTerminalUI) is an open-source, Bloomberg-style research
terminal (React + Tailwind, MIT licence). It was used as a **design reference only**. No source file was copied:
OpenTerminalUI is built on Tailwind, and this UI is built on MUI, so every component was written from scratch.
What we took:

| Taken from OpenTerminalUI | Where it shows up here |
|---|---|
| Shell layout: icon rail on the left; command bar, ticker tape and top bar (with breadcrumb) across the top; page in the middle; Context Rail on the right; status bar along the bottom | `src/shell/TerminalShell.tsx` and the other files in `src/shell/` |
| "GO bar" idea: type a function code or a symbol, Bloomberg style | `src/shell/CommandBar.tsx`, `src/shell/commands.ts` |
| Launchpad idea: a tile grid of panels you can drag and resize, with workspace presets | `src/workspace/` |
| Ops-dashboard pattern: a header, role tabs, then a grid of panels | `src/pages/BotPage.tsx` |
| Colour tokens of its "terminal-noir" (dark) and "light-desk" (light) themes, the compact density, and the uppercase panel titles. **The accent is blue here instead of OpenTerminalUI's orange.** | `src/theme/tokens.ts`, `src/theme/theme.ts` |

### Libraries

| Library | Version | Licence | Used for |
|---|---|---|---|
| MUI (`@mui/material`, `@mui/icons-material`) | 9.5 | MIT | every component, theming, dark/light schemes |
| MUI X Charts | 9.16 | MIT | cumulative P&L chart on the history view |
| TanStack Query / Router / Table / Form / Virtual | 5.105 / 1.170 / 9.3 / 1.33 / 3.14 | MIT | server state, routing, tables, forms, virtualized logs |
| TradingView Lightweight Charts | 5.2 | Apache-2.0 | candlestick chart (its attribution logo is kept on, as the licence asks) |
| react-grid-layout | 2.3 | MIT | the Launchpad grid |
| Emotion | 11 | MIT | MUI's style engine (CSP nonce aware) |
| IBM Plex Sans / Mono (via Fontsource) | 5.3 | SIL OFL 1.1 | fonts, served from our own origin |

## 2. Built for Z Trader

### Frontend (`web/src`)

Every screen and component is new code. The bot-specific parts don't exist in OpenTerminalUI in any form:

- **Live price chart** (`features/chart/`)
  - Pick the data source per instrument: the cTrader account broker, or one of several TradingView exchanges.
  - History comes over REST, live bars over Server-Sent Events.
  - Open positions (entry/SL/TP) and parked decisions are drawn as price lines.
- **Build version on every screen** (`components/VersionTag.tsx`, `lib/appVersion.ts`)
  - Sign-in and password pages, error pages, the top bar (right end of the breadcrumb row), user menu and the account page.
  - A tab older than the server is flagged in the top bar with a click to reload (`shell/BuildStatus.tsx`).
- **Execution control** (`features/bot/`)
  - Start/stop the automated loop with a choice of instruments and modes; a LIVE account needs the word typed to confirm.
  - Intraday sessions (`IntradaySessions.tsx`, shown while intraday is ticked): any number of the eight sessions the server lists, London open ticked by default. Each row gives the entry hours in Bangkok and New York, the range the session breaks and what it made alone in the replay (fills a week, mean R). Sent with Start, locked while the loop runs; intraday with no session ticked does not start. The trade-windows dialog lists the sessions picked with the hours each one trades.
  - Manual Run / Analyze.
  - Per-mode cards with the AI verdict, and parked decisions you can fire or reject.
- **Risk profiles** (`features/risk/`)
  - Built-in and saved profiles. A % value is shown as the USD amount for the live balance.
  - Apply shows a before → after table.
  - Risk-limit form with server-side ranges (TanStack Form), plus the daily-stop meter and kill switch.
- **Why a trade was opened** (`features/positions/TradeWhyDialog.tsx`)
  - Every row of the trade log carries the reason in one line; a click shows everything the bot
    stored when it sent the order: the rule and its score, the rule's proposal before the AI, the
    AI's answer, the sizing, what each guard read, the settings of that round, and a link to the
    round's archive file.
  - The trade log has the stop and the target of every trade (where they stood at the last look or
    at the close) and names the intraday session beside the mode ("INTRADAY · New York open"). The
    dialog opens with "How it went": opened, filled at, stop, target, closed when, at what price,
    by what (take-profit, stop-loss, time exit, market close) and the result with its parts.
- **Trade journal** (`src/trades/trade-journal.ts`)
  - One line in the service log and the activity feed when a trade opens and one when it closes:
    side, lot, fill price, stop and target with their distance in pips, the rule, the intraday
    session with its hours and range; at the close what closed it, the move in pips and in R, net
    with gross, commission and swap, how long it was held, and whether the stop had been moved.
- **Why no trade** (`features/positions/WhyNoTrade.tsx`)
  - Per day and mode: the rounds it ran, the rounds it could trade in, and what stopped the rest.
  - The row of days stays on screen whatever is loading. Today's answer refreshes every 30 s (5 s
    after a refresh that failed); a day that is over is read once, in the background, and kept, so
    a click on it needs no request.
- **A refresh that fails** keeps the last answer on screen on the three Trades tabs that refresh
  by themselves (open positions, trade log, why no trade), under a line that says it could not
  refresh and from when the answer is (`RefreshFailed` in `components/States.tsx`). The error
  replaces the content only when there is nothing to show yet.
- **Guide to setting risk** (`features/help/`)
  - The question mark in the top bar opens it on every page: where risk is set, what each field of
    the risk-limit form does, a worked example of the lot at four amounts, and what to know before
    raising it.
  - English or Thai, switched in the dialog and kept on the browser. It is the one place with a
    second language (the owner asked for it); names of things on the screen stay as the screen
    shows them, and every field of the form must have its line in both (`RiskGuide.test.tsx`).
- **AI decision settings** (`features/ai/`)
  - Decision mode: TA only / TA → AI confirm / TA + AI lead / AI only.
  - Model picker (Gemini, Claude), "intelligence" (thinking depth), strictness, when to ask the AI, daily quota.
- **Strategy page** (`features/strategy/`): controls and logs for the legacy Sonic/Scalper loop running in zTraderActor.
- **Admin, account and records:**
  - users, audit trail and sessions
  - archive of analysis rounds, trade history, news
- **Plumbing:**
  - promise-based themed dialogs and toasts (`components/dialogs/`)
  - a role-aware GO bar and command palette
  - per-browser terminal preferences (`shell/terminalStore.ts`)
  - CSP-safe styling: Emotion reads the per-request nonce the server writes into `index.html`

### Backend and trading logic (`src/`), all written for Z Trader

Nothing on the server side comes from OpenTerminalUI. Below is how the main parts work.

**Analysis and decisions** (`src/gold/`)
- A rule-based TA engine runs a playbook per mode (scalp / intraday / swing / position) for XAUUSD, EURUSD,
  GBPUSD and USDJPY. The Asian-range break setups enter with the break at London open, never on a resting
  LIMIT at the edge — measured in [breakout-entry.md](breakout-entry.md).
- An optional AI layer sits on top of TA:
  - *assist*: the AI may confirm, adjust or veto a TA setup, and can only lower risk.
  - *lead*: when TA finds nothing, the AI may propose a trade at half size or less.
  - *ai_only*: the AI proposes every trade.
- AI answers always pass the same code guards: R:R minimum, ATR-bounded stop, correct side of the market,
  size cap, minimum confidence, risk budget.
- **Strictness** (`src/gold/ai/ai-strictness.ts`) only ever tightens: above "normal", AI confidence below 6/7/8
  vetoes the trade, the prompt gets stricter and the sampling temperature is capped. Range breaks are the exception
  (`src/gold/ai/range-break-rules.ts`): every AI prompt carries their rules after the strictness line, and a doubt
  makes them smaller instead of cancelling them.

**Risk**
- Guards: risk per trade, a daily loss stop (with a manual reset), open-position caps per instrument and in
  total, a cooldown after a losing close, and per-instrument lot caps.
- Settings are validated all-or-nothing and persisted to a file, so a restart never falls back to looser values.
- **Risk profiles** (`src/risk-profiles/`) resolve % amounts against the live balance and go through that same
  validated path. Every apply is audited, and later manual edits mark the profile "modified".

**Broker access** (`src/ctrader/`)
- cTrader Open API over protobuf/WebSocket.
- Historical requests (deal lists, trendbars) share a limiter that keeps them under cTrader's per-second cap,
  and are retried with exponential backoff and jitter (`history-limiter.ts`).
- The daily-stop and cooldown guards read one cached, single-flight deal list (`src/gold/records/deal-cache.service.ts`).
  It is refreshed on every execution. If it cannot be read, both guards skip the round rather than trade blind.

**Chart data** (`src/chart/`, `src/integrations/tradingview/`)
- Session-authenticated REST and SSE endpoints.
- The TradingView client is our own Node implementation of the websocket protocol, the same protocol our
  z-service project reads through the open-source tvDatafeed library. It includes framing, a request throttle
  and optional sign-in.
- cTrader bars come from trendbars; the forming bar is built from spot prices.
- Upstream subscriptions are shared between viewers and closed when nobody is watching.

**Security and accounts** (`src/auth`, `src/users`, `src/audit`)
- Session cookies with CSRF protection and four roles (viewer / operator / admin / demo). Demo is simulated
  end to end: no order, no AI call, nothing saved. The UI shows a banner and a "simulated" toast.
- Forced password change, an audit log of every action, a strict CSP with a per-request style nonce.
- The machine API key is never accepted from a browser.

**Actor bridge** (`src/actor-bridge/` + `zTraderActor/src/http/routes/machine.js`)
- The dashboard controls the legacy strategy loop through API-key machine routes on the Actor.
- Every call is proxied on behalf of the signed-in user and audited.

## 3. Secrets

The repository holds no credentials. Every key (cTrader app/token, AI keys, TradingView token, API key) is read
from environment variables. See `.env.example`; `.env` files are git-ignored.
