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

  it('asks a question inside the video: answer -> result -> the tutor sees it', async () => {
    interface Result {
      isCorrect: boolean;
      correctOptionId: string;
      selectedOptionId: string;
      explanation: string | null;
    }
    interface Question {
      id: string;
      startSeconds: number;
      options: { id: string; optionText: string }[];
      result: Result | null;
    }
    interface TutorQuestions {
      questions: {
        id: string;
        needsTimeCheck: boolean;
        answerCount: number;
        correctCount: number;
        options: { id: string; optionText: string; isCorrect: boolean }[];
      }[];
    }
    const own = await s.publishedCourse(admin);
    const { tutor, courseId } = own;
    const lesson1 = own.lessonIds[0] ?? '';
    const url = `/tutor/lessons/${lesson1}/video-questions`;
    const body = {
      startSeconds: 40,
      questionText: 'F = 20 N, m = 4 kg. a = ?',
      explanation: 'a = F / m',
      options: [
        { optionText: '5 m/s²', isCorrect: true },
        { optionText: '80 m/s²', isCorrect: false },
      ],
    };
    const noneRight = body.options.map((option) => ({ ...option, isCorrect: false }));
    await s.http
      .post(url, { token: tutor.token, body: { ...body, options: noneRight } })
      .expect(400);
    await s.http
      .post(url, { token: tutor.token, body: { ...body, startSeconds: 100 } })
      .expect(400);
    let list = bodyOf<TutorQuestions>(
      await s.http.post(url, { token: tutor.token, body }).expect(201),
    );
    expect(list.questions).toHaveLength(1);
    await s.http.post(url, { token: tutor.token, body }).expect(409);

    const student = await s.student();
    await s.http.get(url, { token: student.token }).expect(403);
    await s.enrol(student, courseId);
    const lesson = async () => {
      const res = await s.http
        .get(`/student/lessons/${lesson1}`, { token: student.token })
        .expect(200);
      return bodyOf<{ videoQuestions: Question[] }>(res).videoQuestions;
    };
    const [question] = await lesson();
    expect(question).toMatchObject({ startSeconds: 40, result: null });
    expect(JSON.stringify(question)).not.toMatch(/isCorrect|F \/ m/);

    const answerUrl = `/student/lessons/${lesson1}/video-questions/${question?.id}/answer`;
    const [right, wrong] = question?.options ?? [];
    await s.http
      .post(answerUrl, { token: student.token, body: { optionId: '999999999' } })
      .expect(400);
    const answer = async (optionId = '') =>
      bodyOf<Result>(
        await s.http.post(answerUrl, { token: student.token, body: { optionId } }).expect(200),
      );
    const first = await answer(wrong?.id);
    expect(first).toMatchObject({ isCorrect: false, correctOptionId: right?.id });
    expect(first.explanation).toBe('a = F / m');
    // The first answer counts.
    expect(await answer(right?.id)).toEqual(first);
    expect((await lesson())[0]?.result).toEqual(first);

    list = bodyOf<TutorQuestions>(await s.http.get(url, { token: tutor.token }).expect(200));
    expect(list.questions[0]).toMatchObject({ answerCount: 1, correctCount: 0 });

    // Fixing the right answer keeps what students chose.
    const saved = list.questions[0];
    const options = (saved?.options ?? []).map(({ id, optionText, isCorrect }) => ({
      id,
      optionText,
      isCorrect: !isCorrect,
    }));
    list = bodyOf<TutorQuestions>(
      await s.http
        .put(`${url}/${saved?.id}`, { token: tutor.token, body: { ...body, options } })
        .expect(200),
    );
    expect(list.questions[0]).toMatchObject({ answerCount: 1, correctCount: 1 });

    // A new video: students do not see the question until its time is checked.
    await s.http.post(`/tutor/courses/${courseId}/unpublish`, { token: tutor.token }).expect(200);
    const videoId = await s.uploadVideo(tutor, 90);
    await s.http
      .put(`/tutor/lessons/${lesson1}/video`, { token: tutor.token, body: { videoId } })
      .expect(200);
    expect(await lesson()).toEqual([]);
    await s.http.get(`/backoffice${url.replace('/tutor', '')}`, { token: admin.token }).expect(200);
    list = bodyOf<TutorQuestions>(
      await s.http.post(`${url}/confirm-times`, { token: tutor.token }).expect(200),
    );
    expect(list.questions[0]?.needsTimeCheck).toBe(false);
    expect(await lesson()).toHaveLength(1);

    const other = await s.approvedTutor(admin);
    await s.http.delete(`${url}/${saved?.id}`, { token: other.token }).expect(404);
    list = bodyOf<TutorQuestions>(
      await s.http.delete(`${url}/${saved?.id}`, { token: tutor.token }).expect(200),
    );
    expect(list.questions).toEqual([]);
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
