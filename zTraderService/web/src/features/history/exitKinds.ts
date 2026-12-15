import type { TradeRow } from '../../api/types';

/** the Exit column of the analytics: what is shown for each kind of close, and what it means */
export const EXIT: Record<
  TradeRow['exit_kind'],
  { label: string; hint: string }
> = {
  SL: { label: 'SL', hint: 'At the stop it was opened with' },
  TP: { label: 'TP', hint: 'At its target' },
  TIME: { label: 'TIME', hint: 'The bot closed it at its time exit' },
  REVIEW: { label: 'REVIEW', hint: 'A trade review closed it' },
  LOCK: {
    label: 'LOCK',
    hint: 'It reached +1R, the stop went to entry +0.1R, and the price came back to it',
  },
  TRAIL: {
    label: 'TRAIL',
    hint: 'At the stop that follows 0.75R behind the price from +1.5R',
  },
  TIGHTENED: {
    label: 'REVIEW SL',
    hint: 'At a stop a trade review had moved closer',
  },
  MOVED: {
    label: 'MOVED SL',
    hint: 'At a stop that was moved after the entry; the records do not say by what',
  },
  MANUAL: {
    label: 'MANUAL',
    hint: 'A market close the bot did not ask for: the dashboard, the broker’s app or "Close all"',
  },
  other: {
    label: 'other',
    hint: 'Not at its first stop or target, and the trade ledger has no closing order for it (it closed while the service was not connected): what closed it is not known',
  },
  'n/a': {
    label: 'n/a',
    hint: 'No order record of the bot for it, or one without a stop and a target',
  },
};
