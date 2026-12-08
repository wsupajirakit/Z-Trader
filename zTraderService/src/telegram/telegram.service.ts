import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import axios from 'axios';
import { errorMessage } from '../common/utils/errors';
import { demoContext } from '../common/demo/demo-context';
import { CTRADER_TOKEN_EVENT, type CtraderTokenEvent } from '../ctrader/ctrader-token.service';

@Injectable()
export class TelegramService {
    private readonly logger = new Logger(TelegramService.name);
    private readonly botToken: string;
    private readonly chatId: string;

    private missingSaid = false;

    constructor(private configService: ConfigService) {
        this.botToken = this.configService.get<string>('TELEGRAM_BOT_TOKEN') || '';
        this.chatId = this.configService.get<string>('TELEGRAM_CHAT_ID') || '';
    }

    async notifyOrderSuccess(details: string) {
        await this.sendMessage(`✅ Order Executed Successfully!\n${details}`);
    }

    async notifyTP_SL(details: string) {
        await this.sendMessage(`🎯 TP/SL Hit!\n${details}`);
    }

    async notifyError(message: string) {
        await this.sendMessage(`⚠️ ${message}`);
    }

    /** a plain message: a summary, not an order and not an error */
    async notifyInfo(message: string) {
        await this.sendMessage(message);
    }

    /**
     * The cTrader access token was renewed, or a renewal failed. It arrives as an event because the
     * cTrader module must not depend on this one. The text never contains a token.
     */
    @OnEvent(CTRADER_TOKEN_EVENT)
    async onCtraderToken(e: CtraderTokenEvent) {
        // the message goes out as HTML: one bare < or & would make Telegram drop it
        const safe = e.message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        if (e.kind === 'refreshed') await this.sendMessage(safe);
        else await this.notifyError(safe);
    }

    private async sendMessage(text: string) {
        if (demoContext.active) return; // demo role: never notify the real chat
        if (!this.botToken || !this.chatId) {
            // said once: it used to be a line for every notification, 140 of them in a day's log
            if (!this.missingSaid) {
                this.missingSaid = true;
                this.logger.warn(
                    'Telegram is not configured (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID): no notification is sent. This is said once.',
                );
            }
            return;
        }

        try {
            const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
            this.logger.log(`Sending Telegram message: ${text.replace(/\n/g, ' ')}`);
            await axios.post(url, {
                chat_id: this.chatId,
                text: text,
                parse_mode: 'HTML',
            });
            this.logger.debug('Telegram message sent successfully');
        } catch (error) {
            this.logger.error(
                'Failed to send Telegram notification',
                axios.isAxiosError(error) ? (error.response?.data ?? error.message) : errorMessage(error),
            );
        }
    }
}
