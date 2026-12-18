import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { AccountService } from '../account/account.service';
import { CtraderService } from '../ctrader/ctrader.service';
import { ExecutionService } from '../execution/execution.service';
import { OrdersService } from '../orders/orders.service';
import { TelegramService } from '../telegram/telegram.service';
import { GoldDataService, GoldExport, GoldMode } from './data/gold-data.service';
import { GoldBuilderService } from './data/gold-builder.service';
import { GoldTaService } from './analysis/gold-ta.service';
import { GoldArchiveService } from './records/gold-archive.service';
import { GoldActivityService } from './records/gold-activity.service';
import { DealCacheService } from './records/deal-cache.service';
import {
    appVersion,
    newTrace,
    withoutSecrets,
    type ConfigSnapshot,
    type RoundSizing,
    type RoundTrace,
} from './records/round-context';
import { INTERVAL_MS } from './domain/gold-modes';
import { etParts, marketStatus, inRollover } from './domain/market-hours';
import {
    fmtBkk,
    fmtResume,
    gateKind,
    joinModes,
    outsideWindows,
    sessionBlock,
    sessionGate,
    WINDOW_MODES,
    type GateClosed,
    type GateItem,
    type WindowMode,
} from './domain/session-gate';
import { modeNow, strips, type ModeNow, type Strip } from './domain/trade-schedule';
import {
    DEFAULT_INTRADAY_SESSIONS,
    INTRADAY_SESSION_KEYS,
    INTRADAY_SESSIONS,
    LONDON,
    breakPeriod,
    parseIntradaySessions,
    sessionAt,
    sessionSlices,
    sessionWindow,
    withIntradaySessions,
    type IntradaySession,
    type IntradaySessionKey,
} from './domain/intraday-sessions';
import { OnEvent } from '@nestjs/event-emitter';
import { GoldAiService, GoldDecision, GoldSize } from './ai/gold-ai.service';
import { GoldGeminiService, GoldAiAssist, GoldAiProposal, type ReviewAsk } from './ai/gold-gemini.service';
import { EnrichedBar } from './domain/indicators';
import { GoldInstrumentService } from './gold-instrument.service';
import {
    InstrumentProfile,
    INSTRUMENTS,
    INSTRUMENT_KEYS,
    type InstrumentKey,
    isInstrumentKey,
    fmtPrice,
    roundPrice,
    seriesKey,
    usdPerUnitMovePerLot,
} from './domain/instruments';
import {
    duplicateOf,
    exposuresNow,
    pendingPrice,
    workingEntries,
    type ReconcileLike,
    type SentOrder,
    type WorkingEntry,
} from './domain/working-orders';
import { mergeTick, type Tick } from './domain/ticks';
import { parseFlatTime, scalpFlatAt } from './domain/time-exit';
import { parseExitShape, shapedLevels, type ExitShape } from './domain/exit-shape';
import { SWAP_NIGHTS, swapCost } from './domain/swap';
import { errorMessage } from '../common/utils/errors';
import { DomainError, OrderSkipped } from './domain/domain-error';
import { demoContext } from '../common/demo/demo-context';
import { AI_STRICTNESS_LEVELS, type AiStrictness, STRICTNESS_MIN_AI_CONFIDENCE } from './ai/ai-strictness';
import { EXIT_RULE, RULE_DEFAULTS, RULE_MODES } from './domain/rule-defaults';
import { orderLots } from './domain/lot-size';
import {
    DAY_TREND_DAYS,
    DAY_TREND_SPARE_BARS,
    dayTrendCloses,
    dayTrendSide,
    formatDayTrend,
    parseDayTrend,
    type DayTrendRule,
} from './domain/day-trend';
import {
    ORDER_TRIGGERS,
    POSITION_TRIGGERS,
    REVIEW_ACTIONS,
    REVIEW_LIMITS,
    checkOrderAnswer,
    checkPositionAnswer,
    openR,
    orderTrigger,
    parseReviewMode,
    pickNames,
    positionTrigger,
    storeNames,
    type Fired,
    type OrderView,
    type PositionView,
    type ReviewAnswer,
    type ReviewMode,
    type TradeReview,
} from './domain/trade-review';
import { classifyOutcome, modeLine, RoundTally, type TallySummary, utcDay } from './domain/round-tally';
import { isRangeBreak, RANGE_BREAK_DOUBT_SIZE, RANGE_BREAK_HARD_VETO } from './ai/range-break-rules';

/** off = TA only · assist = TA, then the AI confirms/vetoes · lead = assist + the AI proposes when TA finds nothing · ai_only = the AI decides every round */
export const AI_MODES = ['off', 'assist', 'lead', 'ai_only'] as const;
export type AiMode = (typeof AI_MODES)[number];
export type AiProvider = 'gemini' | 'claude';

/** marker of the risk profile applied last, persisted with the other overrides (GOLD_RISK_PROFILE) */
export interface RiskProfileMarker {
    id: string;
    name: string;
    /** the settings body the profile resolved to when applied; any later difference = "modified" */
    applied: Record<string, number | string | boolean>;
}

interface ModeConfig {
    periodMin: number; // bar period the loop is aligned to (XAU_AUTOMATE.md §7)
    offsetSec: number; // wait after bar close before pulling (server needs the closed bar)
    rrMin: number; // minimum R:R at TP1 (§4)
}

const MODE_CFG: Record<GoldMode, ModeConfig> = {
    scalp: { periodMin: 5, offsetSec: 10, rrMin: 1.5 },
    intraday: { periodMin: 15, offsetSec: 15, rrMin: 1.8 },
    swing: { periodMin: 60, offsetSec: 20, rrMin: 2.0 },
    position: { periodMin: 1440, offsetSec: 0, rrMin: 2.5 }, // runs at GOLD_POSITION_RUN_UTC_HOURS instead
};

/** 5-minute slots, 24 hours: every window edge (02:00, 02:30, 17:05 …) falls on a slot start */
const STRIP_STEP_MIN = 5;
const STRIP_SLOTS = (24 * 60) / STRIP_STEP_MIN;

/** GET /api/dashboard/trade-windows — the header badge and the trade-window dialog */
export interface TradeWindows {
    now: string;
    loop_enabled: boolean;
    /** start of the strips: the start of the current hour (UTC and Bangkok hours line up) */
    from: string;
    step_min: number;
    slots: number;
    instruments: Array<{
        key: InstrumentKey;
        name: string;
        emoji: string;
        /** the loop trades this instrument now (Bot → instruments) */
        in_loop: boolean;
        market: ReturnType<typeof marketStatus>;
        /** market hours, minutes after midnight ET */
        hours: { open_et: number; close_et: number; daily_break_et: [number, number] | null; open_text: string };
        /** session rules, minutes after midnight ET (session-gate.ts) */
        session: {
            scalp: Array<[number, number]>;
            intraday: [number, number];
            blackouts: Array<{ from: number; to: number; label: string }>;
            friday_cutoff: number | null;
        };
        /**
         * every mode, so the dialog can show all the windows: `selected` = picked for the loop,
         * `allowed` = this instrument may trade it; the loop runs the modes that are both
         */
        modes: Array<ModeNow & { selected: boolean; allowed: boolean }>;
        /** selected modes this instrument does not allow (minimum lot too large for the SL) */
        blocked_modes: GoldMode[];
        strip: Strip;
    }>;
}

// Session windows are defined in New York time (ET) so they survive DST —
// research: gold volume/volatility peaks in the London–NY overlap 08:00-12:00 ET,
// US data lands 08:30 ET, liquidity dies after London close (~12:00 ET)

export interface ModeState {
    lastRunAt: string | null;
    lastBarBucket: number;
    lastDecision: GoldDecision | null;
    lastAssist?: import('./ai/gold-gemini.service').GoldAiAssist | null;
    lastOutcome: string | null; // what the bot did with the decision
    lastError: string | null;
}

/** a trade decision parked for a second-opinion review before execution */
interface PendingApproval {
    id: string;
    decision: GoldDecision;
    sizeCap: GoldSize | null;
    createdAt: number;
    /** configuration of the round that parked it; carried onto the order when it is fired */
    trace?: RoundTrace;
}

const PENDING_TTL_MS = 10 * 60_000; // decision goes stale after 10 minutes
const TA_MAX_CONFIDENCE = 8; // max confidence the TA engine can actually produce (see gold-ta.service.ts confBase)
const STALE_TICK_MS = 90_000; // market open but price unchanged for 90 s = silent subscription
const SPOT_RESUB_COOLDOWN_MS = 60_000; // avoid re-subscribing on every tick
/** a new entry this close (in pips) to a working order or position on the same side is the same setup */
const DUPLICATE_PIPS = 3;
/** an order sent this recently may not be in the broker's reconcile yet: it still counts as an exposure */
const IN_FLIGHT_MS = 5_000;
/** the longest one order waits for the one before it; every broker call inside has its own timeout */
const PLACE_WAIT_MS = 60_000;
/** how long the memory of a sent order is kept (a refusal arrives within seconds) */
const SENT_ORDER_TTL_MS = 3_600_000;
/** pause between two attempts to close the same position at its time exit */
const FLAT_RETRY_MS = 5 * 60_000;
/** the loop may be off this long (a restart, a change of the selection) before its waiting orders are cancelled */
const LOOP_OFF_GRACE_MS = 5 * 60_000;
/** what the trade review reads from the record of an order */
interface ReviewedOrder {
    uuid?: string;
    mode?: string;
    stopLoss?: number | null;
    takeProfit?: number | null;
    playbookRef?: string | null;
    reason?: string | null;
    createdAt?: Date | string | number;
    reviews?: ReadonlyArray<Record<string, unknown>> | null;
}

/** an open position as the fixed management left it, handed to the trade review */
interface PositionToReview {
    pid: number;
    pos: any;
    order: ReviewedOrder;
    prof: InstrumentProfile;
    dir: 1 | -1;
    entry: number;
    firstStop: number;
    /** the stop held now */
    stop: number;
    price: number;
    /** the manager's own memory of the position: the review writes a tightened stop into it */
    stt: { be: boolean; lastSl: number; bestR?: number };
    others: string[];
}

/** how long a side the rule proposed counts as "just proposed" for the review of a position on the other side */
const RULE_SIDE_FRESH_MS = 10 * 60_000;
/** the longest wait a setting may give a setup: 30 days, in minutes */
const MAX_WAIT_LIMIT_MIN = 43_200;

@Injectable()
export class GoldAutomateService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(GoldAutomateService.name);
    private timer: NodeJS.Timeout | null = null;
    private beTimer: NodeJS.Timeout | null = null;
    // per-position management state: breakeven done + last SL we set (for trailing) + the best open result seen (R)
    private posMgr = new Map<number, { be: boolean; lastSl: number; bestR?: number }>();
    /** trade review: the triggers already asked, per position ("pos:<id>") and per waiting setup ("ord:<key>"); created on first use */
    private reviewDone: Map<string, Set<string>> | undefined;
    /** trade review: the reviews spent in the current UTC day */
    private reviewCalls: { day: string; used: number } | undefined;
    private reviewCapSaid: string | undefined;
    /** the side the rule last proposed per instrument, and when (a review trigger for a position on the other side) */
    private ruleSide: Map<string, { dir: 1 | -1; at: number; mode: GoldMode; playbook: string }> | undefined;
    /** setups a trade review cancelled: not sent again while the rule keeps proposing the same side at the same level */
    private reviewDropped: Map<string, { side: 'BUY' | 'SELL'; entry: number; why: string }> | undefined;
    /** the daily bars the day-trend rule read last, per instrument (`n` = how many were asked for) */
    private dayBars: Map<string, { bars: { ts: number; close: number }[]; at: number; n: number }> | undefined;
    /** the GOLD_DAY_TREND value that could not be read and was reported, so that it is reported once */
    private dayTrendUnread: string | undefined;
    /** a review is waiting for its answer: the passes in between move the stops and leave the asking to it */
    private reviewing: boolean | undefined;
    /** triggers whose one question came back without a usable answer: asked once more, then left */
    private reviewFailed: Set<string> | undefined;
    /** waiting orders cancelled earlier in the same pass over the broker's list: nothing left to review */
    private cancelledInPass: Set<number> | undefined;
    private pnlCache: { value: number; ts: number } | null = null;
    /**
     * จุดที่กด "เคลียร์ daily stop" — นับขาดทุนใหม่ตั้งแต่เวลานี้ (ไม่ใช่ปิดด่านทิ้ง)
     * ผูก day ไว้ด้วย พอข้ามวัน UTC ให้ถือว่าหมดอายุเอง ไม่ค้างข้ามวัน
     */
    private dailyStopReset: { day: string; ts: number } | null = null;
    private lastSpotResubAt = new Map<string, number>(); // key = instrument -> last resubscribe attempt (throttle per instrument)
    // นับ scalp ต่อวัน แยกตามตราสาร (key = instrument)
    private scalpCount = new Map<string, { day: string; count: number }>();
    /**
     * Breakout trades (playbook "#2") already placed: `${instrument}:${mode}:${side}` -> the period
     * the break belongs to. The Asian range: the UTC day. Another intraday session: its range, and
     * the key ends with `:${session}` (breakKey / breakPeriod).
     */
    private breakoutDone = new Map<string, string>();
    /** first range-break signal of that period per key, from loop rounds: period + time */
    private breakoutSignalled = new Map<string, { day: string; at: string }>();
    // สมัครรับราคาสดของหลายตราสารพร้อมกันได้ (loop วนหลายตราสาร) — key = instrument key
    private spotSubscribed = new Map<string, boolean>();
    private spotSymbolId = new Map<string, number>(); // instrument key -> symbolId subscribed for live prices
    private lastHeartbeat = 0;
    private currentMode: GoldMode | null = null;
    private marketWasOpen = new Map<string, boolean>(); // key = instrument -> was that market open last tick (hours differ per instrument)
    /** session gate per instrument:mode at the last tick; null = may trade. Cleared when the loop stops */
    private gates = new Map<string, GateClosed | null>();
    // state/pending/running แยกตามตราสาร: key = `${instrument}:${mode}` — สลับตราสารแล้วของเดิมไม่หาย
    private running = new Set<string>();
    private state = new Map<string, ModeState>();
    private pending = new Map<string, PendingApproval>();
    private lastPositionRunDate = new Map<string, string>(); // key = instrument -> date of the last position run
    // runtime overrides (from POST /gold/automate) — null = follow env
    private runtimeEnabled: boolean | null = null;
    private runtimeModes: GoldMode[] | null = null;
    /** the intraday sessions picked at runtime; null = the saved setting (GOLD_INTRADAY_SESSIONS), else London open */
    private runtimeSessions: IntradaySessionKey[] | null = null;
    /** an instrument's session rules with the hours of the selected intraday sessions, per selection */
    private scheduledCache = new Map<string, InstrumentProfile>();
    private runtimeInstruments: string | null = null; // comma-separated keys, null = only the active instrument
    /** orders this process sent, by uuid: what the send used up, until the broker has had time to refuse it */
    private sentOrders = new Map<string, SentOrder & { key: string; mode: GoldMode }>();
    /** orders go out one at a time (see placeOrder) */
    private placeChain: Promise<unknown> = Promise.resolve();
    /** time exits asked for: positionId -> time of the last attempt and whether a failure was reported */
    private flatTried = new Map<number, { at: number; told: boolean }>();
    /** when the position manager first saw the loop off; null while it runs */
    private loopOffSince: number | null = null;
    /** "KEY/mode" pairs taken out of the selection since the last look at the broker (see cancelDeselected) */
    private deselected: Set<string> | undefined;
    /** how every round ended, per UTC day (domain/round-tally.ts); created on first use */
    private tally: RoundTally | undefined;
    private tallyDay: string | null = null;
    private tallyDirty = false;
    private tallyTimer: NodeJS.Timeout | null = null;
    /** "<day>:<mode>" of the windows whose result has been said already */
    private windowSaid: Set<string> | undefined;
    /** "<day>:<instrument>:<mode>:<reason>" of the no-order notices sent today (see notifyNoOrder) */
    private noOrderSaid: Set<string> | undefined;
    /** the setup each instrument:mode is proposing now, and since which round without a break (setupAge) */
    private setups = new Map<string, { side: 'BUY' | 'SELL'; entry: number; since: number }>();

    constructor(
        private configService: ConfigService,
        private ctraderService: CtraderService,
        private executionService: ExecutionService,
        private ordersService: OrdersService,
        private telegramService: TelegramService,
        private goldDataService: GoldDataService,
        private goldBuilderService: GoldBuilderService,
        private goldAiService: GoldAiService,
        private goldGeminiService: GoldGeminiService,
        private goldTaService: GoldTaService,
        private goldArchiveService: GoldArchiveService,
        private activity: GoldActivityService,
        private instruments: GoldInstrumentService,
        private deals: DealCacheService,
        private account: AccountService,
    ) {}

    /**
     * DEMO or LIVE: the mode of the account the service signs in with. An account saved in the app
     * carries its own; otherwise CTRADER_ACCOUNT_MODE, as before.
     */
    private accountMode(): string {
        return (
            this.ctraderService?.accountMode ??
            this.configService.get<string>('CTRADER_ACCOUNT_MODE', 'DEMO').toUpperCase()
        );
    }

    /** โปรไฟล์ตราสารที่เลือกอยู่ (ทอง/คู่เงิน) */
    get profile(): InstrumentProfile {
        return this.instruments.active;
    }

    private sk(mode: GoldMode, p: InstrumentProfile = this.profile): string {
        return `${p.key}:${mode}`;
    }

    /** ข้อมูลตราสารสำหรับ status/settings/dashboard */
    private instrumentInfo(p: InstrumentProfile = this.profile) {
        return {
            key: p.key,
            name_th: p.name_th,
            emoji: p.emoji,
            kind: p.kind,
            digits: p.digits,
            pip: p.pip,
            units_per_lot: p.unitsPerLot,
            quote_ccy: p.quoteCcy,
            symbol_id: this.instruments.cachedSymbolId(p),
        };
    }

    /**
     * เปลี่ยนตราสารที่บอทเทรด — ทำได้เฉพาะตอน loop หยุดและไม่มีรอบวิเคราะห์ค้าง
     * (ราคาสด/state/pending ของตราสารเดิมยังเก็บไว้ สลับกลับมาได้)
     */
    setInstrument(symbol: string) {
        demoContext.assertNotDemo('Switching the instrument');
        if (this.isEnabled()) throw new DomainError('Stop the Auto Loop before changing the instrument');
        if (this.running.size)
            throw new DomainError(
                'An analysis round is running — wait for it to finish before changing the instrument',
            );
        const before = this.profile.key;
        const p = this.instruments.setActive(symbol);
        if (p.key !== before) {
            // ไม่ต้องล้าง tick/subscription/marketWasOpen อีกต่อไป — ทุกอย่างเป็น Map
            // แยกตามตราสารอยู่แล้ว (key = instrument key) สลับไปสลับมาไม่ชนกันเอง
            // และราคา/สถานะของตราสารเดิมยังอยู่ครบ สลับกลับมาใช้ต่อได้ทันทีตามคอมเมนต์ข้างบน
            this.activity.push(
                'warn',
                `${p.emoji} Instrument changed to ${p.key} (${p.name_th}) — data/playbook/AI prompt/news/market hours updated accordingly`,
            );
        }
        return this.getStatus();
    }

    // ---------- live price (spot subscription) ----------
    // ราคาสดของแต่ละตราสาร — key = instrument key (เช่น "XAUUSD")
    // Map แทน field เดี่ยวเพราะ loop วนหลายตราสารพร้อมกันได้ (enabledInstruments())
    // และ applyAssist/applyProposal ต้องเทียบ entry กับราคาตลาด "ของตราสารที่กำลังวิเคราะห์"
    // ไม่ใช่ราคาที่ค้างมาจากตราสารอื่นที่ tick รอบก่อนบังเอิญไปแตะ
    private ticks = new Map<string, Tick>();

    @OnEvent('ctrader.spot')
    onSpot(payload: any) {
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
        const symbolId = num(payload?.symbolId);
        // เก็บ tick ของทุกตราสารที่ระบบรู้จัก (ไม่ใช่กรองทิ้งเฉพาะตัวที่ active) — loop
        // วนหลายตราสารพร้อมกัน แต่ละตัวต้องมีราคาสดของตัวเองไว้ใช้ตอนวิเคราะห์
        const prof = this.instruments.profileBySymbolId(symbolId);
        if (!prof) return; // unknown symbol (e.g. extra klines gateway subscription), not for the gold bot
        // an event carries only the side that changed: the other one keeps its last value (ticks.ts)
        const tick = mergeTick(
            this.ticks.get(prof.key),
            num(payload.bid) / 100_000,
            num(payload.ask) / 100_000,
            Date.now(),
        );
        if (tick) this.ticks.set(prof.key, tick);
    }

    /** ราคาสดของตราสารที่ระบุ — ไม่ระบุ = ตัว active ปัจจุบัน (พฤติกรรมเดิม) */
    getLastTick(p: InstrumentProfile = this.profile) {
        return this.ticks.get(p.key) ?? null;
    }

    /**
     * A viewer needs live prices for these instruments now (the quotes stream while a page shows
     * positions). Every instrument stays subscribed on each tick anyway (ensureSpotSubscription);
     * this only subscribes at once instead of waiting for the next tick.
     */
    watchPrices(keys: readonly string[]) {
        for (const key of keys) {
            if (!isInstrumentKey(key)) continue;
            const p = INSTRUMENTS[key];
            if (!this.spotSubscribed.get(p.key)) void this.ensureSpotSubscriptionFor(p);
        }
    }

    /** latest bid/ask per instrument key (null = no tick yet) */
    quotes(keys: readonly string[]) {
        return Object.fromEntries(
            keys.map((k) => {
                const t = this.ticks.get(k);
                return [k, t ? { bid: t.bid, ask: t.ask, at: t.at } : null];
            }),
        );
    }

    /**
     * ดูแล subscription ราคาสดให้มีชีวิตอยู่เสมอ
     *
     * เดิม `spotSubscribed` เป็น latch ที่ตั้งครั้งเดียวแล้วไม่เคยรีเซ็ต — พอ
     * subscription เงียบไป (WS ต่อใหม่ หรือ broker ตัดฝั่ง server) ก็ไม่มีอะไร
     * สมัครใหม่ให้ ราคาบน dashboard ค้างแช่ไปเรื่อย ๆ
     * (เจอจริง 15 ส.ค. 69: ราคาค้าง 2 ชม. 41 นาที แต่ log ยังวิ่งปกติ)
     */
    /** วนสมัครราคาสดของทุกตราสารที่เปิดใช้งาน (ไม่ใช่แค่ตัว active เดียว) */
    private async ensureSpotSubscription() {
        if (!this.ctraderService.isAuthorized || !this.ctraderService.connected) {
            // socket หลุด/ไม่ auth = subscription ทุกตัวตายไปกับ session เดิม รอ reconnect แล้วสมัครใหม่หมด
            this.spotSubscribed.clear();
            return;
        }
        // loop instruments first, then the rest: the dashboard quote strip shows all four, whether
        // the loop trades them or not (a restart resets the loop selection to the active instrument,
        // and the strip went "n/a" for the other three — 1 Dec 2026). Ticks only update prices.
        const loop = this.enabledInstruments();
        const rest = INSTRUMENT_KEYS.map((k) => INSTRUMENTS[k]).filter((p) => !loop.some((e) => e.key === p.key));
        for (const p of [...loop, ...rest]) {
            await this.ensureSpotSubscriptionFor(p);
        }
    }

    /**
     * สมัครราคาสด "ของตราสารเดียว" — แยกจาก ensureSpotSubscription() เพื่อให้ loop
     * หลายตราสารเรียกซ้ำได้โดยไม่ต้องเขียน logic ซ้ำ (เดิม `spotSubscribed` เป็น latch
     * ตัวเดียวที่ตั้งครั้งเดียวแล้วไม่เคยรีเซ็ต — พอ subscription เงียบไปก็ไม่มีอะไรสมัครใหม่ให้
     * ราคาบน dashboard ค้างแช่ไปเรื่อย ๆ (เจอจริง 15 ส.ค. 69: ราคาค้าง 2 ชม. 41 นาที))
     *
     * ไม่มีเรื่อง "เปลี่ยนตราสารต้อง unsubscribe ตัวเก่า" อีกต่อไป เพราะตอนนี้ทุกตราสาร
     * ที่เปิดใช้งานถูก subscribe ค้างไว้พร้อมกันหมด ไม่มีการ "สลับ" ในความหมายเดิม
     */
    private async ensureSpotSubscriptionFor(p: InstrumentProfile) {
        let symbolId: number;
        try {
            symbolId = await this.instruments.resolveSymbolId(p);
        } catch (e) {
            // หา symbolId ไม่ได้ (เช่น broker ไม่มีคู่นี้) — แจ้งครั้งเดียวต่อ cooldown แล้วรอรอบหน้า
            const last = this.lastSpotResubAt.get(p.key) ?? 0;
            if (Date.now() - last > SPOT_RESUB_COOLDOWN_MS) {
                this.lastSpotResubAt.set(p.key, Date.now());
                this.activity.push('error', `Could not find the symbolId for ${p.key}: ${errorMessage(e)}`);
            }
            return;
        }

        const tick = this.ticks.get(p.key);
        const tickAge = tick ? Date.now() - tick.at : 0;
        // ตลาดเปิดแต่ราคาไม่ขยับเลย = subscription เงียบ ต้องรื้อสมัครใหม่
        const stale =
            (this.spotSubscribed.get(p.key) ?? false) &&
            tick != null &&
            tickAge > STALE_TICK_MS &&
            marketStatus(new Date(), p.hours).open &&
            // quotes stop for minutes at a time in the rollover hour: on 7 Dec 2026 the server tore the
            // subscription down and set it up again 51 times between 17:00 and 18:00 New York
            !inRollover() &&
            Date.now() - (this.lastSpotResubAt.get(p.key) ?? 0) > SPOT_RESUB_COOLDOWN_MS;

        if (stale) {
            this.logger.warn(
                `Live price for ${p.key} stale for ${Math.round(tickAge / 60_000)} min — tearing down and re-subscribing`,
            );
            this.activity.push(
                'warn',
                `⚠ Live price for ${p.key} stale for ${Math.round(tickAge / 60_000)} min — re-subscribing to prices`,
            );
            // ต้อง unsubscribe ก่อน ไม่งั้น server ตอบ ALREADY_SUBSCRIBED แล้วราคาก็ยังค้าง
            try {
                await this.ctraderService.unsubscribeSpots(symbolId, 'gold', true);
            } catch {
                /* ไม่เป็นไร สมัครใหม่ต่อได้ */
            }
            this.spotSubscribed.set(p.key, false);
        }
        if (this.spotSubscribed.get(p.key)) return;

        this.lastSpotResubAt.set(p.key, Date.now());
        try {
            await this.ctraderService.subscribeSpots(symbolId, 'gold');
            this.spotSubscribed.set(p.key, true);
            this.spotSymbolId.set(p.key, symbolId);
            this.activity.push('ok', `Subscribed to live ${p.key} prices from cTrader`);
        } catch (e) {
            // already subscribed by the klines gateway = fine, ticks still arrive
            if (/ALREADY/i.test((e as { errorCode?: string } | null)?.errorCode ?? errorMessage(e))) {
                this.spotSubscribed.set(p.key, true);
                this.spotSymbolId.set(p.key, symbolId);
            }
        }
    }

    onModuleInit() {
        this.restoreOverrides();
        // AI call counts survive a restart (the monthly cap would mean nothing otherwise)
        this.goldGeminiService.attachStore?.(path.join(path.dirname(this.settingsFile), 'ai-usage.json'));
        this.settingsLoaded = true;
        this.restoreDayState();
        this.restoreTally();
        let resumed = this.restoreLoopState();
        // a change of the cTrader account in the app: the loop starts by hand only, whatever the above decided
        const heldForAccount = this.loopHeldForAccount();
        if (heldForAccount) {
            this.runtimeEnabled = false;
            resumed = false;
        }
        // what was decided about the loop and why, every start: the owner can read it in the System log
        const resumeLine = heldForAccount ?? this.resumeLine(resumed);
        this.logger.log(resumeLine);
        this.activity.push(resumed ? 'warn' : 'info', resumeLine);
        if (resumed) {
            const what = `${this.enabledModes().join(', ')} on ${this.enabledInstruments()
                .map((p) => p.key)
                .join(', ')}`;
            this.logger.warn(`Loop resumed after a restart (GOLD_RESUME_LOOP): ${what}`);
            this.activity.push(
                'warn',
                `▶️ Loop resumed after a restart: it was running when the service stopped (${what})`,
            );
            void this.telegramService
                .notifyOrderSuccess(`▶️ Loop resumed after a restart (${this.esc(what)})`)
                .catch((e) => this.logger.warn(`could not send the resume notice: ${errorMessage(e)}`));
        }
        this.logger.log(
            this.isEnabled()
                ? `Gold automate enabled for modes: ${this.enabledModes().join(', ')}`
                : 'Gold automate disabled (start via POST /gold/automate or GOLD_AUTOMATE_ENABLED=true)',
        );
        // timer always runs; tick() checks isEnabled() so the loop can be
        // started/stopped at runtime from the dashboard. 5s cadence so the
        // dashboard always has fresh activity to show.
        this.timer = setInterval(() => {
            this.tick().catch((e) => {
                this.logger.error(errorMessage(e));
                this.activity.push('error', `tick error: ${errorMessage(e)}`);
            });
        }, 5_000);
        this.activity.push('info', 'Gold service started — waiting for signals');
        // what the trade review is set to, in the log and in the activity feed: enabled or not, and with or without the AI
        this.logger.log(this.reviewSettingLine());
        this.activity.push('info', this.reviewSettingLine());
        // breakeven manager runs regardless of the loop switch — protects any
        // open GOLD_AI position (research: gold retraces hard; lock at +1R)
        this.beTimer = setInterval(() => {
            this.manageOpenPositions().catch((e) => this.logger.error(errorMessage(e)));
        }, 60_000);
    }

    // ---------- AI assist ----------

    /**
     * escape ข้อความที่มาจาก AI/ข่าว ก่อนส่งเข้า Telegram (parse_mode=HTML)
     * ตัว < > & ที่หลุดไปจะทำให้ Telegram ปฏิเสธทั้งข้อความ = ออเดอร์จริงยิงไปแล้ว
     * แต่ไม่มีใครได้รับแจ้งเตือน
     */
    private esc(v: unknown): string {
        // eslint-disable-next-line @typescript-eslint/no-base-to-string -- AI fields are strings/numbers; anything else is printed as-is on purpose
        return String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    /** ห่อคำตอบ AI ให้อ่านออก — ใช้ทั้งใน Telegram และส่งขึ้นหน้าเว็บ */
    private assistLines(d: GoldDecision): string[] {
        const ai = (d as any).ai_assist as GoldAiAssist | undefined;
        if (!ai) return [];
        const mark =
            ai.verdict === 'CONFIRM'
                ? '✅ AI confirmed the original levels'
                : ai.verdict === 'ADJUST'
                  ? '✏️ AI adjusted the levels'
                  : '🛑 AI vetoed this trade';
        return [
            '',
            `🤖 <b>${mark}</b> (confidence ${ai.confidence}/10)`,
            ai.reason ? `• Reason: ${this.esc(ai.reason)}` : '',
            ai.key_levels ? `• Key levels: ${this.esc(ai.key_levels)}` : '',
            ai.risk_note ? `• ⚠ Risk: ${this.esc(ai.risk_note)}` : '',
            (ai as any).news_risk ? `• 📰 News/calendar: ${this.esc((ai as any).news_risk)}` : '',
            (ai as any).invalidation ? `• ❌ Invalidated if: ${this.esc((ai as any).invalidation)}` : '',
        ].filter(Boolean);
    }

    /** เปิด AI ช่วยหาจุดเข้าอยู่ไหม — สวิตช์จาก dashboard ทับค่า env GOLD_AI_ASSIST */
    /**
     * โหมด AI: off = ไม่ใช้ · assist = ตรวจไม้ที่ TA หามา (ลดความเสี่ยงได้อย่างเดียว)
     * · lead = assist + ถ้า TA ไม่เจอ setup ให้ AI หาไม้เอง (ผ่านด่านเข้มกว่า + ขนาดไม้ไม่เกินครึ่ง)
     * รองรับ GOLD_AI_ASSIST=true แบบเดิม = assist
     */
    aiMode(): AiMode {
        const raw = this.cfg('GOLD_AI_MODE', '').toLowerCase();
        const mode: AiMode = (AI_MODES as readonly string[]).includes(raw)
            ? (raw as AiMode)
            : this.cfg('GOLD_AI_ASSIST', 'false').toLowerCase() === 'true'
              ? 'assist'
              : 'off';
        if (mode === 'off') return 'off';
        const claude = mode === 'ai_only' && this.aiProvider() === 'claude';
        const hasKey = claude ? (this.goldAiService?.hasKey ?? false) : this.goldGeminiService.config.has_key;
        if (!hasKey) {
            const key = claude ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY';
            if (!this.assistKeyWarned) {
                this.assistKeyWarned = true;
                this.logger.warn(`AI mode=${mode} but ${key} is not set — falling back to TA only`);
                this.activity.push('warn', `AI mode is ${mode} but ${key} is not set — the bot is using TA only`);
            }
            return 'off';
        }
        return mode;
    }

    /** which vendor answers the AI-only mode (assist/lead are Gemini only) */
    aiProvider(): AiProvider {
        return this.cfg('GOLD_AI_PROVIDER', 'gemini').toLowerCase() === 'claude' ? 'claude' : 'gemini';
    }

    /** ta = rule-based analysis (with optional Gemini layers) · ai = Claude reads the data and decides alone */
    engine(): 'ta' | 'ai' {
        if (this.aiMode() === 'ai_only' && this.aiProvider() === 'claude') return 'ai';
        return (this.configService?.get<string>('GOLD_ENGINE', 'ta') ?? 'ta').toLowerCase() === 'ai' ? 'ai' : 'ta';
    }

    aiStrictness(): AiStrictness {
        const v = this.cfg('GOLD_AI_STRICTNESS', 'normal').toLowerCase();
        return (AI_STRICTNESS_LEVELS as readonly string[]).includes(v) ? (v as AiStrictness) : 'normal';
    }

    aiAssistEnabled(): boolean {
        return this.aiMode() !== 'off';
    }
    private assistKeyWarned = false;
    private aiQuotaWarnedDay = new Set<string>();

    /**
     * เอาความเห็น AI มาทับไม้ของ TA แบบมีกรอบ
     *
     * AI ขัดระดับได้ แต่ห้ามเปลี่ยนไม้เป็นคนละไม้ — ด่านที่กันไว้:
     *   - ขยับ entry เกิน 0.6% = ปฏิเสธ ใช้ของ TA (ถือว่าเป็นคนละไม้)
     *   - SL ต้องอยู่ฝั่งถูกต้องของ entry ตามทิศ ไม่งั้นใช้ของ TA
     *   - R:R หลังขยับต่ำกว่าขั้นต่ำ = ไม่เข้า
     *   - ขนาดไม้เอาค่าที่ "เล็กกว่า" ระหว่าง TA กับ AI เสมอ (AI เพิ่มไม้ไม่ได้)
     */
    /**
     * @param p ตราสารของไม้นี้ — ใช้หาราคาตลาดปัจจุบันที่ถูกต้องเทียบ entry ที่ AI ขยับมา
     *   ไม่ส่งมา = ใช้ตัว active ปัจจุบัน (พฤติกรรมเดิม ก่อนรองรับหลายตราสารพร้อมกัน)
     *   ต้องส่งมาชัดเจนเมื่อ loop วนหลายตราสาร ไม่งั้นจะเทียบราคาข้ามตราสารกันเอง
     *   (เช่นกำลังตรวจไม้ EURUSD แต่ this.profile ดันเป็น XAUUSD เพราะ active ถูกตั้งไว้ที่อื่น)
     */
    private applyAssist(
        ta: GoldDecision,
        ai: GoldAiAssist | null,
        rrMin: number,
        p: InstrumentProfile = this.profile,
    ): GoldDecision {
        if (!ai) return ta;
        const d: GoldDecision = { ...ta, ai_assist: ai };
        if (isRangeBreak(ta.playbook_ref)) return this.applyAssistToRangeBreak(ta, ai, d);

        if (ai.verdict === 'VETO') {
            return {
                ...d,
                order_type: 'NO_TRADE',
                entry: null,
                sl: null,
                tp1: null,
                tp2: null,
                rr_tp1: null,
                reason: `AI veto: ${ai.reason || 'no reason given'}`,
            };
        }

        const minAi = STRICTNESS_MIN_AI_CONFIDENCE[this.aiStrictness()];
        if (minAi != null && (ai.confidence ?? 0) < minAi) {
            return {
                ...d,
                order_type: 'NO_TRADE',
                entry: null,
                sl: null,
                tp1: null,
                tp2: null,
                rr_tp1: null,
                reason: `AI confidence ${ai.confidence ?? 0}/10 is below the ${this.aiStrictness()} strictness threshold ${minAi} — no trade`,
            };
        }

        const isBuy = ta.order_type.startsWith('BUY');
        const entry = ai.entry ?? ta.entry;
        const sl = ai.sl ?? ta.sl;
        const tp1 = ai.tp1 ?? ta.tp1;
        const tp2 = ai.tp2 ?? ta.tp2;

        // ขนาดไม้: หยิบตัวที่เล็กกว่าเสมอ
        const rank: Record<GoldSize, number> = { quarter: 0, half: 1, full: 2 };
        const size: GoldSize = rank[ai.size] < rank[ta.size] ? ai.size : ta.size;
        // confidence: หยิบตัวที่ต่ำกว่าเสมอ (AI ลดได้ เพิ่มไม่ได้) — ต้องคิดตรงนี้คู่กับ size
        // เพราะทุกทางที่ return ก่อนถึงท้ายฟังก์ชัน (ขยับไกลเกิน / SL ผิดฝั่ง / SL แคบ-กว้างเกิน /
        // ไม่มีราคาสด) เดิมส่งแต่ size ไป = "AI บอกว่าไม้นี้น่ากลัวกว่าที่ TA คิด" หายไปเฉย ๆ
        // ทั้งที่เป็นข้อมูลลดความเสี่ยง ซึ่งต้องเก็บไว้เสมอตามกฎของระบบ
        const conf = ai.confidence != null ? Math.min(ta.confidence, ai.confidence) : ta.confidence;

        // ระดับไม่ครบ = ไม่ต้องขยับ
        if (entry == null || sl == null || tp1 == null || ta.entry == null) {
            return { ...d, size, confidence: conf };
        }
        // ขยับไกลเกิน = คนละไม้
        // เพดานต้องผูกกับ "ระยะ SL ของไม้นั้น" ไม่ใช่ % ของราคา — 0.6% ของทอง $4,350 = $26
        // ซึ่งกว้างกว่า SL ของ scalp ($6) ถึง 4 เท่า ด่านนี้จึงแทบไม่เคยทำงาน
        const taRiskForDrift = ta.entry != null && ta.sl != null ? Math.abs(ta.entry - ta.sl) : 0;
        const driftAbs = Math.abs(entry - ta.entry);
        const driftCap =
            taRiskForDrift > 0
                ? Math.min(taRiskForDrift * 0.5, ta.entry * 0.006) // half the SL distance and at most 0.6%
                : ta.entry * 0.006;
        if (driftAbs > driftCap) {
            this.logger.warn(
                `[AI] entry moved ${driftAbs.toFixed(2)}, above the cap ${driftCap.toFixed(2)} ` +
                    `(half the SL distance ${taRiskForDrift.toFixed(2)}) — using the TA levels instead`,
            );
            return { ...d, size, confidence: conf };
        }
        // SL ผิดฝั่ง = ใช้ของ TA
        if ((isBuy && sl >= entry) || (!isBuy && sl <= entry)) {
            this.logger.warn('[AI] SL is on the wrong side of entry — using the TA levels instead');
            return { ...d, size, confidence: conf };
        }
        // R:R หลังขยับต้องยังคุ้ม — only when the AI moved a level: the TA levels already passed this
        // check before their prices were rounded, and recomputing it from the rounded prices gave
        // 1.79/1.80 < 1.8 on CONFIRMed trades (9 of 31 range breaks in the 10–12 Nov replay). A moved
        // level gets a 1% allowance for the same price rounding.
        const risk = Math.abs(entry - sl);
        const rr = risk > 0 ? Math.abs(tp1 - entry) / risk : 0;
        const levelsMoved = entry !== ta.entry || sl !== ta.sl || tp1 !== ta.tp1;
        if (levelsMoved && rr < rrMin * 0.99) {
            return {
                ...d,
                order_type: 'NO_TRADE',
                entry: null,
                sl: null,
                tp1: null,
                tp2: null,
                rr_tp1: null,
                reason: `After the AI adjustment R:R is ${rr.toFixed(2)}, below the minimum ${rrMin} — no trade`,
            };
        }

        // SL ต้องไม่แคบกว่าของ TA เกินครึ่ง — sizing แบบ risk คำนวณ lot จาก 1/ระยะ SL
        // AI บีบ SL แคบ = lot พองทวีคูณจนชน GOLD_MAX_LOT ทั้งที่ "เสี่ยงเท่าเดิม" บนกระดาษ
        const taRisk = ta.entry != null && ta.sl != null ? Math.abs(ta.entry - ta.sl) : 0;
        if (taRisk > 0 && risk < taRisk * 0.5) {
            this.logger.warn(
                `[AI] SL tightened from ${taRisk.toFixed(2)} to ${risk.toFixed(2)} (< half of TA) — using the TA levels instead`,
            );
            return { ...d, size, confidence: conf };
        }
        // ...และต้องไม่ถ่าง SL เกิน 2 เท่าของ TA ด้วย (เดิมคุมแค่ฝั่งแคบ)
        // ถ่าง SL = ระยะขาดทุนต่อไม้ยาวขึ้นจริง ๆ แม้ lot จะเล็กลงตามสูตร risk
        // applyProposal คุมสองฝั่งด้วย ATR อยู่แล้ว ทางนี้ซึ่งใช้บ่อยกว่ากลับไม่มีเพดานบน
        if (taRisk > 0 && risk > taRisk * 2) {
            this.logger.warn(
                `[AI] SL widened from ${taRisk.toFixed(2)} to ${risk.toFixed(2)} (> 2x TA) — using the TA levels instead`,
            );
            return { ...d, size, confidence: conf };
        }
        // entry ที่ขยับต้องยังอยู่ถูกฝั่งของราคาตลาดตามชนิดออเดอร์
        // (BUY_LIMIT ต้องต่ำกว่าตลาด · BUY_STOP ต้องสูงกว่า — ไม่งั้น broker ปฏิเสธหรือกลายเป็นไม้คนละแบบ)
        // ใช้ราคาของตราสาร p (ไม้นี้จริง ๆ) ไม่ใช่ตัว active เฉย ๆ — กันเทียบราคาข้ามตราสาร
        // ไม่มีราคาสด / ราคาค้างเกิน STALE_TICK_MS = ตรวจฝั่งไม่ได้จริง
        // เดิม "ข้ามด่านไปเลย" = ด่านปิดตัวเองเงียบ ๆ ตอนที่ feed ตาย ซึ่งเป็นตอนที่ต้องการมันที่สุด
        // ตอนนี้ตรวจไม่ได้ = ไม่รับระดับใหม่ของ AI ใช้ของ TA แทน (ยังเทรดต่อ ไม่ได้หยุดระบบ)
        const tk = this.getLastTick(p);
        const tickAge = tk ? Date.now() - tk.at : Infinity;
        if (!tk || tickAge > STALE_TICK_MS) {
            this.logger.warn(
                `[AI] no reliable live price for ${p.key} (${tk ? Math.round(tickAge / 1000) + ' s' : 'no tick'}) ` +
                    '— cannot check the order side, using the TA levels instead',
            );
            return { ...d, size, confidence: conf };
        }
        const mkt = isBuy ? tk.ask : tk.bid;
        {
            const wantBelow = ta.order_type === 'BUY_LIMIT' || ta.order_type === 'SELL_STOP';
            const ok = wantBelow ? entry < mkt : entry > mkt;
            if (!ok) {
                this.logger.warn(
                    `[AI] entry ${entry} is on the wrong side of the market price ${mkt} for ${ta.order_type} — using the TA levels instead`,
                );
                return { ...d, size, confidence: conf };
            }
        }

        const moved = entry !== ta.entry || sl !== ta.sl || tp1 !== ta.tp1;
        // confidence: AI "ลดได้ เพิ่มไม่ได้" — ไม่งั้น AI จะเป็นคนพาไม้ข้ามด่าน
        // GOLD_MIN_CONFIDENCE เองซึ่งเป็นด่านสุดท้ายก่อนยิงจริง
        return {
            ...d,
            entry,
            sl,
            tp1,
            tp2,
            size,
            rr_tp1: Number(rr.toFixed(2)),
            confidence: conf,
            reason: moved ? `${ta.reason} | AI adjusted levels: ${ai.reason}` : `${ta.reason} | AI confirmed`,
        };
    }

    /**
     * The AI's answer on a range break (scalp #2 / intraday #2). The measured levels stand whatever the
     * AI says; it is dropped only for a hard veto (a major release in its horizon, broken data). Any
     * other doubt — a veto for another reason, or confidence below the strictness or global minimum —
     * makes the position smaller (half; quarter at very strict / maximum) instead of cancelling it.
     * The TA confidence is kept, so the AI's doubt shows in the size, not as a skipped trade.
     * Replay of the live answers 10–12 Nov: docs/breakout-entry.md.
     */
    private applyAssistToRangeBreak(ta: GoldDecision, ai: GoldAiAssist, d: GoldDecision): GoldDecision {
        if (ai.verdict === 'VETO' && RANGE_BREAK_HARD_VETO.includes(ai.veto_reason ?? 'other')) {
            return {
                ...d,
                order_type: 'NO_TRADE',
                entry: null,
                sl: null,
                tp1: null,
                tp2: null,
                rr_tp1: null,
                reason: `AI veto (${ai.veto_reason}): ${ai.reason || 'no reason given'}`,
            };
        }
        const strictness = this.aiStrictness();
        const minAi = STRICTNESS_MIN_AI_CONFIDENCE[strictness] ?? 0;
        const minConf = parseInt(this.cfg('GOLD_MIN_CONFIDENCE', '7'), 10);
        const aiConf = ai.confidence ?? 0;
        const doubt = ai.verdict === 'VETO' || aiConf < Math.max(minAi, minConf);
        const rank: Record<GoldSize, number> = { quarter: 0, half: 1, full: 2 };
        let size: GoldSize = rank[ai.size] < rank[ta.size] ? ai.size : ta.size;
        const cap = RANGE_BREAK_DOUBT_SIZE[strictness];
        if (doubt && rank[cap] < rank[size]) size = cap;
        const why =
            ai.verdict === 'VETO'
                ? `AI veto (${ai.veto_reason ?? 'other'}) is not a cancel reason for a range break`
                : `AI confidence ${aiConf}/10`;
        const note = doubt ? ` | ${why} → ${size} size` : ` | AI confirmed (${aiConf}/10)`;
        return { ...d, size, confidence: ta.confidence, reason: `${ta.reason}${note}` };
    }

    /**
     * แปลง "ไม้ที่ AI หามาเอง" (โหมด lead) เป็น GoldDecision — หรือคืน NO_TRADE ถ้าไม่ผ่านด่าน
     *
     * ไม้นี้ไม่มี TA ยืนยัน จึงต้องเข้มกว่า assist ทุกทาง:
     *   - ขนาดไม้ไม่เกินครึ่ง (และไม่เกิน sizeCap ที่ตัวคุมความเสี่ยงสั่งมา)
     *   - confidence ไม่เกินเพดานที่ TA ทำได้ (8) เพื่อให้เจอด่าน GOLD_MIN_CONFIDENCE เท่าเทียมกัน
     *   - ต้องอ้าง playbook · R:R ต้องถึงขั้นต่ำของโหมด · SL/TP ต้องถูกฝั่ง
     *   - SL ต้องกว้างพอไม่ให้ไส้เทียนเขี่ย และไม่กว้างเกินจนเสี่ยงเกินงบ (ATR เป็นเกณฑ์)
     *   - entry ต้องถูกฝั่งของราคาตลาดตามชนิดออเดอร์ (ไม่งั้น broker ปฏิเสธ/กลายเป็นไม้คนละแบบ)
     * ผ่านแล้วยังต้องไปเจอด่านเดิมทั้งหมดต่อ (validateDecision → min confidence → risk budget)
     */
    private applyProposal(
        pr: GoldAiProposal | null,
        rrMin: number,
        sizeCap: GoldSize | null,
        p: InstrumentProfile,
        series: Record<string, EnrichedBar[]> | null,
        mode: GoldMode,
        origin: 'lead' | 'ai_only' = 'lead',
    ): GoldDecision {
        const no = (reason: string): GoldDecision => ({
            order_type: 'NO_TRADE',
            entry: null,
            sl: null,
            tp1: null,
            tp2: null,
            rr_tp1: null,
            confidence: 0,
            size: 'quarter',
            valid_until_utc: null,
            invalidation: '',
            playbook_ref: '',
            reason,
            analysis_summary: reason,
        });

        if (!pr)
            return no(`AI (${origin === 'ai_only' ? 'AI only' : 'lead'} mode) did not answer this round — no trade`);
        if (pr.action !== 'TRADE') {
            return no(`AI found no setup: ${pr.reason || 'no reason given'}`);
        }
        const minAi = STRICTNESS_MIN_AI_CONFIDENCE[this.aiStrictness()];
        if (minAi != null && pr.confidence < minAi) {
            return no(
                `AI confidence ${pr.confidence}/10 is below the ${this.aiStrictness()} strictness threshold ${minAi} — no trade`,
            );
        }
        if (pr.entry == null || pr.sl == null || pr.tp1 == null)
            return no('AI proposed a trade but the price levels are incomplete');
        // the AI answers with free decimals; orders carry prices at the symbol's digits
        const entry = roundPrice(p, pr.entry);
        const sl = roundPrice(p, pr.sl);
        const tp1 = roundPrice(p, pr.tp1);

        const isBuy = pr.order_type.startsWith('BUY');
        if ((isBuy && sl >= entry) || (!isBuy && sl <= entry)) {
            return no(`AI proposed ${pr.order_type} but SL is on the wrong side of entry — trade dropped`);
        }
        if ((isBuy && tp1 <= entry) || (!isBuy && tp1 >= entry)) {
            return no(`AI proposed ${pr.order_type} but TP1 is on the wrong side of entry — trade dropped`);
        }

        const risk = Math.abs(entry - sl);
        const rr = risk > 0 ? Math.abs(tp1 - entry) / risk : 0;
        if (rr < rrMin)
            return no(`AI proposed a trade with R:R ${rr.toFixed(2)}, below the minimum ${rrMin} — no trade`);

        // SL ต้องสมเหตุผลเทียบความผันผวนจริง: แคบไปโดนไส้เทียนเขี่ย · กว้างไปเสี่ยงเกินงบ
        const atr = this.execAtr(p, mode, series);
        if (atr && atr > 0) {
            if (risk < atr * 0.3) {
                return no(
                    `AI placed a tight SL ${fmtPrice(p, risk)} (< 0.3×ATR ${fmtPrice(p, atr)}) — wicks will surely tag it, trade dropped`,
                );
            }
            // the widest stop the playbook itself asks for, plus headroom, in ATRs of the execution TF:
            // scalp #2 = 4×ATR(5m) beyond the edge · intraday #2 = 1.5×ATR(1h) ≈ 3×ATR(15m)
            const maxAtr = mode === 'scalp' ? 6 : mode === 'intraday' ? 4.5 : 3;
            if (risk > atr * maxAtr) {
                return no(
                    `AI placed a wide SL ${fmtPrice(p, risk)} (> ${maxAtr}×ATR ${fmtPrice(p, atr)}) — not worth the risk, trade dropped`,
                );
            }
        }

        // entry ต้องถูกฝั่งของราคาตลาดตามชนิดออเดอร์ — ราคาของตราสาร p นี้ ไม่ใช่ตัว active
        // ไม่มีราคาสด/ค้าง = ตรวจฝั่งไม่ได้ · ไม้นี้ AI หาเองล้วน (ไม่มี TA ยืนยัน) จึงทิ้งไปเลย
        const tk = this.getLastTick(p);
        const tickAge = tk ? Date.now() - tk.at : Infinity;
        if (!tk || tickAge > STALE_TICK_MS) {
            return no(
                `No reliable live price for ${p.key} (${tk ? Math.round(tickAge / 1000) + ' s' : 'no tick'}) — cannot check the order side, trade dropped`,
            );
        }
        {
            const mkt = isBuy ? tk.ask : tk.bid;
            const wantBelow = pr.order_type === 'BUY_LIMIT' || pr.order_type === 'SELL_STOP';
            if (wantBelow ? entry >= mkt : entry <= mkt) {
                return no(
                    `AI proposed ${pr.order_type} at ${fmtPrice(p, entry)}, on the wrong side of the market price ${fmtPrice(p, mkt)} — trade dropped`,
                );
            }
        }

        // ขนาดไม้: ไม่มี TA ยืนยัน = ไม่เกินครึ่ง และเคารพ sizeCap ที่สั่งมา
        const rank: Record<GoldSize, number> = { quarter: 0, half: 1, full: 2 };
        let size: GoldSize = rank[pr.size] > rank.half ? 'half' : pr.size;
        if (sizeCap && rank[sizeCap] < rank[size]) size = sizeCap;

        const cfgMode = MODE_CFG[mode];
        return {
            order_type: pr.order_type,
            entry,
            sl,
            tp1,
            tp2: pr.tp2 == null ? pr.tp2 : roundPrice(p, pr.tp2),
            rr_tp1: Number(rr.toFixed(2)),
            // เทียบเท่าเพดานของ TA เพื่อให้ผ่านด่าน min_confidence ด้วยมาตรฐานเดียวกัน
            confidence: Math.min(TA_MAX_CONFIDENCE, pr.confidence),
            size,
            valid_until_utc: new Date(Date.now() + (cfgMode?.periodMin ?? 60) * 60_000 * 3).toISOString(),
            invalidation: pr.invalidation || '',
            playbook_ref: pr.playbook_ref,
            reason: `${origin === 'ai_only' ? 'AI only' : 'AI found the trade (lead)'}: ${pr.reason}`,
            analysis_summary: [
                origin === 'ai_only'
                    ? '🤖 AI-only mode: this trade was found by the AI'
                    : '🤖 This trade comes from the AI, not TA (TA found no setup this round)',
                `playbook: ${pr.playbook_ref}`,
                pr.key_levels ? `Key levels: ${pr.key_levels}` : '',
                pr.risk_note ? `Risk: ${pr.risk_note}` : '',
                pr.news_risk ? `News: ${pr.news_risk}` : '',
            ]
                .filter(Boolean)
                .join('\n'),
            ai_assist: pr as any,
        } as GoldDecision;
    }

    /** ATR14 ของ TF สั่งการในโหมดนั้น — ใช้ตรวจว่า SL ที่ AI วางสมเหตุผลไหม */
    private execAtr(p: InstrumentProfile, mode: GoldMode, series: Record<string, EnrichedBar[]> | null): number | null {
        if (!series) return null;
        for (const { tf } of p.modes[mode]?.sets?.filter((x) => x.symbol === p.key) ?? []) {
            const bars = series[seriesKey(p, tf)];
            const last = bars?.[bars.length - 1];
            if (last?.atr14 && Number.isFinite(last.atr14) && last.atr14 > 0) return last.atr14;
        }
        return null;
    }

    // ---------- runtime risk settings (แก้จาก dashboard ได้ ทับค่าใน env) ----------
    private overrides = new Map<string, string>();

    /**
     * ไฟล์จำค่าที่ตั้งจาก dashboard — ต้องมี ไม่งั้นค่าความปลอดภัยหายทุกครั้งที่รีสตาร์ท
     *
     * เดิม overrides อยู่ใน memory ล้วน รีสตาร์ตทีเด้งกลับไปค่าใน .env ซึ่ง "อันตรายกว่า"
     * มาก (เจอจริง 31 ส.ค.: risk $30 -> $1,500 = 50 เท่า · daily stop $100 -> $4,000
     * · ไม้ค้าง 1 -> 20) โดยไม่มีอะไรเตือนเลย — ค่าที่ผู้ใช้ตั้งไว้เพื่อกันเจ๊งหายเงียบ ๆ
     * แล้วบอทเดินต่อด้วยเพดานที่หลวมกว่าหลายสิบเท่า
     *
     * เก็บเป็นไฟล์ ไม่ใช่ Mongo เพราะ Mongo ล่มแล้วทั้งแอปไม่ขึ้น (เจอมาแล้ว)
     * ค่าความปลอดภัยต้องไม่ผูกกับบริการที่ล้มได้
     */
    private get settingsFile(): string {
        return path.resolve(this.configService.get<string>('GOLD_SETTINGS_FILE', './data/runtime-settings.json'));
    }

    private persistOverrides() {
        demoContext.assertNotDemo('Saving settings');
        try {
            const f = this.settingsFile;
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(f, JSON.stringify(Object.fromEntries(this.overrides), null, 2));
        } catch (e) {
            this.logger.error(`Failed to save settings (${errorMessage(e)}) — they will be lost on restart`);
        }
    }

    /**
     * Today's trade memory: first range-break signals, breakouts placed and scalps counted. These decide
     * whether a signal may trade, and they used to live in memory only: a restart during the London
     * session forgot them, and the next round could enter the same break a second time. They are
     * written next to the settings file on every change and read back at start-up (entries of an
     * earlier UTC day are dropped). A file, not Mongo, for the same reason as the settings.
     */
    private get dayStateFile(): string {
        return path.join(path.dirname(this.settingsFile), 'day-state.json');
    }

    /** set once the start-up restore has run: a service built outside the app (unit tests) never writes */
    private dayStateLoaded = false;
    /** the same for the saved settings: set once restoreOverrides() has run at start-up */
    private settingsLoaded = false;

    private persistDayState() {
        if (!this.dayStateLoaded || demoContext.active) return;
        try {
            const f = this.dayStateFile;
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(
                f,
                JSON.stringify(
                    {
                        // which account the memory is of, unless it is the account of the environment
                        ...(this.accountScope() ? { account: this.accountScope() } : {}),
                        breakout_signalled: Object.fromEntries(this.breakoutSignalled),
                        breakout_done: Object.fromEntries(this.breakoutDone),
                        scalp_count: Object.fromEntries(this.scalpCount),
                    },
                    null,
                    2,
                ),
            );
        } catch (e) {
            this.logger.error(
                `Failed to save today's trade memory (${errorMessage(e)}) — a restart today may repeat a breakout entry`,
            );
        }
    }

    private restoreDayState() {
        try {
            const f = this.dayStateFile;
            if (fs.existsSync(f)) {
                const raw = JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, unknown> | null;
                // the memory of another account says nothing about what this one has traded today
                if (this.otherAccount(raw?.account)) {
                    this.logger.log("Today's trade memory belongs to another cTrader account: starting an empty one");
                    this.dayStateLoaded = true;
                    return;
                }
                const today = new Date().toISOString().slice(0, 10);
                const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
                // the UTC day of the Asian range, or "<session>@<end of its range>": such a range
                // ended at most a few hours ago and may lie in yesterday's UTC date
                const current = (v: unknown): v is string =>
                    v === today ||
                    (typeof v === 'string' &&
                        /^[a-z-]+@\d{4}-\d{2}-\d{2}/.test(v) &&
                        [today, yesterday].includes(v.slice(v.indexOf('@') + 1, v.indexOf('@') + 11)));
                const entries = (v: unknown): Array<[string, unknown]> =>
                    v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : [];
                for (const [k, v] of entries(raw?.breakout_signalled)) {
                    const e = v as { day?: unknown; at?: unknown } | null;
                    if (current(e?.day) && typeof e?.at === 'string' && /^\d{2}:\d{2}$/.test(e.at))
                        this.breakoutSignalled.set(k, { day: e.day, at: e.at });
                }
                for (const [k, v] of entries(raw?.breakout_done)) {
                    if (current(v)) this.breakoutDone.set(k, v);
                }
                for (const [k, v] of entries(raw?.scalp_count)) {
                    const e = v as { day?: unknown; count?: unknown } | null;
                    if (e?.day === today && typeof e.count === 'number' && Number.isInteger(e.count) && e.count >= 0)
                        this.scalpCount.set(k, { day: today, count: e.count });
                }
                if (this.breakoutSignalled.size || this.breakoutDone.size || this.scalpCount.size) {
                    this.logger.log(
                        `Restored today's trade memory: ${this.breakoutSignalled.size} first-break signals, ${this.breakoutDone.size} breakouts placed, scalps counted on ${this.scalpCount.size} instruments`,
                    );
                }
            }
        } catch (e) {
            this.logger.warn(`Could not read today's trade memory (${errorMessage(e)}) — starting with an empty one`);
        }
        this.dayStateLoaded = true;
    }

    private restoreOverrides() {
        try {
            const f = this.settingsFile;
            if (!fs.existsSync(f)) return;
            const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
            for (const [k, v] of Object.entries(raw)) {
                if (typeof v === 'string') this.overrides.set(k, v);
            }
            // ค่าของ Gemini อยู่คนละ service ต้องยิงข้ามไปด้วย ไม่งั้นคืนมาแต่ไม่มีผล
            for (const k of ['GOLD_AI_THINKING', 'GEMINI_MODEL', 'GOLD_AI_STRICTNESS']) {
                const v = this.overrides.get(k);
                if (v) this.goldGeminiService.setRuntime(k, v);
            }
            for (const k of ['GOLD_AI_THINKING', 'GOLD_CLAUDE_MODEL', 'GOLD_AI_STRICTNESS']) {
                const v = this.overrides.get(k);
                if (v) this.goldAiService?.setRuntime?.(k, v);
            }
            if (this.overrides.size) {
                const shown = [
                    'GOLD_RISK_USD_PER_TRADE',
                    'GOLD_DAILY_MAX_LOSS_USD',
                    'GOLD_MAX_OPEN_POSITIONS',
                    'GOLD_MAX_LOT',
                ]
                    .filter((k) => this.overrides.has(k))
                    .map((k) => `${k}=${this.overrides.get(k)}`);
                this.logger.log(
                    `Restored settings from ${f} (${this.overrides.size} values)${shown.length ? ' · ' + shown.join(' · ') : ''}`,
                );
            }
        } catch (e) {
            this.logger.error(`Failed to read saved settings (${errorMessage(e)}) — using .env values instead`);
        }
    }

    /** อ่าน config โดยเช็ค override จาก dashboard ก่อน แล้วค่อย fallback ไป env */
    private cfg(key: string, fallback: string): string {
        return this.overrides?.get(key) ?? this.configService?.get<string>(key, fallback) ?? fallback;
    }

    /**
     * As cfg(), but a key that is present and blank counts as missing. The rules added in December
     * 2026 (time exit, swap check, stale and unattended orders, wait cap) are on by default and need
     * no setting; a blank line copied from .env.example must not switch one of them off. To switch
     * one off, say so: "off", "0" or "false", as its comment in .env.example describes.
     */
    private cfgOr(key: string, fallback: string): string {
        const v = this.cfg(key, fallback).trim();
        return v === '' ? fallback : v;
    }

    /**
     * A setting of the web app alone: what was saved from the dashboard (after sign-in), kept in the
     * settings file with the others. The environment is not read for it, so there is no line to add
     * to .env and none there can change it. Nothing saved, or a blank = the fallback.
     */
    private saved(key: string, fallback: string): string {
        const v = (this.overrides?.get(key) ?? '').trim();
        return v === '' ? fallback : v;
    }

    getSettings() {
        return {
            risk_usd_per_trade: parseFloat(this.cfg('GOLD_RISK_USD_PER_TRADE', '1500')),
            daily_max_loss_usd: parseFloat(this.cfg('GOLD_DAILY_MAX_LOSS_USD', '4000')),
            max_open_positions: parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS', '20'), 10),
            max_open_positions_total: parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS_TOTAL', '0'), 10),
            // account floor: no new trade while the balance is below this (0 = off)
            min_balance_usd: this.minBalanceUsd(),
            // สถานะ daily stop ให้ dashboard แสดง (pnl มาจากแคช อาจเป็น null ถ้ายังไม่เคยอ่าน)
            daily_pnl: this.pnlCache?.value ?? null,
            daily_stop_reset_at: this.activeDailyStopReset()?.ts
                ? new Date(this.activeDailyStopReset()!.ts).toISOString()
                : null,
            scalp_max_per_day: parseInt(this.cfg('GOLD_SCALP_MAX_PER_DAY', '40'), 10),
            min_confidence: parseInt(this.cfg('GOLD_MIN_CONFIDENCE', '7'), 10),
            max_lot: this.maxLotFor(INSTRUMENTS['XAUUSD']),
            // เพดาน lot ที่มีผลจริงของทุกตราสาร — "1 lot" แต่ละตัวคนละขนาด ต้องดูแยก
            max_lot_by_instrument: Object.fromEntries(INSTRUMENT_KEYS.map((k) => [k, this.maxLotFor(INSTRUMENTS[k])])),
            loss_cooldown_bars: parseInt(this.cfg('GOLD_LOSS_COOLDOWN_BARS', '3'), 10),
            sizing: this.cfg('GOLD_SIZING', 'risk'),
            // AI assist — ตัวช่วยหาจุดเข้า (เปิด/ปิดได้จากหน้า start loop)
            ai_assist: this.aiAssistEnabled(),
            ai_mode: this.aiMode(), // off | assist | lead | ai_only (effective: off when the key is missing)
            ai_mode_selected: this.aiModeSelected(),
            ai_provider: this.aiProvider(),
            ai_strictness: this.aiStrictness(),
            ai_strictness_min_confidence: STRICTNESS_MIN_AI_CONFIDENCE[this.aiStrictness()],
            claude: {
                model: this.goldAiService?.model,
                effort: this.goldAiService?.effort,
                has_key: this.goldAiService?.hasKey ?? false,
            },
            engine: this.engine(),
            risk_profile: this.riskProfileState(),
            // how orders are handled: exit shape and wait cap per mode, swap check, time exit, order clean-up
            rules: this.rulesState(),
            // trade review: the AI is asked about an open trade or a waiting order when a trigger fires
            trade_review: this.reviewState(),
            // the owner's switches on the review, each by itself: the moments reviewed, what a review
            // may do to a position, the AI confidence an answer needs, the room a moved stop keeps
            review_options: this.reviewOptions(),
            // modes whose waiting orders are cancelled once the mode's window has closed (none by default)
            cancel_at_window_close: this.cancelAtCloseModes(),
            // day trend: instruments whose intraday breaks are traded on the side of the daily trend only ("off" = none)
            day_trend: formatDayTrend(this.dayTrendRule()),
            // what applies when nothing is set (GOLD_DAY_TREND absent, blank or unreadable)
            day_trend_default: RULE_DEFAULTS.day_trend,
            ai_gate: this.aiGate(), // near_miss | always | setup_only
            ai_max_calls_per_day: this.aiCaps().day,
            ai_max_calls_per_month: this.aiCaps().month,
            ai_calls: this.goldGeminiService.usage(this.aiCaps().day, new Date(), this.aiCaps().month),
            ai: this.goldGeminiService.config,
            instrument: this.instrumentInfo(),
            overridden: [...this.overrides.keys()],
        };
    }

    /**
     * ตั้งค่าจาก dashboard — จำลงไฟล์ (GOLD_SETTINGS_FILE) คงอยู่ข้ามการรีสตาร์ท
     *
     * ทั้งหมดหรือไม่มีเลย: ตรวจทุกฟิลด์ลง `staged` ก่อน ถ้าฟิลด์ไหนผิดจะโยน DomainError
     * โดยยังไม่แตะค่าที่ใช้อยู่เลย (เดิมฟิลด์ที่ผ่านก่อนหน้าค้างอยู่ใน memory แต่ไม่ถูกบันทึก)
     * ผ่านครบแล้วจึง apply + persist ในขั้นเดียว
     */
    setSettings(body: Record<string, any>, opts: { riskProfile?: RiskProfileMarker } = {}) {
        demoContext.assertNotDemo('Changing settings');
        const map: Record<string, { key: string; min: number; max: number }> = {
            risk_usd_per_trade: { key: 'GOLD_RISK_USD_PER_TRADE', min: 1, max: 100_000 },
            daily_max_loss_usd: { key: 'GOLD_DAILY_MAX_LOSS_USD', min: 0, max: 1_000_000 },
            // 0 = no cap on one instrument
            max_open_positions: { key: 'GOLD_MAX_OPEN_POSITIONS', min: 0, max: 20 },
            // เพดานรวมทุกตราสารเวลาเปิดหลายตัวพร้อมกัน · 0 = ไม่จำกัด (ใช้แค่เพดานต่อตราสารข้างบน)
            max_open_positions_total: { key: 'GOLD_MAX_OPEN_POSITIONS_TOTAL', min: 0, max: 200 },
            scalp_max_per_day: { key: 'GOLD_SCALP_MAX_PER_DAY', min: 1, max: 50 },
            // เพดานที่ TA สร้างได้จริง = 8 (confBase สูงสุด 7 + โบนัสตัวประกอบ 1)
            // ตั้งเกินนี้ = ไม่มีไม้ไหนผ่านเลย บอทเงียบสนิทโดยไม่มีอะไรฟ้อง
            min_confidence: { key: 'GOLD_MIN_CONFIDENCE', min: 0, max: TA_MAX_CONFIDENCE },
            // จำนวนครั้งที่ยอมให้เรียก AI ต่อวัน · 0 = ไม่จำกัด · ชนเพดานแล้วสลับ TA ล้วนอัตโนมัติ
            ai_max_calls_per_day: { key: 'GOLD_AI_MAX_CALLS_PER_DAY', min: 0, max: 10_000 },
            // AI calls per UTC month · 0 = unlimited · when full the bot goes on with TA only until the next month
            ai_max_calls_per_month: { key: 'GOLD_AI_MAX_CALLS_PER_MONTH', min: 0, max: 1_000_000 },
            max_lot: { key: 'GOLD_MAX_LOT', min: 0.01, max: 100 },
            max_lot_xauusd: { key: 'GOLD_MAX_LOT_XAUUSD', min: 0.01, max: 100 },
            max_lot_eurusd: { key: 'GOLD_MAX_LOT_EURUSD', min: 0.01, max: 100 },
            max_lot_gbpusd: { key: 'GOLD_MAX_LOT_GBPUSD', min: 0.01, max: 100 },
            max_lot_usdjpy: { key: 'GOLD_MAX_LOT_USDJPY', min: 0.01, max: 100 },
            loss_cooldown_bars: { key: 'GOLD_LOSS_COOLDOWN_BARS', min: 0, max: 100 },
            // account floor: below this balance the loop opens nothing new · 0 = no floor
            min_balance_usd: { key: 'GOLD_MIN_BALANCE_USD', min: 0, max: 10_000_000 },
            // share of the stop distance the swap of a swing/position trade may cost · 0 = no check
            swap_max_cost_r: { key: 'GOLD_SWAP_MAX_COST_R', min: 0, max: 10 },
            // trade reviews a UTC day may spend · 0 = no cap a day (the month's AI call cap still applies)
            trade_review_max_per_day: { key: 'GOLD_TRADE_REVIEW_MAX_PER_DAY', min: 0, max: 1000 },
            // the AI's confidence (0-10) from which a review's answer is applied · 0 = any
            review_min_confidence: { key: 'GOLD_REVIEW_MIN_CONFIDENCE', min: 0, max: 10 },
            // how far a stop moved by a review stays from the price, in R
            review_min_stop_gap_r: {
                key: 'GOLD_REVIEW_MIN_STOP_GAP_R',
                min: REVIEW_LIMITS.minStopGapR,
                max: REVIEW_LIMITS.maxStopGapR,
            },
        };
        // minutes a setup may wait for its fill, per mode · 0 = no cap
        for (const mode of RULE_MODES) {
            map[`max_wait_min_${mode}`] = {
                key: `GOLD_MAX_WAIT_MIN_${mode.toUpperCase()}`,
                min: 0,
                max: MAX_WAIT_LIMIT_MIN,
            };
        }
        const given = (v: unknown) => v !== undefined && v !== null && v !== '';
        // ---- 1) validate only: nothing below may touch live state until every field has passed ----
        const staged = new Map<string, string>(); // override key → value (later fields win, e.g. ai_mode over ai_assist)
        const geminiRuntime = new Map<string, string>(); // values that must also be forwarded to goldGeminiService
        const claudeRuntime = new Map<string, string>(); // same for goldAiService (Claude engine)
        const logs: string[] = [];
        const applied: string[] = [];
        let leadOn = false;
        let modeChanged = false;

        // ai_assist เป็นสวิตช์ ไม่ใช่ตัวเลข — รับก่อนแล้วค่อยวนค่าที่เหลือ
        if (given(body.ai_assist)) {
            const on = body.ai_assist === true || String(body.ai_assist).toLowerCase() === 'true';
            if (on && !this.goldGeminiService.apiKey) {
                throw new DomainError('Cannot enable AI assist: GEMINI_API_KEY is not set in env');
            }
            staged.set('GOLD_AI_ASSIST', on ? 'true' : 'false');
            staged.set('GOLD_AI_MODE', on ? 'assist' : 'off');
            applied.push('ai_assist');
            logs.push(`AI assist ${on ? 'enabled' : 'disabled'} from dashboard`);
        }

        // ai_gate: รอบไหนควรถาม AI (ดู aiGate() ว่าแต่ละค่าหมายถึงอะไร)
        if (given(body.ai_gate)) {
            const g = String(body.ai_gate).toLowerCase();
            if (!['near_miss', 'always', 'setup_only'].includes(g)) {
                throw new DomainError('ai_gate must be near_miss | always | setup_only');
            }
            staged.set('GOLD_AI_GATE', g);
            applied.push(`ai_gate=${g}`);
            logs.push(`AI gate → ${g} from dashboard`);
        }

        // ระดับการคิดของ Gemini — ค่าตาม doc: minimal | low | medium | high (3.x รองรับครบ)
        // ต้องยิงเข้า goldGeminiService ด้วย เพราะ service นั้นอ่าน ConfigService คนละก้อนกับ overrides ที่นี่
        if (given(body.ai_thinking)) {
            const lv = String(body.ai_thinking).toLowerCase().trim();
            if (!['minimal', 'low', 'medium', 'high'].includes(lv)) {
                throw new DomainError('ai_thinking must be minimal | low | medium | high');
            }
            staged.set('GOLD_AI_THINKING', lv);
            geminiRuntime.set('GOLD_AI_THINKING', lv);
            claudeRuntime.set('GOLD_AI_THINKING', lv);
            applied.push(`ai_thinking=${lv}`);
            logs.push(`AI thinking level → ${lv} from dashboard`);
        }

        // รุ่น Gemini — รับเฉพาะชื่อที่ขึ้นต้น gemini- และเป็น 3.x ขึ้นไป (thinking_level รองรับครบ)
        if (given(body.ai_model)) {
            const m = String(body.ai_model).trim();
            if (/^claude-[a-z0-9.-]+$/i.test(m)) {
                if (!(this.goldAiService?.hasKey ?? false)) {
                    throw new DomainError('Cannot use a Claude model: ANTHROPIC_API_KEY is not set');
                }
                const mode = given(body.ai_mode) ? String(body.ai_mode).toLowerCase() : this.cfg('GOLD_AI_MODE', '');
                if (mode === 'assist' || mode === 'lead') {
                    throw new DomainError(
                        `Claude models work in AI-only mode only — the current AI mode is ${mode} (Gemini only)`,
                    );
                }
                staged.set('GOLD_AI_PROVIDER', 'claude');
                staged.set('GOLD_CLAUDE_MODEL', m);
                claudeRuntime.set('GOLD_CLAUDE_MODEL', m);
                applied.push(`ai_model=${m}`);
                logs.push(`Claude model → ${m} from the dashboard`);
            } else {
                const ver = parseFloat(m.replace(/^gemini-/, ''));
                if (!/^gemini-[a-z0-9.-]+$/i.test(m) || !Number.isFinite(ver) || ver < 3) {
                    throw new DomainError(
                        'ai_model must be a Gemini 3.x+ model (e.g. gemini-3.5-flash) or a Claude model (claude-...)',
                    );
                }
                staged.set('GOLD_AI_PROVIDER', 'gemini');
                staged.set('GEMINI_MODEL', m);
                geminiRuntime.set('GEMINI_MODEL', m);
                applied.push(`ai_model=${m}`);
                logs.push(`Gemini model → ${m} from the dashboard`);
            }
        }

        // ai_strictness: only ever tightens (see ai-strictness.ts)
        if (given(body.ai_strictness)) {
            const lv = String(body.ai_strictness).toLowerCase().trim();
            if (!(AI_STRICTNESS_LEVELS as readonly string[]).includes(lv)) {
                throw new DomainError(`ai_strictness must be ${AI_STRICTNESS_LEVELS.join(' | ')}`);
            }
            staged.set('GOLD_AI_STRICTNESS', lv);
            geminiRuntime.set('GOLD_AI_STRICTNESS', lv);
            claudeRuntime.set('GOLD_AI_STRICTNESS', lv);
            applied.push(`ai_strictness=${lv}`);
            logs.push(`AI strictness → ${lv} from the dashboard`);
        }

        // ai_mode: off | assist | lead — สวิตช์ละเอียดกว่า ai_assist (ถ้าส่งมาจะทับ)
        if (given(body.ai_mode)) {
            const m = String(body.ai_mode).toLowerCase();
            if (!(AI_MODES as readonly string[]).includes(m)) {
                throw new DomainError('ai_mode must be off | assist | lead | ai_only');
            }
            // the provider this request ends with: a model in the same body wins over the stored one
            const provider: AiProvider = given(body.ai_model)
                ? /^claude-/i.test(String(body.ai_model).trim())
                    ? 'claude'
                    : 'gemini'
                : this.aiProvider();
            if ((m === 'assist' || m === 'lead') && provider === 'claude') {
                throw new DomainError(
                    `AI mode ${m} works with Gemini models only — pick a Gemini model, or use ai_only for Claude`,
                );
            }
            if (m !== 'off' && provider === 'claude' && !(this.goldAiService?.hasKey ?? false)) {
                throw new DomainError(`Cannot enable AI mode ${m}: ANTHROPIC_API_KEY is not set`);
            }
            if (m !== 'off' && provider === 'gemini' && !this.goldGeminiService.apiKey) {
                throw new DomainError(`Cannot enable AI mode ${m}: GEMINI_API_KEY is not set`);
            }
            staged.set('GOLD_AI_MODE', m);
            staged.set('GOLD_AI_ASSIST', m === 'off' ? 'false' : 'true');
            modeChanged = true;
            leadOn = m === 'lead';
            applied.push(`ai_mode=${m}`);
            logs.push(`AI mode → ${m} from dashboard`);
        }

        // ---- how orders are handled: a risk profile sets all of these, each can also be set alone ----
        // exit shape of a mode: "rule" = the rule's own stop and target, or "<target>:<stop>"
        for (const mode of RULE_MODES) {
            const field = `exit_${mode}`;
            if (!given(body[field])) continue;
            const text = String(body[field]).trim().toLowerCase();
            if (text !== EXIT_RULE && !parseExitShape(text)) {
                throw new DomainError(
                    `${field} must be "${EXIT_RULE}" (the rule's own stop and target) or "<target>:<stop>" such as 0.5:2 (target 0.1–5, stop 0.5–4)`,
                );
            }
            staged.set(`GOLD_EXIT_${mode.toUpperCase()}`, text);
            applied.push(`${field}=${text}`);
        }
        // New York time at which a scalp position goes flat
        if (given(body.scalp_flat_et)) {
            const text = String(body.scalp_flat_et).trim().toLowerCase();
            if (text !== 'off' && parseFlatTime(text) == null) {
                throw new DomainError('scalp_flat_et must be "HH:MM" (New York time) or "off"');
            }
            staged.set('GOLD_SCALP_FLAT_ET', text);
            applied.push(`scalp_flat_et=${text}`);
        }
        // modes whose waiting order is cancelled once the rule stops proposing it: a list, or "off"
        if (given(body.cancel_stale)) {
            const raw: unknown[] = Array.isArray(body.cancel_stale)
                ? body.cancel_stale
                : String(body.cancel_stale).split(',');
            const list = raw.map((x) => String(x).trim().toLowerCase()).filter(Boolean);
            const none = list.length === 0 || (list.length === 1 && list[0] === 'off');
            const unknown = none ? undefined : list.find((m) => !(m in MODE_CFG));
            if (unknown !== undefined) {
                throw new DomainError(`cancel_stale must be a list of modes (${RULE_MODES.join(', ')}) or "off"`);
            }
            const value = none ? 'off' : RULE_MODES.filter((m) => list.includes(m)).join(',');
            staged.set('GOLD_CANCEL_STALE', value);
            applied.push(`cancel_stale=${value}`);
        }
        // trade review: off, advise (recorded, nothing changed) or act
        if (given(body.trade_review)) {
            const mode = parseReviewMode(String(body.trade_review));
            if (!mode) throw new DomainError('trade_review must be off, advise or act');
            staged.set('GOLD_TRADE_REVIEW', mode);
            applied.push(`trade_review=${mode}`);
        }
        // whether the review uses the AI; false = only what a measured record can answer is reviewed, with no AI call
        if (given(body.trade_review_ai)) {
            const text = String(body.trade_review_ai).toLowerCase();
            if (text !== 'true' && text !== 'false') {
                throw new DomainError('trade_review_ai must be true or false');
            }
            staged.set('GOLD_TRADE_REVIEW_AI', text);
            applied.push(`trade_review_ai=${text}`);
        }
        // the review's switches: lists of names, "all" or "none"
        const lists: Array<{ field: string; key: string; all: readonly string[]; none: string }> = [
            {
                field: 'review_position_moments',
                key: 'GOLD_REVIEW_POSITION_MOMENTS',
                all: POSITION_TRIGGERS,
                none: 'none',
            },
            { field: 'review_order_moments', key: 'GOLD_REVIEW_ORDER_MOMENTS', all: ORDER_TRIGGERS, none: 'none' },
            { field: 'review_actions', key: 'GOLD_REVIEW_ACTIONS', all: REVIEW_ACTIONS, none: 'none' },
            // modes whose waiting orders are cancelled once the mode's window has closed, or "off"
            { field: 'cancel_at_window_close', key: 'GOLD_CANCEL_AT_WINDOW_CLOSE', all: WINDOW_MODES, none: 'off' },
        ];
        for (const l of lists) {
            if (!given(body[l.field])) continue;
            const picked = pickNames(body[l.field], l.all);
            if (!picked) {
                throw new DomainError(`${l.field} must be a list of: ${l.all.join(', ')} (or "all", "${l.none}")`);
            }
            const value = storeNames(picked, l.all, l.none);
            staged.set(l.key, value);
            applied.push(`${l.field}=${value}`);
        }
        // day trend: "off", or instruments with a lookback in days ("XAUUSD=60")
        if (given(body.day_trend)) {
            const rule = parseDayTrend(body.day_trend);
            if (!rule) {
                throw new DomainError(
                    `day_trend must be "off" or a list like XAUUSD=60 (an instrument of the bot, ${DAY_TREND_DAYS.min}-${DAY_TREND_DAYS.max} days)`,
                );
            }
            const value = formatDayTrend(rule);
            staged.set('GOLD_DAY_TREND', value);
            applied.push(`day_trend=${value}`);
        }
        // waiting entry orders are cancelled once the loop has been off for five minutes
        if (given(body.cancel_on_stop)) {
            const text = String(body.cancel_on_stop).toLowerCase();
            if (text !== 'true' && text !== 'false') throw new DomainError('cancel_on_stop must be true or false');
            staged.set('GOLD_CANCEL_ON_STOP', text);
            applied.push(`cancel_on_stop=${text}`);
        }

        for (const [field, spec] of Object.entries(map)) {
            if (!given(body[field])) continue;
            const v = Number(body[field]);
            if (!isFinite(v) || v < spec.min || v > spec.max) {
                throw new DomainError(`${field} must be a number ${spec.min}–${spec.max}`);
            }
            staged.set(spec.key, String(v));
            applied.push(`${field}=${v}`);
        }

        // ---- 2) every field passed: apply and persist in one step ----
        if (opts.riskProfile) {
            staged.set('GOLD_RISK_PROFILE', JSON.stringify(opts.riskProfile));
            applied.push(`risk_profile=${opts.riskProfile.name}`);
        }
        if (applied.length) {
            for (const [k, v] of staged) this.overrides.set(k, v);
            for (const [k, v] of geminiRuntime) this.goldGeminiService.setRuntime(k, v);
            for (const [k, v] of claudeRuntime) this.goldAiService?.setRuntime?.(k, v);
            if (modeChanged) this.assistKeyWarned = false;
            for (const line of logs) this.logger.log(line);
            if (leadOn) {
                this.activity.push(
                    'warn',
                    '🤖 AI lead mode enabled — when TA finds no setup the AI looks for a trade itself (size capped at half, all risk guards still apply)',
                );
            }
            // จำลงไฟล์ทันที ไม่งั้นค่าที่เพิ่งตั้งหายตอนรีสตาร์ทแล้วเด้งกลับไปค่า .env ที่หลวมกว่า
            this.persistOverrides();
            this.activity.push('warn', `Risk settings updated from dashboard: ${applied.join(' · ')}`);
            if (applied.some((a) => a.startsWith('trade_review') || a.startsWith('review_'))) {
                const line = this.reviewSettingLine();
                this.logger.log(line);
                this.activity.push('info', line);
            }
        }
        return this.getSettings();
    }

    /* ════════════════════════════════════════════════════════════════
     * 🎛️  ประตูตัดสินว่า "รอบนี้ถาม AI ไหม" — GOLD_AI_GATE
     * ════════════════════════════════════════════════════════════════
     *   near_miss   (ค่าตั้งต้น) ถามเมื่อ TA เจอ setup + เมื่อ NO_TRADE แบบ "เฉียด"
     *                            ~29 ครั้ง/วัน · ตัดรอบที่ไม่มี setup เลยออก 53%
     *   always                   ถามทุกรอบที่ TA วิเคราะห์จบ (~68 ครั้ง/วัน) เปลืองสุด
     *   setup_only               ถามเฉพาะตอน TA เจอ setup (~5 ครั้ง/วัน) ประหยัดสุด
     *                            = พฤติกรรมของโหมด assist ล้วน
     *
     * เปลี่ยนได้จาก env หรือ dashboard ทันที ไม่ต้องรีสตาร์ท ไม่ต้องแก้โค้ด
     * (ตัวกำหนดว่าอะไรคือ "เฉียด" อยู่ที่ NEAR_MISS_RULES ใน gold-ta.service.ts)
     * ════════════════════════════════════════════════════════════════
     */
    aiGate(): 'near_miss' | 'always' | 'setup_only' {
        const g = this.cfg('GOLD_AI_GATE', 'near_miss').toLowerCase();
        return g === 'always' || g === 'setup_only' ? g : 'near_miss';
    }

    /** รอบนี้ควรให้ AI หาไม้เองไหม (ใช้เฉพาะตอน TA ตอบ NO_TRADE ในโหมด lead) */
    private shouldAskAiForSetup(d: GoldDecision): { ask: boolean; why: string } {
        const gate = this.aiGate();
        if (gate === 'setup_only')
            return { ask: false, why: 'gate=setup_only — ask the AI only when TA finds a setup' };
        if (gate === 'always') return { ask: true, why: 'gate=always' };
        return d.near_miss
            ? { ask: true, why: `near miss (${d.near_miss_rule})` }
            : { ask: false, why: 'no setup at all — asking would just waste quota' };
    }

    /**
     * Models the dashboard can pick, from every provider with a key. `modes` says where each one works:
     * Gemini serves assist/lead/ai_only, Claude serves ai_only only. `current` is the model in use for
     * the selected provider (kept as a string for older clients); `gemini_current` / `claude_current` per provider.
     */
    async listAiModels() {
        const gemini_current = this.goldGeminiService.config.model;
        const claude_current = this.goldAiService?.model;
        const errors: string[] = [];
        const [gem, cla] = await Promise.all([
            this.goldGeminiService.listModels().catch((e) => {
                errors.push(`Gemini: ${errorMessage(e)}`);
                return [] as Array<{ id: string; label: string; out?: number }>;
            }),
            this.goldAiService.listModels().catch((e) => {
                errors.push(`Claude: ${errorMessage(e)}`);
                return [] as Array<{ id: string; label: string }>;
            }),
        ]);
        if (errors.length) this.logger.warn(`Could not list AI models: ${errors.join(' · ')}`);
        const models = [
            ...gem.map((m) => ({ ...m, provider: 'gemini' as const, modes: ['assist', 'lead', 'ai_only'] })),
            ...cla.map((m) => ({ ...m, provider: 'claude' as const, modes: ['ai_only'] })),
        ];
        return {
            current: this.aiProvider() === 'claude' ? claude_current : gemini_current,
            provider: this.aiProvider(),
            gemini_current,
            claude_current,
            has_gemini_key: !!this.goldGeminiService.apiKey,
            has_claude_key: this.goldAiService?.hasKey ?? false,
            models,
            ...(errors.length ? { error: errors.join(' · ') } : {}),
        };
    }

    /** every setting that decides how a round trades, for the round's archive record and its order */
    configSnapshot(p: InstrumentProfile, mode: GoldMode, rrMin: number): ConfigSnapshot {
        const n = this.getSettingsNumbers();
        const gemini = this.goldGeminiService.config;
        const provider = this.aiProvider();
        const selected = this.cfg('GOLD_AI_MODE', '').toLowerCase();
        return {
            app: appVersion(),
            account_mode: this.accountMode(),
            instrument: {
                key: p.key,
                symbol_id: this.instruments.cachedSymbolId(p),
                digits: p.digits,
                pip: p.pip,
                units_per_lot: p.unitsPerLot,
            },
            mode: {
                name: mode,
                rr_min: rrMin,
                period_min: MODE_CFG[mode].periodMin,
                tradable_modes: this.tradableModesFor(p),
                flat_et:
                    mode === 'scalp' && this.scalpFlatMinute() != null
                        ? this.cfgOr('GOLD_SCALP_FLAT_ET', RULE_DEFAULTS.scalp_flat_et)
                        : null,
                exit: this.exitShapeFor(mode) ? this.cfg(`GOLD_EXIT_${mode.toUpperCase()}`, '').trim() : null,
                cancel_stale: this.cancelStaleModes().includes(mode),
                max_wait_min: this.maxWaitMin(mode),
                ...(mode === 'intraday' && this.scheduled(p) !== p ? { sessions: this.intradaySessions() } : {}),
            },
            engine: this.engine(),
            data_source: this.configService.get<string>('GOLD_DATA_SOURCE', 'local').toLowerCase(),
            risk_profile: this.riskProfileState(),
            risk: {
                sizing: this.cfg('GOLD_SIZING', 'risk').toLowerCase(),
                risk_usd_per_trade: n.risk_usd_per_trade,
                base_lot: parseFloat(this.cfg('GOLD_BASE_LOT', '0.1')),
                daily_max_loss_usd: n.daily_max_loss_usd,
                max_open_positions: n.max_open_positions,
                max_open_positions_total: n.max_open_positions_total,
                min_confidence: n.min_confidence,
                loss_cooldown_bars: n.loss_cooldown_bars,
                scalp_max_per_day: n.scalp_max_per_day,
                max_lot: this.maxLotFor(p),
                risk_tolerance: parseFloat(this.cfg('GOLD_RISK_TOLERANCE', '1.2')),
                swap_max_cost_r: this.swapMaxCostR(),
                min_balance_usd: this.minBalanceUsd(),
            },
            ai: {
                mode_selected: selected || this.aiMode(),
                mode_effective: this.aiMode(),
                provider,
                model: provider === 'claude' ? this.goldAiService.model : gemini.model,
                thinking: gemini.thinking_level,
                strictness: this.aiStrictness(),
                strictness_min_confidence: STRICTNESS_MIN_AI_CONFIDENCE[this.aiStrictness()],
                gate: this.aiGate(),
                temperature: gemini.temperature,
                max_calls_per_day: this.aiCaps().day,
                max_calls_per_month: this.aiCaps().month,
            },
            overrides: withoutSecrets(this.overrides),
        };
    }

    /** live bid/ask of the instrument at this moment (null without a tick) */
    private tickSnapshot(p: InstrumentProfile): RoundTrace['market'] {
        const tk = this.getLastTick(p);
        if (!tk) return null;
        return {
            bid: tk.bid,
            ask: tk.ask,
            spread: Number((tk.ask - tk.bid).toFixed(p.digits)),
            tick_age_ms: Date.now() - tk.at,
        };
    }

    /** the last applied risk profile and whether a setting was changed by hand since */
    riskProfileState(): { id: string; name: string; modified: boolean; changed: string[] } | null {
        const raw = this.overrides.get('GOLD_RISK_PROFILE');
        if (!raw) return null;
        try {
            const m = JSON.parse(raw) as RiskProfileMarker;
            const now = this.profileComparable();
            const same = (a: number | string | boolean, b: number | string | boolean) =>
                typeof b === 'number' ? Number(a) === b : String(a) === String(b);
            const changed = Object.entries(m.applied)
                .filter(([k, v]) => k in now && !same(now[k], v))
                .map(([k]) => k);
            return { id: m.id, name: m.name, modified: changed.length > 0, changed };
        } catch {
            return null;
        }
    }

    /** the AI mode chosen (dashboard, profile or environment), whether or not its key is there to run it */
    private aiModeSelected(): AiMode {
        const raw = this.cfg('GOLD_AI_MODE', '').toLowerCase();
        return (AI_MODES as readonly string[]).includes(raw) ? (raw as AiMode) : this.aiMode();
    }

    /** why the AI check (assist) cannot be switched on right now, or null: it runs on Gemini and needs its key */
    aiAssistBlocker(): string | null {
        if (this.aiProvider() === 'claude') return 'the AI provider is Claude, which works in AI-only mode only';
        if (!this.goldGeminiService.apiKey) return 'GEMINI_API_KEY is not set';
        return null;
    }

    /** how orders are handled right now, shaped like the `rules` block of a risk profile */
    rulesState(): {
        exit: Record<GoldMode, string>;
        max_wait_min: Record<GoldMode, number>;
        swap_max_cost_r: number;
        scalp_flat_et: string;
        cancel_stale: GoldMode[];
        cancel_on_stop: boolean;
    } {
        const perMode = <T>(read: (mode: GoldMode) => T) =>
            Object.fromEntries(RULE_MODES.map((m) => [m, read(m)])) as Record<GoldMode, T>;
        return {
            exit: perMode((m) =>
                this.exitShapeFor(m) ? this.cfg(`GOLD_EXIT_${m.toUpperCase()}`, '').trim().toLowerCase() : EXIT_RULE,
            ),
            max_wait_min: perMode((m) => this.maxWaitMin(m)),
            swap_max_cost_r: this.swapMaxCostR(),
            scalp_flat_et:
                this.scalpFlatMinute() == null
                    ? 'off'
                    : this.cfgOr('GOLD_SCALP_FLAT_ET', RULE_DEFAULTS.scalp_flat_et).toLowerCase(),
            cancel_stale: this.cancelStaleModes(),
            cancel_on_stop: this.cancelOnStop(),
        };
    }

    /** every setting a risk profile may set, keyed like the setSettings body, to compare against the profile applied */
    private profileComparable(): Record<string, number | string | boolean> {
        const r = this.rulesState();
        const out: Record<string, number | string | boolean> = {
            ...this.getSettingsNumbers(),
            ai_mode: this.aiModeSelected(),
            ai_strictness: this.aiStrictness(),
            swap_max_cost_r: r.swap_max_cost_r,
            scalp_flat_et: r.scalp_flat_et,
            cancel_stale: r.cancel_stale.join(',') || 'off',
            cancel_on_stop: r.cancel_on_stop,
        };
        for (const m of RULE_MODES) {
            out[`exit_${m}`] = r.exit[m];
            out[`max_wait_min_${m}`] = r.max_wait_min[m];
        }
        return out;
    }

    /** the numeric risk settings keyed like the setSettings body (used to compare against a profile) */
    private getSettingsNumbers(): Record<string, number> {
        const lot = (k: InstrumentKey) => this.maxLotFor(INSTRUMENTS[k]);
        return {
            risk_usd_per_trade: parseFloat(this.cfg('GOLD_RISK_USD_PER_TRADE', '1500')),
            daily_max_loss_usd: parseFloat(this.cfg('GOLD_DAILY_MAX_LOSS_USD', '4000')),
            max_open_positions: parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS', '20'), 10),
            max_open_positions_total: parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS_TOTAL', '0'), 10),
            scalp_max_per_day: parseInt(this.cfg('GOLD_SCALP_MAX_PER_DAY', '40'), 10),
            min_confidence: parseInt(this.cfg('GOLD_MIN_CONFIDENCE', '7'), 10),
            loss_cooldown_bars: parseInt(this.cfg('GOLD_LOSS_COOLDOWN_BARS', '3'), 10),
            min_balance_usd: this.minBalanceUsd(),
            max_lot_xauusd: lot('XAUUSD'),
            max_lot_eurusd: lot('EURUSD'),
            max_lot_gbpusd: lot('GBPUSD'),
            max_lot_usdjpy: lot('USDJPY'),
        };
    }

    /** ปุ่มรีเซ็ตโควตา AI บน dashboard — เริ่มนับใหม่ทันที ไม่ต้องรอข้ามวัน */
    resetAiCalls() {
        demoContext.assertNotDemo('Resetting the AI quota');
        const caps = this.aiCaps();
        const before = this.goldGeminiService.resetUsage();
        this.aiQuotaWarnedDay.clear();
        const u = this.goldGeminiService.usage(caps.day, new Date(), caps.month);
        this.activity.push(
            u.limit_hit === 'month' ? 'warn' : 'ok',
            u.limit_hit === 'month'
                ? `🔄 Today's AI quota reset (previously used ${before}/${caps.day || '∞'}) — but this month's cap is full (${u.used_month}/${caps.month}): raise the monthly cap to use AI again`
                : `🔄 AI quota reset (previously used ${before}/${caps.day || '∞'} calls) — AI is available again`,
        );
        return { reset_from: before, ...u };
    }

    /** จุด reset ของ "วันนี้" เท่านั้น — ข้ามวัน UTC แล้วถือว่าหมดอายุ */
    private activeDailyStopReset(): { day: string; ts: number } | null {
        if (!this.dailyStopReset) return null;
        const today = new Date().toISOString().slice(0, 10);
        if (this.dailyStopReset.day !== today) {
            this.dailyStopReset = null;
            return null;
        }
        return this.dailyStopReset;
    }

    /**
     * ปุ่ม "เคลียร์ daily stop" บน dashboard — ปลดด่านกันขาดทุนรายวันด้วยมือ
     *
     * ไม่ได้ปิดด่านทิ้ง แต่ขยับจุดเริ่มนับมาที่ "ตอนนี้" — ขาดทุนที่เกิดหลังจากนี้ยังนับ
     * และตัดการเทรดซ้ำได้อีกถ้าถึงเพดาน · หมดอายุเองเมื่อข้ามวัน UTC
     *
     * เป็นการปลดด่านความปลอดภัยด้วยมือ จึงบันทึกเสียงดังทั้ง log และ activity
     */
    resetDailyStop() {
        demoContext.assertNotDemo('Clearing the daily stop');
        const before = this.pnlCache?.value ?? null;
        const limit = parseFloat(this.cfg('GOLD_DAILY_MAX_LOSS_USD', '4000'));
        const now = new Date();
        this.dailyStopReset = { day: now.toISOString().slice(0, 10), ts: now.getTime() };
        this.pnlCache = null; // force a fresh broker query instead of the value cached before the click
        this.deals.invalidate();
        const beforeTxt = before == null ? 'never read' : `${before.toFixed(2)} USD`;
        this.logger.warn(
            `Daily stop cleared manually (P&L before clearing ${beforeTxt} · limit -${limit}) — counting restarts now`,
        );
        this.activity.push(
            'warn',
            `⚠️ Daily stop cleared manually (loss before clearing ${beforeTxt}) — counting restarts from now ` +
                `· the guard stays active and will stop again if new losses reach -${limit}`,
        );
        return {
            reset_at: now.toISOString(),
            pnl_before: before,
            daily_max_loss_usd: limit,
        };
    }

    /**
     * runtime start/stop from the dashboard — overrides env until restart
     * @param instruments ตราสารที่ loop จะวนเทรด — ไม่ส่งมา/ว่าง = คงค่าเดิม (default = ตัว active เดียว)
     */
    setAutomate(enabled: boolean, modes?: GoldMode[], instruments?: string[], sessions?: string[]) {
        demoContext.assertNotDemo('Starting or stopping the loop');
        // an unknown session name stops here, before the loop is switched
        const picked = this.checkedSessions(sessions);
        this.runtimeEnabled = enabled;
        this.select(modes, instruments, picked);
        this.persistLoopState(enabled);
        this.logger.log(
            `automate ${enabled ? 'STARTED' : 'STOPPED'} ` +
                `(modes: ${this.enabledModes().join(', ')} · instruments: ${this.enabledInstruments()
                    .map((p) => p.key)
                    .join(', ')}${this.sessionsNote()})`,
        );
        return this.getStatus();
    }

    /** true when the loop's selection is exactly these modes, instruments and intraday sessions (London open when none are named) */
    selectionIs(
        modes: readonly string[],
        instruments: readonly string[],
        sessions: readonly string[] = DEFAULT_INTRADAY_SESSIONS,
    ): boolean {
        const key = (list: readonly string[]) => [...new Set(list.map((x) => x.trim().toUpperCase()))].sort().join(',');
        return (
            key(this.enabledModes()) === key(modes) &&
            key(this.enabledInstruments().map((p) => p.key)) === key(instruments) &&
            key(this.intradaySessions()) === key(sessions)
        );
    }

    /** the session names of a request in day order; undefined when none were sent */
    private checkedSessions(sessions?: readonly string[]): IntradaySessionKey[] | undefined {
        if (!sessions?.length) return undefined;
        const picked = parseIntradaySessions(sessions);
        if (!picked) {
            throw new DomainError(`sessions must be names from: ${INTRADAY_SESSION_KEYS.join(', ')}`);
        }
        return picked;
    }

    /** " · intraday sessions: London open, New York open" when intraday is among the modes */
    private sessionsNote(): string {
        if (!this.enabledModes().includes('intraday')) return '';
        return ` · intraday sessions: ${this.intradaySessions()
            .map((k) => INTRADAY_SESSIONS[k].name)
            .join(', ')}`;
    }

    /**
     * GOLD_RESUME_LOOP=true: a loop that was running when the service stopped is running again when
     * it comes back, and one that was stopped stays stopped. Meant for a server, where a restart
     * (a deploy, a crash, a reboot) happens with nobody at the dashboard. Off by default: without
     * it the loop is off after every restart unless GOLD_AUTOMATE_ENABLED=true. Read from the
     * environment only; the dashboard cannot switch it. "true" in any case, with spaces or quotes
     * around it (a value typed as "true" in a deploy tool keeps its quotes), counts as on.
     */
    private resumeLoop(): boolean {
        const raw = this.configService?.get<string>('GOLD_RESUME_LOOP', 'false') ?? 'false';
        return (
            String(raw)
                .trim()
                .replace(/^(['"])(.*)\1$/, '$2')
                .trim()
                .toLowerCase() === 'true'
        );
    }

    /** next to the settings file, and apart from it: the round records hash the settings, not whether the loop runs */
    private get loopStateFile(): string {
        return path.join(path.dirname(this.settingsFile), 'loop-state.json');
    }

    /**
     * Every start and stop is written down, whether GOLD_RESUME_LOOP is on or not: the file is read
     * only with the setting on. Written only while the setting was on, as it was until 17 Dec 2026,
     * a loop that was running when the setting was added came back off after the deploy that brought
     * the setting, and stayed off until Start was pressed once more. A shutdown writes nothing, so a
     * deploy is never taken for a stop.
     */
    private persistLoopState(running: boolean, accountSwitch = false) {
        // a service built outside the app (unit tests) never writes
        if (!this.settingsLoaded) return;
        try {
            const f = this.loopStateFile;
            // after a change of the cTrader account only a start by hand brings the loop back: the
            // mark stays through a stop and through restarts, and a start takes it away
            const hold = !running && (accountSwitch || this.loopHeldBySwitch());
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(
                f,
                JSON.stringify(
                    {
                        running,
                        at: new Date().toISOString(),
                        // which account the loop ran on, unless it is the account of the environment
                        ...(this.accountScope() ? { account: this.accountScope() } : {}),
                        ...(hold ? { hold: 'account-switch' } : {}),
                    },
                    null,
                    2,
                ),
            );
        } catch (e) {
            this.logger.error(
                `Failed to save the loop state (${errorMessage(e)}) — after a restart the loop will be ${running ? 'off' : 'as the environment says'}`,
            );
        }
    }

    /**
     * The key of the cTrader account the service signs in with, for what is kept in files across a
     * restart (CtraderIdentityService.scope). null = the account of the environment: its files
     * carry no key, as before accounts could be saved in the app.
     */
    private accountScope(): string | null {
        return this.ctraderService?.accountScope ?? null;
    }

    /** true when a saved file names another account than the one the service signs in with now */
    private otherAccount(saved: unknown): boolean {
        return (typeof saved === 'string' && saved ? saved : null) !== this.accountScope();
    }

    /** the saved loop state carries the mark of a change of the cTrader account (see persistLoopState) */
    private loopHeldBySwitch(): boolean {
        try {
            const f = this.loopStateFile;
            if (!fs.existsSync(f)) return false;
            const raw = JSON.parse(fs.readFileSync(f, 'utf8')) as { hold?: unknown } | null;
            return raw?.hold === 'account-switch';
        } catch {
            return false;
        }
    }

    /**
     * Another cTrader account was selected in the app (ctrader-accounts). The loop is off already
     * (a switch is refused while it runs); this writes down that it stays off on the next start,
     * whatever GOLD_AUTOMATE_ENABLED and GOLD_RESUME_LOOP say, until Start is pressed.
     */
    holdLoopForAccountSwitch() {
        demoContext.assertNotDemo('Changing the cTrader account');
        this.runtimeEnabled = false;
        this.persistLoopState(false, true);
        this.logger.warn('The cTrader account was changed in the app: the loop stays off until it is started by hand');
    }

    /**
     * Start-up: why the loop must stay off although the environment or the saved state would start
     * it. The account was changed in the app since the loop last ran (the mark of the switch, or a
     * saved state of another account), or no saved state exists yet for an account saved in the
     * app. null = nothing holds it (always, for the account of the environment with no switch).
     */
    private loopHeldForAccount(): string | null {
        const read = (): { account?: unknown; hold?: unknown } | null => {
            try {
                const f = this.loopStateFile;
                return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')) as { account?: unknown }) : null;
            } catch {
                return null;
            }
        };
        const raw = read();
        if (raw?.hold === 'account-switch' || this.otherAccount(raw?.account)) {
            return 'The cTrader account was changed in the app since the loop last ran: the loop stays off until Start is pressed';
        }
        return null;
    }

    /** what the last start or stop wrote, read without changing anything: null = nothing written yet */
    private savedLoopState(): { running: boolean | null; at: string | null } | null {
        try {
            const f = this.loopStateFile;
            if (!fs.existsSync(f)) return null;
            const raw = JSON.parse(fs.readFileSync(f, 'utf8')) as { running?: unknown; at?: unknown } | null;
            return {
                running: typeof raw?.running === 'boolean' ? raw.running : null,
                at: typeof raw?.at === 'string' ? raw.at : null,
            };
        } catch {
            return { running: null, at: null };
        }
    }

    /**
     * What happens to the loop after a restart (a deploy, a crash), for the dashboard: whether
     * GOLD_RESUME_LOOP is on in this service's environment, and what the last start or stop wrote.
     * `saved`: running / stopped; null = nothing written yet, or a file that cannot be read.
     */
    resumeState(): { on: boolean; saved: 'running' | 'stopped' | null; saved_at: string | null } {
        const s = this.savedLoopState();
        return {
            on: this.resumeLoop(),
            saved: s?.running == null ? null : s.running ? 'running' : 'stopped',
            saved_at: s?.at ?? null,
        };
    }

    /** the start-up line: what was decided about the loop and why, in the log and the System log */
    private resumeLine(resumed: boolean): string {
        const s = this.savedLoopState();
        if (!this.resumeLoop()) {
            return (
                'After this restart the loop is off: GOLD_RESUME_LOOP is not "true" in this service\'s environment' +
                (s?.running
                    ? ' (it was running before the restart; press Start, or set GOLD_RESUME_LOOP=true and redeploy)'
                    : '')
            );
        }
        if (resumed) return 'GOLD_RESUME_LOOP is on: the loop was running before the restart and runs again';
        if (!s) {
            return 'GOLD_RESUME_LOOP is on, but no start or stop has been saved on this server yet: the loop stays off. Press Start once; from then on a restart brings it back';
        }
        if (s.running == null)
            return 'GOLD_RESUME_LOOP is on, but the saved loop state cannot be read: the loop stays off';
        return 'GOLD_RESUME_LOOP is on: the loop was stopped before the restart, so it stays off';
    }

    /** start-up, after the saved settings (and so the selection) are back; true when the loop was switched back on */
    private restoreLoopState(): boolean {
        if (!this.resumeLoop()) return false;
        try {
            const f = this.loopStateFile;
            // never started or stopped under this setting: the environment decides, as without it
            if (!fs.existsSync(f)) return false;
            const raw = JSON.parse(fs.readFileSync(f, 'utf8')) as { running?: unknown } | null;
            if (typeof raw?.running !== 'boolean') throw new Error('no "running" flag in it');
            this.runtimeEnabled = raw.running;
            return raw.running;
        } catch (e) {
            // what was running is not known: stay off and say so, whatever the environment says
            this.runtimeEnabled = false;
            this.logger.error(`Could not read the loop state (${errorMessage(e)}) — the loop stays off`);
            return false;
        }
    }

    /**
     * What the loop trades — modes and instruments — without starting or stopping it. A risk
     * profile that carries a strategy sets it through here. Refused while the loop runs: what a
     * running loop trades changes only by stopping it first.
     */
    setSelection(modes: GoldMode[], instruments: string[], sessions?: string[]) {
        demoContext.assertNotDemo('Changing what the loop trades');
        if (this.isEnabled()) throw new DomainError('Stop the loop before changing what it trades');
        this.select(modes, instruments, this.checkedSessions(sessions));
        this.logger.log(
            `loop selection set (modes: ${this.enabledModes().join(', ')} · instruments: ${this.enabledInstruments()
                .map((p) => p.key)
                .join(', ')}${this.sessionsNote()}) — the loop stays off`,
        );
        return this.getStatus();
    }

    /**
     * Keep a selection, in memory and in the settings file: a restart used to fall back to the
     * .env selection, and the boxes on the Bot page had to be ticked again every time. Only the
     * selection is kept. Whether the loop runs is not saved here: after a restart it is off, unless
     * GOLD_RESUME_LOOP is on (see resumeLoop).
     * An empty list means "not given": the selection stays as it is.
     */
    private select(modes?: GoldMode[], instruments?: string[], sessions?: IntradaySessionKey[]) {
        const before = this.watchedPairs();
        const m = (modes ?? []).filter((x) => x in MODE_CFG);
        if (m.length) this.runtimeModes = m;
        const keys = (instruments ?? []).map((k) => String(k).trim().toUpperCase()).filter((k) => isInstrumentKey(k));
        if (keys.length) this.runtimeInstruments = keys.join(',');
        if (sessions?.length) this.runtimeSessions = sessions;
        // what the loop stops looking at: its waiting orders are taken away at the next look at the broker
        const after = new Set(this.watchedPairs());
        for (const pair of before) if (!after.has(pair)) (this.deselected ??= new Set()).add(pair);
        // a service built outside the app (unit tests) never writes the settings file
        if (!this.settingsLoaded || (!m.length && !keys.length && !sessions?.length)) return;
        if (m.length) this.overrides.set('GOLD_MODES', m.join(','));
        if (keys.length) this.overrides.set('GOLD_INSTRUMENTS', keys.join(','));
        if (sessions?.length) this.overrides.set('GOLD_INTRADAY_SESSIONS', sessions.join(','));
        this.persistOverrides();
    }

    onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
        if (this.beTimer) clearInterval(this.beTimer);
        if (this.tallyTimer) clearTimeout(this.tallyTimer);
        this.saveTally();
    }

    // ---------- why the bot did not trade ----------

    /** next to the settings file: the tally survives a restart, like the day's trade memory */
    private get tallyFile(): string {
        return path.join(path.dirname(this.settingsFile), 'round-tally.json');
    }

    private restoreTally() {
        try {
            const f = this.tallyFile;
            if (fs.existsSync(f)) this.tally = RoundTally.fromJSON(JSON.parse(fs.readFileSync(f, 'utf8')));
        } catch (e) {
            this.logger.warn(`Could not read the round tally (${errorMessage(e)}) — starting an empty one`);
        }
    }

    private saveTally() {
        // a service built outside the app (unit tests) never writes
        if (!this.settingsLoaded || !this.tallyDirty || !this.tally) return;
        try {
            const f = this.tallyFile;
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(f, JSON.stringify(this.tally.toJSON()));
            this.tallyDirty = false;
        } catch (e) {
            this.logger.warn(`Could not save the round tally (${errorMessage(e)})`);
        }
    }

    /**
     * Counts how a round ended, and says once a day what each mode did with its time: when the
     * window of intraday or scalp has just closed (log, activity feed, Telegram while the loop
     * runs), and at the first round of a new UTC day for the day before (log, activity feed).
     * Never lets a failure here touch the round.
     */
    private noteRound(mode: GoldMode, p: InstrumentProfile, outcome: string, now = new Date()) {
        try {
            const day = utcDay(now);
            const tally = (this.tally ??= new RoundTally());
            if (this.tallyDay && this.tallyDay !== day) {
                const before = tally.summary(this.tallyDay);
                if (before.rounds) {
                    this.logger.log(`Day summary · ${before.headline}`);
                    this.activity.push('info', `📋 ${before.headline}`);
                }
            }
            this.tallyDay = day;
            const c = tally.record(now, mode, p.key, outcome);
            this.tallyDirty = true;
            if (c.kind === 'outside_window' && (mode === 'intraday' || mode === 'scalp')) {
                const said = (this.windowSaid ??= new Set());
                const m = tally.summary(day).modes.find((x) => x.mode === mode);
                // only after the window has been open today: before it opens there is nothing to say
                if (m && m.eligible > 0 && !said.has(`${day}:${mode}`)) {
                    said.add(`${day}:${mode}`);
                    const text = `The ${mode} window has closed for ${day} (UTC) · ${modeLine(m)}`;
                    this.logger.log(text);
                    this.activity.push(m.orders ? 'ok' : 'warn', `📋 ${text}`);
                    if (this.isEnabled()) {
                        void this.telegramService
                            .notifyInfo(`📋 ${this.esc(text)}`)
                            .catch((e) => this.logger.warn(`could not send the window summary: ${errorMessage(e)}`));
                    }
                }
            }
            if (!this.tallyTimer && this.settingsLoaded) {
                this.tallyTimer = setTimeout(() => {
                    this.tallyTimer = null;
                    this.saveTally();
                }, 30_000);
                this.tallyTimer.unref();
            }
        } catch (e) {
            this.logger.warn(`round tally: ${errorMessage(e)}`);
        }
    }

    /**
     * Why the bot did or did not trade on a UTC day (today when none is given): how many rounds
     * each mode ran, in how many it was allowed to trade, and what stopped the rest, most frequent
     * first. `days` lists the days it can answer for.
     */
    why(day?: string): TallySummary & { days: string[]; today: string; loop_enabled: boolean } {
        const today = utcDay(Date.now());
        const d = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : today;
        const tally = (this.tally ??= new RoundTally());
        return { ...tally.summary(d), days: tally.knownDays(), today, loop_enabled: this.isEnabled() };
    }

    /**
     * move SL to breakeven (+0.1R lock) once an open GOLD_AI position reaches +1R
     * ดูแลทุกตราสารที่บอทเคยเปิด (ไม่ใช่แค่ตัวที่เลือกอยู่) — สลับตราสารแล้วไม้เก่ายังมีคนดูแล
     */
    private async manageOpenPositions() {
        if (!this.ctraderService.isAuthorized) return;
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
        const rec = await this.ctraderService.getPositions();
        this.cancelledInPass = new Set();
        await this.cancelUnattended(rec as ReconcileLike | null);
        await this.cancelDeselected(rec as ReconcileLike | null);
        await this.cancelAtWindowClose(rec as ReconcileLike | null);
        const all = (rec?.position ?? []) as any[];
        for (const id of [...this.flatTried.keys()]) {
            if (!all.some((pos) => num(pos.positionId) === id)) this.flatTried.delete(id);
        }
        for (const key of [...(this.reviewDone?.keys() ?? [])]) {
            if (key.startsWith('pos:') && !all.some((pos) => `pos:${num(pos.positionId)}` === key)) {
                this.forgetReviews(key);
            }
        }
        // latest price per symbol from the newest M1 bar (cheap, no subscription needed)
        const pxCache = new Map<number, number | null>();
        const lastPrice = (symbolId: number) => this.lastM1Price(symbolId, pxCache);
        // the stops of every position first: a lock or a trail never waits for an AI answer
        const toReview = await this.lockAndTrail(rec as ReconcileLike | null, all, lastPrice);
        // then the trade review, of the positions and of the waiting orders
        await this.runReviews(rec as ReconcileLike | null, lastPrice, toReview);
    }

    /**
     * The fixed management of every open position of the bot: the scalp time exit, the lock at +1R
     * and the trail from +1.5R. Returns the positions as they stand afterwards, for the trade review.
     */
    private async lockAndTrail(
        rec: ReconcileLike | null,
        all: any[],
        lastPrice: (symbolId: number) => Promise<number | null>,
    ): Promise<PositionToReview[]> {
        const out: PositionToReview[] = [];
        if (!all.length) return out;
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
        const orders = await this.ordersService.findByPositionIds(all.map((p) => num(p.positionId)));
        const orderByPos = new Map<number, any>();
        for (const o of orders as any[])
            if (o.positionId && o.strategy === 'GOLD_AI') orderByPos.set(Number(o.positionId), o);
        if (!orderByPos.size) return out;

        for (const pos of all) {
            const pid = num(pos.positionId);
            const o = orderByPos.get(pid);
            if (!o) continue;
            const symbolId = num(pos.tradeData?.symbolId);
            const prof = this.instruments.profileBySymbolId(symbolId);
            if (!prof) continue; // position of an unknown symbol — leave it alone
            // a scalp past its time exit is closed, not managed
            if (await this.timeExit(pid, pos, o, prof)) continue;
            const px = await lastPrice(symbolId);
            if (px == null) continue;
            const entry = num(pos.price) || o.price;
            const sl = o.stopLoss;
            if (!entry || !sl) continue;
            const dir = num(pos.tradeData?.tradeSide) === 1 ? 1 : -1;
            const risk = dir * (entry - sl);
            if (risk <= 0) continue;
            const progress = (dir * (px - entry)) / risk;
            // this memory is lost on a restart: start again from the stop the broker holds now, so a
            // stop that was already locked or trailed is never moved back towards the entry
            const held = num(pos.stopLoss);
            const stt: { be: boolean; lastSl: number; bestR?: number } =
                this.posMgr.get(pid) ??
                (held && dir * (held - entry) > 0 ? { be: true, lastSl: held } : { be: false, lastSl: sl });
            const tag = prof.key;

            try {
                // step 1: +1R -> lock breakeven (+0.1R)
                if (progress >= 1 && !stt.be) {
                    const newSl = roundPrice(prof, entry + dir * 0.1 * risk);
                    // a stop a trade review moved past the lock already stays where it is
                    if (dir * (newSl - stt.lastSl) > 0) {
                        await this.ctraderService.amendPositionSLTP(pid, newSl, o.takeProfit ?? undefined);
                        this.logger.log(
                            `[${tag} BE] position ${pid} reached +1R (px ${px}) — SL moved ${stt.lastSl} -> ${newSl}`,
                        );
                        await this.telegramService.notifyOrderSuccess(
                            `🔒 [${tag}] reached +1R, SL moved to breakeven\nposition ${pid}: SL ${stt.lastSl} → ${newSl} (entry ${entry})`,
                        );
                        stt.lastSl = newSl;
                    }
                    stt.be = true;
                }
                // step 2: +1.5R ขึ้นไป -> trail 0.75R หลังราคา (ขยับเมื่อดีขึ้น >= 0.25R)
                if (progress >= 1.5 && stt.be) {
                    const trail = roundPrice(prof, px - dir * 0.75 * risk);
                    if (dir * (trail - stt.lastSl) >= 0.25 * risk) {
                        await this.ctraderService.amendPositionSLTP(pid, trail, o.takeProfit ?? undefined);
                        stt.lastSl = trail;
                        this.logger.log(
                            `[${tag} TRAIL] position ${pid} at +${progress.toFixed(2)}R — SL trailed to ${trail}`,
                        );
                    }
                }
            } catch (e) {
                this.logger.error(`[${tag} BE/TRAIL] amend failed for ${pid}: ${errorMessage(e)}`);
            }
            stt.bestR = Math.max(stt.bestR ?? progress, progress);
            this.posMgr.set(pid, stt);
            out.push({
                pid,
                pos,
                order: o,
                prof,
                dir,
                entry,
                firstStop: sl,
                // the stop the broker holds, or the one just set in this pass
                stop: held && dir * (held - stt.lastSl) > 0 ? held : stt.lastSl,
                price: px,
                stt,
                others: this.exposureLines(rec, pid),
            });
        }
        return out;
    }

    /**
     * The trade review of one pass: at most one question is asked, of a position first, then of a
     * waiting order. The answer can take a minute; the passes in between go on moving the stops and
     * the next question waits for the pass after the answer, which reads prices and stops afresh.
     */
    private async runReviews(
        rec: ReconcileLike | null,
        lastPrice: (symbolId: number) => Promise<number | null>,
        positions: PositionToReview[],
    ): Promise<void> {
        if (this.reviewing) return;
        this.reviewing = true;
        try {
            let asked = false;
            if (this.reviewMode() !== 'off') {
                for (const a of positions) {
                    try {
                        asked = await this.reviewPosition(a);
                    } catch (e) {
                        this.logger.error(`[${a.prof.key} REVIEW] position ${a.pid}: ${errorMessage(e)}`);
                    }
                    if (asked) break;
                }
            }
            await this.reviewWaitingOrders(rec, lastPrice, !asked).catch((e) =>
                this.logger.error(`[REVIEW] waiting orders: ${errorMessage(e)}`),
            );
        } finally {
            this.reviewing = false;
        }
    }

    /** a trade that is gone: what was remembered about its reviews goes with it */
    private forgetReviews(id: string) {
        this.reviewDone?.delete(id);
        for (const k of [...(this.reviewFailed ?? [])]) if (k.startsWith(`${id}|`)) this.reviewFailed?.delete(k);
    }

    /**
     * A question was asked: its trigger is not asked again. One exception: a question that came back
     * without a usable answer (a timeout, a cut-off reply) is asked once more at the next look.
     */
    private markAsked(id: string, done: Set<string>, key: string, answered: boolean) {
        const failed = `${id}|${key}`;
        if (!answered && !this.reviewFailed?.has(failed)) {
            (this.reviewFailed ??= new Set()).add(failed);
            return;
        }
        done.add(key);
    }

    /** the newest price of a symbol from its last M1 bar, once per pass; null when the broker does not answer */
    private async lastM1Price(symbolId: number, cache: Map<number, number | null>): Promise<number | null> {
        if (cache.has(symbolId)) return cache.get(symbolId)!;
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
        let px: number | null = null;
        try {
            const tb = await this.ctraderService.request<any>(
                'ProtoOAGetTrendbarsReq',
                {
                    ctidTraderAccountId: this.ctraderService.activeAccountId,
                    fromTimestamp: Date.now() - 30 * 60_000,
                    toTimestamp: Date.now(),
                    period: 1,
                    symbolId,
                    count: 2,
                },
                15_000,
            );
            const bars = (tb?.trendbar ?? []) as any[];
            if (bars.length) {
                const lastBar = bars[bars.length - 1];
                px = (num(lastBar.low) + num(lastBar.deltaClose)) / 100_000;
            }
        } catch (e) {
            this.logger.warn(`[BE/TRAIL] M1 price for symbol ${symbolId} failed: ${errorMessage(e)}`);
        }
        cache.set(symbolId, px);
        return px;
    }

    // ---------- trade review (domain/trade-review.ts) ----------

    /** GOLD_TRADE_REVIEW: off | advise | act */
    private reviewMode(): ReviewMode {
        return (
            parseReviewMode(this.cfgOr('GOLD_TRADE_REVIEW', RULE_DEFAULTS.trade_review)) ?? RULE_DEFAULTS.trade_review
        );
    }

    /** reviews a UTC day may spend (GOLD_TRADE_REVIEW_MAX_PER_DAY); 0 = no cap a day, the month's AI cap still holds */
    private reviewDayCap(): number {
        const v = parseInt(
            this.cfgOr('GOLD_TRADE_REVIEW_MAX_PER_DAY', String(RULE_DEFAULTS.trade_review_max_per_day)),
            10,
        );
        return Number.isFinite(v) && v > 0 ? v : 0;
    }

    /**
     * GOLD_TRADE_REVIEW_AI: whether the review uses the AI. false (the default) = no AI call: a
     * moment with a measured record of its own is answered by that record, and the moments only an
     * AI can answer are not reviewed. true = every moment is put to the AI with the chart.
     */
    private reviewAi(): boolean {
        const text = this.cfgOr('GOLD_TRADE_REVIEW_AI', String(RULE_DEFAULTS.trade_review_ai)).trim().toLowerCase();
        return text === 'true' || text === 'false' ? text === 'true' : RULE_DEFAULTS.trade_review_ai;
    }

    /** the review's settings in one line, for the log: enabled or not, what an answer does, whether the AI is used */
    private reviewSettingLine(): string {
        const mode = this.reviewMode();
        const cap = this.reviewDayCap();
        if (mode === 'off') return 'trade review: disabled (nothing is reviewed)';
        const ai = this.reviewAi()
            ? `used (every moment is put to the AI with the chart; AI reviews a UTC day: ${cap || 'no cap'}; a waiting order out of reach falls back on its measured record when the AI gives no answer)`
            : 'not used (a waiting order out of reach is answered by the measured record; the moments only an AI can answer are not reviewed; no AI call)';
        return (
            `trade review: enabled, ${mode === 'advise' ? 'advise (answers are recorded, nothing is changed)' : 'act (answers are applied)'}` +
            ` · AI: ${ai}` +
            this.reviewOptionsNote()
        );
    }

    /** the moments of an open position that are reviewed (a dashboard setting); unreadable = all */
    private reviewPositionMoments(): string[] {
        return (
            pickNames(
                this.saved('GOLD_REVIEW_POSITION_MOMENTS', RULE_DEFAULTS.review_position_moments),
                POSITION_TRIGGERS,
            ) ?? [...POSITION_TRIGGERS]
        );
    }

    /** the moments of a waiting order that are reviewed (a dashboard setting); unreadable = all */
    private reviewOrderMoments(): string[] {
        return (
            pickNames(this.saved('GOLD_REVIEW_ORDER_MOMENTS', RULE_DEFAULTS.review_order_moments), ORDER_TRIGGERS) ?? [
                ...ORDER_TRIGGERS,
            ]
        );
    }

    /** what a review may do to an open position (a dashboard setting); unreadable = both */
    private reviewActions(): { tighten: boolean; close: boolean } {
        const list = pickNames(this.saved('GOLD_REVIEW_ACTIONS', RULE_DEFAULTS.review_actions), REVIEW_ACTIONS) ?? [
            ...REVIEW_ACTIONS,
        ];
        return { tighten: list.includes('tighten'), close: list.includes('close') };
    }

    /** the AI's confidence (0-10) from which its answer is applied (a dashboard setting); 0 = any */
    private reviewMinConfidence(): number {
        const v = Number(this.saved('GOLD_REVIEW_MIN_CONFIDENCE', String(RULE_DEFAULTS.review_min_confidence)));
        return Number.isFinite(v) ? Math.max(0, Math.min(10, v)) : RULE_DEFAULTS.review_min_confidence;
    }

    /** how far a stop moved by a review stays from the price, in R (a dashboard setting) */
    private reviewMinStopGapR(): number {
        const v = Number(this.saved('GOLD_REVIEW_MIN_STOP_GAP_R', String(RULE_DEFAULTS.review_min_stop_gap_r)));
        return Number.isFinite(v)
            ? Math.max(REVIEW_LIMITS.minStopGapR, Math.min(REVIEW_LIMITS.maxStopGapR, v))
            : RULE_DEFAULTS.review_min_stop_gap_r;
    }

    /** the owner's switches on the review, set in the web app only (AI panel, "Review moments" and "Review limits") */
    reviewOptions(): {
        position_moments: string[];
        order_moments: string[];
        actions: string[];
        min_confidence: number;
        min_stop_gap_r: number;
    } {
        const may = this.reviewActions();
        return {
            position_moments: this.reviewPositionMoments(),
            order_moments: this.reviewOrderMoments(),
            actions: REVIEW_ACTIONS.filter((a) => may[a]),
            min_confidence: this.reviewMinConfidence(),
            min_stop_gap_r: this.reviewMinStopGapR(),
        };
    }

    /** the switches that are not at their default, for the log line; nothing when all are */
    private reviewOptionsNote(): string {
        const o = this.reviewOptions();
        const out: string[] = [];
        const some = (picked: string[]) => (picked.length ? picked.join(', ') : 'none');
        if (o.position_moments.length !== POSITION_TRIGGERS.length) {
            out.push(`moments of a position reviewed: ${some(o.position_moments)}`);
        }
        if (o.order_moments.length !== ORDER_TRIGGERS.length) {
            out.push(`moments of a waiting order reviewed: ${some(o.order_moments)}`);
        }
        if (o.actions.length !== REVIEW_ACTIONS.length) {
            out.push(
                o.actions.length
                    ? `a review may only ${o.actions[0]} a position`
                    : 'a review may neither tighten nor close a position (positions are not reviewed)',
            );
        }
        if (o.min_confidence > 0) out.push(`an AI answer is applied from confidence ${o.min_confidence}/10`);
        if (o.min_stop_gap_r !== REVIEW_LIMITS.minStopGapR) {
            out.push(`a stop moved by a review stays ${o.min_stop_gap_r}R from the price`);
        }
        return out.length ? ` · limits: ${out.join('; ')}` : '';
    }

    /** the setting, its cap, what today has used and whether the review uses the AI, for the dashboard */
    reviewState(): { mode: ReviewMode; max_per_day: number; used_today: number; ai: boolean } {
        const day = utcDay(Date.now());
        return {
            mode: this.reviewMode(),
            max_per_day: this.reviewDayCap(),
            used_today: this.reviewCalls?.day === day ? this.reviewCalls.used : 0,
            ai: this.reviewAi(),
        };
    }

    /** the triggers already asked for one trade; the first look reads what the order record holds (a restart keeps them) */
    private reviewedKeys(id: string, stored?: ReadonlyArray<Record<string, unknown>> | null): Set<string> {
        const memo = (this.reviewDone ??= new Map<string, Set<string>>());
        let set = memo.get(id);
        if (!set) {
            set = new Set((stored ?? []).map((r) => (typeof r?.key === 'string' ? r.key : '')).filter(Boolean));
            memo.set(id, set);
        }
        return set;
    }

    /** every other open position and waiting order of the account, one line each, for the reviewer */
    private exposureLines(rec: ReconcileLike | null, exceptPositionId: number | null): string[] {
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
        const out: string[] = [];
        for (const pos of (rec?.position ?? []) as any[]) {
            if (num(pos.positionId) === exceptPositionId) continue;
            const p = this.instruments.profileBySymbolId(num(pos.tradeData?.symbolId));
            if (!p) continue;
            const side = num(pos.tradeData?.tradeSide) === 1 ? 'BUY' : 'SELL';
            out.push(`${p.key} ${side} open at ${fmtPrice(p, num(pos.price))}`);
        }
        for (const o of (rec?.order ?? []) as any[]) {
            if (o.closingOrder) continue;
            const p = this.instruments.profileBySymbolId(num(o.tradeData?.symbolId));
            if (!p) continue;
            const side = num(o.tradeData?.tradeSide) === 1 ? 'BUY' : 'SELL';
            out.push(`${p.key} ${side} waiting at ${fmtPrice(p, pendingPrice(o))}`);
        }
        return out;
    }

    /**
     * One review call, if it may be made. `asked: false` = not made (no key, the day's reviews or
     * the month's AI calls used up): the trigger stays open and is tried again at the next look.
     * `answer: null` = asked and nothing usable came back: the trade is left as it is.
     */
    private async askReview(
        p: InstrumentProfile,
        mode: GoldMode,
        ask: ReviewAsk,
    ): Promise<{ asked: boolean; answer: ReviewAnswer | null }> {
        if (!this.goldGeminiService?.apiKey) return { asked: false, answer: null };
        const day = utcDay(Date.now());
        const calls = this.reviewCalls?.day === day ? this.reviewCalls : (this.reviewCalls = { day, used: 0 });
        const cap = this.reviewDayCap();
        const full = (what: string) => {
            if (this.reviewCapSaid !== `${day}:${what}`) {
                this.reviewCapSaid = `${day}:${what}`;
                const text = `trade review: ${what} — open trades keep their stop, target and management until it is free again`;
                this.logger.warn(text);
                this.activity?.push('warn', text, `${p.key}/${mode}`);
            }
            return { asked: false, answer: null };
        };
        if (cap > 0 && calls.used >= cap) return full(`today's ${cap} reviews are used up`);
        // of the shared AI quota a review counts against the month only: the day's calls are the entry checks'
        if (!demoContext.active && !this.goldGeminiService.tryConsumeMonth(this.aiCaps().month, new Date(Date.now()))) {
            return full("the month's AI calls are used up");
        }
        calls.used++;
        let series: Record<string, EnrichedBar[]> | null = null;
        try {
            series = (await this.getData(mode, p)).series ?? null;
        } catch (e) {
            this.logger.warn(
                `[${p.key}/${mode}] trade review: no price data (${errorMessage(e)}) — asked without bars`,
            );
        }
        const news = await this.newsForAssist(p, 10);
        const answer = await this.goldGeminiService.review(ask, series, { profile: p, news });
        return { asked: true, answer };
    }

    /** stores a review on its order, and says it in the log, the activity feed and (when something is proposed) Telegram */
    private async recordReview(
        p: InstrumentProfile,
        mode: string,
        uuid: string | null,
        review: TradeReview,
        id: string,
    ) {
        const acted = review.action !== 'HOLD' && review.action !== 'KEEP';
        const what =
            review.action === 'TIGHTEN'
                ? `TIGHTEN — stop ${review.stop != null ? fmtPrice(p, review.stop) : '-'} → ${review.new_stop != null ? fmtPrice(p, review.new_stop) : '-'}`
                : review.action;
        const outcome = !acted
            ? ''
            : review.applied
              ? ' (done)'
              : review.mode === 'advise'
                ? ' (advise: nothing was changed)'
                : ` (not done: ${review.note ?? 'unknown'})`;
        // the trigger by name and in words, the answer, what was done, and the AI's reason in its words
        const who =
            review.by === 'record' ? 'the record' : `AI${review.confidence == null ? '' : ` ${review.confidence}/10`}`;
        const line =
            `trade review of ${id} (${review.trigger}: ${review.why}): ${what}${outcome} — ` +
            `${who}: ${review.reason}` +
            ` · review mode ${review.mode}, ${
                review.by !== 'record'
                    ? 'AI asked'
                    : this.reviewAi()
                      ? 'the AI gave no answer (answered by the measured record)'
                      : 'AI not used (answered by the measured record)'
            }`;
        this.logger.log(`[${p.key}/${mode}] ${line}`);
        this.activity?.push(acted ? 'ok' : 'info', line, `${p.key}/${mode}`);
        if (uuid) {
            await this.ordersService
                .addReview(uuid, { ...review })
                .catch((e) => this.logger.warn(`could not store the trade review of ${id}: ${errorMessage(e)}`));
        }
        if (acted) {
            await this.telegramService
                .notifyInfo(
                    `🔎 [${p.key}] trade review of ${this.esc(id)}: ${this.esc(what)}${this.esc(outcome)}\n` +
                        `trigger: ${this.esc(review.why)}\n${review.by === 'record' ? 'the record' : `AI (${review.confidence ?? '-'}/10)`}: ${this.esc(review.reason)}`,
                )
                .catch((e) => this.logger.warn(`could not send the trade review notice: ${errorMessage(e)}`));
        }
    }

    /**
     * Trade review of one open position: when a trigger fires that has not been asked yet, the AI
     * is asked once and its answer, checked, is applied (act) or only recorded (advise).
     */
    private async reviewPosition(a: PositionToReview): Promise<boolean> {
        const setting = this.reviewMode();
        if (setting === 'off') return false;
        // no moment of an open position has a record that can answer it: without the AI there is no review
        if (!this.reviewAi()) return false;
        // the owner's switches: with no moment switched on, or nothing a review may do, nothing is asked
        const moments = new Set(this.reviewPositionMoments());
        const may = this.reviewActions();
        if (!moments.size || (!may.tighten && !may.close)) return false;
        const minGapR = this.reviewMinStopGapR();
        const minConfidence = this.reviewMinConfidence();
        const o = a.order;
        const mode = String(o.mode ?? '').toLowerCase() as GoldMode;
        if (!(mode in MODE_CFG)) return false;
        const now = Date.now();
        // nothing can be done while the market is shut, and the rollover hour is no time to close anything
        if (!marketStatus(new Date(now), a.prof.hours).open || inRollover(new Date(now))) return false;
        const id = `pos:${a.pid}`;
        const done = this.reviewedKeys(id, o.reviews);
        if (done.size >= REVIEW_LIMITS.maxPerTrade) return false;
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
        const view: PositionView = {
            mode,
            dir: a.dir,
            entry: a.entry,
            firstStop: a.firstStop,
            stop: a.stop,
            target: o.takeProfit ?? null,
            openedAt: num(a.pos.tradeData?.openTimestamp) || now,
            price: a.price,
            bestR: a.stt.bestR ?? 0,
        };
        let fired: Fired | null = positionTrigger(view, now, done, moments);
        // the rule has just proposed the other side on this instrument
        const rule = this.ruleSide?.get(a.prof.key);
        if (
            !fired &&
            moments.has('opposite_signal') &&
            rule &&
            rule.dir === -a.dir &&
            now - rule.at < RULE_SIDE_FRESH_MS &&
            !done.has('opposite_signal')
        ) {
            fired = {
                trigger: 'opposite_signal',
                key: 'opposite_signal',
                why: `the ${rule.mode} rule has just proposed a ${rule.dir > 0 ? 'BUY' : 'SELL'} on ${a.prof.key} (${rule.playbook || 'no playbook'}), against this position`,
            };
        }
        if (!fired) return false;

        const side = a.dir > 0 ? 'BUY' : 'SELL';
        const r = openR(view);
        const { asked, answer } = await this.askReview(a.prof, mode, {
            kind: 'position',
            mode,
            side,
            lots: num(a.pos.tradeData?.volume) / (a.prof.unitsPerLot * 100),
            entry: a.entry,
            firstStop: a.firstStop,
            stop: a.stop,
            target: view.target,
            price: a.price,
            openR: r,
            bestR: view.bestR,
            ageMin: (now - view.openedAt) / 60_000,
            playbook: o.playbookRef ?? null,
            entryReason: o.reason ?? null,
            trigger: fired.trigger,
            why: fired.why,
            others: a.others,
            limits: { tighten: may.tighten, close: may.close, minStopGapR: minGapR },
        });
        if (!asked) return false;
        this.markAsked(id, done, fired.key, !!answer);
        const review: TradeReview = {
            at: new Date(now).toISOString(),
            kind: 'position',
            trigger: fired.trigger,
            key: fired.key,
            why: fired.why,
            mode: setting,
            price: a.price,
            open_r: r,
            best_r: view.bestR,
            stop: a.stop,
            target: view.target,
            action: 'HOLD',
            new_stop: null,
            confidence: answer?.confidence ?? null,
            reason: answer?.reason ?? 'no usable answer from the AI: the trade is left as it is',
            applied: false,
            note: null,
        };
        if (answer) {
            const checked = checkPositionAnswer(view, answer, minGapR);
            review.action = checked.action;
            review.note = checked.refused;
            if (checked.action === 'TIGHTEN') review.new_stop = roundPrice(a.prof, checked.stop!);
            // the owner's limits on what a review may do: such an answer is recorded, nothing is changed
            const kept =
                checked.action === 'HOLD'
                    ? null
                    : checked.action === 'TIGHTEN' && !may.tighten
                      ? 'a review may not tighten a stop (the review limits): recorded only'
                      : checked.action === 'CLOSE' && !may.close
                        ? 'a review may not close a position (the review limits): recorded only'
                        : answer.confidence < minConfidence
                          ? `the AI's confidence ${answer.confidence}/10 is under the minimum of ${minConfidence} (the review limits): recorded only`
                          : null;
            if (kept) review.note = kept;
            if (setting === 'act' && checked.action !== 'HOLD' && !kept) {
                try {
                    if (checked.action === 'TIGHTEN' && a.dir * (review.new_stop! - a.stt.lastSl) <= 0) {
                        // the lock or the trail moved the stop while the answer was awaited: it is never moved back
                        review.note = `the stop is at ${fmtPrice(a.prof, a.stt.lastSl)} by now, past the proposed one`;
                    } else if (checked.action === 'TIGHTEN') {
                        await this.ctraderService.amendPositionSLTP(a.pid, review.new_stop!, o.takeProfit ?? undefined);
                        a.stt.lastSl = review.new_stop!;
                        // a stop past the entry is a lock: the +1R step has nothing left to do
                        if (a.dir * (review.new_stop! - a.entry) > 0) a.stt.be = true;
                        review.applied = true;
                    } else {
                        // the trade ledger reads this mark to label the close REVIEW instead of MANUAL
                        // and what the review said, so that the journal's CLOSED line can quote it
                        if (o.uuid) {
                            await this.ordersService.attachMeta(o.uuid, {
                                reviewCloseAt: new Date(now),
                                reviewClose: { why: review.why, confidence: review.confidence, reason: review.reason },
                            });
                        }
                        await this.ctraderService.closePosition(a.pid, num(a.pos.tradeData?.volume));
                        this.posMgr.delete(a.pid);
                        review.applied = true;
                    }
                } catch (e) {
                    review.note = `the broker refused: ${errorMessage(e)}`;
                }
            }
        }
        await this.recordReview(a.prof, mode, o.uuid ?? null, review, `position ${a.pid}`);
        return true;
    }

    /**
     * Trade review of the waiting entry orders this bot placed. The loop replaces a waiting order
     * with a new one, under a new id, at every round that still proposes it, so what is remembered
     * belongs to the setup (instrument, mode, side, level), not to one order. `mayAsk` false = a
     * question is already out in this pass: no second one is asked. A review without the AI
     * (GOLD_TRADE_REVIEW_AI off) asks nothing: the one moment the measured record answers by itself
     * (out of reach) is decided, every other moment is left alone. With the AI, that record is what
     * answers the out-of-reach moment when the AI cannot be asked or gives nothing usable.
     */
    private async reviewWaitingOrders(
        rec: ReconcileLike | null,
        lastPrice: (symbolId: number) => Promise<number | null>,
        mayAsk = true,
    ): Promise<void> {
        const setting = this.reviewMode();
        const seen = new Set<string>();
        if (setting !== 'off') {
            const now = Date.now();
            // the owner's switches: the moments reviewed, and the confidence an AI answer needs
            const orderMoments = new Set(this.reviewOrderMoments());
            const minConfidence = this.reviewMinConfidence();
            for (const key of INSTRUMENT_KEYS) {
                const p = INSTRUMENTS[key];
                const symbolId = this.instruments.cachedSymbolId(p);
                if (!symbolId) continue;
                for (const w of workingEntries(rec, symbolId)) {
                    if (w.kind !== 'pending' || !w.clientOrderId.startsWith('gold-')) continue;
                    if (this.cancelledInPass?.has(w.id)) continue;
                    const mode = (w.clientOrderId.split('-')[1] ?? '') as GoldMode;
                    if (!(mode in MODE_CFG)) continue;
                    const dir = w.side === 'BUY' ? 1 : -1;
                    const tolerance = p.pip * DUPLICATE_PIPS;
                    // a round that was already running when a review cancelled this setup has sent it again
                    const dropped = this.reviewDropped?.get(this.sk(mode, p));
                    if (
                        setting === 'act' &&
                        dropped?.side === w.side &&
                        Math.abs(dropped.entry - w.price) <= tolerance
                    ) {
                        await this.cancelWaiting(w, key, mode, `a trade review cancelled this setup (${dropped.why})`);
                        continue;
                    }
                    const setup = this.setups?.get(this.sk(mode, p));
                    const same = setup && setup.side === w.side && Math.abs(setup.entry - w.price) <= tolerance;
                    // the order's own record: its stop, its target and why it was placed
                    const doc = await this.orderRecord(w.clientOrderId);
                    const since = same ? setup.since : doc?.createdAt ? new Date(doc.createdAt).getTime() : now;
                    const id = `ord:${p.key}:${mode}:${w.side}:${since}`;
                    seen.add(id);
                    if (!marketStatus(new Date(now), p.hours).open || inRollover(new Date(now))) continue;
                    const done = this.reviewedKeys(id, doc?.reviews);
                    if (done.size >= REVIEW_LIMITS.maxPerTrade) continue;
                    const price = await lastPrice(symbolId);
                    if (price == null) continue;
                    const raw = ((rec?.order ?? []) as any[]).find((x) => Number(x.orderId ?? 0) === w.id);
                    const view: OrderView = {
                        mode,
                        dir,
                        // an order with a limit price is a LIMIT order; a stop order carries a stop price only
                        kind: Number(raw?.limitPrice ?? 0) > 0 ? 'LIMIT' : 'STOP',
                        entry: w.price,
                        stop: doc?.stopLoss ?? null,
                        target: doc?.takeProfit ?? null,
                        since,
                        price,
                    };
                    const withAi = this.reviewAi();
                    const fired = orderTrigger(view, now, done, withAi, orderMoments);
                    if (!fired) continue;
                    // without the AI only a moment with a measured record of its own fires (out of
                    // reach), and that record answers it: no question, so no AI call, no waiting for
                    // a free question and no cap of the day. With the AI, the AI answers every moment
                    let verdict = withAi ? null : (fired.record ?? null);
                    if (!withAi && !verdict) continue;
                    let answer: ReviewAnswer | null = null;
                    if (!verdict) {
                        if (!mayAsk) continue;
                        const reply = await this.askReview(p, mode, {
                            kind: 'order',
                            mode,
                            side: w.side,
                            lots: null,
                            entry: view.entry,
                            firstStop: view.stop,
                            stop: view.stop,
                            target: view.target,
                            price,
                            openR: null,
                            bestR: null,
                            ageMin: (now - since) / 60_000,
                            playbook: doc?.playbookRef ?? null,
                            entryReason: doc?.reason ?? null,
                            trigger: fired.trigger,
                            why: fired.why,
                            others: this.exposureLines(rec, null).filter(
                                (l) => l !== `${p.key} ${w.side} waiting at ${fmtPrice(p, w.price)}`,
                            ),
                        });
                        if (reply.asked) mayAsk = false;
                        if (reply.answer) {
                            this.markAsked(id, done, fired.key, true);
                            answer = reply.answer;
                        } else if (fired.record) {
                            // the AI could not be asked (no key, the day's reviews or the month's AI
                            // calls used up) or gave nothing usable: a moment with a measured record
                            // of its own is not left open for that, the record answers it
                            verdict = fired.record;
                        } else {
                            if (!reply.asked) continue;
                            this.markAsked(id, done, fired.key, false);
                        }
                    }
                    const checked = verdict
                        ? { action: verdict.action, refused: null }
                        : answer
                          ? checkOrderAnswer(answer)
                          : { action: 'KEEP' as const, refused: null };
                    // an AI answer under the owner's minimum confidence is recorded, the order stays
                    const unsure =
                        !verdict && answer && checked.action === 'CANCEL' && answer.confidence < minConfidence
                            ? `the AI's confidence ${answer.confidence}/10 is under the minimum of ${minConfidence} (the review limits): recorded only`
                            : null;
                    const review: TradeReview = {
                        at: new Date(now).toISOString(),
                        kind: 'order',
                        trigger: fired.trigger,
                        key: fired.key,
                        why: fired.why,
                        mode: setting,
                        price,
                        open_r: null,
                        best_r: null,
                        stop: view.stop,
                        target: view.target,
                        action: checked.action,
                        new_stop: null,
                        confidence: answer?.confidence ?? null,
                        reason:
                            verdict?.reason ??
                            answer?.reason ??
                            'no usable answer from the AI: the order is left as it is',
                        ...(verdict ? { by: 'record' as const } : {}),
                        applied: false,
                        note: unsure ?? checked.refused,
                    };
                    const label = `the waiting ${w.side} order at ${fmtPrice(p, w.price)}`;
                    await this.recordReviewOfOrder(
                        p,
                        mode,
                        symbolId,
                        w,
                        review,
                        label,
                        setting === 'act' && checked.action === 'CANCEL' && !unsure,
                    );
                    // a cancel the broker refused is tried once more at the next look, then left
                    if (verdict) {
                        this.markAsked(id, done, fired.key, !review.note?.startsWith('the broker refused'));
                    }
                }
            }
        }
        for (const key of [...(this.reviewDone?.keys() ?? [])]) {
            if (key.startsWith('ord:') && !seen.has(key)) this.forgetReviews(key);
        }
    }

    /** the record of an order, or null when there is none or it cannot be read */
    private async orderRecord(uuid: string): Promise<ReviewedOrder | null> {
        try {
            return (await this.ordersService.findByUuid(uuid)) as ReviewedOrder | null;
        } catch {
            return null;
        }
    }

    /** a waiting order's review: the cancel when it was asked for, then the record and the notices */
    private async recordReviewOfOrder(
        p: InstrumentProfile,
        mode: GoldMode,
        symbolId: number,
        w: WorkingEntry,
        review: TradeReview,
        label: string,
        cancel: boolean,
    ) {
        if (cancel) {
            const why = `a trade review cancelled it (${review.trigger}): ${review.reason}`;
            try {
                // the answer took a while, and the loop may have replaced the order meanwhile: what is
                // cancelled is whatever waits for this setup now (same mode, side and level)
                const fresh = (await this.ctraderService.getPositions()) as ReconcileLike | null;
                const waiting = workingEntries(fresh, symbolId).filter(
                    (x) =>
                        x.kind === 'pending' &&
                        x.clientOrderId.startsWith(`gold-${mode}-`) &&
                        x.side === w.side &&
                        Math.abs(x.price - w.price) <= p.pip * DUPLICATE_PIPS,
                );
                if (!waiting.length)
                    review.note = 'the order is no longer waiting (filled, expired or cancelled meanwhile)';
                for (const x of waiting) {
                    await this.ctraderService.cancelOrder(x.id);
                    review.applied = true;
                    await this.ordersService
                        .updateOrderStatus(x.clientOrderId, 'CANCELLED', {
                            cancelReason: why,
                            cancelledAt: new Date(Date.now()),
                        })
                        .catch((e) =>
                            this.logger.warn(`could not mark order ${x.clientOrderId} cancelled: ${errorMessage(e)}`),
                        );
                }
                if (review.applied) {
                    // the rule would send the same order again at its next round
                    (this.reviewDropped ??= new Map()).set(this.sk(mode, p), {
                        side: w.side,
                        entry: w.price,
                        why: review.reason,
                    });
                }
            } catch (e) {
                review.note = `the broker refused: ${errorMessage(e)}`;
            }
        }
        await this.recordReview(p, mode, w.clientOrderId || null, review, label);
    }

    /**
     * The day-trend rule in force: instrument -> lookback in days. Nothing set, a blank line and a
     * value that cannot be read are all the built-in default (RULE_DEFAULTS.day_trend); only "off"
     * switches the rule off. An unreadable value is reported once.
     */
    private dayTrendRule(): DayTrendRule {
        const text = this.cfgOr('GOLD_DAY_TREND', RULE_DEFAULTS.day_trend);
        const rule = parseDayTrend(text);
        if (rule) return rule;
        if (this.dayTrendUnread !== text) {
            this.dayTrendUnread = text;
            this.logger.warn(
                `GOLD_DAY_TREND="${text}" cannot be read: the default applies (${RULE_DEFAULTS.day_trend})`,
            );
        }
        return parseDayTrend(RULE_DEFAULTS.day_trend) ?? {};
    }

    /**
     * The daily bars of an instrument for the day-trend rule, oldest first. Read from the broker
     * again once the running daily bar has ended, and at least every six hours; a failed read is
     * not kept, so the next round asks again.
     */
    private async dayBarsOf(p: InstrumentProfile, days: number): Promise<{ ts: number; close: number }[]> {
        const now = Date.now();
        const n = days + DAY_TREND_SPARE_BARS;
        const hit = this.dayBars?.get(p.key);
        if (hit && hit.n >= n) {
            const age = now - hit.at;
            const last = hit.bars[hit.bars.length - 1];
            const dayEnded = !last || now >= last.ts + INTERVAL_MS['1d'];
            if (age < 6 * 3_600_000 && !(dayEnded && age > 10 * 60_000)) return hit.bars;
        }
        const bars = (await this.goldBuilderService.dailyBars(p, n)).map((b) => ({ ts: b.ts, close: b.close }));
        (this.dayBars ??= new Map()).set(p.key, { bars, at: now, n });
        return bars;
    }

    /**
     * The day-trend rule (domain/day-trend.ts), for an instrument that has it on: an intraday
     * proposal against the side the daily close moved over the lookback is a round without a
     * proposal. So is one whose trend cannot be read (the broker gave no daily bars, or too few):
     * the rule was measured as "no change known = not traded". Off by default.
     */
    private async dropIfAgainstDayTrend(
        mode: GoldMode,
        p: InstrumentProfile,
        rule: GoldDecision,
        trace?: RoundTrace,
    ): Promise<GoldDecision> {
        if (mode !== 'intraday' || rule.order_type === 'NO_TRADE') return rule;
        const days = this.dayTrendRule()[p.key];
        if (!days) return rule;
        const side = rule.order_type.startsWith('BUY') ? 'BUY' : 'SELL';
        let trend: 1 | -1 | 0 = 0;
        let why: string;
        try {
            const bars = await this.dayBarsOf(p, days);
            const now = Date.now();
            trend = dayTrendSide(bars, days, now);
            const c = dayTrendCloses(bars, days, now);
            why = !c
                ? `the broker gave ${bars.length} daily bars, too few for ${days} days`
                : trend === 0
                  ? `the daily close is where it was ${days} days ago (${fmtPrice(p, c.last)})`
                  : `the daily close ${trend > 0 ? 'rose' : 'fell'} from ${fmtPrice(p, c.earlier)} to ${fmtPrice(p, c.last)} over ${days} days`;
        } catch (e) {
            why = `the daily bars could not be read (${errorMessage(e)})`;
            this.logger.warn(`[${mode}] ${p.key} day trend: ${why}`);
        }
        if (trace) trace.guards.day_trend = `${days} days: ${trend > 0 ? 'up' : trend < 0 ? 'down' : 'not known'}`;
        if ((side === 'BUY' && trend > 0) || (side === 'SELL' && trend < 0)) return rule;
        const reason =
            trend === 0
                ? `${rule.playbook_ref}: the ${side} setup is not traded — the day-trend rule is on for ${p.key} and its daily trend is not known (${why})`
                : `${rule.playbook_ref}: the ${side} setup is against the daily trend (${why}) — the day-trend rule is on for ${p.key}, so only ${trend > 0 ? 'BUY' : 'SELL'} setups are traded`;
        return {
            ...rule,
            order_type: 'NO_TRADE',
            entry: null,
            sl: null,
            tp1: null,
            tp2: null,
            rr_tp1: null,
            confidence: 0,
            valid_until_utc: null,
            reason,
            analysis_summary: reason,
            near_miss: false,
            near_miss_rule: undefined,
        };
    }

    /**
     * A setup a trade review cancelled is not sent again for as long as the rule keeps proposing
     * the same side at the same level (within the duplicate guard's 3 pips). Another level, the
     * other side or no proposal ends the block. Returns the decision to go on with.
     */
    private dropIfReviewCancelled(mode: GoldMode, p: InstrumentProfile, rule: GoldDecision): GoldDecision {
        const key = this.sk(mode, p);
        const dropped = this.reviewDropped?.get(key);
        if (!dropped) return rule;
        if (rule.order_type === 'NO_TRADE' || rule.entry == null) {
            // a rule that could not look says nothing about the setup: the block stays
            if (!/^(TA error|Not enough)/.test(rule.reason ?? '')) this.reviewDropped?.delete(key);
            return rule;
        }
        const side = rule.order_type.startsWith('BUY') ? 'BUY' : 'SELL';
        if (side !== dropped.side || Math.abs(rule.entry - dropped.entry) > p.pip * DUPLICATE_PIPS) {
            this.reviewDropped?.delete(key);
            return rule;
        }
        const reason = `${rule.playbook_ref}: the ${side} setup at ${fmtPrice(p, rule.entry)} was cancelled by a trade review (${dropped.why}). It is not sent again until the rule proposes another one`;
        return {
            ...rule,
            order_type: 'NO_TRADE',
            entry: null,
            sl: null,
            tp1: null,
            tp2: null,
            rr_tp1: null,
            confidence: 0,
            valid_until_utc: null,
            reason,
            analysis_summary: reason,
            near_miss: false,
            near_miss_rule: undefined,
        };
    }

    /** remembers the side the rule proposes on an instrument: a position on the other side is then reviewed */
    private noteRuleSide(mode: GoldMode, p: InstrumentProfile, rule: GoldDecision) {
        if (rule.order_type === 'NO_TRADE') return;
        (this.ruleSide ??= new Map()).set(p.key, {
            dir: rule.order_type.startsWith('BUY') ? 1 : -1,
            at: Date.now(),
            mode,
            playbook: rule.playbook_ref ?? '',
        });
    }

    /** account floor (GOLD_MIN_BALANCE_USD): below this balance no new trade is opened; 0 = no floor */
    private minBalanceUsd(): number {
        const v = parseFloat(this.cfg('GOLD_MIN_BALANCE_USD', '0'));
        return Number.isFinite(v) && v > 0 ? v : 0;
    }

    /**
     * Why the account floor stops new trades right now, or null. Below the floor nothing new is
     * opened until the owner changes the setting; open positions keep their stop and target. A
     * balance that cannot be read counts as below it (as with the daily stop: unknown = no trading).
     */
    private async accountFloorBlock(trace?: RoundTrace): Promise<string | null> {
        const floor = this.minBalanceUsd();
        if (!(floor > 0)) return null;
        const { balance } = await this.account.summary(60_000);
        if (trace) trace.guards.balance_usd = balance;
        if (balance == null) {
            return `the account balance cannot be read, and this account has a floor of ${floor} USD — no new trades`;
        }
        if (balance < floor) {
            return `the balance ${balance.toFixed(2)} USD is below the account floor of ${floor} USD — no new trades until the floor is changed`;
        }
        return null;
    }

    /** modes whose waiting order is cancelled once the rule no longer proposes it (GOLD_CANCEL_STALE; "off" = none) */
    private cancelStaleModes(): GoldMode[] {
        return this.cfgOr('GOLD_CANCEL_STALE', RULE_DEFAULTS.cancel_stale.join(','))
            .split(',')
            .map((m) => m.trim().toLowerCase())
            .filter((m): m is GoldMode => m in MODE_CFG);
    }

    /**
     * Cancel this mode's waiting order when the rule, having just looked, no longer proposes that
     * trade: no setup any more, or a setup on the other side.
     *
     * A swing LIMIT order lives 24 hours (a position order 120) and nothing used to take it away
     * when its reason went: it could fill long after the trend it was built on had turned. In the
     * replay a quarter of the swing fills came from such orders; they did no better than the others
     * (docs/strategy-research.md, addendum H).
     *
     * Not cancelled: an order the rule still proposes (even when the AI vetoes sending it again),
     * anything while the AI may place orders of its own (lead / AI only: the rule's silence says
     * nothing about those), and anything when the rule could not look (no data, an error) or the
     * broker could not be read.
     */
    private async cancelStale(mode: GoldMode, p: InstrumentProfile, symbolId: number, rule: GoldDecision) {
        if (!this.cancelStaleModes().includes(mode)) return;
        const ai = this.aiMode();
        if (ai === 'lead' || ai === 'ai_only') return;
        const noTrade = rule.order_type === 'NO_TRADE';
        if (noTrade && /^(TA error|Not enough)/.test(rule.reason ?? '')) return;
        const wanted = noTrade ? null : rule.order_type.startsWith('BUY') ? 'BUY' : 'SELL';
        let rec: ReconcileLike | null;
        try {
            rec = (await this.ctraderService.getPositions()) as ReconcileLike | null;
        } catch (e) {
            this.logger.warn(`[${p.key}/${mode}] could not read working orders (${errorMessage(e)}) — none cancelled`);
            return;
        }
        const stale = workingEntries(rec, symbolId).filter(
            (w) => w.kind === 'pending' && w.clientOrderId.startsWith(`gold-${mode}-`) && w.side !== wanted,
        );
        const why = wanted
            ? `the ${mode} rule now proposes a ${wanted}`
            : `the ${mode} rule no longer proposes this trade`;
        for (const w of stale) await this.cancelWaiting(w, p.key, mode, why);
    }

    /**
     * Modes whose waiting orders are cancelled once the mode's window has closed: scalp, intraday or
     * none (the default; unreadable = none). A dashboard setting ("When a window closes", beside
     * the sessions), not read from the environment.
     */
    cancelAtCloseModes(): WindowMode[] {
        return (
            pickNames(this.saved('GOLD_CANCEL_AT_WINDOW_CLOSE', RULE_DEFAULTS.cancel_at_window_close), WINDOW_MODES) ??
            []
        );
    }

    /**
     * A window of a mode stops new orders, not the ones already waiting: an intraday stop order sent
     * a minute before the close of its window lives for two more hours at the broker and can fill
     * in a market the mode was never meant to trade. With the mode switched on in the dashboard,
     * its waiting orders are cancelled at the first look after the window has closed. Positions are left alone. Off by default, and not measured: the replay
     * lets a waiting order live to its expiry, as the loop did before this setting.
     */
    private async cancelAtWindowClose(rec: ReconcileLike | null) {
        const modes = this.cancelAtCloseModes();
        if (!modes.length || !rec) return;
        const { min } = this.etInfo(new Date(Date.now()));
        for (const key of INSTRUMENT_KEYS) {
            const p = INSTRUMENTS[key];
            const id = this.instruments.cachedSymbolId(p);
            if (!id) continue;
            for (const w of workingEntries(rec, id)) {
                if (w.kind !== 'pending' || !w.clientOrderId.startsWith('gold-')) continue;
                if (this.cancelledInPass?.has(w.id)) continue;
                const mode = w.clientOrderId.split('-')[1] ?? '';
                if (!(modes as string[]).includes(mode)) continue;
                if (!outsideWindows(mode, this.scheduled(p).session, min)) continue;
                await this.cancelWaiting(
                    w,
                    key,
                    mode,
                    `the ${mode} window has closed, and an order of that window is not left to fill outside it`,
                );
            }
        }
    }

    /** waiting entry orders are cancelled once the loop has been off for five minutes (GOLD_CANCEL_ON_STOP) */
    private cancelOnStop(): boolean {
        return this.cfgOr('GOLD_CANCEL_ON_STOP', String(RULE_DEFAULTS.cancel_on_stop)).toLowerCase() === 'true';
    }

    /** minutes a setup of this mode may wait for its fill (GOLD_MAX_WAIT_MIN_<MODE>); 0 = no cap */
    private maxWaitMin(mode: GoldMode): number {
        const v = parseFloat(
            this.cfgOr(`GOLD_MAX_WAIT_MIN_${mode.toUpperCase()}`, String(RULE_DEFAULTS.max_wait_min[mode])),
        );
        return Number.isFinite(v) && v > 0 ? v : 0;
    }

    /**
     * How long the rule has been proposing this very setup: the same side at the same level (within
     * the duplicate guard's 3 pips), round after round without a break. A round in which it proposes
     * nothing, the other side or another level starts a new setup. In memory only: after a restart
     * the count starts again, and the order's own expiry at the broker still ends it on time.
     */
    private setupAge(
        mode: GoldMode,
        p: InstrumentProfile,
        rule: GoldDecision,
    ): { since: number; ageMs: number } | null {
        const key = this.sk(mode, p);
        if (rule.order_type === 'NO_TRADE' || rule.entry == null) {
            // a rule that could not look says nothing about the setup: its age stays
            if (!/^(TA error|Not enough)/.test(rule.reason ?? '')) this.setups.delete(key);
            return null;
        }
        const side: 'BUY' | 'SELL' = rule.order_type.startsWith('BUY') ? 'BUY' : 'SELL';
        const now = Date.now();
        const cur = this.setups.get(key);
        const same = cur && cur.side === side && Math.abs(cur.entry - rule.entry) <= p.pip * DUPLICATE_PIPS;
        const setup = same ? cur : { side, entry: rule.entry, since: now };
        this.setups.set(key, setup);
        return { since: setup.since, ageMs: now - setup.since };
    }

    /**
     * A setup that has waited its time without filling is dropped: its order is cancelled and it is
     * not sent again for as long as the rule keeps proposing that same setup. The thesis behind a
     * pullback order is the market of the hour it was found in; a day later it is another market
     * (docs/strategy-research.md, addendum J). Returns the decision to go on with.
     */
    private async dropIfWaitedTooLong(
        mode: GoldMode,
        p: InstrumentProfile,
        symbolId: number,
        rule: GoldDecision,
    ): Promise<GoldDecision> {
        const age = this.setupAge(mode, p, rule);
        const capMin = this.maxWaitMin(mode);
        if (!age || !capMin || age.ageMs < capMin * 60_000) return rule;
        const side = rule.order_type.startsWith('BUY') ? 'BUY' : 'SELL';
        const hours = (m: number) => `${Math.round((m / 60) * 10) / 10} h`;
        const why = `it has waited ${hours(age.ageMs / 60_000)} without filling (limit ${hours(capMin)})`;
        try {
            const rec = (await this.ctraderService.getPositions()) as ReconcileLike | null;
            const mine = workingEntries(rec, symbolId).filter(
                (w) => w.kind === 'pending' && w.clientOrderId.startsWith(`gold-${mode}-`) && w.side === side,
            );
            for (const w of mine) await this.cancelWaiting(w, p.key, mode, why);
        } catch (e) {
            this.logger.warn(`[${p.key}/${mode}] could not read working orders (${errorMessage(e)}) — none cancelled`);
        }
        const reason = `${rule.playbook_ref}: the ${side} setup at ${fmtPrice(p, rule.entry!)} is dropped — ${why}. It is not sent again until the rule proposes another one`;
        return {
            ...rule,
            order_type: 'NO_TRADE',
            entry: null,
            sl: null,
            tp1: null,
            tp2: null,
            rr_tp1: null,
            confidence: 0,
            valid_until_utc: null,
            reason,
            analysis_summary: reason,
            near_miss: false,
            near_miss_rule: undefined,
        };
    }

    /** every "KEY/mode" the loop runs rounds for under the present selection */
    private watchedPairs(): string[] {
        return this.enabledInstruments().flatMap((p) => this.tradableModesFor(p).map((m) => `${p.key}/${m}`));
    }

    /**
     * A change of the selection (another profile, other boxes ticked) can leave a waiting order
     * behind for a mode or an instrument the loop no longer trades. No round looks at that order
     * again: neither the stale check nor the wait cap runs for it, and with the loop on the
     * unattended rule below does not fire either. So the waiting orders of what was just
     * deselected are cancelled, once, at the next look at the broker. An order placed by hand
     * later for such a mode is not touched. GOLD_CANCEL_ON_STOP=false keeps the orders.
     */
    private async cancelDeselected(rec: ReconcileLike | null) {
        const dropped = this.deselected;
        if (!dropped?.size || !rec) return;
        this.deselected = undefined;
        if (!this.cancelOnStop()) return;
        const watched = new Set(this.watchedPairs());
        for (const pair of dropped) {
            if (watched.has(pair)) continue; // selected again in the meantime
            const [key, mode] = pair.split('/');
            if (!isInstrumentKey(key)) continue;
            const id = this.instruments.cachedSymbolId(INSTRUMENTS[key]);
            if (!id) continue;
            for (const w of workingEntries(rec, id)) {
                if (w.kind !== 'pending' || !w.clientOrderId.startsWith(`gold-${mode}-`)) continue;
                await this.cancelWaiting(
                    w,
                    key,
                    mode,
                    `the loop no longer trades ${mode} on ${key}, so nobody is watching this order`,
                );
            }
        }
    }

    /**
     * With the loop off nobody looks at the market, yet its waiting orders would still fill. Once
     * the loop has been off for a few minutes (longer than a restart or a change of the selection)
     * every waiting entry order this bot placed is cancelled. Positions are left alone: they keep
     * their stop, target and management. GOLD_CANCEL_ON_STOP=false keeps the orders.
     */
    private async cancelUnattended(rec: ReconcileLike | null) {
        if (this.isEnabled()) {
            this.loopOffSince = null;
            return;
        }
        if (!this.cancelOnStop()) return;
        const now = Date.now();
        this.loopOffSince ??= now;
        if (now - this.loopOffSince < LOOP_OFF_GRACE_MS) return;
        for (const key of INSTRUMENT_KEYS) {
            const id = this.instruments.cachedSymbolId(INSTRUMENTS[key]);
            if (!id) continue;
            for (const w of workingEntries(rec, id)) {
                if (w.kind !== 'pending' || !w.clientOrderId.startsWith('gold-')) continue;
                const mode = w.clientOrderId.split('-')[1] ?? '';
                await this.cancelWaiting(w, key, mode, 'the loop is off, so nobody is watching this order');
            }
        }
    }

    private async cancelWaiting(w: WorkingEntry, key: string, mode: string, why: string) {
        try {
            await this.ctraderService.cancelOrder(w.id);
        } catch (e) {
            this.logger.warn(`[${key}/${mode}] could not cancel waiting order ${w.id}: ${errorMessage(e)}`);
            return;
        }
        this.cancelledInPass?.add(w.id);
        const text = `cancelled the waiting ${w.side} order @ ${w.price}: ${why}`;
        this.logger.log(`[${key}/${mode}] ${text}`);
        this.activity.push('info', text, `${key}/${mode}`);
        if (w.clientOrderId) {
            await this.ordersService
                .updateOrderStatus(w.clientOrderId, 'CANCELLED', {
                    cancelReason: why,
                    cancelledAt: new Date(Date.now()),
                })
                .catch((e) =>
                    this.logger.warn(`could not mark order ${w.clientOrderId} cancelled: ${errorMessage(e)}`),
                );
        }
    }

    /** exit shape of a mode (GOLD_EXIT_<MODE>, "<target>:<stop>"); null = the rule's own stop and target */
    private exitShapeFor(mode: GoldMode): ExitShape | null {
        return parseExitShape(this.cfg(`GOLD_EXIT_${mode.toUpperCase()}`, ''));
    }

    /** share of the stop distance the swap of a swing/position trade may cost (GOLD_SWAP_MAX_COST_R); 0 = no check */
    private swapMaxCostR(): number {
        const v = parseFloat(this.cfgOr('GOLD_SWAP_MAX_COST_R', String(RULE_DEFAULTS.swap_max_cost_r)));
        return Number.isFinite(v) && v > 0 ? v : 0;
    }

    /** New York minute of the scalp time exit (GOLD_SCALP_FLAT_ET, "HH:MM"); null = no time exit ("off") */
    private scalpFlatMinute(): number | null {
        return parseFlatTime(this.cfgOr('GOLD_SCALP_FLAT_ET', RULE_DEFAULTS.scalp_flat_et));
    }

    /**
     * Close a scalp position that has reached its time exit (domain/time-exit.ts). True when the
     * position is due, whether or not the close went through: with the market closed it waits for
     * the reopen, and a refused close is tried again every few minutes.
     */
    private async timeExit(
        pid: number,
        pos: any,
        o: { uuid: string; mode?: string | null },
        prof: InstrumentProfile,
    ): Promise<boolean> {
        const flatMin = this.scalpFlatMinute();
        if (flatMin == null || String(o.mode ?? '').toUpperCase() !== 'SCALP') return false;
        const num = (v: any) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));
        const openedAt = num(pos.tradeData?.openTimestamp);
        if (!(openedAt > 0)) return false;
        const now = Date.now();
        if (now < scalpFlatAt(openedAt, flatMin)) return false;
        if (!marketStatus(new Date(now), prof.hours).open) return true;
        const tried = this.flatTried.get(pid);
        if (tried && now - tried.at < FLAT_RETRY_MS) return true;
        const at = this.cfgOr('GOLD_SCALP_FLAT_ET', RULE_DEFAULTS.scalp_flat_et);
        try {
            // the trade ledger reads this mark to label the close TIME instead of MANUAL
            await this.ordersService.attachMeta(o.uuid, { timeExitAt: new Date(now) });
            await this.ctraderService.closePosition(pid, num(pos.tradeData?.volume));
            this.flatTried.set(pid, { at: now, told: true });
            this.posMgr.delete(pid);
            this.logger.log(`[${prof.key} TIME] scalp position ${pid} closed at its time exit (${at} New York)`);
            await this.telegramService.notifyOrderSuccess(
                `⏱ [${prof.key}] scalp position ${pid} closed at its time exit (${at} New York)`,
            );
        } catch (e) {
            this.flatTried.set(pid, { at: now, told: true });
            this.logger.error(`[${prof.key} TIME] could not close scalp position ${pid}: ${errorMessage(e)}`);
            if (!tried?.told) {
                await this.telegramService.notifyError(
                    `[${prof.key}] scalp position ${pid} is past its time exit (${at} New York) and could not be closed: ${this.esc(errorMessage(e))}. Trying again every ${FLAT_RETRY_MS / 60_000} minutes.`,
                );
            }
        }
        return true;
    }

    isEnabled(): boolean {
        if (this.runtimeEnabled !== null) return this.runtimeEnabled;
        return this.configService.get<string>('GOLD_AUTOMATE_ENABLED', 'false').toLowerCase() === 'true';
    }

    enabledModes(): GoldMode[] {
        if (this.runtimeModes?.length) return this.runtimeModes;
        return this.cfg('GOLD_MODES', 'swing')
            .split(',')
            .map((m) => m.trim().toLowerCase())
            .filter((m): m is GoldMode => m in MODE_CFG);
    }

    /**
     * The intraday sessions the loop trades, in day order: picked on the Bot page or by a risk
     * profile, else GOLD_INTRADAY_SESSIONS, else London open alone (domain/intraday-sessions.ts).
     */
    intradaySessions(): IntradaySessionKey[] {
        if (this.runtimeSessions?.length) return this.runtimeSessions;
        return (
            parseIntradaySessions(this.cfgOr('GOLD_INTRADAY_SESSIONS', DEFAULT_INTRADAY_SESSIONS.join(','))) ?? [
                ...DEFAULT_INTRADAY_SESSIONS,
            ]
        );
    }

    /**
     * Every intraday session there is to pick from, in the order of a trading day: its hours on the
     * instrument (New York minutes), the range it breaks and what it made alone in the replay.
     */
    intradaySessionOptions(p: InstrumentProfile = this.profile) {
        return INTRADAY_SESSION_KEYS.map((k) => {
            const x = INTRADAY_SESSIONS[k];
            const [from, to] = sessionWindow(k, p.session);
            return {
                key: k,
                name: x.name,
                range: x.rangeName,
                from,
                to,
                fills_per_week: x.measured.fillsPerWeek,
                mean_r: x.measured.meanR,
            };
        });
    }

    /** the instrument with the intraday hours of the selected sessions: what the session gate and the schedule read */
    private scheduled(p: InstrumentProfile): InstrumentProfile {
        const picked = this.intradaySessions();
        if (picked.length === 1 && picked[0] === LONDON) return p;
        const key = `${p.key}|${picked.join(',')}`;
        const cache = (this.scheduledCache ??= new Map());
        let out = cache.get(key);
        if (!out) {
            out = { ...p, session: withIntradaySessions(p.session, picked) };
            cache.set(key, out);
        }
        return out;
    }

    /** the session that trades intraday on this instrument at `now`; null outside every selected session */
    private intradaySessionAt(p: InstrumentProfile, now: Date = new Date()): IntradaySession | null {
        return sessionAt(this.intradaySessions(), p.session, etParts(now).min);
    }

    /**
     * Where the first break of a side is remembered. The Asian range (scalp, and intraday in the
     * London-open session): the UTC day, as it has always been. Another intraday session: its
     * range, which may lie across two UTC days, under a key of its own.
     */
    private breakSlot(
        p: InstrumentProfile,
        mode: GoldMode,
        side: string,
        now: Date = new Date(),
    ): { key: string; period: string; session: IntradaySession | null } {
        const key = `${p.key}:${mode}:${side}`;
        const day = { key, period: now.toISOString().slice(0, 10), session: null };
        // London open alone (the default): the UTC day whatever the clock says, exactly as before
        const selected = this.intradaySessions();
        if (mode !== 'intraday' || (selected.length === 1 && selected[0] === LONDON)) return day;
        const session = this.intradaySessionAt(p, now);
        if (!session || session.key === LONDON) return day;
        return { key: `${key}:${session.key}`, period: breakPeriod(session, now.getTime()), session };
    }

    /**
     * โหมดที่ "ตราสารนี้" เทรดได้จริง = โหมดที่เปิดไว้ ∩ โหมดที่ตราสารรองรับ
     *
     * ทองถูกจำกัดไว้ที่ scalp/intraday เพราะไม้ต่ำสุด 0.01 lot ของทองเสี่ยง ~$1/จุด
     * พอ SL กว้างแบบ swing (~35 จุด) ไม้ต่ำสุดก็เสี่ยง ~$35 แล้ว ลดกว่านี้ไม่ได้
     * = ตั้งงบเสี่ยงต่อไม้เท่าไหร่ก็ไม่มีผล (ดู InstrumentProfile.tradableModes)
     * แก้ได้ที่ env GOLD_MODES_<KEY> ถ้าจะยอมรับความเสี่ยงนั้น
     */
    tradableModesFor(p: InstrumentProfile): GoldMode[] {
        const allowed = this.allowedModesFor(p);
        return this.enabledModes().filter((m) => allowed.includes(m));
    }

    /** modes this instrument may trade at all, selected or not (env GOLD_MODES_<KEY>, else the profile, else every mode) */
    allowedModesFor(p: InstrumentProfile): GoldMode[] {
        const raw = this.cfg(`GOLD_MODES_${p.key}`, '');
        const allowed = raw
            ? raw
                  .split(',')
                  .map((m) => m.trim().toLowerCase())
                  .filter((m): m is GoldMode => m in MODE_CFG)
            : p.tradableModes;
        return allowed?.length ? allowed : (Object.keys(MODE_CFG) as GoldMode[]);
    }

    /** โหมดที่ตราสารนี้ "ไม่ให้เทรด" (ไว้บอกเหตุผลบน dashboard) */
    blockedModesFor(p: InstrumentProfile): GoldMode[] {
        const ok = this.tradableModesFor(p);
        return this.enabledModes().filter((m) => !ok.includes(m));
    }

    /**
     * ตราสารที่ loop วนเทรดพร้อมกัน — ไม่ตั้งอะไรเลย = ใช้ตัว active เดียว (พฤติกรรมเดิม
     * ก่อนมีหลายตราสาร) ตั้งได้จาก dashboard/env ให้เลือกกี่ตัวก็ได้ หรือครบทั้ง 4 ตัวเลย
     * (XAUUSD/EURUSD/GBPUSD/USDJPY) — คนละเรื่องกับ instruments.setActive() ที่เป็น
     * "ตราสารที่เลือกดูบนหน้าเว็บ/สั่งรันเอง" ตัวนี้คือ "ตราสารที่ loop อัตโนมัติจะวนเทรด"
     */
    enabledInstruments(): InstrumentProfile[] {
        const raw = this.runtimeInstruments ?? this.cfg('GOLD_INSTRUMENTS', '');
        if (!raw) return [this.profile];
        const keys = raw
            .split(',')
            .map((k) => k.trim().toUpperCase())
            .filter((k) => isInstrumentKey(k));
        return keys.length ? keys.map((k) => INSTRUMENTS[k]) : [this.profile];
    }

    getStatus() {
        const prof = this.profile;
        const prefix = `${prof.key}:`;
        const out: Record<string, ModeState> = {};
        for (const [key, s] of this.state) if (key.startsWith(prefix)) out[key.slice(prefix.length)] = s;
        const pending: Record<string, any> = {};
        for (const [key, p] of this.pending) {
            if (!key.startsWith(prefix)) continue;
            pending[key.slice(prefix.length)] = {
                id: p.id,
                age_sec: Math.round((Date.now() - p.createdAt) / 1000),
                ttl_sec: Math.max(0, Math.round((PENDING_TTL_MS - (Date.now() - p.createdAt)) / 1000)),
                order: `${p.decision.order_type} @ ${p.decision.entry} SL ${p.decision.sl} TP1 ${p.decision.tp1} (RR ${p.decision.rr_tp1})`,
            };
        }
        return {
            enabled: this.isEnabled(),
            // after a restart (a deploy, a crash): does the loop come back? GOLD_RESUME_LOOP and what was saved
            resume_after_restart: this.resumeState(),
            modes: this.enabledModes(),
            // the intraday sessions the loop trades, and every session there is to pick from
            intraday_sessions: this.intradaySessions(),
            intraday_session_options: this.intradaySessionOptions(prof),
            // ตราสารที่ loop วนเทรดพร้อมกัน (คนละเรื่องกับ `instrument` = ตัวที่หน้าเว็บกำลังดูอยู่)
            enabled_instruments: this.enabledInstruments().map((p) => p.key),
            // โหมดที่แต่ละตราสารเทรดได้/ถูกปิด — dashboard เอาไปขึ้นคำเตือน
            tradable_modes: Object.fromEntries(INSTRUMENT_KEYS.map((k) => [k, this.tradableModesFor(INSTRUMENTS[k])])),
            blocked_modes: Object.fromEntries(INSTRUMENT_KEYS.map((k) => [k, this.blockedModesFor(INSTRUMENTS[k])])),
            max_open_positions_total: parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS_TOTAL', '0'), 10),
            accountMode: this.accountMode(),
            engine: this.engine(),
            ai_assist: this.aiAssistEnabled(),
            instrument: this.instrumentInfo(prof),
            ctraderAuthorized: this.ctraderService.isAuthorized,
            // ตลาดของตราสารที่หน้าเว็บกำลังดูอยู่ (เข้ากันได้กับ dashboard เดิม)
            market: marketStatus(new Date(), prof.hours),
            // ตลาดของทุกตราสารที่ loop เปิดจริง — โลหะ/FX ตลาดปิดเปิดคนละเวลา ห้ามใช้ market ตัวเดียวแทนทั้งหมด
            markets: Object.fromEntries(
                this.enabledInstruments().map((p) => [p.key, marketStatus(new Date(), p.hours)]),
            ),
            price: this.getLastTick(prof)
                ? {
                      bid: this.getLastTick(prof)!.bid,
                      ask: this.getLastTick(prof)!.ask,
                      age_sec: Math.round((Date.now() - this.getLastTick(prof)!.at) / 1000),
                  }
                : null,
            // live price of all four instruments (the quote strip shows every one, traded by the loop or not)
            prices: Object.fromEntries(
                INSTRUMENT_KEYS.map((k) => INSTRUMENTS[k]).map((p) => {
                    const t = this.getLastTick(p);
                    return [
                        p.key,
                        t ? { bid: t.bid, ask: t.ask, age_sec: Math.round((Date.now() - t.at) / 1000) } : null,
                    ];
                }),
            ),
            pending,
            state: out,
        };
    }

    /** one answer per minute and loop selection: the strips cost ~1,000 calendar lookups */
    private windowsCache: { key: string; data: TradeWindows } | null = null;

    /**
     * Trade windows of all four instruments, computed with the checks the loop runs each tick
     * (market open → session gate → mode). Instruments outside the loop are included, marked
     * in_loop false, so the dialog can show what adding them would mean.
     */
    tradeWindows(now: Date = new Date()): TradeWindows {
        const inLoop = new Set(this.enabledInstruments().map((p) => p.key));
        const runHours = this.positionRunHours();
        const key = [
            Math.floor(now.getTime() / 60_000),
            this.isEnabled(),
            this.enabledModes().join(','),
            this.intradaySessions().join('+'),
            [...inLoop].join(','),
            INSTRUMENT_KEYS.map((k) => this.allowedModesFor(INSTRUMENTS[k]).join('+')).join(','),
            runHours.join(','),
        ].join('|');
        if (this.windowsCache?.key === key) return this.windowsCache.data;

        const selected = this.enabledModes();
        const allModes = Object.keys(MODE_CFG) as GoldMode[];
        const from = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
        const data: TradeWindows = {
            now: now.toISOString(),
            loop_enabled: this.isEnabled(),
            from: from.toISOString(),
            step_min: STRIP_STEP_MIN,
            slots: STRIP_SLOTS,
            instruments: INSTRUMENT_KEYS.map((k) => {
                // with the intraday hours of the selected sessions, as the loop's gate reads them
                const p = this.scheduled(INSTRUMENTS[k]);
                const allowed = this.allowedModesFor(p);
                return {
                    key: p.key,
                    name: p.name_th,
                    emoji: p.emoji,
                    in_loop: inLoop.has(p.key),
                    market: marketStatus(now, p.hours),
                    hours: {
                        open_et: p.hours.openMin,
                        close_et: p.hours.closeMin,
                        daily_break_et: p.hours.dailyBreak,
                        open_text: p.hours.openText_th,
                    },
                    session: {
                        scalp: p.session.scalpWindows,
                        intraday: p.session.intradayWindow,
                        // who trades which stretch of the New York day, overlaps already settled
                        intraday_sessions: sessionSlices(this.intradaySessions(), p.session).map((x) => ({
                            key: x.key,
                            name: INTRADAY_SESSIONS[x.key].name,
                            from: x.from,
                            to: x.to,
                        })),
                        blackouts: p.session.blackouts.map((b) => ({ from: b.from, to: b.to, label: b.label_th })),
                        friday_cutoff: p.session.fridayCutoff,
                    },
                    modes: allModes.map((m) => ({
                        ...modeNow(m, p, now, MODE_CFG[m].periodMin, runHours),
                        selected: selected.includes(m),
                        allowed: allowed.includes(m),
                    })),
                    blocked_modes: this.blockedModesFor(p),
                    strip: strips(p, allModes, from, STRIP_SLOTS, STRIP_STEP_MIN),
                };
            }),
        };
        this.windowsCache = { key, data };
        return data;
    }

    /** UTC hours of the daily position run (GOLD_POSITION_RUN_UTC_HOURS, default 22) */
    private positionRunHours(): number[] {
        return this.configService
            .get<string>('GOLD_POSITION_RUN_UTC_HOURS', '22')
            .split(',')
            .map((h) => parseInt(h.trim(), 10))
            .filter((h) => !isNaN(h));
    }

    private getState(mode: GoldMode, p: InstrumentProfile = this.profile): ModeState {
        const key = this.sk(mode, p);
        let s = this.state.get(key);
        if (!s) {
            s = { lastRunAt: null, lastBarBucket: -1, lastDecision: null, lastOutcome: null, lastError: null };
            this.state.set(key, s);
        }
        return s;
    }

    // ---------- scheduler ----------

    private async tick() {
        // รู้จัก symbolId ของทุกตราสารไว้ก่อน — ไม่งั้นไม้ของตราสารที่ไม่ได้ active
        // จะกลายเป็นไม้กำพร้าหลังรีสตาร์ท (ไม่มี BE/trailing + หายจากหน้า positions)
        if (this.ctraderService.isAuthorized) {
            await this.instruments.resolveAll().catch((e) => this.logger.warn(`resolveAll: ${errorMessage(e)}`));
        }
        await this.ensureSpotSubscription();
        const now = new Date();

        if (!this.isEnabled()) {
            this.gates.clear(); // the next Start reports every gate that is closed at that moment
            this.heartbeat(now, null);
            return;
        }

        // วนทุกตราสารที่เปิดใช้งาน (ค่าเริ่มต้น = ตัว active ตัวเดียว เหมือนพฤติกรรมเดิม
        // ก่อนรองรับหลายตราสาร) — แต่ละตราสารมีชั่วโมงตลาด/สถานะแท่ง/guard ของตัวเอง
        // ไม่ปนกัน เพราะ state/running/pending ทุกตัวคีย์ด้วย `${instrument}:${mode}` อยู่แล้ว
        const waits: string[] = [];
        const et = etParts(now);
        const closedNow: Array<GateItem & { gate: GateClosed }> = [];
        const openedNow: GateItem[] = [];
        const noTrade: Array<GateItem & { gate: GateClosed }> = [];
        for (const prof of this.enabledInstruments()) {
            // ตลาดปิด = พักเฉพาะตราสารนี้ ตราสารอื่นเดินต่อได้ตามปกติ
            const mkt = marketStatus(now, prof.hours);
            const wasOpen = this.marketWasOpen.get(prof.key) ?? true;
            if (!mkt.open) {
                if (wasOpen) {
                    this.activity.push(
                        'warn',
                        `⏸ ${prof.emoji} ${prof.key}: ${mkt.reason} — pausing this instrument only, will resume automatically when the market opens`,
                    );
                    this.marketWasOpen.set(prof.key, false);
                }
                waits.push(`${prof.key}: market closed`);
                continue;
            }
            if (!wasOpen) {
                this.activity.push(
                    'ok',
                    `▶ ${prof.emoji} ${prof.key}: ${prof.hours.label_th} reopened (${mkt.et_time} ET) — resuming automatically`,
                );
                this.marketWasOpen.set(prof.key, true);
                // เริ่มนับแท่งใหม่เฉพาะตราสารนี้ ไม่ต้องไล่วิเคราะห์ย้อนหลังตอนเพิ่งเปิด
                for (const mode of this.tradableModesFor(prof)) {
                    const cfg = MODE_CFG[mode];
                    if (cfg.periodMin < 1440) {
                        this.getState(mode, prof).lastBarBucket = Math.floor(now.getTime() / (cfg.periodMin * 60_000));
                    }
                }
            }

            for (const mode of this.tradableModesFor(prof)) {
                const tag = this.enabledInstruments().length > 1 ? `${prof.key}/${mode}` : mode;
                const gate = this.trackGate(mode, prof, et, now, closedNow, openedNow);
                if (this.running.has(this.sk(mode, prof))) {
                    waits.push(`${tag}: analyzing…`);
                    continue;
                }

                if (mode === 'position') {
                    if (this.isPositionDue(now, prof)) this.launch(mode, prof);
                    else waits.push(`${tag}: waiting for the daily run`);
                    continue;
                }

                const cfg = MODE_CFG[mode];
                const periodMs = cfg.periodMin * 60_000;
                const bucket = Math.floor(now.getTime() / periodMs);
                const sinceBarOpenMs = now.getTime() - bucket * periodMs;
                const st = this.getState(mode, prof);
                // run once per bar, shortly after it opens (= previous bar just closed)
                if (bucket > st.lastBarBucket && sinceBarOpenMs >= cfg.offsetSec * 1000) {
                    st.lastBarBucket = bucket;
                    // a gated round still runs and logs its own "skipped:" outcome — it is not an analysis
                    if (!gate) {
                        this.activity.push(
                            'info',
                            `${cfg.periodMin}m bar closed → starting a new analysis round`,
                            `${prof.key}/${mode}`,
                        );
                    }
                    this.launch(mode, prof);
                } else if (gate) {
                    noTrade.push({ inst: prof.key, mode, gate });
                } else {
                    const leftMs = periodMs - sinceBarOpenMs;
                    waits.push(`${tag}: in ${this.fmtWait(leftMs)}`);
                }
            }
        }
        this.logGateChanges(closedNow, openedNow, now);
        this.heartbeat(now, [...this.noTradeSummary(noTrade, now), ...waits]);
    }

    /**
     * Session gate of one instrument/mode at this tick. A change since the last tick is collected
     * so the tick writes one "NO TRADING" / "TRADING OPEN" line instead of a skip per round.
     */
    private trackGate(
        mode: GoldMode,
        p: InstrumentProfile,
        et: { min: number; dow: number },
        now: Date,
        closedNow: Array<GateItem & { gate: GateClosed }>,
        openedNow: GateItem[],
    ): GateClosed | null {
        const key = this.sk(mode, p);
        const prev = this.gates.get(key);
        const session = this.scheduled(p).session;
        const reason = sessionBlock(mode, session, et.min, et.dow);
        if (!reason) {
            if (prev) openedNow.push({ inst: p.key, mode });
            this.gates.set(key, null);
            return null;
        }
        if (prev && prev.reason === reason) return prev;
        const gate = sessionGate(mode, session, p.hours, now) ?? { reason, resumesAt: null };
        this.gates.set(key, gate);
        closedNow.push({ inst: p.key, mode, gate });
        return gate;
    }

    private logGateChanges(closedNow: Array<GateItem & { gate: GateClosed }>, openedNow: GateItem[], now: Date) {
        const multi = this.enabledInstruments().length > 1;
        const groups = new Map<string, { gate: GateClosed; items: GateItem[] }>();
        for (const c of closedNow) {
            const k = `${c.gate.reason}|${c.gate.resumesAt?.getTime() ?? ''}`;
            const g = groups.get(k) ?? { gate: c.gate, items: [] };
            g.items.push(c);
            groups.set(k, g);
        }
        for (const { gate, items } of groups.values()) {
            this.activity.push(
                'warn',
                `⏸ NO TRADING — ${gate.reason} · trading resumes ${fmtResume(gate.resumesAt, now)}`,
                joinModes(items, multi),
            );
        }
        if (openedNow.length) {
            this.activity.push('ok', '▶ TRADING OPEN — new orders allowed again', joinModes(openedNow, multi));
        }
    }

    /** heartbeat segments for gated modes: "⏸ NO TRADING until 21:00 BKK (news blackout): XAUUSD scalp+intraday" */
    private noTradeSummary(noTrade: Array<GateItem & { gate: GateClosed }>, now: Date): string[] {
        const multi = this.enabledInstruments().length > 1;
        const groups = new Map<string, GateItem[]>();
        for (const n of noTrade) {
            const until = n.gate.resumesAt ? fmtBkk(n.gate.resumesAt, now) : 'later';
            const k = `⏸ NO TRADING until ${until} (${gateKind(n.gate.reason)})`;
            groups.set(k, [...(groups.get(k) ?? []), n]);
        }
        return [...groups].map(([head, items]) => `${head}: ${joinModes(items, multi)}`);
    }

    private fmtWait(ms: number): string {
        const s = Math.max(0, Math.round(ms / 1000));
        return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : `${s} s`;
    }

    /** one activity line every ~5s so the dashboard shows the bot is alive */
    private heartbeat(now: Date, waits: string[] | null, mkt?: { reason: string; minutes_to_open: number | null }) {
        if (now.getTime() - this.lastHeartbeat < 4_500) return;
        this.lastHeartbeat = now.getTime();

        // เปิดหลายตราสารพร้อมกัน = โชว์ราคาทุกตัวสั้น ๆ · เปิดตัวเดียว (ค่าเริ่มต้น) = format เดิมเป๊ะ
        const insts = this.enabledInstruments();
        const px = insts
            .map((p) => {
                const t = this.getLastTick(p);
                // โชว์อายุราคาเมื่อค้าง เพื่อให้เห็นทันทีว่าเลขที่นิ่งอยู่คือราคาเก่า ไม่ใช่ตลาดไม่ขยับ
                const age = t ? now.getTime() - t.at : 0;
                const stale = t && age > STALE_TICK_MS ? ` ⚠ stale ${Math.round(age / 60_000)} min` : '';
                return t
                    ? `${p.key} ${fmtPrice(p, t.bid)}/${fmtPrice(p, t.ask)} (spread ${fmtPrice(p, t.ask - t.bid)})${stale}`
                    : `${p.key}: waiting for live price`;
            })
            .join(' | ');
        const et = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'America/New_York',
            hour: '2-digit',
            minute: '2-digit',
        }).format(now);

        if (mkt) {
            const left =
                mkt.minutes_to_open != null
                    ? ` (in ${Math.floor(mkt.minutes_to_open / 60)}:${String(mkt.minutes_to_open % 60).padStart(2, '0')} h)`
                    : '';
            this.activity.push('info', `${px} · ${et} ET · ⏸ ${mkt.reason}${left}`);
            return;
        }
        if (!waits) {
            this.activity.push('info', `${px} · ${et} ET · loop is off (press Start to let the bot trade)`);
            return;
        }
        this.activity.push('info', `${px} · ${et} ET · ${waits.join(' | ')}`);
    }

    private isPositionDue(now: Date, p: InstrumentProfile = this.profile): boolean {
        const hours = this.positionRunHours();
        const key = `${now.toISOString().slice(0, 10)}T${now.getUTCHours()}`;
        if (!hours.includes(now.getUTCHours())) return false;
        if (now.getUTCMinutes() < 10) return false; // after daily bar settles
        if (this.lastPositionRunDate.get(p.key) === key) return false;
        this.lastPositionRunDate.set(p.key, key);
        return true;
    }

    private launch(mode: GoldMode, p: InstrumentProfile = this.profile) {
        const key = this.sk(mode, p);
        this.running.add(key);
        this.runMode(mode, false, false, p)
            .catch((e) => this.logger.error(`[${p.key}/${mode}] run failed: ${errorMessage(e)}`))
            .finally(() => this.running.delete(key));
    }

    // ---------- one full round: guards -> pull -> AI -> validate -> order ----------

    /**
     * @param p ตราสารของรอบนี้ — ล็อกไว้ตลอดรอบ ไม่อ่านจาก this.profile ระหว่างทาง
     *   ไม่ส่งมา = ใช้ตราสาร active ปัจจุบัน (พฤติกรรมเดิมสำหรับ manual run จาก dashboard/API)
     *   ส่งมาชัดเจน = ให้ tick loop เรียกแต่ละตราสารพร้อมกันได้โดยไม่ชนกัน
     *   (สลับตราสารระหว่างวิเคราะห์ไม่กระทบรอบที่ล็อก p ไว้แล้ว)
     */
    async runMode(
        mode: GoldMode,
        force = false,
        dryRun = false,
        p: InstrumentProfile = this.profile,
    ): Promise<{ decision: GoldDecision | null; outcome: string }> {
        const cfg = { ...MODE_CFG[mode], rrMin: p.modes[mode]?.rrMin ?? MODE_CFG[mode].rrMin };
        // demo role: the round runs for real (data, TA, guards) in a sandbox — its own throwaway state,
        // simulated AI answers, no order, no pending decision, no archive record, no notification
        const demo = demoContext.active;
        const st: ModeState = demo
            ? { lastRunAt: null, lastBarBucket: -1, lastDecision: null, lastOutcome: null, lastError: null }
            : this.getState(mode, p);
        // ปิดรอบ = ติดป้ายตราสาร/โหมดของรอบนี้เสมอ (ห้ามพึ่ง this.currentMode ที่ใช้ร่วมกัน)
        const finish = (d: GoldDecision | null, outcome: string) => this.finish(st, d, outcome, p, mode);
        st.lastRunAt = new Date().toISOString();
        st.lastError = null;
        let archData: GoldExport | null = null;
        let archResult: { decision: GoldDecision | null; outcome: string } | null = null;
        const trace = newTrace(this.configSnapshot(p, mode, cfg.rrMin));
        this.currentMode = mode;

        try {
            // guard: broker connection
            if (!this.ctraderService.isAuthorized) {
                return (archResult = finish(null, 'skipped: cTrader not authorized'));
            }

            // guard: ตลาดปิด (โลหะ: พักรายวัน 17-18 ET / forex: ปิดสุดสัปดาห์) — ห้ามเทรด
            // ไม่ให้ force ข้ามได้ เพราะ broker ไม่รับ order อยู่แล้วตอนตลาดปิด
            const mkt = marketStatus(new Date(), p.hours);
            if (!mkt.open) {
                return (archResult = finish(null, `skipped: ${mkt.reason}`));
            }

            // guard: โหมดนี้ตราสารนี้เทรดไม่ได้ (เช่นทอง swing — ไม้ต่ำสุดเสี่ยงเกินงบอยู่แล้ว)
            // ไม่ให้ force ข้าม เพราะเหตุผลเป็นข้อจำกัดทางกายภาพ ไม่ใช่จังหวะตลาด
            if (!this.tradableModesFor(p).includes(mode)) {
                return (archResult = finish(
                    null,
                    `skipped: ${p.key} does not enable mode ${mode} — the minimum 0.01 lot risks more than the per-trade budget with a wide SL ` +
                        `(enable it via env GOLD_MODES_${p.key})`,
                ));
            }

            // symbolId ของตราสาร — หาไม่เจอ = ห้ามเทรด (broker ไม่มีคู่นี้/ยังไม่ได้ตั้ง env)
            const symbolId = await this.instruments.resolveSymbolId(p);

            // guard: session window / news blackout ตามเวลา ET — bypass with force
            if (!force) {
                const block = this.sessionGuard(mode, p);
                if (block) return (archResult = finish(null, `skipped: ${block}`));
            }

            // guard: scalp daily cap — research consensus: overtrading คือตัวฆ่า
            // scalper เบอร์หนึ่ง เอาเฉพาะ setup คุณภาพไม่กี่ไม้ต่อวันพอ (นับแยกตามตราสาร)
            if (mode === 'scalp') {
                const maxScalps = parseInt(this.cfg('GOLD_SCALP_MAX_PER_DAY', '40'), 10);
                if (this.scalpsToday(p) >= maxScalps) {
                    return (archResult = finish(null, `skipped: scalp limit of ${maxScalps} trades/day reached`));
                }
            }

            // guard: max concurrent positions on this instrument
            const maxOpen = parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS', '20'), 10);
            const openPositions = await this.getOpenPositions(p, symbolId);
            trace.guards.open_positions = openPositions.count;
            // 0 = no cap on this instrument (as GOLD_MAX_OPEN_POSITIONS_TOTAL below)
            if (maxOpen > 0 && openPositions.count >= maxOpen) {
                return (archResult = finish(
                    null,
                    `skipped: ${p.key} has ${openPositions.count} open exposures (open positions + pending orders) >= limit ${maxOpen}`,
                ));
            }

            // guard: max concurrent positions รวมทุกตราสาร (เทรดหลายตราสารพร้อมกัน)
            // เพดานต่อตราสารข้างบนกันแต่ละตัวไม่ให้บวมคนเดียว แต่ไม่กันรวมทั้งบัญชี —
            // เปิด XAUUSD 20 + EURUSD 20 + GBPUSD 20 พร้อมกันได้ถ้าไม่มีเพดานนี้
            const maxOpenTotal = parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS_TOTAL', '0'), 10);
            if (maxOpenTotal > 0) {
                const totalOpen = await this.getOpenPositionsAllInstruments();
                trace.guards.open_positions_total = totalOpen;
                if (totalOpen >= maxOpenTotal) {
                    return (archResult = finish(
                        null,
                        `skipped: all instruments combined have ${totalOpen} open exposures >= total limit ${maxOpenTotal}`,
                    ));
                }
            }

            // guard: account floor (a small account that keeps losing is not traded to zero)
            const floorBlock = await this.accountFloorBlock(trace);
            if (floorBlock) return (archResult = finish(null, `skipped: ${floorBlock}`));

            // guard: daily loss stop
            const dailyStop = parseFloat(this.cfg('GOLD_DAILY_MAX_LOSS_USD', '4000'));
            if (dailyStop > 0) {
                const pnl = await this.getTodayPnl();
                trace.guards.daily_pnl_usd = pnl;
                if (pnl === null) {
                    // เช็ค P&L วันนี้ไม่ได้เลย = คุม daily stop ไม่ได้ -> ห้ามเทรด
                    return (archResult = finish(
                        null,
                        "skipped: could not check today's P&L (deal list timed out twice) — no trading until it can be checked",
                    ));
                }
                if (pnl <= -dailyStop) {
                    return (archResult = finish(
                        null,
                        `skipped: daily loss ${pnl.toFixed(2)} USD <= -${dailyStop} (daily stop)`,
                    ));
                }
            }

            // guard: cooldown after a losing close — prevents immediate same-direction
            // re-entry into a move that just ran the SL (2026-08-04 post-mortem:
            // 3 stacked SELLs re-entered into a rally, all stopped out together)
            const cooldownBars = parseInt(this.cfg('GOLD_LOSS_COOLDOWN_BARS', '3'), 10);
            if (cooldownBars > 0 && !force) {
                const lastLossTs = await this.getLastLossCloseTs(symbolId);
                trace.guards.last_loss_close_utc = lastLossTs ? new Date(lastLossTs).toISOString() : null;
                if (lastLossTs === undefined) {
                    // cannot tell whether a loss just closed: skip this round rather than drop the guard
                    return (archResult = finish(
                        null,
                        'skipped: could not check recent losses (deal list unavailable) — no trading until it can be checked',
                    ));
                }
                const cooldownMs = cooldownBars * cfg.periodMin * 60_000;
                if (lastLossTs && Date.now() - lastLossTs < cooldownMs) {
                    const waitMin = Math.ceil((cooldownMs - (Date.now() - lastLossTs)) / 60_000);
                    return (archResult = finish(
                        null,
                        `skipped: loss cooldown — SL was just hit, waiting ${waitMin} more min (${cooldownBars} bars of ${cfg.periodMin}m)`,
                    ));
                }
            }

            // get data — built locally by default (cTrader + Yahoo, same modes as
            // z-service gold.py); GOLD_DATA_SOURCE=remote falls back to the ZIP pull.
            // Either path throws when XAUUSD is unavailable -> no trade this round.
            const data = await this.getData(mode, p);
            archData = data;

            // guard: ข้อมูลต้องครบและสด — ดึงพลาดบางส่วน/แท่งค้างเก่า ห้ามวิเคราะห์
            // (เจอจริง: ProtoOAGetTrendbarsReq timeout ทั้ง 3 TF = ไม่มีราคาให้ดูเลย)
            const dataProblem = this.checkDataIntegrity(mode, data, p);
            if (dataProblem) {
                return (archResult = finish(null, `skipped: ${dataProblem}`));
            }

            // guard: critical companion missing -> cap size at half (§5)
            let sizeCap: GoldSize | null = null;
            if (data.errors) {
                this.logger.warn(`[${mode}] _errors.txt present:\n${data.errors}`);
                if (new RegExp(p.key, 'i').test(data.errors)) {
                    return (archResult = finish(null, `skipped: _errors.txt reports ${p.key} TF failure`));
                }
                sizeCap = 'half';
            }
            trace.guards.size_cap = sizeCap;

            // analysis — GOLD_ENGINE=ta (default): rule-based TA from the pulled
            // indicators (playbook per mode) · =ai: Claude via ANTHROPIC_API_KEY
            const engine = this.engine();
            let decision: GoldDecision;
            // intraday: the session that trades this minute names the range the rule breaks; London
            // open (and a forced round outside every session) is the rule on the Asian range
            const session = mode === 'intraday' ? this.intradaySessionAt(p) : null;
            const ranged =
                session && session.key !== LONDON ? { range: session.range, rangeName: session.rangeName } : {};
            if (mode === 'intraday') trace.guards.intraday_session = session?.key ?? null;
            if (engine === 'ai' && demo) {
                // demo: no Claude call; the TA decision stands in for the AI engine
                if (!data.series) throw new Error('TA engine requires locally-built series (GOLD_DATA_SOURCE=local)');
                const ta = this.goldTaService.analyze(mode, data.series, {
                    rrMin: cfg.rrMin,
                    sizeCap,
                    profile: p,
                    ...ranged,
                });
                decision = { ...ta, reason: `${ta.reason} | demo: simulated AI engine (no AI provider was called)` };
                trace.base_decision = structuredClone(decision);
            } else if (engine === 'ai') {
                decision = await this.goldAiService.analyze(
                    data,
                    {
                        rrMin: cfg.rrMin,
                        openPositions: openPositions.summary,
                        sizeCap,
                    },
                    p,
                );
                trace.base_decision = structuredClone(decision);
                decision = this.firstBreakOnly(decision, mode, p, !dryRun);
            } else {
                if (!data.series) throw new Error('TA engine requires locally-built series (GOLD_DATA_SOURCE=local)');
                decision = this.goldTaService.analyze(mode, data.series, {
                    rrMin: cfg.rrMin,
                    sizeCap,
                    profile: p,
                    ...ranged,
                });
                trace.base_decision = structuredClone(decision);
                // the day-trend rule (off by default): a proposal against the daily trend is no proposal
                decision = await this.dropIfAgainstDayTrend(mode, p, decision, trace);
                // an order waiting from an earlier round has no reason left once the rule stops proposing it
                if (!dryRun && !demo) {
                    await this.cancelStale(mode, p, symbolId, decision);
                    // ... nor has a setup that waited its time without filling
                    decision = await this.dropIfWaitedTooLong(mode, p, symbolId, decision);
                    // ... nor one a trade review cancelled
                    decision = this.dropIfReviewCancelled(mode, p, decision);
                    this.noteRuleSide(mode, p, decision);
                }
                decision = this.firstBreakOnly(decision, mode, p, !dryRun && !demo);

                // AI assist — ชั้นเสริมบน TA (เปิด/ปิดได้จากหน้า start loop)
                // ปิดอยู่ / ไม่มีคีย์ / AI ล่ม = ใช้ผล TA เดิมต่อ ไม่สะดุด
                // prompt ปรับตามตราสาร+โหมด และแนบข่าวที่กรองตาม keyword ของตราสาร
                let aiMode = this.aiMode();
                const aiOnly = aiMode === 'ai_only';

                // เพดานการเรียก AI ต่อวัน — ชนแล้วสลับเป็น TA ล้วนอัตโนมัติ "เฉพาะรอบนี้"
                // ระบบไม่หยุด ไม่ error · สวิตช์บน dashboard ยังเป็น lead/assist เหมือนเดิม
                // และกลับมาใช้ AI เองทันทีที่ข้ามวัน UTC หรือกดรีเซ็ตโควตา
                const caps = this.aiCaps();
                const aiMaxCalls = caps.day;
                if (aiMode !== 'off') {
                    const u = this.goldGeminiService.usage(caps.day, new Date(), caps.month);
                    if (u.remaining === 0) {
                        const key = u.limit_hit === 'month' ? `month:${u.month_utc}` : u.date_utc;
                        if (!this.aiQuotaWarnedDay.has(key)) {
                            this.aiQuotaWarnedDay.add(key);
                            const what =
                                u.limit_hit === 'month'
                                    ? `This month's AI quota is full (${u.used_month}/${caps.month}) — switching to TA only until the next UTC month or a higher monthly cap`
                                    : `Today's AI quota is full (${u.used}/${caps.day}) — switching to TA only until the next day or a manual reset`;
                            this.logger.warn(what);
                            this.activity.push(
                                'warn',
                                u.limit_hit === 'month'
                                    ? `⚠ AI quota full ${u.used_month}/${caps.month} calls this month — the bot switched to TA only automatically (still trading normally)`
                                    : `⚠ AI quota full ${u.used}/${caps.day} calls today — the bot switched to TA only automatically (still trading normally)`,
                                `${p.key}/${mode}`,
                            );
                        }
                        aiMode = 'off';
                    }
                }

                // โหมด lead: TA ไม่เจอ setup → ให้ AI หาไม้เอง (ไม้ที่ได้ต้องผ่านด่านเข้มกว่า)
                // แต่ไม่ถามทุกรอบ — ผ่านประตู near-miss ก่อน (ดู aiGate())
                trace.guards.ai_mode_this_round = aiMode;
                const gateCheck =
                    aiMode === 'lead' && decision.order_type === 'NO_TRADE'
                        ? this.shouldAskAiForSetup(decision)
                        : { ask: false, why: '' };
                if (aiOnly) {
                    // AI-only (Gemini): the AI proposes every round and TA is not used for the trade.
                    // The proposal passes the same guards as lead mode (half size max, R:R, ATR, market side,
                    // strictness), then min confidence and the risk budget below. Out of quota = no trade,
                    // not a silent switch to TA.
                    if (aiMode === 'off') {
                        decision = {
                            ...decision,
                            order_type: 'NO_TRADE',
                            entry: null,
                            sl: null,
                            tp1: null,
                            tp2: null,
                            rr_tp1: null,
                            reason: 'AI quota is used up for today (AI-only mode) — no trade',
                        };
                        st.lastAssist = null;
                    } else {
                        const news = await this.newsForAssist(p, p.modes[mode]?.news ?? 15);
                        const gotQuota = this.consumeAiQuota(aiMaxCalls);
                        const proposal = gotQuota
                            ? await this.aiPropose(
                                  mode,
                                  data.series ?? null,
                                  {
                                      rrMin: cfg.rrMin,
                                      openPositions: openPositions.summary,
                                      sizeCap,
                                      dailyPnlUsd: this.pnlCache?.value ?? null,
                                  },
                                  { profile: this.scheduled(p), news, session },
                              )
                            : null;
                        decision = this.applyProposal(
                            proposal,
                            cfg.rrMin,
                            sizeCap,
                            p,
                            data.series ?? null,
                            mode,
                            'ai_only',
                        );
                        st.lastAssist = (proposal as any) ?? null;
                        trace.ai_answer = proposal ?? null;
                    }
                } else if (aiMode === 'lead' && decision.order_type === 'NO_TRADE' && !gateCheck.ask) {
                    this.logger.log(`[${mode}] skipping AI: ${gateCheck.why}`);
                    st.lastAssist = null;
                } else if (aiMode === 'lead' && decision.order_type === 'NO_TRADE') {
                    const news = await this.newsForAssist(p, p.modes[mode]?.news ?? 15);
                    // โควตาอาจหมดระหว่าง await news (หลายตราสาร x หลายโหมดยิงพร้อมกัน
                    // และ launch() ไม่ await) — ต้องดูผลตอน "หักจริง" ไม่ใช่ตอนเช็คเพดานข้างบน
                    // หักไม่ได้ = ส่ง null ต่อ ซึ่งเป็นทาง "ไม่มี AI" ที่มีอยู่แล้ว (TA ล้วน)
                    const gotQuota = this.consumeAiQuota(aiMaxCalls);
                    if (!gotQuota)
                        this.logger.warn(
                            `[${p.key}/${mode}] AI quota ran out right before the call — TA only this round`,
                        );
                    const proposal = gotQuota
                        ? await this.aiPropose(
                              mode,
                              data.series ?? null,
                              {
                                  rrMin: cfg.rrMin,
                                  openPositions: openPositions.summary,
                                  sizeCap,
                                  dailyPnlUsd: this.pnlCache?.value ?? null,
                              },
                              { profile: this.scheduled(p), news, session },
                          )
                        : null;
                    const led = this.applyProposal(proposal, cfg.rrMin, sizeCap, p, data.series ?? null, mode);
                    if (led.order_type !== 'NO_TRADE') {
                        this.activity.push(
                            'warn',
                            `🤖 AI found a trade itself (TA found none): ${led.order_type} @ ${fmtPrice(p, led.entry!)} · ${led.playbook_ref}`,
                            `${p.key}/${mode}`,
                        );
                    }
                    decision = led;
                    st.lastAssist = (proposal as any) ?? null;
                    trace.ai_answer = proposal ?? null;
                } else if (
                    aiMode !== 'off' &&
                    decision.order_type !== 'NO_TRADE' &&
                    this.skipBeforeAi(decision, sizeCap, p)
                ) {
                    // the rule's own stop does not fit the risk budget: no AI call for a trade that
                    // cannot be taken (the budget check below ends the round)
                    st.lastAssist = null;
                } else if (aiMode !== 'off' && decision.order_type !== 'NO_TRADE') {
                    const news = await this.newsForAssist(p, p.modes[mode]?.news ?? 15);
                    // โควตาอาจหมดระหว่าง await news (หลายตราสาร x หลายโหมดยิงพร้อมกัน
                    // และ launch() ไม่ await) — ต้องดูผลตอน "หักจริง" ไม่ใช่ตอนเช็คเพดานข้างบน
                    // หักไม่ได้ = ส่ง null ต่อ ซึ่งเป็นทาง "ไม่มี AI" ที่มีอยู่แล้ว (TA ล้วน)
                    const gotQuota = this.consumeAiQuota(aiMaxCalls);
                    if (!gotQuota)
                        this.logger.warn(
                            `[${p.key}/${mode}] AI quota ran out right before the call — TA only this round`,
                        );
                    const assist = gotQuota
                        ? await this.aiAssist(
                              mode,
                              decision,
                              data.series ?? null,
                              {
                                  rrMin: cfg.rrMin,
                                  openPositions: openPositions.summary,
                                  sizeCap,
                                  dailyPnlUsd: this.pnlCache?.value ?? null,
                              },
                              { profile: this.scheduled(p), news, session },
                          )
                        : null;
                    // assist ล้ม (คีย์ผิด/timeout/ตอบไม่ตรง schema) = ไม้ยังยิงต่อด้วย TA ล้วน
                    // ต้องบอกให้เห็น ไม่งั้นสวิตช์ยังเขียวแต่ไม่มีใครตรวจไม้เลย โดยไม่มีอะไรฟ้อง
                    if (!assist) {
                        this.activity.push(
                            'warn',
                            `⚠ AI assist did not answer this round — using the TA result only (check the log for the cause: key/timeout/schema)`,
                            `${p.key}/${mode}`,
                        );
                    }
                    decision = this.applyAssist(decision, assist, cfg.rrMin, p);
                    st.lastAssist = assist;
                    trace.ai_answer = assist ?? null;
                } else {
                    st.lastAssist = null;
                }
            }
            // ... and it holds for a trade the AI proposed on its own (lead, AI only, the AI engine)
            decision = await this.dropIfAgainstDayTrend(mode, p, decision, trace);
            st.lastDecision = decision;

            // validate decision
            if (decision.order_type === 'NO_TRADE') {
                await this.notifyNoOrder(mode, decision, 'NO-TRADE', p, `no-trade: ${decision.reason}`);
                return (archResult = finish(decision, `no-trade: ${decision.reason}`));
            }
            const invalid = this.validateDecision(decision, cfg.rrMin);
            if (invalid) {
                await this.notifyNoOrder(mode, decision, `REJECTED (${invalid})`, p, `rejected: ${invalid}`);
                return (archResult = finish(decision, `rejected: ${invalid}`));
            }
            const minConf = parseInt(this.cfg('GOLD_MIN_CONFIDENCE', '7'), 10);
            if (decision.confidence < minConf) {
                await this.notifyNoOrder(
                    mode,
                    decision,
                    `SKIPPED (confidence ${decision.confidence} < ${minConf})`,
                    p,
                    `skipped: confidence ${decision.confidence} < ${minConf}`,
                );
                return (archResult = finish(decision, `skipped: confidence ${decision.confidence} < ${minConf}`));
            }

            // guard: risk budget — ถ้า SL กว้างจนแม้ lot ต่ำสุด (0.01) ยังเสี่ยงเกินงบ
            // ต่อไม้ที่ตั้งไว้ ให้ข้ามไม้นั้น (เจอจริงในโหมด position: SL $314 = เสี่ยง
            // $314 ที่ 0.01 lot ซึ่งเกินงบ $150 สองเท่า)
            const budgetMsg = this.checkRiskBudget(decision, sizeCap, p);
            if (budgetMsg) {
                await this.notifyNoOrder(mode, decision, `SKIPPED (${budgetMsg})`, p, `skipped: ${budgetMsg}`);
                return (archResult = finish(decision, `skipped: ${budgetMsg}`));
            }

            // dry run: park the validated decision for a second-opinion review
            // (Claude skill) — /gold/confirm executes it within PENDING_TTL_MS
            if (dryRun && demo) {
                // never parked: a parked decision can be fired by anyone with operator rights
                return (archResult = finish(decision, 'awaiting-approval (demo — not stored, cannot be fired)'));
            }
            if (dryRun) {
                const id = randomUUID().slice(0, 8);
                this.pending.set(this.sk(mode, p), { id, decision, sizeCap, createdAt: Date.now(), trace });
                return (archResult = finish(decision, `awaiting-approval:${id}`));
            }

            if (demo) {
                const sizing = this.sizeOrder(decision.size, sizeCap, decision.entry, decision.sl, p);
                trace.sizing = sizing;
                return (archResult = finish(
                    decision,
                    `order simulated (demo — nothing was sent to the broker): ${sizing.lots} lot`,
                ));
            }

            // place the order
            const uuid = await this.placeOrder(mode, decision, sizeCap, p, symbolId, trace);
            await this.notify(mode, decision, `ORDER SENT (${uuid})`, p);
            return (archResult = finish(decision, `order sent: ${uuid}`));
        } catch (e) {
            if (e instanceof OrderSkipped) {
                this.logger.log(`[${p.key}/${mode}] skipped: ${e.message}`);
                return (archResult = finish(st.lastDecision, `skipped: ${e.message}`));
            }
            st.lastError = errorMessage(e);
            this.logger.error(`[${mode}] ${errorMessage(e)}`);
            await this.telegramService.notifyError(`[${p.key} ${mode}] ${errorMessage(e)}`);
            return (archResult = { decision: st.lastDecision, outcome: `error: ${errorMessage(e)}` });
        } finally {
            // เก็บประวัติทุกรอบเป็น .json ใน /archive (วันเวลา UTC + ไทย)
            trace.market = this.tickSnapshot(p);
            // demo rounds stay out of the archive: it is the record of the real bot (backtests)
            if (!demo) this.archiveRound(mode, archData, archResult, p, trace);
            if (!demo && archResult) this.noteRound(mode, p, archResult.outcome);
        }
    }

    /**
     * Only the first range break (scalp #2 / intraday #2) per instrument, mode and side per UTC day is
     * a trade — the rule the 60-day replay measured. The TA keeps seeing "a close beyond the edge"
     * for hours while price stays outside the range; 10–12 Nov those later signals came back every
     * 5–15 minutes after the first one had been blocked, and were (rightly) vetoed as late entries.
     * `record` = a live loop round: the first signal is remembered whatever happens to it next
     * (AI veto, a guard, the order). Manual analysis and demo rounds only read the record.
     */
    private firstBreakOnly(d: GoldDecision, mode: GoldMode, p: InstrumentProfile, record: boolean): GoldDecision {
        if (d.order_type === 'NO_TRADE' || !isRangeBreak(d.playbook_ref)) return d;
        const side = d.order_type.startsWith('BUY') ? 'BUY' : 'SELL';
        const now = new Date();
        const { key, period: day, session } = this.breakSlot(p, mode, side, now);
        const first = this.breakoutSignalled.get(key);
        const placed = this.breakoutDone.get(key) === day;
        if ((first && first.day === day) || placed) {
            const at = first?.day === day ? ` at ${first.at} UTC` : '';
            const reason = session
                ? `${d.playbook_ref}: the ${side} break of the ${session.rangeName} was already signalled in this session (${session.name})${at} — only the first break per side per session is traded`
                : `${d.playbook_ref}: the ${side} break was already signalled today${at} — only the first break per side per day is traded`;
            return {
                ...d,
                order_type: 'NO_TRADE',
                entry: null,
                sl: null,
                tp1: null,
                tp2: null,
                rr_tp1: null,
                confidence: 0,
                valid_until_utc: null,
                reason,
                analysis_summary: reason,
                near_miss: false,
                near_miss_rule: undefined,
            };
        }
        if (record) {
            this.breakoutSignalled.set(key, { day, at: now.toISOString().slice(11, 16) });
            this.persistDayState();
        }
        return d;
    }

    /** AI call caps: per UTC day and per UTC month (0 = unlimited). Both are set from the dashboard or .env */
    private aiCaps(): { day: number; month: number } {
        const n = (k: string, d: string) => {
            const v = parseInt(this.cfg(k, d), 10);
            return Number.isFinite(v) && v > 0 ? v : 0;
        };
        return { day: n('GOLD_AI_MAX_CALLS_PER_DAY', '10'), month: n('GOLD_AI_MAX_CALLS_PER_MONTH', '0') };
    }

    /** the AI quota is shared and costs money; demo rounds never touch it */
    private consumeAiQuota(max: number): boolean {
        return demoContext.active ? true : this.goldGeminiService.tryConsume(max, new Date(), this.aiCaps().month);
    }

    /** Gemini assist, or in a demo request a simulated answer (no provider is called) */
    private aiAssist(...args: Parameters<GoldGeminiService['assist']>): ReturnType<GoldGeminiService['assist']> {
        if (!demoContext.active) return this.goldGeminiService.assist(...args);
        const ta = args[1];
        return Promise.resolve({
            verdict: 'CONFIRM',
            entry: null,
            sl: null,
            tp1: null,
            tp2: null,
            size: ta.size,
            confidence: ta.confidence,
            key_levels: '',
            risk_note: '',
            reason: 'Simulated AI answer (demo role — no AI provider was called)',
        } as unknown as Awaited<ReturnType<GoldGeminiService['assist']>>);
    }

    /** Gemini proposal (lead / AI only), or in a demo request a simulated "no setup" (no provider is called) */
    private aiPropose(...args: Parameters<GoldGeminiService['propose']>): ReturnType<GoldGeminiService['propose']> {
        if (!demoContext.active) return this.goldGeminiService.propose(...args);
        return Promise.resolve({
            action: 'NO_TRADE',
            order_type: 'NO_TRADE',
            entry: null,
            sl: null,
            tp1: null,
            tp2: null,
            size: 'quarter',
            confidence: 0,
            playbook_ref: '',
            key_levels: '',
            risk_note: '',
            news_risk: '',
            invalidation: '',
            reason: 'Simulated AI answer (demo role — no AI provider was called)',
        } as unknown as Awaited<ReturnType<GoldGeminiService['propose']>>);
    }

    /** ข่าวสำหรับ AI assist — ล้มเหลว/ช้า = ส่งลิสต์ว่าง ไม่ทำให้รอบสะดุด */
    private async newsForAssist(p: InstrumentProfile, limit: number): Promise<any[]> {
        try {
            const timeout = new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 12_000));
            const items = await Promise.race([this.goldBuilderService.fetchNews(limit, p), timeout]);
            return Array.isArray(items) ? items : [];
        } catch (e) {
            this.logger.warn(`news for AI assist failed (${errorMessage(e)}) — sending the prompt without news`);
            return [];
        }
    }

    /** จำนวน scalp ที่ยิงไปแล้ววันนี้ (UTC) ของตราสารนี้ */
    private scalpsToday(p: InstrumentProfile): number {
        const today = new Date().toISOString().slice(0, 10);
        const c = this.scalpCount.get(p.key);
        if (!c || c.day !== today) {
            this.scalpCount.set(p.key, { day: today, count: 0 });
            return 0;
        }
        return c.count;
    }

    /**
     * execute a decision previously parked by runMode(dryRun=true) after review approval
     *
     * The pending entry is claimed synchronously (deleted before the first await), so a second
     * confirm of the same id that arrives while this one is still checking the broker finds nothing
     * and cannot place a second order. A guard that rejects puts the entry back, unless a newer
     * analysis has parked another one meanwhile. If the order went out and only the Telegram notice
     * failed, the call still succeeds and says so in `warning`.
     */
    async confirmPending(
        mode: GoldMode,
        id: string,
    ): Promise<{ uuid: string; decision: GoldDecision; warning?: string }> {
        demoContext.assertNotDemo('Firing a parked decision');
        const prof = this.profile;
        const key = this.sk(mode, prof);
        const p = this.pending.get(key);
        if (!p) throw new DomainError(`no pending decision for ${prof.key} ${mode} — run a dry-run analysis first`);
        if (p.id !== id)
            throw new DomainError(`pending id mismatch (expected ${p.id}) — a newer analysis may have replaced it`);
        if (Date.now() - p.createdAt > PENDING_TTL_MS) {
            this.pending.delete(key);
            throw new DomainError('pending decision expired (>10 min) — market moved, run the analysis again');
        }
        this.pending.delete(key); // claimed: no await happened between the checks above and here

        // re-check hard guards at execution time
        let symbolId: number;
        try {
            if (!this.ctraderService.isAuthorized) throw new DomainError('cTrader not authorized');
            symbolId = await this.instruments.resolveSymbolId(prof);
            const maxOpen = parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS', '20'), 10);
            const open = await this.getOpenPositions(prof, symbolId);
            if (maxOpen > 0 && open.count >= maxOpen)
                throw new DomainError(`open ${prof.key} positions ${open.count} >= max ${maxOpen}`);
        } catch (e) {
            if (!this.pending.has(key)) this.pending.set(key, p); // not executed: can be confirmed again
            throw e;
        }

        const uuid = await this.placeOrder(mode, p.decision, p.sizeCap, prof, symbolId, p.trace);
        const st = this.getState(mode, prof);
        st.lastOutcome = `order sent after approval: ${uuid}`;
        const archiveFile = (p as any).archiveFile;
        if (archiveFile) {
            this.ordersService
                .attachMeta(uuid, { archiveFile } as any)
                .catch((e) => this.logger.warn(`attach archiveFile failed: ${errorMessage(e)}`));
        }
        try {
            await this.notify(mode, p.decision, `ORDER SENT after Claude review (${uuid})`, prof);
        } catch (e) {
            this.logger.warn(
                `[${prof.key}/${mode}] order ${uuid} placed, but the notification failed: ${errorMessage(e)}`,
            );
            return { uuid, decision: p.decision, warning: 'order placed, but the Telegram notification failed' };
        }
        return { uuid, decision: p.decision };
    }

    /** discard a parked decision (review rejected it) */
    rejectPending(mode: GoldMode, id: string, reason: string): boolean {
        demoContext.assertNotDemo('Rejecting a parked decision');
        const key = this.sk(mode);
        const p = this.pending.get(key);
        if (!p || p.id !== id) return false;
        this.pending.delete(key);
        const st = this.getState(mode);
        st.lastOutcome = `rejected by review: ${reason}`;
        this.logger.log(`[${mode}] pending ${id} rejected: ${reason}`);
        return true;
    }

    private archiveRound(
        mode: GoldMode,
        data: GoldExport | null,
        result: { decision: GoldDecision | null; outcome: string } | null,
        p: InstrumentProfile = this.profile,
        trace: RoundTrace | null = null,
    ) {
        try {
            const tailN = parseInt(this.configService.get<string>('GOLD_ARCHIVE_BARS', '260'), 10);
            const seriesMeta: Record<string, any> = {};
            const seriesTail: Record<string, any> = {};
            if (data?.series) {
                for (const [k, bars] of Object.entries(data.series)) {
                    const last = bars[bars.length - 1];
                    seriesMeta[k] = {
                        bars: bars.length,
                        last_ts_utc: new Date(last.ts).toISOString(),
                        last_close: last.close,
                    };
                    if (tailN > 0) seriesTail[k] = bars.slice(-tailN);
                }
            }
            const file = this.goldArchiveService.save(mode, {
                instrument: p.key,
                engine: this.engine(),
                ai_assist: this.aiAssistEnabled(),
                outcome: result?.outcome ?? 'unknown',
                decision: result?.decision ?? null,
                data_errors: data?.errors ?? null,
                series_meta: seriesMeta,
                ...(trace ? { context: trace } : {}),
                ...(tailN > 0 && Object.keys(seriesTail).length ? { series_tail: seriesTail } : {}),
            });

            // link the archive file back to what it produced
            const rel = file ? file.split('/').slice(-3).join('/') : null; // archive/<mode>/<file>
            const outcome = result?.outcome ?? '';
            if (rel && outcome.startsWith('order sent: ')) {
                const uuid = outcome.slice('order sent: '.length).trim();
                this.ordersService
                    .attachMeta(uuid, { archiveFile: rel } as any)
                    .catch((e) => this.logger.warn(`attach archiveFile failed: ${errorMessage(e)}`));
            } else if (rel && outcome.startsWith('awaiting-approval:')) {
                const pend = this.pending.get(this.sk(mode, p));
                if (pend) (pend as any).archiveFile = rel; // carried into the order on confirm
            }
        } catch (e) {
            this.logger.error(`archiveRound failed: ${errorMessage(e)}`);
        }
    }

    /**
     * @param p,mode ตราสาร/โหมดของรอบนี้ — ใช้ติดป้าย activity log
     *   ไม่ส่งมา = ถอยไปใช้ this.currentMode แบบเดิม
     *   ต้องส่งเสมอเมื่อรันหลายตราสารพร้อมกัน เพราะ currentMode เป็นตัวแปรตัวเดียว
     *   ที่ทุกตราสารเขียนทับกัน -> ป้ายโหมดสลับมั่ว และไม่บอกว่าเป็นตราสารไหน
     */
    private finish(
        st: ModeState,
        decision: GoldDecision | null,
        outcome: string,
        p?: InstrumentProfile,
        mode?: GoldMode,
    ) {
        st.lastOutcome = outcome;
        const tag = p && mode ? `${p.key}/${mode}` : this.currentMode;
        this.logger.log(p ? `[${p.key}/${mode}] ${outcome}` : outcome);
        const level: 'ok' | 'warn' | 'error' | 'info' = outcome.startsWith('order sent')
            ? 'ok'
            : outcome.startsWith('error')
              ? 'error'
              : outcome.startsWith('awaiting')
                ? 'warn'
                : 'info';
        this.activity.push(level, outcome, tag);
        if (decision && decision.order_type !== 'NO_TRADE') {
            this.activity.push(
                level === 'ok' ? 'ok' : 'info',
                `${decision.order_type} @ ${decision.entry} · SL ${decision.sl} · TP1 ${decision.tp1} · R:R ${decision.rr_tp1} · conf ${decision.confidence}/10 · ${decision.playbook_ref}`,
                tag,
            );
        }
        return { decision, outcome };
    }

    // ---------- helpers ----------

    async getData(mode: GoldMode, p: InstrumentProfile = this.profile): Promise<GoldExport> {
        const source = this.configService.get<string>('GOLD_DATA_SOURCE', 'local').toLowerCase();
        // ข่าวฝังใน formula มีไว้ให้ AI engine อ่านเท่านั้น — TA อ่านตัวเลขอย่างเดียว
        // จึงไม่เสียเวลาดึง RSS ในโหมดปกติ (Claude ดูข่าวผ่าน GET /gold/news แทน)
        const withNews = this.engine() === 'ai';
        if (source === 'remote') {
            // ZIP จาก z-service มีแต่ชุดทอง — ตราสารอื่นต้องสร้างข้อมูลในตัวเท่านั้น
            if (p.key !== 'XAUUSD')
                throw new Error(`GOLD_DATA_SOURCE=remote supports XAUUSD only — ${p.key} must use local`);
            return this.goldDataService.fetchExport(mode);
        }
        return this.goldBuilderService.build(mode, withNews, p);
    }

    private etInfo(now = new Date()): { min: number; dow: number } {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: 'America/New_York',
            hour12: false,
            weekday: 'short',
            hour: 'numeric',
            minute: 'numeric',
        }).formatToParts(now);
        const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
        const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
        return {
            min: (parseInt(get('hour'), 10) % 24) * 60 + parseInt(get('minute'), 10),
            dow: dowMap[get('weekday')] ?? 0,
        };
    }

    /**
     * returns a reason to skip, or null if the session allows new entries
     * หน้าต่าง/blackout มาจาก profile.session (นาที ET) — ของทองเท่าค่าเดิมทุกตัว
     */
    private sessionGuard(mode: GoldMode, p: InstrumentProfile = this.profile): string | null {
        const { min, dow } = this.etInfo();
        return sessionBlock(mode, this.scheduled(p).session, min, dow);
    }

    /** ไม้ที่เปิดอยู่ของตราสารนี้ (นับตาม symbolId) — lots คำนวณจาก unitsPerLot ของตราสาร */
    /**
     * นับ "ภาระที่ค้างอยู่" ของตราสารนี้ = ไม้ที่เปิดแล้ว + ออเดอร์รอที่ยังไม่ถูก fill
     *
     * ต้องนับ pending ด้วย ไม่งั้นเพดานไม้ค้างกันอะไรไม่ได้เลย:
     * ออเดอร์รอ 3 ไม้ที่ราคาเดียวกันจะ fill พร้อมกันภายในวินาทีเดียว แล้วทะลุเพดานทันที
     * (26 ส.ค. 2569 เกิดจริง: เพดาน 4 แต่มีไม้ 5 — scalp วาง SELL LIMIT @4623.53
     *  ไว้ 3 ไม้เมื่อ 13:35/13:40/13:45 แล้ว fill พร้อมกันหมดตอน 13:46:42
     *  ตอนวางแต่ละครั้งเห็นไม้เปิดแค่ 2 ไม้ ด่านจึงปล่อยผ่านทุกครั้ง)
     */
    private async getOpenPositions(
        p: InstrumentProfile,
        symbolId: number,
    ): Promise<{ count: number; summary: string }> {
        try {
            const res = await this.ctraderService.getPositions();
            const positions = (res?.position ?? []) as any[];
            const orders = (res?.order ?? []) as any[];
            const mine = positions.filter((pos) => Number(pos.tradeData?.symbolId ?? 0) === symbolId);
            const pending = orders.filter((o) => Number(o.tradeData?.symbolId ?? 0) === symbolId);

            const lotsOf = (td: any) => Number(td?.volume ?? 0) / (p.unitsPerLot * 100);
            const parts = mine.map((pos) => {
                const side = pos.tradeData?.tradeSide === 1 ? 'BUY' : 'SELL';
                return `${side} ${lotsOf(pos.tradeData)} lots @ ${pos.price}`;
            });
            for (const o of pending) {
                const side = o.tradeData?.tradeSide === 1 ? 'BUY' : 'SELL';
                const px = pendingPrice(o) || '-';
                parts.push(`(pending) ${side} ${lotsOf(o.tradeData)} lots @ ${px}`);
            }
            return { count: mine.length + pending.length, summary: parts.join(' | ') };
        } catch (e) {
            // unknown exposure must not read as "none open": the round is skipped instead
            this.logger.warn(`getPositions failed (${errorMessage(e)}) — exposure unknown, no new orders`);
            return { count: Number.MAX_SAFE_INTEGER, summary: 'unknown (reconcile failed)' };
        }
    }

    /**
     * นับภาระค้างรวมทุกตราสารที่ระบบรู้จัก (ไม้เปิด + ออเดอร์รอ) — ใช้กับเพดานรวม
     * เรียก broker ครั้งเดียว (ตัวเดียวกับที่ getOpenPositions ใช้) แล้วกรองด้วย
     * profileBySymbolId แทนการเทียบ symbolId ตัวเดียว — เผื่อ symbol ที่ resolveAll
     * ยังไปไม่ถึง (broker ไม่มีคู่นั้น) จะไม่ถูกนับเป็นภาระเพราะไม่รู้จักเลย
     */
    private async getOpenPositionsAllInstruments(): Promise<number> {
        try {
            const res = await this.ctraderService.getPositions();
            const known = (list: any[]) =>
                list.filter((x) => !!this.instruments.profileBySymbolId(Number(x.tradeData?.symbolId ?? 0))).length;
            return known((res?.position ?? []) as any[]) + known((res?.order ?? []) as any[]);
        } catch (e) {
            this.logger.warn(
                `getOpenPositionsAllInstruments failed (${errorMessage(e)}) — exposure unknown, no new orders`,
            );
            return Number.MAX_SAFE_INTEGER;
        }
    }

    /**
     * P&L of the UTC day (from the last daily-stop reset, if any), from the shared deal cache.
     * `null` = cannot be checked: the caller must fail closed (unknown P&L = no trading).
     */
    private async getTodayPnl(): Promise<number | null> {
        const now = new Date();
        const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
        // กด "เคลียร์ daily stop" = ขยับจุดเริ่มนับมาที่เวลาที่กด · ไม้ที่ปิดก่อนหน้านั้นไม่นับอีก
        // แต่ไม้ที่ปิด "หลัง" จุดนั้นยังนับปกติ = ด่านยังทำงานต่อ ตัดซ้ำได้ถ้าขาดทุนใหม่ถึงเพดาน
        const reset = this.activeDailyStopReset();
        const from = reset ? Math.max(midnight, reset.ts) : midnight;
        try {
            const { deals, stale, ageMs } = await this.deals.closedSince(from);
            const pnl = deals.reduce((sum, d) => sum + d.netUsd, 0);
            if (stale) {
                this.activity.push(
                    'warn',
                    `deal list unavailable — using P&L ${pnl.toFixed(2)} USD from ${Math.round(ageMs / 60_000)} min ago`,
                    this.currentMode,
                );
            }
            this.pnlCache = { value: pnl, ts: Date.now() - ageMs };
            return pnl;
        } catch (e) {
            this.logger.warn(`getTodayPnl failed: ${errorMessage(e)}`);
            return null;
        }
    }

    private validateDecision(d: GoldDecision, rrMin: number): string | null {
        if (!d.entry || !d.sl || !d.tp1) return 'missing entry/sl/tp1';
        if (!d.playbook_ref) return 'no playbook reference';
        if (d.rr_tp1 == null || d.rr_tp1 < rrMin) return `rr_tp1 ${d.rr_tp1} < mode minimum ${rrMin}`;

        const isBuy = d.order_type.startsWith('BUY');
        if (isBuy && !(d.sl < d.entry && d.tp1 > d.entry)) return 'BUY but SL/TP not on correct sides of entry';
        if (!isBuy && !(d.sl > d.entry && d.tp1 < d.entry)) return 'SELL but SL/TP not on correct sides of entry';

        // cross-check the claimed R:R against the actual prices (10% tolerance)
        const risk = Math.abs(d.entry - d.sl);
        const reward = Math.abs(d.tp1 - d.entry);
        if (risk <= 0) return 'zero risk distance';
        if (reward / risk < rrMin * 0.9) return `computed R:R ${(reward / risk).toFixed(2)} < mode minimum ${rrMin}`;

        if (d.valid_until_utc) {
            const t = Date.parse(d.valid_until_utc);
            if (isNaN(t) || t <= Date.now()) return `valid_until_utc invalid or already past (${d.valid_until_utc})`;
        }
        return null;
    }

    /**
     * ด่านความสมบูรณ์ของข้อมูล — null = ผ่าน · string = เหตุผลที่ห้ามวิเคราะห์รอบนี้
     * ตรวจ 3 อย่าง: (1) XAUUSD ทุก TF ที่โหมดต้องใช้มาครบ (2) จำนวนแท่งพอ
     * (3) แท่งล่าสุดยังสด ไม่ใช่ข้อมูลค้างจากรอบก่อน/ตลาดปิด
     */
    private checkDataIntegrity(mode: GoldMode, data: GoldExport, p: InstrumentProfile = this.profile): string | null {
        if (!data.series) return null; // remote ZIP path — no series to check
        const required = p.modes[mode].sets.filter((s) => s.symbol === p.key);
        const staleMult = parseFloat(this.configService.get<string>('GOLD_MAX_BAR_AGE_MULT', '3'));

        for (const { tf, nBars } of required) {
            const key = seriesKey(p, tf);
            const bars = data.series[key];
            if (!bars?.length) {
                return `Could not fetch ${p.key} ${tf} data — no trading this round (${data.errors ?? 'unknown cause'})`;
            }
            const minBars = Math.min(60, nBars);
            if (bars.length < minBars) {
                return `${p.key} ${tf} has only ${bars.length}/${minBars} bars — not enough data to analyze`;
            }
            const ageMs = Date.now() - bars[bars.length - 1].ts;
            // TF รายวัน/รายสัปดาห์: ต้องเผื่อช่วงที่ตลาดปิด ไม่งั้นเช้าวันจันทร์
            // แท่ง 1d ล่าสุดคือของวันศุกร์ = เก่า ~2.6 วัน ชน 3×TF พอดี → swing/position
            // ถูกบล็อกทิ้งทั้งวันจันทร์ทุกสัปดาห์ (นับเวลาที่ตลาดไม่เปิดเป็น "ข้อมูลค้าง")
            const weekendAllowance = tf === '1d' || tf === '1w' ? 2 * 86_400_000 : 0;
            const maxAge = INTERVAL_MS[tf] * staleMult + weekendAllowance;
            if (ageMs > maxAge) {
                const mins = Math.round(ageMs / 60_000);
                return `Latest ${p.key} ${tf} bar is ${mins} min old (over ${staleMult}×TF) — stale data/market closed, no trading`;
            }
        }
        return null;
    }

    /**
     * Why the AI is not asked about a trade the rules propose, or null. A trade whose own stop
     * costs more than the risk budget at the smallest lot is skipped whatever the AI answers (it
     * can make a position smaller, not below 0.01 lot). On 7 Dec 2026 the server asked the AI 36
     * times about swing trades it then skipped for the budget: 13,000 tokens each, and most of the
     * day's quota of 50 calls.
     */
    private skipBeforeAi(d: GoldDecision, sizeCap: GoldSize | null, p: InstrumentProfile): string | null {
        return d.order_type === 'NO_TRADE' ? null : this.checkRiskBudget(d, sizeCap, p);
    }

    /** null = ผ่าน · string = เหตุผลที่ไม้นี้เสี่ยงเงินเกินงบแม้ใช้ lot ต่ำสุด */
    private checkRiskBudget(
        d: GoldDecision,
        sizeCap: GoldSize | null,
        p: InstrumentProfile = this.profile,
    ): string | null {
        // เดิม: sizing=fixed แล้ว return null = ปิดด่านงบความเสี่ยงทิ้งทั้งด่าน
        // ซึ่งเป็นโหมดที่ "ไม่คุม lot ตามระยะ SL" อยู่แล้ว ยิ่งต้องคุมงบ ไม่ใช่ปล่อยผ่าน
        // (โหมด fixed + AI ถ่าง SL กว้าง = เสี่ยงเงินทะลุงบโดยไม่มีอะไรห้ามเลย)
        if (d.entry == null || d.sl == null) return null;
        const riskUsd = parseFloat(this.cfg('GOLD_RISK_USD_PER_TRADE', '1500'));
        const tolerance = parseFloat(this.cfg('GOLD_RISK_TOLERANCE', '1.2'));
        const lots = this.resolveVolume(d.size, sizeCap, d.entry, d.sl, p);
        // มูลค่าต่อ 1.0 หน่วยราคา ต่อ lot: ทอง $100 · EURUSD $100,000 · USDJPY 100,000/ราคา
        const actualRisk = Math.abs(d.entry - d.sl) * usdPerUnitMovePerLot(p, d.entry) * lots;
        if (actualRisk > riskUsd * tolerance) {
            return `SL width ${fmtPrice(p, Math.abs(d.entry - d.sl))} → actual risk $${actualRisk.toFixed(0)} at ${lots} lot exceeds the budget $${riskUsd} (even the 0.01 min lot exceeds it)`;
        }
        return null;
    }

    /**
     * เพดาน lot ของตราสารนี้ — ลำดับ: GOLD_MAX_LOT_<KEY> > GOLD_MAX_LOT (ทองเท่านั้น) > profile.maxLot
     *
     * เดิม GOLD_MAX_LOT ตัวเดียวคุมทุกตราสาร แต่ "1 lot" ทองกับ FX ต่างกัน 1,000 เท่า
     * (100 oz vs 100,000 หน่วย) ตั้งให้ทองปลอดภัย = FX เล็กจนไม่มีความหมาย
     * GOLD_MAX_LOT จึงเหลือคุมเฉพาะทองตามชื่อของมัน (ของเดิมไม่พัง)
     * ตราสารอื่นตั้งแยกได้ที่ GOLD_MAX_LOT_EURUSD / _GBPUSD / _USDJPY
     */
    private maxLotFor(p: InstrumentProfile): number {
        const per = this.cfg(`GOLD_MAX_LOT_${p.key}`, '');
        if (per) {
            const v = parseFloat(per);
            if (v > 0) return v;
        }
        if (p.key === 'XAUUSD') {
            const g = this.cfg('GOLD_MAX_LOT', '');
            if (g) {
                const v = parseFloat(g);
                if (v > 0) return v;
            }
        }
        return p.maxLot;
    }

    private resolveVolume(
        size: GoldSize,
        cap: GoldSize | null,
        entry?: number | null,
        sl?: number | null,
        p: InstrumentProfile = this.profile,
    ): number {
        return this.sizeOrder(size, cap, entry, sl, p).lots;
    }

    /** lot size and every input that produced it (recorded on the order for backtests) */
    private sizeOrder(
        size: GoldSize,
        cap: GoldSize | null,
        entry?: number | null,
        sl?: number | null,
        p: InstrumentProfile = this.profile,
    ): RoundSizing {
        const factor: Record<GoldSize, number> = { full: 1, half: 0.5, quarter: 0.25 };
        const capOrder: Record<GoldSize, number> = { quarter: 1, half: 2, full: 3 };
        const effective: GoldSize = cap && capOrder[cap] < capOrder[size] ? cap : size;
        const maxLot = this.maxLotFor(p);
        const sizing = this.cfg('GOLD_SIZING', 'risk').toLowerCase();

        let lots: number;
        let riskUsd: number | null = null;
        let perUnit: number | null = null;
        const slDist = entry != null && sl != null ? Math.abs(entry - sl) : 0;
        if (sizing === 'risk' && slDist > 0) {
            // fixed-risk sizing (consensus best practice): ทุกไม้เสี่ยง $ เท่ากัน
            // ไม่ว่า SL กว้างแค่ไหน — post-mortem เดิม: fixed lots ทำให้ไม้ position
            // (SL 314$) เสี่ยงเงินมากกว่าไม้ intraday (SL 17$) ถึง ~18 เท่า
            // XAUUSD: 1 lot = 100 oz → $1 move = $100/lot · FX: 1 lot = 100k → 1 pip = $10 (USD-quoted)
            riskUsd = parseFloat(this.cfg('GOLD_RISK_USD_PER_TRADE', '1500'));
            perUnit = usdPerUnitMovePerLot(p, entry!);
            lots = (riskUsd * factor[effective]) / (slDist * perUnit);
        } else {
            const base = parseFloat(this.cfg('GOLD_BASE_LOT', '0.1'));
            lots = base * factor[effective];
        }
        return {
            method: sizing === 'risk' && slDist > 0 ? 'risk' : 'fixed',
            size,
            size_cap: cap,
            effective_size: effective,
            sl_distance: slDist,
            risk_usd: riskUsd,
            usd_per_unit_per_lot: perUnit,
            raw_lots: lots,
            max_lot: maxLot,
            // nearest lot step; one step down when rounding up alone would put the trade over the
            // budget that checkRiskBudget allows (domain/lot-size.ts)
            lots: Math.min(
                maxLot,
                orderLots(
                    lots,
                    perUnit != null ? slDist * perUnit : null,
                    riskUsd != null ? riskUsd * parseFloat(this.cfg('GOLD_RISK_TOLERANCE', '1.2')) : null,
                ),
            ),
        };
    }

    /**
     * Time of the latest losing close on this symbol in the last 24 h; `null` = none.
     * `undefined` = could not be checked: the cooldown guard must then NOT assume "no recent loss".
     */
    private async getLastLossCloseTs(symbolId: number): Promise<number | null | undefined> {
        try {
            const { deals } = await this.deals.closedSince(Date.now() - 24 * 3_600_000);
            let last: number | null = null;
            for (const d of deals) {
                if (d.symbolId !== symbolId || d.netUsd >= 0) continue;
                if (!last || d.closedAt > last) last = d.closedAt;
            }
            return last;
        } catch (e) {
            this.logger.warn(`getLastLossCloseTs failed: ${errorMessage(e)}`);
            return undefined;
        }
    }

    /**
     * Orders go out one at a time. Rounds of several instruments finish within seconds of each
     * other, and each read the exposure caps when it started, so two of them could take the same
     * last free slot. Inside the queue the caps are read again from the broker (placeOrderNow).
     */
    private placeOrder(
        mode: GoldMode,
        d: GoldDecision,
        sizeCap: GoldSize | null,
        p: InstrumentProfile,
        symbolId: number,
        trace: RoundTrace | null = null,
    ): Promise<string> {
        const before = this.placeChain;
        const turn = new Promise<void>((resolve) => {
            const giveUp = setTimeout(resolve, PLACE_WAIT_MS);
            void before.then(() => {
                clearTimeout(giveUp);
                resolve();
            });
        });
        const run = turn.then(() => this.placeOrderNow(mode, d, sizeCap, p, symbolId, trace));
        this.placeChain = run.catch(() => undefined);
        return run;
    }

    private async placeOrderNow(
        mode: GoldMode,
        d: GoldDecision,
        sizeCap: GoldSize | null,
        p: InstrumentProfile,
        symbolId: number,
        trace: RoundTrace | null,
    ): Promise<string> {
        const side = d.order_type.startsWith('BUY') ? 'BUY' : 'SELL';
        // one breakout trade per side per day (scalp #2 / intraday #2). The replay that justifies
        // entering with the break took exactly one trade per side per day; left alone, the next
        // rounds would re-enter every 5–15 min while price keeps running — pyramiding that was
        // never measured. The order already working for this side stays as it is.
        const slot = isRangeBreak(d.playbook_ref) ? this.breakSlot(p, mode, side) : null;
        const breakoutKey = slot?.key ?? null;
        const today = slot?.period ?? '';
        if (breakoutKey && this.breakoutDone.get(breakoutKey) === today) {
            throw new OrderSkipped(
                slot?.session
                    ? `${d.playbook_ref} already placed on the ${side} side in this session (${slot.session.name}) — one breakout trade per side per session`
                    : `${d.playbook_ref} already placed on the ${side} side today — one breakout trade per side per day`,
            );
        }

        // a swing or position trade is held through several swap nights: when the swap of its side
        // costs more than the allowed share of the stop, the trade starts with that loss built in
        const nights = SWAP_NIGHTS[mode];
        const maxSwap = this.swapMaxCostR();
        if (nights && maxSwap > 0 && d.entry != null && d.sl != null) {
            const swap = swapCost(this.instruments.swapOf(p.key), side, d.entry, d.sl, p.pip, nights);
            if (swap && swap.costR > maxSwap) {
                throw new OrderSkipped(
                    `holding a ${side} on ${p.key} costs about ${swap.pips.toFixed(1)} pips of swap over a typical ${nights}-night hold ` +
                        `(${swap.costR.toFixed(2)}R of the stop, limit ${maxSwap}R) — not taken`,
                );
            }
        }

        // one working pending order per mode per instrument — a new round REPLACES the previous
        // order instead of stacking on top of it (post-mortem: stacked limits
        // filled together and multiplied one loss by 3). Fail closed: if the broker cannot be
        // read or the old order cannot be cancelled, no new order goes out this round.
        let rec: ReconcileLike | null;
        try {
            rec = (await this.ctraderService.getPositions()) as ReconcileLike | null; // reconcile: positions + orders
        } catch (e) {
            throw new DomainError(`no order: could not read working orders (${errorMessage(e)})`);
        }
        const working = workingEntries(rec, symbolId);
        const stale = working.filter((w) => w.kind === 'pending' && w.clientOrderId.startsWith(`gold-${mode}-`));

        // the exposure caps once more, now that it is this order's turn: the round read them before
        // the analysis, and another round may have sent an order since. The order this one replaces
        // does not count; an order sent moments ago counts even if the broker does not list it yet.
        const maxOpen = parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS', '20'), 10);
        const maxOpenTotal = parseInt(this.cfg('GOLD_MAX_OPEN_POSITIONS_TOTAL', '0'), 10);
        const exposures = exposuresNow(
            rec,
            symbolId,
            (id) => maxOpenTotal > 0 && !!this.instruments.profileBySymbolId(id),
            stale.map((w) => w.id),
            [...this.sentOrders.values()],
            Date.now(),
            IN_FLIGHT_MS,
        );
        if (maxOpen > 0 && exposures.symbol >= maxOpen) {
            throw new OrderSkipped(
                `${p.key} now has ${exposures.symbol} open exposures (open positions + pending orders) >= limit ${maxOpen} — another order went out while this round was running`,
            );
        }
        if (maxOpenTotal > 0 && exposures.total >= maxOpenTotal) {
            throw new OrderSkipped(
                `all instruments combined now have ${exposures.total} open exposures >= total limit ${maxOpenTotal} — another order went out while this round was running`,
            );
        }

        // whatever stays working (other modes, open positions, orders the broker returned without
        // our id) must not already hold this same setup
        if (d.entry != null) {
            const left = working.filter((w) => !stale.some((x) => x.id === w.id));
            const dup = duplicateOf(left, side, d.entry, p.pip * DUPLICATE_PIPS);
            if (dup) {
                throw new OrderSkipped(
                    `the same setup is already working (${dup.kind} ${dup.id} ${dup.side} @ ${dup.price})`,
                );
            }
        }

        const uuid = `gold-${mode}-${randomUUID()}`;
        let orderType: 'LIMIT' | 'STOP' | 'MARKET' = d.order_type.endsWith('LIMIT') ? 'LIMIT' : 'STOP';
        let price = d.entry!;
        if (orderType === 'STOP') {
            // a STOP means "enter with the move". Bar close → analysis → order takes seconds, so the
            // market is often already through the level, and a STOP on the wrong side of the market
            // is rejected by the broker: it goes out at market instead. Past 25% of the SL distance
            // it would be a different trade — not chasing.
            const tk = this.getLastTick(p);
            if (tk && Date.now() - tk.at <= STALE_TICK_MS) {
                const dir = side === 'BUY' ? 1 : -1;
                const mkt = side === 'BUY' ? tk.ask : tk.bid;
                const past = dir * (mkt - price);
                if (past > 0.25 * Math.abs(price - d.sl!)) {
                    throw new OrderSkipped(
                        `price ${mkt} already ran ${fmtPrice(p, past)} past the ${d.order_type} level ${price} (over 25% of the SL distance) — not chasing`,
                    );
                }
                if (past > 0) {
                    this.logger.log(
                        `[${p.key}/${mode}] market ${mkt} is already through the ${d.order_type} level ${price} — sending at market`,
                    );
                    orderType = 'MARKET';
                    price = mkt;
                }
            }
        }

        // the exit shape of the mode, if one is set: the order goes out with its own stop and target
        // (domain/exit-shape.ts). The decision is changed in place, so the order record, the
        // notification and the archive all show the levels that were really sent.
        const shape = this.exitShapeFor(mode);
        if (shape && d.sl != null) {
            const lv = shapedLevels(price, d.sl, shape);
            d.sl = roundPrice(p, lv.sl);
            d.tp1 = roundPrice(p, lv.tp);
            d.tp2 = null;
            d.rr_tp1 = Number((shape.targetR / shape.stopMult).toFixed(2));
            d.reason = `${d.reason} · exit: target ${shape.targetR}x, stop ${shape.stopMult}x the rule's stop distance`;
        }

        // every check that can skip this order has run: only now does the previous order of this
        // mode go. Cancelled any earlier, a skipped round left nothing working at all.
        for (const w of stale) {
            try {
                await this.ctraderService.cancelOrder(w.id);
            } catch (e) {
                throw new DomainError(
                    `no order: could not cancel the previous ${mode} order ${w.id} (${errorMessage(e)})`,
                );
            }
            this.logger.log(`[${mode}] cancelled stale pending order ${w.id} (replaced by new round)`);
        }

        // a STOP sent at market fills near the market price, not at the planned entry: the distance
        // to the stop, and with it the lot size, is measured from there (it was up to 25% short)
        const sizing = this.sizeOrder(d.size, sizeCap, orderType === 'MARKET' ? price : d.entry, d.sl, p);
        const volume = sizing.lots;
        if (trace) trace.sizing = sizing;

        if (mode === 'scalp') {
            const n = this.scalpsToday(p);
            this.scalpCount.set(p.key, { day: new Date().toISOString().slice(0, 10), count: n + 1 });
            this.persistDayState();
        }

        const orderParams: any = {
            uuid,
            symbol: p.symbolName,
            symbolId, // ExecutionService uses this directly, no name lookup needed
            unitsPerLot: p.unitsPerLot, // gold 100 oz · FX 100,000
            side,
            orderType,
            volume,
            price,
            stopLoss: d.sl,
            takeProfit: d.tp1,
            strategy: 'GOLD_AI',
            mode: mode.toUpperCase(),
        };
        if (orderType !== 'MARKET') {
            // cTrader cancels the pending order itself: at the rule's own validity, or when the setup has
            // waited its time (so the order ends on time even if no round runs any more)
            const capMin = this.maxWaitMin(mode);
            const setup = this.setups.get(this.sk(mode, p));
            const byRule = d.valid_until_utc ? Date.parse(d.valid_until_utc) : Infinity;
            const byWait = capMin && setup ? setup.since + capMin * 60_000 : Infinity;
            const until = Math.min(byRule, byWait);
            if (Number.isFinite(until)) {
                orderParams.expirationTimestamp = until;
                d.valid_until_utc = new Date(until).toISOString();
            }
        }

        await this.ordersService.createOrder({
            uuid,
            symbol: p.symbolName,
            side,
            orderType,
            volume,
            price,
            stopLoss: d.sl!,
            takeProfit: d.tp1!,
            strategy: 'GOLD_AI',
            mode: mode.toUpperCase(),
            status: 'PENDING',
            message: `${d.order_type} rr=${d.rr_tp1} conf=${d.confidence} ${d.playbook_ref} | ${d.reason}`,
            engine: this.engine(),
            reason: d.reason,
            playbookRef: d.playbook_ref,
            invalidation: d.invalidation,
            tp2: d.tp2 ?? undefined,
            rrTp1: d.rr_tp1 ?? undefined,
            confidence: d.confidence,
            analysisSummary: d.analysis_summary,
            ...(trace
                ? {
                      configHash: trace.config_hash,
                      riskProfile: trace.config.risk_profile
                          ? `${trace.config.risk_profile.name}${trace.config.risk_profile.modified ? ' (modified)' : ''}`
                          : 'custom',
                      context: { ...trace, market: this.tickSnapshot(p) },
                  }
                : {}),
        });
        if (trace) {
            const r = trace.config;
            this.activity.push(
                'ok',
                `order ${uuid.slice(-8)} · ${sizing.lots} lot · profile ${r.risk_profile?.name ?? 'custom'}${r.risk_profile?.modified ? '*' : ''} · risk $${r.risk.risk_usd_per_trade} · ${r.engine === 'ai' ? 'Claude engine' : `AI ${trace.guards.ai_mode_this_round ?? r.ai.mode_effective}`} (${r.ai.model}, ${r.ai.thinking}, ${r.ai.strictness}) · config ${trace.config_hash}`,
                `${p.key}/${mode}`,
            );
        }

        await this.executionService.executeOrder(orderParams);
        this.rememberSent(uuid, p, symbolId, mode);
        if (breakoutKey) {
            this.breakoutDone.set(breakoutKey, today);
            this.persistDayState();
        }
        return uuid;
    }

    private rememberSent(uuid: string, p: InstrumentProfile, symbolId: number, mode: GoldMode) {
        const now = Date.now();
        for (const [k, v] of this.sentOrders) if (now - v.at > SENT_ORDER_TTL_MS) this.sentOrders.delete(k);
        this.sentOrders.set(uuid, { uuid, symbolId, at: now, key: p.key, mode });
    }

    /** the broker refused a new order outright (ProtoOAOrderErrorEvent) */
    @OnEvent('ctrader.order_error')
    onOrderError(e: any) {
        const why = [e?.errorCode, e?.description].filter(Boolean).join(': ') || 'no reason given';
        this.orderRefused(String(e?.clientMsgId ?? ''), why);
    }

    /** ... or accepted it and rejected it afterwards (ProtoOAExecutionType ORDER_REJECTED = 7) */
    @OnEvent('ctrader.execution')
    onBrokerExecution(e: any) {
        if (e?.executionType !== 7 && e?.executionType !== 'ORDER_REJECTED') return;
        this.orderRefused(String(e?.clientMsgId ?? e?.order?.clientOrderId ?? ''), String(e?.errorCode || 'rejected'));
    }

    /**
     * An order of this bot did not reach the market: the scalp count of the day gets its slot back
     * and the activity log says so. The day's first break stays used — a later round would enter
     * the same move at another level, which is not the trade the replay measured.
     */
    private orderRefused(uuid: string, why: string) {
        const sent = this.sentOrders.get(uuid);
        if (!sent) return;
        this.sentOrders.delete(uuid);
        const today = new Date().toISOString().slice(0, 10);
        const c = this.scalpCount.get(sent.key);
        if (sent.mode === 'scalp' && c && c.day === today && c.count > 0) {
            this.scalpCount.set(sent.key, { day: today, count: c.count - 1 });
            this.persistDayState();
        }
        this.logger.error(`[${sent.key}/${sent.mode}] order ${uuid} was refused by the broker: ${why}`);
        this.activity.push(
            'error',
            `order ${uuid.slice(-8)} refused by the broker: ${why}`,
            `${sent.key}/${sent.mode}`,
        );
    }

    /**
     * A decision that did not become an order. It used to go out every round under the heading of
     * a sent order ("Order Executed Successfully!"): with a small budget that was some fifty
     * messages a day saying an order was executed and skipped. Now it has a plain heading, and
     * the same reason for the same instrument and mode is said once a UTC day; the window summary
     * (noteRound) gives the counts. An AI veto and invalid levels are said every time: each one
     * is about another trade.
     */
    private async notifyNoOrder(
        mode: GoldMode,
        d: GoldDecision,
        headline: string,
        p: InstrumentProfile,
        outcome: string,
    ) {
        const c = classifyOutcome(outcome);
        if (c.kind !== 'ai_veto' && c.kind !== 'rejected') {
            const said = (this.noOrderSaid ??= new Set());
            const key = `${utcDay(Date.now())}:${p.key}:${mode}:${c.kind}|${c.label}`;
            if (said.has(key)) return;
            if (said.size > 5000) said.clear();
            said.add(key);
        }
        await this.notify(mode, d, headline, p, false);
    }

    private async notify(
        mode: GoldMode,
        d: GoldDecision,
        headline: string,
        p: InstrumentProfile = this.profile,
        order = true,
    ) {
        if (demoContext.active) return; // demo rounds never notify the real chat
        const lines = [
            `${p.emoji} <b>[${p.key} ${mode.toUpperCase()}] ${headline}</b>`,
            d.order_type !== 'NO_TRADE'
                ? `${d.order_type} @ ${d.entry} | SL ${d.sl} | TP1 ${d.tp1}${d.tp2 ? ` | TP2 ${d.tp2}` : ''} | R:R ${d.rr_tp1} | conf ${d.confidence}/10 | size ${d.size}`
                : // reason/invalidation/analysis_summary carry free text from the AI
                  // (applyAssist/applyProposal ยัด ai.reason, pr.invalidation ฯลฯ ลงไป)
                  // ไม่ escape = ตัว < > & ตัวเดียวทำให้ Telegram ทิ้งทั้งข้อความ
                  // = ออเดอร์ยิงจริงแต่ไม่มีใครรู้ (บั๊กเดียวกับที่เคยแก้ไปแล้วรอบหนึ่ง)
                  `Reason: ${this.esc(d.reason)}`,
            d.invalidation ? `❌ Invalidation: ${this.esc(d.invalidation)}` : '',
            ...this.assistLines(d),
            d.valid_until_utc ? `⏳ valid until ${this.esc(d.valid_until_utc)}` : '',
            '',
            this.esc(d.analysis_summary),
        ].filter(Boolean);
        // only a sent order goes out under the order heading
        if (order) await this.telegramService.notifyOrderSuccess(lines.join('\n'));
        else await this.telegramService.notifyInfo(lines.join('\n'));
    }
}
