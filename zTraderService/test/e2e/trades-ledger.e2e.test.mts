/**
 * Trade ledger (src/trades) against a throwaway MongoDB, fed with real cTrader execution events
 * copied from order.log (an XAUUSD sell closed by its take-profit, an EURUSD limit buy that filled).
 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';

const require = createRequire(import.meta.url);
const DIST = resolve(import.meta.dirname, '../../dist');
const mongoose = require('mongoose');
const { TradesService, closeReason } = require(`${DIST}/trades/trades.service`);
const { TradeSchema } = require(`${DIST}/trades/schemas/trade.schema`);
const { OrderSchema } = require(`${DIST}/orders/schemas/order.schema`);

const XAU_OPEN = {
    executionType: 'ORDER_FILLED',
    deal: {
        dealId: '955237120',
        positionId: '691427255',
        symbolId: '41',
        tradeSide: 'SELL',
        volume: '200',
        filledVolume: '200',
        executionPrice: 3989.68,
        executionTimestamp: '1793352539437',
        moneyDigits: 2,
        dealStatus: 'FILLED',
    },
    order: { orderType: 'MARKET', closingOrder: false },
    position: { positionId: '691427255', price: 3989.68, positionStatus: 'POSITION_STATUS_OPEN' },
};
const XAU_CLOSE_TP = {
    executionType: 'ORDER_FILLED',
    deal: {
        dealId: '955247498',
        positionId: '691427255',
        symbolId: '41',
        tradeSide: 'BUY',
        volume: '200',
        filledVolume: '200',
        executionPrice: 3984.64,
        executionTimestamp: '1793355112573',
        moneyDigits: 2,
        dealStatus: 'FILLED',
        closePositionDetail: {
            entryPrice: 3989.68,
            grossProfit: '1008',
            swap: '0',
            commission: '-48',
            closedVolume: '200',
            moneyDigits: 2,
        },
    },
    order: { orderType: 'STOP_LOSS_TAKE_PROFIT', closingOrder: true, limitPrice: 3984.68, stopPrice: 3993.68 },
    position: { positionId: '691427255', price: 0, positionStatus: 'POSITION_STATUS_CLOSED' },
};
const EUR_OPEN = {
    executionType: 'ORDER_FILLED',
    deal: {
        dealId: '956242466',
        positionId: '692085525',
        symbolId: '1',
        tradeSide: 'BUY',
        volume: '14300000',
        filledVolume: '14300000',
        executionPrice: 1.11969,
        executionTimestamp: '1793691967354',
        moneyDigits: 2,
        dealStatus: 'FILLED',
    },
    order: { orderType: 'LIMIT', closingOrder: false, limitPrice: 1.1197 },
    position: { positionId: '692085525', price: 1.11969, positionStatus: 'POSITION_STATUS_OPEN' },
};

const PROFILES: Record<number, { key: string; digits: number; unitsPerLot: number; pip: number }> = {
    41: { key: 'XAUUSD', digits: 2, unitsPerLot: 100, pip: 0.1 },
    1: { key: 'EURUSD', digits: 5, unitsPerLot: 100_000, pip: 0.0001 },
};

describe('trade ledger', () => {
    /** what the ledger pushed to the activity feed */
    let journal: Array<{ level: string; message: string; mode: string | null }> = [];
    let mongo: MongoMemoryServer | null = null;
    let conn: any;
    let ledger: any;
    let trades: any;
    let ctrader: {
        isAuthorized: boolean;
        positions: unknown[];
        deals: unknown[];
        getPositions: () => Promise<unknown>;
        getDealList: () => Promise<unknown>;
    };

    before(async () => {
        mongo = process.env.TEST_MONGO_URI ? null : await MongoMemoryServer.create();
        const uri = process.env.TEST_MONGO_URI ?? mongo!.getUri();
        conn = await mongoose.createConnection(uri, { dbName: `ledger_${Date.now()}` }).asPromise();
        trades = conn.model('Trade', TradeSchema);
        await trades.init();
    });
    after(async () => {
        await conn.dropDatabase();
        await conn.close();
        await mongo?.stop();
    });
    beforeEach(async () => {
        await trades.deleteMany({});
        ctrader = {
            isAuthorized: true,
            positions: [],
            deals: [],
            getPositions() {
                return Promise.resolve({ position: this.positions });
            },
            getDealList() {
                return Promise.resolve({ deal: this.deals });
            },
        };
        journal = [];
        ledger = new TradesService(
            trades,
            conn.model('Order', OrderSchema),
            ctrader,
            { profileBySymbolId: (id: number) => PROFILES[id] ?? null },
            { push: (level: string, message: string, mode: string | null) => journal.push({ level, message, mode }) },
        );
    });

    it('books a position from its fill to its take-profit with the broker money', async () => {
        await ledger.onExecution(XAU_OPEN);
        let row = await trades.findOne({ positionId: 691427255 }).lean();
        assert.equal(row.status, 'OPEN');
        assert.equal(row.symbol, 'XAUUSD');
        assert.equal(row.side, 'SELL');
        assert.equal(row.lots, 0.02);
        await ledger.onExecution(XAU_CLOSE_TP);
        row = await trades.findOne({ positionId: 691427255 }).lean();
        assert.equal(row.status, 'CLOSED');
        assert.equal(row.closeReason, 'TP');
        assert.equal(row.closePrice, 3984.64);
        assert.equal(row.grossUsd, 10.08);
        assert.equal(row.commissionUsd, -0.48);
        assert.ok(Math.abs(row.netUsd - 9.6) < 1e-9);
    });

    it('never counts a closing deal twice (repeated event, history replay)', async () => {
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(XAU_CLOSE_TP);
        await ledger.onExecution(XAU_CLOSE_TP);
        ctrader.deals = [XAU_OPEN.deal, XAU_CLOSE_TP.deal];
        await ledger.reconcile(); // first reconcile also replays recent history
        const row = await trades.findOne({ positionId: 691427255 }).lean();
        assert.ok(Math.abs(row.netUsd - 9.6) < 1e-9);
        assert.equal(row.closedLots, 0.02);
    });

    it('an FX fill is a running position with the right lot size', async () => {
        await ledger.onExecution(EUR_OPEN);
        const row = await trades.findOne({ positionId: 692085525 }).lean();
        assert.equal(row.status, 'OPEN');
        assert.equal(row.lots, 1.43);
        assert.equal(row.entry, 1.11969);
    });

    it('closes a position that vanished while nobody listened, from the deal history', async () => {
        await ledger.onExecution(XAU_OPEN);
        ctrader.positions = []; // gone at the broker
        ctrader.deals = [XAU_CLOSE_TP.deal];
        await ledger.reconcile();
        const row = await trades.findOne({ positionId: 691427255 }).lean();
        assert.equal(row.status, 'CLOSED');
        assert.ok(Math.abs(row.netUsd - 9.6) < 1e-9);
    });

    it('lists every instrument with a running total', async () => {
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(XAU_CLOSE_TP);
        await ledger.onExecution(EUR_OPEN);
        const out = await ledger.list({ status: 'all' });
        assert.deepEqual(
            out.trades.map((t: { symbol: string }) => t.symbol),
            ['EURUSD', 'XAUUSD'],
        );
        assert.equal(out.trades[0].closeDealIds, undefined);
        assert.deepEqual(out.summary, { open: 1, closed: 1, wins: 1, net_usd: 9.6, gross_usd: 10.08 });
    });

    it('a range of opening times lists the trades opened in it, with the totals of that range alone', async () => {
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(XAU_CLOSE_TP);
        await ledger.onExecution(EUR_OPEN);
        const xauOpened = Number(XAU_OPEN.deal.executionTimestamp);
        const eurOpened = Number(EUR_OPEN.deal.executionTimestamp);
        const symbols = (out: unknown) => (out as { trades: { symbol: string }[] }).trades.map((t) => t.symbol);
        // up to the fill of the EUR position, not with it: the gold trade alone, and its money alone
        const early = await ledger.list({ status: 'all', from: xauOpened, to: eurOpened });
        assert.deepEqual(symbols(early), ['XAUUSD']);
        assert.deepEqual(early.summary, { open: 0, closed: 1, wins: 1, net_usd: 9.6, gross_usd: 10.08 });
        // from that fill on (the start counts): the running EUR position alone
        const late = await ledger.list({ status: 'all', from: eurOpened });
        assert.deepEqual(symbols(late), ['EURUSD']);
        assert.deepEqual(late.summary, { open: 1, closed: 0, wins: 0, net_usd: 0, gross_usd: 0 });
        // a range with nothing in it
        const none = await ledger.list({ status: 'all', to: xauOpened });
        assert.deepEqual(symbols(none), []);
        assert.deepEqual(none.summary, { open: 0, closed: 0, wins: 0, net_usd: 0, gross_usd: 0 });
        // a page inside a range: the cursor cuts the rows, the totals stay those of the range
        const paged = await ledger.list({ status: 'all', from: xauOpened, before: eurOpened });
        assert.deepEqual(symbols(paged), ['XAUUSD']);
        assert.deepEqual(paged.summary, { open: 1, closed: 1, wins: 1, net_usd: 9.6, gross_usd: 10.08 });
        // a cursor later than the end of the range does not widen it
        const capped = await ledger.list({ status: 'all', to: eurOpened, before: eurOpened + 1000 });
        assert.deepEqual(symbols(capped), ['XAUUSD']);
    });

    it('the instruments picked narrow the rows, the totals and the figures together with the range', async () => {
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(XAU_CLOSE_TP);
        await ledger.onExecution(EUR_OPEN);
        const xauOpened = Number(XAU_OPEN.deal.executionTimestamp);
        const eurOpened = Number(EUR_OPEN.deal.executionTimestamp);
        const symbols = (out: unknown) => (out as { trades: { symbol: string }[] }).trades.map((t) => t.symbol);
        // the figures: the one closed gold trade, in every view that holds it
        const all = await ledger.list({ status: 'all' });
        assert.equal(all.stats.closed, 1);
        assert.equal(all.stats.wins, 1);
        assert.equal(all.stats.net_usd, 9.6);
        assert.equal(all.stats.win_rate, 100);
        assert.deepEqual(all.stats.by_symbol, [
            { key: 'XAUUSD', closed: 1, wins: 1, losses: 0, win_rate: 100, net_usd: 9.6 },
        ]);
        // the totals line and the figures agree
        assert.equal(all.summary.closed, all.stats.closed);
        assert.equal(all.summary.wins, all.stats.wins);
        assert.equal(all.summary.net_usd, all.stats.net_usd);
        // what there is to pick from is the whole ledger, whatever is picked
        assert.deepEqual(all.symbols, ['EURUSD', 'XAUUSD']);

        const gold = await ledger.list({ status: 'all', symbols: ['XAUUSD'] });
        assert.deepEqual(symbols(gold), ['XAUUSD']);
        assert.deepEqual(gold.summary, { open: 0, closed: 1, wins: 1, net_usd: 9.6, gross_usd: 10.08 });
        assert.equal(gold.stats.closed, 1);
        assert.deepEqual(gold.symbols, ['EURUSD', 'XAUUSD']);

        const eur = await ledger.list({ status: 'all', symbols: ['EURUSD'] });
        assert.deepEqual(symbols(eur), ['EURUSD']);
        assert.deepEqual(eur.summary, { open: 1, closed: 0, wins: 0, net_usd: 0, gross_usd: 0 });
        assert.equal(eur.stats.closed, 0);
        assert.equal(eur.stats.win_rate, null);
        assert.deepEqual(eur.stats.by_symbol, []);

        // both, and one the ledger has never seen
        assert.deepEqual(symbols(await ledger.list({ status: 'all', symbols: ['XAUUSD', 'EURUSD'] })), [
            'EURUSD',
            'XAUUSD',
        ]);
        const none = await ledger.list({ status: 'all', symbols: ['GBPUSD'] });
        assert.deepEqual(symbols(none), []);
        assert.deepEqual(none.summary, { open: 0, closed: 0, wins: 0, net_usd: 0, gross_usd: 0 });
        assert.equal(none.stats.closed, 0);

        // the instrument and the range together: the figures are those of both
        const goldEarly = await ledger.list({ status: 'all', symbols: ['XAUUSD'], from: xauOpened, to: eurOpened });
        assert.equal(goldEarly.stats.closed, 1);
        const goldLate = await ledger.list({ status: 'all', symbols: ['XAUUSD'], from: eurOpened });
        assert.deepEqual(symbols(goldLate), []);
        assert.equal(goldLate.stats.closed, 0);
        assert.equal(goldLate.stats.net_usd, 0);
        // a page inside the pick: the cursor cuts the rows, the figures stay those of the pick
        const paged = await ledger.list({ status: 'all', symbols: ['XAUUSD'], limit: 1, before: eurOpened });
        assert.deepEqual(symbols(paged), ['XAUUSD']);
        assert.equal(paged.stats.closed, 1);
        // the figures count closed trades only: a closed-only list and the whole list say the same
        assert.equal((await ledger.list({ status: 'closed' })).stats.closed, all.stats.closed);
    });

    it('a pick of instruments holds for the cancelled orders too, and the instruments of those can be picked', async () => {
        const orders = conn.model('Order', OrderSchema);
        await orders.deleteMany({});
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(XAU_CLOSE_TP);
        const sent = new Date(Number(XAU_OPEN.deal.executionTimestamp) + 3_600_000);
        const base = {
            orderType: 'LIMIT',
            side: 'SELL',
            strategy: 'GOLD_AI',
            mode: 'SWING',
            volume: 0.02,
            status: 'CANCELLED',
        };
        await orders.collection.insertMany([
            {
                ...base,
                uuid: 'gold-swing-eur',
                symbol: 'EURUSD',
                price: 1.08,
                createdAt: sent,
                updatedAt: sent,
                cancelledAt: sent,
            },
            {
                ...base,
                uuid: 'gold-swing-gbp',
                symbol: 'GBPUSD',
                price: 1.27,
                createdAt: sent,
                updatedAt: sent,
                cancelledAt: sent,
            },
        ]);
        const all = await ledger.list({ status: 'all', cancelled: true });
        assert.equal(all.summary.cancelled, 2);
        // a symbol only a cancelled order has is still there to pick
        assert.deepEqual(all.symbols, ['EURUSD', 'GBPUSD', 'XAUUSD']);
        const eur = await ledger.list({ status: 'all', cancelled: true, symbols: ['EURUSD'] });
        assert.deepEqual(
            eur.cancelled.map((o: { orderUuid: string }) => o.orderUuid),
            ['gold-swing-eur'],
        );
        assert.equal(eur.summary.cancelled, 1);
        assert.equal(eur.stats.closed, 0, 'a cancelled order is no trade, and counts in no figure');
        const gold = await ledger.list({ status: 'all', cancelled: true, symbols: ['XAUUSD'] });
        assert.deepEqual(gold.cancelled, []);
        assert.equal(gold.summary.cancelled, 0);
        await orders.deleteMany({});
    });

    it("a position of a symbol the bot has no profile for is booked under the broker id, then gets the broker's own name", async () => {
        // EURJPY, opened by hand or by another program on the account: symbol id 3, no profile
        const JPY_OPEN = {
            executionType: 'ORDER_FILLED',
            deal: {
                dealId: '957000001',
                positionId: '692500001',
                symbolId: '3',
                tradeSide: 'BUY',
                volume: '100000',
                filledVolume: '100000',
                executionPrice: 174.867,
                executionTimestamp: '1795766557857',
                moneyDigits: 2,
                dealStatus: 'FILLED',
            },
            order: { orderType: 'MARKET', closingOrder: false },
            position: { positionId: '692500001', price: 174.867, positionStatus: 'POSITION_STATUS_OPEN' },
        };
        await ledger.onExecution(JPY_OPEN);
        await ledger.onExecution(EUR_OPEN);
        // at the fill the name is not known: the broker's id stands in for it
        let rows = await trades.find({}).sort({ symbolId: 1 }).lean().exec();
        assert.deepEqual(
            rows.map((r: { symbol: string }) => r.symbol),
            ['EURUSD', '#3'],
        );
        // the instruments in this test cannot name it: a pass leaves the row as it is and does not fail
        ctrader.positions = [JPY_OPEN.position, EUR_OPEN.position].map((p) => ({
            ...p,
            tradeData: { symbolId: p === JPY_OPEN.position ? '3' : '1', tradeSide: 'BUY', volume: '100000' },
        }));
        await ledger.reconcile();
        assert.equal((await trades.findOne({ symbolId: 3 }).lean().exec()).symbol, '#3');

        // a service that can ask the broker: the next pass renames the row and takes the broker's decimals
        const asked: number[] = [];
        const named = new TradesService(
            trades,
            conn.model('Order', OrderSchema),
            ctrader,
            {
                profileBySymbolId: (id: number) => PROFILES[id] ?? null,
                brokerSymbol: (id: number) => {
                    asked.push(id);
                    return Promise.resolve(id === 3 ? { name: 'EURJPY', digits: 3 } : null);
                },
            },
            { push() {} },
        );
        named.backfilled = true;
        await named.reconcile();
        rows = await trades.find({}).sort({ symbolId: 1 }).lean().exec();
        assert.deepEqual(
            rows.map((r: { symbol: string; digits: number }) => [r.symbol, r.digits]),
            [
                ['EURUSD', 5],
                ['EURJPY', 3],
            ],
        );
        assert.deepEqual(asked, [3], 'only the unnamed symbol is asked about');
        // what there is to pick from no longer holds the id
        assert.deepEqual((await named.list({ status: 'all' })).symbols, ['EURJPY', 'EURUSD']);
        assert.deepEqual(
            (await named.list({ status: 'all', symbols: ['EURJPY'] })).trades.map((t: { symbol: string }) => t.symbol),
            ['EURJPY'],
        );
        // nothing left to name: the broker is not asked again
        await named.reconcile();
        assert.deepEqual(asked, [3]);
        // a symbol the broker does not name stays under its id and is asked about again at the next pass
        await trades.updateOne({ symbolId: 3 }, { $set: { symbol: '#77', symbolId: 77 } });
        const again = new TradesService(
            trades,
            conn.model('Order', OrderSchema),
            {
                ...ctrader,
                positions: [],
                getPositions: () => Promise.resolve({ position: [] }),
                getDealList: () => Promise.resolve({ deal: [] }),
            },
            {
                profileBySymbolId: (id: number) => PROFILES[id] ?? null,
                brokerSymbol: (id: number) => (asked.push(id), Promise.resolve(null)),
            },
            { push() {} },
        );
        again.backfilled = true;
        await again.reconcile();
        await again.reconcile();
        assert.deepEqual(asked, [3, 77, 77]);
        assert.equal((await trades.findOne({ symbolId: 77 }).lean().exec()).symbol, '#77');
    });

    it('says what closed each position asked for; one the ledger has no reason for is left out', async () => {
        const xau = Number(XAU_OPEN.deal.positionId);
        const eur = Number(EUR_OPEN.deal.positionId);
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(XAU_CLOSE_TP);
        await ledger.onExecution(EUR_OPEN); // still running
        const known: Map<number, string> = await ledger.closeReasons([xau, eur, 1]);
        assert.deepEqual([...known], [[xau, 'TP']]);
        assert.equal((await ledger.closeReasons([])).size, 0);

        // read back from the deal history, where no closing order is known
        await trades.deleteMany({});
        ctrader.deals = [XAU_OPEN.deal, XAU_CLOSE_TP.deal];
        await ledger.reconcile();
        assert.equal((await trades.findOne({ positionId: xau }).lean()).status, 'CLOSED');
        assert.equal((await ledger.closeReasons([xau])).size, 0);
    });

    it('a close the bot asked for at its time exit is named TIME, also when read back from history', async () => {
        const orders = conn.model('Order', OrderSchema);
        const closedAt = Number(XAU_CLOSE_TP.deal.executionTimestamp);
        await orders.deleteMany({});
        await orders.create({
            uuid: 'gold-scalp-time',
            symbol: 'XAUUSD',
            volume: 0.02,
            orderType: 'MARKET',
            side: 'SELL',
            strategy: 'GOLD_AI',
            mode: 'SCALP',
            positionId: 691427255,
            timeExitAt: new Date(closedAt - 800),
        });
        const reasonOf = async () => (await trades.findOne({ positionId: 691427255 }).lean()).closeReason;
        // the broker's event for a close by the bot is a plain market close
        const marketClose = { ...XAU_CLOSE_TP, order: { orderType: 1, closingOrder: true } };
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(marketClose);
        assert.equal(await reasonOf(), 'TIME');

        // read back from the deal history, where no closing order is known
        await trades.deleteMany({});
        ctrader.deals = [XAU_OPEN.deal, XAU_CLOSE_TP.deal];
        await ledger.reconcile();
        assert.equal(await reasonOf(), 'TIME');

        // a close ten minutes after the bot asked is somebody else's
        await trades.deleteMany({});
        await orders.updateOne({ uuid: 'gold-scalp-time' }, { timeExitAt: new Date(closedAt - 10 * 60_000) });
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(marketClose);
        assert.equal(await reasonOf(), 'MANUAL');
        await orders.deleteMany({});
    });

    it('a close a trade review asked for is named REVIEW; its reviews stay on the order record', async () => {
        const orders = conn.model('Order', OrderSchema);
        const closedAt = Number(XAU_CLOSE_TP.deal.executionTimestamp);
        await orders.deleteMany({});
        await orders.create({
            uuid: 'gold-intraday-review',
            symbol: 'XAUUSD',
            volume: 0.02,
            orderType: 'STOP',
            side: 'SELL',
            strategy: 'GOLD_AI',
            mode: 'INTRADAY',
            positionId: 691427255,
            reviewCloseAt: new Date(closedAt - 800),
        });
        const reasonOf = async () => (await trades.findOne({ positionId: 691427255 }).lean()).closeReason;
        const marketClose = { ...XAU_CLOSE_TP, order: { orderType: 1, closingOrder: true } };
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(marketClose);
        assert.equal(await reasonOf(), 'REVIEW');

        // a close ten minutes after the review asked is somebody else's
        await trades.deleteMany({});
        await orders.updateOne({ uuid: 'gold-intraday-review' }, { reviewCloseAt: new Date(closedAt - 10 * 60_000) });
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(marketClose);
        assert.equal(await reasonOf(), 'MANUAL');

        // the record keeps every review in the order it was made (OrdersService.addReview pushes one)
        const review = {
            key: 'near_stop',
            trigger: 'near_stop',
            action: 'CLOSE',
            applied: true,
            stop: 3993.68,
            open_r: -0.72,
        };
        await orders.updateOne({ uuid: 'gold-intraday-review' }, { $push: { reviews: review } });
        await orders.updateOne({ uuid: 'gold-intraday-review' }, { $push: { reviews: { ...review, key: 'stalled' } } });
        const doc = await orders.findOne({ uuid: 'gold-intraday-review' }).lean();
        assert.deepEqual(
            doc.reviews.map((r: { key: string }) => r.key),
            ['near_stop', 'stalled'],
        );
        assert.equal(doc.reviews[0].open_r, -0.72);
        await orders.deleteMany({});
    });

    it('a trade a review closed says which trigger fired and what the AI answered: journal, trade list and "why"', async () => {
        const orders = conn.model('Order', OrderSchema);
        const closedAt = Number(XAU_CLOSE_TP.deal.executionTimestamp);
        const why = 'the open result is -0.83R, 0.17R from the first stop, which has not been moved';
        const reason = 'The break has failed: price is back inside the range';
        await orders.deleteMany({});
        await trades.deleteMany({});
        journal.length = 0;
        // the record as the trade manager leaves it: the mark and the review's words go on before the close is sent
        await orders.create({
            uuid: 'gold-intraday-said',
            symbol: 'XAUUSD',
            volume: 0.02,
            orderType: 'STOP',
            side: 'SELL',
            strategy: 'GOLD_AI',
            mode: 'INTRADAY',
            playbookRef: 'intraday #2',
            stopLoss: 3993.68,
            takeProfit: 3984.68,
            positionId: 691427255,
            reviewCloseAt: new Date(closedAt - 800),
            reviewClose: { why, confidence: 7, reason },
        });
        await ledger.onExecution({ ...XAU_OPEN, order: { ...XAU_OPEN.order, clientOrderId: 'gold-intraday-said' } });
        await ledger.onExecution({ ...XAU_CLOSE_TP, order: { orderType: 1, closingOrder: true } });
        const closed = journal.find((j) => j.message.startsWith('CLOSED'));
        assert.ok(closed, 'the close wrote its journal line');
        assert.ok(
            closed.message.startsWith(
                `CLOSED XAUUSD SELL 0.02 lot at 3984.64 by a trade review (asked because ${why}; AI 7/10: ${reason}) · entry 3989.68`,
            ),
            closed.message,
        );

        // the review itself is stored a moment later (OrdersService.addReview): the list and the dialog read it
        const review = {
            at: new Date(closedAt - 900).toISOString(),
            kind: 'position',
            trigger: 'near_stop',
            key: 'near_stop',
            why,
            mode: 'act',
            price: 3993.0,
            open_r: -0.83,
            best_r: 0.12,
            stop: 3993.68,
            target: 3984.68,
            action: 'CLOSE',
            new_stop: null,
            confidence: 7,
            reason,
            applied: true,
            note: null,
        };
        await orders.updateOne({ uuid: 'gold-intraday-said' }, { $push: { reviews: review } });
        const row = (await ledger.list({ status: 'all' })).trades.find(
            (t: { positionId: number }) => t.positionId === 691427255,
        );
        assert.equal(row.closeReason, 'REVIEW');
        assert.deepEqual(row.why.review, { trigger: 'near_stop', why, action: 'CLOSE', confidence: 7, reason });
        const full = await ledger.why(691427255);
        assert.equal(full.reviews.length, 1);
        assert.equal(full.reviews[0].why, why);
        assert.equal(full.reviews[0].reason, reason);
        assert.equal(full.reviews[0].applied, true);
        await orders.deleteMany({});
        await trades.deleteMany({});
        journal.length = 0;
    });

    it('writes one journal line when a trade opens and one when it closes, with the rule and the session', async () => {
        const orders = conn.model('Order', OrderSchema);
        await orders.deleteMany({});
        // the order record as the bot wrote it; the fill event names it by the id it was sent with
        await orders.create({
            uuid: 'gold-intraday-ny',
            symbol: 'XAUUSD',
            volume: 0.02,
            orderType: 'STOP',
            side: 'SELL',
            strategy: 'GOLD_AI',
            mode: 'INTRADAY',
            playbookRef: 'intraday #2',
            stopLoss: 3993.68,
            takeProfit: 3984.68,
            context: { guards: { intraday_session: 'new-york-open' } },
        });
        const open = {
            ...XAU_OPEN,
            order: { ...XAU_OPEN.order, clientOrderId: 'gold-intraday-ny' },
            position: { ...XAU_OPEN.position, stopLoss: 3993.68, takeProfit: 3984.68 },
        };
        await ledger.onExecution(open);
        await ledger.onExecution(open); // the event repeated: still one line
        assert.equal(journal.length, 1);
        assert.equal(journal[0].level, 'ok');
        assert.equal(journal[0].mode, 'INTRADAY');
        assert.equal(
            journal[0].message,
            'OPENED XAUUSD SELL 0.02 lot at 3989.68 · SL 3993.68 (40.0 pips) · TP 3984.68 (50.0 pips, 1.25R) · intraday #2 · ' +
                'session New York open (09:10–12:00 New York, breaks the 03:00–09:00 New York range) · position 691427255',
        );
        const row = await trades.findOne({ positionId: 691427255 }).lean();
        assert.equal(row.orderUuid, 'gold-intraday-ny', 'linked by the id the order was sent with');
        assert.equal(row.stopLoss, 3993.68);

        await ledger.onExecution(XAU_CLOSE_TP);
        await ledger.onExecution(XAU_CLOSE_TP);
        assert.equal(journal.length, 2);
        assert.match(
            journal[1].message,
            /^CLOSED XAUUSD SELL 0\.02 lot at 3984\.64 at its take-profit · entry 3989\.68 · \+50\.4 pips \(\+1\.26R of the stop it was sent with\) · net \+9\.60 USD \(gross \+10\.08, commission -0\.48, swap \+0\.00\) · held 43 min · stop at the close 3993\.68 · target 3984\.68 · intraday #2 · session New York open/,
        );

        // history read back after a restart writes no lines: those trades were announced when they happened
        await trades.deleteMany({});
        journal.length = 0;
        ctrader.deals = [XAU_OPEN.deal, XAU_CLOSE_TP.deal];
        await ledger.reconcile();
        assert.equal((await trades.findOne({ positionId: 691427255 }).lean()).status, 'CLOSED');
        assert.equal(journal.length, 0);
        await orders.deleteMany({});
    });

    it('a waiting order the bot cancelled before it filled is listed with the trades when asked for, with why it was cancelled', async () => {
        const orders = conn.model('Order', OrderSchema);
        await orders.deleteMany({});
        await ledger.onExecution(XAU_OPEN);
        await ledger.onExecution(XAU_CLOSE_TP);
        await ledger.onExecution(EUR_OPEN);
        const xauOpened = Number(XAU_OPEN.deal.executionTimestamp);
        const eurOpened = Number(EUR_OPEN.deal.executionTimestamp);
        const HOUR = 3_600_000;
        const reason =
            'a trade review cancelled it (out_of_reach): out of reach: the price is 1.39 times the stop distance from the entry (limit 1). On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2.97R together';
        const base = {
            symbol: 'EURUSD',
            volume: 0.02,
            orderType: 'LIMIT',
            side: 'SELL',
            strategy: 'GOLD_AI',
            mode: 'SWING',
        };
        // written as the database holds them (the times are part of the test)
        await orders.collection.insertMany([
            {
                // between the two trades: cancelled by a trade review six and a half hours after it was sent
                ...base,
                uuid: 'gold-swing-far',
                orderId: 9001,
                price: 1.08397,
                stopLoss: 1.0915,
                takeProfit: 1.0606,
                status: 'CANCELLED',
                cancelReason: reason,
                cancelledAt: new Date(xauOpened + 7.5 * HOUR),
                playbookRef: 'swing #1',
                confidence: 6,
                reason: 'pullback to the 4h EMA',
                reviews: [
                    {
                        key: 'out_of_reach',
                        trigger: 'out_of_reach',
                        action: 'CANCEL',
                        by: 'record',
                        applied: true,
                        reason: 'out of reach',
                    },
                ],
                createdAt: new Date(xauOpened + HOUR),
                updatedAt: new Date(xauOpened + 8 * HOUR),
            },
            {
                // the newest row of all, from before the cancel time was kept: the last change of the record dates it
                ...base,
                uuid: 'gold-swing-old',
                symbol: 'XAUUSD',
                side: 'BUY',
                price: 3950.5,
                status: 'CANCELLED',
                cancelReason: 'the swing rule no longer proposes this trade',
                createdAt: new Date(eurOpened + HOUR),
                updatedAt: new Date(eurOpened + 2 * HOUR),
            },
            // an order a later round replaced (never marked), one still waiting, and one that filled: not cancelled orders
            {
                ...base,
                uuid: 'gold-swing-replaced',
                status: 'SUCCESS',
                createdAt: new Date(xauOpened + 2 * HOUR),
                updatedAt: new Date(xauOpened + 2 * HOUR),
            },
            {
                ...base,
                uuid: 'gold-swing-waiting',
                status: 'PENDING',
                createdAt: new Date(xauOpened + 3 * HOUR),
                updatedAt: new Date(xauOpened + 3 * HOUR),
            },
            {
                ...base,
                uuid: 'gold-swing-filled',
                status: 'CANCELLED',
                positionId: 692085525,
                cancelReason: 'x',
                createdAt: new Date(xauOpened + 4 * HOUR),
                updatedAt: new Date(xauOpened + 4 * HOUR),
            },
        ]);

        // not asked for: the list and its totals are what they were
        const plain = await ledger.list({ status: 'all' });
        assert.equal('cancelled' in plain, false);
        assert.deepEqual(plain.summary, { open: 1, closed: 1, wins: 1, net_usd: 9.6, gross_usd: 10.08 });
        assert.equal(plain.next_before, null);

        const out = await ledger.list({ status: 'all', cancelled: true });
        assert.deepEqual(
            out.trades.map((t: { symbol: string }) => t.symbol),
            ['EURUSD', 'XAUUSD'],
        );
        assert.deepEqual(out.summary, { open: 1, closed: 1, wins: 1, net_usd: 9.6, gross_usd: 10.08, cancelled: 2 });
        assert.equal(out.next_before, null);
        assert.deepEqual(
            out.cancelled.map((o: { orderUuid: string }) => o.orderUuid),
            ['gold-swing-old', 'gold-swing-far'],
        );
        assert.deepEqual(out.cancelled[1], {
            orderUuid: 'gold-swing-far',
            orderId: 9001,
            symbol: 'EURUSD',
            digits: 5,
            side: 'SELL',
            lots: 0.02,
            orderType: 'LIMIT',
            entry: 1.08397,
            stopLoss: 1.0915,
            takeProfit: 1.0606,
            sentAt: new Date(xauOpened + HOUR).toISOString(),
            cancelledAt: new Date(xauOpened + 7.5 * HOUR).toISOString(),
            mode: 'SWING',
            reason,
            why: {
                playbook: 'swing #1',
                confidence: 6,
                reason: 'pullback to the 4h EMA',
                ai_verdict: null,
                session: null,
                review: {
                    trigger: 'out_of_reach',
                    why: null,
                    action: 'CANCEL',
                    confidence: null,
                    reason: 'out of reach',
                },
            },
        });
        const old = out.cancelled[0];
        assert.equal(old.symbol, 'XAUUSD');
        assert.equal(old.digits, 2);
        assert.equal(old.side, 'BUY');
        assert.equal(old.orderId, null);
        assert.equal(old.stopLoss, null);
        assert.equal(old.cancelledAt, new Date(eurOpened + 2 * HOUR).toISOString());
        assert.equal(old.reason, 'the swing rule no longer proposes this trade');

        // only the whole log carries them
        assert.equal('cancelled' in (await ledger.list({ status: 'closed', cancelled: true })), false);
        assert.equal('cancelled' in (await ledger.list({ status: 'open', cancelled: true })), false);

        // a range of days holds for them too, by the time they were sent
        const early = await ledger.list({ status: 'all', cancelled: true, from: xauOpened, to: eurOpened });
        assert.deepEqual(
            early.cancelled.map((o: { orderUuid: string }) => o.orderUuid),
            ['gold-swing-far'],
        );
        assert.equal(early.summary.cancelled, 1);
        const none = await ledger.list({ status: 'all', cancelled: true, to: xauOpened });
        assert.deepEqual(none.cancelled, []);
        assert.equal(none.summary.cancelled, 0);

        // pages of two rows, trades and cancelled orders together, newest first; nothing twice, nothing skipped
        const seen: string[] = [];
        let before: number | undefined;
        for (let page = 0; page < 5; page++) {
            const p = await ledger.list({ status: 'all', cancelled: true, limit: 2, before });
            const rows = [
                ...p.trades.map((t: { symbol: string; openedAt: Date }) => ({
                    id: `trade ${t.symbol}`,
                    at: new Date(t.openedAt).getTime(),
                })),
                ...p.cancelled.map((o: { orderUuid: string; sentAt: string }) => ({
                    id: o.orderUuid,
                    at: Date.parse(o.sentAt),
                })),
            ].sort((a, b) => b.at - a.at);
            assert.ok(rows.length <= 2);
            seen.push(...rows.map((r) => r.id));
            // the totals are those of the whole log on every page
            assert.equal(p.summary.cancelled, 2);
            if (p.next_before == null) break;
            assert.equal(p.next_before, rows[rows.length - 1].at);
            before = p.next_before;
        }
        assert.deepEqual(seen, ['gold-swing-old', 'trade EURUSD', 'gold-swing-far', 'trade XAUUSD']);

        // why it was sent and what its reviews said, by the order's own id
        const why = await ledger.orderWhy('gold-swing-far');
        assert.equal(why.recorded, true);
        assert.equal(why.order_uuid, 'gold-swing-far');
        assert.equal(why.decided.playbook, 'swing #1');
        assert.equal(why.decided.entry, 1.08397);
        assert.equal(why.reviews.length, 1);
        assert.equal(why.reviews[0].trigger, 'out_of_reach');
        assert.equal(why.reviews[0].by, 'record');
        assert.equal((await ledger.orderWhy('gold-swing-nobody')).recorded, false);
        await orders.deleteMany({});
    });

    it('names the close: nearer level of an SL/TP order, MANUAL for a market close', () => {
        const tpsl = { closingOrder: true, orderType: 'STOP_LOSS_TAKE_PROFIT', limitPrice: 100, stopPrice: 90 };
        assert.equal(closeReason(tpsl, 99.9), 'TP');
        assert.equal(closeReason(tpsl, 90.2), 'SL');
        assert.equal(closeReason({ closingOrder: true, orderType: 'MARKET' }, 95), 'MANUAL');
        // decoded broker events carry enum numbers: STOP_LOSS_TAKE_PROFIT = 4, MARKET = 1, STOP_LIMIT = 6
        const numeric = { closingOrder: true, orderType: 4, limitPrice: 1.30261, stopPrice: 1.30885 };
        assert.equal(closeReason(numeric, 1.30886), 'SL');
        assert.equal(closeReason(numeric, 1.3026), 'TP');
        assert.equal(closeReason({ closingOrder: true, orderType: 1 }, 1.3), 'MANUAL');
        assert.equal(closeReason({ closingOrder: true, orderType: 6, stopPrice: 1.3 }, 1.3), 'MANUAL');
        assert.equal(closeReason(null, 95), undefined);
    });
});
