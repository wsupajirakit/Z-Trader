import { Body, Controller, Get, Logger, Post } from '@nestjs/common';
import { ApiKeyAuth } from '../common/auth/auth.decorators';
import { toHttpError } from '../gold/http/http-errors';
import { MachineAudited } from '../gold/http/machine-audit';
import { ApplyRiskProfileDto } from './risk-profiles.dto';
import { RiskProfilesService } from './risk-profiles.service';

/**
 * Risk profiles for the machine API (x-api-key): list them and apply one, so a server can be set
 * up without opening the dashboard. Applying is the same call the dashboard makes: the profile's
 * limits, AI, rules and selection are set, the marker is written, and the loop is not started.
 * Creating and editing saved profiles stays on the dashboard.
 */
@ApiKeyAuth()
@Controller('gold/risk-profiles')
export class RiskProfilesMachineController {
    private readonly logger = new Logger(RiskProfilesMachineController.name);

    constructor(private readonly profiles: RiskProfilesService) {}

    /** GET /gold/risk-profiles */
    @Get()
    list() {
        return this.profiles.list();
    }

    /** POST /gold/risk-profiles/apply { "id": "builtin:port100" } */
    @Post('apply')
    @MachineAudited('risk_profile.apply', 'id')
    async apply(@Body() body: ApplyRiskProfileDto) {
        try {
            return await this.profiles.apply(body.id);
        } catch (e) {
            throw toHttpError(e, this.logger, 'POST /gold/risk-profiles/apply');
        }
    }
}
