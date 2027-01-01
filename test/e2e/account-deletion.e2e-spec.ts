import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf, Http, MOBILE } from './support/http';
import {
  type Actor,
  type AuthBody,
  PASSWORD,
  type PublishedCourse,
  Scenario,
  uniqueMobile,
} from './support/scenario';
import { createTestApp, type TestApp } from './support/test-app';

const PRICE = 2500;

interface OrderView {
  id: string;
  status: string;
  total: number;
  student?: { fullName: string; phone: string | null };
}

describe('Deleting a student account (S-AUTH-08)', () => {
  let t: TestApp;
  let http: Http;
  let scenario: Scenario;
  let admin: Actor;
  let course: PublishedCourse;

  beforeAll(async () => {
    t = await createTestApp();
    http = new Http(t.server);
    scenario = new Scenario(t);
    admin = await scenario.admin();
    course = await scenario.publishedCourse(admin);
    await http
      .put(`/tutor/courses/${course.courseId}/price`, {
        token: course.tutor.token,
        body: { amount: PRICE },
      })
      .expect(200);
  });

  afterAll(async () => {
    await t.close();
  });

  const register = async (mobile: string): Promise<Actor> => {
    const res = await http
      .post('/auth/student/register', {
        body: { fullName: 'නිමාලි පෙරේරා', mobile, password: PASSWORD, alYear: 2027 },
        headers: MOBILE,
      })
      .expect(201);
    const auth = bodyOf<AuthBody>(res);
    return { id: auth.user.id, token: auth.accessToken };
  };

  const order = async (student: Actor): Promise<OrderView> =>
    bodyOf<OrderView>(
      await http
        .post('/student/orders', {
          token: student.token,
          body: { courseIds: [course.courseId] },
        })
        .expect(201),
    );

  const deleteAccount = (student: Actor) =>
    http.delete('/auth/account', {
      token: student.token,
      body: { password: PASSWORD, confirmation: 'DELETE' },
    });

  it('removes everything when nothing was ever paid, unpaid orders too', async () => {
    const student = await register(uniqueMobile());
    const unpaid = await order(student);

    await deleteAccount(student).expect(200);

    expect(await t.prisma.user.count({ where: { id: BigInt(student.id) } })).toBe(0);
    expect(await t.prisma.order.count({ where: { id: BigInt(unpaid.id) } })).toBe(0);
  });

  it('keeps a paid order without the person', async () => {
    const mobile = uniqueMobile();
    const student = await register(mobile);
    const paid = await order(student);
    await http
      .post(`/backoffice/orders/${paid.id}/payments`, {
        token: admin.token,
        body: { provider: 'BANK_TRANSFER', amount: PRICE, providerReference: `T-${paid.id}` },
      })
      .expect(201);
    const studentId = BigInt(student.id);
    // A review needs a finished lesson first: set it up directly.
    const courseId = BigInt(course.courseId);
    const { id: enrolmentId } = await t.prisma.enrolment.findFirstOrThrow({
      where: { studentId, courseId },
    });
    await t.prisma.courseReview.create({ data: { enrolmentId, rating: 5 } });
    const oneReview = { ratingCount: 1, ratingSum: 5, averageRating: 5, star5Count: 1 };
    await t.prisma.courseRatingStats.upsert({
      where: { courseId },
      create: { courseId, ...oneReview },
      update: oneReview,
    });
    const earnings = async () =>
      (await http.get('/tutor/earnings', { token: course.tutor.token }).expect(200)).body as object;
    const before = await earnings();

    await deleteAccount(student).expect(200);

    // The order and the tutor's income are unchanged; the person is gone.
    const kept = bodyOf<OrderView>(
      await http.get(`/backoffice/orders/${paid.id}`, { token: admin.token }).expect(200),
    );
    expect(kept).toMatchObject({
      status: 'PAID',
      total: PRICE,
      student: { fullName: 'Deleted account', phone: null },
    });
    expect(await earnings()).toEqual(before);

    const user = await t.prisma.user.findUniqueOrThrow({
      where: { id: studentId },
      include: { studentProfiles: true, sessions: true, authTokens: true },
    });
    expect(user).toMatchObject({ phone: null, accountStatus: 'SUSPENDED' });
    expect(user.email).toBe(`deleted-${student.id}@deleted.invalid`);
    expect(user.sessions).toEqual([]);
    expect(user.authTokens).toEqual([]);
    expect(user.studentProfiles[0]).toMatchObject({
      alYear: null,
      schoolId: null,
      districtId: null,
      photoFileId: null,
    });
    expect(await t.prisma.enrolment.count({ where: { studentId: studentId } })).toBe(0);

    // Their review no longer counts.
    const stats = await t.prisma.courseRatingStats.findUniqueOrThrow({
      where: { courseId },
    });
    expect(stats.ratingCount).toBe(0);

    // The old sign-in is dead, and the same mobile number can start again.
    await http.get('/auth/me', { token: student.token }).expect(401);
    await http
      .post('/auth/student/login', {
        body: { identifier: mobile, password: PASSWORD },
        headers: MOBILE,
      })
      .expect(401);
    const again = await register(mobile);
    expect(again.id).not.toBe(student.id);
  });
});
