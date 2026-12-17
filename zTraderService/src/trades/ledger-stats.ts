/**
 * The figures of the trade log for a set of closed trades: how many won and lost, the money, the
 * average win and loss, the profit factor, the longest runs, the deepest dip, how long a trade is
 * held, and the same split by instrument, side, mode and what closed the trade.
 *
 * Pure: it reads the rows it is given and nothing else. A trade is a win when its net result (the
 * broker's own figure: gross, commission and swap together) is above zero, a loss when it is below
 * zero, and breakeven at exactly zero; a breakeven ends a run of wins or losses.
 */
export interface StatRow {
    symbol: string;
    side: 'BUY' | 'SELL';
    lots: number;
    openedAt: Date | string;
    closedAt?: Date | string | null;
    mode?: string | null;
    closeReason?: string | null;
    grossUsd: number;
    commissionUsd: number;
    swapUsd: number;
    netUsd: number;
}

export interface StatGroup {
    key: string;
    closed: number;
    wins: number;
    losses: number;
    /** wins / closed, 0-100, one decimal; null when nothing closed */
    win_rate: number | null;
    net_usd: number;
}

export interface LedgerStats {
    closed: number;
    wins: number;
    losses: number;
    breakeven: number;
    /** wins / closed, 0-100, one decimal; null when nothing closed */
    win_rate: number | null;
    net_usd: number;
    gross_usd: number;
    commission_usd: number;
    swap_usd: number;
    /** the sum of the winning trades, and of the losing ones (negative) */
    profit_usd: number;
    loss_usd: number;
    /** profit / |loss|; null when there is no losing trade to divide by */
    profit_factor: number | null;
    avg_win_usd: number | null;
    avg_loss_usd: number | null;
    /** average win / |average loss|; null when either is missing */
    payoff: number | null;
    /** net result per closed trade */
    expectancy_usd: number | null;
    best_usd: number | null;
    worst_usd: number | null;
    avg_hold_min: number | null;
    median_hold_min: number | null;
    lots: number;
    max_win_streak: number;
    max_loss_streak: number;
    /** the run the log ends on: its kind and length (none = nothing closed, or the last trade broke even) */
    current_streak: { kind: 'win' | 'loss'; n: number } | null;
    /** the deepest fall of the running net result from its own peak (the start counts as a peak of 0), positive */
    max_drawdown_usd: number;
    /** the running net result after each close, oldest first, at most CURVE_POINTS of them */
    curve: Array<{ t: number; v: number }>;
    by_symbol: StatGroup[];
    by_side: StatGroup[];
    by_mode: StatGroup[];
    by_reason: StatGroup[];
}

export const CURVE_POINTS = 160;

const round2 = (n: number) => Math.round(n * 100) / 100;
const round1 = (n: number) => Math.round(n * 10) / 10;
const ms = (d: Date | string | null | undefined) => (d == null ? NaN : new Date(d).getTime());

function groups(rows: readonly StatRow[], keyOf: (r: StatRow) => string): StatGroup[] {
    const by = new Map<string, { closed: number; wins: number; losses: number; net: number }>();
    for (const r of rows) {
        const k = keyOf(r);
        const g = by.get(k) ?? { closed: 0, wins: 0, losses: 0, net: 0 };
        g.closed++;
        if (r.netUsd > 0) g.wins++;
        else if (r.netUsd < 0) g.losses++;
        g.net += r.netUsd;
        by.set(k, g);
    }
    return [...by.entries()]
        .map(([key, g]) => ({
            key,
            closed: g.closed,
            wins: g.wins,
            losses: g.losses,
            win_rate: g.closed ? round1((g.wins / g.closed) * 100) : null,
            net_usd: round2(g.net),
        }))
        .sort((a, b) => b.closed - a.closed || b.net_usd - a.net_usd || a.key.localeCompare(b.key));
}

/** at most `max` points, the first and the last kept, the others spread evenly */
function thin<T>(points: readonly T[], max: number): T[] {
    if (points.length <= max) return [...points];
    const out: T[] = [];
    for (let i = 0; i < max; i++) out.push(points[Math.round((i * (points.length - 1)) / (max - 1))]);
    return out;
}

export function ledgerStats(input: readonly StatRow[]): LedgerStats {
    // oldest close first: the runs and the dip follow the order in which the results came in
    const rows = [...input].sort((a, b) => (ms(a.closedAt) || ms(a.openedAt)) - (ms(b.closedAt) || ms(b.openedAt)));
    let wins = 0;
    let losses = 0;
    let profit = 0;
    let loss = 0;
    let net = 0;
    let gross = 0;
    let commission = 0;
    let swap = 0;
    let lots = 0;
    let best: number | null = null;
    let worst: number | null = null;
    let run = null as { kind: 'win' | 'loss'; n: number } | null;
    let maxWin = 0;
    let maxLoss = 0;
    let peak = 0;
    let drawdown = 0;
    const holds: number[] = [];
    const curve: Array<{ t: number; v: number }> = [];
    for (const r of rows) {
        const n = r.netUsd;
        net += n;
        gross += r.grossUsd;
        commission += r.commissionUsd;
        swap += r.swapUsd;
        lots += r.lots;
        best = best == null ? n : Math.max(best, n);
        worst = worst == null ? n : Math.min(worst, n);
        if (n > 0) {
            wins++;
            profit += n;
        } else if (n < 0) {
            losses++;
            loss += n;
        }
        const kind = n > 0 ? 'win' : n < 0 ? 'loss' : null;
        run = kind ? (run?.kind === kind ? { kind, n: run.n + 1 } : { kind, n: 1 }) : null;
        if (run?.kind === 'win') maxWin = Math.max(maxWin, run.n);
        if (run?.kind === 'loss') maxLoss = Math.max(maxLoss, run.n);
        peak = Math.max(peak, net);
        drawdown = Math.max(drawdown, peak - net);
        const held = ms(r.closedAt) - ms(r.openedAt);
        if (Number.isFinite(held) && held >= 0) holds.push(held / 60_000);
        const t = ms(r.closedAt);
        if (Number.isFinite(t)) curve.push({ t, v: round2(net) });
    }
    const closed = rows.length;
    const sortedHolds = [...holds].sort((a, b) => a - b);
    const mid = Math.floor(sortedHolds.length / 2);
    const median = sortedHolds.length
        ? sortedHolds.length % 2
            ? sortedHolds[mid]
            : (sortedHolds[mid - 1] + sortedHolds[mid]) / 2
        : null;
    const avgWin = wins ? profit / wins : null;
    const avgLoss = losses ? loss / losses : null;
    return {
        closed,
        wins,
        losses,
        breakeven: closed - wins - losses,
        win_rate: closed ? round1((wins / closed) * 100) : null,
        net_usd: round2(net),
        gross_usd: round2(gross),
        commission_usd: round2(commission),
        swap_usd: round2(swap),
        profit_usd: round2(profit),
        loss_usd: round2(loss),
        profit_factor: loss < 0 ? Math.round((profit / -loss) * 100) / 100 : null,
        avg_win_usd: avgWin == null ? null : round2(avgWin),
        avg_loss_usd: avgLoss == null ? null : round2(avgLoss),
        payoff: avgWin != null && avgLoss != null ? Math.round((avgWin / -avgLoss) * 100) / 100 : null,
        expectancy_usd: closed ? round2(net / closed) : null,
        best_usd: best == null ? null : round2(best),
        worst_usd: worst == null ? null : round2(worst),
        avg_hold_min: holds.length ? Math.round(holds.reduce((a, b) => a + b, 0) / holds.length) : null,
        median_hold_min: median == null ? null : Math.round(median),
        lots: round2(lots),
        max_win_streak: maxWin,
        max_loss_streak: maxLoss,
        current_streak: run,
        max_drawdown_usd: round2(drawdown),
        curve: thin(curve, CURVE_POINTS),
        by_symbol: groups(rows, (r) => r.symbol),
        by_side: groups(rows, (r) => r.side),
        by_mode: groups(rows, (r) => (r.mode ? String(r.mode).toLowerCase() : 'none')),
        by_reason: groups(rows, (r) => r.closeReason ?? 'unknown'),
    };
}
