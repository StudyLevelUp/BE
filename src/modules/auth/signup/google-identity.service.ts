import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import { normalizeEmail } from '../../../common/utils/contact';
import type { AppConfigService } from '../../../config/config.module';

export interface GoogleIdentity {
  /** Google's permanent id of the account; the email can change, this cannot. */
  sub: string;
  email: string;
  name: string | null;
}

/** Checks the ID token the "Continue with Google" button gives the browser. */
@Injectable()
export class GoogleIdentityService {
  private readonly logger = new Logger(GoogleIdentityService.name);
  private readonly clientId: string | undefined;
  private readonly client = new OAuth2Client();

  constructor(@Inject(ConfigService) config: AppConfigService) {
    this.clientId = config.get('googleClientId', { infer: true });
  }

  async verify(credential: string): Promise<GoogleIdentity> {
    if (!this.clientId) {
      throw new AppException(
        HttpStatus.SERVICE_UNAVAILABLE,
        ErrorCode.SERVICE_UNAVAILABLE,
        'Signing in with Google is not available right now.',
      );
    }
    // Verifies the signature, the issuer, the expiry and that the token is for us.
    const ticket = await this.client
      .verifyIdToken({ idToken: credential, audience: this.clientId })
      .catch((error: unknown) => {
        this.logger.warn({ err: error }, 'Google ID token rejected');
        return null;
      });
    const payload = ticket?.getPayload();
    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      throw AppException.unauthorized(
        ErrorCode.AUTH_GOOGLE_FAILED,
        'We could not sign you in with Google. Please try again.',
      );
    }
    return {
      sub: payload.sub,
      email: normalizeEmail(payload.email),
      name: payload.name ?? null,
    };
  }
}
