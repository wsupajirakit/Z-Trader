# zTraderService — HTTP API

Three audiences, three auth schemes. They never mix.

| Audience | Prefix | Auth |
|---|---|---|
| Browser dashboard (`web/`) | `/api/auth`, `/api/users`, `/api/audit`, `/api/dashboard` | session cookie + `X-CSRF-Token` on writes |
| Machines (zTraderActor, review scripts, curl) | `/gold`, `/orders`, `/history`, `/api/v1/klines`, `/api/v1/auth/verify`, socket.io `/klines` | `x-api-key: $API_KEY` |
| Research tools on the owner's computer | `/api/research` | `Authorization: Bearer zt_data_…` (a read-only [data key](#data-keys-and-the-research-routes)) |
| Probes | `/health` | none |

Errors use the NestJS shape: `{ "statusCode": 400, "message": "…" | ["…"], "error": "Bad Request" }`.
Request bodies are validated with a whitelist, so unknown fields are rejected with `400`.

---

## Browser session

- `POST /api/auth/login` sets an `HttpOnly`, `SameSite=Strict` cookie. Over HTTPS it is named
  `__Host-zt_session` and is `Secure`. Over plain HTTP (local dev) it is named `zt_session`. The server
  reads only the name it would issue for that request: over HTTPS a plain `zt_session` cookie is ignored.
  A cookie value that is not a token (for example cookie-parser's `j:{…}` JSON form) counts as no cookie.
  Login revokes the session cookie the browser already had before it creates the new session.
- HTTPS is decided by `req.secure`, so behind a TLS-terminating proxy set `TRUST_PROXY` (Coolify/Traefik
  = 1) or `SESSION_COOKIE_SECURE=true`. With `NODE_ENV=production`, `SESSION_COOKIE_SECURE=auto` and
  `TRUST_PROXY=0`, the app logs a loud warning at boot, because the cookies it issues then have no
  `Secure` flag.
- Sessions live in MongoDB (`sessions`). The cookie holds a random 256-bit token, and the database stores
  only its SHA-256, so a leaked database cannot be replayed as cookies.
- A session ends at whichever comes first: **12 h** after login (absolute) or **2 h** without a request (idle).
  Logout, a password change, a password reset, disabling the user or a role change all revoke sessions
  server-side, and that takes effect on the next request.
- **CSRF:** every `POST` / `PATCH` / `PUT` / `DELETE` under `/api/*` (except `login`) must send
  `X-CSRF-Token: <csrfToken>`. The token comes from `login` or `GET /api/auth/me` and stays fixed for the
  life of the session. Writes whose `Origin` does not match the host are rejected.
- **Brute force:** login is throttled per client IP (`LOGIN_RATE_LIMIT_PER_MIN`, default 10/min). Over
  the limit the answer is `429` from the throttler, with a `Retry-After` header. With `TRUST_PROXY=n` the
  client IP is the n-th `X-Forwarded-For` hop from the right (the hop our proxy wrote), so a client cannot
  rotate it by adding hops of its own. With `TRUST_PROXY=0`, `X-Forwarded-For` is ignored.
  After **5** failed passwords (counted atomically, so parallel attempts all count) an account is locked
  for **15 min**. While it is locked, every login is refused, the right password included, with the same
  `401` and the same body as a wrong password, after the same scrypt work. Unknown usernames and
  disabled users get that same `401` too. So the response reveals neither which accounts exist nor which
  are locked. The audit log records the real reason (`auth.login_failed` with `detail.reason`, or
  `auth.login_locked`).

### Roles

| Role | Can |
|---|---|
| `viewer` | read every dashboard endpoint |
| `operator` | viewer, plus every trading action and settings write |
| `admin` | operator, plus user management and the audit log |
| `demo` | open every screen and press every button, with nothing real happening (see below) |

### The demo role

A `demo` user sees the same screens and gets the same `2xx` answers as an admin, but nothing is placed, sent,
called or saved. Every layer enforces this:

- **Reads** (`GET`/`HEAD`/`OPTIONS`) run normally.
- **Own account** writes run normally: logout, change password, revoke own sessions.
- **`POST /api/dashboard/run` and `/analyze`** really run the analysis on live market data inside a sandbox:
  - throwaway mode state
  - simulated AI answers (no AI provider is called, no quota is used)
  - no parked decision
  - the lot size is computed but no order is sent
  - no archive file and no Telegram message
  - activity lines are labelled `[DEMO <username>]`
- **Every other write** is not executed. It answers
  `200 { demo: true, simulated: true, message }` and leaves one `demo.simulated` row in the audit log.
- **Sinks refuse demo work** even if a route were missed. This is checked through an `AsyncLocalStorage` context
  that follows the request into timers and promises. The refusing sinks are:
  - cTrader requests other than read-only ones
  - order placement and order records
  - the Gemini and Claude clients
  - the Actor bridge
  - every automate-state setter
- **CSRF and rate limits** still apply.
- **The Actor** refuses demo sign-ins with `403` and ends a demo session when it re-checks the user, because it
  runs a real strategy loop.

### Types

```ts
type Role = 'admin' | 'operator' | 'viewer' | 'demo';

interface User {
  id: string;
  username: string;         // 3–32 chars, [a-z0-9._-], stored lower-cased; this is the login identifier
  name: string;
  role: Role;
  disabled: boolean;
  mustChangePassword: boolean;   // true after create/reset — the UI must force the change-password screen
  lastLoginAt: string | null;    // ISO
  createdAt: string;             // ISO
}

interface SessionInfo {
  id: string; createdAt: string; lastSeenAt: string; expiresAt: string;
  ip: string; userAgent: string; current: boolean;
}

interface AuditEvent {
  id: string; at: string;
  actor: { id: string; username: string } | null;
  action: string;           // e.g. auth.login, auth.login_failed, user.create, trade.confirm, settings.update
  target: string | null;
  ip: string;
  success: boolean;
  detail: Record<string, unknown> | null;
}
```

Password rule: 9–128 characters and must not contain the username.

### `/api/auth`

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/auth/login` | `{ username, password }` | `200 { user, csrfToken }` · `401` (bad credentials, disabled or locked) · `429` (per-IP throttle) |
| POST | `/api/auth/logout` | — | `204` |
| GET | `/api/auth/me` | — | `200 { user, csrfToken }` · `401` |
| POST | `/api/auth/change-password` | `{ currentPassword, newPassword }` | `204` (signs out every other session) |
| GET | `/api/auth/sessions` | — | `200 SessionInfo[]` (own sessions only) |
| DELETE | `/api/auth/sessions/:id` | — | `204` |
| POST | `/api/auth/sessions/revoke-others` | — | `204` |

While `mustChangePassword` is true, every endpoint except `me`, `logout` and `change-password` returns
`403 { message: 'PASSWORD_CHANGE_REQUIRED' }`.

### `/api/users` (admin)

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/api/users` | — | `200 User[]` |
| POST | `/api/users` | `{ username, name, role, password }` | `201 User` (`mustChangePassword: true`) · `409` username taken |
| PATCH | `/api/users/:id` | `{ name?, role?, disabled? }` | `200 User` |
| POST | `/api/users/:id/reset-password` | `{ password }` | `204` (sets `mustChangePassword`, revokes sessions) |

An admin cannot disable or demote themselves, and the last active admin can never be removed (`400`).
That holds when two admins demote or disable each other at the same moment: one of the two requests
gets the `400` (in a rare interleaving both do), and at least one active admin always remains. If the
user is changed by another request between the check and the write, the answer is `409`; reload and
try again.

### `/api/audit` (admin)

`GET /api/audit?limit=50&before=<cursor>` returns `200 { items: AuditEvent[], nextBefore: string | null }`,
newest first. `limit` is capped at 200. To get the next page, pass `nextBefore` back as `before` unchanged.
Treat it as opaque. It is currently `<ISO at>_<event id>`, so events that share a millisecond are neither
skipped nor repeated across pages. A plain ISO date is still accepted as `before` and returns the
events strictly older than it. Any other value is a `400`.

### `/api/dashboard` — what the dashboard UI calls

These are the same handlers that used to live under `/ui/api/*`. Only the prefix and the auth changed.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/api/dashboard/status` | viewer | full bot status, plus `app: { version, commit, built_at, started_at, label }`: the build that is answering |
| GET | `/api/dashboard/modes` | viewer | |
| GET | `/api/dashboard/instruments` | viewer | `{ active, list }` |
| GET | `/api/dashboard/activity?after=<id>` | viewer | `{ latest_id, entries }` |
| GET | `/api/dashboard/settings` | viewer | |
| GET | `/api/dashboard/news?limit=` | viewer | 1–50 |
| GET | `/api/dashboard/archive?mode=&limit=` | viewer | ≤ 200 |
| GET | `/api/dashboard/archive/:mode/:file?full=1` | viewer | |
| GET | `/api/dashboard/positions` | viewer | |
| GET | `/api/dashboard/history?days=&instrument=` | viewer | the analytics of the Trades page: closed trades of the last 1–365 days with their sums. `instrument` = `all` (the default here: every instrument the bot has a profile for) or one key (`XAUUSD`). Returns `instrument` (`ALL` or the key), `account_mode`, `totals`, `with_h4_trend`, `against_h4_trend`, `buys`, `sells`, `by_instrument` (the same sums per instrument), `other_symbol_deals` (closing deals on symbols the bot has no profile for, not in the rows) and `trades`: one row per closing deal with `instrument`, `side`, `lots`, `entry`, `close`, `net_usd`, `hold_min` (from the opening deal to the close; `null` when the position was opened before the period), `h4_trend` and `with_trend` (the 4h EMA20/50 at the opening time), `strategy`, `exit_kind` (`SL`, `TP` = at the stop or the target it was opened with, `TIME` = the bot's time exit, `REVIEW` = a trade review; from the trade ledger's reading of the closing order: `MANUAL` = a market close the bot did not ask for, and for a stop order that filled away from the first stop `LOCK` = the lock at entry +0.1R that goes in at +1R, `TRAIL` = the stop 0.75R behind the price from +1.5R, `TIGHTENED` = a stop a trade review moved closer, `MOVED` = moved by something the records do not name; `other` = not at a level on record and no closing order in the ledger, `n/a` = no order of the bot; `GET /gold/history` has no ledger and answers `SL`, `TP`, `TIME`, `REVIEW`, `other`, `n/a` only) |
| GET | `/api/dashboard/trades?status=&limit=&before=&from=&to=&symbol=&cancelled=1` | viewer | the trade ledger, every instrument, newest first; `from` / `to` (ms) = a range of opening times (opened at or after `from`, before `to`) and `symbol` = a comma-separated pick of instruments (`EURUSD,XAUUSD`): the rows, `summary`, `stats` and the cancelled orders are then of that range and pick together; `stats` = the figures of the closed trades of the range and pick, not of one page (`closed`, `wins`, `losses`, `breakeven`, `win_rate`, `net_usd`, `gross_usd`, `commission_usd`, `swap_usd`, `profit_usd`, `loss_usd`, `profit_factor` (`null` = no losing trade), `avg_win_usd`, `avg_loss_usd`, `payoff`, `expectancy_usd`, `best_usd`, `worst_usd`, `avg_hold_min`, `median_hold_min`, `lots`, `max_win_streak`, `max_loss_streak`, `current_streak`, `max_drawdown_usd`, `curve` = the running net after each close, at most 160 points, `luck` = `{ days, t, p, days_needed }`, a one-sided t-test of the net result of each opening day (UTC) against zero, by day because the trades of one day rise and fall together (`p` = the chance that trading with no edge shows days this good over as many days; `days_needed` = days it would take at this mean and spread for `p` to reach 0.05, `null` when the mean is not above zero; `t` and `p` are `null` under two days), `one_bet` = `{ side, trades, share }`, the side of the dollar most of the trades take and their share in % (`null` when no symbol has the dollar in it), and `by_symbol`, `by_side`, `by_mode`, `by_reason`, each a list of `{ key, closed, wins, losses, win_rate, net_usd }`; a win is a net result above zero, a breakeven ends a run); `symbols` = every instrument of the ledger, whatever is picked: what there is to pick from; `summary.open + summary.closed` is how many rows the range has in all (`before` pages through them, `next_before` = the next cursor); and `summary.open + summary.closed` is how many rows the range has in all (`before` pages through them, `next_before` = the next cursor); each row has `stopLoss`, `takeProfit` and `why` (`playbook`, `confidence`, `reason`, `ai_verdict`, `session` = the intraday session by name, `review` = the last trade review that changed the trade: `trigger`, `why`, `action`, `confidence`, `reason`; `null` = none did) or `null` when the bot has no order for the position |
| GET | `/api/dashboard/trades/export?format=json\|csv&from=&to=&symbol=` | viewer | the whole of a filter of the trade log as a file (`from`, `to`, `symbol` as on the list; `Content-Disposition` names it after the filter, e.g. `ztrader-trades_2026-12-01_2026-12-07_EURUSD+XAUUSD.json`). `json` (default): `export` (kind, schema, `generated_at`, `app_version`), `filter` (`in_words` and the values), `counts`, `summary` and `stats` as the list gives them, `trades[]` (the ledger row, `initial_stop`, `risk_usd`, `r_multiple` = the result in multiples of the first stop distance, `why` = the same document as `trades/:positionId/why` with every review, `round_config` = the settings of the round) and `cancelled_orders[]` (what was sent, when and why it was cancelled, `why`, `round_config`). `csv`: one flat row a trade (the columns of the table, then mode, strategy, playbook, confidence, AI verdict, session, risk in dollars, first stop, R, reviews, risk profile, order id, reason), RFC 4180, a text a spreadsheet would run as a formula gets a leading `'`. At most 5,000 trades, newest first: `counts.trades_truncated` and the `X-Export-Truncated` header say when it was cut (`X-Export-Rows` = how many it holds). Never in an export: the broker's raw payload of an order, any account id, any field that looks like a credential, and any saved setting whose name holds KEY, TOKEN, SECRET or PASS (`src/trades/trade-export.ts`, the one place that decides) |
| GET | `/api/dashboard/trades/:positionId/why` | viewer | everything stored when the order was sent: `session` (the intraday session: `key`, `name`, `entries`, `range`; `null` = none stored), `decided` (rule, score, reason, summary, invalidation, levels), `rule` (the rule's proposal before the AI), `ai` (its answer, `null` = not asked), `sizing`, `guards`, `settings`, `archive_file`, and `reviews` (every trade review of the order, oldest first: `at`, `kind`, `trigger`, `why` = the trigger in words, `mode`, `price`, `open_r`, `best_r`, `stop`, `target`, `action`, `new_stop`, `confidence`, `reason` = the AI's reason, `applied`, `note`; `[]` = the AI was never asked about it after it was sent); `recorded: false` when there is no order record |
| GET | `/api/dashboard/ai/models` | viewer | Gemini + Claude models with the AI modes each can serve |
| GET | `/api/dashboard/account` | viewer | `{ available, accountId, mode, balance, currency, leverage }` |
| POST | `/api/dashboard/instrument` | operator | `{ symbol }` |
| POST | `/api/dashboard/settings` | operator | partial settings (risk limits, `ai_mode` off/assist/lead/ai_only, `ai_model`, `ai_thinking`, `ai_strictness` normal/strict/very_strict/maximum, `ai_gate`, and the order rules below) |
| POST | `/api/dashboard/daily-stop/reset` | operator | |
| POST | `/api/dashboard/ai/reset-calls` | operator | |
| POST | `/api/dashboard/automate` | operator | `{ enabled, modes?, instruments?, sessions? }` (`sessions`: the intraday sessions, names from `intraday_session_options` of the status; left out = as selected) |
| POST | `/api/dashboard/run` | operator | `{ mode, force? }` |
| POST | `/api/dashboard/analyze` | operator | `{ mode, force? }` |
| POST | `/api/dashboard/confirm` | operator | `{ mode, id }` |
| POST | `/api/dashboard/reject` | operator | `{ mode, id, reason? }` |

Every operator action is written to the audit log.

`ai_strictness` only tightens: above `normal` an AI confidence below 6/7/8 vetoes the trade, the prompt asks for
stricter setups and Gemini's temperature is capped. Claude models (`claude-*`) serve the `ai_only` mode only.
Range breaks (scalp #2 / intraday #2) are the exception at every level: their measured levels stand, a doubt makes the position smaller (half; quarter at very strict / maximum) and only a `major_news` or `data_error` veto cancels them (see [breakout-entry.md](breakout-entry.md)).

**Order rules.** `GET /api/dashboard/settings` reports how orders are handled as
`rules: { exit, max_wait_min, swap_max_cost_r, scalp_flat_et, cancel_stale, cancel_on_stop }` (`exit` and
`max_wait_min` keyed by mode). Each can be set through the settings body, alone or together:

| Field | Value | Meaning |
|---|---|---|
| `exit_scalp`, `exit_intraday`, `exit_swing`, `exit_position` | `rule` or `<target>:<stop>` (target 0.1–5, stop 0.5–4) | exit shape of the mode, in multiples of the rule's stop distance; `rule` = the rule's own stop and target |
| `max_wait_min_<mode>` | 0–43200 | minutes a setup may wait for its fill; 0 = no cap |
| `swap_max_cost_r` | 0–10 | share of the stop distance the swap of a swing/position trade may cost; 0 = no check |
| `scalp_flat_et` | `HH:MM` or `off` | New York time at which a scalp position goes flat |
| `cancel_stale` | list of modes, or `off` | modes whose waiting order is cancelled once the rule stops proposing it |
| `cancel_on_stop` | `true` / `false` | waiting entry orders are cancelled once the loop has been off for five minutes, or their mode or instrument is taken out of the selection |

**Trade review.** `GET /api/dashboard/settings` reports `trade_review: { mode, max_per_day, used_today, ai }`.
At a short list of moments an open position or a waiting limit order of the bot is put to the AI once, and the
answer may only take risk off: a stop moved closer, a position closed, an order cancelled (the moments and the
checks are in `src/gold/domain/trade-review.ts`). The lock at +1R and the trail run first and never wait for an
answer. It is not part of a profile: applying a profile leaves it as it is.

| Field | Value | Meaning |
|---|---|---|
| `trade_review` | `off`, `advise`, `act` | `advise` records the answer and sends it to Telegram with nothing changed; `act` (the default) applies it |
| `trade_review_max_per_day` | 0–1000 | reviews a UTC day may spend (default 8); 0 = no cap a day. A review counts against `ai_max_calls_per_month`, not against `ai_max_calls_per_day` |

**The review's switches, and waiting orders at the close of a window.** `GET /api/dashboard/settings`
reports `review_options: { position_moments, order_moments, actions, min_confidence, min_stop_gap_r }` and
`cancel_at_window_close` (a list of modes). They are settings of the web app alone: saved with
`POST /api/dashboard/settings`, kept in the settings file, never read from the environment and not part of a
profile. Each field is saved by itself; a list replaces the whole list. The defaults are what the review did
before these settings; none was measured (`docs/strategy-research.md`, addendum U).

| Field | Value | Meaning |
|---|---|---|
| `review_position_moments` | a list of `near_stop`, `weekend`, `day_end`, `near_target`, `gave_back`, `profit_1r`, `stalled`, `opposite_signal`; `all`; `none` or `[]` | the moments of an open position that are reviewed (default all). Positions are reviewed with the AI only |
| `review_order_moments` | a list of `target_first`, `out_of_reach`, `about_to_fill`, `session_change`; `all`; `none` or `[]` | the moments of a waiting order that are reviewed (default all) |
| `review_actions` | a list of `tighten`, `close`; `all`; `none` or `[]` | what a review may do to an open position (default both). An answer that is off is not offered to the AI and is not applied; with none, positions are not reviewed |
| `review_min_confidence` | 0–10 | the AI's own confidence from which its answer is applied (default 0 = any); below it the answer is recorded only. The measured record of an order out of reach is not held back |
| `review_min_stop_gap_r` | 0.25–3 | how far a stop moved by a review must stay from the price, in R (default 0.25); a nearer stop is refused |
| `cancel_at_window_close` | a list of `scalp`, `intraday`; `all`; `off` or `[]` | modes whose waiting orders are cancelled at the first look after the mode's window has closed (default none: a window stops new orders only). Positions are not touched |

Where a review can be read afterwards: each one is a line in the service log and the activity feed
(`trade review of position <id> (<trigger>: <the trigger in words>): <answer> (done) — AI <n>/10: <its reason>`),
is stored on the order record (`reviews`) and shown per trade in the dashboard's "Why this trade" dialog
(`GET /api/dashboard/trades/:positionId/why`, `reviews`). A close a review made is labelled `REVIEW` in the
ledger, and the journal's `CLOSED` line quotes the trigger and the AI's reason (stored on the order as
`reviewClose` before the close goes out).

**Day trend.** `GET /api/dashboard/settings` reports `day_trend`: `"off"`, or the instruments that have the rule
on with their lookback in days (`"XAUUSD=60,EURUSD=90"`). With it on for an instrument, an intraday proposal is
traded only on the side the daily close has moved over that many finished daily bars; the other side is a round
without a proposal, and so is a round in which the daily bars cannot be read (`src/gold/domain/day-trend.ts`).
The round's trace carries what was read (`guards.day_trend`: `"60 days: up"`). With nothing set it is
`XAUUSD=60`, reported as `day_trend_default`: a missing, blank or unreadable `GOLD_DAY_TREND` is that default
(an unreadable one is said once in the log), and only `off` switches the rule off. What is saved here comes
before the environment, `off` included. It is not part of a profile: applying a profile leaves it as it is.
What the replay says for and against it: [strategy-research.md](strategy-research.md), addendum S.

| Field | Value | Meaning |
|---|---|---|
| `day_trend` | `off`, or a list like `XAUUSD=60` | an instrument of the bot and 5–250 days each, comma-separated; the whole list is replaced. Anything else is refused and nothing changes |

Every review is stored in the `reviews` list of its order record (trigger, price, open and best result in R, the
stop and target the trade had, the answer, whether it was applied). A position a review closed has
`closeReason: "REVIEW"` in the trade ledger. What the reviews do to the result is unmeasured
([strategy-research.md](strategy-research.md), addendum R).

### `/api/risk-profiles`

Built-in profiles (`builtin:conservative`, `builtin:balanced`, `builtin:aggressive`, `builtin:port50`,
`builtin:port50-high`, `builtin:port50-high3`, `builtin:port50-high3-30`, `builtin:port100`, `builtin:port100-high`,
`builtin:port100-high3`, `builtin:port100-high3-50`, `builtin:test50`, `builtin:test100`, `builtin:test150`,
`builtin:micro`) plus profiles saved in MongoDB.
A profile is the whole set-up: its limits (risk per trade and the daily stop in USD or a % of the account balance, an
optional account floor), and optionally what it trades (`strategy: { modes, instruments }`), the AI check
(`ai: { mode: off | assist, strictness? }`; a profile never switches on `lead` or `ai_only`) and the order rules
(`rules`, shaped like the `rules` of the settings; a key left out gets its built-in value). Every built-in carries all
of it; they are defined in `src/risk-profiles/built-in-profiles.ts`. A block a saved profile does not carry is left as
it is.

Applying a profile goes through the same all-or-nothing settings path as `POST /api/dashboard/settings` and is
persisted with the other overrides; `GET /api/dashboard/settings` then reports
`risk_profile: { id, name, modified, changed }`. It never starts the loop. A profile that would change what a running
loop trades is refused (`409`) until the loop is stopped. A profile with the AI check applied on a service without
the Gemini key applies with the AI off and says so in `notes`.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/api/risk-profiles` | viewer | `{ balance, active, profiles: [{ id, name, builtIn, values, resolved }] }` |
| POST | `/api/risk-profiles` | operator | `{ name, description?, values }` |
| PATCH | `/api/risk-profiles/:id` | operator | saved profiles only |
| DELETE | `/api/risk-profiles/:id` | admin | saved profiles only |
| POST | `/api/risk-profiles/:id/apply` | operator | resolves % against the live balance; `{ profile, applied, strategy, notes, settings }` |

### `/api/chart` — candles for the terminal chart

Sources: `ctrader` (the account broker) and `tv:<EXCHANGE>` (TradingView). XAUUSD: OANDA, PEPPERSTONE, CAPITALCOM,
VANTAGE, ICMARKETS, EIGHTCAP, FOREXCOM, BLACKBULL. FX pairs: OANDA, FX_IDC, FOREXCOM, PEPPERSTONE, ICMARKETS,
CAPITALCOM, SAXO. The chart source never changes what the bot analyses (always the cTrader feed).
Optional env: `TV_AUTH_TOKEN` or `TV_USERNAME` / `TV_PASSWORD` (anonymous access is rate-limited harder).

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/api/chart/sources?symbol=` | viewer | `{ symbol, sources: [{ id, label, kind }] }` |
| GET | `/api/chart/bars?symbol&source&tf&limit` | viewer | tf M1…D1, limit 50–2000; `{ bars: [{ time, open, high, low, close, volume }] }` |
| GET | `/api/chart/stream?symbol&source&tf` | viewer | Server-Sent Events: `bar`, `status` (`live`/`reconnecting`/`error`) |

### `/api/ctrader-accounts` — the cTrader account in use

Settings, cTrader account. No answer carries a token or a client secret: a token is `{ set, last4 }`, the
client id of an account's own application is `{ set, last4 }`, its client secret `{ set }`.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/api/ctrader-accounts` | operator | `{ environment, accounts[], serverApplication, selected, running, restartRequired, signIn }`; `selected` / `running` are `"environment"` or the id of a saved account; `serverApplication` = `{ available, clientIdLast4 }` (whether `APP_ID` / `APP_SECRET` are set, and the end of `APP_ID`); each account has `application` (`server` / `own`), `clientId`, `clientSecret` |
| POST | `/api/ctrader-accounts` | admin | `{ label, mode: DEMO\|LIVE, accountId, accessToken?, refreshToken?, clientId?, clientSecret? }`; no tokens = the account signs in with the server's tokens; no `clientId` / `clientSecret` = under the server's application (the default), both = under its own, which needs its own tokens. `400` for a combination that cannot work (its own application without its own tokens, the server's tokens under another application, the server's own client id entered again, the server's application when the server has none); `409` for an account id saved already or tokens saved elsewhere; audited |
| PATCH | `/api/ctrader-accounts/:id` | admin | `{ label?, accessToken?, refreshToken?, application?, clientId?, clientSecret?, useServerTokens? }`; an access token replaces both tokens. `application: "own"` with `clientId` and `clientSecret` (or the two alone) gives it its own application; another client id needs the tokens of that application in the same request; `clientSecret` alone replaces the secret of the application it has; `application: "server"` goes back to the server's, with tokens issued to it or `useServerTokens: true`. `409` when the account is the one the service started with and its application (or the kind of its tokens) would change; audited |
| DELETE | `/api/ctrader-accounts/:id` | admin | `409` for the selected account and for the one the service started with, audited |
| POST | `/api/ctrader-accounts/:id/test` | operator | "Test connection"; `:id` = `environment` or a saved account. Signs in as the account on a socket of its own (never the one of the running service), reads and closes; nothing is changed and no token is renewed. Answers `{ ok, account: { label, mode, accountId }, steps: [{ name, ok, ms, detail }], trader?, error?, testedAt }`: the steps are `connect`, `application`, `token` (how many accounts the token grants and whether this one is among them, live or demo), `account`, `trader`; `ok: null` = not run after a failure; `trader` = `{ balance, currency, leverage, broker, live }`; `error` = `{ code, step, message, steps[] }` with the broker's code in words and what to do. `accountId` is masked to its last four digits; no token, secret, raw payload or id of another account is in the answer. For the account the service is signed in to, the test stops before a second sign-in and says so. `409` while a test of the same account runs, `429` after six in a minute (both with `steps`); audited as `ctrader_account.test` by its result |
| POST | `/api/ctrader-accounts/activate` | admin | `{ target: "environment"\|id, confirm?, acknowledgeUnchecked? }`. A LIVE account needs `confirm: "LIVE"` (`400` without). `409` while the loop or the Actor's loop runs, or the account in use has a waiting order or a bot position; `409` with `unchecked[]` when something could not be checked, to be sent again with `acknowledgeUnchecked: true`. Signs the service out until it is restarted; audited either way |

`GET /api/dashboard/status` carries `account: { source: environment|app, label, mode, accountId, authorized, held, steps }`:
`held` is why the service is not signing in (a change waits for a restart, or the selection cannot be used)
and `steps` what to do about it, in order.

**What to do, step by step.** Every refusal of these routes (`400`, `404`, `409`) keeps `message` and adds
`steps: string[]`: what to do to get there, in order, naming the tabs and buttons of the page (for the `409`
"not checked", `unchecked[]` is still there too). Every change that worked answers with `next: string[]`,
what is left to do (empty = nothing). While a restart is due, `GET /api/ctrader-accounts` carries the same
steps as `pendingSteps`, so the panel keeps showing them until it is done. The texts are in one place,
`src/ctrader/account-guidance.ts`; a step never holds a token, a client secret or a whole client id.

### `/api/actor` — the legacy strategy loop (zTraderActor)

Needs `ACTOR_URL`; the service calls the Actor's API-key machine routes on behalf of the signed-in user.

| Method | Path | Role | Notes |
|---|---|---|---|
| GET | `/api/actor/state` | viewer | `{ available, isRunning, symbols, mode, modes, symbolsLive }` or `{ available: false, reason }` |
| GET | `/api/actor/logs?after&limit` | viewer | `{ latestId, entries }` |
| POST | `/api/actor/start` | operator | `{ symbols, mode }`, audited |
| POST | `/api/actor/stop` | operator | audited |

---

## Data keys and the research routes

A **data key** lets a program read the research data of the server and nothing else. It is not the machine
key: `x-api-key` may place orders and switch the loop, a data key cannot. An admin creates one in the web
app (Settings, Data access keys); the key is shown **once**, then only its first characters. The server
keeps the SHA-256 of its secret (compared in constant time), never the key, and the key is in no log line,
audit row or activity line. It expires (90 days unless said otherwise, at most a year) and can be revoked at
any time. There is no environment variable for it.

### `/api/data-keys` (admin)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/data-keys` | `[{ id, label, prefix, createdAt, createdBy, expiresAt, lastUsedAt, revokedAt, state }]`, `state` = `active` / `expired` / `revoked`; never the key |
| POST | `/api/data-keys` | `{ label, expiresInDays? }` (1–365, default 90) → the view **plus `key`**, the one time it is sent; at most 20 working keys; audited as `data_key.create` |
| DELETE | `/api/data-keys/:id` | revokes it: it stops working at once and stays in the list; audited as `data_key.revoke` |

### `/api/research` (data key only)

`Authorization: Bearer zt_data_<secret>`. GET only. A browser session and `x-api-key` do not open these
routes, and a data key opens no other route: shown anywhere else (read or write, with or without a session
or the machine key beside it) the request is refused with `403`, the refusal is logged without the key, and
a known key leaves an audit row (`data_key.refused`).

| Method | Path | Notes |
|---|---|---|
| GET | `/api/research/trades/export?format=json\|csv&from=&to=&symbol=` | the trade log export, the same document as `/api/dashboard/trades/export` |
| GET | `/api/research/trades/:positionId/why` | why a position was opened and every trade review of its order |
| GET | `/api/research/orders/:uuid/why` | the same by the order's own id (an order that never became a position) |
| GET | `/api/research/cancelled-orders?from=&to=&symbol=` | `{ filter, count, truncated, cancelled_orders[] }`: the waiting orders of the range the bot cancelled, with why |
| GET | `/api/research/why-no-trade?day=YYYY-MM-DD` | the tally of a UTC day (today when none is given) |
| GET | `/api/research/archive?mode=&limit=` | the rounds of the archive, newest first |
| GET | `/api/research/archive/:mode/:file?full=1` | one round: its decision, the settings it ran under and, with `full=1`, its bars |

Rules of a data key:

- **Read only.** Nothing here trades, starts, stops or changes anything; no users, sessions, audit log or
  cTrader accounts.
- **Nothing forbidden leaves.** Every answer passes through `exportSafe()` (`src/trades/trade-export.ts`),
  the same one place the dashboard export uses: no raw broker payload, no account id, no field that looks
  like a credential, no saved setting whose name holds KEY, TOKEN, SECRET or PASS.
- **HTTPS.** Behind a proxy (`TRUST_PROXY` above 0) the app can tell how the client connected, and a data key
  sent over plain HTTP is refused (`403`). With `TRUST_PROXY=0` (a run on this computer) it cannot tell and
  accepts it.
- **60 requests a minute per key** (`429` with `Retry-After`), on top of the per-address budget of every route.
- **Audited.** Every use writes one audit row, `data_key.use`: the key's id and label, the route, the
  status. A refused use of a known key (expired, revoked, over the rate, wrong route) writes
  `data_key.refused`. `lastUsedAt` shows on the Settings page.
- `401` = no key, not a data key, an unknown, expired or revoked one.

The tool for it is `tools/research/pull_server.py` (Python, standard library only): it reads the server
address and the key from `.local/server-url` and `.local/data-key` at the top of the repository (git-ignored;
the key file must be mode 600 or it refuses), pulls the export, the cancelled orders, the tally of each day
and optionally the archive into `.local/server-data/<date>/`, and writes a manifest. Its header has the
set-up.

---

## Machine API (`x-api-key`)

The paths are unchanged, because zTraderActor and external scripts call them. `API_KEY` is trimmed of
surrounding whitespace and must then be at least 32 characters. The key is compared in constant time.

- `/gold/*`, `POST /orders`, `GET /history`, `GET /history/stat`, `/api/v1/klines/*`
- `GET /gold/why?day=YYYY-MM-DD` (today when the day is left out; also `GET /api/dashboard/why` for a
  signed-in viewer) says why the bot did or did not trade on a UTC day: `{ day, rounds, eligible, orders,
  headline, modes: [{ mode, rounds, eligible, orders, reasons: [{ kind, label, count, instruments, example,
  last_at }] }], days, today, loop_enabled }`. `eligible` counts the rounds in which the mode was allowed
  to trade (inside its window, market open); `reasons` are most frequent first; `days` are the days it can
  answer for (14 at most).
- `GET /gold/risk-profiles` lists the risk profiles and `POST /gold/risk-profiles/apply { "id": "builtin:port100" }`
  applies one, exactly as the dashboard does (limits, AI, rules, selection, marker; the loop is not started). With
  `POST /gold/automate` this sets a server up without opening the dashboard.
- Every machine write (`POST /gold/settings`, `/gold/run`, `/gold/automate`, `/gold/instrument`,
  `/gold/risk-profiles/apply`, `/gold/daily-stop/reset`, `/gold/ai/reset-calls`, `/gold/claude/*`, `POST /orders`) is written to the
  audit log, success or failure (validation failures included), with `actor: null` and
  `detail.via = 'api-key'`. zTraderActor sends `X-Actor-User: <username>` on the writes it proxies for
  a signed-in user; it is recorded as `detail.actorUser`, reduced to lower-case `[a-z0-9._-]` and at
  most 64 characters. The header is informational: the API key is what authenticates. Bodies over 4 KB
  are recorded by size only.
- `/gold/*` bodies use the same DTOs as `/api/dashboard/*`: `{ mode?, force?, symbol? }` for `run` and
  `claude/analyze`, `{ enabled, modes?, instruments?, sessions? }` for `automate`, `{ symbol }` for `instrument`,
  `{ mode?, id }` for `claude/confirm`, `{ mode?, id, reason? }` for `claude/reject`. Unknown fields,
  modes or instruments are a `400` (they used to be dropped silently in `automate`). Settings are
  all-or-nothing: one invalid field is a `400` and nothing is applied.
- Errors: a rule the caller broke is a `400` with its message; a missing archive file is a `404`; any
  other failure is a `500` with a generic message (details stay in the service log).
- `POST /orders` takes no `unitsPerLot` (the lot size follows the symbol); `accountId: null` is the same
  as leaving it out. `GET /history?page=` is clamped to 1 or more.
- `POST /orders/close-positions` `{ positionIds: number[] }` (1–20 distinct cTrader position ids) closes
  exactly those positions at market, whole volume, and touches nothing else. It answers
  `200 { closed: number[], failed: string[] }`: an id that is not open on the account, or that the
  broker refuses, is listed in `failed` and the rest still close. Audit action `order.close_positions`.
- `POST /orders/close-all` (no body) flattens the account: every pending limit/stop order is cancelled
  and every open position closed at market, the bot's own included. It answers
  `200 { closed, cancelled, failed }`. Audit action `order.close_all`. Use `close-positions` when only
  some positions should go.
- `GET /api/v1/klines` takes `to=<ms>` for history pages. **Always send it when you only want bars**: a
  request without `to` also subscribes the symbol to the legacy strategy engine (`STRATEGY_MODE`), which
  places market orders on its own signals.
- socket.io namespace `/klines`: the handshake must carry the `x-api-key` header (or `auth.apiKey`).
- `POST /api/v1/auth/verify` `{ username, password, clientIp?, userAgent? }` returns `200 { user }`, `401`
  or `429`. It applies the same lockout and audit rules as browser login (audit actions
  `auth.verify_actor*`). zTraderActor uses it so that users live in one place. A disabled or locked user
  is a `401` with the same body as a bad password. There is no lockout `429` and no `retryAfterSec`.
  `429` comes only from the throttle: `LOGIN_RATE_LIMIT_PER_MIN` per **`clientIp`** (the end user's
  address, which the Actor must send), so the Actor's users do not share one budget. Without
  `clientIp` the budget is per calling host. Usernames are matched case-insensitively. Any status
  other than 200, 401 or 429 counts as a service error.
- `GET /api/v1/auth/users/:id` returns `200 { user, passwordChangedAt }`, or `404` when the user is
  unknown or disabled. zTraderActor polls it for its live sessions, so that a disable, a role change
  or a password reset made on the dashboard also ends or downgrades sessions held by the Actor.

## Build version

The running build is identified by the package version and the short git commit, as one label:
`v1.1.0 · 81ca2c9` (`-dirty` after the commit means the build came from a working tree with uncommitted
changes; no commit part means it is unknown). It comes from `src/common/build-info.ts`:

- version: `package.json`. Bump it with `npm version <new> --no-git-tag-version` in `zTraderService`.
- commit: `APP_COMMIT` when set (the compose file passes Coolify's `SOURCE_COMMIT`); otherwise a run
  from a git checkout asks git; otherwise none.

Where it is shown, in every state:

| State | Where |
|---|---|
| Signed out | under the card on the sign-in page |
| Forced or optional password change | under the card on the password page |
| Signed in | right end of the status bar (every page), bottom of the user menu, "My account" → Profile (with build time and server start time) |
| Page not found / page error | under the message card |
| Any | `<meta name="app-version|app-commit|app-built">` in the page source, and the first line of the service log |

The page reads the version from those meta tags, which the server stamps into `index.html`, so it needs
no request and no session. Signed in, the status bar shows what `GET /api/dashboard/status` reports
(`app`). A tab left open across a deploy runs the old page against the new server: the status bar then
shows the server's version in the warning colour with "reload". zTraderActor's own page shows its
version (`v2.1.0 · …`) in a footer that is visible on its sign-in view and after it.

## Probes

- `GET /health` (liveness) returns `200 { status: 'ok' }`.
- `GET /health/ready` (readiness: MongoDB ping) returns `200 { status: 'ok' }` or `503 { status: 'unavailable' }`.

Both need no auth and reveal nothing else.
