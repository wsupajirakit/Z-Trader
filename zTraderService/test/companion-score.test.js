/**
 * The companion score must treat a buy and a sell alike.
 *
 * `Math.round(score * 2) / 2` rounds halves upward: +0.75 became +1 and -0.75 became -0.5. With the
 * EURUSD / GBPUSD weights (1, 0.5, 0.75) every score of three companions is such a half, so a buy got
 * "companions agree" (+1 confidence) at 0.75 while a sell needed 1.25, and a sell was cancelled at
 * 1.75 against it while a buy needed 2.25. With minimum confidence 7 that decided which scalps trade.
 *
 * Uses dist/: npm run build:api && node --test test/companion-score.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const { roundCompanionScore } = require(path.join(DIST, 'gold/analysis/gold-ta.service'));
const { INSTRUMENTS } = require(path.join(DIST, 'gold/domain/instruments'));

test('halves round away from zero on both sides', () => {
    assert.equal(roundCompanionScore(0.75), 1);
    assert.equal(roundCompanionScore(-0.75), -1);
    assert.equal(roundCompanionScore(1.25), 1.5);
    assert.equal(roundCompanionScore(-1.25), -1.5);
    assert.equal(roundCompanionScore(1.75), 2);
    assert.equal(roundCompanionScore(-1.75), -2);
    assert.equal(roundCompanionScore(0.25), 0.5);
    assert.equal(roundCompanionScore(-0.25), -0.5);
    assert.equal(roundCompanionScore(1), 1);
    assert.equal(roundCompanionScore(-1.5), -1.5);
});

test('zero stays zero and the score stays inside -3..3', () => {
    assert.ok(Object.is(roundCompanionScore(0), 0));
    assert.ok(Object.is(roundCompanionScore(-0.1), 0), 'never -0');
    assert.equal(roundCompanionScore(0.2), 0);
    assert.equal(roundCompanionScore(9), 3);
    assert.equal(roundCompanionScore(-9), -3);
});

test('every score the live weights can produce is the mirror image of its opposite', () => {
    for (const p of Object.values(INSTRUMENTS)) {
        for (const pick of ['wFast', 'wSlow']) {
            const w = p.companions.map((c) => c[pick]);
            // every combination of companions leaning up, down or sideways
            const walk = (i, sum) => {
                if (i === w.length) {
                    assert.equal(roundCompanionScore(-sum), -roundCompanionScore(sum) + 0, `${p.key} ${pick} ${sum}`);
                    return;
                }
                for (const sign of [-1, 0, 1]) walk(i + 1, sum + sign * w[i]);
            };
            walk(0, 0);
        }
    }
});
