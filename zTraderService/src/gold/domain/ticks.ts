/**
 * The newest bid and ask of an instrument, built from cTrader spot events.
 *
 * A spot event carries only the side that changed, and a decoded event gives the other side as 0.
 * Storing `ask || bid` therefore recorded a zero spread whenever only the bid moved, and an event
 * with only the ask was dropped. The side that is missing keeps its last value instead.
 */
export interface Tick {
    bid: number;
    ask: number;
    at: number;
}

export function mergeTick(prev: Tick | null | undefined, bid: number, ask: number, at: number): Tick | null {
    const hasBid = bid > 0;
    const hasAsk = ask > 0;
    if (!hasBid && !hasAsk) return prev ?? null;
    let b = hasBid ? bid : (prev?.bid ?? 0);
    let a = hasAsk ? ask : (prev?.ask ?? 0);
    if (!(b > 0)) return null; // only an ask so far: no price to act on yet
    if (!(a > 0)) a = b; // no ask yet
    // the side kept from before can be behind the one that just moved; never store a crossed book
    if (a < b) {
        if (hasBid && !hasAsk) a = b;
        else if (hasAsk && !hasBid) b = a;
    }
    return { bid: b, ask: a, at };
}
