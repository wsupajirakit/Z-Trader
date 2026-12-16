# To do

Open items that are decided or waiting for a decision. Research results live in
`zTraderService/docs/strategy-research.md`; what was changed and when is in `WORKLOG.md`.

## Waiting for the owner's go-ahead

### Measure "cancel the waiting orders when the window closes" (built as a switch, not measured)
Added 17 Dec 2026; the switch was built the same day at the owner's request.

- A window only stops new orders. An order that is already waiting stays at the broker until its
  own expiry (intraday and scalp STOP: 2 hours; scalp LIMIT: 45 minutes; swing LIMIT: 12 hours,
  the wait cap) and can fill after the window has closed.
- Built: "When a window closes" in the Execution control panel of the web app, per mode that has
  windows (scalp, intraday): Keep (the default, the bot as it has always traded) or Cancel (the
  waiting orders of that mode go within a minute of the close and are listed in the trade log with
  that reason; positions are never touched). A setting of the web app alone: not read from the
  environment, not part of a risk profile (`cancelAtWindowClose` in
  `zTraderService/src/gold/gold-automate.service.ts`).
- Still open: the nine-year replay keeps waiting orders until their expiry
  (`zTraderService/tools/replay/ta_replay.js`), so the measured results include the late fills and
  what Cancel does to the result is not known.
- To measure it: register an addendum in `zTraderService/tools/research/plan.md`, give the replay
  the same rule, and compare it with today's behaviour by the full replay (training 2018-2022,
  validation 2023-2024).
- State: the switch exists and is off; the measurement is not registered and not run. Waiting for
  the owner to say "run it".

## Decided: not planned

### An AI review of waiting STOP orders
Added 17 Dec 2026.

- The trade review looks at waiting LIMIT orders only (`orderTrigger` in
  `zTraderService/src/gold/domain/trade-review.ts` returns nothing for a stop order), with or
  without the AI.
- Not recommended to add it: a stop order enters with the move and lives two hours, so a review
  has little to act on and each one would cost an AI call.
- What ends a waiting stop order today: its fill, its expiry at the broker after two hours, the
  loop being off for five minutes (`GOLD_CANCEL_ON_STOP`), or the close of its window when
  "When a window closes" is set to Cancel for its mode (off by default).
- Reopen only with a reason (for example a measured cost of late fills from the item above).
