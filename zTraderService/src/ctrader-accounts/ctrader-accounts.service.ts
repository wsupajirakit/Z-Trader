import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ACTOR_NOT_CONFIGURED, ActorBridgeService } from '../actor-bridge/actor-bridge.service';
import { demoContext } from '../common/demo/demo-context';
import { errorMessage } from '../common/utils/errors';
import {
    guide,
    next,
    probeGuide,
    probeRefusal,
    refusal,
    stepsLine,
    type ProbeContext,
} from '../ctrader/account-guidance';
import { PROBE_STEPS, runProbe, type ProbeStep, type ProbeTarget, type ProbeTrader } from '../ctrader/ctrader-probe';
import { CtraderIdentityService, type SealedField } from '../ctrader/ctrader-identity.service';
import { CtraderTokenService } from '../ctrader/ctrader-token.service';
import { CtraderService, ENVIRONMENT_ACCOUNT_LABEL, type CtraderAccountStatus } from '../ctrader/ctrader.service';
import {
    CtraderAccount,
    CtraderAccountDocument,
    CtraderAccountSelection,
    CtraderAccountSelectionDocument,
    SELECTION_ID,
    type ApplicationSource,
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
    /** 'server' = the application of the environment (APP_ID) · 'own' = the one saved with the account */
    application: ApplicationSource;
    /** of its own application: whether it is saved and the end of the client id; the secret only whether it is saved */
    clientId: TokenView;
    clientSecret: { set: boolean };
    /** false = its tokens or its application no longer open (API_KEY was changed): they have to be entered again */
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
    /** the application of the environment: whether APP_ID / APP_SECRET are set, and the end of APP_ID */
    serverApplication: { available: boolean; clientIdLast4: string | null };
    /** "environment" or the id of a saved account */
    selected: string;
    /** the same for the account this process started with; null = not known (see signIn.held) */
    running: string | null;
    /** the selection differs from what runs: the service is signed out until it is restarted */
    restartRequired: boolean;
    /** what is left to do while `restartRequired`, in order; empty otherwise */
    pendingSteps: string[];
    signIn: CtraderAccountStatus;
}

export interface AccountAuditDetail {
    label: string;
    mode: string;
    accountId: number | null;
    /** which tokens it signs in with, in words (the audit log blanks any field named "token") */
    signsInWith: string;
    /** which Open API application it signs in under, in words: never an id or a secret */
    application: string;
}

type SealedDoc = Pick<
    CtraderAccount,
    | 'label'
    | 'mode'
    | 'accountId'
    | 'tokens'
    | 'accessTokenSealed'
    | 'refreshTokenSealed'
    | 'application'
    | 'clientIdSealed'
    | 'clientSecretSealed'
    | 'expiresAt'
    | 'refreshedAt'
    | 'createdBy'
> & { _id: Types.ObjectId; createdAt?: Date };

type Num = number | { toString(): string } | null | undefined;
const num = (v: Num) => (typeof v === 'number' ? v : Number(v?.toString?.() ?? v ?? 0));

const SEALED = '+accessTokenSealed +refreshTokenSealed +clientIdSealed +clientSecretSealed';

/** the result of "Test connection": what was tried, what came back, and what to do when it failed */
export interface ConnectionTestResult {
    ok: boolean;
    /** the account id by its last four digits only */
    account: { label: string; mode: string; accountId: string | null };
    steps: ProbeStep[];
    trader?: ProbeTrader;
    error?: { code: string; step: string; message: string; steps: string[] };
    testedAt: string;
}

/** tests of one account in a minute */
export const TEST_RATE_PER_MIN = 6;

/** what is left to do after a change that worked, in order; empty = nothing */
export interface FollowUp {
    next: string[];
}

const applicationOf = (d: { application?: string | null }): ApplicationSource =>
    d.application === 'own' ? 'own' : 'server';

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
 * An account may sign in under its own cTrader Open API application (client id and secret, sealed
 * like the tokens) instead of the server's. The server's is the default and is never forced out.
 * Tokens are issued to one application, so an account with its own application has its own tokens,
 * and a change of application comes with the tokens of the new one. The application of the account
 * a process started with cannot be changed while that process runs.
 *
 * No token and no client secret leaves this class: a view carries "set" and the last four
 * characters (of a token or a client id), messages and audit details are built from labels and
 * counts only.
 */
@Injectable()
export class CtraderAccountsService implements OnApplicationBootstrap {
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

    /** a start-up at which the service does not sign in: said in the System log with what to do */
    onApplicationBootstrap() {
        const why = this.identity.blocked;
        if (!why) return;
        const steps = this.identity.blockedSteps;
        this.activity.push(
            'error',
            `The service is not signing in to cTrader: ${why}.${steps.length ? ` What to do: ${stepsLine(steps)}` : ''}`,
        );
    }

    // ---------------- reads ----------------

    async list(): Promise<CtraderAccountsView> {
        const [docs, selectedId] = await Promise.all([
            this.accounts.find().select(SEALED).sort({ createdAt: 1, _id: 1 }).lean().exec() as Promise<SealedDoc[]>,
            this.selectedId(),
        ]);
        const running = this.runningKey();
        const env = this.identity.environment();
        const selected = selectedId ?? ENVIRONMENT_TARGET;
        const picked = docs.find((d) => String(d._id) === selected);
        const selectedLabel = picked?.label ?? ENVIRONMENT_ACCOUNT_LABEL;
        const selectedMode = picked?.mode ?? env.mode;
        return {
            environment: {
                label: ENVIRONMENT_ACCOUNT_LABEL,
                mode: env.mode,
                accountId: env.accountId,
                selected: selected === ENVIRONMENT_TARGET,
                running: running === ENVIRONMENT_TARGET,
            },
            accounts: docs.map((d) => this.view(d, selected, running)),
            serverApplication: this.identity.serverApplication(),
            selected,
            running,
            restartRequired: selected !== running,
            pendingSteps: selected !== running ? next.afterSwitch(selectedLabel, selectedMode) : [],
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
                application: 'of the server',
            };
        }
        if (!Types.ObjectId.isValid(target)) return null;
        const d = await this.accounts.findById(target).lean().exec();
        return d ? detailOf(d) : null;
    }

    // ---------------- changes (admin) ----------------

    async create(dto: CreateCtraderAccountDto, by: string): Promise<SavedAccountView & FollowUp> {
        demoContext.assertNotDemo('Saving a cTrader account');
        const app = this.checkedApplication(dto.label, dto.clientId, dto.clientSecret);
        const own = this.checkedTokens(dto.label, dto.accessToken, dto.refreshToken);
        if (app) {
            if (!own) throw refusal(400, guide.ownApplicationNeedsOwnTokens());
        } else this.assertServerApplication();
        if (own) await this.assertChainIsFree(own, null, app?.clientId ?? null);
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
                // written only for an application of its own: a record without them uses the server's
                ...(app
                    ? {
                          application: 'own',
                          clientIdSealed: this.identity.seal(String(id), 'clientId', app.clientId),
                          clientSecretSealed: this.identity.seal(String(id), 'clientSecret', app.clientSecret),
                      }
                    : {}),
                createdBy: by,
            });
        } catch (e) {
            if ((e as { code?: number } | null)?.code === 11000) {
                throw refusal(409, guide.accountSavedAlready(dto.mode));
            }
            throw e;
        }
        this.logger.log(
            `cTrader account saved in the app: "${dto.label}" (${dto.mode}, account ${dto.accountId}${app ? ', its own application' : ''})`,
        );
        return { ...(await this.one(String(id))), next: next.afterAdd(dto.label, dto.mode === 'LIVE') };
    }

    async update(id: string, dto: UpdateCtraderAccountDto): Promise<SavedAccountView & FollowUp> {
        demoContext.assertNotDemo('Changing a cTrader account');
        const doc = (await this.accounts.findById(id).select(SEALED).lean().exec()) as SealedDoc | null;
        if (!doc) throw refusal(404, guide.notFound());
        const label = dto.label ?? doc.label;
        const runs = this.identity.saved?.id === id;
        // what the process holds of the account it started with cannot change under it. An account
        // that could not sign in at all (see CtraderIdentityService.blocked) holds nothing: it is
        // mended in place and read again at the restart
        const fixed = runs && !this.identity.blocked;
        const had = applicationOf(doc);

        // ---- the application it signs in under from now on ----
        if (dto.application === 'server' && (dto.clientId || dto.clientSecret)) {
            throw refusal(400, guide.serverApplicationHasNoFields());
        }
        const wants = dto.application ?? (dto.clientId ? 'own' : had);
        let app: { clientId: string; clientSecret: string } | null = null;
        // true = it is another application than before (the server's instead of its own, or another client id)
        let anotherApplication = wants !== had;
        if (wants === 'own') {
            const storedClientId = had === 'own' ? this.opened(id, 'clientId', doc.clientIdSealed) : null;
            if (dto.clientId || dto.clientSecret) {
                // a secret alone replaces the secret of the application it has
                const clientId = dto.clientId ?? storedClientId;
                if (!clientId) throw refusal(400, guide.applicationNeedsBoth());
                app = this.checkedApplication(label, clientId, dto.clientSecret);
                anotherApplication = had !== 'own' || clientId !== storedClientId;
            } else if (had !== 'own') {
                throw refusal(400, guide.applicationNeedsBoth());
            }
        } else if (dto.clientSecret) {
            throw refusal(400, guide.serverApplicationHasNoFields());
        }
        const applicationTouched = anotherApplication || app !== null;
        // fixed for the life of the process, like the account: the session, every reconnect and every
        // renewal of this process belong to the application it started with
        if (fixed && applicationTouched) throw refusal(409, guide.fixedWhileRunning(doc.label, 'application'));
        if (wants === 'server' && anotherApplication) this.assertServerApplication();

        // ---- its tokens ----
        if (dto.useServerTokens && (dto.accessToken || dto.refreshToken)) {
            throw refusal(400, guide.eitherServerTokensOrOwn());
        }
        const own = this.checkedTokens(label, dto.accessToken, dto.refreshToken);
        const tokens = own ? 'own' : dto.useServerTokens ? 'server' : doc.tokens;
        if (wants === 'own' && tokens !== 'own') throw refusal(400, guide.ownApplicationNeedsOwnTokens());
        // tokens are issued to one application: those it keeps would be another application's
        if (anotherApplication && tokens === 'own' && !own) {
            throw refusal(
                400,
                wants === 'own'
                    ? guide.newApplicationNeedsItsTokens(doc.label)
                    : guide.backToServerNeedsTokens(doc.label),
            );
        }
        // the account this process started with keeps the kind of tokens it started with
        if (fixed && tokens !== doc.tokens) {
            throw refusal(
                409,
                guide.fixedWhileRunning(
                    doc.label,
                    'tokens',
                    doc.tokens === 'own' ? 'its own tokens' : "the server's tokens",
                ),
            );
        }
        if (own) {
            const clientId =
                wants === 'own' ? (app?.clientId ?? this.opened(id, 'clientId', doc.clientIdSealed)) : null;
            await this.assertChainIsFree(own, id, clientId);
        }

        const set: Record<string, unknown> = {};
        const unset: Record<string, ''> = {};
        if (dto.label !== undefined) set.label = dto.label;
        if (app) {
            set.application = 'own';
            set.clientIdSealed = this.identity.seal(id, 'clientId', app.clientId);
            set.clientSecretSealed = this.identity.seal(id, 'clientSecret', app.clientSecret);
        } else if (wants === 'server' && had === 'own') {
            // back to a record as it is without an application of its own
            unset.application = '';
            unset.clientIdSealed = '';
            unset.clientSecretSealed = '';
        }
        if (own) {
            set.tokens = 'own';
            set.accessTokenSealed = this.identity.seal(id, 'access', own.accessToken);
            set.refreshTokenSealed = own.refreshToken ? this.identity.seal(id, 'refresh', own.refreshToken) : null;
            // a pair entered by hand: its expiry is not known until it has been renewed once
            set.expiresAt = null;
            set.refreshedAt = null;
        } else if (tokens === 'server' && doc.tokens === 'own') {
            set.tokens = 'server';
            set.accessTokenSealed = null;
            set.refreshTokenSealed = null;
            set.expiresAt = null;
            set.refreshedAt = null;
        }
        if (!Object.keys(set).length && !Object.keys(unset).length) throw refusal(400, guide.nothingToChange());
        await this.accounts
            .updateOne(
                { _id: doc._id },
                {
                    ...(Object.keys(set).length ? { $set: set } : {}),
                    ...(Object.keys(unset).length ? { $unset: unset } : {}),
                },
            )
            .exec();
        if (runs) {
            // in force at once: the next sign-in (or the next heartbeat of a live session) uses the new pair
            if (own && fixed) this.identity.usePair({ ...own, expiresAt: null, refreshedAt: null });
            if (dto.label !== undefined) this.identity.renameRunning(dto.label);
        }
        const what = [
            own ? 'new tokens were entered' : tokens !== doc.tokens ? "it signs in with the server's tokens" : '',
            anotherApplication
                ? wants === 'own'
                    ? 'it has its own application'
                    : "it uses the server's application"
                : app
                  ? 'the secret of its application was replaced'
                  : '',
            dto.label !== undefined && dto.label !== doc.label ? `renamed from "${doc.label}"` : '',
        ].filter(Boolean);
        this.logger.log(`cTrader account "${label}" changed in the app${what.length ? `: ${what.join(', ')}` : ''}`);
        // what is left to do: nothing, unless a restart is waiting for this account (it is read again then)
        const awaited = (runs && !fixed) || (!runs && (await this.selectedId()) === id);
        return { ...(await this.one(id)), next: awaited ? next.afterChangeOfSelected() : [] };
    }

    async remove(id: string): Promise<{ removed: true; label: string } & FollowUp> {
        demoContext.assertNotDemo('Removing a cTrader account');
        const doc = await this.accounts.findById(id).lean().exec();
        if (!doc) throw refusal(404, guide.notFound());
        if ((await this.selectedId()) === id) {
            throw refusal(409, guide.removeSelected(doc.label));
        }
        if (this.identity.saved?.id === id) throw refusal(409, guide.removeRunning(doc.label));
        await this.accounts.deleteOne({ _id: doc._id }).exec();
        this.logger.log(`cTrader account "${doc.label}" removed from the app`);
        return { removed: true, label: doc.label, next: [] };
    }

    /**
     * Selects the account the service signs in with. See the class comment for the rules; the
     * answer says whether anything changed and whether a restart is needed.
     */
    async activate(
        dto: ActivateCtraderAccountDto,
        by: string,
    ): Promise<CtraderAccountsView & FollowUp & { changed: boolean; unchecked: string[] }> {
        demoContext.assertNotDemo('Changing the cTrader account');
        const target = dto.target === ENVIRONMENT_TARGET ? null : dto.target;
        let label = ENVIRONMENT_ACCOUNT_LABEL;
        let mode: string = this.identity.environment().mode;
        if (target) {
            const doc = (await this.accounts.findById(target).select(SEALED).lean().exec()) as SealedDoc | null;
            if (!doc) throw refusal(404, guide.notFound());
            if (!this.readable(doc)) throw refusal(409, guide.unreadable(doc.label, applicationOf(doc) === 'own'));
            if (applicationOf(doc) === 'own' && doc.tokens !== 'own') {
                const g = guide.ownApplicationNeedsOwnTokens();
                throw refusal(409, {
                    message: `"${doc.label}": ${g.message}`,
                    steps: [`Settings, cTrader account: press "Change" on "${doc.label}".`, ...g.steps],
                });
            }
            if (applicationOf(doc) === 'server') this.assertServerApplication();
            // real money: the admin types the word, and the server checks it was typed
            if (doc.mode === 'LIVE' && dto.confirm !== LIVE_CONFIRMATION) {
                throw refusal(400, guide.liveNeedsTheWord(doc.label, LIVE_CONFIRMATION));
            }
            label = doc.label;
            mode = doc.mode;
        }
        if (target === (await this.selectedId())) {
            return { ...(await this.list()), changed: false, unchecked: [], next: [] };
        }

        // what the account in use must satisfy; a service already signed out for a switch has nothing running
        const unchecked = this.ctrader.signInHeld === null ? await this.assertSafeToLeave(by, label) : [];
        if (unchecked.length && dto.acknowledgeUnchecked !== true) {
            throw refusal(409, guide.notChecked(unchecked), { unchecked });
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
                next.afterSwitch(label, mode),
            );
        }
        const line = back
            ? `cTrader account: "${label}" (${mode}) selected again, the account this service started with. It signs in again; the loop stays off until it is started`
            : `cTrader account: "${label}" (${mode}) selected by ${by}. The service is signed out and signs in with it after a restart; the loop stays off until it is started`;
        this.logger.warn(line);
        this.activity.push('warn', line);
        return {
            ...(await this.list()),
            changed: true,
            unchecked,
            next: back ? next.afterSwitchBack() : next.afterSwitch(label, mode),
        };
    }

    // ---------------- "Test connection" ----------------

    private readonly testing = new Set<string>();
    private readonly tested = new Map<string, number[]>();
    /** the clock and the waits of a test, replaced by the tests */
    now: () => number = Date.now;
    testTimeouts: { stepTimeoutMs?: number; totalTimeoutMs?: number } = {};

    /**
     * Signs in to cTrader as the account on a socket of its own, reads, and closes (ctrader-probe.ts).
     * Nothing is changed and no token is renewed. One test of an account at a time, six in a minute.
     * The result carries no token, no secret, and the account id by its last four digits only.
     */
    async test(target: string): Promise<ConnectionTestResult> {
        const env = this.identity.environment();
        let label = ENVIRONMENT_ACCOUNT_LABEL;
        let mode: CtraderMode = env.mode;
        let accountId: number | null = env.accountId;
        let doc: SealedDoc | null = null;
        if (target !== ENVIRONMENT_TARGET) {
            doc = await this.accounts.findById(target).select(SEALED).lean().exec();
            if (!doc) throw refusal(404, guide.notFound());
            label = doc.label;
            mode = doc.mode;
            accountId = doc.accountId;
        }
        const ctx: ProbeContext = {
            label,
            mode,
            environment: !doc,
            ownApplication: !!doc && applicationOf(doc) === 'own',
            ownTokens: !!doc && doc.tokens === 'own',
        };
        if (this.testing.has(target)) throw refusal(409, probeRefusal.busy(label));
        const now = this.now();
        const recent = (this.tested.get(target) ?? []).filter((t) => now - t < 60_000);
        if (recent.length >= TEST_RATE_PER_MIN) {
            const wait = Math.max(1, Math.ceil((recent[0] + 60_000 - now) / 1000));
            throw refusal(429, probeRefusal.tooOften(label, wait), { retryAfterSec: wait });
        }
        this.tested.set(target, [...recent, now]);

        const shown = { label, mode, accountId: accountId ? maskedId(accountId) : null };
        const failed = (code: string, step: string, extra: Partial<ProbeContext> = {}, steps?: ProbeStep[]) => {
            const g = probeGuide(code, { ...ctx, ...extra });
            return {
                ok: false,
                account: shown,
                steps: steps ?? PROBE_STEPS.map((name) => ({ name, ok: null, ms: null, detail: null })),
                error: { code, step, message: g.message, steps: g.steps },
                testedAt: new Date(this.now()).toISOString(),
            } satisfies ConnectionTestResult;
        };

        // what it would sign in with: the same the service uses for this account
        const id = doc ? String(doc._id) : null;
        const runs = !!doc && this.identity.saved?.id === id && !this.identity.blocked;
        const runsEnvironment = !doc && !this.identity.saved && !this.identity.blocked;
        const application = ctx.ownApplication
            ? runs
                ? this.identity.ownApplication()
                : this.openedApplication(id!, doc!)
            : this.identity.serverApplicationCredentials();
        const accessToken = ctx.ownTokens
            ? runs
                ? (this.identity.ownPair()?.accessToken ?? '')
                : (this.opened(id!, 'access', doc!.accessTokenSealed) ?? '')
            : this.tokens.serverAccessToken();
        if (!accountId) return failed('NO_ACCOUNT_ID', 'connect');
        if (!application) return failed('NO_APPLICATION', 'application');
        if (!accessToken) return failed('NO_TOKEN', 'token');
        const to = this.ctrader.endpointFor(mode);
        if (!to) return failed('HOST_NOT_ALLOWED', 'connect');

        const probe: ProbeTarget = { mode, accountId, ...application, accessToken };
        this.testing.add(target);
        try {
            const res = await runProbe(probe, {
                host: to.host,
                port: to.port,
                scheme: to.scheme,
                allowLocal: to.local,
                ...this.testTimeouts,
                // the account the service is signed in to right now: a second sign-in to the same
                // account could end the session of the bot, so the test stops before it
                skipSession:
                    (runs || runsEnvironment) && this.ctrader.isAuthorized
                        ? 'not asked: the service is signed in to this account right now, and a second sign-in could end its session'
                        : null,
            });
            if (!res.ok && res.failure) {
                const f = res.failure;
                // the broker's own words, without anything that was sent to it
                let description = f.description;
                for (const sent of [accessToken, application.clientSecret, application.clientId, String(accountId)]) {
                    if (description && sent) description = description.split(sent).join('[hidden]');
                }
                return failed(f.code, f.step, { granted: f.granted, description }, res.steps);
            }
            return {
                ok: true,
                account: shown,
                steps: res.steps,
                ...(res.trader ? { trader: res.trader } : {}),
                testedAt: new Date(this.now()).toISOString(),
            };
        } finally {
            this.testing.delete(target);
        }
    }

    private openedApplication(id: string, doc: SealedDoc): { clientId: string; clientSecret: string } | null {
        const clientId = this.opened(id, 'clientId', doc.clientIdSealed);
        const clientSecret = this.opened(id, 'clientSecret', doc.clientSecretSealed);
        return clientId && clientSecret ? { clientId, clientSecret } : null;
    }

    // ---------------- the rules ----------------

    /**
     * Throws when the account in use may not be left now; returns what could not be checked.
     * Positions: those the bot has an order record of. Waiting orders: every one, because the
     * broker does not always say which program placed an order.
     */
    private async assertSafeToLeave(by: string, to: string): Promise<string[]> {
        const unchecked: string[] = [];
        if (this.automate.isEnabled()) throw refusal(409, guide.loopRuns(to));
        const actor = await this.actor.state(by);
        if (actor.available) {
            if (actor.isRunning) throw refusal(409, guide.actorLoopRuns(to));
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
            throw refusal(409, guide.accountNotFlat(to, parts.join(' and ')));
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
        if (!accessToken) throw refusal(400, guide.refreshNeedsAccess());
        const pair = { accessToken, refreshToken: refreshToken ?? '' };
        // a label is shown in logs, messages and the audit log
        if (label.includes(pair.accessToken) || (pair.refreshToken && label.includes(pair.refreshToken))) {
            throw refusal(400, guide.labelHoldsToken());
        }
        if (pair.refreshToken && pair.refreshToken === pair.accessToken) {
            throw refusal(400, guide.tokensAreTheSame());
        }
        return pair;
    }

    /** the application of a request, checked; null = none given (the account uses the server's application) */
    private checkedApplication(
        label: string,
        clientId?: string | null,
        clientSecret?: string,
    ): { clientId: string; clientSecret: string } | null {
        if (!clientId && !clientSecret) return null;
        if (!clientId || !clientSecret) throw refusal(400, guide.applicationNeedsBoth());
        if (label.includes(clientSecret)) throw refusal(400, guide.labelHoldsClientSecret());
        if (clientId === clientSecret) throw refusal(400, guide.applicationValuesAreTheSame());
        // one copy of the server's application, in one place: the environment
        if (this.identity.isServerApplication(clientId)) throw refusal(400, guide.isTheServersApplication());
        return { clientId, clientSecret };
    }

    /** throws when an account is to use the server's application and the server has none */
    private assertServerApplication(): void {
        if (!this.identity.serverApplication().available) throw refusal(400, guide.serverHasNoApplication());
    }

    /**
     * One token chain is kept in one place, and it belongs to one application. A renewal replaces
     * both tokens and kills the old refresh token at the broker: two records of the same chain
     * would break each other at the first renewal. The server's own tokens are used by leaving the
     * token fields empty, and only under the server's application. `clientId` = the account's own
     * application, null = the server's.
     */
    private async assertChainIsFree(
        pair: { accessToken: string; refreshToken: string },
        exceptId: string | null,
        clientId: string | null,
    ) {
        if (this.tokens.isServerToken(pair.accessToken) || this.tokens.isServerToken(pair.refreshToken)) {
            throw refusal(400, clientId ? guide.serverTokensUnderOwnApplication() : guide.serverTokensLeaveEmpty());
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
                const theirApplication =
                    applicationOf(o) === 'own' ? this.opened(id, 'clientId', o.clientIdSealed) : null;
                throw refusal(409, guide.tokensSavedElsewhere(o.label, theirApplication !== clientId));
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
        if (!doc) throw refusal(404, guide.notFound());
        return this.view(doc, (await this.selectedId()) ?? ENVIRONMENT_TARGET, this.runningKey());
    }

    private opened(id: string, field: SealedField, sealed: string | null | undefined): string | null {
        if (!sealed) return null;
        try {
            return this.identity.open(id, field, sealed);
        } catch {
            return null;
        }
    }

    private readable(doc: SealedDoc): boolean {
        const id = String(doc._id);
        if (applicationOf(doc) === 'own') {
            if (this.opened(id, 'clientId', doc.clientIdSealed) === null) return false;
            if (this.opened(id, 'clientSecret', doc.clientSecretSealed) === null) return false;
        }
        if (doc.tokens !== 'own') return true;
        if (!doc.accessTokenSealed || this.opened(id, 'access', doc.accessTokenSealed) === null) return false;
        return !doc.refreshTokenSealed || this.opened(id, 'refresh', doc.refreshTokenSealed) !== null;
    }

    private view(doc: SealedDoc, selected: string, running: string | null): SavedAccountView {
        const id = String(doc._id);
        const token = (field: SealedField, sealed: string | null | undefined): TokenView => {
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
            application: applicationOf(doc),
            clientId:
                applicationOf(doc) === 'own' ? token('clientId', doc.clientIdSealed) : { set: false, last4: null },
            // the secret: saved or not, and nothing of it
            clientSecret: { set: applicationOf(doc) === 'own' && !!doc.clientSecretSealed },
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

/** an account id by its last four digits: "•••4567" */
export function maskedId(accountId: number): string {
    return `•••${String(accountId).slice(-4)}`;
}

export function detailOf(d: {
    label: string;
    mode: string;
    accountId: number;
    tokens: string;
    application?: string | null;
}): AccountAuditDetail {
    return {
        label: d.label,
        mode: d.mode,
        accountId: d.accountId,
        signsInWith: d.tokens === 'own' ? 'its own' : 'the tokens of the server',
        application: d.application === 'own' ? 'its own' : 'of the server',
    };
}
