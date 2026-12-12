import { Injectable, Logger } from '@nestjs/common';
import { type PageQueryDto, PageDto } from '../../common/dto/pagination.dto';
import { toDto } from '../../common/serialization/serialization';
import { PrismaService } from '../../prisma/prisma.service';
import { CoursePublishingService } from '../courses/course-publishing.service';
import { CoursesService } from '../courses/courses.service';
import type { TutorCourseDto } from '../courses/dto/course.dto';
import { CurriculumService } from '../curriculum/curriculum.service';
import type { PlaybackDto } from '../media/dto/playback.dto';
import { PlaybackService, playableVideoSelect } from '../media/playback/playback.service';
import {
  BackofficeCourseDto,
  type CourseDecisionDto,
  PendingSubmissionDto,
} from './dto/backoffice.dto';

/**
 * Course review by the team (§8.6, T-PUB-03): the queue of pending
 * submissions, everything needed to judge one, and the decision, which goes
 * through the same state machine as the tutor's own actions.
 */
@Injectable()
export class BackofficeCoursesService {
  private readonly logger = new Logger(BackofficeCoursesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly courses: CoursesService,
    private readonly publishing: CoursePublishingService,
    private readonly curriculum: CurriculumService,
    private readonly playback: PlaybackService,
  ) {}

  /** Pending submissions, oldest first. */
  async queue(query: PageQueryDto): Promise<PageDto<PendingSubmissionDto>> {
    const where = { decision: null };
    const [total, rows] = await Promise.all([
      this.prisma.courseSubmission.count({ where }),
      this.prisma.courseSubmission.findMany({
        where,
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
        select: {
          id: true,
          submittedAt: true,
          course: {
            select: {
              id: true,
              title: true,
              slug: true,
              publishedAt: true,
              tutor: { select: { id: true, displayName: true, approvalStatus: true } },
            },
          },
        },
      }),
    ]);
    return PageDto.of(
      rows.map((row) =>
        toDto(PendingSubmissionDto, {
          submissionId: row.id,
          submittedAt: row.submittedAt,
          courseId: row.course.id,
          title: row.course.title,
          slug: row.course.slug,
          wasPublished: row.course.publishedAt !== null,
          tutorId: row.course.tutor.id,
          tutorDisplayName: row.course.tutor.displayName,
          tutorApprovalStatus: row.course.tutor.approvalStatus,
        }),
      ),
      query,
      total,
    );
  }

  async detail(courseId: bigint): Promise<BackofficeCourseDto> {
    const course = await this.courses.get(courseId);
    const [readiness, curriculum, submissions, owner] = await Promise.all([
      this.publishing.readiness(courseId),
      this.curriculum.tree(courseId),
      this.publishing.submissions(courseId),
      this.prisma.course.findUniqueOrThrow({
        where: { id: courseId },
        select: { tutor: { select: { id: true, displayName: true, approvalStatus: true } } },
      }),
    ]);
    return toDto(BackofficeCourseDto, {
      tutor: owner.tutor,
      course,
      readiness,
      curriculum,
      submissions,
    });
  }

  /** Approve (publish), request changes or reject, with the comment the tutor sees. */
  async decide(adminId: bigint, courseId: bigint, dto: CourseDecisionDto): Promise<TutorCourseDto> {
    const admin = await this.prisma.user.findUniqueOrThrow({
      where: { id: adminId },
      select: { email: true },
    });
    const course = await this.publishing.decide(
      courseId,
      dto.decision,
      dto.comment ?? null,
      // A3: `reviewed_by` records the admin's e-mail; it is never sent to tutors.
      admin.email ?? `admin:${adminId}`,
    );
    this.logger.log(`Course ${courseId} decision ${dto.decision} by admin ${adminId}`);
    return course;
  }

  /** Lets the team watch any processed video while reviewing a course. */
  async videoPlayback(videoId: bigint): Promise<PlaybackDto> {
    const video = await this.prisma.video.findUniqueOrThrow({
      where: { id: videoId },
      select: playableVideoSelect,
    });
    return this.playback.createPlayback(video);
  }
}
