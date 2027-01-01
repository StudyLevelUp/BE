import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes';
import { bodyOf } from './support/http';
import { type Actor, Scenario } from './support/scenario';
import { createTestApp, type TestApp } from './support/test-app';

interface ComingSoon {
  id: number;
  title: string;
  description: string | null;
  expectedLaunch: string | null;
  subject: { id: number } | null;
  isActive: boolean;
}

interface Quote {
  id: number;
  quoteText: string | null;
  attribution: string | null;
  placement: string;
  hasImage: boolean;
  isActive: boolean;
}

describe('Back-office content: coming soon and quotes', () => {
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

  it('is for the team only', async () => {
    const student = await s.student();
    await s.http.get('/backoffice/coming-soon').expect(401);
    await s.http.get('/backoffice/coming-soon', { token: student.token }).expect(403);
    await s.http
      .post('/backoffice/quotes', { token: student.token, body: { quoteText: 'Hello there' } })
      .expect(403);
  });

  it('adds, edits, hides, reorders and deletes coming-soon items; students see active ones', async () => {
    const physics = await t.prisma.subject.findUniqueOrThrow({ where: { code: 'PHYSICS' } });
    const title = `කාබනික රසායනය E2E ${String(Date.now())}`;

    let res = await s.http
      .post('/backoffice/coming-soon', {
        token: admin.token,
        body: { title, subjectId: physics.id, expectedLaunch: '2027-02-01' },
      })
      .expect(201);
    const first = bodyOf<ComingSoon>(res);
    expect(first).toMatchObject({
      title,
      description: null,
      expectedLaunch: '2027-02-01',
      subject: { id: physics.id },
      isActive: true,
    });

    res = await s.http
      .post('/backoffice/coming-soon', { token: admin.token, body: { title: `${title} 2` } })
      .expect(201);
    const second = bodyOf<ComingSoon>(res);
    expect(second.subject).toBeNull();

    // Students see both, in order.
    res = await s.http.get('/public/coming-soon').expect(200);
    let titles = bodyOf<ComingSoon[]>(res).map((item) => item.title);
    expect(titles.indexOf(title)).toBeLessThan(titles.indexOf(`${title} 2`));

    // Validation: a date that does not exist, an unknown subject, an empty title.
    res = await s.http
      .patch(`/backoffice/coming-soon/${String(first.id)}`, {
        token: admin.token,
        body: { expectedLaunch: '2027-02-31' },
      })
      .expect(400);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.VALIDATION_FAILED);
    await s.http
      .patch(`/backoffice/coming-soon/${String(first.id)}`, {
        token: admin.token,
        body: { subjectId: 30_000 },
      })
      .expect(400);
    await s.http
      .patch(`/backoffice/coming-soon/${String(first.id)}`, {
        token: admin.token,
        body: { title: null },
      })
      .expect(400);

    // Edit: clear the date and subject, add a description, hide it.
    res = await s.http
      .patch(`/backoffice/coming-soon/${String(first.id)}`, {
        token: admin.token,
        body: { description: 'Soon', expectedLaunch: null, subjectId: null, isActive: false },
      })
      .expect(200);
    expect(bodyOf<ComingSoon>(res)).toMatchObject({
      title,
      description: 'Soon',
      expectedLaunch: null,
      subject: null,
      isActive: false,
    });

    // Hidden: gone for students, still listed for the team.
    res = await s.http.get('/public/coming-soon').expect(200);
    expect(bodyOf<ComingSoon[]>(res).map((item) => item.id)).not.toContain(first.id);
    res = await s.http.get('/backoffice/coming-soon', { token: admin.token }).expect(200);
    const all = bodyOf<ComingSoon[]>(res).map((item) => item.id);
    expect(all).toContain(first.id);

    // Reorder: every id, second before first.
    const reordered = [second.id, ...all.filter((id) => id !== second.id)].map(String);
    res = await s.http
      .put('/backoffice/coming-soon/order', { token: admin.token, body: { orderedIds: reordered } })
      .expect(200);
    expect(bodyOf<ComingSoon[]>(res).map((item) => String(item.id))).toEqual(reordered);
    // A partial list is refused.
    await s.http
      .put('/backoffice/coming-soon/order', {
        token: admin.token,
        body: { orderedIds: [String(second.id)] },
      })
      .expect(400);

    // Delete.
    await s.http
      .delete(`/backoffice/coming-soon/${String(second.id)}`, { token: admin.token })
      .expect(204);
    await s.http
      .delete(`/backoffice/coming-soon/${String(second.id)}`, { token: admin.token })
      .expect(404);
    res = await s.http.get('/public/coming-soon').expect(200);
    titles = bodyOf<ComingSoon[]>(res).map((item) => item.title);
    expect(titles).not.toContain(`${title} 2`);
    await s.http
      .delete(`/backoffice/coming-soon/${String(first.id)}`, { token: admin.token })
      .expect(204);
  });

  it('adds, edits, places and deletes quotes', async () => {
    const text = `Small steps every day ${String(Date.now())}`;
    let res = await s.http
      .post('/backoffice/quotes', {
        token: admin.token,
        body: { quoteText: text, attribution: 'eLearner', placement: 'HOME' },
      })
      .expect(201);
    const quote = bodyOf<Quote>(res);
    expect(quote).toMatchObject({
      quoteText: text,
      attribution: 'eLearner',
      placement: 'HOME',
      hasImage: false,
      isActive: true,
    });

    const publicTexts = async (placement: string) =>
      bodyOf<Quote[]>(await s.http.get(`/public/quotes?placement=${placement}`).expect(200)).map(
        (item) => item.quoteText,
      );
    expect(await publicTexts('home')).toContain(text);
    expect(await publicTexts('empty_state')).not.toContain(text);

    res = await s.http
      .patch(`/backoffice/quotes/${String(quote.id)}`, {
        token: admin.token,
        body: { placement: 'EMPTY_STATE', attribution: null },
      })
      .expect(200);
    expect(bodyOf<Quote>(res)).toMatchObject({ placement: 'EMPTY_STATE', attribution: null });
    expect(await publicTexts('home')).not.toContain(text);
    expect(await publicTexts('empty_state')).toContain(text);

    await s.http
      .post('/backoffice/quotes', {
        token: admin.token,
        body: { quoteText: 'x', placement: 'NOWHERE' },
      })
      .expect(400);

    await s.http
      .patch(`/backoffice/quotes/${String(quote.id)}`, {
        token: admin.token,
        body: { isActive: false },
      })
      .expect(200);
    expect(await publicTexts('empty_state')).not.toContain(text);

    await s.http
      .delete(`/backoffice/quotes/${String(quote.id)}`, { token: admin.token })
      .expect(204);
    res = await s.http.get('/backoffice/quotes', { token: admin.token }).expect(200);
    expect(bodyOf<Quote[]>(res).map((item) => item.id)).not.toContain(quote.id);
  });
});
