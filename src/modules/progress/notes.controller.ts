import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import { Permission } from '../../common/authorization/permission.enum';
import { CurrentEnrolment } from '../../common/decorators/current-enrolment.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { StudentEnrolledRoute, StudentRoute } from '../../common/decorators/route.decorators';
import { ErrorResponseDto } from '../../common/dto/error-response.dto';
import { ParseBigIntIdPipe } from '../../common/pipes/parse-bigint-id.pipe';
import { NoteDto, SaveNoteDto } from './dto/note.dto';
import { NotesService } from './notes.service';

@ApiTags('Student: notes')
@Controller('student')
export class NotesController {
  constructor(private readonly notes: NotesService) {}

  @Get('lessons/:lessonId/notes')
  @StudentEnrolledRoute('lesson', 'lessonId', Permission.NoteManageOwn)
  @ApiOperation({ summary: 'My notes on a lesson (S-PLY-14)' })
  @ApiOkResponse({ type: [NoteDto] })
  list(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
  ): Promise<NoteDto[]> {
    return this.notes.list(enrolment, lessonId);
  }

  @Post('lessons/:lessonId/notes')
  @StudentEnrolledRoute('lesson', 'lessonId', Permission.NoteManageOwn)
  @ApiOperation({ summary: 'Add a note to a lesson (S-PLY-14)' })
  @ApiCreatedResponse({ type: NoteDto })
  create(
    @CurrentEnrolment() enrolment: EnrolmentContext,
    @Param('lessonId', ParseBigIntIdPipe) lessonId: bigint,
    @Body() dto: SaveNoteDto,
  ): Promise<NoteDto> {
    return this.notes.create(enrolment, lessonId, dto);
  }

  @Patch('notes/:noteId')
  @StudentRoute(Permission.NoteManageOwn)
  @ApiOperation({ summary: 'Edit one of my notes (S-PLY-14)' })
  @ApiOkResponse({ type: NoteDto })
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  update(
    @CurrentUser('id') studentId: bigint,
    @Param('noteId', ParseBigIntIdPipe) noteId: bigint,
    @Body() dto: SaveNoteDto,
  ): Promise<NoteDto> {
    return this.notes.update(studentId, noteId, dto);
  }

  @Delete('notes/:noteId')
  @StudentRoute(Permission.NoteManageOwn)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete one of my notes (S-PLY-14)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ type: ErrorResponseDto })
  remove(
    @CurrentUser('id') studentId: bigint,
    @Param('noteId', ParseBigIntIdPipe) noteId: bigint,
  ): Promise<void> {
    return this.notes.remove(studentId, noteId);
  }
}
