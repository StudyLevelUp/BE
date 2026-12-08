import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { maskPhone } from '../../../common/utils/contact';
import type { AppConfigService } from '../../../config/config.module';

export interface SmsMessage {
  /** E.164 Sri Lankan mobile, e.g. +94771234567. */
  to: string;
  body: string;
  /** Text that may appear in logs instead of `body` (no secrets). */
  logSummary: string;
}

/**
 * Outbound SMS. Bind a real gateway (Dialog, Mobitel, Notify.lk, Twilio, …)
 * by providing another implementation for this token in AuthModule.
 */
export abstract class SmsService {
  abstract send(message: SmsMessage): Promise<void>;
}

/**
 * Development stand-in: writes the message to the log. The body (which holds
 * the reset code) is logged only outside production; in production only the
 * masked number and summary are logged, so mobile password reset needs a
 * real gateway before launch.
 */
@Injectable()
export class ConsoleSmsService extends SmsService {
  private readonly logger = new Logger('Sms');
  private readonly isProduction: boolean;

  constructor(@Inject(ConfigService) config: AppConfigService) {
    super();
    this.isProduction = config.get('app', { infer: true }).isProduction;
    if (this.isProduction) {
      this.logger.warn('SMS_PROVIDER=console in production: SMS messages are not delivered.');
    }
  }

  send(message: SmsMessage): Promise<void> {
    const to = maskPhone(message.to);
    if (this.isProduction) {
      this.logger.warn({ to, summary: message.logSummary }, 'SMS not delivered (console provider)');
    } else {
      this.logger.log({ to, body: message.body }, '[DEV ONLY] SMS');
    }
    return Promise.resolve();
  }
}
