import { Injectable } from '@nestjs/common';
import {
  studentStudyableCourseWhere,
  studentVisibleLessonWhere,
  studentVisibleQuizWhere,
} from '../../common/authorization/visibility';
import { PageDto, type PageQueryDto } from '../../common/dto/pagination.dto';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { toDto, toDtos } from '../../common/serialization/serialization';
import type { Prisma } from '../../generated/prisma/client';
import { EnrolmentStatus } from '../../generated/prisma/enums';
import { PrismaService } from '../../prisma/prisma.service';
import {
  type CreateFeedbackDto,
  type CreateProblemReportDto,
  FeedbackReceiptDto,
  ProblemReportDto,
} from './dto/report.dto';

const reportSelect = {
  id: true,
  lessonId: true,
  quizQuestionId: true,
  ppqId: true,
  category: true,
  description: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
} satisfies Prisma.ProblemReportSelect;

type ReportRow = Prisma.ProblemReportGetPayload<{ select: typeof reportSelect }>;

const toReportDto = (row: ReportRow) => ({ ...row, pastPaperQuestionId: row.ppqId });

/**
 * Problem reports (S-RAT-05) and pilot feedback (S-RAT-06). Reports go to
 * the tutor's insights and the back office (Phase 6); nothing is e-mailed.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async createReport(studentId: bigint, dto: CreateProblemReportDto): Promise<ProblemReportDto> {
    const targets = [dto.lessonId, dto.quizQuestionId, dto.pastPaperQuestionId].filter(
      (id) => id !== undefined,
    );
    if (targets.length !== 1) {
      throw AppException.badRequest(
        ErrorCode.REPORT_TARGET_INVALID,
        'Report one thing at a time: a lesson, a quiz question or a past-paper question.',
      );
    }
    const data: Prisma.ProblemReportUncheckedCreateInput = {
      reporterId: studentId,
      category: dto.category,
      description: dto.description,
    };
    if (dto.lessonId) data.lessonId = await this.accessibleLesson(studentId, BigInt(dto.lessonId));
    if (dto.quizQuestionId) {
      data.quizQuestionId = await this.accessibleQuizQuestion(
        studentId,
        BigInt(dto.quizQuestionId),
      );
    }
    if (dto.pastPaperQuestionId) {
      data.ppqId = await this.accessiblePastPaperQuestion(
        studentId,
        BigInt(dto.pastPaperQuestionId),
      );
    }
    const report = await this.prisma.problemReport.create({ data, select: reportSelect });
    return toDto(ProblemReportDto, toReportDto(report));
  }

  /** My reports and their status, newest first. */
  async listMine(studentId: bigint, query: PageQueryDto): Promise<PageDto<ProblemReportDto>> {
    const where = { reporterId: studentId } satisfies Prisma.ProblemReportWhereInput;
    const [total, rows] = await Promise.all([
      this.prisma.problemReport.count({ where }),
      this.prisma.problemReport.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.pageSize,
        select: reportSelect,
      }),
    ]);
    return PageDto.of(toDtos(ProblemReportDto, rows.map(toReportDto)), query, total);
  }

  async createFeedback(userId: bigint, dto: CreateFeedbackDto): Promise<FeedbackReceiptDto> {
    const feedback = await this.prisma.platformFeedback.create({
      data: {
        userId,
        rating: dto.rating ?? null,
        message: dto.message,
        pageContext: dto.pageContext ?? null,
      },
      select: { id: true, createdAt: true },
    });
    return toDto(FeedbackReceiptDto, feedback);
  }

  private async accessibleLesson(studentId: bigint, lessonId: bigint): Promise<bigint> {
    const lesson = await this.prisma.lesson.findFirst({
      where: {
        id: lessonId,
        ...studentVisibleLessonWhere,
        subunit: { unit: { course: studentStudyableCourseWhere(studentId) } },
      },
      select: { id: true },
    });
    if (!lesson) throw AppException.notFound('We could not find that lesson.');
    return lesson.id;
  }

  /**
   * A question of a published quiz in a course I study, or (even if since
   * removed by the tutor) one I answered in an attempt.
   */
  private async accessibleQuizQuestion(studentId: bigint, questionId: bigint): Promise<bigint> {
    const studyable = studentStudyableCourseWhere(studentId);
    const question = await this.prisma.quizQuestion.findFirst({
      where: {
        id: questionId,
        archivedAt: undefined, // include archived; access is decided below
        OR: [
          {
            archivedAt: null,
            quiz: {
              ...studentVisibleQuizWhere,
              OR: [
                { course: studyable },
                {
                  lesson: {
                    ...studentVisibleLessonWhere,
                    subunit: { unit: { course: studyable } },
                  },
                },
              ],
            },
          },
          {
            answers: {
              some: { attempt: { enrolment: { studentId, status: EnrolmentStatus.ACTIVE } } },
            },
          },
        ],
      },
      select: { id: true },
    });
    if (!question) throw AppException.notFound('We could not find that question.');
    return question.id;
  }

  private async accessiblePastPaperQuestion(studentId: bigint, ppqId: bigint): Promise<bigint> {
    const ppq = await this.prisma.pastPaperQuestion.findFirst({
      where: {
        id: ppqId,
        lesson: {
          ...studentVisibleLessonWhere,
          subunit: { unit: { course: studentStudyableCourseWhere(studentId) } },
        },
      },
      select: { id: true },
    });
    if (!ppq) throw AppException.notFound('We could not find that past-paper question.');
    return ppq.id;
  }
}
