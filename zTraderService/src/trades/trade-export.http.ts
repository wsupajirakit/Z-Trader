import type { Response } from 'express';
import { exportFileName, tradesCsv, type ExportFilter, type TradeExport } from './trade-export';

/**
 * Answers a request with an export, as a file: the name says the filter, and two headers say how
 * many trades it holds and whether it was cut at the row limit (a CSV has no place to say so in).
 * Returns the body for a handler that passes the response through.
 */
export function sendTradeExport(
    res: Response,
    doc: TradeExport,
    filter: ExportFilter,
    format: 'json' | 'csv',
): TradeExport | string {
    const name = `${exportFileName(filter)}.${format}`;
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('X-Export-Rows', String(doc.counts.trades));
    res.setHeader('X-Export-Truncated', doc.counts.trades_truncated ? 'true' : 'false');
    if (format === 'csv') {
        res.type('text/csv; charset=utf-8');
        return tradesCsv(doc.trades);
    }
    return doc;
}
