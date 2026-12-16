import type { AiMode, AiStrictness, TradeReviewMode } from '../../api/types';

/**
 * What an answer of the trade review does. "off" is the review disabled; enabled it is "act" or
 * "advise". Whether the AI answers is another setting (REVIEW_AI below).
 */
export const TRADE_REVIEW: readonly {
  id: TradeReviewMode;
  label: string;
  detail: string;
}[] = [
  {
    id: 'off',
    label: 'Off',
    detail:
      'No review. An open trade keeps its stop, its target and the built-in management (lock at +1R, trail from +1.5R); a waiting order lives until the rule drops it or its time is up.',
  },
  {
    id: 'advise',
    label: 'Advise',
    detail:
      'Advise: the answer of a review is recorded and sent to Telegram. Nothing is changed.',
  },
  {
    id: 'act',
    label: 'Act',
    detail:
      'Act: the answer of a review is applied. It can only take risk off: move a stop closer, close a position, cancel a waiting order. The lock at +1R and the trail run first and never wait for a review.',
  },
];

/** "AI review mode": whether an enabled review uses the AI. Without is the default. */
export const REVIEW_AI: readonly {
  id: 'without' | 'with';
  label: string;
  detail: string;
}[] = [
  {
    id: 'without',
    label: 'Without AI',
    detail:
      'No AI call. One moment is reviewed, the one with a measured record of its own: a waiting swing order the price has left a full stop distance or more behind, an hour or more after its setup was found, is cancelled on that record (on the bars of 2018-2024, of 560 such setups 4 filled later, and those lost 2.97R together). Open positions and the other moments of a waiting order are not reviewed: no fixed rule for them beat the built-in management, so without the AI there is nothing to answer them with.',
  },
  {
    id: 'with',
    label: 'With AI',
    detail:
      "Every moment is put to the AI with the chart (closed bars with EMA 20/50/200, RSI, ATR and relative volume). Open position: +1R shown, 80% of the way to the target, half of the best open profit given back, 0.3R from the first stop, six hours without +1R (intraday), 16:30 New York before the rollover hour, Friday before the close, the rule proposing the other side. Waiting order: out of reach (with its measured record), about to fill after an hour or more, a new session, the market at its target first. When the AI cannot be asked or gives no usable answer, an order out of reach is answered by its record and every other moment is left as it is. Each review is one AI call: it has its own cap a day and counts in the month's AI calls, not the day's. Unmeasured: its effect on the result is not known.",
  },
];

export const DECISION_MODES: readonly {
  id: AiMode;
  label: string;
  detail: string;
}[] = [
  {
    id: 'off',
    label: 'TA only',
    detail:
      'Rule-based technical analysis decides alone. No AI calls, no AI cost.',
  },
  {
    id: 'assist',
    label: 'TA → AI confirm',
    detail:
      'TA finds the setup first; the AI confirms, adjusts or vetoes it. The AI can only lower risk.',
  },
  {
    id: 'lead',
    label: 'TA + AI lead',
    detail:
      'As TA → AI confirm, and when TA finds nothing the AI may propose a trade (half size max, stricter guards).',
  },
  {
    id: 'ai_only',
    label: 'AI only',
    detail:
      'The AI reads the data and proposes every trade. Every code guard (R:R, ATR, size cap, risk budget) still applies.',
  },
];

export const STRICTNESS: readonly {
  id: AiStrictness;
  label: string;
  detail: string;
}[] = [
  {
    id: 'normal',
    label: 'Normal',
    detail:
      'No extra veto — the AI may lower confidence; the global minimum confidence decides. Range breaks (scalp #2 / intraday #2): an AI doubt halves the size instead; only a major release or bad data cancels them.',
  },
  {
    id: 'strict',
    label: 'Strict',
    detail:
      'Trades where the AI’s own confidence is below 6/10 are vetoed; a stricter prompt and lower temperature. Range breaks (scalp #2 / intraday #2): an AI doubt halves the size instead; only a major release or bad data cancels them.',
  },
  {
    id: 'very_strict',
    label: 'Very strict',
    detail:
      'AI confidence must be 7/10 or more; only textbook setups pass. Range breaks (scalp #2 / intraday #2): an AI doubt quarters the size instead; only a major release or bad data cancels them.',
  },
  {
    id: 'maximum',
    label: 'Maximum',
    detail:
      'AI confidence must be 8/10; capital preservation first. Range breaks (scalp #2 / intraday #2): an AI doubt quarters the size instead; only a major release or bad data cancels them.',
  },
];

/** short label of a decision mode for chips and the status bar */
export const AI_MODE_LABEL: Record<string, string> = Object.fromEntries(
  DECISION_MODES.map((d) => [d.id, d.label]),
);

/**
 * The moments at which a trade is looked at again, as the "Review moments" list shows them.
 * `replay`: what one fixed answer, given every time at that moment, did against leaving the
 * trade alone in the full replay of 2018-2024 (intraday London open on four instruments, swing
 * on three pairs). None of the twenty comparisons passed its test and none was shown to be
 * harmful, so the figures say how often an answer there has to be right, not what to choose.
 */
export interface ReviewMoment {
  id: string;
  label: string;
  /** when it fires */
  when: string;
  /** what the replay said about a fixed answer there; absent = not replayed */
  replay?: string;
  /** a waiting order's moment that the measured record answers without the AI */
  record?: boolean;
}

export const POSITION_MOMENTS: readonly ReviewMoment[] = [
  {
    id: 'near_stop',
    label: 'Near the stop',
    when: '0.3R from its first stop, while that stop has not been moved.',
    replay:
      'Closing every time: −55.9R intraday, −3.9R swing. It pays only when it is right in 89% / 87% of the trades.',
  },
  {
    id: 'weekend',
    label: 'Before the weekend',
    when: 'Friday from 16:00 New York, before the close of the week.',
  },
  {
    id: 'day_end',
    label: 'Day end',
    when: 'An intraday trade still open at 16:30 New York, before the rollover hour.',
  },
  {
    id: 'near_target',
    label: 'Near the target',
    when: '80% of the way to its target.',
  },
  {
    id: 'gave_back',
    label: 'Gave back half',
    when: 'It showed +0.6R or more and has given back half of its best.',
    replay:
      'Closing every time: −54.0R intraday, +1.5R swing (needs 64% / 61% right). Tightening: −11.5R / +0.6R (needs 68% / 67%).',
  },
  {
    id: 'profit_1r',
    label: '+1R shown',
    when: 'The first time it shows +1R; the lock at entry +0.1R has gone in.',
    replay:
      'Tightening every time: −17.3R intraday, +1.6R swing (needs 56% / 58% right). To half of the profit: −4.5R / +20.6R (needs 64% / 68%).',
  },
  {
    id: 'stalled',
    label: 'Stalled',
    when: 'Six hours (intraday) or three days (swing) without +1R.',
  },
  {
    id: 'opposite_signal',
    label: 'Other side proposed',
    when: 'The rule has just proposed the other side on the same instrument.',
    replay:
      'One trade in 100 comes to it (24 intraday, 12 swing in seven years): too few to say.',
  },
];

export const ORDER_MOMENTS: readonly ReviewMoment[] = [
  {
    id: 'out_of_reach',
    label: 'Out of reach',
    when: 'A swing limit order the price has left a full stop distance or more behind, an hour or more after its setup was found.',
    replay:
      'Of 560 such setups 4 filled later, and those lost 2.97R together. Without the AI this record cancels the order.',
    record: true,
  },
  {
    id: 'target_first',
    label: 'Target first',
    when: 'The market reached the target of the order without filling it.',
  },
  {
    id: 'about_to_fill',
    label: 'About to fill',
    when: 'The price is within a quarter of the stop distance of an order an hour old or more.',
  },
  {
    id: 'session_change',
    label: 'New session',
    when: 'The order was set in one session and still waits in the next.',
  },
];

/** the AI confidence from which an answer is applied; 0 = any */
export const REVIEW_CONFIDENCE_CHOICES: readonly number[] = [0, 5, 6, 7, 8, 9];
/** the room a stop moved by a review keeps from the price, in R */
export const REVIEW_STOP_GAP_CHOICES: readonly number[] = [
  0.25, 0.5, 0.75, 1, 1.5, 2,
];
