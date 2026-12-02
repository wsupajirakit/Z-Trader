/**
 * The message-type numbers the service puts on the wire, checked against proto/ and a local stub
 * server (plain ws on 127.0.0.1).
 *
 * Why this exists: the table in ctrader.service.ts was written by hand and four numbers were wrong
 * from the first commit. "Move SL/TP" went out as 2107 (a server event) instead of 2110, so the
 * broker answered INVALID_REQUEST and dropped the socket: break-even and trailing never worked and
 * the feed reconnected once a minute while a position was past +1R. "Cancel order" went out as
 * 2109, which is "amend order". The account request went out as the version request.
 *
 *   - every number in the table is the one the .proto gives that message
 *   - amend / cancel / account requests leave with the right number and the right fields
 *   - a refusal from the broker rejects the call (it used to read as success)
 *
 * Uses dist/ and proto/: npm run build:api && node --test test/ctrader-payload-types.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { WebSocketServer } = require('ws');
const protobuf = require('protobufjs');

const ROOT = path.join(__dirname, '..');
const { CtraderService } = require(path.join(ROOT, 'dist/ctrader/ctrader.service'));

const APP_AUTH_REQ = 2100;
const APP_AUTH_RES = 2101;
const ACCOUNT_AUTH_REQ = 2102;
const ACCOUNT_AUTH_RES = 2103;
const CANCEL_ORDER_REQ = 2108;
const AMEND_POSITION_SLTP_REQ = 2110;
const CLOSE_POSITION_REQ = 2111;
const TRADER_REQ = 2121;
const TRADER_RES = 2122;
const EXECUTION_EVENT = 2126;
const ORDER_ERROR_EVENT = 2132;
const ERROR_RES = 2142;

const ORDER_REPLACED = 4;
const ORDER_CANCELLED = 5;
const ORDER_REJECTED = 7;
const ORDER_CANCEL_REJECTED = 8;

let root;
async function loadRoot() {
    if (root) return root;
    root = new protobuf.Root();
    for (const f of ['OpenApiCommonMessages.proto', 'OpenApiCommonModelMessages.proto', 'OpenApiMessages.proto']) {
        await root.load(path.join(ROOT, 'proto', f), { keepCase: true });
    }
    root.resolveAll();
    return root;
}
const frame = (name, payloadType, payload, clientMsgId) => {
    const T = root.lookupType(name);
    const PM = root.lookupType('ProtoMessage');
    return PM.encode(PM.create({ payloadType, payload: T.encode(T.create(payload)).finish(), clientMsgId })).finish();
};

/** a broker stub that signs the client in, records every other request, and answers it with `reply(ws, msg)` */
async function stub(reply = () => {}) {
    await loadRoot();
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => wss.once('listening', r));
    const seen = [];
    wss.on('connection', (ws) => {
        ws.on('message', (buf) => {
            const msg = root.lookupType('ProtoMessage').decode(buf);
            if (msg.payloadType === APP_AUTH_REQ) return ws.send(frame('ProtoOAApplicationAuthRes', APP_AUTH_RES, {}));
            if (msg.payloadType === ACCOUNT_AUTH_REQ)
                return ws.send(frame('ProtoOAAccountAuthRes', ACCOUNT_AUTH_RES, { ctidTraderAccountId: 1 }));
            if (msg.payloadType === 51) return undefined; // heartbeat
            seen.push(msg);
            return reply(ws, msg);
        });
    });
    return {
        seen,
        port: wss.address().port,
        close: () =>
            new Promise((r) => {
                for (const c of wss.clients) c.terminate();
                wss.close(() => r());
            }),
    };
}

function service(port) {
    const cfg = {
        CTRADER_HOST: '127.0.0.1',
        CTRADER_PORT: port,
        CTRADER_ACCOUNT_MODE: 'DEMO',
        APP_ID: 'app',
        APP_SECRET: 'secret',
        DEMO_ACCOUNT_ID: '1',
        ACCESS_TOKEN: 'token',
        CTRADER_AUTH_TIMEOUT_MS: '2000',
        CTRADER_RECONNECT_BASE_MS: '50',
    };
    // the token service is the source of the access token; here it never renews anything
    const tokens = { accessToken: cfg.ACCESS_TOKEN, renewAfterRejectedSignIn: async () => false };
    const svc = new CtraderService({ get: (k, d) => (cfg[k] !== undefined ? cfg[k] : d) }, { emit() {} }, tokens);
    svc.logger = { log() {}, warn() {}, debug() {}, error() {} };
    return svc;
}

const until = (fn, ms, what) =>
    new Promise((resolve, reject) => {
        const t0 = Date.now();
        const i = setInterval(() => {
            if (fn()) {
                clearInterval(i);
                resolve();
            } else if (Date.now() - t0 > ms) {
                clearInterval(i);
                reject(new Error(`timed out waiting for ${what}`));
            }
        }, 20);
    });

/** run `fn(svc, stub)` against a signed-in service */
async function withBroker(reply, fn) {
    const s = await stub(reply);
    const svc = service(s.port);
    try {
        await svc.onModuleInit();
        await until(() => svc.isAuthorized, 3000, 'authorization');
        await fn(svc, s);
    } finally {
        svc.onModuleDestroy();
        await s.close();
    }
}

const executionEvent = (msg, executionType, extra = {}) =>
    frame('ProtoOAExecutionEvent', EXECUTION_EVENT, { ctidTraderAccountId: 1, executionType, ...extra }, msg.clientMsgId);
const payloadOf = (name, msg) => root.lookupType(name).toObject(root.lookupType(name).decode(msg.payload), { longs: Number });

test('every number in the table is the one the .proto gives that message', async () => {
    await loadRoot();
    const table = service(1).getMapping();
    assert.ok(Object.keys(table).length > 30, 'the table was read');
    for (const [name, number] of Object.entries(table)) {
        const type = root.lookupType(name); // throws for a message the .proto does not define
        const own = type.fields.payloadType;
        assert.ok(own, `${name} has a payloadType field`);
        assert.equal(number, own.typeDefault, `${name}: table says ${number}, the .proto says ${own.typeDefault}`);
    }
    const numbers = Object.values(table);
    assert.equal(new Set(numbers).size, numbers.length, 'no number is used for two messages');
});

test('moving SL/TP goes out as 2110 with the position and both prices, and resolves on the execution event', async () => {
    await withBroker(
        (ws, msg) => ws.send(executionEvent(msg, ORDER_REPLACED)),
        async (svc, s) => {
            await svc.amendPositionSLTP(701, 158.512, 160.664);
            assert.equal(s.seen.length, 1);
            assert.equal(s.seen[0].payloadType, AMEND_POSITION_SLTP_REQ);
            assert.deepEqual(payloadOf('ProtoOAAmendPositionSLTPReq', s.seen[0]), {
                ctidTraderAccountId: 1,
                positionId: 701,
                stopLoss: 158.512,
                takeProfit: 160.664,
            });
        },
    );
});

test('a refused SL/TP move rejects: order error event, rejected execution event, error response', async () => {
    const answers = [
        (msg) =>
            frame(
                'ProtoOAOrderErrorEvent',
                ORDER_ERROR_EVENT,
                { ctidTraderAccountId: 1, errorCode: 'TRADING_BAD_STOPS', positionId: 701, description: 'SL too close' },
                msg.clientMsgId,
            ),
        (msg) => executionEvent(msg, ORDER_REJECTED, { errorCode: 'TRADING_BAD_STOPS' }),
        (msg) => frame('ProtoOAErrorRes', ERROR_RES, { errorCode: 'INVALID_REQUEST', description: 'bad' }, msg.clientMsgId),
    ];
    for (const answer of answers) {
        await withBroker(
            (ws, msg) => ws.send(answer(msg)),
            async (svc) => {
                await assert.rejects(
                    () => svc.amendPositionSLTP(701, 158.512, 160.664),
                    (e) => /TRADING_BAD_STOPS|INVALID_REQUEST/.test(String(e.errorCode ?? e.message)),
                );
            },
        );
    }
});

test('cancelling an order goes out as 2108 (not 2109 = amend order) and a refusal rejects', async () => {
    await withBroker(
        (ws, msg) => ws.send(executionEvent(msg, ORDER_CANCELLED)),
        async (svc, s) => {
            await svc.cancelOrder(9001);
            assert.equal(s.seen[0].payloadType, CANCEL_ORDER_REQ);
            assert.deepEqual(payloadOf('ProtoOACancelOrderReq', s.seen[0]), { ctidTraderAccountId: 1, orderId: 9001 });
        },
    );
    await withBroker(
        (ws, msg) => ws.send(executionEvent(msg, ORDER_CANCEL_REJECTED)),
        async (svc) => {
            await assert.rejects(() => svc.cancelOrder(9001), /cancel of order 9001 refused/);
        },
    );
});

test('closing a position goes out as 2111 and a refusal rejects', async () => {
    await withBroker(
        (ws, msg) =>
            ws.send(
                frame(
                    'ProtoOAOrderErrorEvent',
                    ORDER_ERROR_EVENT,
                    { ctidTraderAccountId: 1, errorCode: 'POSITION_NOT_FOUND', positionId: 701 },
                    msg.clientMsgId,
                ),
            ),
        async (svc, s) => {
            await assert.rejects(
                () => svc.closePosition(701, 100000),
                (e) => e.errorCode === 'POSITION_NOT_FOUND',
            );
            assert.equal(s.seen[0].payloadType, CLOSE_POSITION_REQ);
        },
    );
});

test('a new order the broker refuses outright is passed on, not dropped', async () => {
    // a new order is sent without waiting for an answer, so its refusal (2132) answers no pending request
    await withBroker(
        (ws, msg) =>
            ws.send(
                frame(
                    'ProtoOAOrderErrorEvent',
                    ORDER_ERROR_EVENT,
                    { ctidTraderAccountId: 1, errorCode: 'TRADING_BAD_STOPS', description: 'Stop loss is too close' },
                    msg.clientMsgId,
                ),
            ),
        async (svc) => {
            const events = [];
            svc.eventEmitter = { emit: (name, payload) => events.push({ name, payload }) };
            svc.send('ProtoOANewOrderReq', { ctidTraderAccountId: 1, symbolId: 1, orderType: 3, tradeSide: 1, volume: 100000, stopPrice: 1.1 }, 'gold-scalp-test');
            await until(() => events.length > 0, 2000, 'the order error event');
            assert.equal(events[0].name, 'ctrader.order_error');
            assert.equal(events[0].payload.clientMsgId, 'gold-scalp-test');
            assert.equal(events[0].payload.errorCode, 'TRADING_BAD_STOPS');
            assert.equal(events[0].payload.description, 'Stop loss is too close');
        },
    );
});

test('the account request goes out as 2121 and its answer (2122) decodes to the balance', async () => {
    await withBroker(
        (ws, msg) =>
            ws.send(
                frame(
                    'ProtoOATraderRes',
                    TRADER_RES,
                    { ctidTraderAccountId: 1, trader: { ctidTraderAccountId: 1, balance: 4705000, depositAssetId: 15, moneyDigits: 2 } },
                    msg.clientMsgId,
                ),
            ),
        async (svc, s) => {
            const res = await svc.request('ProtoOATraderReq', { ctidTraderAccountId: 1 });
            assert.equal(s.seen[0].payloadType, TRADER_REQ);
            assert.equal(Number(res.trader.balance), 4705000);
            assert.equal(res.trader.moneyDigits, 2);
        },
    );
});
