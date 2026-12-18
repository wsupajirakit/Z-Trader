import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CtraderIdentityService } from './ctrader-identity.service';
import { CtraderService } from './ctrader.service';
import { CtraderTokenService } from './ctrader-token.service';
import {
    CtraderAccount,
    CtraderAccountSchema,
    CtraderAccountSelection,
    CtraderAccountSelectionSchema,
} from './schemas/ctrader-account.schema';

const models = MongooseModule.forFeature([
    { name: CtraderAccount.name, schema: CtraderAccountSchema },
    { name: CtraderAccountSelection.name, schema: CtraderAccountSelectionSchema },
]);

@Module({
    imports: [models],
    providers: [CtraderIdentityService, CtraderTokenService, CtraderService],
    // the models go out too: ctrader-accounts (the Settings panel) manages the same two collections
    exports: [CtraderService, CtraderTokenService, CtraderIdentityService, models],
})
export class CtraderModule {}
