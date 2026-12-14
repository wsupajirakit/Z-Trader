import { BadRequestException } from '@nestjs/common';
import { AI_STRICTNESS_LEVELS, type AiStrictness } from '../gold/ai/ai-strictness';
import { parseExitShape } from '../gold/domain/exit-shape';
import {
    DEFAULT_INTRADAY_SESSIONS,
    INTRADAY_SESSION_KEYS,
    parseIntradaySessions,
    type IntradaySessionKey,
} from '../gold/domain/intraday-sessions';
import { EXIT_RULE, RULE_DEFAULTS } from '../gold/domain/rule-defaults';
import { parseFlatTime } from '../gold/domain/time-exit';

export type AmountUnit = 'usd' | 'pct';
export interface Amount {
    unit: AmountUnit;
    value: number;
}

export const PROFILE_INSTRUMENTS = ['XAUUSD', 'EURUSD', 'GBPUSD', 'USDJPY'] as const;
export type ProfileInstrument = (typeof PROFILE_INSTRUMENTS)[number];

export const PROFILE_MODES = ['scalp', 'intraday', 'swing', 'position'] as const;
export type ProfileMode = (typeof PROFILE_MODES)[number];

/** what the loop trades under a profile: applying the profile ticks these on the Bot page (it never starts the loop) */
export interface ProfileStrategy {
    modes: ProfileMode[];
    instruments: ProfileInstrument[];
    /**
     * The intraday sessions (gold/domain/intraday-sessions.ts). Missing = London open alone: a
     * profile that carries a strategy always sets the sessions, so that none stay behind from the
     * selection before it. The figures of the built-in profiles were replayed with London open.
     */
    sessions?: IntradaySessionKey[];
}

/** the sessions a profile's strategy trades intraday in */
export const strategySessions = (st: ProfileStrategy): IntradaySessionKey[] =>
    st.sessions ?? [...DEFAULT_INTRADAY_SESSIONS];

/** the AI modes a profile may carry: lead and AI-only are switched on by hand, never by a profile */
export const PROFILE_AI_MODES = ['off', 'assist'] as const;

/** whether the AI checks the trades the rules propose (it never adds one) */
export interface ProfileAi {
    mode: (typeof PROFILE_AI_MODES)[number];
    /** how readily the AI vetoes; read only when the mode is assist; missing = normal */
    strictness?: AiStrictness;
}

/**
 * How orders are handled under a profile. Every key is optional in a saved profile: a key that is
 * missing gets its built-in value (domain/rule-defaults.ts), so a profile with a `rules` block sets
 * all of them and leaves nothing behind from the profile applied before it.
 */
export interface ProfileRules {
    /** exit shape per mode: "<target>:<stop>" in multiples of the rule's stop distance, or "rule" = the rule's own stop and target */
    exit?: Partial<Record<ProfileMode, string>>;
    /** minutes a setup may wait for its fill, per mode; 0 = no cap */
    max_wait_min?: Partial<Record<ProfileMode, number>>;
    /** share of the stop distance the swap of a swing or position trade may cost; 0 = no check */
    swap_max_cost_r?: number;
    /** New York time ("HH:MM") at which a scalp position goes flat, or "off" */
    scalp_flat_et?: string;
    /** modes whose waiting order is cancelled once the rule stops proposing it; an empty list = none */
    cancel_stale?: ProfileMode[];
    /** waiting entry orders are cancelled once the loop has been off for five minutes */
    cancel_on_stop?: boolean;
}

/** what a risk profile sets; risk and daily stop may be a % of the account balance */
export interface RiskProfileValues {
    risk_per_trade: Amount;
    daily_max_loss: Amount;
    max_open_positions: number;
    max_open_positions_total: number;
    min_confidence: number;
    loss_cooldown_bars: number;
    scalp_max_per_day: number;
    /** optional lot caps per instrument; missing = left as they are */
    max_lot?: Partial<Record<ProfileInstrument, number>>;
    /** optional: the modes and instruments that go with these limits; missing = the selection is left alone */
    strategy?: ProfileStrategy;
    /** optional account floor: below this balance nothing new is opened; missing = no floor */
    min_balance?: Amount;
    /** optional: the AI that goes with these limits; missing = the AI settings are left alone */
    ai?: ProfileAi;
    /** optional: how orders are handled; missing = the rule settings are left alone */
    rules?: ProfileRules;
}

export interface BuiltInProfile {
    id: string;
    name: string;
    description: string;
    values: RiskProfileValues;
}

// the built-in profiles live in their own file, written to be edited: built-in-profiles.ts
export { BUILT_IN_PROFILES } from './built-in-profiles';

/** limits match GoldAutomateService.setSettings, so a stored profile always applies */
const INT_FIELDS: Record<string, [number, number]> = {
    max_open_positions: [0, 20], // 0 = no cap
    max_open_positions_total: [0, 200],
    min_confidence: [0, 8],
    loss_cooldown_bars: [0, 100],
    scalp_max_per_day: [1, 50],
};
type AmountField = 'risk_per_trade' | 'daily_max_loss' | 'min_balance';
const AMOUNT_LIMITS: Record<AmountField, Record<AmountUnit, [number, number]>> = {
    risk_per_trade: { usd: [1, 100_000], pct: [0.01, 10] },
    daily_max_loss: { usd: [0, 1_000_000], pct: [0, 50] },
    min_balance: { usd: [0, 10_000_000], pct: [0, 100] },
};

/** validates a profile body coming from the dashboard; throws a 400 naming the first bad field */
export function parseProfileValues(raw: unknown): RiskProfileValues {
    const bad = (msg: string) => new BadRequestException(`values.${msg}`);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw new BadRequestException('values must be an object');
    const r = raw as Record<string, any>;
    const amount = (k: AmountField): Amount => {
        const a = r[k];
        if (!a || typeof a !== 'object') throw bad(`${k} must be { unit: 'usd' | 'pct', value }`);
        if (a.unit !== 'usd' && a.unit !== 'pct') throw bad(`${k}.unit must be usd or pct`);
        const [min, max] = AMOUNT_LIMITS[k][a.unit as AmountUnit];
        const v = Number(a.value);
        if (!Number.isFinite(v) || v < min || v > max) throw bad(`${k}.value must be ${min}–${max} (${a.unit})`);
        return { unit: a.unit, value: v };
    };
    const out: RiskProfileValues = {
        risk_per_trade: amount('risk_per_trade'),
        daily_max_loss: amount('daily_max_loss'),
    } as RiskProfileValues;
    for (const [k, [min, max]] of Object.entries(INT_FIELDS)) {
        const v = Number(r[k]);
        if (!Number.isInteger(v) || v < min || v > max) throw bad(`${k} must be a whole number ${min}–${max}`);
        (out as any)[k] = v;
    }
    if (r.max_lot != null) {
        if (typeof r.max_lot !== 'object' || Array.isArray(r.max_lot)) throw bad('max_lot must be an object');
        const lots: Partial<Record<ProfileInstrument, number>> = {};
        for (const [k, v] of Object.entries(r.max_lot)) {
            if (!(PROFILE_INSTRUMENTS as readonly string[]).includes(k)) throw bad(`max_lot.${k} is not an instrument`);
            if (v === null || v === undefined || v === '') continue;
            const n = Number(v);
            if (!Number.isFinite(n) || n < 0.01 || n > 100) throw bad(`max_lot.${k} must be 0.01–100`);
            lots[k as ProfileInstrument] = n;
        }
        if (Object.keys(lots).length) out.max_lot = lots;
    }
    if (r.min_balance != null) out.min_balance = amount('min_balance');
    if (r.strategy != null) {
        const st = r.strategy;
        if (typeof st !== 'object' || Array.isArray(st)) throw bad('strategy must be an object');
        const list = <T extends string>(k: 'modes' | 'instruments', allowed: readonly T[]): T[] => {
            const v = st[k];
            if (!Array.isArray(v) || !v.length) throw bad(`strategy.${k} must be a list with at least one entry`);
            const seen = new Set<T>();
            for (const x of v) {
                const name = (k === 'instruments' ? String(x).toUpperCase() : String(x).toLowerCase()) as T;
                if (!allowed.includes(name))
                    throw bad(`strategy.${k}: ${String(x)} is not one of ${allowed.join(', ')}`);
                seen.add(name);
            }
            return allowed.filter((a) => seen.has(a));
        };
        out.strategy = { modes: list('modes', PROFILE_MODES), instruments: list('instruments', PROFILE_INSTRUMENTS) };
        const sessions: unknown = (st as { sessions?: unknown }).sessions;
        if (sessions != null) {
            const picked = Array.isArray(sessions) ? parseIntradaySessions(sessions) : null;
            if (!picked) {
                throw bad(`strategy.sessions must be a list of names from: ${INTRADAY_SESSION_KEYS.join(', ')}`);
            }
            out.strategy.sessions = picked;
        }
    }
    if (r.ai != null) out.ai = parseAi(r.ai, bad);
    if (r.rules != null) out.rules = parseRules(r.rules, bad);
    return out;
}

type Bad = (msg: string) => BadRequestException;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** a word from a request body; anything that is not a plain value reads as empty and is refused by the caller */
const word = (v: unknown): string =>
    typeof v === 'string' ? v.trim().toLowerCase() : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
const modeName = (k: unknown): ProfileMode | null => {
    const m = word(k);
    return (PROFILE_MODES as readonly string[]).includes(m) ? (m as ProfileMode) : null;
};

function parseAi(raw: unknown, bad: Bad): ProfileAi {
    if (!isObject(raw)) throw bad('ai must be an object');
    const mode = word(raw.mode);
    if (!(PROFILE_AI_MODES as readonly string[]).includes(mode)) {
        throw bad(`ai.mode must be ${PROFILE_AI_MODES.join(' or ')} (lead and AI-only are set on the Bot page)`);
    }
    const out: ProfileAi = { mode: mode as ProfileAi['mode'] };
    if (raw.strictness != null && raw.strictness !== '') {
        const lv = word(raw.strictness);
        if (!(AI_STRICTNESS_LEVELS as readonly string[]).includes(lv)) {
            throw bad(`ai.strictness must be one of ${AI_STRICTNESS_LEVELS.join(', ')}`);
        }
        out.strictness = lv as AiStrictness;
    }
    return out;
}

/** limits match GoldAutomateService.setSettings, so a stored profile always applies */
export const RULE_LIMITS = { max_wait_min: [0, 43_200], swap_max_cost_r: [0, 10] } as const;

function parseRules(raw: unknown, bad: Bad): ProfileRules {
    if (!isObject(raw)) throw bad('rules must be an object');
    const out: ProfileRules = {};
    const perMode = <T>(key: 'exit' | 'max_wait_min', read: (v: unknown, where: string) => T) => {
        const block = raw[key];
        if (block == null) return undefined;
        if (!isObject(block)) throw bad(`rules.${key} must be an object keyed by mode`);
        const res: Partial<Record<ProfileMode, T>> = {};
        for (const [k, v] of Object.entries(block)) {
            const mode = modeName(k);
            if (!mode) throw bad(`rules.${key}.${k} is not a mode (${PROFILE_MODES.join(', ')})`);
            if (v == null || v === '') continue;
            res[mode] = read(v, `rules.${key}.${mode}`);
        }
        return Object.keys(res).length ? res : undefined;
    };
    const exit = perMode('exit', (v, where) => {
        const text = word(v);
        if (text !== EXIT_RULE && !parseExitShape(text)) {
            throw bad(`${where} must be "${EXIT_RULE}" or "<target>:<stop>" such as 0.5:2 (target 0.1–5, stop 0.5–4)`);
        }
        return text;
    });
    if (exit) out.exit = exit;
    const wait = perMode('max_wait_min', (v, where) => {
        const n = Number(v);
        const [min, max] = RULE_LIMITS.max_wait_min;
        if (!Number.isFinite(n) || n < min || n > max) throw bad(`${where} must be ${min}–${max} minutes (0 = no cap)`);
        return n;
    });
    if (wait) out.max_wait_min = wait;
    if (raw.swap_max_cost_r != null && raw.swap_max_cost_r !== '') {
        const n = Number(raw.swap_max_cost_r);
        const [min, max] = RULE_LIMITS.swap_max_cost_r;
        if (!Number.isFinite(n) || n < min || n > max)
            throw bad(`rules.swap_max_cost_r must be ${min}–${max} (0 = no check)`);
        out.swap_max_cost_r = n;
    }
    if (raw.scalp_flat_et != null && raw.scalp_flat_et !== '') {
        const text = word(raw.scalp_flat_et);
        if (text !== 'off' && parseFlatTime(text) == null)
            throw bad('rules.scalp_flat_et must be "HH:MM" (New York time) or "off"');
        out.scalp_flat_et = text;
    }
    if (raw.cancel_stale != null) {
        if (!Array.isArray(raw.cancel_stale)) throw bad('rules.cancel_stale must be a list of modes (empty = none)');
        const seen = new Set<ProfileMode>();
        for (const x of raw.cancel_stale) {
            const mode = modeName(x);
            if (!mode) throw bad(`rules.cancel_stale: ${String(x)} is not a mode (${PROFILE_MODES.join(', ')})`);
            seen.add(mode);
        }
        out.cancel_stale = PROFILE_MODES.filter((m) => seen.has(m));
    }
    if (raw.cancel_on_stop != null) {
        if (typeof raw.cancel_on_stop !== 'boolean') throw bad('rules.cancel_on_stop must be true or false');
        out.cancel_on_stop = raw.cancel_on_stop;
    }
    return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** a body for GoldAutomateService.setSettings: limits are numbers, the AI and the rules are words */
export type SettingsBody = Record<string, number | string | boolean>;

/**
 * The setSettings body a profile becomes for an account balance: its limits, and its AI and
 * rules when it carries them. A % amount needs the balance; without it the result is null and
 * the profile cannot be applied right now.
 */
export function resolveProfile(values: RiskProfileValues, balance: number | null): SettingsBody | null {
    const toUsd = (a: Amount, floor: number): number | null => {
        if (a.unit === 'usd') return a.value;
        if (balance == null || !(balance > 0)) return null;
        return Math.max(floor, round2((balance * a.value) / 100));
    };
    const risk = toUsd(values.risk_per_trade, 1);
    const daily = toUsd(values.daily_max_loss, 0);
    const floorUsd = values.min_balance ? toUsd(values.min_balance, 0) : 0;
    if (risk == null || daily == null || floorUsd == null) return null;
    const body: SettingsBody = {
        risk_usd_per_trade: risk,
        daily_max_loss_usd: daily,
        max_open_positions: values.max_open_positions,
        max_open_positions_total: values.max_open_positions_total,
        min_confidence: values.min_confidence,
        loss_cooldown_bars: values.loss_cooldown_bars,
        scalp_max_per_day: values.scalp_max_per_day,
        // always set: a profile without a floor clears the floor of the one applied before it
        min_balance_usd: floorUsd,
    };
    for (const [k, v] of Object.entries(values.max_lot ?? {})) body[`max_lot_${k.toLowerCase()}`] = v;
    if (values.ai) {
        body.ai_mode = values.ai.mode;
        // the strictness belongs to the check: a profile without the check leaves it where it is
        if (values.ai.mode !== 'off') body.ai_strictness = values.ai.strictness ?? 'normal';
    }
    if (values.rules) {
        // every rule is set, the missing ones to their built-in value: nothing stays behind from
        // the profile applied before this one
        const r = values.rules;
        for (const mode of PROFILE_MODES) {
            body[`exit_${mode}`] = r.exit?.[mode] ?? RULE_DEFAULTS.exit[mode];
            body[`max_wait_min_${mode}`] = r.max_wait_min?.[mode] ?? RULE_DEFAULTS.max_wait_min[mode];
        }
        body.swap_max_cost_r = r.swap_max_cost_r ?? RULE_DEFAULTS.swap_max_cost_r;
        body.scalp_flat_et = r.scalp_flat_et ?? RULE_DEFAULTS.scalp_flat_et;
        body.cancel_stale = (r.cancel_stale ?? RULE_DEFAULTS.cancel_stale).join(',') || 'off';
        body.cancel_on_stop = r.cancel_on_stop ?? RULE_DEFAULTS.cancel_on_stop;
    }
    return body;
}
