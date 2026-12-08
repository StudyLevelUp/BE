import { type ExecutionContext, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../prisma/prisma.service';
import { Role } from '../../authorization/role';
import { CheckOwnership } from '../../decorators/resource.decorators';
import { AppException } from '../../errors/app.exception';
import { ErrorCode } from '../../errors/error-codes';
import { OWNERSHIP_RESOLVERS } from './ownership-resolvers';
import { OwnershipGuard } from './ownership.guard';

const OWNER = 10n;
const COURSE = 100n;
const course = { id: COURSE, tutorId: OWNER };
const viaLesson = { subunit: { unit: { course } } };

type Finder = (args: { where: Record<string, unknown> }) => Promise<unknown>;

/**
 * A stand-in for PrismaService with only the finders a test needs. Each model
 * maps ids (as strings) to the nested row the resolver selects.
 */
function fakePrisma(models: Record<string, Record<string, unknown>>): PrismaService {
  const finder =
    (rows: Record<string, unknown>): Finder =>
    ({ where }) => {
      const id = where['id'];
      if (typeof id !== 'bigint' && typeof id !== 'string') return Promise.resolve(null);
      return Promise.resolve(rows[id.toString()] ?? null);
    };
  const client: Record<string, { findUnique: Finder; findFirst: Finder }> = {};
  for (const [model, rows] of Object.entries(models)) {
    client[model] = { findUnique: finder(rows), findFirst: finder(rows) };
  }
  return client as unknown as PrismaService;
}

const UPLOAD = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';

const prisma = fakePrisma({
  course: { '100': course },
  courseUnit: { '1': { course } },
  courseSubunit: { '2': { unit: { course } } },
  lesson: { '3': viaLesson },
  lessonAttachment: { '4': { lesson: viaLesson } },
  pastPaperQuestion: { '5': { lesson: viaLesson } },
  video: {
    '6': { uploadedById: 99n, lesson: viaLesson, previewForCourse: null },
    '7': { uploadedById: 99n, lesson: null, previewForCourse: course },
    '8': { uploadedById: OWNER, lesson: null, previewForCourse: null },
  },
  videoChapter: { '9': { videoId: 6n } },
  quiz: {
    '11': { course, lesson: null },
    '12': { course: null, lesson: viaLesson },
  },
  quizQuestion: { '13': { quizId: 12n } },
  tutorQualification: { '14': { tutorId: OWNER } },
  tutorAchievement: { '15': { tutorId: OWNER } },
  courseReview: { '16': { enrolment: { course } } },
  uploadSession: { [UPLOAD]: { userId: OWNER, videoId: 8n } },
});

describe('ownership resolvers', () => {
  it.each([
    ['course', '100'],
    ['unit', '1'],
    ['subunit', '2'],
    ['lesson', '3'],
    ['attachment', '4'],
    ['pastPaperQuestion', '5'],
    ['video', '6'],
    ['video', '7'],
    ['chapter', '9'],
    ['quiz', '11'],
    ['quiz', '12'],
    ['quizQuestion', '13'],
    ['review', '16'],
  ] as const)('walks a %s up to its course and tutor', async (resource, id) => {
    await expect(OWNERSHIP_RESOLVERS[resource](prisma, id)).resolves.toEqual({
      ownerId: OWNER,
      courseId: COURSE,
    });
  });

  it.each([
    ['qualification', '14'],
    ['achievement', '15'],
    ['video', '8'],
    ['uploadSession', UPLOAD],
  ] as const)('gives a %s without a course to its tutor', async (resource, id) => {
    await expect(OWNERSHIP_RESOLVERS[resource](prisma, id)).resolves.toEqual({ ownerId: OWNER });
  });

  it('gives an attached video to the course owner, not the uploader', async () => {
    await expect(OWNERSHIP_RESOLVERS.video(prisma, '6')).resolves.toMatchObject({
      ownerId: OWNER,
    });
  });

  it.each(Object.keys(OWNERSHIP_RESOLVERS) as (keyof typeof OWNERSHIP_RESOLVERS)[])(
    'returns null for an unknown %s',
    async (resource) => {
      const id = resource === 'uploadSession' ? '00000000-0000-4000-8000-000000000000' : '424242';
      await expect(OWNERSHIP_RESOLVERS[resource](prisma, id)).resolves.toBeNull();
    },
  );

  it('rejects a malformed id with 400 before querying', async () => {
    const findUnique = vi.fn();
    const spy = { course: { findUnique } } as unknown as PrismaService;
    await expect(OWNERSHIP_RESOLVERS.course(spy, '1 OR 1=1')).rejects.toMatchObject({
      code: ErrorCode.INVALID_ID,
    });
    expect(findUnique).not.toHaveBeenCalled();
  });
});

class LessonsController {
  @CheckOwnership('lesson', 'lessonId')
  edit(): void {}

  open(): void {}
}

function contextFor(req: Partial<Request>, handler: () => void): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => LessonsController,
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('OwnershipGuard', () => {
  const guard = new OwnershipGuard(new Reflector(), prisma);
  const asTutor = (id: bigint, lessonId: string): Partial<Request> => ({
    user: { id, role: Role.TUTOR, sessionId: 's' },
    params: { lessonId },
  });

  it('lets the owner through and records the course', async () => {
    const req = asTutor(OWNER, '3');
    await expect(
      guard.canActivate(contextFor(req, LessonsController.prototype.edit)),
    ).resolves.toBe(true);
    expect(req.ownedResource).toEqual({ resource: 'lesson', id: '3', courseId: COURSE });
  });

  it.each([
    ['another tutor', asTutor(11n, '3')],
    ['a missing lesson', asTutor(OWNER, '424242')],
  ])('answers 404 (never 403) for %s', async (_label, req) => {
    const error: unknown = await guard
      .canActivate(contextFor(req, LessonsController.prototype.edit))
      .catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).getStatus()).toBe(HttpStatus.NOT_FOUND);
    expect(req.ownedResource).toBeUndefined();
  });

  it('skips routes without @CheckOwnership', async () => {
    await expect(
      guard.canActivate(contextFor({ params: {} }, LessonsController.prototype.open)),
    ).resolves.toBe(true);
  });
});
