import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

/**
 * A BIGINT id: exposed, and documented as a decimal string (that is how the
 * JSON replacer in app.setup.ts writes bigint values).
 */
export const ExposeId = (description?: string) =>
  applyDecorators(ApiProperty({ type: String, example: '42', description }), Expose());

/** A nullable BIGINT id. */
export const ExposeNullableId = (description?: string) =>
  applyDecorators(
    ApiPropertyOptional({ type: String, example: '42', nullable: true, description }),
    Expose(),
  );

/**
 * A nested DTO (object or array). `@Type` is required: with
 * `excludeExtraneousValues`, a nested plain object would otherwise lose all
 * its fields.
 */
export const ExposeNested = (type: () => new () => object) => applyDecorators(Expose(), Type(type));
