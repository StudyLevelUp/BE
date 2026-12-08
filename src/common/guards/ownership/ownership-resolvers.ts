import type { PrismaService } from '../../../prisma/prisma.service';
import { parseBigIntId, parseUuid } from '../../utils/ids';

/** Who owns a resource, and through which course (if any). */
export interface ResourceOwner {
  ownerId: bigint;
  courseId?: bigint;
}

export type OwnershipResolver = (
  prisma: PrismaService,
  rawId: string,
) => Promise<ResourceOwner | null>;

const courseOwner = { select: { id: true, tutorId: true } } as const;
const viaLesson = { subunit: { select: { unit: { select: { course: courseOwner } } } } } as const;

type CourseRef = { id: bigint; tutorId: bigint };
const fromCourse = (course: CourseRef | null | undefined): ResourceOwner | null =>
  course ? { ownerId: course.tutorId, courseId: course.id } : null;

async function videoOwner(prisma: PrismaService, videoId: bigint): Promise<ResourceOwner | null> {
  const video = await prisma.video.findUnique({
    where: { id: videoId },
    select: {
      uploadedById: true,
      lesson: { select: viaLesson },
      previewForCourse: courseOwner,
    },
  });
  if (!video) return null;
  const linkedCourse = video.lesson?.subunit.unit.course ?? video.previewForCourse;
  if (linkedCourse) return fromCourse(linkedCourse);
  // A freshly uploaded video not yet attached anywhere belongs to its uploader.
  return video.uploadedById ? { ownerId: video.uploadedById } : null;
}

async function quizOwner(prisma: PrismaService, quizId: bigint): Promise<ResourceOwner | null> {
  const quiz = await prisma.quiz.findUnique({
    where: { id: quizId },
    select: { course: courseOwner, lesson: { select: viaLesson } },
  });
  return fromCourse(quiz?.course ?? quiz?.lesson?.subunit.unit.course);
}

/**
 * Registry used by the single generic OwnershipGuard. Each entry walks a
 * resource up to its owning tutor (and course), so nested resources
 * (lesson -> subunit -> unit -> course) need no dedicated guards.
 */
const RESOLVERS = {
  course: async (prisma, rawId) =>
    fromCourse(
      await prisma.course.findUnique({ where: { id: parseBigIntId(rawId) }, ...courseOwner }),
    ),

  unit: async (prisma, rawId) => {
    const unit = await prisma.courseUnit.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: { course: courseOwner },
    });
    return fromCourse(unit?.course);
  },

  subunit: async (prisma, rawId) => {
    const subunit = await prisma.courseSubunit.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: { unit: { select: { course: courseOwner } } },
    });
    return fromCourse(subunit?.unit.course);
  },

  lesson: async (prisma, rawId) => {
    const lesson = await prisma.lesson.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: viaLesson,
    });
    return fromCourse(lesson?.subunit.unit.course);
  },

  video: (prisma, rawId) => videoOwner(prisma, parseBigIntId(rawId)),

  chapter: async (prisma, rawId) => {
    const chapter = await prisma.videoChapter.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: { videoId: true },
    });
    return chapter ? videoOwner(prisma, chapter.videoId) : null;
  },

  attachment: async (prisma, rawId) => {
    const attachment = await prisma.lessonAttachment.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: { lesson: { select: viaLesson } },
    });
    return fromCourse(attachment?.lesson.subunit.unit.course);
  },

  pastPaperQuestion: async (prisma, rawId) => {
    const ppq = await prisma.pastPaperQuestion.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: { lesson: { select: viaLesson } },
    });
    return fromCourse(ppq?.lesson.subunit.unit.course);
  },

  quiz: (prisma, rawId) => quizOwner(prisma, parseBigIntId(rawId)),

  quizQuestion: async (prisma, rawId) => {
    const question = await prisma.quizQuestion.findFirst({
      where: { id: parseBigIntId(rawId), archivedAt: null },
      select: { quizId: true },
    });
    return question ? quizOwner(prisma, question.quizId) : null;
  },

  qualification: async (prisma, rawId) => {
    const qualification = await prisma.tutorQualification.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: { tutorId: true },
    });
    return qualification ? { ownerId: qualification.tutorId } : null;
  },

  achievement: async (prisma, rawId) => {
    const achievement = await prisma.tutorAchievement.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: { tutorId: true },
    });
    return achievement ? { ownerId: achievement.tutorId } : null;
  },

  uploadSession: async (prisma, rawId) => {
    const upload = await prisma.uploadSession.findUnique({
      where: { id: parseUuid(rawId) },
      select: { userId: true, videoId: true },
    });
    if (!upload) return null;
    const owner = await videoOwner(prisma, upload.videoId);
    return owner && owner.ownerId === upload.userId ? owner : { ownerId: upload.userId };
  },

  review: async (prisma, rawId) => {
    const review = await prisma.courseReview.findUnique({
      where: { id: parseBigIntId(rawId) },
      select: { enrolment: { select: { course: courseOwner } } },
    });
    return fromCourse(review?.enrolment.course);
  },
} satisfies Record<string, OwnershipResolver>;

export type OwnedResourceType = keyof typeof RESOLVERS;

export const OWNERSHIP_RESOLVERS: Readonly<Record<OwnedResourceType, OwnershipResolver>> =
  RESOLVERS;
