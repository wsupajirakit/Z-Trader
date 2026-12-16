/**
 * Trade review: the moments at which an open position or a waiting order is looked at again, and
 * what the reviewer may do about it.
 *
 * Why moments and not a clock. A review costs an AI call. Between two minutes in which nothing
 * about a trade changed there is nothing new to ask, so a trade is reviewed when one of a short
 * list of things happens to it (a trigger), once per trigger, with a cap per trade.
 *
 * Why an AI and not a rule. Each of these moments was first tried as a fixed rule on the bars of
 * 2018-2024 (docs/strategy-research.md, addendum R): a stop that follows half of the best open
 * profit, a tight trail near the target, closing a trade that has not moved in six hours, closing
 * intraday trades before the New York close, cancelling a waiting order once the market has been
 * to its target. None beat the management the bot already has, and three of them cost 25 to 37R
 * over the training years: a rule that always acts at such a moment takes more from the trades
 * that go on than it saves on the ones that turn. Yet the open profit that is lost is real: half of
 * the fills show +1R, a third of those close at the lock, and every trade whose best was +0.6R to
 * +1R ended at its first stop. What is left is the case by case question, "does what the market
 * shows now still support this trade, or is this the moment to keep what it has made?", and that
 * is what is asked.
 *
 * One moment comes with a record of its own: a waiting order the price has left behind ("out of
 * reach"). Of 560 swing limit setups of 2018-2024 that were a full stop distance or more from
 * their entry an hour or more after they were found, 4 filled later, and those four lost 2.97R
 * together (docs/strategy-research.md, addendum T). A rule that always cancels them changes no
 * total.
 *
 * With or without the AI (trade_review_ai, off by default). Without it the review costs no AI
 * call: the out-of-reach moment is answered by its record (CANCEL, with the figures as the
 * reason) and the moments only an AI can answer are not reviewed at all. With it every moment is
 * put to the AI with the bars, the out-of-reach one together with its record: the figures say how
 * rarely such an order fills, the chart says whether this one is the exception (the price
 * turning back towards the entry).
 *
 * What a reviewer may do: take risk off, never add it. A position may be left alone, have its stop
 * moved closer to the price, or be closed. A waiting order may be kept or cancelled. No stop is
 * widened, no target moved, nothing opened.
 *
 * Unmeasured. The answers of a language model cannot be replayed on past years (it has read them),
 * so nothing here is known to raise the result. Every review is stored on the order with the
 * levels the trade had, so the untouched path can be computed from the bars afterwards and the
 * difference measured on the live record.
 */
import { etParts } from './market-hours';

/** off = no review; advise = the answer is recorded and reported, nothing is changed; act = it is applied */
export const REVIEW_MODES = ['off', 'advise', 'act'] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];

export function parseReviewMode(text: string | null | undefined): ReviewMode | null {
    const v = String(text ?? '')
        .trim()
        .toLowerCase();
    return (REVIEW_MODES as readonly string[]).includes(v) ? (v as ReviewMode) : null;
}

const HOUR = 3_600_000;
const DAY = 86_400_000;

export const REVIEW_LIMITS = {
    /** open result at which a position still on its first stop is looked at: 0.3R before that stop */
    nearStopR: -0.7,
    /** share of the way to the target after which a position is looked at */
    nearTargetShare: 0.8,
    /** the open result at which the lock goes in (+1R): the first look at what else is worth keeping */
    profitR: 1,
    /**
     * A position that showed this much and has given back `gaveBackShare` of it is looked at, once
     * per whole R of its best result. From +0.6R, below the lock: in the replay every trade whose
     * best was +0.6R to +1R ended at its first stop (12% of the fills, -1.04R each).
     */
    gaveBackFromR: 0.6,
    gaveBackShare: 0.5,
    /** time after the fill at which a position still on its first stop is looked at, per mode */
    stalledMs: { intraday: 6 * HOUR, swing: 72 * HOUR } as Readonly<Record<string, number>>,
    /** New York minute of the day-end look at an intraday position: 25 minutes before the rollover hour */
    dayEndEt: 16 * 60 + 30,
    /** New York minute on a Friday of the look before the weekend */
    weekendEt: 16 * 60,
    /** the FX week ends at 16:55 New York; nothing is asked from then on */
    closeEt: 16 * 60 + 55,
    /** a waiting limit order is looked at when the price is within this share of its stop distance from the entry */
    aboutToFillShare: 0.25,
    /** ... and only when its setup is at least this old: a fresh order was looked at when it was sent */
    aboutToFillMinAgeMs: HOUR,
    /**
     * A waiting limit order is out of reach when the price is this many of its stop distances from
     * the entry, per mode. Swing only: no other mode was measured (addendum T).
     */
    outOfReach: { swing: 1 } as Readonly<Record<string, number>>,
    /** ... from this long after the setup was found: the record starts at the first whole hour */
    outOfReachMinAgeMs: HOUR,
    /** the record behind it, as it is put to the AI: setups that far away, and how many filled later */
    outOfReachRecord: { setups: 560, filledLater: 4, sumR: -2.97, years: '2018-2024' },
    /** a tightened stop must stay at least this far (in R) from the price, or it is a close in disguise */
    minStopGapR: 0.25,
    /** reviews one trade may have */
    maxPerTrade: 5,
} as const;

export const POSITION_TRIGGERS = [
    'near_stop',
    'weekend',
    'day_end',
    'near_target',
    'gave_back',
    'profit_1r',
    'stalled',
    'opposite_signal',
] as const;
export const ORDER_TRIGGERS = ['target_first', 'out_of_reach', 'about_to_fill', 'session_change'] as const;
export type ReviewTrigger = (typeof POSITION_TRIGGERS)[number] | (typeof ORDER_TRIGGERS)[number];

/** a trigger that fired: `key` is what is remembered so that it is not asked twice */
export interface Fired {
    trigger: ReviewTrigger;
    key: string;
    why: string;
    /**
     * The answer of the measured record, for a moment that has one: used when the review runs
     * without the AI (trade_review_ai off). With the AI, the AI answers.
     */
    record?: { action: OrderAction; reason: string };
}

export interface PositionView {
    /** mode of the order that opened it, lower case: scalp | intraday | swing | position */
    mode: string;
    dir: 1 | -1;
    entry: number;
    /** the stop the order went out with: R is measured on it */
    firstStop: number;
    /** the stop held now */
    stop: number;
    target: number | null;
    openedAt: number;
    price: number;
    /** the best open result seen so far, in R */
    bestR: number;
}

export interface OrderView {
    mode: string;
    dir: 1 | -1;
    kind: 'LIMIT' | 'STOP';
    entry: number;
    stop: number | null;
    target: number | null;
    /** when this setup was first sent (the loop sends a waiting order again every round) */
    since: number;
    price: number;
}

const r2 = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`;

/** open result of a position in R of its first stop; null when the levels make no sense */
export function openR(v: Pick<PositionView, 'dir' | 'entry' | 'firstStop' | 'price'>): number | null {
    const risk = v.dir * (v.entry - v.firstStop);
    return risk > 0 ? (v.dir * (v.price - v.entry)) / risk : null;
}

/**
 * The trigger of an open position that fires now and has not been asked yet, or null. One at a
 * time, the most urgent first; another one that also holds is found at the next look.
 */
export function positionTrigger(v: PositionView, now: number, done: ReadonlySet<string>): Fired | null {
    const r = openR(v);
    if (r == null) return null;
    const risk = v.dir * (v.entry - v.firstStop);
    const locked = v.dir * (v.stop - v.entry) > 0;
    const et = etParts(new Date(now));
    const day = Math.floor(now / DAY);
    const L = REVIEW_LIMITS;
    const out: Fired[] = [];

    if (!locked && r <= L.nearStopR) {
        out.push({
            trigger: 'near_stop',
            key: 'near_stop',
            why: `the open result is ${r2(r)}, ${(r + 1).toFixed(2)}R from the first stop, which has not been moved`,
        });
    }
    if (et.dow === 5 && et.min >= L.weekendEt && et.min < L.closeEt) {
        out.push({
            trigger: 'weekend',
            key: `weekend:${day}`,
            why: `it is Friday ${hhmm(et.min)} New York: the market closes at 16:55 and reopens on Sunday, a gap can pass the stop (open result ${r2(r)})`,
        });
    }
    if (v.mode === 'intraday' && et.dow >= 1 && et.dow <= 4 && et.min >= L.dayEndEt && et.min < L.closeEt) {
        out.push({
            trigger: 'day_end',
            key: `day_end:${day}`,
            why: `it is ${hhmm(et.min)} New York and this intraday trade is still open: the rollover hour (16:55-18:05, spreads of several pips) and the night are ahead (open result ${r2(r)}, stop ${r2((v.dir * (v.stop - v.entry)) / risk)})`,
        });
    }
    if (v.target != null && v.dir * (v.target - v.entry) > 0) {
        const share = (v.dir * (v.price - v.entry)) / (v.dir * (v.target - v.entry));
        if (share >= L.nearTargetShare) {
            out.push({
                trigger: 'near_target',
                key: 'near_target',
                why: `the price has covered ${Math.round(share * 100)}% of the way to the target (open result ${r2(r)})`,
            });
        }
    }
    if (v.bestR >= L.gaveBackFromR && r <= L.gaveBackShare * v.bestR) {
        out.push({
            trigger: 'gave_back',
            key: `gave_back:${Math.floor(v.bestR)}`,
            why: `the trade showed ${r2(v.bestR)} and is back at ${r2(r)}: half of its best open profit is gone (stop ${r2((v.dir * (v.stop - v.entry)) / risk)})`,
        });
    }
    if (r >= L.profitR) {
        out.push({
            trigger: 'profit_1r',
            key: 'profit_1r',
            why: `the trade shows ${r2(r)} for the first time; the stop now locks ${r2((v.dir * (v.stop - v.entry)) / risk)}`,
        });
    }
    const stall = L.stalledMs[v.mode];
    if (stall && !locked && now - v.openedAt >= stall) {
        out.push({
            trigger: 'stalled',
            key: 'stalled',
            why: `${Math.round((now - v.openedAt) / HOUR)} hours after the fill the trade has not shown +1R (open result ${r2(r)}, best ${r2(v.bestR)})`,
        });
    }
    return out.find((f) => !done.has(f.key)) ?? null;
}

/** the part of the day a moment falls in, by the New York clock, with the day it belongs to */
export function sessionBlock(ms: number): { name: 'Asia' | 'London' | 'New York'; id: string } {
    const et = etParts(new Date(ms));
    const d = new Date(ms);
    const utcMin = d.getUTCHours() * 60 + d.getUTCMinutes();
    let offset = (((et.min - utcMin) % 1440) + 1440) % 1440;
    if (offset > 720) offset -= 1440;
    const nyDay = Math.floor((ms + offset * 60_000) / DAY);
    const name = et.min >= 150 && et.min < 480 ? 'London' : et.min >= 480 && et.min < 1020 ? 'New York' : 'Asia';
    // the Asia block starts at 17:00 and runs into the next New York day
    return { name, id: `${name}:${name === 'Asia' && et.min >= 1020 ? nyDay + 1 : nyDay}` };
}

/**
 * The trigger of a waiting entry order that fires now and has not been asked yet, or null.
 * `withAi` false = the review runs without the AI: only a moment its own record can answer counts.
 */
export function orderTrigger(v: OrderView, now: number, done: ReadonlySet<string>, withAi = true): Fired | null {
    if (v.kind !== 'LIMIT') return null; // a stop order enters with the move and lives two hours
    const L = REVIEW_LIMITS;
    const out: Fired[] = [];
    if (v.target != null && v.dir * (v.target - v.entry) > 0 && v.dir * (v.price - v.target) >= 0) {
        out.push({
            trigger: 'target_first',
            key: 'target_first',
            why: 'the market has reached the target of this order without filling it: the move it was meant to catch has been made',
        });
    }
    const stopDist = v.stop != null ? Math.abs(v.entry - v.stop) : 0;
    const hours = Math.round((now - v.since) / HOUR);
    const reach = L.outOfReach[v.mode];
    // how far the price is from the entry on the side a limit order waits on, in stop distances
    const away = stopDist > 0 ? (v.dir * (v.price - v.entry)) / stopDist : 0;
    // with the AI it is not asked once the target-first question has been: that was this order,
    // further away still
    if (reach && now - v.since >= L.outOfReachMinAgeMs && away >= reach && !(withAi && done.has('target_first'))) {
        const rec = L.outOfReachRecord;
        out.push({
            trigger: 'out_of_reach',
            key: 'out_of_reach',
            why:
                `the price is ${away.toFixed(2)} times the stop distance from the entry, ${hours} hours after the setup was found. ` +
                `On the bars of ${rec.years}, of ${rec.setups} ${v.mode} limit setups that far from their entry ` +
                `${rec.filledLater} filled later, and those lost ${Math.abs(rec.sumR).toFixed(2)}R together`,
            record: {
                action: 'CANCEL',
                reason:
                    `out of reach: the price is ${away.toFixed(2)} times the stop distance from the entry (limit ${reach}). ` +
                    `On the bars of ${rec.years}, of ${rec.setups} ${v.mode} limit setups that far from their entry ` +
                    `${rec.filledLater} filled later, and those lost ${Math.abs(rec.sumR).toFixed(2)}R together`,
            },
        });
    }
    if (
        stopDist > 0 &&
        now - v.since >= L.aboutToFillMinAgeMs &&
        Math.abs(v.price - v.entry) <= L.aboutToFillShare * stopDist
    ) {
        out.push({
            trigger: 'about_to_fill',
            key: 'about_to_fill',
            why: `the price is within a quarter of the stop distance of the entry, ${hours} hours after the setup was found`,
        });
    }
    const from = sessionBlock(v.since);
    const to = sessionBlock(now);
    if (from.id !== to.id) {
        out.push({
            trigger: 'session_change',
            key: 'session_change',
            why: `the order was set in the ${from.name} session and it is now the ${to.name} session`,
        });
    }
    return out.find((f) => !done.has(f.key) && (withAi || f.record)) ?? null;
}

export type PositionAction = 'HOLD' | 'TIGHTEN' | 'CLOSE';
export type OrderAction = 'KEEP' | 'CANCEL';

/** what the reviewer answered, as read from its JSON */
export interface ReviewAnswer {
    action: string;
    /** the new stop, for TIGHTEN */
    stop: number | null;
    /** 0-10 */
    confidence: number;
    reason: string;
}

/**
 * What may be done to a position on that answer. A stop is accepted only when it protects more
 * than the one held now and still leaves room to the price; anything else is HOLD, with the reason
 * in `refused`.
 */
export function checkPositionAnswer(
    v: PositionView,
    a: ReviewAnswer,
): { action: PositionAction; stop: number | null; refused: string | null } {
    const action = String(a.action ?? '').toUpperCase();
    if (action === 'CLOSE') return { action: 'CLOSE', stop: null, refused: null };
    if (action !== 'TIGHTEN') {
        return { action: 'HOLD', stop: null, refused: action === 'HOLD' ? null : `unknown action "${a.action}"` };
    }
    const hold = (refused: string) => ({ action: 'HOLD' as const, stop: null, refused });
    const risk = v.dir * (v.entry - v.firstStop);
    if (typeof a.stop !== 'number' || !Number.isFinite(a.stop) || a.stop <= 0)
        return hold('TIGHTEN without a stop price');
    if (!(risk > 0)) return hold('the position has no first stop to measure against');
    if (v.dir * (a.stop - v.stop) <= 0) return hold('the proposed stop does not protect more than the stop held now');
    const gap = (v.dir * (v.price - a.stop)) / risk;
    if (gap < REVIEW_LIMITS.minStopGapR) {
        return hold(
            `the proposed stop is ${gap.toFixed(2)}R from the price (minimum ${REVIEW_LIMITS.minStopGapR}R): that is a close, not a stop`,
        );
    }
    return { action: 'TIGHTEN', stop: a.stop, refused: null };
}

/** What may be done to a waiting order on that answer: anything that is not CANCEL keeps it. */
export function checkOrderAnswer(a: ReviewAnswer): { action: OrderAction; refused: string | null } {
    const action = String(a.action ?? '').toUpperCase();
    if (action === 'CANCEL') return { action: 'CANCEL', refused: null };
    return { action: 'KEEP', refused: action === 'KEEP' ? null : `unknown action "${a.action}"` };
}

/** one review as it is stored on the order record */
export interface TradeReview {
    at: string;
    kind: 'position' | 'order';
    trigger: ReviewTrigger;
    key: string;
    why: string;
    /** the setting the review ran under: advise = nothing was changed */
    mode: ReviewMode;
    price: number;
    open_r: number | null;
    best_r: number | null;
    /** the stop and target the trade had when it was asked: the untouched path starts from these */
    stop: number | null;
    target: number | null;
    /** the action after the checks (HOLD / TIGHTEN / CLOSE, KEEP / CANCEL) */
    action: string;
    new_stop: number | null;
    confidence: number | null;
    reason: string;
    /** set when the measured record answered and the AI was not asked; without it the AI answered */
    by?: 'record';
    /** true when the broker was told to do it and did */
    applied: boolean;
    /** why an answer was not followed, or what went wrong */
    note: string | null;
}

function hhmm(min: number): string {
    return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}
