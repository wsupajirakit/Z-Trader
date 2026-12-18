import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export const CTRADER_MODES = ['DEMO', 'LIVE'] as const;
export type CtraderMode = (typeof CTRADER_MODES)[number];

/** 'own' = signs in with the tokens kept on the record; 'server' = with the server's own tokens */
export const TOKEN_SOURCES = ['own', 'server'] as const;
export type TokenSource = (typeof TOKEN_SOURCES)[number];

/**
 * A cTrader account saved in the app (Settings, cTrader account). The two tokens are stored sealed
 * (ctrader/account-secrets.ts) and are never selected unless asked for by name.
 */
@Schema({ collection: 'ctrader_accounts', timestamps: true, versionKey: false })
export class CtraderAccount {
    @Prop({ required: true, trim: true, maxlength: 60 })
    label!: string;

    @Prop({ required: true, enum: CTRADER_MODES })
    mode!: CtraderMode;

    /** the cTrader id of the trading account (ctidTraderAccountId) */
    @Prop({ required: true })
    accountId!: number;

    @Prop({ required: true, enum: TOKEN_SOURCES })
    tokens!: TokenSource;

    @Prop({ type: String, default: null, select: false })
    accessTokenSealed!: string | null;

    @Prop({ type: String, default: null, select: false })
    refreshTokenSealed!: string | null;

    /** expiry of the access token, known once it has been renewed */
    @Prop({ type: Date, default: null })
    expiresAt!: Date | null;

    @Prop({ type: Date, default: null })
    refreshedAt!: Date | null;

    @Prop({ type: String, default: null })
    createdBy!: string | null;

    createdAt!: Date;
    updatedAt!: Date;
}

export type CtraderAccountDocument = HydratedDocument<CtraderAccount>;
export const CtraderAccountSchema = SchemaFactory.createForClass(CtraderAccount);
// one record per broker account: two records of the same account would share one ledger and one token chain
CtraderAccountSchema.index({ mode: 1, accountId: 1 }, { unique: true });

export const SELECTION_ID = 'active';

/**
 * Which account the service signs in with: one document, so a switch is one atomic write.
 * `account: null` (or no document at all) = the account the server's environment describes.
 */
@Schema({ collection: 'ctrader_account_selection', versionKey: false })
export class CtraderAccountSelection {
    @Prop({ type: String, required: true })
    _id!: string;

    @Prop({ type: Types.ObjectId, default: null })
    account!: Types.ObjectId | null;

    @Prop({ type: Date, default: null })
    changedAt!: Date | null;

    @Prop({ type: String, default: null })
    changedBy!: string | null;
}

export type CtraderAccountSelectionDocument = HydratedDocument<CtraderAccountSelection>;
export const CtraderAccountSelectionSchema = SchemaFactory.createForClass(CtraderAccountSelection);
