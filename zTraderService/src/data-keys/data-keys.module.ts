import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { GoldModule } from '../gold/gold.module';
import { TradesModule } from '../trades/trades.module';
import { DataKeysController } from './data-keys.controller';
import { DataKeysService } from './data-keys.service';
import { ResearchController } from './research.controller';
import { DataKey, DataKeySchema } from './schemas/data-key.schema';

/** read-only data keys (Settings, Data access keys) and the research routes they open */
@Module({
    imports: [
        MongooseModule.forFeature([{ name: DataKey.name, schema: DataKeySchema }]),
        AuditModule,
        GoldModule,
        TradesModule,
    ],
    controllers: [DataKeysController, ResearchController],
    providers: [DataKeysService],
    // the global AuthGuard asks it about every request that shows a data key
    exports: [DataKeysService],
})
export class DataKeysModule {}
