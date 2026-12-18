import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

/**
 * A read-only data key (Settings, Data access keys). The key itself is never stored: only the
 * SHA-256 of its secret, and a short prefix so that an admin can tell the keys apart.
 */
@Schema({ collection: 'data_keys', timestamps: { createdAt: true, updatedAt: false }, versionKey: false })
export class DataKey {
    @Prop({ required: true, trim: true, maxlength: 60 })
    label!: string;

    /** "zt_data_" and the first characters of the secret: what the app shows after the key was created */
    @Prop({ required: true })
    prefix!: string;

    /** SHA-256 (hex) of the secret */
    @Prop({ required: true, unique: true, select: false })
    hash!: string;

    @Prop({ type: Date, required: true })
    expiresAt!: Date;

    @Prop({ type: Date, default: null })
    lastUsedAt!: Date | null;

    @Prop({ type: Date, default: null })
    revokedAt!: Date | null;

    @Prop({ type: String, default: null })
    revokedBy!: string | null;

    @Prop({ type: String, default: null })
    createdBy!: string | null;

    createdAt!: Date;
}

export type DataKeyDocument = HydratedDocument<DataKey>;
export const DataKeySchema = SchemaFactory.createForClass(DataKey);
