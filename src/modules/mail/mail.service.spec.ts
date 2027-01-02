import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../../config/config.module';
import { passwordResetMail, signupCodeMail, tutorInviteMail } from './mail-templates';
import { DefaultMailService } from './mail.service';

const service = (provider: 'console' | 'resend', isProduction = true) =>
  new DefaultMailService({
    get: (key: string) =>
      key === 'mail'
        ? { provider, resendApiKey: 'key', from: 'eLearner <no-reply@elearner.lk>' }
        : { isProduction },
  } as unknown as AppConfigService);

const message = signupCodeMail('a@example.com', '012345', 10, 'EN', 'https://elearner.lk');

describe('DefaultMailService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts the message to Resend', async () => {
    const post = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })));
    vi.stubGlobal('fetch', post);
    await service('resend').send(message);
    const [url, init] = post.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer key' });
    expect(JSON.parse(init.body as string)).toMatchObject({
      from: 'eLearner <no-reply@elearner.lk>',
      to: ['a@example.com'],
      subject: '012345 is your eLearner code',
    });
  });

  it('fails loudly when the email was not accepted, without the code', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(new Response('domain not verified', { status: 403 })),
    );
    const error = await service('resend')
      .send(message)
      .catch((e: unknown) => String(e));
    expect(error).toContain('403');
    expect(error).not.toContain('012345');
  });

  it('refuses to send through the log in production', async () => {
    await expect(service('console').send(message)).rejects.toThrow('not configured');
  });
});

describe('mail templates', () => {
  it('writes in the language of the student', () => {
    expect(
      signupCodeMail('a@example.com', '012345', 10, 'SI', 'https://elearner.lk').text,
    ).toContain('විනාඩි 10ක්');
    const reset = passwordResetMail(
      'a@example.com',
      'https://x.lk/r?a=1&b=2',
      30,
      'EN',
      'https://elearner.lk',
    );
    expect(reset.text).toContain('https://x.lk/r?a=1&b=2');
    expect(reset.html).toContain('https://x.lk/r?a=1&amp;b=2');
    expect(reset.html).toContain('https://elearner.lk/email-logo.png');
  });

  it('invites a tutor with the link and the last day in Sri Lanka', () => {
    const link = 'https://tutor.elearner.lk/accept-invite?token=a_b-c';
    // Already 9 January in Sri Lanka, still 8 January in UTC.
    const mail = tutorInviteMail(
      'a@example.com',
      link,
      new Date('2027-01-08T20:00:00Z'),
      'https://elearner.lk',
    );
    expect(mail.text).toContain(link);
    expect(mail.html).toContain(`href="${link}"`);
    expect(mail.text).toContain('until 9 January 2027');
    expect(mail.logSummary).not.toContain('a_b-c');
  });
});
