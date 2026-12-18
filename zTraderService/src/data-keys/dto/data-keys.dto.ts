import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export const DATA_KEY_DEFAULT_DAYS = 90;
export const DATA_KEY_MAX_DAYS = 365;

export class CreateDataKeyDto {
    @Transform(trim)
    @IsString()
    @Length(1, 60)
    @Matches(/^[\p{L}\p{N}][\p{L}\p{N} ._()#&+-]*$/u, {
        message: 'label may hold letters, digits, spaces and . _ ( ) # & + - and must start with a letter or digit',
    })
    label!: string;

    /** how long the key works; default 90 days, at most a year */
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(DATA_KEY_MAX_DAYS)
    expiresInDays: number = DATA_KEY_DEFAULT_DAYS;
}

export class DataKeyIdParam {
    @IsString()
    @Matches(/^[a-f0-9]{24}$/, { message: 'invalid key id' })
    id!: string;
}

/** GET /api/research/cancelled-orders?from=<ms>&to=<ms>&symbol=EURUSD,XAUUSD */
export class ResearchRangeQuery {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    from?: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    to?: number;

    @IsOptional()
    @Matches(/^[A-Za-z0-9#._-]{1,24}(,[A-Za-z0-9#._-]{1,24}){0,39}$/, {
        message: 'symbol must be a comma-separated list of instrument names',
    })
    symbol?: string;
}

/** GET /api/research/why-no-trade?day=2026-12-18 */
export class ResearchDayQuery {
    @IsOptional()
    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'day must be YYYY-MM-DD' })
    day?: string;
}
