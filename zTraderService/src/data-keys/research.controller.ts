import { BadRequestException, Controller, Get, Logger, Param, ParseIntPipe, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { DataKeyAuth } from '../common/auth/auth.decorators';
import { ArchiveFileParams, ArchiveFileQuery, ArchiveListQuery } from '../gold/dto/gold.dto';
import { GoldAutomateService } from '../gold/gold-automate.service';
import { toHttpError } from '../gold/http/http-errors';
import { GoldArchiveService } from '../gold/records/gold-archive.service';
import { ORDER_UUID, TradesExportQuery, exportFilterOf } from '../trades/dto/trades.dto';
import { exportSafe } from '../trades/trade-export';
import { sendTradeExport } from '../trades/trade-export.http';
import { TradesService } from '../trades/trades.service';
import { ResearchDayQuery, ResearchRangeQuery } from './dto/data-keys.dto';

/**
 * The research routes: what a read-only data key may read, and all it may read. GET only, nothing
 * that trades, starts, stops or changes anything, no users, sessions or cTrader accounts.
 *
 *   the trade log export (JSON and CSV, the filter of the page)
 *   why a position or an order was opened, with its trade reviews
 *   the cancelled orders of a range
 *   the "why no trade" tally of a day
 *   the round archive (the list, and one round)
 *
 * Every answer passes through exportSafe() (trades/trade-export.ts), the one place that decides
 * what may leave: no raw broker payload, no account id, nothing that looks like a credential.
 * A new route belongs here only if it is a read of research data and its answer goes through it.
 */
@Controller('api/research')
@DataKeyAuth()
export class ResearchController {
    private readonly logger = new Logger(ResearchController.name);

    constructor(
        private readonly trades: TradesService,
        private readonly automate: GoldAutomateService,
        private readonly archive: GoldArchiveService,
    ) {}

    /** the same export as the dashboard's: `format=json|csv`, `from`, `to`, `symbol` */
    @Get('trades/export')
    async tradeExport(@Query() q: TradesExportQuery, @Res({ passthrough: true }) res: Response) {
        const filter = exportFilterOf(q);
        return sendTradeExport(res, await this.trades.exportData(filter), filter, q.format);
    }

    /** why a position was opened, and every trade review of its order */
    @Get('trades/:positionId/why')
    async tradeWhy(@Param('positionId', ParseIntPipe) positionId: number) {
        return exportSafe(await this.trades.why(positionId));
    }

    /** the same by the order's own id: for an order that never became a position */
    @Get('orders/:uuid/why')
    async orderWhy(@Param('uuid') uuid: string) {
        if (!ORDER_UUID.test(uuid)) throw new BadRequestException('invalid order id');
        return exportSafe(await this.trades.orderWhy(uuid));
    }

    /** the waiting orders of a range that the bot cancelled before they filled, with why */
    @Get('cancelled-orders')
    async cancelledOrders(@Query() q: ResearchRangeQuery) {
        const doc = await this.trades.exportData(exportFilterOf(q));
        return exportSafe({
            filter: doc.filter,
            count: doc.counts.cancelled_orders,
            truncated: doc.counts.cancelled_orders_truncated,
            cancelled_orders: doc.cancelled_orders,
        });
    }

    /** why the bot did or did not trade on a UTC day (today when none is given) */
    @Get('why-no-trade')
    whyNoTrade(@Query() q: ResearchDayQuery) {
        return exportSafe(this.automate.why(q.day));
    }

    /** the rounds of the archive, newest first */
    @Get('archive')
    async archiveList(@Query() q: ArchiveListQuery) {
        return exportSafe(await this.archive.list(q.mode, q.limit));
    }

    /** one round: its decision, the settings it ran under and (with `full=1`) its bars */
    @Get('archive/:mode/:file')
    async archiveRead(@Param() p: ArchiveFileParams, @Query() q: ArchiveFileQuery) {
        try {
            return exportSafe(await this.archive.read(`${p.mode}/${p.file}`, q.full === '1' || q.full === 'true'));
        } catch (e) {
            // a missing file = 404 with a generic message; the path stays in the server log
            throw toHttpError(e, this.logger, 'GET research/archive/:mode/:file');
        }
    }
}
