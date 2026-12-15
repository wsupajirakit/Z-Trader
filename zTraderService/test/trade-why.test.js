/**
 * Why a trade was opened can be read back: the order record the bot writes when it sends an order
 * carries the rule, its score, the rule's proposal before the AI, the AI's answer, the sizing, what
 * each guard read and the settings, and tradeWhy() hands all of it out without computing anything.
 *
 * Uses dist/ (no broker, no network, no Mongo): npm run build:api && node --test test/trade-why.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { tradeWhy, tradeWhyBrief, NOT_RECORDED } = require(path.join(__dirname, '..', 'dist', 'trades/trade-why'));

// an order record as placeOrder() writes it (gold-automate.service.ts) with its RoundTrace
const ORDER = {
    uuid: 'gold-intraday-1',
    positionId: 42,
    symbol: 'EURUSD',
    side: 'SELL',
    orderType: 'STOP',
    volume: 400000,
    price: 1.08577,
    stopLoss: 1.08748,
    takeProfit: 1.08279,
    strategy: 'GOLD_AI',
    mode: 'INTRADAY',
    engine: 'ta',
    reason: 'First break of the Asian range, below EMA200(1h)',
    playbookRef: 'intraday #2',
    invalidation: 'A close back above 1.0875',
    rrTp1: 1.74,
    confidence: 7,
    analysisSummary: 'H1 down, range 1.0860-1.0875',
    archiveFile: 'archive/intraday/20261208_084500_intraday.json',
    configHash: 'a1b2c3',
    riskProfile: 'Strategy test · $50',
    createdAt: new Date('2026-12-08T08:45:02.000Z'),
    context: {
        schema: 1,
        config_hash: 'a1b2c3',
        config: {
            app: { version: '1.2.3', commit: null },
            ai: { mode_selected: 'assist', mode_effective: 'assist', model: 'gemini', strictness: 'normal' },
            risk: { risk_usd_per_trade: 12, min_confidence: 6, max_open_positions: 0, daily_max_loss_usd: 0 },
            overrides: { GOLD_RISK_USD_PER_TRADE: '12' },
        },
        guards: { open_positions: 3, daily_pnl_usd: -30.5, ai_mode_this_round: 'assist' },
        base_decision: {
            order_type: 'SELL_STOP', entry: 1.08577, sl: 1.08748, tp1: 1.08279, size: 'full', confidence: 7,
            playbook_ref: 'intraday #2', reason: 'First break of the Asian range',
        },
        ai_answer: {
            verdict: 'CONFIRM', veto_reason: 'none', confidence: 5, size: 'half', reason: 'Break is clean but momentum is thin',
            risk_note: 'US data at 13:30', key_levels: '1.0860 / 1.0828', news_risk: 'low',
        },
        market: { bid: 1.0858, ask: 1.08586, spread: 0.00006, tick_age_ms: 120 },
        sizing: { method: 'risk', size: 'full', size_cap: null, effective_size: 'half', sl_distance: 0.00171, risk_usd: 12, raw_lots: 0.0351, max_lot: 2, lots: 0.04 },
    },
};

test('every part of the decision is read back from the order record', () => {
    const w = tradeWhy(ORDER);
    assert.equal(w.recorded, true);
    // why: the rule, its score, the reason, what would have voided it
    assert.deepEqual(w.decided, {
        playbook: 'intraday #2', confidence: 7, reason: 'First break of the Asian range, below EMA200(1h)',
        summary: 'H1 down, range 1.0860-1.0875', invalidation: 'A close back above 1.0875',
        entry: 1.08577, sl: 1.08748, tp: 1.08279, rr: 1.74,
    });
    assert.equal(w.engine, 'ta');
    assert.equal(w.mode, 'INTRADAY');
    assert.equal(w.order_type, 'STOP');
    assert.equal(w.sent_at, '2026-12-08T08:45:02.000Z');
    // what decided: the rule's own proposal before the AI, then the AI's answer
    assert.equal(w.rule.order_type, 'SELL_STOP');
    assert.equal(w.rule.size, 'full');
    assert.equal(w.ai.verdict, 'CONFIRM');
    assert.equal(w.ai.size, 'half');
    assert.equal(w.ai.confidence, 5);
    // how: the sizing, and what the guards read (three trades already open: no cap stopped it)
    assert.deepEqual(w.sizing, { risk_usd: 12, size: 'full', effective_size: 'half', sl_distance: 0.00171, raw_lots: 0.0351, lots: 0.04, max_lot: 2 });
    assert.equal(w.guards.open_positions, 3);
    assert.equal(w.guards.daily_pnl_usd, -30.5);
    // under which settings, and where the bars of that round are
    assert.equal(w.settings.risk_profile, 'Strategy test · $50');
    assert.equal(w.settings.config_hash, 'a1b2c3');
    assert.equal(w.settings.ai_mode, 'assist');
    assert.equal(w.settings.risk.max_open_positions, 0);
    assert.equal(w.archive_file, 'archive/intraday/20261208_084500_intraday.json');
    // the settings map is not handed out: it is the one part of a record a credential could ever sit in
    assert.equal(JSON.stringify(w).includes('GOLD_RISK_USD_PER_TRADE'), false);
});

test('the short form of the trade list', () => {
    assert.deepEqual(tradeWhyBrief(ORDER), {
        playbook: 'intraday #2', confidence: 7, reason: 'First break of the Asian range, below EMA200(1h)', ai_verdict: 'CONFIRM',
        session: null,
        review: null,
    });
    assert.equal(tradeWhyBrief(null), null);
});

// two reviews as the trade manager stores them (TradeReview of src/gold/domain/trade-review.ts)
const HELD = {
    at: '2026-12-15T02:10:00.000Z', kind: 'position', trigger: 'stalled', key: 'stalled',
    why: '6 hours after the fill the trade has not shown +1R (open result -0.41R, best +0.12R)',
    mode: 'act', price: 1.08647, open_r: -0.41, best_r: 0.12, stop: 1.08748, target: 1.08279,
    action: 'HOLD', new_stop: null, confidence: 6, reason: 'The range still holds below the level', applied: false, note: null,
};
const CLOSED = {
    at: '2026-12-15T04:46:30.000Z', kind: 'position', trigger: 'near_stop', key: 'near_stop',
    why: 'the open result is -0.83R, 0.17R from the first stop, which has not been moved',
    mode: 'act', price: 1.08719, open_r: -0.83, best_r: 0.12, stop: 1.08748, target: 1.08279,
    action: 'CLOSE', new_stop: null, confidence: 7, reason: 'The break has failed: price is back inside the range', applied: true, note: null,
};

test('the trade reviews of the order are read back: which trigger fired, what the AI answered, what was done', () => {
    const w = tradeWhy({ ...ORDER, reviews: [HELD, CLOSED] });
    assert.equal(w.reviews.length, 2);
    // the internal key of a trigger is not handed out; everything a reader needs is
    const { key, ...closed } = CLOSED;
    assert.equal(key, 'near_stop');
    assert.deepEqual(w.reviews[1], closed);
    assert.equal(w.reviews[0].action, 'HOLD');
    assert.equal(w.reviews[0].applied, false);
    // the trade list says in short what the review that changed the trade said
    assert.deepEqual(tradeWhyBrief({ ...ORDER, reviews: [HELD, CLOSED] }).review, {
        trigger: 'near_stop', why: CLOSED.why, action: 'CLOSE', confidence: 7, reason: CLOSED.reason,
    });
    // a review that changed nothing is not what closed or moved the trade
    assert.equal(tradeWhyBrief({ ...ORDER, reviews: [HELD] }).review, null);
    // an answer in advise mode was not applied either
    assert.equal(tradeWhyBrief({ ...ORDER, reviews: [{ ...CLOSED, mode: 'advise', applied: false }] }).review, null);
});

test('an order without reviews, and a damaged list, read as no reviews', () => {
    assert.deepEqual(tradeWhy(ORDER).reviews, []);
    assert.deepEqual(NOT_RECORDED.reviews, []);
    assert.deepEqual(tradeWhy({ ...ORDER, reviews: 'x' }).reviews, []);
    const odd = tradeWhy({ ...ORDER, reviews: [null, 7, { trigger: 'day_end', applied: 'yes' }] }).reviews;
    assert.equal(odd.length, 1);
    assert.equal(odd[0].trigger, 'day_end');
    assert.equal(odd[0].applied, false, 'only a stored true counts as done');
    assert.equal(odd[0].reason, null);
});

test('the intraday session of the round is read back by name, with its hours and its range', () => {
    const inSession = (key) => ({ ...ORDER, context: { ...ORDER.context, guards: { ...ORDER.context.guards, intraday_session: key } } });
    assert.equal(tradeWhyBrief(inSession('new-york-open')).session, 'New York open');
    assert.deepEqual(tradeWhy(inSession('new-york-open')).session, {
        key: 'new-york-open', name: 'New York open', range: '03:00–09:00 New York range', entries: '09:10–12:00 New York',
    });
    assert.deepEqual(tradeWhy(inSession('london')).session, {
        key: 'london', name: 'London open', range: 'Asian range', entries: '02:30–07:00 New York',
    });
    // a record from before sessions existed, and a key this build does not know
    assert.equal(tradeWhy(ORDER).session, null);
    assert.equal(tradeWhy(inSession('lunch')).session, null);
    assert.equal(tradeWhyBrief(inSession(null)).session, null);
});

test('a position without an order record says so, and an old record without a trace still reads', () => {
    assert.equal(tradeWhy(null).recorded, false);
    assert.deepEqual(tradeWhy(undefined), NOT_RECORDED);
    const old = tradeWhy({ uuid: 'gold-swing-9', reason: 'r', confidence: 6, mode: 'SWING' });
    assert.equal(old.recorded, true);
    assert.equal(old.decided.reason, 'r');
    assert.equal(old.rule, null);
    assert.equal(old.ai, null, 'no stored answer = the AI was not asked, or the record is older than the trace');
    assert.equal(old.sizing, null);
    assert.equal(old.guards, null);
    assert.equal(old.archive_file, null);
});
