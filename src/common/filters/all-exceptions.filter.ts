import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Prisma } from '../../generated/prisma/client';
import type { AppExceptionBody } from '../errors/app.exception';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';
import { loggablePath } from '../logging/logger.config';

interface ErrorPayload {
  statusCode: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
}

const STATUS_CODES: Partial<Record<number, ErrorCode>> = {
  400: ErrorCode.BAD_REQUEST,
  401: ErrorCode.UNAUTHENTICATED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.CONFLICT,
  413: ErrorCode.PAYLOAD_TOO_LARGE,
  415: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
  429: ErrorCode.RATE_LIMITED,
  503: ErrorCode.SERVICE_UNAVAILABLE,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Constraint columns or index name, from classic (`meta.target`) or driver-adapter metadata. */
export function extractConstraintFields(meta: unknown): string[] {
  if (!isRecord(meta)) return [];
  const target = meta.target;
  if (Array.isArray(target)) return target.filter((t): t is string => typeof t === 'string');
  if (typeof target === 'string') return [target];
  const adapterError = meta.driverAdapterError;
  if (isRecord(adapterError) && isRecord(adapterError.cause)) {
    const constraint = adapterError.cause.constraint;
    if (isRecord(constraint)) {
      if (Array.isArray(constraint.fields)) {
        return constraint.fields.filter((f): f is string => typeof f === 'string');
      }
      if (typeof constraint.index === 'string') return [constraint.index];
    }
  }
  return [];
}

/** PostgreSQL SQLSTATE for errors Prisma passes through unmapped (P2010/P2039). */
function extractSqlState(meta: unknown): string | undefined {
  if (!isRecord(meta) || !isRecord(meta.driverAdapterError)) return undefined;
  const cause = meta.driverAdapterError.cause;
  return isRecord(cause) && typeof cause.originalCode === 'string' ? cause.originalCode : undefined;
}

/** Maps known Prisma errors to HTTP; returns undefined for real bugs (-> 500). */
export function mapPrismaError(
  error: Prisma.PrismaClientKnownRequestError,
  method: string,
): ErrorPayload | undefined {
  switch (error.code) {
    case 'P2002': {
      const fields = extractConstraintFields(error.meta);
      return {
        statusCode: HttpStatus.CONFLICT,
        code: ErrorCode.UNIQUE_CONSTRAINT_VIOLATION,
        message: 'This already exists.',
        details: { fields },
      };
    }
    case 'P2025':
      return {
        statusCode: HttpStatus.NOT_FOUND,
        code: ErrorCode.RESOURCE_NOT_FOUND,
        message: 'We could not find what you were looking for.',
      };
    case 'P2003':
      return method === 'DELETE'
        ? {
            statusCode: HttpStatus.CONFLICT,
            code: ErrorCode.FOREIGN_KEY_CONSTRAINT_VIOLATION,
            message: 'This item is still in use and cannot be deleted.',
          }
        : {
            statusCode: HttpStatus.BAD_REQUEST,
            code: ErrorCode.FOREIGN_KEY_CONSTRAINT_VIOLATION,
            message: 'Something this refers to does not exist.',
          };
    case 'P2011':
      return {
        statusCode: HttpStatus.BAD_REQUEST,
        code: ErrorCode.VALIDATION_FAILED,
        message: 'A required value is missing.',
      };
    case 'P2034':
      return {
        statusCode: HttpStatus.CONFLICT,
        code: ErrorCode.TRANSACTION_CONFLICT,
        message: 'Something changed at the same time. Please try again.',
      };
    case 'P2010':
    case 'P2039':
      if (extractSqlState(error.meta) === '23P01') {
        return {
          statusCode: HttpStatus.CONFLICT,
          code: ErrorCode.PERIOD_OVERLAP,
          message: 'This period overlaps another one for the same course.',
        };
      }
      if (extractSqlState(error.meta) === '23514') {
        return {
          statusCode: HttpStatus.BAD_REQUEST,
          code: ErrorCode.CHECK_CONSTRAINT_VIOLATION,
          message: 'Some values are not allowed.',
        };
      }
      return undefined;
    default:
      return undefined;
  }
}

/**
 * Global filter: every error leaves the API as
 * `{ statusCode, error, code, message, details?, requestId }`.
 * Internal details of unexpected errors are logged, never returned.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const payload = this.toPayload(exception, req.method);

    if (payload.statusCode >= 500) {
      this.logger.error(
        { err: exception, path: loggablePath(req.path), method: req.method },
        exception instanceof Error ? exception.message : 'Unhandled error',
      );
    }
    if (res.headersSent) return;

    const requestId = readRequestId(req, res);
    res.status(payload.statusCode).json({
      statusCode: payload.statusCode,
      error: httpStatusText(payload.statusCode),
      code: payload.code,
      message: payload.message,
      ...(payload.details === undefined ? {} : { details: payload.details }),
      requestId,
    });
  }

  private toPayload(exception: unknown, method: string): ErrorPayload {
    if (exception instanceof AppException) {
      return {
        statusCode: exception.getStatus(),
        code: exception.code,
        message: (exception.getResponse() as AppExceptionBody).message,
        details: exception.details,
      };
    }
    if (exception instanceof ThrottlerException) {
      return {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: ErrorCode.RATE_LIMITED,
        message: 'Too many requests. Please wait a moment and try again.',
      };
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      const mapped = mapPrismaError(exception, method);
      if (mapped) return mapped;
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const response = exception.getResponse();
      const message =
        typeof response === 'string'
          ? response
          : isRecord(response) && typeof response.message === 'string'
            ? response.message
            : exception.message;
      return {
        statusCode: status,
        code:
          STATUS_CODES[status] ??
          (status >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST),
        message: status >= 500 ? 'Something went wrong on our side. Please try again.' : message,
      };
    }
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ErrorCode.INTERNAL_ERROR,
      message: 'Something went wrong on our side. Please try again.',
    };
  }
}

function httpStatusText(status: number): string {
  const name = HttpStatus[status] as string | undefined;
  if (!name) return 'Error';
  return name
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** Request id assigned by pino-http (`req.id`), else the echoed header. */
function readRequestId(req: Request, res: Response): string {
  const id = (req as Request & { id?: unknown }).id;
  if (typeof id === 'string' || typeof id === 'number') return String(id);
  const header = res.getHeader('X-Request-Id');
  return typeof header === 'string' ? header : '';
}
