import { Injectable } from '@nestjs/common';
import type { EnrolmentContext } from '../../common/authorization/auth-user';
import {
  ENROLLED_ACCESS_COURSE_STATUSES,
  studentVisibleLessonWhere,
} from '../../common/authorization/visibility';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto, toDtos } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import { EnrolmentStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import { NoteDto, type SaveNoteDto } from './dto/note.dto';

/** A pilot-sized cap so one lesson cannot collect unbounded notes. */
export const MAX_NOTES_PER_LESSON = 100;

const noteSelect = {
  id: true,
  lessonId: true,
  body: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.LessonNoteSelect;

/** Personal lesson notes (S-PLY-14). Only the author can see or change them. */
@Injectable()
export class NotesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(enrolment: EnrolmentContext, lessonId: bigint): Promise<NoteDto[]> {
    const notes = await this.prisma.lessonNote.findMany({
      where: { enrolmentId: enrolment.enrolmentId, lessonId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: noteSelect,
    });
    return toDtos(NoteDto, notes);
  }

  async create(enrolment: EnrolmentContext, lessonId: bigint, dto: SaveNoteDto): Promise<NoteDto> {
    const count = await this.prisma.lessonNote.count({
      where: { enrolmentId: enrolment.enrolmentId, lessonId },
    });
    if (count >= MAX_NOTES_PER_LESSON) {
      throw AppException.conflict(
        ErrorCode.CONFLICT,
        `A lesson can have up to ${MAX_NOTES_PER_LESSON} notes. Delete or combine some notes first.`,
      );
    }
    const note = await this.prisma.lessonNote.create({
      data: { enrolmentId: enrolment.enrolmentId, lessonId, body: dto.body },
      select: noteSelect,
    });
    return toDto(NoteDto, note);
  }

  async update(studentId: bigint, noteId: bigint, dto: SaveNoteDto): Promise<NoteDto> {
    await this.findOwnNote(studentId, noteId);
    const note = await this.prisma.lessonNote.update({
      where: { id: noteId },
      data: { body: dto.body },
      select: noteSelect,
    });
    return toDto(NoteDto, note);
  }

  async remove(studentId: bigint, noteId: bigint): Promise<void> {
    await this.findOwnNote(studentId, noteId);
    await this.prisma.lessonNote.delete({ where: { id: noteId } });
  }

  /** 404 unless the note belongs to the student, in a course they can still study. */
  private async findOwnNote(studentId: bigint, noteId: bigint): Promise<void> {
    const note = await this.prisma.lessonNote.findFirst({
      where: {
        id: noteId,
        enrolment: {
          studentId,
          status: EnrolmentStatus.ACTIVE,
          course: { status: { in: ENROLLED_ACCESS_COURSE_STATUSES } },
        },
        lesson: studentVisibleLessonWhere,
      },
      select: { id: true },
    });
    if (!note) throw AppException.notFound('We could not find that note.');
  }
}
