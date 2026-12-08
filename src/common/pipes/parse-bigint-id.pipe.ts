import { Injectable, PipeTransform, type ArgumentMetadata } from '@nestjs/common';
import { parseBigIntId, parseIntId } from '../utils/ids';

/**
 * Route params for BIGINT ids (every table except sessions and uploads, whose
 * UUID ids use ParseUUIDPipe). `@Param('courseId', ParseBigIntIdPipe) id: bigint`.
 */
@Injectable()
export class ParseBigIntIdPipe implements PipeTransform<string, bigint> {
  transform(value: string, metadata: ArgumentMetadata): bigint {
    return parseBigIntId(value, metadata.data ?? 'id');
  }
}

/** Route params for INTEGER/SMALLINT ids (subjects, districts, syllabus units). */
@Injectable()
export class ParseIntIdPipe implements PipeTransform<string, number> {
  transform(value: string, metadata: ArgumentMetadata): number {
    return parseIntId(value, metadata.data ?? 'id');
  }
}
