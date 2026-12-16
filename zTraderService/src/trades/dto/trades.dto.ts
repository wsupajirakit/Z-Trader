import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { INSTRUMENT_KEYS } from '../../gold/domain/instruments';

/** GET /api/dashboard/trades?status=all&limit=200&before=<ms>&from=<ms>&to=<ms> */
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
