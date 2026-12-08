import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** The one error shape every endpoint returns. */
export class ErrorResponseDto {
  @ApiProperty({ example: 409 })
  statusCode!: number;

  @ApiProperty({ example: 'Conflict' })
  error!: string;

  @ApiProperty({ example: 'ENROLMENT_ALREADY_EXISTS', description: 'Stable machine-readable code' })
  code!: string;

  @ApiProperty({
    example: 'You are already enrolled in this course.',
    description: 'Plain-language message',
  })
  message!: string;

  @ApiPropertyOptional({ description: 'Field errors or extra context' })
  details?: unknown;

  @ApiProperty({ example: '3a5b4363-054d-4ddc-aa3c-568d55acb037' })
  requestId!: string;
}
