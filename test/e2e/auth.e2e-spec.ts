import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes';
import {
  bodyOf,
  Http,
  MOBILE,
  refreshCookie,
  STUDENT_APP_ORIGIN,
  TUTOR_APP_ORIGIN,
} from './support/http';
import { type AuthBody, PASSWORD, Scenario, uniqueMobile } from './support/scenario';
import { createTestApp, type TestApp } from './support/test-app';

describe('Student auth: register -> login -> refresh -> logout', () => {
  let t: TestApp;
  let http: Http;
  let scenario: Scenario;

  beforeAll(async () => {
    t = await createTestApp();
    http = new Http(t.server);
    scenario = new Scenario(t);
  });

  afterAll(async () => {
    await t.close();
  });

  it('runs the browser flow with the httpOnly refresh cookie', async () => {
    const mobile = uniqueMobile();
    const web = { Origin: STUDENT_APP_ORIGIN };

    // Register: access token in the body, refresh token only in the cookie.
    let res = await scenario.signUp({ headers: web });
    const registered = bodyOf<AuthBody>(res);
    expect(registered.accessToken).toEqual(expect.any(String));
    expect(registered.refreshToken).toBeUndefined();
    expect(registered.user.role).toBe('STUDENT');
    expect(refreshCookie(res)).toEqual(expect.any(String));

    // Accounts from before email sign-up still log in with their mobile number.
    await t.prisma.user.update({
      where: { id: BigInt(registered.user.id) },
      data: { phone: mobile },
    });
    res = await http
      .post('/auth/student/login', {
        body: { identifier: `0${mobile.slice(3)}`, password: PASSWORD },
        headers: web,
      })
      .expect(200);
    const loggedIn = bodyOf<AuthBody>(res);
    const firstCookie = refreshCookie(res) ?? '';
    expect(loggedIn.user.id).toBe(registered.user.id);
    expect(loggedIn.sessionId).not.toBe(registered.sessionId);

    await http.get('/auth/me', { token: loggedIn.accessToken }).expect(200);

    // The cookie is only honoured from an allow-listed origin (CSRF defence).
    res = await http
      .post('/auth/refresh', { headers: { Cookie: `al_refresh_student=${firstCookie}` } })
      .expect(403);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.AUTH_ORIGIN_REJECTED);

    // Refresh rotates the cookie within the same session.
    res = await http
      .post('/auth/refresh', { headers: { ...web, Cookie: `al_refresh_student=${firstCookie}` } })
      .expect(200);
    const refreshed = bodyOf<AuthBody>(res);
    const secondCookie = refreshCookie(res) ?? '';
    expect(secondCookie).not.toBe(firstCookie);
    expect(refreshed.sessionId).toBe(loggedIn.sessionId);
    await http.get('/auth/me', { token: refreshed.accessToken }).expect(200);

    // Logout ends this device's session and clears the cookie.
    res = await http
      .post('/auth/logout', {
        token: refreshed.accessToken,
        headers: { ...web, Cookie: `al_refresh_student=${secondCookie}` },
      })
      .expect(200);
    expect(refreshCookie(res)).toBeUndefined();
    expect(String(res.headers['set-cookie'])).toContain('al_refresh_student=;');

    await http.get('/auth/me', { token: refreshed.accessToken }).expect(401);
    await http
      .post('/auth/refresh', { headers: { ...web, Cookie: `al_refresh_student=${secondCookie}` } })
      .expect(401);

    // The registration session on the other "device" is unaffected.
    await http.get('/auth/me', { token: registered.accessToken }).expect(200);
  });

  it('detects refresh-token reuse for mobile clients and revokes the session', async () => {
    let res = await scenario.signUp();
    const first = bodyOf<AuthBody>(res);
    expect(first.refreshToken).toEqual(expect.any(String));
    expect(refreshCookie(res)).toBeUndefined();

    res = await http
      .post('/auth/refresh', { body: { refreshToken: first.refreshToken }, headers: MOBILE })
      .expect(200);
    const second = bodyOf<AuthBody>(res);
    expect(second.refreshToken).not.toBe(first.refreshToken);

    // A stolen copy of the old token is presented again: the whole session ends.
    res = await http
      .post('/auth/refresh', { body: { refreshToken: first.refreshToken }, headers: MOBILE })
      .expect(401);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.AUTH_REFRESH_TOKEN_REUSED);

    await http
      .post('/auth/refresh', { body: { refreshToken: second.refreshToken }, headers: MOBILE })
      .expect(401);
    await http.get('/auth/me', { token: second.accessToken }).expect(401);
  });

  it('keeps student and tutor sessions apart in one browser', async () => {
    const s = new Scenario(t);
    const admin = await s.admin();
    const email = `tutor-cookie-${Date.now().toString(36)}@e2e.example.com`;
    await s.acceptInvite(await s.invite(admin, email));

    // Student App and Tutor App sign in on the same browser (same API host).
    let res = await scenario.signUp({ headers: { Origin: STUDENT_APP_ORIGIN } });
    expect(String(res.headers['set-cookie'])).toContain('al_refresh_student=');
    const studentCookie = refreshCookie(res) ?? '';

    res = await http
      .post('/auth/tutor/login', {
        body: { email, password: PASSWORD },
        headers: { Origin: TUTOR_APP_ORIGIN },
      })
      .expect(200);
    expect(String(res.headers['set-cookie'])).toContain('al_refresh_tutor=');
    const tutorCookie = refreshCookie(res) ?? '';
    const both = `al_refresh_student=${studentCookie}; al_refresh_tutor=${tutorCookie}`;

    // Both cookies and no X-App header: ambiguous.
    res = await http
      .post('/auth/refresh', { headers: { Origin: STUDENT_APP_ORIGIN, Cookie: both } })
      .expect(400);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.AUTH_APP_REQUIRED);

    // Each app gets its own session back.
    res = await http
      .post('/auth/refresh', {
        headers: { Origin: STUDENT_APP_ORIGIN, 'X-App': 'student', Cookie: both },
      })
      .expect(200);
    expect(bodyOf<AuthBody>(res).user.role).toBe('STUDENT');
    const studentCookie2 = refreshCookie(res) ?? '';

    res = await http
      .post('/auth/refresh', {
        headers: { Origin: TUTOR_APP_ORIGIN, 'X-App': 'tutor', Cookie: both },
      })
      .expect(200);
    expect(bodyOf<AuthBody>(res).user.role).toBe('TUTOR');
    const tutorCookie2 = refreshCookie(res) ?? '';

    // A tutor's token presented as the Student App's cookie is refused.
    res = await http
      .post('/auth/refresh', {
        headers: {
          Origin: STUDENT_APP_ORIGIN,
          'X-App': 'student',
          Cookie: `al_refresh_student=${tutorCookie2}`,
        },
      })
      .expect(401);
    expect(bodyOf<{ code: string }>(res).code).toBe(ErrorCode.AUTH_REFRESH_TOKEN_INVALID);

    // Logging out of the Tutor App leaves the Student App signed in.
    res = await http
      .post('/auth/logout', {
        headers: {
          Origin: TUTOR_APP_ORIGIN,
          'X-App': 'tutor',
          Cookie: `al_refresh_student=${studentCookie2}; al_refresh_tutor=${tutorCookie2}`,
        },
      })
      .expect(200);
    expect(String(res.headers['set-cookie'])).toContain('al_refresh_tutor=;');
    expect(String(res.headers['set-cookie'])).not.toContain('al_refresh_student=;');
    await http
      .post('/auth/refresh', {
        headers: {
          Origin: STUDENT_APP_ORIGIN,
          'X-App': 'student',
          Cookie: `al_refresh_student=${studentCookie2}`,
        },
      })
      .expect(200);
  });

  it('rejects a wrong password without saying whether the account exists', async () => {
    const res = await http
      .post('/auth/student/login', {
        body: { identifier: uniqueMobile(), password: PASSWORD },
        headers: MOBILE,
      })
      .expect(401);
    const unknown = bodyOf<{ code: string; message: string }>(res);
    expect(unknown.message).not.toMatch(/not found|no account/i);
  });
});
