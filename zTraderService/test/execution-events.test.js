/**
 * What the service does with the broker's answers to an order.
 *
 * A decoded ProtoOAExecutionEvent carries its type as a NUMBER (2 accepted, 3 filled, 4 replaced,
 * 7 rejected). The handler compared names for fills, and took 4 for a rejection:
 *   - a fill never wrote its price to the order record;
 *   - a real rejection (7) and an order refused outright (ProtoOAOrderErrorEvent) changed nothing:
 *     the record stayed PROCESSING and nobody was told.
 *
 * Uses dist/ (no broker, no Mongo): npm run build:api && node --test test/execution-events.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { ExecutionService } = require(path.join(DIST, 'execution/execution.service'));

// the handlers append to order.log in the working directory: keep the real one clean
const home = process.cwd();
let tmp;
before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-exec-'));
    process.chdir(tmp);
});
after(() => {
    process.chdir(home);
    fs.rmSync(tmp, { recursive: true, force: true });
});

function svc(orders = {}) {
    const s = Object.create(ExecutionService.prototype);
    const calls = { updates: [], told: [] };
    s.logger = { log() {}, warn() {}, error() {}, debug() {} };
    s.trackedScalperPositions = new Map();
    s.ordersService = {
        findByUuid: async (uuid) => orders[uuid] ?? null,
        updateOrderStatus: async (uuid, status, details) => {
            if (!orders[uuid]) return null;
            calls.updates.push({ uuid, status, details });
            return { ...orders[uuid], status };
        },
    };
    s.telegramService = { notifyError: async (m) => calls.told.push(m) };
    return { s, calls };
}
const UUID = 'gold-intraday-11111111-2222-3333-4444-555555555555';
const mine = { [UUID]: { uuid: UUID, strategy: 'GOLD_AI' } };

test('accepted (2): the record is linked to the broker order and position', async () => {
    const { s, calls } = svc(mine);
    await s.handleExecutionEvent({ clientMsgId: UUID, executionType: 2, order: { orderId: 9001 }, position: { positionId: 701 } });
    assert.equal(calls.updates.length, 1);
    assert.equal(calls.updates[0].status, 'SUCCESS');
    assert.equal(calls.updates[0].details.orderId, 9001);
    assert.equal(calls.updates[0].details.positionId, 701);
});

test('filled (3) as a number: the fill price is written to the record', async () => {
    const { s, calls } = svc(mine);
    await s.handleExecutionEvent({ clientMsgId: UUID, executionType: 3, order: { orderId: 9001, executionPrice: 1.30615 }, position: { positionId: 701 } });
    assert.equal(calls.updates[0].status, 'SUCCESS');
    assert.equal(calls.updates[0].details.entryPrice, 1.30615);
    assert.equal(s.trackedScalperPositions.size, 0);
});

test('a pending order that fills later has no request id: it is matched by its clientOrderId', async () => {
    const { s, calls } = svc(mine);
    await s.handleExecutionEvent({ executionType: 3, order: { orderId: 9001, clientOrderId: UUID, executionPrice: 1.0903 }, position: { positionId: 702 } });
    assert.equal(calls.updates.length, 1);
    assert.equal(calls.updates[0].details.entryPrice, 1.0903);
    assert.equal(calls.updates[0].details.positionId, 702);
});

test('a stop, target or close filling is never taken for an entry fill', async () => {
    const { s, calls } = svc(mine);
    await s.handleExecutionEvent({ executionType: 3, order: { orderId: 9002, clientOrderId: UUID, closingOrder: true, executionPrice: 1.2 }, position: { positionId: 702 } });
    await s.handleExecutionEvent({ clientMsgId: UUID, executionType: 3, order: { orderId: 9002, closingOrder: true, executionPrice: 1.2 } });
    assert.equal(calls.updates.length, 0);
});

test('replaced (4) is an amended stop or target, not a rejection', async () => {
    const { s, calls } = svc(mine);
    await s.handleExecutionEvent({ clientMsgId: UUID, executionType: 4, order: { orderId: 9001 } });
    assert.equal(calls.updates.length, 0);
    assert.equal(calls.told.length, 0);
});

test('rejected (7): the record fails with the broker\'s reason and the owner is told', async () => {
    const { s, calls } = svc(mine);
    await s.handleExecutionEvent({ clientMsgId: UUID, executionType: 7, errorCode: 'MARKET_CLOSED' });
    assert.equal(calls.updates[0].status, 'FAILED');
    assert.equal(calls.updates[0].details.message, 'MARKET_CLOSED');
    assert.match(calls.told[0], /refused by the broker: MARKET_CLOSED/);
});

test('an order refused outright (order error event) fails the record too', async () => {
    const { s, calls } = svc(mine);
    await s.handleOrderError({ clientMsgId: UUID, errorCode: 'TRADING_BAD_STOPS', description: 'Stop loss is too close' });
    assert.equal(calls.updates[0].status, 'FAILED');
    assert.equal(calls.updates[0].details.message, 'TRADING_BAD_STOPS: Stop loss is too close');
    assert.equal(calls.told.length, 1);
    assert.match(fs.readFileSync(path.join(tmp, 'order.log'), 'utf8'), /TRADING_BAD_STOPS/);
});

test('a refusal that belongs to no order of ours changes nothing and tells nobody', async () => {
    const { s, calls } = svc(mine);
    await s.handleOrderError({ clientMsgId: 'something-else', errorCode: 'X' });
    await s.handleOrderError({ errorCode: 'X' });
    await s.handleExecutionEvent({ clientMsgId: 'something-else', executionType: 7 });
    await s.handleExecutionEvent({ clientMsgId: 'something-else', executionType: 3, order: { executionPrice: 1 } });
    assert.equal(calls.updates.length, 0);
    assert.equal(calls.told.length, 0);
});

test('event names (order.log replays) are read like the numbers', async () => {
    const { s, calls } = svc(mine);
    await s.handleExecutionEvent({ clientMsgId: UUID, executionType: 'ORDER_ACCEPTED' });
    await s.handleExecutionEvent({ clientMsgId: UUID, executionType: 'ORDER_FILLED', order: { executionPrice: 1.1 } });
    await s.handleExecutionEvent({ clientMsgId: UUID, executionType: 'ORDER_REJECTED', errorCode: 'NO_QUOTES' });
    assert.deepEqual(calls.updates.map((u) => u.status), ['SUCCESS', 'SUCCESS', 'FAILED']);
});
