import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { ExposeId } from '../../../common/serialization/expose';
import { IsSafeText } from '../../../common/validation/validators';

export const NOTE_MAX_LENGTH = 5000;

/** Personal lesson note (S-PLY-14). Visible to its author only. */
export class NoteDto {
  @ExposeId() id!: bigint;
  @ExposeId() lessonId!: bigint;
  @ApiProperty() @Expose() body!: string;
  @ApiProperty() @Expose() createdAt!: Date;
  @ApiProperty() @Expose() updatedAt!: Date;
}

export class SaveNoteDto {
  @ApiProperty({ maxLength: NOTE_MAX_LENGTH, example: 'v = u + at: check the sign of a' })
  @IsSafeText(1, NOTE_MAX_LENGTH)
  body!: string;
}
