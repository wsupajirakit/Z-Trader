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
