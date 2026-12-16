/**
 * Trade review: an open position or a waiting order is looked at again, by the AI, at the moment
 * something happens to it (a trigger), once per trigger. The answer can only take risk off.
 *
 * 15 Dec 2026: trades that had shown +1R to +1.6R closed at the lock (+0.1R), and limit orders
 * waited through two sessions with nobody asking whether their reason still held. Fixed rules for
 * those moments were replayed on 2018-2024 first and none beat the existing management
 * (docs/strategy-research.md, addendum R), so the question is asked case by case instead.
 *
 * 16 Dec 2026: a swing order 104 pips from the market (1.39 times its stop distance) waited six
 * hours with only the 12-hour cap to end it. Measured on 2018-2024 (addendum T): of 560 setups a
 * full stop distance or more from their entry, 4 filled later. That moment ("out of reach") is
 * answered by the record, not by the AI: cancelled without a question.
 *
 *  - domain/trade-review.ts: which moment fires, what an answer may do
 *  - GoldGeminiService.review: the question and the reading of the answer
 *  - GoldAutomateService: stops first, then at most one question per pass; act / advise / off
 *
 * Uses dist/ (no broker, no network): npm run build:api && node --test test/trade-review.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const R = require(path.join(DIST, 'gold/domain/trade-review'));
const { GoldAutomateService } = require(path.join(DIST, 'gold/gold-automate.service'));
const { GoldGeminiService } = require(path.join(DIST, 'gold/ai/gold-gemini.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));
const { RULE_DEFAULTS } = require(path.join(DIST, 'gold/domain/rule-defaults'));

const EUR = INSTRUMENTS.EURUSD;
const EUR_ID = 1;
const utc = (s) => Date.parse(`${s}Z`);
const HOUR = 3_600_000;
const NOW = utc('2026-01-14T12:00:00'); // Wednesday 07:00 New York: the London session
const none = new Set();

// a BUY at 1.1000 with a 15-pip stop and a 2R target; `r` puts the price at that open result
const ENTRY = 1.1;
const STOP = 1.0985;
const TARGET = 1.103;
const at = (r) => Number((ENTRY + r * (ENTRY - STOP)).toFixed(5));
const view = (over = {}) => ({
    mode: 'intraday',
    dir: 1,
    entry: ENTRY,
    firstStop: STOP,
    stop: STOP,
    target: TARGET,
    openedAt: NOW - HOUR,
    price: at(0.2),
    bestR: 0.2,
    ...over,
});

// ---------------------------------------------------------------------------------------------
// domain: the triggers of an open position
// ---------------------------------------------------------------------------------------------
test('the setting: off, advise or act; anything else is not a setting', () => {
    assert.equal(R.parseReviewMode('act'), 'act');
    assert.equal(R.parseReviewMode(' Advise '), 'advise');
    assert.equal(R.parseReviewMode('OFF'), 'off');
    assert.equal(R.parseReviewMode('on'), null);
    assert.equal(R.parseReviewMode(''), null);
    assert.equal(R.parseReviewMode(undefined), null);
    assert.equal(RULE_DEFAULTS.trade_review, 'act', 'on by default: the purpose is to keep profit, not to watch it go');
});

test('a quiet trade has no trigger', () => {
    assert.equal(R.positionTrigger(view(), NOW, none), null);
    assert.equal(R.positionTrigger(view({ price: at(-0.5), bestR: 0.1 }), NOW, none), null);
    assert.equal(R.positionTrigger(view({ price: at(0.9), bestR: 0.9, target: at(3) }), NOW, none), null);
});

test('the open result in R is measured on the first stop, for a buy and for a sell', () => {
    assert.equal(R.openR(view({ price: at(1) })).toFixed(2), '1.00');
    const sell = { dir: -1, entry: 1.07662, firstStop: 1.07862, price: 1.07462 };
    assert.equal(R.openR(sell).toFixed(2), '1.00');
    assert.equal(R.openR({ dir: 1, entry: 1.1, firstStop: 1.1, price: 1.2 }), null, 'no stop distance: no R');
    assert.equal(R.positionTrigger(view({ firstStop: 1.2 }), NOW, none), null, 'a stop on the wrong side: nothing is asked');
});

test('+1R: the first look at what is worth keeping, once', () => {
    const f = R.positionTrigger(view({ price: at(1.03), bestR: 1.03, stop: at(0.1), target: at(3) }), NOW, none);
    assert.equal(f.trigger, 'profit_1r');
    assert.match(f.why, /shows \+1\.03R for the first time; the stop now locks \+0\.10R/);
    const again = R.positionTrigger(view({ price: at(1.2), bestR: 1.2, stop: at(0.1), target: at(3) }), NOW, new Set(['profit_1r']));
    assert.equal(again, null);
});

test('gave back half of its best: from +0.6R, below the lock, and once per whole R of the best', () => {
    // best +0.8R, back at +0.4R: the case the replay shows ending at the first stop every time
    const low = R.positionTrigger(view({ price: at(0.4), bestR: 0.8 }), NOW, none);
    assert.equal(low.trigger, 'gave_back');
    assert.equal(low.key, 'gave_back:0');
    assert.match(low.why, /showed \+0\.80R and is back at \+0\.40R/);
    // not yet half
    assert.equal(R.positionTrigger(view({ price: at(0.45), bestR: 0.8 }), NOW, none), null);
    // a best below +0.6R is noise, not profit
    assert.equal(R.positionTrigger(view({ price: at(0.1), bestR: 0.5 }), NOW, none), null);
    // a later, higher best is a new question; the same one is not asked twice
    const done = new Set(['gave_back:0', 'profit_1r']);
    assert.equal(R.positionTrigger(view({ price: at(0.4), bestR: 0.9 }), NOW, done), null);
    const high = R.positionTrigger(view({ price: at(0.7), bestR: 1.4, stop: at(0.1), target: at(3) }), NOW, done);
    assert.equal(high.key, 'gave_back:1');
});

test('near the target: 80% of the way', () => {
    const f = R.positionTrigger(view({ price: at(1.6), bestR: 1.6, stop: at(0.85) }), NOW, new Set(['profit_1r']));
    assert.equal(f.trigger, 'near_target');
    assert.match(f.why, /covered 80% of the way to the target/);
    assert.equal(R.positionTrigger(view({ price: at(1.5), bestR: 1.5, stop: at(0.75) }), NOW, new Set(['profit_1r'])), null);
    // no target: no such moment
    assert.equal(R.positionTrigger(view({ price: at(1.6), bestR: 1.6, target: null }), NOW, new Set(['profit_1r'])), null);
});

test('near the first stop: only while that stop has not been moved', () => {
    const f = R.positionTrigger(view({ price: at(-0.72), bestR: 0.1 }), NOW, none);
    assert.equal(f.trigger, 'near_stop');
    assert.match(f.why, /-0\.72R, 0\.28R from the first stop/);
    assert.equal(R.positionTrigger(view({ price: at(-0.69), bestR: 0.1 }), NOW, none), null);
});

test('stalled: six hours for intraday, three days for swing, and only before the lock', () => {
    const six = NOW - 6 * HOUR;
    assert.equal(R.positionTrigger(view({ openedAt: six }), NOW, none).trigger, 'stalled');
    assert.equal(R.positionTrigger(view({ openedAt: six + 60_000 }), NOW, none), null);
    assert.equal(R.positionTrigger(view({ openedAt: six, mode: 'swing' }), NOW, none), null);
    assert.equal(R.positionTrigger(view({ openedAt: NOW - 72 * HOUR, mode: 'swing' }), NOW, none).trigger, 'stalled');
    assert.equal(R.positionTrigger(view({ openedAt: six, mode: 'scalp' }), NOW, none), null, 'a scalp has its own time exit');
    // locked: it has shown +1R, it is not stalled
    assert.equal(R.positionTrigger(view({ openedAt: six, stop: at(0.1), bestR: 1.1, price: at(0.6) }), NOW, new Set(['profit_1r'])), null);
});

test('the day end: an intraday trade still open at 16:30 New York, Monday to Thursday, once a day', () => {
    const wed = utc('2026-01-14T21:30:00'); // 16:30 New York
    const open = view({ openedAt: wed - 2 * HOUR });
    const f = R.positionTrigger(open, wed, none);
    assert.equal(f.trigger, 'day_end');
    assert.match(f.why, /16:30 New York and this intraday trade is still open/);
    assert.equal(R.positionTrigger(open, wed - 60_000, none), null, '16:29: not yet');
    assert.equal(R.positionTrigger(open, utc('2026-01-14T21:55:00'), none), null, '16:55: the rollover hour has begun');
    assert.equal(R.positionTrigger({ ...open, mode: 'swing' }, wed, none), null, 'a swing trade is meant to stay overnight');
    assert.equal(R.positionTrigger(open, wed, new Set([f.key])), null);
    const thu = R.positionTrigger(view({ openedAt: wed + 22 * HOUR }), wed + 24 * HOUR, new Set([f.key]));
    assert.equal(thu.trigger, 'day_end', 'the next day is a new question');
    assert.notEqual(thu.key, f.key);
    // summer time: 16:30 New York = 20:30 UTC
    assert.equal(R.positionTrigger(view({ openedAt: utc('2026-07-15T19:00:00') }), utc('2026-07-15T20:30:00'), none).trigger, 'day_end');
});

test('the weekend: every mode on Friday from 16:00 New York, before the close at 16:55', () => {
    const fri = utc('2026-01-16T21:00:00'); // Friday 16:00 New York
    for (const mode of ['intraday', 'swing', 'position']) {
        const f = R.positionTrigger(view({ mode, openedAt: fri - HOUR }), fri, none);
        assert.equal(f.trigger, 'weekend', mode);
        assert.match(f.why, /Friday 16:00 New York/);
    }
    assert.equal(R.positionTrigger(view({ openedAt: fri - HOUR }), fri - 60_000, none), null);
    assert.equal(R.positionTrigger(view({ openedAt: fri - HOUR }), utc('2026-01-16T21:55:00'), none), null);
    // on a Friday the weekend is the question, not the day end
    assert.equal(R.positionTrigger(view({ openedAt: fri - HOUR }), utc('2026-01-16T21:30:00'), none).trigger, 'weekend');
});

test('one trigger at a time, the most urgent first; the next one is found at the next look', () => {
    const wed = utc('2026-01-14T21:30:00');
    const v = view({ price: at(-0.8), bestR: 0.1, openedAt: wed - 8 * HOUR });
    const first = R.positionTrigger(v, wed, none);
    assert.equal(first.trigger, 'near_stop');
    const second = R.positionTrigger(v, wed, new Set([first.key]));
    assert.equal(second.trigger, 'day_end');
    const third = R.positionTrigger(v, wed, new Set([first.key, second.key]));
    assert.equal(third.trigger, 'stalled');
    assert.equal(R.positionTrigger(v, wed, new Set([first.key, second.key, third.key])), null);
});

// ---------------------------------------------------------------------------------------------
// domain: the triggers of a waiting order
// ---------------------------------------------------------------------------------------------
// a swing SELL LIMIT at 1.09691, stop 80 pips above, target 182 pips below
const order = (over = {}) => ({
    mode: 'swing',
    dir: -1,
    kind: 'LIMIT',
    entry: 1.09691,
    stop: 1.10491,
    target: 1.07871,
    since: NOW - 30 * 60_000,
    price: 1.09,
    ...over,
});

test('the session blocks follow the New York clock; Asia belongs to the day it runs into', () => {
    assert.equal(R.sessionBlock(utc('2026-01-14T12:00:00')).name, 'London'); // 07:00
    assert.equal(R.sessionBlock(utc('2026-01-14T13:00:00')).name, 'New York'); // 08:00
    assert.equal(R.sessionBlock(utc('2026-01-14T07:29:00')).name, 'Asia'); // 02:29
    assert.equal(R.sessionBlock(utc('2026-01-14T07:30:00')).name, 'London'); // 02:30
    assert.equal(R.sessionBlock(utc('2026-01-14T22:00:00')).name, 'Asia'); // 17:00
    // 17:00 on Wednesday and 02:00 on Thursday are one Asia session
    assert.equal(R.sessionBlock(utc('2026-01-14T22:00:00')).id, R.sessionBlock(utc('2026-01-15T07:00:00')).id);
    // the London sessions of two days are two sessions
    assert.notEqual(R.sessionBlock(utc('2026-01-14T12:00:00')).id, R.sessionBlock(utc('2026-01-15T12:00:00')).id);
    // summer time: 02:30 New York = 06:30 UTC
    assert.equal(R.sessionBlock(utc('2026-07-15T06:30:00')).name, 'London');
});

test('a fresh order far from the market has no trigger', () => {
    assert.equal(R.orderTrigger(order(), NOW, none), null);
});

test('a session change: the order was set in one session and still waits in the next', () => {
    const f = R.orderTrigger(order({ since: NOW - 6 * HOUR }), NOW, none); // 01:00 New York = Asia
    assert.equal(f.trigger, 'session_change');
    assert.match(f.why, /set in the Asia session and it is now the London session/);
    assert.equal(R.orderTrigger(order({ since: NOW - 6 * HOUR }), NOW, new Set(['session_change'])), null);
});

test('about to fill: within a quarter of the stop distance, for a setup at least an hour old', () => {
    const near = order({ price: 1.09691 - 0.002, since: NOW - 2 * HOUR }); // 20 pips away, the stop is 80
    assert.equal(R.orderTrigger(near, NOW, none).trigger, 'about_to_fill');
    assert.equal(R.orderTrigger({ ...near, price: 1.09691 - 0.0021 }, NOW, none), null);
    assert.equal(R.orderTrigger({ ...near, since: NOW - 59 * 60_000 }, NOW, none), null, 'it was looked at when it was sent');
    assert.equal(R.orderTrigger({ ...near, stop: null }, NOW, none), null, 'no stop on record: no distance to measure');
});

test('the target first: the market reached the order\'s target without filling it', () => {
    const f = R.orderTrigger(order({ price: 1.0787 }), NOW, none);
    assert.equal(f.trigger, 'target_first');
    assert.equal(R.orderTrigger(order({ price: 1.0788 }), NOW, none), null);
    const buy = order({ dir: 1, entry: 1.08, stop: 1.072, target: 1.0982, price: 1.0983 });
    assert.equal(R.orderTrigger(buy, NOW, none).trigger, 'target_first');
});

test('out of reach: a swing limit order a full stop distance from the price, an hour after its setup; the record answers', () => {
    // the stop is 80 pips: at 1.08891 the price is exactly one stop distance below the SELL entry
    const far = order({ price: 1.08891, since: NOW - HOUR });
    const f = R.orderTrigger(far, NOW, none);
    assert.equal(f.trigger, 'out_of_reach');
    assert.equal(f.key, 'out_of_reach');
    assert.match(f.why, /the price is 1\.00 stop distances from the entry, 1 hours after the setup was found/);
    // no question: the answer and its measured reason come with the moment
    assert.equal(f.verdict.action, 'CANCEL');
    assert.match(f.verdict.reason, /^out of reach: the price is 1\.00 times the stop distance from the entry \(limit 1\)\./);
    assert.match(f.verdict.reason, /On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2\.97R together/);
    // the owner's order of 16 Dec: SELL 1.08397, stop 1.09150, the market at 1.07352 six hours on
    const owner = order({ entry: 1.08397, stop: 1.0915, target: 1.0606, price: 1.07352, since: NOW - 6 * HOUR });
    assert.match(R.orderTrigger(owner, NOW, none).why, /1\.39 stop distances from the entry, 6 hours after/);
    // nearer than that, or younger than an hour: not this moment
    assert.equal(R.orderTrigger({ ...far, price: 1.08901 }, NOW, none), null);
    assert.equal(R.orderTrigger({ ...far, since: NOW - 59 * 60_000 }, NOW, none), null);
    // a buy waits below the market
    const buy = order({ dir: 1, entry: 1.08, stop: 1.072, target: 1.0982, price: 1.0881, since: NOW - HOUR });
    assert.equal(R.orderTrigger(buy, NOW, none).trigger, 'out_of_reach');
    assert.equal(R.orderTrigger({ ...buy, price: 1.0879 }, NOW, none), null);
    // only where it was measured: swing. No stop on record: no distance to measure
    assert.equal(R.orderTrigger({ ...far, mode: 'position' }, NOW, none), null);
    assert.equal(R.orderTrigger({ ...far, mode: 'intraday' }, NOW, none), null);
    assert.equal(R.orderTrigger({ ...far, stop: null }, NOW, none), null);
    assert.deepEqual(R.REVIEW_LIMITS.outOfReach, { swing: 1 });
    // it comes before the moments that need a question, and once decided the next one is found
    const both = order({ price: 1.0787, since: NOW - HOUR });
    assert.equal(R.orderTrigger(both, NOW, none).trigger, 'out_of_reach');
    assert.equal(R.orderTrigger(both, NOW, new Set(['out_of_reach'])).trigger, 'target_first');
    assert.equal(R.orderTrigger(order({ price: 1.0787 }), NOW, none).verdict, undefined, 'a moment that is asked carries no answer');
});

test('a stop order is never reviewed: it enters with the move and lives two hours', () => {
    assert.equal(R.orderTrigger(order({ kind: 'STOP', since: NOW - 6 * HOUR, price: 1.0787 }), NOW, none), null);
});

// ---------------------------------------------------------------------------------------------
// domain: what an answer may do
// ---------------------------------------------------------------------------------------------
const answer = (action, stop = null) => ({ action, stop, confidence: 7, reason: 'r' });

test('an answer can only take risk off: a stop is accepted when it protects more and leaves room', () => {
    const v = view({ price: at(1.2), bestR: 1.2, stop: at(0.1) });
    assert.deepEqual(R.checkPositionAnswer(v, answer('TIGHTEN', at(0.6))), { action: 'TIGHTEN', stop: at(0.6), refused: null });
    assert.deepEqual(R.checkPositionAnswer(v, answer('close')), { action: 'CLOSE', stop: null, refused: null });
    assert.deepEqual(R.checkPositionAnswer(v, answer('HOLD')), { action: 'HOLD', stop: null, refused: null });
    // a stop behind the one held now is a wider stop
    const wider = R.checkPositionAnswer(v, answer('TIGHTEN', at(-0.5)));
    assert.equal(wider.action, 'HOLD');
    assert.match(wider.refused, /does not protect more/);
    assert.equal(R.checkPositionAnswer(v, answer('TIGHTEN', at(0.1))).action, 'HOLD', 'the same stop is no change');
    // a stop right under the price is a close in disguise
    const tight = R.checkPositionAnswer(v, answer('TIGHTEN', at(1.0)));
    assert.equal(tight.action, 'HOLD');
    assert.match(tight.refused, /0\.20R from the price \(minimum 0\.25R\)/);
    assert.equal(R.checkPositionAnswer(v, answer('TIGHTEN', at(0.9))).action, 'TIGHTEN');
    // a stop on the far side of the price
    assert.equal(R.checkPositionAnswer(v, answer('TIGHTEN', at(1.5))).action, 'HOLD');
    // no price, or something that is not an action
    assert.match(R.checkPositionAnswer(v, answer('TIGHTEN')).refused, /without a stop price/);
    assert.match(R.checkPositionAnswer(v, answer('ADD')).refused, /unknown action "ADD"/);
    assert.equal(R.checkPositionAnswer(v, answer('WIDEN', at(-2))).action, 'HOLD');
});

test('the same for a sell: the stop comes down, never up', () => {
    const v = { mode: 'intraday', dir: -1, entry: 1.07662, firstStop: 1.07862, stop: 1.07638, target: 1.07227, openedAt: NOW, price: 1.074, bestR: 1.31 };
    assert.equal(R.checkPositionAnswer(v, answer('TIGHTEN', 1.0752)).action, 'TIGHTEN');
    assert.equal(R.checkPositionAnswer(v, answer('TIGHTEN', 1.0779)).action, 'HOLD', 'above the stop held now');
    assert.equal(R.checkPositionAnswer(v, answer('TIGHTEN', 1.0743)).action, 'HOLD', '0.15R above the price');
});

test('a waiting order is kept or cancelled; anything else keeps it', () => {
    assert.deepEqual(R.checkOrderAnswer(answer('cancel')), { action: 'CANCEL', refused: null });
    assert.deepEqual(R.checkOrderAnswer(answer('KEEP')), { action: 'KEEP', refused: null });
    assert.match(R.checkOrderAnswer(answer('MOVE')).refused, /unknown action "MOVE"/);
});

// ---------------------------------------------------------------------------------------------
// the question and the answer (GoldGeminiService.review), with the provider stubbed
// ---------------------------------------------------------------------------------------------
function gemini(reply, { key = 'k', finish = 'STOP' } = {}) {
    const svc = new GoldGeminiService({ get: (k, d) => (k === 'GEMINI_API_KEY' ? key : d) });
    const sent = [];
    const logs = [];
    svc.logger = { log: (m) => logs.push(m), warn: (m) => logs.push(m), error: (m) => logs.push(m), debug() {} };
    svc.getClient = () => ({
        models: {
            generateContent: async (args) => {
                sent.push(args);
                if (reply instanceof Error) throw reply;
                return { text: typeof reply === 'string' ? reply : JSON.stringify(reply), candidates: [{ finishReason: finish }] };
            },
        },
    });
    return { svc, sent, logs };
}
const ASK = {
    kind: 'position',
    mode: 'intraday',
    side: 'BUY',
    lots: 0.69,
    entry: ENTRY,
    firstStop: STOP,
    stop: at(0.1),
    target: TARGET,
    price: at(1.03),
    openR: 1.03,
    bestR: 1.03,
    ageMin: 95,
    playbook: 'intraday #2',
    entryReason: 'range break of the Asian high',
    trigger: 'profit_1r',
    why: 'the trade shows +1.03R for the first time; the stop now locks +0.10R',
    others: ['GBPUSD SELL open at 1.28647'],
};
const CTX = { profile: EUR, news: [], now: new Date(NOW) };

test('the question states the trigger, the trade in R and what else is open; the instructions allow risk off only', async () => {
    const { svc, sent } = gemini({ action: 'TIGHTEN', stop: 1.100812, confidence: 8, reason: 'lower high on the 15m' });
    const out = await svc.review(ASK, null, CTX);
    assert.deepEqual(out, { action: 'TIGHTEN', stop: 1.10081, confidence: 8, reason: 'lower high on the 15m' });
    const { contents, config } = sent[0];
    assert.match(contents, /## Why you are asked \(trigger: profit_1r\)/);
    assert.match(contents, /EURUSD BUY 0\.69 lot · mode intraday · intraday #2/);
    assert.match(contents, /open result \+1\.03R · best so far \+1\.03R/);
    assert.match(contents, /first stop 1\.09850 \(1R = 15\.0 pips\) · stop held now 1\.10015 \(\+0\.10R\) · target 1\.10300 \(\+2\.00R\)/);
    assert.match(contents, /open for 95 min/);
    assert.match(contents, /why it was opened: range break of the Asian high/);
    assert.match(contents, /- GBPUSD SELL open at 1\.28647/);
    assert.match(contents, /Decide: HOLD, TIGHTEN \(with the new stop\) or CLOSE\./);
    assert.match(config.systemInstruction, /You may never widen a stop, move a target, add to a position or open anything/);
    assert.match(config.systemInstruction, /at least 0\.25R from the current price/);
    assert.deepEqual(config.responseJsonSchema.properties.action.enum, ['HOLD', 'TIGHTEN', 'CLOSE']);
    assert.equal(config.responseMimeType, 'application/json');
});

test('a waiting order is asked KEEP or CANCEL, with its distance to the entry', async () => {
    const { svc, sent } = gemini({ action: 'CANCEL', confidence: 6, reason: 'the 4h trend has turned up' });
    const ask = { ...ASK, kind: 'order', mode: 'swing', side: 'SELL', lots: null, entry: 1.09691, firstStop: 1.10491, stop: 1.10491, target: 1.07871, price: 1.09, openR: null, bestR: null, ageMin: 360, trigger: 'session_change', why: 'the order was set in the Asia session and it is now the London session', others: [] };
    const out = await svc.review(ask, null, CTX);
    assert.equal(out.action, 'CANCEL');
    assert.equal(out.stop, null);
    const { contents, config } = sent[0];
    assert.match(contents, /## The waiting order/);
    assert.match(contents, /stop 1\.10491 · target 1\.07871 · distance from the price to the entry 69\.1 pips/);
    assert.match(contents, /waiting for 6\.0 h/);
    assert.match(contents, /- nothing else/);
    assert.match(contents, /Decide: KEEP or CANCEL\./);
    assert.deepEqual(config.responseJsonSchema.properties.action.enum, ['KEEP', 'CANCEL']);
    assert.match(config.systemInstruction, /You may never move the order, its stop or its target, or open anything/);
});

test('an answer that cannot be used is no answer: the trade is left as it is', async () => {
    const bad = [
        'not json',
        '[]',
        { action: 'ADD', confidence: 9, reason: 'x' },
        { action: 'CANCEL', confidence: 9, reason: 'an order action for a position' },
        { action: 'TIGHTEN', confidence: 9, reason: 'no stop' },
        { action: 'TIGHTEN', stop: -1, confidence: 9, reason: 'x' },
        new Error('503 overloaded'),
    ];
    for (const reply of bad) {
        const { svc } = gemini(reply);
        assert.equal(await svc.review(ASK, null, CTX), null, JSON.stringify(reply));
    }
    assert.equal(await gemini({ action: 'HOLD', confidence: 5, reason: 'x' }, { finish: 'MAX_TOKENS' }).svc.review(ASK, null, CTX), null, 'cut off');
    const noKey = gemini({ action: 'CLOSE', confidence: 9, reason: 'x' }, { key: '' });
    assert.equal(await noKey.svc.review(ASK, null, CTX), null);
    assert.equal(noKey.sent.length, 0, 'without a key nothing is sent');
    // the confidence is clamped to 0-10, a long reason is cut
    const { svc } = gemini({ action: 'hold', confidence: 99, reason: 'x'.repeat(900) });
    const ok = await svc.review(ASK, null, CTX);
    assert.equal(ok.action, 'HOLD');
    assert.equal(ok.confidence, 10);
    assert.equal(ok.reason.length, 600);
});

test('a review counts against the month\'s AI calls and leaves the day\'s to the entry checks', () => {
    const { svc } = gemini({});
    const now = new Date(NOW);
    assert.equal(svc.tryConsumeMonth(2, now), true);
    assert.equal(svc.tryConsumeMonth(2, now), true);
    assert.equal(svc.tryConsumeMonth(2, now), false, 'the month is full');
    assert.equal(svc.tryConsumeMonth(0, now), true, '0 = no cap');
    // three reviews were made: the day's count of the entry checks has not moved
    assert.equal(svc.tryConsume(1, now, 0), true);
    assert.equal(svc.tryConsume(1, now, 0), false);
    // and the entry check counts in the same month
    assert.equal(svc.tryConsumeMonth(4, now), false, 'three reviews and one entry check');
    assert.equal(svc.tryConsumeMonth(5, now), true);
});

// ---------------------------------------------------------------------------------------------
// the loop: manageOpenPositions moves the stops, then asks
// ---------------------------------------------------------------------------------------------
const POS_ID = 501;
const pos = (over = {}) => ({
    positionId: POS_ID,
    price: ENTRY,
    stopLoss: STOP,
    tradeData: { symbolId: EUR_ID, tradeSide: 1, volume: 6900000, openTimestamp: NOW - HOUR },
    ...over,
});
const ord = (over = {}) => ({
    uuid: 'gold-intraday-abc',
    positionId: POS_ID,
    strategy: 'GOLD_AI',
    mode: 'INTRADAY',
    price: ENTRY,
    stopLoss: STOP,
    takeProfit: TARGET,
    playbookRef: 'intraday #2',
    reason: 'range break',
    ...over,
});
/** a waiting order as the broker lists it: a limit price for a LIMIT order, a stop price for a STOP */
const waiting = (orderId, clientOrderId, over = {}) => ({
    orderId,
    limitPrice: 1.09691,
    clientOrderId,
    tradeData: { symbolId: EUR_ID, tradeSide: 2 },
    ...over,
});
const DOC = { stopLoss: 1.10491, takeProfit: 1.07871, playbookRef: 'swing #1', reason: 'pullback to the 4h EMA' };

function bot(t, { positions = [], orders = [], waiting: pending = [], docs = {}, settings = {}, price = at(0.2), reply = null, key = 'k', quota = true, enabled = true } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    const calls = { asked: [], amended: [], closed: [], marked: [], reviews: [], cancelled: [], status: [], told: [], said: [], locked: [] };
    const state = { now: NOW, price, positions, waiting: pending, reply, quota, key };
    o.logger = { log() {}, warn() {}, error: (m) => calls.said.push({ level: 'error', message: m }), debug() {} };
    o.overrides = new Map(Object.entries(settings));
    o.configService = { get: (k, d) => d };
    o.posMgr = new Map();
    o.flatTried = new Map();
    o.setups = new Map();
    o.runtimeEnabled = enabled;
    o.loopOffSince = null;
    o.activity = { push: (level, message, mode) => calls.said.push({ level, message, mode }) };
    o.instruments = {
        cachedSymbolId: (p) => (p.key === 'EURUSD' ? EUR_ID : null),
        profileBySymbolId: (id) => (id === EUR_ID ? EUR : null),
    };
    o.ctraderService = {
        isAuthorized: true,
        activeAccountId: 1,
        getPositions: async () => ({ position: state.positions, order: state.waiting }),
        closePosition: async (id, volume) => calls.closed.push({ id, volume }),
        amendPositionSLTP: async (...a) => calls.amended.push(a),
        cancelOrder: async (id) => {
            if (!state.waiting.some((w) => w.orderId === id)) throw new Error('ORDER_NOT_FOUND');
            calls.cancelled.push(id);
            state.waiting = state.waiting.filter((w) => w.orderId !== id);
        },
        // the newest M1 bar: low + deltaClose, in 1/100000 of the price
        request: async () => ({ trendbar: [{ low: Math.round(state.price * 100_000), deltaClose: 0 }] }),
    };
    o.ordersService = {
        findByPositionIds: async () => orders,
        findByUuid: async (uuid) => docs[uuid] ?? null,
        attachMeta: async (uuid, meta) => calls.marked.push({ uuid, meta }),
        addReview: async (uuid, review) => calls.reviews.push({ uuid, ...review }),
        updateOrderStatus: async (uuid, status, details) => calls.status.push({ uuid, status, details }),
    };
    o.telegramService = {
        notifyOrderSuccess: async (m) => calls.locked.push(m),
        notifyError: async () => {},
        notifyInfo: async (m) => calls.told.push(m),
    };
    o.goldGeminiService = {
        get apiKey() {
            return state.key;
        },
        // a review counts against the month's AI calls only: the day's belong to the entry checks
        tryConsume: () => assert.fail('a trade review must not use up the daily AI calls of the entry checks'),
        tryConsumeMonth: () => state.quota,
        review: async (ask) => {
            calls.asked.push(ask);
            return typeof state.reply === 'function' ? state.reply(ask) : state.reply;
        },
    };
    o.getData = async () => ({ series: {} });
    o.newsForAssist = async () => [];
    // one clock for the whole test: passes may overlap
    const real = Date.now;
    Date.now = () => state.now;
    t.after(() => {
        Date.now = real;
    });
    const run = (over = {}) => {
        Object.assign(state, over);
        return o.manageOpenPositions();
    };
    return { o, calls, state, run };
}
const hold = { action: 'HOLD', stop: null, confidence: 6, reason: 'the 15m trend is intact' };
const tighten = (r) => ({ action: 'TIGHTEN', stop: at(r), confidence: 8, reason: 'a lower high on the 15m' });
const close = { action: 'CLOSE', stop: null, confidence: 8, reason: 'closed back through the range edge' };
const cancel = { action: 'CANCEL', stop: null, confidence: 7, reason: 'the 4h trend has turned up' };
const keep = { action: 'KEEP', stop: null, confidence: 6, reason: 'the pullback is ordinary' };

test('at +1R the lock goes in first, then the AI is asked once and its tighter stop is set with the target kept', async (t) => {
    const { calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: tighten(0.53) });
    await run();
    assert.deepEqual(calls.amended, [
        [POS_ID, at(0.1), TARGET], // the fixed lock
        [POS_ID, at(0.53), TARGET], // the review
    ]);
    assert.equal(calls.asked.length, 1);
    const ask = calls.asked[0];
    assert.equal(ask.kind, 'position');
    assert.equal(ask.trigger, 'profit_1r');
    assert.equal(ask.side, 'BUY');
    assert.equal(ask.lots, 0.69);
    assert.equal(ask.stop, at(0.1), 'the question carries the stop as the lock left it');
    assert.equal(ask.firstStop, STOP);
    assert.equal(ask.playbook, 'intraday #2');
    // the record on the order: what was asked, what the trade had, what was done
    const r = calls.reviews[0];
    assert.equal(r.uuid, 'gold-intraday-abc');
    assert.equal(r.kind, 'position');
    assert.equal(r.key, 'profit_1r');
    assert.equal(r.mode, 'act');
    assert.equal(r.action, 'TIGHTEN');
    assert.equal(r.stop, at(0.1));
    assert.equal(r.new_stop, at(0.53));
    assert.equal(r.target, TARGET);
    assert.equal(r.applied, true);
    assert.equal(r.open_r.toFixed(2), '1.03');
    assert.equal(r.at, new Date(NOW).toISOString());
    assert.match(calls.told[0], /EURUSD\] trade review of position 501: TIGHTEN — stop 1\.10015 → 1\.10080 \(done\)/);
    assert.match(calls.told[0], /AI \(8\/10\): a lower high on the 15m/);
    // the next pass: the same moment is not asked again, and nothing moves
    await run({ now: NOW + 60_000 });
    assert.equal(calls.asked.length, 1);
    assert.equal(calls.amended.length, 2);
});

test('CLOSE: the position is closed whole and its order is marked for the ledger', async (t) => {
    const { o, calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close });
    await run();
    assert.equal(calls.asked[0].trigger, 'near_stop');
    assert.deepEqual(calls.closed, [{ id: POS_ID, volume: 6900000 }]);
    assert.equal(calls.marked[0].uuid, 'gold-intraday-abc');
    assert.equal(calls.marked[0].meta.reviewCloseAt.getTime(), NOW);
    // what the review said is on the order before the close goes out: the journal's CLOSED line quotes it
    assert.match(calls.marked[0].meta.reviewClose.why, /^the open result is -0\.72R/);
    assert.equal(calls.marked[0].meta.reviewClose.reason, calls.reviews[0].reason);
    assert.equal(calls.marked[0].meta.reviewClose.confidence, calls.reviews[0].confidence);
    assert.equal(calls.reviews[0].action, 'CLOSE');
    assert.equal(calls.reviews[0].applied, true);
    assert.equal(o.posMgr.has(POS_ID), false);
    assert.match(calls.told[0], /trade review of position 501: CLOSE \(done\)/);
    // the log and the activity feed: the trigger by name and in words, the answer, the AI's reason
    const said = calls.said.find((x) => /trade review of position 501/.test(x.message));
    assert.match(said.message, /^trade review of position 501 \(near_stop: the open result is -0\.72R[^)]*\): CLOSE \(done\) — AI \d+\/10: /);
    assert.ok(said.message.endsWith(calls.reviews[0].reason));
});

test('HOLD: nothing is sent to the broker, nothing to Telegram; the answer is still on record', async (t) => {
    const { calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: hold });
    await run();
    assert.equal(calls.asked.length, 1);
    assert.deepEqual(calls.amended, []);
    assert.deepEqual(calls.closed, []);
    assert.deepEqual(calls.told, []);
    assert.equal(calls.reviews[0].action, 'HOLD');
    assert.equal(calls.reviews[0].applied, false);
    assert.equal(calls.said.find((s) => /trade review of position 501/.test(s.message)).level, 'info');
});

test('advise: the answer is recorded and reported, and nothing is changed', async (t) => {
    const { calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close, settings: { GOLD_TRADE_REVIEW: 'advise' } });
    await run();
    assert.equal(calls.asked.length, 1);
    assert.deepEqual(calls.closed, []);
    assert.deepEqual(calls.marked, []);
    assert.equal(calls.reviews[0].mode, 'advise');
    assert.equal(calls.reviews[0].action, 'CLOSE');
    assert.equal(calls.reviews[0].applied, false);
    assert.match(calls.told[0], /CLOSE \(advise: nothing was changed\)/);
});

test('off: the AI is not asked; the lock and the trail go on as before', async (t) => {
    const { calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: close, settings: { GOLD_TRADE_REVIEW: 'off' } });
    await run();
    assert.equal(calls.asked.length, 0);
    assert.deepEqual(calls.amended, [[POS_ID, at(0.1), TARGET]]);
    assert.deepEqual(calls.closed, []);
});

test('an answer that would add risk is not followed: a wider stop, a stop at the price', async (t) => {
    const wider = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: tighten(-1.5) });
    await wider.run();
    assert.deepEqual(wider.calls.amended, []);
    assert.equal(wider.calls.reviews[0].action, 'HOLD');
    assert.match(wider.calls.reviews[0].note, /does not protect more/);
    assert.deepEqual(wider.calls.told, [], 'a refused answer changes nothing and is not announced');

    const tight = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: tighten(0.9) });
    await tight.run();
    assert.deepEqual(tight.calls.amended, [[POS_ID, at(0.1), TARGET]], 'only the fixed lock');
    assert.match(tight.calls.reviews[0].note, /0\.13R from the price/);
});

test('a broker that refuses: the review says so and the trade keeps what it had', async (t) => {
    const { o, calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(0.8), reply: tighten(0.12) });
    await run();
    o.ctraderService.amendPositionSLTP = async () => {
        throw new Error('TRADING_BAD_STOPS');
    };
    await run({ now: NOW + 60_000, price: at(0.4) }); // gave back half: the AI proposes a stop the broker refuses
    assert.equal(calls.reviews[0].action, 'TIGHTEN');
    assert.equal(calls.reviews[0].applied, false);
    assert.match(calls.reviews[0].note, /the broker refused: TRADING_BAD_STOPS/);
    assert.match(calls.told[0], /not done: the broker refused/);
});

test('no key, or the month\'s AI calls used up: not asked, and the moment stays open', async (t) => {
    const noKey = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close, key: '' });
    await noKey.run();
    assert.equal(noKey.calls.asked.length, 0);
    assert.deepEqual(noKey.calls.closed, []);

    const noQuota = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close, quota: false });
    await noQuota.run();
    await noQuota.run({ now: NOW + 60_000 });
    assert.equal(noQuota.calls.asked.length, 0);
    assert.equal(noQuota.calls.reviews.length, 0);
    const warned = noQuota.calls.said.filter((s) => /the month's AI calls are used up/.test(s.message));
    assert.equal(warned.length, 1, 'said once, not every minute');
    assert.equal(warned[0].level, 'warn');
    // the quota is back: the same moment is asked now
    await noQuota.run({ now: NOW + 120_000, quota: true });
    assert.equal(noQuota.calls.asked.length, 1);
    assert.deepEqual(noQuota.calls.closed, [{ id: POS_ID, volume: 6900000 }]);
});

test('GOLD_TRADE_REVIEW_MAX_PER_DAY caps the reviews of a UTC day; the next day starts again', async (t) => {
    const { o, calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: hold, settings: { GOLD_TRADE_REVIEW_MAX_PER_DAY: '1' } });
    await run();
    assert.equal(calls.asked.length, 1);
    assert.deepEqual(o.reviewState(), { mode: 'act', max_per_day: 1, used_today: 1 });
    // six hours on: the stalled moment fires, the day's one review is spent
    await run({ now: NOW + 6 * HOUR });
    assert.equal(calls.asked.length, 1);
    assert.ok(calls.said.some((s) => /today's 1 reviews are used up/.test(s.message)));
    // Thursday: asked
    await run({ now: NOW + 13 * HOUR });
    assert.equal(calls.asked.length, 2);
    assert.equal(calls.asked[1].trigger, 'stalled');
    assert.equal(o.reviewState().used_today, 1);
    assert.equal(RULE_DEFAULTS.trade_review_max_per_day, 8);
});

test('one question per pass: two trades at their moment are asked one after the other, and both are locked at once', async (t) => {
    const second = pos({ positionId: 502 });
    const { calls, run } = bot(t, {
        positions: [pos(), second],
        orders: [ord(), ord({ uuid: 'gold-intraday-def', positionId: 502 })],
        price: at(1.03),
        reply: hold,
    });
    await run();
    assert.deepEqual(calls.amended.map((a) => a[0]), [501, 502], 'the lock of every trade comes before any question');
    assert.equal(calls.asked.length, 1);
    await run({ now: NOW + 60_000 });
    assert.equal(calls.asked.length, 2);
    assert.deepEqual(calls.reviews.map((r) => r.uuid), ['gold-intraday-abc', 'gold-intraday-def']);
    await run({ now: NOW + 120_000 });
    assert.equal(calls.asked.length, 2);
});

test('an answer that is on its way holds up nothing: the passes in between move the stops and ask no second question', async (t) => {
    let answerNow;
    const pending = new Promise((resolve) => (answerNow = resolve));
    const second = pos({ positionId: 502, price: 1.099, tradeData: { symbolId: EUR_ID, tradeSide: 1, volume: 100000, openTimestamp: NOW - HOUR } });
    const { calls, run } = bot(t, {
        positions: [pos(), second],
        orders: [ord(), ord({ uuid: 'gold-intraday-def', positionId: 502, price: 1.099, stopLoss: 1.0975, takeProfit: 1.105 })],
        price: at(1.03), // trade 501 at +1.03R; trade 502 (entry 1.0990) at +1.70R
        reply: () => pending,
    });
    const first = run();
    await new Promise((r) => setImmediate(r));
    assert.equal(calls.asked.length, 1, 'the question about 501 is out');
    // a minute later the price is higher: 501 at +1.9R is trailed while its question is still out
    await run({ now: NOW + 60_000, price: at(1.9) });
    assert.equal(calls.asked.length, 1, 'no second question while one is out');
    const trailed = calls.amended.filter((a) => a[0] === POS_ID).pop();
    assert.equal(trailed[1], at(1.15), 'trailed 0.75R behind the price');
    // the answer arrives with a stop the trail has passed: the stop is never moved back
    answerNow(tighten(0.53));
    await first;
    assert.equal(calls.amended.filter((a) => a[0] === POS_ID).pop()[1], at(1.15));
    assert.equal(calls.reviews[0].action, 'TIGHTEN');
    assert.equal(calls.reviews[0].applied, false);
    assert.equal(calls.reviews[0].note, `the stop is at ${at(1.15).toFixed(5)} by now, past the proposed one`);
});

test('a question that came back empty is asked once more, then left', async (t) => {
    const { calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: null });
    await run();
    await run({ now: NOW + 60_000 });
    await run({ now: NOW + 120_000 });
    assert.equal(calls.asked.length, 2);
    assert.equal(calls.reviews.length, 2);
    assert.equal(calls.reviews[0].action, 'HOLD');
    assert.match(calls.reviews[0].reason, /no usable answer from the AI/);
    assert.deepEqual(calls.closed, []);
});

test('a restart forgets nothing: the moments on the order\'s record are not asked again; five reviews end it', async (t) => {
    const asked = bot(t, { positions: [pos()], orders: [ord({ reviews: [{ key: 'near_stop' }] })], price: at(-0.72), reply: close });
    await asked.run();
    assert.equal(asked.calls.asked.length, 0);

    const reviews = ['near_stop', 'gave_back:0', 'profit_1r', 'day_end:20467', 'near_target'].map((key) => ({ key }));
    const full = bot(t, { positions: [pos({ tradeData: { symbolId: EUR_ID, tradeSide: 1, volume: 6900000, openTimestamp: NOW - 7 * HOUR } })], orders: [ord({ reviews })], reply: close });
    await full.run();
    assert.equal(full.calls.asked.length, 0, 'the stalled moment would fire, the trade has had its five reviews');
});

test('a stop a review moved past the entry is not pulled back by the lock at +1R', async (t) => {
    const { calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(0.8), reply: tighten(0.12) });
    await run(); // best +0.8R: nothing to ask yet
    assert.equal(calls.asked.length, 0);
    await run({ now: NOW + 60_000, price: at(0.4) }); // half of it is gone
    assert.equal(calls.asked[0].trigger, 'gave_back');
    assert.equal(calls.asked[0].bestR.toFixed(2), '0.80');
    assert.deepEqual(calls.amended, [[POS_ID, at(0.12), TARGET]]);
    // it turns and reaches +1R: the lock (+0.1R) is behind the review's stop (+0.12R) and is not sent
    await run({ now: NOW + 120_000, price: at(1.02), reply: hold });
    assert.deepEqual(calls.amended, [[POS_ID, at(0.12), TARGET]]);
    assert.equal(calls.locked.length, 0);
    assert.equal(calls.asked[1].trigger, 'profit_1r');
    assert.equal(calls.asked[1].stop, at(0.12));
});

test('the rule proposing the other side on the instrument is a moment too, for ten minutes', async (t) => {
    const { o, calls, run } = bot(t, { positions: [pos()], orders: [ord()], reply: hold });
    await run();
    assert.equal(calls.asked.length, 0, 'a quiet trade');
    o.noteRuleSide('intraday', EUR, { order_type: 'NO_TRADE', reason: 'no setup' });
    o.noteRuleSide('scalp', EUR, { order_type: 'BUY_STOP', playbook_ref: 'scalp #2' });
    await run({ now: NOW + 60_000 });
    assert.equal(calls.asked.length, 0, 'the same side is no news');
    o.noteRuleSide('intraday', EUR, { order_type: 'SELL_STOP', playbook_ref: 'intraday #2' });
    await run({ now: NOW + 120_000 });
    assert.equal(calls.asked[0].trigger, 'opposite_signal');
    assert.match(calls.asked[0].why, /intraday rule has just proposed a SELL on EURUSD \(intraday #2\), against this position/);
    await run({ now: NOW + 180_000 });
    assert.equal(calls.asked.length, 1, 'once');

    const late = bot(t, { positions: [pos()], orders: [ord()], reply: hold });
    late.o.noteRuleSide('intraday', EUR, { order_type: 'SELL_STOP', playbook_ref: 'intraday #2' });
    await late.run({ now: NOW + 11 * 60_000 });
    assert.equal(late.calls.asked.length, 0, 'eleven minutes on it is no longer "just proposed"');
});

test('nothing is asked while the market is shut or in the rollover hour', async (t) => {
    const { calls, run } = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close });
    await run({ now: utc('2026-01-14T22:10:00') }); // 17:10 New York
    await run({ now: utc('2026-01-17T12:00:00') }); // Saturday
    assert.equal(calls.asked.length, 0);
    await run({ now: utc('2026-01-14T23:10:00') }); // 18:10 New York
    assert.equal(calls.asked.length, 1);
});

test('positions the bot did not open are neither managed nor reviewed', async (t) => {
    const { calls, run } = bot(t, { positions: [pos()], orders: [ord({ strategy: 'MANUAL' })], price: at(-0.72), reply: close });
    await run();
    assert.equal(calls.asked.length, 0);
    assert.deepEqual(calls.closed, []);
});

// ---- waiting orders ----
const SWING = 'gold-swing-aaa';
const setup = (o, since) => o.setups.set(o.sk('swing', EUR), { side: 'SELL', entry: 1.09691, since });
const SELL_RULE = { order_type: 'SELL_LIMIT', entry: 1.09691, sl: 1.10491, tp1: 1.07871, playbook_ref: 'swing #1', reason: 'pullback' };

test('a limit order that has waited into the next session is reviewed; CANCEL takes it away and the same setup is not sent again', async (t) => {
    const { o, calls, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel });
    setup(o, NOW - 6 * HOUR); // found at 01:00 New York, in the Asia session
    await run();
    const ask = calls.asked[0];
    assert.equal(ask.kind, 'order');
    assert.equal(ask.trigger, 'session_change');
    assert.equal(ask.mode, 'swing');
    assert.equal(ask.side, 'SELL');
    assert.equal(ask.entry, 1.09691);
    assert.equal(ask.stop, 1.10491);
    assert.equal(ask.target, 1.07871);
    assert.equal(ask.ageMin, 360);
    assert.equal(ask.entryReason, 'pullback to the 4h EMA');
    assert.deepEqual(ask.others, [], 'the order itself is not listed as other exposure');
    assert.deepEqual(calls.cancelled, [11]);
    assert.deepEqual(calls.status[0], {
        uuid: SWING,
        status: 'CANCELLED',
        details: { cancelReason: 'a trade review cancelled it (session_change): the 4h trend has turned up' },
    });
    const r = calls.reviews[0];
    assert.equal(r.uuid, SWING);
    assert.equal(r.kind, 'order');
    assert.equal(r.action, 'CANCEL');
    assert.equal(r.applied, true);
    assert.match(calls.told[0], /trade review of the waiting SELL order at 1\.09691: CANCEL \(done\)/);
    // the rule proposes it again at its next round: not sent
    const blocked = o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE });
    assert.equal(blocked.order_type, 'NO_TRADE');
    assert.equal(blocked.entry, null);
    assert.match(blocked.reason, /swing #1: the SELL setup at 1\.09691 was cancelled by a trade review \(the 4h trend has turned up\)/);
    // a round that could not look says nothing: the block stays
    o.dropIfReviewCancelled('swing', EUR, { order_type: 'NO_TRADE', reason: 'Not enough 4h data' });
    assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE, entry: 1.0971 }).order_type, 'NO_TRADE', 'within 3 pips it is the same setup');
    // another mode is another setup
    assert.equal(o.dropIfReviewCancelled('position', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT');
    // another level ends the block, for good
    assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE, entry: 1.099 }).order_type, 'SELL_LIMIT');
    assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT');
});

test('the block of a cancelled setup also ends when the rule proposes nothing, or the other side', async (t) => {
    for (const next of [{ order_type: 'NO_TRADE', reason: 'No swing setup' }, { ...SELL_RULE, order_type: 'BUY_LIMIT' }]) {
        const { o, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel });
        setup(o, NOW - 6 * HOUR);
        await run();
        assert.equal(o.dropIfReviewCancelled('swing', EUR, next).order_type, next.order_type);
        assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT');
    }
});

test('KEEP leaves the order working and the same moment is not asked again', async (t) => {
    const { o, calls, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: keep });
    setup(o, NOW - 6 * HOUR);
    await run();
    await run({ now: NOW + 60_000 });
    assert.equal(calls.asked.length, 1);
    assert.deepEqual(calls.cancelled, []);
    assert.equal(calls.reviews[0].action, 'KEEP');
    assert.deepEqual(calls.told, []);
    assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT');
});

test('the loop replaced the order while the answer was awaited: what waits for the setup now is cancelled', async (t) => {
    const NEWER = 'gold-swing-bbb';
    const { o, calls, state, run } = bot(t, {
        waiting: [waiting(11, SWING)],
        docs: { [SWING]: DOC },
        price: 1.09,
        reply: () => {
            // a round of the loop: the old order goes, the same setup is sent under a new id
            state.waiting = [waiting(12, NEWER, { limitPrice: 1.09701 }), waiting(13, 'gold-position-ccc', { limitPrice: 1.09701 })];
            return cancel;
        },
    });
    setup(o, NOW - 6 * HOUR);
    await run();
    assert.deepEqual(calls.cancelled, [12], 'the swing order of this setup; the position order at the same level is another trade');
    assert.equal(calls.status[0].uuid, NEWER);
    assert.equal(calls.reviews[0].applied, true);
});

test('the order filled while the answer was awaited: nothing is cancelled and nothing is blocked', async (t) => {
    const { o, calls, state, run } = bot(t, {
        waiting: [waiting(11, SWING)],
        docs: { [SWING]: DOC },
        price: 1.09,
        reply: () => {
            state.waiting = [];
            return cancel;
        },
    });
    setup(o, NOW - 6 * HOUR);
    await run();
    assert.deepEqual(calls.cancelled, []);
    assert.equal(calls.reviews[0].applied, false);
    assert.match(calls.reviews[0].note, /no longer waiting/);
    assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT');
});

test('a round that was already running sent the cancelled setup again: the next pass takes it away without asking', async (t) => {
    const { o, calls, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel });
    setup(o, NOW - 6 * HOUR);
    await run();
    assert.deepEqual(calls.cancelled, [11]);
    await run({ now: NOW + 60_000, waiting: [waiting(14, 'gold-swing-ddd'), waiting(15, 'gold-swing-eee', { limitPrice: 1.08, tradeData: { symbolId: EUR_ID, tradeSide: 1 } })] });
    assert.deepEqual(calls.cancelled, [11, 14], 'the buy at another level is not that setup');
    assert.equal(calls.asked.length, 1, 'no second question');
    assert.match(calls.status[1].details.cancelReason, /a trade review cancelled this setup \(the 4h trend has turned up\)/);
});

test('out of reach: the order is cancelled on the measured record, without a question, a free review or an AI key', async (t) => {
    // 1.0885: 84 pips below the SELL entry, the stop is 80. No key, the month's calls used up, one review a day
    const { o, calls, run } = bot(t, {
        waiting: [waiting(11, SWING)],
        docs: { [SWING]: DOC },
        price: 1.0885,
        key: '',
        quota: false,
        settings: { GOLD_TRADE_REVIEW_MAX_PER_DAY: '1' },
    });
    setup(o, NOW - 2 * HOUR); // 05:00 New York: the same London session, so no other moment holds
    await run();
    assert.equal(calls.asked.length, 0, 'the AI is not asked');
    assert.equal(o.reviewState().used_today, 0, 'and none of the day\'s reviews is spent');
    assert.deepEqual(calls.cancelled, [11]);
    const reason = 'out of reach: the price is 1.05 times the stop distance from the entry (limit 1). On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2.97R together';
    assert.deepEqual(calls.status[0], {
        uuid: SWING,
        status: 'CANCELLED',
        details: { cancelReason: `a trade review cancelled it (out_of_reach): ${reason}` },
    });
    const r = calls.reviews[0];
    assert.equal(r.uuid, SWING);
    assert.equal(r.kind, 'order');
    assert.equal(r.trigger, 'out_of_reach');
    assert.equal(r.action, 'CANCEL');
    assert.equal(r.by, 'record');
    assert.equal(r.confidence, null);
    assert.equal(r.reason, reason);
    assert.equal(r.applied, true);
    assert.equal(r.price, 1.0885);
    assert.equal(r.stop, 1.10491);
    // said where the other reviews are said, as the record's answer and not the AI's
    const line = calls.said.find((x) => /trade review of the waiting SELL order at 1\.09691/.test(x.message));
    assert.equal(line.level, 'ok');
    assert.match(line.message, /\(out_of_reach: the price is 1\.05 stop distances from the entry, 2 hours after the setup was found\): CANCEL \(done\) — the record: out of reach/);
    assert.match(calls.told[0], /trade review of the waiting SELL order at 1\.09691: CANCEL \(done\)\ntrigger: .*\nthe record: out of reach/);
    assert.doesNotMatch(calls.told[0], /AI/);
    // the rule proposes the same setup at its next round: not sent again
    const blocked = o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE });
    assert.equal(blocked.order_type, 'NO_TRADE');
    assert.match(blocked.reason, /was cancelled by a trade review \(out of reach: the price is 1\.05 times the stop distance/);
    // another level is another setup
    assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE, entry: 1.099 }).order_type, 'SELL_LIMIT');
});

test('out of reach is decided while a question about a position is out; an order within reach is left to the other moments', async (t) => {
    // one price for the whole test, 1.10153: the position is at +1R, so its question goes out in this
    // pass, and a SELL order at 1.2000 with a 100-pip stop is far out of reach
    const { o, calls, run } = bot(t, {
        positions: [pos()],
        orders: [ord()],
        waiting: [waiting(11, SWING, { limitPrice: 1.2 })],
        docs: { [SWING]: { ...DOC, stopLoss: 1.21, takeProfit: 1.18 } },
        price: at(1.02),
        reply: hold,
    });
    o.setups.set(o.sk('swing', EUR), { side: 'SELL', entry: 1.2, since: NOW - 2 * HOUR });
    await run();
    assert.equal(calls.asked.length, 1, 'the one question of the pass is the position\'s');
    assert.equal(calls.asked[0].kind, 'position');
    assert.deepEqual(calls.cancelled, [11], 'the order needed no question');
    assert.equal(calls.reviews.find((r) => r.kind === 'order').trigger, 'out_of_reach');

    // within reach (69 pips against a stop of 80), two hours old, the same session: nothing to do
    const near = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel });
    setup(near.o, NOW - 2 * HOUR);
    await near.run();
    assert.equal(near.calls.asked.length, 0);
    assert.deepEqual(near.calls.cancelled, []);
    assert.deepEqual(near.calls.reviews, []);
});

test('out of reach under advise and off; a broker that refuses is tried once more; a position order is not touched', async (t) => {
    const advise = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, settings: { GOLD_TRADE_REVIEW: 'advise' } });
    setup(advise.o, NOW - 2 * HOUR);
    await advise.run();
    await advise.run({ now: NOW + 60_000 });
    assert.deepEqual(advise.calls.cancelled, []);
    assert.equal(advise.calls.reviews.length, 1, 'recorded once');
    assert.equal(advise.calls.reviews[0].action, 'CANCEL');
    assert.equal(advise.calls.reviews[0].applied, false);
    assert.match(advise.calls.told[0], /CANCEL \(advise: nothing was changed\)/);
    assert.equal(advise.o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT');

    const off = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, settings: { GOLD_TRADE_REVIEW: 'off' } });
    setup(off.o, NOW - 2 * HOUR);
    await off.run();
    assert.deepEqual(off.calls.cancelled, []);
    assert.deepEqual(off.calls.reviews, []);

    const refused = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885 });
    setup(refused.o, NOW - 2 * HOUR);
    const cancelOrder = refused.o.ctraderService.cancelOrder;
    let fail = true;
    refused.o.ctraderService.cancelOrder = async (id) => {
        if (fail) throw new Error('REQUEST_TIMEOUT');
        return cancelOrder(id);
    };
    await refused.run();
    assert.deepEqual(refused.calls.cancelled, []);
    assert.match(refused.calls.reviews[0].note, /the broker refused: REQUEST_TIMEOUT/);
    fail = false;
    await refused.run({ now: NOW + 60_000 });
    assert.deepEqual(refused.calls.cancelled, [11], 'the next look tries again');
    assert.equal(refused.calls.reviews[1].applied, true);

    // a position order lives five days on a wider stop: not measured, so not decided this way
    const POSITION = 'gold-position-aaa';
    const position = bot(t, { waiting: [waiting(11, POSITION)], docs: { [POSITION]: DOC }, price: 1.0885, reply: keep });
    position.o.setups.set(position.o.sk('position', EUR), { side: 'SELL', entry: 1.09691, since: NOW - 2 * HOUR });
    await position.run();
    assert.deepEqual(position.calls.cancelled, []);
    assert.deepEqual(position.calls.reviews, []);
});

test('advise: a CANCEL answer is recorded and the order stays', async (t) => {
    const { o, calls, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel, settings: { GOLD_TRADE_REVIEW: 'advise' } });
    setup(o, NOW - 6 * HOUR);
    await run();
    assert.deepEqual(calls.cancelled, []);
    assert.equal(calls.reviews[0].action, 'CANCEL');
    assert.equal(calls.reviews[0].applied, false);
    assert.match(calls.told[0], /CANCEL \(advise: nothing was changed\)/);
    assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT');
});

test('the market reached the target first, or the price is about to fill an hours-old order: asked', async (t) => {
    const first = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0786, reply: keep });
    setup(first.o, NOW - 30 * 60_000);
    await first.run();
    assert.equal(first.calls.asked[0].trigger, 'target_first');

    const near = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0955, reply: keep });
    setup(near.o, NOW - 2 * HOUR); // 05:00 New York: the same London session
    await near.run();
    assert.equal(near.calls.asked[0].trigger, 'about_to_fill');
});

test('after a restart the age of a setup is read from the order\'s record', async (t) => {
    const { calls, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: { ...DOC, createdAt: new Date(NOW - 6 * HOUR) } }, price: 1.09, reply: keep });
    await run(); // no setup in memory
    assert.equal(calls.asked[0].trigger, 'session_change');
    assert.equal(calls.asked[0].ageMin, 360);
});

test('stop orders, orders of other apps and closing orders are never reviewed', async (t) => {
    const { o, calls, run } = bot(t, {
        waiting: [
            waiting(21, 'gold-intraday-stop', { limitPrice: undefined, stopPrice: 1.09691 }),
            waiting(22, ''),
            waiting(23, 'manual-swing'),
            waiting(24, 'gold-swing-close', { closingOrder: true }),
            waiting(25, 'gold-swing-other', { tradeData: { symbolId: 99, tradeSide: 2 } }),
        ],
        price: 1.0786,
        reply: cancel,
    });
    o.setups.set(o.sk('intraday', EUR), { side: 'SELL', entry: 1.09691, since: NOW - 6 * HOUR });
    await run();
    assert.equal(calls.asked.length, 0);
    assert.deepEqual(calls.cancelled, []);
});

test('a position comes before a waiting order; the order is asked at the next pass', async (t) => {
    const { o, calls, run } = bot(t, { positions: [pos()], orders: [ord()], waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: (ask) => (ask.kind === 'order' ? keep : hold) });
    setup(o, NOW - 6 * HOUR);
    await run(); // 1.0900 is far below the buy's stop: its fixed stop has it, and the moment near_stop fires
    assert.deepEqual(calls.asked.map((a) => a.kind), ['position']);
    assert.deepEqual(calls.asked[0].others, ['EURUSD SELL waiting at 1.09691']);
    await run({ now: NOW + 60_000 });
    assert.deepEqual(calls.asked.map((a) => a.kind), ['position', 'order']);
    assert.deepEqual(calls.asked[1].others, ['EURUSD BUY open at 1.10000']);
});

test('an order the loop-off rule has just cancelled is not reviewed as well', async (t) => {
    const { o, calls, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel, enabled: false });
    setup(o, NOW - 6 * HOUR);
    o.loopOffSince = NOW - 6 * 60_000;
    await run();
    assert.deepEqual(calls.cancelled, [11]);
    assert.match(calls.status[0].details.cancelReason, /the loop is off/);
    assert.equal(calls.asked.length, 0);
});

// ---- the setting ----
function settingsBot() {
    const o = Object.create(GoldAutomateService.prototype);
    o.logger = { log() {}, warn() {}, error() {}, debug() {} };
    o.overrides = new Map();
    o.configService = { get: (k, d) => d };
    o.goldGeminiService = { apiKey: 'k', config: { has_key: true }, setRuntime() {} };
    o.goldAiService = { hasKey: false, setRuntime() {} };
    o.activity = { push() {} };
    o.instruments = { active: { key: 'XAUUSD' } };
    o.runtimeEnabled = null;
    o.runtimeModes = null;
    o.runtimeInstruments = null;
    o.settingsLoaded = true;
    o.persisted = 0;
    o.persistOverrides = () => o.persisted++;
    o.getSettings = () => ({});
    o.getStatus = () => ({});
    return o;
}

test('the setting can be changed from the dashboard; a value the bot cannot read is refused and nothing changes', () => {
    const o = settingsBot();
    assert.deepEqual(o.reviewState(), { mode: 'act', max_per_day: 8, used_today: 0 });
    o.setSettings({ trade_review: 'advise', trade_review_max_per_day: 3 });
    assert.deepEqual(o.reviewState(), { mode: 'advise', max_per_day: 3, used_today: 0 });
    assert.equal(o.persisted, 1);
    assert.throws(() => o.setSettings({ trade_review: 'always' }), /trade_review must be off, advise or act/);
    assert.throws(() => o.setSettings({ trade_review: 'off', trade_review_max_per_day: 1001 }), /trade_review_max_per_day must be a number 0–1000/);
    assert.deepEqual(o.reviewState(), { mode: 'advise', max_per_day: 3, used_today: 0 }, 'one bad field: nothing applied');
    assert.equal(o.persisted, 1);
    o.setSettings({ trade_review: 'off', trade_review_max_per_day: 0 });
    assert.deepEqual(o.reviewState(), { mode: 'off', max_per_day: 0, used_today: 0 });
});

test('a blank line in the environment is not "off": the default stays', () => {
    const o = settingsBot();
    o.configService = { get: (k, d) => (k === 'GOLD_TRADE_REVIEW' || k === 'GOLD_TRADE_REVIEW_MAX_PER_DAY' ? '' : d) };
    assert.deepEqual(o.reviewState(), { mode: 'act', max_per_day: 8, used_today: 0 });
    o.configService = { get: (k, d) => (k === 'GOLD_TRADE_REVIEW' ? 'nonsense' : d) };
    assert.equal(o.reviewState().mode, 'act');
});
