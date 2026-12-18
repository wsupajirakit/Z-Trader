import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CtraderService } from '../../ctrader/ctrader.service';
import { OrdersService } from '../../orders/orders.service';
import { enrich, Bar } from '../domain/indicators';
import { CTRADER_PERIOD, INTERVAL_MS } from '../domain/gold-modes';
import { INSTRUMENTS, INSTRUMENT_KEYS, type InstrumentKey, type InstrumentProfile } from '../domain/instruments';
import { buildRows, summarize, type H4Trend, type HistoryOrder } from './history-rows';
import { GoldInstrumentService } from '../gold-instrument.service';
import { errorMessage } from '../../common/utils/errors';
import { DomainError } from '../domain/domain-error';

const WEEK_MS = 7 * 86_400_000; // cTrader deal-list max range per request
const PRICE_DIVISOR = 100_000;

export type { TradeRow } from './history-rows';

/** 'all' = every instrument the bot has a profile for */
export type HistoryScope = InstrumentProfile | 'all';

/**
 * Trade post-mortem: pulls real closed deals from cTrader (source of truth),
 * tags each with the strategy from the Mongo order log, and compares the
 * position side against the H4 EMA20/50 trend at entry time — so you can see
 * per trade whether it fought the same TA the bot pulls.
 */
@Injectable()
export class GoldHistoryService {
    private readonly logger = new Logger(GoldHistoryService.name);

    constructor(
        private configService: ConfigService,
        private ctraderService: CtraderService,
        private ordersService: OrdersService,
        private instruments: GoldInstrumentService,
    ) {}

    /** the scope a request names: nothing = the fallback, "all" = every instrument, else one instrument by its key */
    scopeOf(text: string | undefined, fallback: HistoryScope): HistoryScope {
        const key = (text ?? '').trim().toUpperCase();
        if (!key) return fallback;
        if (key === 'ALL') return 'all';
        if (!(key in INSTRUMENTS)) {
            throw new DomainError(`instrument must be "all" or one of ${INSTRUMENT_KEYS.join(', ')}`);
        }
        return INSTRUMENTS[key as InstrumentKey];
    }

    /** H4 bars of one instrument over the span (+ warm-up for EMA50), for the trend at each entry */
    private async h4Of(symbolId: number, from: number, now: number): Promise<ReturnType<typeof enrich>> {
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
        try {
            const res = await this.ctraderService.request<any>(
                'ProtoOAGetTrendbarsReq',
                {
                    ctidTraderAccountId: this.ctraderService.activeAccountId,
                    fromTimestamp: from - 250 * INTERVAL_MS['4h'],
                    toTimestamp: now,
                    period: CTRADER_PERIOD['4h'],
                    symbolId,
                },
                30_000,
            );
            const bars: Bar[] = ((res?.trendbar ?? []) as any[])
                .map((b) => {
                    const low = num(b.low) / PRICE_DIVISOR;
                    return {
                        ts: num(b.utcTimestampInMinutes) * 60_000,
                        open: low + num(b.deltaOpen) / PRICE_DIVISOR,
                        high: low + num(b.deltaHigh) / PRICE_DIVISOR,
                        low,
                        close: low + num(b.deltaClose) / PRICE_DIVISOR,
                        volume: num(b.volume),
                    };
                })
                .sort((a, b) => a.ts - b.ts);
            return bars.length > 60 ? enrich(bars) : [];
        } catch (e) {
            this.logger.warn(`H4 trend fetch failed (${errorMessage(e)}) — trend column = n/a`);
            return [];
        }
    }

    /**
     * Closed trades of the last `days` days with their sums. `scope` = one instrument (the default
     * is the one selected in the header) or 'all': every instrument the bot has a profile for, each
     * deal under its own instrument, with the sums per instrument next to the totals.
     *
     * `closeReasons` = the trade ledger's reading of the broker's closing orders, from a caller that
     * has the ledger: with it a row says what closed the trade where the price alone cannot (a market
     * close by hand, a stop that was moved). Without it, or when it fails, such a row says "other".
     */
    async history(
        days: number,
        scope: HistoryScope = this.instruments.active,
        closeReasons?: (positionIds: number[]) => Promise<Map<number, string>>,
    ) {
        if (!this.ctraderService.isAuthorized) throw new DomainError('cTrader not authorized');
        const all = scope === 'all';
        // a deal names its symbol by the broker's id: every profile's id has to be known first
        if (all) await this.instruments.resolveAll();
        else await this.instruments.resolveSymbolId(scope);
        const now = Date.now();
        const from = now - days * 86_400_000;
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));

        // 1) the deals of the period, chunked by 1 week (API limit per request): closes, and the opens that date them
        const deals: any[] = [];
        for (let t = from; t < now; t += WEEK_MS) {
            const res = await this.ctraderService.getDealList(t, Math.min(t + WEEK_MS, now));
            deals.push(...((res?.deal ?? []) as any[]));
        }
        const closes = deals.filter((d) => d.closePositionDetail);

        // 2) the 4h trend of every instrument that has a close in the period
        const h4 = new Map<string, ReturnType<typeof enrich>>();
        for (const symbolId of new Set(closes.map((d) => num(d.symbolId)))) {
            const p = this.instruments.profileBySymbolId(symbolId);
            if (!p || (!all && p.key !== scope.key) || h4.has(p.key)) continue;
            h4.set(p.key, await this.h4Of(symbolId, from, now));
        }
        const trendAt = (instrument: string, ts: number): H4Trend => {
            const bars = h4.get(instrument) ?? [];
            for (let i = bars.length - 1; i >= 0; i--) {
                if (bars[i].ts <= ts) return bars[i].ema20 > bars[i].ema50 ? 'UP' : 'DOWN';
            }
            return 'n/a';
        };

        // 3) join the Mongo order log via positionId (strategy + entry context)
        const posIds = [...new Set(closes.map((d) => num(d.positionId)))];
        const orders = await this.ordersService.findByPositionIds(posIds);
        const orderByPos = new Map<number, HistoryOrder>();
        for (const o of orders as any[]) {
            if (o.positionId) orderByPos.set(Number(o.positionId), o);
        }

        // 4) what the ledger read from each closing order
        let ledger = new Map<number, string>();
        if (closeReasons) {
            try {
                ledger = await closeReasons(posIds);
            } catch (e) {
                this.logger.warn(`close reasons of the ledger not read (${errorMessage(e)}): exits by price alone`);
            }
        }

        // 5) rows and sums
        const { rows, skipped } = buildRows({
            deals,
            profileOf: (symbolId) => this.instruments.profileBySymbolId(symbolId),
            orderOf: (positionId) => orderByPos.get(positionId),
            trendAt,
            only: all ? null : scope.key,
            closedBy: (positionId) => ledger.get(positionId),
        });
        return {
            days,
            // "ALL" = every instrument; the rows carry their own
            instrument: all ? 'ALL' : scope.key,
            // the mode of the account the service signs in with (an account saved in the app carries its own)
            account_mode:
                this.ctraderService.accountMode ??
                this.configService.get<string>('CTRADER_ACCOUNT_MODE', 'DEMO').toUpperCase(),
            ...summarize(rows),
            // closing deals on symbols the bot has no profile for (traded by hand): not in the rows
            other_symbol_deals: all ? skipped : 0,
            trades: rows,
        };
    }
}
