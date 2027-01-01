import type { MailMessage } from '../../../src/modules/mail/mail.service';
import type { GoogleIdentity } from '../../../src/modules/auth/signup/google-identity.service';
import { AppException } from '../../../src/common/errors/app.exception';
import { ErrorCode } from '../../../src/common/errors/error-codes';

/** Keeps the emails instead of sending them. */
export class Outbox {
  readonly sent: MailMessage[] = [];
  failing = false;

  send(message: MailMessage): Promise<void> {
    if (this.failing) return Promise.reject(new Error('Mail service is down'));
    this.sent.push(message);
    return Promise.resolve();
  }

  to(email: string): MailMessage[] {
    return this.sent.filter((message) => message.to === email);
  }

  /** The 6-digit code in the newest email to this address. */
  codeFor(email: string): string {
    const code = /\b\d{6}\b/.exec(this.to(email).at(-1)?.text ?? '')?.[0];
    if (!code) throw new Error('No code was sent');
    return code;
  }
}

/** Stands in for Google: a credential is valid when a test registered it. */
export class FakeGoogle {
  readonly accounts = new Map<string, GoogleIdentity>();

  verify(credential: string): Promise<GoogleIdentity> {
    const identity = this.accounts.get(credential);
    return identity
      ? Promise.resolve(identity)
      : Promise.reject(AppException.unauthorized(ErrorCode.AUTH_GOOGLE_FAILED, 'Not valid.'));
  }
}
