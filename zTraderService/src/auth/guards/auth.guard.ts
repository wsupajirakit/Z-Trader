import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { ALLOW_PENDING_PASSWORD, API_KEY_AUTH, DATA_KEY_AUTH, IS_PUBLIC } from '../../common/auth/auth.decorators';
import type { Principal } from '../../common/auth/principal';
import { safeEqual } from '../../common/utils/safe-equal';
import { DataKeysService, presentedDataKey } from '../../data-keys/data-keys.service';
import { AuthService } from '../auth.service';
import { readSessionToken, type SecureSetting } from '../session-cookie';

export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';

/**
 * Global and secure by default: every HTTP route needs a browser session unless it is marked
 * `@Public()` or `@ApiKeyAuth()`. The two schemes never stand in for each other, so a leaked API key
 * cannot drive the dashboard API, and a browser session cannot call the machine API.
 *
 * A third scheme, the read-only data key, opens the routes marked `@DataKeyAuth()` and nothing else:
 * shown to any other route it is refused before anything else is looked at.
 */
@Injectable()
export class AuthGuard implements CanActivate {
    constructor(
        private readonly reflector: Reflector,
        private readonly auth: AuthService,
        private readonly config: ConfigService,
        private readonly dataKeys: DataKeysService,
    ) {}

    async canActivate(ctx: ExecutionContext): Promise<boolean> {
        if (ctx.getType() !== 'http') return true; // socket.io authenticates in its own middleware
        const flag = (key: string) =>
            this.reflector.getAllAndOverride<boolean>(key, [ctx.getHandler(), ctx.getClass()]);
        const req = ctx.switchToHttp().getRequest<Request & { principal?: Principal }>();

        if (flag(DATA_KEY_AUTH)) {
            req.principal = await this.dataKeys.admit(req, ctx.switchToHttp().getResponse<Response>());
            return true;
        }
        // a data key anywhere else: refused, whatever else the request carries
        if (presentedDataKey(req)) await this.dataKeys.refuseElsewhere(req);

        if (flag(IS_PUBLIC)) return true;

        if (flag(API_KEY_AUTH)) {
            const expected = this.config.get<string>('API_KEY', '');
            const given = req.headers['x-api-key'];
            if (!expected || typeof given !== 'string' || !safeEqual(given, expected)) {
                throw new UnauthorizedException('Invalid API key');
            }
            req.principal = { kind: 'apiKey' };
            return true;
        }

        const token = readSessionToken(req, this.config.get<SecureSetting>('SESSION_COOKIE_SECURE', 'auto'));
        const principal = token ? await this.auth.principalFor(token) : null;
        if (!principal) throw new UnauthorizedException('Login required');
        if (principal.user.mustChangePassword && !flag(ALLOW_PENDING_PASSWORD)) {
            throw new ForbiddenException(PASSWORD_CHANGE_REQUIRED);
        }
        req.principal = principal;
        return true;
    }
}
