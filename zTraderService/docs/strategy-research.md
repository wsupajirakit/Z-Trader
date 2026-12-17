# Strategy research: nine years of broker bars (November 2026)

This page answers four questions with the broker's own history and with sources that were opened and
read. It records the method, the results and how to re-run every number.

1. Is there a rule that fills often, wins more than 60% of the time **and** makes money after costs?
2. Should the bot's rules be tuned per instrument?
3. Should more instruments be added?
4. Should the rules switch by market regime (scalp, day, swing)?

## Verdict

- **No rule passed.** 115 rules taken from the literature (109 on 29 Nov, 6 monthly momentum rules on
  30 Nov) were registered before they were run and tested on 31 instruments. None passed both the training years (2018-2022) and the validation
  years (2023-2024), at the costs this account pays or at the lowest average spreads the broker
  publishes. The test years (2025-2026) were opened once, for the closest rule only (FOMC days,
  addendum C of the plan), and it lost there: -0.42R per trade.
- **Rules with a win rate above 60% exist, but none of them has a measured edge.** Twelve variants won
  60-81% of their trades. Four of them were positive in both periods, at +0.002 to +0.05R per trade,
  which is indistinguishable from zero after 115 tests and negative on the instruments held out.
  The high win rate comes from the exit shape (target 0.5R, stop 1-2R), not from the entry.
- **The bot's current rules have no edge either.** Over 2018-2026 the scalp setup lost 0.044R per trade
  (t = -2.2, negative in 6 of 9 years). Intraday made 0.00R, swing +0.05R (t = 1.1), and the position
  setup never filled. The same rules lost on seven pairs they were never tuned on.
- **Nothing the code does after the entry changes that (addendum E, 1 Dec).** Eight other ways to
  manage a trade were replayed on the bot's own 17,931 entries, and none beat the current one in the
  training years. The confidence gate (minimum confidence 7, companion alignment) does not separate
  good trades from bad ones. Before costs the entries make about 0R per trade; the commission and
  the spread take 0.04-0.05R from every scalp and intraday trade.
- **No lever with a mechanical reason raises the result either (addenda F and G, 1 Dec).** Skipping
  the trades with the highest cost, and nearer targets, do not. Nearer targets do raise the win
  rate, to 64-85%, at the same or a lower mean R. One exit for swing looked profitable trade by
  trade and passed its registered check on 2025-2026; the full replay showed +0.005R (t 0.5), and
  it was dropped. The one known number is the swap: a swing trade is held through 7-10 swap nights.
- **More fills are there to be had, not for free (addendum M, 8 Dec).** Without its EMA200(1h)
  filter the intraday rule fills 15 times a week instead of 9.6, and the added trades lose
  (-0.027R and -0.086R a trade; untuned -0.118R, t -3.1): the filter stays.
- **How much to risk a trade (addendum O, 8 Dec).** A $50 account replayed at every budget from
  $1.5 to $10: up to $2 a trade it reached its floor in at most 5% of the one-year windows, from
  $2.5 in 39-59%, from $8 in 73%, and the share that doubled stops rising near 20% at $5-$6. No
  budget raises the average. "Port $50" now risks $2 and the two high-risk $50 profiles $6.
- **Three trades at a time fill 7-8 times a week and reach the floor more often (addendum N, 8
  Dec).** Replayed as whole accounts: one at a time 4.2-4.4 fills a week and 54-56% of the
  one-year windows below the floor, three at a time 7.2-8.1 and 71-74%; 16-23% doubled either way.
  A lot rounded up over the budget had been costing a $5 account 3-11% of its FX fills; fixed, and
  the trades it brings back are ordinary ones (+0.049R, t +0.6).
- **A day without a trade is normal for the small-account profiles, and a wider stop does not
  help (addendum L, 8 Dec).** "Port $50 · high risk" fills 3.4 times a week and has no fill on 37%
  of weekdays. An intraday stop 1.5 or 2 times as far, at the same reward ratio, changes the mean
  by +0.001R and -0.016R: neither passed.
- **No other time of day is better for intraday (addendum K, 3 Dec).** Longer windows, the whole
  New York day, New York alone and a shorter window were replayed on the nine years. Every wider
  window adds trades at -0.02 to -0.13R each; none passed. The window stays 02:30-07:00 New York.
- **No other session of the day has an edge either, each on its own range (addendum P, 14 Dec).**
  Eight blocks cover the day, each breaking the range of the six hours before it, on each
  instrument and on the four together: 40 cells, none passed the training years. The least bad is
  the New York open (8 fills a week at about 0R, like London itself). Longer hours are offered as
  the owner's choice ("Intraday sessions", addendum Q), each with its measured figures; the default
  stays London open alone.
- **No fixed rule keeps more of the open profit (addendum R, 15 Dec).** Half of the intraday fills
  show +1R; a third of those fall back and close at the lock, and the 12% of all fills whose best
  was +0.6R to +1R go on to lose a full R. Five ways to protect that profit by rule were replayed
  (a stop that follows half of the best open profit, the same from +0.5R, a tight trail near the
  target, closing a trade that has not moved in six hours, closing intraday trades before the New
  York close): none passed, three made 25-37R less in the training years, and the one that closed
  65-68% of the trades in profit made less money in both periods. A waiting swing order whose
  target the market reached first never filled afterwards, and fills in a later session were not
  worse. Gold is the only instrument negative in both periods at the London open (-0.065R and
  -0.068R a trade) without reaching the bar set for removing it.
- **Gold has no edge and pays its costs, like the pairs; one filter takes most of that loss away
  and stops short of a profit (addendum S, 15 Dec).** At both intraday sessions a gold trade made
  -0.045R over 2018-2024 and +0.091R in 2025-2026, and its trades end the way the pairs' trades
  end. What differs is money: the median gold stop went from $4.25 (2018) to $34.79 (2026), and at
  the smallest lot that is the whole amount at risk. Eight changes were replayed on gold; seven
  failed. Trading gold only on the side of its 60-day trend beat the rule by 70.9R in training
  (p 0.003) and 18.4R in validation, then made 3.3R less on 2025-2026, the last condition set for
  it: **a fail, and by the research no default changed.** A follow-up check (four other lookbacks,
  the three traded pairs) pointed the same way, so the filter was built as a setting that was off
  ("Day trend"). The same day the owner asked for it as the default: it is on for gold at 60 days
  since then, as the owner's choice and not as a pass. What it leaves makes about zero.
- **A waiting order far from the price gains nothing as a rule; it is taken off all the same, as
  the owner's choice (addendum T, 16 Dec).** A swing limit order more than one stop distance from
  the market fills about once in a hundred of the hours it still waits (3 setups of 491 in seven
  years; none of 176 beyond 1.5). Dropping such setups changes 3 to 5 fills in seven years and no
  total. With the stale cancel (H), the time cap (J) and the target-first cancel (R2) that is four
  ways to handle a waiting order, none of which raises the result. The owner then asked for such
  an order to be taken off by the trade review "with a real reason" instead of waiting for the
  12-hour cap: built as the moment "out of reach". Without the AI (the review's default since the
  evening of 16 Dec) the record answers it; with the AI it is put to the AI together with the
  record. It is housekeeping with a measured reason, not a gain.
- **No fixed answer at a review moment keeps more of the open profit, and none is shown to do
  harm (addendum U, 17 Dec).** The owner asked for a running position to be watched in case its
  reason changes, without a careless review cutting a trade that would have run. Twenty full
  replays, 2018-2024: one answer (close, tighten, lock) given every time at one moment of an open
  position, on intraday and on swing. None passes. A wrong call costs two to eight times what a
  right one gains, so an answer other than "leave it" pays only when it is right in about 2 of 3
  cases after half of the open profit has gone, 9 of 10 near the first stop, a little over half at
  the first +1R. The rule proposing the other side comes in 1 of 100 trades, with the trade already
  at -0.5R. Whether the AI is right that often is not known: no stored review can be read here.
  The question put to the AI now quotes the record of its own moment, and the owner has a switch
  for every part of the review; neither was measured.
- **Per-instrument tuning is not supported.** No instrument has t >= 2 in both the training and the
  validation years for any current setup. Fitting parameters per instrument on rules without an edge
  only fits noise.
- **More instruments do not help.** None of the rules passed on indices, metals, energy or crypto,
  and their CFD costs are higher than those of the major FX pairs.
- **No other symbol has a measured chance of winning under the bot's rules (addenda V and W, 17
  Dec).** The owner asked which other symbols could win. The bot's rules as they trade (intraday
  at the London, New York and Asia opens, and swing) on each of the 27 other instruments of the
  history by itself, 108 full replays, 2018-2024: no cell passes; two in three lose in both
  periods. Silver, ether, the FTSE and the crosses AUDNZD, EURCHF and EURGBP lose clearly (down to
  -0.36R a trade). The nearest miss, the Nasdaq-100 under the swing rule (+0.20R and +0.24R a
  trade), got one registered run on 2025-2026 and made +0.04R after financing: closed. Nothing was
  added to the bot.
- **No regime filter was supported.** Prior-day range percentile, 5/60-day range ratio, efficiency
  ratio, NR7, a high-volatility gate and a relative-volume gate were tried. Every split that looked
  better on the traded pairs had the opposite sign, or no effect, on the other pairs.
- **Costs decide.** 35 of the 96 variants of the first plan were positive before the spread. The
  5-minute opening-range breakout on US index CFDs made +0.085R per trade without the spread and
  -0.032R with it (7,110 trades).

## What changed on the bot

- **29 Nov 2026: the scalp mode was switched off** on the DEMO loop, which now runs swing, intraday
  and position on XAUUSD, EURUSD, GBPUSD and USDJPY. Scalp is the only current setup measured as
  losing: -0.044R per trade over 2,974 trades (t = -2.2), about -14R a year. The cost is fewer fills:
  it gave 6.5 of the 16.4 trades a week in the replay.
- The selection is a runtime setting. After a restart the loop is off; switch it back on with the
  same three modes (`POST /gold/automate`, or the Bot page).
- No new rule was added: none passed, and the FOMC rule failed its test-period run.
- **17 Dec 2026: the owner's switches on the trade review, and on waiting orders at the close of
  a window** (addendum U). Each is set by itself in the web app after sign-in; none is read from
  the server's environment and none is part of a risk profile. Every default is what the bot did
  before, and none was measured.
  - AI panel, "Review moments": each of the eight moments of an open position (reviewed with the
    AI only) and each of the four moments of a waiting order has its own switch. A moment that is
    off is never reviewed.
  - AI panel, "Review limits" (shown with the AI): whether a review may tighten the stop, close
    the position, both or neither (neither: positions are not reviewed and cost no AI call); the
    AI confidence from which an answer is applied (below it the answer is recorded and reported,
    nothing is changed; the measured record of an order out of reach is not held back); and the
    room a tightened stop keeps from the price (0.25R to 3R; a nearer stop is refused and the
    trade keeps the stop it has). An answer that is switched off is not offered to the AI.
  - Execution control, "When a window closes": per mode that has windows (scalp, intraday), keep
    the waiting orders (as always: a window stops new orders only, and an intraday stop order
    lives two more hours at the broker) or cancel them within a minute of the close. A cancelled
    order is listed in the trade log with that reason; positions are never touched. The replay
    keeps waiting orders, so what cancelling does to the result is not known (`TODO.md`).
  - The review's question to the AI now quotes the record of its own moment (how many trades come
    to it, what each fixed answer did in 2018-2024, how often an answer has to be right), and its
    instructions say that none of the twenty fixed answers beat leaving the trade alone. A change
    of the question only: what it does to the answers is not measured.
  - The lock at +1R and the trail from +1.5R are not reviews and are touched by none of this.
- **15 Dec 2026 (afternoon): "Day trend", a setting that is off** (addendum S). With it on for an
  instrument (`GOLD_DAY_TREND=XAUUSD=60`; Bot page, "Day trend"; `day_trend` of the settings), an
  intraday proposal is traded only on the side the daily close has moved over that many finished
  daily bars (5-250). The other side is a round without a proposal, and so is a round in which the
  daily bars cannot be read. It is not part of a risk profile and no profile switches it on. The
  replay's `--day-trend` runs the same function (`src/gold/domain/day-trend.ts`) and reproduces the
  research run line for line. **No default changed:** gold trades as before until the owner
  switches it on. For it: training, validation, four other lookbacks, the three traded pairs.
  Against it: 3.3R less than the rule on 2025-2026 (a higher mean on a third fewer trades), the
  last condition registered for it. Either way what is left of gold makes about zero.
- **15 Dec 2026 (13:58): "Day trend" is on for gold by default, the owner's choice.** The owner
  asked for a default and for the best value. The built-in value is now `XAUUSD=60`
  (`RULE_DEFAULTS.day_trend`): with no `GOLD_DAY_TREND`, a blank one or one that cannot be read,
  intraday gold is traded only on the side of its 60-day trend, and about four gold trades in ten
  are not taken. `off` (in the environment or saved on the Bot page) switches it off, and what the
  Bot page saves comes before the environment. **This is not a result of the research:** the
  verdict above stands (it failed its last condition by 3.3R), and what is left of gold makes about
  zero. **Why 60 days:** it is the lookback fixed before the runs, the highest of the six in
  training (+70.9R; 90 days +63.0R, 120 days +55.2R) and still higher in validation (+18.4R; 90
  days +21.3R, 120 days +33.4R). Training and validation together: 60 days +89.3R, 120 days
  +88.6R, 90 days +84.3R, which no test can tell apart; picking 120 for its validation figure
  would be choosing with the answer in view. 60 is also the only lookback with a run on 2025-2026.
  **The pairs stay off:** together the three were not lower in either period, but USDJPY was
  (-14.4R in validation) and none of them had the decision registered. No new replay was run for
  this. The replay applies the rule only with `--day-trend XAUUSD=60`: pass it to replay intraday
  gold as the bot now trades it.
- **16 Dec 2026 (evening): the trade review is enabled or disabled, and runs with or without the
  AI; without is the default, at the owner's request.** Two settings where there was one.
  `GOLD_TRADE_REVIEW` enables it (`off` = disabled; `act`, the default, or `advise` = enabled).
  `GOLD_TRADE_REVIEW_AI` ("AI review mode" on the AI panel, shown once the review is enabled) says
  whether it uses the AI, and is `false` unless switched on:
  - **Without the AI** no AI call is made. One moment is reviewed, the one with a measured record
    of its own: a waiting swing order out of reach is cancelled on that record (below). The moments
    of addendum R (a position at +1R, near its stop or target, open profit given back, a new
    session for a waiting order ...) are **not reviewed**: no fixed rule for them beat the bot's
    own management, so without the AI there is nothing to answer them with. Before this change
    they were put to the AI by default; they are again once "With AI" is chosen.
  - **With the AI** every moment is put to it with the bars (closed bars with EMA 20/50/200, RSI,
    ATR, relative volume), the out-of-reach one together with its record: cancel unless the chart
    shows the price turning back towards the entry. When the AI cannot be asked (no key, the day's
    reviews or the month's AI calls used up) or gives nothing usable, an order out of reach is
    answered by its record; every other moment is left as it is.
  The log says what the review is set to at start and at every change, and every review line ends
  with the mode and whether the AI answered. Neither setting was measured as a gain: the AI's
  answers cannot be replayed (addendum R), and the record's cancel changes no total (addendum T).
  **Also that evening, not a change of what is traded:** a waiting order the bot cancelled before
  it filled is listed in the trade log with why (it never became a position, so the ledger had no
  row for it), and every panel of every page and every group of the AI panel folds away.
- **16 Dec 2026: a waiting order out of reach is taken off by the trade review, at the owner's
  request** (addendum T, part 3). A swing limit order whose entry the price has left a full stop
  distance or more behind, an hour or more after its setup was found, is cancelled and the setup is
  not sent again while the rule keeps proposing it. The measured record answers, not the AI (as
  first built; since the evening that is the review without the AI, see above): of
  560 such setups on the bars of 2018-2024 four filled later, and those four lost 2.97R together.
  So it costs no AI call, does not wait for a free question and is not held up by the day's cap of
  reviews; it follows `GOLD_TRADE_REVIEW` (off: nothing, advise: recorded only, act: cancelled).
  Swing only: no other mode was measured. The review is stored on the order with "the record" as
  the one that answered, and shown that way in "Why this trade". **Not a gain:** by the full
  replays cancelling such orders changes no total; it ends a wait that almost never ends in a
  fill, seven to nine hours before the wait cap would.
- **15 Dec 2026 (afternoon): what a trade review said is shown and logged.** "Why this trade" lists
  every review of the trade (the trigger that fired, why it was asked, the levels then, the AI's
  answer and reason, what was done); the trade journal and the activity log carry the trigger and
  the reason. The analytics of the Trades page cover every instrument, with the time a trade was
  really held and REVIEW / TIME as ways a trade ended. Neither is a change of what is traded.
- **15 Dec 2026: trade review, at the owner's request** (addendum R). At a short list of moments an
  open position or a waiting limit order is put to the AI once: it shows +1R, it has given back
  half of its best open profit, it is 80% of the way to its target, it is 0.3R from its first stop,
  it has not shown +1R in six hours, it is still open at 16:30 New York or on Friday afternoon, the
  rule proposes the other side; a waiting order is about to fill, has waited into the next session,
  or the market has been to its target. The answer may only take risk off: a stop moved closer, a
  position closed, an order cancelled. The lock at +1R and the trail are unchanged and run first.
  `GOLD_TRADE_REVIEW` = `off` | `advise` | `act` (default `act`), at most eight reviews a UTC day
  (`GOLD_TRADE_REVIEW_MAX_PER_DAY`) and five a trade; "Trade review" under AI settings. A close it
  asks for is labelled REVIEW in the trade log. **Unmeasured:** the answers of a language model
  cannot be replayed on years it has read. Every review is stored on its order with the levels the
  trade had, and the first measurement is registered: after 100 reviews that changed a trade, what
  happened against the untouched path. No rule value changed and gold was not removed.
- **14 Dec 2026: intraday sessions are a choice.** Intraday trades London open alone unless other
  sessions are ticked on the Bot page (`GOLD_INTRADAY_SESSIONS`). Seven more sessions can be added,
  any number at once; each trades the first break of its own range. None of them passed (addendum
  P); they are there because the owner asked for the choice, and each carries its figures.
- **30 Nov 2026: stop-loss hits were labelled MANUAL** in the trade log. Decoded broker events carry
  the order type as a number, and the check used 6 (STOP_LIMIT) for STOP_LOSS_TAKE_PROFIT, which is
  4 (`closeReason`, `src/trades/trades.service.ts`). Fixed, and 11 old rows relabelled SL. The 12
  rows still marked MANUAL were closed by hand.
- **The AI no longer opens trades on its own.** In "lead" mode it may originate a trade the rules did
  not find (EURUSD, 27 Nov, -$217). No replay covers such trades, and an LLM cannot be replayed on
  history it may have seen. The mode has been "assist" (the AI can only confirm or veto a rule's
  trade) since 27 Nov 15:56 UTC.
- **No rule value was changed on 30 Nov.** No setup and instrument of the current rules lost in both
  the training and the validation years with t <= -2 (the weakest, intraday #2 on EURUSD: -0.07R,
  t -1.7, then +0.10R), so nothing could be removed on evidence, and tuning would fit noise.
- **30 Nov 2026: the risk profile went from Aggressive to Balanced.** Risk per trade $217 instead of
  $470, at most 4 positions per instrument and 6 in total, minimum confidence 7 instead of 6, loss
  cooldown 3 bars. Size changes how much a trade wins or loses, not how often. The minimum
  confidence does change which trades are taken: a scalp #2 (confidence 6) now needs the companion
  step to add 1. Addendum E measures that gate.
- **1 Dec 2026: the loop runs scalp again.** The owner started it with scalp, intraday, swing and
  position selected. Addendum E found no rule value worth changing.
- **1 Dec 2026: the broker's swap rates are read at start-up** and a swing or position trade whose
  side pays too much swap is skipped (`domain/swap.ts`, `GOLD_SWAP_MAX_COST_R`, addendum F).
- **2 Dec 2026: profiles for accounts of $50 and $100** (addendum I): four built-in profiles with
  their strategy and an account floor, each with the odds the replay gave it. The loop's selection
  of modes and instruments now survives a restart; whether the loop runs never does.
- **2 Dec 2026: a waiting order no longer outlives its reason** (addenda H and J). A swing or
  position order is cancelled when the rule stops proposing it, a swing setup that has waited 12
  hours is dropped, and every waiting entry order is cancelled once the loop has been off for five
  minutes.
- **10 Dec 2026: three profiles to watch the rules trade on their own** ("Strategy test · $50",
  "· $100", "· $150"), at the owner's request: three at a time of each account with every account
  limit off (no cap on open or waiting trades per instrument or in total, no daily stop, no floor,
  no pause after a loss); $12, $20 and $30 a trade, intraday, four instruments, AI check on. The
  cap per instrument takes 0 = no cap for it. What can still skip a round is the rule's own (hours,
  news, the first break of the day only, a duplicate of a working setup, a stop too wide for the
  amount at 0.01 lot). No replay of their own; the standard replay is the same trading over nine
  years and found no edge. A live result needs its count read first: about 550 trades to tell
  +0.1R a trade from none.
- **8 Dec 2026: both three-at-a-time profiles risk twice as much, at the owner's request and
  without a replay**: "Port $50 · high risk · 3 at a time" $12 a trade (24% of the account, daily
  stop $36), "Port $100 · high risk · 3 at a time" $20 (20%, daily stop $60). The rule's stop and
  target stay where they are in pips; the lot doubles, so each is worth twice the dollars. Not
  measured at these amounts. The nearest replays (addenda N and O): $50 at $6 a trade 23% of the
  one-year windows doubled and 72% fell below the floor, at $10 16% and 81%; $100 at $10 21% and
  71%. Addendum O flagged three at a time above $6 as not worth its risk; the owner chose it
  knowing that.
- **8 Dec 2026: a fourth step, also at the owner's request and without a replay**: "Port $50 ·
  high risk · 3 at a time · $30 a trade" and "Port $100 · high risk · 3 at a time · $50 a trade",
  two and a half times the amount of three at a time (60% and 50% of the account a trade; daily
  stops $90 and $150, above the balance, so the floor is the limit that acts). One stop takes half
  the account and the three slots together can lose more than it holds: on a real account of that
  size the broker's margin limit decides first. Nothing above $10 a trade has been replayed for
  either account.
- **8 Dec 2026: the $50 profiles risk more a trade** (addendum O): "Port $50" $2 (was $1.5), "Port
  $50 · high risk" and "· 3 at a time" $6 (was $5), each by a rule fixed before its replay.
- **8 Dec 2026: a lot rounded up over the budget steps down** (addendum N). A trade was refused
  as over the budget when only the rounding of its lot put it there; it is now taken one lot step
  smaller. Every Port profile's description carries the figures of its account replay.
- **8 Dec 2026: two profiles for more fills** (addenda M and N): "Port $50 · high risk · 3 at a
  time" and "Port $100 · high risk · 3 at a time", three slots (two at first, three at the owner's
  request the same day), intraday only, each with its own odds in its description. The EMA200(1h)
  filter of the intraday rule was measured and stays.
- **8 Dec 2026: three defects the server's log showed** were fixed: no AI call for a trade the
  budget refuses, the Telegram warning once, no re-subscribing of prices in the rollover hour.
- **8 Dec 2026: the bot says why it did not trade** (addendum L). A tally of how every round
  ended, per day, mode and instrument (`GET /gold/why`, the "Why no trade" tab), a one-line summary
  when the intraday window closes, and one Telegram notice a day per reason instead of one per
  round under the heading of a sent order. Each Port profile's description says how often it
  trades, with the figures of the bot's own slot rule. No rule value changed.
- **3 Dec 2026: the intraday window was measured on the nine years and stays as it is**
  (addendum K): no other time of day passed, so nothing was changed.
- **2 Dec 2026: a profile is the whole set-up.** Choosing a profile sets its limits, what it
  trades, the AI check and every order rule (exit shape and wait cap per mode, swap check, time
  exit, order clean-up) in one step; nothing is left to `.env`. The Port profiles now keep the
  exits their replay ran, the rule's own. Until then they inherited what the machine happened to
  have: on the DEMO the near swing target, which is not in the replay behind their figures (and a
  stop twice as wide costs $16-22 at 0.01 lot, more than the budget of any of them). The profiles
  for larger accounts carry the near swing target. Every profile carries the AI check ("TA → AI
  confirm"), at the owner's request. It has never been measured: the replay has no AI in it. It
  can only drop or tighten a trade the rules propose, so a Port profile takes at most the trades
  behind its figures; how the figures move with it is not known. Everything is defined in one
  file written to be edited, `src/risk-profiles/built-in-profiles.ts`. None of this is an edge.
  A waiting order of a mode or instrument that a change of selection leaves behind is cancelled.
- **1 Dec 2026: swing orders on the DEMO go out with a near target and a wide stop**
  (`GOLD_EXIT_SWING=0.5:2`), at the owner's request: about 80% of swing trades close in profit, at
  the same mean result. Intraday keeps the rule's own exit, because a near target costs it 0.03R a
  trade (addenda F and G). Since 2 Dec the profile sets it: `0.5:2` in Conservative, Balanced and
  Aggressive, the rule's own exit in the others.
- **1 Dec 2026: code defects fixed, and a time exit for scalp.** None of it is an edge; the code now
  does what the rules say. The list is under "Code defects fixed on 1 Dec 2026". The one change of
  behaviour that was measured: a scalp position is closed at 16:50 New York on the day it was
  opened (`GOLD_SCALP_FLAT_ET`, `off` to disable), which cost nothing in the replay and ends the
  overnight and weekend holds. The ledger labels such a close TIME.
- The default selection after a restart is swing, intraday and position on the four instruments
  (`GOLD_MODES` and `GOLD_INSTRUMENTS` in `.env`). Scalp is one tick away on the Bot page; it is
  off by default because it is the only setup measured as losing. The loop itself never starts on
  its own.

## The DEMO record, 3-30 Nov 2026

The trade log lists every position on the account: 59 closed, 19 won, -$2,254.

| Source | Trades | Won | Net |
|---|---|---|---|
| Not the bot (August-September, opened by hand or another app) | 30 | 9 | -$462 |
| The Actor's Sonic engine on DEMO | 5 | 3 | +$10 |
| The bot | 24 | 7 | -$1,803 (-0.37R per trade) |

- **Scalp: 16 trades, -$1,317.** Most of it on 3-6 Nov, under the old resting-limit entries, when one
  signal could open the same position up to five times. Fixed on 10 Nov; scalp is off since 29 Nov.
- **Intraday: 8 trades, 1 won, -$486.** Since the 27 Nov rules, all modes: 6 trades, 1 won, -$1,069.
  Four losers hit their stop (-1R), and one of them was the AI-originated EURUSD trade above.
- **Size:** the account runs the Aggressive profile, $470 risk per trade. Lot caps kept the losses
  at $217-358.
- **What 24 trades can show:** at the replay's 51% win rate, 1 win in 6 trades happens about once in
  ten runs of six. The sample cannot tell a broken rule from bad luck. The 9-year replay says the
  rules have no edge: intraday +0.002R per trade (t 0.1), swing +0.05R (t 1.0).

## Data and method

- **Data:** the broker's 5-minute bid bars, January 2018 to November 2026, for 31 instruments:
  - the 16 FX pairs: 7 majors and 9 crosses;
  - XAUUSD and XAGUSD;
  - XTIUSD and XBRUSD;
  - 9 index CFDs;
  - BTCUSD and ETHUSD.

  They are downloaded with `tools/research/fetch_deep.py` into `data/research-history/` (git-ignored,
  350 MB).
- **Harness:** `tools/research/` (plain Node.js, 150 tests).
  - A strategy only emits signals; the simulator fills them and runs the exits.
  - Ask = bid + spread. When the stop and the target fall in the same bar, the stop counts.
  - The spread is multiplied by 5 in the 16:55-18:05 New York rollover window.
  - Stop slippage is half a spread. Commission is 0.006% for FX and metals. Financing is charged
    per night.
  - Every strategy is tested for look-ahead on real bars, by cutting the bars after a signal and by
    replacing later prices.
- **Pre-registration:** [`tools/research/plan.md`](../tools/research/plan.md).
  - The rules, parameter grids, exits and the pass rule were written down before the first run.
  - A cost-model mismatch found later (exits at 16:55 New York paid the rollover spread) was
    re-registered as addendum A and labelled post hoc.
  - Rules the first plan had left out were registered as addendum B before they were run.
- **Pass rule**, per variant, pooled over its primary instruments:
  1. **Training years:** mean R > 0, a day-block bootstrap one-sided p < 0.05, and positive on at
     least 60% of the instruments.
  2. **Validation years:** mean R > 0, Benjamini-Hochberg false-discovery rate 10% over all 115
     variants, and still positive with the spread doubled.
  3. **Test years:** run once, only for the variants that passed.

  `tools/research/run.js` refuses the test years without `--unlock-test`.
- **Robustness checks:**
  - every rule rerun at the lowest average spreads that IC Markets and Pepperstone publish
    (`--costs broker-avg`);
  - an optimistic bound for same-bar stops and targets: under 1% of trades for every rule except
    the index ORB (6%), where it still loses 0.065R;
  - a run without the spread, used as a diagnostic only.

## Results

### The bot's current rules, 2018-02 to 2026-11 (`tools/replay/ta_replay.js`)

| Setup | Filled trades | Per week | Per trade | t |
|---|---|---|---|---|
| scalp #2 (EURUSD, GBPUSD, USDJPY) | 2,974 | 6.5 | -0.044R | -2.2 |
| intraday #2 (+ XAUUSD) | 4,000 | 8.7 | +0.002R | 0.1 |
| swing | 549 | 1.2 | +0.05R | 1.1 |
| position | 0 of 2,690 orders | 0 | - | - |
| scalp #2 before 27 Nov 2026 (sweep on, 1.4 ATR stop) | 4,144 | 9.0 | -0.22R | -11.5 |
| seven untuned pairs: scalp / intraday / swing | 6,605 / 7,334 / 1,144 | | -0.08 / -0.05 / -0.07R | -5.9 / -3.6 / -2.0 |

### 115 registered rules, training and validation years, primary instruments, account costs

| Rules | Variants | Trades | Best variant on training years | Training | Validation | Win rate |
|---|---|---|---|---|---|---|
| clockx: session and fix flows, gotobi, gold sessions, BTC hour, index overnight | 26 | up to 12,607 | gotobi, 1R stop | +0.078R (t 1.4) | -0.088R | 54% / 48% |
| addb: FOMC days, gotobi after the fix, month-end hedge flow | 6 | up to 270 | FOMC, time exit | +0.182R (t 2.0, p 0.068) | +0.368R | 62% / 72% |
| tokyo10: 5 minutes around the Tokyo fix | 4 | up to 1,801 | short after the fix, gotobi days | +0.013R (t 1.9) | +0.023R | 53% / 56% |
| revasia / revup: fade an abnormal day in the Asian session | 12 | up to 1,406 | k 2.5, target 0.5R | +0.052R (t 1.9) | +0.012R | 78% / 77% |
| wkgap: fade the weekend gap (with addendum A) | 16 | up to 202 | k 0.5, hold to Friday | +0.15R (t 1.0) | -0.06R | 54% / 56% |
| orb5: 5-minute opening range, index CFDs | 6 | up to 7,110 | relative-volume gate, flat at the close | +0.10R (t 0.4) | -0.74R | 23% / 7% |
| imom: last half hour, index CFDs | 4 | up to 6,645 | high-volatility days | -0.045R (t -3.6) | -0.030R | 46% / 45% |
| idxrev: IBS, RSI(2), down day, index CFDs | 8 | up to 2,352 | RSI(2), time exit | +0.014R (t 0.2) | +0.117R | 58% / 60% |
| tom: turn of the month, index CFDs | 1 | 320 | - | +0.034R (t 1.2) | -0.021R | 55% / 51% |
| mefade: month-end London fix | 2 | 576 | time exit | -0.046R (t -2.9) | -0.040R | 41% / 41% |
| asiamr: Asian-session band fade | 12 | up to 71,916 | k 2.5, high-volatility days | -0.067R (t -7.5) | -0.082R | 59% / 57% |
| rnd: round numbers | 4 | up to 15,721 | break, 1R target | -0.049R (t -4.4) | -0.064R | 51% / 50% |
| dtrend: daily channel breakout | 6 | up to 988 | 55 days, 20-day hold | -0.039R (t -0.6) | -0.143R | 38% / 41% |
| post-london with a 16:50 exit (addendum A) | 2 | 12,607 | time exit | -0.020R (t -6.4) | -0.011R | 46% / 49% |
| tsmom: monthly time-series momentum, all 31 instruments (addendum D) | 3 | up to 1,517 | 12 months | -0.013R (t -1.8) | -0.009R | 47% / 49% |
| xsmom: monthly currency momentum, 2 long / 2 short of 7 (addendum D) | 3 | up to 220 | 12 months | -0.007R (t -0.4) | -0.013R | 49% / 50% |

Five variants passed the training years at account costs and six at the broker's average spreads.
None passed validation. The closest:

- **FOMC days** (long AUDUSD and NZDUSD from 16:00 New York the day before a scheduled FOMC statement
  to 16:00 on the day). This matches the published finding below and was also positive on the five
  held-out USD pairs in both periods. It missed the training threshold (p = 0.068) and trades about
  16 times a year.
- **Short USDJPY 09:55 to 10:00 Tokyo on gotobi days.** Validation p = 0.014, which does not survive
  the correction for 109 tests.

### Monthly momentum (addendum D, 30 Nov)

Two families with the strongest published record that had not been tested. Both hold for a month, so
the spread is small next to the move. Train 2018-2022 / validation 2023-2024, account costs:

| Variant | Trades | Win rate | Mean R | t | p (train) |
|---|---|---|---|---|---|
| tsmom, 1 month | 1,517 / 656 | 45% / 46% | -0.023 / -0.026 | -3.6 / -2.8 | 0.95 |
| tsmom, 3 months | 1,470 / 656 | 46% / 46% | -0.020 / -0.024 | -3.0 / -2.6 | 0.91 |
| tsmom, 12 months | 1,248 / 656 | 47% / 49% | -0.013 / -0.009 | -1.8 / -0.9 | 0.82 |
| xsmom, 1 month | 220 / 96 | 45% / 47% | -0.027 / -0.050 | -1.7 / -2.0 | 0.98 |
| xsmom, 3 months | 212 / 96 | 45% / 48% | -0.032 / -0.032 | -2.0 / -1.3 | 0.99 |
| xsmom, 12 months | 180 / 96 | 49% / 50% | -0.007 / -0.013 | -0.4 / -0.5 | 0.69 |

- None passed the training years, so the test years were not run.
- **The financing model is not the reason.** It charges a flat 2% a year per night held (there is no
  swap history in the data), and real swaps include the interest-rate differential. Before
  financing, the best variant (12-month tsmom) is not significant either: t 0.6 in training and 1.3
  in validation. The 1- and 3-month variants lose before financing.
- **A first run skipped every other month.** The runner holds one position per instrument, and the
  exit landed on the next entry's bar (EURUSD: 29 trades in 59 months). The exit is now at 16:20 New
  York, 10 minutes before the next decision. That run failed too: best train -0.006R, p 0.62.
- R here is 3 x sqrt(21) x daily ATR (the catastrophe stop), so per-trade values are small.

### The one test-period run: FOMC days (addendum C)

The plan runs the test years only for rules that pass, and none did. At the owner's request, the
closest rule got the single test-period run. The rule, the run and the conditions were written into
the plan (addendum C) before the run. To become a DEMO forward-test candidate it needed all three:
the test mean R above 0 at account costs, above 0 with the spread doubled, and a one-sided p below
0.05 over 2018-2026.

| Period | Trades (AUDUSD + NZDUSD) | Win rate [Wilson 95%] | Mean R | t | Doubled spread | Five held-out USD pairs |
|---|---|---|---|---|---|---|
| Training, 2018-2022 | 78 | 62% [50-72%] | +0.182R | 2.0 | +0.176R | +0.118R (195) |
| Validation, 2023-2024 | 32 | 72% [55-84%] | +0.368R | 2.6 | +0.361R | +0.342R (80) |
| Test, 2025-01 to 2026-11 | 30 | 27% [14-44%] | -0.423R | -3.7 | -0.429R | -0.348R (75) |

- **It failed all three conditions.** The one-sided p was 0.995 on the test years and 0.156 over
  2018-2026, so it stays out of the bot.
- **By year** (R summed over the two pairs): -0.9 in 2018, then +2.5, +5.1, +1.4, +6.1, +7.2 and
  +4.5 in 2019-2024, but -4.4 in 2025 and -8.3 in 2026, when only 1 of 7 meetings was up.
- **What this shows and does not show.** The effect held for seven years after the paper came out
  (2017) and then reversed. With 15 meetings the test cannot tell a lasting change from a bad run.
  What it does show: a good training and validation record was not enough evidence to trade the rule.

### After the entry: management and the confidence gate (addendum E, 1 Dec)

The question was which part of the code to adjust. The entries had been measured; what the code does
after the entry, and the confidence gate that the Balanced profile switched on, had not. Both were
registered in the plan before any number was computed, and tested on the bot's own replayed entries
(the saved orders of the nine-year replay), training and validation years only.

**Management.** Each filled order was re-simulated on the same 5-minute bars with the replay's
mechanics; the current rule reproduced the stored result of all 17,931 trades exactly. d is the R
of a variant minus the R of the current rule on the same entry; t is clustered by day.

| Variant | Scalp: mean R, train / validation | d (t) | Intraday: mean R | d (t) | Swing: mean R | d (t) |
|---|---|---|---|---|---|---|
| current: +1R locks entry +0.1R, trail 0.75R from +1.5R | -0.052 / -0.082 | - | -0.024 / +0.067 | - | +0.050 / +0.059 | - |
| fixed: stop or target only | -0.052 / -0.057 | 0.000 (0.0) / +0.025 (1.2) | -0.044 / +0.115 | -0.020 (-1.1) / +0.048 (1.5) | +0.035 / -0.031 | -0.015 (-0.3) / -0.090 (-1.1) |
| break-even only | -0.051 / -0.082 | 0.000 (0.3) / 0.000 (0.0) | -0.032 / +0.053 | -0.008 (-0.9) / -0.015 (-1.1) | +0.034 / +0.054 | -0.016 (-0.7) / -0.004 (-0.1) |
| trailing only | -0.053 / -0.057 | -0.001 (-0.1) / +0.025 (1.2) | -0.026 / +0.108 | -0.003 (-0.3) / +0.041 (2.2) | +0.072 / +0.045 | +0.022 (0.7) / -0.014 (-0.3) |
| no target | -0.042 / -0.060 | +0.010 (0.9) / +0.022 (1.0) | -0.025 / +0.086 | -0.002 (-0.2) / +0.019 (1.3) | +0.105 / +0.043 | +0.055 (1.9) / -0.016 (-0.8) |
| target at 1R, nothing else | -0.056 / -0.060 | -0.004 (-0.3) / +0.022 (1.1) | -0.040 / +0.014 | -0.017 (-1.4) / -0.053 (-2.6) | +0.005 / -0.002 | -0.045 (-1.2) / -0.060 (-1.1) |
| flat at 16:50 New York the same day | -0.046 / -0.074 | +0.006 (1.0) / +0.008 (0.9) | -0.021 / +0.061 | +0.002 (0.3) / -0.006 (-0.4) | - | - |
| flat at 11:00 New York the same day | -0.056 / -0.070 | -0.005 (-0.5) / +0.011 (1.0) | -0.025 / +0.067 | -0.002 (-0.2) / 0.000 (0.0) | - | - |
| flat on Friday 16:50 New York | -0.052 / -0.078 | 0.000 (-0.2) / +0.004 (0.7) | -0.028 / +0.074 | -0.005 (-1.2) / +0.007 (1.4) | -0.034 / +0.023 | -0.084 (-1.6) / -0.036 (-0.4) |

Trades, train / validation: scalp 1,687 / 698, intraday 2,305 / 915, swing 305 / 111.

- **None of the 22 comparisons passed the training years** (d > 0 with t >= 2). The largest was
  swing without a target, t 1.9, and it turned negative in validation.
- **Break-even changes the win rate, not the result.** Scalp trades close in profit 49% of the time
  with it and 40% without it, at the same -0.052R. Intraday: 50% against 33%. A trade stopped at
  entry +0.1R counts as a win and adds almost nothing.
- **A time exit for scalp costs nothing measurable.** Flat at the end of the New York day: d
  between +0.003 and +0.012R in all four cells (both periods, traded and untuned pairs). That is
  not an edge. It is a way to stop a scalp from sitting through the night and the weekend (the
  27 Nov USDJPY scalp stayed open until the Sunday reopen) without paying for it. It was added to
  the bot and to `ta_replay.js` on 1 Dec. A full replay of 2024 with it: 341 scalp trades, 22
  closed for time, +6.2R against +3.7R without it — noise, as expected.
- Closing swing trades on Friday cost 0.08R per trade in the training years (t -1.6).

**The confidence gate.** TA confidence is 6 for a scalp #2 and 6 to 8 for an intraday #2. The live
code then adds 1 when the companions (DXY, US10Y, the peer pair, equity indices) lean with the
trade, subtracts 1 when they lean against it and cancels the trade when they lean strongly against
it. The replay never had companions. The proxy here rebuilds the score at every replayed signal
from broker bars with the live weights and rounding: a synthetic DXY, the peer pairs, US500, JP225
and XTIUSD. US10Y and VIX are not in the data and are left out, so this measures dollar, peer and
equity trend alignment, not the live gate exactly (US10Y is the heaviest companion for USDJPY).

| Trades | Train: n, mean R (t) | Validation: n, mean R (t) |
|---|---|---|
| Intraday, TA confidence 6 | 74, -0.007 (-0.1) | 62, -0.197 (-1.2) |
| Intraday, TA confidence 7 and 8 | 2,231, -0.024 (-0.9) | 853, +0.087 (1.8) |
| Scalp, companions with the trade (what minimum confidence 7 lets through) | 1,060, -0.059 (-1.6) | 429, -0.043 (-0.7) |
| Scalp, neutral or against | 627, -0.040 | 269, -0.143 |
| Intraday, confidence 7 or more after the step, not cancelled | 2,082, -0.009 (-0.3) | 799, +0.078 (1.5) |
| Intraday, companions with the trade against the rest: difference | -0.003 (-0.1) | +0.037 (0.4) |
| Untuned USD pairs, scalp, DXY with the trade | 1,230, -0.098 (-2.6) | 451, -0.145 (-2.4) |

- **All five tests failed in the training years.** Higher TA confidence did not pay more (difference
  -0.017R, t -0.1). Scalp trades with the companions behind them did no better than the rest
  (difference -0.019R, t -0.3), and the scalp rule that trades now lost 0.059R and 0.043R per trade.
- **The gate passes most breaks anyway:** 63% of scalp breaks had the companions with them, because
  a pair that breaks upward is usually in a falling-dollar trend already. It carries little
  information the break does not have.
- The intraday rule under the gate was -0.009R in training and +0.078R in validation (one-sided p
  0.06). That is the same pattern as the ungated rule and does not pass.
- Not registered, run after the rounding fix below: with the score rounded the same way for buys
  and sells, 65% of scalp breaks pass and the result is the same (scalp under the gate -0.049R and
  -0.055R; gate against the rest t 0.1 and 0.8).

**Where the money goes.** Mean R of the replayed trades with the cost added back:

| Setup, traded pairs | Net, train / validation | Cost per trade | Before costs, train / validation | Median stop (FX) |
|---|---|---|---|---|
| scalp #2 | -0.052 / -0.082R | 0.050R | -0.001 / -0.033R | 22 pips |
| intraday #2 | -0.024 / +0.067R | 0.040R | +0.017 / +0.107R | 26 pips |
| swing | +0.050 / +0.059R | 0.011R | +0.061 / +0.069R | 90-99 pips |

- The entries are worth about nothing before costs, and a scalp or an intraday trade pays 0.04-0.05R
  to get in and out: 0.03-0.04R of commission (0.006% of the notional) and 0.014R of spread.
- The cost in dollars follows the notional, not the risk. At the Balanced size (scalp at half size,
  about $109 of risk; intraday up to $217) and the replay's pace this is roughly $70-90 a week, on a
  weekly swing of about $600-700 either way. A green week is therefore a little less likely than a
  coin flip, and one green trade or week says nothing about the rules.
- The replay charges the fixed spread on top of bid and ask triggers that already contain it. That
  extra 0.2-0.3 pip stands in for the slippage measured on the DEMO fills (stop entries 0.1 pip,
  stop-loss exits 0.2 pip), so the net numbers above are about right and the "before costs" column
  is, if anything, slightly low.

### Costs, swap and exit shape (addenda F and G, 1 Dec)

Asked again for whatever raises the chance to win and the profit, this looked only at levers with a
mechanical reason, on the same replayed entries. Registered before the runs.

**Skipping the expensive trades (F1).** The cost of a trade in R is known before the order: the
spread and the commission divided by the stop distance. Each mode was split at its training-years
median.

| Mode | Cheaper half: net, train / validation | Dearer half | Difference (t), train / validation |
|---|---|---|---|
| scalp | -0.020 / -0.045R | -0.083 / -0.121R | +0.063 (1.1) / +0.077 (0.9) |
| intraday | -0.018 / +0.062R | -0.029 / +0.073R | +0.011 (0.2) / -0.010 (-0.1) |
| swing | +0.044 / +0.073R | +0.056 / +0.037R | -0.012 (-0.1) / +0.036 (0.1) |

No difference reaches t 2 and no cheaper half is green. For scalp the dearer half loses more in
all four cells (both periods, traded and untuned pairs), which is what the cost alone predicts; it
makes scalp lose less, not win.

**Swap on swing trades (F2).** The replay charges no financing. The trade ledger shows what the
account really books per night: USDJPY long +0.84 pip per lot, GBPUSD about -0.4 pip on either
side, XAUUSD long -$0.59 per ounce. Replayed swing trades were held through 6.7 to 10.4 swap nights
on average (Wednesday counts three). At those rates a USDJPY long earns about +0.07R per trade and a
GBPUSD trade pays about 0.025R. The rates of the other sides are not in the ledger. They are in the
broker's symbol details, which the bot now reads and logs at start-up (`domain/swap.ts`); the swap
check below uses them.

**Nearer targets (F3).** Predicted before the run: the win rate rises and the mean R stays or
falls, because the entries have no edge.

| Exit on the same entries | Scalp: wins, mean R (train) | Intraday | Swing |
|---|---|---|---|
| current rule | 49%, -0.052 | 50%, -0.024 | 51%, +0.050 |
| target 0.75R, stop 1R | 58%, -0.043 | 57%, -0.037 | 56%, -0.024 |
| target 0.5R, stop 1R | 64%, -0.084 | 66%, -0.058 | 67%, -0.013 |
| target 0.5R, stop 2R | 78%, -0.093 | 78%, -0.087 | 85%, +0.104 |

The win rate rose in every cell. For scalp and intraday the mean R fell or stayed within noise of
the current rule and stayed negative in the training years. Most trades can be made to close
green; the red ones then cost two to four times as much, and the sum does not improve. Swing with
the wider stop was the one exception.

**The exception, and why it was dropped (G).** Swing with the target at 0.5R and the stop twice as
far, on the three traded pairs: +0.104R (t 2.0) in training, +0.084R in validation, every year
positive; the seven untuned pairs -0.030R. It got one registered run on the 2025-2026 fills, which
no addendum had read, and passed: 133 trades, 84% wins, +0.093R; 2018-2026 together t 2.44.

All of that was a trade-by-trade re-simulation that keeps the entry times of the standard rule.
The replay itself says otherwise:

| Swing, EURUSD GBPUSD USDJPY, 2018-2026 | Fills | Wins | Mean R | t |
|---|---|---|---|---|
| near exit, re-simulated on the standard rule's entries | 549 | 84% | +0.049 | 2.4 |
| near exit, replay, one position at a time | 683 | 81% | +0.010 | 0.5 |
| near exit, replay, up to 4 positions as the live loop allows | 2,021 | 81% | +0.005 | 0.5 |
| standard exit, replay, up to 4 positions | 1,733 | 51% | +0.019 | 0.7 |

R is counted on the stop each row really uses. An exit decides which later entries are taken: the
335 entries the first two rows share made the same +0.087R (in the rule's own R) in both, and the
348 entries that exist only with the near exit made -0.044R. The profit came from which entries
were kept, not from the exit. It is not a forward-test candidate.

- An exit variant must be judged by a full replay. The paired re-simulation of addendum E has the
  same weakness; every variant failed there, so no decision rests on it.
- `ta_replay.js --max-open 4` now replays what the live loop does (several positions of one mode,
  the 3-pip duplicate guard). With it the standard swing rule trades 3.8 times a week at +0.019R
  (t 0.7): weaker than the one-at-a-time figure in the first table.

**What a nearer target costs, by the full replay.** The owner asked for the high win rate knowing
it does not raise the result. Before anything was switched on, each shape went through the replay
with stacking, 2018-2026 (`--exit <mode>=<target>:<stop> --max-open 4`):

| Exit | Intraday (4 instruments): wins, mean R, t | Swing (3 pairs): wins, mean R, t |
|---|---|---|
| the rule's own levels | 47%, -0.008, -0.5 | 51%, +0.019, 0.7 |
| target 0.75x, stop 1x | 58%, -0.024, -1.8 | - |
| target 0.5x, stop 1x | 67%, -0.040, -3.7 | 68%, +0.003, 0.2 |
| target 0.5x, stop 1.5x | 74%, -0.040, -4.4 | - |
| target 0.5x, stop 2x | 79%, -0.033, -4.1 | 81%, +0.005, 0.5 |
| target 0.75x, stop 2x | - | 74%, +0.011, 0.7 |
| target 0.33x, stop 2x | - | 87%, +0.005, 0.7 |

- **Intraday pays for it: about 0.03R a trade, nine trades a week.** A range break earns its keep on
  the few trades that run; a near target cuts exactly those. The intraday exit stays as it is.
- **Swing does not measurably pay for it.** Its pullback entries close at a small profit 68-87% of
  the time with a near target, at a mean that cannot be told from the standard exit. On the DEMO
  the swing exit is set to `GOLD_EXIT_SWING=0.5:2`: most swing trades will close green, each for a
  quarter of what a losing one costs. This is a choice of how the results look, not an edge.
- The setting exists for every mode (`GOLD_EXIT_<MODE>`, `domain/exit-shape.ts`). The lot size
  follows the stop that is really sent, so the money at risk per trade does not change.

**The swap check.** A swing or position trade is skipped when the swap of its side over a typical
hold (7 nights for swing, 20 for position) costs more than `GOLD_SWAP_MAX_COST_R` (0.1) of the
rule's stop distance. At the rates in the ledger no GBPUSD trade and no USDJPY long is affected; a
side that pays 1.5 pips a night or more on an 80-pip stop is. It cannot be replayed (there is no
swap history): it removes a known cost, nothing else. An unknown rate, or one of a size no swap
has, judges nothing.

### Orders that outlive their reason (addendum H, 2 Dec)

Two swing SELL LIMIT orders had waited 22 hours about 100 pips from the market, and the owner asked
whether the bot just leaves an order there when the direction has changed. It did: a working order
lived until it filled or its 24 hours (120 for a position order) ran out. A round in which the rule
no longer proposed the trade cancelled nothing, and neither did stopping the loop.

| Swing, replay with stacking, 2018-2026 | Fills | Mean R | t |
|---|---|---|---|
| traded pairs, fills while the rule still proposed the order | 1,282 | +0.025 | 0.6 |
| traded pairs, fills after the rule had stopped proposing it | 451 | +0.004 | 0.1 |
| traded pairs, stale orders cancelled (`--cancel-stale swing`) | 1,536 | +0.003 | 0.1 |
| traded pairs, standard | 1,733 | +0.019 | 0.7 |
| untuned pairs, stale orders cancelled | 3,139 | -0.086 | -4.2 |
| untuned pairs, standard | 3,573 | -0.084 | -4.4 |

- **A quarter of the swing fills came from an order the rule had already dropped**, most of them
  within three hours; only 15 in nine years after twelve hours or more. They were not measurably
  worse (-0.020R, t -0.3): the worry has the right sign and a size that is noise.
- **Cancelling them changes nothing that can be measured**: about 11% fewer fills at the same mean
  (difference t 0.0 in training, -0.6 in validation; total R lower on the traded pairs, higher on
  the untuned ones). The decision had been fixed before the run: an order should exist only while
  its reason does, so the cancel goes in unless the replay shows it costing money. It does not.
- **The bot now cancels a waiting swing or position order** in the round in which the rule looked
  and no longer proposes that trade, or proposes the other side (`GOLD_CANCEL_STALE`). It keeps an
  order the rule still proposes, and it cancels nothing when the rule could not look or while the
  AI may place orders of its own.
- **The two orders that started this were not stale.** The rule proposed both again every hour; the
  AI vetoed each re-issue as a duplicate of the order already working. What nobody was watching was
  the night: the loop was off for sixteen hours and the orders stayed at the broker. With the loop
  off for five minutes the bot now cancels every waiting entry order it placed
  (`GOLD_CANCEL_ON_STOP`); open positions keep their stop, target and management.
- With stacking, the standard swing rule on the traded pairs made +0.056R (t 1.1) in the training
  years, -0.016R in validation and -0.036R in 2025-2026. Swing is not the exception it looked like
  in the one-at-a-time replay.

### How long a setup may wait (addendum J, 2 Dec)

The owner said a waiting order should be closed when it has not filled within some hours, because
the thesis has changed by then. Addendum H removes an order the rule has dropped; an order the rule
keeps proposing at the same level could still wait a day or more (the two orders of 1-2 Dec were
proposed again every hour for 23 hours).

Setup age = the time since the first round of an unbroken run of rounds in which the rule proposed
the same side at the same level (within the 3 pips of the duplicate guard).

| Swing, traded pairs, replay with stacking, training years | Share of the fills | Mean R |
|---|---|---|
| setup under 1 hour old | 71% | +0.029 |
| 1-3 hours | 9% | +0.053 |
| 3-6 hours | 4% | +0.307 |
| 6-12 hours | 6% | +0.153 |
| 12-24 hours | 4% | +0.130 |
| over 24 hours | 5% | +0.045 |

- **Most fills come at once: 71% within the first hour, 91% within 12 hours.** A setup older than
  that fills rarely.
- **The old fills were not worse.** Setups of 6 hours and more against younger ones: +0.061R
  (t 0.5) in training, -0.228R (t -1.3) in validation, +0.145R in 2025-2026; on the untuned pairs
  +0.138R, -0.038R, -0.005R. The claim that a late fill loses is not supported by the replay; the
  only bucket that looks bad is "over 24 hours" in validation and 2025-2026 (-0.58R and -0.26R on
  14 and 20 trades), after +0.05R in training.
- **The cap, chosen by where the fills are, not by which cap made most money:** the smallest of
  1, 3, 6, 12, 24 hours by which at least 90% of the training fills had happened = 12 hours.

| Cap on the setup's wait | Traded: fills | Total R, train / validation | Untuned: fills | Total R, train / validation |
|---|---|---|---|---|
| none | 1,536 | +47.0 / -27.7 | 3,139 | -165.5 / -71.1 |
| 24 hours | 1,504 | +41.3 / -22.0 | 3,075 | -166.1 / -67.1 |
| 12 hours | 1,468 | +37.4 / -24.0 | 3,018 | -168.3 / -62.0 |
| 6 hours | 1,426 | +35.0 / -17.9 | 2,961 | -176.3 / -64.9 |

- No cap changes the result by more than noise (every difference of the mean has |t| under 0.3):
  4% fewer fills at 12 hours, and far fewer orders sent (23,000 against 60,000 in nine years).
- **The bot now drops a swing setup that has waited 12 hours** (`GOLD_MAX_WAIT_MIN_SWING`, default
  720; a setting per mode): its order is cancelled and the setup is not sent again until the rule
  proposes another level or side. The order's expiry at the broker is the earlier of the rule's
  validity and that moment, so it ends on time even when no round runs. Scalp and intraday orders
  already live two hours by the rule; position has no replayed fills. Like the cancel of addendum
  H this is tidiness and less unattended exposure, not a better result.

### When intraday may open a trade (addendum K, 3 Dec)

The owner asked whether it is certain that intraday should trade at no other time than its window,
02:30-07:00 New York (14:30-19:00 in Bangkok in winter, 13:30-18:00 in summer). The window had been
set from 60 days of bars and kept on 13 months; it had never been measured on the nine years. Six
windows went through the full replay with stacking, each on the four traded instruments and on the
seven untuned pairs. What decides is the trades a window adds outside 02:30-07:00:

| Window (New York) | Trades it adds, training: n, mean R, t | Validation: n, mean R | Untuned, training / validation | Whole replay against the current window |
|---|---|---|---|---|
| to 08:00 | 246, -0.127, -1.6 | 90, -0.042 | -0.120 (t -2.0) / -0.019 | -31.3R / -3.8R |
| to 11:00 (the London-New York overlap) | 1,000, -0.033, -0.9 | 425, -0.016 | -0.067 (t -2.1) / -0.091 (t -1.9) | -35.6R / -7.4R |
| to 16:50 (the whole New York day) | 1,440, -0.021, -0.6 | 601, -0.013 | -0.053 (t -2.0) / -0.073 (t -1.8) | -29.3R / -10.5R |
| 09:00-11:00 only (New York alone) | 2,125, +0.001, 0.0 | 856, +0.045 (t 1.0) | -0.095 (t -4.3) / -0.061 (t -1.7) | +77.1R / -9.6R |

- **No other time passed, so the window stays.** A window passed with added trades above 0R at
  t >= 2.33 in training and t >= 1.65 in validation, the same sign on the untuned pairs, and a
  higher total in both periods. Every wider window adds trades that lose about what a trade costs
  (0.02-0.13R each), on the traded instruments and on the untuned pairs alike: more trades, more
  costs, nothing gained. Applying one would have lowered the expected result.
- **New York alone is not better.** On the traded instruments it is at zero in training and
  +0.045R in validation, no different from the current window in validation (+0.051R), and on the
  untuned pairs it loses 0.06-0.10R a trade. Its +77R against the current window in training is the
  current window's weak training years, not a gain of its own.
- **A narrower window is not supported either.** The trades signalled 05:00-07:00, which a window
  to 05:00 would drop, made -0.031R (t -0.6) in training and +0.026R in validation.
- **No hour stands out.** In the whole-day replay no New York hour has |t| >= 2 with the same sign
  in both periods on the traded instruments. On the untuned pairs one does, the last (16:00, 71
  trades), and it is negative.
- **The window is not an edge.** Inside it the rule made -0.031R (t -1.2) in training and +0.051R
  (t 1.1) in validation. It is the place where the rule was built to work (the first break of the
  Asian range), and keeping to it avoids paying costs on more trades that have none.
- What does trade at other hours: swing and position have no window (a swing round runs every hour
  the market is open). Scalp has its own window (02:00-05:00) and is in no profile.

### Other hours, each with a range of its own (addendum P, 14 Dec)

The owner asked for the hours in which every instrument trades to be researched and extended.
Addendum K had stretched the window of the one rule, and a break of the Asian range at 10:00 New
York is a late trade of the London setup. What had not been measured is a session that trades the
way London does: the first break of the range of the hours before it. Eight blocks cover the New
York day. Each breaks the range of the six hours before its anchor and may enter for three hours
from ten minutes after it. The EMA200(1h) filter, the minimum range, the stop and the target, the
news blackouts, the Friday cutoff, the management and the costs are the rule's own. Every block is a
full replay with stacking, on the four traded instruments and on the seven untuned pairs: 40 cells
(8 blocks x 4 instruments, and each block on the four together), registered before the first run.

| Block: range, entries (New York) | Entries in Bangkok (winter) | Fills a week | Training: mean R, t | Validation: mean R, t | Untuned pairs, training / validation |
|---|---|---|---|---|---|
| A18: 12:00-18:00, 18:10-21:00 | 06:10-09:00 | 3.5 | -0.054, -1.4 | -0.073, -1.2 | -0.087 (t -2.7) / -0.117 (t -2.4) |
| A21: 15:00-21:00, 21:10-24:00 | 09:10-12:00 | 5.8 | -0.058, -1.8 | -0.057, -1.1 | -0.077 (t -2.7) / -0.095 (t -2.2) |
| A00: 18:00-00:00, 00:10-03:00 | 12:10-15:00 | 6.1 | -0.029, -0.9 | -0.005, -0.1 | -0.057 (t -2.1) / -0.097 (t -2.3) |
| A03: 21:00-03:00, 03:10-06:00 (the control) | 15:10-18:00 | 8.3 | -0.049, -1.9 | +0.042, +0.9 | -0.057 (t -2.5) / -0.097 (t -2.7) |
| A06: 00:00-06:00, 06:10-09:00 | 18:10-21:00 | 4.6 | -0.085, -2.3 | -0.038, -0.7 | -0.099 (t -3.4) / -0.102 (t -2.2) |
| A09: 03:00-09:00, 09:10-12:00 | 21:10-24:00 | 8.0 | +0.003, +0.1 | -0.013, -0.3 | -0.039 (t -1.7) / -0.100 (t -3.0) |
| A12: 06:00-12:00, 12:10-15:00 | 00:10-03:00 | 3.5 | -0.065, -1.5 | -0.092, -1.5 | -0.046 (t -1.4) / -0.057 (t -1.1) |
| A15: 09:00-15:00, 15:10-16:50 | 03:10-04:50 | 1.7 | -0.055, -0.9 | -0.098, -1.0 | -0.038 (t -0.8) / -0.188 (t -2.7) |
| The rule as it trades (Asian range, 02:30-07:00) | 14:30-19:00 | 9.3 | -0.031, -1.2 | +0.051, +1.1 | |

- **No block passed, on any instrument or on the four together, and none passed the training
  years.** A cell needed a training mean above 0R at p < 0.05, then a validation mean above 0R after
  the correction for 40 tests and at twice the spread, then the same sign on the untuned pairs. No
  cell got past the first step. The test years were not read. The hours stay as they are.
- **The single cells that look good do not hold.** USDJPY in A00 made +0.104R in training (p 0.066)
  and -0.081R in validation. USDJPY in A06 made +0.207R in validation (p 0.039) after -0.153R in
  training. EURUSD in A15 is +0.039R over the seven years on 141 fills.
- **The control behaves.** A03 is nearly the live rule on a range three hours shorter, and it gives
  nearly the live rule's figures. Before the blocks were run, the default settings reproduced the
  replay of 3 Dec order for order (4,406 orders).
- **What nine years can show.** The SD of a trade is 1.17R. One instrument in one block has about
  340 training fills: only a mean above +0.10R a trade reaches p < 0.05. A block of four needs
  +0.05R. A smaller edge would not be seen; nothing of that size is there.
- **The block that costs least to add is the New York open (A09).** Over 2018-2024 it filled 8.2
  times a week at -0.002R a trade on the four instruments, which is what the London open itself
  makes (9.2 a week at -0.008R). It is the least bad block on GBPUSD (-0.007R) and XAUUSD
  (-0.016R) and close to it on EURUSD (-0.004R) and USDJPY (+0.021R). The other blocks cost 0.02 to
  0.07R a trade; on the untuned pairs every block is negative (-0.05 to -0.10R).
- **The Asian range traded later in the day, by instrument** (a description; the replay of addendum
  K to 16:50): 07:00-08:00 New York is the worst hour on EURUSD (-0.093R / -0.422R) and GBPUSD
  (-0.242R / -0.733R, t -3.3 in validation). USDJPY 11:00-16:50 stands out in training (+0.331R,
  t 2.9, 123 fills) and not in validation (+0.083R, 43 fills); it is one cut of sixteen.
- **The spread is not what stands in the way.** In the bot's own archive (30 Oct - 3 Dec 2026, DEMO
  feed) the median spread is 0.1-0.2 pip on the three pairs in every hour measured, below what the
  replay charges, except the hour of the rollover (17:00 New York, 5-6 pips on GBPUSD and USDJPY).
  Gold was never quoted in the archive outside 07:00-18:00 UTC: its cost in the Asia hours is
  unmeasured.

### Several sessions at once (addendum Q, 14 Dec)

The owner asked for longer hours as a choice all the same: the hours as they are stay, the other
sessions can be ticked, more than one at a time, and the bot has to act sensibly where two of them
cover the same minute. This is the owner's choice, not a finding; by addendum P the default does not
change. A session is a range and the hours in which its first break may be entered
(`src/gold/domain/intraday-sessions.ts`). London open is the rule as it trades; the other seven are
the blocks of addendum P under a name (A03 is left out: it is London open on another range).

| Session | Range it breaks (New York) | Entries (New York) | Alone, 2018-2024: fills a week, mean R |
|---|---|---|---|
| Asia open | 12:00-18:00 | 18:10-21:00 | 3.7, -0.060 |
| Asia midday | 15:00-21:00 | 21:10-24:00 | 5.9, -0.058 |
| Pre-London | 18:00-00:00 | 00:10-03:00 | 6.2, -0.022 |
| London open (the default) | the Asian range, 23:00-07:00 UTC | 02:30-07:00 | 9.2, -0.008 |
| London midday | 00:00-06:00 | 06:10-09:00 | 4.5, -0.072 |
| New York open | 03:00-09:00 | 09:10-12:00 | 8.2, -0.002 |
| New York afternoon | 06:00-12:00 | 12:10-15:00 | 3.6, -0.073 |
| New York close | 09:00-15:00 | 15:10-16:50 | 1.7, -0.067 |

- **Where two sessions cover the same minute, London open keeps its hours.** Two pairs overlap:
  Pre-London with London open (02:30-03:00) and London open with London midday (06:10-07:00). Four
  rules were replayed with all three ticked: London keeps its hours ("classic"), the session that
  opened first keeps the minute, the one that opened last takes over, or both ranges are read and a
  break uses up that side in both. Against classic, by fill day, training / validation: first
  +2.4R (p 0.46) / -8.9R, last +21.2R (p 0.15) / -8.0R, both +36.5R (p 0.09) / -2.9R. None is
  better in training at p < 0.05 and none is better in validation. Classic stays: it is the one
  that leaves the London hours and range as they have always been.
- **A break is traded once per side per range,** so a move is not entered twice. London open counts
  per UTC day, as before; every other session counts per range of its own.
- **Sessions share the account's guards.** The positions cap per instrument, the cooldown after a
  loss, the duplicate guard and the one waiting order per mode and instrument are one set for all
  sessions. Next to both its neighbours London open filled 2,353 times in training instead of
  2,414, at -0.036R instead of -0.031R: nearly, not exactly, what it trades alone.
- **Sessions that do not touch cost what they cost alone.** Training / validation, four instruments:

| Sessions ticked | Fills a week | Mean R (t) | Sum | The same sessions alone, added up | Untuned pairs |
|---|---|---|---|---|---|
| London open | 9.3 / 9.1 | -0.031 (-1.2) / +0.051 (+1.1) | -74.8R / +48.6R | | -0.036 / -0.085 (t -2.6) |
| London + New York open | 17.2 / 17.6 | -0.016 (-0.8) / +0.020 (+0.6) | -73.5R / +36.7R | -68.0R / +36.6R | -0.036 (t -2.2) / -0.092 (t -3.7) |
| Asia + London + New York open | 20.5 / 21.5 | -0.023 (-1.2) / +0.001 (0.0) | -122.9R / +2.8R | -117.6R / +6.0R | -0.045 (t -3.0) / -0.098 (t -4.2) |
| Pre-London + London + London midday | 17.6 / 17.4 | -0.049 (-2.3) / +0.017 (+0.5) | -226.8R / +31.1R | | |
| All eight | 38.6 / 40.2 | -0.042 (-2.6) / -0.026 (-1.0) | -423.3R / -109.4R | -435.0R / -105.1R | -0.051 (t -3.8) / -0.096 (t -4.5) |

- **What a choice costs, 2018-2024.** London open alone: 9.2 fills a week, -26R in seven years.
  With New York open: 17.3 a week, -37R, so about twice the trades at the same result per trade
  (about 0R). With Asia open as well: 20.8 a week, -120R. London with its two neighbours: 17.5 a
  week, -196R. All eight: 39 a week, -533R, with 9% fewer fills than the eight alone added up
  (Pre-London yields 02:30-03:00 to London open, where most of its breaks come). On the untuned pairs every bundle loses 0.04-0.10R a trade. None of this is an
  edge: more sessions give more trades, each at about the figure on its label, and a wider spread
  of outcomes over a year in both directions.
- **In the bot:** `GOLD_INTRADAY_SESSIONS` (default `london`), the "Intraday sessions" list on the
  Bot page while the loop is stopped, `sessions` in the Start request, `strategy.sessions` in a
  saved profile. A profile strategy without sessions sets London open. The round, the AI's
  briefing, the trade record and the schedule dialog name the session; the first break is counted
  per session. No profile and no default was changed.

### Keeping open profit, and orders that wait (addendum R, 15 Dec)

The owner showed nine positions of 8-15 Dec and asked three things: trades reach +1R and more and
then close at the lock, can the bot keep more of it, with the AI deciding at given moments; a
waiting order that crosses a session may have lost its reason with nobody looking; and gold "loses
however it is traded". Registered before any number (plan, addendum R); training 2018-2022,
validation 2023-2024, full replays with `--max-open 4`.

**The stop after the fill (R1).** Intraday, London open, four instruments. `--manage current`
reproduced the K0 replay of addendum K order for order (4,406 orders). Compared by fill day with
the current rule; p is one-sided for "the variant is better".

| Variant | Closed in profit | Mean R (t), training / validation | Sum | Against current: total (p) |
|---|---|---|---|---|
| current: +1R locks entry +0.1R, trail 0.75R from +1.5R | 50% / 52% | -0.031 (-1.2) / +0.051 (+1.1) | -74.8R / +48.5R | |
| stop at entry + half of the best open profit, from +1R | 50% / 52% | -0.041 (-1.7) / +0.048 (+1.1) | -100.0R / +45.5R | -25.1R (0.91) / -3.0R (0.60) |
| the same from +0.5R | 65% / 68% | -0.046 (-2.6) / +0.014 (+0.5) | -111.9R / +12.9R | -37.1R (0.80) / -35.6R (0.89) |
| current, and a 0.25R trail once 80% of the way to the target | 50% / 52% | -0.027 (-1.1) / +0.046 (+1.0) | -66.0R / +43.6R | +8.8R (0.22) / -4.9R (0.75) |
| current, and closed when still on its first stop after six hours | 49% / 51% | -0.045 (-2.0) / +0.030 (+0.7) | -109.4R / +28.6R | -34.6R (0.89) / -19.9R (0.86) |
| current, and closed at 16:50 New York the same day | 50% / 51% | -0.031 (-1.3) / +0.050 (+1.1) | -75.7R / +46.9R | -0.9R (0.52) / -1.6R (0.55) |

None passes: none is better in training at p < 0.05 and none is better in validation. The early
half-profit stop closes two trades in three in profit and loses 37R and 36R against the current
rule: more green trades, less money.

**Where the open profit goes under the current rule** (a description; training / validation):

| Best open result of the fill | Share of fills | How it ended | Mean R | Given back from its best |
|---|---|---|---|---|
| under +0.5R | 35% / 32% | first stop | -1.04 | 1.23R |
| +0.5R to +1R | 16% / 16% | first stop | -1.04 | 1.78R |
| +1R to +1.5R | 17% / 16% | the lock (entry +0.1R) | +0.06 | 1.15R |
| +1.5R and more | 33% / 36% | target 55% / 61%, trailed stop 45% / 39% | +1.45 / +1.50 | 0.40R / 0.36R |

Half of the fills show +1R; of those a third close at the lock, a third at a trailed stop and
37-43% at the target, +0.99R / +1.07R a trade together. The profit that is given back is real: one
fill in three gives back more than a whole R from its best point. Every fixed rule tried takes
some of it and loses more on the trades that pull back and then run on.

**Waiting orders (R2).** Swing as live (stale orders cancelled, 12-hour wait cap), three pairs:
+0.046R (n 818) / -0.076R (n 316). Cancelling a limit order once the market has been to its target
changes no fill at all (76 orders cancelled in seven years, 0 fill days differ): no order whose
target had been reached filled afterwards, because the rule stops proposing it and the stale-order
cancel takes it away. 86% / 88% of the fills come in the session of the first proposal; the fills
in a later session made +0.097R (n 115, t +0.8) / -0.010R (n 39), not worse than the rest. Nothing
supports a rule that cancels an order because a session ended.

**Gold (R3).** From the saved replays, intraday, a description:

| | Training | Validation | 2018-2024 |
|---|---|---|---|
| XAUUSD, London open | -0.065R (n 539, t -1.3) | -0.068R (n 220, t -0.9) | -50.0R, negative in 5 of 7 years |
| buys / sells | -0.189R (t -3.0) / +0.084R | -0.054R / -0.091R | |
| XAUUSD, New York open | -0.021R (n 553, t -0.4) | -0.005R (n 238, t -0.1) | -13.0R |
| buys / sells | +0.034R / -0.091R | +0.106R / -0.149R | |
| EURUSD / GBPUSD / USDJPY, London open | -0.094R / -0.035R / +0.113R | +0.097R / +0.111R / +0.037R | |

Gold is the only one of the four that is negative in both periods at the London open. The bar set
before the numbers were read (negative with t <= -2 in training and negative in validation) is not
reached, so it stays the owner's choice. The weaker side is the buy at the London open and the sell
at the New York open: the sides do not agree, so neither is a rule. Its cost is 0.041R and 0.034R a
trade, like the pairs; before costs it makes -0.025R and +0.017R. One thing is mechanical: the
replay's median gold stop is $6.88 (90th percentile $11.64); the live trade of 15 Dec had a stop of
$30.55, which at the minimum lot of 0.01 is $30.55 of risk whatever the profile's amount a trade.

**The trades of 8-15 Dec (R0)**, on public 5-minute bars (good to a few pips): five closed, all in
profit, +3.55R together; their best open results were +1.07R to +2.01R and they closed at +0.10R,
+0.77R, +1.78R, +0.84R and +0.06R. With stop and target only, the same five: -1.00R, -1.00R,
+1.78R, +1.80R and one still open at +0.54R. The management saved two full losses and cost one
target. Five trades carry no inference. The full account is in
`docs/backtests/2026-12-15-keeping-open-profit.md`.

**The AI at a trigger (R4): built, not measured.** No fixed rule passed, so the moments those rules
acted at became the triggers of the trade review ("What changed on the bot"). It cannot be replayed:
a language model has read the years the replay covers, and published work finds that instructions
and masking do not remove that knowledge (Lopez-Lira, Tang & Zhu 2025; Sarkar & Vafa 2024). Outside
evidence on exits, collected by a research agent and not re-opened one by one
(`.local/research/notes/trade-management-evidence.md`), agrees with the replay: a stop or a tighter
stop changes the spread of outcomes and the drawdown, not the mean, unless returns trend (Kaminski &
Lo 2014; Dai et al. 2021; Imkeller & Rogers 2014).

### Why gold loses (addendum S, 15 Dec)

The owner asked for real research into why gold "still always loses", and an improvement. The
dated report with every table is
[`docs/backtests/2026-12-15-why-gold-loses.md`](backtests/2026-12-15-why-gold-loses.md).
Registered before any number (plan, addendum S); gold at both intraday sessions the bot offers
(London open and New York open), full replays with `--max-open 4`; training 2018-2022, validation
2023-2024. The baseline "G0" is the rule as it trades.

**What the nine years say (S0, descriptions).**

- G0 made -0.048R a trade in training (n 1,089, t -1.3) and -0.037R in validation (n 457); by year
  -17.7R, -25.5R, -3.2R, -8.2R, +1.8R, -20.4R, +5.5R, then +7.4R (2025) and +27.3R (2026). Over
  2025-2026: +0.091R a trade (n 383, t +1.4). No edge, and not "always loses" either.
- Gold's trades end like the pairs' trades: stopped without showing +0.5R 34-36% (pairs 30-37%),
  showed +1R 46-50% (48-56%), reached the target 17-19% (16-26%).
- No drift by part of the day in 2018-2022 (Asia +0.19, London morning +0.02, New York +0.29 basis
  points a day). From 2023 the rise came in the Asian hours; in 2026 the New York hours sum to
  -36%. Nothing a session rule could have been built on beforehand.
- The stop: median $4.25 in 2018, $10.35 in 2024, $17.68 in 2025, $34.79 in 2026 (90th percentile
  $53.72). At 0.01 lot the stop in dollars is the money at risk, so with a $30 budget (tolerance
  1.2) about half of the 2026 gold trades are skipped and the rest risk $25-$36 each.
- The live record of the rule on gold is three trades (+$9.60, -$248.03 at another risk setting,
  -$25.07 closed by a trade review). The other 18 gold trades of the local ledger have no order of
  the bot.

**Eight comparisons (S1)**, each against G0 by fill day, one-sided:

| Variant | Training | Validation | Verdict |
|---|---|---|---|
| Side of the 20-day trend | +41.2R (p 0.046) | -8.5R | fails |
| Side of the 60-day trend | +70.9R (t +2.8, p 0.003) | +18.4R (p 0.119) | passes both; 2025-2026: -3.3R, fails |
| Stop at half the best open profit from +1R | +5.6R | -4.7R | fails |
| The same from +0.5R (64-65% of trades green) | -11.2R | +3.0R | fails |
| Tight trail near the target | -10.0R | +3.0R | fails |
| Close after six hours without +1R | 0.0R | +8.2R | fails |
| Flat at 16:50 New York | +2.4R | -0.3R | fails |
| London open sells only + New York open buys only (not blind before 2025) | +81.0R | +22.0R | judged on 2025-2026: +6.7R (p 0.337), fails |

With eight comparisons the chance of one lucky training pass is 34%. The 60-day trend's own trades
made +0.028R (n 655) and +0.006R (n 278): about zero, with four trades in ten left out. Its one
registered run on 2025-2026: G0 +34.7R (n 383), the variant +31.4R (n 247, +0.127R a trade), a
difference of -3.3R (p 0.594; 2025 +8.2R, 2026 -11.5R). The condition was "not lower", so it
failed, and by the rule fixed beforehand **no default of the bot changed**.

**The follow-up check (S2)**, registered after S1 was read: is 60 a lucky number, is gold a lucky
instrument? 40, 90, 120 and 250 days are all higher than G0 in both periods (+47.5R to +63.0R in
training, +5.4R to +33.4R in validation). The three traded pairs with 60 days, pooled: +97.0R
(t +2.09, p 0.018) and +13.1R (p 0.351), a trade making +0.039R instead of -0.006R and +0.084R
instead of +0.037R (USDJPY alone -14.4R in validation). On seven untuned pairs the total rises
(+76.5R, +106.0R) while the mean of a trade does not: there the filter only takes trades away from
a rule that loses. Both conditions of S2 held, so the filter was built as a setting that was off;
later that day it became the default for gold at the owner's request ("What changed on the bot").
It removes a loss; it is not an edge.

**Not measured.** The AI check, the trade review and the companion filter are not in the replay.

### A waiting order far from the price (addendum T, 16 Dec)

The owner showed a waiting EURUSD SELL LIMIT six hours old, 104.5 pips from the market (1.39 times
its stop distance of 75.3 pips), and asked why it had not been reviewed, whether an order that far
is hard to fill, whether its reason had changed, and which way of handling such an order is best,
"research for real, no guessing". Registered before any number (plan, addendum T); the swing rule
as it trades live (`--max-open 4 --cancel-stale swing,position --max-wait swing=720`), EURUSD,
GBPUSD and USDJPY, training 2018-2022, validation 2023-2024.

**What the code does with it.** It is a swing order (a LIMIT at a pullback level, sent two minutes
after an hourly round). Every hour the rule looks again and the order goes when the rule proposes
nothing or the other side (addendum H); after 12 hours from the setup's first proposal it goes in
any case, and that moment is also its expiry at the broker (addendum J). A trade review of a
waiting order had three triggers then: the market reached its target first, the price is within a
quarter of the stop distance of the entry, or the session changed. How far the market is from the
entry was not one of them; the session change is the only one this order met.

**How often such an order fills (T1, a description).** A setup = the LIMIT orders of one symbol
with the same first proposal, side and entry: 1,445 in training and 647 in validation, of which
11% and 9% filled. 63% are still waiting after six hours in both periods, so six hours is the
usual case, not a long one; of the setups that do fill, about 70% have filled by then. The share
of waiting setup-hours whose setup fills later, by the distance of the market from the entry in
the order's own stop distances (both periods together):

| Hours since the first proposal | under 0.25 | 0.25-0.5 | 0.5-1 | 1-1.5 | 1.5 and more |
|---|---|---|---|---|---|
| 1-2 | 18% | 13% | 5% | 1% | 0% |
| 3-5 | 18% | 13% | 4% | 1% | 0% |
| 6-8 | 22% | 9% | 2% | 1% | 0% |
| 9-11 | 18% | 3% | 0% | 0% | 0% |

The owner's order is in the row 6-8, column 1-1.5: 3 of 344 setup-hours in training and 1 of 154
in validation belonged to a setup that filled later. Counted by setup, 3 of the 491 setups seen at
least 1.0 stop distances away at a whole hour filled later, and none of the 176 seen 1.5 or more
away. The fills by the largest distance seen before them do not differ from zero in any class
(0.5-1: -0.078R, n 40 / +0.095R, n 16; beyond 1: three fills in seven years).

**A distance rule (T2, full replays).** `--drop-far swing=<X>`: at a round, a setup whose LIMIT
entry is more than X stop distances from the last close is dropped and not sent again for as long
as the rule proposes it.

| Rule | Fills, training / validation | Sum | Against the live rule: total (p) |
|---|---|---|---|
| live | 818 / 316 | +37.4R / -24.0R | |
| drop beyond 1.0 (275 waiting orders cancelled) | 817 / 314 | +35.2R / -22.0R | -2.1R (0.80) / +2.0R (0.08) |
| drop beyond 1.5 (66 cancelled) | 817 / 316 | +35.2R / -24.0R | -2.1R (0.84) / 0.0R |

Neither passes: the days that differ are 3 and 2 (X = 1.0), 1 and 0 (X = 1.5). An order this far
away almost never fills, so taking it away changes nothing that can be measured.

**Taken off by the trade review all the same (part 3, the owner's choice).** On reading this the
owner answered that waiting for the 12-hour cap is too long: an order without a chance has to be
part of the review and be taken off with a real reason. The plan had left that to the owner, so it
was built, as a choice and not as a pass. Because the review looks every minute while T1 looked at
whole hours and T2 at the hourly rounds, the reach of the built rule was measured first (T3,
registered before the run): the first 5-minute close, an hour or more after the first proposal
and while the setup still waits, at which the market is 1.0 stop distances or more from the entry.

| | Training | Validation | Together |
|---|---|---|---|
| Setups that reach it | 372 of 1,445 | 188 of 647 | 560 of 2,092 (27%) |
| Of those, filled later | 1 | 3 | 4 (0.7%) |
| Result of those fills | -1.02R | -1.02R, -1.02R, +0.08R | -2.97R |
| Median hours from the first proposal | 1.2 | 2.0 | |
| Median hours it would still have waited | 8.8 | 7.1 | |

So the moment "out of reach" (`out_of_reach`, `src/gold/domain/trade-review.ts`) is answered by
this record and not by a question to the AI: CANCEL, with the figures as the reason. It needs no
AI call, no free question and no room under the day's cap; under `advise` it is only recorded.
The setup is not sent again while the rule keeps proposing it, as after every review cancel. Swing
only, since nothing else was measured. It takes away about 80 waiting orders a year on the three
pairs, an hour or two after they were found; four of them in seven years would have filled, three
at a full loss. (At 1.5 stop distances: 192 setups, one fill later, -1.02R.)

That is the review **without the AI**, the default since the evening of 16 Dec
(`GOLD_TRADE_REVIEW_AI=false`). **With the AI** the same moment is put to the AI with these figures
and the bars: the figures say how rarely such an order fills, the chart says whether this one is
the exception (the price turning back towards the entry). Which of the two answers better was not
measured, and cannot be on years the model has read; when the AI cannot answer, the record does.
The order then shows in the trade log as cancelled, with the distance in stop distances and the
record as its reason.

**What the literature and practice say.** Fill time is "very sensitive to limit price" and not to
size (Lo, MacKinlay and Zhang, 2002, JFE 65, stocks); the share filled and the speed fall with the
distance from the quotes (Hollifield, Miller and Sandas). A resting order has two risks:
non-execution, when the market leaves, and the free option, when it fills after the news changed
its value and nobody was watching (Liu, 2009, JFM 12; Parlour and Seppi, 2008); the remedy named
there is monitoring and cancelling. Practitioner sources give a time limit in bars or "cancel when
the setup no longer qualifies"; none found gives a measured distance rule. The bot already has
both remedies (the hourly look and the 12-hour cap), and the same paper warns that fills simulated
from prices are poor proxies of real ones, which is a limit of every replay here.

**Verdict.** No rule for a waiting order raises the result, and the one change made is the
owner's choice above. For a waiting order four rules have now been measured: a
cancel when the rule no longer proposes it (H: 11% fewer fills, same mean), a time cap (J: 4%
fewer fills, same result), a cancel when the target is reached first (R2: changes no fill), and a
distance rule (T: changes 3 to 5 fills in seven years). None raises the result; the first is the
only one with a reason of its own, because it is the rule looking again. Not measured: what a
waiting order costs in a profile with a cap on open trades, where it holds a slot. Day's report:
[`docs/backtests/2026-12-16-a-waiting-order-far-from-the-price.md`](backtests/2026-12-16-a-waiting-order-far-from-the-price.md).

### Reviewing a running position (addendum U, 17 Dec)

The owner asked that a running position be watched in case its reason changes (the market or the
TA turning bad suddenly), so that the stop is moved up and some of the open profit is kept instead
of none; and named the risk: a review that decides badly tightens a stop on a trade that would
have run. "It has to be smart enough to decide", it runs only with the review enabled and "AI
review mode" on, and "research this for real". Registered before any number (plan, addendum U).

**What could be measured and what could not.** The AI's answers cannot be replayed (addendum R).
What can be replayed is the ground they stand on: one fixed answer given every time at one of the
review's own moments, against the same replay that leaves the trade alone. The moments are found
by the bot's own code at every 5-minute close (`ta_replay.js --review <moment>=<answer>`); without
the option the tool reproduces the reference runs of addendum R byte for byte. Answers: close;
tight (the stop 0.25R behind the price); half (the stop at half of the open profit); lock (entry
+0.1R, given early). Ten variants on intraday (London open, four instruments) and on swing (three
pairs, the live rules), 2018-2024, compared by fill day; a pass needs p < 0.05 in 2018-2022 and a
higher result in 2023-2024, and a variant is harmful with the same in the other direction.

**U1: none of the twenty passes, none is harmful** (training / validation, p for "better"):

| Moment = answer | Intraday, London open | Swing |
|---|---|---|
| other side proposed = close | -3.8R (0.782) / -3.5R (0.841) | -0.8R (0.641) / +1.7R (0.084) |
| other side proposed = tight | -6.6R (0.908) / +0.6R (0.078) | +0.1R (0.159) / +0.7R (0.120) |
| gave back half = close | -21.9R (0.750) / -32.1R (0.939) | -28.0R (0.833) / +29.5R (0.036) |
| gave back half = tight | +4.7R (0.427) / -16.1R (0.829) | -24.2R (0.832) / +24.8R (0.024) |
| gave back half = lock | +24.6R (0.007) / -4.5R (0.714) | -15.8R (0.840) / +11.3R (0.049) |
| near the stop = close | -25.0R (0.854) / -30.9R (0.959) | +2.5R (0.455) / -6.4R (0.676) |
| +1R shown = tight | -9.3R (0.678) / -8.0R (0.735) | -4.2R (0.600) / +5.9R (0.284) |
| +1R shown = half | -1.2R (0.534) / -3.3R (0.635) | +14.2R (0.115) / +6.4R (0.201) |

One of twenty is past p < 0.05 in training, which is what chance gives, and it is lower in
validation. The three swing answers at "gave back half" change sign between the periods. Half and
lock at "other side proposed" changed no trade: there was no open profit to protect.

**U2: how right a reviewer has to be** (2018-2024, the same fill with and without the answer). A
wrong call costs two to eight times what a right one gains, because the wrong ones are the trades
that went on to their target:

| Moment = answer | Intraday: right / needs | Swing: right / needs |
|---|---|---|
| gave back half = close | 61% / 64% | 63% / 61% |
| gave back half = tight | 67% / 68% | 68% / 67% |
| gave back half = lock | 64% / 55% | 54% / 56% |
| near the stop = close | 87% / 89% | 87% / 87% |
| +1R shown = tight | 55% / 56% | 58% / 58% |
| +1R shown = half | 64% / 64% | 75% / 68% |

"Right" is the share of changed trades in which acting every time was the better call; "needs" is
the share at which acting breaks even. They sit on each other: the market gives nothing away at
these moments. With perfect foresight the prize is 40 to 76R a year on intraday, so there is
something to win; nothing says the AI wins it.

**The rule proposing the other side** fires in 1 of 100 trades (24 intraday, 12 swing in seven
years) with the trade at -0.51R / -0.66R open: too late to keep a profit, too rare to measure.

**U3: 0 of 100.** The order records readable here hold 78 orders and no review. The measurement
of the AI's own answers registered in addendum R has nothing to work on yet.

**What followed.** No rule and no default changed. The question put to the AI quotes the record of
its own moment (`MOMENT_RECORD` in `src/gold/domain/trade-review.ts`). At the owner's request the
review got switches for each moment, for what an answer may do, for the confidence it needs and
for the room a tightened stop keeps, and waiting orders can be cancelled at the close of their
window ("What changed on the bot", 17 Dec). All of it is control over a review whose effect is
unmeasured; none of it is a gain. Day's report:
[`docs/backtests/2026-12-17-reviewing-a-running-position.md`](backtests/2026-12-17-reviewing-a-running-position.md).

### Is there another symbol worth trading (addenda V and W, 17 Dec)

The owner asked which other symbols have a chance of winning when traded, "find out for real, and
research". Until then the bot's own rules had met the four traded instruments and seven other
pairs as a group; twenty instruments of the history had only ever met the 115 literature rules.
Registered before any number (plan, addendum V).

**The search.** Each of the 27 other instruments replayed alone under four rules, none tuned:
the intraday rule at the London open (as it trades), at the New York open and at the Asia open,
and the swing rule as it trades; 108 cells, 2018-2024, costs on. An instrument without a profile
borrows the rules of one the bot has (`--clone`): EURUSD for the dollar and cross pairs, USDJPY for
the yen crosses, XAUUSD for silver, oil, the nine indices and the two crypto pairs, those with
their own decimals and pip and without gold's round-number figures. Where the history has no
15-minute, 30-minute or 4-hour file the series is built from the smaller bars; on EURUSD the built
series give the same fills as the broker's own files, 959 of 959 and 379 of 379. A cell is a
candidate only with a mean above zero and t >= 2.33 in 2018-2022, and a mean above zero and
t >= 1.65 in 2023-2024.

**V1: no candidate.** Mean R a trade, training / validation, the classes taken together:

| Rule | 13 pairs | silver | 2 oil | 9 indices | 2 crypto |
|---|---|---|---|---|---|
| london | -0.047 / -0.102 | -0.339 / -0.265 | -0.057 / -0.126 | -0.047 / -0.047 | -0.272 / -0.042 |
| new-york | -0.062 / -0.122 | -0.355 / -0.131 | -0.061 / -0.164 | -0.011 / -0.057 | -0.183 / -0.018 |
| asia | -0.094 / -0.123 | -0.343 / -0.165 | +0.023 / -0.063 | -0.112 / +0.047 | -0.340 / -0.156 |
| swing | -0.088 / -0.103 | -0.028 / -0.146 | +0.017 / +0.040 | -0.083 / -0.024 | +0.124 / -0.178 |

24 cells are above zero in training, 23 in validation, 9 in both (a coin would give 27), none at
the thresholds; 69 lose in both. The clear losers (t below -3 in a period): silver at the London
and New York opens, ETHUSD, UK100 under every rule, AUDNZD, EURCHF, EURGBP.

**The nearest miss and its one run (W).** USTEC (Nasdaq-100) under the swing rule: +0.201R (t 2.2)
and +0.240R (t 1.9), 0.13 short of the training threshold. Addendum W, registered before it ran
and labelled as a cell picked after V was read, gave it the years V never opened, with the
verdict fixed: a lead only with t >= 1.65 on 2025-2026 after the assumed financing.

| USTEC swing | Fills | Mean R | t | With assumed financing |
|---|---|---|---|---|
| 2018-2022 | 193 | +0.201 | 2.2 | +0.166 (1.8) |
| 2023-2024 | 102 | +0.240 | 1.9 | +0.179 (1.4) |
| 2025-2026 | 106 | +0.098 | 0.8 | +0.044 (0.4) |

Not a lead: the cell is closed. Its longs, which carried 2023-2024, made +0.002R a trade in
2025-2026. Twice the spread changes little (the stop is 2% of the price). No other cell got such
a run: eight more would have handed chance four passes.

**Published evidence, opened the same day.** The intraday momentum in print is in US equity
indices: the first half-hour return of the S&P 500 ETF forecasts the last (Gao, Han, Li and Zhou,
*J. Financial Economics* 2018, data 1993-2013), and a 5-minute opening range breakout on QQQ
(Zarattini and Aziz, SSRN 4416622) whose independent replication finds that "net PnL crosses zero
at ~2.2¢/share" of slippage. In this search the US indices at the New York open are the least bad
intraday cells (-0.011R in training) and still below zero after costs.

**Verdict.** The list of instruments is not where a gain is. Adding a symbol adds trades without
adding an expectation, and the ones most often reached for (silver, ether, the FTSE) are measured
as worse than what the bot trades. Not measured: the real spread and lot step of the twenty new
symbols on the account (the spreads are assumed). Day's report:
[`docs/backtests/2026-12-17-other-symbols.md`](backtests/2026-12-17-other-symbols.md).

### A day without a trade (addendum L, 8 Dec)

On 7 Dec the loop ran on the server for a day with "Port $50 · high risk", sent no order, and the
owner read it as a fault. It was the profile doing what it does, and nothing in the bot said so.

**How often the Port profiles trade** (every order of the nine-year replay, with the bot's own
slot rule: a waiting order holds a slot as an open trade does):

| Profile | Fills a week | Weekdays without a fill | Longest gap |
|---|---|---|---|
| Port $50 | 1.1 | 78% | 309 days |
| Port $50 · high risk | 3.4 | 37% | 31 days |
| Port $100 | 2.9 | 55% | 62 days |
| Port $100 · high risk | 4.1 | 25% | 10 days |

- **A weekday without a fill is one day in three for "Port $50 · high risk"**, and the usual day for
  the two profiles meant to last. Each description now says so.
- **Where its trades come from.** At a $5 budget a trade is taken when its stop costs at most $6
  at 0.01 lot. That is 97-99% of the intraday fills on the three FX pairs, one gold fill in three,
  and one swing fill in six (11-24% by pair). The profile lists swing and gold; nearly all it
  trades is intraday on FX, inside the 02:30-07:00 New York window.
- **The slot rule costs little.** Addendum I had simulated a slot as held by an open position
  only. The bot also counts waiting orders, so a swing order that fits the budget holds the one
  slot while it waits. With that rule the profile fills 3.4 times a week instead of 3.7. The 94
  one-year windows again, live rule: 26% doubled, 54% ended at the floor, median -80% (simulated:
  26%, 59%, -81%); "Port $100 · high risk" 29%, 55%, -81%. The descriptions carried these figures
  until the accounts were replayed whole (addendum N above).
- **The registered choice leaves both high-risk profiles as they are** (the mode set with the
  larger share of doubled windows). Two slots would fill more often, 5.7 times a week, at worse
  odds: 20% doubled, 70% at the floor. It is one number in `built-in-profiles.ts` for an owner who
  wants it.
- **What 7 Dec looked like, by the server's own log** (the owner's export, 05:00 UTC onwards, the
  whole window included). Intraday ran 72 rounds inside its window: 45 found a break on the side
  the EMA200(1h) filter refuses (15 on each FX pair) and 27 found no bar closed outside the range
  yet (18 of them gold). Swing ran 56 rounds: 29 proposals had a stop over the budget (EURUSD:
  91.7 pips, $9 at 0.01 lot against the $6 allowed), 20 were setups already dropped for having
  waited more than 12 hours, the AI vetoed 5 and 2 fell below the minimum confidence. No order,
  and no fault. A replay of that day on public five-minute prices, made before the log arrived,
  had given the same 45 rounds against the filter and the same stops.

**A wider stop at the same reward ratio (L3).** Commission and spread are a fixed number of pips
and the lot follows the stop, so a stop twice as far halves the cost of a trade in R. Full replay
with stacking against a control with the rule's stop and the target at 1.9 stops:

| Intraday exit | Traded, training / validation | Against the control | Untuned, against the control |
|---|---|---|---|
| target 1.9x, stop 1x (control) | -0.033R (t -1.3) / +0.046R (t 1.0) | - | - |
| target 2.85x, stop 1.5x | -0.033R / +0.048R | +0.001R (t 0.1) / +0.002R (t 0.0) | +0.005R / +0.007R |
| target 3.8x, stop 2x | -0.050R / +0.039R | -0.016R (t -0.6) / -0.007R (t -0.2) | +0.018R (t 1.0) / +0.045R (t 1.4) |

- **Neither passed**, and neither is above 0R in the training years. The cheaper cost per unit of
  risk is real, and the wider stop gives it back: fewer trades reach a target that is twice as
  far. The rule's stop and target stay.

**What was built: the bot says why it did not trade.** Every round already ended with a reason,
in one log line and one archive file each, some five hundred a day. Now:

- `domain/round-tally.ts` puts every ending in a class (no setup, against a filter, outside the
  window, the slot taken, over the budget, an AI veto, ...) and counts it per UTC day, mode and
  instrument. `GET /gold/why?day=` and the "Why no trade" tab of the Trades page give the day in
  one sentence and the counts behind it, for the last 14 days (`round-tally.json` in the data
  directory).
- When the intraday (or scalp) window closes, the bot says what it did with it, once: the log, the
  activity feed and, while the loop runs, Telegram. The first round of a new UTC day logs the day
  before.
- A decision that did not become an order used to go to Telegram every round under the heading of
  a sent order ("Order Executed Successfully! ... SKIPPED"); a day like 7 Dec makes over a hundred
  of them. It now has a plain heading, and the same reason for the same instrument and mode is
  said once a day.

**Three more things that log showed, fixed the same day:**

- **The AI was asked about trades that could not be taken.** 36 calls on 7 Dec, 13,000 tokens
  each, for swing proposals that were then skipped for the budget: most of the day's quota of 50.
  A trade whose own stop does not fit the budget is now skipped before the AI is asked.
- **Telegram was not set up on the server**, so nothing reached the owner, and the log said so
  for every notification: 140 lines of an export that holds 2,000. It is said once now. The token
  and the chat id still have to be set on the server.
- **The price feed was "repaired" 51 times in the rollover hour** (17:00-18:00 New York, when
  quotes stop for minutes at a time). The watchdog that re-subscribes a silent feed now leaves
  that hour alone.

### Getting more fills (addendum M, 8 Dec)

The owner asked for the bot to get fills more easily, with a reason behind it and with profit. The
largest single thing between the intraday rule and a fill is its EMA200(1h) filter: on 7 Dec it
refused every break of the day. It had never been measured on the nine years.

| Intraday, traded instruments | Fills a week, training / validation | Mean R | The trades the filter refuses: n, mean R, t |
|---|---|---|---|
| with the filter (as it is) | 9.6 / 9.1 | -0.031 / +0.051 | - |
| without it | 15.0 / 14.5 | -0.030 / +0.004 | 1,632, -0.027, -0.9 / 666, -0.086, -1.7 |

- **The filter stays.** Taking it away gives half as many fills again, and the trades it adds
  lose: 43R in the training years and 58R in validation on the traded instruments, and on the
  untuned pairs -0.017R and -0.118R a trade (t -3.1). The registered conditions were "profitable"
  (the refused trades above 0R with t >= 2) or at least "no measured cost" (their total not below
  zero in either period); neither holds. More fills this way would be bought with money.
- **What gives more fills without touching the rule is the profile**: how many trades may be open
  at once, and how large a stop the budget lets through. Two built-in profiles were added for the
  owner who wants the fills, each with its own odds: "Port $50 · high risk · 2 at a time" (5.9
  fills a week, a weekday in four without one; 19% of the one-year windows doubled, 69% ended at
  the floor) and "Port $100 · high risk · 2 at a time" (6.7 a week, a weekday in five without
  one; 24% doubled, 68% at the floor). One at a time the figures are 26% / 54% and 29% / 55%:
  more trades, worse odds. They trade intraday only, because a waiting swing order holds a slot
  and the profile then fills less often (for $100: 4.1 a week with swing against 6.7 without).
  These are the calculated figures of that morning. The same day the two became three at a time
  and every figure was replaced by an account replay: addendum N above.
- On a DEMO account of some size the profiles in % of the balance (Balanced, Aggressive) are the
  ones that show the bot at work: with four slots and no budget in the way the rules fill about
  7.5 times a week, and 16% of weekdays have no fill.

### How much to risk a trade (addendum O, 8 Dec)

The owner watched a 0.01-lot trade make $0.67 and asked for more: first "not too risky, but more
profit", then "far too little, raise it; without daring there is never much profit; but with a
reason". A $50 account replayed whole at every budget from $1.5 to $10 (intraday, one at a time,
four instruments, floor at $10):

| A trade | Of the account | Fills a week | Doubled | Fell below $10 | Below the start | Median | Middle 80% |
|---|---|---|---|---|---|---|---|
| $1.5 | 3% | 1.2 | 0% | 0% | 57% | -3% | -42% to +35% |
| **$2** | 4% | 2.5 | 5% | 5% | 34% | +19% | -47% to +83% |
| $2.5 | 5% | 3.3 | 7% | 45% | 72% | -51% | -83% to +69% |
| $3 | 6% | 3.7 | 10% | 39% | 60% | -17% | -83% to +96% |
| $4 | 8% | 4.1 | 11% | 54% | 68% | -81% | -86% to +104% |
| $5 | 10% | 4.2 | 16% | 54% | 65% | -80% | -86% to +142% |
| **$6** | 12% | 4.3 | 24% | 59% | 62% | -82% | -89% to +184% |
| $8 | 16% | 4.4 | 20% | 73% | 76% | -84% | -92% to +236% |
| $10 | 20% | 4.4 | 20% | 73% | 76% | -86% | -96% to +329% |

- **No budget raises the average.** The rules have no measured edge, so a larger budget makes the
  wins and the losses larger together. What the table measures is what more risk buys: how often
  a year ends doubled, and how often the account reaches its floor on the way.
- **Up to $2 a trade the floor is out of reach in nearly every year; one step further it is not**
  (5% of the windows at $2, 45% at $2.5). $2 is the largest budget that met the condition fixed
  before the replays (at most 10% of the windows below the floor), and **"Port $50" now risks $2 a
  trade** (was $1.5; daily stop $6). It fills twice as often, 2.5 times a week, because stops up
  to 24 pips fit instead of 18: 60% of the EURUSD and USDJPY intraday trades and a quarter of the
  GBPUSD ones.
- **From $5 up, more risk stops buying a better chance of doubling.** The share that doubled stays
  near 20% (16-24%; the 94 windows overlap and are worth about nine separate years, which cannot
  tell these apart), while the share that fell below the floor steps from 54-59% at $5-$6 to 73%
  at $8 and $10. Three at a time the same: $8 gives 20% doubled and 78% below the floor, $10 16%
  and 81%, against 22% and 74% at $5. Nothing above $6 does better than $6 on either count.
- **Both high-risk $50 profiles now risk $6 a trade** (were $5; daily stop $18), each by its own
  replay under a rule fixed before it (doubled not below the $5 figure, floor share not more than
  10 points above it). "Port $50 · high risk": 24% doubled, 43% below the floor (at $5: 17%, 44%),
  3.1 fills a week against 3.5, because more swing orders fit the budget and hold the one slot
  while they wait. "Port $50 · high risk · 3 at a time": 23% and 72% (22%, 74%), 7.5 fills a week.
- **The medians of +19% and +12% are not an edge.** A median sits wherever the split falls between
  the windows that reached the floor (near -80%) and those that did not.
- **$100**, four instruments, one at a time, at $3 / $4 / $5 / $6 / $8: below the floor 9% / 11%
  / 13% / 29% / 56%, doubled 0% / 2% / 3% / 9% / 14%. None beats "Port $100" as it is ($2 on the
  FX pairs, two at a time: no window below the floor, median +17%), and at $10 "Port $100 · high
  risk" already has 22% doubled and 56% below the floor. The $100 profiles are unchanged.
- **What a 0.01-lot trade is.** On a 17-pip stop it is the full size of a $1.5 or $2 budget, or
  the half size of a $5 one: the AI check sends a range break it doubts at half size, 0.0146 lot,
  and the broker's step makes that 0.01. At $6 the same trade is 0.04 lot at full size and 0.02 at
  half.
- **After the result the owner doubled the two three-at-a-time profiles anyway** ($12 and $20 a
  trade, daily stops $36 and $60), without a replay: "too little". This is a choice of how much
  is at stake, not a finding. On the 17-pip stop above, $12 is 0.07 lot (a stop of $11.97, the
  target of 29.8 pips $20.86) and $20 is 0.12 lot ($20.52 and $35.76); at half size 0.04 and
  0.06. The fourth step the owner added the same hour ($30 and $50 a trade) is 0.18 lot ($30.78
  at the stop, $53.64 at the target) and 0.29 lot ($49.59 and $86.42).

### Three trades at a time, and an account replayed whole (addendum N, 8 Dec)

The owner asked why "Port $50 · high risk · 2 at a time" trades intraday only and so seldom, then
for three trades at a time, and for research behind it instead of a guess.

**The account mode of the replay.** The figures of a profile had been a calculation laid over
trades replayed one instrument at a time (addenda I and L). `ta_replay.js --accounts` replays a
profile's instruments and modes together, bar by bar, with the loop's own guards in the loop's
order: the exposures on the instrument and in total (open trades and waiting orders), the floor
and the daily stop before the rule runs, the budget and the lot after it. With every limit off it
gives the standard replay's 4,231 intraday orders one for one. Where a slot is scarce it differs
from the calculation, because the loop does not run the rule in a round that finds its slots
full: that day's break is not used up, and a later round trades it at another price. With one
slot 14-15% of the fills are such late entries, with three 1-2%. In the intraday-only accounts
their mean R cannot be told from that of the others (no period beyond t -1.8 or +1.0). In the two
accounts tried with swing added to three slots, where a waiting swing order holds its instrument,
they did worse on few trades (48 at -0.311R, t -2.1, in training for $50; 24 at -0.673R, t -3.2,
in validation for $100): one more reason those profiles trade intraday only. Nothing in the loop
was changed for it.

**How many at a time** (intraday on the four instruments, fills a week with no balance behind
it, then the 94 one-year windows):

| At a time | $50 at $5: fills a week, weekdays without one | doubled, fell below $10, median | $100 at $10: fills a week, weekdays without one | doubled, fell below $20, median |
|---|---|---|---|---|
| 1 | 4.2, 26% | 16%, 54%, -80% | 4.4, 24% | 22%, 56%, -81% |
| 2 | 6.5, 22% | 18%, 71%, -83% | 7.1, 18% | 22%, 70%, -83% |
| **3** | **7.2, 22%** | **22%, 74%, -85%** | **8.1, 18%** | **21%, 71%, -83%** |
| 4 | 7.3, 22% | 23%, 71%, -84% | 8.3, 18% | 20%, 71%, -84% |

- **Both two-at-a-time profiles are now three at a time**, as the owner asked: "Port $50 · high
  risk · 3 at a time" and "Port $100 · high risk · 3 at a time". 7.2 and 8.1 fills a week, a
  weekday in five without one. A fourth slot adds 0.1-0.2 a week. (The figures of this section
  are at $5 and $10 a trade; the $50 profiles went to $6 later the same day, addendum O above.)
- **What it costs.** The share of windows that doubled does not move with the slots (16-23%, which
  94 overlapping windows cannot tell apart). The share that fell below the floor does: 54-56% one
  at a time, 70-74% from two up. More trades at once is the same account reaching its floor in
  more of the years, not a better chance of doubling.
- **Why so few, and why intraday only.** The rule itself, with no account in the way, fills 8.7
  times a week on the four instruments: one break of the Asian range per side, instrument and
  day, in the 02:30-07:00 New York window. A $5 budget takes 97-99% of the FX fills and one gold
  fill in three, 7.3 a week at most. With swing added and three slots the account fills less
  often: 7.0 a week against 7.2 for $50, 6.4 against 8.1 for $100, because a waiting swing order
  holds a slot (and its instrument) while it waits.
- **Over a year an account trades less than its weekly figure**: once below the floor it stops.
  Averaged over the 94 windows the three-at-a-time profiles make 3.2 and 3.7 fills a week.

**The lot that was rounded up (N1), a defect.** The bot rounded the lot to the nearest step and
then refused the trade when the rounded lot risked more than 1.2 x the budget, also when one step
less fitted: $5 on a 31-pip EURUSD stop is 0.016 lot, 0.02 after rounding, $6.20 at risk, refused
as "over the budget" although 0.01 lot costs $3.10. At a $5 budget that was 5% of the EURUSD, 11%
of the GBPUSD and 3% of the USDJPY intraday fills; at $10, 6% of the gold fills and 4-10% of the
swing fills. The lot now steps down in that case (`domain/lot-size.ts`); a trade that fitted keeps
its lot. The trades this brings back, all four profile budgets together: 245 at +0.049R (t +0.6)
in the training years, 95 at +0.045R (t +0.3) in validation. They are the rule's ordinary trades
at stop widths the rounding happened to exclude: no edge, and the registered condition for
taking the fix back (t <= -2.0) is far away.

| Profile, old rounding → fixed | Fills a week | Weekdays without a fill | Doubled | Fell below the floor | Median |
|---|---|---|---|---|---|
| Port $50 | 1.2 → 1.2 | 77% → 77% | 0% → 0% | 0% → 0% | -3% → -3% |
| Port $50 · high risk | 3.4 → 3.5 | 41% → 39% | 19% → 17% | 45% → 44% | -17% → -18% |
| Port $50 · high risk · 3 at a time | 6.7 → 7.2 | 24% → 22% | 24% → 22% | 70% → 74% | -84% → -85% |
| Port $100 | 3.0 → 3.2 | 54% → 53% | 0% → 0% | 0% → 0% | +16% → +17% |
| Port $100 · high risk | 4.4 → 4.4 | 24% → 24% | 21% → 22% | 57% → 56% | -81% → -81% |
| Port $100 · high risk · 3 at a time | 8.0 → 8.1 | 19% → 18% | 20% → 21% | 72% → 71% | -83% → -83% |

**The descriptions carry the account replay's figures now** (the right-hand side of the table).
Against the calculated ones of addendum L the fills a week are within 0.3 everywhere, and the
odds of the high-risk profiles are not: "Port $50 · high risk" 17% doubled and 44% below the floor
(calculated: 26% and 54%), "Port $100 · high risk" 22% and 56% (29% and 55%). Its median of -18%
against -80% says little: the windows split almost evenly into those that reached the floor,
near -80%, and those that did not, and the median sits wherever the split falls. The shares are
the figures to read. The tables of addenda I and L below stay as they were registered
(`slot_rule.py --round-up` reproduces them).

### Small accounts: $50 and $100 (addendum I, 2 Dec)

The owner asked for a risk profile and a strategy for an account of $50 and one of $100, then added
that risk is acceptable ("otherwise you do not get rich") as long as it is clear. So this reports
odds, not a recommendation to trade small.

**What the code and the account say.**

- The lot size has a floor and a step of 0.01. A trade is skipped when its risk at the lot really
  sent exceeds 1.2 x the risk budget. On a small account the budget therefore decides which trades
  are taken, not how large they are.
- There is no minimum commission ($0.06 for 0.01 lot of EURUSD in and out), so the cost in R is
  the same at any size: about $0.09 a trade at 0.01 lot with the spread.
- The DEMO account has 1:1000 leverage: 0.01 lot of EURUSD ties up about $1.1. At 1:30 it would be
  $36, and a $50 account could hold exactly one position.
- The old built-in "Micro account" profile risks $10 a trade with a $30 daily stop "for accounts
  around $100": 10% and 30% of such an account.

**What one trade risks at 0.01 lot** (median stop of the replayed trades):

| Mode | EURUSD | GBPUSD | USDJPY | XAUUSD |
|---|---|---|---|---|
| scalp | $1.84 | $2.60 | $1.66 | - |
| intraday | $2.20 | $3.02 | $2.16 | $7.73 |
| swing | $8.26 | $10.54 | $7.99 | - |
| swing, exit 0.5:2 | $15.88 | $21.80 | $15.98 | - |

An intraday trade is 4-6% of a $50 account and 2-3% of a $100 one before anything is chosen. A
swing trade is 16-21% of $50.

**Simulation.** An account of $50 or $100 is opened on the first day of a month and run for 12
months, for each of the 94 start months from March 2018 to December 2025, on the trades of the
full replay (one position per mode and instrument). Sizing as the bot does it; the budget B fixed
in dollars; at most N positions at once; no new trade on a day that has lost 3 B; the account is
out when it falls below 20% of its start. Grid and choice rule registered first.

Intraday only, one position at a time. Each cell: share of the one-year runs that doubled / share
that went out / median result.

| Budget a trade | $50: 2018-2022 | 2023-2024 | 2025 | $100: 2018-2022 | 2023-2024 | 2025 |
|---|---|---|---|---|---|---|
| 2-3% of the start | 0% / 0% / -13% | 0% / 0% / +28% | 0% / 0% / -8% | 0% / 0% / -3% | 0% / 0% / +35% | 0% / 0% / +30% |
| 5% | 0% / 53% / -81% | 62% / 31% / +112% | 0% / 0% / -4% | 2% / 36% / -44% | 8% / 0% / +59% | 0% / 8% / +15% |
| 10% | 2% / 87% / -84% | 54% / 38% / +108% | 17% / 67% / -82% | 4% / 89% / -83% | 69% / 31% / +181% | 8% / 58% / -81% |
| 20% | 2% / 98% / -88% | 46% / 54% / -82% | 8% / 92% / -88% | 2% / 96% / -89% | 54% / 46% / +375% | 25% / 75% / -86% |
| 40% | 2% / 98% / -91% | 23% / 77% / -91% | 25% / 75% / -90% | 2% / 98% / -93% | 23% / 77% / -92% | 33% / 67% / -82% |

- **More risk bought going out, not doubling.** In the training years a $50 account risking 5% a
  trade went out in half of the runs and never doubled; at 10% it went out in 87%. The years in
  which accounts doubled (2023-2024) are the years in which the intraday rule happened to be
  positive, and nothing measured says which kind of year comes next.
- **At 2-3% a trade no run doubled and none went out.** That is the budget that only takes the
  trades with the tightest stops: about one a week for $50, three a week for $100.
- **The registered rule** (largest share doubled minus share out in the training windows, budgets up
  to 20%) therefore picked the lowest budget for both sizes. A second profile per size was added
  after seeing the table, because the owner asked for risk with clarity: the level with the largest
  share of doubled runs over all 94.

**The four built-in profiles** (all 94 one-year runs, 2018-2026):

| Profile | Budget, daily stop, floor | Trades | A week | Doubled | Ended below the start | Went out | Median, middle 80% |
|---|---|---|---|---|---|---|---|
| Port $50 | $1.5, $4.5, $10 | intraday, three FX pairs, one at a time | 1.1 | 0% | 50% | 0% | 0%, -29% to +28% |
| Port $50 · high risk | $5, $15, $10 | intraday and swing, one at a time | 2.3 | 26% | 67% | 59% | -81%, -87% to +202% |
| Port $100 | $2, $6, $20 | intraday, three FX pairs, two at a time | 2.9 | 0% | 29% | 0% | +15%, -47% to +54% |
| Port $100 · high risk | $10, $30, $20 | intraday, one at a time | 2.6 | 28% | 64% | 60% | -81%, -87% to +249% |

- A profile now carries its strategy: applying it sets the limits and ticks the modes and
  instruments on the Bot page. It never starts the loop, and it is refused while the loop runs.
- The account floor is a setting of the bot (`GOLD_MIN_BALANCE_USD`, "Account floor" on the risk
  form): below it the loop opens nothing new until the owner changes it. It is what "went out"
  means in the table, so the end of such an account is a rule and not a surprise.
- The high-risk profiles are a bet with these odds: about one run in four doubled, about three in
  five ended at the floor. The mean over all runs is near zero (+1% and +10%), carried by a few
  very large years; the median is -81%.
- At 0.01 lot the costs alone are about $0.09 a trade: roughly 10-14% of such an account a year at
  one to three trades a week.

Not in the simulation: the AI's vetoes, the companion step on the confidence, a minimum confidence
above 6, margin at a lower leverage, and anything a broker does differently for a real $50 account.

### Win rate against expectancy (training / validation years)

| Variant | Win rate | Mean R | Trades (training) |
|---|---|---|---|
| idxrev RSI(2), target 0.5R | 81% / 78% | +0.010 / +0.002 | 148 |
| revasia k 2, target 0.5R | 77% / 76% | +0.042 / +0.022 | 462 |
| revasia k 1.5, target 0.5R | 74% / 73% | +0.019 / +0.019 | 1,018 |
| rnd break, target 0.5R | 67% / 66% | -0.057 / -0.071 | 11,461 |
| asiamr k 2, target 0.5R | 61% / 61% | -0.244 / -0.251 | 51,118 |

With the target at 0.5R and the stop at 1R, a rule must win about 67% of its trades plus the cost
just to break even. The revasia rows are the closest to the owner's targets, and they lost on the
instruments held out (-0.03 to -0.06R).

## Published evidence (sources opened and quoted)

- **Retail outcomes.**
  - ESMA (27 Mar 2018): "74-89% of retail accounts typically lose money on their investments" in CFDs.
  - FXCM, "over 12 million real trades" in 2009-2010: clients "were profitable on 59% of their trades"
    in EURUSD, yet "losses on EUR/USD were an average of 127 pips while profits were only an average
    of 65 pips".
- **Who wins every day, and how.** Virtu Financial's S-1 (2014): "only one losing trading day ... a
  total of 1,238 trading days", because "we generate revenue by earning small bid/ask spreads on
  large trading volumes". The account the bot trades pays that spread; it does not earn it.
- **FOMC days.** Mueller, Tahbaz-Salehi & Vedolin, J. Finance 2017, tick data 1994-2013: high-rate
  currencies earned "14.47 bps on announcement days compared to 1.73 bps on all other days".
  Returns "remain significant and highly profitable (with annualized Sharpe ratios of up to 0.8)
  even when transaction costs are taken into account by adjusting for bid-ask spreads".
- **The dollar around the fixes.** Krohn, Mueller & Whelan (J. Finance 2024): "the intraday
  appreciation and depreciation of the U.S. dollar amounts to around 2 basis points twice a day".
  In this data the legs are close to zero or negative after costs.
- **Gotobi.** Bessho, Sugimoto & Suzuki (arXiv 2301.13204): "the USD/JPY rate tends to rise toward
  9:55 every morning in the Gotobi days". Here it was positive in the training years and failed
  validation.
- **Intraday momentum in US equity indices (opened 17 Dec).** Gao, Han, Li & Zhou, "Market intraday
  momentum", J. Financial Economics 129 (2018): on S&P 500 ETF data of 1993-2013 the first half-hour
  return forecasts the last half-hour return. Zarattini & Aziz (SSRN 4416622), a 5-minute opening
  range breakout on QQQ, 2016-2023; an independent replication
  (github.com/giovannibrusco/zarattini-2023-orb-qqq) recovers "1,775 trades vs the paper's 1,795"
  and finds that "net PnL crosses zero at ~2.2¢/share" of slippage and that "2022 alone is 76% of
  the filtered PnL".
- **Decay after publication.** McLean & Pontiff (J. Finance 2016), 97 stock-return predictors:
  "Portfolio returns are 26% lower out-of-sample and 58% lower post-publication". This is evidence
  from equities, not FX.

Many more sources, with URLs and quotes, are in `.local/research/notes/` (kept out of git). Most of
them were collected by research agents and not re-checked one by one; only the seven above were
re-opened for this page.

## Code defects fixed on 1 Dec 2026

None of these creates or removes an edge. They were places where the code did something other
than what the rule says. Found while mapping the order path on 29 Nov and re-checked on 1 Dec;
each fix has a test (`test/working-orders`, `breakout-entry`, `companion-score`, `ticks`,
`time-exit`, `execution-events`, `ctrader-payload-types`, and the ledger e2e test).

1. **The companion score rounded in favour of buys** (`roundCompanionScore`, `gold-ta.service.ts`).
   `Math.round(score * 2) / 2` rounds halves upward: +0.75 became +1.0 but -0.75 became -0.5, and
   +1.75 became +2.0 but -1.75 became -1.5. With the EURUSD and GBPUSD weights (1, 0.5, 0.75) every
   score of three companions is such a tie. A buy got its +1 confidence at a raw score of 0.75, a
   sell needed 1.25; a sell was cancelled at 1.75 against it, a buy only at 2.25. With minimum
   confidence 7 this decided which scalps were taken. Halves now round away from zero.
2. **The duplicate guard could not see resting STOP orders** (`pendingPrice`, `working-orders.ts`):
   `limitPrice ?? stopPrice` read an unset limit price as 0, so a STOP order had price 0 and never
   matched the 3-pip test, and the exposure summary sent to the AI showed it "@ 0". Since the
   breakout entries are STOP orders, the guard had not worked for them at all. From now on a mode
   that wants the level another mode already holds is skipped, as the guard always intended.
3. **A skipped round could leave no order working** (`placeOrder`): the mode's working order was
   cancelled before the duplicate and "not chasing" checks. It is cancelled after them now.
4. **A STOP sent at market was sized from the planned entry.** The lot size now comes from the
   market price it is sent at; the dollar risk could be up to 25% above the budget before.
5. **Broker answers were matched by name, but arrive as numbers** (`execution.service.ts`): a fill
   (3) never wrote its price to the order record, `case 4` is ORDER_REPLACED and not a rejection,
   and a real rejection (7) was not handled. An order the broker refused outright
   (ProtoOAOrderErrorEvent) was dropped unseen: the record stayed PROCESSING and nobody was told.
   Both refusals now fail the record, send a Telegram message and write an activity line, and the
   scalp count of the day gets its slot back. The day's first break stays used: a later round
   would enter the same move at another level, which is not the trade the replay measured.
6. **`onSpot` stored `ask = ask || bid`** (`mergeTick`, `domain/ticks.ts`): an update with only the
   bid recorded a zero spread, so the "already through the level" test for a buy used the bid. The
   side that did not change keeps its last value now.
7. **Scalp positions had no time exit** (`domain/time-exit.ts`): see addendum E above. Intraday,
   swing and position trades still have none; nothing measured says they should.
8. **The exposure caps were read once, before the analysis.** Rounds of several instruments finish
   within seconds of each other and could take the same last free slot. Orders now go out one at a
   time and the caps are read again from the broker at that moment, counting an order sent in the
   last 5 seconds even if the broker does not list it yet. (The AI quota was already safe: its
   check and its count are one synchronous step.)
9. **Prices of AI proposals** (lead / ai_only, not in use) are rounded to the symbol's digits.

Not changed: the legacy SCALPER dynamic stop in `execution.service.ts` was only ever reachable
through an event name that decoded events do not carry. It stays unreachable.

## Limits

- Spreads other than EURUSD, GBPUSD, USDJPY and XAUUSD are the broker's published averages or
  assumptions, fixed in price units over 2018-2026. Crypto spreads in the early years are the least
  reliable.
- There is no historical tick spread, no economic calendar other than FOMC dates and fixed rules,
  and no order-flow data. Japanese and US public holidays are not modelled.
- Not tested: AI decisions (the entry check and, since 15 Dec, the trade review), news blackouts,
  more than one position per rule and instrument, and anything slower than a 40-day hold. The companion step was tested only through a proxy without
  US10Y and VIX (addendum E).
- From 27 Nov 16:00 UTC to 1 Dec 11:00 UTC the rules gave 51 signals on DEMO: 7 confirmed by the
  AI and sent, 19 vetoed (17 of them USDJPY swing entries, for existing exposure or level rules),
  3 below the minimum confidence and 22 later breaks of a side already signalled that day. That is
  far too few to measure the AI layer either way.

## Re-running

```
# history (service on :6500 signed in; every request carries `to`)
python3 -I tools/research/fetch_deep.py data/research-history 2018-01-01 EURUSD,GBPUSD M5,H1,D1 2

# all registered rules, training + validation years, account costs and doubled spread
ST=clockx,mefade,revasia,wkgap,orb5,imom,idxrev,tom,asiamr,rnd,dtrend,posthoc,posthocgap,addb,tokyo10,revup
node tools/research/run.js --strategies $ST --symbols all --to 2024-12-31 --out final-tv-std
node tools/research/run.js --strategies $ST --symbols all --to 2024-12-31 --spread-mult 2 --out final-tv-std-x2
node tools/research/evaluate.js --run ~/project/Z-Trader/.local/research/runs/final-tv-std \
    --x2 ~/project/Z-Trader/.local/research/runs/final-tv-std-x2
# the same with --costs broker-avg; tests: node --test tools/research/test/

# the one test-period run (addendum C): FOMC days only; read only the addb|fomc|time rows
USD=EURUSD,GBPUSD,USDJPY,AUDUSD,NZDUSD,USDCAD,USDCHF
node tools/research/run.js --strategies addb --symbols $USD --unlock-test --out test-fomc
node tools/research/run.js --strategies addb --symbols $USD --unlock-test --spread-mult 2 --out test-fomc-x2
```

```
# addenda F and G: cost filter, swap nights, and the swing exit through the replay itself
F0=~/project/Z-Trader/.local/research/f0
python3 -I tools/replay/cost_and_swap.py $F0 /tmp/f.json
H=data/research-history
node tools/replay/ta_replay.js $H --modes swing --symbols EURUSD,GBPUSD,USDJPY --exit swing=0.5:2 --quiet
node tools/replay/ta_replay.js $H --modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --quiet
node tools/replay/ta_replay.js $H --modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --exit swing=0.5:2 --quiet
node tools/replay/ta_replay.js $H --modes intraday --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --max-open 4 --exit intraday=0.5:1 --quiet
# addendum I: small accounts (trade files of the current rules, then the account simulation)
for m in intraday scalp swing; do node tools/replay/ta_replay.js $H --modes $m --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --quiet --out /tmp/i/$m.jsonl; done
node tools/replay/ta_replay.js $H --modes swing --symbols EURUSD,GBPUSD,USDJPY --exit swing=0.5:2 --quiet --out /tmp/i/swing-near.jsonl
python3 -I tools/replay/small_accounts.py /tmp/i /tmp/i/result.json
# addendum J: setup age at the fill, then the caps
node tools/replay/ta_replay.js $H --modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --cancel-stale swing --quiet --out /tmp/j/traded-nocap.jsonl
node tools/replay/ta_replay.js $H --modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --cancel-stale swing --max-wait swing=720 --quiet --out /tmp/j/traded-cap720.jsonl
python3 -I tools/replay/wait_age.py /tmp/j
python3 -I tools/replay/wait_age.py /tmp/j "cap 12 h=traded=traded-cap720.jsonl"
# addendum H: stale orders cancelled
node tools/replay/ta_replay.js $H --modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --cancel-stale swing --quiet
# addendum R: the stop after the fill, the target-first cancel, gold from the saved replays
R=~/project/Z-Trader/.local/research/runs/r
I="--modes intraday --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --sessions london --max-open 4"
for m in current ratchet50 ratchet50-early near-target stall-6h day-flat; do
  node tools/replay/ta_replay.js $H $I --to 2024-12-31 --manage $m --quiet --out $R/traded-$m.jsonl
done
S="--modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --cancel-stale swing,position --max-wait swing=720 --to 2024-12-31"
node tools/replay/ta_replay.js $H $S --quiet --out $R/swing-live.jsonl
node tools/replay/ta_replay.js $H $S --cancel-target-first swing --quiet --out $R/swing-target-first.jsonl
python3 -I tools/replay/review_rules.py $R
# (the London-open file is the K0 replay of addendum K; the New York open one is block A09 of addendum P:
#  --tune intradayRangeClock=ny,intradayRangeEndMin=540,intradayRangeHours=6 --intraday-window 550-720)
python3 -I tools/replay/gold_by_session.py "London open=/tmp/k/traded-150-420.jsonl" "New York open=/tmp/p/traded-A09.jsonl"
# addendum T: a waiting swing order by its distance from the price, and the distance rule
#   S="--modes swing --symbols EURUSD,GBPUSD,USDJPY --max-open 4 --cancel-stale swing,position --max-wait swing=720 --to 2024-12-31"
#   node tools/replay/ta_replay.js data/research-history $S --out <dir>/swing-live.jsonl --quiet
#   node tools/replay/ta_replay.js data/research-history $S --drop-far swing=1.0 --out <dir>/swing-far-1.0.jsonl   (and 1.5)
#   python3 -I tools/replay/far_orders.py <dir> data/research-history     (T1, T2 and T3: the record behind "out of reach")
# addendum S: gold at both sessions; --day-trend is the bot's GOLD_DAY_TREND, --only-side is research only.
# The full list (the pairs of S2 as well) is in docs/backtests/2026-12-15-why-gold-loses.md
G="--modes intraday --symbols XAUUSD --max-open 4 --sessions london,new-york-open"
node tools/replay/ta_replay.js $H $G --to 2024-12-31 --quiet --out /tmp/s/g0.jsonl
for n in 20 40 60 90 120 250; do node tools/replay/ta_replay.js $H $G --to 2024-12-31 --day-trend XAUUSD=$n --quiet --out /tmp/s/day-trend-$n.jsonl; done
for m in ratchet50 ratchet50-early near-target stall-6h day-flat; do node tools/replay/ta_replay.js $H $G --to 2024-12-31 --manage $m --quiet --out /tmp/s/manage-$m.jsonl; done
node tools/replay/ta_replay.js $H $G --quiet --out /tmp/s/g0-full.jsonl
node tools/replay/ta_replay.js $H $G --day-trend XAUUSD=60 --quiet --out /tmp/s/day-trend-60-full.jsonl
node tools/replay/ta_replay.js $H $G --only-side XAUUSD.london=sell,XAUUSD.new-york-open=buy --quiet --out /tmp/s/with-flow-full.jsonl
python3 -I tools/replay/gold_why.py /tmp/s $R/traded-current.jsonl $H/XAUUSD_M5.json.gz
# addendum O: a $50 and a $100 account at every budget, and the two high-risk $50 profiles at $6
node tools/replay/ta_replay.js $H --cancel-stale swing,position --max-wait swing=720 --accounts tools/replay/accounts/addendum-o.json --accounts-out /tmp/o/accounts.json
# addendum N: accounts replayed whole (validation first: limits off = the standard replay), the trades
# the lot step-down brings back, the late entries
node tools/replay/ta_replay.js $H --cancel-stale swing,position --max-wait swing=720 --accounts tools/replay/accounts/addendum-n.json --accounts-out /tmp/n/accounts.json --accounts-trades /tmp/n/trades
node tools/replay/ta_replay.js $H --modes swing --symbols EURUSD,GBPUSD,USDJPY --cancel-stale swing,position --max-wait swing=720 --quiet --out /tmp/n/swing.jsonl
python3 -I tools/replay/lot_step.py /tmp/i/intraday.jsonl /tmp/n/swing.jsonl
python3 -I tools/replay/late_entries.py /tmp/i/intraday.jsonl /tmp/n/trades
# addendum M: the intraday rule without its EMA200(1h) filter, against the K0 replays of addendum K
node tools/replay/ta_replay.js $H --modes intraday --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --max-open 4 --tune intradayEma200Filter=false --quiet --out /tmp/m/traded-noema.jsonl
node tools/replay/ta_replay.js $H --modes intraday --symbols AUDUSD,NZDUSD,USDCAD,USDCHF,EURGBP,EURJPY,GBPJPY --clone $CL --max-open 4 --tune intradayEma200Filter=false --quiet --out /tmp/m/untuned-noema.jsonl
python3 -I tools/replay/filter_off.py /tmp/m /tmp/k
# addendum L: fills of the Port profiles under each slot rule, then the stop width
python3 -I tools/replay/slot_rule.py /tmp/i
for s in 1.9:1 2.85:1.5 3.8:2; do n=$(echo $s | tr ':' '-')
  node tools/replay/ta_replay.js $H --modes intraday --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --max-open 4 --exit intraday=$s --quiet --out /tmp/l/traded-$n.jsonl
  node tools/replay/ta_replay.js $H --modes intraday --symbols AUDUSD,NZDUSD,USDCAD,USDCHF,EURGBP,EURJPY,GBPJPY --clone $CL --max-open 4 --exit intraday=$s --quiet --out /tmp/l/untuned-$n.jsonl
done
python3 -I tools/replay/stop_width.py /tmp/l
# addendum K: the intraday window (one full replay per window and group, then the registered checks)
CL=AUDUSD=EURUSD,NZDUSD=EURUSD,USDCAD=EURUSD,USDCHF=EURUSD,EURGBP=EURUSD,EURJPY=USDJPY,GBPJPY=USDJPY
for w in 150-420 150-480 150-660 150-1010 540-660 150-300; do
  node tools/replay/ta_replay.js $H --modes intraday --symbols EURUSD,GBPUSD,USDJPY,XAUUSD --max-open 4 --intraday-window $w --quiet --out /tmp/k/traded-$w.jsonl
  node tools/replay/ta_replay.js $H --modes intraday --symbols AUDUSD,NZDUSD,USDCAD,USDCHF,EURGBP,EURJPY,GBPJPY --clone $CL --max-open 4 --intraday-window $w --quiet --out /tmp/k/untuned-$w.jsonl
done
python3 -I tools/replay/window_hours.py /tmp/k

# addendum E: management and the confidence gate on the saved replay orders
# (ta_replay.js --scalp-flat off --out ... for the traded pairs and for the cloned pairs, gzipped
#  into one directory; --scalp-flat off is the management of before 1 Dec that M0 reproduces)
node tools/replay/mgmt_ablation.js . $F0 /tmp/e1.json && python3 -I tools/replay/mgmt_table.py /tmp/e1.json
python3 -I tools/replay/gate_check.py . $F0 /tmp/e2.json

# addendum V: the bot's rules on an instrument it does not trade (one instrument, one rule a file)
node tools/replay/ta_replay.js $H --symbols USTEC --clone USTEC=XAUUSD:1:1 --modes swing \
     --cancel-stale swing,position --max-wait swing=720 --max-open 4 --to 2024-12-31 --out /tmp/v/USTEC-swing.jsonl --quiet
node tools/replay/ta_replay.js $H --symbols AUDJPY --clone AUDJPY=USDJPY --modes intraday --sessions london \
     --max-open 4 --to 2024-12-31 --out /tmp/v/AUDJPY-london.jsonl --quiet
python3 -I tools/replay/symbol_search.py /tmp/v          # every <SYMBOL>-<london|new-york|asia|swing>.jsonl there
node tools/replay/ta_replay.js $H --check-built EURUSD   # the built 15m / 30m / 4h series against the broker's files
```

A new rule belongs in the bot only after it has been registered first, has passed the training and
validation years, and has passed its one test-period run.
