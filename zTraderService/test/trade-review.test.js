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
 * full stop distance or more from their entry, 4 filled later. That moment is "out of reach".
 *
 * The review is enabled or disabled (GOLD_TRADE_REVIEW), and enabled it runs with or without the
 * AI ("AI review mode", GOLD_TRADE_REVIEW_AI, without by default). Without the AI nothing is
 * asked: an order out of reach is cancelled on its measured record, and the moments only an AI can
 * answer are not reviewed. With the AI every moment is put to it with the bars; the record
 * answers the out-of-reach moment when the AI cannot be asked or gives nothing usable.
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

test('out of reach: a swing limit order a full stop distance from the price, an hour after its setup; asked with the record', () => {
    // the stop is 80 pips: at 1.08891 the price is exactly one stop distance below the SELL entry
    const far = order({ price: 1.08891, since: NOW - HOUR });
    const f = R.orderTrigger(far, NOW, none);
    assert.equal(f.trigger, 'out_of_reach');
    assert.equal(f.key, 'out_of_reach');
    // what the AI is told: the distance, the age and the measured record
    assert.match(f.why, /^the price is 1\.00 times the stop distance from the entry, 1 hours after the setup was found\./);
    assert.match(f.why, /On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2\.97R together$/);
    // the record's own answer travels with the moment: it answers when the review runs without the AI
    assert.equal(f.record.action, 'CANCEL');
    assert.match(f.record.reason, /^out of reach: the price is 1\.00 times the stop distance from the entry \(limit 1\)\. On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2\.97R together$/);
    assert.equal(R.orderTrigger(order({ price: 1.0787 }), NOW, none).record, undefined, 'no other moment has a record that can answer');
    // the owner's order of 16 Dec: SELL 1.08397, stop 1.09150, the market at 1.07352 six hours on
    const owner = order({ entry: 1.08397, stop: 1.0915, target: 1.0606, price: 1.07352, since: NOW - 6 * HOUR });
    assert.match(R.orderTrigger(owner, NOW, none).why, /^the price is 1\.39 times the stop distance from the entry, 6 hours after/);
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
    // asked once
    assert.equal(R.orderTrigger(far, NOW, new Set(['out_of_reach'])), null);
    // the market at the order's target is the stronger statement of the same thing: asked first, and
    // then the distance is not asked on top of it
    const both = order({ price: 1.0787, since: NOW - HOUR });
    assert.equal(R.orderTrigger(both, NOW, none).trigger, 'target_first');
    assert.equal(R.orderTrigger(both, NOW, new Set(['target_first'])), null);
    // out of reach first, the target later: that is news, and it is asked
    assert.equal(R.orderTrigger(both, NOW, new Set(['out_of_reach'])).trigger, 'target_first');
});

test('without the AI only the moment its own record can answer is a moment: out of reach, and nothing else', () => {
    const far = order({ price: 1.08891, since: NOW - HOUR });
    const f = R.orderTrigger(far, NOW, none, false);
    assert.equal(f.trigger, 'out_of_reach');
    assert.equal(f.record.action, 'CANCEL');
    assert.equal(R.orderTrigger(far, NOW, new Set(['out_of_reach']), false), null, 'once');
    // the moments only an AI can answer: a new session, about to fill, the target first
    assert.equal(R.orderTrigger(order({ since: NOW - 6 * HOUR }), NOW, none).trigger, 'session_change');
    assert.equal(R.orderTrigger(order({ since: NOW - 6 * HOUR }), NOW, none, false), null);
    const near = order({ price: 1.09691 - 0.002, since: NOW - 2 * HOUR });
    assert.equal(R.orderTrigger(near, NOW, none).trigger, 'about_to_fill');
    assert.equal(R.orderTrigger(near, NOW, none, false), null);
    assert.equal(R.orderTrigger(order({ price: 1.0787 }), NOW, none).trigger, 'target_first');
    assert.equal(R.orderTrigger(order({ price: 1.0787 }), NOW, none, false), null, 'the target first, a minute after the setup: no record for that');
    // the market at the order's target an hour on: with the AI that is the target-first question,
    // without it the order is out of reach all the same, whatever was asked while the AI was on
    const both = order({ price: 1.0787, since: NOW - HOUR });
    assert.equal(R.orderTrigger(both, NOW, none, false).trigger, 'out_of_reach');
    assert.equal(R.orderTrigger(both, NOW, new Set(['target_first']), false).trigger, 'out_of_reach');
    assert.equal(R.orderTrigger(both, NOW, new Set(['target_first']), true), null);
    // a six-hour-old order out of reach in a new session: the record's moment, not the session's
    assert.equal(R.orderTrigger({ ...far, since: NOW - 6 * HOUR }, NOW, none, false).trigger, 'out_of_reach');
    // a stop order is never reviewed, with or without the AI
    assert.equal(R.orderTrigger({ ...far, kind: 'STOP' }, NOW, none, false), null);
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

test('out of reach is put to the AI with the bars and the record: cancel unless the chart shows the price turning back', async () => {
    const { svc, sent } = gemini({ action: 'CANCEL', confidence: 8, reason: 'lower lows on the 4h, RSI 38 and falling: no turn back to 1.08397' });
    const fired = R.orderTrigger({ mode: 'swing', dir: -1, kind: 'LIMIT', entry: 1.08397, stop: 1.0915, target: 1.0606, since: NOW - 6 * HOUR, price: 1.07352 }, NOW, none);
    const ask = { ...ASK, kind: 'order', mode: 'swing', side: 'SELL', lots: null, entry: 1.08397, firstStop: 1.0915, stop: 1.0915, target: 1.0606, price: 1.07352, openR: null, bestR: null, ageMin: 360, playbook: 'swing #1', entryReason: 'pullback to the 4h EMA', trigger: fired.trigger, why: fired.why, others: [] };
    const bar = (ts, close) => ({ ts, open: close + 0.001, high: close + 0.002, low: close - 0.001, close, volume: 100, ema20: 1.0781, ema50: 1.0812, ema200: 1.0869, rsi: 38.4, atr14: 0.0031, rvol20: 1.2 });
    const series = { eurusd_4h: [bar(NOW - 12 * HOUR, 1.0779), bar(NOW - 8 * HOUR, 1.0752), bar(NOW - 4 * HOUR, 1.0735)] };
    const out = await svc.review(ask, series, CTX);
    assert.equal(out.action, 'CANCEL');
    const { contents, config } = sent[0];
    // the moment and its record
    assert.match(contents, /## Why you are asked \(trigger: out_of_reach\)/);
    assert.match(contents, /- the price is 1\.39 times the stop distance from the entry, 6 hours after the setup was found\. On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2\.97R together/);
    assert.match(contents, /distance from the price to the entry 104\.5 pips/);
    // the chart: closed bars with their averages, RSI and ATR
    assert.match(contents, /## Price data EURUSD \(closed bars/);
    assert.match(contents, /Columns: time O\/H\/L\/C \| EMA20\/EMA50\/EMA200 \| RSI14 ATR14 RVOL20/);
    assert.match(contents, /C 1\.07520 \| EMA20 1\.07810 EMA50 1\.08120 EMA200 1\.08690 \| RSI 38\.4 ATR14 0\.00310 RVOL 1\.20/);
    // the standing instructions: the record, and what on the chart speaks for keeping
    assert.match(config.systemInstruction, /Of 560 limit setups that the price had left a full stop distance or more behind, an hour or more after they were found, 4 filled later, and those four lost 2\.97R together/);
    assert.match(config.systemInstruction, /When the trigger is out_of_reach: CANCEL unless the closed bars of the entry timeframe show the price turning back towards the entry/);
    assert.match(config.systemInstruction, /Name what you see on the bars in the reason, with the levels/);
    assert.deepEqual(config.responseJsonSchema.properties.action.enum, ['KEEP', 'CANCEL']);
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

/**
 * `ai`: the "AI review mode" of the test. 'true' = the review with the AI (what most tests below
 * are about), 'false' = without it, null = nothing set, which is the built-in default (without).
 */
function bot(t, { positions = [], orders = [], waiting: pending = [], docs = {}, settings = {}, price = at(0.2), reply = null, key = 'k', quota = true, enabled = true, ai = 'true' } = {}) {
    const o = Object.create(GoldAutomateService.prototype);
    const calls = { asked: [], amended: [], closed: [], marked: [], reviews: [], cancelled: [], status: [], told: [], said: [], locked: [] };
    const state = { now: NOW, price, positions, waiting: pending, reply, quota, key };
    o.logger = { log() {}, warn() {}, error: (m) => calls.said.push({ level: 'error', message: m }), debug() {} };
    o.overrides = new Map(Object.entries({ ...(ai == null ? {} : { GOLD_TRADE_REVIEW_AI: ai }), ...settings }));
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
    // and what the review is set to: the mode, and that the AI was asked
    assert.ok(said.message.endsWith(`${calls.reviews[0].reason} · review mode act, AI asked`));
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
    assert.ok(calls.said.find((x) => /trade review of position 501/.test(x.message)).message.endsWith(' · review mode advise, AI asked'));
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
    assert.deepEqual(o.reviewState(), { mode: 'act', max_per_day: 1, used_today: 1, ai: true });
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
        // why, and when: the trade log lists the order from that moment on
        details: { cancelReason: 'a trade review cancelled it (session_change): the 4h trend has turned up', cancelledAt: new Date(NOW) },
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

test('out of reach: the AI is asked with the record, and its CANCEL takes the order away with its reason from the chart', async (t) => {
    // 1.0885: 84 pips below the SELL entry, the stop is 80
    const turned = { action: 'CANCEL', stop: null, confidence: 8, reason: 'lower lows on the 4h and RSI 38: nothing turns back to 1.09691' };
    const { o, calls, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, reply: turned });
    setup(o, NOW - 2 * HOUR); // 05:00 New York: the same London session, so no other moment holds
    await run();
    const ask = calls.asked[0];
    assert.equal(calls.asked.length, 1, 'the AI is asked');
    assert.equal(ask.kind, 'order');
    assert.equal(ask.trigger, 'out_of_reach');
    assert.match(ask.why, /^the price is 1\.05 times the stop distance from the entry, 2 hours after the setup was found\. On the bars of 2018-2024, of 560 swing limit setups/);
    assert.equal(ask.entry, 1.09691);
    assert.equal(ask.stop, 1.10491);
    assert.equal(ask.price, 1.0885);
    assert.equal(o.reviewState().used_today, 1, 'it is a review like the others');
    assert.deepEqual(calls.cancelled, [11]);
    assert.deepEqual(calls.status[0], {
        uuid: SWING,
        status: 'CANCELLED',
        details: { cancelReason: `a trade review cancelled it (out_of_reach): ${turned.reason}`, cancelledAt: new Date(NOW) },
    });
    const r = calls.reviews[0];
    assert.equal(r.uuid, SWING);
    assert.equal(r.kind, 'order');
    assert.equal(r.trigger, 'out_of_reach');
    assert.equal(r.action, 'CANCEL');
    assert.equal(r.confidence, 8);
    assert.equal(r.reason, turned.reason, 'the reason on record is the AI\'s, from the chart');
    assert.equal(r.applied, true);
    assert.equal(r.price, 1.0885);
    const line = calls.said.find((x) => /trade review of the waiting SELL order at 1\.09691/.test(x.message));
    assert.equal(line.level, 'ok');
    assert.match(line.message, /\(out_of_reach: the price is 1\.05 times the stop distance .* lost 2\.97R together\): CANCEL \(done\) — AI 8\/10: lower lows on the 4h/);
    assert.ok(line.message.endsWith(' · review mode act, AI asked'));
    assert.match(calls.told[0], /trade review of the waiting SELL order at 1\.09691: CANCEL \(done\)\ntrigger: .*\nAI \(8\/10\): lower lows on the 4h/);
    // the rule proposes the same setup at its next round: not sent again
    const blocked = o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE });
    assert.equal(blocked.order_type, 'NO_TRADE');
    assert.match(blocked.reason, /was cancelled by a trade review \(lower lows on the 4h/);
});

test('out of reach: the AI may keep the order when the chart shows the price turning back; it is not asked twice', async (t) => {
    const back = { action: 'KEEP', stop: null, confidence: 6, reason: 'a 4h reversal bar off 1.0880 with RSI turning up: the pullback to 1.09691 is under way' };
    const { o, calls, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, reply: back });
    setup(o, NOW - 2 * HOUR);
    await run();
    await run({ now: NOW + 60_000 });
    assert.equal(calls.asked.length, 1);
    assert.deepEqual(calls.cancelled, []);
    assert.equal(calls.reviews[0].action, 'KEEP');
    assert.equal(calls.reviews[0].reason, back.reason);
    assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT');

    // within reach (69 pips against a stop of 80), two hours old, the same session: nothing to ask
    const near = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel });
    setup(near.o, NOW - 2 * HOUR);
    await near.run();
    assert.equal(near.calls.asked.length, 0);
    assert.deepEqual(near.calls.reviews, []);

    // a position order lives five days on a wider stop: not measured, so not asked for this
    const POSITION = 'gold-position-aaa';
    const position = bot(t, { waiting: [waiting(11, POSITION)], docs: { [POSITION]: DOC }, price: 1.0885, reply: cancel });
    position.o.setups.set(position.o.sk('position', EUR), { side: 'SELL', entry: 1.09691, since: NOW - 2 * HOUR });
    await position.run();
    assert.equal(position.calls.asked.length, 0);
    assert.deepEqual(position.calls.cancelled, []);
});

const RECORD_REASON = 'out of reach: the price is 1.05 times the stop distance from the entry (limit 1). On the bars of 2018-2024, of 560 swing limit setups that far from their entry 4 filled later, and those lost 2.97R together';

test('out of reach with the AI: when the AI cannot be asked or gives nothing usable, the measured record answers', async (t) => {
    const far = (over) => {
        const b = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, reply: keep, ...over });
        setup(b.o, NOW - 2 * HOUR);
        return b;
    };
    const byRecord = (b, what) => {
        assert.deepEqual(b.calls.cancelled, [11], what);
        const r = b.calls.reviews[0];
        assert.equal(r.trigger, 'out_of_reach', what);
        assert.equal(r.action, 'CANCEL', what);
        assert.equal(r.by, 'record', what);
        assert.equal(r.confidence, null, what);
        assert.equal(r.reason, RECORD_REASON, what);
        assert.equal(r.applied, true, what);
        const line = b.calls.said.find((x) => /trade review of the waiting SELL order at 1\.09691/.test(x.message));
        assert.match(line.message, /CANCEL \(done\) — the record: out of reach/, what);
        assert.ok(line.message.endsWith(' · review mode act, the AI gave no answer (answered by the measured record)'), what);
        // decided: not asked or cancelled again
        assert.equal(b.o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'NO_TRADE', what);
    };

    // no AI key on the server
    const noKey = far({ key: '' });
    await noKey.run();
    assert.equal(noKey.calls.asked.length, 0);
    byRecord(noKey, 'no key');
    assert.equal(noKey.o.reviewState().used_today, 0, 'no review of the day is spent');

    // the day's reviews are used up: the log says so, and the record answers
    const capped = far({ settings: { GOLD_TRADE_REVIEW_MAX_PER_DAY: '1' } });
    capped.o.reviewCalls = { day: new Date(NOW).toISOString().slice(0, 10), used: 1 };
    await capped.run();
    assert.equal(capped.calls.asked.length, 0);
    assert.ok(capped.calls.said.some((x) => /today's 1 reviews are used up/.test(x.message)));
    byRecord(capped, 'the cap of the day');

    // the month's AI calls are used up
    const month = far({ quota: false });
    await month.run();
    assert.equal(month.calls.asked.length, 0);
    assert.ok(month.calls.said.some((x) => /the month's AI calls are used up/.test(x.message)));
    byRecord(month, 'the cap of the month');

    // asked, and nothing usable came back (a timeout, a cut-off reply)
    const mute = far({ reply: null });
    await mute.run();
    assert.equal(mute.calls.asked.length, 1);
    assert.equal(mute.calls.asked[0].trigger, 'out_of_reach');
    byRecord(mute, 'no usable answer');
    await mute.run({ now: NOW + 60_000 });
    assert.equal(mute.calls.asked.length, 1, 'not asked again');
    assert.equal(mute.calls.reviews.length, 1);

    // an answer of the AI is the answer: KEEP keeps, whatever the record says
    const kept = far({ reply: keep });
    await kept.run();
    assert.deepEqual(kept.calls.cancelled, []);
    assert.equal(kept.calls.reviews[0].by, undefined);

    // the record's cancel that the broker refuses is tried once more at the next look
    const refused = far({ key: '' });
    const cancelOrder = refused.o.ctraderService.cancelOrder;
    let fail = true;
    refused.o.ctraderService.cancelOrder = async (id) => {
        if (fail) throw new Error('REQUEST_TIMEOUT');
        return cancelOrder(id);
    };
    await refused.run();
    assert.match(refused.calls.reviews[0].note, /the broker refused: REQUEST_TIMEOUT/);
    fail = false;
    await refused.run({ now: NOW + 60_000 });
    assert.deepEqual(refused.calls.cancelled, [11]);

    // advise: the record's answer is recorded and the order stays; disabled: nothing at all
    const advise = far({ key: '', settings: { GOLD_TRADE_REVIEW: 'advise' } });
    await advise.run();
    assert.deepEqual(advise.calls.cancelled, []);
    assert.equal(advise.calls.reviews[0].action, 'CANCEL');
    assert.equal(advise.calls.reviews[0].by, 'record');
    assert.equal(advise.calls.reviews[0].applied, false);
    await advise.run({ now: NOW + 60_000 });
    assert.equal(advise.calls.reviews.length, 1, 'said once');
    const off = far({ key: '', settings: { GOLD_TRADE_REVIEW: 'off' } });
    await off.run();
    assert.deepEqual(off.calls.cancelled, []);
    assert.deepEqual(off.calls.reviews, []);
});

test('with the AI, a moment that has no record waits for the AI: no key leaves the order, and the moment stays open', async (t) => {
    const { o, calls, state, run } = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, key: '', reply: cancel });
    setup(o, NOW - 6 * HOUR); // a session change: only an AI can answer it
    await run();
    assert.equal(calls.asked.length, 0);
    assert.deepEqual(calls.cancelled, []);
    assert.deepEqual(calls.reviews, []);
    // the key is back: the same moment is asked at the next look
    state.key = 'k';
    await run({ now: NOW + 60_000 });
    assert.equal(calls.asked.length, 1);
    assert.equal(calls.asked[0].trigger, 'session_change');
    assert.deepEqual(calls.cancelled, [11]);

    // asked twice without a usable answer: the order is left as it is, and the record of the review says so
    const mute = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: null });
    setup(mute.o, NOW - 6 * HOUR);
    await mute.run();
    await mute.run({ now: NOW + 60_000 });
    await mute.run({ now: NOW + 120_000 });
    assert.equal(mute.calls.asked.length, 2);
    assert.deepEqual(mute.calls.cancelled, []);
    assert.equal(mute.calls.reviews[0].action, 'KEEP');
    assert.equal(mute.calls.reviews[0].reason, 'no usable answer from the AI: the order is left as it is');
});

test('without the AI (the default): an order out of reach is cancelled on the measured record, with no question and no AI key', async (t) => {
    for (const ai of [null, 'false']) {
        const { o, calls, run } = bot(t, {
            waiting: [waiting(11, SWING)],
            docs: { [SWING]: DOC },
            price: 1.0885,
            key: '',
            quota: false,
            ai,
            settings: { GOLD_TRADE_REVIEW_MAX_PER_DAY: '1' },
        });
        o.reviewCalls = { day: new Date(NOW).toISOString().slice(0, 10), used: 1 }; // the cap of the day is the AI's: it does not hold this up
        setup(o, NOW - 2 * HOUR);
        assert.equal(o.reviewState().ai, false);
        await run();
        assert.equal(calls.asked.length, 0, 'the AI is not asked');
        assert.equal(o.reviewState().used_today, 1, 'and none of the day\'s reviews is spent');
        assert.deepEqual(calls.cancelled, [11]);
        assert.deepEqual(calls.status[0], {
            uuid: SWING,
            status: 'CANCELLED',
            details: { cancelReason: `a trade review cancelled it (out_of_reach): ${RECORD_REASON}`, cancelledAt: new Date(NOW) },
        });
        const r = calls.reviews[0];
        assert.equal(r.kind, 'order');
        assert.equal(r.trigger, 'out_of_reach');
        assert.equal(r.key, 'out_of_reach');
        assert.equal(r.mode, 'act');
        assert.equal(r.action, 'CANCEL');
        assert.equal(r.by, 'record');
        assert.equal(r.confidence, null);
        assert.equal(r.reason, RECORD_REASON);
        assert.equal(r.applied, true);
        assert.equal(r.price, 1.0885);
        // said as the record's answer and not the AI's, with what the review is set to
        const line = calls.said.find((x) => /trade review of the waiting SELL order at 1\.09691/.test(x.message));
        assert.equal(line.level, 'ok');
        assert.equal(line.mode, 'EURUSD/swing');
        assert.match(line.message, /^trade review of the waiting SELL order at 1\.09691 \(out_of_reach: the price is 1\.05 times the stop distance from the entry, 2 hours after the setup was found\. .*\): CANCEL \(done\) — the record: out of reach/);
        assert.ok(line.message.endsWith(' · review mode act, AI not used (answered by the measured record)'));
        assert.match(calls.told[0], /trade review of the waiting SELL order at 1\.09691: CANCEL \(done\)\ntrigger: .*\nthe record: out of reach/);
        assert.doesNotMatch(calls.told[0], /AI/);
        // the rule proposes the same setup at its next round: not sent again
        assert.equal(o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'NO_TRADE');
        // the next pass has nothing left to do
        await run({ now: NOW + 60_000 });
        assert.deepEqual(calls.cancelled, [11]);
        assert.equal(calls.reviews.length, 1);
    }
});

test('without the AI the moments only an AI can answer are not reviewed: nothing is asked, nothing is cancelled, nothing is recorded', async (t) => {
    const quiet = (b, what) => {
        assert.equal(b.calls.asked.length, 0, what);
        assert.deepEqual(b.calls.cancelled, [], what);
        assert.deepEqual(b.calls.closed, [], what);
        assert.deepEqual(b.calls.reviews, [], what);
        assert.deepEqual(b.calls.told, [], what);
        assert.equal(b.calls.said.some((x) => /trade review/.test(x.message)), false, what);
    };
    // a waiting order in a new session
    const session = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel, ai: 'false' });
    setup(session.o, NOW - 6 * HOUR);
    await session.run();
    quiet(session, 'a session change');
    // the market at the order's target half an hour after the setup; the price about to fill a two-hour-old order
    const first = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0786, reply: cancel, ai: 'false' });
    setup(first.o, NOW - 30 * 60_000);
    await first.run();
    quiet(first, 'the target first');
    const near = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0955, reply: cancel, ai: 'false' });
    setup(near.o, NOW - 2 * HOUR);
    await near.run();
    quiet(near, 'about to fill');
    // an open position near its stop
    const stop = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close, ai: 'false' });
    await stop.run();
    quiet(stop, 'near the stop');
    assert.deepEqual(stop.calls.amended, []);
    // an open position at +1R: the lock goes in as always, and nothing is asked on top of it
    const lock = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: close, ai: null });
    await lock.run();
    quiet(lock, '+1R');
    assert.deepEqual(lock.calls.amended, [[POS_ID, at(0.1), TARGET]]);
    // the rule proposing the other side
    const other = bot(t, { positions: [pos()], orders: [ord()], price: at(0.2), reply: close, ai: 'false' });
    other.o.ruleSide = new Map([['EURUSD', { dir: -1, at: NOW - 60_000, mode: 'intraday', playbook: 'intraday #2' }]]);
    await other.run();
    quiet(other, 'the other side');

    // a position and an order out of reach at once: the position is left alone, the order goes by its record
    const mixed = bot(t, { positions: [pos()], orders: [ord()], waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, reply: close, ai: 'false' });
    setup(mixed.o, NOW - 2 * HOUR);
    await mixed.run();
    assert.equal(mixed.calls.asked.length, 0);
    assert.deepEqual(mixed.calls.closed, []);
    assert.deepEqual(mixed.calls.cancelled, [11]);
    assert.equal(mixed.calls.reviews.length, 1);
    assert.equal(mixed.calls.reviews[0].by, 'record');
});

test('without the AI: the market at the order\'s target an hour on is out of reach all the same; advise only records it; disabled does nothing', async (t) => {
    // 1.0786: at the SELL order's target, 183 pips from the entry against a stop of 80
    const both = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0786, ai: 'false' });
    setup(both.o, NOW - 2 * HOUR);
    await both.run();
    assert.deepEqual(both.calls.cancelled, [11]);
    assert.equal(both.calls.reviews[0].trigger, 'out_of_reach');
    assert.match(both.calls.reviews[0].reason, /^out of reach: the price is 2\.29 times the stop distance from the entry \(limit 1\)\./);

    // asked about the target while the AI was on (and kept): once the AI is off, the record still answers
    const after = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: { ...DOC, reviews: [{ key: 'target_first' }] } }, price: 1.0786, ai: 'false' });
    setup(after.o, NOW - 2 * HOUR);
    await after.run();
    assert.deepEqual(after.calls.cancelled, [11]);

    // advise: recorded once, the order stays
    const advise = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false', settings: { GOLD_TRADE_REVIEW: 'advise' } });
    setup(advise.o, NOW - 2 * HOUR);
    await advise.run();
    await advise.run({ now: NOW + 60_000 });
    assert.deepEqual(advise.calls.cancelled, []);
    assert.equal(advise.calls.reviews.length, 1);
    assert.equal(advise.calls.reviews[0].action, 'CANCEL');
    assert.equal(advise.calls.reviews[0].applied, false);
    assert.match(advise.calls.told[0], /CANCEL \(advise: nothing was changed\)/);
    assert.ok(advise.calls.said.find((x) => /trade review of the waiting/.test(x.message)).message.endsWith(' · review mode advise, AI not used (answered by the measured record)'));
    assert.equal(advise.o.dropIfReviewCancelled('swing', EUR, { ...SELL_RULE }).order_type, 'SELL_LIMIT', 'nothing was cancelled, so nothing is blocked');

    // disabled: no review of any kind
    const off = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false', settings: { GOLD_TRADE_REVIEW: 'off' } });
    setup(off.o, NOW - 2 * HOUR);
    await off.run();
    assert.deepEqual(off.calls.cancelled, []);
    assert.deepEqual(off.calls.reviews, []);

    // within reach, a position order, a stop order, an order under an hour old: not the record's moment
    const within = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, ai: 'false' });
    setup(within.o, NOW - 2 * HOUR);
    await within.run();
    assert.deepEqual(within.calls.cancelled, []);
    const POSITION = 'gold-position-aaa';
    const position = bot(t, { waiting: [waiting(11, POSITION)], docs: { [POSITION]: DOC }, price: 1.0885, ai: 'false' });
    position.o.setups.set(position.o.sk('position', EUR), { side: 'SELL', entry: 1.09691, since: NOW - 2 * HOUR });
    await position.run();
    assert.deepEqual(position.calls.cancelled, []);
    const young = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false' });
    setup(young.o, NOW - 59 * 60_000);
    await young.run();
    assert.deepEqual(young.calls.cancelled, []);
    // the same order a minute later is an hour old: cancelled then
    await young.run({ now: NOW + 60_000 });
    assert.deepEqual(young.calls.cancelled, [11]);
});

test('a broker that refuses the record\'s cancel: tried once more at the next look, then left', async (t) => {
    const refused = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false' });
    setup(refused.o, NOW - 2 * HOUR);
    const cancelOrder = refused.o.ctraderService.cancelOrder;
    let fail = true;
    refused.o.ctraderService.cancelOrder = async (id) => {
        if (fail) throw new Error('REQUEST_TIMEOUT');
        return cancelOrder(id);
    };
    await refused.run();
    assert.match(refused.calls.reviews[0].note, /the broker refused: REQUEST_TIMEOUT/);
    assert.equal(refused.calls.reviews[0].applied, false);
    assert.match(refused.calls.told[0], /CANCEL \(not done: the broker refused: REQUEST_TIMEOUT\)/);
    await refused.run({ now: NOW + 60_000 });
    assert.equal(refused.calls.reviews.length, 2, 'the second try');
    await refused.run({ now: NOW + 120_000 });
    assert.equal(refused.calls.reviews.length, 2, 'and no third');
    assert.deepEqual(refused.calls.cancelled, []);

    const second = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false' });
    setup(second.o, NOW - 2 * HOUR);
    const real = second.o.ctraderService.cancelOrder;
    let first = true;
    second.o.ctraderService.cancelOrder = async (id) => {
        if (first) {
            first = false;
            throw new Error('REQUEST_TIMEOUT');
        }
        return real(id);
    };
    await second.run();
    await second.run({ now: NOW + 60_000 });
    assert.deepEqual(second.calls.cancelled, [11]);
    assert.equal(second.calls.reviews[1].applied, true);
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
    assert.deepEqual(o.reviewState(), { mode: 'act', max_per_day: 8, used_today: 0, ai: false });
    o.setSettings({ trade_review: 'advise', trade_review_max_per_day: 3 });
    assert.deepEqual(o.reviewState(), { mode: 'advise', max_per_day: 3, used_today: 0, ai: false });
    assert.equal(o.persisted, 1);
    assert.throws(() => o.setSettings({ trade_review: 'always' }), /trade_review must be off, advise or act/);
    assert.throws(() => o.setSettings({ trade_review: 'off', trade_review_max_per_day: 1001 }), /trade_review_max_per_day must be a number 0–1000/);
    assert.deepEqual(o.reviewState(), { mode: 'advise', max_per_day: 3, used_today: 0, ai: false }, 'one bad field: nothing applied');
    assert.equal(o.persisted, 1);
    o.setSettings({ trade_review: 'off', trade_review_max_per_day: 0 });
    assert.deepEqual(o.reviewState(), { mode: 'off', max_per_day: 0, used_today: 0, ai: false });
});

test('the review runs without the AI by default; "AI review mode" is switched from the dashboard', () => {
    const o = settingsBot();
    assert.equal(RULE_DEFAULTS.trade_review, 'act', 'the review itself is enabled');
    assert.equal(RULE_DEFAULTS.trade_review_ai, false, 'and uses no AI until the owner switches that on');
    assert.equal(o.reviewState().ai, false);
    o.setSettings({ trade_review_ai: true });
    assert.equal(o.reviewState().ai, true);
    assert.equal(o.overrides.get('GOLD_TRADE_REVIEW_AI'), 'true');
    assert.equal(o.persisted, 1);
    o.setSettings({ trade_review_ai: 'false' });
    assert.equal(o.reviewState().ai, false);
    o.setSettings({ trade_review_ai: 'TRUE' });
    assert.equal(o.reviewState().ai, true);
    assert.throws(() => o.setSettings({ trade_review_ai: 'sometimes' }), /trade_review_ai must be true or false/);
    assert.throws(() => o.setSettings({ trade_review_ai: 1 }), /trade_review_ai must be true or false/);
    // one bad field refuses the whole request: the good one beside it is not applied
    assert.throws(() => o.setSettings({ trade_review_ai: false, trade_review: 'always' }), /trade_review must be/);
    assert.equal(o.reviewState().ai, true);
    assert.equal(o.persisted, 3);
    // enabling and the AI mode in one request
    o.setSettings({ trade_review: 'off', trade_review_ai: false });
    assert.deepEqual(o.reviewState(), { mode: 'off', max_per_day: 8, used_today: 0, ai: false });
    // a blank or unreadable line in the environment is the default (without the AI), never "on"
    o.overrides = new Map();
    for (const v of ['', '  ', 'nonsense', 'yes', '1']) {
        o.configService = { get: (k, d) => (k === 'GOLD_TRADE_REVIEW_AI' ? v : d) };
        assert.equal(o.reviewState().ai, false, JSON.stringify(v));
    }
    for (const v of ['true', 'TRUE', ' true ']) {
        o.configService = { get: (k, d) => (k === 'GOLD_TRADE_REVIEW_AI' ? v : d) };
        assert.equal(o.reviewState().ai, true, JSON.stringify(v));
    }
});

test('the log says what the review is set to: enabled or not, what an answer does, and whether the AI is used', () => {
    const o = settingsBot();
    const said = [];
    const logged = [];
    o.activity = { push: (level, message) => said.push({ level, message }) };
    o.logger = { log: (m) => logged.push(m), warn() {}, error() {}, debug() {} };
    const WITHOUT = 'trade review: enabled, act (answers are applied) · AI: not used (a waiting order out of reach is answered by the measured record; the moments only an AI can answer are not reviewed; no AI call)';
    assert.equal(o.reviewSettingLine(), WITHOUT, 'the default');
    // a change of the review from the dashboard is said in the log and in the activity feed
    o.setSettings({ trade_review_ai: true });
    const WITH = 'trade review: enabled, act (answers are applied) · AI: used (every moment is put to the AI with the chart; AI reviews a UTC day: 8; a waiting order out of reach falls back on its measured record when the AI gives no answer)';
    assert.equal(logged.at(-1), WITH);
    assert.deepEqual(said.at(-1), { level: 'info', message: WITH });
    o.setSettings({ trade_review: 'advise', trade_review_max_per_day: 0 });
    assert.equal(
        logged.at(-1),
        'trade review: enabled, advise (answers are recorded, nothing is changed) · AI: used (every moment is put to the AI with the chart; AI reviews a UTC day: no cap; a waiting order out of reach falls back on its measured record when the AI gives no answer)',
    );
    o.setSettings({ trade_review: 'off' });
    assert.equal(logged.at(-1), 'trade review: disabled (nothing is reviewed)');
    assert.deepEqual(said.at(-1), { level: 'info', message: 'trade review: disabled (nothing is reviewed)' });
    o.setSettings({ trade_review: 'act', trade_review_ai: false });
    assert.equal(logged.at(-1), 'trade review: enabled, act (answers are applied) · AI: not used (a waiting order out of reach is answered by the measured record; the moments only an AI can answer are not reviewed; no AI call)');
    // a change of something else says nothing about the review
    const before = logged.length;
    o.setSettings({ risk_usd_per_trade: 5 });
    assert.equal(logged.slice(before).some((m) => /^trade review:/.test(m)), false);
});

test('a blank line in the environment is not "off": the default stays', () => {
    const o = settingsBot();
    o.configService = { get: (k, d) => (k === 'GOLD_TRADE_REVIEW' || k === 'GOLD_TRADE_REVIEW_MAX_PER_DAY' ? '' : d) };
    assert.deepEqual(o.reviewState(), { mode: 'act', max_per_day: 8, used_today: 0, ai: false });
    o.configService = { get: (k, d) => (k === 'GOLD_TRADE_REVIEW' ? 'nonsense' : d) };
    assert.equal(o.reviewState().mode, 'act');
});

// ---------------------------------------------------------------------------------------------
// the review limits: the owner's switches, each by itself (17 Dec 2026)
// ---------------------------------------------------------------------------------------------
const { outsideWindows, sessionBlockInfo, WINDOW_MODES } = require(path.join(DIST, 'gold/domain/session-gate'));

test('a list setting: "all", "none", a list in any order or case; a name that does not exist is refused', () => {
    const all = ['a', 'b', 'c'];
    assert.deepEqual(R.pickNames('all', all), all);
    assert.deepEqual(R.pickNames(' ALL ', all), all);
    assert.deepEqual(R.pickNames('none', all), []);
    assert.deepEqual(R.pickNames('off', all), []);
    assert.deepEqual(R.pickNames([], all), []);
    assert.deepEqual(R.pickNames('', all), []);
    assert.deepEqual(R.pickNames('c, A', all), ['a', 'c'], 'in the order of the names themselves');
    assert.deepEqual(R.pickNames(['b', 'b'], all), ['b']);
    assert.equal(R.pickNames('a,z', all), null);
    assert.equal(R.pickNames(['all', 'a'], all), null, '"all" is not a name in a list');
    assert.equal(R.storeNames(['a', 'b', 'c'], all), 'all');
    assert.equal(R.storeNames(['b'], all), 'b');
    assert.equal(R.storeNames([], all), 'none');
    assert.equal(R.storeNames([], all, 'off'), 'off');
    // the defaults as they are stored read back as everything, both answers, and no mode
    assert.deepEqual(R.pickNames(RULE_DEFAULTS.review_position_moments, R.POSITION_TRIGGERS), [...R.POSITION_TRIGGERS]);
    assert.deepEqual(R.pickNames(RULE_DEFAULTS.review_order_moments, R.ORDER_TRIGGERS), [...R.ORDER_TRIGGERS]);
    assert.deepEqual(R.pickNames(RULE_DEFAULTS.review_actions, R.REVIEW_ACTIONS), ['tighten', 'close']);
    assert.deepEqual(R.pickNames(RULE_DEFAULTS.cancel_at_window_close, WINDOW_MODES), []);
    assert.equal(RULE_DEFAULTS.review_min_confidence, 0);
    assert.equal(RULE_DEFAULTS.review_min_stop_gap_r, R.REVIEW_LIMITS.minStopGapR);
});

test('a moment that is switched off does not fire; the next one that is on does', () => {
    const wed = utc('2026-01-14T21:30:00');
    const v = view({ price: at(-0.8), bestR: 0.1, openedAt: wed - 8 * HOUR });
    assert.equal(R.positionTrigger(v, wed, none).trigger, 'near_stop');
    assert.equal(R.positionTrigger(v, wed, none, new Set(R.POSITION_TRIGGERS)).trigger, 'near_stop');
    assert.equal(R.positionTrigger(v, wed, none, new Set(['day_end', 'stalled'])).trigger, 'day_end');
    assert.equal(R.positionTrigger(v, wed, none, new Set(['stalled'])).trigger, 'stalled');
    assert.equal(R.positionTrigger(v, wed, none, new Set(['profit_1r'])), null);
    assert.equal(R.positionTrigger(v, wed, none, new Set()), null);
    // a waiting order: with and without the AI
    const far = order({ price: 1.08891, since: NOW - HOUR });
    assert.equal(R.orderTrigger(far, NOW, none, true, new Set(R.ORDER_TRIGGERS)).trigger, 'out_of_reach');
    assert.equal(R.orderTrigger(far, NOW, none, false, new Set(['out_of_reach'])).trigger, 'out_of_reach');
    assert.equal(R.orderTrigger(far, NOW, none, true, new Set(['about_to_fill'])), null);
    assert.equal(R.orderTrigger(far, NOW, none, false, new Set(['session_change', 'target_first'])), null);
    assert.equal(R.orderTrigger(far, NOW, none, true, new Set()), null);
});

test('the room a moved stop keeps can be widened, never narrowed under 0.25R', () => {
    const v = view({ price: at(1.2), bestR: 1.2, stop: at(0.1) });
    // 0.6R behind the price: fine at the least gap, refused when the owner asks for a full R
    assert.equal(R.checkPositionAnswer(v, answer('TIGHTEN', at(0.6))).action, 'TIGHTEN');
    const refused = R.checkPositionAnswer(v, answer('TIGHTEN', at(0.6)), 1);
    assert.equal(refused.action, 'HOLD');
    assert.match(refused.refused, /0\.60R from the price \(minimum 1R\)/);
    assert.deepEqual(R.checkPositionAnswer(v, answer('TIGHTEN', at(0.15)), 1), { action: 'TIGHTEN', stop: at(0.15), refused: null });
    // a gap under the review's own minimum, or one that cannot be read, is the minimum
    for (const gap of [0, 0.1, -3, NaN, undefined]) {
        const tight = R.checkPositionAnswer(v, answer('TIGHTEN', at(1.0)), gap);
        assert.match(tight.refused, /minimum 0\.25R/, String(gap));
        assert.equal(R.checkPositionAnswer(v, answer('TIGHTEN', at(0.9)), gap).action, 'TIGHTEN', String(gap));
    }
    // a close is a close whatever the gap
    assert.equal(R.checkPositionAnswer(v, answer('CLOSE'), 3).action, 'CLOSE');
});

test('the record of a moment (addendum U): what a fixed answer did, and how often an answer has to be right', () => {
    const lines = R.momentRecordLines('intraday', 'gave_back');
    assert.equal(lines[0], '## What 2018-2024 say about this moment (intraday, full replay)');
    assert.equal(lines[1], '- 38 of 100 trades come to it (1274 in seven years), at +0.35R open on average.');
    const closeLine = lines.find((l) => l.includes('CLOSE (1271 trades)'));
    assert.match(closeLine, /-54\.0R over the seven years\. Of the trades it changed it was the better call in 61%; a right call gained 0\.66R and a wrong one cost 1\.16R, so it pays only when it is right more than 64% of the time\./);
    assert.ok(lines.some((l) => l.includes('TIGHTEN to entry +0.1R (186 trades): +20.1R')));
    assert.match(lines.at(-1), /^- None of these passed its test\./);
    // an answer the owner has switched off is left out
    const noClose = R.momentRecordLines('intraday', 'gave_back', { tighten: true, close: false });
    assert.equal(noClose.some((l) => l.includes('CLOSE (')), false);
    assert.equal(noClose.some((l) => l.includes('TIGHTEN to')), true);
    const noTighten = R.momentRecordLines('intraday', 'gave_back', { tighten: false, close: true });
    assert.equal(noTighten.some((l) => l.includes('TIGHTEN to')), false);
    assert.equal(noTighten.some((l) => l.includes('CLOSE (')), true);
    // too few trades says so and gives no share; an answer that was never possible says that
    const rare = R.momentRecordLines('swing', 'opposite_signal');
    assert.ok(rare.some((l) => /CLOSE \(12 trades\): \+0\.9R over the seven years; too few trades to say how often it is right\./.test(l)));
    assert.ok(rare.some((l) => /TIGHTEN to half of the open profit: never possible at this moment/.test(l)));
    assert.equal(rare.some((l) => /better call in 100%/.test(l)), false);
    // a moment or a mode that was not measured has no record
    assert.deepEqual(R.momentRecordLines('intraday', 'weekend'), []);
    assert.deepEqual(R.momentRecordLines('intraday', 'day_end'), []);
    assert.deepEqual(R.momentRecordLines('scalp', 'gave_back'), []);
    assert.deepEqual(R.momentRecordLines('swing', 'out_of_reach'), []);
});

test('the record holds together: every moment is a moment of a position, and the break-even share follows from the gain and the loss', () => {
    assert.deepEqual(Object.keys(R.MOMENT_RECORD).sort(), ['intraday', 'swing']);
    let answers = 0;
    for (const [mode, moments] of Object.entries(R.MOMENT_RECORD)) {
        for (const [trigger, m] of Object.entries(moments)) {
            assert.ok(R.POSITION_TRIGGERS.includes(trigger), `${mode} ${trigger}`);
            assert.ok(m.trades > 0 && m.per100 > 0 && m.per100 <= 100, `${mode} ${trigger}`);
            for (const [name, a] of Object.entries(m.answers)) {
                const tag = `${mode} ${trigger} ${name}`;
                assert.ok(['close', 'tight', 'half', 'lock'].includes(name), tag);
                assert.ok(a.n <= m.trades, tag);
                if (!a.n) {
                    assert.equal(a.rightPct, null, tag);
                    continue;
                }
                answers++;
                assert.ok(a.rightPct >= 0 && a.rightPct <= 100, tag);
                assert.ok(a.gainR >= 0 && a.lossR >= 0, tag);
                // the figures are rounded to two places before the share is: one point of slack
                const needs = (100 * a.lossR) / (a.gainR + a.lossR);
                assert.ok(Math.abs(needs - a.needsPct) <= 1.5, `${tag}: ${needs.toFixed(1)} against ${a.needsPct}`);
            }
        }
    }
    assert.equal(answers, 16, 'sixteen of the twenty comparisons changed a trade; half and lock were never possible at the other-side moment');
});

test('the question quotes the record of its own moment, and says what the owner lets a review do', async () => {
    const reply = { action: 'HOLD', stop: null, confidence: 6, reason: 'the trend is intact' };
    // no limits given: both answers, the least gap, and the record of +1R on an intraday trade
    const plain = gemini(reply);
    await plain.svc.review(ASK, null, CTX);
    const q = plain.sent[0];
    assert.match(q.contents, /## What 2018-2024 say about this moment \(intraday, full replay\)\n- 43 of 100 trades come to it/);
    assert.match(q.contents, /TIGHTEN to half of the open profit \(1375 trades\): -4\.5R over the seven years/);
    assert.ok(q.contents.indexOf('## What 2018-2024 say') < q.contents.indexOf('## The open position'), 'right after the trigger');
    assert.match(q.config.systemInstruction, /none of the 20 beat leaving the trade alone in both the training and the validation years/);
    // close switched off, a stop at least half an R away
    const noClose = gemini(reply);
    await noClose.svc.review({ ...ASK, limits: { tighten: true, close: false, minStopGapR: 0.5 } }, null, CTX);
    const a = noClose.sent[0];
    assert.deepEqual(a.config.responseJsonSchema.properties.action.enum, ['HOLD', 'TIGHTEN']);
    assert.match(a.config.systemInstruction, /at least 0\.5R from the current price\. A stop closer than that is refused\./);
    assert.match(a.config.systemInstruction, /- CLOSE is switched off by the owner of the account: do not answer it\./);
    assert.doesNotMatch(a.config.systemInstruction, /prefer TIGHTEN behind structure over CLOSE/);
    assert.match(a.contents, /Decide: HOLD or TIGHTEN \(with the new stop\)\.$/);
    // tighten switched off: the record leaves the tightening answers out as well
    const noTighten = gemini(reply);
    await noTighten.svc.review({ ...ASK, trigger: 'gave_back', limits: { tighten: false, close: true, minStopGapR: 0.25 } }, null, CTX);
    const b = noTighten.sent[0];
    assert.deepEqual(b.config.responseJsonSchema.properties.action.enum, ['HOLD', 'CLOSE']);
    assert.match(b.config.systemInstruction, /- TIGHTEN is switched off by the owner of the account: do not answer it\./);
    assert.match(b.contents, /CLOSE \(1271 trades\)/);
    assert.doesNotMatch(b.contents, /TIGHTEN to/);
    assert.match(b.contents, /Decide: HOLD or CLOSE\.$/);
    // a moment that was not measured, and a waiting order, carry no record
    const weekend = gemini(reply);
    await weekend.svc.review({ ...ASK, trigger: 'weekend' }, null, CTX);
    assert.doesNotMatch(weekend.sent[0].contents, /What 2018-2024 say about this moment/);
    const waitingOrder = gemini({ action: 'KEEP', stop: null, confidence: 6, reason: 'r' });
    await waitingOrder.svc.review({ ...ASK, kind: 'order', mode: 'swing', trigger: 'gave_back', openR: null, bestR: null, lots: null }, null, CTX);
    assert.doesNotMatch(waitingOrder.sent[0].contents, /What 2018-2024 say about this moment/);
    assert.deepEqual(waitingOrder.sent[0].config.responseJsonSchema.properties.action.enum, ['KEEP', 'CANCEL']);
});

test('review moments of a position: only the moments switched on are asked; the lock at +1R goes in all the same', async (t) => {
    const only = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: tighten(0.53), settings: { GOLD_REVIEW_POSITION_MOMENTS: 'near_stop' } });
    await only.run();
    assert.equal(only.calls.asked.length, 0, '+1R is switched off');
    assert.deepEqual(only.calls.amended, [[POS_ID, at(0.1), TARGET]], 'the fixed lock is no review');
    assert.deepEqual(only.calls.reviews, []);
    const near = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: hold, settings: { GOLD_REVIEW_POSITION_MOMENTS: 'near_stop' } });
    await near.run();
    assert.equal(near.calls.asked[0].trigger, 'near_stop');
    // none: an open position is never put to the AI
    for (const price of [at(1.03), at(-0.72)]) {
        const off = bot(t, { positions: [pos()], orders: [ord()], price, reply: close, settings: { GOLD_REVIEW_POSITION_MOMENTS: 'none' } });
        await off.run();
        assert.equal(off.calls.asked.length, 0);
        assert.deepEqual(off.calls.closed, []);
    }
    // the rule proposing the other side is a moment like the others
    const quiet = bot(t, { positions: [pos()], orders: [ord()], reply: hold, settings: { GOLD_REVIEW_POSITION_MOMENTS: 'near_stop,profit_1r' } });
    quiet.o.noteRuleSide('intraday', EUR, { order_type: 'SELL_STOP', playbook_ref: 'intraday #2' });
    await quiet.run();
    assert.equal(quiet.calls.asked.length, 0);
    const loud = bot(t, { positions: [pos()], orders: [ord()], reply: hold, settings: { GOLD_REVIEW_POSITION_MOMENTS: 'opposite_signal' } });
    loud.o.noteRuleSide('intraday', EUR, { order_type: 'SELL_STOP', playbook_ref: 'intraday #2' });
    await loud.run();
    assert.equal(loud.calls.asked[0].trigger, 'opposite_signal');
    // a value that cannot be read is the default: every moment
    const odd = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: hold, settings: { GOLD_REVIEW_POSITION_MOMENTS: 'sometimes' } });
    await odd.run();
    assert.equal(odd.calls.asked[0].trigger, 'profit_1r');
});

test('what a review may do: an answer that is switched off is not offered, and is not applied when it comes anyway', async (t) => {
    // close switched off, and the AI closes all the same
    const a = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close, settings: { GOLD_REVIEW_ACTIONS: 'tighten' } });
    await a.run();
    assert.deepEqual(a.calls.asked[0].limits, { tighten: true, close: false, minStopGapR: 0.25 });
    assert.deepEqual(a.calls.closed, []);
    assert.deepEqual(a.calls.marked, [], 'the order is not marked as closed by a review');
    assert.equal(a.calls.reviews[0].action, 'CLOSE');
    assert.equal(a.calls.reviews[0].applied, false);
    assert.equal(a.calls.reviews[0].note, 'a review may not close a position (the review limits): recorded only');
    assert.equal(a.o.posMgr.has(POS_ID), true, 'the position is still managed');
    // tighten switched off, and the AI tightens
    const b = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: tighten(0.53), settings: { GOLD_REVIEW_ACTIONS: 'close' } });
    await b.run();
    assert.deepEqual(b.calls.asked[0].limits, { tighten: false, close: true, minStopGapR: 0.25 });
    assert.deepEqual(b.calls.amended, [[POS_ID, at(0.1), TARGET]], 'the fixed lock only');
    assert.equal(b.calls.reviews[0].action, 'TIGHTEN');
    assert.equal(b.calls.reviews[0].applied, false);
    assert.equal(b.calls.reviews[0].note, 'a review may not tighten a stop (the review limits): recorded only');
    // what is still allowed is applied as before
    const c = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close, settings: { GOLD_REVIEW_ACTIONS: 'close' } });
    await c.run();
    assert.deepEqual(c.calls.closed, [{ id: POS_ID, volume: 6900000 }]);
    assert.equal(c.calls.reviews[0].applied, true);
    // neither: there is nothing a review of a position could do, so nothing is asked (and no AI call is spent)
    const d = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close, settings: { GOLD_REVIEW_ACTIONS: 'none' } });
    await d.run();
    assert.equal(d.calls.asked.length, 0);
    assert.deepEqual(d.calls.closed, []);
    assert.deepEqual(d.calls.reviews, []);
    // the default: both
    const e = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: hold });
    await e.run();
    assert.deepEqual(e.calls.asked[0].limits, { tighten: true, close: true, minStopGapR: 0.25 });
});

test('the minimum confidence: an AI answer under it is recorded and changes nothing; the record of an order is not held back', async (t) => {
    // a position: TIGHTEN at 8/10 against a minimum of 9
    const low = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: tighten(0.53), settings: { GOLD_REVIEW_MIN_CONFIDENCE: '9' } });
    await low.run();
    assert.equal(low.calls.asked.length, 1);
    assert.deepEqual(low.calls.amended, [[POS_ID, at(0.1), TARGET]], 'the fixed lock only');
    assert.equal(low.calls.reviews[0].action, 'TIGHTEN');
    assert.equal(low.calls.reviews[0].applied, false);
    assert.equal(low.calls.reviews[0].note, "the AI's confidence 8/10 is under the minimum of 9 (the review limits): recorded only");
    await low.run({ now: NOW + 60_000 });
    assert.equal(low.calls.asked.length, 1, 'the moment was asked: it is not asked again');
    // at the minimum it is applied
    const enough = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: tighten(0.53), settings: { GOLD_REVIEW_MIN_CONFIDENCE: '8' } });
    await enough.run();
    assert.deepEqual(enough.calls.amended, [[POS_ID, at(0.1), TARGET], [POS_ID, at(0.53), TARGET]]);
    assert.equal(enough.calls.reviews[0].applied, true);
    // a close under the minimum
    const shut = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: close, settings: { GOLD_REVIEW_MIN_CONFIDENCE: '10' } });
    await shut.run();
    assert.deepEqual(shut.calls.closed, []);
    assert.match(shut.calls.reviews[0].note, /confidence 8\/10 is under the minimum of 10/);
    // a HOLD needs no confidence: nothing to hold back, nothing noted
    const held = bot(t, { positions: [pos()], orders: [ord()], price: at(-0.72), reply: hold, settings: { GOLD_REVIEW_MIN_CONFIDENCE: '10' } });
    await held.run();
    assert.equal(held.calls.reviews[0].note, null);
    // a waiting order: the AI's CANCEL at 7/10 against a minimum of 8 leaves the order working
    const order8 = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel, settings: { GOLD_REVIEW_MIN_CONFIDENCE: '8' } });
    setup(order8.o, NOW - 7 * HOUR);
    await order8.run();
    assert.equal(order8.calls.asked.length, 1);
    assert.deepEqual(order8.calls.cancelled, []);
    assert.equal(order8.calls.reviews[0].action, 'CANCEL');
    assert.equal(order8.calls.reviews[0].applied, false);
    assert.match(order8.calls.reviews[0].note, /confidence 7\/10 is under the minimum of 8/);
    const order7 = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel, settings: { GOLD_REVIEW_MIN_CONFIDENCE: '7' } });
    setup(order7.o, NOW - 7 * HOUR);
    await order7.run();
    assert.deepEqual(order7.calls.cancelled, [11]);
    // without the AI the measured record answers, and it has no confidence to fall short
    const record = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false', settings: { GOLD_REVIEW_MIN_CONFIDENCE: '10' } });
    setup(record.o, NOW - 2 * HOUR);
    await record.run();
    assert.deepEqual(record.calls.cancelled, [11]);
    assert.equal(record.calls.reviews[0].by, 'record');
    assert.equal(record.calls.reviews[0].applied, true);
});

test('the room of a moved stop: a tightened stop keeps the room the owner asks for', async (t) => {
    // at +1.03R a stop at +0.53R is half an R behind the price
    const wide = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: tighten(0.53), settings: { GOLD_REVIEW_MIN_STOP_GAP_R: '0.75' } });
    await wide.run();
    assert.equal(wide.calls.asked[0].limits.minStopGapR, 0.75, 'the question says so');
    assert.deepEqual(wide.calls.amended, [[POS_ID, at(0.1), TARGET]], 'the fixed lock only');
    assert.equal(wide.calls.reviews[0].action, 'HOLD');
    assert.match(wide.calls.reviews[0].note, /the proposed stop is 0\.50R from the price \(minimum 0\.75R\)/);
    const fits = bot(t, { positions: [pos()], orders: [ord()], price: at(1.03), reply: tighten(0.53), settings: { GOLD_REVIEW_MIN_STOP_GAP_R: '0.5' } });
    await fits.run();
    assert.deepEqual(fits.calls.amended, [[POS_ID, at(0.1), TARGET], [POS_ID, at(0.53), TARGET]]);
    // a value outside 0.25 to 3, or one that cannot be read, is brought back into it
    for (const [raw, gap] of [['0.01', 0.25], ['9', 3], ['-1', 0.25], ['wide', 0.25], ['', 0.25]]) {
        const o = bot(t, { settings: { GOLD_REVIEW_MIN_STOP_GAP_R: raw } }).o;
        assert.equal(o.reviewOptions().min_stop_gap_r, gap, JSON.stringify(raw));
    }
});

test('review moments of a waiting order: a moment of a waiting order that is switched off is left alone, with and without the AI', async (t) => {
    // without the AI: out of reach is the one moment the record answers; switched off, the order stays
    const off = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false', settings: { GOLD_REVIEW_ORDER_MOMENTS: 'session_change,about_to_fill,target_first' } });
    setup(off.o, NOW - 2 * HOUR);
    await off.run();
    assert.deepEqual(off.calls.cancelled, []);
    assert.deepEqual(off.calls.reviews, []);
    const on = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false', settings: { GOLD_REVIEW_ORDER_MOMENTS: 'out_of_reach' } });
    setup(on.o, NOW - 2 * HOUR);
    await on.run();
    assert.deepEqual(on.calls.cancelled, [11]);
    // with the AI: the session change is not asked when it is switched off
    const quiet = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.09, reply: cancel, settings: { GOLD_REVIEW_ORDER_MOMENTS: 'out_of_reach' } });
    setup(quiet.o, NOW - 7 * HOUR);
    await quiet.run();
    assert.equal(quiet.calls.asked.length, 0);
    assert.deepEqual(quiet.calls.cancelled, []);
    const none = bot(t, { waiting: [waiting(11, SWING)], docs: { [SWING]: DOC }, price: 1.0885, ai: 'false', settings: { GOLD_REVIEW_ORDER_MOMENTS: 'none' } });
    setup(none.o, NOW - 2 * HOUR);
    await none.run();
    assert.deepEqual(none.calls.cancelled, []);
});

test('the review limits are set from the dashboard, each by itself; what cannot be read is refused and nothing changes', () => {
    const o = settingsBot();
    const logged = [];
    o.logger = { log: (m) => logged.push(m), warn() {}, error() {}, debug() {} };
    const DEFAULTS = {
        position_moments: [...R.POSITION_TRIGGERS],
        order_moments: [...R.ORDER_TRIGGERS],
        actions: ['tighten', 'close'],
        min_confidence: 0,
        min_stop_gap_r: 0.25,
    };
    assert.deepEqual(o.reviewOptions(), DEFAULTS);
    assert.deepEqual(o.cancelAtCloseModes(), []);
    // one at a time: the others stay
    o.setSettings({ review_actions: ['tighten'] });
    assert.deepEqual(o.reviewOptions(), { ...DEFAULTS, actions: ['tighten'] });
    assert.equal(o.overrides.get('GOLD_REVIEW_ACTIONS'), 'tighten');
    assert.match(logged.at(-1), / · limits: a review may only tighten a position$/);
    o.setSettings({ review_min_confidence: 7 });
    assert.deepEqual(o.reviewOptions(), { ...DEFAULTS, actions: ['tighten'], min_confidence: 7 });
    assert.match(logged.at(-1), / · limits: a review may only tighten a position; an AI answer is applied from confidence 7\/10$/);
    o.setSettings({ review_min_stop_gap_r: 0.5, review_position_moments: 'gave_back, near_stop', review_order_moments: [] });
    assert.deepEqual(o.reviewOptions(), {
        position_moments: ['near_stop', 'gave_back'],
        order_moments: [],
        actions: ['tighten'],
        min_confidence: 7,
        min_stop_gap_r: 0.5,
    });
    assert.equal(o.overrides.get('GOLD_REVIEW_POSITION_MOMENTS'), 'near_stop,gave_back');
    assert.equal(o.overrides.get('GOLD_REVIEW_ORDER_MOMENTS'), 'none');
    assert.match(logged.at(-1), /moments of a position reviewed: near_stop, gave_back; moments of a waiting order reviewed: none; a review may only tighten a position; an AI answer is applied from confidence 7\/10; a stop moved by a review stays 0\.5R from the price$/);
    // back to everything
    o.setSettings({ review_actions: 'all', review_position_moments: 'all', review_order_moments: [...R.ORDER_TRIGGERS], review_min_confidence: 0, review_min_stop_gap_r: 0.25 });
    assert.deepEqual(o.reviewOptions(), DEFAULTS);
    assert.equal(o.overrides.get('GOLD_REVIEW_ORDER_MOMENTS'), 'all');
    assert.doesNotMatch(logged.at(-1), /limits:/, 'at the defaults the log line is the one it always was');
    o.setSettings({ review_actions: [] });
    assert.deepEqual(o.reviewOptions().actions, []);
    assert.match(logged.at(-1), /a review may neither tighten nor close a position \(positions are not reviewed\)$/);
    o.setSettings({ review_actions: 'all' });
    // refused, and nothing of the request is kept
    const before = JSON.stringify([...o.overrides]);
    for (const [body, said] of [
        [{ review_actions: ['widen'] }, /review_actions must be a list of: tighten, close/],
        [{ review_position_moments: 'near_stop,out_of_reach' }, /review_position_moments must be a list of: near_stop, weekend/],
        [{ review_order_moments: ['profit_1r'] }, /review_order_moments must be a list of: target_first, out_of_reach/],
        [{ review_min_confidence: 11 }, /review_min_confidence must be a number 0–10/],
        [{ review_min_confidence: -1 }, /review_min_confidence must be a number 0–10/],
        [{ review_min_stop_gap_r: 0.1 }, /review_min_stop_gap_r must be a number 0\.25–3/],
        [{ review_min_stop_gap_r: 3.5 }, /review_min_stop_gap_r must be a number 0\.25–3/],
        [{ review_min_confidence: 5, review_actions: ['close', 'sell'] }, /review_actions must be/],
        [{ cancel_at_window_close: ['swing'] }, /cancel_at_window_close must be a list of: scalp, intraday \(or "all", "off"\)/],
    ]) {
        assert.throws(() => o.setSettings(body), said);
        assert.equal(JSON.stringify([...o.overrides]), before, JSON.stringify(body));
    }
    // the window close: off by default, a mode or both
    o.setSettings({ cancel_at_window_close: 'intraday' });
    assert.deepEqual(o.cancelAtCloseModes(), ['intraday']);
    o.setSettings({ cancel_at_window_close: ['intraday', 'scalp'] });
    assert.deepEqual(o.cancelAtCloseModes(), ['scalp', 'intraday']);
    assert.equal(o.overrides.get('GOLD_CANCEL_AT_WINDOW_CLOSE'), 'all');
    o.setSettings({ cancel_at_window_close: 'off' });
    assert.deepEqual(o.cancelAtCloseModes(), []);
    assert.equal(o.overrides.get('GOLD_CANCEL_AT_WINDOW_CLOSE'), 'off');
    // a saved value that is blank or cannot be read is the default
    const KEYS = ['GOLD_REVIEW_POSITION_MOMENTS', 'GOLD_REVIEW_ORDER_MOMENTS', 'GOLD_REVIEW_ACTIONS', 'GOLD_REVIEW_MIN_CONFIDENCE', 'GOLD_REVIEW_MIN_STOP_GAP_R', 'GOLD_CANCEL_AT_WINDOW_CLOSE'];
    for (const v of ['', '  ', 'sometimes']) {
        o.overrides = new Map(KEYS.map((k) => [k, v]));
        assert.deepEqual(o.reviewOptions(), DEFAULTS, JSON.stringify(v));
        assert.deepEqual(o.cancelAtCloseModes(), [], JSON.stringify(v));
    }
    // these are settings of the web app: a line in the environment is not read for them
    o.overrides = new Map();
    const env = { GOLD_REVIEW_POSITION_MOMENTS: 'none', GOLD_REVIEW_ORDER_MOMENTS: 'none', GOLD_REVIEW_ACTIONS: 'close', GOLD_REVIEW_MIN_CONFIDENCE: '9', GOLD_REVIEW_MIN_STOP_GAP_R: '2', GOLD_CANCEL_AT_WINDOW_CLOSE: 'intraday' };
    o.configService = { get: (k, d) => env[k] ?? d };
    assert.deepEqual(o.reviewOptions(), DEFAULTS);
    assert.deepEqual(o.cancelAtCloseModes(), []);
    const example = require('fs').readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
    for (const k of KEYS) assert.equal(example.includes(k), false, `${k} is not an environment setting`);
});

test('outside the windows of a mode: scalp and intraday have windows, a news blackout is not the end of one', () => {
    const spec = { blackouts: [{ from: 500, to: 520, label_th: 'news' }], fridayCutoff: 600, scalpWindows: [[480, 600], [780, 900]], intradayWindow: [150, 420] };
    assert.deepEqual([...WINDOW_MODES], ['scalp', 'intraday']);
    assert.equal(outsideWindows('intraday', spec, 149), true);
    assert.equal(outsideWindows('intraday', spec, 150), false);
    assert.equal(outsideWindows('intraday', spec, 419), false);
    assert.equal(outsideWindows('intraday', spec, 420), true, 'the end of a window is outside it');
    assert.equal(outsideWindows('scalp', spec, 479), true);
    assert.equal(outsideWindows('scalp', spec, 599), false);
    assert.equal(outsideWindows('scalp', spec, 700), true, 'between two windows');
    assert.equal(outsideWindows('scalp', spec, 800), false);
    // in a blackout inside the window no new trade is opened, yet the window is open
    assert.equal(sessionBlockInfo('scalp', spec, 510, 3).kind, 'news');
    assert.equal(outsideWindows('scalp', spec, 510), false);
    // several intraday sessions selected
    const two = { ...spec, intradayWindows: [[150, 420], [540, 720]] };
    assert.equal(outsideWindows('intraday', two, 500), true);
    assert.equal(outsideWindows('intraday', two, 600), false);
    // swing and position trade in any session
    for (const mode of ['swing', 'position', '']) assert.equal(outsideWindows(mode, spec, 0), false, mode);
});

test('when a window closes: the waiting orders of a mode are cancelled once its window has closed, and only then', async (t) => {
    // EURUSD intraday trades London open, 02:30 to 07:00 New York; NOW is 07:00 on a Wednesday
    const stop = () => waiting(31, 'gold-intraday-brk', { limitPrice: undefined, stopPrice: 1.09691 });
    const others = () => [
        waiting(32, 'gold-swing-aaa'),
        waiting(33, 'manual-intraday'),
        waiting(34, ''),
        waiting(35, 'gold-scalp-x', { limitPrice: undefined, stopPrice: 1.097 }),
    ];
    const doc = { 'gold-swing-aaa': DOC };
    // the default: a window stops new orders only
    const dflt = bot(t, { waiting: [stop()], price: 1.097 });
    await dflt.run();
    assert.deepEqual(dflt.calls.cancelled, []);
    // switched on for intraday: a minute before the close nothing happens
    const b = bot(t, { waiting: [stop(), ...others()], docs: doc, price: 1.097, settings: { GOLD_CANCEL_AT_WINDOW_CLOSE: 'intraday' } });
    await b.run({ now: NOW - 60_000 });
    assert.deepEqual(b.calls.cancelled, []);
    // at the close the intraday order goes, with its reason on the record; nothing else is touched
    await b.run({ now: NOW });
    assert.deepEqual(b.calls.cancelled, [31]);
    assert.deepEqual(b.calls.status, [
        {
            uuid: 'gold-intraday-brk',
            status: 'CANCELLED',
            details: { cancelReason: 'the intraday window has closed, and an order of that window is not left to fill outside it', cancelledAt: new Date(NOW) },
        },
    ]);
    assert.ok(b.calls.said.some((x) => x.mode === 'EURUSD/intraday' && /^cancelled the waiting SELL order @ 1\.09691: the intraday window has closed/.test(x.message)));
    assert.equal(b.calls.asked.length, 0, 'no AI call');
    await b.run({ now: NOW + 60_000 });
    assert.deepEqual(b.calls.cancelled, [31], 'once');
    // an open position of that mode is left alone
    const held = bot(t, { positions: [pos()], orders: [ord()], waiting: [stop()], price: at(0.2), ai: 'false', settings: { GOLD_CANCEL_AT_WINDOW_CLOSE: 'intraday' } });
    await held.run();
    assert.deepEqual(held.calls.cancelled, [31]);
    assert.deepEqual(held.calls.closed, []);
    assert.deepEqual(held.calls.amended, []);
    // scalp named too: its window on EURUSD decides for the scalp order
    const scalpSpec = EUR.session;
    const min = 7 * 60;
    const both = bot(t, { waiting: [stop(), ...others()], docs: doc, price: 1.097, settings: { GOLD_CANCEL_AT_WINDOW_CLOSE: 'scalp,intraday' } });
    await both.run();
    assert.deepEqual(both.calls.cancelled, outsideWindows('scalp', scalpSpec, min) ? [31, 35] : [31]);
    // another selected session that is open keeps the order: New York open runs 09:00 to 12:00
    const ny = bot(t, { waiting: [stop()], price: 1.097, settings: { GOLD_CANCEL_AT_WINDOW_CLOSE: 'intraday', GOLD_INTRADAY_SESSIONS: 'london,new-york-open' } });
    await ny.run({ now: NOW + 2.5 * HOUR });
    assert.deepEqual(ny.calls.cancelled, [], '09:30 New York is inside the New York open');
    await ny.run({ now: NOW + 30 * 60_000 });
    assert.deepEqual(ny.calls.cancelled, [31], '07:30 New York is between the two');
    // a broker that cannot be read: nothing is cancelled
    const blind = bot(t, { waiting: [stop()], price: 1.097, settings: { GOLD_CANCEL_AT_WINDOW_CLOSE: 'intraday' } });
    blind.o.ctraderService.getPositions = async () => null;
    await blind.run();
    assert.deepEqual(blind.calls.cancelled, []);
});
