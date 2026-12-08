import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { ExposeNested } from '../../common/serialization/expose';

export class IndicatorStatusDto {
  @ApiProperty({ enum: ['up', 'down'] }) @Expose() status!: string;
  @ApiPropertyOptional({ example: 3 }) @Expose() responseTimeMs?: number;
  @ApiPropertyOptional({ example: 'unreachable' }) @Expose() message?: string;
}

export class HealthDetailsDto {
  @ApiProperty({ type: IndicatorStatusDto })
  @ExposeNested(() => IndicatorStatusDto)
  database!: IndicatorStatusDto;
}

/**
 * Declared field by field like every response (the global serializer is
 * `excludeAll`). A failing check is a 503 in the standard error shape.
 */
export class HealthResponseDto {
  @ApiProperty({ enum: ['ok', 'error', 'shutting_down'] }) @Expose() status!: string;
  @ApiProperty({ type: HealthDetailsDto })
  @ExposeNested(() => HealthDetailsDto)
  details!: HealthDetailsDto;
}
