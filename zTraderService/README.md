# zTraderService

An automated trading service for gold (XAUUSD) and major FX pairs (EURUSD, GBPUSD, USDJPY) on the
[cTrader Open API](https://help.ctrader.com/open-api/). It ships with a multi-user web dashboard. The
service trades a **DEMO** account by default. LIVE needs two explicit switches (see [LIVE interlock](#live-interlock)).

- **TA engine.** A rule-based engine computes each decision in code. It runs per mode (scalp, intraday,
  swing, position) on cTrader trendbars, plus companion series from Yahoo Finance (DXY, US10Y, VIX, …) and RSS
  headlines. Each mode has its own playbook, minimum R:R, session windows and order TTL. The Asian-range break
  setups enter *with* the break (a STOP past the closing bar), London open only — the measurement behind that
  is in [docs/breakout-entry.md](docs/breakout-entry.md).
  Every measured rule value sits in `TA_TUNING`; `tools/replay/ta_replay.js` replays the engine over the
  broker's own history before a value changes, and with `--accounts` a whole account: a risk profile's
  instruments and modes together under the loop's own limits (slots, budget, lot, floor, daily stop), which is
  where the figures in the Port profiles' descriptions come from. What 13 months of that history say — the sweep setup is off,
  the 5m break uses a wide stop, and no setup has a proven edge yet — is in [docs/ta-tuning.md](docs/ta-tuning.md).
- **Optional AI, under rails.** The decision mode is chosen on the dashboard: *TA only*, *TA → AI confirm*
  (Gemini confirms, adjusts or vetoes a TA setup), *TA + AI lead* (Gemini also proposes a setup when TA finds
  none, at half size or less, through stricter checks) or *AI only* (the AI proposes every trade; Gemini, or
  Claude with `ANTHROPIC_API_KEY`). The model, the "intelligence" (thinking depth) and a strictness level are
  set on the dashboard too. Strictness only tightens: above *normal*, AI confidence below 6/7/8 vetoes the trade —
  except range breaks (scalp #2 / intraday #2), where a doubt makes the position smaller and only a major release or
  bad data cancels it ([docs/breakout-entry.md](docs/breakout-entry.md)).
  AI output only reaches the broker after code-side guards have passed. The guards cover side of the market,
  entry drift, SL/TP placement, R:R, minimum confidence and size. If Gemini has no key, fails, times out or hits
  its daily call budget, a confirm/lead round uses TA only and an AI-only round places no trade. A Claude
  refusal or a truncated answer is treated as NO_TRADE.
- **Multi-instrument loop.** One scheduler per instrument and mode, aligned to bar closes. It is aware of
  market hours (gold and FX sessions, the daily maintenance break, weekends) and pauses and resumes on its own.
- **Risk limits.** Risk-based sizing (fixed USD per trade, converted per instrument's pip value), per-instrument
  lot caps, open-position caps per instrument and in total, a daily loss stop, a cooldown after a loss, a
  scalp-per-day cap, a breakeven/trailing manager, a time exit for scalp positions (flat at 16:50 New York
  on the day they were opened) and a swap check for swing and position trades. Settings changed from the dashboard are persisted so
  that a restart can never silently fall back to looser `.env` values. **Risk profiles** (built-in
  Conservative / Balanced / Aggressive / Micro account, Port $50 and Port $100 each in a lasting, a
  high-risk and a three-trades-at-a-time version, plus saved ones; amounts in USD or % of the balance) apply a whole set at once through
  the same validated path, and are audited. A profile is the whole set-up: its limits and account floor,
  what it trades (modes and instruments), whether the AI checks its trades, and how its orders are handled
  (exit shape and wait cap per mode, swap check, time exit, order clean-up). Every built-in carries all of
  it, in one file written to be edited (`src/risk-profiles/built-in-profiles.ts`); applying one never
  starts the loop. The loop's selection survives a restart; whether it runs does not, unless
  `GOLD_RESUME_LOOP=true`.
- **Broker rate limits.** Historical requests (deal lists, trendbars) share one limiter under cTrader's
  per-second cap and retry "rate limited" answers with backoff. The daily-stop and loss-cooldown guards read
  one cached deal list. When it cannot be read, both guards skip the round.
- **Archive and audit.** Every analysis round is written as JSON under `archive/<mode>/`, together with the
  full configuration it ran under (risk profile, limits, AI settings, guards, sizing, `config_hash`). Orders
  carry the same record, so trades can be grouped and replayed for backtests
  ([docs/round-records.md](docs/round-records.md)). This archive feeds the replay regression suite. Every
  dashboard action and every auth event is written to an audit log in MongoDB. The archive keeps itself in
  bounds: a round is gzipped in place after a day (still readable under the same name) and deleted after 30
  (`GOLD_ARCHIVE_GZIP_AFTER_DAYS`, `GOLD_ARCHIVE_KEEP_DAYS`).
- **Unattended sign-in.** The cTrader access token lasts about 30 days. The service renews it with the
  refresh token when the sign-in is rejected for it and five days before a known expiry, keeps the renewed
  pair in a store file on the data volume, and reports a renewal or a failed one in the log and on Telegram
  ([docs/deploy.md](docs/deploy.md#the-ctrader-token-renews-itself)).
- **Terminal dashboard.** Launchpad workspaces, a live chart with a selectable source (the cTrader account
  broker or TradingView exchanges), bot operations, risk profiles, AI settings and the zTraderActor strategy
  loop in one UI. [docs/ui.md](docs/ui.md) lists what was borrowed (OpenTerminalUI layout, libraries) and what
  was built here.
- **Manual review flow.** `POST /gold/claude/analyze` (or *Analyze* on the dashboard) parks the TA order. A
  human, or an external review script using the machine API, then fires or rejects it within 10 minutes.

## Architecture

```mermaid
flowchart LR
    B["Browser<br/>terminal dashboard (web/)"] -- "session cookie + X-CSRF-Token<br/>/api/auth · /api/users · /api/audit · /api/dashboard<br/>/api/risk-profiles · /api/chart (+ SSE) · /api/actor" --> API
    A["zTraderActor (optional)<br/>Express + socket.io"] -- "x-api-key<br/>/gold · /orders · /api/v1/klines<br/>/api/v1/auth/verify · socket.io /klines" --> API
    subgraph S["zTraderService (NestJS, one process)"]
        API["HTTP + socket.io<br/>guards: throttle → auth → CSRF → role"]
        G["gold: TA / AI / scheduler / risk"]
        X["ctrader: Open API socket"]
        API --> G --> X
    end
    X -- "protobuf over WSS :5035" --> C[("cTrader Open API<br/>DEMO / LIVE")]
    S -- "users · sessions · audit · orders" --> M[("MongoDB")]
    G -. "optional" .-> AI["Gemini / Claude"]
    G -. "companions, news" .-> Y["Yahoo Finance, RSS"]
    G -. "optional" .-> T["Telegram"]
    API -. "chart candles" .-> TV["TradingView (optional)"]
    API -. "x-api-key · ACTOR_URL" .-> A
```

The built dashboard (`web/dist`) is served by the same Nest process. The browser therefore talks to a single
origin, and the cookie and `Origin` checks work without CORS.

## Folder layout

```
src/
  main.ts, app.setup.ts   bootstrap; configureApp() is shared with the e2e tests
  app.module.ts           module graph and the global guard chain
  config/                 env validation (fails closed at boot)
  common/                 auth decorators and roles, helmet/CSP, SPA serving, constant-time compare
  auth/                   login, sessions (MongoDB), CSRF and role guards, scrypt hashing, /api/v1/auth for the Actor
  users/  audit/          user management and the audit log (admin)
  health/                 /health (liveness) and /health/ready (MongoDB ping)
  dashboard/              /api/dashboard/*, the browser-facing facade over the gold bot
  account/                account balance for the status bar and % risk profiles
  risk-profiles/          /api/risk-profiles: built-in and saved profiles, apply through the settings path
  chart/                  /api/chart: candles (REST) and live bars (SSE) from cTrader or TradingView
  integrations/tradingview/  TradingView websocket client (framing, throttle, optional sign-in)
  actor-bridge/           /api/actor: proxies the dashboard to zTraderActor's machine routes
  gold/                   the trading bot
    domain/               instrument profiles, mode playbooks, indicators, market hours
    data/                 dataset builder (cTrader + Yahoo + RSS), optional remote ZIP source
    analysis/             rule-based TA engine
    ai/                   Gemini assist/lead/proposals, Claude engine, strictness levels
    records/              archive, activity feed, trade history, shared deal cache, round context (backtest record)
    gold-automate.service.ts   scheduler, risk guards, sizing, order placement, position manager
  ctrader/                cTrader Open API client (protobuf over WebSocket, heartbeat, reconnect, history rate limiter),
                          access-token store and renewal
  orders/  execution/     POST /orders (idempotent by uuid), order history, placement on cTrader
  klines/                 live trendbar and indicator feed for zTraderActor (REST + socket.io), legacy strategy engine
  telegram/               notifications
  cli/                    create-user command
web/                      React 19 + Vite terminal dashboard (MUI, TanStack Router / Query / Table / Form / Virtual, Vitest)
test/e2e/                 HTTP end-to-end suites (TypeScript, node:test)
test/*.test.js            trading-logic suites against the compiled dist/
proto/                    cTrader Open API .proto files
scripts/                  baseline builder for the regression suite, backtest export/run
docs/                     api.md (HTTP contract), deploy.md (deployment), go-live.md (DEMO to a real account), ui.md (UI origins),
                          round-records.md (backtest records), strategy-research.md (what nine years of bars say),
                          backtests/ (one dated report per research round, from 15 Dec 2026)
```

## Security model

| Concern | Implementation |
|---|---|
| Browser auth | Sessions are stored in MongoDB. The cookie holds a random 256-bit token, and only its SHA-256 is stored. The cookie is `HttpOnly`, `SameSite=Strict`, and over HTTPS it is `__Host-` + `Secure`. A session ends 12 h after login or after 2 h idle. Logout, a password change or reset, a disable and a role change all revoke sessions server-side. |
| Passwords | scrypt (N=2^15, r=8, p=3) with a per-user salt. The parameters are stored in the hash, and old hashes are rehashed on the next login. Passwords are 9–128 characters and may not contain the username. A temporary password forces a change before anything else works. |
| Roles | `viewer` (read), `operator` (trading actions, settings), `admin` (users, audit). The last active admin cannot be demoted or disabled. `demo` opens everything but is simulated end to end: analysis runs on live data with simulated AI answers, other writes answer `200 { simulated: true }`, and no order, AI call, broker write, Telegram message or saved change can happen (see [docs/api.md](docs/api.md#the-demo-role)). |
| CSRF | A per-session synchroniser token is required in `X-CSRF-Token` on every write. Writes are also rejected when `Origin` does not match the host. |
| Brute force | Login is throttled per IP (`LOGIN_RATE_LIMIT_PER_MIN`). An account locks for 15 min after 5 failures. Unknown users get the same timing and the same `401`. A global per-IP budget covers every route. |
| Data keys | A read-only key for research tools (`Authorization: Bearer zt_data_…`), made by an admin on the Settings page, shown once and stored as a SHA-256. It reads `/api/research/*` (the trade log export, order reasons and reviews, cancelled orders, the "why no trade" tally, the round archive) and nothing else: any other route answers `403` and logs the refusal without the key. 60 requests a minute per key, HTTPS only behind a proxy, an expiry (90 days by default), revocable, and one audit row per use. See [docs/api.md](docs/api.md#data-keys-and-the-research-routes). |
| Machine API | `x-api-key` (at least 32 characters, compared in constant time). It is accepted **only** on machine routes. A browser session cannot call them, and the key cannot call the dashboard API. The socket.io `/klines` handshake requires the key. The service uses the same key outbound to zTraderActor's `/api/machine/*` routes (Strategy page), always on behalf of a signed-in operator and audited. |
| HTTP hardening | helmet with a strict CSP (`'self'` only plus a per-request nonce for the UI's `<style>` tags, `frame-ancestors 'none'`, no inline script), HSTS, `no-referrer`, `Cache-Control: no-store` on API responses, a 100 kB JSON limit, and whitelist validation that rejects unknown body fields. `TRUST_PROXY` controls which `X-Forwarded-*` headers are believed. |
| Env validation | Boot fails with a list of problems when `MONGO_URI` or `API_KEY` is missing or weak, or when a value is out of range. Tests run with `NODE_ENV=test`, which ignores `.env`. |

### LIVE interlock

`CTRADER_ACCOUNT_MODE=LIVE` alone refuses to boot. Real money also requires `CTRADER_ALLOW_LIVE=true`.
The mode selects the cTrader endpoint (`demo.` or `live.ctraderapi.com`) and the account (`DEMO_ACCOUNT_ID`
or `LIVE_ACCOUNT_ID`). `POST /orders` refuses any `accountId` other than the one the service trades on.
An account saved in the web app (Settings, cTrader account) carries its own mode and id instead; selecting a
LIVE one needs the admin role and the typed word `LIVE`, is audited, signs the service out until it is
restarted and leaves the loop off ([docs/deploy.md](docs/deploy.md#ctrader-accounts-saved-in-the-app)). It
signs in under the server's Open API application (`APP_ID`, the default) or under its own, entered in the
app. Its tokens and the client id and secret of its own application are stored encrypted (AES-256-GCM, key
derived from `API_KEY`); no token and no client secret ever leaves the server.
Before either switch is set, read [docs/go-live.md](docs/go-live.md): what the research says to expect from
a real account, the DEMO run that comes first, and how to stop.

The full HTTP contract is in [docs/api.md](docs/api.md).

## Tech stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 26 LTS (≥ 26.13.1, the Nov 2026 security release), TypeScript ~6.0 (strict) |
| API | NestJS 12.6 (Express), @nestjs/throttler 6.8, @nestjs/event-emitter, class-validator 0.15 |
| Realtime | socket.io 4.8 (`@nestjs/platform-socket.io`) |
| Broker | cTrader Open API over `ws` 8.23 + protobufjs 8.8 |
| Database | MongoDB 8 via Mongoose 9.13 |
| Security | helmet 8.3, cookie-parser, Node `crypto` (scrypt, timingSafeEqual) |
| Market data / TA | yahoo-finance2 4.0, rss-parser 3.13, technicalindicators 3.1 |
| AI (optional) | @google/genai 2.32 (Gemini), @anthropic-ai/sdk 1.14 (Claude) |
| Dashboard | React 19.3, Vite 8.4, MUI 9.6 + MUI X Charts 9.18, TanStack Router 1.170 / Query 5.108 / Table 9.3 / Form 1.33 / Virtual 3.14, Lightweight Charts 5.3, react-grid-layout 2.3 — origins in [docs/ui.md](docs/ui.md) |
| Tests | node:test + supertest 7.3 + mongodb-memory-server 11.4 (API), Vitest 5.1 + Testing Library (web) |
| Tooling | ESLint 10 + typescript-eslint 8.74, Prettier 3.10 |

## Local development

Prerequisites: Node.js 26 LTS (26.13.1 or later), and a MongoDB instance. You can use a local `mongod` or a throwaway
container (`docker run -d --name ztrader-mongo -p 27017:27017 mongo:8`). To run the whole stack in containers
instead (`docker compose --env-file .env.compose up -d --build`), see [docs/deploy.md](docs/deploy.md).

```sh
cd zTraderService
npm ci
npm --prefix web ci
cp .env.example .env      # set MONGO_URI, API_KEY (openssl rand -hex 32), cTrader credentials

npm run build             # API (dist/) + dashboard (web/dist/)
```

Create the first admin in one of two ways:

```sh
# a) CLI: prompts for the password without echo (or reads it from stdin)
npm run user:create -- --username admin --role admin --name "Admin"

# b) bootstrap env: set BOOTSTRAP_ADMIN_USERNAME / BOOTSTRAP_ADMIN_PASSWORD for the first boot only.
#    The admin is created when the users collection is empty. Remove both afterwards.
```

The CLI forces a password change at the first login (unless `--no-force-change`). The bootstrap admin keeps the
password you set, so pick a strong one and remove the variables after the first start. Then run the service:

```sh
npm start                 # http://localhost:6500  (API + built dashboard)
npm run start:dev         # API with watch mode
npm run dev:web           # Vite dev server for web/, proxies /api and /health to :6500
```

The bot does not trade until you start the loop from the dashboard or set `GOLD_AUTOMATE_ENABLED=true`.
Over plain HTTP the session cookie is named `zt_session` without `Secure`. Behind HTTPS it becomes
`__Host-zt_session`.

## Testing

```sh
npm test                  # build:api, then test:e2e + test:instruments + test:web
npm run test:e2e          # HTTP end-to-end (needs no external services)
npm run test:instruments  # trading-logic suites against dist/ (includes test:tv, test:ratelimit, test:records)
npm run test:regression   # replay against a baseline build (see below); test:all = npm test + this
npm --prefix web test     # dashboard (Vitest)
npm run typecheck && npm run lint
```

| Suite | What it proves |
|---|---|
| `test/e2e/auth.e2e.test.mts` | Login and cookie flags, identical `401` for unknown users, body whitelisting, security headers, CSRF token and `Origin` checks, the role matrix, the forced password change, revocation on disable/reset, the last-admin rule, session listing and revocation, and the 2 h idle / 12 h absolute expiry (with an injected clock). |
| `test/e2e/bruteforce.e2e.test.mts` | Lockout after 5 failures even with the right password (and that it is audited), and the per-IP login throttle. |
| `test/e2e/machine.e2e.test.mts` | API-key routes refuse a bad or missing key. Session and key cannot stand in for each other. Actor endpoints `/api/v1/auth/verify` and `/users/:id`. Strict `POST /orders` validation, the account-id check, idempotency per `uuid` under concurrent requests. The socket.io `/klines` handshake. |
| `test/e2e/proxy.e2e.test.mts` | With `TRUST_PROXY=1` and HTTPS at the proxy, the cookie becomes `__Host-` + `Secure`. |
| `test/e2e/dashboard.e2e.test.mts` | Settings are all-or-nothing, error mapping, the archive never reveals a path, a parked decision is executed at most once, and a fired order stores its configuration, guards and sizing. |
| `test/e2e/terminal.e2e.test.mts` | The per-request CSP style nonce in `index.html`, the account summary, risk profiles (built-in, saved, apply, "modified", audit), AI mode/model/strictness validation and the strictness veto, and the configuration archived with every round. |
| `test/e2e/chart.e2e.test.mts` | Chart sources, bars and the SSE stream (shared upstream, statuses), validation, session-only access. |
| `test/e2e/actor-bridge*.e2e.test.mts` | The Actor bridge: viewer reads, operator start/stop with CSRF and audit, Actor down or unconfigured. |
| `test/e2e/demo-role.e2e.test.mts` | The demo role: every screen reads, every write simulated and nothing persisted, a parked decision cannot be fired, CSRF still required, sandboxed run/analyze in each AI mode with no AI, broker, order or Telegram call, sink guards, and an operator unaffected. |
| `test/e2e/ctrader-token.e2e.test.mts` | The token service in the real application: the store next to `GOLD_SETTINGS_FILE` is what the socket and the balance read use, a renewal and a failed one reach Telegram through the event, and under `NODE_ENV=test` the real token endpoint is never called. |
| `test/breakout-ta.test.js` | The Asian-range break is a STOP past the closing bar with the SL beyond the broken edge (scalp #2, intraday #2); a close that has run too far is not chased; RVOL adds confidence and never vetoes. |
| `test/breakout-entry.test.js` | `placeOrder` for STOP entries: a STOP while the market is below the level, market when already a little through, skipped past 25% of the SL distance, a stale tick cannot vouch for the market, one breakout trade per side per day. |
| `test/e2e/data-keys*.e2e.test.mts`, `tools/research/test/pull_server.test.js` | Data keys: shown once and stored as a hash, what a key reads (with the forbidden fields left out) and the refusal on every other route, expired, revoked and unknown keys, the rate limit, the audit row per use, HTTPS behind a proxy; and the pull tool against a stub server (what it asks for and writes, a key file others can read, a plain-http address and a redirect are refused, the key is never printed). |
| `test/trade-export.test.js`, `test/e2e/trades-export.e2e.test.mts` | The export of the trade log: it follows the days and the instruments, holds every trade beyond a page, carries the reasons, the reviews and the cancelled orders, is cut at 5,000 and says so, the CSV shape and escaping, and nothing forbidden leaves (no raw broker payload, no account id, no secret-looking setting). |
| `test/ctrader-accounts.test.js` | An account saved in the app: tokens sealed (another key, record or a changed byte does not open them), which account a start signs in with (nothing selected = the environment; a selection that cannot be used blocks the sign-in, never a fallback), sign-in with the saved account's id, mode and token, LIVE goes to the live endpoint only, a held sign-in stays out, and its tokens renew into its record with no token in a log line or event. An account with its own Open API application: sealed and bound to its record and field, used for the application sign-in on every connection and for every renewal of that account, never for another; an application that cannot be read or has no tokens of its own blocks the sign-in; its secret is in no log line or event. |
| `test/e2e/ctrader-accounts*.e2e.test.mts` | `/api/ctrader-accounts`: operator reads without tokens, admin changes, audit, sealed storage, refusals (loop on, Actor loop, waiting order, bot position, LIVE without the typed word), sign-out until restart, the loop held off; and a start with a saved LIVE account selected: mode and tokens of that account, loop off, ledger and order records keyed by account. The application: the server's by default with nothing written to the record, its own sealed and never returned, the combinations that cannot work refused, a change refused for the account the service started with, and a label that held a credential withheld from the audit log. |
| `test/ctrader-probe.test.js`, `test/e2e/ctrader-accounts-test.e2e.test.mts` | "Test connection" against a stub broker: the five steps and the trader details, each failure stopped at its step (refused application, token that does not grant the account, expired token, live saved as demo, timeout, a host that is not allowed), only reads and never a renewal, one test at a time and six a minute, the audit row, and no token, secret or account id in full in an answer. |
| `test/ctrader-watchdog.test.js` | Against a local stub broker: a socket that never authorizes is dropped and retried, a sign-in error is logged and retried with backoff, a healthy sign-in stays up, a token-invalidated event reconnects. |
| `test/round-tally.test.js` | The bot can say why it did not trade: every way a round ends is put in a class with a plain label, the tally answers per UTC day and mode (rounds, rounds it could trade in, orders, what stopped the rest), it survives a restart, the closing of the intraday window is summarised once, and a no-order notice goes to Telegram once a day per reason, never under the heading of a sent order. |
| `test/server-log-findings.test.js` | What the server's log of 7 Dec 2026 showed: a trade whose own stop does not fit the risk budget is skipped before the AI is asked (36 wasted calls that day), "Telegram is not configured" is logged once, and a price feed that is quiet in the rollover hour (16:55-18:05 New York) is not torn down and re-subscribed. |
| `test/profile-bundles.test.js` | A risk profile is the whole set-up: every built-in carries its strategy, the AI check and every order rule and passes the validation of a saved one; applying one sets every rule over whatever `.env` says; a rule or the AI changed by hand marks the profile as modified; without the Gemini key a profile still applies, with the AI off and a note; `GOLD_RESUME_LOOP` brings a running loop back after a restart and keeps a stopped one stopped. |
| `test/ctrader-token.test.js` | The access token renews itself (the token endpoint is replaced, never called): both tokens are saved with mode 0600 before they are used and read back after a restart, the rotated refresh token is the one sent next, a failed or malformed answer changes nothing on disk, one attempt in ten minutes, the store wins over the environment unless `ACCESS_TOKEN` was set anew, a known expiry under five days renews on the timer, the socket signs in again with the new token, and no token reaches a log line or an event. |
| `test/archive-housekeeping.test.js` | Rounds are gzipped after a day and deleted after 30 and stay readable under their public name, a blank setting is the default and `0` is never, nothing but round files in the mode folders is touched (other names, sub-folders, links), the work runs in batches with pauses, one summary line. |
| `test/session-gate.test.js` | Session windows (scalp 02–05 ET, intraday 02:30–07:00 ET, blackouts, Friday cutoff), when trading resumes, and the one-line NO TRADING / TRADING OPEN log. |
| `test/tv-protocol.test.js` | TradingView frame encoding and message parsing. |
| `test/history-limiter.test.js`, `test/deal-cache.test.js` | Request spacing, backoff, rate-limit detection, the shared single-flight deal cache, and the daily-stop / cooldown guards failing closed. |
| `test/round-context.test.js` | `config_hash` stability and sensitivity, and that credentials never reach a record. |
| `test/security.test.js` | scrypt and its policy, constant-time compare, a spoofed `X-Forwarded-Proto` has no effect, unsafe env refuses to boot, RSS prompt-injection handling, and no secrets or account ids in AI prompts. |
| `test/gold-ai-assist.test.js`, `test/ai-lead.test.js` | AI assist/lead guard rails: malformed or unsafe AI output is discarded, and AI can only shrink risk in assist mode. |
| `test/gemini-shape.test.js` | Offline Gemini request and response shape (no key, no network). |
| `test/instrument-fx.test.js`, `test/multi-instrument.test.js` | FX profiles (pip value, sizing, market hours, session guards, round numbers), per-instrument state isolation, the total position cap. |
| `test/instrument-regression.test.js` | The XAUUSD decisions of the current build are identical to a baseline build. It replays every archived round and hundreds of seeded synthetic series. |

The e2e suites boot the real `AppModule` from `dist/` with the same `configureApp()` as production, against
mongodb-memory-server (or `TEST_MONGO_URI`). cTrader points at a closed local port, and AI and Telegram keys
are blanked, so no test can reach a broker, a chat or a paid API.

The regression suite needs two local inputs. The first is `dist-baseline/`: `npm run baseline` builds it in a
temporary git worktree from the tag `savepoint-2026-10-28-pre-resume-deploy`, or you pass `BASELINE_DIST`.
The second is a populated `archive/`, which is not committed. On a fresh clone that has neither, run
`npm run test:e2e && npm run test:instruments`.

## Configuration

Every key is listed and commented in [.env.example](.env.example). The ones that matter first:

| Key | Default | Purpose |
|---|---|---|
| `MONGO_URI` | (required) | `mongodb://` or `mongodb+srv://` |
| `API_KEY` | (required, ≥ 32 chars) | machine API key, shared with zTraderActor |
| `NODE_ENV` | `development` | `production` / `test` |
| `PORT` | `6500` | HTTP port |
| `TRUST_PROXY` | `0` | proxy hops to trust (`1` behind Coolify/Traefik) |
| `SESSION_COOKIE_SECURE` | `auto` | `auto` follows the request scheme; `true` / `false` force it |
| `LOGIN_RATE_LIMIT_PER_MIN` | `10` | login attempts per IP per minute |
| `WEB_DIST_DIR` | `./web/dist` | built dashboard |
| `BOOTSTRAP_ADMIN_USERNAME` / `_PASSWORD` | unset | first-run admin, set both or neither |
| `APP_ID`, `APP_SECRET`, `ACCESS_TOKEN` | | cTrader Open API application and token |
| `REFRESH_TOKEN` | | renews the access token (about 30 days) without anyone at the keyboard. Each renewal replaces both tokens; the new pair goes to the token store, which then wins over `ACCESS_TOKEN` / `REFRESH_TOKEN` (an `ACCESS_TOKEN` changed by hand afterwards is tried first). Unset = no renewal: sign-in stops when the token expires |
| `CTRADER_TOKEN_FILE` | `ctrader-token.json` next to `GOLD_SETTINGS_FILE` | the token store (JSON, mode 0600, live credentials). Keep it on a persistent volume |
| `CTRADER_ACCOUNT_MODE` | `DEMO` | `DEMO` / `LIVE` |
| `CTRADER_ALLOW_LIVE` | `false` | second switch for LIVE |
| `DEMO_ACCOUNT_ID` / `LIVE_ACCOUNT_ID` | | cTrader account ids |
| `CTRADER_HOST` | unset | endpoint override only (tests). Unset = derived from the mode |
| `GOLD_AUTOMATE_ENABLED` | `false` | start the loop at boot |
| `GOLD_RESUME_LOOP` | `false` | `true`: a loop that was running when the service stopped runs again when it comes back, and one that was stopped stays stopped (the state is in `loop-state.json` beside the settings file; every Start and Stop is written there, with the setting on or off, so a loop that runs when the setting is added keeps running across the deploy that brings it). `"true"` with quotes counts. For a server; a restart there happens with nobody at the dashboard. Read from the environment only. At every start the System log says what was decided and why, and the Bot page shows it under Execution control ("After a deploy or restart") |
| `GOLD_INSTRUMENTS`, `GOLD_MODES`, `TRADE_INSTRUMENT` | | what to trade |
| `GOLD_INTRADAY_SESSIONS` | `london` | the sessions intraday trades in, comma-separated: `london` (the Asian-range break, 02:30-07:00 New York) and any of `asia-open`, `asia-midday`, `pre-london`, `london-midday`, `new-york-open`, `new-york-afternoon`, `new-york-close`, each breaking the range of the six hours before it. Also on the Bot page. Longer hours are more trades, not an edge: see [docs/strategy-research.md](docs/strategy-research.md), addenda P and Q |
| `GOLD_RISK_USD_PER_TRADE`, `GOLD_DAILY_MAX_LOSS_USD`, `GOLD_MAX_OPEN_POSITIONS*`, `GOLD_MAX_LOT*` | | risk limits (also editable from the dashboard) |
| `GOLD_SCALP_FLAT_ET` | `16:50` | New York time at which a scalp position is closed on the day it was opened; `off` = no time exit |
| `GOLD_EXIT_SCALP` / `_INTRADAY` / `_SWING` / `_POSITION` | unset | exit shape of a mode, `<target>:<stop>` in multiples of the rule's stop distance (`0.5:2`). More winning trades, not more profit: see [docs/strategy-research.md](docs/strategy-research.md) |
| `GOLD_MIN_BALANCE_USD` | `0` | account floor: no new trade while the balance is below it (also "Account floor" on the risk form; set by the small-account profiles) |
| `GOLD_MAX_WAIT_MIN_SCALP` / `_INTRADAY` / `_SWING` / `_POSITION` | swing `720` | minutes a setup may wait for its fill, from the first round that proposed it; then its order is cancelled and it is not sent again. `0` = no cap |
| `GOLD_CANCEL_STALE` | `swing,position` | modes whose waiting order is cancelled once the rule no longer proposes that trade; `off` = none |
| `GOLD_CANCEL_ON_STOP` | `true` | with the loop off for five minutes, the bot's waiting entry orders are cancelled, and so are those of a mode or instrument taken out of the selection; open positions keep their stop, target and management |
| `GOLD_TRADE_REVIEW`, `GOLD_TRADE_REVIEW_MAX_PER_DAY` | `act`, `8` | trade review: when a trigger fires on an open position or a waiting order, the AI is asked once and may only take risk off (stop closer, close, cancel). `off` / `advise` (recorded, nothing changed) / `act`. The lock and the trail run first and never wait for an answer. Each review is an AI call with its own cap per UTC day; it counts against the monthly AI cap, not the daily one (that stays with the entry checks). Its effect on the result is unmeasured (addendum R) |
| `GOLD_DAY_TREND` | `XAUUSD=60` | day trend: instruments whose intraday breaks are traded only on the side their daily close has moved over a lookback in finished daily bars (5-250 days; several: `XAUUSD=60,EURUSD=90`). The other side is a round without a proposal, and so is a round in which the daily bars cannot be read. A missing, blank or unreadable value is the default; only `off` switches the rule off. On for gold since 15 Dec 2026 because the owner asked for it: on gold, 60 days beat the rule in 2018-2022 (+70.9R) and 2023-2024 (+18.4R) and made 3.3R less in 2025-2026, the last condition registered for it; what is left makes about zero (addendum S). Bot page, "Day trend" (what is saved there comes first); not part of a risk profile |
| `GOLD_SWAP_MAX_COST_R` | `0.1` | a swing or position trade is skipped when the swap of its side over a typical hold costs more than this share of the stop; `0` = off |
| `GOLD_ENGINE`, `GOLD_AI_MODE`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `GOLD_AI_MAX_CALLS_PER_DAY`, `GOLD_AI_MAX_CALLS_PER_MONTH` | `ta`, `off`, `10`, `0` | AI engine, role and budget (calls per UTC day and per UTC month, 0 = unlimited; counts survive a restart) |
| `GOLD_ARCHIVE_DIR`, `GOLD_SETTINGS_FILE` | `./archive`, `./data/runtime-settings.json` | on-disk state; mount these in containers. `day-state.json` is written next to the settings file: today's first-break signals, breakouts placed and scalp count, so a restart does not enter the same break twice. The cTrader token store is written there too |
| `GOLD_ARCHIVE_GZIP_AFTER_DAYS` | `1` | a round older than this is gzipped in place (`<name>.json.gz`, read back transparently). `0` = never. Empty = the default |
| `GOLD_ARCHIVE_KEEP_DAYS` | `30` | a round older than this is deleted; an order older than that keeps its own record but its link to the round answers `404`. `0` = keep for ever. Empty = the default |
| `ACTOR_URL` | unset | zTraderActor base URL for the Strategy page (unset = the page shows "not connected") |
| `TV_AUTH_TOKEN` or `TV_USERNAME` / `TV_PASSWORD` | unset | optional TradingView sign-in for chart data (anonymous access is rate-limited harder) |
| `APP_COMMIT` | unset | git commit of the build: shown with the version on every screen ([docs/api.md](docs/api.md#build-version)) and recorded with every round and order. Unset, a run from a git checkout reads it from git |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | unset | notifications |

## Deployment and API

- Docker image, compose file, Coolify and the reverse proxy: [docs/deploy.md](docs/deploy.md)
- From the DEMO account to a real one on a server, with what to expect and how to stop: [docs/go-live.md](docs/go-live.md)
- HTTP and socket.io contract, roles, error shape: [docs/api.md](docs/api.md)
- Dashboard UI: borrowed design vs. our own code: [docs/ui.md](docs/ui.md)
- Round and trade records for backtests (configuration snapshot, `config_hash`): [docs/round-records.md](docs/round-records.md)
- Why the range-break setups enter with the break, with the 60-day replay: [docs/breakout-entry.md](docs/breakout-entry.md)
- The TA rule values and the 13-month broker replay behind them (and how to test a change): [docs/ta-tuning.md](docs/ta-tuning.md)

## Known limitations

- **Single instance.** The loop scheduler, pending approvals, per-day counters, the breakeven manager and the
  cTrader socket are all in-process, so two replicas would double-trade. Run exactly one.
- **Runtime loop state is in memory.** A restart stops the loop (unless `GOLD_AUTOMATE_ENABLED=true`, or
  `GOLD_RESUME_LOOP=true` and it was running) and drops pending approvals. Risk settings changed from the dashboard survive in `GOLD_SETTINGS_FILE`, which is a
  local file, not MongoDB, so mount it as a volume.
- **The token renewal has only met a stub.** Its tests replace the token endpoint, and the request has the
  shape of the renewal done by hand on 30 Nov 2026; the first renewal against
  the broker itself is due when the token set on 30 Nov 2026 expires (about 30 Dec 2026). A renewal whose
  answer is lost on the way leaves no working token: the service says so, and a new `ACCESS_TOKEN` and
  `REFRESH_TOKEN` have to be set by hand.
- **Gzipped rounds are read by the service only.** The regression suite and the scripts in `scripts/` open
  plain `.json` files, so they see the last day of the archive unless older rounds are gunzipped first or
  `GOLD_ARCHIVE_GZIP_AFTER_DAYS=0` is set where they run.
- **Broker payloads are untyped at the protobuf boundary.** Decoded cTrader messages are `any`, which accounts
  for about 125 `@typescript-eslint/no-unsafe-argument` lint warnings. There are no lint errors.
- **zTraderActor sessions are separate.** The Actor verifies credentials against this service and polls
  `/api/v1/auth/users/:id` to pick up disables and role changes. Its own sessions live in its memory, though,
  so they are not listed in or revocable from this dashboard.
- Machine-API calls (`x-api-key`) are not attributed to a user in the audit log. Only dashboard actions are.
- **TradingView chart data uses an unofficial websocket protocol.** It can change without notice and is
  rate-limited, harder without sign-in. It only feeds the chart; the bot always analyses the cTrader feed.
- **The account balance comes from Spotware's account API.** The Open API `ProtoOATraderRes` does not decode
  for the connected account, so the socket is only the fallback.
- The `klines` module still contains the legacy event-driven Sonic/Scalper engine used with zTraderActor. Do
  not run it on XAUUSD at the same time as the gold loop.
