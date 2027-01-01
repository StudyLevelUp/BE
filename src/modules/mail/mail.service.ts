import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { maskEmail } from '../../common/utils/contact';
import type { AppConfig } from '../../config/app-config';
import type { AppConfigService } from '../../config/config.module';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Text that may appear in logs instead of the content (no secrets). */
  logSummary: string;
}

/** Outbound email. `send` rejects when the message was not accepted for delivery. */
export abstract class MailService {
  abstract send(message: MailMessage): Promise<void>;
}

const RESEND_URL = 'https://api.resend.com/emails';
const SEND_TIMEOUT_MS = 10_000;

/**
 * Sends through Resend's HTTPS API (MAIL_PROVIDER=resend). The `console`
 * provider writes the message to the log in development and refuses in
 * production, where the content would put codes and links into the logs.
 */
@Injectable()
export class DefaultMailService extends MailService {
  private readonly logger = new Logger('Mail');
  private readonly mail: AppConfig['mail'];
  private readonly isProduction: boolean;

  constructor(@Inject(ConfigService) config: AppConfigService) {
    super();
    this.mail = config.get('mail', { infer: true });
    this.isProduction = config.get('app', { infer: true }).isProduction;
    if (this.isProduction && this.mail.provider === 'console') {
      this.logger.warn('MAIL_PROVIDER=console in production: students cannot sign up by email.');
    }
  }

  async send(message: MailMessage): Promise<void> {
    if (this.mail.provider === 'resend') {
      await this.sendWithResend(message);
      return;
    }
    if (this.isProduction) throw new Error('Email delivery is not configured (MAIL_PROVIDER).');
    this.logger.log({ to: maskEmail(message.to), text: message.text }, '[DEV ONLY] Email');
  }

  private async sendWithResend(message: MailMessage): Promise<void> {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.mail.resendApiKey ?? ''}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.mail.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      const reason = (await res.text().catch(() => '')).slice(0, 300);
      throw new Error(`Resend answered ${res.status} for the ${message.logSummary}: ${reason}`);
    }
  }
}
