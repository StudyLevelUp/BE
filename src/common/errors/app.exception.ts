import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from './error-codes';

export interface AppExceptionBody {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

/**
 * The only exception type services throw on purpose. The global filter turns
 * it into `{ statusCode, error, code, message, details?, requestId }`.
 */
export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super({ code, message, details } satisfies AppExceptionBody, status);
  }

  static badRequest(code: ErrorCode, message: string, details?: unknown): AppException {
    return new AppException(HttpStatus.BAD_REQUEST, code, message, details);
  }

  static unauthorized(code: ErrorCode, message: string): AppException {
    return new AppException(HttpStatus.UNAUTHORIZED, code, message);
  }

  static forbidden(code: ErrorCode, message: string): AppException {
    return new AppException(HttpStatus.FORBIDDEN, code, message);
  }

  /** Also used for resources the caller may not see, so existence is not revealed. */
  static notFound(message = 'We could not find what you were looking for.'): AppException {
    return new AppException(HttpStatus.NOT_FOUND, ErrorCode.RESOURCE_NOT_FOUND, message);
  }

  static conflict(code: ErrorCode, message: string, details?: unknown): AppException {
    return new AppException(HttpStatus.CONFLICT, code, message, details);
  }

  static unprocessable(code: ErrorCode, message: string, details?: unknown): AppException {
    return new AppException(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);
  }

  static tooManyRequests(code: ErrorCode, message: string, details?: unknown): AppException {
    return new AppException(HttpStatus.TOO_MANY_REQUESTS, code, message, details);
  }
}
