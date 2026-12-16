/**
 * Why a trade was opened, read back from the order record the bot wrote when it sent the order:
 * which rule fired and with what confidence, what the rule proposed before the AI looked, what the
 * AI answered, how the lot was worked out, what each guard saw, and the settings of that moment.
 *
 * Nothing is computed here: every field is what was stored at the time (Order.context is the
 * RoundTrace of src/gold/records/round-context.ts). A field the record does not have is null, so an
 * order from before a field existed still reads.
 *
 * It also hands out what happened after the order went out: every trade review of it (which trigger
 * fired, what the AI answered and why, what was done), as stored by the trade manager.
 */

import { describeSession } from '../gold/domain/intraday-sessions';

type Rec = Record<string, unknown>;

const obj = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** one trade review of the order, as the trade manager stored it (src/gold/domain/trade-review.ts) */
export interface TradeWhyReview {
    at: string | null;
    /** 'position' = the trade was running, 'order' = it was still waiting to fill */
    kind: string | null;
    /** the trigger that fired, e.g. near_stop, gave_back, day_end */
    trigger: string | null;
    /** the trigger in words, with the figures of that moment */
    why: string | null;
    /** the setting the review ran under: 'advise' = nothing was changed */
    mode: string | null;
    price: number | null;
    /** the open result and the best one so far, in R of the first stop */
    open_r: number | null;
    best_r: number | null;
    /** the stop and target the trade had when the AI was asked */
    stop: number | null;
    target: number | null;
    /** the answer after the checks: HOLD / TIGHTEN / CLOSE for a position, KEEP / CANCEL for a waiting order */
    action: string | null;
    new_stop: number | null;
    confidence: number | null;
    /** the AI's reason, in its words; of a review the measured record answered, the measured figures */
    reason: string | null;
    /** 'record' = the measured record answered and the AI was not asked; absent = the AI answered */
    by?: 'record';
    /** true = the broker was told to do it and did */
    applied: boolean;
    /** why an answer was not followed, or what went wrong */
    note: string | null;
}

/** a review in short: the trigger in words, the answer and the AI's reason */
export interface TradeReviewBrief {
    trigger: string | null;
    why: string | null;
    action: string | null;
    confidence: number | null;
    reason: string | null;
}

export interface TradeWhy {
    /** false = no order record of the bot: opened by hand, by another program, or before records were kept */
    recorded: boolean;
    order_uuid: string | null;
    mode: string | null;
    /** 'ta' = the rules proposed the trade; 'ai' = the AI did */
    engine: string | null;
    order_type: string | null;
    sent_at: string | null;
    /** what was sent */
    decided: {
        /** the rule that fired, e.g. "intraday #2" */
        playbook: string | null;
        /** the trade's score, 0-8 */
        confidence: number | null;
        reason: string | null;
        /** the analysis of the round in words */
        summary: string | null;
        /** what would have made the setup void */
        invalidation: string | null;
        entry: number | null;
        sl: number | null;
        tp: number | null;
        rr: number | null;
    };
    /** the rule's own proposal, before any AI layer changed it; null = not stored */
    rule: {
        order_type: string | null;
        entry: number | null;
        sl: number | null;
        tp: number | null;
        size: string | null;
        confidence: number | null;
        playbook: string | null;
        reason: string | null;
    } | null;
    /** the AI's answer about this trade; null = the AI was not asked */
    ai: {
        verdict: string | null;
        veto_reason: string | null;
        confidence: number | null;
        size: string | null;
        reason: string | null;
        risk_note: string | null;
        key_levels: string | null;
        news_risk: string | null;
    } | null;
    /** the intraday session of the round: its name, entry hours and the range it breaks; null = none stored */
    session: { key: string; name: string; range: string; entries: string } | null;
    /** how the lot was worked out */
    sizing: {
        risk_usd: number | null;
        size: string | null;
        effective_size: string | null;
        sl_distance: number | null;
        raw_lots: number | null;
        lots: number | null;
        max_lot: number | null;
    } | null;
    /** what each guard read in that round */
    guards: Rec | null;
    market: { bid: number | null; ask: number | null; spread: number | null } | null;
    /** the settings the order went out under */
    settings: {
        risk_profile: string | null;
        config_hash: string | null;
        app_version: string | null;
        ai_mode: string | null;
        ai_model: string | null;
        ai_strictness: string | null;
        risk: Rec | null;
    };
    /** the archive file of the round: the bars and indicators the decision was made on */
    archive_file: string | null;
    /** every trade review of this order, oldest first; empty = the AI was never asked about it after it was sent */
    reviews: TradeWhyReview[];
}

/** a position without an order record of the bot */
export const NOT_RECORDED: TradeWhy = {
    recorded: false,
    order_uuid: null,
    mode: null,
    engine: null,
    order_type: null,
    sent_at: null,
    decided: {
        playbook: null,
        confidence: null,
        reason: null,
        summary: null,
        invalidation: null,
        entry: null,
        sl: null,
        tp: null,
        rr: null,
    },
    rule: null,
    ai: null,
    session: null,
    sizing: null,
    guards: null,
    market: null,
    settings: {
        risk_profile: null,
        config_hash: null,
        app_version: null,
        ai_mode: null,
        ai_model: null,
        ai_strictness: null,
        risk: null,
    },
    archive_file: null,
    reviews: [],
};

/** the short form shown in the trade list */
export interface TradeWhyBrief {
    playbook: string | null;
    confidence: number | null;
    reason: string | null;
    ai_verdict: string | null;
    /** the intraday session the trade was opened in, by name; null = none stored */
    session: string | null;
    /** the last trade review that changed the trade (closed it, moved its stop, cancelled it); null = none did */
    review: TradeReviewBrief | null;
}

/** the reviews stored on an order record, oldest first; a record from before reviews existed has none */
export function tradeReviews(order: unknown): TradeWhyReview[] {
    const list = obj(order)?.reviews;
    if (!Array.isArray(list)) return [];
    return list
        .map((v) => obj(v))
        .filter((r): r is Rec => !!r)
        .map((r) => ({
            at: r.at instanceof Date ? r.at.toISOString() : str(r.at),
            kind: str(r.kind),
            trigger: str(r.trigger),
            why: str(r.why),
            mode: str(r.mode),
            price: numOrNull(r.price),
            open_r: numOrNull(r.open_r),
            best_r: numOrNull(r.best_r),
            stop: numOrNull(r.stop),
            target: numOrNull(r.target),
            action: str(r.action),
            new_stop: numOrNull(r.new_stop),
            confidence: numOrNull(r.confidence),
            reason: str(r.reason),
            ...(r.by === 'record' ? { by: 'record' as const } : {}),
            applied: r.applied === true,
            note: str(r.note),
        }));
}

const briefOf = (r: TradeWhyReview): TradeReviewBrief => ({
    trigger: r.trigger,
    why: r.why,
    action: r.action,
    confidence: r.confidence,
    reason: r.reason,
});

/** the last review that changed the trade, in short */
export function lastAppliedReview(order: unknown): TradeReviewBrief | null {
    const done = tradeReviews(order).filter((r) => r.applied);
    return done.length ? briefOf(done[done.length - 1]) : null;
}

export function tradeWhyBrief(order: unknown): TradeWhyBrief | null {
    const o = obj(order);
    if (!o) return null;
    const ai = obj(obj(o.context)?.ai_answer);
    return {
        playbook: str(o.playbookRef),
        confidence: numOrNull(o.confidence),
        reason: str(o.reason),
        ai_verdict: str(ai?.verdict),
        session: describeSession(obj(obj(o.context)?.guards)?.intraday_session)?.name ?? null,
        review: lastAppliedReview(o),
    };
}

export function tradeWhy(order: unknown): TradeWhy {
    const o = obj(order);
    if (!o) return NOT_RECORDED;
    const ctx = obj(o.context);
    const base = obj(ctx?.base_decision);
    const ai = obj(ctx?.ai_answer);
    const sizing = obj(ctx?.sizing);
    const market = obj(ctx?.market);
    const config = obj(ctx?.config);
    const aiCfg = obj(config?.ai);
    const created = o.createdAt instanceof Date ? o.createdAt.toISOString() : str(o.createdAt);
    return {
        recorded: true,
        order_uuid: str(o.uuid),
        mode: str(o.mode),
        engine: str(o.engine),
        order_type: str(o.orderType),
        sent_at: created,
        decided: {
            playbook: str(o.playbookRef),
            confidence: numOrNull(o.confidence),
            reason: str(o.reason),
            summary: str(o.analysisSummary),
            invalidation: str(o.invalidation),
            entry: numOrNull(o.price),
            sl: numOrNull(o.stopLoss),
            tp: numOrNull(o.takeProfit),
            rr: numOrNull(o.rrTp1),
        },
        rule: base
            ? {
                  order_type: str(base.order_type),
                  entry: numOrNull(base.entry),
                  sl: numOrNull(base.sl),
                  tp: numOrNull(base.tp1),
                  size: str(base.size),
                  confidence: numOrNull(base.confidence),
                  playbook: str(base.playbook_ref),
                  reason: str(base.reason),
              }
            : null,
        ai: ai
            ? {
                  verdict: str(ai.verdict),
                  veto_reason: str(ai.veto_reason),
                  confidence: numOrNull(ai.confidence),
                  size: str(ai.size),
                  reason: str(ai.reason),
                  risk_note: str(ai.risk_note),
                  key_levels: str(ai.key_levels),
                  news_risk: str(ai.news_risk),
              }
            : null,
        session: describeSession(obj(ctx?.guards)?.intraday_session),
        sizing: sizing
            ? {
                  risk_usd: numOrNull(sizing.risk_usd),
                  size: str(sizing.size),
                  effective_size: str(sizing.effective_size),
                  sl_distance: numOrNull(sizing.sl_distance),
                  raw_lots: numOrNull(sizing.raw_lots),
                  lots: numOrNull(sizing.lots),
                  max_lot: numOrNull(sizing.max_lot),
              }
            : null,
        guards: obj(ctx?.guards),
        market: market
            ? { bid: numOrNull(market.bid), ask: numOrNull(market.ask), spread: numOrNull(market.spread) }
            : null,
        settings: {
            risk_profile: str(o.riskProfile),
            config_hash: str(o.configHash),
            app_version: str(obj(config?.app)?.version),
            ai_mode: str(aiCfg?.mode_effective),
            ai_model: str(aiCfg?.model),
            ai_strictness: str(aiCfg?.strictness),
            risk: obj(config?.risk),
        },
        archive_file: str(o.archiveFile),
        reviews: tradeReviews(o),
    };
}
