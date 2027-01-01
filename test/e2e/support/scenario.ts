import { randomInt } from 'node:crypto';
import type { Response } from 'supertest';
import { expect } from 'vitest';
import { AccountStatus, UserRole } from '../../../src/generated/prisma/enums';
import { PasswordService } from '../../../src/modules/auth/password/password.service';
import { bodyOf, Http, MOBILE } from './http';
import type { TestApp } from './test-app';

/**
 * Builders for the e2e flows. Everything except the back-office admin (which
 * has no sign-up endpoint) is created through the public API, with unique
 * identities per run, so the tests never need to wipe the database.
 */

export const PASSWORD = 'E2e#Galle2026';

/** 1x1 PNG: passes the magic-byte check for images. */
export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export interface AuthBody {
  accessToken: string;
  refreshToken?: string;
  sessionId: string;
  user: { id: string; role: string };
}

interface Curriculum {
  units: { id: string; subunits: { id: string; lessons: { id: string }[] }[] }[];
}

interface QuizQuestion {
  id: string;
  options: { id: string; isCorrect: boolean }[];
}

export interface Readiness {
  ready: boolean;
  items: { key: string; passed: boolean }[];
}

/** Correct and wrong option ids per question of a quiz the tutor built. */
export type AnswerKey = Map<string, { correct: string; wrong: string }>;

export interface PublishedCourse {
  courseId: string;
  lessonIds: string[];
  quizId: string;
  answerKey: AnswerKey;
  tutor: Actor;
}

export interface Actor {
  id: string;
  token: string;
}

const unique = (): string => `${Date.now().toString(36)}${randomInt(1_000_000).toString(36)}`;

/** A Sri Lankan mobile number unlikely to collide with earlier runs. */
export const uniqueMobile = (): string =>
  `+9477${randomInt(10_000_000).toString().padStart(7, '0')}`;

export const uniqueEmail = (name = 'student'): string => `${name}-${unique()}@e2e.example.com`;

export const failingKeys = (readiness: Readiness): string[] =>
  readiness.items.filter((item) => !item.passed).map((item) => item.key);

export class Scenario {
  readonly http: Http;

  constructor(private readonly t: TestApp) {
    this.http = new Http(t.server);
  }

  /** Back-office admins are created by the team, not through the API. */
  async admin(): Promise<Actor> {
    const email = `admin-${unique()}@e2e.example.com`;
    await this.t.prisma.user.create({
      data: {
        role: UserRole.ADMIN,
        email,
        passwordHash: await this.t.app.get(PasswordService).hash(PASSWORD),
        accountStatus: AccountStatus.ACTIVE,
      },
    });
    const res = await this.http
      .post('/auth/backoffice/login', { body: { email, password: PASSWORD }, headers: MOBILE })
      .expect(200);
    const auth = bodyOf<AuthBody>(res);
    return { id: auth.user.id, token: auth.accessToken };
  }

  /** Invite link from the back office; returns the raw invite token. */
  async invite(admin: Actor, email: string): Promise<string> {
    const res = await this.http
      .post('/backoffice/tutor-invites', { token: admin.token, body: { email } })
      .expect(201);
    const token = new URL(bodyOf<{ inviteUrl: string }>(res).inviteUrl).searchParams.get('token');
    if (!token) throw new Error('Invite URL without a token');
    return token;
  }

  async acceptInvite(inviteToken: string): Promise<Actor> {
    const res = await this.http
      .post('/auth/tutor/accept-invite', {
        body: { token: inviteToken, fullName: 'සමන් කුමාර', password: PASSWORD },
        headers: MOBILE,
      })
      .expect(200);
    const auth = bodyOf<AuthBody>(res);
    expect(auth.user.role).toBe(UserRole.TUTOR);
    return { id: auth.user.id, token: auth.accessToken };
  }

  async approveTutor(admin: Actor, tutor: Actor): Promise<void> {
    await this.http
      .post(`/backoffice/tutors/${tutor.id}/approve`, { token: admin.token })
      .expect(200);
  }

  async approvedTutor(admin: Actor): Promise<Actor> {
    const tutor = await this.acceptInvite(
      await this.invite(admin, `tutor-${unique()}@e2e.example.com`),
    );
    await this.approveTutor(admin, tutor);
    return tutor;
  }

  async student(): Promise<Actor> {
    const auth = bodyOf<AuthBody>(await this.signUp());
    return { id: auth.user.id, token: auth.accessToken };
  }

  /** The whole sign-up: details, the code from the email, signed in. */
  async signUp({
    email = uniqueEmail(),
    headers = MOBILE,
  }: { email?: string; headers?: Record<string, string> } = {}): Promise<Response> {
    const started = await this.http
      .post('/auth/student/register', {
        body: { fullName: 'නිමාලි පෙරේරා', email, password: PASSWORD, alYear: 2027 },
      })
      .expect(202);
    const { signupToken } = bodyOf<{ signupToken: string }>(started);
    return this.http
      .post('/auth/student/register/verify', {
        body: { signupToken, code: this.t.mail.codeFor(email) },
        headers,
      })
      .expect(201);
  }

  // ---- Tutor: building a course -------------------------------------------------

  async createDraftCourse(tutor: Actor): Promise<string> {
    const physics = await this.t.prisma.subject.findUniqueOrThrow({ where: { code: 'PHYSICS' } });
    const res = await this.http
      .post('/tutor/courses', {
        token: tutor.token,
        body: { title: `ගතිකය E2E ${unique()}`, subjectId: physics.id, targetExamYear: 2027 },
      })
      .expect(201);
    const course = bodyOf<{ id: string; status: string }>(res);
    expect(course.status).toBe('DRAFT');
    return course.id;
  }

  async readiness(tutor: Actor, courseId: string): Promise<Readiness> {
    const res = await this.http
      .get(`/tutor/courses/${courseId}/readiness`, { token: tutor.token })
      .expect(200);
    return bodyOf<Readiness>(res);
  }

  async addThumbnail(tutor: Actor, courseId: string): Promise<void> {
    await this.http
      .upload('put', `/tutor/courses/${courseId}/thumbnail`, tutor.token, {
        buffer: PNG,
        name: 'cover.png',
        type: 'image/png',
      })
      .expect(200);
  }

  /** Resumable upload through presigned parts; the local stub makes it READY at once. */
  async uploadVideo(tutor: Actor, durationSeconds: number): Promise<string> {
    const sizeBytes = 4096;
    let res = await this.http
      .post('/tutor/video-uploads', {
        token: tutor.token,
        body: { fileName: 'lesson.mp4', mimeType: 'video/mp4', sizeBytes, durationSeconds },
      })
      .expect(201);
    const session = bodyOf<{ uploadId: string; videoId: string; partCount: number }>(res);
    const partNumbers = Array.from({ length: session.partCount }, (_, i) => i + 1);
    res = await this.http
      .post(`/tutor/video-uploads/${session.uploadId}/part-urls`, {
        token: tutor.token,
        body: { partNumbers },
      })
      .expect(200);
    const { parts } = bodyOf<{ parts: { url: string }[] }>(res);
    const chunk = Math.ceil(sizeBytes / parts.length);
    parts.forEach((part, i) => this.t.storage.receivePart(part.url, Buffer.alloc(chunk, i)));
    res = await this.http
      .post(`/tutor/video-uploads/${session.uploadId}/complete`, {
        token: tutor.token,
        body: {},
      })
      .expect(200);
    expect(bodyOf<{ status: string }>(res).status).toBe('READY');
    return session.videoId;
  }

  async addPreviewVideo(tutor: Actor, courseId: string): Promise<void> {
    const videoId = await this.uploadVideo(tutor, 45);
    await this.http
      .put(`/tutor/courses/${courseId}/preview-video`, { token: tutor.token, body: { videoId } })
      .expect(200);
  }

  /** Unit -> subunit -> lesson with a READY video (duration 100 s), marked READY. */
  async addReadyLesson(tutor: Actor, courseId: string): Promise<string> {
    let res = await this.http
      .post(`/tutor/courses/${courseId}/units`, { token: tutor.token, body: { title: 'ගතිකය' } })
      .expect(201);
    const unitId = bodyOf<Curriculum>(res).units.at(-1)?.id ?? '';
    res = await this.http
      .post(`/tutor/units/${unitId}/subunits`, {
        token: tutor.token,
        body: { title: 'නිව්ටන්ගේ නියම' },
      })
      .expect(201);
    const subunitId =
      bodyOf<Curriculum>(res)
        .units.find((u) => u.id === unitId)
        ?.subunits.at(-1)?.id ?? '';
    res = await this.http
      .post(`/tutor/subunits/${subunitId}/lessons`, {
        token: tutor.token,
        body: { title: 'බලය සහ ත්වරණය' },
      })
      .expect(201);
    const lessonId = bodyOf<{ id: string }>(res).id;

    const videoId = await this.uploadVideo(tutor, 100);
    await this.http
      .put(`/tutor/lessons/${lessonId}/video`, { token: tutor.token, body: { videoId } })
      .expect(200);
    res = await this.http
      .patch(`/tutor/lessons/${lessonId}`, { token: tutor.token, body: { visibility: 'READY' } })
      .expect(200);
    expect(bodyOf<{ visibility: string }>(res).visibility).toBe('READY');
    return lessonId;
  }

  /** A published required quiz with two MCQs and an 80% pass mark. */
  async addRequiredQuiz(
    tutor: Actor,
    courseId: string,
  ): Promise<{ quizId: string; answerKey: AnswerKey }> {
    let res = await this.http
      .post(`/tutor/courses/${courseId}/quizzes`, {
        token: tutor.token,
        body: { title: 'අවසාන පරීක්ෂණය', isRequired: true, passMarkPercent: 80 },
      })
      .expect(201);
    const quizId = bodyOf<{ id: string }>(res).id;

    const answerKey: AnswerKey = new Map();
    const questions = [
      { questionText: 'F = ma, m = 2 kg, a = 3 m/s². F = ?', right: '6 N', wrong: '5 N' },
      { questionText: 'ගම්‍යතාවයේ ඒකකය කුමක්ද?', right: 'kg m/s', wrong: 'J' },
    ];
    for (const q of questions) {
      res = await this.http
        .post(`/tutor/quizzes/${quizId}/questions`, {
          token: tutor.token,
          body: {
            questionText: q.questionText,
            explanation: 'පාඩම නැවත බලන්න.',
            options: [
              { optionText: q.wrong, isCorrect: false },
              { optionText: q.right, isCorrect: true },
            ],
          },
        })
        .expect(201);
      const question = bodyOf<QuizQuestion>(res);
      const correct = question.options.find((o) => o.isCorrect)?.id ?? '';
      const wrong = question.options.find((o) => !o.isCorrect)?.id ?? '';
      answerKey.set(question.id, { correct, wrong });
    }

    res = await this.http
      .post(`/tutor/quizzes/${quizId}/publish`, { token: tutor.token })
      .expect(200);
    expect(bodyOf<{ status: string }>(res).status).toBe('PUBLISHED');
    return { quizId, answerKey };
  }

  async addQualification(tutor: Actor): Promise<void> {
    await this.http
      .post('/tutor/qualifications', {
        token: tutor.token,
        body: {
          qualificationType: 'DEGREE',
          title: 'BSc Physics',
          institution: 'University of Peradeniya',
          startYear: 2010,
          endYear: 2014,
        },
      })
      .expect(201);
  }

  async submit(tutor: Actor, courseId: string): Promise<string> {
    const res = await this.http
      .post(`/tutor/courses/${courseId}/submit`, { token: tutor.token })
      .expect(200);
    return bodyOf<{ status: string }>(res).status;
  }

  async approveCourse(admin: Actor, courseId: string): Promise<void> {
    const res = await this.http
      .post(`/backoffice/courses/${courseId}/decision`, {
        token: admin.token,
        body: { decision: 'APPROVED' },
      })
      .expect(200);
    expect(bodyOf<{ status: string }>(res).status).toBe('PUBLISHED');
  }

  /** The full tutor path, ending with a course students can enrol in. */
  async publishedCourse(admin: Actor, tutor?: Actor): Promise<PublishedCourse> {
    const owner = tutor ?? (await this.approvedTutor(admin));
    const courseId = await this.createDraftCourse(owner);
    await this.addThumbnail(owner, courseId);
    await this.addPreviewVideo(owner, courseId);
    const lessonId = await this.addReadyLesson(owner, courseId);
    const { quizId, answerKey } = await this.addRequiredQuiz(owner, courseId);
    await this.addQualification(owner);
    expect(await this.submit(owner, courseId)).toBe('SUBMITTED');
    await this.approveCourse(admin, courseId);
    return { courseId, lessonIds: [lessonId], quizId, answerKey, tutor: owner };
  }

  // ---- Student ---------------------------------------------------------------------

  async enrol(student: Actor, courseId: string): Promise<void> {
    await this.http
      .post(`/student/courses/${courseId}/enrolment`, { token: student.token })
      .expect(201);
  }
}
