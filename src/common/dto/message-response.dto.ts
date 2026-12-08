import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';

/** Generic acknowledgement for commands with no resource to return. */
export class MessageResponseDto {
  @ApiProperty({ example: 'If an account exists, we have sent reset instructions.' })
  @Expose()
  message!: string;

  static of(message: string): MessageResponseDto {
    return Object.assign(new MessageResponseDto(), { message });
  }
}
