import { Module } from '@nestjs/common';
import { CtraderService } from './ctrader.service';
import { CtraderTokenService } from './ctrader-token.service';

@Module({
    providers: [CtraderTokenService, CtraderService],
    exports: [CtraderService, CtraderTokenService],
})
export class CtraderModule {}
