import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, Matches } from 'class-validator';
import { AppException } from '../errors/app.exception';
import { ErrorCode } from '../errors/error-codes';

/**
 * `PUT …/order` body (T-STR-04, T-QUA-05, T-PPQ-04, quiz questions): every
 * item id of the list, in the new order. The service rewrites all positions
 * in one transaction.
 */
export class ReorderDto {
  @ApiProperty({ type: [String], example: ['12', '10', '11'], description: 'All ids, new order' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique()
  @Matches(/^[1-9][0-9]{0,18}$/, { each: true, message: 'Each id must be a positive number.' })
  orderedIds!: string[];
}

/**
 * The ordered ids as bigints, after checking they are exactly the current
 * item ids (no missing, extra or foreign ids). 400 otherwise.
 */
export function orderedIdsMatching(dto: ReorderDto, currentIds: readonly bigint[]): bigint[] {
  const ordered = dto.orderedIds.map((id) => BigInt(id));
  const current = new Set(currentIds);
  const sameSet = ordered.length === current.size && ordered.every((id) => current.has(id));
  if (!sameSet) {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'The list has changed since you loaded it. Refresh and try again.',
      [{ field: 'orderedIds', messages: ['Send every item id exactly once.'] }],
    );
  }
  return ordered;
}
