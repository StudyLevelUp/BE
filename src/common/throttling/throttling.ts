import { createHash } from 'node:crypto';
import { ExecutionContext, SetMetadata } from '@nestjs/common';
import { seconds, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { Request } from 'express';
import type { AppConfig } from '../../config/app-config';
import { REFRESH_COOKIE_NAMES } from '../../modules/auth/auth.constants';

export const THROTTLER_DEFAULT = 'default';
/** Credentials, resets, refresh: 5/min per IP + account identifier. */
export const THROTTLER_AUTH = 'auth';
/** Same routes: 300/min per IP, so cycling identifiers cannot bypass the limit.
 *  Wide, because the apps pass log ins and refreshes on from their own address
 *  while they live on another site than the API: many students then share one IP. */
export const THROTTLER_AUTH_IP = 'auth-ip';
/** Player progress heartbeats. */
export const THROTTLER_HEARTBEAT = 'heartbeat';
/** Backstop per IP for every route, sized for a school lab behind one NAT address. */
export const THROTTLER_IP_CEILING = 'ip-ceiling';

const AUTH_RATE_LIMIT_KEY = 'throttle:auth';
const HEARTBEAT_RATE_LIMIT_KEY = 'throttle:heartbeat';

/** Opt a route into the strict auth throttlers. */
export const AuthRateLimit = (): MethodDecorator => SetMetadata(AUTH_RATE_LIMIT_KEY, true);

/** Opt a route into the heartbeat throttler. */
export const HeartbeatRateLimit = (): MethodDecorator =>
  SetMetadata(HEARTBEAT_RATE_LIMIT_KEY, true);

const hasMetadata = (context: ExecutionContext, key: string): boolean =>
  Reflect.getMetadata(key, context.getHandler()) === true;

const shortHash = (value: string): string =>
  createHash('sha256').update(value).digest('base64url').slice(0, 22);

function bodyString(body: unknown, key: string): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * The account (or token) an auth request is about, hashed so no email or
 * phone number sits in throttler storage. Undefined when it names nobody,
 * such as a refresh without a cookie: there is nothing to guess there, and
 * strangers behind one IP must not use up each other's budget.
 */
function authSubject(req: Request): string | undefined {
  const body: unknown = req.body;
  const identifier =
    bodyString(body, 'identifier') ??
    bodyString(body, 'email') ??
    bodyString(body, 'mobile') ??
    bodyString(body, 'token') ??
    bodyString(body, 'refreshToken') ??
    bodyString(body, 'signupToken') ??
    bodyString(body, 'credential');
  if (identifier) return shortHash(identifier.trim().toLowerCase());
  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  const refreshCookie = Object.values(REFRESH_COOKIE_NAMES)
    .map((name) => cookies?.[name])
    .find((value) => value !== undefined && value.length > 0);
  if (refreshCookie) return shortHash(refreshCookie);
  const authorization = req.headers.authorization;
  return authorization ? shortHash(authorization) : undefined;
}

const clientIp = (req: Request): string => req.ip ?? req.socket.remoteAddress ?? 'unknown';

/** @nestjs/throttler passes the request as `Record<string, any>`; it is Express's Request. */
const asRequest = (req: Record<string, unknown>): Request => req as unknown as Request;

/**
 * Default tracker. ThrottlerGuard runs before authentication, so `req.user`
 * is not available yet; a signed-in client is identified by a hash of its
 * bearer token instead. Only anonymous traffic is keyed by IP, so a school
 * lab behind one NAT address does not share a single budget.
 */
function clientTracker(raw: Record<string, unknown>): string {
  const req = asRequest(raw);
  const authorization = req.headers.authorization;
  return authorization ? `t:${shortHash(authorization)}` : `ip:${clientIp(req)}`;
}

export function buildThrottlerOptions(throttle: AppConfig['throttle']): ThrottlerModuleOptions {
  return {
    throttlers: [
      { name: THROTTLER_DEFAULT, ttl: seconds(throttle.ttlSeconds), limit: throttle.limit },
      {
        name: THROTTLER_AUTH,
        ttl: seconds(60),
        limit: 5,
        skipIf: (context) =>
          !hasMetadata(context, AUTH_RATE_LIMIT_KEY) ||
          authSubject(context.switchToHttp().getRequest<Request>()) === undefined,
        getTracker: (raw: Record<string, unknown>) => {
          const req = asRequest(raw);
          return `${clientIp(req)}|${authSubject(req) ?? ''}`;
        },
      },
      {
        name: THROTTLER_AUTH_IP,
        ttl: seconds(60),
        limit: 300,
        skipIf: (context) => !hasMetadata(context, AUTH_RATE_LIMIT_KEY),
        getTracker: (raw: Record<string, unknown>) => clientIp(asRequest(raw)),
      },
      {
        // Stops clients from escaping their bucket by rotating fake bearer tokens.
        name: THROTTLER_IP_CEILING,
        ttl: seconds(60),
        limit: Math.max(throttle.limit * 10, 600),
        getTracker: (raw: Record<string, unknown>) => clientIp(asRequest(raw)),
      },
      {
        name: THROTTLER_HEARTBEAT,
        ttl: seconds(60),
        limit: 30,
        skipIf: (context) => !hasMetadata(context, HEARTBEAT_RATE_LIMIT_KEY),
      },
    ],
    getTracker: clientTracker,
    errorMessage: 'Too many requests. Please wait a moment and try again.',
  };
}
