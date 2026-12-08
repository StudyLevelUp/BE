import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  type RawBodyRequest,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { AppException } from '../../../common/errors/app.exception';
import { ErrorCode } from '../../../common/errors/error-codes';
import type { AppConfigService } from '../../../config/config.module';

export const SIGNATURE_HEADER = 'x-signature';
export const TIMESTAMP_HEADER = 'x-signature-timestamp';
/** Signed requests older or newer than this are refused (replay protection). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** `sha256=<hex>` of HMAC-SHA-256(secret, `${timestamp}.${rawBody}`). */
export function signWebhook(secret: string, timestamp: number, rawBody: Buffer | string): string {
  const mac = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
  return `sha256=${mac}`;
}

/** Pure check, unit-tested: right signature, fresh timestamp, constant-time compare. */
export function verifyWebhookSignature(
  secret: string,
  rawBody: Buffer,
  signature: string | undefined,
  timestampHeader: string | undefined,
  nowSeconds: number,
): boolean {
  if (!signature || !timestampHeader || !/^\d{1,12}$/.test(timestampHeader)) return false;
  const timestamp = Number(timestampHeader);
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(signWebhook(secret, timestamp, rawBody));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/**
 * Authenticates the video-processing webhook (`@Public` route): the body must
 * be signed with VIDEO_WEBHOOK_SECRET. Needs the raw request body
 * (`rawBody: true` in NestFactory.create), because re-serialised JSON would
 * not match the signature byte for byte.
 */
@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  private readonly secret: string;

  constructor(@Inject(ConfigService) config: AppConfigService) {
    this.secret = config.get('video', { infer: true }).webhookSecret;
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RawBodyRequest<Request>>();
    const signature = req.header(SIGNATURE_HEADER);
    const timestamp = req.header(TIMESTAMP_HEADER);
    const ok =
      req.rawBody !== undefined &&
      verifyWebhookSignature(
        this.secret,
        req.rawBody,
        signature,
        timestamp,
        Math.floor(Date.now() / 1000),
      );
    if (!ok) {
      throw AppException.unauthorized(
        ErrorCode.WEBHOOK_SIGNATURE_INVALID,
        'Invalid webhook signature.',
      );
    }
    return true;
  }
}
