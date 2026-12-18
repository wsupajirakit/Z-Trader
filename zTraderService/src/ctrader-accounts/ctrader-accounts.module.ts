import { Module } from '@nestjs/common';
import { ActorBridgeModule } from '../actor-bridge/actor-bridge.module';
import { AuditModule } from '../audit/audit.module';
import { CtraderModule } from '../ctrader/ctrader.module';
import { GoldModule } from '../gold/gold.module';
import { OrdersModule } from '../orders/orders.module';
import { CtraderAccountsController } from './ctrader-accounts.controller';
import { CtraderAccountsService } from './ctrader-accounts.service';

/** Settings, cTrader account: the accounts saved in the app and the choice of the one in use */
@Module({
    imports: [CtraderModule, GoldModule, OrdersModule, ActorBridgeModule, AuditModule],
    controllers: [CtraderAccountsController],
    providers: [CtraderAccountsService],
})
export class CtraderAccountsModule {}
