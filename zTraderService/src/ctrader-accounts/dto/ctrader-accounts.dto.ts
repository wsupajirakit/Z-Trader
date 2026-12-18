import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';
import {
    APPLICATION_SOURCES,
    CTRADER_MODES,
    type ApplicationSource,
    type CtraderMode,
} from '../../ctrader/schemas/ctrader-account.schema';

type Arg = { value: unknown };
const trim = ({ value }: Arg) => (typeof value === 'string' ? value.trim() : value);
const upper = ({ value }: Arg) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
/** an empty field of the form means "not given" */
const blankAsAbsent = ({ value }: Arg) =>
    typeof value === 'string' && value.trim() === '' ? undefined : trim({ value });

/** letters, digits, spaces and a little punctuation: a label is shown in logs and messages */
const LABEL = /^[\p{L}\p{N}][\p{L}\p{N} ._()#&+-]*$/u;
const LABEL_MESSAGE =
    'label may hold letters, digits, spaces and . _ ( ) # & + - and must start with a letter or digit';
/** what cTrader issues: one run of visible characters. The value is never echoed in an error. */
const TOKEN = /^[\x21-\x7e]+$/;
const TOKEN_MIN = 16;
const TOKEN_MAX = 512;
/** the client id and secret of a cTrader Open API application: one run of visible characters, never echoed */
const APP_MIN = 8;
const APP_MAX = 200;

export const ENVIRONMENT_TARGET = 'environment';
export const LIVE_CONFIRMATION = 'LIVE';

export class CreateCtraderAccountDto {
    @Transform(trim)
    @IsString()
    @Length(1, 60)
    @Matches(LABEL, { message: LABEL_MESSAGE })
    label!: string;

    @Transform(upper)
    @IsIn(CTRADER_MODES)
    mode!: CtraderMode;

    @IsInt()
    @Min(1)
    @Max(Number.MAX_SAFE_INTEGER)
    accountId!: number;

    /** left out (with the refresh token) = the account signs in with the server's own tokens */
    @IsOptional()
    @Transform(blankAsAbsent)
    @IsString()
    @Length(TOKEN_MIN, TOKEN_MAX, { message: `accessToken must be ${TOKEN_MIN} to ${TOKEN_MAX} characters` })
    @Matches(TOKEN, { message: 'accessToken must be one run of characters without spaces' })
    accessToken?: string;

    @IsOptional()
    @Transform(blankAsAbsent)
    @IsString()
    @Length(TOKEN_MIN, TOKEN_MAX, { message: `refreshToken must be ${TOKEN_MIN} to ${TOKEN_MAX} characters` })
    @Matches(TOKEN, { message: 'refreshToken must be one run of characters without spaces' })
    refreshToken?: string;

    /**
     * Its own cTrader Open API application: both, or neither. Left out = the account signs in under
     * the server's application (APP_ID / APP_SECRET), the default.
     */
    @IsOptional()
    @Transform(blankAsAbsent)
    @IsString()
    @Length(APP_MIN, APP_MAX, { message: `clientId must be ${APP_MIN} to ${APP_MAX} characters` })
    @Matches(TOKEN, { message: 'clientId must be one run of characters without spaces' })
    clientId?: string;

    @IsOptional()
    @Transform(blankAsAbsent)
    @IsString()
    @Length(APP_MIN, APP_MAX, { message: `clientSecret must be ${APP_MIN} to ${APP_MAX} characters` })
    @Matches(TOKEN, { message: 'clientSecret must be one run of characters without spaces' })
    clientSecret?: string;
}

export class UpdateCtraderAccountDto {
    @IsOptional()
    @Transform(trim)
    @IsString()
    @Length(1, 60)
    @Matches(LABEL, { message: LABEL_MESSAGE })
    label?: string;

    /** given = both tokens are replaced (a refresh token left out is removed) */
    @IsOptional()
    @Transform(blankAsAbsent)
    @IsString()
    @Length(TOKEN_MIN, TOKEN_MAX, { message: `accessToken must be ${TOKEN_MIN} to ${TOKEN_MAX} characters` })
    @Matches(TOKEN, { message: 'accessToken must be one run of characters without spaces' })
    accessToken?: string;

    @IsOptional()
    @Transform(blankAsAbsent)
    @IsString()
    @Length(TOKEN_MIN, TOKEN_MAX, { message: `refreshToken must be ${TOKEN_MIN} to ${TOKEN_MAX} characters` })
    @Matches(TOKEN, { message: 'refreshToken must be one run of characters without spaces' })
    refreshToken?: string;

    /**
     * "server" = from now on the server's application (APP_ID / APP_SECRET) · "own" = its own, with
     * `clientId` and `clientSecret`. Left out = the application stays as it is (a `clientSecret`
     * alone then replaces the secret of the application it has).
     */
    @IsOptional()
    @IsIn(APPLICATION_SOURCES)
    application?: ApplicationSource;

    @IsOptional()
    @Transform(blankAsAbsent)
    @IsString()
    @Length(APP_MIN, APP_MAX, { message: `clientId must be ${APP_MIN} to ${APP_MAX} characters` })
    @Matches(TOKEN, { message: 'clientId must be one run of characters without spaces' })
    clientId?: string;

    @IsOptional()
    @Transform(blankAsAbsent)
    @IsString()
    @Length(APP_MIN, APP_MAX, { message: `clientSecret must be ${APP_MIN} to ${APP_MAX} characters` })
    @Matches(TOKEN, { message: 'clientSecret must be one run of characters without spaces' })
    clientSecret?: string;

    /** true = its own tokens are removed and it signs in with the server's tokens (the server's application only) */
    @IsOptional()
    @IsBoolean()
    useServerTokens?: boolean;
}

export class ActivateCtraderAccountDto {
    /** "environment", or the id of an account saved in the app */
    @IsString()
    @Matches(/^(environment|[a-f0-9]{24})$/, { message: 'target must be "environment" or the id of a saved account' })
    target!: string;

    /** the word LIVE, typed by the admin: required to select a LIVE account saved in the app */
    @IsOptional()
    @IsString()
    @Length(0, 16)
    confirm?: string;

    /** the admin accepts that something could not be checked (the response of a refusal names it) */
    @IsOptional()
    @IsBoolean()
    acknowledgeUnchecked?: boolean;
}

export class CtraderAccountIdParam {
    @IsString()
    @Matches(/^[a-f0-9]{24}$/, { message: 'invalid account id' })
    id!: string;
}

/** POST /api/ctrader-accounts/:id/test — "environment", or the id of a saved account */
export class CtraderTestTargetParam {
    @IsString()
    @Matches(/^(environment|[a-f0-9]{24})$/, { message: 'the account is "environment" or the id of a saved account' })
    id!: string;
}
