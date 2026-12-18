import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { errorMessage } from '../common/utils/errors';
import { deriveAccountKey, openSecret, sealSecret } from './account-secrets';
import {
    CtraderAccount,
    CtraderAccountDocument,
    CtraderAccountSelection,
    CtraderAccountSelectionDocument,
    SELECTION_ID,
    type ApplicationSource,
    type CtraderMode,
    type TokenSource,
} from './schemas/ctrader-account.schema';

/** the account saved in the app that this process signs in with */
export interface RunningAccount {
    /** id of its record */
    id: string;
    label: string;
    mode: CtraderMode;
    accountId: number;
    tokens: TokenSource;
    /** 'own' = it signs in under its own Open API application; 'server' = under APP_ID / APP_SECRET */
    application: ApplicationSource;
}

/** the credentials of a cTrader Open API application */
export interface OpenApiApplication {
    clientId: string;
    clientSecret: string;
}

export interface AccountTokenPair {
    accessToken: string;
    refreshToken: string;
    expiresAt: string | null;
    refreshedAt: string | null;
}

export type SealedField = 'access' | 'refresh' | 'clientId' | 'clientSecret';

/** the scope of per-account state when the account is not known (nothing is read or written under it) */
const UNKNOWN_SCOPE = 'unresolved';

/**
 * Which cTrader account this process signs in with, decided ONCE, at start-up, and fixed until the
 * process ends.
 *
 *  - Nothing selected in the app (no record, or "environment"): the account the environment
 *    describes (CTRADER_ACCOUNT_MODE, DEMO_ACCOUNT_ID / LIVE_ACCOUNT_ID, ACCESS_TOKEN ...), read by
 *    CtraderService and CtraderTokenService exactly as before this class existed.
 *  - An account saved in the app is selected: that account, with the tokens saved with it, or with
 *    the server's tokens when it has none of its own.
 *  - The selection cannot be honoured (the record is gone, its tokens do not open, the database
 *    could not be read): `blocked` says why and the service does not sign in at all. It never falls
 *    back to another account: trading on an account nobody selected is worse than not trading.
 *
 * Fixed for the life of the process on purpose. Every service keeps state of the account it trades
 * on in memory (the broker's symbol ids, the positions it manages, the day's results, live price
 * subscriptions). A change of account inside a running process would have to reset all of it, and
 * one cache left over could send an order for the wrong symbol to a real account. A switch made in
 * the app therefore signs the service out and takes effect at the next start (see
 * ctrader-accounts/ctrader-accounts.service.ts).
 */
@Injectable()
export class CtraderIdentityService implements OnModuleInit {
    private readonly logger = new Logger(CtraderIdentityService.name);
    private resolving: Promise<void> | null = null;
    private done = false;
    private account: RunningAccount | null = null;
    private why: string | null = null;
    private pair: AccountTokenPair | null = null;
    private app: OpenApiApplication | null = null;
    private key: Buffer | null = null;

    constructor(
        private readonly config: ConfigService,
        @InjectModel(CtraderAccount.name) private readonly accounts: Model<CtraderAccountDocument>,
        @InjectModel(CtraderAccountSelection.name)
        private readonly selection: Model<CtraderAccountSelectionDocument>,
    ) {}

    onModuleInit() {
        return this.ready();
    }

    /** resolves once the account is decided; never rejects */
    ready(): Promise<void> {
        this.resolving ??= this.resolve();
        return this.resolving;
    }

    get resolved(): boolean {
        return this.done;
    }

    /** the saved account this process runs with; null = the account of the environment */
    get saved(): RunningAccount | null {
        return this.account;
    }

    /** why the service must not sign in; null = it may */
    get blocked(): string | null {
        return this.why;
    }

    /** the account the environment describes (no secret) */
    environment(): { mode: CtraderMode; accountId: number | null } {
        const mode =
            String(this.config.get<string>('CTRADER_ACCOUNT_MODE', 'DEMO')).toUpperCase() === 'LIVE' ? 'LIVE' : 'DEMO';
        const id = Number(this.config.get(mode === 'LIVE' ? 'LIVE_ACCOUNT_ID' : 'DEMO_ACCOUNT_ID'));
        return { mode, accountId: Number.isFinite(id) && id > 0 ? id : null };
    }

    /**
     * The key of everything that belongs to one broker account and is kept across restarts (ledger
     * rows, order records, the saved loop state, the day's trade memory). null = the account of the
     * environment: its records carry no key, as they always have. A saved account that IS the
     * account of the environment (same mode and id) shares that state, because it is the same
     * account at the broker.
     */
    get scope(): string | null {
        const a = this.account;
        if (!a) return this.why ? UNKNOWN_SCOPE : null;
        const env = this.environment();
        if (a.mode === env.mode && a.accountId === env.accountId) return null;
        return `${a.mode}:${a.accountId}`;
    }

    /**
     * The Open API application of the running account, when it has its own; null = the server's
     * (APP_ID / APP_SECRET), which the callers read from the environment exactly as before. Read once
     * at start-up and fixed until the process ends, like the account: the socket session, every
     * reconnect and every token renewal of this process belong to one application.
     */
    ownApplication(): OpenApiApplication | null {
        return this.account?.application === 'own' ? this.app : null;
    }

    /** the application of the environment, as the app may show it: set or not, and the end of its client id */
    serverApplication(): { available: boolean; clientIdLast4: string | null } {
        const id = String(this.config.get<string>('APP_ID') ?? '').trim();
        const secret = String(this.config.get<string>('APP_SECRET') ?? '').trim();
        return { available: !!id && !!secret, clientIdLast4: id.length >= 8 ? id.slice(-4) : null };
    }

    /** true when `clientId` is the client id of the server's own application */
    isServerApplication(clientId: string): boolean {
        const id = String(this.config.get<string>('APP_ID') ?? '').trim();
        return !!id && id === clientId.trim();
    }

    /** the tokens of the running account, when it has its own; null = the server's tokens are used */
    ownPair(): AccountTokenPair | null {
        return this.account?.tokens === 'own' ? this.pair : null;
    }

    /** true when the running account keeps its own tokens (they renew into its record, not into the file) */
    get ownTokens(): boolean {
        return this.account?.tokens === 'own';
    }

    /** a renewed (or newly entered) pair is in force from now on, in memory */
    usePair(pair: AccountTokenPair): void {
        if (this.account?.tokens === 'own') this.pair = { ...pair };
    }

    /** the running account was given another label in the app */
    renameRunning(label: string): void {
        if (this.account) this.account = { ...this.account, label };
    }

    /** writes the pair to the record of the running account, sealed; throws when it could not be written */
    async savePair(pair: AccountTokenPair): Promise<void> {
        const a = this.account;
        if (!a || a.tokens !== 'own') throw new Error('the running account keeps no tokens of its own');
        const res = await this.accounts
            .updateOne(
                { _id: new Types.ObjectId(a.id) },
                {
                    $set: {
                        accessTokenSealed: this.seal(a.id, 'access', pair.accessToken),
                        refreshTokenSealed: pair.refreshToken ? this.seal(a.id, 'refresh', pair.refreshToken) : null,
                        expiresAt: pair.expiresAt ? new Date(pair.expiresAt) : null,
                        refreshedAt: pair.refreshedAt ? new Date(pair.refreshedAt) : null,
                    },
                },
            )
            .exec();
        if (!res.matchedCount) throw new Error('the record of the running account is gone');
    }

    /** throws when the record of the running account cannot be written (asked before a refresh token is spent) */
    async assertWritable(): Promise<void> {
        const a = this.account;
        if (!a || a.tokens !== 'own') throw new Error('the running account keeps no tokens of its own');
        const res = await this.accounts
            .updateOne({ _id: new Types.ObjectId(a.id) }, { $set: { updatedAt: new Date() } })
            .exec();
        if (!res.matchedCount) throw new Error('the record of the running account is gone');
    }

    seal(recordId: string, field: SealedField, plain: string): string {
        return sealSecret(plain, this.secretKey(), `${recordId}:${field}`);
    }

    /** throws SecretUnreadable when the value does not open (API_KEY changed, or a damaged record) */
    open(recordId: string, field: SealedField, sealed: string): string {
        return openSecret(sealed, this.secretKey(), `${recordId}:${field}`);
    }

    private secretKey(): Buffer {
        this.key ??= deriveAccountKey(String(this.config.get<string>('API_KEY') ?? ''));
        return this.key;
    }

    /**
     * Waits between reads of the selection when the database does not answer at start-up. The
     * environment account signed in without the database before this class existed: a database
     * that is a few seconds late must not keep it signed out until someone restarts the service.
     */
    retryDelaysMs: readonly number[] = [2_000, 5_000, 10_000, 15_000];

    /** the selection, read again while the database does not answer; throws after the last try */
    private async readSelection() {
        for (let i = 0; ; i++) {
            try {
                return await this.selection.findById(SELECTION_ID).lean().exec();
            } catch (e) {
                const wait = this.retryDelaysMs[i];
                if (wait === undefined) throw e;
                this.logger.warn(
                    `could not read the cTrader account selection (${errorMessage(e)}), trying again in ${wait / 1000} s`,
                );
                await new Promise((r) => setTimeout(r, wait));
            }
        }
    }

    private async resolve(): Promise<void> {
        try {
            const sel = await this.readSelection();
            if (!sel?.account) return; // the environment, as before: nothing is logged
            const doc = await this.accounts
                .findById(sel.account)
                .select('+accessTokenSealed +refreshTokenSealed +clientIdSealed +clientSecretSealed')
                .lean()
                .exec();
            if (!doc) {
                this.why =
                    'the cTrader account selected in the app no longer exists. Select an account under ' +
                    'Settings, cTrader account, then restart the service';
                return;
            }
            const id = String(doc._id);
            const application: ApplicationSource = doc.application === 'own' ? 'own' : 'server';
            this.account = {
                id,
                label: doc.label,
                mode: doc.mode,
                accountId: doc.accountId,
                tokens: doc.tokens,
                application,
            };
            if (application === 'own') {
                // tokens are issued to one application: the server's tokens cannot sign in under another
                if (doc.tokens !== 'own') {
                    this.why =
                        `the cTrader account "${doc.label}" has its own application but no tokens of its own, and the ` +
                        "server's tokens belong to the server's application. Enter its tokens under Settings, " +
                        'cTrader account, or select another account, then restart the service';
                    return;
                }
                try {
                    if (!doc.clientIdSealed || !doc.clientSecretSealed) throw new Error('no application on the record');
                    this.app = {
                        clientId: this.open(id, 'clientId', doc.clientIdSealed),
                        clientSecret: this.open(id, 'clientSecret', doc.clientSecretSealed),
                    };
                } catch {
                    // the reason is not echoed: it could only describe key material
                    this.why =
                        `the application saved with the cTrader account "${doc.label}" cannot be read (API_KEY was ` +
                        'changed after it was saved, or the record is damaged). Enter its application and tokens ' +
                        'again under Settings, cTrader account, or select another account, then restart the service';
                    return;
                }
            }
            if (doc.tokens === 'own') {
                try {
                    if (!doc.accessTokenSealed) throw new Error('no access token on the record');
                    this.pair = {
                        accessToken: this.open(id, 'access', doc.accessTokenSealed),
                        refreshToken: doc.refreshTokenSealed ? this.open(id, 'refresh', doc.refreshTokenSealed) : '',
                        expiresAt: doc.expiresAt ? new Date(doc.expiresAt).toISOString() : null,
                        refreshedAt: doc.refreshedAt ? new Date(doc.refreshedAt).toISOString() : null,
                    };
                } catch {
                    // the reason is not echoed: it could only describe key material
                    this.why =
                        `the tokens saved with the cTrader account "${doc.label}" cannot be read (API_KEY was ` +
                        'changed after they were saved, or the record is damaged). Enter its tokens again under ' +
                        'Settings, cTrader account, or select another account, then restart the service';
                    return;
                }
            }
            this.logger.log(
                `cTrader account from the app: "${doc.label}" (${doc.mode}, account ${doc.accountId}, ` +
                    `${doc.tokens === 'own' ? 'its own tokens' : "the server's tokens"}` +
                    `${application === 'own' ? ', its own application' : ''})`,
            );
        } catch (e) {
            this.account = null;
            this.pair = null;
            this.app = null;
            // the driver's message stays in the log: it can name hosts, and `blocked` is shown in the app
            this.logger.error(`could not read the cTrader account selection: ${errorMessage(e)}`);
            this.why =
                'the cTrader account selected in the app could not be read from the database. ' +
                'Restart the service once the database answers';
        } finally {
            this.done = true;
            if (this.why) this.logger.error(`Not signing in to cTrader: ${this.why}`);
        }
    }
}
