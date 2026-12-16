/**
 * The built-in value of every trade-handling rule: what applies when neither a setting (GOLD_*)
 * nor a risk profile says otherwise. One place, read by the loop as the fallback of each setting
 * and by the risk profiles: a profile that leaves a rule out gets the value written here.
 *
 * The research behind each value is in docs/strategy-research.md (the addendum named beside it).
 */
export const RULE_MODES = ['scalp', 'intraday', 'swing', 'position'] as const;
export type RuleMode = (typeof RULE_MODES)[number];

/** written where an exit shape is expected, it means: the rule's own stop and target */
export const EXIT_RULE = 'rule';

export const RULE_DEFAULTS: {
    readonly scalp_flat_et: string;
    readonly swap_max_cost_r: number;
    readonly cancel_stale: readonly RuleMode[];
    readonly cancel_on_stop: boolean;
    readonly max_wait_min: Readonly<Record<RuleMode, number>>;
    readonly exit: Readonly<Record<RuleMode, string>>;
    readonly trade_review: 'off' | 'advise' | 'act';
    readonly trade_review_max_per_day: number;
    readonly trade_review_ai: boolean;
    readonly review_position_moments: string;
    readonly review_order_moments: string;
    readonly review_actions: string;
    readonly review_min_confidence: number;
    readonly review_min_stop_gap_r: number;
    readonly cancel_at_window_close: string;
    readonly day_trend: string;
} = {
    /** New York time at which a scalp position goes flat; "off" = no time exit (addendum E) */
    scalp_flat_et: '16:50',
    /** share of the stop distance the swap of a swing or position trade may cost; 0 = no check (addendum F) */
    swap_max_cost_r: 0.1,
    /** modes whose waiting order is cancelled once the rule stops proposing it (addendum H) */
    cancel_stale: ['swing', 'position'],
    /** waiting entry orders are cancelled once the loop has been off for five minutes (addendum H) */
    cancel_on_stop: true,
    /**
     * Minutes a setup may wait for its fill; 0 = no cap. Swing: the time by which nine in ten of
     * the replayed swing fills had happened (addendum J). Scalp and intraday orders live two hours
     * by the rule already; position has no replayed fills.
     */
    max_wait_min: { scalp: 0, intraday: 0, swing: 720, position: 0 },
    /** exit shape per mode: "<target>:<stop>" in multiples of the rule's stop distance, or the rule's own levels (addenda F and G) */
    exit: { scalp: EXIT_RULE, intraday: EXIT_RULE, swing: EXIT_RULE, position: EXIT_RULE },
    /**
     * Trade review (domain/trade-review.ts): an open position or a waiting order is put to the AI
     * when a trigger fires, and the answer may only take risk off. off = never; advise = the answer
     * is recorded and reported and nothing is changed; act = it is applied. On because the owner
     * asked for it (15 Dec 2026); what it does to the result is unmeasured (addendum R).
     */
    trade_review: 'act',
    /**
     * Reviews a UTC day may spend. Each one is an AI call. It counts against the month's AI call cap
     * and not against the day's, which stays with the entry checks. 0 = no cap a day.
     */
    trade_review_max_per_day: 8,
    /**
     * Whether the review uses the AI. Off by default (the owner's choice of 16 Dec 2026); the review
     * itself stays on (trade_review above) and costs no AI call then:
     *  - false: only a moment with a measured record of its own is reviewed, and that record
     *    answers it (a waiting order out of reach is cancelled, addendum T). The moments that only
     *    an AI can answer (a position near its stop or target, open profit given back, a session
     *    change ...) are not reviewed: no fixed rule for them beat the bot's own management
     *    (addendum R), so without the AI there is nothing to answer them with.
     *  - true: every moment is put to the AI with the bars, the out-of-reach one with its record
     *    (which answers it when the AI cannot be asked or gives nothing usable).
     */
    trade_review_ai: false,
    /**
     * The owner's switches on the review (17 Dec 2026), each by itself, set in the web app and
     * nowhere else (no line of .env reads them). The defaults are what the review did before they
     * existed; none of them was measured (addendum U measured fixed answers at four moments: none
     * passed, none was harmful).
     *  - the moments of an open position and of a waiting order that are reviewed: all of them
     *  - what a review may do to a position: tighten its stop, close it
     *  - the AI's confidence (0-10) from which its answer is applied; below it the answer is only
     *    recorded. 0 = any confidence
     *  - how far a stop moved by a review must stay from the price, in R. 0.25 is the least the
     *    review ever accepts; a larger value keeps a tightened stop out of the noise
     */
    review_position_moments: 'all',
    review_order_moments: 'all',
    review_actions: 'tighten,close',
    review_min_confidence: 0,
    review_min_stop_gap_r: 0.25,
    /**
     * Modes whose waiting orders are cancelled once the mode's window has closed (scalp, intraday:
     * the modes that have one). "off": a window stops new orders only, and a waiting order lives
     * until its expiry at the broker (two hours for a stop order). Not measured: the replay lets a
     * waiting order live the same way. Set in the web app only, like the review's switches.
     */
    cancel_at_window_close: 'off',
    /**
     * The side of the daily trend (domain/day-trend.ts): "off", or instruments with a lookback in
     * days ("XAUUSD=60") whose intraday breaks are then traded on that side only. On for gold
     * because the owner asked for it (15 Dec 2026), against the registered verdict: on gold it beat
     * the rule in training and validation and made 3.3R less on 2025-2026, the last condition set
     * for it (addendum S). 60 days: the lookback fixed before the runs and the highest of the six
     * in training (+70.9R), still higher in validation (+18.4R); 90 and 120 days sum to the same
     * within a few R. The pairs are left out: together they were not lower, but USDJPY was (-14.4R
     * in validation). Not part of a risk profile. Must be a value parseDayTrend reads.
     */
    day_trend: 'XAUUSD=60',
};
