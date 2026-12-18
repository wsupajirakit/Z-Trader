import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { errorMessage } from '../common/utils/errors';
import { CtraderService } from '../ctrader/ctrader.service';
import { CtraderIdentityService } from '../ctrader/ctrader-identity.service';
import { INSTRUMENTS, isInstrumentKey } from '../gold/domain/instruments';
import { GoldInstrumentService } from '../gold/gold-instrument.service';
import { Order, OrderDocument } from '../orders/schemas/order.schema';
import type { CtDeal, CtDealList, CtExecutionEvent, CtOrder, CtPosition, CtReconcile } from './ctrader-payloads';
import { isBuy, isClosed, num } from './ctrader-payloads';
import { CloseReason, Trade, TradeDocument } from './schemas/trade.schema';
import { GoldActivityService } from '../gold/records/gold-activity.service';
import { closeLine, openLine, type JournalOrder, type JournalTrade } from './trade-journal';
import { tradeWhy, tradeWhyBrief, type TradeWhy, type TradeWhyBrief } from './trade-why';
import { ledgerStats } from './ledger-stats';
import { buildInfo } from '../common/build-info';
import {
    EXPORT_MAX_ROWS,
    buildTradeExport,
    exportedCancelledOrder,
    exportedTrade,
    type ExportFilter,
    type ExportTradeRow,
    type TradeExport,
} from './trade-export';

/** ProtoOAExecutionType ORDER_FILLED (3) and ORDER_PARTIAL_FILL (11), by name or number */
const FILL_EVENTS = new Set<unknown>(['ORDER_FILLED', 'ORDER_PARTIAL_FILL', 3, 11]);
/** ProtoOADealStatus FILLED (2) and PARTIALLY_FILLED (3) */
const FILLED = new Set<unknown>(['FILLED', 'PARTIALLY_FILLED', 2, 3]);

const RECONCILE_MS = 60_000;
const FIRST_RECONCILE_MS = 10_000;
const WEEK_MS = 7 * 86_400_000;
/** an empty ledger is filled from this far back once; later starts only look one week back */
const FIRST_BACKFILL_DAYS = 90;

export interface TradeListQuery {
    status?: 'open' | 'closed' | 'all';
    limit?: number;
    /** openedAt cursor (ms): rows opened strictly before it */
    before?: number;
    /** a range of opening times (ms): opened at or after `from`, and before `to`; the totals are of the range */
    from?: number;
    to?: number;
    /** with status "all": also the bot's waiting orders that were cancelled before they filled */
    cancelled?: boolean;
    /** only these instruments: the rows, the totals, the figures and the cancelled orders are of them */
    symbols?: string[];
}

/**
 * A waiting order of the bot that was cancelled before it filled: no position, so no row in the
 * ledger. Read from the order record the bot wrote (what was sent, when, and why it was cancelled).
 */
export interface CancelledOrder {
    orderUuid: string;
    /** the broker's id of the order; null = the broker never confirmed it */
    orderId: number | null;
    symbol: string;
    digits: number;
    side: 'BUY' | 'SELL';
    lots: number;
    /** LIMIT or STOP */
    orderType: string | null;
    /** the price it waited at */
    entry: number | null;
    stopLoss: number | null;
    takeProfit: number | null;
    sentAt: string;
    /** null = cancelled before the time was kept on the record and nothing else dates it */
    cancelledAt: string | null;
    mode: string | null;
    /** why the bot cancelled it, in its words; null = not stored */
    reason: string | null;
    /** why it was sent, in short */
    why: TradeWhyBrief | null;
}

/** the fields of an order record the trade list reads */
const ORDER_BRIEF = {
    uuid: 1,
    playbookRef: 1,
    confidence: 1,
    reason: 1,
    'context.ai_answer.verdict': 1,
    'context.guards.intraday_session': 1,
    reviews: 1,
} as const;

/** an order the bot cancelled before it filled: never a position */
const CANCELLED_UNFILLED = { status: 'CANCELLED', positionId: null } as const;

function cancelledOrder(o: Record<string, unknown>): CancelledOrder {
    const symbol = typeof o.symbol === 'string' ? o.symbol : '';
    const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : typeof v === 'string' && v ? v : null);
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    return {
        orderUuid: typeof o.uuid === 'string' ? o.uuid : '',
        orderId: n(o.orderId),
        symbol,
        digits: isInstrumentKey(symbol) ? INSTRUMENTS[symbol].digits : 5,
        side: o.side === 'BUY' ? 'BUY' : 'SELL',
        lots: n(o.volume) ?? 0,
        orderType: typeof o.orderType === 'string' ? o.orderType : null,
        entry: n(o.price),
        stopLoss: n(o.stopLoss),
        takeProfit: n(o.takeProfit),
        sentAt: iso(o.createdAt) ?? new Date(0).toISOString(),
        // records from before the time was kept: the cancel was the last change of the record
        cancelledAt: iso(o.cancelledAt) ?? iso(o.updatedAt),
        mode: typeof o.mode === 'string' ? o.mode : null,
        reason: typeof o.cancelReason === 'string' && o.cancelReason ? o.cancelReason : null,
        why: tradeWhyBrief(o),
    };
}

/**
 * The trade ledger. cTrader pushes an execution event when an order fills and when a position
 * closes (take-profit, stop-loss or a market close); each event updates one row at once, so the
 * history needs no polling. Every minute one reconcile request refreshes stop/target levels and
 * closes rows whose position vanished while the service was not listening (their closing deals
 * are read back), and the first start imports the recent deal history.
 */
@Injectable()
export class TradesService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(TradesService.name);
    private timer?: NodeJS.Timeout;
    private backfilled = false;

    constructor(
        @InjectModel(Trade.name) private readonly trades: Model<TradeDocument>,
        @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
        private readonly ctrader: CtraderService,
        private readonly instruments: GoldInstrumentService,
        @Optional() private readonly activity?: GoldActivityService,
        /** absent (a service built by hand in a test) = the account of the environment, as before */
        @Optional() private readonly identity?: CtraderIdentityService,
    ) {}

    /**
     * The ledger of the account the service signs in with, and of no other. Rows and order records
     * of the account of the environment carry no `account` field; those of an account saved in the
     * app carry its key. Without this, after a change of account the open rows of the old one would
     * look like positions that vanished, and the totals would add two accounts together.
     * ("No such field" and not `account: null`: an upsert copies an equality from its filter into
     * the row it inserts, and the rows of the environment stay as they always were.)
     */
    private get own(): { account: string | { $exists: false } } {
        return { account: this.identity?.scope ?? { $exists: false } };
    }

    /** what a new row is stamped with: nothing for the account of the environment */
    private get stamp(): { account?: string } {
        const account = this.identity?.scope ?? null;
        return account ? { account } : {};
    }

    /**
     * A position id that another account's row already holds (the index on positionId is unique
     * across accounts; ids are unique at one broker server only): the row is left alone and the
     * position goes unrecorded, said once per position. Trading is not affected.
     */
    private collided = new Set<number>();
    private collision(positionId: number, err: unknown): boolean {
        if ((err as { code?: number } | null)?.code !== 11000) return false;
        if (!this.collided.has(positionId)) {
            this.collided.add(positionId);
            this.logger.error(
                `Trade ledger: position ${positionId} is not recorded: a trade of another account already has this id`,
            );
        }
        return true;
    }

    onModuleInit() {
        // the first pass soon after start (cTrader authorises within seconds), then once a minute
        setTimeout(() => void this.reconcile(), FIRST_RECONCILE_MS).unref();
        this.timer = setInterval(() => void this.reconcile(), RECONCILE_MS);
        this.timer.unref();
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
    }

    // ---------------- events (real time) ----------------

    @OnEvent('ctrader.execution')
    async onExecution(e: CtExecutionEvent) {
        const deal = e?.deal;
        if (!deal || !FILL_EVENTS.has(e.executionType)) return;
        try {
            // a live event: the trade journal gets its line (history read back later does not)
            if (deal.closePositionDetail)
                await this.recordClose(deal, e.order ?? null, isClosed(e.position?.positionStatus), true);
            else await this.recordOpen(deal, e.position, true, e.order?.clientOrderId);
        } catch (err) {
            this.logger.error(`Trade ledger: could not record deal ${num(deal.dealId)}: ${errorMessage(err)}`);
        }
    }

    /**
     * A position of a symbol the bot has no profile for (opened by hand, or by another program on
     * the same account) is booked under the broker's id, "#3", because its name is not known at
     * the moment of the fill. nameUnnamed() gives such rows the broker's own name afterwards.
     */
    private unnamed = true; // the first pass looks once: rows of an earlier run may wait for a name

    private profile(symbolId: number) {
        const p = this.instruments.profileBySymbolId(symbolId);
        if (!p) this.unnamed = true;
        return {
            symbol: p?.key ?? `#${symbolId}`,
            digits: p?.digits ?? 5,
            // cTrader volume is in hundredths of a unit
            lots: (volume: number) => volume / ((p?.unitsPerLot ?? 100_000) * 100),
            pip: p?.pip ?? 0.0001,
        };
    }

    /**
     * The bot's order behind a position. The order record gets its positionId from the same fill
     * event, possibly a moment later: the id the order was sent with (the record's uuid) finds it
     * either way.
     */
    private async linkOrder(positionId: number, clientOrderId?: string) {
        const o =
            (await this.orders
                .findOne({ positionId, ...this.own })
                .lean()
                .exec()) ?? (clientOrderId ? await this.orders.findOne({ uuid: clientOrderId }).lean().exec() : null);
        return o ? { orderUuid: o.uuid, mode: o.mode, strategy: o.strategy } : {};
    }

    /** one journal line for a trade that just opened or closed: service log and activity feed */
    private async journal(kind: 'open' | 'close', t: JournalTrade & { orderUuid?: string }, pip: number) {
        try {
            const sel = {
                playbookRef: 1,
                stopLoss: 1,
                takeProfit: 1,
                'context.guards.intraday_session': 1,
                reviewClose: 1,
            };
            const rec =
                (t.orderUuid ? await this.orders.findOne({ uuid: t.orderUuid }, sel).lean().exec() : null) ??
                (await this.orders
                    .findOne({ positionId: t.positionId, ...this.own }, sel)
                    .lean()
                    .exec());
            const ctx = rec?.context as { guards?: { intraday_session?: unknown } } | undefined;
            const session = ctx?.guards?.intraday_session;
            const order: JournalOrder | null = rec
                ? {
                      playbook: rec.playbookRef ?? null,
                      sl: typeof rec.stopLoss === 'number' ? rec.stopLoss : null,
                      tp: typeof rec.takeProfit === 'number' ? rec.takeProfit : null,
                      session: typeof session === 'string' ? session : null,
                      // written by the trade manager before it closes, so it is here when the close arrives
                      review: rec.reviewClose ?? null,
                  }
                : null;
            const line = kind === 'open' ? openLine(t, order, pip) : closeLine(t, order, pip);
            this.logger.log(`Trade journal: ${line}`);
            this.activity?.push(kind === 'open' ? 'ok' : (t.netUsd ?? 0) >= 0 ? 'ok' : 'warn', line, t.mode ?? null);
        } catch (err) {
            this.logger.warn(
                `Trade journal: could not write the ${kind} line of ${t.positionId}: ${errorMessage(err)}`,
            );
        }
    }

    /**
     * The bot closed this position itself at its time exit: its order record carries the moment it
     * asked (timeExitAt), and the close followed within two minutes. Read from the record because
     * a market close by the bot looks exactly like a close by hand in the broker's event.
     */
    private async closedByBot(positionId: number, closedAt: Date): Promise<'TIME' | 'REVIEW' | null> {
        const o = await this.orders
            .findOne({ positionId, ...this.own }, { timeExitAt: 1, reviewCloseAt: 1 })
            .lean()
            .exec();
        const followed = (at: Date | undefined) => {
            const asked = at ? new Date(at).getTime() : 0;
            const dt = closedAt.getTime() - asked;
            return asked > 0 && dt >= -5_000 && dt <= 120_000;
        };
        // a trade review that closed the position (reviewCloseAt) is told apart from the time exit the same way
        return followed(o?.timeExitAt) ? 'TIME' : followed(o?.reviewCloseAt) ? 'REVIEW' : null;
    }

    /** an opening fill: the position now exists and runs */
    async recordOpen(deal: CtDeal, position?: CtPosition, announce = false, clientOrderId?: string) {
        const positionId = num(deal.positionId);
        const symbolId = num(deal.symbolId);
        const prof = this.profile(symbolId);
        const levels = {
            ...(position?.stopLoss ? { stopLoss: num(position.stopLoss) } : {}),
            ...(position?.takeProfit ? { takeProfit: num(position.takeProfit) } : {}),
        };
        const res = await this.trades.updateOne(
            { positionId, ...this.own },
            {
                $setOnInsert: {
                    positionId,
                    ...this.stamp,
                    symbolId,
                    symbol: prof.symbol,
                    digits: prof.digits,
                    side: isBuy(deal.tradeSide) ? 'BUY' : 'SELL',
                    lots: prof.lots(num(deal.filledVolume ?? deal.volume)),
                    entry: num(position?.price ?? deal.executionPrice),
                    openedAt: new Date(num(deal.executionTimestamp) || Date.now()),
                    status: 'OPEN',
                    ...(await this.linkOrder(positionId, clientOrderId)),
                },
                ...(Object.keys(levels).length ? { $set: levels } : {}),
            },
            { upsert: true },
        );
        // the first fill of the position only: a second partial fill is the same trade
        if (announce && res.upsertedCount) {
            const row = await this.trades
                .findOne({ positionId, ...this.own })
                .lean()
                .exec();
            if (row) await this.journal('open', row, prof.pip);
        }
    }

    /**
     * a closing fill: books the broker's money figures once per closing deal; the row closes when
     * the position is fully closed
     */
    async recordClose(deal: CtDeal, order: CtOrder | null, fullyClosed: boolean, announce = false) {
        const d = deal.closePositionDetail!;
        const scale = 10 ** num(d.moneyDigits ?? deal.moneyDigits ?? 2);
        const gross = num(d.grossProfit) / scale;
        const commission = num(d.commission) / scale;
        const swap = num(d.swap) / scale;
        const dealId = num(deal.dealId);
        const positionId = num(deal.positionId);
        const symbolId = num(deal.symbolId);
        const prof = this.profile(symbolId);
        const closedLots = prof.lots(num(d.closedVolume ?? deal.filledVolume));
        const closePrice = num(deal.executionPrice);
        const closedAt = new Date(num(deal.executionTimestamp) || Date.now());
        const reason = (await this.closedByBot(positionId, closedAt)) ?? closeReason(order, closePrice);
        // the opening fill may predate the ledger: create the row from what the closing deal knows
        await this.trades.updateOne(
            { positionId, ...this.own },
            {
                $setOnInsert: {
                    positionId,
                    ...this.stamp,
                    symbolId,
                    symbol: prof.symbol,
                    digits: prof.digits,
                    // the closing deal trades against the position
                    side: isBuy(deal.tradeSide) ? 'SELL' : 'BUY',
                    lots: closedLots,
                    entry: num(d.entryPrice),
                    openedAt: closedAt,
                    status: 'OPEN',
                    ...(await this.linkOrder(positionId)),
                },
            },
            { upsert: true },
        );
        const booked = await this.trades
            .findOneAndUpdate(
                { positionId, ...this.own, closeDealIds: { $ne: dealId } },
                {
                    $inc: {
                        closedLots,
                        grossUsd: gross,
                        commissionUsd: commission,
                        swapUsd: swap,
                        netUsd: gross + commission + swap,
                    },
                    $push: { closeDealIds: dealId },
                    $set: { closePrice, closedAt, ...(reason ? { closeReason: reason } : {}) },
                },
                { returnDocument: 'after' },
            )
            .lean()
            .exec();
        if (booked && (fullyClosed || booked.closedLots >= booked.lots - 1e-9)) {
            await this.trades.updateOne({ positionId, ...this.own }, { $set: { status: 'CLOSED' } });
            // booked is this deal counted for the first time: the line is written once
            if (announce) await this.journal('close', booked, prof.pip);
        }
    }

    // ---------------- reconcile (one request a minute) ----------------

    async reconcile() {
        if (!this.ctrader.isAuthorized) return;
        try {
            if (!this.backfilled) await this.backfill();
            const res = (await this.ctrader.getPositions()) as CtReconcile | null;
            const live = new Map<number, CtPosition>((res?.position ?? []).map((p) => [num(p.positionId), p]));
            for (const [positionId, p] of live) {
                const symbolId = num(p.tradeData?.symbolId);
                const prof = this.profile(symbolId);
                await this.trades
                    .updateOne(
                        { positionId, ...this.own },
                        {
                            $setOnInsert: {
                                positionId,
                                ...this.stamp,
                                symbolId,
                                symbol: prof.symbol,
                                digits: prof.digits,
                                side: isBuy(p.tradeData?.tradeSide) ? 'BUY' : 'SELL',
                                lots: prof.lots(num(p.tradeData?.volume)),
                                entry: num(p.price),
                                openedAt: new Date(num(p.tradeData?.openTimestamp) || Date.now()),
                                status: 'OPEN',
                                ...(await this.linkOrder(positionId)),
                            },
                            $set: {
                                ...(p.stopLoss ? { stopLoss: num(p.stopLoss) } : {}),
                                ...(p.takeProfit ? { takeProfit: num(p.takeProfit) } : {}),
                            },
                        },
                        { upsert: true },
                    )
                    .catch((err: unknown) => {
                        if (!this.collision(positionId, err)) throw err;
                    });
            }
            const orphans = await this.trades
                .find({ status: 'OPEN', ...this.own, positionId: { $nin: [...live.keys()] } })
                .lean()
                .exec();
            if (orphans.length) {
                const from = Math.min(...orphans.map((o) => new Date(o.openedAt).getTime())) - 60_000;
                await this.importDeals(from, Date.now());
            }
            await this.nameUnnamed();
        } catch (err) {
            this.logger.warn(`Trade ledger reconcile failed: ${errorMessage(err)}`);
        }
    }

    /**
     * Rows booked under a broker id ("#3") get the broker's own name for that id ("EURJPY") and its
     * price decimals. Asked only while such rows may exist; a symbol the broker does not name stays
     * as it is and is asked again at the next pass.
     */
    private async nameUnnamed() {
        if (!this.unnamed) return;
        const ids = (await this.trades.distinct('symbolId', { symbol: /^#\d+$/, ...this.own }).exec()) as unknown[];
        let left = 0;
        for (const raw of ids) {
            const id = Number(raw);
            // a stand-in for the instruments in a test may not have the lookup
            const found = Number.isFinite(id) ? await this.instruments.brokerSymbol?.(id) : null;
            if (!found) {
                left++;
                continue;
            }
            const res = await this.trades.updateMany(
                { symbolId: id, symbol: `#${id}`, ...this.own },
                { $set: { symbol: found.name, ...(found.digits == null ? {} : { digits: found.digits }) } },
            );
            this.logger.log(
                `Trade ledger: symbol #${id} is ${found.name} at the broker: ${res.modifiedCount} trade(s) renamed`,
            );
        }
        this.unnamed = left > 0;
    }

    private async backfill() {
        // of this account: the first start on an account saved in the app fills its own ledger
        const scoped = typeof this.own.account === 'string';
        const empty =
            (scoped
                ? await this.trades.countDocuments(this.own).limit(1).exec()
                : await this.trades.estimatedDocumentCount().exec()) === 0;
        const days = empty ? FIRST_BACKFILL_DAYS : 7;
        await this.importDeals(Date.now() - days * 86_400_000, Date.now());
        this.backfilled = true;
        this.logger.log(`Trade ledger: imported the last ${days} days of deals`);
    }

    /** replays the account's deals of a period (opening fills first) into the ledger */
    private async importDeals(from: number, to: number) {
        const deals: CtDeal[] = [];
        for (let t = from; t < to; t += WEEK_MS) {
            const res = (await this.ctrader.getDealList(t, Math.min(t + WEEK_MS, to))) as CtDealList | null;
            deals.push(...(res?.deal ?? []));
        }
        deals.sort((a, b) => num(a.executionTimestamp) - num(b.executionTimestamp));
        for (const deal of deals) {
            if (!FILLED.has(deal.dealStatus ?? 'FILLED')) continue;
            try {
                if (deal.closePositionDetail) await this.recordClose(deal, null, false);
                else await this.recordOpen(deal);
            } catch (err) {
                // one position that cannot be booked does not stop the rest of the history
                if (!this.collision(num(deal.positionId), err)) throw err;
            }
        }
    }

    // ---------------- reads ----------------

    async list(q: TradeListQuery) {
        const filter: Record<string, unknown> = { ...this.own };
        if (q.status === 'open') filter.status = 'OPEN';
        if (q.status === 'closed') filter.status = 'CLOSED';
        // the range the caller asked for: it holds for the rows and for the totals
        const range: Record<string, Date> = {};
        if (q.from) range.$gte = new Date(q.from);
        if (q.to) range.$lt = new Date(q.to);
        // the page cursor is "opened before" as well: the earlier of it and the end of the range
        const opened = { ...range };
        if (q.before) opened.$lt = new Date(Math.min(q.before, q.to || q.before));
        if (Object.keys(opened).length) filter.openedAt = opened;
        // the instruments the caller asked for hold for everything below, like the range
        const picked = q.symbols?.length ? { $in: q.symbols } : null;
        const only = picked ? { symbol: picked } : {};
        if (picked) filter.symbol = picked;
        const scope = { ...this.own, ...(Object.keys(range).length ? { openedAt: range } : {}), ...only };
        const inRange = [{ $match: scope }];
        const limit = Math.max(1, Math.min(500, q.limit ?? 200));
        // waiting orders the bot cancelled before they filled, by the time they were sent: the same
        // range and the same cursor as the trades, so a page holds what happened in its stretch of time
        const withCancelled = !!q.cancelled && (q.status ?? 'all') === 'all';
        const sent = Object.keys(opened).length ? { createdAt: opened } : {};
        const sentInRange = Object.keys(range).length ? { createdAt: range } : {};
        const [found, totals, gone, goneCount, closedRows, tradedSymbols, cancelledSymbols] = await Promise.all([
            this.trades
                .find(filter, { _id: 0, __v: 0, closeDealIds: 0 })
                .sort({ openedAt: -1 })
                .limit(limit)
                .lean()
                .exec(),
            this.trades
                .aggregate<{ _id: null; closed: number; wins: number; net: number; gross: number; open: number }>([
                    ...inRange,
                    {
                        $group: {
                            _id: null,
                            closed: { $sum: { $cond: [{ $eq: ['$status', 'CLOSED'] }, 1, 0] } },
                            open: { $sum: { $cond: [{ $eq: ['$status', 'OPEN'] }, 1, 0] } },
                            wins: {
                                $sum: {
                                    $cond: [{ $and: [{ $eq: ['$status', 'CLOSED'] }, { $gt: ['$netUsd', 0] }] }, 1, 0],
                                },
                            },
                            net: { $sum: '$netUsd' },
                            gross: { $sum: '$grossUsd' },
                        },
                    },
                ])
                .exec(),
            withCancelled
                ? this.orders
                      .find(
                          { ...CANCELLED_UNFILLED, ...this.own, ...sent, ...only },
                          {
                              ...ORDER_BRIEF,
                              orderId: 1,
                              symbol: 1,
                              side: 1,
                              volume: 1,
                              orderType: 1,
                              price: 1,
                              stopLoss: 1,
                              takeProfit: 1,
                              mode: 1,
                              cancelReason: 1,
                              cancelledAt: 1,
                              createdAt: 1,
                              updatedAt: 1,
                          },
                      )
                      .sort({ createdAt: -1 })
                      .limit(limit)
                      .lean()
                      .exec()
                : Promise.resolve([]),
            withCancelled
                ? this.orders.countDocuments({ ...CANCELLED_UNFILLED, ...this.own, ...sentInRange, ...only }).exec()
                : Promise.resolve(0),
            // the figures of the log: every closed trade of the range and the instruments, not one page of them
            this.trades
                .find(
                    { ...scope, status: 'CLOSED' },
                    {
                        _id: 0,
                        symbol: 1,
                        side: 1,
                        lots: 1,
                        openedAt: 1,
                        closedAt: 1,
                        mode: 1,
                        closeReason: 1,
                        grossUsd: 1,
                        commissionUsd: 1,
                        swapUsd: 1,
                        netUsd: 1,
                    },
                )
                .lean()
                .exec(),
            // what there is to pick from: every instrument of the ledger, whatever the range and the picks
            this.trades.distinct('symbol', this.own).exec(),
            withCancelled
                ? this.orders.distinct('symbol', { ...CANCELLED_UNFILLED, ...this.own }).exec()
                : Promise.resolve([]),
        ]);
        // one page of both, newest first: the page is cut at `limit` rows, and the next one starts
        // before the time of its last row. Whatever of either kind is at or after that time is in
        // this page (each list was read `limit` deep), so nothing is skipped and nothing comes twice.
        const cancelledRows = (gone as Record<string, unknown>[]).map(cancelledOrder);
        const page = [
            ...found.map((r) => ({ at: new Date(r.openedAt).getTime(), trade: r, order: null })),
            ...cancelledRows.map((o) => ({ at: new Date(o.sentAt).getTime(), trade: null, order: o })),
        ]
            .sort((a, b) => b.at - a.at)
            .slice(0, limit);
        const rows = page.flatMap((x) => (x.trade ? [x.trade] : []));
        const more = found.length === limit || cancelledRows.length === limit;
        // why each was opened, in short, from the bot's order records: one read for the page
        const uuids = rows.map((r) => r.orderUuid).filter((u): u is string => !!u);
        const orders = uuids.length
            ? await this.orders
                  .find({ uuid: { $in: uuids } }, ORDER_BRIEF)
                  .lean()
                  .exec()
            : [];
        const briefOf = new Map(orders.map((o) => [o.uuid, tradeWhyBrief(o)]));
        const t = totals[0];
        return {
            trades: rows.map((r) => ({ ...r, why: (r.orderUuid ? briefOf.get(r.orderUuid) : null) ?? null })),
            ...(withCancelled ? { cancelled: page.flatMap((x) => (x.order ? [x.order] : [])) } : {}),
            summary: {
                open: t?.open ?? 0,
                closed: t?.closed ?? 0,
                wins: t?.wins ?? 0,
                net_usd: round2(t?.net ?? 0),
                gross_usd: round2(t?.gross ?? 0),
                ...(withCancelled ? { cancelled: goneCount } : {}),
            },
            // the same range and instruments as the totals; closed trades only
            stats: ledgerStats(closedRows),
            symbols: [...new Set([...tradedSymbols, ...(cancelledSymbols as unknown[])])]
                .filter((s): s is string => typeof s === 'string' && s !== '')
                .sort(),
            next_before: more && page.length ? page[page.length - 1].at : null,
        };
    }

    /**
     * Everything of a filter of the trade log, for an export: every trade opened in the range on the
     * picked instruments (not one page of them) with the order record behind it, the waiting orders
     * of the same filter that the bot cancelled before they filled, and the totals and figures the
     * trade log shows for that filter. Newest first; at most EXPORT_MAX_ROWS of each, and the
     * document says when it was cut.
     *
     * A fixed number of reads whatever the number of trades: the rows, one read of all their order
     * records, the cancelled orders, and the totals. The broker's raw payload of an order is not
     * read at all, and buildTradeExport() removes whatever else must not leave (trade-export.ts).
     */
    async exportData(f: ExportFilter, now = new Date()): Promise<TradeExport> {
        const range: Record<string, Date> = {};
        if (f.from) range.$gte = new Date(f.from);
        if (f.to) range.$lt = new Date(f.to);
        const picked = f.symbols?.length ? { symbol: { $in: f.symbols } } : {};
        const opened = Object.keys(range).length ? { openedAt: range } : {};
        const sent = Object.keys(range).length ? { createdAt: range } : {};
        const [rows, gone, totals] = await Promise.all([
            this.trades
                .find({ ...this.own, ...opened, ...picked }, { _id: 0, __v: 0, closeDealIds: 0, account: 0 })
                .sort({ openedAt: -1 })
                .limit(EXPORT_MAX_ROWS + 1)
                .lean()
                .exec() as Promise<ExportTradeRow[]>,
            this.orders
                .find({ ...CANCELLED_UNFILLED, ...this.own, ...sent, ...picked }, { rawResponse: 0 })
                .sort({ createdAt: -1 })
                .limit(EXPORT_MAX_ROWS + 1)
                .lean()
                .exec(),
            this.list({ from: f.from, to: f.to, symbols: f.symbols, limit: 1, cancelled: true }),
        ]);
        const trades = rows.slice(0, EXPORT_MAX_ROWS);
        const cancelled = gone.slice(0, EXPORT_MAX_ROWS);
        // the order records of the whole export in one read, by the id the order was sent with or by its position
        const uuids = [...new Set(trades.map((t) => t.orderUuid).filter((u): u is string => !!u))];
        const positionIds = trades.map((t) => t.positionId);
        const orders = trades.length
            ? await this.orders
                  .find(
                      { ...this.own, $or: [{ uuid: { $in: uuids } }, { positionId: { $in: positionIds } }] },
                      { rawResponse: 0 },
                  )
                  .lean()
                  .exec()
            : [];
        const byUuid = new Map(orders.map((o) => [o.uuid, o]));
        const byPosition = new Map(orders.flatMap((o) => (o.positionId ? [[Number(o.positionId), o] as const] : [])));
        return buildTradeExport({
            filter: f,
            generatedAt: now,
            appVersion: buildInfo().version,
            summary: totals.summary,
            stats: totals.stats,
            trades: trades.map((t) =>
                exportedTrade(
                    t,
                    (t.orderUuid ? byUuid.get(t.orderUuid) : null) ?? byPosition.get(t.positionId) ?? null,
                ),
            ),
            cancelled: (cancelled as Record<string, unknown>[]).map(exportedCancelledOrder),
            tradesTruncated: rows.length > EXPORT_MAX_ROWS,
            cancelledTruncated: gone.length > EXPORT_MAX_ROWS,
        });
    }

    /**
     * What closed each of these positions, as the ledger read it from the broker's closing order when
     * the close happened. A position the ledger has no reason for (closed while the service was not
     * connected, read back from history) is left out.
     */
    async closeReasons(positionIds: number[]): Promise<Map<number, CloseReason>> {
        if (!positionIds.length) return new Map();
        const rows = await this.trades
            .find(
                { positionId: { $in: positionIds }, ...this.own, closeReason: { $exists: true } },
                { positionId: 1, closeReason: 1 },
            )
            .lean()
            .exec();
        return new Map(rows.flatMap((r) => (r.closeReason ? [[r.positionId, r.closeReason] as const] : [])));
    }

    /**
     * Why a position was opened: the order record the bot wrote when it sent the order, read back
     * (the rule and its score, the rule's proposal before the AI, the AI's answer, the sizing, what
     * each guard saw, the settings of that round). `recorded: false` when the bot has no record of it.
     */
    async why(positionId: number): Promise<TradeWhy> {
        const trade = await this.trades
            .findOne({ positionId, ...this.own }, { orderUuid: 1 })
            .lean()
            .exec();
        const order =
            (trade?.orderUuid ? await this.orders.findOne({ uuid: trade.orderUuid }).lean().exec() : null) ??
            (await this.orders
                .findOne({ positionId, ...this.own })
                .lean()
                .exec());
        return tradeWhy(order);
    }

    /**
     * Why a waiting order was sent, and what happened to it while it waited (its trade reviews):
     * the same record as for a position, found by the order's own id. For an order that was
     * cancelled before it filled, which no position leads to.
     */
    async orderWhy(uuid: string): Promise<TradeWhy> {
        return tradeWhy(await this.orders.findOne({ uuid }).lean().exec());
    }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Why a position closed. A STOP_LOSS_TAKE_PROFIT closing order carries both levels (limitPrice =
 * take-profit, stopPrice = stop-loss); the fill is the one it sits nearer to. A market close is MANUAL.
 * Deals read back from history carry no order, so their reason stays unknown.
 */
export function closeReason(order: CtOrder | null, closePrice: number): CloseReason | undefined {
    if (!order?.closingOrder) return undefined;
    // ProtoOAOrderType STOP_LOSS_TAKE_PROFIT = 4 (decoded events carry the number, JSON the name)
    if (order.orderType === 'STOP_LOSS_TAKE_PROFIT' || order.orderType === 4) {
        const tp = order.limitPrice != null ? num(order.limitPrice) : null;
        const sl = order.stopPrice != null ? num(order.stopPrice) : null;
        if (tp == null) return 'SL';
        if (sl == null) return 'TP';
        return Math.abs(closePrice - tp) <= Math.abs(closePrice - sl) ? 'TP' : 'SL';
    }
    return 'MANUAL';
}
