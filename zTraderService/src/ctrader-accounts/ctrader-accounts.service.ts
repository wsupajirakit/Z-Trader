import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ACTOR_NOT_CONFIGURED, ActorBridgeService } from '../actor-bridge/actor-bridge.service';
import { demoContext } from '../common/demo/demo-context';
import { errorMessage } from '../common/utils/errors';
import { CtraderIdentityService } from '../ctrader/ctrader-identity.service';
import { CtraderTokenService } from '../ctrader/ctrader-token.service';
import { CtraderService, ENVIRONMENT_ACCOUNT_LABEL, type CtraderAccountStatus } from '../ctrader/ctrader.service';
import {
    CtraderAccount,
    CtraderAccountDocument,
    CtraderAccountSelection,
    CtraderAccountSelectionDocument,
    SELECTION_ID,
    type CtraderMode,
    type TokenSource,
} from '../ctrader/schemas/ctrader-account.schema';
import { GoldAutomateService } from '../gold/gold-automate.service';
import { GoldActivityService } from '../gold/records/gold-activity.service';
import { OrdersService } from '../orders/orders.service';
import {
    ENVIRONMENT_TARGET,
    LIVE_CONFIRMATION,
    type ActivateCtraderAccountDto,
    type CreateCtraderAccountDto,
    type UpdateCtraderAccountDto,
} from './dto/ctrader-accounts.dto';

/** a token as the app may show it: whether it is there, and its last four characters */
export interface TokenView {
    set: boolean;
    last4: string | null;
}

export interface SavedAccountView {
    id: string;
    label: string;
    mode: CtraderMode;
    accountId: number;
    /** 'own' = its own tokens · 'server' = the server's tokens */
    tokens: TokenSource;
    accessToken: TokenView;
    refreshToken: TokenView;
    /** false = its tokens no longer open (API_KEY was changed): they have to be entered again */
    readable: boolean;
    expiresAt: string | null;
    refreshedAt: string | null;
    createdAt: string | null;
    createdBy: string | null;
    /** the account the service signs in with at its next start */
    selected: boolean;
    /** the account this process started with */
    running: boolean;
}

export interface CtraderAccountsView {
    environment: {
        label: string;
        mode: CtraderMode;
        accountId: number | null;
        selected: boolean;
        running: boolean;
    };
    accounts: SavedAccountView[];
    /** "environment" or the id of a saved account */
    selected: string;
    /** the same for the account this process started with; null = not known (see signIn.held) */
    running: string | null;
    /** the selection differs from what runs: the service is signed out until it is restarted */
    restartRequired: boolean;
    signIn: CtraderAccountStatus;
}

export interface AccountAuditDetail {
    label: string;
    mode: string;
    accountId: number | null;
    /** which tokens it signs in with, in words (the audit log blanks any field named "token") */
    signsInWith: string;
}

type SealedDoc = Pick<
    CtraderAccount,
    | 'label'
    | 'mode'
    | 'accountId'
    | 'tokens'
    | 'accessTokenSealed'
    | 'refreshTokenSealed'
    | 'expiresAt'
    | 'refreshedAt'
    | 'createdBy'
> & { _id: Types.ObjectId; createdAt?: Date };

type Num = number | { toString(): string } | null | undefined;
const num = (v: Num) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));

const SEALED = '+accessTokenSealed +refreshTokenSealed';

/**
 * The cTrader accounts saved in the app, and which account the service signs in with.
 *
 * One account is selected at a time: the one the server's environment describes (the default, and
 * what runs when nothing was ever selected), or one saved here. A change of the selection is safe
 * by construction rather than by care:
 *
 *  - It is refused while the loop runs, while the Actor's strategy loop runs, and while the account
 *    in use still has a waiting order or a position the bot opened. What cannot be checked (the
 *    service is not signed in, the Actor does not answer) has to be accepted explicitly.
 *  - It signs the service out at once and takes effect at the next start. A running process keeps
 *    the state of one account in memory in a dozen places (CtraderIdentityService explains); a
 *    restart is the one reset that cannot miss any of it.
 *  - The loop stays off after the change until Start is pressed, whatever the environment says.
 *  - What is kept per account across restarts is keyed by account (ledger rows, order records, the
 *    saved loop state, the day's trade memory, the tokens), so nothing of one account is read as
 *    another's.
 *
 * No token leaves this class: a view carries "set" and the last four characters, messages and
 * audit details are built from labels and counts only.
 */
@Injectable()
export class CtraderAccountsService {
    private readonly logger = new Logger(CtraderAccountsService.name);

    constructor(
        @InjectModel(CtraderAccount.name) private readonly accounts: Model<CtraderAccountDocument>,
        @InjectModel(CtraderAccountSelection.name)
        private readonly selection: Model<CtraderAccountSelectionDocument>,
        private readonly identity: CtraderIdentityService,
        private readonly ctrader: CtraderService,
        private readonly tokens: CtraderTokenService,
        private readonly automate: GoldAutomateService,
        private readonly activity: GoldActivityService,
        private readonly orders: OrdersService,
        private readonly actor: ActorBridgeService,
    ) {}

    // ---------------- reads ----------------

    async list(): Promise<CtraderAccountsView> {
        const [docs, selectedId] = await Promise.all([
            this.accounts.find().select(SEALED).sort({ createdAt: 1, _id: 1 }).lean().exec() as Promise<SealedDoc[]>,
            this.selectedId(),
        ]);
        const running = this.runningKey();
        const env = this.identity.environment();
        const selected = selectedId ?? ENVIRONMENT_TARGET;
        return {
            environment: {
                label: ENVIRONMENT_ACCOUNT_LABEL,
                mode: env.mode,
                accountId: env.accountId,
                selected: selected === ENVIRONMENT_TARGET,
                running: running === ENVIRONMENT_TARGET,
            },
            accounts: docs.map((d) => this.view(d, selected, running)),
            selected,
            running,
            restartRequired: selected !== running,
            signIn: this.ctrader.accountStatus(),
        };
    }

    /** what the audit log may say about an account */
    async auditDetail(target: string): Promise<AccountAuditDetail | null> {
        if (target === ENVIRONMENT_TARGET) {
            const env = this.identity.environment();
            return {
                label: ENVIRONMENT_ACCOUNT_LABEL,
                mode: env.mode,
                accountId: env.accountId,
                signsInWith: 'the tokens of the server',
            };
        }
        if (!Types.ObjectId.isValid(target)) return null;
        const d = await this.accounts.findById(target).lean().exec();
        return d ? detailOf(d) : null;
    }

    // ---------------- changes (admin) ----------------

    async create(dto: CreateCtraderAccountDto, by: string): Promise<SavedAccountView> {
        demoContext.assertNotDemo('Saving a cTrader account');
        const own = this.checkedTokens(dto.label, dto.accessToken, dto.refreshToken);
        if (own) await this.assertChainIsFree(own, null);
        const id = new Types.ObjectId();
        try {
            await this.accounts.create({
                _id: id,
                label: dto.label,
                mode: dto.mode,
                accountId: dto.accountId,
                tokens: own ? 'own' : 'server',
                accessTokenSealed: own ? this.identity.seal(String(id), 'access', own.accessToken) : null,
                refreshTokenSealed: own?.refreshToken
                    ? this.identity.seal(String(id), 'refresh', own.refreshToken)
                    : null,
                createdBy: by,
            });
        } catch (e) {
            if ((e as { code?: number } | null)?.code === 11000) {
                throw new ConflictException(`A ${dto.mode} account with this account id is saved already`);
            }
            throw e;
        }
        this.logger.log(`cTrader account saved in the app: "${dto.label}" (${dto.mode}, account ${dto.accountId})`);
        return this.one(String(id));
    }

    async update(id: string, dto: UpdateCtraderAccountDto): Promise<SavedAccountView> {
        demoContext.assertNotDemo('Changing a cTrader account');
        const doc = (await this.accounts.findById(id).select(SEALED).lean().exec()) as SealedDoc | null;
        if (!doc) throw new NotFoundException('No such saved account');
        const label = dto.label ?? doc.label;
        const own = this.checkedTokens(label, dto.accessToken, dto.refreshToken);
        const runs = this.identity.saved?.id === id;
        if (own) {
            // the account this process started with keeps the kind of tokens it started with
            if (runs && doc.tokens !== 'own') {
                throw new ConflictException(
                    `"${doc.label}" is the account in use and signs in with the server's tokens: select another ` +
                        'account and restart before giving it tokens of its own',
                );
            }
            await this.assertChainIsFree(own, id);
        }
        const set: Record<string, unknown> = {};
        if (dto.label !== undefined) set.label = dto.label;
        if (own) {
            set.tokens = 'own';
            set.accessTokenSealed = this.identity.seal(id, 'access', own.accessToken);
            set.refreshTokenSealed = own.refreshToken ? this.identity.seal(id, 'refresh', own.refreshToken) : null;
            // a pair entered by hand: its expiry is not known until it has been renewed once
            set.expiresAt = null;
            set.refreshedAt = null;
        }
        if (!Object.keys(set).length) throw new BadRequestException('Nothing to change');
        await this.accounts.updateOne({ _id: doc._id }, { $set: set }).exec();
        if (runs) {
            // in force at once: the next sign-in (or the next heartbeat of a live session) uses the new pair
            if (own) this.identity.usePair({ ...own, expiresAt: null, refreshedAt: null });
            if (dto.label !== undefined) this.identity.renameRunning(dto.label);
        }
        this.logger.log(
            `cTrader account "${label}" changed in the app${own ? ': new tokens were entered' : ''}${dto.label !== undefined && dto.label !== doc.label ? `: renamed from "${doc.label}"` : ''}`,
        );
        return this.one(id);
    }

    async remove(id: string): Promise<{ removed: true; label: string }> {
        demoContext.assertNotDemo('Removing a cTrader account');
        const doc = await this.accounts.findById(id).lean().exec();
        if (!doc) throw new NotFoundException('No such saved account');
        if ((await this.selectedId()) === id) {
            throw new ConflictException(`"${doc.label}" is the selected account: select another account first`);
        }
        if (this.identity.saved?.id === id) {
            throw new ConflictException(
                `"${doc.label}" is the account this service started with: restart the service before removing it`,
            );
        }
        await this.accounts.deleteOne({ _id: doc._id }).exec();
        this.logger.log(`cTrader account "${doc.label}" removed from the app`);
        return { removed: true, label: doc.label };
    }

    /**
     * Selects the account the service signs in with. See the class comment for the rules; the
     * answer says whether anything changed and whether a restart is needed.
     */
    async activate(
        dto: ActivateCtraderAccountDto,
        by: string,
    ): Promise<CtraderAccountsView & { changed: boolean; unchecked: string[] }> {
        demoContext.assertNotDemo('Changing the cTrader account');
        const target = dto.target === ENVIRONMENT_TARGET ? null : dto.target;
        let label = ENVIRONMENT_ACCOUNT_LABEL;
        let mode: string = this.identity.environment().mode;
        if (target) {
            const doc = (await this.accounts.findById(target).select(SEALED).lean().exec()) as SealedDoc | null;
            if (!doc) throw new NotFoundException('No such saved account');
            if (doc.tokens === 'own' && !this.readable(doc)) {
                throw new ConflictException(
                    `The tokens saved with "${doc.label}" can no longer be read (API_KEY was changed after they were ` +
                        'saved): enter its tokens again first',
                );
            }
            // real money: the admin types the word, and the server checks it was typed
            if (doc.mode === 'LIVE' && dto.confirm !== LIVE_CONFIRMATION) {
                throw new BadRequestException(
                    `"${doc.label}" is a LIVE account (real money): type ${LIVE_CONFIRMATION} to confirm`,
                );
            }
            label = doc.label;
            mode = doc.mode;
        }
        if (target === (await this.selectedId())) return { ...(await this.list()), changed: false, unchecked: [] };

        // what the account in use must satisfy; a service already signed out for a switch has nothing running
        const unchecked = this.ctrader.signInHeld === null ? await this.assertSafeToLeave(by) : [];
        if (unchecked.length && dto.acknowledgeUnchecked !== true) {
            throw new ConflictException({
                statusCode: 409,
                error: 'Conflict',
                message: `Not checked: ${unchecked.join('; ')}. Confirm to change the account all the same.`,
                unchecked,
            });
        }

        await this.selection
            .updateOne(
                { _id: SELECTION_ID },
                { $set: { account: target ? new Types.ObjectId(target) : null, changedAt: new Date(), changedBy: by } },
                { upsert: true },
            )
            .exec();
        // the loop starts by hand only after a change of account, on this start and on the next
        this.automate.holdLoopForAccountSwitch();
        const back = (target ?? ENVIRONMENT_TARGET) === this.runningKey() && !this.identity.blocked;
        if (back) this.ctrader.releaseSignIn();
        else {
            this.ctrader.holdSignIn(
                `the cTrader account "${label}" (${mode}) was selected in the app: restart the service to sign in with it`,
            );
        }
        const line = back
            ? `cTrader account: "${label}" (${mode}) selected again, the account this service started with. It signs in again; the loop stays off until it is started`
            : `cTrader account: "${label}" (${mode}) selected by ${by}. The service is signed out and signs in with it after a restart; the loop stays off until it is started`;
        this.logger.warn(line);
        this.activity.push('warn', line);
        return { ...(await this.list()), changed: true, unchecked };
    }

    // ---------------- the rules ----------------

    /**
     * Throws when the account in use may not be left now; returns what could not be checked.
     * Positions: those the bot has an order record of. Waiting orders: every one, because the
     * broker does not always say which program placed an order.
     */
    private async assertSafeToLeave(by: string): Promise<string[]> {
        const unchecked: string[] = [];
        if (this.automate.isEnabled()) {
            throw new ConflictException('Stop the loop first: the account cannot be changed while the loop runs');
        }
        const actor = await this.actor.state(by);
        if (actor.available) {
            if (actor.isRunning) {
                throw new ConflictException(
                    "Stop the Actor's strategy loop first: it places its orders through this service, on whichever " +
                        'account is signed in',
                );
            }
        } else if (actor.reason !== ACTOR_NOT_CONFIGURED) {
            unchecked.push('the Actor does not answer, so it is not known whether its strategy loop runs');
        }
        if (!this.ctrader.isAuthorized) {
            unchecked.push(
                'the service is not signed in to the account in use, so its open positions and waiting orders were not read',
            );
            return unchecked;
        }
        let rec: { position?: Array<{ positionId?: Num }>; order?: Array<{ closingOrder?: boolean }> } | null;
        try {
            rec = await this.ctrader.getPositions();
        } catch (e) {
            this.logger.warn(`account change: the positions could not be read (${errorMessage(e)})`);
            unchecked.push('the account in use did not answer, so its open positions and waiting orders were not read');
            return unchecked;
        }
        const waiting = (rec?.order ?? []).filter((o) => !o.closingOrder).length;
        const ids = (rec?.position ?? []).map((p) => num(p.positionId)).filter((id) => id > 0);
        const recorded = new Set((await this.orders.findByPositionIds(ids)).map((o) => Number(o.positionId)));
        const positions = ids.filter((id) => recorded.has(id)).length;
        if (waiting || positions) {
            const parts = [
                positions ? `${positions} open position${positions === 1 ? '' : 's'} the bot opened` : '',
                waiting ? `${waiting} waiting order${waiting === 1 ? '' : 's'}` : '',
            ].filter(Boolean);
            throw new ConflictException(
                `The account in use still has ${parts.join(' and ')}. Close and cancel them first: once the ` +
                    'service signs out, nothing manages them',
            );
        }
        return unchecked;
    }

    /** the tokens of a request, checked; null = none given (the account uses the server's tokens) */
    private checkedTokens(
        label: string,
        accessToken?: string,
        refreshToken?: string,
    ): { accessToken: string; refreshToken: string } | null {
        if (!accessToken && !refreshToken) return null;
        if (!accessToken) throw new BadRequestException('A refresh token needs its access token');
        const pair = { accessToken, refreshToken: refreshToken ?? '' };
        // a label is shown in logs, messages and the audit log
        if (label.includes(pair.accessToken) || (pair.refreshToken && label.includes(pair.refreshToken))) {
            throw new BadRequestException('The label must not contain a token');
        }
        if (pair.refreshToken && pair.refreshToken === pair.accessToken) {
            throw new BadRequestException('The access token and the refresh token are two different values');
        }
        return pair;
    }

    /**
     * One token chain is kept in one place. A renewal replaces both tokens and kills the old refresh
     * token at the broker: two records of the same chain would break each other at the first
     * renewal. The server's own tokens are used by leaving the token fields empty.
     */
    private async assertChainIsFree(pair: { accessToken: string; refreshToken: string }, exceptId: string | null) {
        if (this.tokens.isServerToken(pair.accessToken) || this.tokens.isServerToken(pair.refreshToken)) {
            throw new BadRequestException(
                "These are the server's own tokens. Leave both token fields empty: the account then signs in " +
                    "with the server's tokens, which stay in one place and renew themselves once",
            );
        }
        const others = (await this.accounts.find({ tokens: 'own' }).select(SEALED).lean().exec()) as SealedDoc[];
        for (const o of others) {
            const id = String(o._id);
            if (id === exceptId) continue;
            const theirs = [
                this.opened(id, 'access', o.accessTokenSealed),
                this.opened(id, 'refresh', o.refreshTokenSealed),
            ];
            // the running account's pair may be newer in memory than on any record read a moment ago
            const live = this.identity.saved?.id === id ? this.identity.ownPair() : null;
            if (live) theirs.push(live.accessToken, live.refreshToken);
            const known = theirs.filter((t): t is string => !!t);
            if (known.includes(pair.accessToken) || (pair.refreshToken && known.includes(pair.refreshToken))) {
                throw new ConflictException(
                    `These tokens are saved with "${o.label}" already. One set of tokens can be kept with one ` +
                        'account only: a renewal replaces them, and the other copy would stop working',
                );
            }
        }
    }

    // ---------------- helpers ----------------

    private async selectedId(): Promise<string | null> {
        const sel = await this.selection.findById(SELECTION_ID).lean().exec();
        return sel?.account ? String(sel.account) : null;
    }

    /** "environment", the id of the saved account this process started with, or null when that is not known */
    private runningKey(): string | null {
        const saved = this.identity.saved;
        if (saved) return saved.id;
        return this.identity.blocked ? null : ENVIRONMENT_TARGET;
    }

    private async one(id: string): Promise<SavedAccountView> {
        const doc = (await this.accounts.findById(id).select(SEALED).lean().exec()) as SealedDoc | null;
        if (!doc) throw new NotFoundException('No such saved account');
        return this.view(doc, (await this.selectedId()) ?? ENVIRONMENT_TARGET, this.runningKey());
    }

    private opened(id: string, field: 'access' | 'refresh', sealed: string | null | undefined): string | null {
        if (!sealed) return null;
        try {
            return this.identity.open(id, field, sealed);
        } catch {
            return null;
        }
    }

    private readable(doc: SealedDoc): boolean {
        const id = String(doc._id);
        if (doc.tokens !== 'own') return true;
        if (!doc.accessTokenSealed || this.opened(id, 'access', doc.accessTokenSealed) === null) return false;
        return !doc.refreshTokenSealed || this.opened(id, 'refresh', doc.refreshTokenSealed) !== null;
    }

    private view(doc: SealedDoc, selected: string, running: string | null): SavedAccountView {
        const id = String(doc._id);
        const token = (field: 'access' | 'refresh', sealed: string | null | undefined): TokenView => {
            const plain = this.opened(id, field, sealed);
            return { set: !!sealed, last4: plain && plain.length >= 12 ? plain.slice(-4) : null };
        };
        const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
        return {
            id,
            label: doc.label,
            mode: doc.mode,
            accountId: doc.accountId,
            tokens: doc.tokens,
            accessToken: token('access', doc.accessTokenSealed),
            refreshToken: token('refresh', doc.refreshTokenSealed),
            readable: this.readable(doc),
            expiresAt: iso(doc.expiresAt),
            refreshedAt: iso(doc.refreshedAt),
            createdAt: iso(doc.createdAt),
            createdBy: doc.createdBy ?? null,
            selected: selected === id,
            running: running === id,
        };
    }
}

export function detailOf(d: { label: string; mode: string; accountId: number; tokens: string }): AccountAuditDetail {
    return {
        label: d.label,
        mode: d.mode,
        accountId: d.accountId,
        signsInWith: d.tokens === 'own' ? 'its own' : 'the tokens of the server',
    };
}
