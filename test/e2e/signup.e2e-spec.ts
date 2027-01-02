import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ErrorCode } from '../../src/common/errors/error-codes';
import { bodyOf, Http, MOBILE } from './support/http';
import { type AuthBody, PASSWORD, Scenario, uniqueEmail, uniqueMobile } from './support/scenario';
import { createTestApp, type TestApp } from './support/test-app';

interface Problem {
  code: string;
  details?: { attemptsRemaining?: number };
}

describe('Student sign-up', () => {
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

  const details = (email: string, password = PASSWORD) => ({
    fullName: 'කසුන් සිල්වා',
    email,
    password,
    preferredLanguage: 'EN',
  });
  const start = async (email: string, password = PASSWORD): Promise<string> =>
    bodyOf<{ signupToken: string }>(
      await http.post('/auth/student/register', { body: details(email, password) }).expect(202),
    ).signupToken;
  const verify = (signupToken: string, code: string) =>
    http.post('/auth/student/register/verify', { body: { signupToken, code }, headers: MOBILE });
  const login = (email: string, password = PASSWORD) =>
    http.post('/auth/student/login', { body: { identifier: email, password }, headers: MOBILE });
  const google = (credential: string) =>
    http.post('/auth/student/google', { body: { credential }, headers: MOBILE });
  const googleAccount = (
    email: string,
    name: string | null = 'Kasun Silva',
    sub = randomUUID(),
  ) => {
    const credential = randomUUID();
    t.google.accounts.set(credential, { sub, email, name });
    return credential;
  };
  const userByEmail = (email: string) =>
    t.prisma.user.findUnique({ where: { email }, include: { studentProfiles: true } });
  const wrong = (code: string) => (code === '111111' ? '222222' : '111111');

  describe('by email', () => {
    it('creates the account only after the code, which works once', async () => {
      const email = uniqueEmail();
      const token = await start(email);
      const code = t.mail.codeFor(email);

      expect(await userByEmail(email)).toBeNull();
      await login(email).expect(401);

      const res = await verify(token, wrong(code)).expect(400);
      expect(bodyOf<Problem>(res)).toMatchObject({
        code: ErrorCode.AUTH_VERIFICATION_CODE_INVALID,
        details: { attemptsRemaining: 4 },
      });
      expect(await userByEmail(email)).toBeNull();

      const auth = bodyOf<AuthBody>(await verify(token, code).expect(201));
      const me = await http.get('/auth/me', { token: auth.accessToken }).expect(200);
      expect(me.body).toMatchObject({ email, hasPassword: true, role: 'STUDENT' });
      expect((await userByEmail(email))?.emailVerifiedAt).toBeInstanceOf(Date);
      await login(email).expect(200);

      const again = await verify(token, code).expect(400);
      expect(bodyOf<Problem>(again).code).toBe(ErrorCode.AUTH_SIGNUP_EXPIRED);
      const taken = await http.post('/auth/student/register', { body: details(email) }).expect(409);
      expect(bodyOf<Problem>(taken).code).toBe(ErrorCode.ACCOUNT_ALREADY_EXISTS);
    });

    it('stops guessing after five wrong codes, even with the right one', async () => {
      const email = uniqueEmail();
      const token = await start(email);
      const code = t.mail.codeFor(email);
      // Straight to the limit; the request limiter would stop a test that guesses.
      await t.prisma.signup.updateMany({ where: { email }, data: { attemptCount: 5 } });
      await verify(token, code).expect(400);
      expect(await userByEmail(email)).toBeNull();
    });

    it('refuses an expired code and sends a new one, but not at once', async () => {
      const email = uniqueEmail();
      const token = await start(email);
      const old = t.mail.codeFor(email);
      const resend = () =>
        http.post('/auth/student/register/resend', { body: { signupToken: token } });
      await resend().expect(429);

      const past = new Date(Date.now() - 11 * 60_000);
      await t.prisma.signup.updateMany({
        where: { email },
        data: { codeExpiresAt: past, codeSentAt: past },
      });
      await verify(token, old).expect(400);
      await resend().expect(202);
      expect(t.mail.to(email)).toHaveLength(2);
      await verify(token, t.mail.codeFor(email)).expect(201);
    });

    it("keeps a stranger's password out of the owner's account", async () => {
      const email = uniqueEmail();
      const owner = await start(email);
      const ownersCode = t.mail.codeFor(email);
      const stranger = await start(email, 'Stranger#2026');
      const strangersCode = t.mail.codeFor(email);

      // A code only works on the page that asked for it.
      if (ownersCode !== strangersCode) await verify(stranger, ownersCode).expect(400);
      await verify(owner, ownersCode).expect(201);
      await login(email, 'Stranger#2026').expect(401);
      await login(email).expect(200);
      await verify(stranger, strangersCode).expect(400);
    });

    it('sends at most five emails an hour to one address', async () => {
      const email = uniqueEmail();
      await start(email);
      await t.prisma.signup.updateMany({ where: { email }, data: { sendCount: 5 } });
      await http.post('/auth/student/register', { body: details(email) }).expect(429);
      expect(t.mail.to(email)).toHaveLength(1);
    });

    it('says so when the email cannot be sent', async () => {
      const email = uniqueEmail();
      t.mail.failing = true;
      const res = await http.post('/auth/student/register', { body: details(email) });
      t.mail.failing = false;
      expect(res.status).toBe(503);
      expect(bodyOf<Problem>(res).code).toBe(ErrorCode.EMAIL_NOT_SENT);
      expect(await t.prisma.signup.count({ where: { email } })).toBe(0);
    });

    it('no longer takes a mobile number', async () => {
      await http
        .post('/auth/student/register', {
          body: { fullName: 'කසුන් සිල්වා', mobile: uniqueMobile(), password: PASSWORD },
        })
        .expect(400);
    });
  });

  describe('with Google', () => {
    it('creates the account the first time and signs in after that', async () => {
      const email = uniqueEmail();
      const sub = randomUUID();
      const first = bodyOf<AuthBody>(
        await google(googleAccount(email, 'Kasun Silva', sub)).expect(200),
      );
      const me = await http.get('/auth/me', { token: first.accessToken }).expect(200);
      expect(me.body).toMatchObject({ email, fullName: 'Kasun Silva', hasPassword: false });
      await login(email).expect(401);

      // Google's id counts, not the address, which can change.
      const second = bodyOf<AuthBody>(
        await google(googleAccount(uniqueEmail(), 'Kasun Silva', sub)).expect(200),
      );
      expect(second.user.id).toBe(first.user.id);

      // No password to type when the account goes.
      await http
        .delete('/auth/account', {
          token: first.accessToken,
          body: { confirmation: 'DELETE' },
        })
        .expect(200);
      expect(await userByEmail(email)).toBeNull();
    });

    it('joins an account with the same proven email and keeps its password', async () => {
      const email = uniqueEmail();
      const existing = bodyOf<AuthBody>(await scenario.signUp({ email }));
      const auth = bodyOf<AuthBody>(await google(googleAccount(email)).expect(200));
      expect(auth.user.id).toBe(existing.user.id);
      await login(email).expect(200);

      // With a password, deleting still asks for it.
      await http
        .delete('/auth/account', { token: auth.accessToken, body: { confirmation: 'DELETE' } })
        .expect(400);
    });

    it('ends the password and sessions of an email nobody had proven', async () => {
      const email = uniqueEmail();
      const existing = bodyOf<AuthBody>(await scenario.signUp({ email }));
      await t.prisma.user.update({ where: { email }, data: { emailVerifiedAt: null } });

      const auth = bodyOf<AuthBody>(await google(googleAccount(email)).expect(200));
      expect(auth.user.id).toBe(existing.user.id);
      await http.get('/auth/me', { token: auth.accessToken }).expect(200);
      await http.get('/auth/me', { token: existing.accessToken }).expect(401);
      await login(email).expect(401);
    });

    it('refuses a bad credential, suspended accounts, and team or tutor emails', async () => {
      const bad = await google('not-a-token').expect(401);
      expect(bodyOf<Problem>(bad).code).toBe(ErrorCode.AUTH_GOOGLE_FAILED);

      const email = uniqueEmail();
      await scenario.signUp({ email });
      await t.prisma.user.update({ where: { email }, data: { accountStatus: 'SUSPENDED' } });
      const suspended = await google(googleAccount(email)).expect(403);
      expect(bodyOf<Problem>(suspended).code).toBe(ErrorCode.AUTH_ACCOUNT_SUSPENDED);

      const admin = await scenario.admin();
      const { email: adminEmail } = await t.prisma.user.findUniqueOrThrow({
        where: { id: BigInt(admin.id) },
      });
      const team = await google(googleAccount(adminEmail ?? '')).expect(403);
      expect(bodyOf<Problem>(team).code).toBe(ErrorCode.AUTH_GOOGLE_NOT_STUDENT);
    });
  });

  it('emails a password link that lets a Google student set a password', async () => {
    const email = uniqueEmail();
    await google(googleAccount(email)).expect(200);
    await http.post('/auth/forgot-password', { body: { identifier: email } });
    // The API answers before it sends, so the answer reveals nothing.
    await expect.poll(() => t.mail.to(email).length).toBe(1);
    const token = /token=([\w-]+)/.exec(t.mail.to(email)[0]?.text ?? '')?.[1];
    await http.post('/auth/reset-password', { body: { token, newPassword: PASSWORD } }).expect(200);
    await login(email).expect(200);
  });
});

describe('Tutor invitation', () => {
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

  interface Invite {
    inviteUrl: string;
    emailSent: boolean;
  }

  it('emails the link that opens the account', async () => {
    const admin = await scenario.admin();
    const email = uniqueEmail();
    const res = await http
      .post('/backoffice/tutor-invites', { token: admin.token, body: { email } })
      .expect(201);
    const invite = bodyOf<Invite>(res);
    expect(invite.emailSent).toBe(true);
    const mails = t.mail.to(email);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.text).toContain(invite.inviteUrl);
    await scenario.acceptInvite(new URL(invite.inviteUrl).searchParams.get('token') ?? '');
  });

  it('keeps the link when the email fails', async () => {
    const admin = await scenario.admin();
    t.mail.failing = true;
    const res = await http.post('/backoffice/tutor-invites', {
      token: admin.token,
      body: { email: uniqueEmail() },
    });
    t.mail.failing = false;
    expect(res.status).toBe(201);
    const invite = bodyOf<Invite>(res);
    expect(invite.emailSent).toBe(false);
    await scenario.acceptInvite(new URL(invite.inviteUrl).searchParams.get('token') ?? '');
  });
});
