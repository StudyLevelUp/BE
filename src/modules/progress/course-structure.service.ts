import { Injectable } from '@nestjs/common';
import {
  studentVisibleLessonWhere,
  studentVisibleQuizWhere,
} from '../../common/authorization/visibility';
import type { Prisma } from '../../generated/prisma/client';
import { VideoStatus } from '../../generated/prisma/enums';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  syllabusSubunitLabelSelect,
  syllabusUnitLabel,
  syllabusUnitLabelSelect,
} from '../subjects/syllabus-labels';

export interface SyllabusLabel {
  id: number;
  code: string;
  titleSi: string;
  titleEn: string | null;
}

export interface StructureLesson {
  id: bigint;
  title: string;
  unitId: bigint;
  subunitId: bigint;
  isFreePreview: boolean;
  /** The lesson has a READY video. */
  hasVideo: boolean;
  /** Duration of the READY video, else null. */
  durationSeconds: number | null;
}

export interface StructureSubunit {
  id: bigint;
  title: string;
  syllabusSubunit: SyllabusLabel | null;
  lessons: StructureLesson[];
}

export interface StructureUnit {
  id: bigint;
  title: string;
  syllabusUnit: SyllabusLabel | null;
  subunits: StructureSubunit[];
}

export interface CourseQuizRow {
  id: bigint;
  title: string;
  isRequired: boolean;
  lessonId: bigint | null;
  questionCount: number;
}

const quizRowSelect = {
  id: true,
  title: true,
  isRequired: true,
  lessonId: true,
  _count: { select: { questions: { where: { archivedAt: null } } } },
} satisfies Prisma.QuizSelect;

/** Ready lessons in course order: unit, then subunit, then lesson position. */
export function flattenLessons(units: readonly StructureUnit[]): StructureLesson[] {
  return units.flatMap((unit) => unit.subunits.flatMap((subunit) => subunit.lessons));
}

/** Where-fragment: published quizzes of a course, at course level or on its ready lessons. */
export function courseQuizzesWhere(courseId: bigint): Prisma.QuizWhereInput {
  return {
    ...studentVisibleQuizWhere,
    OR: [
      { courseId },
      { lesson: { ...studentVisibleLessonWhere, subunit: { unit: { courseId } } } },
    ],
  };
}

/**
 * The course as an enrolled student sees it: ready lessons only, in order,
 * with the syllabus labels they inherit (DESIGN A9).
 */
@Injectable()
export class CourseStructureService {
  constructor(private readonly prisma: PrismaService) {}

  async loadUnits(courseId: bigint, db: PrismaTx = this.prisma): Promise<StructureUnit[]> {
    const units = await db.courseUnit.findMany({
      where: { courseId },
      orderBy: { position: 'asc' },
      select: {
        id: true,
        title: true,
        syllabusUnit: { select: syllabusUnitLabelSelect },
        subunits: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            title: true,
            syllabusSubunit: { select: syllabusSubunitLabelSelect },
            lessons: {
              where: studentVisibleLessonWhere,
              orderBy: { position: 'asc' },
              select: {
                id: true,
                title: true,
                isFreePreview: true,
                video: { select: { status: true, durationSeconds: true } },
              },
            },
          },
        },
      },
    });
    return units.map((unit) => ({
      id: unit.id,
      title: unit.title,
      syllabusUnit: syllabusUnitLabel(unit.syllabusUnit),
      subunits: unit.subunits.map((subunit) => ({
        id: subunit.id,
        title: subunit.title,
        syllabusSubunit: subunit.syllabusSubunit,
        lessons: subunit.lessons.map((lesson) => {
          const hasVideo = lesson.video?.status === VideoStatus.READY;
          return {
            id: lesson.id,
            title: lesson.title,
            unitId: unit.id,
            subunitId: subunit.id,
            isFreePreview: lesson.isFreePreview,
            hasVideo,
            durationSeconds: hasVideo ? (lesson.video?.durationSeconds ?? null) : null,
          };
        }),
      })),
    }));
  }

  /** Published quizzes of the course (course-level first, then by lesson order of creation). */
  async loadQuizzes(courseId: bigint, db: PrismaTx = this.prisma): Promise<CourseQuizRow[]> {
    const quizzes = await db.quiz.findMany({
      where: courseQuizzesWhere(courseId),
      orderBy: [{ lessonId: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
      select: quizRowSelect,
    });
    return quizzes.map(({ _count, ...quiz }) => ({ ...quiz, questionCount: _count.questions }));
  }
}
