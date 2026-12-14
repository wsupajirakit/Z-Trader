import { Injectable, Logger } from '@nestjs/common';
import { GoldDecision, GoldOrderType, GoldSize } from '../ai/gold-ai.service';
import { GoldMode } from '../data/gold-data.service';
import { EnrichedBar } from '../domain/indicators';
import { INTERVAL_MS } from '../domain/gold-modes';
import { InstrumentProfile, XAUUSD_PROFILE, fmtPrice, roundPrice, seriesKey } from '../domain/instruments';
import { ASIAN_RANGE, rangeWindow, type RangeSpec } from '../domain/intraday-sessions';
import { errorMessage } from '../../common/utils/errors';

/**
 * Rule-based TA engine — implements the mode playbooks from gold.py/XAU_AUTOMATE
 * directly on the enriched bars (no AI call):
 *   scalp    : liquidity sweep + Asian-range break on 5m, entered WITH the break (15m = context)
 *   intraday : Asian range break on a closed 15m bar, entered WITH the break (STOP), 1h = direction TF
 *   swing    : 4H EMA50/200 trend filter + pullback to EMA20/50-Fib zone (LIMIT)
 *   position : 1W close vs EMA20W + deep daily pullback (Fib 50-61.8) (LIMIT)
 * Companions (DXY/US10Y/VIX/USDJPY/SPY/WTI/BTC/XAG/GDX) adjust confidence and
 * can veto. Order semantics: LIMIT = wait pullback, STOP = wait breakout.
 *
 * รองรับหลายตราสารผ่าน InstrumentProfile (ctx.p): ชื่อ series, เลขกลม (step/buffer),
 * เป้า scalp, ทศนิยม, ตัวประกอบ และ lead indicator มาจากโปรไฟล์ทั้งหมด —
 * โปรไฟล์ XAUUSD ให้ค่าเดิมเป๊ะ ผลลัพธ์ของทองต้องไม่เปลี่ยน (มี regression test คุม)
 */

interface Pivot {
    i: number;
    price: number;
    ts: number;
}
interface Leg {
    lo: Pivot;
    hi: Pivot;
    up: boolean;
}

interface Ctx {
    mode: GoldMode;
    rrMin: number;
    p: InstrumentProfile; // โปรไฟล์ตราสารที่วิเคราะห์ (default XAUUSD)
    sym: string; // key ตัวพิมพ์เล็กของ series เช่น 'xauusd'
    series: Record<string, EnrichedBar[]>;
    notes: string[]; // running Thai commentary for the summary
    compScore: number; // -3..+3 (positive = supports longs on the instrument)
    compNotes: string[];
    /** intraday: the range whose break is traded and what a reason calls it */
    range: RangeSpec;
    rangeName: string;
}

/* ════════════════════════════════════════════════════════════════════════
 * 🎛️  ตารางกฎ "รอบนี้เฉียดไหม" — แก้ที่นี่ที่เดียว
 * ════════════════════════════════════════════════════════════════════════
 *
 * ใช้ตัดสินว่ารอบที่ TA ตอบ NO_TRADE ควรส่งต่อให้ AI หาไม้ไหม (โหมด lead)
 *
 * แนวคิด: แยก NO_TRADE ออกเป็น 2 พวก
 *   🟡 เฉียด      = โครงสร้างมีอยู่จริง แต่ตกเกณฑ์ "เชิงปริมาณ" ข้อเดียว
 *                   (RVOL ต่ำนิดเดียว · R:R ขาดนิดเดียว · SL กว้างไปหน่อย · รอแท่งยืนยัน)
 *                   → มีอะไรให้ AI ตัดสินจริง คุ้มค่าถาม
 *   ⚪ ไม่มีอะไร  = ไม่มี setup ตั้งแต่แรก
 *                   → ถามไปก็ได้ NO_TRADE กลับมา เสียเงินเปล่า
 *
 * วัดจาก archive จริง 2,412 รอบ (10 วันเทรด):
 *   ทุกรอบ NO_TRADE = 68 ครั้ง/วัน  ·  เฉพาะรอบเฉียด = 24 ครั้ง/วัน  (ประหยัด 65%)
 *   และ 361 รอบที่ตัดออกคือรอบที่ "ไม่มี setup เลย" ล้วน ๆ
 *
 * ตรงกับแนวทางที่งานวิจัยใช้ (LLM-Gated FinRL: "Critical Decision Detector"
 * เปิดประตูให้ LLM เฉพาะตอนตัวชี้วัดขัดแย้งกัน ไม่ใช่ทุกรอบ)
 *
 * ── วิธีแก้ ──────────────────────────────────────────────────────────
 *   อยากให้ AI เห็นเคสใหม่   → เพิ่มแถวใน NEAR_MISS_RULES
 *   อยากเลิกถาม AI เคสไหน    → ลบแถว หรือใส่ enabled: false
 *   อยากรู้ว่ากฎไหนคุ้ม       → ดู near_miss_rule ใน archive แล้วเทียบผลไม้
 *   เปลี่ยนนโยบายทั้งระบบ     → ใช้ GOLD_AI_GATE (near_miss | always | setup_only)
 *                              ไม่ต้องแตะไฟล์นี้เลย
 * ─────────────────────────────────────────────────────────────────────
 */
export interface NearMissRule {
    id: string;
    /** อธิบายว่าทำไมเคสนี้คุ้มค่าถาม AI */
    why_th: string;
    /** จับจากข้อความเหตุผลที่ TA เขียน */
    match: RegExp;
    /** ปิดชั่วคราวได้โดยไม่ต้องลบแถว */
    enabled?: boolean;
}

export const NEAR_MISS_RULES: NearMissRule[] = [
    {
        id: 'await-confirm-bar',
        why_th: 'Price has broken the range but the bar has not closed — TA waits for confirmation per discipline, but the structure may already be clear enough (most frequent: 140 rounds)',
        match: /No .* bar has closed outside|wait for a break confirmed by a closed bar/,
    },
    {
        id: 'sl-slightly-wide',
        why_th: 'Structural SL is only slightly wider than the ATR cap — AI may find a tighter SL placement that still respects structure (43 rounds)',
        match: /Structural SL too wide [\d.]+×ATR/,
    },
    {
        id: 'await-reversal-bar',
        why_th: 'Price is already in the pullback zone but there is no reversal bar yet — a spot where AI reads context better than hard rules (14 rounds)',
        match: /in the pullback zone but no reversal bar/,
    },
    {
        id: 'tf-regime-conflict',
        why_th: 'TFs disagree (4H up but below the daily EMA200) — research suggests "indicator disagreement" is where an LLM helps most (12 rounds)',
        match: /conflicts with the 1d regime|1H direction conflicts/,
    },
    {
        id: 'rr-just-below',
        why_th: 'R:R falls just short after avoiding round numbers — AI may find a more realistic TP that does not sit on a price magnet (15 rounds)',
        match: /R:R [\d.]+ < threshold|gives R:R [\d.]+ </,
    },
    {
        id: 'past-zone',
        why_th: 'Price is past the pullback zone but not far — AI may see a new leg the rules do not recognize yet',
        match: /Price already past the pullback zone/,
    },
];

/**
 * จัดประเภท NO_TRADE — ใช้ทั้งใน TA และเวลาวิเคราะห์สถิติย้อนหลัง
 * export ไว้ให้เทสต์และสคริปต์วิเคราะห์เรียกได้โดยไม่ต้องยก service ทั้งตัว
 */
export function classifyNoTrade(reason: string): { near_miss: boolean; near_miss_rule: string | null } {
    for (const r of NEAR_MISS_RULES) {
        if (r.enabled === false) continue;
        if (r.match.test(reason)) return { near_miss: true, near_miss_rule: r.id };
    }
    return { near_miss: false, near_miss_rule: null };
}

/**
 * Every threshold of the entry rules that has been measured, in one place. The values are the
 * live rules; tools/replay/ta_replay.js overrides single fields (--tune) to measure what a
 * change would have done on broker history before it is made here.
 *
 * The values marked "Nov 2026" come from the replay of this engine over the broker's own bars
 * (cTrader, Oct 2025 – Nov 2026 on 5m; Dec 2023 – Nov 2026 on 1h), costs included (spread +
 * 0.006% commission per round trip). Numbers and method: docs/ta-tuning.md.
 */
export const TA_TUNING = {
    // ---- scalp #1: liquidity sweep ----
    /**
     * Trade the sweep-and-reclaim setup. Off since Nov 2026: 112 filled trades on EURUSD / GBPUSD /
     * USDJPY lost 0.69R each (t = −4.7), negative on every pair and in both halves of the sample.
     * Its stop is ~1×ATR(5m) wide, so the commission alone is ~0.3R per trade.
     */
    scalpSweep: false,
    // ---- scalp #2: Asian-range break on 5m ----
    /** the breaking 5m close may be at most this many ATR14(5m) beyond the edge */
    scalpBreakMaxBeyondAtr: 0.75,
    /** the 15m EMA20/EMA50 must point the way of the break */
    scalpBreakTrendFilter: true,
    /**
     * Stop this many ATR14(5m) beyond the broken edge. 4 since Nov 2026 (was 1.4): with the tight
     * stop the same 326 entries lost 0.08R each — spread and commission were ~0.15R of every
     * trade and 5m noise took the stop. Measured per stop width: 1.4 → −0.08R · 2 → −0.08R ·
     * 3 → +0.03R · 4 → +0.06R · 5 → +0.08R · 6 → +0.02R.
     */
    scalpBreakSlAtr: 4,
    // ---- intraday #2: Asian-range break on 15m ----
    /**
     * The range intraday #2 breaks: where it ends (minutes of the UTC day, or of the New York day
     * when the clock is 'ny') and how many hours it covers. The Asian range is the eight hours to
     * 07:00 UTC. Research settings (tools/research/plan.md, addendum P: the same rule on the range
     * before other hours of the day); the live rule runs on the defaults.
     */
    intradayRangeClock: 'utc' as 'utc' | 'ny',
    intradayRangeEndMin: 7 * 60,
    intradayRangeHours: 8,
    /**
     * Require the 1h EMA20/EMA50 to point the way of the break. Off since Nov 2026: with it 321
     * trades made +0.11R each, without it 409 trades made +0.10R each — it removed a quarter of
     * the trades and no losses. A break against the 1h EMAs is now traded at half size.
     */
    intradayTrendFilter: false,
    /**
     * Price must be on the break's side of EMA200(1h). Measured on the nine years (addendum M, 8 Dec
     * 2026): without it the rule fills 15 times a week instead of 9.6, and the 2,298 trades it adds
     * lose -0.027R each in the training years and -0.086R in validation (untuned pairs: -0.118R,
     * t -3.1). It stays on.
     */
    intradayEma200Filter: true,
    /** Asian range narrower than this many ATR14(1h): no trade */
    intradayMinRangeAtr: 0.5,
    /** Asian range wider than this many ATR14(1h): no trade (Infinity = no limit; 3–6 measured, no gain) */
    intradayMaxRangeAtr: Infinity,
    /** price further than this many ATR14(1h) past the edge: not chased */
    intradayMaxRunAtr: 1.2,
    /** stop distance beyond the edge: the range width, kept inside these ATR14(1h) bounds */
    intradaySlMinAtr: 1.0,
    intradaySlMaxAtr: 1.5,
    /** target: this many range widths (or the minimum R:R, whichever is further) */
    intradayTpRange: 1.5,
    // ---- swing: 4h pullback ----
    /** the 4h trend must agree with the side of EMA200(1d) */
    swingRegimeFilter: true,
    /**
     * Cut TP1 just in front of the leg's own high/low. Off since Nov 2026: with entry at the
     * 38–50% retracement and the stop beyond 78.6%, the leg's extreme is only ~1.2R away, so the
     * minimum R:R of 2 rejected half of all rounds and swing placed 31 trades in three years on
     * four instruments. Aiming through the extreme: 232 trades, +0.08R each (t = 1.1).
     */
    swingCapAtLeg: false,
    /** a setup whose structural stop is wider than this many ATR14(1d) is skipped */
    swingMaxSlAtr: 1.8,
    /** inside the pullback zone, wait for a hammer/engulfing bar before entering */
    swingZoneNeedsConfirm: true,
    // ---- position: weekly pullback ----
    /** as swingCapAtLeg; left on — without it position still found only 9 trades in three years */
    positionCapAtLeg: true,
};
const T = TA_TUNING;

export { ASIAN_RANGE, rangeWindow, type RangeSpec };

/**
 * The companion score in steps of 0.5, between -3 and +3. Halves round away from zero on both
 * sides. `Math.round(score * 2) / 2` alone rounds halves upward, so +0.75 became +1 while -0.75
 * became -0.5: a buy reached "companions agree" (and a sell "companions disagree") at a lower
 * score than the mirror trade, and with the EURUSD/GBPUSD weights (1, 0.5, 0.75) every score of
 * three companions is such a half.
 */
export function roundCompanionScore(score: number): number {
    const steps = Math.sign(score) * Math.round(Math.abs(score) * 2);
    return Math.max(-3, Math.min(3, steps / 2)) + 0; // "+ 0" turns -0 into 0
}

@Injectable()
export class GoldTaService {
    private readonly logger = new Logger(GoldTaService.name);

    analyze(
        mode: GoldMode,
        series: Record<string, EnrichedBar[]>,
        opts: {
            rrMin: number;
            sizeCap: GoldSize | null;
            profile?: InstrumentProfile;
            /** intraday: the session's range and its name in a reason; left out = the Asian range (London open) */
            range?: RangeSpec;
            rangeName?: string;
        },
    ): GoldDecision {
        const p = opts.profile ?? XAUUSD_PROFILE;
        const ctx: Ctx = {
            mode,
            rrMin: opts.rrMin,
            p,
            sym: p.key.toLowerCase(),
            series,
            notes: [],
            compScore: 0,
            compNotes: [],
            range: opts.range ?? {
                clock: T.intradayRangeClock,
                endMin: T.intradayRangeEndMin,
                hours: T.intradayRangeHours,
            },
            rangeName: opts.rangeName ?? 'Asian range',
        };
        this.scoreCompanions(ctx);

        let d: GoldDecision;
        try {
            switch (mode) {
                case 'scalp':
                    d = this.analyzeScalp(ctx);
                    break;
                case 'intraday':
                    d = this.analyzeIntraday(ctx);
                    break;
                case 'swing':
                    d = this.analyzeSwing(ctx);
                    break;
                case 'position':
                    d = this.analyzePosition(ctx);
                    break;
                default:
                    d = this.noTrade(`unknown mode ${String(mode)}`);
            }
        } catch (e) {
            this.logger.error(`[${mode}] TA error: ${errorMessage(e)}`);
            return this.noTrade(`TA error: ${errorMessage(e)}`);
        }

        // companion veto / adjustment on any trade decision
        if (d.order_type !== 'NO_TRADE') {
            const dir = d.order_type.startsWith('BUY') ? 1 : -1;
            const aligned = ctx.compScore * dir;
            if (aligned <= -2) {
                return this.noTrade(
                    `setup ${d.playbook_ref} passed but companions strongly disagree (score ${ctx.compScore}): ${ctx.compNotes.join(' · ')}`,
                );
            }
            if (aligned >= 1) d.confidence = Math.min(10, d.confidence + 1);
            if (aligned <= -1) {
                d.confidence = Math.max(0, d.confidence - 1);
                d.size = 'half';
            }
            if (opts.sizeCap === 'half' && d.size === 'full') d.size = 'half';
            if (opts.sizeCap === 'quarter') d.size = 'quarter';
            d.analysis_summary = this.summary(ctx, d);
        }
        return d;
    }

    // ================= mode: SWING =================

    private analyzeSwing(ctx: Ctx): GoldDecision {
        const h4 = this.closed(ctx, seriesKey(ctx.p, '4h'));
        const d1 = this.closed(ctx, seriesKey(ctx.p, '1d'));
        const h1 = this.closed(ctx, seriesKey(ctx.p, '1h'));
        if (h4.length < 220 || d1.length < 30 || h1.length < 30) return this.noTrade('Not enough 4h/1d/1h data');

        const L4 = h4[h4.length - 1];
        const LD = d1[d1.length - 1];
        const price = this.livePrice(ctx, [seriesKey(ctx.p, '1h'), seriesKey(ctx.p, '4h')]);
        const atrD = LD.atr14;
        if (!this.ema200Ready(h4) || !this.ema200Ready(d1)) {
            return this.noTrade(
                `Not enough data to warm up EMA200 (4h ${h4.length} bars · 1d ${d1.length} bars, need >= 250) ` +
                    '— direction/regime unreliable, no trade this round',
            );
        }
        const bull = L4.ema50 > L4.ema200;
        const dir = bull ? 1 : -1;
        ctx.notes.push(
            `4H trend: EMA50 ${this.f(ctx, L4.ema50)} ${bull ? '>' : '<'} EMA200 ${this.f(ctx, L4.ema200)} → ${bull ? 'uptrend, play the BUY side' : 'downtrend, play the SELL side'} (playbook swing #1)`,
        );

        // regime filter (research: 200-day MA เป็น regime filter ที่มีหลักฐานแน่นสุด
        // สำหรับ pullback trading) — 4H trend ต้องไม่ขัดกับฝั่งของราคาเทียบ EMA200(1d)
        const regimeBull = LD.close > LD.ema200;
        if (T.swingRegimeFilter && regimeBull !== bull) {
            return this.noTrade(
                `4H direction (${bull ? 'up' : 'down'}) conflicts with the 1d regime (price ${regimeBull ? 'above' : 'below'} EMA200(1d) ${this.f(ctx, LD.ema200)}) — transition phase, no trade`,
            );
        }

        // last impulse leg on 4H in trend direction
        const leg = this.lastLeg(h4, bull, 4);
        if (!leg) return this.noTrade(`No clear ${bull ? 'up' : 'down'} swing leg on 4H — wait for structure`);
        const legLo = leg.lo.price,
            legHi = leg.hi.price;
        const fib = (r: number) => (bull ? legHi - (legHi - legLo) * r : legLo + (legHi - legLo) * r);
        ctx.notes.push(
            `Leg 4H: ${this.f(ctx, legLo)} → ${this.f(ctx, legHi)} | Fib38.2 ${this.f(ctx, fib(0.382))} · 50 ${this.f(ctx, fib(0.5))} · 61.8 ${this.f(ctx, fib(0.618))}`,
        );

        // pullback zone: EMA20/50(4H) + Fib50 — entry = the zone anchor on trend side
        const zoneA = bull ? Math.min(L4.ema20, fib(0.382)) : Math.max(L4.ema20, fib(0.382));
        const entryLimit = this.avoidRound(ctx, (zoneA + fib(0.5)) / 2, -dir); // between shallow anchor and fib50

        const distToZone = dir * (price - entryLimit);
        const confirm = this.reversalConfirmation(h1, bull) || this.reversalConfirmation(h4, bull);

        let orderType: GoldOrderType;
        let entry: number;
        let playbook = 'swing #1';
        let sizeBase: GoldSize = 'full';

        if (distToZone > 0.15 * atrD) {
            // price above (bull) / below (bear) the zone — wait for the pullback
            orderType = bull ? 'BUY_LIMIT' : 'SELL_LIMIT';
            entry = entryLimit;
            if (!confirm) {
                sizeBase = 'half';
                playbook = 'swing #2';
                ctx.notes.push('No confirmation bar yet → place a half-size LIMIT at the zone (playbook swing #2)');
            }
        } else if (distToZone > -0.6 * atrD) {
            // already inside the zone — need confirmation, enter on break of confirm bar
            if (!confirm && T.swingZoneNeedsConfirm)
                return this.noTrade(
                    'Price is in the pullback zone but no reversal bar has confirmed yet (swing #2) — wait',
                );
            const c = h1[h1.length - 1];
            orderType = bull ? 'BUY_STOP' : 'SELL_STOP';
            entry = this.avoidRound(ctx, bull ? c.high + 0.1 * c.atr14 : c.low - 0.1 * c.atr14, dir);
            playbook = 'swing #2';
            ctx.notes.push(
                confirm
                    ? `Confirmation bar (${confirm}) in the zone → ${orderType} above/below the confirmation bar`
                    : `Price is in the pullback zone → ${orderType} above/below the last 1h bar`,
            );
        } else {
            return this.noTrade(
                `Price already past the pullback zone by ${this.f(ctx, Math.abs(distToZone))} (${(Math.abs(distToZone) / atrD).toFixed(1)}×ATR) — structure broken, wait for a new leg`,
            );
        }

        // SL: beyond pullback structure, sanity 0.6–1.8 × ATR(1d)
        const structSl = bull
            ? Math.min(fib(0.786), this.recentExtreme(h1, 24, 'low')) - 0.25 * atrD
            : Math.max(fib(0.786), this.recentExtreme(h1, 24, 'high')) + 0.25 * atrD;
        let sl = this.avoidRound(ctx, structSl, -dir);
        let risk = dir * (entry - sl);
        if (risk < 0.6 * atrD) {
            sl = this.avoidRound(ctx, entry - dir * atrD, -dir);
            risk = dir * (entry - sl);
            ctx.notes.push('Structural SL too tight → widened to 1.0×ATR(1d)');
        }
        if (risk > T.swingMaxSlAtr * atrD)
            return this.noTrade(
                `Structural SL too wide ${(risk / atrD).toFixed(1)}×ATR(1d), above the ${T.swingMaxSlAtr} limit — risk not worth it on this trade`,
            );

        return this.buildLevels(ctx, {
            orderType,
            entry,
            sl,
            dir,
            playbook,
            sizeBase,
            magnets: T.swingCapAtLeg ? [legHi, legLo] : [],
            validHours: 24,
            confBase:
                5 +
                (this.emaTrendAligned(d1, bull) ? 1 : 0) +
                (confirm ? 1 : 0) +
                (this.rsiInPullbackZone(h1, bull) ? 1 : 0),
        });
    }

    // ================= mode: POSITION =================

    private analyzePosition(ctx: Ctx): GoldDecision {
        const w1 = this.closed(ctx, seriesKey(ctx.p, '1w'));
        const d1 = this.closed(ctx, seriesKey(ctx.p, '1d'));
        if (w1.length < 30 || d1.length < 30) return this.noTrade('Not enough 1w/1d data');

        const LW = w1[w1.length - 1];
        const price = this.livePrice(ctx, [seriesKey(ctx.p, '1d'), seriesKey(ctx.p, '1w')]);
        const bull = LW.close > LW.ema20;
        const dir = bull ? 1 : -1;
        const atrW = LW.atr14;
        ctx.notes.push(
            `1W close ${this.f(ctx, LW.close)} ${bull ? '>' : '<'} EMA20W ${this.f(ctx, LW.ema20)} → ${bull ? 'bullish' : 'bearish'} regime (playbook position #1)`,
        );

        const leg = this.lastLeg(w1, bull, 2);
        if (!leg) return this.noTrade('No clear weekly leg — wait for structure');
        const fib = (r: number) =>
            bull ? leg.hi.price - (leg.hi.price - leg.lo.price) * r : leg.lo.price + (leg.hi.price - leg.lo.price) * r;

        // first tranche at Fib50 of the weekly leg (position #2)
        const entry = this.avoidRound(ctx, fib(0.5), -dir);
        if (dir * (price - entry) <= 0.2 * atrW) {
            // already deep in / beyond the zone: need daily reversal confirmation
            const confirm = this.reversalConfirmation(d1, bull);
            if (!confirm)
                return this.noTrade(
                    'Price is in/beyond the weekly Fib50 zone but no daily reversal bar yet (position #2) — wait',
                );
            const c = d1[d1.length - 1];
            const e2 = this.avoidRound(ctx, bull ? c.high + 0.1 * c.atr14 : c.low - 0.1 * c.atr14, dir);
            const sl = this.avoidRound(ctx, bull ? leg.lo.price - 0.2 * atrW : leg.hi.price + 0.2 * atrW, -dir);
            return this.buildLevels(ctx, {
                orderType: bull ? 'BUY_STOP' : 'SELL_STOP',
                entry: e2,
                sl,
                dir,
                playbook: 'position #2',
                sizeBase: 'half',
                magnets: T.positionCapAtLeg ? [leg.hi.price, leg.lo.price] : [],
                validHours: 120,
                confBase: 5 + 1 + (this.emaTrendAligned(d1, bull) ? 1 : 0),
            });
        }

        let sl = this.avoidRound(
            ctx,
            bull
                ? Math.min(leg.lo.price, entry - atrW) - 0.2 * atrW
                : Math.max(leg.hi.price, entry + atrW) + 0.2 * atrW,
            -dir,
        );
        const risk = dir * (entry - sl);
        if (risk > 1.6 * atrW) sl = entry - dir * 1.3 * atrW;

        return this.buildLevels(ctx, {
            orderType: bull ? 'BUY_LIMIT' : 'SELL_LIMIT',
            entry,
            sl,
            dir,
            playbook: 'position #2',
            sizeBase: 'half', // ทยอยไม้ตาม playbook #2 — ไม้แรกครึ่งเดียว
            magnets: T.positionCapAtLeg ? [leg.hi.price, leg.lo.price] : [],
            validHours: 120,
            confBase: 5 + (this.emaTrendAligned(d1, bull) ? 1 : 0) + (this.leadConfirms(ctx, bull) ? 1 : 0),
        });
    }

    // ================= mode: INTRADAY =================

    private analyzeIntraday(ctx: Ctx): GoldDecision {
        const m15 = this.closed(ctx, seriesKey(ctx.p, '15m'));
        const h1 = this.closed(ctx, seriesKey(ctx.p, '1h'));
        if (m15.length < 60 || h1.length < 60) return this.noTrade('Not enough 15m/1h data');

        const now = Date.now();
        const range = this.asianRange(m15, now, ctx.range);
        const named = ctx.rangeName;
        const classic = named === 'Asian range';
        if (!range)
            return this.noTrade(
                classic
                    ? 'Asian range for today is not complete yet (before 14:00 BKK) — wait for London (intraday #1)'
                    : `The ${named} is not complete yet — no break to trade`,
            );
        const { hi: rH, lo: rL } = range;
        const width = rH - rL;
        const L1 = h1[h1.length - 1];
        const atrH = L1.atr14;
        const price = this.livePrice(ctx, [seriesKey(ctx.p, '15m'), seriesKey(ctx.p, '1h')]);
        ctx.notes.push(
            `${classic ? named : `The ${named}`} ${this.f(ctx, rL)}–${this.f(ctx, rH)} (width ${this.f(ctx, width)}) · 1H EMA20 ${this.f(ctx, L1.ema20)} vs EMA50 ${this.f(ctx, L1.ema50)}`,
        );

        if (width < T.intradayMinRangeAtr * atrH)
            return this.noTrade(
                `${classic ? named : `The ${named}`} abnormally narrow (${this.f(ctx, width)} < ${T.intradayMinRangeAtr}×ATR1h) — breakout unreliable`,
            );
        if (width > T.intradayMaxRangeAtr * atrH)
            return this.noTrade(
                `${classic ? named : `The ${named}`} already wide (${this.f(ctx, width)} > ${T.intradayMaxRangeAtr}×ATR1h) — little room left for a break to run`,
            );
        const bull = L1.ema20 > L1.ema50;

        // SL: post-mortem 2026-08-04 โดนกวาดที่ 1.2×ATR — งานอ้างอิงส่วนใหญ่ให้วาง
        // ฝั่งตรงข้ามกรอบ/1.0-1.5×ATR แล้วคุมเงินด้วย position size แทนการบีบ SL
        const slDist = Math.min(Math.max(width, T.intradaySlMinAtr * atrH), T.intradaySlMaxAtr * atrH);

        // no blind STOP ahead of the break: a 15m bar must CLOSE outside the range first.
        // RVOL on that bar is not a veto any more: the ORB evidence (Zarattini/Barbon/Aziz, US
        // stocks) did not carry over to CFD tick volume — on 60 days of 5m gold futures the
        // RVOL ≥ 1.2 breaks did worse than the rest (40% vs 62% won) and the veto had thrown
        // away 182 of ~400 intraday rounds. It now adds one point of confidence, nothing more.
        const recent = m15.slice(-6);
        const confirmBarUp = recent.find((b) => b.close > rH + 0.05 * atrH);
        const confirmBarDn = recent.find((b) => b.close < rL - 0.05 * atrH);
        const brokeUpBar = !!confirmBarUp;
        const brokeDnBar = !!confirmBarDn;

        if (!brokeUpBar && !brokeDnBar) {
            return this.noTrade(
                `No 15m bar has closed outside the ${named} yet — wait for a break confirmed by a closed bar first (avoid false breakout)`,
            );
        }
        const brokeUp = brokeUpBar && !brokeDnBar ? true : brokeDnBar && !brokeUpBar ? false : price > (rH + rL) / 2;
        const bDir = brokeUp ? 1 : -1;
        const rvolOk = (brokeUp ? confirmBarUp : confirmBarDn)!.rvol20 >= 1.2;

        const againstH1 = brokeUp !== bull;
        if (T.intradayTrendFilter && againstH1) {
            return this.noTrade(
                `A bar closed through the ${brokeUp ? 'upper' : 'lower'} side but the 1H direction conflicts (EMA20 ${bull ? '>' : '<'} EMA50) — not chasing (intraday #5)`,
            );
        }
        // EMA200(1h) macro filter — research: ช่วยตัด false breakout ได้มาก
        if (T.intradayEma200Filter && !this.ema200Ready(h1)) {
            return this.noTrade(
                `1h data has only ${h1.length} bars, not enough to warm up EMA200 (need >= 250) — cannot check the macro filter, no trade this round`,
            );
        }
        if (T.intradayEma200Filter && ((brokeUp && L1.close < L1.ema200) || (!brokeUp && L1.close > L1.ema200))) {
            return this.noTrade(
                `break on the ${brokeUp ? 'upper' : 'lower'} side but price is ${brokeUp ? 'below' : 'above'} EMA200(1h) ${this.f(ctx, L1.ema200)} — against the macro filter`,
            );
        }
        const edge = brokeUp ? rH : rL;
        if (bDir * (price - edge) > T.intradayMaxRunAtr * atrH)
            return this.noTrade(
                'Price has already run far from the range edge — the 1.5×range target is nearly used up, not chasing',
            );
        if (bDir * (price - edge) < -0.3 * atrH) {
            return this.noTrade(
                'Price fell back deep into the range after breaking out (fake breakout) — setup cancelled per discipline',
            );
        }
        // enter WITH the break: a STOP just past the last closed 15m bar (placeOrder sends a market
        // order when price is already through it). Never a resting LIMIT at the edge: that order
        // fills on the breakouts that fail and misses the ones that run (see scalp #2).
        const lastClose = m15[m15.length - 1].close;
        const entry = this.avoidRound(ctx, lastClose + bDir * 0.05 * atrH, bDir);
        const sl = this.avoidRound(ctx, edge - bDir * slDist, -bDir); // beyond the broken edge, 1.0–1.5×ATR(1h)
        const risk = bDir * (entry - sl);
        ctx.notes.push(
            `15m bar closed through the range at ${this.f(ctx, lastClose)} + ${againstH1 ? 'EMA200(1h) side supports, 1H EMA20/50 points the other way (half size)' : '1H/EMA200 direction supports'} → ${brokeUp ? 'BUY STOP' : 'SELL STOP'} with the break (intraday #2)${rvolOk ? ' · RVOL ≥ 1.2 confirms' : ''}`,
        );
        return this.buildLevels(ctx, {
            orderType: brokeUp ? 'BUY_STOP' : 'SELL_STOP',
            entry,
            sl,
            dir: bDir,
            playbook: 'intraday #2',
            sizeBase: againstH1 ? 'half' : 'full',
            magnets: [],
            validHours: 2, // re-issued by the next rounds while the setup holds; a stale STOP must not linger
            confBase: 6 + (this.emaTrendAligned(h1, brokeUp) ? 1 : 0) + (rvolOk ? 1 : 0),
            tpOverride: this.avoidRound(
                ctx,
                entry + bDir * Math.max(T.intradayTpRange * width, ctx.rrMin * risk),
                bDir,
            ),
        });
    }

    // ================= mode: SCALP =================

    private analyzeScalp(ctx: Ctx): GoldDecision {
        const m5 = this.closed(ctx, seriesKey(ctx.p, '5m'));
        const m15 = this.closed(ctx, seriesKey(ctx.p, '15m'));
        if (m5.length < 120 || m15.length < 40) return this.noTrade('Not enough 5m/15m data');

        const atr5 = m5[m5.length - 1].atr14;
        const bull15 = m15[m15.length - 1].ema20 > m15[m15.length - 1].ema50;

        // Setup A — liquidity sweep within the last 6 closed 5m bars (scalp #1)
        const look = 60;
        for (let j = m5.length - 1; T.scalpSweep && j >= m5.length - 6 && j > look; j--) {
            const bar = m5[j];
            const priorHi = Math.max(...m5.slice(j - look, j).map((b) => b.high));
            const priorLo = Math.min(...m5.slice(j - look, j).map((b) => b.low));

            const sweptLow = bar.low < priorLo && bar.close > priorLo; // sweep lows, reclaim
            const sweptHigh = bar.high > priorHi && bar.close < priorHi; // sweep highs, reject
            if (!sweptLow && !sweptHigh) continue;

            const dir = sweptLow ? 1 : -1;
            if (dir > 0 !== bull15) {
                ctx.notes.push(
                    `Found a sweep of the ${sweptLow ? 'low' : 'high'} but the 15m direction disagrees — skip`,
                );
                continue;
            }

            // research: คำวิจารณ์หลักของ sweep-trading คือ "เห็น sweep = เข้าเลย"
            // ทั้งที่ sweep จำนวนมากคือเทรนด์จริงวิ่งต่อ — เอาเฉพาะ sweep คุณภาพสูง:
            // แท่ง rejection ต้องมี displacement (range กว้าง + ปิดสวนกลับแรง + volume)
            const barRange = bar.high - bar.low;
            const closePos = barRange > 0 ? (bar.close - bar.low) / barRange : 0.5; // 0=ปิดก้น 1=ปิดยอด
            const strongClose = dir > 0 ? closePos >= 0.6 : closePos <= 0.4;
            if (barRange < 1.1 * atr5 || !strongClose || bar.rvol20 < 1.3) {
                ctx.notes.push(
                    `sweep at ${this.f(ctx, sweptLow ? bar.low : bar.high)} failed the quality criteria (range ${this.f(ctx, barRange)}/${this.f(ctx, 1.1 * atr5)} · close ${(closePos * 100).toFixed(0)}% · RVOL ${bar.rvol20.toFixed(2)}) — skip`,
                );
                continue;
            }

            const level = sweptLow ? priorLo : priorHi; // the swept pool
            const extreme = sweptLow ? bar.low : bar.high; // sweep tip
            const entry = this.avoidRound(ctx, level + dir * 0.15 * atr5, -dir); // retest of the reclaimed level
            const sl = this.avoidRound(ctx, extreme - dir * 0.6 * atr5, -dir); // playbook: 0.5–0.8×ATR beyond sweep
            const risk = dir * (entry - sl);
            if (risk <= 0) continue;
            // เป้าสมจริง (ทอง $2–4.5 · คู่เงินตาม profile.scalp) (scalp #5), เคารพ rr ขั้นต่ำ
            const tp1 = this.capBeforeRound(
                ctx,
                entry + dir * Math.min(Math.max(ctx.rrMin * risk, ctx.p.scalp.min), ctx.p.scalp.max),
                dir,
            );
            if ((dir * (tp1 - entry)) / risk < ctx.rrMin) {
                ctx.notes.push('Sweep found but R:R after avoiding round numbers is below threshold — skip');
                continue;
            }

            ctx.notes.push(
                `Liquidity sweep ${sweptLow ? 'swept the low' : 'swept the high'} at ${this.f(ctx, extreme)} then reclaimed ${this.f(ctx, level)} (scalp #1) · 15m direction supports`,
            );
            return this.finishDecision(ctx, {
                order_type: dir > 0 ? 'BUY_LIMIT' : 'SELL_LIMIT',
                entry,
                sl,
                tp1,
                tp2: this.capBeforeRound(ctx, entry + dir * (dir * (tp1 - entry)) * 1.8, dir),
                playbook: 'scalp #1',
                size: 'half',
                validHours: 0.75,
                conf: 5 + 1 + (m5[m5.length - 1].rvol20 > 1.2 ? 1 : 0),
                dir,
            });
        }

        // Setup B — Asian-range break on 5m (scalp #2): go WITH the first close beyond the edge.
        // A resting LIMIT at the edge reached its target 0–9% of the time (60-day replay, Nov 2026):
        // breakouts that run never come back and the ones that come back are failing. Entry is a
        // STOP just past the confirming close; only the first close just past the edge counts
        // (< scalpBreakMaxBeyondAtr × ATR beyond it), anything further is chasing. The stop sits
        // scalpBreakSlAtr × ATR14(5m) beyond the broken edge — see TA_TUNING for why it is wide.
        const range = this.asianRange(m5, Date.now());
        if (range) {
            const { hi: rH, lo: rL } = range;
            const last = m5[m5.length - 1]; // the last CLOSED 5m bar — a forming bar is not a close
            const price = last.close;
            const brokeUp = price > rH + 0.1 * atr5;
            const brokeDn = price < rL - 0.1 * atr5;
            if (T.scalpBreakTrendFilter ? (brokeUp && bull15) || (brokeDn && !bull15) : brokeUp || brokeDn) {
                const dir = brokeUp ? 1 : -1;
                const edge = brokeUp ? rH : rL;
                const beyond = dir * (price - edge);
                if (beyond < T.scalpBreakMaxBeyondAtr * atr5) {
                    const entry = this.avoidRound(ctx, price + dir * 0.1 * atr5, dir); // STOP just past the close
                    const sl = this.avoidRound(ctx, edge - dir * T.scalpBreakSlAtr * atr5, -dir); // beyond the broken edge
                    const risk = dir * (entry - sl);
                    const tp1 = this.capBeforeRound(
                        ctx,
                        entry + dir * Math.max(ctx.rrMin * risk, Math.min(1.5 * (rH - rL), ctx.p.scalp.breakCap)),
                        dir,
                    );
                    if ((dir * (tp1 - entry)) / risk >= ctx.rrMin - 1e-9) {
                        ctx.notes.push(
                            `5m close ${this.f(ctx, price)} beyond the Asian range ${this.f(ctx, rL)}–${this.f(ctx, rH)} on the ${brokeUp ? 'upper' : 'lower'} side, 15m trend agrees → ${dir > 0 ? 'BUY STOP' : 'SELL STOP'} with the break (scalp #2)`,
                        );
                        return this.finishDecision(ctx, {
                            order_type: dir > 0 ? 'BUY_STOP' : 'SELL_STOP',
                            entry,
                            sl,
                            tp1,
                            tp2: this.capBeforeRound(ctx, entry + dir * (dir * (tp1 - entry)) * 1.7, dir),
                            playbook: 'scalp #2',
                            size: 'half',
                            validHours: 2, // re-issued by the next rounds while the setup holds
                            conf: 5 + 1,
                            dir,
                        });
                    }
                    ctx.notes.push(
                        'Range break found but R:R after avoiding round numbers is below threshold — skip (scalp #2)',
                    );
                } else {
                    ctx.notes.push(
                        `Price already ${this.f(ctx, beyond)} (${(beyond / atr5).toFixed(1)}×ATR) past the range edge — not chasing (scalp #2)`,
                    );
                }
            }
        }

        return this.noTrade(
            T.scalpSweep
                ? 'No qualifying sweep/break-retest setup this round — NO-TRADE per scalp discipline'
                : 'No range-break setup this round — NO-TRADE per scalp discipline',
        );
    }

    // ================= shared level building =================

    private buildLevels(
        ctx: Ctx,
        p: {
            orderType: GoldOrderType;
            entry: number;
            sl: number;
            dir: number;
            playbook: string;
            sizeBase: GoldSize;
            magnets: number[];
            validHours: number;
            confBase: number;
            tpOverride?: number;
        },
    ): GoldDecision {
        const { dir } = p;
        const risk = dir * (p.entry - p.sl);
        if (risk <= 0) return this.noTrade('SL/Entry levels are not sensible');

        let tp1 = p.tpOverride ?? p.entry + dir * ctx.rrMin * risk * 1.1;
        tp1 = this.capBeforeRound(ctx, tp1, dir);
        // magnets (leg high/low) as caps: don't target through the leg extreme
        for (const m of p.magnets) {
            if (dir > 0 && m > p.entry && tp1 > m - 0.1 * risk) tp1 = Math.min(tp1, m - 0.1 * risk);
            if (dir < 0 && m < p.entry && tp1 < m + 0.1 * risk) tp1 = Math.max(tp1, m + 0.1 * risk);
        }
        const rr1 = (dir * (tp1 - p.entry)) / risk;
        if (rr1 < ctx.rrMin - 1e-9) {
            return this.noTrade(
                `Realistic target (avoiding round numbers/magnets) gives R:R ${rr1.toFixed(2)} < threshold ${ctx.rrMin} — not worth it (playbook ${p.playbook})`,
            );
        }
        const tp2 = this.capBeforeRound(ctx, p.entry + dir * Math.max(rr1 * 1.7, ctx.rrMin * 1.6) * risk, dir);

        return this.finishDecision(ctx, {
            order_type: p.orderType,
            entry: p.entry,
            sl: p.sl,
            tp1,
            tp2,
            playbook: p.playbook,
            size: p.sizeBase,
            validHours: p.validHours,
            conf: p.confBase,
            dir,
        });
    }

    private finishDecision(
        ctx: Ctx,
        p: {
            order_type: GoldOrderType;
            entry: number;
            sl: number;
            tp1: number;
            tp2: number;
            playbook: string;
            size: GoldSize;
            validHours: number;
            conf: number;
            dir: number;
        },
    ): GoldDecision {
        const r2 = (v: number) => roundPrice(ctx.p, v); // ทศนิยมตามตราสาร (ทอง 2 = เดิม)
        const risk = p.dir * (p.entry - p.sl);
        const d: GoldDecision = {
            order_type: p.order_type,
            entry: r2(p.entry),
            sl: r2(p.sl),
            tp1: r2(p.tp1),
            tp2: r2(p.tp2),
            rr_tp1: Math.round(((p.dir * (p.tp1 - p.entry)) / risk) * 100) / 100,
            confidence: Math.max(0, Math.min(10, Math.round(p.conf))),
            size: p.size,
            valid_until_utc: new Date(Date.now() + p.validHours * 3_600_000).toISOString(),
            invalidation:
                p.dir > 0
                    ? `Execution-TF bar closes below ${r2(p.sl)} or structure flips direction`
                    : `Execution-TF bar closes above ${r2(p.sl)} or structure flips direction`,
            playbook_ref: p.playbook,
            reason: ctx.notes[ctx.notes.length - 1] ?? p.playbook,
            analysis_summary: '',
        };
        d.analysis_summary = this.summary(ctx, d);
        this.logger.log(
            `[${ctx.p.key} ${ctx.mode}] TA: ${d.order_type} @ ${d.entry} SL ${d.sl} TP1 ${d.tp1} RR ${d.rr_tp1} conf ${d.confidence} (${d.playbook_ref})`,
        );
        return d;
    }

    // ================= companions =================

    private scoreCompanions(ctx: Ctx) {
        // weight: +ve value = companion up supports the instrument up
        // ตารางน้ำหนัก/ป้ายมาจาก profile.companions — โหมดช้า (swing/position) ใช้ wSlow
        // + ป้าย slow, โหมดเร็วใช้ wFast + ป้าย fast (ป้ายเป็น string เดียว = ใช้ทั้งสองโหมด)
        // NOTE ทอง (research 2023-25, multi-source: VanEck/RBC/JPM/PIMCO): the classic
        // gold–real-yield inverse correlation BROKE (84% -> ~3-7% since 2022) —
        // central-bank buying is the new marginal driver and the relationship is
        // now asymmetric (yields up hurts gold much less than before). US10Y/DXY
        // therefore carry REDUCED weight on the slow modes (swing/position);
        // intraday correlations are still intact enough to keep fuller weight.
        // (ตัวเลขเหล่านี้อยู่ใน XAUUSD_PROFILE.companions — ลำดับ/ค่าเดิมเป๊ะ)
        const slow = ctx.mode === 'swing' || ctx.mode === 'position';
        const table: Array<[string, number, string]> = ctx.p.companions.map((c) => [
            c.sym,
            slow ? c.wSlow : c.wFast,
            typeof c.label_th === 'string' ? c.label_th : slow ? c.label_th.slow : c.label_th.fast,
        ]);
        let score = 0;
        for (const [sym, w, label] of table) {
            const key = this.companionKey(ctx, sym);
            if (!key) continue;
            const bars = this.closed(ctx, key);
            if (bars.length < 25) continue;
            const b = bars[bars.length - 1];
            const trend = (b.close > b.ema20 ? 1 : -1) + (b.ema20 > b.ema50 ? 1 : -1); // -2..2
            const dirTxt = trend > 0 ? 'up' : trend < 0 ? 'down' : 'sideways';
            const contrib = w * Math.sign(trend);
            score += contrib;
            ctx.compNotes.push(
                `${sym.toUpperCase()} ${dirTxt} (${contrib > 0 ? '+' : ''}${contrib.toFixed(2)}) ${label}`,
            );
        }
        ctx.compScore = roundCompanionScore(score);
    }

    /**
     * EMA200 เชื่อได้หรือยัง — ต้องมีแท่งพอให้ค่า seed จางไปแล้ว
     *
     * EMA ในระบบนี้ seed ด้วย values[0] (เท่ากับ pandas ewm(adjust=False))
     * น้ำหนักที่ seed ยังเหลืออยู่ = (1 - 2/201)^n
     *   60 แท่ง = 54.9%  ·  120 = 30.1%  ·  200 = 13.5%  ·  250 = 8.2%  ·  400 = 1.8%
     * ที่ 60 แท่ง (พื้นขั้นต่ำของ checkDataIntegrity) EMA200 คือ "ราคาเก่าหนึ่งแท่ง" เกินครึ่ง
     * มันจะวิ่งตามราคาไปเรื่อย ๆ = ด่าน macro/regime แทบไม่ปฏิเสธอะไรเลย และฝั่งเทรดของ
     * swing (EMA50 vs EMA200) ก็เพี้ยนตาม · รอบปกติส่งมา 300-400 แท่งอยู่แล้ว
     * เกณฑ์นี้จึงกระทบเฉพาะรอบที่ข้อมูลมาไม่ครบ
     */
    private ema200Ready(bars: EnrichedBar[]): boolean {
        return bars.length >= 250;
    }

    /**
     * เลือก series ของตัวประกอบแบบ "ช้าที่สุดที่มี" — ห้ามใช้ find() เอาตัวแรกที่เจอ
     *
     * บางโหมดส่งตัวประกอบตัวเดียวกันมา 2 TF (XAUUSD swing: DXY 4h+1d ·
     * XAUUSD position: GDX 1d+1w · USDJPY swing: US10Y 4h+1d) และ key ถูกใส่เข้า
     * series ตามลำดับที่ network ตอบกลับ -> find() = หยิบตาม "ใครตอบก่อน"
     * สอง TF เห็นเทรนด์คนละทางเมื่อไหร่ คะแนนแกว่งพอข้ามด่าน veto ได้
     * = ข้อมูลชุดเดิมให้คำตอบคนละอย่างข้ามรอบ cache และไล่จาก log ไม่เจอ
     *
     * ทุกเคสที่ซ้ำ TF ที่ "เกินมา" คือตัวเร็ว ส่วนตัวช้าคือตัวที่ตรงกับตัวประกอบอื่น
     * ทั้งหมดในโหมดนั้น (swing=1d · position=1w) และตรงกับน้ำหนัก wSlow ที่ใช้อยู่
     */
    private companionKey(ctx: Ctx, sym: string): string | null {
        const pre = `${sym}_`;
        let best: string | null = null,
            bestMs = -1;
        for (const k of Object.keys(ctx.series)) {
            if (!k.startsWith(pre)) continue;
            const ms = INTERVAL_MS[k.slice(pre.length)] ?? 0;
            if (ms > bestMs) {
                bestMs = ms;
                best = k;
            }
        }
        return best;
    }

    /** lead indicator ของโปรไฟล์ (ทอง = GDX) คอนเฟิร์มทิศไหม — ไม่มี lead = false */
    private leadConfirms(ctx: Ctx, bull: boolean): boolean {
        const lead = ctx.p.leadIndicator;
        if (!lead) return false;
        const key = this.companionKey(ctx, lead);
        if (!key) return false;
        const bars = this.closed(ctx, key);
        if (bars.length < 25) return false;
        const b = bars[bars.length - 1];
        return bull ? b.close > b.ema20 : b.close < b.ema20;
    }

    // ================= primitives =================

    private closed(ctx: Ctx, key: string): EnrichedBar[] {
        const bars = ctx.series[key] ?? [];
        if (!bars.length) return bars;
        const tf = key.split('_').pop()!;
        const dur = INTERVAL_MS[tf] ?? 0;
        return Date.now() - bars[bars.length - 1].ts < dur ? bars.slice(0, -1) : bars;
    }

    /** newest price available: last (possibly live) bar close of the first series that exists */
    private livePrice(ctx: Ctx, keys: string[]): number {
        for (const k of keys) {
            const bars = ctx.series[k];
            if (bars?.length) return bars[bars.length - 1].close;
        }
        throw new Error('no price series');
    }

    private pivots(bars: EnrichedBar[], k: number): { highs: Pivot[]; lows: Pivot[] } {
        const highs: Pivot[] = [],
            lows: Pivot[] = [];
        for (let i = k; i < bars.length - k; i++) {
            let isH = true,
                isL = true;
            for (let j = i - k; j <= i + k; j++) {
                if (bars[j].high > bars[i].high) isH = false;
                if (bars[j].low < bars[i].low) isL = false;
                if (!isH && !isL) break;
            }
            if (isH) highs.push({ i, price: bars[i].high, ts: bars[i].ts });
            if (isL) lows.push({ i, price: bars[i].low, ts: bars[i].ts });
        }
        return { highs, lows };
    }

    /** most recent impulse leg in the trend direction (bull: pivot low -> later pivot high) */
    private lastLeg(bars: EnrichedBar[], bull: boolean, k: number): Leg | null {
        const { highs, lows } = this.pivots(bars.slice(-140), k);
        if (!highs.length || !lows.length) return null;
        if (bull) {
            const hi = highs[highs.length - 1];
            const priorLows = lows.filter((l) => l.i < hi.i);
            if (!priorLows.length) return null;
            let lo = priorLows[priorLows.length - 1];
            for (let x = priorLows.length - 1; x >= 0; x--) {
                if (priorLows[x].price < lo.price) lo = priorLows[x];
                if (hi.i - priorLows[x].i > 60) break;
            }
            if (hi.price - lo.price <= 0) return null;
            return { lo, hi, up: true };
        }
        const lo = lows[lows.length - 1];
        const priorHighs = highs.filter((h) => h.i < lo.i);
        if (!priorHighs.length) return null;
        let hi = priorHighs[priorHighs.length - 1];
        for (let x = priorHighs.length - 1; x >= 0; x--) {
            if (priorHighs[x].price > hi.price) hi = priorHighs[x];
            if (lo.i - priorHighs[x].i > 60) break;
        }
        if (hi.price - lo.price <= 0) return null;
        return { lo, hi, up: false };
    }

    private recentExtreme(bars: EnrichedBar[], n: number, side: 'low' | 'high'): number {
        const tail = bars.slice(-n);
        return side === 'low' ? Math.min(...tail.map((b) => b.low)) : Math.max(...tail.map((b) => b.high));
    }

    /** hammer / engulfing on the last closed bar, in the trade direction */
    private reversalConfirmation(bars: EnrichedBar[], bull: boolean): string | null {
        if (bars.length < 3) return null;
        const c = bars[bars.length - 1],
            p = bars[bars.length - 2];
        const body = Math.abs(c.close - c.open);
        const range = c.high - c.low;
        if (range <= 0) return null;
        if (bull) {
            const lowerWick = Math.min(c.open, c.close) - c.low;
            if (c.close > c.open && lowerWick > body * 1.8 && lowerWick > range * 0.5) return 'hammer';
            if (c.close > c.open && p.close < p.open && c.close > p.open && c.open < p.close)
                return 'bullish engulfing';
        } else {
            const upperWick = c.high - Math.max(c.open, c.close);
            if (c.close < c.open && upperWick > body * 1.8 && upperWick > range * 0.5) return 'shooting star';
            if (c.close < c.open && p.close > p.open && c.close < p.open && c.open > p.close)
                return 'bearish engulfing';
        }
        return null;
    }

    private emaTrendAligned(bars: EnrichedBar[], bull: boolean): boolean {
        const b = bars[bars.length - 1];
        return bull ? b.ema20 > b.ema50 : b.ema20 < b.ema50;
    }

    private rsiInPullbackZone(bars: EnrichedBar[], bull: boolean): boolean {
        const rsi = bars[bars.length - 1].rsi;
        return bull ? rsi >= 32 && rsi <= 55 : rsi >= 45 && rsi <= 68;
    }

    /** Asian session today: 23:00 UTC (prev day) – 07:00 UTC; needs the full window closed */
    private asianRange(
        bars: EnrichedBar[],
        now: number,
        spec: RangeSpec = ASIAN_RANGE,
    ): { hi: number; lo: number } | null {
        const span = rangeWindow(now, spec);
        if (!span) return null; // range not complete yet (the Asian range: before 14:10 ไทย)
        const { start, end } = span;
        const win = bars.filter((b) => b.ts >= start && b.ts < end);
        if (win.length < 10) return null;
        return { hi: Math.max(...win.map((b) => b.high)), lo: Math.min(...win.map((b) => b.low)) };
    }

    /**
     * keep a level off exact round numbers (they get swept). dirAway = shift direction
     * ระยะเลขกลม/บัฟเฟอร์มาจากโปรไฟล์ (ทอง step $50 · buffer $1.6 — เลขเดิมเป๊ะ)
     */
    private avoidRound(ctx: Ctx, level: number, dirAway: number): number {
        const step = ctx.p.round.step,
            buf = ctx.p.round.buffer;
        const nearest = Math.round(level / step) * step;
        if (Math.abs(level - nearest) < buf) return nearest + dirAway * buf;
        return level;
    }

    /**
     * don't target through the next round number — cap TP just in front of it
     * (ทอง step $50 · tpBuffer $2.0 — เลขเดิมเป๊ะ)
     */
    private capBeforeRound(ctx: Ctx, tp: number, dir: number): number {
        const step = ctx.p.round.step,
            buf = ctx.p.round.tpBuffer;
        const next = dir > 0 ? Math.ceil(tp / step) * step : Math.floor(tp / step) * step;
        const prev = dir > 0 ? next - step : next + step;
        // if tp sits within buffer beyond a round it just crossed, pull it back in front
        if (dir > 0 && tp > prev && tp - prev < buf && prev > 0) return prev - buf;
        if (dir < 0 && tp < prev && prev - tp < buf) return prev + buf;
        // if tp is within buffer in front of the next round, leave it; if beyond, cap at round - buffer
        if (dir > 0 && tp > next - buf) return next - buf;
        if (dir < 0 && tp < next + buf) return next + buf;
        return tp;
    }

    /** format ราคาตามทศนิยมของตราสาร (ทอง 2 ตำแหน่ง = เดิม) */
    private f(ctx: Ctx, v: number): string {
        return fmtPrice(ctx.p, v);
    }

    private summary(ctx: Ctx, d: GoldDecision): string {
        const lines = [
            `Mode ${ctx.mode} · ${ctx.p.key} (TA engine — analysis from real indicators, no AI)`,
            ...ctx.notes.map((n) => `• ${n}`),
            `• Net companions: ${ctx.compScore > 0 ? 'supports upside' : ctx.compScore < 0 ? 'pressures downside' : 'neutral'} (score ${ctx.compScore})`,
            ...ctx.compNotes.slice(0, 5).map((n) => `   - ${n}`),
        ];
        if (d.order_type !== 'NO_TRADE') {
            lines.push(
                `• Plan A: ${d.order_type} @ ${d.entry} | SL ${d.sl} | TP1 ${d.tp1} | TP2 ${d.tp2} (R:R ${d.rr_tp1})`,
            );
            lines.push(`• Plan B: if ${d.invalidation} → cancel the order, wait for a new setup`);
        }
        return lines.join('\n');
    }

    /**
     * จุดเดียวที่สร้าง NO_TRADE ทั้งหมด (25 ที่เรียก) — ติดธง near_miss ที่นี่ครั้งเดียว
     * จึงไม่ต้องไล่แก้ทุกจุดเวลาปรับนโยบาย แค่แก้ NEAR_MISS_RULES ด้านบน
     * @param kind บังคับประเภทได้เมื่อรู้แน่ (ข้ามการจับจากข้อความ)
     */
    private noTrade(reason: string, kind?: 'near_miss' | 'no_setup'): GoldDecision {
        const c = kind
            ? { near_miss: kind === 'near_miss', near_miss_rule: kind === 'near_miss' ? 'explicit' : null }
            : classifyNoTrade(reason);
        this.logger.log(`TA NO_TRADE${c.near_miss ? ` [near miss: ${c.near_miss_rule}]` : ''}: ${reason}`);
        return {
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
            near_miss: c.near_miss,
            near_miss_rule: c.near_miss_rule ?? undefined,
        };
    }
}
