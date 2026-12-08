import { ClassSerializerInterceptor, type ClassSerializerInterceptorOptions } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { plainToInstance, type ClassConstructor } from 'class-transformer';

/**
 * Serialization groups for @Expose({ groups }). Fields in a group are dropped
 * unless the route opts in with @SerializeOptions({ groups: [...] }).
 */
export const SerializationGroup = {
  /** Account owner: own email, phone and other contact details. */
  Owner: 'owner',
} as const;

const ALL_GROUPS = Object.values(SerializationGroup);

/**
 * Builds a response DTO from a database row or plain object. Only properties
 * marked @Expose() are copied, so password hashes, token hashes, private
 * documents and similar can never ride along by accident. Group-restricted
 * fields are filled here and then filtered per route by the global
 * ClassSerializerInterceptor (strategy `excludeAll`).
 */
export function toDto<T>(cls: ClassConstructor<T>, data: object): T {
  return plainToInstance(cls, data, { excludeExtraneousValues: true, groups: ALL_GROUPS });
}

export function toDtos<T>(cls: ClassConstructor<T>, data: readonly object[]): T[] {
  return data.map((item) => toDto(cls, item));
}

/** Prisma Decimal (or null) -> number (or null) for JSON responses. */
export function decimalToNumber(value: { toNumber(): number } | null | undefined): number | null {
  return value == null ? null : value.toNumber();
}

/**
 * Global serializer. `excludeAll` means a handler that returns a plain object
 * instead of a DTO instance sends `{}`, a loud failure in tests rather than
 * a silent data leak.
 */
export function createClassSerializerInterceptor(reflector: Reflector): ClassSerializerInterceptor {
  const options: ClassSerializerInterceptorOptions = { strategy: 'excludeAll' };
  return new ClassSerializerInterceptor(reflector, options);
}
