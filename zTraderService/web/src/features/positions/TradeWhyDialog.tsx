import CloseIcon from '@mui/icons-material/Close';
import Box from '@mui/material/Box';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { dashboardApi } from '../../api/dashboard';
import { qk } from '../../api/queryKeys';
import type { CancelledOrder, LedgerTrade, TradeWhy } from '../../api/types';
import { RouterMuiLink } from '../../components/RouterMuiLink';
import { ErrorState, LoadingState } from '../../components/States';
import { fmtP, usd } from '../../lib/format';
import { archiveParams } from '../archive/archiveSearch';
import {
  cancelBrief,
  guardLabel,
  reviewOutcome,
  reviewResult,
  settingLabel,
  show,
  triggerLabel,
} from './tradeWhyText';

type Line = [label: string, value: ReactNode];

const CLOSED_BY: Record<string, string> = {
  TP: 'Its take-profit',
  SL: 'Its stop-loss',
  TIME: 'The bot, at its time exit',
  REVIEW: 'A trade review (a trigger fired and the AI chose to close)',
  MANUAL: 'A market close (dashboard, bot or broker app)',
};

/** a titled block of "label | value" lines; lines without a value are left out, an empty block too */
function Block({
  title,
  lines,
  note,
}: {
  title: string;
  lines: (Line | null)[];
  note?: string;
}) {
  const shown = lines.filter(
    (l): l is Line => !!l && l[1] !== null && l[1] !== undefined && l[1] !== '',
  );
  if (!shown.length && !note) return null;
  return (
    <Box component="section" aria-label={title}>
      <Box
        component="h3"
        sx={{
          m: 0,
          mb: 0.75,
          fontSize: 13.5,
          fontWeight: 700,
          color: 'primary.main',
        }}
      >
        {title}
      </Box>
      {note ? <Box sx={{ color: 'text.secondary' }}>{note}</Box> : null}
      {shown.length ? (
        <Box
          component="dl"
          sx={{
            m: 0,
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', sm: '190px minmax(0, 1fr)' },
            columnGap: 2,
            rowGap: 0.5,
          }}
        >
          {shown.map(([label, value]) => (
            <Box key={label} sx={{ display: 'contents' }}>
              <Box component="dt" sx={{ color: 'text.secondary' }}>
                {label}
              </Box>
              <Box
                component="dd"
                sx={{ m: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {value}
              </Box>
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  );
}

/**
 * `trade`: a position of the ledger. `order`: a waiting order the bot cancelled before it filled,
 * which no position leads to. One of the two.
 */
function Body({
  trade,
  order,
  why,
}: {
  trade?: LedgerTrade;
  order?: CancelledOrder;
  why: TradeWhy;
}) {
  const digits = trade?.digits ?? order?.digits ?? 5;
  const px = (v: number | null | undefined) =>
    v == null ? null : fmtP(v, digits);
  const at = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleString('en-GB', { hour12: false }) : null;
  const cancel = order ? cancelBrief(order.reason) : null;
  // what became of the order, from the list: shown even when the record of why it was sent is gone
  const went = order ? (
    <Block
      title="How it went"
      lines={[
        ['Sent', at(order.sentAt)],
        [
          'Waited at',
          order.entry == null
            ? null
            : `${fmtP(order.entry, digits)}${order.orderType ? ` (${order.orderType.toLowerCase()} order)` : ''}`,
        ],
        ['Stop', px(order.stopLoss)],
        ['Target', px(order.takeProfit)],
        ['Cancelled', at(order.cancelledAt) ?? 'The time was not stored'],
        [
          'Cancelled by',
          cancel?.review
            ? 'A trade review'
            : 'The bot (the rule, the wait or the loop: see the reason)',
        ],
        ['Why it was cancelled', cancel?.text],
        [
          'Result',
          'It never filled: no position was opened, nothing was won or lost',
        ],
      ]}
    />
  ) : null;
  if (!why.recorded)
    return (
      <>
        {went}
        <Box sx={{ color: 'text.secondary' }}>
          {order
            ? 'The bot has no record of why this order was sent. Nothing more about it can be shown.'
            : 'The bot has no record of an order behind this position: it was opened by hand, by another program, or before records were kept. Nothing about its reason can be shown.'}
        </Box>
      </>
    );
  const d = why.decided;
  const bar = why.settings.risk?.min_confidence;
  const closed = trade?.status === 'CLOSED';
  // what happened after the order went out: every time a trigger fired and the AI was asked
  const reviews = why.reviews ?? [];
  return (
    <>
      {went}
      {trade ? (
        <Block
          title="How it went"
          lines={[
            ['Opened', at(trade.openedAt)],
            ['Filled at', px(trade.entry)],
            [closed ? 'Stop at the close' : 'Stop now', px(trade.stopLoss)],
            ['Target', px(trade.takeProfit)],
            ['Closed', closed ? at(trade.closedAt) : 'Still open'],
            ['Closed at', closed ? px(trade.closePrice) : null],
            [
              'Closed by',
              closed
                ? (CLOSED_BY[trade.closeReason ?? ''] ?? 'Not known')
                : null,
            ],
            [
              'Result',
              closed
                ? `${usd(trade.netUsd)} net (gross ${usd(trade.grossUsd)}, commission ${usd(trade.commissionUsd)}, swap ${usd(trade.swapUsd)})`
                : null,
            ],
          ]}
        />
      ) : null}
      {reviews.map((v, i) => (
        <Block
          key={`${v.at ?? ''}-${String(i)}`}
          title={`Trade review ${String(i + 1)} of ${String(reviews.length)}${v.kind === 'order' ? ' (while the order waited)' : ''}`}
          lines={[
            ['Asked at', at(v.at)],
            ['Trigger that fired', triggerLabel(v.trigger)],
            ['Asked because', v.why],
            ['Price then', px(v.price)],
            ['Open result then', reviewResult(v)],
            ['Stop then', px(v.stop)],
            ['Target then', px(v.target)],
            [
              v.by === 'record'
                ? 'The answer of the record'
                : "The AI's answer",
              v.action
                ? `${v.action}${v.action === 'TIGHTEN' && v.new_stop != null ? ` the stop to ${fmtP(v.new_stop, digits)}` : ''}${v.confidence == null ? '' : ` (its confidence ${String(v.confidence)} of 10)`}`
                : null,
            ],
            [
              v.by === 'record' ? 'The measured reason' : "The AI's reason",
              v.reason,
            ],
            ['What was done', reviewOutcome(v)],
          ]}
        />
      ))}
      {closed && trade.closeReason === 'REVIEW' && !reviews.length ? (
        <Block
          title="Trade review"
          lines={[]}
          note="The record of the review that closed this trade is not stored with its order: the trigger and the AI's reason are in the activity feed and the Telegram notice of that moment."
        />
      ) : null}
      <Block
        title={order ? 'Why it was sent' : 'Why it was opened'}
        lines={[
          ['Rule that fired', d.playbook],
          [
            'Score',
            d.confidence == null
              ? null
              : `${d.confidence} of 8${typeof bar === 'number' ? ` (the bar was ${bar})` : ''}`,
          ],
          [
            'Proposed by',
            why.engine === 'ai'
              ? 'The AI'
              : why.engine === 'ta'
                ? 'The rules (technical analysis)'
                : why.engine,
          ],
          ['Reason', d.reason],
          ['What the analysis saw', d.summary],
          ['Void if', d.invalidation],
        ]}
      />
      <Block
        title="What was sent"
        lines={[
          ['Mode', why.mode?.toLowerCase() ?? trade?.mode ?? order?.mode],
          [
            'Intraday session',
            why.session
              ? `${why.session.name}: entries ${why.session.entries}, breaks the ${why.session.range}`
              : null,
          ],
          ['Order', why.order_type],
          ['Entry', px(d.entry)],
          ['Stop', px(d.sl)],
          ['Target', px(d.tp)],
          ['Reward to risk', d.rr == null ? null : `${d.rr} : 1`],
          [
            'Sent at',
            why.sent_at
              ? new Date(why.sent_at).toLocaleString('en-GB', { hour12: false })
              : null,
          ],
        ]}
      />
      {why.rule ? (
        <Block
          title="The rule's own proposal, before the AI looked"
          lines={[
            ['Order', why.rule.order_type],
            ['Entry', px(why.rule.entry)],
            ['Stop', px(why.rule.sl)],
            ['Target', px(why.rule.tp)],
            ['Size', why.rule.size],
            [
              'Score',
              why.rule.confidence == null
                ? null
                : `${why.rule.confidence} of 8`,
            ],
            ['Reason', why.rule.reason],
          ]}
        />
      ) : null}
      {why.ai ? (
        <Block
          title="The AI's answer"
          lines={[
            [
              'Verdict',
              why.ai.verdict
                ? `${why.ai.verdict}${why.ai.veto_reason && why.ai.veto_reason !== 'none' ? ` (${why.ai.veto_reason})` : ''}`
                : null,
            ],
            [
              'Its confidence',
              why.ai.confidence == null ? null : `${why.ai.confidence} of 10`,
            ],
            ['Size it allowed', why.ai.size],
            ['Reason', why.ai.reason],
            ['Risk it named', why.ai.risk_note],
            ['Levels it used', why.ai.key_levels],
            ['News risk', why.ai.news_risk],
          ]}
        />
      ) : (
        <Block
          title="The AI's answer"
          lines={[]}
          note={`The AI was not asked about this ${order ? 'order' : 'trade'}: the rules decided alone.`}
        />
      )}
      {why.sizing ? (
        <Block
          title="How the lot was worked out"
          lines={[
            [
              'Money at the stop',
              why.sizing.risk_usd == null ? null : usd(why.sizing.risk_usd),
            ],
            [
              'Size',
              why.sizing.size && why.sizing.effective_size
                ? why.sizing.size === why.sizing.effective_size
                  ? why.sizing.size
                  : `${why.sizing.size}, sent as ${why.sizing.effective_size}`
                : (why.sizing.effective_size ?? why.sizing.size),
            ],
            ['Stop distance', px(why.sizing.sl_distance)],
            [
              'Lot',
              why.sizing.lots == null
                ? null
                : `${why.sizing.lots.toFixed(2)}${why.sizing.raw_lots == null ? '' : ` (worked out as ${why.sizing.raw_lots.toFixed(4)})`}`,
            ],
            [
              'Lot cap',
              why.sizing.max_lot == null ? null : String(why.sizing.max_lot),
            ],
          ]}
        />
      ) : null}
      {why.guards ? (
        <Block
          title="What the guards read in that round"
          lines={Object.entries(why.guards).map(([k, v]): Line => [
            guardLabel(k),
            show(v),
          ])}
        />
      ) : null}
      <Block
        title="Settings of that round"
        lines={[
          ['Risk profile', why.settings.risk_profile],
          ['AI mode', why.settings.ai_mode],
          ['AI model', why.settings.ai_model],
          ['AI strictness', why.settings.ai_strictness],
          ...Object.entries(why.settings.risk ?? {}).map(([k, v]): Line => [
            settingLabel(k),
            show(v),
          ]),
          ['Build', why.settings.app_version],
          ['Configuration id', why.settings.config_hash],
        ]}
      />
      {why.archive_file ? (
        <Box>
          <RouterMuiLink
            to="/archive/$mode/$file"
            params={archiveParams(why.archive_file.replace(/^archive\//, ''))}
          >
            Open the whole round: the bars and indicators it was decided on
          </RouterMuiLink>
        </Box>
      ) : null}
    </>
  );
}

/** the frame of both dialogs: a title, a close button, and the body once it is loaded */
function WhyDialog({
  title,
  q,
  children,
  onClose,
}: {
  title: string;
  q: {
    isPending: boolean;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  };
  children: () => ReactNode;
  onClose: () => void;
}) {
  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="md"
      fullWidth
      aria-labelledby="trade-why-title"
    >
      <DialogTitle
        id="trade-why-heading"
        sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}
      >
        <Box
          component="span"
          id="trade-why-title"
          sx={{ flex: 1, minWidth: 0 }}
        >
          {title}
        </Box>
        <IconButton
          aria-label="Close"
          onClick={onClose}
          sx={{ flexShrink: 0, width: 36, height: 36 }}
        >
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent
        dividers
        sx={{ display: 'grid', gap: 2.5, fontSize: 13, lineHeight: 1.6 }}
      >
        {q.isPending ? (
          <LoadingState />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          children()
        )}
      </DialogContent>
    </Dialog>
  );
}

/** everything the bot stored when it sent the order behind this position */
export function TradeWhyDialog({
  trade,
  onClose,
}: {
  trade: LedgerTrade;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: qk.dashboard.tradeWhy(trade.positionId),
    queryFn: ({ signal }) => dashboardApi.tradeWhy(trade.positionId, signal),
    // what was stored when the order went out does not change
    staleTime: Infinity,
  });
  return (
    <WhyDialog
      title={`Why this trade · ${trade.symbol} ${trade.side} ${trade.lots.toFixed(2)}`}
      q={q}
      onClose={onClose}
    >
      {() => (q.data ? <Body trade={trade} why={q.data} /> : null)}
    </WhyDialog>
  );
}

/**
 * The same for a waiting order the bot cancelled before it filled: why it was cancelled (from the
 * list), every trade review of it while it waited, and everything stored when it was sent.
 */
export function OrderWhyDialog({
  order,
  onClose,
}: {
  order: CancelledOrder;
  onClose: () => void;
}) {
  const q = useQuery({
    queryKey: qk.dashboard.orderWhy(order.orderUuid),
    queryFn: ({ signal }) => dashboardApi.orderWhy(order.orderUuid, signal),
    staleTime: Infinity,
  });
  return (
    <WhyDialog
      title={`Why this order was cancelled · ${order.symbol} ${order.side} ${order.lots.toFixed(2)}`}
      q={q}
      onClose={onClose}
    >
      {() => (q.data ? <Body order={order} why={q.data} /> : null)}
    </WhyDialog>
  );
}
