import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf } from './support/http';
import { type Actor, type PublishedCourse, Scenario } from './support/scenario';
import { createTestApp, type TestApp } from './support/test-app';

interface LessonProgress {
  status: string;
  furthestPositionSeconds: number;
  completedAt: string | null;
  completionMethod: string | null;
  courseCompleted: boolean;
}

interface Attempt {
  id: string;
  attemptNumber: number;
  questions: { id: string; options: { id: string }[] }[];
}

interface AttemptResult {
  attemptNumber: number;
  scorePercent: number;
  passed: boolean;
  courseCompleted: boolean;
}

describe('Student learning flows', () => {
  let t: TestApp;
  let s: Scenario;
  let admin: Actor;
  let course: PublishedCourse;
  let lessonId: string;

  beforeAll(async () => {
    t = await createTestApp();
    s = new Scenario(t);
    admin = await s.admin();
    course = await s.publishedCourse(admin);
    lessonId = course.lessonIds[0] ?? '';
  });

  afterAll(async () => {
    await t.close();
  });

  const heartbeat = async (student: Actor, positionSeconds: number, watchedSeconds: number) => {
    const res = await s.http
      .put(`/student/lessons/${lessonId}/progress`, {
        token: student.token,
        body: { positionSeconds, watchedSeconds },
      })
      .expect(200);
    return bodyOf<LessonProgress>(res);
  };

  it('enrol -> watch to 90% -> the lesson completes automatically', async () => {
    const student = await s.student();
    await s.enrol(student, course.courseId);
    await s.http.get(`/student/lessons/${lessonId}`, { token: student.token }).expect(200);

    let progress = await heartbeat(student, 30, 30);
    expect(progress).toMatchObject({ status: 'IN_PROGRESS', completedAt: null });

    // The video is 100 s long: 89 s is not yet 90%.
    progress = await heartbeat(student, 89, 59);
    expect(progress.completedAt).toBeNull();

    // Seeking back does not lower the furthest position reached.
    progress = await heartbeat(student, 10, 0);
    expect(progress.furthestPositionSeconds).toBe(89);

    progress = await heartbeat(student, 90, 1);
    expect(progress).toMatchObject({
      status: 'COMPLETED',
      completionMethod: 'AUTO_WATCH',
      courseCompleted: false, // the required quiz is still to be passed
    });
    expect(progress.completedAt).not.toBeNull();
  });

  it('take quiz -> fail -> retry -> pass -> course completed', async () => {
    const student = await s.student();
    await s.enrol(student, course.courseId);
    await s.http
      .put(`/student/lessons/${lessonId}/completion`, { token: student.token })
      .expect(200);

    const attempt = async (correctAnswers: number): Promise<AttemptResult> => {
      let res = await s.http
        .post(`/student/quizzes/${course.quizId}/attempts`, { token: student.token })
        .expect(201);
      const started = bodyOf<Attempt>(res);
      expect(JSON.stringify(started)).not.toContain('isCorrect');
      for (const [index, question] of started.questions.entries()) {
        const key = course.answerKey.get(question.id);
        if (!key) throw new Error(`No answer key for question ${question.id}`);
        await s.http
          .put(`/student/attempts/${started.id}/answers/${question.id}`, {
            token: student.token,
            body: { selectedOptionId: index < correctAnswers ? key.correct : key.wrong },
          })
          .expect(200);
      }
      res = await s.http
        .post(`/student/attempts/${started.id}/submit`, { token: student.token })
        .expect(200);
      return bodyOf<AttemptResult>(res);
    };

    const failed = await attempt(1);
    expect(failed).toMatchObject({
      attemptNumber: 1,
      scorePercent: 50,
      passed: false,
      courseCompleted: false,
    });

    const passed = await attempt(2);
    expect(passed).toMatchObject({
      attemptNumber: 2,
      scorePercent: 100,
      passed: true,
      courseCompleted: true,
    });

    const res = await s.http
      .get(`/student/courses/${course.courseId}/progress`, { token: student.token })
      .expect(200);
    expect(bodyOf<{ completedAt: string | null }>(res).completedAt).not.toBeNull();
  });

  it('report a lesson and a quiz question -> the team sees them with their course', async () => {
    const student = await s.student();
    await s.enrol(student, course.courseId);
    const [quizQuestionId] = [...course.answerKey.keys()];
    const reportIds: string[] = [];
    for (const target of [{ lessonId }, { quizQuestionId }]) {
      const res = await s.http
        .post('/student/reports', {
          token: student.token,
          body: { ...target, category: 'CONTENT_ERROR', description: 'The working skips a step.' },
        })
        .expect(201);
      reportIds.push(bodyOf<{ id: string }>(res).id);
    }

    const res = await s.http
      .get('/backoffice/reports?status=OPEN&pageSize=100', { token: admin.token })
      .expect(200);
    const listed = bodyOf<{ items: { id: string; course: { id: string; title: string } }[] }>(
      res,
    ).items.filter((item) => reportIds.includes(item.id));
    expect(listed).toHaveLength(2);
    for (const report of listed) {
      expect(report.course.id).toBe(course.courseId);
      expect(report.course.title).toEqual(expect.any(String));
    }
  });

  it('hides lessons of a course the student is not enrolled in', async () => {
    const outsider = await s.student();
    for (const path of [
      `/student/lessons/${lessonId}`,
      `/student/lessons/${lessonId}/playback`,
      `/student/courses/${course.courseId}/outline`,
      `/student/quizzes/${course.quizId}`,
    ]) {
      const res = await s.http.get(path, { token: outsider.token });
      expect([403, 404]).toContain(res.status);
    }
    await s.http
      .put(`/student/lessons/${lessonId}/progress`, {
        token: outsider.token,
        body: { positionSeconds: 95, watchedSeconds: 10 },
      })
      .expect((res) => expect([403, 404]).toContain(res.status));
  });
});
