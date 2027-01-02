import { Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { Prisma } from '../../generated/prisma/client';
import { LessonVisibility } from '../../generated/prisma/enums';
import { activeQuizQuestionWhere } from '../../prisma/extensions/archivable-quiz-questions.extension';
import type { PrismaTx } from '../../prisma/prisma.client';
import { PrismaService } from '../../prisma/prisma.service';
import { slugBase, slugWithSuffix } from './course-slug';
import { CoursesService } from './courses.service';
import type { TutorCourseDto } from './dto/course.dto';

const TITLE_MAX = 150;
const COPY_SUFFIX = ' (copy)';
/** A large course is a few thousand rows; give the copy time. */
const DUPLICATE_TIMEOUT_MS = 60_000;

const quizCopySelect = {
  title: true,
  instructions: true,
  passMarkPercent: true,
  isRequired: true,
  shuffleQuestions: true,
  shuffleOptions: true,
  timeLimitSeconds: true,
  status: true,
  questions: {
    where: activeQuizQuestionWhere,
    orderBy: { position: 'asc' },
    select: {
      questionText: true,
      explanation: true,
      imageFileId: true,
      reviewLessonId: true,
      options: {
        orderBy: { position: 'asc' },
        select: { position: true, optionText: true, isCorrect: true, imageFileId: true },
      },
    },
  },
} satisfies Prisma.QuizSelect;

type QuizCopyRow = Prisma.QuizGetPayload<{ select: typeof quizCopySelect }>;

/**
 * T-CRS-07: duplicates a course as a new DRAFT in one transaction: details,
 * outcomes, units, subunits, lessons, attachments, past-paper questions and
 * quizzes (active questions only). Files are shared, not copied (images and
 * PDFs never change in place; deletion checks references, DESIGN A40).
 * Videos are not copied: the schema allows a video in one lesson only, so
 * lessons that had a video become DRAFT and need a new upload; chapters go
 * with their video, and past-paper chapter links are cleared. Questions
 * inside a video are copied; students see them once their times are checked.
 */
@Injectable()
export class CourseDuplicationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly courses: CoursesService,
  ) {}

  async duplicate(sourceId: bigint): Promise<TutorCourseDto> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const id = await this.prisma.$transaction((tx) => this.copy(tx, sourceId, attempt), {
          timeout: DUPLICATE_TIMEOUT_MS,
        });
        return this.courses.get(id);
      } catch (error) {
        const slugTaken =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002' &&
          JSON.stringify(error.meta ?? {}).includes('slug');
        if (!slugTaken) throw error;
      }
    }
    throw AppException.conflict(
      ErrorCode.CONFLICT,
      'Could not create a unique link for the copy. Try again.',
    );
  }

  private async copy(tx: PrismaTx, sourceId: bigint, attempt: number): Promise<bigint> {
    const source = await tx.course.findUniqueOrThrow({
      where: { id: sourceId },
      include: {
        subject: { select: { code: true } },
        learningOutcomes: { orderBy: { position: 'asc' } },
        units: {
          orderBy: { position: 'asc' },
          include: {
            subunits: {
              orderBy: { position: 'asc' },
              include: {
                lessons: {
                  orderBy: { position: 'asc' },
                  include: {
                    attachments: { orderBy: { position: 'asc' } },
                    pastPaperQuestions: { orderBy: { position: 'asc' } },
                    quizzes: { orderBy: { id: 'asc' }, select: quizCopySelect },
                    videoQuestions: {
                      orderBy: { startSeconds: 'asc' },
                      include: { options: { orderBy: { position: 'asc' } } },
                    },
                  },
                },
              },
            },
          },
        },
        quizzes: { orderBy: { id: 'asc' }, select: quizCopySelect },
      },
    });

    const title =
      source.title.length + COPY_SUFFIX.length <= TITLE_MAX
        ? `${source.title}${COPY_SUFFIX}`
        : `${source.title.slice(0, TITLE_MAX - COPY_SUFFIX.length)}${COPY_SUFFIX}`;
    const base = slugBase(title, source.subject.code);
    const course = await tx.course.create({
      data: {
        tutorId: source.tutorId,
        subjectId: source.subjectId,
        title,
        slug: attempt === 0 ? base : slugWithSuffix(base),
        shortDescription: source.shortDescription,
        fullDescription: source.fullDescription,
        targetExamYear: source.targetExamYear,
        targetStream: source.targetStream,
        medium: source.medium,
        thumbnailFileId: source.thumbnailFileId,
        questionDocumentFileId: source.questionDocumentFileId,
        ppqDisplayMode: source.ppqDisplayMode,
        ratingStats: { create: {} },
      },
      select: { id: true },
    });

    if (source.learningOutcomes.length > 0) {
      await tx.courseLearningOutcome.createMany({
        data: source.learningOutcomes.map((outcome) => ({
          courseId: course.id,
          position: outcome.position,
          outcomeText: outcome.outcomeText,
        })),
      });
    }

    const lessonIdMap = new Map<bigint, bigint>();
    const lessonQuizzes: { lessonId: bigint; quiz: QuizCopyRow }[] = [];
    for (const unit of source.units) {
      const newUnit = await tx.courseUnit.create({
        data: {
          courseId: course.id,
          syllabusUnitId: unit.syllabusUnitId,
          title: unit.title,
          position: unit.position,
        },
        select: { id: true },
      });
      for (const subunit of unit.subunits) {
        const newSubunit = await tx.courseSubunit.create({
          data: {
            unitId: newUnit.id,
            syllabusSubunitId: subunit.syllabusSubunitId,
            title: subunit.title,
            position: subunit.position,
          },
          select: { id: true },
        });
        for (const lesson of subunit.lessons) {
          const newLesson = await tx.lesson.create({
            data: {
              subunitId: newSubunit.id,
              title: lesson.title,
              description: lesson.description,
              position: lesson.position,
              visibility: lesson.videoId !== null ? LessonVisibility.DRAFT : lesson.visibility,
              isFreePreview: lesson.isFreePreview,
              ppqDisplayMode: lesson.ppqDisplayMode,
            },
            select: { id: true },
          });
          lessonIdMap.set(lesson.id, newLesson.id);
          if (lesson.attachments.length > 0) {
            await tx.lessonAttachment.createMany({
              data: lesson.attachments.map((attachment) => ({
                lessonId: newLesson.id,
                fileId: attachment.fileId,
                displayName: attachment.displayName,
                kind: attachment.kind,
                position: attachment.position,
              })),
            });
          }
          if (lesson.pastPaperQuestions.length > 0) {
            await tx.pastPaperQuestion.createMany({
              data: lesson.pastPaperQuestions.map((ppq) => ({
                lessonId: newLesson.id,
                paperYear: ppq.paperYear,
                questionNumber: ppq.questionNumber,
                syllabusSubunitId: ppq.syllabusSubunitId,
                questionText: ppq.questionText,
                imageFileId: ppq.imageFileId,
                position: ppq.position,
              })),
            });
          }
          // The copy has no video yet, so the tutor checks the times after uploading one.
          for (const question of lesson.videoQuestions) {
            await tx.videoQuestion.create({
              data: {
                lessonId: newLesson.id,
                startSeconds: question.startSeconds,
                questionText: question.questionText,
                explanation: question.explanation,
                options: {
                  create: question.options.map(({ position, optionText, isCorrect }) => ({
                    position,
                    optionText,
                    isCorrect,
                  })),
                },
              },
            });
          }
          for (const quiz of lesson.quizzes) lessonQuizzes.push({ lessonId: newLesson.id, quiz });
        }
      }
    }

    for (const quiz of source.quizzes) {
      await this.copyQuiz(tx, quiz, { courseId: course.id }, lessonIdMap);
    }
    for (const { lessonId, quiz } of lessonQuizzes) {
      await this.copyQuiz(tx, quiz, { lessonId }, lessonIdMap);
    }
    return course.id;
  }

  private async copyQuiz(
    tx: PrismaTx,
    quiz: QuizCopyRow,
    parent: { courseId: bigint } | { lessonId: bigint },
    lessonIdMap: ReadonlyMap<bigint, bigint>,
  ): Promise<void> {
    const newQuiz = await tx.quiz.create({
      data: {
        ...parent,
        title: quiz.title,
        instructions: quiz.instructions,
        passMarkPercent: quiz.passMarkPercent,
        isRequired: quiz.isRequired,
        shuffleQuestions: quiz.shuffleQuestions,
        shuffleOptions: quiz.shuffleOptions,
        timeLimitSeconds: quiz.timeLimitSeconds,
        status: quiz.status,
      },
      select: { id: true },
    });
    for (const [index, question] of quiz.questions.entries()) {
      const newQuestion = await tx.quizQuestion.create({
        data: {
          quizId: newQuiz.id,
          position: index + 1,
          questionText: question.questionText,
          explanation: question.explanation,
          imageFileId: question.imageFileId,
          reviewLessonId:
            question.reviewLessonId === null
              ? null
              : (lessonIdMap.get(question.reviewLessonId) ?? null),
        },
        select: { id: true },
      });
      await tx.quizOption.createMany({
        data: question.options.map((option) => ({ questionId: newQuestion.id, ...option })),
      });
    }
  }
}
