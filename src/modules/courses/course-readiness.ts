import { TutorApprovalStatus, VideoStatus } from '../../generated/prisma/enums';

/** Facts the publish checklist is computed from (loaded by CoursePublishingService). */
export interface ReadinessFacts {
  hasThumbnail: boolean;
  previewVideoStatus: VideoStatus | null;
  /** READY lessons whose video is READY. */
  readyVideoLessonCount: number;
  /** Required course quizzes: published and passing the publish validation. */
  requiredQuizzes: { published: boolean; valid: boolean }[];
  qualificationCount: number;
  tutorApprovalStatus: TutorApprovalStatus;
}

export type ReadinessKey =
  | 'THUMBNAIL'
  | 'PREVIEW_VIDEO'
  | 'READY_VIDEO_LESSON'
  | 'REQUIRED_QUIZ'
  | 'QUALIFICATION'
  | 'TUTOR_APPROVED';

export interface ReadinessItem {
  key: ReadinessKey;
  passed: boolean;
  message: string;
}

/**
 * T-PUB-01 checklist (pure, unit-tested): thumbnail, a ready preview video,
 * at least one ready lesson with a ready video, a valid required quiz, at
 * least one qualification, and an approved tutor account.
 */
export function evaluateReadiness(facts: ReadinessFacts): {
  ready: boolean;
  items: ReadinessItem[];
} {
  const required = facts.requiredQuizzes;
  const quizOk = required.length > 0 && required.every((quiz) => quiz.published && quiz.valid);
  const items: ReadinessItem[] = [
    {
      key: 'THUMBNAIL',
      passed: facts.hasThumbnail,
      message: facts.hasThumbnail ? 'Thumbnail added.' : 'Add a course thumbnail.',
    },
    {
      key: 'PREVIEW_VIDEO',
      passed: facts.previewVideoStatus === VideoStatus.READY,
      message:
        facts.previewVideoStatus === null
          ? 'Add a preview video.'
          : facts.previewVideoStatus === VideoStatus.READY
            ? 'Preview video is ready.'
            : facts.previewVideoStatus === VideoStatus.FAILED
              ? 'The preview video could not be processed. Upload it again.'
              : 'The preview video is still being processed.',
    },
    {
      key: 'READY_VIDEO_LESSON',
      passed: facts.readyVideoLessonCount > 0,
      message:
        facts.readyVideoLessonCount > 0
          ? `${facts.readyVideoLessonCount} lesson(s) with a ready video.`
          : 'Mark at least one lesson with a processed video as ready.',
    },
    {
      key: 'REQUIRED_QUIZ',
      passed: quizOk,
      message:
        required.length === 0
          ? 'Add a required end-of-course quiz.'
          : quizOk
            ? 'Required quiz is published.'
            : 'Publish the required quiz (it needs valid questions).',
    },
    {
      key: 'QUALIFICATION',
      passed: facts.qualificationCount > 0,
      message:
        facts.qualificationCount > 0
          ? 'Qualifications added.'
          : 'Add at least one qualification to your profile.',
    },
    {
      key: 'TUTOR_APPROVED',
      passed: facts.tutorApprovalStatus === TutorApprovalStatus.APPROVED,
      message:
        facts.tutorApprovalStatus === TutorApprovalStatus.APPROVED
          ? 'Your tutor account is approved.'
          : facts.tutorApprovalStatus === TutorApprovalStatus.SUSPENDED
            ? 'Your tutor account is suspended. Contact the team.'
            : 'Your tutor account is waiting for approval by the team.',
    },
  ];
  return { ready: items.every((item) => item.passed), items };
}
