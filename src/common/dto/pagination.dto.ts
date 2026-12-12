import { applyDecorators, type Type as ClassType } from '@nestjs/common';
import {
  ApiExtraModels,
  ApiOkResponse,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

/** `?page=1&pageSize=20` (offset pagination). */
export class PageQueryDto {
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 10_000, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page = 1;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 20;

  get skip(): number {
    return (this.page - 1) * this.pageSize;
  }
}

/** `?cursor=<opaque>&limit=20` (keyset pagination for long, append-only lists). */
export class CursorQueryDto {
  @ApiPropertyOptional({ description: 'Opaque cursor from the previous page' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,200}$/)
  cursor?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class PageMetaDto {
  @ApiProperty() @Expose() page!: number;
  @ApiProperty() @Expose() pageSize!: number;
  @ApiProperty() @Expose() total!: number;
  @ApiProperty() @Expose() totalPages!: number;
}

export class CursorMetaDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Pass as `cursor` to get the next page; null at the end',
  })
  @Expose()
  nextCursor!: string | null;
}

/** `{ items, meta: { page, pageSize, total, totalPages } }` */
export class PageDto<T> {
  @Expose() items!: T[];
  @Expose() meta!: PageMetaDto;

  static of<T>(
    items: T[],
    query: Pick<PageQueryDto, 'page' | 'pageSize'>,
    total: number,
  ): PageDto<T> {
    const page = new PageDto<T>();
    page.items = items;
    page.meta = Object.assign(new PageMetaDto(), {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    });
    return page;
  }
}

/** `{ items, meta: { nextCursor } }` */
export class CursorPageDto<T> {
  @Expose() items!: T[];
  @Expose() meta!: CursorMetaDto;

  static of<T>(items: T[], nextCursor: string | null): CursorPageDto<T> {
    const page = new CursorPageDto<T>();
    page.items = items;
    page.meta = Object.assign(new CursorMetaDto(), { nextCursor });
    return page;
  }
}

/** Swagger: 200 with an offset page of `item`. */
export const ApiPageResponse = <T>(item: ClassType<T>, description?: string) =>
  applyDecorators(
    ApiExtraModels(PageMetaDto, item),
    ApiOkResponse({
      description,
      schema: {
        type: 'object',
        required: ['items', 'meta'],
        properties: {
          items: { type: 'array', items: { $ref: getSchemaPath(item) } },
          meta: { $ref: getSchemaPath(PageMetaDto) },
        },
      },
    }),
  );

/** Swagger: 200 with a cursor page of `item`. */
export const ApiCursorPageResponse = <T>(item: ClassType<T>, description?: string) =>
  applyDecorators(
    ApiExtraModels(CursorMetaDto, item),
    ApiOkResponse({
      description,
      schema: {
        type: 'object',
        required: ['items', 'meta'],
        properties: {
          items: { type: 'array', items: { $ref: getSchemaPath(item) } },
          meta: { $ref: getSchemaPath(CursorMetaDto) },
        },
      },
    }),
  );

/** Opaque keyset cursors: base64url of a JSON tuple. */
export function encodeCursor(values: (string | number)[]): string {
  return Buffer.from(JSON.stringify(values), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined): (string | number)[] | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    return Array.isArray(parsed) &&
      parsed.every((v) => typeof v === 'string' || typeof v === 'number')
      ? parsed
      : null;
  } catch {
    return null;
  }
}
