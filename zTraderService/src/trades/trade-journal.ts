/**
 * The trade journal: one line when a position opens and one when it closes, written to the service
 * log and the activity feed. It says what was opened, where its stop and target are, which rule
 * and which intraday session it belongs to, and at the end what closed it, at what price and with
 * what result. Text made from stored values only: nothing is decided here.
 */
import { describeSession } from '../gold/domain/intraday-sessions';

export interface JournalTrade {
    positionId: number;
    symbol: string;
    side: 'BUY' | 'SELL';
    lots: number;
    digits: number;
    entry: number;
    stopLoss?: number | null;
    takeProfit?: number | null;
    openedAt: Date | string;
    closedAt?: Date | string | null;
    closePrice?: number | null;
    closeReason?: string | null;
    grossUsd?: number;
    commissionUsd?: number;
    swapUsd?: number;
    netUsd?: number;
    mode?: string | null;
}

/** what the bot's order record says about the trade; null = no record (opened by hand or by another program) */
export interface JournalOrder {
    playbook: string | null;
    /** the stop and target the order was sent with (management may move the stop later) */
    sl: number | null;
    tp: number | null;
    /** the intraday session of the round, a key of INTRADAY_SESSIONS */
    session: string | null;
    /** the trade review that closed it: the trigger in words and the AI's reason; absent = none stored */
    review?: { why: string | null; confidence: number | null; reason: string | null } | null;
}

const CLOSED_BY: Record<string, string> = {
    TP: 'at its take-profit',
    SL: 'at its stop-loss',
    TIME: 'at its time exit',
    REVIEW: 'by a trade review',
    MANUAL: 'by a market close (by hand or by the bot)',
};

/** "asked because the open result is -0.83R, …; AI 7/10: the break has failed" */
function reviewText(r: JournalOrder['review']): string | null {
    if (!r || (!r.why && !r.reason)) return null;
    return [
        r.why ? `asked because ${r.why}` : null,
        r.reason ? `AI${r.confidence == null ? '' : ` ${r.confidence}/10`}: ${r.reason}` : null,
    ]
        .filter((x): x is string => !!x)
        .join('; ');
}

const signed = (n: number, digits: number) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(digits)}`;

export function heldText(ms: number): string {
    const min = Math.max(0, Math.round(ms / 60_000));
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60);
    if (h < 48) return `${h} h ${min % 60} min`;
    return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** "intraday #2 · session New York open (09:10–12:00 New York, breaks the 03:00–09:00 New York range)" */
function ruleAndSession(t: JournalTrade, o: JournalOrder | null): string[] {
    if (!o) return ['no order record of the bot (opened by hand or by another program)'];
    const s = describeSession(o.session);
    return [o.playbook ?? t.mode ?? null, s ? `session ${s.name} (${s.entries}, breaks the ${s.range})` : null].filter(
        (x): x is string => !!x,
    );
}

/** a level with its distance from the entry in pips, the target also in R of the stop */
function level(name: 'SL' | 'TP', v: number | null, t: JournalTrade, pip: number, risk: number | null): string {
    if (v == null || !(v > 0)) return `${name} none`;
    const dist = Math.abs(v - t.entry);
    const r = name === 'TP' && risk ? `, ${(dist / risk).toFixed(2)}R` : '';
    return `${name} ${v.toFixed(t.digits)} (${(dist / pip).toFixed(1)} pips${r})`;
}

export function openLine(t: JournalTrade, o: JournalOrder | null, pip: number): string {
    const sl = t.stopLoss ?? o?.sl ?? null;
    const tp = t.takeProfit ?? o?.tp ?? null;
    const risk = sl != null && sl > 0 ? Math.abs(t.entry - sl) : null;
    return [
        `OPENED ${t.symbol} ${t.side} ${t.lots.toFixed(2)} lot at ${t.entry.toFixed(t.digits)}`,
        level('SL', sl, t, pip, risk),
        level('TP', tp, t, pip, risk),
        ...ruleAndSession(t, o),
        `position ${t.positionId}`,
    ].join(' · ');
}

export function closeLine(t: JournalTrade, o: JournalOrder | null, pip: number): string {
    const dir = t.side === 'BUY' ? 1 : -1;
    const close = t.closePrice ?? null;
    const move = close == null ? null : (close - t.entry) * dir;
    const risk = o?.sl != null && o.sl > 0 ? Math.abs(t.entry - o.sl) : null;
    const held =
        t.closedAt && t.openedAt ? heldText(new Date(t.closedAt).getTime() - new Date(t.openedAt).getTime()) : null;
    const stopNow = t.stopLoss != null && t.stopLoss > 0 ? t.stopLoss.toFixed(t.digits) : 'none';
    const moved =
        o?.sl != null && t.stopLoss != null && Math.abs(o.sl - t.stopLoss) > pip / 10
            ? ` (sent with ${o.sl.toFixed(t.digits)}: moved while it ran)`
            : '';
    // a close by a trade review says which trigger fired and what the AI answered
    const review = t.closeReason === 'REVIEW' ? reviewText(o?.review) : null;
    return [
        `CLOSED ${t.symbol} ${t.side} ${t.lots.toFixed(2)} lot at ${close == null ? 'unknown' : close.toFixed(t.digits)} ` +
            (CLOSED_BY[t.closeReason ?? ''] ?? '(what closed it is not known)') +
            (review ? ` (${review})` : ''),
        `entry ${t.entry.toFixed(t.digits)}`,
        move == null
            ? null
            : `${signed(move / pip, 1)} pips${risk ? ` (${signed(move / risk, 2)}R of the stop it was sent with)` : ''}`,
        `net ${signed(t.netUsd ?? 0, 2)} USD (gross ${signed(t.grossUsd ?? 0, 2)}, commission ${signed(t.commissionUsd ?? 0, 2)}, swap ${signed(t.swapUsd ?? 0, 2)})`,
        held ? `held ${held}` : null,
        `stop at the close ${stopNow}${moved}`,
        `target ${t.takeProfit != null && t.takeProfit > 0 ? t.takeProfit.toFixed(t.digits) : 'none'}`,
        ...ruleAndSession(t, o),
        `position ${t.positionId}`,
    ]
        .filter((x): x is string => !!x)
        .join(' · ');
}
