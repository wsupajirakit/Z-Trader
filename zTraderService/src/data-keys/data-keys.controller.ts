import { Body, Controller, Delete, Get, Logger, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import { CurrentSession, RequireRole } from '../common/auth/auth.decorators';
import type { SessionPrincipal } from '../common/auth/principal';
import { clientIp } from '../common/http/client-info';
import { errorMessage } from '../common/utils/errors';
import { toHttpError } from '../gold/http/http-errors';
import { DataKeysService } from './data-keys.service';
import { CreateDataKeyDto, DataKeyIdParam } from './dto/data-keys.dto';

/**
 * Settings, Data access keys (admin): the read-only keys the research routes accept. Creating one
 * answers with the key once; nothing else ever carries it. Every change is in the audit log, with
 * the key's id and label and never the key.
 */
@Controller('api/data-keys')
@RequireRole('admin')
export class DataKeysController {
    private readonly logger = new Logger(DataKeysController.name);

    constructor(
        private readonly keys: DataKeysService,
        private readonly audit: AuditService,
    ) {}

    @Get()
    list() {
        return this.keys.list();
    }

    @Post()
    async create(@CurrentSession() s: SessionPrincipal, @Req() req: Request, @Body() body: CreateDataKeyDto) {
        const base = { actor: s.user, action: 'data_key.create', target: body.label, ip: clientIp(req) };
        try {
            const made = await this.keys.create(body.label, body.expiresInDays, s.user.username);
            await this.audit.record({ ...base, success: true, detail: { id: made.id, expiresAt: made.expiresAt } });
            return made;
        } catch (e) {
            await this.audit.record({ ...base, success: false, detail: { error: errorMessage(e) } });
            throw toHttpError(e, this.logger, 'data_key.create');
        }
    }

    /** revokes the key: it stops working at once and stays in the list as revoked */
    @Delete(':id')
    async revoke(@CurrentSession() s: SessionPrincipal, @Req() req: Request, @Param() { id }: DataKeyIdParam) {
        const base = { actor: s.user, action: 'data_key.revoke', ip: clientIp(req) };
        try {
            const view = await this.keys.revoke(id, s.user.username);
            await this.audit.record({ ...base, target: view.label, success: true, detail: { id } });
            return view;
        } catch (e) {
            await this.audit.record({ ...base, target: id, success: false, detail: { id, error: errorMessage(e) } });
            throw toHttpError(e, this.logger, 'data_key.revoke');
        }
    }
}
