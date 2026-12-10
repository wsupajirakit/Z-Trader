/**
 * THE BUILT-IN PROFILES — the one file to edit when you change your mind.
 *
 * A profile is everything the bot needs to trade one kind of account: its limits, what it trades,
 * whether the AI checks its trades, and how its orders are handled. Applying a profile sets all of
 * it at once (and never starts the loop). Nothing here needs a setting in .env.
 *
 * To change a profile, edit its entry below and restart the service, then apply it again:
 *
 *   limits     risk_per_trade, daily_max_loss (0 = off), max_open_positions (per instrument, 0 = no cap),
 *              max_open_positions_total (0 = no cap), min_confidence (0-8), loss_cooldown_bars,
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
    // made with the rules alone and their own exits, the profile's instruments replayed together under
    // its own limits as the loop applies them: a waiting order holds a slot as an open trade does, the
    // slots are counted before the rule runs, the budget and the lot after it (addendum N,
    // tools/replay/ta_replay.js --accounts tools/replay/accounts/addendum-n.json). How often a profile
    // trades is in its description, because a day without a trade is the usual day for the one-at-a-time
    // ones and was read as a fault on 7 Dec 2026. The $50 budgets were raised on 8 Dec 2026 at the
    // owner's request, each to what a rule fixed before its replay allowed (addendum O): $1.5 to $2 is
    // the largest budget that fell below the floor in at most 10% of the windows ($2.5: 45%); $5 to $6
    // is the last budget before that share steps up ($8: 73%) with no more windows doubling.
    // The exits here are those (RULES_STANDARD). The AI
    // check is on at the owner's request: it can only drop or tighten a trade the rules propose, so the
    // bot takes at most the trades behind those figures, and how the figures move with it is not known.
    // For exactly what was measured, write ai: AI_OFF.
    {
        id: 'builtin:port50',
        name: 'Port $50',
        description:
            'About $50, meant to last: the smallest lots, intraday on the three FX pairs, only trades whose stop costs up ' +
            'to $2.40, one at a time, nothing new below $10. Two or three trades a week: every second weekday brings ' +
            'none. Replay 2018-2026, 94 one-year runs: 5% doubled, 5% fell below $10, 34% ended below the start (-46% to ' +
            '+83% for the middle 80%).',
        values: {
            risk_per_trade: usd(2),
            daily_max_loss: usd(6),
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
            'About $50, taking risk on purpose: about $6 (12%) a trade, intraday and swing, one at a time, nothing new ' +
            'below $10. About three trades a week: every second weekday brings none. Five in six are intraday; more ' +
            'than half of the gold trades and two swing trades in three are skipped, because their stop costs more ' +
            'than $7.20 at 0.01 lot. Replay 2018-2026, 94 one-year runs: 24% doubled, 43% fell below $10, median +12%. ' +
            'The rules have no measured edge: more risk widens the outcomes, it does not raise the average.',
        values: {
            risk_per_trade: usd(6),
            daily_max_loss: usd(18),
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
    // Three at a time: for the owner who wants more fills (8 Dec 2026: two at first, three at the
    // owner's request the same day; addendum N). The same budget and floor as the high-risk profile,
    // three slots instead of one, intraday only: a waiting swing order holds a slot, and with swing
    // the account replay fills less often (at $5 and $10 a trade: 7.0 a week against 7.2 for $50, 6.4
    // against 8.1 for $100). A fourth slot adds next to nothing (7.3 and 8.3 a week). More trades,
    // not better trades: about as many of the 94 windows doubled as one at a time, and far more fell
    // below the floor. Three at a time above $6 does worse on both counts ($8: 20% doubled, 78% below
    // the floor; $10: 16%, 81%).
    //
    // Later on 8 Dec 2026 the owner asked for twice the amount in both, at once and without a replay,
    // knowing the lines above: $6 to $12 and $10 to $20 a trade. What goes with the amount went with
    // it: the daily stop is still three trades ($36, $60). Nothing else has to move. The lot is the
    // budget over the stop distance, so the rule's entry, stop and target stay where they are in pips
    // and the lot doubles: the stop and the target are each worth twice the dollars, and their ratio
    // is the rule's. No lot cap is set here: the instruments' own (gold 0.1, an FX pair 2) are far
    // above these lots, and a cap typed on the Risk page still applies. These amounts have no replay
    // of their own; the descriptions give the nearest ones and say so.
    {
        id: 'builtin:port50-high3',
        name: 'Port $50 · high risk · 3 at a time',
        description:
            'About $50, as "high risk" with up to three trades at once instead of one and twice its amount: about ' +
            '$12 (24%) a trade, intraday, nothing new below $10. Three stops at once cost $36, the daily stop. About ' +
            'eight trades a week: one weekday in five brings none. More trades, and the account falls below the ' +
            'floor far more often than one at a time. The amount was doubled from $6 on 8 Dec 2026 at the ' +
            "owner's request and has no replay of its own. Replay 2018-2026, 94 one-year runs, at the amounts next " +
            'to it: $6 a trade 23% doubled, 72% fell below $10; $10 a trade 16% doubled, 81% fell below $10. The ' +
            'rules have no measured edge: more risk widens the outcomes, it does not raise the average.',
        values: {
            risk_per_trade: usd(12),
            daily_max_loss: usd(36),
            max_open_positions: 1,
            max_open_positions_total: 3,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 1,
            min_balance: usd(10),
            strategy: { modes: INTRADAY, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },
    // The owner's fourth step ("v4", 8 Dec 2026): as three at a time with two and a half times its
    // amount, added at once and without a replay. $30 a trade is 60% of a $50 account and $50 is half
    // of a $100 one: one stop takes half the account, and the three slots together can lose more than
    // it holds, so on a real account of that size the broker's margin limit decides before the stops
    // do. The daily stop is three trades as in every Port profile ($90, $150): above the balance, so
    // the floor is the limit that acts. Gold is the one place the lot can be held back: the
    // instrument's cap is 0.1 lot, which a gold stop narrower than $3 (at $30) or $5 (at $50) reaches.
    {
        id: 'builtin:port50-high3-30',
        name: 'Port $50 · high risk · 3 at a time · $30 a trade',
        description:
            'About $50, as "high risk · 3 at a time" with two and a half times its amount: about $30 (60%) a ' +
            'trade, intraday, up to three at once, nothing new below $10. One stop takes more than half the ' +
            "account; three at once cost $90, more than the account holds, and a broker's margin limit may " +
            "refuse the trades. Added on 8 Dec 2026 at the owner's request; it has no replay of its own. Replay " +
            '2018-2026, 94 one-year runs, at the largest amount replayed ($10 a trade): 16% doubled, 81% fell ' +
            'below $10. The rules have no measured edge: more risk widens the outcomes, it does not raise the ' +
            'average.',
        values: {
            risk_per_trade: usd(30),
            daily_max_loss: usd(90),
            max_open_positions: 1,
            max_open_positions_total: 3,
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
            '2018-2026, 94 one-year runs: none doubled, none fell below $20, 27% ended below the start (-47% to +55% ' +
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
            '$20. About four trades a week: one weekday in four brings none. Replay 2018-2026, 94 one-year runs: 22% ' +
            'doubled, 56% fell below $20, median -81%. The rules have no measured edge: more risk widens the outcomes, ' +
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
        id: 'builtin:port100-high3',
        name: 'Port $100 · high risk · 3 at a time',
        description:
            'About $100, as "high risk" with up to three trades at once instead of one and twice its amount: about ' +
            '$20 (20%) a trade, intraday, nothing new below $20. Three stops at once cost $60, the daily stop. About ' +
            'eight trades a week: one weekday in five brings none. More trades, and the account falls below the ' +
            'floor more often than one at a time. The amount was doubled from $10 on 8 Dec 2026 at the ' +
            "owner's request and has no replay of its own. Replay 2018-2026, 94 one-year runs, nearest to it: $10 a " +
            'trade 21% doubled, 71% fell below $20; a $50 account at the same 20% a trade 16% doubled, 81% fell ' +
            'below its floor. The rules have no measured edge: more risk widens the outcomes, it does not raise ' +
            'the average.',
        values: {
            risk_per_trade: usd(20),
            daily_max_loss: usd(60),
            max_open_positions: 1,
            max_open_positions_total: 3,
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
        id: 'builtin:port100-high3-50',
        name: 'Port $100 · high risk · 3 at a time · $50 a trade',
        description:
            'About $100, as "high risk · 3 at a time" with two and a half times its amount: about $50 (50%) a ' +
            'trade, intraday, up to three at once, nothing new below $20. One stop takes half the account; three ' +
            "at once cost $150, more than the account holds, and a broker's margin limit may refuse the trades. " +
            "Added on 8 Dec 2026 at the owner's request; it has no replay of its own. Replay 2018-2026, 94 " +
            'one-year runs, at the largest amounts replayed: $100 at $10 a trade 21% doubled, 71% fell below $20; ' +
            'a $50 account at 20% a trade 16% doubled, 81% fell below its floor. The rules have no measured ' +
            'edge: more risk widens the outcomes, it does not raise the average.',
        values: {
            risk_per_trade: usd(50),
            daily_max_loss: usd(150),
            max_open_positions: 1,
            max_open_positions_total: 3,
            min_confidence: 6,
            loss_cooldown_bars: 1,
            scalp_max_per_day: 1,
            min_balance: usd(20),
            strategy: { modes: INTRADAY, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },

    // Strategy tests (10 Dec 2026, the owner's request): "I want to see whether the rules are good
    // enough: open every trade on its own, whatever is still open or waiting". Each is the
    // three-at-a-time profile of its account with the account's limits off: no cap per instrument,
    // none in total, no daily stop, no floor (a profile without one clears it), no cooldown after
    // a loss. The amount, the modes, the instruments, the AI check and the order rules are the
    // copied profile's. $150 has no profile to copy: $30 a trade, the 20% of "Port $100". What a
    // round can still be skipped for is the rule's own business (hours, news, the first break of
    // the day only, a duplicate of a working setup, a stop wider than 1.2 x the amount at 0.01
    // lot), and the "Why no trade" tab names it every time. With the slots gone no trade is
    // entered late, so this is what the standard replay ran (one instrument and one trade at a
    // time; docs/strategy-research.md): no measured edge. Read a live result by its count: a few
    // dozen trades cannot tell +0.1R a trade from none (about 550 are needed: 4,000 replayed intraday trades have a spread of 1.17R).
    {
        id: 'builtin:test50',
        name: 'Strategy test · $50',
        description:
            'A test of the rules, not an account to keep: "Port $50 · high risk · 3 at a time" ($12 a trade, intraday, four ' +
            'instruments, AI check on) with every account limit taken off. No cap on open or waiting trades, per ' +
            'instrument or in total; no daily stop; no account floor; no pause after a loss. Every trade the rules ' +
            'propose is sent. What stays belongs to the rules: one waiting order per instrument (a newer one ' +
            'replaces it), the same setup is not entered twice, trading hours and news blackouts. It has no replay ' +
            'of its own; nine years of the same rules replayed one trade at a time came to about 0R a trade before ' +
            'costs. Nothing stops a run of losses here.',
        values: {
            risk_per_trade: usd(12),
            daily_max_loss: usd(0),
            max_open_positions: 0,
            max_open_positions_total: 0,
            min_confidence: 6,
            loss_cooldown_bars: 0,
            scalp_max_per_day: 1,
            strategy: { modes: INTRADAY, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },
    {
        id: 'builtin:test100',
        name: 'Strategy test · $100',
        description:
            'A test of the rules, not an account to keep: "Port $100 · high risk · 3 at a time" ($20 a trade, intraday, four ' +
            'instruments, AI check on) with every account limit taken off. No cap on open or waiting trades, per ' +
            'instrument or in total; no daily stop; no account floor; no pause after a loss. Every trade the rules ' +
            'propose is sent. What stays belongs to the rules: one waiting order per instrument (a newer one ' +
            'replaces it), the same setup is not entered twice, trading hours and news blackouts. It has no replay ' +
            'of its own; nine years of the same rules replayed one trade at a time came to about 0R a trade before ' +
            'costs. Nothing stops a run of losses here.',
        values: {
            risk_per_trade: usd(20),
            daily_max_loss: usd(0),
            max_open_positions: 0,
            max_open_positions_total: 0,
            min_confidence: 6,
            loss_cooldown_bars: 0,
            scalp_max_per_day: 1,
            strategy: { modes: INTRADAY, instruments: ALL4 },
            ai: AI_ASSIST,
            rules: RULES_STANDARD,
        },
    },
    {
        id: 'builtin:test150',
        name: 'Strategy test · $150',
        description:
            'A test of the rules, not an account to keep: "Port $100 · high risk · 3 at a time" at the amount for about $150 ($30 a trade, intraday, four ' +
            'instruments, AI check on) with every account limit taken off. No cap on open or waiting trades, per ' +
            'instrument or in total; no daily stop; no account floor; no pause after a loss. Every trade the rules ' +
            'propose is sent. What stays belongs to the rules: one waiting order per instrument (a newer one ' +
            'replaces it), the same setup is not entered twice, trading hours and news blackouts. It has no replay ' +
            'of its own; nine years of the same rules replayed one trade at a time came to about 0R a trade before ' +
            'costs. Nothing stops a run of losses here.',
        values: {
            risk_per_trade: usd(30),
            daily_max_loss: usd(0),
            max_open_positions: 0,
            max_open_positions_total: 0,
            min_confidence: 6,
            loss_cooldown_bars: 0,
            scalp_max_per_day: 1,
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
