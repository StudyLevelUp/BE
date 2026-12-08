import { describe, expect, it } from 'vitest';
import { TutorApprovalStatus, VideoStatus } from '../../generated/prisma/enums';
import { evaluateReadiness, type ReadinessFacts, type ReadinessKey } from './course-readiness';

const complete: ReadinessFacts = {
  hasThumbnail: true,
  previewVideoStatus: VideoStatus.READY,
  readyVideoLessonCount: 2,
  requiredQuizzes: [{ published: true, valid: true }],
  qualificationCount: 1,
  tutorApprovalStatus: TutorApprovalStatus.APPROVED,
};

function failing(facts: ReadinessFacts): ReadinessKey[] {
  return evaluateReadiness(facts)
    .items.filter((item) => !item.passed)
    .map((item) => item.key);
}

describe('evaluateReadiness (T-PUB-01)', () => {
  it('is ready when every item passes, in a stable order', () => {
    const result = evaluateReadiness(complete);
    expect(result.ready).toBe(true);
    expect(result.items.map((item) => item.key)).toEqual([
      'THUMBNAIL',
      'PREVIEW_VIDEO',
      'READY_VIDEO_LESSON',
      'REQUIRED_QUIZ',
      'QUALIFICATION',
      'TUTOR_APPROVED',
    ]);
  });

  it('lists every missing item of an empty draft by a pending tutor', () => {
    const result = evaluateReadiness({
      hasThumbnail: false,
      previewVideoStatus: null,
      readyVideoLessonCount: 0,
      requiredQuizzes: [],
      qualificationCount: 0,
      tutorApprovalStatus: TutorApprovalStatus.PENDING,
    });
    expect(result.ready).toBe(false);
    expect(result.items.every((item) => !item.passed)).toBe(true);
    expect(result.items.find((item) => item.key === 'REQUIRED_QUIZ')?.message).toBe(
      'Add a required end-of-course quiz.',
    );
  });

  it.each([
    [VideoStatus.PROCESSING, 'still being processed'],
    [VideoStatus.FAILED, 'could not be processed'],
  ])('fails the preview video while it is %s', (status, message) => {
    const result = evaluateReadiness({ ...complete, previewVideoStatus: status });
    expect(failing({ ...complete, previewVideoStatus: status })).toEqual(['PREVIEW_VIDEO']);
    expect(result.items[1]?.message).toContain(message);
  });

  it('needs every required quiz to be published and valid', () => {
    expect(
      failing({
        ...complete,
        requiredQuizzes: [
          { published: true, valid: true },
          { published: false, valid: true },
        ],
      }),
    ).toEqual(['REQUIRED_QUIZ']);
    expect(failing({ ...complete, requiredQuizzes: [{ published: true, valid: false }] })).toEqual([
      'REQUIRED_QUIZ',
    ]);
  });

  it.each([TutorApprovalStatus.PENDING, TutorApprovalStatus.SUSPENDED])(
    'blocks a %s tutor',
    (status) => {
      expect(failing({ ...complete, tutorApprovalStatus: status })).toEqual(['TUTOR_APPROVED']);
    },
  );

  it('needs a thumbnail, a ready lesson and a qualification', () => {
    expect(failing({ ...complete, hasThumbnail: false })).toEqual(['THUMBNAIL']);
    expect(failing({ ...complete, readyVideoLessonCount: 0 })).toEqual(['READY_VIDEO_LESSON']);
    expect(failing({ ...complete, qualificationCount: 0 })).toEqual(['QUALIFICATION']);
  });
});
