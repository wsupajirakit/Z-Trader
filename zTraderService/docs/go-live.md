# Going live: from the DEMO account to a real one on a server

A checklist for running the bot unattended against real money. How to build and deploy the stack is in
[deploy.md](deploy.md); this page is about what to expect, what has to be true first, and how to stop.

Written on 2 Dec 2026. Read sections 1 and 2 before anything else.

## 1. What to expect

**The expected result of a real account is a slow loss to costs.** That is the finding of
[strategy-research.md](strategy-research.md) ("Verdict"), and nothing on this page changes it:

- No rule has a measured edge. 115 rules from the literature were registered and tested on nine years of
  broker bars; none passed. The bot's own rules do not pass either: over 2018-2026 scalp lost 0.044R a trade
  (t = -2.2), intraday made 0.00R, swing +0.05R (t = 1.1, not distinguishable from zero), and the position
  setup never filled.
- Before costs the entries make about 0R a trade. Commission and spread take 0.04-0.05R from every scalp and
  intraday trade, and a swing trade is held through 7-10 swap nights. Costs are the only part with a known
  sign.
- A high share of winning trades is not profit. An exit such as `GOLD_EXIT_SWING=0.5:2` closes about 80% of
  swing trades in profit at the same mean result: many small wins, a few large losses.
- Nothing after the entry changes that: other ways to manage a trade, the confidence gate, regime filters,
  per-instrument tuning and more instruments were all measured and none helped.
- The DEMO record so far points the same way: 24 bot trades from 3 to 30 Nov 2026, 7 won, -$1,803
  (-0.37R a trade), part of it from defects that have since been fixed.
- For a small account the research gives odds, not a forecast ("Small accounts" in the same document). In
  the one-year simulations `Port $50` never doubled and never went out, with a median result of 0%; the
  high-risk profiles doubled in about one run in four and ended at the floor in about three in five, with
  a median of -81%. The simulation leaves out anything a broker does differently for a real small account:
  leverage and margin, minimum sizes, and the spread and slippage of real fills.

So the reason to run a real account is to learn how the system behaves with real fills, at a cost you have
decided in advance. Put in only money whose loss changes nothing for you, and write down beforehand the
balance and the date at which you stop.

## 2. What the code has and has not been through

- Most of what a real account depends on was written on 1 and 2 Dec 2026: the time exit for scalp, the swap
  check, the exit shapes, the cancelling of waiting orders (stale, waited too long, loop off), the
  small-account profiles and the account floor, the renewal of the cTrader token, the archive housekeeping.
- All of it has unit tests and end-to-end tests. Those run against stubs: a local stand-in for the broker,
  a replaced token endpoint, an in-memory database. The nine-year replay exercises the rules, not the live
  loop.
- It has **almost no live fills behind it**. Code that has never met the broker's real answers is where
  the surprises of the first weeks will come from, as they did in November (one signal opening the same
  position five times, stop-loss hits mislabelled, a wrong message number that dropped the feed).
- The token renewal in particular has never run against cTrader itself (the request it sends has the shape
  of the renewal that was done by hand on 30 Nov 2026 and worked). Its first real renewal is due when
  the token set on 30 Nov 2026 expires, about 30 Dec 2026, unless the drill in section 4 is done first.

**Therefore a DEMO run of one to two weeks comes first**: on the server, with the build, the profile, the
modes and the instruments that the real account will use.

## 3. The server

- [ ] **One installation per account, and its own token pair.** Two services on one account double-trade.
      Two services that share one cTrader token pair break each other at the first renewal (the renewal
      replaces both tokens). The server gets a token pair that no other installation uses; see
      [deploy.md](deploy.md#the-ctrader-token-renews-itself).
- [ ] Deploy as in [deploy.md](deploy.md), `CTRADER_ACCOUNT_MODE=DEMO`. Set `APP_ID`, `APP_SECRET`,
      `ACCESS_TOKEN`, **`REFRESH_TOKEN`**, `DEMO_ACCOUNT_ID`, and `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`.
      Telegram is the only channel on which the bot reports a refused order or a failed token renewal.
- [ ] **The data volume** (`/app/data`) holds what must survive a restart: `runtime-settings.json` (risk
      settings, the loop's selection of modes and instruments), `day-state.json` (today's trade memory, so a
      restart does not enter the same break twice), `ctrader-token.json` (the renewed token pair: after the
      first renewal the only working one), `loop-state.json` (with `GOLD_RESUME_LOOP`), `round-tally.json`
      (why the bot did not trade, 14 days) and `order.log`. Check that it is a named volume and that it is in
      the backups; the backup then contains live credentials.
- [ ] The start-up log shows `zTrader … ready on :6500 (DEMO, production)`, then
      `cTrader access token from …` and `Account … authorized successfully`. There is no
      `No REFRESH_TOKEN` warning.
- [ ] **Risk before anything else.** A new data volume starts with the defaults in the code, which were sized
      for a large demo account: $1,500 risk a trade, 20 positions per instrument, a $4,000 daily stop, no
      account floor. Apply your risk profile on the dashboard and read the result on the Bot page before the
      loop is ever started. Applying a profile never starts the loop. A profile is the whole set-up: its
      limits and account floor, the modes and instruments it trades, the AI check and the order rules
      (what each built-in sets is in `src/risk-profiles/built-in-profiles.ts`). Every built-in carries the
      AI check, which needs `GEMINI_API_KEY` on the server: without the key the profile applies with the
      AI off and says so. The step can be scripted with the API key; the answer lists what was applied
      and any note, and `GET /gold/settings` shows the result:

      ```bash
      curl -fsS -X POST -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
           -d '{"id": "builtin:port100"}' https://trader.example.com/gold/risk-profiles/apply
      ```
- [ ] Something outside the server watches `GET /health/ready`. That probe covers the HTTP server and
      MongoDB only. It does not say whether the bot is signed in to cTrader: for that read
      `ctraderAuthorized` in `GET /gold/status` (API key), or the `Live feed` / `Offline` indicator in the
      dashboard's top bar. A stopped service cannot send a Telegram message about itself.

## 4. The DEMO run (one to two weeks, same profile)

Start the loop from the Bot page and leave it. Before real money, each of these should have been seen at
least once on the server, in the log, the ledger and the cTrader app:

- [ ] An order placed, filled and closed by its stop or target, with the right label in the trade log and a
      dollar risk that matches the profile.
- [ ] A waiting order cancelled by the bot (the rule stopped proposing it, it waited its time, or the loop
      was off for five minutes).
- [ ] A redeploy while a position is open: the service signs in again, the position is still managed, the
      settings and the selection are the ones saved, and **the loop is off** until you start it.
      That is the default: every restart, crash or server reboot leaves the loop off until someone
      presses Start. With `GOLD_RESUME_LOOP=true` in the environment a loop that was running when the
      service stopped runs again when it comes back, and one you stopped stays stopped (the state is
      `loop-state.json` in the data volume, written at every Start and Stop whether the setting is on
      or not). It says so in the log (`Loop resumed after a restart`), in the activity feed and on
      Telegram; when the loop stays off, the start-up line in the System log says why, and the Bot
      page shows "After a deploy or restart" under Execution control. Decide which of the two you want for the real account, and see
      it happen once on DEMO.
- [ ] The account floor: set it above the balance for a moment and see `below the account floor` instead of
      a new trade; set it back.
- [ ] A Telegram message for a trade, and one for a refusal or an error.
- [ ] `archive housekeeping: …` once a day in the log, and the archive volume no longer growing after the
      first month.
- [ ] **A token renewal drill** (optional, but it is the only way to see a renewal before one is needed; there
      is no button for it). It works once, on a first deploy, while the `REFRESH_TOKEN` in the environment is
      still the live one and no other installation shares the pair: change one character of `ACCESS_TOKEN`,
      keep the right `REFRESH_TOKEN`, deploy. The sign-in is rejected, the service renews, and the log shows
      `cTrader access token renewed (cTrader rejected the old one), valid until …; saved to
      data/ctrader-token.json`, then `Account … authorized successfully`. Leave the variables as they are
      afterwards: the pair that works is the one in the data volume. If the log shows `could not be renewed`
      instead, read the reason. An exchange that was refused, or never reached the broker, leaves the pair as
      it was: put the right `ACCESS_TOKEN` back. A timeout may have spent the refresh token all the same: if
      the right `ACCESS_TOKEN` is then rejected too, create a new pair. Either way, do not go live until the
      reason is understood. If the log shows another `cTrader error` and no renewal, the drill proved nothing:
      put the right token back.
- [ ] The DEMO result itself. If two weeks on DEMO lose more than the research says costs should explain,
      find out why before the same thing happens with money.

## 5. The switch

LIVE needs both variables. `CTRADER_ACCOUNT_MODE=LIVE` without `CTRADER_ALLOW_LIVE=true` refuses to boot;
`CTRADER_ALLOW_LIVE=true` on its own changes nothing.

The other way, without touching the environment: save the real account under Settings, cTrader account,
and select it there (admin, the word `LIVE`, then a restart). The app refuses the change while the loop runs
or the account in use has a waiting order or a bot position, and the loop stays off afterwards until it is
started; see [deploy.md](deploy.md#ctrader-accounts-saved-in-the-app). The checks below apply either way.

- [ ] Stop the loop. Close or note what is open on the DEMO account: after the switch the service looks at
      another account. With `GOLD_RESUME_LOOP=true` this is not optional: a loop left running on DEMO
      starts by itself on the real account at the first boot.
- [ ] `LIVE_ACCOUNT_ID` is the real account, and the token pair is granted for it. A sign-in that the account
      rejects shows as `cTrader error …` once a minute in the log; a token that was renewed and is still
      rejected is reported as `cTrader rejects the token it issued at …`.
- [ ] If you create a new token pair for the real account, set both `ACCESS_TOKEN` and `REFRESH_TOKEN`: a
      changed `ACCESS_TOKEN` is tried before the pair saved in the data volume.
- [ ] Set `CTRADER_ACCOUNT_MODE=LIVE` and `CTRADER_ALLOW_LIVE=true`, redeploy. The log line and the
      dashboard badge both say `LIVE`.
- [ ] The data volume came along, so the DEMO risk settings and the selection are still in force. Read them
      again on the Bot page against the real balance: a profile in dollars does not scale by itself, and one
      in percent was resolved against the balance of the account it was applied on. Apply it again.
- [ ] Set the account floor (`GOLD_MIN_BALANCE_USD`, "Account floor" on the risk form; the `Port $50` and
      `Port $100` profiles set 10 and 20).
- [ ] Check with the broker what the real account differs in: leverage and margin, commission, minimum lot,
      swap. The research figures are for the DEMO account's conditions.
- [ ] Press Start yourself. Nothing in this project starts the loop for you by default.

## 6. What is automatic, and what is not

Automatic while the service runs:

- signing in again after a dropped connection, with backoff, and renewing the cTrader token
- pausing outside market hours and resuming
- the limits of the profile: risk a trade, positions per instrument and in total, the daily loss stop, the
  cooldown after a loss, the account floor
- managing open positions (breakeven and trailing, the scalp time exit), also while the loop is off
- cancelling waiting entry orders that have lost their reason, those of a mode or instrument taken out of
  the selection, and all of them five minutes after the loop is switched off (`GOLD_CANCEL_ON_STOP`)
- saving settings and today's trade memory to the data volume; gzipping and deleting old archive rounds
- restarting the container after a crash (`restart: unless-stopped`)

Not automatic:

- **Starting the loop after a restart.** By default the loop is off after every restart; with
  `GOLD_RESUME_LOOP=true` it comes back if it was running (section 4).
- Anything while the service is down. Positions keep the stop and the target they have at the broker;
  nothing moves a stop, closes a scalp at 16:50 New York or cancels a waiting order until the service is
  back. Waiting orders still expire at the broker at the time the rule gave them.
- Mending a broken token chain: a new `ACCESS_TOKEN` and `REFRESH_TOKEN` have to be set by hand.
- Telling you that the service is down or signed out for long. Only the external monitor of section 3 can.
- Deciding to stop. The daily stop and the floor block new trades; no rule closes the account's positions
  because the account has lost too much.
- Security updates of Node and the base images, database backups, and moving off a failing server.

## 7. How to stop

In order of force. Know all of them before the first real trade.

1. **Stop the loop**: Stop on the Bot page, or `POST /gold/automate` with `{"enabled": false}` and the API
   key. No new round runs. Five minutes later the bot's waiting entry orders are cancelled. Open positions
   stay open, keep their stop and target, and are still managed.
2. **Close everything**: `POST /orders/close-all` (API key, no body) cancels every pending order and closes
   every position on the account at market, including positions the bot did not open. It does not stop the
   loop, so stop the loop first or the next round may open a new trade.
   `POST /orders/close-positions` with `{"positionIds": [...]}` closes only those.

   ```bash
   curl -fsS -X POST -H "x-api-key: $API_KEY" -H 'content-type: application/json' \
        -d '{"enabled": false}' https://trader.example.com/gold/automate
   curl -fsS -X POST -H "x-api-key: $API_KEY" https://trader.example.com/orders/close-all
   ```

3. **The account floor** (`GOLD_MIN_BALANCE_USD`): while the balance is below it the loop opens nothing new,
   until you change it. It is a brake and not an exit: it closes nothing, and positions that are already
   open can take the balance further down. Set it where you want the experiment to end.
4. **The daily loss stop** of the profile ends new trades for the day in the same way.
5. **Without the service**: the cTrader app always works. Close positions and cancel orders there by hand.
   To cut the bot off for good, set `CTRADER_ACCOUNT_MODE=DEMO` and redeploy, or revoke the application's
   access in the cTrader ID settings, which ends its tokens.

## 8. The first days

- Every trade: the dollar risk in the ledger against the profile, the fill price against the order (slippage
  that the DEMO never showed), commission and swap against what the research assumed.
- The trade log against the broker's own statement, once a day: same positions, same results, same labels.
- The number of open positions and waiting orders against the caps of the profile.
- The log for `error` lines, `cTrader error …`, `reconnecting to cTrader` in a loop, and
  `could not be renewed`. `ctraderAuthorized` should be true whenever you look.
- After any restart: the loop is off until you start it (or running again, with `GOLD_RESUME_LOOP=true`);
  the settings and the selection are the saved ones.
- A day without a trade: read the "Why no trade" tab of the Trades page (or `GET /gold/why`) before
  concluding anything. The small-account profiles have no fill on one weekday in five to one in
  two (the figure is in each profile's description); the tab says what stopped each round.
- Disk: the `archive` and `data` volumes, and one `archive housekeeping` line a day.
- Your own stop rule from section 1. The research says the likely path is a slow decline; a faster one is a
  defect to find, not a streak to wait out.
