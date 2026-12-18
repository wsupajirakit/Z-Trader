import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { buildInfo } from './common/build-info';
import { CtraderService } from './ctrader/ctrader.service';

async function bootstrap() {
    const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
    configureApp(app);
    const config = app.get(ConfigService);
    const port = config.get<number>('PORT', 6500);
    await app.listen(port, '0.0.0.0');
    new Logger('Bootstrap').log(
        // the mode of the account it signs in with: an account saved in the app carries its own
        `zTrader ${buildInfo().label} ready on :${port} (${app.get(CtraderService).accountMode}, ${config.get('NODE_ENV')})`,
    );
}

void bootstrap();
