import type { AiMode, AiStrictness, TradeReviewMode } from '../../api/types';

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
      "The AI is asked at each trigger and its answer is recorded and sent to Telegram. Nothing is changed. Each review is one AI call: it has its own cap a day and counts in the month's AI calls, not the day's.",
  },
  {
    id: 'act',
    label: 'Act',
    detail:
      "The AI is asked at each trigger and its answer is applied. It can only take risk off: move a stop closer, close a position, cancel a waiting order. Triggers, open position: +1R shown, 80% of the way to the target, half of the best open profit given back, 0.3R from the first stop, six hours without +1R (intraday), 16:30 New York before the rollover hour, Friday before the close, the rule proposing the other side. Waiting order: about to fill after an hour or more, a new session, the market at its target first. The lock at +1R and the trail run first and never wait for the answer. Each review is one AI call: it has its own cap a day and counts in the month's AI calls, not the day's. Unmeasured: its effect on the result is not known.",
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
