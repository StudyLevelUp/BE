import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes';
import { bodyOf } from './support/http';
import { type Actor, failingKeys, Scenario } from './support/scenario';
import { createTestApp, type TestApp } from './support/test-app';

describe('Tutor flows', () => {
  let t: TestApp;
  let s: Scenario;
  let admin: Actor;

  beforeAll(async () => {
    t = await createTestApp();
    s = new Scenario(t);
    admin = await s.admin();
  });

  afterAll(async () => {
    await t.close();
  });

  it('accept invite -> create course -> readiness fails -> complete items -> submit', async () => {
    const email = `invited-${Date.now()}@e2e.example.com`;
    const tutor = await s.acceptInvite(await s.invite(admin, email));

    const courseId = await s.createDraftCourse(tutor);
    expect(failingKeys(await s.readiness(tutor, courseId))).toEqual([
      'THUMBNAIL',
      'PREVIEW_VIDEO',
      'READY_VIDEO_LESSON',
      'REQUIRED_QUIZ',
      'QUALIFICATION',
      'TUTOR_APPROVED',
    ]);

    // A tutor waiting for approval cannot submit.
    let res = await s.http
      .post(`/tutor/courses/${courseId}/submit`, { token: tutor.token })
      .expect(403);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.TUTOR_NOT_APPROVED);

    await s.approveTutor(admin, tutor);

    // Approved, but the checklist still fails: 409 with the missing items.
    res = await s.http
      .post(`/tutor/courses/${courseId}/submit`, { token: tutor.token })
      .expect(409);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.COURSE_NOT_READY);

    await s.addThumbnail(tutor, courseId);
    await s.addPreviewVideo(tutor, courseId);
    expect(failingKeys(await s.readiness(tutor, courseId))).toEqual([
      'READY_VIDEO_LESSON',
      'REQUIRED_QUIZ',
      'QUALIFICATION',
    ]);
    await s.addReadyLesson(tutor, courseId);
    await s.addRequiredQuiz(tutor, courseId);
    await s.addQualification(tutor);
    expect(await s.readiness(tutor, courseId)).toMatchObject({ ready: true });

    expect(await s.submit(tutor, courseId)).toBe('SUBMITTED');
    res = await s.http
      .post(`/tutor/courses/${courseId}/submit`, { token: tutor.token })
      .expect(409);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.COURSE_INVALID_STATUS_TRANSITION);

    res = await s.http.get('/backoffice/course-submissions?pageSize=100', { token: admin.token });
    const queue = bodyOf<{ items: { courseId: string }[] }>(res).items;
    expect(queue.map((item) => item.courseId)).toContain(courseId);

    // The review page says whose course it is.
    res = await s.http.get(`/backoffice/courses/${courseId}`, { token: admin.token }).expect(200);
    expect(bodyOf<{ tutor: { id: string; approvalStatus: string } }>(res).tutor).toMatchObject({
      id: tutor.id,
      approvalStatus: 'APPROVED',
    });
  });

  it("answers 404 when a tutor edits another tutor's course", async () => {
    const owner = await s.approvedTutor(admin);
    const courseId = await s.createDraftCourse(owner);
    const lessonId = await s.addReadyLesson(owner, courseId);
    const other = await s.approvedTutor(admin);

    await s.http
      .patch(`/tutor/courses/${courseId}`, { token: other.token, body: { title: 'Taken over' } })
      .expect(404);
    await s.http.get(`/tutor/courses/${courseId}`, { token: other.token }).expect(404);
    await s.http
      .patch(`/tutor/lessons/${lessonId}`, { token: other.token, body: { title: 'Taken over' } })
      .expect(404);
    await s.http
      .post(`/tutor/courses/${courseId}/units`, { token: other.token, body: { title: 'x' } })
      .expect(404);

    // Nothing changed for the owner.
    const res = await s.http.get(`/tutor/courses/${courseId}`, { token: owner.token }).expect(200);
    expect(bodyOf<{ title: string }>(res).title).not.toBe('Taken over');
  });

  it('uploads to our storage while direct upload to Mux is switched off', async () => {
    const tutor = await s.approvedTutor(admin);
    let res = await s.http.get('/tutor/video-uploads/options', { token: tutor.token }).expect(200);
    const options = bodyOf<{ method: string; maxSizeBytes: number; allowedTypes: string[] }>(res);
    expect(options.method).toBe('storage');
    expect(options.maxSizeBytes).toBeGreaterThan(0);
    expect(options.allowedTypes).toContain('video/mp4');

    res = await s.http
      .post('/tutor/video-uploads/direct', {
        token: tutor.token,
        body: { fileName: 'lesson.mp4', mimeType: 'video/mp4', sizeBytes: 4096 },
      })
      .expect(409);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.DIRECT_UPLOAD_DISABLED);
  });

  it('completes and cancels only direct uploads, only for their owner', async () => {
    const tutor = await s.approvedTutor(admin);
    const other = await s.approvedTutor(admin);
    let res = await s.http
      .post('/tutor/video-uploads', {
        token: tutor.token,
        body: { fileName: 'lesson.mp4', mimeType: 'video/mp4', sizeBytes: 4096 },
      })
      .expect(201);
    const { videoId } = bodyOf<{ videoId: string }>(res);
    const complete = `/tutor/video-uploads/direct/${videoId}/complete`;
    const abort = `/tutor/video-uploads/direct/${videoId}/abort`;

    // An upload to our storage is not a direct upload.
    res = await s.http.post(complete, { token: tutor.token }).expect(409);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.UPLOAD_INVALID);
    res = await s.http.post(abort, { token: tutor.token }).expect(409);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.UPLOAD_SESSION_CLOSED);

    // As a direct upload Mux has not received yet: another tutor cannot touch it,
    // the owner can cancel it and the video is gone.
    await t.prisma.video.update({
      where: { id: BigInt(videoId) },
      data: { providerJobId: 'mux-upload:e2e-upload' },
    });
    await s.http.post(complete, { token: other.token }).expect(404);
    await s.http.post(abort, { token: other.token }).expect(404);
    await s.http.post(abort, { token: tutor.token }).expect(204);
    expect(await t.prisma.video.findUnique({ where: { id: BigInt(videoId) } })).toBeNull();
    await s.http.get(`/tutor/videos/${videoId}`, { token: tutor.token }).expect(404);
  });
});
