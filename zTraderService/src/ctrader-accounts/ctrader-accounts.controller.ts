import { Body, Controller, Delete, Get, HttpCode, Logger, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { CurrentSession, RequireRole } from '../common/auth/auth.decorators';
import type { SessionPrincipal } from '../common/auth/principal';
import { clientIp } from '../common/http/client-info';
import { errorMessage } from '../common/utils/errors';
import { toHttpError } from '../gold/http/http-errors';
import { CtraderAccountsService, type AccountAuditDetail } from './ctrader-accounts.service';
import {
    ActivateCtraderAccountDto,
    CreateCtraderAccountDto,
    CtraderAccountIdParam,
    CtraderTestTargetParam,
    UpdateCtraderAccountDto,
} from './dto/ctrader-accounts.dto';

/**
 * Settings, cTrader account: the accounts saved in the app and which one the service signs in with.
 * Reading needs operator and never carries a token; every change needs admin and is written to the
 * audit log with who did it. The audit detail is built here from the label, mode and account id:
 * the request body (which holds tokens) is never passed on.
 */
@Controller('api/ctrader-accounts')
export class CtraderAccountsController {
    private readonly logger = new Logger(CtraderAccountsController.name);

    constructor(
        private readonly accounts: CtraderAccountsService,
        private readonly audit: AuditService,
    ) {}

    @Get()
    @RequireRole('operator')
    list() {
        return this.accounts.list();
    }

    @Post()
    @RequireRole('admin')
    create(@CurrentSession() s: SessionPrincipal, @Req() req: Request, @Body() body: CreateCtraderAccountDto) {
        const label = auditLabel(body);
        const detail: AccountAuditDetail = {
            label,
            mode: body.mode,
            accountId: body.accountId,
            signsInWith: body.accessToken ? 'its own' : 'the tokens of the server',
            application: body.clientId || body.clientSecret ? 'its own' : 'of the server',
        };
        return this.act(s, req, 'ctrader_account.create', label, detail, () =>
            this.accounts.create(body, s.user.username),
        );
    }

    @Patch(':id')
    @RequireRole('admin')
    async update(
        @CurrentSession() s: SessionPrincipal,
        @Req() req: Request,
        @Param() { id }: CtraderAccountIdParam,
        @Body() body: UpdateCtraderAccountDto,
    ) {
        const before = await this.accounts.auditDetail(id);
        const detail = {
            ...(before ?? { label: id }),
            ...(body.label !== undefined ? { renamedTo: auditLabel(body) } : {}),
            // "entered", never the values
            ...(body.accessToken ? { credentials: 'replaced' } : {}),
            ...(body.useServerTokens ? { credentials: 'those of the server from now on' } : {}),
            ...(body.application || body.clientId || body.clientSecret
                ? {
                      applicationChange:
                          body.application === 'server'
                              ? 'that of the server from now on'
                              : body.clientId
                                ? 'its own, entered'
                                : body.clientSecret
                                  ? 'its secret entered again'
                                  : 'its own',
                  }
                : {}),
        };
        return this.act(s, req, 'ctrader_account.update', before?.label ?? id, detail, () =>
            this.accounts.update(id, body),
        );
    }

    @Delete(':id')
    @RequireRole('admin')
    async remove(@CurrentSession() s: SessionPrincipal, @Req() req: Request, @Param() { id }: CtraderAccountIdParam) {
        const before = await this.accounts.auditDetail(id);
        return this.act(s, req, 'ctrader_account.remove', before?.label ?? id, before ?? { label: id }, () =>
            this.accounts.remove(id),
        );
    }

    /**
     * "Test connection": signs in as the account on a socket of its own, reads and closes. It
     * changes nothing, so an operator may press it. `:id` = "environment" or a saved account.
     */
    @Post(':id/test')
    @HttpCode(200)
    @RequireRole('operator')
    async test(@CurrentSession() s: SessionPrincipal, @Req() req: Request, @Param() { id }: CtraderTestTargetParam) {
        const base = { actor: s.user, action: 'ctrader_account.test', ip: clientIp(req) };
        try {
            const result = await this.accounts.test(id);
            // the result only: which step failed and the code, never what was sent
            await this.audit.record({
                ...base,
                target: result.account.label,
                success: result.ok,
                detail: {
                    mode: result.account.mode,
                    ok: result.ok,
                    ...(result.error ? { failedAt: result.error.step, code: result.error.code } : {}),
                },
            });
            return result;
        } catch (e) {
            await this.audit.record({ ...base, target: id, success: false, detail: { error: errorMessage(e) } });
            throw toHttpError(e, this.logger, 'ctrader_account.test');
        }
    }

    /** selects the account the service signs in with; a LIVE account needs `confirm: "LIVE"` */
    @Post('activate')
    @HttpCode(200)
    @RequireRole('admin')
    async activate(
        @CurrentSession() s: SessionPrincipal,
        @Req() req: Request,
        @Body() body: ActivateCtraderAccountDto,
    ) {
        const to = await this.accounts.auditDetail(body.target);
        const detail = {
            ...(to ?? { label: body.target }),
            confirmedLive: body.confirm === 'LIVE',
            acknowledgedUnchecked: body.acknowledgeUnchecked === true,
        };
        const result = await this.act(s, req, 'ctrader_account.activate', to?.label ?? body.target, detail, () =>
            this.accounts.activate(body, s.user.username),
        );
        return result;
    }

    /** runs a change and records it in the audit log either way (the pattern of DashboardController.act) */
    private async act<T>(
        s: SessionPrincipal,
        req: Request,
        action: string,
        target: string | null,
        detail: object,
        fn: () => Promise<T>,
    ): Promise<T> {
        const base = { actor: s.user, action, target, ip: clientIp(req), detail: { ...detail } };
        try {
            const result = await fn();
            await this.audit.record({ ...base, success: true });
            return result;
        } catch (e) {
            await this.audit.record({ ...base, success: false, detail: { ...detail, error: errorMessage(e) } });
            throw toHttpError(e, this.logger, action);
        }
    }
}

/**
 * The label of a request as the audit log may keep it. A label typed with a token or a client
 * secret in it is refused by the service, but the refused attempt is audited too: its label is
 * then withheld, so that what was mistyped into the wrong field is not written down.
 */
function auditLabel(body: {
    label?: string;
    accessToken?: string;
    refreshToken?: string;
    clientSecret?: string;
}): string {
    const label = body.label ?? '';
    const secrets = [body.accessToken, body.refreshToken, body.clientSecret].filter((v): v is string => !!v);
    return secrets.some((v) => label.includes(v)) ? '[withheld: it held a credential]' : label;
}
