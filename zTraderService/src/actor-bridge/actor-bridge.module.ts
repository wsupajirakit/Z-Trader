import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { ActorBridgeController } from './actor-bridge.controller';
import { ActorBridgeService } from './actor-bridge.service';

/** Session-authenticated proxy from the dashboard to zTraderActor's machine API (ACTOR_URL). */
@Module({
    imports: [AuditModule],
    controllers: [ActorBridgeController],
    providers: [ActorBridgeService],
    // ctrader-accounts asks whether the Actor's loop runs before the account is changed
    exports: [ActorBridgeService],
})
export class ActorBridgeModule {}
