/**
 * The export of the trade log: what may leave the server, the CSV, the file name, the R figure.
 *
 * Pure functions of dist/trades/trade-export.js; the reads and the route are in
 * test/e2e/trades-export.e2e.test.mts.
 *   npm run build:api && node --test test/trade-export.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const {
    exportSafe,
    csvField,
    tradesCsv,
    exportedTrade,
    exportedCancelledOrder,
    buildTradeExport,
    filterInWords,
    exportFileName,
    EXPORT_MAX_ROWS,
} = require(path.join(__dirname, '..', 'dist/trades/trade-export'));

const SECRETS = [
    'sk-made-up-api-key-0001',
    'bot-token-made-up-0002',
    'made-up-password-0003',
    'made-up-access-0004',
    '9911223',
];

/** an order record as the bot writes it, with everything that must not leave planted in it */
const order = (over = {}) => ({
    uuid: 'gold-intraday-1',
    positionId: 501,
    symbol: 'XAUUSD',
    volume: 0.02,
    orderType: 'STOP',
    side: 'SELL',
    price: 3989.7,
    stopLoss: 3993.7,
    takeProfit: 3984.7,
    mode: 'intraday',
    engine: 'ta',
    reason: 'Asian range broken to the downside',
    playbookRef: 'intraday #2',
    confidence: 6,
    rrTp1: 1.25,
    riskProfile: 'Port $100',
    configHash: 'abc123',
    account: 'LIVE:9911223',
    createdAt: new Date('2026-12-01T08:00:00.000Z'),
    rawResponse: { ctidTraderAccountId: 9911223, deal: { dealId: 1 }, accessToken: SECRETS[3] },
    reviews: [
        {
            at: '2026-12-01T08:30:00.000Z',
            kind: 'position',
            trigger: 'near_stop',
            why: 'the open result is -0.83R',
            action: 'CLOSE',
            confidence: 7,
            reason: 'The break has failed',
            applied: true,
        },
    ],
    context: {
        schema: 1,
        config_hash: 'abc123',
        config: {
            app: { version: '1.1.0', commit: 'abcdef0' },
            account_mode: 'DEMO',
            instrument: { key: 'XAUUSD', symbol_id: 41, digits: 2, pip: 0.1, units_per_lot: 100 },
            risk: { sizing: 'risk', risk_usd_per_trade: 6 },
            ai: { mode_effective: 'assist', model: 'gemini-3.5-flash', strictness: 'normal' },
            overrides: {
                GOLD_RISK_USD_PER_TRADE: '6',
                GEMINI_API_KEY: SECRETS[0],
                TELEGRAM_BOT_TOKEN: SECRETS[1],
                SOME_PASSWORD: SECRETS[2],
                GOLD_DAY_TREND: 'XAUUSD=60',
            },
        },
        guards: { open_positions: 0, intraday_session: 'london', balance_usd: 102.5, accountId: 9911223 },
        base_decision: {
            order_type: 'STOP',
            entry: 3989.7,
            sl: 3993.7,
            tp1: 3984.7,
            size: 'normal',
            confidence: 6,
            playbook_ref: 'intraday #2',
            reason: 'range break',
        },
        ai_answer: { verdict: 'CONFIRM', confidence: 7, reason: 'clean break', key_levels: '3990 / 3984' },
        market: { bid: 3989.6, ask: 3989.8, spread: 0.2 },
        sizing: {
            risk_usd: 6,
            size: 'normal',
            effective_size: 'normal',
            sl_distance: 4,
            raw_lots: 0.015,
            lots: 0.02,
            max_lot: 1,
        },
    },
    ...over,
});
const row = (over = {}) => ({
    positionId: 501,
    symbol: 'XAUUSD',
    symbolId: 41,
    side: 'SELL',
    lots: 0.02,
    digits: 2,
    entry: 3989.68,
    stopLoss: 3991.0,
    takeProfit: 3984.7,
    openedAt: new Date('2026-12-01T08:05:00.000Z'),
    status: 'CLOSED',
    closedAt: new Date('2026-12-01T08:48:00.000Z'),
    closePrice: 3984.64,
    closeReason: 'TP',
    closedLots: 0.02,
    grossUsd: 10.08,
    commissionUsd: -0.48,
    swapUsd: 0,
    netUsd: 9.6,
    orderUuid: 'gold-intraday-1',
    mode: 'intraday',
    strategy: 'GOLD_AI',
    ...over,
});

test('nothing that names an account or looks like a credential leaves, at any depth; what looks alike but is not, stays', () => {
    const out = exportSafe({
        rawResponse: { ctidTraderAccountId: 9911223 },
        nested: [{ accountId: 9911223, Account_Id: 9911223, account: 'LIVE:9911223', ok: 1 }],
        deep: {
            a: {
                b: {
                    access_token: SECRETS[3],
                    refreshToken: 'x',
                    apiKey: SECRETS[0],
                    API_KEY: 'x',
                    password: SECRETS[2],
                    Authorization: 'Bearer x',
                    cookie: 'x',
                    clientSecret: 'x',
                },
            },
        },
        // not credentials: an instrument key, the AI's key levels, the account mode, a balance
        instrument: { key: 'XAUUSD' },
        ai: { key_levels: '3990 / 3984' },
        account_mode: 'DEMO',
        balance_usd: 102.5,
        at: new Date('2026-12-01T00:00:00.000Z'),
        overrides: {
            GOLD_MAX_LOT: '1',
            GEMINI_API_KEY: SECRETS[0],
            BOT_TOKEN: SECRETS[1],
            PASSPHRASE: 'x',
            SESSION_SECRET: 'x',
            MONKEY: 'x',
        },
    });
    assert.deepEqual(out, {
        nested: [{ ok: 1 }],
        deep: { a: { b: {} } },
        instrument: { key: 'XAUUSD' },
        ai: { key_levels: '3990 / 3984' },
        account_mode: 'DEMO',
        balance_usd: 102.5,
        at: '2026-12-01T00:00:00.000Z',
        // a settings map is tested by its entries' names: anything holding KEY, TOKEN, SECRET or PASS goes
        overrides: { GOLD_MAX_LOT: '1' },
    });
    const text = JSON.stringify(out);
    for (const s of SECRETS) assert.ok(!text.includes(s), s);
});

test('a trade carries why it was opened, its reviews, the settings of its round, and the result in R of the first stop', () => {
    const t = exportedTrade(row(), order());
    assert.equal(t.position_id, 501);
    assert.equal(t.close_reason, 'TP');
    assert.equal(t.net_usd, 9.6);
    assert.equal(t.initial_stop, 3993.7, 'the stop the order was sent with, not the moved one of the row');
    assert.equal(t.stop_loss, 3991.0);
    assert.equal(t.risk_usd, 6);
    // SELL from 3989.68 to 3984.64 = +5.04; the first stop was 4.02 away
    assert.equal(t.r_multiple, 1.25);
    assert.equal(t.why.recorded, true);
    assert.equal(t.why.decided.playbook, 'intraday #2');
    assert.equal(t.why.rule.reason, 'range break');
    assert.equal(t.why.ai.verdict, 'CONFIRM');
    assert.equal(t.why.sizing.lots, 0.02);
    assert.equal(t.why.session.name, 'London open');
    assert.equal(t.why.reviews.length, 1);
    assert.equal(t.why.reviews[0].action, 'CLOSE');
    assert.equal(t.round_config.risk.risk_usd_per_trade, 6);

    // no order record: the row alone, said as such
    const bare = exportedTrade(
        row({
            orderUuid: undefined,
            status: 'OPEN',
            closedAt: undefined,
            closePrice: undefined,
            closeReason: undefined,
        }),
        null,
    );
    assert.equal(bare.why.recorded, false);
    assert.equal(bare.r_multiple, null);
    assert.equal(bare.initial_stop, null);
    assert.equal(bare.closed_at, null);
    assert.equal(bare.round_config, null);
    // a loss, and a trade whose first stop is not known
    assert.equal(exportedTrade(row({ closePrice: 3993.7 }), order()).r_multiple, -1);
    assert.equal(exportedTrade(row(), order({ stopLoss: undefined })).r_multiple, null);
});

test('the document: the filter in words and as values, the counts, and none of the planted secrets', () => {
    const filter = {
        from: Date.parse('2026-12-01T00:00:00.000Z'),
        to: Date.parse('2026-12-08T00:00:00.000Z'),
        symbols: ['XAUUSD', 'EURUSD'],
    };
    const cancelled = exportedCancelledOrder({
        ...order({ uuid: 'gold-swing-9', positionId: null }),
        status: 'CANCELLED',
        cancelReason: 'the loop is off, so nobody is watching this order',
        cancelledAt: new Date('2026-12-02T00:00:00.000Z'),
    });
    const doc = buildTradeExport({
        filter,
        generatedAt: new Date('2026-12-18T00:00:00.000Z'),
        appVersion: '1.1.0',
        summary: { open: 0, closed: 1 },
        stats: { closed: 1 },
        trades: [exportedTrade(row(), order())],
        cancelled: [cancelled],
        tradesTruncated: false,
        cancelledTruncated: false,
    });
    assert.deepEqual(doc.export, {
        kind: 'ztrader.trade-log',
        schema: 1,
        generated_at: '2026-12-18T00:00:00.000Z',
        app_version: '1.1.0',
    });
    assert.deepEqual(doc.filter, {
        in_words: 'Trades opened from 2026-12-01 00:00 UTC up to 2026-12-08 00:00 UTC · EURUSD, XAUUSD',
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-08T00:00:00.000Z',
        from_ms: filter.from,
        to_ms: filter.to,
        symbols: ['EURUSD', 'XAUUSD'],
    });
    assert.deepEqual(doc.counts, {
        trades: 1,
        cancelled_orders: 1,
        trades_truncated: false,
        cancelled_orders_truncated: false,
        row_limit: EXPORT_MAX_ROWS,
    });
    assert.equal(doc.cancelled_orders[0].cancel_reason, 'the loop is off, so nobody is watching this order');
    assert.equal(doc.cancelled_orders[0].why.decided.playbook, 'intraday #2');
    assert.deepEqual(doc.trades[0].round_config.overrides, {
        GOLD_RISK_USD_PER_TRADE: '6',
        GOLD_DAY_TREND: 'XAUUSD=60',
    });
    assert.equal(doc.trades[0].why.guards.balance_usd, 102.5);
    const text = JSON.stringify(doc);
    for (const s of SECRETS) assert.ok(!text.includes(s), `left the server: ${s}`);
    for (const name of [
        'rawResponse',
        'ctidTraderAccountId',
        'accountId',
        'GEMINI_API_KEY',
        'TELEGRAM_BOT_TOKEN',
        '"account"',
    ]) {
        assert.ok(!text.includes(name), `left the server: ${name}`);
    }
});

test('the filter in words and the file name follow the days and the instruments', () => {
    const from = Date.parse('2026-12-01T00:00:00.000Z');
    const to = Date.parse('2026-12-08T00:00:00.000Z');
    assert.equal(filterInWords({}), 'Trades opened on any day · every instrument');
    assert.equal(filterInWords({ from }), 'Trades opened from 2026-12-01 00:00 UTC · every instrument');
    assert.equal(filterInWords({ to, symbols: ['XAUUSD'] }), 'Trades opened up to 2026-12-08 00:00 UTC · XAUUSD');
    assert.equal(exportFileName({}), 'ztrader-trades_all-days_all-symbols');
    // the end of a range is exclusive: a week of whole days ends on the 7th
    assert.equal(
        exportFileName({ from, to, symbols: ['XAUUSD', 'EURUSD'] }),
        'ztrader-trades_2026-12-01_2026-12-07_EURUSD+XAUUSD',
    );
    assert.equal(exportFileName({ from }), 'ztrader-trades_2026-12-01_now_all-symbols');
    // a name the ledger holds for a symbol it has no profile for: nothing that could leave the folder
    assert.equal(exportFileName({ symbols: ['#3', '../x'] }), 'ztrader-trades_all-days_3+..x');
});

test('CSV: a header and one row a trade; commas, quotes and line breaks are quoted, a formula is defused, numbers stay numbers', () => {
    assert.equal(csvField('plain'), 'plain');
    assert.equal(csvField('a,b'), '"a,b"');
    assert.equal(csvField('say "no"'), '"say ""no"""');
    assert.equal(csvField('two\nlines'), '"two\nlines"');
    assert.equal(csvField(null), '');
    assert.equal(csvField(undefined), '');
    assert.equal(csvField(-0.48), '-0.48');
    assert.equal(csvField(NaN), '');
    assert.equal(csvField(true), 'true');
    for (const bad of ['=SUM(A1:A9)', '+1+1', '-2+3', '@cmd', '\tx'])
        assert.equal(csvField(bad)[0] === '"' ? csvField(bad)[1] : csvField(bad)[0], "'");
    assert.equal(csvField('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);

    const csv = tradesCsv([
        exportedTrade(row(), order({ reason: 'Range broken, "clean", retest held\nsecond line' })),
        exportedTrade(row({ positionId: 502, orderUuid: undefined, netUsd: -5.2 }), null),
    ]);
    const lines = csv.split('\r\n');
    assert.equal(
        lines[0],
        'position_id,symbol,side,lots,status,opened_at,closed_at,entry,stop_loss,take_profit,close_price,close_reason,gross_usd,commission_usd,swap_usd,net_usd,mode,strategy,playbook,confidence,ai_verdict,session,risk_usd,initial_stop,r_multiple,reviews,risk_profile,order_uuid,reason',
    );
    assert.ok(csv.endsWith('\r\n'));
    assert.ok(csv.startsWith(lines[0]));
    assert.match(
        csv,
        /501,XAUUSD,SELL,0\.02,CLOSED,2026-12-01T08:05:00\.000Z,2026-12-01T08:48:00\.000Z,3989\.68,3991,3984\.7,3984\.64,TP,10\.08,-0\.48,0,9\.6,intraday,GOLD_AI,intraday #2,6,CONFIRM,London open,6,3993\.7,1\.25,1,Port \$100,gold-intraday-1,"Range broken, ""clean"", retest held\nsecond line"\r\n/,
    );
    assert.match(csv, /\r\n502,XAUUSD,SELL,0\.02,CLOSED,[^\r]*,-5\.2,intraday,GOLD_AI,,,,,,,,0,,,\r\n$/);
    for (const s of SECRETS) assert.ok(!csv.includes(s));
});
