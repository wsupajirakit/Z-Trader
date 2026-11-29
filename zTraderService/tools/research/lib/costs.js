'use strict';
// Trading costs per instrument. Seed values, to be refined by a research note.
//
//   spread      price units added to the bid to get the ask
//   commission  fraction of the entry price per round trip
//   stopSlip    fraction of the spread lost on every stop-type fill (stop entry, stop-loss exit)
//   financing   annual rate per night held across 17:00 New York, fraction of the price,
//               positive = cost; fx and metal pay three nights for the Wednesday rollover
//
// Provenance:
//   spread "measured"  = the DEMO feed spread used by tools/replay/ta_replay.js for the four
//                        instruments the bot has profiles for;
//   spread "assumed"   = typical raw spread of the same feed, not measured here;
//   commission         = measured for fx and metal (trade ledger: about 6.6 USD per 100k EURUSD
//                        round trip = 0.006 %); assumed 0 for index, energy and crypto CFDs;
//   financing          = assumed for every instrument (no swap history in the data).

const COSTS = {
    // FX
    EURUSD: { cls: 'fx', spread: 0.00002, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread measured
    GBPUSD: { cls: 'fx', spread: 0.00003, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread measured
    USDJPY: { cls: 'fx', spread: 0.003, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } },   // spread measured
    AUDUSD: { cls: 'fx', spread: 0.00003, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    NZDUSD: { cls: 'fx', spread: 0.00005, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    USDCAD: { cls: 'fx', spread: 0.00004, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    USDCHF: { cls: 'fx', spread: 0.00004, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    EURGBP: { cls: 'fx', spread: 0.00004, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    EURJPY: { cls: 'fx', spread: 0.006, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } },   // spread assumed
    GBPJPY: { cls: 'fx', spread: 0.010, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } },   // spread assumed
    AUDJPY: { cls: 'fx', spread: 0.006, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } },   // spread assumed
    CADJPY: { cls: 'fx', spread: 0.008, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } },   // spread assumed
    EURCHF: { cls: 'fx', spread: 0.00005, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    AUDNZD: { cls: 'fx', spread: 0.00008, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    EURAUD: { cls: 'fx', spread: 0.00008, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    GBPAUD: { cls: 'fx', spread: 0.00012, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } }, // spread assumed
    // metals
    XAUUSD: { cls: 'metal', spread: 0.15, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } },  // spread measured
    XAGUSD: { cls: 'metal', spread: 0.02, commission: 0.00006, stopSlip: 0.5, financing: { long: 0.02, short: 0.02 } },  // spread assumed
    // energy
    XTIUSD: { cls: 'energy', spread: 0.03, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },       // spread assumed
    XBRUSD: { cls: 'energy', spread: 0.03, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },       // spread assumed
    // indices
    US500: { cls: 'index', spread: 0.5, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },          // spread assumed
    USTEC: { cls: 'index', spread: 1.5, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },          // spread assumed
    US30: { cls: 'index', spread: 2.0, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },           // spread assumed
    US2000: { cls: 'index', spread: 0.5, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },         // spread assumed
    DE40: { cls: 'index', spread: 1.5, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },           // spread assumed
    UK100: { cls: 'index', spread: 1.5, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },          // spread assumed
    JP225: { cls: 'index', spread: 8, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },            // spread assumed
    AUS200: { cls: 'index', spread: 1.5, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },         // spread assumed
    HK50: { cls: 'index', spread: 8, commission: 0, stopSlip: 0.5, financing: { long: 0.07, short: 0.02 } },             // spread assumed
    // crypto
    BTCUSD: { cls: 'crypto', spread: 25, commission: 0, stopSlip: 0.5, financing: { long: 0.20, short: 0.10 } },         // spread assumed
    ETHUSD: { cls: 'crypto', spread: 2.5, commission: 0, stopSlip: 0.5, financing: { long: 0.20, short: 0.10 } },        // spread assumed
};

/**
 * The lowest average spread the broker publishes for each symbol (price units), for a robustness run
 * at the most favourable cost that has a source: IC Markets spreads pages (global, SC and EU entity)
 * and Pepperstone's February 2026 costs document, opened 29 Nov 2026 (.local/research/notes/
 * costs-and-method.md, A1, A4, A5). No period or method is published for these averages. HK50 has
 * no published figure and keeps its assumed spread. Commission, slippage and financing are unchanged.
 */
const BROKER_AVG_SPREAD = {
    EURUSD: 0.000006, GBPUSD: 0.000026, USDJPY: 0.0022, AUDUSD: 0.00001, NZDUSD: 0.000038, USDCAD: 0.000023,
    USDCHF: 0.000034, EURGBP: 0.000025, EURJPY: 0.003, GBPJPY: 0.0065, AUDJPY: 0.005, CADJPY: 0.0048,
    EURCHF: 0.000042, AUDNZD: 0.000057, EURAUD: 0.00008, GBPAUD: 0.000106, XAUUSD: 0.08, XAGUSD: 0.01,
    XTIUSD: 0.03, XBRUSD: 0.03, US500: 0.36, USTEC: 1.57, US30: 1.09, US2000: 0.5, DE40: 1.2, UK100: 1.5,
    JP225: 7.63, AUS200: 1.6, HK50: 8, BTCUSD: 12.01, ETHUSD: 2.9,
};

/**
 * Cost object for the simulator. The spread is scaled by spreadMult here; the simulator widens
 * it by rolloverMult for a fill or exit whose bar is inside time.isRollover(). Derived values are
 * recomputed by the simulator from these fields, so a copy with one field changed stays coherent.
 */
function costFor(symbol, opts) {
    const base = COSTS[symbol];
    if (!base) throw new Error(`costFor: no cost entry for ${symbol}`);
    const o = opts || {};
    const spreadMult = o.spreadMult === undefined || o.spreadMult === null ? 1 : o.spreadMult;
    const rolloverMult = o.rolloverMult === undefined || o.rolloverMult === null ? 5 : o.rolloverMult;
    if (!(spreadMult >= 0) || !(rolloverMult >= 0)) throw new RangeError('costFor: multipliers must be >= 0');
    return {
        symbol,
        cls: base.cls,
        spread: (o.table === 'broker-avg' ? BROKER_AVG_SPREAD[symbol] : base.spread) * spreadMult,
        commission: base.commission,
        stopSlip: base.stopSlip,
        financing: { long: base.financing.long, short: base.financing.short },
        spreadMult,
        rolloverMult,
    };
}

module.exports = { COSTS, BROKER_AVG_SPREAD, costFor };
