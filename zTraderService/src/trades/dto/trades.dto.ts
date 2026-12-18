import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { INSTRUMENT_KEYS } from '../../gold/domain/instruments';

/** GET /api/dashboard/trades?status=all&limit=200&before=<ms>&from=<ms>&to=<ms>&symbol=EURUSD,XAUUSD */
export class TradesQuery {
    @IsOptional()
    @IsIn(['open', 'closed', 'all'])
    status: 'open' | 'closed' | 'all' = 'all';

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(500)
    limit = 200;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    before?: number;

    /** opened at or after it (ms) */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    from?: number;

    /** opened before it (ms) */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    to?: number;

    /**
     * "1" = with status=all, also the bot's waiting orders that were cancelled before they filled
     * (they never became a position, so the ledger has no row for them)
     */
    @IsOptional()
    @IsIn(['1', 'true', '0', 'false'])
    cancelled?: string;

    /**
     * only these instruments, comma separated ("EURUSD,XAUUSD"): the rows, the totals and the figures
     * are those of them. Any symbol the ledger holds, so the characters are checked, not the names.
     */
    @IsOptional()
    @Matches(/^[A-Za-z0-9#._-]{1,24}(,[A-Za-z0-9#._-]{1,24}){0,39}$/, {
        message: 'symbol must be a comma-separated list of instrument names',
    })
    symbol?: string;
}

/** GET /api/dashboard/trades/export?format=json|csv&from=<ms>&to=<ms>&symbol=EURUSD,XAUUSD */
export class TradesExportQuery {
    /** json = the full document (default) · csv = one flat row a trade */
    @IsOptional()
    @IsIn(['json', 'csv'])
    format: 'json' | 'csv' = 'json';

    /** opened at or after it (ms) */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    from?: number;

    /** opened before it (ms) */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    to?: number;

    /** only these instruments, comma separated: the same rule as the trade log */
    @IsOptional()
    @Matches(/^[A-Za-z0-9#._-]{1,24}(,[A-Za-z0-9#._-]{1,24}){0,39}$/, {
        message: 'symbol must be a comma-separated list of instrument names',
    })
    symbol?: string;
}

/** the filter of an export, from its query */
export function exportFilterOf(q: { from?: number; to?: number; symbol?: string }): {
    from?: number;
    to?: number;
    symbols?: string[];
} {
    return {
        ...(q.from ? { from: q.from } : {}),
        ...(q.to ? { to: q.to } : {}),
        ...(q.symbol ? { symbols: [...new Set(q.symbol.split(',').map((s) => s.trim().toUpperCase()))] } : {}),
    };
}

/** an order id as the bot makes them ("gold-swing-<uuid>"); nothing else reaches the database */
export const ORDER_UUID = /^[A-Za-z0-9_-]{1,80}$/;

/** GET /api/dashboard/quotes/stream?symbols=EURUSD,XAUUSD */
export class QuotesStreamQuery {
    @Transform(({ value }: { value: unknown }) =>
        typeof value === 'string'
            ? [
                  ...new Set(
                      value
                          .split(',')
                          .map((s) => s.trim().toUpperCase())
                          .filter(Boolean),
                  ),
              ]
            : value,
    )
    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(INSTRUMENT_KEYS.length)
    @IsIn(INSTRUMENT_KEYS, { each: true })
    symbols!: string[];
}
