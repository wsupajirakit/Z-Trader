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
    /**
     * Is the net result more than luck? The mean net result of a DAY against zero (a one-sided
     * t-test on the money of each opening day, UTC). By day, not by trade: the trades of one day
     * rise and fall together (the same move, often the same side), so ten trades of one move are
     * not ten results. The research judges its replays the same way.
     *   days          opening days with a closed trade
     *   t             mean / (spread / sqrt(days)); null under two days or when every day is the same
     *   p             the chance that trading with no edge shows a mean day at least this good over
     *                 as many days (Student's t, one side); null as t
     *   days_needed   days it would take, at this mean and spread, for p to reach 0.05; null when
     *                 the mean is not above zero
     * A figure picked out of many filters is more often lucky than its p says.
     */
    luck: { days: number; t: number | null; p: number | null; days_needed: number | null };
    /**
     * How one-sided the trades are on the dollar: the side most of them take (a sale of EURUSD and
     * a purchase of USDJPY are both long the dollar), how many take it and their share in %. null
     * when no trade has the dollar in its symbol. A set that is all one side is one bet many times.
     */
    one_bet: { side: 'long USD' | 'short USD'; trades: number; share: number } | null;
    by_symbol: StatGroup[];
    by_side: StatGroup[];
    by_mode: StatGroup[];
    by_reason: StatGroup[];
}

export const CURVE_POINTS = 160;

// ---- Student's t, upper tail (no library: the service has none for it) ----
/** ln of the gamma function (Lanczos) */
function lnGamma(x: number): number {
    const c = [
        76.18009172947146, -86.50532032941678, 24.01409824083091, -1.231739572450155, 0.001208650973866179,
        -0.000005395239384953,
    ];
    let y = x;
    const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
    let ser = 1.000000000190015;
    for (const k of c) ser += k / ++y;
    return -tmp + Math.log((2.5066282746310007 * ser) / x);
}
/** the regularized incomplete beta function I_x(a, b), by its continued fraction */
function betaInc(x: number, a: number, b: number): number {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const front = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    const cf = (xx: number, aa: number, bb: number) => {
        const tiny = 1e-300;
        let c = 1;
        let d = 1 - ((aa + bb) * xx) / (aa + 1);
        d = Math.abs(d) < tiny ? 1 / tiny : 1 / d;
        let h = d;
        for (let m = 1; m <= 300; m++) {
            const m2 = 2 * m;
            let num = (m * (bb - m) * xx) / ((aa + m2 - 1) * (aa + m2));
            d = 1 + num * d;
            d = Math.abs(d) < tiny ? 1 / tiny : 1 / d;
            c = 1 + num / c;
            if (Math.abs(c) < tiny) c = tiny;
            h *= d * c;
            num = (-(aa + m) * (aa + bb + m) * xx) / ((aa + m2) * (aa + m2 + 1));
            d = 1 + num * d;
            d = Math.abs(d) < tiny ? 1 / tiny : 1 / d;
            c = 1 + num / c;
            if (Math.abs(c) < tiny) c = tiny;
            const step = d * c;
            h *= step;
            if (Math.abs(step - 1) < 1e-12) break;
        }
        return h;
    };
    // the fraction converges fast on one side of the mean of the distribution; the other side by symmetry
    return x < (a + 1) / (a + b + 2) ? (front * cf(x, a, b)) / a : 1 - (front * cf(1 - x, b, a)) / b;
}
/** P(T >= t) for Student's t with `df` degrees of freedom */
export function tUpperTail(t: number, df: number): number {
    const half = 0.5 * betaInc(df / (df + t * t), df / 2, 0.5);
    return t >= 0 ? half : 1 - half;
}
/**
 * How many results it takes for a mean of `ratio` spreads to reach p = 0.05 (one side): the least n
 * with P(T >= ratio * sqrt(n)) <= 0.05 at n - 1 degrees of freedom. A long run needs
 * (1.645 / ratio)^2; a short one needs a few more, because its spread is itself uncertain.
 */
function daysFor(ratio: number): number {
    let n = Math.max(2, Math.ceil((1.645 / ratio) ** 2));
    for (let i = 0; i < 200 && tUpperTail(ratio * Math.sqrt(n), n - 1) > 0.05; i++) n++;
    return n;
}

/** the one-sided test of the mean of `xs` (one figure a day) against zero */
export function luckOf(xs: readonly number[]): LedgerStats['luck'] {
    const n = xs.length;
    const none = { days: n, t: null, p: null, days_needed: null };
    if (n < 2) return none;
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
    if (!(sd > 0)) return none;
    const t = mean / (sd / Math.sqrt(n));
    return {
        days: n,
        t: Math.round(t * 100) / 100,
        p: Math.round(tUpperTail(t, n - 1) * 10000) / 10000,
        days_needed: mean > 0 ? daysFor(mean / sd) : null,
    };
}

/** which way a trade bets on the dollar, read from a six-letter pair or a metal quoted in dollars; null = no dollar in it */
export function usdSide(symbol: string, side: 'BUY' | 'SELL'): 'long USD' | 'short USD' | null {
    const s = symbol.toUpperCase();
    if (!/^[A-Z]{6}$/.test(s)) return null;
    if (s.startsWith('USD')) return side === 'BUY' ? 'long USD' : 'short USD';
    if (s.endsWith('USD')) return side === 'SELL' ? 'long USD' : 'short USD';
    return null;
}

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
    // the net result of each opening day (UTC), and which way the trades lean on the dollar
    const byDay = new Map<string, number>();
    const sides = { 'long USD': 0, 'short USD': 0 };
    for (const r of rows) {
        const day = new Date(r.openedAt).toISOString().slice(0, 10);
        byDay.set(day, (byDay.get(day) ?? 0) + r.netUsd);
        const side = usdSide(r.symbol, r.side);
        if (side) sides[side]++;
    }
    const lean = sides['long USD'] >= sides['short USD'] ? ('long USD' as const) : ('short USD' as const);
    const oneBet = sides[lean]
        ? { side: lean, trades: sides[lean], share: round1((sides[lean] / closed) * 100) }
        : null;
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
        luck: luckOf([...byDay.values()]),
        one_bet: oneBet,
        by_symbol: groups(rows, (r) => r.symbol),
        by_side: groups(rows, (r) => r.side),
        by_mode: groups(rows, (r) => (r.mode ? String(r.mode).toLowerCase() : 'none')),
        by_reason: groups(rows, (r) => r.closeReason ?? 'unknown'),
    };
}
