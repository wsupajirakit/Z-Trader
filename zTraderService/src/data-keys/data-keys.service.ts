import {
    ConflictException,
    ForbiddenException,
    HttpException,
    HttpStatus,
    Injectable,
    Logger,
    NotFoundException,
    UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { Model, Types } from 'mongoose';
import { AuditService } from '../audit/audit.service';
import type { DataKeyPrincipal } from '../common/auth/principal';
import { demoContext } from '../common/demo/demo-context';
import { clientIp } from '../common/http/client-info';
import { DataKey, DataKeyDocument } from './schemas/data-key.schema';

/** what a data key looks like: the prefix, then 32 random bytes as base64url (43 characters) */
export const DATA_KEY_PREFIX = 'zt_data_';
const KEY_SHAPE = /^zt_data_[A-Za-z0-9_-]{43}$/;
/** shown after creation, to tell keys apart: the prefix and the first characters of the secret */
const SHOWN_SECRET_CHARS = 6;
/** requests one key may make in a minute */
export const DATA_KEY_RATE_PER_MIN = 60;
const MINUTE_MS = 60_000;
/** keys that work at the same time: a handful is enough, and a long list hides a forgotten one */
export const DATA_KEY_MAX_ACTIVE = 20;

export interface DataKeyView {
    id: string;
    label: string;
    /** "zt_data_Ab12Cd…": never the key */
    prefix: string;
    createdAt: string | null;
    createdBy: string | null;
    expiresAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
    /** active · expired · revoked */
    state: 'active' | 'expired' | 'revoked';
}

/** the Authorization header of a request, when it carries something that claims to be a data key */
export function presentedDataKey(req: Request): string | null {
    const h = req.headers.authorization;
    if (typeof h !== 'string') return null;
    const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
    return m && m[1].startsWith(DATA_KEY_PREFIX) ? m[1] : null;
}

const sha256 = (secret: string) => createHash('sha256').update(secret, 'utf8').digest();

/**
 * Read-only data keys: what the owner's own computer shows to read research data from this server.
 *
 * A data key is not the machine key (API_KEY): that one may place orders and switch the loop. A
 * data key reads, and reads the research routes only (`@DataKeyAuth()`, /api/research/*). It is made
 * in the app by an admin, shown once, and kept as the SHA-256 of its secret: the key is in no
 * record, no log line, no audit row and no activity line. It expires (90 days unless said
 * otherwise) and can be revoked at any time.
 *
 * `admit()` is the whole of the check for a research route; `refuseElsewhere()` is what every other
 * route does with a request that shows a data key.
 */
@Injectable()
export class DataKeysService {
    private readonly logger = new Logger(DataKeysService.name);
    /** requests in the current minute, per key id */
    private readonly used = new Map<string, { windowStart: number; count: number }>();
    now: () => number = Date.now;

    constructor(
        @InjectModel(DataKey.name) private readonly keys: Model<DataKeyDocument>,
        private readonly audit: AuditService,
        private readonly config: ConfigService,
    ) {}

    // ---------------- admin ----------------

    async list(): Promise<DataKeyView[]> {
        const docs = await this.keys.find().sort({ createdAt: -1, _id: -1 }).lean().exec();
        return docs.map((d) => this.view(d));
    }

    /** the only moment the key exists in plain text: it is returned once and never stored */
    async create(label: string, expiresInDays: number, by: string): Promise<DataKeyView & { key: string }> {
        demoContext.assertNotDemo('Creating a data key');
        const now = this.now();
        const active = await this.keys.countDocuments({ revokedAt: null, expiresAt: { $gt: new Date(now) } }).exec();
        if (active >= DATA_KEY_MAX_ACTIVE) {
            throw new ConflictException(
                `${DATA_KEY_MAX_ACTIVE} data keys are active already: revoke one that is no longer used first`,
            );
        }
        const secret = randomBytes(32).toString('base64url');
        const doc = await this.keys.create({
            label,
            prefix: `${DATA_KEY_PREFIX}${secret.slice(0, SHOWN_SECRET_CHARS)}`,
            hash: sha256(secret).toString('hex'),
            expiresAt: new Date(now + expiresInDays * 86_400_000),
            createdBy: by,
        });
        this.logger.log(`data key "${label}" created by ${by}, valid for ${expiresInDays} days`);
        return { ...this.view(doc.toObject()), key: `${DATA_KEY_PREFIX}${secret}` };
    }

    async revoke(id: string, by: string): Promise<DataKeyView> {
        demoContext.assertNotDemo('Revoking a data key');
        const doc = await this.keys
            .findOneAndUpdate(
                { _id: new Types.ObjectId(id), revokedAt: null },
                { $set: { revokedAt: new Date(this.now()), revokedBy: by } },
                { returnDocument: 'after' },
            )
            .lean()
            .exec();
        if (!doc) {
            const known = await this.keys.findById(id).lean().exec();
            if (!known) throw new NotFoundException('No such data key');
            return this.view(known); // revoked already: nothing to do
        }
        this.used.delete(id);
        this.logger.log(`data key "${doc.label}" revoked by ${by}`);
        return this.view(doc);
    }

    // ---------------- the check ----------------

    /**
     * A request to a research route: resolves to the principal of its key, or throws. Reads only,
     * over HTTPS when the app can tell, a key that exists, has not expired and was not revoked, and
     * no more than 60 requests a minute. Every admitted request leaves one audit row when it has
     * been answered (key id, route, status), and every refusal of a known key leaves one too.
     */
    async admit(req: Request, res: Response): Promise<DataKeyPrincipal> {
        const route = `${req.method} ${req.path}`;
        const shown = presentedDataKey(req);
        if (!shown || !KEY_SHAPE.test(shown)) {
            res.setHeader('WWW-Authenticate', 'Bearer');
            throw new UnauthorizedException('A data key is required: Authorization: Bearer zt_data_...');
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            this.logger.warn(`data key refused on ${route}: a data key only reads`);
            throw new ForbiddenException('A data key only reads');
        }
        // behind a proxy the app sees whether the client spoke HTTPS (TRUST_PROXY); a key sent in
        // the clear has to be thought of as known to others, so it is not accepted there
        if (this.config.get<number>('TRUST_PROXY', 0) > 0 && !req.secure) {
            this.logger.warn(`data key refused on ${route}: sent over plain HTTP`);
            throw new ForbiddenException('A data key is accepted over HTTPS only');
        }
        const doc = await this.find(shown);
        if (!doc) {
            this.logger.warn(`data key refused on ${route}: not a known key (from ${clientIp(req)})`);
            res.setHeader('WWW-Authenticate', 'Bearer');
            throw new UnauthorizedException('Invalid data key');
        }
        const id = String(doc._id);
        const now = this.now();
        const refuse = async (why: string, error: HttpException) => {
            this.logger.warn(`data key "${doc.label}" refused on ${route}: ${why}`);
            await this.audit.record({
                actor: null,
                action: 'data_key.refused',
                target: route,
                ip: clientIp(req),
                success: false,
                detail: { id, label: doc.label, reason: why },
            });
            return error;
        };
        if (doc.revokedAt) throw await refuse('revoked', new UnauthorizedException('This data key was revoked'));
        if (doc.expiresAt.getTime() <= now) {
            throw await refuse('expired', new UnauthorizedException('This data key has expired'));
        }
        const window = this.used.get(id);
        if (!window || now - window.windowStart >= MINUTE_MS) this.used.set(id, { windowStart: now, count: 1 });
        else if (window.count >= DATA_KEY_RATE_PER_MIN) {
            const wait = Math.max(1, Math.ceil((window.windowStart + MINUTE_MS - now) / 1000));
            res.setHeader('Retry-After', String(wait));
            throw await refuse(
                'rate limit',
                new HttpException(
                    {
                        statusCode: HttpStatus.TOO_MANY_REQUESTS,
                        message: `This data key may make ${DATA_KEY_RATE_PER_MIN} requests a minute`,
                        retryAfterSec: wait,
                    },
                    HttpStatus.TOO_MANY_REQUESTS,
                ),
            );
        } else window.count++;

        void this.keys
            .updateOne({ _id: doc._id }, { $set: { lastUsedAt: new Date(now) } })
            .exec()
            .catch(() => undefined);
        // one audit row per use, written when the answer is known: the key id, the route, the status
        res.once('finish', () => {
            void this.audit.record({
                actor: null,
                action: 'data_key.use',
                target: route,
                ip: clientIp(req),
                success: res.statusCode < 400,
                detail: { id, label: doc.label, status: res.statusCode },
            });
        });
        return { kind: 'dataKey', keyId: id, label: doc.label };
    }

    /**
     * A data key shown to a route that is not a research route (the dashboard API, the machine API,
     * anything that writes): refused, and said in the log without the key. A key that is known
     * leaves an audit row as well.
     */
    async refuseElsewhere(req: Request): Promise<never> {
        const route = `${req.method} ${req.path}`;
        const shown = presentedDataKey(req);
        const doc = shown && KEY_SHAPE.test(shown) ? await this.find(shown).catch(() => null) : null;
        this.logger.warn(
            `data key ${doc ? `"${doc.label}" ` : ''}refused on ${route}: a data key reads the research routes only`,
        );
        if (doc) {
            await this.audit.record({
                actor: null,
                action: 'data_key.refused',
                target: route,
                ip: clientIp(req),
                success: false,
                detail: { id: String(doc._id), label: doc.label, reason: 'not a research route' },
            });
        }
        throw new ForbiddenException('A data key reads the research routes only');
    }

    private async find(shown: string): Promise<(DataKey & { _id: Types.ObjectId }) | null> {
        const digest = sha256(shown.slice(DATA_KEY_PREFIX.length));
        const doc = await this.keys
            .findOne({ hash: digest.toString('hex') })
            .select('+hash')
            .lean()
            .exec();
        if (!doc) return null;
        // found by its digest; compared once more in constant time, so a match is a match of every byte
        const stored = Buffer.from(String(doc.hash), 'hex');
        return stored.length === digest.length && timingSafeEqual(stored, digest) ? doc : null;
    }

    private view(d: DataKey & { _id: unknown }): DataKeyView {
        const iso = (v: Date | null | undefined) => (v ? new Date(v).toISOString() : null);
        const expired = new Date(d.expiresAt).getTime() <= this.now();
        return {
            id: String(d._id),
            label: d.label,
            prefix: `${d.prefix}…`,
            createdAt: iso(d.createdAt),
            createdBy: d.createdBy ?? null,
            expiresAt: new Date(d.expiresAt).toISOString(),
            lastUsedAt: iso(d.lastUsedAt),
            revokedAt: iso(d.revokedAt),
            state: d.revokedAt ? 'revoked' : expired ? 'expired' : 'active',
        };
    }
}
