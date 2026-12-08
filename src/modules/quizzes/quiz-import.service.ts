import { Injectable } from '@nestjs/common';
import { parse } from 'csv-parse/sync';
import { AppException } from '../../common/errors/app.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { NO_CONTROL_CHARS } from '../../common/validation/validators';
import { toDto } from '../../common/serialization/serialization';
import { PrismaService } from '../../prisma/prisma.service';
import {
  EXPLANATION_MAX,
  OPTION_TEXT_MAX,
  QUESTION_TEXT_MAX,
  QuizImportResultDto,
} from './dto/tutor-quiz.dto';
import { QuizBuilderService } from './quiz-builder.service';
import { MAX_OPTIONS, MIN_OPTIONS } from './quiz-rules';

export const QUIZ_CSV_MAX_BYTES = 1_048_576;
export const QUIZ_CSV_MAX_ROWS = 200;
export const QUIZ_CSV_FIELD = 'file';

const OPTION_COLUMNS = ['option_1', 'option_2', 'option_3', 'option_4', 'option_5'] as const;
export const QUIZ_CSV_COLUMNS = [
  'question',
  ...OPTION_COLUMNS,
  'correct',
  'explanation',
  'review_lesson_id',
] as const;
const REQUIRED_COLUMNS = ['question', 'option_1', 'option_2', 'correct'] as const;

/** One CSV problem; `row` is the line in the file (header = 1). */
export interface CsvRowError {
  row: number;
  column?: string;
  message: string;
}

export interface ParsedCsvQuestion {
  row: number;
  questionText: string;
  explanation: string | null;
  reviewLessonId: bigint | null;
  options: { optionText: string; isCorrect: boolean }[];
}

const clean = (value: string | undefined): string => (value ?? '').trim();

function checkText(
  errors: CsvRowError[],
  row: number,
  column: string,
  value: string,
  max: number,
): void {
  if (value.length > max) {
    errors.push({ row, column, message: `Too long (at most ${max} characters).` });
  } else if (!NO_CONTROL_CHARS.test(value)) {
    errors.push({ row, column, message: 'Contains characters that are not allowed.' });
  }
}

/**
 * Parses and validates a quiz CSV (pure, unit-tested). Columns:
 * `question, option_1..option_5, correct, explanation, review_lesson_id`;
 * `correct` is the option number (1-5) or letter (A-E). Text may contain
 * LaTeX and Sinhala; the file must be UTF-8 (a BOM is fine).
 */
export function parseQuizCsv(input: Buffer | string): {
  questions: ParsedCsvQuestion[];
  errors: CsvRowError[];
} {
  let records: Record<string, string>[];
  try {
    records = parse<Record<string, string>>(input, {
      bom: true,
      columns: (header: string[]) => header.map((name) => name.trim().toLowerCase()),
      skip_empty_lines: true,
      relax_column_count: true,
      trim: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unreadable file.';
    return {
      questions: [],
      errors: [{ row: 1, message: `This is not a valid CSV file: ${message}` }],
    };
  }

  const errors: CsvRowError[] = [];
  const header = records.length > 0 ? Object.keys(records[0]) : [];
  const missing = REQUIRED_COLUMNS.filter((column) => !header.includes(column));
  if (records.length === 0) {
    return { questions: [], errors: [{ row: 1, message: 'The file has no questions.' }] };
  }
  if (missing.length > 0) {
    return {
      questions: [],
      errors: [
        {
          row: 1,
          message: `Missing column(s): ${missing.join(', ')}. Expected: ${QUIZ_CSV_COLUMNS.join(', ')}.`,
        },
      ],
    };
  }
  if (records.length > QUIZ_CSV_MAX_ROWS) {
    return {
      questions: [],
      errors: [{ row: 1, message: `At most ${QUIZ_CSV_MAX_ROWS} questions per file.` }],
    };
  }

  const questions: ParsedCsvQuestion[] = [];
  records.forEach((record, index) => {
    const row = index + 2;
    const rowErrors: CsvRowError[] = [];

    const questionText = clean(record.question);
    if (!questionText)
      rowErrors.push({ row, column: 'question', message: 'Question text is required.' });
    else checkText(rowErrors, row, 'question', questionText, QUESTION_TEXT_MAX);

    const optionTexts = OPTION_COLUMNS.map((column) => clean(record[column]));
    const lastFilled = optionTexts.reduce((last, text, i) => (text ? i : last), -1);
    const options = optionTexts.slice(0, lastFilled + 1);
    options.forEach((text, i) => {
      const column = OPTION_COLUMNS[i] as string;
      if (!text) rowErrors.push({ row, column, message: 'Empty option between filled options.' });
      else checkText(rowErrors, row, column, text, OPTION_TEXT_MAX);
    });
    if (options.length < MIN_OPTIONS) {
      rowErrors.push({ row, message: `At least ${MIN_OPTIONS} options are required.` });
    }

    const correctRaw = clean(record.correct).toUpperCase();
    let correctIndex = -1;
    if (/^[1-5]$/.test(correctRaw)) correctIndex = Number(correctRaw) - 1;
    else if (/^[A-E]$/.test(correctRaw)) correctIndex = correctRaw.charCodeAt(0) - 65;
    if (correctIndex < 0) {
      rowErrors.push({
        row,
        column: 'correct',
        message: `Use an option number 1-${MAX_OPTIONS} or a letter A-E.`,
      });
    } else if (correctIndex >= options.length) {
      rowErrors.push({ row, column: 'correct', message: 'The correct option is empty.' });
    }

    const explanation = clean(record.explanation);
    if (explanation) checkText(rowErrors, row, 'explanation', explanation, EXPLANATION_MAX);

    const lessonRaw = clean(record.review_lesson_id);
    let reviewLessonId: bigint | null = null;
    if (lessonRaw) {
      if (/^[1-9][0-9]{0,18}$/.test(lessonRaw)) reviewLessonId = BigInt(lessonRaw);
      else rowErrors.push({ row, column: 'review_lesson_id', message: 'Use a lesson id number.' });
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      return;
    }
    questions.push({
      row,
      questionText: questionText.replace(/[ \t]+/g, ' '),
      explanation: explanation || null,
      reviewLessonId,
      options: options.map((optionText, i) => ({ optionText, isCorrect: i === correctIndex })),
    });
  });
  return { questions, errors };
}

/**
 * T-QZ-05: imports MCQs from CSV. All or nothing: any problem rejects the
 * whole file with 400 and the problems per row, so a tutor fixes the file
 * and uploads it again without creating duplicates.
 */
@Injectable()
export class QuizImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly builder: QuizBuilderService,
  ) {}

  async importCsv(
    quizId: bigint,
    courseId: bigint,
    file: Express.Multer.File | undefined,
  ): Promise<QuizImportResultDto> {
    if (!file || file.size === 0) {
      throw AppException.badRequest(
        ErrorCode.UPLOAD_INVALID,
        `Attach a CSV file in the "${QUIZ_CSV_FIELD}" field.`,
      );
    }
    const { questions, errors } = parseQuizCsv(file.buffer);

    const lessonIds = [
      ...new Set(questions.flatMap((q) => (q.reviewLessonId ? [q.reviewLessonId] : []))),
    ];
    if (lessonIds.length > 0) {
      const found = await this.prisma.lesson.findMany({
        where: { id: { in: lessonIds }, subunit: { unit: { courseId } } },
        select: { id: true },
      });
      const known = new Set(found.map((lesson) => lesson.id));
      for (const question of questions) {
        if (question.reviewLessonId && !known.has(question.reviewLessonId)) {
          errors.push({
            row: question.row,
            column: 'review_lesson_id',
            message: 'No lesson with this id in this course.',
          });
        }
      }
    }
    if (errors.length > 0) {
      errors.sort((a, b) => a.row - b.row);
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        `The file has ${errors.length} problem(s). Nothing was imported; fix them and upload again.`,
        errors,
      );
    }

    const quiz = await this.prisma.$transaction(
      async (tx) => {
        let position = await tx.quizQuestion.count({ where: { quizId } });
        for (const question of questions) {
          position += 1;
          const created = await tx.quizQuestion.create({
            data: {
              quizId,
              position,
              questionText: question.questionText,
              explanation: question.explanation,
              reviewLessonId: question.reviewLessonId,
            },
            select: { id: true },
          });
          await this.builder.createOptions(tx, created.id, question.options);
        }
        await this.builder.assertStillPublishable(tx, quizId);
        return this.builder.getQuiz(quizId, tx);
      },
      { timeout: 30_000 },
    );
    return toDto(QuizImportResultDto, { importedCount: questions.length, quiz });
  }
}
