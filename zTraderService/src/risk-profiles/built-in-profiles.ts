/**
 * THE BUILT-IN PROFILES — the one file to edit when you change your mind.
 *
 * A profile is everything the bot needs to trade one kind of account: its limits, what it trades,
 * whether the AI checks its trades, and how its orders are handled. Applying a profile sets all of
 * it at once (and never starts the loop). Nothing here needs a setting in .env.
 *
 * To change a profile, edit its entry below and restart the service, then apply it again:
 *
 *   limits     risk_per_trade, daily_max_loss, max_open_positions (per instrument),
 *              max_open_positions_total, min_confidence (0-8), loss_cooldown_bars,
 *              scalp_max_per_day, min_balance (account floor), max_lot
 *              amounts are usd(10) or pct(1) = 1% of the balance at the moment of applying
 *   strategy   modes: scalp | intraday | swing | position      instruments: XAUUSD EURUSD GBPUSD USDJPY
 *   ai         AI_ASSIST | AI_ASSIST_STRICT | AI_OFF (below)
 *   rules      RULES_STANDARD, or a copy with one thing changed, e.g.
 *                  rules: { ...RULES_STANDARD, exit: { ...RULES_STANDARD.exit, swing: '0.75:2' } }
 *                  rules: { ...RULES_STANDARD, max_wait_min: { ...RULES_STANDARD.max_wait_min, swing: 360 } }
 *
 * What the research says about each choice (docs/strategy-research.md) is noted where the choice
 * is made. No rule has a measured edge: a profile decides how much is at stake and how the results
 * are spread, not whether the account grows.
 *
 * test/profile-bundles.test.js checks that every profile here is complete and applies.
 */
import { RULE_DEFAULTS } from '../gold/domain/rule-defaults';
import type {
    Amount,
    BuiltInProfile,
    ProfileAi,
    ProfileInstrument,
    ProfileMode,
    ProfileRules,
} from './risk-profile-values';

const pct = (value: number): Amount => ({ unit: 'pct', value });
const usd = (value: number): Amount => ({ unit: 'usd', value });

// ───────────────────────────── what a profile may trade ─────────────────────────────

/** the three FX pairs: the smallest stops in dollars at 0.01 lot */
const FX3: ProfileInstrument[] = ['EURUSD', 'GBPUSD', 'USDJPY'];
const ALL4: ProfileInstrument[] = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'];

// Scalp is in no profile: it is the one setup measured as losing, and its costs are the highest
// (0.05R a trade). Position trades are rare (no fills in the nine-year replay) and cost the least.
// Gold trades intraday only whatever a profile says: its swing and position stops are too wide for
// the smallest lot (tradableModes in domain/instruments.ts, GOLD_MODES_XAUUSD to change it).
const INTRADAY: ProfileMode[] = ['intraday'];
const INTRADAY_SWING: ProfileMode[] = ['intraday', 'swing'];
const SWING_POSITION: ProfileMode[] = ['swing', 'position'];
const ALL_BUT_SCALP: ProfileMode[] = ['intraday', 'swing', 'position'];

// ───────────────────────────── the AI ─────────────────────────────

// Every profile carries the AI check ("TA → AI confirm" on the Bot page, mode assist): the owner's
// choice of 2 Dec 2026. The AI never adds a trade: it checks each trade the rules propose and may
// confirm it, tighten its levels or veto it. Its effect on the result has never been measured (the
// replay has no AI in it), and every check is a paid API call. On a service without the Gemini key
// a profile applies with the AI off and says so. The lead and AI-only modes are not offered here;
// they are switched on by hand on the Bot page.

/** the rules alone — what the replay measured; no API cost. Not used by a built-in at present */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- kept as the one-word way to switch a profile's AI off
const AI_OFF: ProfileAi = { mode: 'off' };
/** the AI checks every proposed trade; it vetoes on its own judgement only */
const AI_ASSIST: ProfileAi = { mode: 'assist', strictness: 'normal' };
/** as AI_ASSIST, and a trade the AI rates below 6/10 is dropped: fewer trades */
const AI_ASSIST_STRICT: ProfileAi = { mode: 'assist', strictness: 'strict' };

// ───────────────────────────── how orders are handled ─────────────────────────────

/**
 * The rule's own stop and target in every mode, and every protective rule on at its researched
 * value. These are the exits the replay behind the Port profiles ran.
 */
const RULES_STANDARD: ProfileRules = {
    exit: { ...RULE_DEFAULTS.exit },
    max_wait_min: { ...RULE_DEFAULTS.max_wait_min },
    swap_max_cost_r: RULE_DEFAULTS.swap_max_cost_r,
    scalp_flat_et: RULE_DEFAULTS.scalp_flat_et,
    cancel_stale: [...RULE_DEFAULTS.cancel_stale],
    cancel_on_stop: RULE_DEFAULTS.cancel_on_stop,
};

/**
 * As RULES_STANDARD, with the swing target at half the rule's stop distance and the stop at twice
 * that distance. Most swing trades then close in profit (81% in the full replay instead of 51%)
 * and a losing one costs four times what a winning one makes; the mean result cannot be told from
 * the standard exit (+0.005R against +0.019R a trade, addendum G). The lot follows the wider stop,
 * so the money at risk per trade does not change — which is why this is not for an account that
 * already trades the smallest lot: there a stop twice as wide costs twice as much (a median $16
 * to $22 on the FX pairs), and the budget then skips most swing trades.
 */
const RULES_NEAR_SWING_TARGET: ProfileRules = {
    ...RULES_STANDARD,
    exit: { ...RULE_DEFAULTS.exit, swing: '0.5:2' },
};

// ───────────────────────────── the profiles ─────────────────────────────

export const BUILT_IN_PROFILES: readonly BuiltInProfile[] = [
    // Accounts large enough for the lot to follow the risk (amounts in % of the balance).
    {
        id: 'builtin:conservative',
        name: 'Conservative',
        description:
            '0.5% risk per trade, 2% daily stop, few open trades and a high confidence bar. Swing and position ' +
            'on the three FX pairs only (the cheapest trades), AI check on strict.',
        values: {
            risk_per_trade: pct(0.5),
            daily_max_loss: pct(2),
            max_open_positions: 2,
            max_open_positions_total: 3,
            min_confidence: 8,
            loss_cooldown_bars: 6,
            scalp_max_per_day: 4,
            // swing costs 0.011R a trade, intraday 0.04R: the conservative profile leaves intraday out,
            // and with it gold, which trades intraday only (domain/instruments.ts)
            strategy: { modes: SWING_POSITION, instruments: FX3 },
            ai: AI_ASSIST_STRICT,
            rules: RULES_NEAR_SWING_TARGET,
        },
    },
    {
        id: 'builtin:balanced',
        name: 'Balanced',
        description:
            '1% risk per trade, 4% daily stop, up to 4 open trades per instrument. Intraday, swing and position ' +
            'on all four instruments, AI check on.',
        values: {
            risk_per_trade: pct(1),
            daily_max_loss: pct(4),
            max_open_positions: 4,
            max_open_positions_total: 6,
            min_confidence: 7,
            loss_cooldown_bars: 3,
            scalp_max_per_day: 8,
            strategy: { modes: ALL_BUT_SCALP, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_NEAR_SWING_TARGET,
        },
    },
    {
        id: 'builtin:aggressive',
        name: 'Aggressive',
        description:
            '2% risk per trade, 6% daily stop, more open trades and a lower confidence bar. Intraday, swing and ' +
            'position on all four instruments, AI check on.',
        values: {
            risk_per_trade: pct(2),
            daily_max_loss: pct(6),
            max_open_positions: 6,
            max_open_positions_total: 10,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 16,
            strategy: { modes: ALL_BUT_SCALP, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_NEAR_SWING_TARGET,
        },
    },

    // Small accounts (docs/strategy-research.md, addendum I). At 0.01 lot the risk budget does not set
    // the size of a trade, it decides which trades are taken: one whose stop costs more than 1.2 x the
    // budget is skipped. The figures in the descriptions are 94 one-year runs of the replay 2018-2026,
    // made with the rules alone and their own exits, and with the bot's own slot rule: a waiting order
    // holds a slot as an open trade does (addendum L, tools/replay/slot_rule.py). How often a profile
    // trades is in its description, because a day without a trade is the usual day for all four and
    // was read as a fault on 7 Dec 2026. The exits here are those (RULES_STANDARD). The AI
    // check is on at the owner's request: it can only drop or tighten a trade the rules propose, so the
    // bot takes at most the trades behind those figures, and how the figures move with it is not known.
    // For exactly what was measured, write ai: AI_OFF.
    {
        id: 'builtin:port50',
        name: 'Port $50',
        description:
            'About $50, meant to last: 0.01 lot, intraday on the three FX pairs, only trades whose stop costs up to $1.80, ' +
            'one at a time, nothing new below $10. About one trade a week: four weekdays in five bring none. Replay ' +
            '2018-2026, 94 one-year runs: none doubled, none fell below $10, half ended below the start (-35% to +28% ' +
            'for the middle 80%).',
        values: {
            risk_per_trade: usd(1.5),
            daily_max_loss: usd(4.5),
            max_open_positions: 1,
            max_open_positions_total: 1,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 1,
            min_balance: usd(10),
            strategy: { modes: INTRADAY, instruments: FX3 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },
    {
        id: 'builtin:port50-high',
        name: 'Port $50 · high risk',
        description:
            'About $50, taking risk on purpose: about $5 (10%) a trade, intraday and swing, one at a time, nothing new ' +
            'below $10. About three trades a week: one weekday in three brings none. Nearly all of them are intraday on ' +
            'the FX pairs; two gold trades in three and five swing trades in six are skipped, because their stop costs ' +
            'more than $6 at 0.01 lot. Replay 2018-2026, 94 one-year runs: 26% doubled, 54% fell below $10, median -80%. ' +
            'The rules have no measured edge: more risk widens the outcomes, it does not raise the average.',
        values: {
            risk_per_trade: usd(5),
            daily_max_loss: usd(15),
            max_open_positions: 1,
            max_open_positions_total: 1,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 1,
            min_balance: usd(10),
            strategy: { modes: INTRADAY_SWING, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },
    // Two at a time: for the owner who wants more fills (8 Dec 2026). The same budget and floor as the
    // high-risk profile, two slots instead of one, intraday only: a waiting swing order would hold a
    // slot and the profile would fill less often, not more (addendum L). More trades, not better
    // trades: fewer of the 94 windows doubled and more ended at the floor than one at a time.
    {
        id: 'builtin:port50-high2',
        name: 'Port $50 · high risk · 2 at a time',
        description:
            'About $50, as "high risk" with two trades at once instead of one: about $5 (10%) a trade, intraday, ' +
            'nothing new below $10. About six trades a week: one weekday in four brings none. More trades, worse ' +
            'odds than one at a time. Replay 2018-2026, 94 one-year runs: 19% doubled, 69% fell below $10, median -81%.',
        values: {
            risk_per_trade: usd(5),
            daily_max_loss: usd(15),
            max_open_positions: 1,
            max_open_positions_total: 2,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 1,
            min_balance: usd(10),
            strategy: { modes: INTRADAY, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },
    {
        id: 'builtin:port100',
        name: 'Port $100',
        description:
            'About $100, meant to last: 0.01 lot, intraday on the three FX pairs, only trades whose stop costs up to $2.40, ' +
            'two at a time, nothing new below $20. About three trades a week: every second weekday brings none. Replay ' +
            '2018-2026, 94 one-year runs: none doubled, none fell below $20, 29% ended below the start (-42% to +54% ' +
            'for the middle 80%).',
        values: {
            risk_per_trade: usd(2),
            daily_max_loss: usd(6),
            max_open_positions: 1,
            max_open_positions_total: 2,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 1,
            min_balance: usd(20),
            strategy: { modes: INTRADAY, instruments: FX3 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },
    {
        id: 'builtin:port100-high',
        name: 'Port $100 · high risk',
        description:
            'About $100, taking risk on purpose: about $10 (10%) a trade, intraday, one at a time, nothing new below ' +
            '$20. About four trades a week: one weekday in four brings none. Replay 2018-2026, 94 one-year runs: 29% ' +
            'doubled, 55% fell below $20, median -81%. The rules have no measured edge: more risk widens the outcomes, ' +
            'it does not raise the average.',
        values: {
            risk_per_trade: usd(10),
            daily_max_loss: usd(30),
            max_open_positions: 1,
            max_open_positions_total: 1,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 1,
            min_balance: usd(20),
            strategy: { modes: INTRADAY, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },

    {
        id: 'builtin:port100-high2',
        name: 'Port $100 · high risk · 2 at a time',
        description:
            'About $100, as "high risk" with two trades at once instead of one: about $10 (10%) a trade, intraday, ' +
            'nothing new below $20. About seven trades a week: one weekday in five brings none. More trades, worse ' +
            'odds than one at a time. Replay 2018-2026, 94 one-year runs: 24% doubled, 68% fell below $20, median -81%.',
        values: {
            risk_per_trade: usd(10),
            daily_max_loss: usd(30),
            max_open_positions: 1,
            max_open_positions_total: 2,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 1,
            min_balance: usd(20),
            strategy: { modes: INTRADAY, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },

    // The preset from before the small-account research: gold only, at the smallest lot. Kept for
    // those who use it; the Port profiles above are the ones with a replay behind them.
    {
        id: 'builtin:micro',
        name: 'Micro account',
        description:
            'Gold only on a small account: $10 risk (0.01 lot of gold), one open trade, $30 daily stop, intraday. ' +
            'Older than the Port profiles, and without a replay of its own.',
        values: {
            risk_per_trade: usd(10),
            daily_max_loss: usd(30),
            max_open_positions: 1,
            max_open_positions_total: 1,
            min_confidence: 7,
            loss_cooldown_bars: 3,
            scalp_max_per_day: 5,
            max_lot: { XAUUSD: 0.01 },
            strategy: { modes: INTRADAY, instruments: ['XAUUSD'] },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },
];
